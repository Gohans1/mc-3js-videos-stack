import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

import { EXTERNAL, LOCAL, ROOT } from "../../../../../scripts/vault.mjs";
import { copyDecoders } from "../../../viewer/decoders";
import { type Item, picturesDir } from "../store";

const PAGE = `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>html,body{margin:0;background:#1d1e22}#stage{position:relative;width:720px;height:450px;overflow:hidden}</style><div id="stage"></div><script type="module" src="page.js"></script>`;
const SHARED = ["templates/real-film", "films/airport-world", "films/korea-border-world", "films/grand-buffet-demo", "films/office-tower-demo", "films/savanna-highway-demo", "films/homesick-crocodile"].map((film) => join(ROOT, film, "assets/public"));
const WORLDS = "worlds/";
const PACKS = [join(EXTERNAL, "real/packs"), join(LOCAL, "real-packs")];
const RESOURCE_PACKS = ["better-leaves.zip", "actually-3d-blocks-and-items.zip"];

export type StageServer = { url: string; close(): void };

async function bundle(): Promise<string> {
  const out = resolve(picturesDir(), "../pictures-page");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  process.once("exit", () => rmSync(out, { recursive: true, force: true }));
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "page.ts")],
    outdir: out,
    target: "browser",
    format: "esm",
    splitting: true,
    minify: true,
    publicPath: "./",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!built.success) throw new AggregateError(built.logs, "the picture page does not build");
  copyDecoders(out);
  const renderer = join(ROOT, "packages/mc-assets/node_modules/block-model-renderer");
  cpSync(join(renderer, "dist/block_model_renderer_bg.wasm"), join(out, "block_model_renderer_bg.wasm"));
  cpSync(join(renderer, "assets.zip"), join(out, "vendor/bmr_assets.zip"));
  const sheets = built.outputs.filter(({ path }) => path.endsWith(".css")).map(({ path }) => `<link rel="stylesheet" href="${basename(path)}">`);
  writeFileSync(join(out, "index.html"), PAGE + sheets.join(""));
  return out;
}

async function codeModule(out: string, item: Item | undefined): Promise<string | null> {
  if (!item?.file || !item.file.endsWith(".ts")) return null;
  const built = await Bun.build({ entrypoints: [item.file], target: "browser", format: "esm", minify: true });
  if (!built.success) throw new AggregateError(built.logs, `${item.file} does not build`);
  const path = join(out, `code-${crypto.randomUUID()}.js`);
  await Bun.write(path, built.outputs[0]!);
  return path;
}

function inside(base: string, rel: string): string | null {
  const path = resolve(base, rel);
  return path.startsWith(resolve(base) + sep) && existsSync(path) ? path : null;
}

function minecraftArchives(): Map<string, string> {
  const packs = join(LOCAL, "packs");
  const mods = (existsSync(packs) ? readdirSync(packs) : []).filter((name) => /\.(jar|zip)$/.test(name) && !RESOURCE_PACKS.includes(name));
  return new Map([
    ["vanilla", join(LOCAL, "jar/client_assets.zip")],
    ...[...mods, ...RESOURCE_PACKS.filter((name) => existsSync(join(packs, name)))].map((name) => [name, join(packs, name)] as [string, string]),
  ]);
}

function send(path: string, request: Request): Response {
  const file = Bun.file(path);
  const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get("range") ?? "");
  if (!range) return new Response(file);
  return new Response(file.slice(Number(range[1]), Number(range[2]) + 1), { status: 206 });
}

export async function serveStage(items: readonly Item[]): Promise<StageServer> {
  const byUid = new Map(items.map((item) => [item.uid, item]));
  const own = [...new Set(items.flatMap(({ file, preview }) => (preview?.loader === "code" && /^.*\/films\/[^/]+/.exec(file ?? "")) || []))].map((film) => join(film, "assets/public"));
  const out = await bundle();
  const archives = minecraftArchives();
  const base = `/${crypto.randomUUID()}/`;

  const find = async (path: string, query: URLSearchParams): Promise<string | null> => {
    if (path === "api/file") {
      const item = byUid.get(query.get("uid") ?? "");
      const source = query.get("part") === "model" ? item?.preview?.model : item?.file;
      const rel = query.get("rel");
      if (!source) return null;
      if (rel === null) return source;
      const folder = dirname(source);
      return inside(dirname(folder), join(basename(folder), rel)) ?? item?.files?.find((file) => basename(file) === basename(rel)) ?? null;
    }
    const code = /^code\/(.+)\.js$/.exec(path)?.[1];
    if (code) return codeModule(out, byUid.get(code));
    if (path.startsWith("mc/")) return archives.get(path.slice(3)) ?? null;
    if (path.startsWith("mcasset/")) return inside(LOCAL, path);
    const packed = path.startsWith(WORLDS) ? PACKS.map((folder) => inside(folder, path.slice(WORLDS.length))) : [];
    return inside(out, path) ?? [...[...SHARED, ...own].map((folder) => inside(folder, path)), ...packed].find(Boolean) ?? null;
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 120,
    async fetch(request) {
      const url = new URL(request.url);
      const decoder = /^\/__basis\/([\w.]+)$/.exec(url.pathname)?.[1];
      if (decoder) return new Response(Bun.file(join(out, decoder)));
      const known = url.pathname.startsWith(base) || url.pathname.startsWith("/mcasset/");
      if (!known) return new Response(null, { status: 404 });
      const path = decodeURIComponent(url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname.slice(1));
      if (path === "") return new Response(Bun.file(join(out, "index.html")));
      if (path === "mc/") return Response.json([...archives.keys()]);
      const found = await find(path, url.searchParams);
      return found && existsSync(found) ? send(found, request) : new Response(null, { status: 404 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}${base}`,
    close: () => void server.stop(true),
  };
}
