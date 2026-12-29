import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { resolveChrome } from "../../packages/live-studio/src/chrome-path.mjs";

const HELP = `bake-impostors.ts: photograph trees from every side into one impostor atlas (film-stage/forest ImpostorAtlas)

  bun scripts/tools/bake-impostors.ts <out folder> [--cell 512] [--around 8] [--tilts 2,24] <tree.glb | "Oak Large:3"> ...

  A tree is a GLB (each root node is one variant; scripts/tools/tree-cards.ts writes them) or an ez-tree preset with a seed.
  Writes colour.webp, normal.webp (rows bottom up, one block of tilts per tree) and atlas.json (cell, around, tilts, trees).
`;

const args = process.argv.slice(2);
if (args.length < 2 || args.includes("--help")) {
  console.log(HELP);
  process.exit(args.includes("--help") ? 0 : 1);
}
const take = (name: string, fallback: string) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : args.splice(at, 2)[1]!;
};
const cell = Number(take("cell", "512"));
const around = Number(take("around", "8"));
const tilts = take("tilts", "2,24").split(",").map(Number);
const [out, ...trees] = args as [string, ...string[]];

const built = await Bun.build({ entrypoints: [join(import.meta.dir, "bake-impostors.page.ts")], target: "browser", format: "esm" });
if (!built.success) throw new AggregateError(built.logs, "bake-impostors page did not build");
const js = await built.outputs[0]!.text();
const files = trees.filter((t) => t.endsWith(".glb")).map((t) => resolve(t));
const job = { cell, around, tilts, trees: trees.map((t) => (t.endsWith(".glb") ? { file: `/glb/${files.indexOf(resolve(t))}` } : { preset: t.split(":")[0], seed: Number(t.split(":")[1] ?? 1) })) };
const pages: Record<string, Uint8Array[]> = { colour: [], normal: [] };
const finished = Promise.withResolvers<{ name: string; height: number; width: number }[]>();

const server = Bun.serve({
  port: 0,
  maxRequestBodySize: 1 << 30,
  async fetch(request) {
    const [, what, a, b] = new URL(request.url).pathname.split("/");
    if (what === "") return new Response('<!doctype html><script type="module" src="/page.js"></script>', { headers: { "content-type": "text/html" } });
    if (what === "page.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
    if (what === "job") return Response.json(job);
    if (what === "glb") return new Response(Bun.file(files[Number(a)]!));
    if (what === "page") pages[a!]![Number(b)] = new Uint8Array(await request.arrayBuffer());
    else if (what === "done") finished.resolve(await request.json());
    else if (what === "fail") finished.reject(new Error(await request.text()));
    else return new Response(null, { status: 404 });
    return new Response("ok");
  },
});
const chrome = Bun.spawn([resolveChrome(process.cwd(), undefined), "--headless=new", "--no-first-run", "--enable-gpu", "--use-angle=d3d11", `--user-data-dir=${mkdtempSync(join(tmpdir(), "impostors-"))}`, `http://localhost:${server.port}/`], { stdout: "ignore", stderr: "ignore" });
const late = setTimeout(() => finished.reject(new Error("bake-impostors: no result after 5 minutes")), 300_000);
try {
  const subjects = await finished.promise;
  const [width, height] = [cell * around, cell * tilts.length];
  for (const kind of ["colour", "normal"]) {
    const all = Buffer.concat(pages[kind]!);
    await sharp(all, { raw: { width, height: height * subjects.length, channels: 4 }, limitInputPixels: false }).webp({ quality: kind === "colour" ? 90 : 88, alphaQuality: 92, exact: true }).toFile(join(out, `${kind}.webp`));
  }
  await Bun.write(join(out, "atlas.json"), `${JSON.stringify({ cell, around, tilts, trees: subjects.map((s) => ({ ...s, height: Number(s.height.toFixed(3)), width: Number(s.width.toFixed(3)) })) }, null, 2)}\n`);
  for (const s of subjects) console.log(`${s.name}: ${s.height.toFixed(1)} m tall, ${s.width.toFixed(1)} m wide`);
  console.log(`${width} x ${height * subjects.length} px, colour ${(Bun.file(join(out, "colour.webp")).size / 1e6).toFixed(1)} MB, normal ${(Bun.file(join(out, "normal.webp")).size / 1e6).toFixed(1)} MB`);
} finally {
  clearTimeout(late);
  chrome.kill();
  server.stop(true);
}
