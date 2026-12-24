/**
 * Bundles the capture page for one side: `bun page/build.ts --root <checkout> --side original|port --out <dir>`.
 * Scenes import `film-stage/sky` and the like, and `repo/<path>` for files no package exports; both come from
 * `--root`, so the same scene draws with either checkout. Writes `scenes.json` beside the page.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

function withExtension(base: string): string {
  const found = [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}/index.ts`].find((path) => /\.\w+$/.test(path) && existsSync(path));
  if (!found) throw new Error(`no file ${base}`);
  return found;
}

const EXPORTS = new Map<string, Record<string, string>>();
function exported(spec: string): string | null {
  const [name = "", ...rest] = spec.split("/");
  const folder = join(root, "packages", name);
  if (!existsSync(join(folder, "package.json"))) return null;
  if (!EXPORTS.has(name)) EXPORTS.set(name, JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).exports ?? {});
  const table = EXPORTS.get(name)!;
  const key = `./${rest.join("/")}`;
  if (table[key]) return join(folder, table[key]);
  for (const [pattern, target] of Object.entries(table)) {
    const [before = "", after] = pattern.split("*");
    if (after !== undefined && key.startsWith(before)) return withExtension(join(folder, target.replace("*", key.slice(before.length)).replace(/\.ts$/, "")));
  }
  return null;
}

/** Scenes use what the packages they draw have installed. */
function installed(spec: string): string {
  const looked = ["film-stage", "mc-assets", "mc-actor", "camera-lab"].map((name) => join(root, "packages", name));
  for (const folder of looked)
    try {
      return Bun.resolveSync(spec, folder);
    } catch {}
  throw new Error(`${spec} is not installed for any of ${looked.join(", ")}`);
}

const fromRoot: BunPlugin = {
  name: "golden-root",
  setup(build) {
    build.onResolve({ filter: /^golden\/side$/ }, () => ({ path: join(here, "side", `${values.side}.ts`) }));
    build.onResolve({ filter: /^repo\// }, ({ path }) => ({ path: resolve(withExtension(join(root, path.slice(5)))) }));
    build.onResolve({ filter: /^film\// }, ({ path, importer }) => {
      const template = /\/templates\/([\w-]+)\//.exec(slashed(importer))?.[1];
      if (!template) throw new Error(`${importer} is not in a template and imports ${path}`);
      return { path: resolve(withExtension(join(root, "templates", template, "src", path.slice(5)))) };
    });
    build.onResolve({ filter: /\?raw$/ }, ({ path, importer }) => ({ path: resolve(importer, "..", path.slice(0, -4)), namespace: "raw" }));
    build.onLoad({ filter: /.*/, namespace: "raw" }, ({ path }) => ({ contents: readFileSync(path, "utf8"), loader: "text" }));
    build.onResolve({ filter: /^[a-z@][\w@.-]*(\/|$)/ }, ({ path, importer }) => {
      const ours = exported(path);
      if (ours) return { path: resolve(ours) };
      const from = slashed(importer);
      if (!from.startsWith(slashed(here)) && !from.includes("/templates/")) return undefined;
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

async function bundle(options: Partial<Parameters<typeof Bun.build>[0]> & { entrypoints: string[] }) {
  const built = await Bun.build({ format: "esm", splitting: true, define: { "process.env.NODE_ENV": '"production"' }, plugins: [fromRoot], ...options } as never);
  if (!built.success) throw new AggregateError(built.logs, `cannot bundle ${options.entrypoints}`);
  return built;
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
if (!values.list) {
  await bundle({ entrypoints: [join(here, "main.ts")], outdir: out, target: "browser", publicPath: "/", minify: { whitespace: true, syntax: true } });
  const three = join(Bun.resolveSync("three/package.json", join(root, "packages/film-stage")), "..");
  mkdirSync(join(out, "__basis"));
  for (const file of DECODERS) for (const folder of ["", "__basis"]) cpSync(join(three, "examples/jsm/libs", file), join(out, folder, basename(file)));
  const blocks = join(root, "packages/mc-assets/node_modules/block-model-renderer");
  mkdirSync(join(out, "vendor"));
  cpSync(join(blocks, "assets.zip"), join(out, "vendor/bmr_assets.zip"));
  cpSync(join(blocks, "dist/block_model_renderer_bg.wasm"), join(out, "block_model_renderer_bg.wasm"));
  writeFileSync(join(out, "index.html"), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><script type="module" src="/main.js"></script>\n');
}

await bundle({ entrypoints: [join(here, "scenes/index.ts")], outdir: join(out, "list"), target: "bun" });
const { GROUPS } = (await import(join(out, "list/index.js"))) as typeof import("./scenes");
const rows: { id: string; group: string; covers: string[]; shots: number }[] = [];
for (const [group, load] of Object.entries(GROUPS))
  for (const { id, covers, times } of (await load()).scenes) {
    if (!/^[\w./-]+$/.test(id)) throw new Error(`the scene id ${id} cannot name a file`);
    rows.push({ id, group, covers, shots: times?.length ?? 1 });
  }
const twice = rows.find(({ id }, i) => rows.findIndex((row) => row.id === id) !== i);
if (twice) throw new Error(`two scenes are called ${twice.id}`);
writeFileSync(join(out, "scenes.json"), `${JSON.stringify(rows)}\n`);
process.exit(0);
