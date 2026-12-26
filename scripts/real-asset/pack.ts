import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import type { WorldPartRecord } from "../../packages/film-worlds/src/types";
import { needFilm } from "../../packages/live-studio/src/cli.mjs";
import {
  declaredFields,
  parseJsonSafe,
  partPath,
  readLedger,
  renameWithRetrySync,
  writeAtomic,
} from "./ledger";
import { EXTERNAL, LOCAL, ROOT } from "../vault.mjs";
import { worldAreas } from "../world-areas";
import { UsageError } from "./usage-error";

export type PackSourceMeta = {
  title: string;
  author: string;
  url?: string;
  license: string;
  licenseUrl?: string;
  size?: string;
  changes?: string;
  kind?: string;
  origin?: string;
};

export type PackAssetSpec = {
  id: string;
  res?: string;
  slim?: boolean;
  rename?: string;
  dir?: string;
  shareAlike?: boolean;
  optional?: boolean;
};

export type PackCastSpec = {
  name: string;
  build?: string;
  licenseFile?: string;
  optional?: boolean;
  sourceMeta?: PackSourceMeta;
};

export type PackLocalSpec = {
  relPath: string;
  sourceDir?: string;
  sourceKey?: string;
  skipLedger?: boolean;
  optional?: boolean;
  sourceMeta: PackSourceMeta;
};

export type PackClipSpec = {
  id: string;
  file: string;
  inPlace?: boolean;
};

export type PackManifest = {
  name: string;
  description?: string;
  includes?: string[];
  installUnder?: string;
  assets?: PackAssetSpec[];
  cast?: PackCastSpec[];
  local?: PackLocalSpec[];
  clips?: PackClipSpec[];
};

export type PackResolvedLayer = {
  packName: string;
  manifest: PackManifest;
};

export type GetAssetFn = (
  targetId: string,
  opts: {
    film: string;
    res?: string;
    as?: string;
    dir?: string;
    slim?: boolean;
    allowShareAlike?: boolean;
    inPlace?: boolean;
    skipExisting?: boolean;
  },
) => Promise<{
  id: string;
  type: string;
  license: string;
  res?: string;
  files: string[];
  downloaded: boolean;
  loadPath: string;
  skipped?: boolean;
}>;

export type PackRuntimeEnv = {
  packsDir?: string;
  worldsDir?: string;
  externalDir?: string;
  localVault?: string;
  shelfCatalog?: Record<string, { res?: string; files?: string[] }>;
  getAsset?: GetAssetFn;
  buildRocketbox?: (name: string, film: string) => void;
};

const PACKS_DIR = join(ROOT, "scripts", "real-asset", "packs");
const WORLDS_DIR = join(ROOT, "packages", "film-worlds", "src");
const CLIP_DIR = "motion/mixamo";
const SAFE_PACK_NAME = /^[a-z0-9][a-z0-9._-]*$/i;
const SAFE_REL_PATH = /^(?![./])(?!.*\.\.)[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/;
const RESTRICTED_LICENSE_RE =
  /fab\s*standard|personal\s*tier|mixamo|adobe|non[- ]?commercial|\bNC\b|no[- ]?deriv|\bND\b|editorial|proprietary|restricted/i;
const RESTRICTED_URL_RE = /(?:^|\/\/|\.)(?:fab\.com\/|mixamo\.com)/i;

export function resolvePacksStorage(env: PackRuntimeEnv = {}): {
  packsRoot: string;
  fallbackPacksRoot: string;
  shelfDir: string;
  usingFallback: boolean;
} {
  const externalDir = env.externalDir ?? EXTERNAL;
  const localVault = env.localVault ?? LOCAL;
  const shelfDir = join(externalDir, "real");
  const primaryPacksRoot = join(shelfDir, "packs");
  const fallbackPacksRoot = join(localVault, "real-packs");
  if (existsSync(externalDir)) {
    return {
      packsRoot: primaryPacksRoot,
      fallbackPacksRoot,
      shelfDir,
      usingFallback: false,
    };
  }
  return {
    packsRoot: fallbackPacksRoot,
    fallbackPacksRoot,
    shelfDir,
    usingFallback: true,
  };
}

function assertSafePackName(name: string) {
  if (!SAFE_PACK_NAME.test(name)) {
    throw new UsageError(`invalid pack name "${name}": use letters, digits, dot, dash or underscore`);
  }
}

function assertSafeRelPath(relPath: string, packName: string) {
  if (!SAFE_REL_PATH.test(relPath)) {
    throw new Error(`pack "${packName}" has unsafe relPath "${relPath}"`);
  }
}

export function isRestrictedAssetMeta(
  meta: Partial<PackSourceMeta> | undefined,
  relPath?: string,
): string | undefined {
  if (relPath && /^motion\/mixamo\//i.test(relPath)) {
    return `Mixamo clip "${relPath}" cannot be placed in a shared pack`;
  }
  if (!meta) return "missing license metadata";
  const license = String(meta.license ?? "").trim();
  const url = String(meta.url ?? "").trim();
  if (!license) return "missing license field";
  if (RESTRICTED_LICENSE_RE.test(license)) {
    return `restricted license "${license}" cannot be exported or shared in packs`;
  }
  if (url && RESTRICTED_URL_RE.test(url)) {
    return `restricted source URL "${url}" cannot be exported or shared in packs`;
  }
  return undefined;
}

export function validatePackManifest(raw: unknown, expectedName?: string): PackManifest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`pack manifest must be a JSON object`);
  }
  const m = raw as Record<string, unknown>;
  const name = typeof m.name === "string" ? m.name.trim() : "";
  if (!name) throw new Error(`pack manifest is missing "name"`);
  assertSafePackName(name);
  if (expectedName && name !== expectedName) {
    throw new Error(`pack manifest name "${name}" does not match filename "${expectedName}.json"`);
  }
  const includes = m.includes === undefined ? undefined : (m.includes as unknown[]);
  if (includes !== undefined && (!Array.isArray(includes) || includes.some((x) => typeof x !== "string"))) {
    throw new Error(`pack "${name}" has invalid "includes" array`);
  }
  const assets = m.assets === undefined ? undefined : (m.assets as unknown[]);
  if (assets !== undefined) {
    if (!Array.isArray(assets)) throw new Error(`pack "${name}" has invalid "assets" array`);
    for (const a of assets) {
      if (!a || typeof a !== "object" || typeof (a as PackAssetSpec).id !== "string") {
        throw new Error(`pack "${name}" has asset entry missing "id"`);
      }
      if ((a as PackAssetSpec).id.startsWith("mixamo:")) {
        throw new Error(`pack "${name}" lists Mixamo clip ${(a as PackAssetSpec).id} under "assets": put it under "clips"`);
      }
    }
  }
  const cast = m.cast === undefined ? undefined : (m.cast as unknown[]);
  if (cast !== undefined) {
    if (!Array.isArray(cast)) throw new Error(`pack "${name}" has invalid "cast" array`);
    for (const c of cast) {
      if (!c || typeof c !== "object" || typeof (c as PackCastSpec).name !== "string") {
        throw new Error(`pack "${name}" has cast entry missing "name"`);
      }
    }
  }
  const local = m.local === undefined ? undefined : (m.local as unknown[]);
  if (local !== undefined) {
    if (!Array.isArray(local)) throw new Error(`pack "${name}" has invalid "local" array`);
    for (const l of local) {
      if (!l || typeof l !== "object") {
        throw new Error(`pack "${name}" has invalid local entry`);
      }
      const item = l as PackLocalSpec;
      if (typeof item.relPath !== "string" || !item.relPath.trim()) {
        throw new Error(`pack "${name}" has local entry missing "relPath"`);
      }
      assertSafeRelPath(item.relPath, name);
      const restricted = isRestrictedAssetMeta(item.sourceMeta, item.relPath);
      if (restricted) {
        throw new UsageError(`pack "${name}" local "${item.relPath}": ${restricted}`);
      }
    }
  }
  const clips = m.clips === undefined ? undefined : (m.clips as unknown[]);
  if (clips !== undefined) {
    if (!Array.isArray(clips)) throw new Error(`pack "${name}" has invalid "clips" array`);
    for (const c of clips as Partial<PackClipSpec>[]) {
      if (!c?.id?.startsWith("mixamo:") || !c.file?.endsWith(".fbx")) {
        throw new Error(`pack "${name}" has a clip without a mixamo: "id" and an .fbx "file"`);
      }
      assertSafeRelPath(c.file, name);
    }
  }
  const installUnder = m.installUnder;
  if (installUnder !== undefined) {
    if (typeof installUnder !== "string") throw new Error(`pack "${name}" has invalid "installUnder"`);
    assertSafeRelPath(installUnder, name);
  }
  return {
    name,
    ...(installUnder ? { installUnder } : {}),
    ...(typeof m.description === "string" ? { description: m.description } : {}),
    ...(includes ? { includes: includes as string[] } : {}),
    ...(assets ? { assets: assets as PackAssetSpec[] } : {}),
    ...(cast ? { cast: cast as PackCastSpec[] } : {}),
    ...(local ? { local: local as PackLocalSpec[] } : {}),
    ...(clips ? { clips: clips as PackClipSpec[] } : {}),
  };
}

export function loadPackManifest(packName: string, packsDir = PACKS_DIR): PackManifest {
  assertSafePackName(packName);
  const path = join(packsDir, `${packName}.json`);
  if (!existsSync(path)) {
    throw new UsageError(`unknown pack "${packName}" (no ${relative(ROOT, path).replaceAll("\\", "/")})`);
  }
  return validatePackManifest(parseJsonSafe(readFileSync(path, "utf8")), packName);
}

export function expandPackLayers(
  packName: string,
  packsDir = PACKS_DIR,
  visiting = new Set<string>(),
  seen = new Set<string>(),
): PackResolvedLayer[] {
  if (visiting.has(packName)) {
    throw new Error(`circular pack include involving "${packName}"`);
  }
  if (seen.has(packName)) return [];
  visiting.add(packName);
  const manifest = loadPackManifest(packName, packsDir);
  const layers: PackResolvedLayer[] = [];
  for (const sub of manifest.includes ?? []) {
    layers.push(...expandPackLayers(sub, packsDir, visiting, seen));
  }
  visiting.delete(packName);
  seen.add(packName);
  layers.push({ packName: manifest.name, manifest });
  return layers;
}

function sha256File(filePath: string): string {
  return createHash("sha256").update(new Uint8Array(readFileSync(filePath))).digest("hex");
}

function copyFileAtomic(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  const tmp = partPath(to);
  try {
    copyFileSync(from, tmp);
    renameWithRetrySync(tmp, to);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function readShelfCatalogSafe(shelfDir: string, override?: PackRuntimeEnv["shelfCatalog"]) {
  if (override) return override;
  const path = join(shelfDir, "catalog.json");
  if (!existsSync(path)) return {};
  try {
    return parseJsonSafe<Record<string, { res?: string; files?: string[] }>>(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

function resolvePackFileInStorage(
  packNames: string[],
  relPath: string,
  storage: ReturnType<typeof resolvePacksStorage>,
): string | undefined {
  for (const root of [storage.packsRoot, storage.fallbackPacksRoot]) {
    for (const pack of packNames) {
      const candidate = join(root, pack, relPath);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

function ledgerLocationForLocal(item: PackLocalSpec): { dirRel: string; key: string } {
  const dirRel = item.sourceDir ?? dirname(item.relPath).replaceAll("\\", "/");
  const key = item.sourceKey ?? basename(item.relPath);
  return { dirRel: dirRel === "." ? "" : dirRel, key };
}

function mergeLedgerEntry(
  ledgerDir: string,
  key: string,
  meta: PackSourceMeta,
) {
  mkdirSync(ledgerDir, { recursive: true });
  const existing = readLedger(ledgerDir);
  const prev = existing[key] as Partial<PackSourceMeta> | undefined;
  if (prev && prev.url && meta.url && prev.url !== meta.url) {
    throw new UsageError(
      `${relative(ROOT, join(ledgerDir, key)).replaceAll("\\", "/")} already holds "${prev.title ?? ""}" (${prev.url}) in SOURCES.json, refusing to overwrite with ${meta.url}`,
    );
  }
  const merged: Record<string, unknown> = {
    title: meta.title,
    author: meta.author,
    ...(meta.url ? { url: meta.url } : {}),
    license: meta.license,
    ...(meta.licenseUrl ? { licenseUrl: meta.licenseUrl } : {}),
    ...(meta.size ? { size: meta.size } : {}),
    ...(meta.changes ? { changes: meta.changes } : {}),
    ...declaredFields(prev, meta),
  };
  if (prev?.changes && !merged.changes) {
    merged.changes = prev.changes;
  }
  existing[key] = merged;
  writeAtomic(join(ledgerDir, "SOURCES.json"), `${JSON.stringify(existing, null, 2)}\n`);
}

function resolveSourceFilmDir(fromArg: string): string {
  const direct = resolve(fromArg);
  if (existsSync(join(direct, "assets", "public"))) return direct;
  const fromFilms = join(ROOT, "films", fromArg);
  if (existsSync(join(fromFilms, "assets", "public"))) return fromFilms;
  throw new UsageError(`source film "${fromArg}" does not exist or has no assets/public directory`);
}

export type PackListEntry = {
  name: string;
  description: string;
  includes: string[];
  counts: {
    assets: number;
    cast: number;
    local: number;
  };
  shelfReady: {
    assetsReady: number;
    assetsTotal: number;
    localReady: number;
    localTotal: number;
    castReady: number;
    castTotal: number;
    ready: boolean;
  };
};

export function listPacks(env: PackRuntimeEnv = {}): {
  packsDir: string;
  packsRoot: string;
  usingFallback: boolean;
  packs: PackListEntry[];
} {
  const packsDir = env.packsDir ?? PACKS_DIR;
  const storage = resolvePacksStorage(env);
  const catalog = readShelfCatalogSafe(storage.shelfDir, env.shelfCatalog);
  const files = existsSync(packsDir)
    ? readdirSync(packsDir)
        .filter((f) => f.endsWith(".json"))
        .sort((a, b) => a.localeCompare(b))
    : [];

  const packs: PackListEntry[] = files.map((file) => {
    const packName = file.replace(/\.json$/, "");
    const manifest = loadPackManifest(packName, packsDir);
    const layers = expandPackLayers(packName, packsDir);

    const seenAssetKeys = new Set<string>();
    const assets: { spec: PackAssetSpec; pack: string }[] = [];
    const seenCast = new Set<string>();
    const cast: { spec: PackCastSpec; pack: string }[] = [];
    const seenLocal = new Set<string>();
    const local: { spec: PackLocalSpec; pack: string }[] = [];

    for (const layer of layers) {
      for (const a of layer.manifest.assets ?? []) {
        const key = `${a.id}|${a.rename ?? ""}|${a.dir ?? ""}`;
        if (!seenAssetKeys.has(key)) {
          seenAssetKeys.add(key);
          assets.push({ spec: a, pack: layer.packName });
        }
      }
      for (const c of layer.manifest.cast ?? []) {
        if (!seenCast.has(c.name)) {
          seenCast.add(c.name);
          cast.push({ spec: c, pack: layer.packName });
        }
      }
      for (const l of layer.manifest.local ?? []) {
        if (!seenLocal.has(l.relPath)) {
          seenLocal.add(l.relPath);
          local.push({ spec: l, pack: layer.packName });
        }
      }
    }

    const requiredAssets = assets.filter((x) => !x.spec.optional);
    const assetsReady = requiredAssets.filter(({ spec }) => {
      const entry = catalog[spec.id];
      if (!entry || !entry.files?.length) return false;
      if (spec.res && entry.res && entry.res !== spec.res) return false;
      return entry.files.every((f) => existsSync(join(storage.shelfDir, f)));
    }).length;

    const requiredLocal = local.filter((x) => !x.spec.optional);
    const localReady = requiredLocal.filter(({ spec, pack }) =>
      Boolean(resolvePackFileInStorage([pack, packName], spec.relPath, storage)),
    ).length;

    const requiredCast = cast.filter((x) => !x.spec.optional);
    const castReady = requiredCast.filter(({ spec, pack }) =>
      Boolean(resolvePackFileInStorage([pack, packName], `cast/${spec.name}.glb`, storage)),
    ).length;

    return {
      name: manifest.name,
      description: manifest.description ?? "",
      includes: manifest.includes ?? [],
      counts: {
        assets: assets.length,
        cast: cast.length,
        local: local.length,
      },
      shelfReady: {
        assetsReady,
        assetsTotal: requiredAssets.length,
        localReady,
        localTotal: requiredLocal.length,
        castReady,
        castTotal: requiredCast.length,
        ready:
          assetsReady === requiredAssets.length &&
          localReady === requiredLocal.length &&
          castReady === requiredCast.length,
      },
    };
  });

  return {
    packsDir,
    packsRoot: storage.packsRoot,
    usingFallback: storage.usingFallback,
    packs,
  };
}

export type PackExportReport = {
  pack: string;
  from: string;
  packsRoot: string;
  usingFallback: boolean;
  exported: { pack: string; relPath: string; bytes: number; sha256: string }[];
  skippedOptional: { pack: string; relPath: string; reason: string }[];
};

export function exportPack(
  packName: string,
  fromArg: string,
  env: PackRuntimeEnv = {},
): PackExportReport {
  const packsDir = env.packsDir ?? PACKS_DIR;
  const film = resolveSourceFilmDir(fromArg);
  const filmPublic = join(film, "assets", "public");
  const storage = resolvePacksStorage(env);
  const layers = expandPackLayers(packName, packsDir);

  type CopyPlan = {
    targetPack: string;
    relPath: string;
    srcPath: string;
    destPath: string;
    ledger?: { dirRel: string; key: string; meta: PackSourceMeta };
  };
  const copyPlans: CopyPlan[] = [];
  const skippedOptional: { pack: string; relPath: string; reason: string }[] = [];
  const seenLicenseFiles = new Set<string>();

  for (const layer of layers) {
    const { packName: layerName, manifest } = layer;
    const layerDestRoot = join(storage.packsRoot, layerName);
    const installed = join(filmPublic, manifest.installUnder ?? "");
    const publicDir = existsSync(installed) ? installed : filmPublic;

    for (const item of manifest.local ?? []) {
      const restricted = isRestrictedAssetMeta(item.sourceMeta, item.relPath);
      if (restricted) {
        throw new UsageError(`refusing to export "${item.relPath}" from pack "${layerName}": ${restricted}`);
      }
      const { dirRel, key } = ledgerLocationForLocal(item);
      const filmLedger = readLedger(dirRel ? join(publicDir, dirRel) : publicDir);
      const filmEntry = filmLedger[key] as Partial<PackSourceMeta> | undefined;
      if (filmEntry) {
        const diskRestricted = isRestrictedAssetMeta(filmEntry, item.relPath);
        if (diskRestricted) {
          throw new UsageError(
            `refusing to export "${item.relPath}" (${key} in SOURCES.json): ${diskRestricted}`,
          );
        }
      }
      const srcPath = join(publicDir, item.relPath);
      if (!existsSync(srcPath)) {
        if (item.optional) {
          skippedOptional.push({
            pack: layerName,
            relPath: item.relPath,
            reason: "not present in source film",
          });
          continue;
        }
        throw new UsageError(`missing required local asset "${item.relPath}" in ${publicDir}`);
      }
      const mergedMeta: PackSourceMeta = {
        ...item.sourceMeta,
        ...(filmEntry?.changes && !item.sourceMeta.changes ? { changes: filmEntry.changes } : {}),
        ...(filmEntry?.size && !item.sourceMeta.size ? { size: filmEntry.size } : {}),
        ...declaredFields(filmEntry, item.sourceMeta),
      };
      copyPlans.push({
        targetPack: layerName,
        relPath: item.relPath,
        srcPath,
        destPath: join(layerDestRoot, item.relPath),
        ...(item.skipLedger ? {} : { ledger: { dirRel, key, meta: mergedMeta } }),
      });
    }

    for (const castItem of manifest.cast ?? []) {
      const relPath = `cast/${castItem.name}.glb`;
      const castLedger = readLedger(join(publicDir, "cast"));
      const filmEntry = castLedger[`${castItem.name}.glb`] as Partial<PackSourceMeta> | undefined;
      const meta = castItem.sourceMeta ?? (filmEntry as PackSourceMeta | undefined);
      const restricted = isRestrictedAssetMeta(meta, relPath);
      if (restricted) {
        throw new UsageError(`refusing to export cast "${relPath}": ${restricted}`);
      }
      const srcPath = join(publicDir, relPath);
      if (!existsSync(srcPath)) {
        if (castItem.optional) {
          skippedOptional.push({
            pack: layerName,
            relPath,
            reason: "not present in source film",
          });
          continue;
        }
        throw new UsageError(`missing required cast GLB "${relPath}" in ${publicDir}`);
      }
      copyPlans.push({
        targetPack: layerName,
        relPath,
        srcPath,
        destPath: join(layerDestRoot, relPath),
        ...(meta ? { ledger: { dirRel: "cast", key: `${castItem.name}.glb`, meta } } : {}),
      });
      if (castItem.licenseFile) {
        const licKey = `${layerName}|${castItem.licenseFile}`;
        if (!seenLicenseFiles.has(licKey)) {
          seenLicenseFiles.add(licKey);
          assertSafeRelPath(castItem.licenseFile, layerName);
          const licSrc = join(publicDir, castItem.licenseFile);
          if (existsSync(licSrc)) {
            copyPlans.push({
              targetPack: layerName,
              relPath: castItem.licenseFile,
              srcPath: licSrc,
              destPath: join(layerDestRoot, castItem.licenseFile),
            });
          } else if (!castItem.optional) {
            throw new UsageError(`missing cast license file "${castItem.licenseFile}" in ${publicDir}`);
          }
        }
      }
    }
  }

  const exported: { pack: string; relPath: string; bytes: number; sha256: string }[] = [];
  const ledgerByPack = new Map<string, { files: any[]; sources: Record<string, Record<string, PackSourceMeta>> }>();

  for (const plan of copyPlans) {
    const srcSize = statSync(plan.srcPath).size;
    const srcHash = sha256File(plan.srcPath);
    const sameAlready =
      existsSync(plan.destPath) &&
      statSync(plan.destPath).size === srcSize &&
      sha256File(plan.destPath) === srcHash;
    if (!sameAlready) {
      copyFileAtomic(plan.srcPath, plan.destPath);
    }
    exported.push({
      pack: plan.targetPack,
      relPath: plan.relPath,
      bytes: srcSize,
      sha256: srcHash,
    });
    const bag = ledgerByPack.get(plan.targetPack) ?? { files: [], sources: {} };
    bag.files.push({ relPath: plan.relPath, bytes: srcSize, sha256: srcHash });
    if (plan.ledger) {
      bag.sources[plan.ledger.dirRel] ??= {};
      bag.sources[plan.ledger.dirRel]![plan.ledger.key] = plan.ledger.meta;
    }
    ledgerByPack.set(plan.targetPack, bag);
  }

  for (const layer of layers) {
    const packDir = join(storage.packsRoot, layer.packName);
    mkdirSync(packDir, { recursive: true });
    const bag = ledgerByPack.get(layer.packName) ?? { files: [], sources: {} };
    writeAtomic(
      join(packDir, "pack-ledger.json"),
      `${JSON.stringify(
        {
          pack: layer.packName,
          includes: layer.manifest.includes ?? [],
          exportedAt: new Date().toISOString(),
          fromFilm: relative(ROOT, film).replaceAll("\\", "/"),
          files: bag.files,
          sources: bag.sources,
        },
        null,
        2,
      )}\n`,
    );
  }

  return {
    pack: packName,
    from: relative(ROOT, film).replaceAll("\\", "/") || film,
    packsRoot: storage.packsRoot,
    usingFallback: storage.usingFallback,
    exported,
    skippedOptional,
  };
}

export type PackInstallReport = {
  pack: string;
  film: string;
  packsRoot: string;
  installedAssets: { id: string; loadPath: string; downloaded: boolean }[];
  installedCast: { name: string; file: string; copied: boolean }[];
  installedLocal: { relPath: string; copied: boolean }[];
  skipped: { item: string; reason: string }[];
  verifiedFiles: number;
};

const ROCKETBOX_BUILD_TIMEOUT_MS = 10 * 60_000;
const ROCKETBOX_BUILD_MAX_BUFFER = 16 * 1024 * 1024;

export function defaultBuildRocketbox(
  name: string,
  film: string,
  spawnFn: typeof spawnSync = spawnSync,
) {
  const res = spawnFn("bun", [join(ROOT, "scripts", "real-cast.ts"), name, "--film", film], {
    encoding: "utf8",
    windowsHide: true,
    timeout: ROCKETBOX_BUILD_TIMEOUT_MS,
    maxBuffer: ROCKETBOX_BUILD_MAX_BUFFER,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(
      `real-cast ${name} failed (exit ${res.status}): ${(res.stderr || res.stdout || "").trim()}`,
    );
  }
}

const inside = (under: string, path: string) =>
  relative(under || ".", path).replaceAll("\\", "/");

function worldPart(world: string, part: string, worldsDir: string): WorldPartRecord {
  const file = join(worldsDir, world, "parts.json");
  if (!existsSync(file)) throw new Error(`pack "${world}" has no parts: --part is for the places in film-worlds`);
  const parts = parseJsonSafe(readFileSync(file, "utf8")) as Record<string, WorldPartRecord>;
  if (!Object.hasOwn(parts, part)) {
    throw new Error(`"${world}" has no part "${part}": bun run find <word> --kind prop lists film-worlds:${world}:<part>`);
  }
  return parts[part]!;
}

function keepFiles(layers: PackResolvedLayer[], world: string, files: readonly string[]): PackResolvedLayer[] {
  const unclaimed = new Set(files);
  const claim = (match: (file: string) => boolean) => {
    const hits = files.filter(match);
    for (const hit of hits) unclaimed.delete(hit);
    return hits.length > 0;
  };
  const kept = layers.map(({ packName, manifest }) => {
    const under = manifest.installUnder ?? "";
    const named = manifest.local?.filter((l) => claim((f) => f === l.relPath));
    const folders = new Set(named?.map((l) => dirname(l.relPath)));
    const licenses = manifest.local?.filter((l) => l.skipLedger && folders.has(dirname(l.relPath)) && !named?.includes(l));
    return {
      packName,
      manifest: {
        ...manifest,
        assets: manifest.assets?.filter((a) => {
          const folder = `${inside(under, a.dir ?? "")}/${a.rename}/`;
          return claim((f) => f.startsWith(folder));
        }),
        cast: manifest.cast?.filter((c) => claim((f) => f === `cast/${c.name}.glb`)),
        local: [...(named ?? []), ...(licenses ?? [])],
        clips: manifest.clips?.filter((c) => claim((f) => f === inside(under, `${CLIP_DIR}/${c.file}`))),
      },
    };
  });
  if (unclaimed.size) {
    throw new Error(`pack "${world}" does not carry these files; pack it again (bun run real-asset pack export ${world} --from <film>):\n${[...unclaimed].map((f) => `  - ${f}`).join("\n")}`);
  }
  return kept;
}

export async function installPack(
  packName: string,
  opts: { film?: string; skipFab?: boolean; part?: string; areas?: readonly string[] } = {},
  env: PackRuntimeEnv = {},
): Promise<PackInstallReport> {
  if (!env.getAsset) {
    throw new Error("installPack requires getAsset runner");
  }
  const packsDir = env.packsDir ?? PACKS_DIR;
  const film = needFilm(resolve(opts.film ?? process.cwd()), { warnProtected: false });
  const publicDir = join(film, "assets", "public");
  mkdirSync(publicDir, { recursive: true });
  const storage = resolvePacksStorage(env);
  const whole = expandPackLayers(packName, packsDir);
  const worldsDir = env.worldsDir ?? WORLDS_DIR;
  const pieces = [...(opts.part ? [worldPart(packName, opts.part, worldsDir)] : []), ...(opts.areas ? worldAreas(packName, opts.areas, worldsDir) : [])];
  const layers = pieces.length ? keepFiles(whole, packName, [...new Set(pieces.flatMap((p) => p.files))]) : whole;

  const assetList: { spec: PackAssetSpec; pack: string }[] = [];
  const assetIndex = new Map<string, number>();
  const castList: { spec: PackCastSpec; pack: string }[] = [];
  const seenCast = new Set<string>();
  const localList: { spec: PackLocalSpec; pack: string; under: string }[] = [];
  const seenLocal = new Set<string>();

  for (const layer of layers) {
    for (const a of layer.manifest.assets ?? []) {
      const key = `${a.id}|${a.rename ?? ""}|${a.dir ?? ""}`;
      const idx = assetIndex.get(key);
      if (idx === undefined) {
        assetIndex.set(key, assetList.length);
        assetList.push({ spec: a, pack: layer.packName });
      } else {
        const prev = assetList[idx]!;
        assetList[idx] = {
          pack: prev.pack,
          spec: {
            ...prev.spec,
            slim: Boolean(prev.spec.slim || a.slim),
            optional: Boolean(prev.spec.optional && a.optional),
            res: prev.spec.res ?? a.res,
          },
        };
      }
    }
    for (const c of layer.manifest.cast ?? []) {
      if (!seenCast.has(c.name)) {
        seenCast.add(c.name);
        castList.push({ spec: c, pack: layer.packName });
      }
    }
    const under = layer.manifest.installUnder ?? "";
    for (const l of layer.manifest.local ?? []) {
      const at = join(under, l.relPath);
      if (!seenLocal.has(at)) {
        seenLocal.add(at);
        localList.push({ spec: l, pack: layer.packName, under });
      }
    }
  }

  const installedAssets: PackInstallReport["installedAssets"] = [];
  const installedCast: PackInstallReport["installedCast"] = [];
  const installedLocal: PackInstallReport["installedLocal"] = [];
  const skipped: PackInstallReport["skipped"] = [];
  const requiredOutputs: string[] = [];

  for (const { spec } of assetList) {
    if (spec.id.startsWith("fab:") && opts.skipFab) {
      skipped.push({ item: spec.id, reason: "--skip-fab" });
      continue;
    }
    try {
      const report = await env.getAsset(spec.id, {
        film,
        res: spec.res,
        as: spec.rename,
        dir: spec.dir,
        slim: spec.slim,
        allowShareAlike: spec.shareAlike,
        skipExisting: true,
      });
      installedAssets.push({
        id: spec.id,
        loadPath: report.loadPath,
        downloaded: report.downloaded,
      });
      if (!spec.optional) {
        requiredOutputs.push(join(publicDir, report.loadPath));
      }
    } catch (err) {
      if (spec.optional) {
        skipped.push({
          item: spec.id,
          reason: err instanceof Error ? err.message : String(err),
        });
        continue;
      }
      throw err;
    }
  }

  const clips = new Map(layers.flatMap((l) => l.manifest.clips ?? []).map((c) => [c.file, c]));
  for (const clip of clips.values()) {
    const got = await env.getAsset(clip.id, { film, dir: CLIP_DIR, inPlace: clip.inPlace, skipExisting: true });
    installedAssets.push({ id: clip.id, loadPath: got.loadPath, downloaded: got.downloaded });
    requiredOutputs.push(join(publicDir, CLIP_DIR, clip.file));
  }

  const copiedLicenseFiles = new Set<string>();
  const buildRocketbox = env.buildRocketbox ?? defaultBuildRocketbox;
  for (const { spec, pack } of castList) {
    const relPath = `cast/${spec.name}.glb`;
    const destPath = join(publicDir, relPath);
    const srcFromPack = resolvePackFileInStorage([pack, packName], relPath, storage);
    let copied = false;

    if (srcFromPack) {
      const srcSize = statSync(srcFromPack).size;
      if (!existsSync(destPath) || statSync(destPath).size !== srcSize) {
        copyFileAtomic(srcFromPack, destPath);
        copied = true;
      }
      if (spec.sourceMeta) {
        mergeLedgerEntry(join(publicDir, "cast"), `${spec.name}.glb`, spec.sourceMeta);
      }
    } else if (!existsSync(destPath)) {
      if (spec.build) {
        try {
          buildRocketbox(spec.build, film);
          copied = true;
        } catch (err) {
          if (spec.optional) {
            skipped.push({
              item: relPath,
              reason: err instanceof Error ? err.message : String(err),
            });
            continue;
          }
          throw err;
        }
      } else if (spec.optional) {
        skipped.push({ item: relPath, reason: "missing from shelf pack" });
        continue;
      } else {
        throw new UsageError(
          `missing cast GLB "${relPath}" in ${storage.packsRoot}: run bun run real-asset pack export ${pack} --from <filmDir>`,
        );
      }
    }

    if (spec.licenseFile && !copiedLicenseFiles.has(spec.licenseFile)) {
      copiedLicenseFiles.add(spec.licenseFile);
      assertSafeRelPath(spec.licenseFile, pack);
      const licSrc = resolvePackFileInStorage([pack, packName], spec.licenseFile, storage);
      const licDest = join(publicDir, spec.licenseFile);
      if (licSrc && (!existsSync(licDest) || statSync(licDest).size !== statSync(licSrc).size)) {
        copyFileAtomic(licSrc, licDest);
      }
      if (!spec.optional) {
        requiredOutputs.push(licDest);
      }
    }

    installedCast.push({ name: spec.name, file: relPath, copied });
    if (!spec.optional) requiredOutputs.push(destPath);
  }

  for (const { spec, pack, under } of localList) {
    const restricted = isRestrictedAssetMeta(spec.sourceMeta, spec.relPath);
    if (restricted) {
      throw new UsageError(`refusing restricted local asset "${spec.relPath}": ${restricted}`);
    }
    const srcPath = resolvePackFileInStorage([pack, packName], spec.relPath, storage);
    const installed = join(under, spec.relPath).replaceAll("\\", "/");
    const destPath = join(publicDir, installed);
    if (!srcPath) {
      if (existsSync(destPath)) {
        if (!spec.skipLedger) {
          const { dirRel, key } = ledgerLocationForLocal(spec);
          mergeLedgerEntry(join(publicDir, under, dirRel), key, spec.sourceMeta);
        }
        installedLocal.push({ relPath: installed, copied: false });
        if (!spec.optional) requiredOutputs.push(destPath);
        continue;
      }
      if (spec.optional) {
        skipped.push({ item: spec.relPath, reason: "missing from shelf pack" });
        continue;
      }
      throw new UsageError(
        `missing local asset "${spec.relPath}" in ${storage.packsRoot}: run bun run real-asset pack export ${pack} --from <filmDir>`,
      );
    }
    const srcSize = statSync(srcPath).size;
    let copied = false;
    if (!existsSync(destPath) || statSync(destPath).size !== srcSize || sha256File(destPath) !== sha256File(srcPath)) {
      copyFileAtomic(srcPath, destPath);
      copied = true;
    }
    if (!spec.skipLedger) {
      const { dirRel, key } = ledgerLocationForLocal(spec);
      mergeLedgerEntry(join(publicDir, under, dirRel), key, spec.sourceMeta);
    }
    installedLocal.push({ relPath: installed, copied });
    if (!spec.optional) requiredOutputs.push(destPath);
  }

  const uniqueRequired = [...new Set(requiredOutputs)];
  const missing = uniqueRequired.filter((p) => !existsSync(p));
  if (missing.length) {
    throw new Error(
      `pack "${packName}" verification failed, missing files:\n${missing.map((m) => `  - ${relative(film, m)}`).join("\n")}`,
    );
  }

  return {
    pack: packName,
    film: relative(ROOT, film).replaceAll("\\", "/") || film,
    packsRoot: storage.packsRoot,
    installedAssets,
    installedCast,
    installedLocal,
    skipped,
    verifiedFiles: uniqueRequired.length,
  };
}
