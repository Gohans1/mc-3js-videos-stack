import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join } from "node:path";

import { contactSheet } from "../real-asset/look";
import { type License, licenseOf } from "./license";
import type { Avatar } from "./rocketbox";

export const MPFB_KINDS = ["clothes", "hair", "skins", "eyebrows", "teeth"] as const;
export type MpfbKind = (typeof MPFB_KINDS)[number];
export const LOOK_MAX = 36;

export type CastListEntry = {
  name: string;
  who: string;
  source: "recipe" | "rocketbox";
  group?: string;
  avatar?: Avatar;
};

export type MpfbAsset = {
  kind: MpfbKind;
  name: string;
  author: string;
  license: string | null;
  rawLicense: string;
  ok: boolean;
  tags: string[];
  thumb?: string;
};

const normalizeWords = (words: string[]) =>
  words.map((w) => w.trim().toLowerCase()).filter(Boolean);

const WHOLE_WORDS = new Set(["male", "female", "man", "woman"]);

function hasTerms(text: string, terms: string[]): boolean {
  const haystack = text.toLowerCase();
  const words = new Set(haystack.split(/[^a-z]+/));
  return terms.every((t) => (WHOLE_WORDS.has(t) ? words.has(t) : haystack.includes(t)));
}

export function filterCastList(entries: CastListEntry[], words: string[]): CastListEntry[] {
  const terms = normalizeWords(words);
  if (!terms.length) return entries;
  return entries.filter((entry) =>
    hasTerms(`${entry.name} ${entry.group ?? ""} ${entry.who}`, terms),
  );
}

function compareVersionsDesc(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10));
  const pb = b.split(".").map((n) => Number.parseInt(n, 10));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = Number.isFinite(pa[i]) ? pa[i]! : -1;
    const nb = Number.isFinite(pb[i]) ? pb[i]! : -1;
    if (na !== nb) return nb - na;
  }
  return b.localeCompare(a);
}

export function findMpfbDataDir(opts?: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
}): string | undefined {
  const env = opts?.env ?? process.env;
  const platform = opts?.platform ?? process.platform;
  const home = opts?.home ?? homedir();

  if (env.MPFB_DATA && existsSync(env.MPFB_DATA)) return env.MPFB_DATA;

  const blenderBase =
    platform === "win32"
      ? join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Blender Foundation", "Blender")
      : platform === "darwin"
        ? join(home, "Library", "Application Support", "Blender")
        : join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "blender");

  if (!existsSync(blenderBase)) return undefined;

  const versions = readdirSync(blenderBase, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort(compareVersionsDesc);

  for (const ver of versions) {
    const candidate = join(blenderBase, ver, "extensions", ".user", "user_default", "mpfb", "data");
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function parseMpfbHeader(text: string): {
  author: string;
  rawLicense: string;
  license: License | undefined;
  tags: string[];
} {
  let author = "unknown";
  let rawLicense = "unknown";
  const tagSet = new Set<string>();
  let inHeader = true;

  for (const line of text.split(/\r?\n/)) {
    if (inHeader && line.startsWith("#")) {
      if (line.includes("explicitly released as CC0")) rawLicense = "CC0";
      const trimmed = line.slice(1).trim();
      const sp = trimmed.indexOf(" ");
      const key = (sp === -1 ? trimmed : trimmed.slice(0, sp)).replace(/:$/, "");
      const value = sp === -1 ? "" : trimmed.slice(sp + 1).trim();
      if (key === "author") {
        if (value) author = value;
      } else if (key === "license") {
        if (value) rawLicense = value;
      } else {
        const cc0By = /^(.+?)\s+-\s+CC0$/i.exec(trimmed);
        if (cc0By) {
          if (author === "unknown") author = cc0By[1]!.trim();
          if (rawLicense === "unknown") rawLicense = "CC0";
        }
      }
      continue;
    }
    inHeader = false;
    if (line.startsWith("tag ")) {
      const tag = line.slice(4).trim();
      if (tag) tagSet.add(tag);
    }
  }

  return {
    author,
    rawLicense,
    license: licenseOf(rawLicense),
    tags: [...tagSet],
  };
}

export type MpfbPreflightRecipe = {
  skin: string;
  assets: readonly [string, string][];
};

function findMpfbAssetFile(
  dataDir: string,
  subdir: string,
  name: string,
  ext: string,
): string | undefined {
  if (!subdir || !name || /[/\\]|\.\./.test(subdir) || /[/\\]|\.\./.test(name)) return undefined;
  const direct = join(dataDir, subdir, name, `${name}.${ext}`);
  if (existsSync(direct)) return direct;
  const flat = join(dataDir, subdir, `${name}.${ext}`);
  if (existsSync(flat)) return flat;
  const kindDir = join(dataDir, subdir);
  if (!existsSync(kindDir)) return undefined;
  const target = `${name}.${ext}`;
  const stack = [kindDir];
  while (stack.length) {
    const dir = stack.pop()!;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) stack.push(join(dir, entry.name));
      else if (entry.isFile() && entry.name === target) return join(dir, entry.name);
    }
  }
  return undefined;
}

export function preflightMpfbRecipes(
  dataDir: string,
  people: readonly [string, MpfbPreflightRecipe][],
): string[] {
  const issues: string[] = [];
  for (const [person, recipe] of people) {
    const missing: string[] = [];
    const blocked: string[] = [];
    const specs: [string, string, string][] = [
      ["skins", recipe.skin, "mhmat"],
      ...recipe.assets.map(([subdir, assetName]): [string, string, string] => [
        subdir,
        assetName,
        "mhclo",
      ]),
    ];
    for (const [subdir, assetName, ext] of specs) {
      const ref = `${subdir}/${assetName}`;
      const file = findMpfbAssetFile(dataDir, subdir, assetName, ext);
      if (!file) {
        missing.push(ref);
        continue;
      }
      const parsed = parseMpfbHeader(readFileSync(file, "utf8"));
      if (!parsed.license) blocked.push(`${ref} (${parsed.rawLicense})`);
    }
    if (missing.length) issues.push(`${person}: missing ${missing.join(", ")} in MPFB assets`);
    if (blocked.length)
      issues.push(
        `${person}: ${blocked.join(", ")} name no CC0 or CC-BY license in their .mhclo/.mhmat header`,
      );
  }
  return issues;
}

export function scanMpfbAssets(
  dataDir: string,
  kinds: readonly MpfbKind[] = MPFB_KINDS,
): MpfbAsset[] {
  const out: MpfbAsset[] = [];
  for (const kind of kinds) {
    const kindDir = join(dataDir, kind);
    if (!existsSync(kindDir)) continue;
    const ext = kind === "skins" ? "mhmat" : "mhclo";
    const found: Array<{ name: string; dir: string; specFile: string }> = [];
    const stack = [kindDir];
    while (stack.length) {
      const dir = stack.pop()!;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          stack.push(join(dir, entry.name));
        } else if (entry.isFile() && entry.name.endsWith(`.${ext}`)) {
          const name = entry.name.slice(0, -(ext.length + 1));
          found.push({ name, dir, specFile: join(dir, entry.name) });
        }
      }
    }
    found.sort((a, b) => a.name.localeCompare(b.name) || a.dir.localeCompare(b.dir));
    const seen = new Set<string>();
    for (const item of found) {
      if (seen.has(item.name)) continue;
      seen.add(item.name);
      const parsed = parseMpfbHeader(readFileSync(item.specFile, "utf8"));
      const thumbPath = join(item.dir, `${item.name}.thumb`);
      out.push({
        kind,
        name: item.name,
        author: parsed.author,
        license: parsed.license?.name ?? null,
        rawLicense: parsed.rawLicense,
        ok: Boolean(parsed.license),
        tags: parsed.tags,
        ...(existsSync(thumbPath) ? { thumb: thumbPath } : {}),
      });
    }
  }
  return out;
}

export function filterMpfbAssets(
  assets: MpfbAsset[],
  words: string[],
  opts?: { includeBlocked?: boolean },
): { items: MpfbAsset[]; hiddenBlocked: number } {
  const terms = normalizeWords(words);
  const matched = terms.length
    ? assets.filter((a) => hasTerms(`${a.kind} ${a.name} ${a.tags.join(" ")} ${a.author}`, terms))
    : assets;

  if (opts?.includeBlocked) return { items: matched, hiddenBlocked: 0 };

  const items: MpfbAsset[] = [];
  let hiddenBlocked = 0;
  for (const a of matched) {
    if (a.ok) items.push(a);
    else hiddenBlocked++;
  }
  return { items, hiddenBlocked };
}

const SHEET_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

function imageExtFor(path: string): string {
  const ext = extname(path).toLowerCase();
  if (SHEET_EXTS.has(ext)) return ext;
  const buf = readFileSync(path);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return ".jpg";
  return ".png";
}

export function buildCastSheet(
  root: string,
  pictures: { id: string; path: string }[],
  outDir: string,
): string[] {
  if (!pictures.length) return [];
  const stageDir = join(outDir, "_stage");
  const staged = pictures.map((pic, idx) => {
    const ext = extname(pic.path).toLowerCase();
    if (SHEET_EXTS.has(ext)) return { id: pic.id, path: pic.path, row: idx + 1 };
    mkdirSync(stageDir, { recursive: true });
    const stagedPath = join(
      stageDir,
      `${String(idx + 1).padStart(2, "0")}${imageExtFor(pic.path)}`,
    );
    copyFileSync(pic.path, stagedPath);
    return { id: pic.id, path: stagedPath, row: idx + 1 };
  });
  return contactSheet(root, staged, outDir);
}

export function parseAssetsArgs(
  argv: string[],
  positionals: string[],
): { kind: string | undefined; words: string[] } {
  const flagIdx = argv.findIndex((a) => a === "--assets" || a === "--wardrobe");
  const next = flagIdx >= 0 ? argv[flagIdx + 1] : undefined;
  if (next && !/^--?[a-z]/i.test(next)) {
    const posIdx = positionals.indexOf(next);
    if (posIdx >= 0) {
      const words = [...positionals.slice(0, posIdx), ...positionals.slice(posIdx + 1)];
      return { kind: next, words };
    }
  }
  const [kind, ...words] = positionals;
  return { kind, words };
}

export function lookSummary(sheets: string[], pictured: number, left: number): string {
  return [
    ...sheets.map((s) => `sheet: ${s}`),
    `${pictured} pictures, numbered across shown thumbnails (entries without previews are skipped; each tile carries its id)${left ? `; ${left} more not shown, narrow the words` : ""}: open the sheet to look`,
  ].join("\n");
}
