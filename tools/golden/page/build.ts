/**
 * Bundles the capture page for one side: `bun page/build.ts --root <checkout> --side original|port --out <dir>`.
 * Scenes import `film-stage/sky` and the like, and `repo/<path>` for files no package exports; both come from
 * `--root`, so the same scene draws with either checkout. Writes beside the page:
 * `scenes.json`, the scenes, and `groups.json`, a hash of all code behind each scene file or why it does not load.
 * A scene file that does not build is left out, so that it takes no other with it.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { BunPlugin } from "bun";

const { values } = parseArgs({ options: { root: { type: "string" }, side: { type: "string" }, out: { type: "string" }, list: { type: "boolean" } } });
if (!values.root || !values.out || !/^(original|port)$/.test(values.side ?? "")) throw new Error("usage: build.ts --root <checkout> --side original|port --out <dir> [--list]");
const here = import.meta.dir;
const root = resolve(values.root);
const out = resolve(values.out);

const DECODERS = ["basis/basis_transcoder.js", "basis/basis_transcoder.wasm", "draco/gltf/draco_decoder.wasm", "draco/gltf/draco_wasm_wrapper.js", "draco/gltf/draco_decoder.js"];
const slashed = (path: string) => path.replaceAll("\\", "/");
/** Bun's metafile names a file on another drive as ../../../E:/..., which resolve() would put under C:. */
const native = (path: string) => {
  const other = /^(?:\.\.\/)*\/?([A-Za-z]:\/)/.exec(path);
  return other ? other[1]! + path.slice(other[0].length) : path;
};

function withExtension(base: string): string {
  const found = [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}/index.ts`].find((path) => /\.\w+$/.test(path) && existsSync(path));
  if (!found) throw new Error(`no file ${base}`);
  return found;
}

type Target = string | { [condition: string]: Target };
const CONDITIONS = ["browser", "import", "module", "default"];
function fileFor(target: Target): string | undefined {
  if (typeof target === "string") return target;
  for (const [condition, inner] of Object.entries(target)) {
    const file = CONDITIONS.includes(condition) ? fileFor(inner) : undefined;
    if (file) return file;
  }
}

/** What a browser gets for `<package>/<rest>`; Bun.resolveSync would pick the Node build. */
function entryOf(folder: string, rest: string): string | null {
  const { exports: table, module, main } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { exports?: Target; module?: string; main?: string };
  const key = rest ? `./${rest}` : ".";
  if (!table) return rest ? null : join(folder, module ?? main ?? "index.js");
  if (typeof table === "string" || !Object.keys(table).some((name) => name.startsWith("."))) return rest ? null : join(folder, fileFor(table)!);
  if (table[key]) return join(folder, fileFor(table[key])!);
  for (const [pattern, target] of Object.entries(table)) {
    const [before = "", after] = pattern.split("*");
    if (after !== undefined && key.startsWith(before)) return withExtension(join(folder, fileFor(target)!.replace("*", key.slice(before.length)).replace(/\.ts$/, "")));
  }
  return null;
}

function split(spec: string): [name: string, rest: string] {
  const parts = spec.split("/");
  const name = parts.splice(0, spec.startsWith("@") ? 2 : 1).join("/");
  return [name, parts.join("/")];
}

function exported(spec: string): string | null {
  const [name, rest] = split(spec);
  const folder = join(root, "packages", name);
  return existsSync(join(folder, "package.json")) ? entryOf(folder, rest) : null;
}

/** Scenes use what the packages they draw have installed. */
function installed(spec: string): string {
  const [name, rest] = split(spec);
  const looked = ["film-stage", "camera-lab"].map((owner) => join(root, "packages", owner, "node_modules", name));
  for (const folder of looked) {
    const file = existsSync(folder) && entryOf(realpathSync(folder), rest);
    if (file) return file;
  }
  throw new Error(`${spec} is not installed in any of ${looked.join(", ")}`);
}

const fromRoot: BunPlugin = {
  name: "golden-root",
  setup(build) {
    build.onResolve({ filter: /^golden\/side(\/|$)/ }, ({ path }) => ({ path: resolve(withExtension(join(here, "side", values.side!, path.slice(12) || "index"))) }));
    build.onResolve({ filter: /\?raw$/ }, ({ path, importer }) => {
      const file = path.slice(0, -4);
      return { path: resolve(importer, "..", file), namespace: "raw" };
    });
    build.onResolve({ filter: /^repo\// }, ({ path }) => ({ path: resolve(withExtension(join(root, path.slice(5)))) }));
    build.onResolve({ filter: /^film\// }, ({ path, importer }) => {
      const template = /\/templates\/([\w-]+)\//.exec(slashed(importer))?.[1];
      if (!template) throw new Error(`${importer} is not in a template and imports ${path}`);
      return { path: resolve(withExtension(join(root, "templates", template, "src", path.slice(5)))) };
    });
    build.onLoad({ filter: /.*/, namespace: "raw" }, ({ path }) => ({ contents: readFileSync(path, "utf8"), loader: "text" }));
    build.onResolve({ filter: /^[a-z@][\w@.-]*(\/|$)/ }, ({ path, importer }) => {
      const ours = exported(path);
      if (ours) return { path: resolve(ours) };
      const from = slashed(importer);
      // Films own the node_modules that templates and live-studio's render pages import from.
      if (!from.startsWith(slashed(here)) && !/\/templates\/|\/live-studio\/render\//.test(from)) return undefined;
      return { path: installed(path) };
    });
    // Vite's import.meta.glob, as far as the templates use it: one literal pattern.
    build.onLoad({ filter: /[\\/]templates[\\/].*\.ts$/ }, ({ path }) => {
      const contents = readFileSync(path, "utf8").replace(/import\.meta\.glob\(\s*"([^"*]+)",\s*\{[^}]*\}\s*\)/g, (_all, file: string) =>
        existsSync(resolve(path, "..", file)) ? `({ ${JSON.stringify(file)}: ${readFileSync(resolve(path, "..", file), "utf8")} })` : "({})",
      );
      return { contents, loader: "ts" };
    });
  },
};

type Options = Partial<Parameters<typeof Bun.build>[0]> & { entrypoints: string[] };

const sceneFile = (group: string) => join(here, "scenes", `${group}.ts`);
const groups = [...readFileSync(join(here, "scenes/index.ts"), "utf8").matchAll(/import\("\.\/([\w-]+)"\)/g)].map(([, name]) => name!);
/** Why a scene file does not build. */
const broken = new Map<string, string>();

/** Stands in for the broken scene files: loading one throws its build error. */
const withoutBroken: BunPlugin = {
  name: "golden-broken",
  setup(build) {
    build.onLoad({ filter: /[\\/]page[\\/]scenes[\\/][\w-]+\.ts$/ }, ({ path }) => {
      const error = resolve(path, "..") === join(here, "scenes") ? broken.get(basename(path, ".ts")) : undefined;
      return error === undefined ? undefined : { contents: `export const scenes = []; throw new Error(${JSON.stringify(error)});`, loader: "ts" };
    });
  },
};

const messageOf = (cause: unknown) => (cause instanceof AggregateError ? cause.errors.map(String).join("\n") : String(cause));

async function bundle(options: Options) {
  const built = await Bun.build({ format: "esm", splitting: true, define: { "process.env.NODE_ENV": '"production"' }, plugins: [withoutBroken, fromRoot], ...options } as never);
  if (!built.success) throw new AggregateError(built.logs, `cannot bundle ${options.entrypoints}`);
  return built;
}

/** Bundles everything; when that fails, finds the scene files at fault and bundles the rest. */
async function bundleAll(options: Options) {
  try {
    return await bundle(options);
  } catch (cause) {
    for (const group of groups)
      if (!broken.has(group))
        await bundle({ entrypoints: [sceneFile(group)], target: "browser" }).catch((inner) => broken.set(group, messageOf(inner)));
    if (broken.size === 0) throw new Error(messageOf(cause));
    return bundle(options);
  }
}

const hashOf = (text: string) => new Bun.CryptoHasher("blake2b256").update(text).digest("hex");
const bare = new Bun.Transpiler({ loader: "ts", deadCodeElimination: false });

/** A file without its comments, so that a remark makes no picture out of date. */
const codeOf = (file: string) => {
  const text = readFileSync(file, "utf8");
  return /\.ts$/.test(file) ? bare.transformSync(text) : text;
};

/** The hash of every file that `from` reaches through imports. */
function codeHash(inputs: Bun.BuildMetafile["inputs"], from: string[], hashes: Map<string, string>): string {
  const reached = new Set<string>();
  const next = [...from];
  for (let at = next.pop(); at; at = next.pop()) {
    if (reached.has(at)) continue;
    reached.add(at);
    // The bundler lists some imported files (three-mesh-bvh's shader) in imports but not as inputs; their own bytes count.
    const input = inputs[at];
    if (!input) continue;
    for (const { path, entryPoint, external } of input.imports) {
      if (entryPoint) next.push(entryPoint);
      else if (!external) next.push(path);
    }
  }
  const all = [...reached].map((path) => {
    const known = hashes.get(path) ?? hashOf(codeOf(path));
    hashes.set(path, known);
    return known;
  });
  return hashOf(all.sort().join("\n"));
}

if (!values.list) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  await bundleAll({ entrypoints: [join(here, "main.ts")], outdir: out, target: "browser", publicPath: "/", minify: { whitespace: true, syntax: true } });
  const three = join(Bun.resolveSync("three/package.json", join(root, "packages/film-stage")), "..");
  mkdirSync(join(out, "__basis"));
  for (const file of DECODERS) for (const folder of ["", "__basis"]) cpSync(join(three, "examples/jsm/libs", file), join(out, folder, basename(file)));
  writeFileSync(join(out, "index.html"), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><script type="module" src="/main.js"></script>\n');
}

// In a folder of its own: two commands may list at the same time.
mkdirSync(out, { recursive: true });
const listing = mkdtempSync(join(out, "list-"));
await bundleAll({ entrypoints: [join(here, "scenes/index.ts")], outdir: listing, target: "browser" });
// `main.ts` draws every scene and has every group behind it, so one graph holds all the code.
const { metafile } = await bundle({ entrypoints: [join(here, "main.ts")], target: "browser", metafile: true });
if (!metafile) throw new Error("this Bun writes no metafile; 1.4 or later is needed");

/** One name for a file, whether the bundler wrote it relative to the working folder or from another drive. */
const canon = (path: string) => slashed(resolve(native(path.replace(/^raw:/, ""))));
const inputs = Object.fromEntries(Object.entries(metafile.inputs).map(([path, input]) => [canon(path), { ...input, imports: input.imports.map((one) => ({ ...one, path: canon(one.path), entryPoint: one.entryPoint && canon(one.entryPoint) })) }]));
const keyOf = (file: string) => {
  const key = canon(file);
  if (!inputs[key]) throw new Error(`the bundler lists no input for ${file}`);
  return key;
};
const list = keyOf(join(here, "scenes/index.ts"));
// The page itself reaches every scene file through the list; what a picture depends on is the rest of it.
const shared = { ...inputs, [list]: { ...inputs[list]!, imports: [] } };
const hashes = new Map<string, string>();
const shell = codeHash(shared, [keyOf(join(here, "main.ts"))], hashes);

const { GROUPS } = (await import(join(listing, "index.js"))) as typeof import("./scenes");
const rows: { id: string; group: string; covers: string[]; shots: number }[] = [];
const loaded: { group: string; code: string; error: string }[] = [];
for (const group of groups) {
  let error = broken.get(group) ?? "";
  if (!error) {
    try {
      for (const { id, covers, times } of (await GROUPS[group]!()).scenes) {
        if (!/^[\w./-]+$/.test(id)) throw new Error(`the scene id ${id} cannot name a file`);
        if (rows.some((row) => row.id === id)) throw new Error(`two scenes are called ${id}`);
        rows.push({ id, group, covers, shots: times?.length ?? 1 });
      }
    } catch (cause) {
      error = messageOf(cause);
    }
  }
  loaded.push({ group, error, code: hashOf([shell, error || codeHash(shared, [keyOf(sceneFile(group))], hashes)].join("\n")) });
}
writeFileSync(join(listing, "scenes.json"), `${JSON.stringify(rows)}\n`);
writeFileSync(join(listing, "groups.json"), `${JSON.stringify(loaded)}\n`);
for (const file of ["scenes.json", "groups.json"]) renameSync(join(listing, file), join(out, file));
rmSync(listing, { recursive: true, force: true });
process.exit(0);
