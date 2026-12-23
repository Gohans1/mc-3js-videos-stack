import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveChrome } from "../src/chrome-path.mjs";

const PERF_DIR = dirname(fileURLToPath(import.meta.url));
export const STUDIO_ROOT = resolve(PERF_DIR, "..");
export const WORKTREE_ROOT = resolve(STUDIO_ROOT, "..", "..");

function findMainRepo() {
  if (process.env.MC_MAIN_REPO && existsSync(process.env.MC_MAIN_REPO)) {
    return resolve(process.env.MC_MAIN_REPO);
  }
  const sibling = resolve(WORKTREE_ROOT, "..", "gohans-monorepo-3js-mc");
  if (existsSync(join(sibling, "films"))) return sibling;
  if (existsSync(join(WORKTREE_ROOT, "films"))) return WORKTREE_ROOT;
  throw new Error("Could not locate main repo containing films/. Set MC_MAIN_REPO.");
}

export const MAIN_REPO = findMainRepo();
export const VAULT_ROOT = process.env.MC_VAULT_ROOT?.trim()
  ? resolve(process.env.MC_VAULT_ROOT.trim())
  : existsSync(join(WORKTREE_ROOT, "vault"))
    ? join(WORKTREE_ROOT, "vault")
    : join(MAIN_REPO, "vault");

export function resolveChromePath() {
  const candidates = [
    process.env.LIVE_PERF_CHROME,
    join(VAULT_ROOT, "tools/chrome-headless-shell/chrome-headless-shell.exe"),
    resolveChrome(WORKTREE_ROOT, undefined),
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error("No Chromium/Chrome executable found.");
}

export const DEFAULT_FIXTURE_FILM = "empty-pot";
export const fixtureDir = (film = DEFAULT_FIXTURE_FILM) => join(PERF_DIR, ".fixture", film);
export const FIXTURE_DIR = fixtureDir();
const EXCLUDE_DIRS = new Set(["node_modules", "renders", ".studio", "logs", "__pycache__"]);
const EXCLUDE_FILE_RE = /\.(?:sqlite-shm|sqlite-wal|tmp|lock)$/i;

function copyTree(srcDir, dstDir) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (EXCLUDE_DIRS.has(entry.name)) continue;
    const src = join(srcDir, entry.name);
    const dst = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(src, dst);
    } else if (entry.isFile()) {
      if (EXCLUDE_FILE_RE.test(entry.name)) continue;
      const dstStat = statSync(dst, { throwIfNoEntry: false });
      const srcStat = statSync(src, { throwIfNoEntry: false });
      if (!srcStat) continue;
      if (!dstStat || dstStat.size !== srcStat.size || Math.abs(dstStat.mtimeMs - srcStat.mtimeMs) > 2) {
        try {
          copyFileSync(src, dst);
        } catch (err) {
          if (
            dstStat &&
            (err?.code === "EBUSY" ||
              err?.code === "EPERM" ||
              err?.code === "EUNKNOWN" ||
              err?.errno === -4094)
          )
            continue;
          throw err;
        }
      }
    }
  }
}

function ensureFixtureNodeModules(fixtureDir, packageRoots) {
  const nmDir = join(fixtureDir, "node_modules");
  mkdirSync(nmDir, { recursive: true });
  const bunStore = join(WORKTREE_ROOT, "node_modules", ".bun");
  const bunEntries = existsSync(bunStore) ? readdirSync(bunStore) : [];
  const rootPkg = JSON.parse(readFileSync(join(WORKTREE_ROOT, "package.json"), "utf8"));
  const catalog = rootPkg?.workspaces?.catalog ?? {};

  const linkJunction = (linkPath, targetPath) => {
    mkdirSync(dirname(linkPath), { recursive: true });
    const existing = lstatSync(linkPath, { throwIfNoEntry: false });
    if (existing) {
      try {
        if (realpathSync(linkPath).toLowerCase() === realpathSync(targetPath).toLowerCase()) return;
      } catch {}
      if (existing.isSymbolicLink()) rmdirSync(linkPath);
      else rmSync(linkPath, { recursive: true, force: true });
    }
    symlinkSync(targetPath, linkPath, "junction");
  };

  for (const pkgName of [
    "live-studio",
    "film-stage",
    "film-kit",
    "mc-actor",
    "mc-assets",
    "real-actor",
  ]) {
    const target = (pkgName === "live-studio" ? [WORKTREE_ROOT] : packageRoots)
      .map((root) => join(root, "packages", pkgName))
      .find((dir) => existsSync(dir));
    if (target) linkJunction(join(nmDir, pkgName), target);
  }

  const catalogPkgs = [
    "@dimforge/rapier3d-compat",
    "block-model-renderer",
    "fflate",
    "math",
    "n8ao",
    "postprocessing",
    "three",
    "three-good-godrays",
  ];
  for (const pkgName of catalogPkgs) {
    const ver = typeof catalog[pkgName] === "string" ? catalog[pkgName].replace(/^[\^~]/, "") : "";
    const exactPrefix = ver ? `${pkgName.replace("/", "+")}@${ver}` : `${pkgName.replace("/", "+")}@`;
    const match =
      bunEntries.find((e) => e === exactPrefix || e.startsWith(`${exactPrefix}+`)) ??
      bunEntries.find((e) => e.startsWith(`${pkgName.replace("/", "+")}@`));
    if (!match) continue;
    const target = join(bunStore, match, "node_modules", ...pkgName.split("/"));
    if (existsSync(target)) {
      linkJunction(join(nmDir, ...pkgName.split("/")), target);
    }
  }
}

export function prepareFixture({ resetMutable = false, film = DEFAULT_FIXTURE_FILM } = {}) {
  const FIXTURE_DIR = fixtureDir(film);
  const srcFilm = join(MAIN_REPO, "films", film);
  if (!existsSync(srcFilm)) {
    throw new Error(`Missing source film fixture: ${srcFilm}`);
  }
  if (resetMutable && existsSync(FIXTURE_DIR)) {
    rmSync(join(FIXTURE_DIR, ".studio"), { recursive: true, force: true });
    rmSync(join(FIXTURE_DIR, "renders", "live"), { recursive: true, force: true });
    rmSync(join(FIXTURE_DIR, "renders", "chunks"), { recursive: true, force: true });
    rmSync(join(FIXTURE_DIR, "renders", "span_1-2.5.mp4"), { force: true });
  }
  copyTree(srcFilm, FIXTURE_DIR);
  ensureFixtureNodeModules(
    FIXTURE_DIR,
    film === DEFAULT_FIXTURE_FILM ? [WORKTREE_ROOT, MAIN_REPO] : [MAIN_REPO, WORKTREE_ROOT],
  );

  const srcDraftVideo = join(MAIN_REPO, "films", "cant-sleep-at-night", "renders", "draft_video.mp4");
  const dstDraftVideo = join(FIXTURE_DIR, "renders", "draft_video.mp4");
  if (existsSync(srcDraftVideo) && !existsSync(dstDraftVideo)) {
    mkdirSync(dirname(dstDraftVideo), { recursive: true });
    copyFileSync(srcDraftVideo, dstDraftVideo);
  }

  const pkgPath = join(FIXTURE_DIR, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  pkg["live-studio"] = {
    ...pkg["live-studio"],
    chrome: resolveChromePath(),
  };
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));

  return {
    projectDir: FIXTURE_DIR,
    vaultRoot: VAULT_ROOT,
    chromePath: resolveChromePath(),
    env: {
      ...process.env,
      LIVE_PROJECT: FIXTURE_DIR,
      MC_VAULT_ROOT: VAULT_ROOT,
    },
  };
}
