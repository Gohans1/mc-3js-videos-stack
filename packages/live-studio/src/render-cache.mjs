import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";

import { isPidAlive } from "./gpu-lock.mjs";

export const DEFAULT_RENDER_CACHE_KEEP = 4;

const RENDER_SEED_ENTRIES = [
  "render/page.ts",
  "render/asset-preview.ts",
  "render/spatial-samples.ts",
  "app/openfilm/render.ts",
  "src/edit.ts",
  "src/lips.ts",
  "src/beats.ts",
  "src/shutter.ts",
  "src/timing-state.mjs",
  "src/vite_film.mjs",
];

const STUDIO_ALIAS_TARGETS = new Map([
  ["live-studio/edit", "src/edit.ts"],
  ["live-studio/lips", "src/lips.ts"],
  ["live-studio/beats", "src/beats.ts"],
  ["live-studio/shutter", "src/shutter.ts"],
  ["live-studio/lab", "render/lab.ts"],
  ["live-studio/targets", "render/target.ts"],
]);

const RESOLVE_EXTS = ["", ".ts", ".tsx", ".mjs", ".js", ".mts", ".cjs", ".json"];
const INDEX_EXTS = [".ts", ".tsx", ".mjs", ".js"];
const TRANSPILER_BY_LOADER = new Map();
const FALLBACK_IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
const ORPHAN_RENDER_DIR_RE = /^live-studio-render-(\d+)$/;
const TMP_PID_RE = /^\.tmp-.+-(\d+)$/;
const IN_USE_RE = /^\.in-use-(\d+)$/;

const normalizePathKey = (p) => {
  const abs = resolve(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
};

const isInsideDir = (rootDir, candidate) => {
  const rel = relative(rootDir, candidate);
  if (!rel) return true;
  return !rel.startsWith("..") && !isAbsolute(rel);
};

const scanImportSpecifiers = (filePath, code) => {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".json" || ext === ".css") return [];
  if (typeof Bun !== "undefined" && typeof Bun.Transpiler === "function") {
    const loader =
      ext === ".tsx"
        ? "tsx"
        : ext === ".jsx"
          ? "jsx"
          : ext === ".ts" || ext === ".mts"
            ? "ts"
            : "js";
    let transpiler = TRANSPILER_BY_LOADER.get(loader);
    if (!transpiler) {
      transpiler = new Bun.Transpiler({ loader });
      TRANSPILER_BY_LOADER.set(loader, transpiler);
    }
    try {
      return transpiler.scanImports(code).map((entry) => entry.path);
    } catch {}
  }
  const specs = [];
  for (const match of code.matchAll(FALLBACK_IMPORT_RE)) {
    const spec = match[1] ?? match[2];
    if (spec) specs.push(spec);
  }
  return specs;
};

const resolveStudioImport = (studioRoot, fromFile, specifier) => {
  const aliased = STUDIO_ALIAS_TARGETS.get(specifier);
  if (aliased) {
    const full = resolve(studioRoot, aliased);
    return existsSync(full) ? full : null;
  }
  if (!specifier.startsWith(".")) return null;
  const base = resolve(dirname(fromFile), specifier);
  if (!isInsideDir(studioRoot, base)) return null;
  for (const ext of RESOLVE_EXTS) {
    const candidate = base + ext;
    if (candidate.endsWith(".d.ts")) continue;
    const st = statSync(candidate, { throwIfNoEntry: false });
    if (st?.isFile()) return candidate;
  }
  for (const ext of INDEX_EXTS) {
    const candidate = join(base, `index${ext}`);
    const st = statSync(candidate, { throwIfNoEntry: false });
    if (st?.isFile()) return candidate;
  }
  return null;
};

export const walkTransitiveStudioImports = (studioDir, seedFiles) => {
  const studioRoot = resolve(studioDir);
  const visited = new Set();
  const queue = [];
  for (const seed of seedFiles) {
    const full = resolve(seed);
    if (!isInsideDir(studioRoot, full)) continue;
    const st = statSync(full, { throwIfNoEntry: false });
    if (st?.isFile()) queue.push(full);
  }
  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    const rel = relative(studioRoot, current).replaceAll("\\", "/");
    if (
      rel.startsWith("node_modules/") ||
      rel.startsWith(".git/") ||
      rel.startsWith("renders/") ||
      rel.startsWith("test/")
    ) {
      continue;
    }
    visited.add(current);
    let code;
    try {
      code = readFileSync(current, "utf8");
    } catch {
      continue;
    }
    for (const spec of scanImportSpecifiers(current, code)) {
      const target = resolveStudioImport(studioRoot, current, spec);
      if (target && !visited.has(target)) queue.push(target);
    }
  }
  return [...visited].toSorted((a, b) => a.localeCompare(b));
};

export const computeRenderBuildInputs = (studioDir, { extraEntries = [] } = {}) => {
  const studioRoot = resolve(studioDir);
  const seeds = [
    ...RENDER_SEED_ENTRIES.map((rel) => join(studioRoot, rel)),
    ...extraEntries.map((entry) => resolve(entry)),
  ];
  return walkTransitiveStudioImports(studioRoot, seeds);
};

const walkSourceTree = (dir, skipPaths, visit) => {
  if (!existsSync(dir)) return;
  const skipSet = skipPaths ? new Set([...skipPaths].map(normalizePathKey)) : null;
  const walk = (currentDir) => {
    const entries = readdirSync(currentDir, { withFileTypes: true }).toSorted((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "renders") {
        continue;
      }
      const full = join(currentDir, entry.name);
      if (skipSet?.has(normalizePathKey(full))) continue;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) visit(full);
    }
  };
  walk(dir);
};

const statStamp = (file) => {
  const st = statSync(file, { throwIfNoEntry: false });
  return st ? `${st.size}|${Math.trunc(st.mtimeMs)}` : null;
};

export const hashDirectoryTree = (hasher, dir, { hashContents = false, skipPaths = null } = {}) => {
  walkSourceTree(dir, skipPaths, (full) => {
    if (hashContents) {
      hasher.update(`${full}\0`);
      hasher.update(readFileSync(full));
    } else {
      const stamp = statStamp(full);
      if (stamp) hasher.update(`${full}|${stamp}\n`);
    }
  });
};

export const sourceStamps = ({ contentDirs = [], statDirs = [], statFiles = [], skipPaths = null }) => {
  const stamps = new Map();
  for (const dir of statDirs) walkSourceTree(dir, skipPaths, (file) => stamps.set(file, statStamp(file)));
  for (const file of statFiles) stamps.set(file, statStamp(file));
  for (const dir of contentDirs)
    walkSourceTree(dir, skipPaths, (file) => {
      try {
        stamps.set(file, createHash("sha1").update(readFileSync(file)).digest("hex"));
      } catch {}
    });
  return stamps;
};

export const changedSources = (before, after) =>
  [...new Set([...before.keys(), ...after.keys()])]
    .filter((file) => before.get(file) !== after.get(file))
    .sort((a, b) => a.localeCompare(b));

export const touchRenderCacheEntry = (entryDir, when = new Date()) => {
  try {
    utimesSync(entryDir, when, when);
  } catch {}
  try {
    const meta = join(entryDir, ".render-meta.json");
    if (existsSync(meta)) utimesSync(meta, when, when);
  } catch {}
};

const entryMtimeMs = (entryDir) => {
  const meta = join(entryDir, ".render-meta.json");
  const st =
    statSync(meta, { throwIfNoEntry: false }) ?? statSync(entryDir, { throwIfNoEntry: false });
  return st?.mtimeMs ?? 0;
};

export const holdRenderCacheEntry = (entryDir, pid = process.pid) => {
  try {
    writeFileSync(join(entryDir, `.in-use-${pid}`), "");
  } catch {}
};

const heldByLiveJob = (entryDir, isAlive) => {
  let held = false;
  let names = [];
  try {
    names = readdirSync(entryDir);
  } catch {}
  for (const name of names) {
    const match = IN_USE_RE.exec(name);
    if (!match) continue;
    if (isAlive(Number(match[1]))) held = true;
    else
      try {
        rmSync(join(entryDir, name), { force: true });
      } catch {}
  }
  return held;
};

const sweepOrphanViteRenderDirs = (viteDir, isAlive, removed) => {
  if (!viteDir || !existsSync(viteDir)) return;
  for (const item of readdirSync(viteDir, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const match = ORPHAN_RENDER_DIR_RE.exec(item.name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (isAlive(pid)) continue;
    try {
      rmSync(join(viteDir, item.name), { recursive: true, force: true });
      removed.push(item.name);
    } catch {}
  }
};

export const pruneRenderCache = (
  cacheRoot,
  {
    keep = DEFAULT_RENDER_CACHE_KEEP,
    protect = [],
    staleTmpMs = 60 * 60_000,
    now = Date.now(),
    isAlive = isPidAlive,
    viteDir,
  } = {},
) => {
  const removed = [];
  const targetViteDir =
    viteDir !== undefined
      ? viteDir
      : cacheRoot && basename(dirname(cacheRoot)) === ".vite"
        ? dirname(cacheRoot)
        : null;
  sweepOrphanViteRenderDirs(targetViteDir, isAlive, removed);
  if (!cacheRoot || !existsSync(cacheRoot)) return removed;
  const protectedSet = new Set(protect.filter(Boolean));
  const entries = [];
  for (const item of readdirSync(cacheRoot, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const full = join(cacheRoot, item.name);
    if (item.name.startsWith(".tmp-")) {
      const pidMatch = TMP_PID_RE.exec(item.name);
      const st = statSync(full, { throwIfNoEntry: false });
      if (pidMatch ? !isAlive(Number(pidMatch[1])) : st && now - st.mtimeMs > staleTmpMs) {
        try {
          rmSync(full, { recursive: true, force: true });
          removed.push(item.name);
        } catch {}
      }
      continue;
    }
    entries.push({ name: item.name, full, mtimeMs: entryMtimeMs(full) });
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const limit = Math.max(1, keep);
  const kept = new Set();
  for (const entry of entries) {
    if (protectedSet.has(entry.name) || heldByLiveJob(entry.full, isAlive)) kept.add(entry.name);
  }
  for (const entry of entries) {
    if (kept.size >= limit) break;
    kept.add(entry.name);
  }
  for (const entry of entries) {
    if (kept.has(entry.name)) continue;
    try {
      rmSync(entry.full, { recursive: true, force: true });
      removed.push(entry.name);
    } catch {}
  }
  return removed;
};
