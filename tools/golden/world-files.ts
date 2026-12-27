/**
 * Fetches the CC0 files (Poly Haven, ambientCG) that film-worlds needs, into the shelf that `golden` reads:
 * `bun world-files.ts` lists what is missing and how large it is; `--download` fetches it, one file at a time.
 * What the films had changed (KTX2 pictures, a regraded sand, a slimmed boulder) comes unchanged from the source:
 * both sides draw with the same files, so the code is still compared. Exit code: 0 done, 1 some failed,
 * 3 somebody is at the computer, 4 more than 20 GB.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";

import { ACG, ACG_FIELDS, type AcgAsset, acgDownload, acgMapsFromFile } from "../../scripts/real-asset/ambientcg";
import { downloadToFile, getJson } from "../../scripts/real-asset/get-json";
import { textureMaps } from "../../scripts/real-asset/polyhaven";
import { surfaceOf } from "../../scripts/real-asset/surface";

const HOME = "E:/mc-webgpu/scratch/golden/cc0";
/** Read only: the owner's shelf keeps Poly Haven files under the path of their URL. */
const OWNERS = "E:/mc_vault_gohans/real/polyhaven";
const MAY_RUN = "E:/mc-webgpu/scratch/owner/may-run.ps1";
const LIMIT = 20e9;
const AGENT = { "User-Agent": "cc0-fetch/1.0" };
const PLACES = ["grand-buffet", "office-tower", "savanna-highway"];

/** One texture, model or sky as a place wants it. */
type Want = { place: string; source: "polyhaven" | "ambientcg"; id: string; res: string; folder: string; files: string[]; tile?: [number, number] };
type Fetch = { url: string; size: number; md5?: string; keep: string };
/** `to`: where each fetched file belongs, under the shelf. A packed model gets one GLB instead. */
type Item = { want: Want; kind: "texture" | "model" | "packed" | "sky" | "zip"; fetch: Fetch[]; to: string[]; bytes: number };
type Remote = { url: string; size: number; md5?: string };

const { values } = parseArgs({ options: { download: { type: "boolean" }, json: { type: "boolean" } } });

function wants(): Want[] {
  const found = new Map<string, Want>();
  for (const place of PLACES) {
    const pack = JSON.parse(readFileSync(resolve(import.meta.dir, `../../scripts/real-asset/packs/${place}.json`), "utf8")) as {
      local: { relPath: string; sourceMeta: { title: string; url?: string; size?: string } }[];
    };
    for (const { relPath, sourceMeta } of pack.local) {
      const source = /^https:\/\/(polyhaven|ambientcg)\.com\/a\/([\w-]+)$/.exec(sourceMeta.url ?? "");
      if (!source) continue;
      const parts = relPath.split("/");
      const depth = parts[0] === "gpu" ? 3 : parts[0] === "hdri" ? 1 : 2;
      const folder = `worlds/${place}/${parts.slice(0, depth).join("/")}`;
      const tile = /([\d.]+) x ([\d.]+) m/.exec(sourceMeta.size ?? "");
      const want: Want = found.get(folder) ?? {
        place,
        source: source[1] as Want["source"],
        id: source[2]!,
        res: /, (\d+k)$/.exec(sourceMeta.title)?.[1] ?? "1k",
        folder,
        files: [],
        tile: tile ? [Number(tile[1]), Number(tile[2])] : undefined,
      };
      want.files.push(parts.slice(depth).join("/"));
      found.set(folder, want);
    }
  }
  return [...found.values()];
}

const kept = (file: Remote): Fetch => ({ url: file.url, size: file.size, md5: file.md5, keep: `download${new URL(file.url).pathname}` });
const item = (want: Want, kind: Item["kind"], files: Remote[], to: string[]): Item => ({ want, kind, fetch: files.map(kept), to, bytes: files.reduce((sum, file) => sum + file.size, 0) });

async function planned(want: Want): Promise<Item> {
  const { id, res, folder, files } = want;
  if (want.source === "ambientcg") {
    const page = (await getJson(`${ACG}?id=${id}&include=${ACG_FIELDS}`, AGENT)) as { assets?: AcgAsset[] };
    const asset = page.assets?.find((one) => one.id === id);
    if (!asset?.downloads) throw new Error(`ambientCG has no ${id}`);
    const zip = acgDownload(asset.downloads, res);
    return { want, kind: "zip", fetch: [{ url: zip.url, size: zip.size, keep: `download/ambientcg/${id}_${res}.zip` }], to: [folder], bytes: zip.size };
  }
  const offer = (await getJson(`https://api.polyhaven.com/files/${id}`, AGENT)) as Record<string, Record<string, Record<string, Remote & { include?: Record<string, Remote> }>>>;
  if (offer.hdri) {
    const sky = offer.hdri[res]?.hdr;
    if (!sky) throw new Error(`Poly Haven has no ${res} .hdr of ${id}`);
    return item(want, "sky", [sky], [`${folder}/${files[0]}`]);
  }
  // A texture is offered as a glTF ball too.
  if (offer.gltf && !folder.includes("/textures/")) {
    const model = offer.gltf[res]?.gltf;
    if (!model) throw new Error(`Poly Haven has no ${res} glTF of ${id}`);
    const all = { [`${id}_${res}.gltf`]: model, ...model.include };
    const packed = folder.includes("/gpu/");
    return item(want, packed ? "packed" : "model", Object.values(all), Object.keys(all).map((rel) => `${packed ? `../stage/${id}` : folder}/${rel}`));
  }
  const name = folder.split("/").at(-1)!;
  const known = textureMaps(offer);
  // One set can mix sizes: walnut_veneer_02 has a 2k colour and 1k of the rest.
  const maps = files
    .filter((file) => file !== "surface.json")
    .map((file) => {
      const [, short, size] = /^_(\w+)_(\d+k)\.jpg$/.exec(file.slice(name.length)) ?? [];
      const map = offer[known[short ?? ""] ?? ""]?.[size ?? ""]?.jpg;
      if (!map) throw new Error(`Poly Haven has nothing for ${file} in ${id}`);
      return [file, map] as const;
    });
  return item(want, "texture", maps.map(([, map]) => map), maps.map(([file]) => `${folder}/${file}`));
}

const held = (path: string, size: number) => existsSync(path) && statSync(path).size === size;
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

/** Returns when a heavy step may start; ends the program when somebody is at the computer. */
async function askLeave() {
  for (let tries = 0; tries < 60; tries++) {
    const { status, stdout } = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", MAY_RUN], { encoding: "utf8", windowsHide: true });
    if (status === 0) return;
    if (status !== 2) {
      console.error(`stopped, run it again to go on: ${stdout.trim().replaceAll(/\r?\n/g, "; ")}`);
      process.exit(3);
    }
    await Bun.sleep(30_000);
  }
  throw new Error("memory stayed low for half an hour");
}

async function fetched({ url, size, md5, keep }: Fetch) {
  const to = join(HOME, keep);
  if (held(to, size)) return;
  await askLeave();
  const owners = join(OWNERS, new URL(url).pathname);
  const part = `${to}.new`;
  mkdirSync(dirname(to), { recursive: true });
  if (held(owners, size)) copyFileSync(owners, part);
  else await downloadToFile(url, part, { headers: AGENT, size });
  if (md5 && createHash("md5").update(readFileSync(part)).digest("hex") !== md5) throw new Error(`${url} came with other bytes than Poly Haven lists`);
  renameSync(part, to);
  console.error(`${mb(size).padStart(10)}  ${keep}`);
}

async function placed({ want, kind, fetch, to }: Item) {
  for (const one of fetch) await fetched(one);
  const shelf = (path: string) => join(HOME, "shelf", path);
  if (kind === "zip") await acgMapsFromFile(join(HOME, fetch[0]!.keep), shelf(want.folder), want.id);
  else
    for (const [i, path] of to.entries()) {
      mkdirSync(dirname(shelf(path)), { recursive: true });
      copyFileSync(join(HOME, fetch[i]!.keep), shelf(path));
    }
  if (kind === "packed") {
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    const out = shelf(`${want.folder}/${want.files[0]}`);
    mkdirSync(dirname(out), { recursive: true });
    await io.write(out, await io.read(shelf(to[0]!)));
  }
  // The film had slimmed one boulder's JPGs to WebP; the glTF from the source names the JPGs.
  const lost = want.files.filter((file) => file !== "surface.json" && !file.endsWith(".webp") && !existsSync(shelf(`${want.folder}/${file}`)));
  if (lost.length) throw new Error(`the source does not have ${lost.join(", ")}`);
  if (want.files.includes("surface.json")) {
    const files = want.files.filter((file) => file !== "surface.json");
    writeFileSync(shelf(`${want.folder}/surface.json`), `${JSON.stringify(surfaceOf(files, want.tile), null, 2)}\n`);
  }
}

const items: Item[] = [];
const failed: string[] = [];
for (const want of wants()) {
  try {
    items.push(await planned(want));
    await Bun.sleep(200);
  } catch (error) {
    failed.push(`${want.folder}: ${(error as Error).message}`);
  }
}
const files = new Map(items.flatMap((one) => one.fetch).map((one) => [one.keep, one]));
const missing = [...files.values()].filter((one) => !held(join(HOME, one.keep), one.size));
const total = [...files.values()].reduce((sum, one) => sum + one.size, 0);
const left = missing.reduce((sum, one) => sum + one.size, 0);
mkdirSync(HOME, { recursive: true });
writeFileSync(join(HOME, "plan.json"), `${JSON.stringify({ license: "CC0 1.0", total, left, failed, items }, null, 1)}\n`);
if (values.json) console.log(JSON.stringify({ total, left, files: files.size, missing: missing.length, failed }));
else {
  for (const { want, kind, bytes } of items) console.log(`${mb(bytes).padStart(10)}  ${kind.padEnd(7)}  ${want.source}:${want.id} ${want.res}  ${want.folder}`);
  console.log(`${files.size} files, ${mb(total)}; ${missing.length} still to fetch, ${mb(left)}; list: ${HOME}/plan.json`);
}
if (total > LIMIT) {
  console.error(`more than ${LIMIT / 1e9} GB: ask before fetching`);
  process.exit(4);
}
if (values.download)
  for (const one of items) {
    try {
      await placed(one);
    } catch (error) {
      failed.push(`${one.want.folder}: ${(error as Error).message}`);
    }
  }
for (const line of failed) console.error(`failed: ${line}`);
process.exit(failed.length ? 1 : 0);
