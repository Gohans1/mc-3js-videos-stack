import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cliArgs } from "../packages/live-studio/src/cli.mjs";
import { partPath, renameWithRetrySync, writeAtomic } from "./real-asset/ledger.ts";
import { LOCAL } from "./vault.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_OPTICS_MANIFEST = resolve(HERE, "real-asset", "stock", "optics.json");

export const OPTICS_ASSET_GROUPS = ["gobos", "ies", "luts", "optics"] as const;
export const OPTICS_GROUPS = [...OPTICS_ASSET_GROUPS, "glsl-studies"] as const;
export type OpticsAssetGroup = (typeof OPTICS_ASSET_GROUPS)[number];
export type OpticsGroup = (typeof OPTICS_GROUPS)[number];

export interface OpticsAssetEntry {
  file: string;
  sourceUrl: string;
  bytes: number;
  sha256: string;
  license: string;
}

export interface OpticsGroupManifest {
  dir: string;
  license: string;
  source?: string;
  assets: OpticsAssetEntry[];
}

export interface GlslStudiesManifest {
  dir: string;
  repo: string;
  source: string;
  commit: string;
  license: string;
}

export interface OpticsManifest {
  groups: Record<OpticsAssetGroup, OpticsGroupManifest>;
  glslStudies: GlslStudiesManifest;
}

export interface StudyEntry {
  id: string;
  category: string;
  number: string;
  name: string;
  path: string;
  live: string;
  standalone: boolean;
  lines: number;
  liveLines: number;
  summary: string;
  tags: string[];
}

export interface StudiesIndex {
  source: string;
  license: string;
  count: number;
  categories: string[];
  studies: StudyEntry[];
}

export interface OpticsGroupResult {
  group: OpticsGroup;
  dir: string;
  ok: boolean;
  total: number;
  present: number;
  downloaded: number;
  missing: string[];
  mismatched: string[];
  indexCount?: number;
  error?: string;
}

export interface SetupOpticsResult {
  ok: boolean;
  checkOnly: boolean;
  local: string;
  groups: OpticsGroupResult[];
}

export type GitRunner = (args: string[], cwd: string) => { status: number; stderr: string; stdout: string };

const HELP = `Installs or checks MIT/CC0 lookdev optics, spectral LUTs, IES profiles, gobos, and GLSL studies in the local vault.

Usage (from the repo root):
  bun run setup:optics                                          install all 5 groups into vault/
  bun run setup:optics --only gobos,ies,luts,optics             install selected groups only
  bun run setup:optics --only glsl-studies                      clone/index vault/glsl-studies
  bun run setup:optics --check [--json]                         verify files and SHA-256 without downloading

Options:
  --only <groups>  Comma-separated subset of: ${OPTICS_GROUPS.join(", ")}
  --check          Verify without downloading or cloning
  --json           Print structured JSON summary to stdout`;

const SKIP_STUDY_DIRS = new Set([".git", ".github", "common", "tools", "previews", "node_modules"]);
const STUDY_FILE_RE = /^(\d{2})_([a-z0-9_]+)\.glsl$/;

const sha256File = (filePath: string): string =>
  createHash("sha256").update(new Uint8Array(readFileSync(filePath))).digest("hex");

const countLines = (text: string): number => {
  if (!text) return 0;
  return text.replace(/\r?\n$/, "").split(/\r?\n/).length;
};

const humanizeStem = (slug: string): string => {
  const words = slug.split("_").filter(Boolean);
  if (!words.length) return slug;
  const [first, ...rest] = words;
  return [first!.charAt(0).toUpperCase() + first!.slice(1), ...rest].join(" ");
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const extractTitlesFromMarkdown = (studiesDir: string, category: string): Map<string, string> => {
  const map = new Map<string, string>();
  const catDir = join(studiesDir, category);
  if (existsSync(catDir)) {
    const mdFiles = readdirSync(catDir).filter((f) => f === "README.md" || /^gallery-\d+\.md$/.test(f));
    const linkRe = /\[([^[\]\n]+)\]\((?:lib|animated)\/(\d{2}_[a-z0-9_]+)\.glsl\)/g;
    for (const md of mdFiles) {
      const content = readFileSync(join(catDir, md), "utf8");
      for (const match of content.matchAll(linkRe)) {
        const title = match[1]?.trim();
        const stem = match[2];
        if (title && stem && !title.startsWith("![")) map.set(stem, title);
      }
    }
  }
  const rootReadme = join(studiesDir, "README.md");
  if (existsSync(rootReadme)) {
    const content = readFileSync(rootReadme, "utf8");
    const rootRe = new RegExp(
      `\\[!\\[([^\\]]+)\\]\\([^)]+\\)\\]\\(${escapeRegExp(category)}/(?:lib|animated)/(\\d{2}_[a-z0-9_]+)\\.glsl\\)`,
      "g",
    );
    for (const match of content.matchAll(rootRe)) {
      const title = match[1]?.trim();
      const stem = match[2];
      if (title && stem && !map.has(stem)) map.set(stem, title);
    }
  }
  return map;
};

const extractSummary = (source: string, fallback: string): string => {
  const lines = source.split(/\r?\n/).slice(0, 24);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#version") || line.startsWith("precision ")) continue;
    if (!line.startsWith("//")) break;
    const text = line.replace(/^\/\/+\s*/, "").trim();
    if (!text) continue;
    if (/^credits?:/i.test(text)) continue;
    if (/^[=\-*#_~·\s]+$/.test(text)) continue;
    return text.slice(0, 180);
  }
  return fallback;
};

const extractTags = (category: string, name: string, summary: string): string[] => {
  const tokens = `${category} ${name} ${summary}`
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .match(/[a-z0-9]+/g);
  const set = new Set<string>();
  for (const tok of tokens ?? []) {
    if (tok.length >= 3) set.add(tok);
  }
  return [...set].sort();
};

export function loadOpticsManifest(manifestPath = DEFAULT_OPTICS_MANIFEST): OpticsManifest {
  return JSON.parse(readFileSync(manifestPath, "utf8")) as OpticsManifest;
}

export function hasStudyGlslFiles(studiesDir: string): boolean {
  if (!existsSync(studiesDir)) return false;
  for (const entry of readdirSync(studiesDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP_STUDY_DIRS.has(entry.name)) continue;
    const libDir = join(studiesDir, entry.name, "lib");
    if (!existsSync(libDir)) continue;
    if (readdirSync(libDir).some((f) => STUDY_FILE_RE.test(f) && !f.startsWith("00_"))) return true;
  }
  return false;
}

export function buildGlslStudiesIndex(
  studiesDir: string,
  meta: { source?: string; license?: string } = {},
): StudiesIndex {
  const categories: string[] = [];
  const studies: StudyEntry[] = [];
  if (existsSync(studiesDir)) {
    const dirs = readdirSync(studiesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !SKIP_STUDY_DIRS.has(d.name))
      .map((d) => d.name)
      .sort();
    for (const category of dirs) {
      const libDir = join(studiesDir, category, "lib");
      if (!existsSync(libDir)) continue;
      const glslFiles = readdirSync(libDir)
        .filter((f) => STUDY_FILE_RE.test(f) && !f.startsWith("00_"))
        .sort();
      if (!glslFiles.length) continue;
      categories.push(category);
      const titles = extractTitlesFromMarkdown(studiesDir, category);
      for (const file of glslFiles) {
        const match = STUDY_FILE_RE.exec(file)!;
        const number = match[1]!;
        const slug = match[2]!;
        const stem = `${number}_${slug}`;
        const relPath = `${category}/lib/${file}`;
        const absPath = join(studiesDir, relPath);
        const source = readFileSync(absPath, "utf8");
        const lines = countLines(source);
        const animatedRel = `${category}/animated/${file}`;
        const animatedAbs = join(studiesDir, animatedRel);
        const standalone = source.trimStart().startsWith("#version") || !existsSync(animatedAbs);
        const live = standalone ? relPath : animatedRel;
        const liveLines = live === relPath ? lines : countLines(readFileSync(animatedAbs, "utf8"));
        const name = titles.get(stem) ?? humanizeStem(slug);
        const summary = extractSummary(source, name);
        studies.push({
          id: `${category}/${number}`,
          category,
          number,
          name,
          path: relPath,
          live,
          standalone,
          lines,
          liveLines,
          summary,
          tags: extractTags(category, name, summary),
        });
      }
    }
  }
  return {
    source: meta.source ?? "https://github.com/gokayfem/glsl-studies",
    license: meta.license ?? "MIT",
    count: studies.length,
    categories,
    studies,
  };
}

export function writeGlslStudiesIndex(
  studiesDir: string,
  meta: { source?: string; license?: string } = {},
): StudiesIndex {
  const index = buildGlslStudiesIndex(studiesDir, meta);
  const indexPath = join(studiesDir, "index.json");
  writeAtomic(indexPath, `${JSON.stringify(index, null, 2)}\n`);
  return index;
}

const defaultGitRunner: GitRunner = (args, cwd) => {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    timeout: 600_000,
  });
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.error ? r.error.message : (r.stderr ?? ""),
  };
};

const writeAttribution = (dir: string, groupSpec: OpticsGroupManifest) => {
  const payload = {
    license: groupSpec.license,
    ...(groupSpec.source ? { source: groupSpec.source } : {}),
    assets: groupSpec.assets,
  };
  writeAtomic(join(dir, "ATTRIBUTION.json"), `${JSON.stringify(payload, null, 2)}\n`);
};

export async function installOpticsGroup(
  group: OpticsGroup,
  opts: {
    local?: string;
    manifest?: OpticsManifest;
    checkOnly?: boolean;
    fetchFn?: typeof fetch;
    gitRunner?: GitRunner;
    log?: (line: string) => void;
  } = {},
): Promise<OpticsGroupResult> {
  const local = opts.local ?? LOCAL;
  const manifest = opts.manifest ?? loadOpticsManifest();
  const checkOnly = opts.checkOnly ?? false;
  const fetchFn = opts.fetchFn ?? fetch;
  const gitRunner = opts.gitRunner ?? defaultGitRunner;
  const log = opts.log ?? console.log;

  if (group === "glsl-studies") {
    const spec = manifest.glslStudies;
    const targetDir = join(local, spec.dir);
    const indexPath = join(targetDir, "index.json");
    if (checkOnly) {
      if (existsSync(indexPath)) {
        try {
          const parsed = JSON.parse(readFileSync(indexPath, "utf8")) as Partial<StudiesIndex>;
          const count = typeof parsed.count === "number" ? parsed.count : 0;
          if (count > 0 && Array.isArray(parsed.studies)) {
            return {
              group,
              dir: targetDir,
              ok: true,
              total: count,
              present: count,
              downloaded: 0,
              missing: [],
              mismatched: [],
              indexCount: count,
            };
          }
        } catch {
          return {
            group,
            dir: targetDir,
            ok: false,
            total: 1,
            present: 0,
            downloaded: 0,
            missing: [],
            mismatched: ["index.json"],
          };
        }
      }
      return {
        group,
        dir: targetDir,
        ok: false,
        total: 1,
        present: 0,
        downloaded: 0,
        missing: [hasStudyGlslFiles(targetDir) ? "index.json" : "glsl-studies"],
        mismatched: [],
      };
    }

    mkdirSync(local, { recursive: true });
    let downloaded = 0;
    if (!existsSync(join(targetDir, ".git")) && !hasStudyGlslFiles(targetDir)) {
      log(`cloning ${spec.repo} into ${targetDir}`);
      const cloneRes = gitRunner(
        ["clone", "--filter=blob:none", "--depth", "1", spec.repo, targetDir],
        local,
      );
      if (cloneRes.status !== 0) {
        rmSync(targetDir, { recursive: true, force: true });
        return {
          group,
          dir: targetDir,
          ok: false,
          total: 1,
          present: 0,
          downloaded: 0,
          missing: ["glsl-studies"],
          mismatched: [],
          error: `git clone failed: ${cloneRes.stderr.trim() || cloneRes.stdout.trim()}`,
        };
      }
      downloaded = 1;
      const head = gitRunner(["rev-parse", "HEAD"], targetDir).stdout.trim();
      if (spec.commit && head !== spec.commit) {
        const fetchRes = gitRunner(["fetch", "--depth", "1", "origin", spec.commit], targetDir);
        if (fetchRes.status !== 0) {
          const detail = fetchRes.stderr.trim() || fetchRes.stdout.trim() || `exit ${fetchRes.status}`;
          rmSync(targetDir, { recursive: true, force: true });
          return {
            group,
            dir: targetDir,
            ok: false,
            total: 1,
            present: 0,
            downloaded: 0,
            missing: ["glsl-studies"],
            mismatched: [],
            error: `git fetch pinned commit ${spec.commit} failed: ${detail}`,
          };
        }
        const checkoutRes = gitRunner(["checkout", "--detach", "FETCH_HEAD"], targetDir);
        if (checkoutRes.status !== 0) {
          const detail =
            checkoutRes.stderr.trim() || checkoutRes.stdout.trim() || `exit ${checkoutRes.status}`;
          rmSync(targetDir, { recursive: true, force: true });
          return {
            group,
            dir: targetDir,
            ok: false,
            total: 1,
            present: 0,
            downloaded: 0,
            missing: ["glsl-studies"],
            mismatched: [],
            error: `git checkout pinned commit ${spec.commit} failed: ${detail}`,
          };
        }
      }
    }

    const index = writeGlslStudiesIndex(targetDir, { source: spec.source, license: spec.license });
    log(`glsl-studies: indexed ${index.count} studies across ${index.categories.length} categories`);
    return {
      group,
      dir: targetDir,
      ok: index.count > 0,
      total: index.count,
      present: index.count,
      downloaded,
      missing: index.count > 0 ? [] : ["glsl-studies"],
      mismatched: [],
      indexCount: index.count,
    };
  }

  const groupSpec = manifest.groups[group];
  const dir = join(local, groupSpec.dir);
  const missing: string[] = [];
  const mismatched: string[] = [];
  let present = 0;
  let downloaded = 0;

  for (const asset of groupSpec.assets) {
    const dest = join(dir, asset.file);
    if (existsSync(dest)) {
      const size = statSync(dest).size;
      const hash = sha256File(dest);
      if (size === asset.bytes && hash === asset.sha256) {
        present++;
        continue;
      }
      if (checkOnly) {
        mismatched.push(asset.file);
        continue;
      }
    } else if (checkOnly) {
      missing.push(asset.file);
      continue;
    }

    mkdirSync(dirname(dest), { recursive: true });
    const partial = partPath(dest);
    try {
      const res = await fetchFn(asset.sourceUrl, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) {
        throw new Error(`${asset.sourceUrl} answered HTTP ${res.status}`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const actualHash = createHash("sha256").update(bytes).digest("hex");
      if (actualHash !== asset.sha256) {
        throw new Error(
          `${asset.file} SHA-256 mismatch (got ${actualHash}, expected ${asset.sha256})`,
        );
      }
      if (bytes.length !== asset.bytes) {
        throw new Error(
          `${asset.file} size mismatch (got ${bytes.length}, expected ${asset.bytes})`,
        );
      }
      writeFileSync(partial, bytes);
      renameWithRetrySync(partial, dest);
      downloaded++;
      present++;
    } catch (err) {
      rmSync(partial, { force: true });
      missing.push(asset.file);
      return {
        group,
        dir,
        ok: false,
        total: groupSpec.assets.length,
        present,
        downloaded,
        missing,
        mismatched,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (!checkOnly) {
    mkdirSync(dir, { recursive: true });
    writeAttribution(dir, groupSpec);
    log(`${group}: ${present}/${groupSpec.assets.length} verified (${downloaded} downloaded)`);
  }

  return {
    group,
    dir,
    ok: missing.length === 0 && mismatched.length === 0,
    total: groupSpec.assets.length,
    present,
    downloaded,
    missing,
    mismatched,
  };
}

export async function runSetupOptics(
  opts: {
    only?: OpticsGroup[];
    local?: string;
    manifest?: OpticsManifest;
    checkOnly?: boolean;
    fetchFn?: typeof fetch;
    gitRunner?: GitRunner;
    log?: (line: string) => void;
  } = {},
): Promise<SetupOpticsResult> {
  const local = opts.local ?? LOCAL;
  const manifest = opts.manifest ?? loadOpticsManifest();
  const checkOnly = opts.checkOnly ?? false;
  const selected = opts.only && opts.only.length ? opts.only : [...OPTICS_GROUPS];
  const groups: OpticsGroupResult[] = [];
  for (const group of selected) {
    groups.push(
      await installOpticsGroup(group, {
        local,
        manifest,
        checkOnly,
        fetchFn: opts.fetchFn,
        gitRunner: opts.gitRunner,
        log: opts.log,
      }),
    );
  }
  return {
    ok: groups.every((g) => g.ok),
    checkOnly,
    local,
    groups,
  };
}

if (import.meta.main) {
  const argv = cliArgs(HELP, ["--only GROUPS", "--check", "--json"], 0);
  let onlyArg: string | undefined;
  let checkOnly = false;
  let asJson = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") checkOnly = true;
    else if (a === "--json") asJson = true;
    else if (a === "--only") onlyArg = argv[++i];
  }
  const picked = (onlyArg !== undefined ? onlyArg.split(",") : [...OPTICS_GROUPS])
    .map((s) => s.trim())
    .filter(Boolean);
  const unknown = picked.filter((g) => !OPTICS_GROUPS.includes(g as OpticsGroup));
  if (unknown.length || !picked.length) {
    const bad = unknown.length ? unknown.join(", ") : JSON.stringify(onlyArg ?? "");
    console.error(`unknown optics group ${bad}: expected ${OPTICS_GROUPS.join(", ")}`);
    process.exit(2);
  }
  const log = asJson ? (line: string) => console.error(line) : console.log;
  const result = await runSetupOptics({
    only: picked as OpticsGroup[],
    checkOnly,
    log,
  });
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else if (checkOnly) {
    for (const g of result.groups) {
      const status = g.ok ? "ok" : "missing";
      const detail = g.ok
        ? `${g.present}/${g.total}`
        : `present ${g.present}/${g.total}${g.missing.length ? ` missing=${g.missing.length}` : ""}${g.mismatched.length ? ` mismatched=${g.mismatched.length}` : ""}`;
      console.log(`${g.group.padEnd(14)} ${status.padEnd(8)} ${detail}`);
    }
    if (!result.ok) {
      console.log("next: bun run setup:optics");
    }
  } else if (!result.ok) {
    const failed = result.groups.filter((g) => !g.ok);
    for (const g of failed) {
      console.error(`${g.group} failed: ${g.error ?? "incomplete"}`);
    }
    console.error(`next: bun run setup:optics --only ${failed.map((g) => g.group).join(",")}`);
  }
  process.exit(result.ok ? 0 : 1);
}
