
import { cpSync, mkdirSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";

const out = resolve(process.argv[2] ?? join(import.meta.dir, "../dist"));
mkdirSync(out, { recursive: true });
for (const name of readdirSync(out)) if (name.startsWith("viewer-chunk-")) rmSync(join(out, name));

const result = await Bun.build({
  entrypoints: [join(import.meta.dir, "src/blood-viewer.ts")],
  outdir: out,
  target: "browser",
  format: "esm",
  splitting: true,
  minify: true,
  naming: { entry: "[name].[ext]", chunk: "viewer-chunk-[hash].[ext]", asset: "viewer-asset-[name]-[hash].[ext]" },
  publicPath: "./",
  define: { "process.env.NODE_ENV": '"production"' },
  metafile: true,
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

cpSync(join(import.meta.dir, "viewer.html"), join(out, "viewer.html"));
const three = dirname(Bun.resolveSync("three/package.json", import.meta.dir));
for (const file of ["basis/basis_transcoder.js", "basis/basis_transcoder.wasm", "draco/gltf/draco_decoder.wasm", "draco/gltf/draco_wasm_wrapper.js", "draco/gltf/draco_decoder.js"])
  cpSync(join(three, "examples/jsm/libs", file), join(out, file.slice(file.lastIndexOf("/") + 1)));

const outputs = result.metafile!.outputs;
const byName = new Map(Object.keys(outputs).map((path) => [path.slice(path.lastIndexOf("/") + 1), path]));
const first = new Set<string>();
const visit = (path: string) => {
  if (first.has(path)) return;
  first.add(path);
  for (const link of outputs[path]!.imports)
    if (link.kind === "import-statement") visit(byName.get(link.path.slice(link.path.lastIndexOf("/") + 1))!);
};
visit(byName.get("blood-viewer.js")!);

const sizes = (names: string[]) => {
  let raw = 0;
  let gzip = 0;
  let brotli = 0;
  for (const name of names) {
    const bytes = new Uint8Array(readFileSync(join(out, name)));
    raw += bytes.length;
    gzip += gzipSync(bytes).length;
    brotli += brotliCompressSync(bytes).length;
  }
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  return `raw ${kb(raw)}, gzip ${kb(gzip)}, brotli ${kb(brotli)} in ${names.length} file(s)`;
};
const all = result.outputs.filter((o) => o.path.endsWith(".js")).map((o) => o.path.slice(o.path.lastIndexOf("\\") + 1).split("/").pop()!);
console.log(`first load: ${sizes([...first].map((p) => p.slice(p.lastIndexOf("/") + 1)))}`);
console.log(`all code:   ${sizes(all)}`);
