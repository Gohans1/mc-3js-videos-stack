import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import { cliArgs, needFilm, numberArg } from "../packages/live-studio/src/cli.mjs";
import {
  ACG,
  ACG_FIELDS,
  ACG_TYPES,
  type AcgAsset,
  acgDownload,
  acgMaps,
  acgTile,
} from "./real-asset/ambientcg";
import { textureMaps } from "./real-asset/polyhaven";
import { EXTERNAL, ROOT } from "./vault.mjs";

const HELP = `Usage: bun run real-asset <command> [id-or-query] [options]

Find and download photoreal assets into the film, with a license ledger. Run inside a film, or pass --film.
Sources: Poly Haven (CC0 models, HDRIs, PBR textures; no key), ambientCG (CC0 materials, decals and leaf/foliage
atlases; no key) and Sketchfab (GLB; SKETCHFAB_API_TOKEN in the root .env.local).

  bun run real-asset search "oil barrel" --type model
  bun run real-asset search "overcast field" --type hdri
  bun run real-asset search "fire hydrant" --source sketchfab
  bun run real-asset info polyhaven:Barrel_01
  bun run real-asset get polyhaven:Barrel_01 --res 2k
  bun run real-asset get polyhaven:kloofendal_48d_partly_cloudy
  bun run real-asset search "wallpaper" --type texture
  bun run real-asset get ambientcg:Carpet016 --res 2k
  bun run real-asset get sketchfab:7f9164e6018c4ec7a3585bbf6e6d70df --as hydrant
  bun run real-asset credits

search <query>      Ranked matches. Poly Haven matches id, name, tags and categories; ambientCG its own search (textures:
                    materials, decals, atlases); Sketchfab lists only downloadable
                    models under CC0, CC BY or CC BY-SA (commercial use allowed). Ids print as source:id.
                    Without a Sketchfab token a model search falls back to Poly Haven only.
info <id>           License, author, real-world size, polycount and the resolutions on offer.
get <id>            Download into assets/public/<dir>/ and record source, author and license in <dir>/SOURCES.json.
                    Poly Haven model: <dir>/<id>/<id>_<res>.gltf with its .bin and textures (load it with loadModel).
                    Poly Haven HDRI: <dir>/<id>_<res>.hdr (loadHdriLightingAndBackdrop: image-based light + grounded backdrop).
                    Poly Haven texture: <dir>/<id>/ diff (or one col_1, col_2... per colour variant), nor_gl, arm (AO/rough/metal)
                    and disp JPGs for MeshStandardMaterial.
                    ambientCG: <dir>/<id>/<id>_Color, _NormalGL, _Roughness and, when made, _AmbientOcclusion, _Metalness,
                    _Opacity, _Displacement JPGs (the zip's DirectX normals and other engines' files are left out).
                    Sketchfab: <dir>/<name>.glb. NonCommercial, NoDerivs, Standard and Editorial licenses are refused.
                    CC BY-SA needs --allow-share-alike: whether a video using it must itself be CC BY-SA is unsettled.
                    Files already on disk at the expected size are kept, so a rerun resumes an interrupted get.
                    A name already recorded for a different asset, or a file there that no ledger records, is refused;
                    pick another with --as. The ledger entry is written before the download, so a rerun resumes.
stock <list.json>   Fill the shared shelf (<externalRoot>/real: original downloads shared by every film, on the
                    vault.json "externalRoot" drive or MC_VAULT_EXTERNAL) without touching a film:
                    a JSON array of {"id": "polyhaven:<id>", "ambientcg:<id>" or "sketchfab:<uid>", "res"?: "1k"} or the same with
                    {source, id, resolution}. Reruns skip files already shelved at the right size, so an interrupted
                    stock resumes. get copies from the shelf when the file is there, and shelves what it downloads;
                    with that drive unplugged, get downloads straight into the film.
shelf [words]       What is on the shelf, offline: id, name, type, categories, real size, polycount; words filter it.
credits             Every SOURCES.json under assets/public and sound/ as attribution lines for the video description:
                    title, author, source and license link (CC BY needs them), plus "changes" when an entry records edits.

--source <s>        polyhaven, ambientcg, sketchfab or all (search; default all for models and textures, polyhaven
                    for HDRIs).
--type <t>          model, hdri or texture (search; default model). Sketchfab has models only, ambientCG textures only.
-n <count>          Results per source (search; default 8, at most 24).
--res <r>           1k, 2k, 4k or 8k (get, Poly Haven and ambientCG; default 1k, falls back to the largest offered below it).
--as <name>         File or folder name: letters, digits, dot, dash, underscore (get; default the asset id,
                    or the model name for Sketchfab).
--dir <dir>         Folder under assets/public, such as models/street (get; default models, hdri or textures by type).
--allow-share-alike Let get download a CC BY-SA Sketchfab model.
--film <path>       Film folder (default the current folder).
--json              Machine-readable output (search, info, get, credits).

Not here: Fab/Megascans and Mixamo need the logged-in browser profile (Chrome on CDP 9334, profile
~/.agent-browser/profiles/assets); download there, then record the file by hand in that folder's SOURCES.json.
74 free Megascans (ground cover, rocks, logs, rubble, food, doors) already wait in <externalRoot>/real/megascans.
Load in code: src/world.ts has loadModel, standModel (any download to real height on y=0) and loadHdriLightingAndBackdrop. Look at the result: bun run render stills --at <seconds>.`;

const argv = cliArgs(
  HELP,
  [
    "--source SOURCE",
    "--type TYPE",
    "-n COUNT",
    "--res RES",
    "--as NAME",
    "--dir DIR",
    "--film PATH",
    "--json",
    "--allow-share-alike",
  ],
  16,
);
const { values, positionals: words } = parseArgs({
  args: argv,
  allowPositionals: true,
  options: {
    source: { type: "string" },
    type: { type: "string" },
    n: { type: "string", short: "n" },
    res: { type: "string" },
    as: { type: "string" },
    dir: { type: "string" },
    film: { type: "string" },
    json: { type: "boolean" },
    "allow-share-alike": { type: "boolean" },
  },
});
const json = Boolean(values.json);
const fail = (why: string): never => {
  console.error(why);
  process.exit(2);
};

const UA = { "User-Agent": "mc-films-real-asset" };
const CC0_URL = "https://creativecommons.org/publicdomain/zero/1.0/";
const PH = "https://api.polyhaven.com";
const SF = "https://api.sketchfab.com/v3";
const SF_LICENSES = ["cc0", "by", "by-sa"] as const;
const TYPES = { model: "models", hdri: "hdris", texture: "textures" } as const;
const DIRS = { model: "models", hdri: "hdri", texture: "textures" } as const;
const RESOLUTIONS = ["1k", "2k", "4k", "8k"];
const SHELF = join(EXTERNAL, "real");
const SHELF_CATALOG = join(SHELF, "catalog.json");
type AssetType = keyof typeof TYPES;

const getJson = async (url: string, headers: Record<string, string> = {}) => {
  const r = await fetch(url, {
    headers: { ...UA, ...headers },
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) throw new Error(`${url} answered ${r.status} ${r.statusText}`);
  return r.json();
};

const SAFE_NAME = /^[\w-][\w.-]*$/;
const assetDirName = (fallback: string) => {
  const dirName = values.dir ?? fallback;
  if (!dirName.split("/").every((part) => SAFE_NAME.test(part)))
    fail(
      `--dir takes folder names under assets/public joined by /, such as models/street; got ${dirName}`,
    );
  return dirName;
};
const assetName = (fallback: string) => {
  const name = values.as ?? fallback;
  if (!SAFE_NAME.test(name))
    fail(`--as takes letters, digits, dot, dash and underscore, such as oil-barrel; got ${name}`);
  return name;
};

const MISSING_TOKEN = `SKETCHFAB_API_TOKEN is not set: add SKETCHFAB_API_TOKEN=<token> to ${join(ROOT, ".env.local")} (token: sketchfab.com/settings/password)`;
const hasSketchfabToken = () => Boolean(process.env.SKETCHFAB_API_TOKEN?.trim());
const sketchfabToken = () => process.env.SKETCHFAB_API_TOKEN?.trim() || fail(MISSING_TOKEN);
const sketchfab = (path: string) =>
  getJson(`${SF}${path}`, { Authorization: `Token ${sketchfabToken()}` });

const parseId = (id: string | undefined) => {
  const m = /^(polyhaven|ambientcg|sketchfab):(\S+)$/.exec(id ?? "");
  return m
    ? { source: m[1] as "polyhaven" | "ambientcg" | "sketchfab", id: m[2]! }
    : fail(
        `which asset? ids look like polyhaven:Barrel_01, ambientcg:Carpet016 or sketchfab:<uid>, from bun run real-asset search <words>`,
      );
};

const typeOf = (phType: number): AssetType =>
  (["hdri", "texture", "model"] as const)[phType] ?? "model";
const metres = (dims?: number[]) =>
  dims?.length === 3 || dims?.length === 2
    ? `${dims.map((d) => (d / 1000).toFixed(2)).join(" x ")} m (${dims.length === 3 ? "width x depth x height" : "width x height"})`
    : undefined;
const authors = (a: Record<string, string> = {}) => Object.keys(a).join(", ");

async function searchPolyHaven(query: string, type: AssetType, n: number) {
  const all: Record<string, any> = await getJson(`${PH}/assets?t=${TYPES[type]}`);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return Object.entries(all)
    .map(([id, a]) => {
      const hay = [id, a.name, ...(a.tags ?? []), ...(a.categories ?? [])].join(" ").toLowerCase();
      return { id, a, score: terms.filter((t) => hay.includes(t)).length };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score || y.a.download_count - x.a.download_count)
    .slice(0, n)
    .map(({ id, a }) => ({
      id: `polyhaven:${id}`,
      name: a.name,
      type,
      license: "CC0",
      author: authors(a.authors),
      size: metres(a.dimensions),
      polycount: a.polycount,
    }));
}

async function searchSketchfab(query: string, n: number) {
  const pages = await Promise.all(
    SF_LICENSES.map((license) =>
      sketchfab(
        `/search?type=models&downloadable=true&count=${n}&license=${license}&q=${encodeURIComponent(query)}`,
      ),
    ),
  );
  const rows = [];
  for (let i = 0; i < n; i++)
    for (const page of pages) {
      const r = page.results?.[i];
      if (r)
        rows.push({
          id: `sketchfab:${r.uid}`,
          name: r.name,
          type: "model" as const,
          license: r.license?.label,
          author: r.user?.displayName,
          faces: r.faceCount,
          glbMB: r.archives?.glb?.size ? +(r.archives.glb.size / 1e6).toFixed(1) : undefined,
        });
    }
  return rows.slice(0, n);
}

async function acgAssets(query: string): Promise<AcgAsset[]> {
  const page = await getJson(`${ACG}?${query}&include=${ACG_FIELDS}`);
  return page.assets ?? [];
}

async function acgInfo(id: string) {
  const [a] = await acgAssets(`id=${encodeURIComponent(id)}`);
  if (!a || a.id.toLowerCase() !== id.toLowerCase())
    fail(`ambientCG has no ${id}: bun run real-asset search <words> --type texture`);
  if (!ACG_TYPES.split(",").includes(a!.type))
    fail(
      `${id} is an ambientCG ${a!.type}; only ${ACG_TYPES.replaceAll(",", ", ")} sets are fetched here`,
    );
  return a!;
}

async function searchAmbientCg(query: string, n: number) {
  const found = await acgAssets(
    `type=${ACG_TYPES}&q=${encodeURIComponent(query)}&sort=popular&limit=${n}`,
  );
  return found.map((a) => ({
    id: `ambientcg:${a.id}`,
    name: a.title,
    type: "texture" as const,
    license: "CC0",
    author: "ambientCG",
    size: acgTile(a.dimensions),
    kind: a.type,
  }));
}

async function phInfo(id: string) {
  const a = await getJson(`${PH}/info/${id}`);
  if (!a?.name) fail(`Poly Haven has no ${id}: bun run real-asset search <words>`);
  return a;
}

const readLedger = (dir: string) => {
  const path = join(dir, "SOURCES.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
};
const claimLedgerEntry = (
  dir: string,
  file: string,
  shown: string,
  entry: Record<string, unknown> & { url: string },
) => {
  const ledger = readLedger(dir);
  const held = ledger[file];
  if (held && held.url !== entry.url)
    fail(`${shown} already holds "${held.title}" (${held.url}); pass --as <another name>`);
  if (!held && existsSync(join(dir, file)))
    fail(
      `${shown} is already there but no SOURCES.json records it (placed by hand?); record it there, or pass --as <another name>`,
    );
  ledger[file] = { ...entry, ...(held?.changes ? { changes: held.changes } : {}) };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SOURCES.json"), `${JSON.stringify(ledger, null, 2)}\n`);
};

const download = async (url: string, at: string) => {
  mkdirSync(dirname(at), { recursive: true });
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(600_000) });
  if (!r.ok) throw new Error(`download failed (${r.status}): ${url}`);
  const part = `${at}.part`;
  writeFileSync(part, new Uint8Array(await r.arrayBuffer()));
  renameSync(part, at);
};

const held = (at: string, size?: number) =>
  existsSync(at) && (size === undefined || statSync(at).size === size);

const shelve = async (url: string, key: string, size?: number) => {
  const at = join(SHELF, key);
  if (!held(at, size)) await download(url, at);
  return at;
};

const place = async (url: string, key: string, to: string, size?: number) => {
  if (!existsSync(EXTERNAL)) {
    if (held(to, size)) return false;
    await download(url, to);
    return true;
  }
  const at = await shelve(url, key, size);
  if (held(to, statSync(at).size)) return false;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(at, to);
  return true;
};

const phKey = (url: string) => `polyhaven${new URL(url).pathname}`;

const pickRes = (offered: Record<string, unknown>, want: string) => {
  const fit = RESOLUTIONS.slice(0, RESOLUTIONS.indexOf(want) + 1)
    .reverse()
    .find((r) => r in offered);
  return fit ?? fail(`no ${want} or smaller on offer; it has ${Object.keys(offered).join(", ")}`);
};

type GetReport = {
  id: string;
  type: AssetType;
  license: string;
  files: string[];
  downloaded: boolean;
  loadPath: string;
  notes: string[];
  next: string;
};

type ShelfFile = { url: string; size?: number; rel: string };

async function phPlan(id: string, want: string) {
  const [a, files] = await Promise.all([phInfo(id), getJson(`${PH}/files/${id}`)]);
  const type = typeOf(a.type);
  if (type === "hdri") {
    const res = pickRes(files.hdri, want);
    const f = files.hdri[res].hdr;
    return { a, type, res, files: [{ url: f.url, size: f.size, rel: `${id}_${res}.hdr` }] };
  }
  if (type === "model") {
    const res = pickRes(files.gltf, want);
    const g = files.gltf[res].gltf;
    const main: ShelfFile = { url: g.url, size: g.size, rel: g.url.split("/").pop() };
    const included = Object.entries<any>(g.include ?? {}).map(([rel, f]) => ({
      url: f.url,
      size: f.size,
      rel,
    }));
    return { a, type, res, files: [main, ...included] };
  }
  const named = textureMaps(files);
  const res = pickRes(files[Object.values(named)[0]], want);
  const maps = Object.entries(named).flatMap(([short, key]) => {
    const f = files[key]?.[res]?.jpg;
    return f ? [{ url: f.url, size: f.size, rel: `${id}_${short}_${res}.jpg` }] : [];
  });
  return { a, type, res, files: maps };
}

async function getPolyHaven(id: string, film: string, want: string): Promise<GetReport> {
  const { a, type, res, files } = await phPlan(id, want);
  const dirName = assetDirName(DIRS[type]);
  const dir = join(film, "assets/public", dirName);
  const name = assetName(id);
  const url = `https://polyhaven.com/a/${id}`;
  const credit = { author: authors(a.authors), url, license: "CC0 1.0", licenseUrl: CC0_URL };
  const report = { id: `polyhaven:${id}`, type, license: "CC0 1.0", notes: [] as string[] };
  if (type === "hdri") {
    const file = `${name}_${res}.hdr`;
    const loadPath = `${dirName}/${file}`;
    claimLedgerEntry(dir, file, loadPath, { title: `${a.name}, ${res}`, ...credit });
    const hdr = files[0]!;
    const downloaded = await place(hdr.url, phKey(hdr.url), join(dir, file), hdr.size);
    return {
      ...report,
      files: [`assets/public/${loadPath}`],
      downloaded,
      loadPath,
      next: `in src/world.ts, loadHdriLightingAndBackdrop(renderer, "${loadPath}"); its sun sits where the HDRI's is, so match lights.json key az/el to it`,
    };
  }
  if (type === "model") {
    claimLedgerEntry(dir, name, `${dirName}/${name}`, { title: `${a.name}, ${res}`, ...credit });
    const folder = join(dir, name);
    let downloaded = false;
    for (const f of files)
      downloaded = (await place(f.url, phKey(f.url), join(folder, f.rel), f.size)) || downloaded;
    const loadPath = `${dirName}/${name}/${files[0]!.rel}`;
    return {
      ...report,
      files: [`assets/public/${dirName}/${name}/ (${files.length} files)`],
      downloaded,
      loadPath,
      notes: [`real size ${metres(a.dimensions) ?? "unknown"}, ${a.polycount ?? "?"} polygons`],
      next: `in src/world.ts, await loadModel("${loadPath}", "${a.name}") and add it to the group`,
    };
  }
  claimLedgerEntry(dir, name, `${dirName}/${name}`, { title: `${a.name}, ${res}`, ...credit });
  const folder = join(dir, name);
  const written: string[] = [];
  let downloaded = false;
  for (const f of files) {
    const file = f.rel.replace(id, name);
    downloaded = (await place(f.url, phKey(f.url), join(folder, file), f.size)) || downloaded;
    written.push(`assets/public/${dirName}/${name}/${file}`);
  }
  const tile = metres(a.dimensions);
  return {
    ...report,
    files: written,
    downloaded,
    loadPath: `${dirName}/${name}/`,
    notes: tile ? [`one tile covers ${tile}`] : [],
    next: "MeshStandardMaterial with map=diff, or one of the col* colour variants (colorSpace SRGBColorSpace), normalMap=nor_gl, and arm as aoMap, roughnessMap and metalnessMap (three reads AO from R, roughness from G, metalness from B); wrapS/wrapT RepeatWrapping, repeat = surface size / tile size",
  };
}

type Mat4 = number[];
const multiply = (a: Mat4, b: Mat4): Mat4 =>
  Array.from({ length: 16 }, (_, i) => {
    const row = i % 4,
      col = Math.floor(i / 4);
    return (
      a[row]! * b[col * 4]! +
      a[4 + row]! * b[col * 4 + 1]! +
      a[8 + row]! * b[col * 4 + 2]! +
      a[12 + row]! * b[col * 4 + 3]!
    );
  });
const compose = (t = [0, 0, 0], [x, y, z, w] = [0, 0, 0, 1], s = [1, 1, 1]): Mat4 => [
  (1 - 2 * (y * y + z * z)) * s[0]!,
  2 * (x * y + z * w) * s[0]!,
  2 * (x * z - y * w) * s[0]!,
  0,
  2 * (x * y - z * w) * s[1]!,
  (1 - 2 * (x * x + z * z)) * s[1]!,
  2 * (y * z + x * w) * s[1]!,
  0,
  2 * (x * z + y * w) * s[2]!,
  2 * (y * z - x * w) * s[2]!,
  (1 - 2 * (x * x + y * y)) * s[2]!,
  0,
  t[0]!,
  t[1]!,
  t[2]!,
  1,
];

const glbBounds = (path: string) => {
  const buf = readFileSync(path);
  const doc = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString("utf8"));
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  const visit = (index: number, parent: Mat4) => {
    const node = doc.nodes[index];
    const world = multiply(
      parent,
      node.matrix ?? compose(node.translation, node.rotation, node.scale),
    );
    for (const prim of doc.meshes?.[node.mesh]?.primitives ?? []) {
      const { min, max } = doc.accessors[prim.attributes.POSITION];
      for (let c = 0; c < 8; c++) {
        const p = [c & 1 ? max[0] : min[0], c & 2 ? max[1] : min[1], c & 4 ? max[2] : min[2]];
        for (let k = 0; k < 3; k++) {
          const v = world[k]! * p[0] + world[4 + k]! * p[1] + world[8 + k]! * p[2] + world[12 + k]!;
          lo[k] = Math.min(lo[k]!, v);
          hi[k] = Math.max(hi[k]!, v);
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const root of doc.scenes[doc.scene ?? 0].nodes) visit(root, compose());
  return { min: lo, size: hi.map((h, k) => h - lo[k]!) };
};

async function getSketchfab(uid: string, film: string): Promise<GetReport> {
  const m = await sketchfab(`/models/${uid}`);
  const slug = m.license?.slug;
  if (!SF_LICENSES.includes(slug))
    fail(
      `${m.name} is under ${m.license?.label ?? "an unknown license"}: only CC0, CC BY and CC BY-SA allow commercial reuse with credit; pick another (bun run real-asset search <words> --source sketchfab)`,
    );
  if (slug === "by-sa" && !values["allow-share-alike"])
    fail(
      `${m.name} is CC BY-SA: whether a video using it must itself be CC BY-SA is unsettled, so prefer a CC0 or CC BY model; pass --allow-share-alike to take it anyway`,
    );
  const dl = await sketchfab(`/models/${uid}/download`);
  if (!dl.glb?.url)
    fail(`${m.name} offers no GLB download (only ${Object.keys(dl).join(", ")}); pick another`);
  const dirName = assetDirName(DIRS.model);
  const dir = join(film, "assets/public", dirName);
  const slugged = m.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const file = `${assetName(slugged || uid)}.glb`;
  const url = m.viewerUrl ?? `https://sketchfab.com/3d-models/${uid}`;
  const license = m.license.fullName ?? m.license.label;
  claimLedgerEntry(dir, file, `${dirName}/${file}`, {
    title: m.name,
    author: m.user?.displayName,
    url,
    license,
    licenseUrl: m.license.url,
  });
  const downloaded = await place(dl.glb.url, `sketchfab/${uid}.glb`, join(dir, file), dl.glb.size);
  const { min, size } = glbBounds(join(dir, file));
  const f = (v: number) => +v.toFixed(3);
  const offset = Math.hypot(min[0]! + size[0]! / 2, min[1]!, min[2]! + size[2]! / 2);
  const centred = offset < 0.05 * Math.max(...size);
  return {
    id: `sketchfab:${uid}`,
    type: "model",
    license,
    files: [
      `assets/public/${dirName}/${file} (${(dl.glb.size / 1e6).toFixed(1)} MB, ${m.faceCount ?? "?"} faces)`,
    ],
    downloaded,
    loadPath: `${dirName}/${file}`,
    notes: [
      `as exported: ${size.map(f).join(" x ")} units (x y z, y up)${centred ? "" : ", origin far from its base centre"}`,
      ...(slug === "cc0"
        ? []
        : ["credit needed: bun run real-asset credits prints the line for the video description"]),
      ...(slug === "by-sa"
        ? [
            "ShareAlike: whether a video using this model must itself be CC BY-SA is unsettled; prefer CC0 or CC BY for a published video",
          ]
        : []),
    ],
    next: `in src/world.ts, standModel(await loadModel("${dirName}/${file}", "${m.name}"), <real height in metres>) sizes it, stands it on y=0 and centres it in a group you position`,
  };
}

const acgKey = (url: string) => `ambientcg/${new URL(url).searchParams.get("file")}`;

async function acgZip(url: string, size: number) {
  if (existsSync(EXTERNAL))
    return new Uint8Array(readFileSync(await shelve(url, acgKey(url), size)));
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(600_000) });
  if (!r.ok) throw new Error(`download failed (${r.status}): ${url}`);
  return new Uint8Array(await r.arrayBuffer());
}

async function getAmbientCg(id: string, film: string, want: string): Promise<GetReport> {
  const a = await acgInfo(id);
  const zip = acgDownload(a.downloads ?? [], want);
  const dirName = assetDirName(DIRS.texture);
  const dir = join(film, "assets/public", dirName);
  const name = assetName(a.id);
  claimLedgerEntry(dir, name, `${dirName}/${name}`, {
    title: `${a.title}, ${zip.res}`,
    author: "ambientCG",
    url: a.url,
    license: "CC0 1.0",
    licenseUrl: CC0_URL,
  });
  const folder = join(dir, name);
  const maps = acgMaps(await acgZip(zip.url, zip.size), name);
  let downloaded = false;
  for (const [file, bytes] of Object.entries(maps))
    if (!held(join(folder, file), bytes.length)) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, file), bytes);
      downloaded = true;
    }
  const tile = acgTile(a.dimensions);
  return {
    id: `ambientcg:${a.id}`,
    type: "texture",
    license: "CC0 1.0",
    files: Object.keys(maps).map((f) => `assets/public/${dirName}/${name}/${f}`),
    downloaded,
    loadPath: `${dirName}/${name}/`,
    notes: [`ambientCG ${a.type}`, ...(tile ? [`one tile covers ${tile}`] : [])],
    next:
      a.type === "material"
        ? "MeshStandardMaterial with map=_Color (colorSpace SRGBColorSpace), normalMap=_NormalGL, roughnessMap=_Roughness, aoMap=_AmbientOcclusion and metalnessMap=_Metalness when present; wrapS/wrapT RepeatWrapping, repeat = surface size / tile size"
        : "a plane (or DecalGeometry) with map=_Color (SRGBColorSpace), alphaMap=_Opacity when present, transparent or alphaTest, normalMap=_NormalGL; polygonOffset keeps a decal off the surface it sits on",
  };
}

const creditLine = (r: Record<string, string | undefined>) =>
  [
    `"${r.title}" by ${r.author ?? "unknown"} (${r.url})`,
    `licensed under ${r.license}${r.licenseUrl ? ` (${r.licenseUrl})` : ""}`,
    r.changes && `changes: ${r.changes}`,
  ]
    .filter(Boolean)
    .join(", ");

type ShelfEntry = {
  id: string;
  name: string;
  type: AssetType;
  res?: string;
  categories: string[];
  tags: string[];
  size?: string;
  polycount?: number;
  license: string;
  author?: string;
  url: string;
  files: string[];
  MB: number;
};
const readShelf = (): Record<string, ShelfEntry> =>
  existsSync(SHELF_CATALOG) ? JSON.parse(readFileSync(SHELF_CATALOG, "utf8")) : {};
const writeShelf = (shelf: Record<string, ShelfEntry>) => {
  mkdirSync(SHELF, { recursive: true });
  writeFileSync(
    `${SHELF_CATALOG}.part`,
    `${JSON.stringify(shelf, null, 2)}
`,
  );
  renameSync(`${SHELF_CATALOG}.part`, SHELF_CATALOG);
};

async function stockPolyHaven(id: string, want: string): Promise<ShelfEntry> {
  const { a, type, res, files } = await phPlan(id, want);
  const keys = [];
  for (const f of files) keys.push(relative(SHELF, await shelve(f.url, phKey(f.url), f.size)));
  return {
    id: `polyhaven:${id}`,
    name: a.name,
    type,
    res,
    categories: a.categories ?? [],
    tags: a.tags ?? [],
    size: metres(a.dimensions),
    polycount: a.polycount,
    license: "CC0 1.0",
    author: authors(a.authors),
    url: `https://polyhaven.com/a/${id}`,
    files: keys.map((k) => k.replaceAll("\\", "/")),
    MB: +(files.reduce((sum, f) => sum + (f.size ?? 0), 0) / 1e6).toFixed(1),
  };
}

async function stockSketchfab(uid: string): Promise<ShelfEntry> {
  const m = await sketchfab(`/models/${uid}`);
  const slug = m.license?.slug;
  if (!SF_LICENSES.includes(slug) || (slug === "by-sa" && !values["allow-share-alike"]))
    throw new Error(`${m.name} is under ${m.license?.label ?? "an unknown license"}; not shelved`);
  const dl = await sketchfab(`/models/${uid}/download`);
  if (!dl.glb?.url) throw new Error(`${m.name} offers no GLB download`);
  const at = await shelve(dl.glb.url, `sketchfab/${uid}.glb`, dl.glb.size);
  return {
    id: `sketchfab:${uid}`,
    name: m.name,
    type: "model",
    categories: (m.categories ?? []).map((c: { name: string }) => c.name),
    tags: (m.tags ?? []).map((t: { name: string }) => t.name),
    polycount: m.faceCount,
    license: m.license.fullName ?? m.license.label,
    author: m.user?.displayName,
    url: m.viewerUrl ?? `https://sketchfab.com/3d-models/${uid}`,
    files: [relative(SHELF, at).replaceAll("\\", "/")],
    MB: +(dl.glb.size / 1e6).toFixed(1),
  };
}

async function stockAmbientCg(id: string, want: string): Promise<ShelfEntry> {
  const a = await acgInfo(id);
  const zip = acgDownload(a.downloads ?? [], want);
  const at = await shelve(zip.url, acgKey(zip.url), zip.size);
  return {
    id: `ambientcg:${a.id}`,
    name: a.title,
    type: "texture",
    res: zip.res,
    categories: [a.type],
    tags: a.tags ?? [],
    size: acgTile(a.dimensions),
    license: "CC0 1.0",
    author: "ambientCG",
    url: a.url,
    files: [relative(SHELF, at).replaceAll("\\", "/")],
    MB: +(zip.size / 1e6).toFixed(1),
  };
}

const stockItems = (path: string) => {
  const raw = JSON.parse(readFileSync(resolve(path), "utf8"));
  if (!Array.isArray(raw))
    fail(`${path} must hold a JSON array of {"id": "polyhaven:<id>", "res"?: "1k"}`);
  return raw.map((item: Record<string, string>) => ({
    id: item.id?.includes(":") ? item.id : `${item.source}:${item.id}`,
    res: item.res ?? item.resolution ?? "1k",
  }));
};

const ledgers = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? ledgers(join(dir, e.name))
          : e.name === "SOURCES.json"
            ? [join(dir, e.name)]
            : [],
      );

const [command, ...rest] = words;
const target = command === "search" ? rest.join(" ") : rest[0];
if (command === "credits" && rest.length) fail(`credits takes no words, got ${rest.join(" ")}`);
if (command === "stock" && rest.length > 1)
  fail(`stock takes one list file, got ${rest.join(" ")}`);
if ((command === "info" || command === "get") && rest.length > 1)
  fail(`${command} takes one id, got ${rest.join(" ")}`);
const filmDir = () => needFilm(resolve(values.film ?? process.cwd()), { warnProtected: false });

try {
  if (command === "search") {
    if (!target) fail(`search what? bun run real-asset search "oil barrel" --type model`);
    const type = (values.type ?? "model") as AssetType;
    if (!Object.hasOwn(TYPES, type)) fail(`--type takes model, hdri or texture, got ${type}`);
    const source = values.source ?? (type === "hdri" ? "polyhaven" : "all");
    if (!["polyhaven", "ambientcg", "sketchfab", "all"].includes(source))
      fail(`--source takes polyhaven, ambientcg, sketchfab or all, got ${source}`);
    if (source === "sketchfab" && type !== "model")
      fail("Sketchfab has models only: drop --type, or use --source polyhaven");
    if (source === "ambientcg" && type !== "texture")
      fail("ambientCG is searched for textures only here: add --type texture");
    const n =
      values.n === undefined ? 8 : numberArg("-n", values.n, { min: 1, max: 24, int: true });
    if (source === "sketchfab" && !hasSketchfabToken()) fail(MISSING_TOKEN);
    const withSketchfab = source !== "polyhaven" && type === "model";
    if (withSketchfab && !hasSketchfabToken()) console.error(`Poly Haven only: ${MISSING_TOKEN}`);
    const withAmbientCg = (source === "all" || source === "ambientcg") && type === "texture";
    const rows = [
      ...(source === "all" || source === "polyhaven" ? await searchPolyHaven(target, type, n) : []),
      ...(withAmbientCg
        ? await searchAmbientCg(target, n).catch((e: Error) =>
            source === "ambientcg"
              ? fail(e.message)
              : (console.error(`ambientCG left out: ${e.message}`), []),
          )
        : []),
      ...(withSketchfab && hasSketchfabToken()
        ? await searchSketchfab(target, n).catch((e: Error) =>
            source === "sketchfab"
              ? fail(e.message)
              : (console.error(`Poly Haven only: ${e.message}`), []),
          )
        : []),
    ];
    if (json) console.log(JSON.stringify(rows, null, 2));
    else if (!rows.length) console.log(`nothing for "${target}": try fewer or broader words`);
    else {
      for (const r of rows)
        console.log(
          [
            r.id,
            r.name,
            r.license,
            r.author,
            "size" in r && r.size,
            "polycount" in r && r.polycount && `${r.polycount} polys`,
            "faces" in r && r.faces && `${r.faces} faces`,
            "glbMB" in r && r.glbMB && `${r.glbMB} MB`,
            "kind" in r && r.kind,
          ]
            .filter(Boolean)
            .join(" | "),
        );
      console.log(`next: bun run real-asset info <id>, then bun run real-asset get <id>`);
    }
  } else if (command === "info") {
    const { source, id } = parseId(target);
    if (source === "polyhaven") {
      const [a, files] = await Promise.all([phInfo(id), getJson(`${PH}/files/${id}`)]);
      const type = typeOf(a.type);
      const offered = Object.keys(
        type === "hdri"
          ? files.hdri
          : type === "model"
            ? files.gltf
            : files[Object.values(textureMaps(files))[0]],
      );
      const info = {
        id: target,
        name: a.name,
        type,
        license: "CC0 1.0",
        author: authors(a.authors),
        size: metres(a.dimensions),
        polycount: a.polycount,
        resolutions: offered,
        url: `https://polyhaven.com/a/${id}`,
        description: a.description,
      };
      console.log(
        json
          ? JSON.stringify(info, null, 2)
          : Object.entries(info)
              .filter(([, v]) => v !== undefined)
              .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
              .join("\n"),
      );
    } else if (source === "ambientcg") {
      const a = await acgInfo(id);
      const info = {
        id: `ambientcg:${a.id}`,
        name: a.title,
        type: `texture (${a.type})`,
        license: "CC0 1.0",
        author: "ambientCG",
        size: acgTile(a.dimensions),
        maps: a.maps,
        resolutions: (a.downloads ?? [])
          .filter((f) => f.attributes.endsWith("-JPG"))
          .map(
            (f) =>
              `${f.attributes.split("-")[0]!.toLowerCase()} (${(f.size / 1e6).toFixed(0)} MB zip)`,
          ),
        url: a.url,
      };
      console.log(
        json
          ? JSON.stringify(info, null, 2)
          : Object.entries(info)
              .filter(([, v]) => v !== undefined)
              .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
              .join("\n"),
      );
    } else {
      const m = await sketchfab(`/models/${id}`);
      const info = {
        id: target,
        name: m.name,
        type: "model",
        license: m.license?.label,
        allowed: SF_LICENSES.includes(m.license?.slug),
        author: m.user?.displayName,
        faces: m.faceCount,
        animated: (m.animationCount ?? 0) > 0,
        url: m.viewerUrl,
      };
      console.log(
        json
          ? JSON.stringify(info, null, 2)
          : Object.entries(info)
              .filter(([, v]) => v !== undefined)
              .map(([k, v]) => `${k}: ${v}`)
              .join("\n"),
      );
    }
    if (!json) console.log(`next: bun run real-asset get ${target}`);
  } else if (command === "get") {
    const { source, id } = parseId(target);
    const want = values.res ?? "1k";
    if (!RESOLUTIONS.includes(want)) fail(`--res takes ${RESOLUTIONS.join(", ")}, got ${want}`);
    if (source === "sketchfab" && values.res)
      fail("--res is for Poly Haven only: Sketchfab offers one GLB");
    const film = filmDir();
    const report =
      source === "polyhaven"
        ? await getPolyHaven(id, film, want)
        : source === "ambientcg"
          ? await getAmbientCg(id, film, want)
          : await getSketchfab(id, film);
    if (json) console.log(JSON.stringify(report, null, 2));
    else {
      for (const f of report.files)
        console.log(`${report.downloaded ? "wrote" : "already on disk:"} ${f}`);
      for (const note of report.notes) console.log(note);
      console.log(`next: ${report.next}`);
    }
  } else if (command === "stock") {
    if (!target) fail("stock what? bun run real-asset stock <list.json>");
    if (!existsSync(EXTERNAL))
      fail(
        `${EXTERNAL} is not there: mount it, or set vault.json "externalRoot" (or MC_VAULT_EXTERNAL) to a drive with room`,
      );
    const items = stockItems(target);
    const shelf = readShelf();
    const failed: { id: string; why: string }[] = [];
    let done = 0;
    for (const item of items) {
      const { source, id } = parseId(item.id);
      if (!RESOLUTIONS.includes(item.res)) fail(`${item.id}: res takes ${RESOLUTIONS.join(", ")}`);
      try {
        const entry =
          source === "polyhaven"
            ? await stockPolyHaven(id, item.res)
            : source === "ambientcg"
              ? await stockAmbientCg(id, item.res)
              : await stockSketchfab(id);
        shelf[entry.id] = entry;
        writeShelf(shelf);
        done++;
        if (!json)
          console.log(`[${done + failed.length}/${items.length}] ${entry.id} ${entry.MB} MB`);
      } catch (e) {
        failed.push({ id: item.id, why: e instanceof Error ? e.message : String(e) });
        if (!json)
          console.error(
            `[${done + failed.length}/${items.length}] ${item.id} skipped: ${failed.at(-1)!.why}`,
          );
      }
    }
    const MB = Object.values(shelf).reduce((sum, e) => sum + e.MB, 0);
    if (json) console.log(JSON.stringify({ shelved: done, failed, shelf: SHELF, MB }, null, 2));
    else
      console.log(
        `shelf ${SHELF}: ${Object.keys(shelf).length} assets, ${MB.toFixed(0)} MB${failed.length ? `; ${failed.length} skipped, rerun to retry` : ""}`,
      );
    if (failed.length) process.exitCode = 1;
  } else if (command === "shelf") {
    const terms = rest.join(" ").toLowerCase().split(/\s+/).filter(Boolean);
    const rows = Object.values(readShelf()).filter((e) => {
      const hay = [e.id, e.name, e.type, ...e.categories, ...e.tags].join(" ").toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
    if (json) console.log(JSON.stringify(rows, null, 2));
    else if (!rows.length)
      console.log(
        terms.length
          ? `nothing on the shelf for "${terms.join(" ")}": bun run real-asset search <words> looks online`
          : "the shelf is empty: bun run real-asset stock <list.json> fills it",
      );
    else {
      for (const e of rows)
        console.log(
          [
            e.id,
            e.name,
            e.type,
            e.categories.join("/"),
            e.size,
            e.polycount && `${e.polycount} polys`,
            `${e.MB} MB`,
          ]
            .filter(Boolean)
            .join(" | "),
        );
      console.log("next: bun run real-asset get <id> copies it into the film from the shelf");
    }
  } else if (command === "credits") {
    const film = filmDir();
    const rows = [...ledgers(join(film, "assets/public")), ...ledgers(join(film, "sound"))].flatMap(
      (path) =>
        Object.entries<any>(JSON.parse(readFileSync(path, "utf8"))).map(([file, e]) => ({
          file: relative(film, join(dirname(path), file)).replaceAll("\\", "/"),
          ...e,
        })),
    );
    if (json) console.log(JSON.stringify(rows, null, 2));
    else if (!rows.length) console.log("no SOURCES.json under assets/public or sound/ yet");
    else for (const r of rows) console.log(creditLine(r));
  } else {
    fail(
      command
        ? `no ${command}: search, info, get, stock, shelf or credits (--help for everything)`
        : HELP,
    );
  }
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
