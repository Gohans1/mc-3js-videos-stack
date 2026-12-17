import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  watch as fsWatch,
  writeFileSync,
} from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  brotliCompress as brotliCb,
  constants,
  gzip as gzipCb,
} from "node:zlib";

import { attachChildToKillOnExit, killProcessTree } from "./kill-process.mjs";
import { OPENFILM_FILE, STUDIO } from "./openfilm-assets.mjs";
import {
  captureShellPlugin,
  composeFilmPage,
  filmBoundaryPlugin,
  filmOutputOf,
  isNewSharedModuleError,
  missingFilmExportsError,
  missingSharedExportsError,
  readShellState,
  sharedFacadesPlugin,
  shellFilmImportsPlugin,
  writeShellState,
} from "./page-film.mjs";
import { createFilmWorker } from "./page-film-worker.mjs";
import { isLockOrTempFile } from "./safe-fs.mjs";
import { workspacePackageSources } from "./workspace.mjs";

const BUILD_CLI = fileURLToPath(
  new URL("./page-build-cli.mjs", import.meta.url),
);
const DEFAULT_DEBOUNCE_MS = 120;
const CN_TABLES_IGNORE_MS = 300;
const PAGE_SIG_VERSION = "page-build-v2";
let buildSeq = 0;

export const resolveSourcemap = (env = process.env) =>
  env.LIVE_SOURCEMAP === "1";
export const resolveKeepNames = (env = process.env) =>
  env.LIVE_KEEP_NAMES === "1";

const CN_CSS = join(STUDIO, "app/index.css");
const CN_TABLES = join(STUDIO, "app/lib/cn-tables.ts");
let lastCheckedCssMtime = 0;
let cnBuildInFlight = null;

const normalizeLf = (text) => text.replaceAll("\r\n", "\n");
const cnTranspiler = globalThis.Bun?.Transpiler
  ? new globalThis.Bun.Transpiler({ loader: "ts", minifyWhitespace: true })
  : null;
const canonicalCn = (text) => {
  const lf = normalizeLf(text);
  try {
    return cnTranspiler ? cnTranspiler.transformSync(lf) : lf;
  } catch {
    return lf;
  }
};

export const syncCnTables = async ({
  cssPath = CN_CSS,
  outPath = CN_TABLES,
  cwd = STUDIO,
} = {}) => {
  const tmpDir = mkdtempSync(join(tmpdir(), "studio-cn-"));
  try {
    const { build: buildCn } = await import("cn/build");
    const tmpOut = join(tmpDir, basename(outPath));
    const { source } = await buildCn({
      cwd,
      css: cssPath,
      full: true,
      out: tmpOut,
    });
    let prev = null;
    try {
      prev = readFileSync(outPath, "utf8");
    } catch {}
    if (prev !== null && canonicalCn(prev) === canonicalCn(source))
      return false;
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, source);
    return true;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
};

const cnTablesPlugin = () => ({
  name: "live-studio:cn-tables",
  async buildStart() {
    let cssMtime = 0;
    try {
      cssMtime = statSync(CN_CSS).mtimeMs;
    } catch {
      return;
    }
    if (cssMtime <= lastCheckedCssMtime) return;
    let outMtime = 0;
    try {
      outMtime = statSync(CN_TABLES).mtimeMs;
    } catch {}
    if (cssMtime <= outMtime) {
      lastCheckedCssMtime = cssMtime;
      return;
    }
    await (cnBuildInFlight ??= syncCnTables().finally(() => {
      cnBuildInFlight = null;
    }));
    lastCheckedCssMtime = cssMtime;
  },
});

const importMapGuardPlugin = () => ({
  name: "live-studio:import-map-guard",
  transformIndexHtml: {
    order: "post",
    handler(html, ctx) {
      const asset = ctx.bundle?.["importmap.json"];
      if (asset?.type !== "asset") return html;
      const dangling = Object.entries(
        JSON.parse(
          typeof asset.source === "string"
            ? asset.source
            : new TextDecoder().decode(asset.source),
        ).imports ?? {},
      )
        .filter(([, url]) => !ctx.bundle[url.replace(/^\//, "")])
        .map(([specifier]) => specifier);
      if (dangling.length)
        throw new Error(
          `The import map points at files the build never wrote (${dangling.join(", ")}): import CSS from a JS module, not with a dynamic import of the .css file`,
        );
      return html;
    },
  },
});

const desktopPreloadPlugin = () => ({
  name: "live-studio:desktop-preload",
  transformIndexHtml: {
    order: "post",
    handler(html, ctx) {
      const bundle = ctx.bundle;
      if (!bundle) return html;
      const chunks = new Map();
      const entry = ctx.chunk ?? null;
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk") chunks.set(item.fileName, item);
      }
      if (!entry) return html;
      const base = new Set();
      const walkStatic = (name, into) => {
        const c = chunks.get(name);
        if (!c || into.has(name)) return;
        into.add(name);
        for (const dep of c.imports) walkStatic(dep, into);
      };
      walkStatic(entry.fileName, base);
      const collectBranch = (app) => {
        const direct = new Set();
        const vendor = new Set();
        const walkVendor = (name, seen) => {
          const c = chunks.get(name);
          if (!c || seen.has(name)) return;
          seen.add(name);
          if (/(?:^|\/)vendor-(?:react|ui)[-~]/.test(name) && !base.has(name))
            vendor.add(name);
          for (const dep of c.imports) walkVendor(dep, seen);
        };
        for (const name of base) {
          const c = chunks.get(name);
          if (!c) continue;
          for (const dyn of c.dynamicImports) {
            if (!app.test(dyn)) continue;
            const target = chunks.get(dyn);
            if (!target) continue;
            if (!base.has(dyn)) direct.add(dyn);
            for (const dep of target.imports) {
              if (!base.has(dep)) direct.add(dep);
            }
            walkVendor(dyn, new Set(base));
          }
        }
        const out = [];
        for (const name of new Set([...direct, ...vendor])) {
          out.push(`/${name}`);
        }
        return out;
      };
      const desktop = collectBranch(/(?:^|\/)App-/);
      const phone = collectBranch(/(?:^|\/)PhoneApp-/);
      if (!desktop.length && !phone.length) return html;
      const esc = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
      const tag = `<script>{const p=matchMedia("(pointer: coarse) and (max-width: 599px), (pointer: coarse) and (max-height: 599px)").matches?${esc(phone)}:${esc(desktop)};for(const h of p){const l=document.createElement("link");l.rel="modulepreload";l.crossOrigin="";l.href=h;document.head.appendChild(l)}}</script>`;
      return html.includes('<link rel="stylesheet"')
        ? html.replace(
            '<link rel="stylesheet"',
            () => `${tag}<link rel="stylesheet"`,
          )
        : html.replace("</head>", () => `${tag}</head>`);
    },
  },
});

const brotli = promisify(brotliCb),
  gzip = promisify(gzipCb);
// Q6 saves ~1% vs Q5 in the load eval at similar CPU cost; Q11 costs ~40x more CPU.
const BROTLI_OPTS = { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } };
const GZIP_OPTS = { level: 4 };
const gzipFast = (raw) =>
  typeof Bun !== "undefined" && typeof Bun.gzipSync === "function"
    ? Promise.resolve(Buffer.from(Bun.gzipSync(raw, GZIP_OPTS)))
    : gzip(raw, GZIP_OPTS);

const precompress = (outDir) => ({
  name: "live-studio-precompress",
  async writeBundle(_, bundle) {
    mkdirSync(join(outDir, ASSETS), { recursive: true });
    const now = new Date(),
      jobs = [];
    for (const [rel, item] of Object.entries(bundle)) {
      if (
        !rel.startsWith(`${ASSETS}/`) ||
        !/\.(?:js|mjs|css|svg|json)$/i.test(rel)
      )
        continue;
      const raw =
        item.type === "chunk"
          ? Buffer.from(item.code)
          : Buffer.from(item.source);
      if (raw.byteLength < 1024) continue;
      const base = join(outDir, rel),
        br = `${base}.br`,
        gz = `${base}.gz`;
      try {
        if (statSync(br).size > 0 && statSync(gz).size > 0) {
          utimesSync(br, now, now);
          utimesSync(gz, now, now);
          continue;
        }
      } catch {}
      jobs.push(
        Promise.all([
          brotli(raw, BROTLI_OPTS).then((b) => writeFile(br, b)),
          gzipFast(raw).then((g) => writeFile(gz, g)),
        ]),
      );
    }
    await Promise.all(jobs);
  },
});

export const ASSETS = "_studio";
const KEEP = 3600e3;
export const pathPattern = (f) =>
  new RegExp(
    `^${f
      .split(/[\\/]/)
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[\\\\/]")}$`,
    "i",
  );
const pathPrefixPattern = (d) =>
  new RegExp(
    `^${d
      .split(/[\\/]/)
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[\\\\/]")}(?:[\\\\/]|$)`,
    "i",
  );

const normalizePath = (p) => p.replaceAll("\\", "/");
const driveVariants = (p) =>
  /^[a-zA-Z]:/.test(p)
    ? [
        p,
        `${p[0].toUpperCase()}${p.slice(1)}`,
        `${p[0].toLowerCase()}${p.slice(1)}`,
      ]
    : [p];
const CORE_VENDOR_UI =
  /[\\/]node_modules[\\/](?:@base-ui[\\/]|@floating-ui[\\/]|@tanstack[\\/]|lucide-react[\\/]|zustand[\\/]|use-sync-external-store[\\/]|class-variance-authority[\\/]|clsx[\\/]|cn[\\/]|bezier-easing[\\/])/;
const VENDOR_THREE =
  /[\\/]node_modules[\\/](?:three|three-mesh-bvh|postprocessing|n8ao|three-good-godrays|gl-transitions)[\\/]/;
const VENDOR_MC_RENDER =
  /[\\/]node_modules[\\/](?:block-model-renderer|minerender|fflate|math|@inventivetalent[\\/]|crypto-js|events|jobqu)[\\/]/;
const STUDIO_CORE =
  /[\\/]packages[\\/]live-studio[\\/](?:app[\\/](?:core[\\/](?:afterPaint|events|storage|net|time|device|warmup|boot)\.ts|lib[\\/](?:utils|cn-tables)\.ts)|src[\\/](?:frame|contract-keys)\.ts)$/;
const STUDIO_STAGE = /\/packages\/(?:film-stage|film-kit|mc-assets)\//;
const BOOT_ENTRIES =
  /\/app\/(?:main\.tsx|App\.tsx|PhoneApp\.tsx|core\/doc\.ts|start\.ts)$/;

const createBootSplitter = (filmSrc) => {
  const filmPrefix = `${normalizePath(filmSrc).replace(/\/$/, "")}/`;
  const filmPrefixLower = filmPrefix.toLowerCase();
  const isWin = process.platform === "win32";
  let reach = null;

  const getReach = (ctx) => {
    if (reach) return reach;
    const walk = (entryId) => {
      const visited = new Set();
      const stack = [entryId];
      while (stack.length) {
        const cur = stack.pop();
        if (!cur || visited.has(cur)) continue;
        const info = ctx.getModuleInfo(cur);
        if (!info) continue;
        visited.add(cur);
        for (const dep of info.importedIds ?? []) {
          if (!visited.has(dep)) stack.push(dep);
        }
      }
      return visited;
    };
    const findId = (suffix) => {
      const native = join(STUDIO, suffix);
      const posix = normalizePath(native);
      for (const base of [posix, native]) {
        for (const candidate of driveVariants(base)) {
          if (ctx.getModuleInfo(candidate)) return candidate;
        }
      }
      return null;
    };
    reach = {
      app: walk(findId("app/App.tsx")),
      phone: walk(findId("app/PhoneApp.tsx")),
      doc: walk(findId("app/core/doc.ts")),
      start: walk(findId("app/start.ts")),
    };
    return reach;
  };

  const isOwnedBootModule = (id) => {
    const n = normalizePath(id);
    if (n.includes("/node_modules/") || n.startsWith("\0")) return false;
    if (
      isWin
        ? n.toLowerCase().startsWith(filmPrefixLower)
        : n.startsWith(filmPrefix)
    ) {
      return false;
    }
    return !BOOT_ENTRIES.test(n);
  };

  return {
    resetPlugin: () => ({
      name: "live-studio:boot-split-reset",
      buildStart() {
        reach = null;
      },
    }),
    groups: [
      {
        name: "vendor-react",
        test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
        priority: 60,
      },
      {
        name: "vite-helpers",
        test: /\0vite[\\/]preload-helper|preload-helper/,
        priority: 55,
      },
      {
        name: "vendor-three",
        test: VENDOR_THREE,
        priority: 50,
      },
      {
        name: "vendor-mc-render",
        test: VENDOR_MC_RENDER,
        priority: 45,
      },
      {
        name: "vendor-ui",
        test: CORE_VENDOR_UI,
        priority: 40,
      },
      {
        name: "studio-core",
        test: STUDIO_CORE,
        priority: 35,
      },
      // mc-actor (film-free) on its own: its clips.ts keeps mocap bakes under this chunk's bytes, which a film's
      // edit must not change
      {
        name: "mocap",
        test: /[\\/]packages[\\/]mc-actor[\\/]src[\\/]/,
        priority: 30,
      },
      {
        debugName: "studio-stage",
        name: (id, ctx) => {
          if (!isOwnedBootModule(id) || !STUDIO_STAGE.test(normalizePath(id)))
            return null;
          const r = getReach(ctx);
          return r.app.has(id) || r.phone.has(id) || r.doc.has(id)
            ? "studio-stage"
            : null;
        },
        priority: 25,
      },
      {
        debugName: "studio-shared",
        name: (id, ctx) => {
          if (!isOwnedBootModule(id)) return null;
          const r = getReach(ctx);
          return (r.app.has(id) && r.phone.has(id)) || r.doc.has(id)
            ? "studio-shared"
            : null;
        },
        priority: 20,
      },
      {
        debugName: "studio-desktop",
        name: (id, ctx) => {
          if (!isOwnedBootModule(id)) return null;
          return getReach(ctx).app.has(id) ? "studio-desktop" : null;
        },
        priority: 15,
      },
      {
        debugName: "studio-start",
        name: (id, ctx) => {
          if (!isOwnedBootModule(id)) return null;
          return getReach(ctx).start.has(id) ? "studio-start" : null;
        },
        priority: 10,
      },
    ],
  };
};

const pathKey = (p) => {
  const n = normalizePath(resolve(p));
  return process.platform === "win32" ? n.toLowerCase() : n;
};

const collectWatchFilesPlugin = (into, extras = []) => ({
  name: "live-studio:watch-files",
  buildEnd() {
    for (const file of extras) {
      if (file) into.add(file);
    }
    for (const id of this.getModuleIds?.() ?? []) {
      if (id && !id.startsWith("\0")) into.add(id.split("?")[0]);
    }
    for (const file of this.getWatchFiles?.() ?? []) {
      if (file && !file.startsWith("\0")) into.add(file.split("?")[0]);
    }
  },
});

const pageConfigKey = ({
  project,
  src,
  threeFrom,
  timingFile,
  sourcemap,
  keepNames,
}) =>
  createHash("sha256")
    .update(
      [
        PAGE_SIG_VERSION,
        resolve(project),
        resolve(src),
        resolve(threeFrom),
        timingFile ? resolve(timingFile) : "",
        sourcemap ? "1" : "0",
        keepNames ? "1" : "0",
      ].join("\0"),
    )
    .digest("hex");

const trackedInputs = ({ project, src, timingFile }) => {
  const pkgFile = join(project, "package.json");
  let openfilmRel = OPENFILM_FILE;
  try {
    const parsed = JSON.parse(
      readFileSync(pkgFile, "utf8").replace(/^\uFEFF/, ""),
    );
    if (typeof parsed?.["live-studio"]?.openfilmTimeline === "string") {
      openfilmRel = parsed["live-studio"].openfilmTimeline;
    }
  } catch {}
  return [
    join(STUDIO, "vite.config.ts"),
    join(STUDIO, "package.json"),
    resolve(STUDIO, "../../bun.lock"),
    join(STUDIO, "src/page.mjs"),
    join(STUDIO, "src/page-film.mjs"),
    join(STUDIO, "src/page-film-worker.mjs"),
    join(STUDIO, "src/page-build-cli.mjs"),
    join(STUDIO, "src/vite_film.mjs"),
    join(STUDIO, "src/openfilm-assets.mjs"),
    join(STUDIO, "app/index.css"),
    join(STUDIO, "app/lib/cn-tables.ts"),
    pkgFile,
    join(project, "bun.lock"),
    join(project, openfilmRel),
    join(src, "edit.ts"),
    ...(timingFile ? [timingFile] : []),
  ];
};

const writePageCacheSig = (outDir, { key, watchFiles, tracked, warned }) => {
  const present = [];
  const missing = [];
  const seen = new Set();
  for (const raw of [...watchFiles, ...tracked]) {
    const file = resolve(raw);
    const norm = file.replaceAll("\\", "/");
    if (norm.includes("/node_modules/")) continue;
    const k = pathKey(file);
    if (seen.has(k)) continue;
    seen.add(k);
    const st = statSync(file, { throwIfNoEntry: false });
    if (st?.isFile()) present.push([file, st.size, Math.trunc(st.mtimeMs)]);
    else missing.push(file);
  }
  const sigPath = join(outDir, ".build-sig.json");
  const tmpPath = `${sigPath}.${process.pid}.tmp`;
  try {
    writeFileSync(
      tmpPath,
      JSON.stringify({
        version: PAGE_SIG_VERSION,
        key,
        present,
        missing,
        warned,
      }),
    );
    renameSync(tmpPath, sigPath);
  } catch {
    try {
      rmSync(tmpPath, { force: true });
    } catch {}
  }
};

const importMapOf = (html) => {
  const json = /<script type="importmap"[^>]*>([\s\S]*?)<\/script>/.exec(
    html,
  )?.[1];
  try {
    return JSON.parse(json ?? "{}").imports ?? {};
  } catch {
    return {};
  }
};

const readCachedPage = (outDir, key, sourcemap, liveData = []) => {
  const liveKeys = new Set(liveData.map(pathKey));
  const indexFile = join(outDir, "index.html");
  const sigPath = join(outDir, ".build-sig.json");
  if (!existsSync(indexFile) || !existsSync(sigPath)) return null;
  let sig;
  try {
    sig = JSON.parse(readFileSync(sigPath, "utf8"));
  } catch {
    return null;
  }
  if (
    !sig ||
    sig.version !== PAGE_SIG_VERSION ||
    sig.key !== key ||
    !Array.isArray(sig.present) ||
    !Array.isArray(sig.missing)
  ) {
    return null;
  }
  for (const file of sig.missing) {
    if (!liveKeys.has(pathKey(file)) && existsSync(file)) return null;
  }
  const watchFiles = [];
  for (const entry of sig.present) {
    if (!Array.isArray(entry) || entry.length !== 3) return null;
    const [file, size, mtimeMs] = entry;
    if (liveKeys.has(pathKey(file))) {
      watchFiles.push(file);
      continue;
    }
    const st = statSync(file, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size !== size || Math.trunc(st.mtimeMs) !== mtimeMs)
      return null;
    watchFiles.push(file);
  }
  let html;
  try {
    html = readFileSync(indexFile, "utf8");
  } catch {
    return null;
  }
  const specifiers = new Set(Object.keys(importMapOf(html)));
  const refs = new Set();
  for (const m of html.matchAll(new RegExp(`/${ASSETS}/[^"'<>\\s]+`, "g"))) {
    if (!specifiers.has(m[0])) refs.add(m[0].slice(1));
  }
  for (const rel of refs) {
    const full = join(outDir, rel);
    if (!existsSync(full)) return null;
    if (sourcemap && rel.endsWith(".js") && !existsSync(`${full}.map`))
      return null;
  }
  return {
    html,
    watchFiles,
    warned: Array.isArray(sig.warned) ? sig.warned : [],
  };
};

const minifyOptions = (keepNames) =>
  keepNames
    ? {
        mangle: { keepNames: true },
        compress: { keepNames: { function: true, class: true } },
      }
    : true;

const quietRepeats = (warned) => (level, log, show) => {
  if (level !== "warn" || !warned.has(log.message)) {
    if (level === "warn") warned.add(log.message);
    show(level, log);
  }
};

const buildFilm = async ({
  build,
  filmPlugin,
  filmShim,
  outDir,
  known,
  sourcemap,
  keepNames,
  warned,
  watchFiles,
}) => {
  const boundary = new Set();
  const wanted = [];
  const entries = {};
  const result = await build({
    configFile: false,
    publicDir: false,
    logLevel: "warn",
    plugins: [
      filmBoundaryPlugin({
        project: filmShim.PROJECT,
        known,
        boundary,
        wanted,
        entries,
      }),
      filmPlugin(filmShim, { deferScene: true }),
      precompress(outDir),
      collectWatchFilesPlugin(watchFiles),
    ],
    build: {
      outDir,
      emptyOutDir: false,
      copyPublicDir: false,
      sourcemap,
      reportCompressedSize: false,
      chunkSizeWarningLimit: Infinity,
      rolldownOptions: {
        input: { scene: "film/scene", edit: "film/edit" },
        preserveEntrySignatures: "strict",
        output: {
          format: "es",
          keepNames,
          minify: minifyOptions(keepNames),
          entryFileNames: `${ASSETS}/film-[name]-[hash].js`,
          chunkFileNames: `${ASSETS}/film-[name]-[hash].js`,
          assetFileNames: `${ASSETS}/[name]-[hash][extname]`,
        },
        onLog: quietRepeats(warned),
      },
    },
  });
  return { ...filmOutputOf(result), boundary: [...boundary], wanted, entries };
};

const checkFilmAgainstShell = (film, shellState, project) => {
  const missing =
    missingSharedExportsError(film.wanted, shellState.exports, project) ??
    missingFilmExportsError(
      shellState.filmWants,
      film.entries,
      shellState.exports,
      project,
    );
  if (missing) throw missing;
};

const shellInputsStamp = (tracked, src) => {
  const filmSrc = `${pathKey(src)}/`;
  return tracked
    .filter((file) => !pathKey(file).startsWith(filmSrc))
    .map((file) => {
      const st = statSync(file, { throwIfNoEntry: false });
      return `${pathKey(file)}=${st ? `${st.size}:${Math.trunc(st.mtimeMs)}` : "-"}`;
    })
    .join("\n");
};

const finishPage = ({
  outDir,
  key,
  shellState,
  film,
  watchFiles,
  tracked,
  warned,
}) => {
  const html = composeFilmPage(shellState.shellHtml, {
    shared: shellState.shared,
    css: shellState.css,
    film,
  });
  const indexFile = join(outDir, "index.html");
  const tmp = `${indexFile}.${process.pid}.tmp`;
  writeFileSync(tmp, html);
  renameSync(tmp, indexFile);
  const list = [...watchFiles];
  const warnedList = [...warned];
  writePageCacheSig(outDir, {
    key,
    watchFiles: list,
    tracked,
    warned: warnedList,
  });
  return { html, watchFiles: list, warned: warnedList };
};

export const runPageBuild = async ({
  project,
  src,
  threeFrom,
  timingFile = null,
  outDir,
  sourcemap = resolveSourcemap(),
  keepNames = resolveKeepNames(),
  warned = new Set(),
  filmOnly = false,
}) => {
  const [{ build }, { filmPlugin }] = await Promise.all([
    import("vite"),
    import("./vite_film.mjs"),
  ]);
  const watchFiles = new Set();
  const tracked = trackedInputs({ project, src, timingFile });
  const key = pageConfigKey({
    project,
    src,
    threeFrom,
    timingFile,
    sourcemap,
    keepNames,
  });
  const filmShim = {
    PROJECT: project,
    SRC: src,
    threeFrom,
    timing: timingFile ? { FILE: timingFile } : null,
  };
  const common = {
    build,
    filmPlugin,
    filmShim,
    outDir,
    sourcemap,
    keepNames,
    warned,
  };
  if (filmOnly) {
    const shellState = readShellState(outDir);
    if (
      !shellState ||
      shellState.key !== key ||
      shellState.inputs !== shellInputsStamp(tracked, src)
    )
      return { needsFullBuild: true };
    for (const file of shellState.watchFiles ?? []) watchFiles.add(file);
    let film;
    try {
      film = await buildFilm({
        ...common,
        known: new Set(shellState.boundary),
        watchFiles,
      });
    } catch (error) {
      if (isNewSharedModuleError(error)) return { needsFullBuild: true };
      throw error;
    }
    checkFilmAgainstShell(film, shellState, project);
    return finishPage({
      outDir,
      key,
      shellState,
      film,
      watchFiles,
      tracked,
      warned,
    });
  }
  const inputs = shellInputsStamp(tracked, src);
  const filmWatchFiles = new Set();
  const film = await buildFilm({
    ...common,
    known: null,
    watchFiles: filmWatchFiles,
  });
  const bootSplitter = createBootSplitter(src);
  const sharedFiles = new Map();
  const sharedExports = {};
  const sharedCss = {};
  const filmWants = [];
  const shell = { html: null, files: [] };
  const shellWatchFiles = new Set();
  await build({
    configFile: join(STUDIO, "vite.config.ts"),
    logLevel: "warn",
    plugins: [
      cnTablesPlugin(),
      bootSplitter.resetPlugin(),
      filmPlugin(filmShim, { deferScene: true, externalFilm: true }),
      sharedFacadesPlugin(film.boundary, sharedFiles, sharedExports, sharedCss),
      shellFilmImportsPlugin(filmWants),
      desktopPreloadPlugin(),
      importMapGuardPlugin(),
      precompress(outDir),
      collectWatchFilesPlugin(shellWatchFiles, tracked),
      captureShellPlugin(shell),
    ],
    build: {
      outDir,
      emptyOutDir: false,
      assetsDir: ASSETS,
      sourcemap,
      rolldownOptions: {
        output: {
          keepNames,
          minify: minifyOptions(keepNames),
          codeSplitting: {
            groups: bootSplitter.groups,
          },
        },
        onLog: quietRepeats(warned),
      },
      reportCompressedSize: false,
      chunkSizeWarningLimit: Infinity,
      chunkImportMap: true,
    },
  });
  if (shell.html === null)
    throw new Error("live-studio: the studio build made no index.html");
  const shellState = {
    key,
    inputs,
    shellHtml: shell.html,
    files: shell.files,
    shared: Object.fromEntries(sharedFiles),
    exports: sharedExports,
    css: sharedCss,
    filmWants,
    boundary: film.boundary,
    watchFiles: [...shellWatchFiles],
  };
  writeShellState(outDir, shellState);
  checkFilmAgainstShell(film, shellState, project);
  for (const file of [...shellWatchFiles, ...filmWatchFiles])
    watchFiles.add(file);
  return finishPage({
    outDir,
    key,
    shellState,
    film,
    watchFiles,
    tracked,
    warned,
  });
};

const STALE_STUDIO_PAGE_MS = 60 * 60 * 1000;

export const pruneStaleStudioPageDirs = (
  studioRoot = STUDIO,
  maxAgeMs = STALE_STUDIO_PAGE_MS,
) => {
  const scratchRoot = join(studioRoot, ".studio");
  if (!existsSync(scratchRoot)) return 0;
  let removed = 0;
  const cutoff = Date.now() - maxAgeMs;
  try {
    for (const entry of readdirSync(scratchRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith("studio-page-"))
        continue;
      const full = join(scratchRoot, entry.name);
      try {
        if (statSync(full).mtimeMs < cutoff) {
          rmSync(full, {
            recursive: true,
            force: true,
            maxRetries: 3,
            retryDelay: 50,
          });
          removed += 1;
        }
      } catch {}
    }
  } catch {}
  return removed;
};

export const buildPage = async (
  film,
  {
    onChange = () => {},
    onError = () => {},
    watch = true,
    debounceMs = DEFAULT_DEBOUNCE_MS,
    sourcemap = resolveSourcemap(),
    keepNames = resolveKeepNames(),
    spawnFn = spawn,
  } = {},
) => {
  pruneStaleStudioPageDirs();
  const dir = join(film.PROJECT, "node_modules/.vite/live-studio-page");
  mkdirSync(dir, { recursive: true });
  let buildState = { status: "booting" };
  let closed = false;
  let closePromise = null;
  let building = false;
  let lastBuildEndAt = 0;
  let rebuildQueued = false;
  let debounceTimer = null;
  let initialEndTimer = null;
  let activeChild = null;
  let shellCurrent = false;
  const warned = new Set();
  const watchFileSet = new Set();
  const pendingChanges = new Set();
  const fsWatchers = new Set();
  const cnTablesKey = pathKey(CN_TABLES);
  const filmSrcPrefix = `${pathKey(film.SRC)}/`;

  const excludePatterns = [
    ...film.handEdited.map(pathPattern),
    /[\\/]node_modules[\\/]/,
    /[\\/]\.git[\\/]/,
    ...(film.PROJECT
      ? ["assets", "renders", "vault", ".venv"].map((d) =>
          pathPrefixPattern(join(film.PROJECT, d)),
        )
      : []),
  ];

  const isExcluded = (fullPath) =>
    /\.tmp$/i.test(fullPath) ||
    isLockOrTempFile(fullPath) ||
    excludePatterns.some((re) => re.test(fullPath));

  const updateWatchFiles = (files) => {
    if (!Array.isArray(files) || !files.length) return;
    watchFileSet.clear();
    for (const file of files) watchFileSet.add(pathKey(file));
  };

  const clearOld = () => {
    const code = join(dir, ASSETS);
    if (!existsSync(code)) return;
    const keepNames = new Set();
    const curHtml =
      buildState.status === "ready"
        ? buildState.html
        : buildState.status === "error"
          ? buildState.lastHtml
          : null;
    if (curHtml) {
      for (const m of curHtml.matchAll(
        new RegExp(`/${ASSETS}/([^"'<>\\s]+)`, "g"),
      )) {
        keepNames.add(m[1]);
        keepNames.add(`${m[1]}.br`);
        keepNames.add(`${m[1]}.gz`);
        keepNames.add(`${m[1]}.map`);
      }
    }
    for (const file of readShellState(dir)?.files ?? []) {
      keepNames.add(file);
      keepNames.add(`${file}.br`);
      keepNames.add(`${file}.gz`);
      keepNames.add(`${file}.map`);
    }
    const now = Date.now();
    for (const f of readdirSync(code)) {
      if (keepNames.has(f)) continue;
      try {
        if (now - statSync(join(code, f)).mtimeMs > KEEP)
          rmSync(join(code, f), { force: true });
      } catch (e) {
        console.log(`not cleared: ${f}: ${e.message}`);
      }
    }
  };

  const buildConfig = (filmOnly) => ({
    project: film.PROJECT,
    src: film.SRC,
    threeFrom: film.threeFrom,
    timingFile: film.timing?.FILE ?? null,
    outDir: dir,
    sourcemap,
    keepNames,
    warned: [...warned],
    filmOnly,
  });

  const filmWorker = createFilmWorker(BUILD_CLI, { spawnFn });
  const buildFilmInWorker = async () => {
    const message = await filmWorker.build(buildConfig(true));
    if (closed) return { cancelled: true };
    if (Array.isArray(message.warned))
      for (const w of message.warned) warned.add(w);
    return message;
  };

  const spawnBuild = () =>
    new Promise((done, fail) => {
      if (closed) {
        done({ cancelled: true });
        return;
      }
      const resultFile = join(
        dir,
        `.page-build-${process.pid}-${++buildSeq}.json`,
      );
      const child = spawnFn(process.execPath, [BUILD_CLI, resultFile], {
        cwd: process.cwd(),
        env: { ...process.env },
        stdio: ["pipe", "inherit", "inherit"],
        windowsHide: true,
      });
      if (child.pid) attachChildToKillOnExit(child.pid);
      let settled = false;
      let resolveExit;
      const exited = new Promise((r) => {
        resolveExit = r;
        child.once("close", (code, signal) => {
          resolveExit();
          if (activeChild?.proc === child) activeChild = null;
          if (settled) return;
          settled = true;
          let parsed = null;
          try {
            if (existsSync(resultFile)) {
              parsed = JSON.parse(readFileSync(resultFile, "utf8"));
            }
          } catch {
            parsed = null;
          } finally {
            try {
              rmSync(resultFile, { force: true });
            } catch {}
          }
          if (closed) {
            done({ cancelled: true });
            return;
          }
          if (parsed && typeof parsed.ok === "boolean") {
            if (Array.isArray(parsed.warned)) {
              for (const w of parsed.warned) warned.add(w);
            }
            done(parsed);
            return;
          }
          const why = code !== null ? `code ${code}` : `signal ${signal}`;
          fail(new Error(`page build subprocess failed (${why})`));
        });
      });
      activeChild = { proc: child, exited };
      child.once("error", (err) => {
        resolveExit();
        if (activeChild?.proc === child) activeChild = null;
        try {
          rmSync(resultFile, { force: true });
        } catch {}
        if (settled) return;
        settled = true;
        if (closed) done({ cancelled: true });
        else fail(err);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(buildConfig(false)));
    });

  const killChildSync = () => {
    if (!activeChild) return;
    const proc = activeChild.proc;
    if (proc.pid) killProcessTree(proc.pid, () => proc.kill());
    else {
      try {
        proc.kill();
      } catch {}
    }
  };

  const closeWatchers = () => {
    for (const w of fsWatchers) {
      try {
        w.close();
      } catch {}
    }
    fsWatchers.clear();
  };

  const onProcessExit = () => {
    closed = true;
    closeWatchers();
    killChildSync();
    filmWorker.close();
  };
  process.once("exit", onProcessExit);

  const close = () => {
    if (closePromise) return closePromise;
    closed = true;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (initialEndTimer) {
      clearTimeout(initialEndTimer);
      initialEndTimer = null;
    }
    process.off("exit", onProcessExit);
    closeWatchers();
    const pending = [activeChild?.exited, filmWorker.close()].filter(Boolean);
    killChildSync();
    closePromise = pending.length
      ? Promise.race([
          Promise.all(pending),
          new Promise((r) => setTimeout(r, 3000)),
        ])
      : Promise.resolve();
    return closePromise;
  };

  const watcher = new EventEmitter();
  watcher.close = close;

  const page = {
    dir,
    html: () =>
      buildState.status === "ready"
        ? buildState.html
        : buildState.status === "error"
          ? buildState.lastHtml
          : null,
    error: () => (buildState.status === "error" ? buildState.error : null),
    watcher,
    close,
  };

  const toErrorObject = (message, first) =>
    Object.assign(new Error(message), first ? { errors: [first] } : {});

  const scheduleBuild = () => {
    if (closed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (closed) return;
      if (building) {
        rebuildQueued = true;
        return;
      }
      void runCycle();
    }, debounceMs);
  };

  const runCycle = async () => {
    if (closed || building) return;
    building = true;
    try {
      while (!closed) {
        rebuildQueued = false;
        const changedBatch = [...pendingChanges];
        pendingChanges.clear();
        watcher.emit("event", { code: "START" });
        let res;
        try {
          if (
            shellCurrent &&
            changedBatch.length > 0 &&
            changedBatch.every((file) =>
              pathKey(file).startsWith(filmSrcPrefix),
            )
          )
            res = await buildFilmInWorker();
          if (!res || res.needsFullBuild) {
            res = await spawnBuild();
            shellCurrent = res.ok === true;
            if (shellCurrent) await filmWorker.restart();
          }
        } catch (err) {
          if (closed) return;
          res = {
            ok: false,
            message: err?.message ?? String(err),
            first: null,
          };
        }
        if (closed || res.cancelled) return;
        if (res.ok) {
          const next = res.html;
          const differs =
            buildState.status !== "ready" || next !== buildState.html;
          buildState = { status: "ready", html: next };
          updateWatchFiles(res.watchFiles);
          clearOld();
          watcher.emit("event", { code: "BUNDLE_END" });
          if (differs) onChange(changedBatch);
        } else {
          const lastHtml =
            buildState.status === "ready"
              ? buildState.html
              : buildState.status === "error"
                ? buildState.lastHtml
                : null;
          buildState = { status: "error", error: res.message, lastHtml };
          watcher.emit("event", {
            code: "ERROR",
            error: toErrorObject(res.message, res.first),
          });
          onError(res.message, res.first ?? undefined);
        }
        watcher.emit("event", { code: "END" });
        if (debounceTimer) break;
        if (!rebuildQueued && pendingChanges.size === 0) break;
      }
    } finally {
      building = false;
      lastBuildEndAt = Date.now();
      if (
        !closed &&
        (rebuildQueued || pendingChanges.size > 0) &&
        !debounceTimer
      ) {
        scheduleBuild();
      }
    }
  };

  const startWatchers = () => {
    const roots = [
      { dir: film.SRC, always: true },
      { dir: join(STUDIO, "app"), always: true },
      { dir: join(STUDIO, "src"), always: false },
      { dir: join(STUDIO, "render"), always: false },
      ...workspacePackageSources().map((dir) => ({ dir, always: false })),
    ];
    for (const root of roots) {
      if (!existsSync(root.dir)) continue;
      try {
        const w = fsWatch(root.dir, { recursive: true }, (_event, filename) => {
          if (closed) return;
          if (!filename) {
            if (root.always && root.dir === film.SRC) {
              pendingChanges.add(root.dir);
              watcher.emit("change", root.dir);
              scheduleBuild();
            }
            return;
          }
          const fullPath = join(root.dir, String(filename));
          if (isExcluded(fullPath)) return;
          if (
            (building || Date.now() - lastBuildEndAt < CN_TABLES_IGNORE_MS) &&
            pathKey(fullPath) === cnTablesKey
          ) {
            return;
          }
          const st = statSync(fullPath, { throwIfNoEntry: false });
          if (st?.isDirectory()) return;
          if (
            !root.always &&
            watchFileSet.size > 0 &&
            !watchFileSet.has(pathKey(fullPath))
          ) {
            return;
          }
          pendingChanges.add(fullPath);
          watcher.emit("change", fullPath);
          scheduleBuild();
        });
        w.on("error", () => {});
        fsWatchers.add(w);
      } catch {}
    }
  };

  const cfgKey = pageConfigKey({
    project: film.PROJECT,
    src: film.SRC,
    threeFrom: film.threeFrom,
    timingFile: film.timing?.FILE ?? null,
    sourcemap,
    keepNames,
  });
  const cached = readCachedPage(dir, cfgKey, sourcemap, film.handEdited);
  if (cached) {
    buildState = { status: "ready", html: cached.html };
    for (const w of cached.warned) warned.add(w);
    updateWatchFiles(cached.watchFiles);
    if (!watch) process.off("exit", onProcessExit);
    if (watch) {
      shellCurrent = true;
      startWatchers();
      filmWorker.start();
    }
    watcher.emit("event", { code: "BUNDLE_END" });
    initialEndTimer = setTimeout(() => {
      initialEndTimer = null;
      if (!closed) watcher.emit("event", { code: "END" });
    }, 0);
    return page;
  }

  building = true;
  let initial;
  try {
    if (!watch) {
      const res = await runPageBuild({
        project: film.PROJECT,
        src: film.SRC,
        threeFrom: film.threeFrom,
        timingFile: film.timing?.FILE ?? null,
        outDir: dir,
        sourcemap,
        keepNames,
        warned,
      });
      initial = {
        ok: true,
        html: res.html,
        watchFiles: res.watchFiles,
        warned: res.warned,
      };
    } else {
      initial = await spawnBuild();
    }
  } catch (err) {
    if (!watch) {
      const rawFirst = err?.errors?.[0];
      initial = {
        ok: false,
        message: err?.message ?? String(err),
        first: rawFirst
          ? {
              ...(typeof rawFirst.message === "string"
                ? { message: rawFirst.message }
                : {}),
              ...(typeof rawFirst.id === "string" ? { id: rawFirst.id } : {}),
            }
          : null,
      };
    } else {
      building = false;
      await close();
      throw err;
    }
  }
  building = false;
  lastBuildEndAt = Date.now();
  if (!watch) process.off("exit", onProcessExit);
  if (closed || initial.cancelled) return page;
  if (initial.ok) {
    buildState = { status: "ready", html: initial.html };
    updateWatchFiles(initial.watchFiles);
    clearOld();
    if (watch) {
      shellCurrent = true;
      startWatchers();
      filmWorker.start();
    }
    watcher.emit("event", { code: "BUNDLE_END" });
  } else {
    buildState = { status: "error", error: initial.message, lastHtml: null };
    onError(initial.message, initial.first ?? undefined);
    if (watch) startWatchers();
    watcher.emit("event", {
      code: "ERROR",
      error: toErrorObject(initial.message, initial.first),
    });
  }
  initialEndTimer = setTimeout(() => {
    initialEndTimer = null;
    if (!closed) watcher.emit("event", { code: "END" });
  }, 0);
  return page;
};

export const watchPage = buildPage;
