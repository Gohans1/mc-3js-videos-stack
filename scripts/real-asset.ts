import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

import { Logger, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRTextureBasisu } from "@gltf-transform/extensions";
import { dedup, meshopt, metalRough, prune, textureCompress } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

import { type HdriSun, hdrSun, keyEdit } from "../packages/film-stage/src/hdri-sun";
import { cliArgs, needFilm, numberArg } from "../packages/live-studio/src/cli.mjs";
import { type ClipFacts, factsLine, fbxClipFacts } from "../packages/real-actor/src/clip-facts";
import { fbxPoseStrip } from "../packages/real-actor/src/pose-strip";
import {
  ACG,
  ACG_FIELDS,
  ACG_TYPES,
  type AcgAsset,
  acgDownload,
  acgKinds,
  acgMapsFromFile,
  acgTile,
} from "./real-asset/ambientcg";
import {
  BROWSER_PORT,
  BROWSER_PROFILE,
  BrowserBlocked,
  closeActiveBrowsers,
  LoginNeeded,
  openLoggedInTab,
  type Tab,
} from "./real-asset/browser";
import { checkModel, checkText, inspectSurfaceDir, isKtx2Bytes } from "./real-asset/check";
import {
  bleedPngBuffer,
  canUseKtx2Fallback,
  encodeImageToKtx2,
  hasToktxBinary,
  shouldKeepRawForReadback,
  wireModelAlphaFiles,
  ALPHA_FILE,
} from "./real-asset/compress";
import {
  FAB,
  FAB_ID,
  FAB_LICENSE,
  FAB_LICENSE_URL,
  fabBackfillMeta,
  fabFetchInto,
  type FabFile,
  fabFile,
  fabGltfFiles,
  type FabListing,
  fabListing,
  fabLoadPath,
  fabPicture,
  fabShelfMeta,
  fabType,
  formatPiecePreview,
  freeOffer,
  gltfPieceLayout,
  isMegascan,
  MEGASCANS,
  searchFab,
} from "./real-asset/fab";
import {
  downloadToFile,
  getJson as fetchJson,
  HttpError,
  searchSketchfabPages,
  stockSketchfabEntry,
} from "./real-asset/get-json";
import {
  extensionsUsed,
  glbBounds,
  METAL_ROUGH_CHANGE,
  slimChange,
  SLIMMED,
  reduceToTriangles,
  slimModel,
  SPEC_GLOSS,
  toMetalRough,
  UNLIT,
  UNLIT_NOTE,
} from "./real-asset/glb";
import {
  checkLedgerSlot,
  commitStageDir,
  fabShelfFilesIfSatisfied,
  kindFrom,
  ledgersInDir,
  liveFilmLicenses,
  liveLedgerEntries,
  parseJsonSafe,
  partPath,
  prepareStageDir,
  readLedger,
  renameWithRetrySync,
  stageDirOf,
  writeAtomic,
  writeLedgerEntry,
} from "./real-asset/ledger";
import {
  defaultRes,
  formatList,
  type ListItem,
  listKind,
  lowerRes,
  matchScore,
  queryWords,
  wordHits,
  RESOLUTIONS,
  resolveSearchOptions,
  upsertItem,
} from "./real-asset/lists";
import { cachedPicture, contactSheet, pickPicture, savePicture } from "./real-asset/look";
import { MEANING_MODEL, MODELS, openMeaning } from "./real-asset/meaning";
import {
  type ClipLedger,
  exportMixamo,
  onMixamo,
  heldMixamo,
  MIXAMO,
  MIXAMO_ID,
  MIXAMO_LICENSE,
  MIXAMO_LICENSE_URL,
  mixamoFile,
  searchMixamo,
} from "./real-asset/mixamo";
import {
  exportPack,
  type GetAssetFn,
  installPack,
  listPacks,
} from "./real-asset/pack";
import { UsageError } from "./real-asset/usage-error";
import { modelParts, partsText } from "./real-asset/parts";
import {
  polyhavenModelAlphaFiles,
  polyhavenTextureFile,
  textureMaps,
} from "./real-asset/polyhaven";
import { clipEntries, rankShelf, type ShelfEntry, sunTag } from "./real-asset/shelf";
import { megascanTile, surfaceOf } from "./real-asset/surface";
import { filmUse, mentionsPath } from "./real-asset/usage";
import { UNITY_EFFECTS, unityEntries, unitySheet, unityZip } from "./real-asset/unity";
import { EXTERNAL, LOCAL, ROOT } from "./vault.mjs";

const HELP = `Usage: bun run real-asset <command> [id-or-query] [options]

Find and download photoreal assets into the film, with a license ledger. Run inside a film, or pass --film.
Sources: Poly Haven (CC0 models, HDRIs, PBR textures; no key), ambientCG (CC0 materials, decals and leaf/foliage
atlases; no key), Sketchfab (GLB; SKETCHFAB_API_TOKEN in the root .env.local), Fab (free Quixel Megascans scans,
glTF), Mixamo (character motions, FBX) and Unity Labs VFX flipbooks (CC0, get unity:<effect>). Fab downloads and every Mixamo call drive a logged-in Chrome (CDP port
9334, profile ~/.agent-browser/profiles/assets), launched and closed for you; log in there once per machine.
REAL_BROWSER_PORT, REAL_BROWSER_PROFILE and REAL_BROWSER_CHROME change the port, the profile and the Chrome executable.

  bun run real-asset login fab
  bun run real-asset login mixamo
  bun run real-asset search "oil barrel" --type model
  bun run real-asset search "overcast field" --type hdri
  bun run real-asset search "fire hydrant" --source sketchfab
  bun run real-asset info polyhaven:Barrel_01
  bun run real-asset get polyhaven:Barrel_01 --res 2k
  bun run real-asset get polyhaven:kloofendal_48d_partly_cloudy
  bun run real-asset search "wallpaper" --type texture
  bun run real-asset get ambientcg:Carpet016 --res 2k
  bun run real-asset get sketchfab:7f9164e6018c4ec7a3585bbf6e6d70df --as hydrant
  bun run real-asset search "mossy rock" --source fab
  bun run real-asset get fab:<listing uid> --res 2k
  bun run real-asset search "drunk walk" --source mixamo
  bun run real-asset get mixamo:<uuid> --in-place
  bun run real-asset get unity:Explosion02HD
  bun run real-asset shelf rock
  bun run real-asset shelf "office chair" --look
  bun run real-asset shelf sneak --type motion
  bun run real-asset sun assets/public/hdri/kloofendal_48d_partly_cloudy_1k.hdr
  bun run real-asset parts assets/public/models/street/street.glb
  bun run real-asset check assets/public/models/street/street.glb
  bun run real-asset pack-surface assets/public/textures/Ground080
  bun run real-asset compress assets/public/models/prop.glb --max-data-size 512
  bun run real-asset pack list
  bun run real-asset pack export lion-stare --from films/lion-stare
  bun run real-asset pack install lion-stare --film films/my-film
  bun run real-asset pack install grand-buffet --part lobster-platter --film films/my-film
  bun run real-asset pack install airport --area security,lounge --film films/my-film
  bun run real-asset credits

login <fab|mixamo>  Open Fab (https://www.fab.com) or Mixamo (https://www.mixamo.com) in a visible Chrome window
                    on CDP port 9334 using profile ~/.agent-browser/profiles/assets (override with REAL_BROWSER_PORT /
                    REAL_BROWSER_PROFILE / REAL_BROWSER_CHROME) so you can sign in once before running stock fab.json
                    or stock mixamo.json.
search <query>      Ranked matches with likes (Sketchfab), downloads (Poly Haven, ambientCG) or rating (Fab). Poly Haven matches id, name, tags and categories; ambientCG its own search (textures:
                    materials, decals, atlases); Sketchfab lists only downloadable
                    models under CC0 or CC BY by default (add --allow-share-alike for CC BY-SA; commercial use allowed); Fab lists free listings with a
                    glTF download (only Quixel Megascans, the listings get can read); Mixamo (only with --source
                    mixamo) lists motions and whether an in-place
                    version exists. Ids print as source:id.
                    Without a Sketchfab token a model search leaves Sketchfab out.
info <id>           License, author, real-world size, polycount and the resolutions on offer.
get <id> [<id>...]  Download into assets/public/<dir>/ and record source, author and license in <dir>/SOURCES.json.
                    Several ids share the flags (not --as); one that fails is listed at the end, the rest still come.
                    Poly Haven model: <dir>/<id>/<id>_<res>.gltf with its .bin and textures (load it with loadModel).
                    Opacity maps the glTF leaves out are wired into its colour textures (a shelved copy without them is fetched again).
                    Poly Haven HDRI: <dir>/<id>_<res>.hdr, with where its sun is (loadSky from film-stage/assets: image-based
                    light plus a grounded, far or no backdrop).
                    Poly Haven texture: <dir>/<id>/ diff (or one col_1, col_2... per colour variant: loadSurface variant N picks col_N), nor_gl, arm (AO/rough/metal)
                    and disp JPGs, plus surface.json (each map's role and the tile's real size) for loadSurface.
                    ambientCG: <dir>/<id>/<id>_Color, _NormalGL, _Roughness and, when made, _AmbientOcclusion, _Metalness,
                    _Opacity, _Displacement JPGs and surface.json (the zip's DirectX normals and other engines' files are left out).
                    Real sizes (a model's, a texture tile's) also go into SOURCES.json as "size".
                    An animal model is marked "kind": "animal" there from the source's category (add it by hand when it has none,
                    plus "origin": "edited" once you reshape one): that lists it under Animals in blood-studio.
                    Sketchfab: <dir>/<name>.glb; spec/gloss materials (drawn white by three.js) are converted to
                    metal/rough and SOURCES.json "changes" says so. NonCommercial, NoDerivs, Standard and Editorial licenses are refused.
                    CC BY-SA needs --allow-share-alike: whether a video using it must itself be CC BY-SA is unsettled,
                    and the Fab license forbids mixing it with Fab content, so get refuses one film holding both.
                    Fab: <dir>/<dashed-lowercase-title>/ with the glTF, .bin and textures (default 2k); plants
                    load standard/*_nonUE.gltf. Megascans surfaces and decals (listing type material, decal or atlas)
                    go to the texture folder with surface.json (_B colour, _N OpenGL normal, _ORM ao/rough/metal, tile
                    from the scan size); a decal's colour carries its cut-out, so loadSurface makes it a see-through
                    layer for a plane laid on the surface it marks. A free listing not yet in the account's library is claimed first.
                    Fab Standard License: the rendered video is fine, the raw files must never be committed or
                    shared, so get refuses a folder git does not ignore (films/ is ignored, templates/ is not). Without the shelf drive a
                    Fab get downloads the whole zip again.
                    Mixamo: motion/mixamo/<name>_<id8>.fbx, kept once in the vault's motion/mixamo with its ledger
                    (the travelling and the in-place version are separate files); move people with perform from
                    real-actor/perform, which plays a travelling clip along timed cues at its measured pace (a
                    looping travel clip under plain actOut jumps back each cycle). Same rule and the same git check: never share the raw FBX.
                    Unity Labs VFX flipbooks (unity:<effect>, CC0; search explosion|fire|smoke|cloud finds them, shelf lists the
                    downloaded ones): vfx/<effect>_<cols>x<rows>.webp,
                    played by createFlipbook from film-stage/flipbook. No --res.
                    Multi-file assets stage into <name>.part and rename into place once complete, before writing
                    SOURCES.json; files already at the expected size are kept, so a rerun resumes an interrupted get.
                    A name already recorded for a different asset, or a file there that no ledger records, is refused;
                    pick another with --as.
stock <list.json>   Fill the shared shelf (<externalRoot>/real: original downloads shared by every film, on the
                    vault.json "externalRoot" drive or MC_VAULT_EXTERNAL) without touching a film:
                    a JSON array of {"id": "<source>:<id>", "res"?: "1k", "inplace"?: true, "shareAlike"?: true}
                    ("shareAlike" lets a CC BY-SA Sketchfab model in, like --allow-share-alike; the same with
                    {source, id, resolution} works) or {"url", "to", "size"?} for a plain file at <shelf>/<to>.
                    Mixamo clips go to the vault's motion/mixamo instead. Reruns skip what is already there at the
                    right size, so an interrupted stock resumes. get copies from the shelf when the file is there,
                    and shelves what it downloads; with that drive unplugged, get downloads straight into the film.
                    Every id stocked or fetched by get, and every Mixamo clip, is also added to the restore lists in
                    scripts/real-asset/stock/ (shelf.json, fab.json, mixamo.json; commit them): bun run setup:real
                    rebuilds the shelf from them on a new machine and prints the Fab and Mixamo stock commands ({"url", "to"} files stay in files.json by hand;
                    a lower resolution never replaces a higher one there). A login error stops the run with Chrome
                    left open.
shelf [words]       What is on the shelf, offline: id, name, type, categories, real size, polycount; words filter it,
                    best match first (more words matched, then words in the name), blended with a local meaning
                    model (Snowflake arctic-embed-m, CPU) so "couch" also finds Sofa 01 and "frisk" the clip
                    Searching Front And Back Pockets. A row that holds none of your words ends with "close in meaning, no query
                    word" (--json "match": "meaning"; word rows say "words"): look before you trust it. The first
                    query on a machine downloads the model (about 110 MB) and indexes the shelf once (about 2 min,
                    progress kept); later ones take a second. REAL_ASSET_MEANING=off ranks by words only, as does
                    any model error. The first column is what get
                    takes (in-place Mixamo clips print with --in-place; CC BY-SA Sketchfab models with --allow-share-alike). HDRIs print their sun (where, or soft
                    light). Mixamo clips print their facts: length (or a held pose), in place or which way it
                    travels at what pace, loops or once, start and end posture (stand, low, lying), rise or drop and net turn;
                    the words match those too (shelf forward loop stand --type motion, shelf hard sun --type hdri).
facts               Measure every vault Mixamo clip not measured yet (or measured without its rise) into
                    motion/mixamo/_tools/facts.json, every shelf HDRI's sun into the shelf catalog, and backfill
                    missing Fab texture tile sizes and decal/material categories offline (get and stock measure new
                    ones themselves); saves as it goes, so an interrupted run resumes.
sun <file.hdr|id>   An HDRI's sun (a file, or a shelf id such as polyhaven:<id>) as lights.json key azimuth, elevation, intensity and colour (get prints it for an
                    HDRI), or that it is soft sky light. loadSky(..., { sun: "key" }) takes the same sun out of the
                    sky light, so the key light is not a second sun that greys the shadows. A sky turned with
                    loadSky rotationDeg moves the sun's azimuth by the same degrees (most Poly Haven HDRIs
                    put the sun near azimuth 54, so turn the sky to light the set from another side). A Poly Haven pure sky
                    (_puresky, no ground in the photo) wants backdrop "sphere" under your own ground; sun and get say
                    which id has the same sky with its ground.
parts <file>        What a local .glb, .gltf or .fbx holds, read offline: each named part under the name three.js gives
                    it (spaces become _, dots go: pass it to pickPart) with its size in metres, the materials
                    and their texture slots, the skin's bone count and root, and every clip with its length and,
                    for a rigged body, travel, rise and posture (the template's motion/ual1 library lists its 46
                    clips this way). --all lifts the 80-part limit.
check <file|dir|id> Inspect a .glb, .gltf, .fbx (or surface texture folder / shelved model id) before placing it:
                    renders a 6-panel neutral studio contact sheet (front, right, back, left, top 3/4, and side-by-side
                    with a 1.8 m human figure on a 1 m grid) via headless WebGL and flags broken scale, off-ground or
                    off-center pivots, missing textures/clay materials, spec/gloss, unlit, high polycount, heavy VRAM
                    textures, near-zero ARM green-channel roughness, probable DirectX inverted normal-Y, and stacked variant kits.
                    Also writes <sheet>-maps.jpg, every colour map with its pixel size and material names: read it for
                    printed brands and atlas regions.
                    --no-render skips Chrome for instant structural checks; --out <path> sets where the JPG sheet is saved.
pack-surface <dir>  Normalize an ambientCG texture folder (*_Color, *_NormalGL, *_AmbientOcclusion, *_Roughness,
                    *_Metalness, *_Displacement) into Poly Haven / loadSurface layout (*_diff.jpg, *_nor_gl.jpg,
                    *_arm.jpg packing AO->R, Roughness->G, Metalness->B, *_disp.jpg, and surface.json; add --ktx2
                    for UASTC KTX2 output without unused Displacement).
compress <in> [out] Compress a .glb/.gltf model or surface.json texture folder with dedup, prune, alpha-bleed,
                    texture capping (--max-size, --max-data-size), and meshopt (or --ktx2 UASTC KTX2 via toktx or
                    ktx2-encoder WASM). --triangles <n> also cuts a model to about n triangles (LODs, instanced
                    crowds, far copies). Overwrites in place if [out] omitted, so --triangles needs an [out] other than <in>.
metalrough <file>   Convert KHR_materials_pbrSpecularGlossiness materials in a .glb to metal/rough in place.
pack list           List shared binary asset packs in scripts/real-asset/packs/ with counts & shelf readiness.
pack export <pack> --from <film>
                    Copy local pack files from <film>/assets/public/ into <shelf>/packs/<pack>/ (refuses restricted/Fab Personal licenses).
pack install <pack> [--part <id>] [--area <names>] [--film <dir>] [--skip-fab]
                    Install a pack's API/shelf assets, Rocketbox MIT cast GLBs, and local files into <film>/assets/public/ and merge SOURCES.json.
unused              List assets/public entries no string in the film names: its src/, lab/, tools/ and the
                    workspace modules they import are read; a file stem or folder name counts, and so does a
                    \${x} path whose file name starts with its own text (cast/runner_\${x}.glb), and every
                    file under a worlds/<place>/ folder that code declares.
prune [--dry-run]   Delete those entries and their SOURCES.json rows (--dry-run previews only). While the code
                    builds asset paths at run time or has an import that does not resolve, it deletes nothing
                    without --force (exit 2). Listed apart as
                    "cannot tell" and never deleted: a file such a path reaches, and, while a loaded model has no
                    SOURCES.json row, a CC BY file nothing names (it may be that model's source).
credits             Every SOURCES.json under assets/public and sound/ as attribution lines for the video description:
                    title, author, source and license link, plus "changes" when an entry records edits. The ones
                    whose licence demands attribution (CC BY) come first under their own heading.
                    --used keeps only what the film's code names, by the same rule as unused, then lists under
                    "may be used" the CC BY ones unused calls "cannot tell", each with why.

--source <s>        polyhaven, ambientcg, sketchfab, fab, mixamo, unity or all (search, or shelf without all; search default all for
                    models and textures, polyhaven for HDRIs; all leaves Mixamo out).
--type <t>          (alias --kind) model, hdri, texture or motion (search: default model, ambientcg -> texture, mixamo -> motion, with
                    --type motion only for --source mixamo; shelf: default every type). Sketchfab has models only,
                    ambientCG textures only, Fab both (texture: Megascans surfaces, decals and atlases), Mixamo motion
                    clips only.
-n <count>          (alias --limit) Results per source (search; default 8, at most 100), or rows (shelf; default 30, at most 10000).
--limit <count>     Alias for -n.
--skip-existing     Skip get if the target asset already exists in the film.
--dry-run           With prune: list unused assets without deleting them (alias --dry).
--again             Measure every clip again (facts), after the measuring rules change.
--res <r>           1k, 2k, 4k, 8k or 16k (get, Poly Haven, ambientCG and Fab; 16k for Poly Haven HDRIs/skies; default the shelved
                    resolution, else 1k, Fab 2k, HDRIs 4k, since a grounded backdrop smears below that; falls back to largest offered below it).
--as <name>         File or folder name: letters, digits, dot, dash, underscore (get; default the asset id,
                    or the model name for Sketchfab; not for Mixamo, whose name carries the clip id).
--dir <dir>         Folder under assets/public, such as models/street (get; default models, hdri or textures by type).
--allow-share-alike Include CC BY-SA Sketchfab models in search, and let get download one.
--in-place          get a Mixamo clip that stays on the spot instead of travelling.
--slim              get a model lighter (Poly Haven, Sketchfab, Fab): weld, simplify within 0.1% of its size,
                    textures to WebP at most 2048 px, meshopt-compressed (glTF-Transform); loadModel reads it.
                    The film copy changes and SOURCES.json "changes" says so; the shelf keeps the original.
--used              credits only what the film's code names, by the same rule as unused.
--all               List every part (parts; lifts the default 80-part limit).
--out <path>        Where check writes its studio contact sheet JPG (default in the system temp folder).
--no-render         Skip headless WebGL rendering in check (structural and texture diagnostics only).
--max-size <px>     Max color texture resolution for compress (default 1024).
--max-data-size <px> Max data map (normal/roughness/AO/metalness) resolution for compress (default 512).
--triangles <n>     Triangle budget for compress, over all meshes (a mesh drawn by many nodes counts once;
                    lower LODs are dropped). Hard normal edges are smoothed over, UV seams are kept, so a
                    mesh with many UV islands stops above n (the report gives the count). No error
                    limit: look at the result with check.
--ktx2              Encode textures as UASTC KTX2 in compress (uses toktx on PATH or ktx2-encoder WASM fallback).
--keep-raw-manifest Export raw PNG copies + <out>.raw-manifest.json for CPU readback and skip KTX2 on flagged textures.
--keep-raw <list>   Comma-separated texture names/URIs/slots to keep raw (non-KTX2) in compress.
--film <path>       Film folder (default the current folder).
--from <path>       Source film folder for pack export.
--part <id>         Only what one part of a film-worlds place loads (pack install; bun run find <word> --kind prop
                    lists them as film-worlds:<place>:<part>).
--area <names>      Only what the named areas of a film-worlds place load, with their light, people and sky
                    (pack install; areas.json of the place lists them): --area security,lounge
--skip-fab          Skip Fab Standard License assets during pack install.
--look              Download each result's picture and lay them out numbered in list order on contact sheets
                    (search and shelf; at most 36, 12 per sheet, in the system temp folder; open the printed sheet
                    to look before you get). Shelf pictures are kept in <shelf>/_pictures; a Mixamo clip is drawn
                    as a stick figure at its start, thirds and end (blue left limbs, orange right, from the front
                    right), kept in motion/mixamo/_tools/pictures. With --json the output is {rows, sheets}.
--json              Machine-readable output (search, info, get, stock, shelf, facts, parts, check, sun, credits).

The shelf holds Poly Haven, ambientCG, Sketchfab and free Megascans (ground cover, rocks, logs, rubble, food, doors),
and the vault about 1,600 everyday Mixamo clips: bun run real-asset shelf <words> finds them offline
before you search online.
Load in code: film-stage/assets has loadModel (cached, a clone per call), pickPart (one named piece from a kit or slim
model, keeping its cm scale, orientation and quantization), standModel (any download to real height on y=0),
scatterModel (hundreds of copies as one instanced mesh: grass, stones, litter), loadSky, loadSurface, metreBox
and metreUv; real-actor/perform moves people. Look at the result: bun run render stills --at <seconds>.`;

const LOGIN_HELP = `Usage: bun run real-asset login <fab|mixamo> [--json]

Opens an interactive visible Chrome window on CDP port ${BROWSER_PORT} using profile ${BROWSER_PROFILE}
at https://www.fab.com or https://www.mixamo.com so you can sign in once per machine.

  bun run real-asset login fab
  bun run real-asset login mixamo

After signing in, close the Chrome window (or keep it open) and run:
  bun run real-asset stock scripts/real-asset/stock/fab.json
  bun run real-asset stock scripts/real-asset/stock/mixamo.json`;

const rawCliArgs = process.argv.slice(2);
if (import.meta.main && rawCliArgs[0] === "login" && (rawCliArgs.includes("--help") || rawCliArgs.includes("-h"))) {
  console.log(LOGIN_HELP);
  process.exit(0);
}

const argv = import.meta.main
  ? cliArgs(
      HELP,
      [
        "--source SOURCE",
        "--type TYPE",
        "--kind TYPE",
        "-n COUNT",
        "--limit COUNT",
        "--res RES",
        "--as NAME",
        "--dir DIR",
        "--film PATH",
        "--from PATH",
        "--skip-fab",
        "--part ID",
        "--area NAMES",
        "--json",
        "--allow-share-alike",
        "--in-place",
        "--slim",
        "--skip-existing",
        "--dry-run",
        "--dry",
        "--force",
        "--used",
        "--look",
        "--again",
        "--all",
        "--out PATH",
        "--no-render",
        "--max-size PX",
        "--max-data-size PX",
        "--triangles N",
        "--ktx2",
        "--keep-raw-manifest",
        "--keep-raw PATTERNS",
      ],
      rawCliArgs.includes("get") ? Infinity : 16,
    )
  : [];

let values: {
  source?: string;
  type?: string;
  kind?: string;
  n?: string;
  limit?: string;
  res?: string;
  as?: string;
  dir?: string;
  film?: string;
  from?: string;
  "skip-fab"?: boolean;
  part?: string;
  area?: string;
  json?: boolean;
  "allow-share-alike"?: boolean;
  "in-place"?: boolean;
  slim?: boolean;
  "skip-existing"?: boolean;
  "dry-run"?: boolean;
  dry?: boolean;
  force?: boolean;
  used?: boolean;
  look?: boolean;
  again?: boolean;
  all?: boolean;
  out?: string;
  "no-render"?: boolean;
  "max-size"?: string;
  "max-data-size"?: string;
  triangles?: string;
  ktx2?: boolean;
  "keep-raw-manifest"?: boolean;
  "keep-raw"?: string;
} = {};
let words: string[] = [];
if (import.meta.main) {
  try {
    ({ values, positionals: words } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        source: { type: "string" },
        type: { type: "string" },
        kind: { type: "string" },
        n: { type: "string", short: "n" },
        limit: { type: "string" },
        res: { type: "string" },
        as: { type: "string" },
        dir: { type: "string" },
        film: { type: "string" },
        from: { type: "string" },
        "skip-fab": { type: "boolean" },
        part: { type: "string" },
        area: { type: "string" },
        json: { type: "boolean" },
        "allow-share-alike": { type: "boolean" },
        "in-place": { type: "boolean" },
        slim: { type: "boolean" },
        "skip-existing": { type: "boolean" },
        "dry-run": { type: "boolean" },
        dry: { type: "boolean" },
        force: { type: "boolean" },
        used: { type: "boolean" },
        look: { type: "boolean" },
        again: { type: "boolean" },
        all: { type: "boolean" },
        out: { type: "string" },
        "no-render": { type: "boolean" },
        "max-size": { type: "string" },
        "max-data-size": { type: "string" },
        triangles: { type: "string" },
        ktx2: { type: "boolean" },
        "keep-raw-manifest": { type: "boolean" },
        "keep-raw": { type: "string" },
      },
    }));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }
}
const json = Boolean(values.json);
function fail(why: string): never {
  throw new Error(why);
}
function usageFail(why: string): never {
  throw new UsageError(why);
}

const UA = { "User-Agent": "mc-films-real-asset" };
const CC0_URL = "https://creativecommons.org/publicdomain/zero/1.0/";
const PH =
  process.env.POLYHAVEN_API_BASE?.trim().replace(/\/+$/, "") || "https://api.polyhaven.com";
const SF =
  process.env.SKETCHFAB_API_BASE?.trim().replace(/\/+$/, "") || "https://api.sketchfab.com/v3";
const SF_LICENSES = ["cc0", "by", "by-sa"] as const;
const TYPES = { model: "models", hdri: "hdris", texture: "textures" } as const;
const DIRS = { model: "models", hdri: "hdri", texture: "textures" } as const;
const SHELF = join(EXTERNAL, "real");
const SHELF_CATALOG = join(SHELF, "catalog.json");
type AssetType = keyof typeof TYPES;

const getJson = (url: string, headers: Record<string, string> = {}) =>
  fetchJson(url, { ...UA, ...headers });

const SAFE_NAME = /^[\w-][\w.-]*$/;
const assetDirName = (fallback: string, dirOverride?: string) => {
  const dirName = dirOverride ?? values.dir ?? fallback;
  if (!dirName.split("/").every((part) => SAFE_NAME.test(part)))
    usageFail(
      `--dir takes folder names under assets/public joined by /, such as models/street; got ${dirName}`,
    );
  return dirName;
};
const assetName = (fallback: string, asOverride?: string) => {
  const name = asOverride ?? values.as ?? fallback;
  if (!SAFE_NAME.test(name))
    usageFail(`--as takes letters, digits, dot, dash and underscore, such as oil-barrel; got ${name}`);
  return name;
};
const usageNumberArg = (
  name: string,
  raw: string,
  opts: { min?: number; max?: number; int?: boolean },
) => {
  try {
    return numberArg(name, raw, opts);
  } catch (err) {
    return usageFail(err instanceof Error ? err.message : String(err));
  }
};

const MISSING_TOKEN = `SKETCHFAB_API_TOKEN is not set: add SKETCHFAB_API_TOKEN=<token> to ${join(ROOT, ".env.local")} (token: sketchfab.com/settings/password)`;
const hasSketchfabToken = () => Boolean(process.env.SKETCHFAB_API_TOKEN?.trim());
const sketchfabToken = () => process.env.SKETCHFAB_API_TOKEN?.trim() || usageFail(MISSING_TOKEN);
const sketchfab = (path: string) =>
  getJson(`${SF}${path}`, { Authorization: `Token ${sketchfabToken()}` }).catch((e) =>
    e instanceof HttpError && e.status === 404
      ? usageFail(`Sketchfab has no ${path}: bun run real-asset search <words>`)
      : Promise.reject(e),
  );

type Source = "polyhaven" | "ambientcg" | "sketchfab" | "fab" | "mixamo" | "unity";
const SHELF_SOURCES = ["polyhaven", "ambientcg", "sketchfab", "fab", "mixamo", "unity"] as const;
const SHELF_ID = /^(polyhaven|ambientcg|sketchfab|fab|mixamo):/;
const parseId = (id: string | undefined) => {
  const m = /^(polyhaven|ambientcg|sketchfab|fab|mixamo|unity):(\S+)$/.exec(id ?? "");
  if (m?.[1] === "fab" && !FAB_ID.test(m[2]!))
    usageFail(
      `${id} is not a Fab id (a listing uuid from bun run real-asset search <words> --source fab)`,
    );
  if (m?.[1] === "mixamo" && !MIXAMO_ID.test(m[2]!))
    usageFail(
      `${id} is not a Mixamo id (a uuid from bun run real-asset search <words> --source mixamo)`,
    );
  return m
    ? { source: m[1] as Source, id: m[2]! }
    : usageFail(
        `which asset? ids look like polyhaven:Barrel_01, ambientcg:Carpet016, sketchfab:<uid>, fab:<listing uid> or mixamo:<uuid>, from bun run real-asset search <words>, or unity:<effect> (a VFX flipbook)`,
      );
};

const tabs = new Map<string, Tab>();
let closingTabs: Promise<void> | null = null;
const closeTabs = (keepBrowser: boolean) => {
  if (closingTabs) return closingTabs;
  closingTabs = (async () => {
    const open = [...tabs.values()];
    tabs.clear();
    for (const tab of open) await tab.close(keepBrowser).catch(() => undefined);
    if (!keepBrowser) await closeActiveBrowsers().catch(() => undefined);
  })();
  return closingTabs;
};
export const activeKtx2ScratchDirs = new Set<string>();
const cleanupKtx2ScratchDirs = () => {
  for (const dir of activeKtx2ScratchDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
  activeKtx2ScratchDirs.clear();
};
let signalExiting = false;
export const onSignal = (code: number) => {
  if (signalExiting) return;
  signalExiting = true;
  cleanupKtx2ScratchDirs();
  void closeTabs(false).finally(() => process.exit(code));
};
const onSigInt = () => onSignal(130);
const onSigTerm = () => onSignal(143);
if (import.meta.main) {
  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);
}
const loggedInTab = async (site: string) => {
  const open = tabs.get(site) ?? (await openLoggedInTab(site));
  tabs.set(site, open);
  return open;
};
const mixamoTab = async (fresh: boolean) => {
  const stale = fresh ? tabs.get(MIXAMO) : undefined;
  if (stale) tabs.delete(MIXAMO);
  const tab = await loggedInTab(MIXAMO);
  await stale?.close();
  return tab;
};

const MIXAMO_DIR = join(LOCAL, "motion", "mixamo");
const MIXAMO_CLIPS = join(MIXAMO_DIR, "_tools", "clips.json");
const MIXAMO_FACTS = join(MIXAMO_DIR, "_tools", "facts.json");
const readFacts = (): Record<string, ClipFacts> =>
  existsSync(MIXAMO_FACTS) ? parseJsonSafe(readFileSync(MIXAMO_FACTS, "utf8")) : {};
const MOTION_PICTURES = join(MIXAMO_DIR, "_tools", "pictures");
const clipBuffer = (file: string) => {
  const b = readFileSync(join(MIXAMO_DIR, file));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const measureClip = (file: string) => fbxClipFacts(clipBuffer(file));
const saveFacts = (facts: Record<string, ClipFacts>) =>
  writeAtomic(MIXAMO_FACTS, `${JSON.stringify(facts, null, 1)}\n`);

const clipNotes = (f?: ClipFacts) =>
  f
    ? [
        `clip: ${factsLine(f)}`,
        ...(f.moves !== "in place" && !f.pose
          ? f.loops
            ? [
                `a cue leg of D m takes about D / ${f.speed} s (measured on Mixamo's own body; perform measures the pace on your person, and its warning names the exact time for a leg far off it)`,
              ]
            : [
                `carries about ${(f.speed * f.seconds).toFixed(2)} m over ${f.seconds} s (measured on Mixamo's own body; put the next cue where it lands — perform's warning prints the exact [x, z] on your person)`,
              ]
          : []),
      ]
    : [];

const gltfUriPaths = (gltfPath: string, list: "images" | "buffers") =>
  ((parseJsonSafe(readFileSync(gltfPath, "utf8"))[list] ?? []) as { uri?: string }[])
    .map((i) => i.uri)
    .filter((u): u is string => Boolean(u && !u.startsWith("data:")))
    .map((u) => resolve(dirname(gltfPath), decodeURIComponent(u)));
const gltfImagePaths = (gltfPath: string) => gltfUriPaths(gltfPath, "images");

const typeOf = (phType: number): AssetType =>
  (["hdri", "texture", "model"] as const)[phType] ?? "model";
const metres = (dims?: number[]) =>
  dims?.length === 3 || dims?.length === 2
    ? `${dims.map((d) => (d / 1000).toFixed(2)).join(" x ")} m (${dims.length === 3 ? "width x depth x height" : "width x height"})`
    : undefined;
const authors = (a: Record<string, string> = {}) => Object.keys(a).join(", ");
const sunOf = (path: string) => {
  const b = readFileSync(path);
  return hdrSun(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};
const KEY_ID = "<key id from bun run film lights.list>";
const filmKeyId = (film?: string) => {
  if (!film) return KEY_ID;
  try {
    const path = join(film, "src/timeline/lights.json");
    if (!existsSync(path)) return KEY_ID;
    const id = parseJsonSafe(readFileSync(path, "utf8"))?.keys?.[0]?.id;
    return typeof id === "string" && id.trim() ? id.trim() : KEY_ID;
  } catch {
    return KEY_ID;
  }
};
const sunLine = (sun: HdriSun, keyId = KEY_ID) =>
  sun.hard
    ? `sun: lights.json key azimuth ${sun.azimuth.toFixed(0)}, elevation ${sun.elevation.toFixed(0)}, intensity ${sun.intensity.toFixed(2)}, color ${sun.color} (${(sun.share * 100).toFixed(0)}% of the light; add the sky's rotationDeg to the azimuth if you turn it). loadSky(..., { sun: "key" }) leaves it out of the sky light so the key alone carries it and its shadows; a ShadowMaterial catcher on the HDRI ground takes opacity sky.sun.groundShadow (${sun.groundShadow.toFixed(2)})\nset it, in the film: ${keyEdit(keyId, { enabled: true, azimuth: +sun.azimuth.toFixed(0), elevation: +sun.elevation.toFixed(0), intensity: +sun.intensity.toFixed(2), color: sun.color })}`
    : `no hard sun (the brightest patch is ${(sun.share * 100).toFixed(0)}% of the light, at azimuth ${sun.azimuth.toFixed(0)}, elevation ${sun.elevation.toFixed(0)}): soft light, keep loadSky's default sun: "sky", the key light dim or off, and let the sky light the set\nkey off, in the film: ${keyEdit(keyId, { enabled: false })}`;
const pureSkyOf = (id: string, categories: readonly string[] = []) =>
  categories.includes("pure skies") || id.endsWith("_puresky")
    ? `${id} is a pure sky with no ground in the photo: loadSky backdrop "sphere" under your own ground, or get polyhaven:${id.replace(/_puresky$/, "")} for the same sky with its ground for "grounded"`
    : undefined;
const phPicture = (url?: string) => {
  if (!url) return undefined;
  const u = new URL(url);
  for (const [k, v] of [
    ["width", "512"],
    ["height", "512"],
    ["format", "jpg"],
  ])
    u.searchParams.set(k, v!);
  return u.href;
};

async function searchPolyHaven(query: string, type: AssetType, n: number) {
  const all: Record<string, any> = await getJson(`${PH}/assets?t=${TYPES[type]}`);
  const terms = queryWords(query);
  return Object.entries(all)
    .map(([id, a]) => {
      const fields = [id, a.name, ...(a.tags ?? []), ...(a.categories ?? [])];
      return { id, a, score: matchScore(fields, a.name, terms) };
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
      downloads: a.download_count,
      thumb: phPicture(a.thumbnail_url),
    }));
}

async function searchSketchfab(query: string, n: number) {
  return searchSketchfabPages(query, n, {
    allowShareAlike: Boolean(values["allow-share-alike"]),
    fetchPage: sketchfab,
    pickPicture,
  });
}

async function acgAssets(query: string): Promise<AcgAsset[]> {
  const page = await getJson(`${ACG}?${query}&include=${ACG_FIELDS}`);
  return page.assets ?? [];
}

async function acgInfo(id: string) {
  const [a] = await acgAssets(`id=${encodeURIComponent(id)}`);
  if (!a || a.id.toLowerCase() !== id.toLowerCase())
    usageFail(`ambientCG has no ${id}: bun run real-asset search <words> --type texture`);
  if (!ACG_TYPES.split(",").includes(a!.type))
    usageFail(
      `${id} is an ambientCG ${a!.type}; only ${ACG_TYPES.replaceAll(",", ", ")} sets are fetched here`,
    );
  return a!;
}

function searchUnity(query: string, n: number) {
  const terms = queryWords(query);
  return unityEntries()
    .filter((e) => wordHits([e.name, ...e.categories, ...e.tags], terms) === terms.length)
    .slice(0, n)
    .map(({ id, name, license, author, tags }) => ({
      id,
      name,
      license,
      author,
      kind: `VFX flipbook, ${tags.join(" ")}`,
      thumb: undefined as string | undefined,
    }));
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
    kind: acgKinds(a).join(", "),
    downloads: a.downloadStatistics?.total,
    thumb: a.thumbnails?.["512-JPG-242424"],
  }));
}

const phJson = (kind: "info" | "files", id: string) =>
  getJson(`${PH}/${kind}/${id}`).catch((e) =>
    e instanceof HttpError && e.status === 404
      ? usageFail(
          `Poly Haven has no ${id} (use the exact case-sensitive id from bun run real-asset search <words>, such as Barrel_01 or barrel_03)`,
        )
      : Promise.reject(e),
  );

async function phInfo(id: string) {
  const a = await phJson("info", id);
  if (!a?.name) usageFail(`Poly Haven has no ${id}: bun run real-asset search <words>`);
  return a;
}

const readJsonList = (path: string) => parseJsonSafe(readFileSync(path, "utf8"));
const ledgerEntryOf = (film: string, loadPath: string) => {
  const parts = loadPath.split("/").filter(Boolean);
  for (let i = parts.length - 1; i >= 1; i--) {
    const dir = join(film, "assets/public", ...parts.slice(0, i));
    if (readLedger(dir)[parts[i]!]) return { dir, key: parts[i]! };
  }
};
const dropLedgerChange = (dir: string, file: string, prefix: string) => {
  const ledger = readLedger(dir);
  const was = ledger[file]?.changes;
  if (!was?.includes(prefix)) return;
  const rest = was
    .split("; ")
    .filter((c: string) => !c.startsWith(prefix))
    .join("; ");
  if (rest) ledger[file]!.changes = rest;
  else delete ledger[file]!.changes;
  writeAtomic(join(dir, "SOURCES.json"), `${JSON.stringify(ledger, null, 2)}\n`);
};
const noteLedgerChange = (dir: string, file: string, change: string) => {
  const ledger = readLedger(dir);
  const was = ledger[file]?.changes;
  if (!ledger[file] || was?.includes(change)) return;
  ledger[file].changes = was ? `${was}; ${change}` : change;
  writeAtomic(join(dir, "SOURCES.json"), `${JSON.stringify(ledger, null, 2)}\n`);
};

const refuseTracked = (film: string, path: string, what: string) => {
  const git = spawnSync("git", ["check-ignore", "-q", path], {
    cwd: film,
    timeout: 10_000,
    windowsHide: true,
  });
  if (git.error)
    usageFail(`${what} must stay out of git, and git did not run to check: ${git.error.message}`);
  if (git.status === 1)
    usageFail(
      `${what} must stay out of git, and ${relative(film, path)} is not git-ignored here (the repo is public): get it into a film under films/, or gitignore that folder first`,
    );
};
const SHARE_ALIKE = /ShareAlike|BY-SA/i;
const SHARE_ALIKE_INFO_NOTE =
  "ShareAlike (CC BY-SA): requires --allow-share-alike and cannot mix with Fab content";
const filmLicenses = liveFilmLicenses;

const download = async (url: string, at: string, size?: number) => {
  await downloadToFile(url, at, { headers: UA, size });
};

const held = (at: string, size?: number) =>
  existsSync(at) && (size === undefined || statSync(at).size === size);

const shelve = async (url: string, key: string, size?: number) => {
  const at = join(SHELF, key);
  if (!held(at, size)) await download(url, at, size);
  return at;
};

const place = async (
  url: string,
  key: string,
  to: string,
  size?: number,
  shelf = existsSync(EXTERNAL),
) => {
  if (!shelf) {
    if (held(to, size)) return false;
    await download(url, to, size);
    return true;
  }
  const at = await shelve(url, key, size);
  if (held(to, statSync(at).size)) return false;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(at, to);
  return true;
};

const copyFromShelf = (from: string, to: string) => {
  if (held(to, statSync(from).size)) return false;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  return true;
};

const parseTile = (size?: string): [number, number] | undefined => {
  const m = /^(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*m\b/.exec(size ?? "");
  return m ? [Number(m[1]), Number(m[2])] : undefined;
};

const shelfReady = (entry: ShelfEntry | undefined, want?: string): entry is ShelfEntry =>
  Boolean(
    entry &&
    entry.files.length > 0 &&
    (!want || entry.res === want) &&
    entry.files.every((f) => existsSync(join(SHELF, f))),
  );

const sketchfabLicenseUrl = (license: string, saved?: string) =>
  saved ??
  (/\bCC0\b/i.test(license)
    ? CC0_URL
    : SHARE_ALIKE.test(license)
      ? "https://creativecommons.org/licenses/by-sa/4.0/"
      : "https://creativecommons.org/licenses/by/4.0/");

const polyhavenModelCopies = (entry: ShelfEntry) => {
  const gltfRel = entry.files.find((f) => f.endsWith(".gltf")) ?? entry.files[0]!;
  const gltfPath = join(SHELF, gltfRel);
  const doc = JSON.parse(readFileSync(gltfPath, "utf8")) as {
    buffers?: { uri?: string }[];
    images?: { uri?: string }[];
  };
  const uris = [
    ...new Set(
      [...(doc.buffers ?? []), ...(doc.images ?? [])]
        .map((x) => x.uri)
        .filter(
          (u): u is string => typeof u === "string" && u.length > 0 && !u.startsWith("data:"),
        ),
    ),
  ];
  const byBase = new Map(entry.files.map((f) => [f.split("/").pop()!, f]));
  if (uris.some((u) => !byBase.has(u.split("/").pop()!))) return undefined;
  const uriBases = new Set(uris.map((u) => u.split("/").pop()!.toLowerCase()));
  const extraAlphas = entry.files
    .filter((f) => ALPHA_FILE.test(f) && !uriBases.has(f.split("/").pop()!.toLowerCase()))
    .map((f) => ({ from: join(SHELF, f), rel: `textures/${f.split("/").pop()!}` }));
  return [
    { from: gltfPath, rel: gltfRel.split("/").pop()! },
    ...uris.map((uri) => ({ from: join(SHELF, byBase.get(uri.split("/").pop()!)!), rel: uri })),
    ...extraAlphas,
  ];
};

const blendsWithoutAlphaMap = (entry: ShelfEntry) => {
  const gltf = entry.files.find((f) => f.endsWith(".gltf"));
  if (!gltf || entry.files.some((f) => ALPHA_FILE.test(f))) return false;
  const doc = JSON.parse(readFileSync(join(SHELF, gltf), "utf8")) as {
    materials?: { alphaMode?: string }[];
  };
  return Boolean(doc.materials?.some((m) => m.alphaMode === "BLEND"));
};

const belowShelf = (id: string, res: string) => {
  const kept = readShelf()[id]?.res;
  return !!kept && RESOLUTIONS.indexOf(res) < RESOLUTIONS.indexOf(kept);
};

const phKey = (url: string) => `polyhaven${new URL(url).pathname}`;

const pickRes = (offered: Record<string, unknown>, want: string) => {
  const fit = RESOLUTIONS.slice(0, RESOLUTIONS.indexOf(want) + 1)
    .reverse()
    .find((r) => r in offered);
  return fit ?? usageFail(`no ${want} or smaller on offer; it has ${Object.keys(offered).join(", ")}`);
};

type GetReport = {
  id: string;
  type: AssetType | "motion";
  license: string;
  res?: string;
  files: string[];
  downloaded: boolean;
  loadPath: string;
  notes: string[];
  next: string;
};

type ShelfFile = { url: string; size?: number; rel: string };

export function pickPolyHavenTextureFormat(
  mapAtRes: Record<string, { url: string; size: number }> | undefined,
) {
  if (mapAtRes?.jpg) return { format: "jpg" as const, file: mapAtRes.jpg };
  if (mapAtRes?.png) return { format: "png" as const, file: mapAtRes.png };
  return undefined;
}

async function phPlan(id: string, want: string, hdriWant = want) {
  const [a, files] = await Promise.all([phInfo(id), phJson("files", id)]);
  const type = typeOf(a.type);
  if (type === "hdri") {
    const res = pickRes(files.hdri, hdriWant);
    const f = files.hdri[res].hdr;
    return {
      a,
      type,
      res,
      files: [{ url: f.url, size: f.size, rel: `${id}_${res}.hdr` }],
    };
  }
  if (type === "model") {
    const res = pickRes(files.gltf, want);
    const g = files.gltf[res].gltf;
    const main: ShelfFile = {
      url: g.url,
      size: g.size,
      rel: g.url.split("/").pop(),
    };
    const included = Object.entries<any>(g.include ?? {}).map(([rel, f]) => ({
      url: f.url,
      size: f.size,
      rel,
    }));
    const alphas = polyhavenModelAlphaFiles(
      files,
      res,
      included.map((f) => f.rel),
    );
    return { a, type, res, files: [main, ...included, ...alphas] };
  }
  const named = textureMaps(files);
  const res = pickRes(files[Object.values(named)[0]], want);
  const maps = Object.entries(named).flatMap(([short, key]) => {
    const picked = pickPolyHavenTextureFormat(files[key]?.[res]);
    return picked
      ? [{ url: picked.file.url, size: picked.file.size, rel: `${id}_${short}_${res}.${picked.format}` }]
      : [];
  });
  return { a, type, res, files: maps };
}

async function getPolyHaven(
  id: string,
  film: string,
  want: string,
  hdriWant: string,
  shelvedEntry?: ShelfEntry,
  opts: { dir?: string; as?: string } = {},
): Promise<GetReport & { fromShelf?: boolean; prefetched?: Awaited<ReturnType<typeof phPlan>> }> {
  const wantForShelf = shelvedEntry?.type === "hdri" ? hdriWant : want;
  const offlineCopies =
    shelfReady(shelvedEntry, wantForShelf) && shelvedEntry.type === "model"
      ? polyhavenModelCopies(shelvedEntry)
      : undefined;
  const shelved =
    shelfReady(shelvedEntry, wantForShelf) &&
    (shelvedEntry.type !== "model" || Boolean(offlineCopies));
  const mayLackMap = Boolean(offlineCopies) && blendsWithoutAlphaMap(shelvedEntry!);
  const plan =
    shelved && !mayLackMap
      ? undefined
      : await phPlan(id, want, hdriWant).catch((error) => {
          if (!shelved) throw error;
          return undefined;
        });
  const useShelf = !plan;
  const type: AssetType = useShelf ? (shelvedEntry!.type as AssetType) : plan!.type;
  const res = useShelf ? shelvedEntry!.res! : plan!.res;
  const titleName = useShelf ? shelvedEntry!.name : plan!.a.name;
  const author = useShelf ? (shelvedEntry!.author ?? "") : authors(plan!.a.authors);
  const categories: readonly string[] = useShelf
    ? shelvedEntry!.categories
    : (plan!.a.categories ?? []);
  const sizeText = useShelf ? shelvedEntry!.size : metres(plan!.a.dimensions);
  const polycount = useShelf ? shelvedEntry!.polycount : plan!.a.polycount;
  const tileNums: [number, number] | undefined = useShelf
    ? parseTile(shelvedEntry!.size)
    : plan!.a.dimensions?.length === 2
      ? [plan!.a.dimensions[0] / 1000, plan!.a.dimensions[1] / 1000]
      : undefined;
  const shelf = existsSync(EXTERNAL) && !belowShelf(`polyhaven:${id}`, res);
  const dirName = assetDirName(DIRS[type], opts.dir);
  const dir = join(film, "assets/public", dirName);
  const name = assetName(id, opts.as);
  const url = `https://polyhaven.com/a/${id}`;
  const credit = {
    author,
    url,
    license: "CC0 1.0",
    licenseUrl: CC0_URL,
  };
  const report = {
    id: `polyhaven:${id}`,
    type,
    license: "CC0 1.0",
    res,
    notes: [] as string[],
    ...(useShelf ? { fromShelf: true } : {}),
    ...(plan ? { prefetched: plan } : {}),
  };
  if (type === "hdri") {
    const file = `${name}_${res}.hdr`;
    const loadPath = `${dirName}/${file}`;
    const entry = { title: `${titleName}, ${res}`, ...credit };
    checkLedgerSlot(dir, file, loadPath, entry.url);
    const downloaded = useShelf
      ? copyFromShelf(join(SHELF, shelvedEntry!.files[0]!), join(dir, file))
      : await place(
          plan!.files[0]!.url,
          phKey(plan!.files[0]!.url),
          join(dir, file),
          plan!.files[0]!.size,
          shelf,
        );
    writeLedgerEntry(dir, file, entry);
    return {
      ...report,
      files: [`assets/public/${loadPath}`],
      downloaded,
      loadPath,
      notes: [
        sunLine(sunOf(join(dir, file)), filmKeyId(film)),
        ...[pureSkyOf(id, categories)].filter((note) => note !== undefined),
        ...(["1k", "2k"].includes(res) &&
        categories.includes("outdoor") &&
        !pureSkyOf(id, categories)
          ? [
              `${res}: fine for light and a "sphere" sky, but a "grounded" backdrop smears below 4k: get it again with --res 4k for one`,
            ]
          : []),
      ],
      next: `put "${loadPath}" in the loadSky call of src/world.ts (film-stage/assets: ${pureSkyOf(id, categories) ? 'backdrop "sphere" over your own ground, since this sky has none' : `backdrop "grounded" puts the set on the photo's ground, "sphere" for a far sky, "none" indoors where walls hide it`}), then set the lights.json key from the sun line`,
    };
  }
  if (type === "model") {
    const entry: Record<string, string> & { url: string } = {
      title: `${titleName}, ${res}`,
      ...credit,
      ...(sizeText ? { size: sizeText } : {}),
    };
    checkLedgerSlot(dir, name, `${dirName}/${name}`, entry.url);
    const folder = join(dir, name);
    const alreadyHeld =
      existsSync(folder) &&
      !existsSync(stageDirOf(folder)) &&
      (useShelf
        ? offlineCopies!.every((f) => held(join(folder, f.rel), statSync(f.from).size))
        : plan!.files.every((f) => held(join(folder, f.rel), f.size)));
    let downloaded = false;
    const mainRel = useShelf ? offlineCopies![0]!.rel : plan!.files[0]!.rel;
    const count = useShelf ? offlineCopies!.length : plan!.files.length;
    if (!alreadyHeld) {
      const stage = prepareStageDir(folder, entry.url);
      if (useShelf) {
        for (const f of offlineCopies!)
          downloaded = copyFromShelf(f.from, join(stage, f.rel)) || downloaded;
      } else {
        for (const f of plan!.files)
          downloaded =
            (await place(f.url, phKey(f.url), join(stage, f.rel), f.size, shelf)) || downloaded;
      }
      commitStageDir(stage, folder);
    }
    const fileList = useShelf ? offlineCopies!.map((f) => f.rel) : plan!.files.map((f) => f.rel);
    const alphaRels = fileList.filter((rel) => ALPHA_FILE.test(rel));
    const wiredAlphas = mainRel.endsWith(".gltf")
      ? await wireModelAlphaFiles(join(folder, mainRel), folder, alphaRels)
      : [];
    const converted = mainRel.endsWith(".glb") ? await toMetalRough(join(folder, mainRel)) : false;
    const changeNotes = [
      ...(wiredAlphas.length ? [`wired alpha cutout (${wiredAlphas.join(", ")})`] : []),
      ...(converted ? [METAL_ROUGH_CHANGE] : []),
    ];
    if (changeNotes.length) {
      entry.changes = changeNotes.join("; ");
    }
    writeLedgerEntry(dir, name, entry);
    const loadPath = `${dirName}/${name}/${mainRel}`;
    const layout = mainRel.endsWith(".gltf")
      ? gltfPieceLayout(parseJsonSafe(readFileSync(join(folder, mainRel), "utf8")))
      : { pieces: [], rigged: false, overlappingVariants: false };
    const layoutNote = layout.rigged
      ? [
          "rigged model: load the whole model with loadModel (pickPart / scatterModel do not take skinned parts)",
        ]
      : layout.overlappingVariants
        ? [
            `${layout.pieces.length} pieces sit at one spot: ${formatPiecePreview(layout.pieces, loadPath)}; pick one with pickPart or scatter all of them with scatterModel`,
          ]
        : layout.pieces.length > 1
          ? [
              `${layout.pieces.length} named parts: ${formatPiecePreview(layout.pieces, loadPath)}; add the whole model when it is one prop, or if it is a kit/pack pick one with pickPart(model, "${layout.pieces[0]}") or scatter with scatterModel(model, { variants: true, count, radius })`,
            ]
          : [];
    return {
      ...report,
      files: [`assets/public/${dirName}/${name}/ (${count} files)`],
      downloaded,
      loadPath,
      notes: [
        `real size ${sizeText ?? "unknown"}, ${polycount ?? "?"} polygons`,
        ...(wiredAlphas.length ? [`wired alpha cutout: ${wiredAlphas.join(", ")}`] : []),
        ...layoutNote,
      ],
      next: layout.overlappingVariants
        ? `in src/world.ts, const pack = await loadModel("${loadPath}", "${titleName}") (film-stage/assets; Poly Haven models are in real metres), then one piece with pickPart(pack, "${layout.pieces[0]}") or a field of them mixed with scatterModel(pack, { variants: true, count, radius })`
        : `in src/world.ts, await loadModel("${loadPath}", "${titleName}") (film-stage/assets; Poly Haven models are in real metres) and add it to the group`,
    };
  }
  const entry = {
    title: `${titleName}, ${res}`,
    ...credit,
    ...(sizeText ? { size: sizeText } : {}),
  };
  checkLedgerSlot(dir, name, `${dirName}/${name}`, entry.url);
  const folder = join(dir, name);
  const mapFiles = useShelf
    ? shelvedEntry!.files.map((f) => polyhavenTextureFile(f, id, name))
    : plan!.files.map((f) => f.rel.replace(id, name));
  const written = mapFiles.map((file) => `assets/public/${dirName}/${name}/${file}`);
  const alreadyHeld =
    existsSync(folder) &&
    !existsSync(stageDirOf(folder)) &&
    existsSync(join(folder, "surface.json")) &&
    (useShelf
      ? shelvedEntry!.files.every((f, i) =>
          held(join(folder, mapFiles[i]!), statSync(join(SHELF, f)).size),
        )
      : plan!.files.every((f, i) => held(join(folder, mapFiles[i]!), f.size)));
  let downloaded = false;
  let surface: ReturnType<typeof writeSurface>;
  if (!alreadyHeld) {
    const stage = prepareStageDir(folder, entry.url);
    if (useShelf) {
      for (let i = 0; i < shelvedEntry!.files.length; i++)
        downloaded =
          copyFromShelf(join(SHELF, shelvedEntry!.files[i]!), join(stage, mapFiles[i]!)) ||
          downloaded;
    } else {
      for (let i = 0; i < plan!.files.length; i++) {
        const f = plan!.files[i]!;
        downloaded =
          (await place(f.url, phKey(f.url), join(stage, mapFiles[i]!), f.size, shelf)) ||
          downloaded;
      }
    }
    surface = writeSurface(stage, mapFiles, tileNums);
    commitStageDir(stage, folder);
  } else {
    surface = writeSurface(folder, mapFiles, tileNums);
  }
  writeLedgerEntry(dir, name, entry);
  const surfCheck = await inspectSurfaceDir(folder).catch(() => null);
  return {
    ...report,
    files: written,
    downloaded,
    loadPath: `${dirName}/${name}/`,
    notes: [
      ...(sizeText ? [`one tile covers ${sizeText}`] : []),
      ...(surface.colors
        ? [
            `${surface.colors.length} colour variants: pass { variant: 1..${surface.colors.length} } to loadSurface`,
          ]
        : []),
      ...(surfCheck?.warnings.map((w) => `warn (${w.code}): ${w.message}`) ?? []),
    ],
    next: surfaceNext(`${dirName}/${name}/`),
  };
}

function writeSurface(
  folder: string,
  files: string[],
  tile?: [number, number],
  kind: { decal?: boolean } = {},
) {
  let surface: ReturnType<typeof surfaceOf>;
  try {
    surface = surfaceOf(files, tile, kind);
  } catch (error) {
    if (folder.endsWith(".part")) rmSync(folder, { recursive: true, force: true });
    throw error;
  }
  writeAtomic(join(folder, "surface.json"), `${JSON.stringify(surface, null, 2)}\n`);
  return surface;
}
const decalNext = (loadPath: string, tile?: [number, number]) =>
  `await loadSurface("${loadPath}") (film-stage/assets) gives a see-through decal material: put it on a PlaneGeometry(${tile?.join(", ") ?? "w, h"}) laid on the surface it marks; it draws over it without z-fighting`;
const surfaceNext = (loadPath: string) =>
  `await loadSurface("${loadPath}") (film-stage/assets) builds the MeshStandardMaterial from its surface.json; on geometry with UVs in metres (metreBox, metreUv) one tile covers its real size, else pass { repeat }`;

async function getSketchfab(
  uid: string,
  film: string,
  shelvedEntry?: ShelfEntry,
  opts: { dir?: string; as?: string; allowShareAlike?: boolean } = {},
): Promise<GetReport & { fromShelf?: boolean; prefetched?: { m: any; dl: any } }> {
  const useShelf = shelfReady(shelvedEntry);
  let titleName: string;
  let author: string | undefined;
  let url: string;
  let license: string;
  let licenseUrl: string;
  let faceCount: number | undefined;
  let isCc0: boolean;
  let isBySa: boolean;
  let dlUrl: string | undefined;
  let dlSize: number | undefined;
  let sketchfabMeta: any;
  let sketchfabDl: any;
  if (useShelf) {
    titleName = shelvedEntry!.name;
    author = shelvedEntry!.author;
    url = shelvedEntry!.url;
    license = shelvedEntry!.license;
    licenseUrl = sketchfabLicenseUrl(license, shelvedEntry!.licenseUrl);
    faceCount = shelvedEntry!.polycount;
    isCc0 = /\bCC0\b/i.test(license);
    isBySa = SHARE_ALIKE.test(license);
  } else {
    const m = await sketchfab(`/models/${uid}`);
    sketchfabMeta = m;
    const slug = m.license?.slug;
    if (!SF_LICENSES.includes(slug))
      usageFail(
        `${m.name} is under ${m.license?.label ?? "an unknown license"}: only CC0, CC BY and CC BY-SA allow commercial reuse with credit; pick another (bun run real-asset search <words> --source sketchfab)`,
      );
    titleName = m.name;
    author = m.user?.displayName;
    url = m.viewerUrl ?? `https://sketchfab.com/3d-models/${uid}`;
    license = m.license.fullName ?? m.license.label;
    licenseUrl = m.license.url;
    faceCount = m.faceCount;
    isCc0 = slug === "cc0";
    isBySa = slug === "by-sa";
  }
  if (isBySa && !(opts.allowShareAlike ?? values["allow-share-alike"]))
    usageFail(
      `${titleName} is CC BY-SA: whether a video using it must itself be CC BY-SA is unsettled, so prefer a CC0 or CC BY model; pass --allow-share-alike to take it anyway`,
    );
  if (isBySa && filmLicenses(film).includes(FAB_LICENSE))
    usageFail(
      `${titleName} is CC BY-SA, and this film already uses Fab content, whose license forbids combining it with ShareAlike material: pick a CC0 or CC BY model`,
    );
  if (!useShelf) {
    const dl = await sketchfab(`/models/${uid}/download`);
    sketchfabDl = dl;
    if (!dl.glb?.url)
      usageFail(
        `${titleName} offers no GLB download (only ${Object.keys(dl).join(", ")}); pick another`,
      );
    dlUrl = dl.glb.url;
    dlSize = dl.glb.size;
  }
  const dirName = assetDirName(DIRS.model, opts.dir);
  const dir = join(film, "assets/public", dirName);
  const slugged = titleName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const file = `${assetName(slugged || uid, opts.as)}.glb`;
  const entry = {
    title: titleName,
    author,
    url,
    license,
    licenseUrl,
    ...kindFrom(
      useShelf ? shelvedEntry!.categories : (sketchfabMeta.categories ?? []).map((c: { name: string }) => c.name),
    ),
  };
  checkLedgerSlot(dir, file, `${dirName}/${file}`, entry.url);
  const to = join(dir, file);
  const downloaded = useShelf
    ? copyFromShelf(join(SHELF, shelvedEntry!.files[0]!), to)
    : await place(dlUrl!, `sketchfab/${uid}.glb`, to, dlSize);
  writeLedgerEntry(dir, file, entry);
  const converted = await toMetalRough(to);
  if (converted) noteLedgerChange(dir, file, METAL_ROUGH_CHANGE);
  const bounds = glbBounds(to);
  const f = (v: number) => +v.toFixed(3);
  const sizeNote = bounds
    ? bounds.rigged
      ? "rigged: its bones pose it, so the file's own size says nothing; standModel measures it as posed"
      : (() => {
          const offset = Math.hypot(
            bounds.min[0]! + bounds.size[0]! / 2,
            bounds.min[1]!,
            bounds.min[2]! + bounds.size[2]! / 2,
          );
          const centred = offset < 0.05 * Math.max(...bounds.size);
          return `as exported: ${bounds.size.map(f).join(" x ")} units (x y z, y up)${centred ? "" : ", origin far from its base centre"}`;
        })()
    : undefined;
  const clips = bounds?.clips ?? [];
  const bytes = dlSize ?? statSync(to).size;
  return {
    id: `sketchfab:${uid}`,
    type: "model",
    license,
    files: [
      `assets/public/${dirName}/${file} (${(bytes / 1e6).toFixed(1)} MB, ${faceCount ?? "?"} faces)`,
    ],
    downloaded,
    loadPath: `${dirName}/${file}`,
    ...(useShelf ? { fromShelf: true } : {}),
    ...(sketchfabMeta ? { prefetched: { m: sketchfabMeta, dl: sketchfabDl } } : {}),
    notes: [
      ...(sizeNote ? [sizeNote] : []),
      ...(clips.length
        ? [
            `${clips.length} clip${clips.length === 1 ? "" : "s"} for a THREE.AnimationMixer on the loaded model (model.animations): ${clips.slice(0, 12).join(", ")}${clips.length > 12 ? `, and ${clips.length - 12} more` : ""}`,
          ]
        : []),
      ...(converted
        ? [
            "its spec/gloss materials (three.js draws them white) were converted to metal/rough; SOURCES.json notes the change",
          ]
        : []),
      ...(isCc0
        ? []
        : ["credit needed: bun run real-asset credits prints the line for the video description"]),
      ...(isBySa
        ? [
            "ShareAlike: whether a video using this model must itself be CC BY-SA is unsettled; prefer CC0 or CC BY for a published video",
          ]
        : []),
    ],
    next: `in src/world.ts, standModel(await loadModel("${dirName}/${file}", "${titleName}"), <real height in metres>) (film-stage/assets) sizes it, stands it on y=0 and centres it in a group you position`,
  };
}

const acgKey = (url: string) => `ambientcg/${new URL(url).searchParams.get("file")}`;

async function acgZipToFile(url: string, size: number, fallbackBase: string) {
  if (existsSync(EXTERNAL)) {
    return { path: await shelve(url, acgKey(url), size), temp: false };
  }
  const tmpZip = partPath(fallbackBase, ".zip");
  try {
    await downloadToFile(url, tmpZip, { headers: UA, size });
    return { path: tmpZip, temp: true };
  } catch (err) {
    rmSync(tmpZip, { force: true, maxRetries: 6, retryDelay: 50 });
    throw err;
  }
}

async function getAmbientCg(
  id: string,
  film: string,
  want: string,
  shelvedEntry?: ShelfEntry,
  opts: { dir?: string; as?: string } = {},
): Promise<GetReport & { fromShelf?: boolean; prefetched?: any }> {
  const useShelf = shelfReady(shelvedEntry, want);
  const a = useShelf ? undefined : await acgInfo(id);
  const zip = useShelf ? undefined : acgDownload(a!.downloads ?? [], want);
  const assetId = useShelf ? shelvedEntry!.id.slice("ambientcg:".length) : a!.id;
  const titleName = useShelf ? shelvedEntry!.name : a!.title;
  const res = useShelf ? shelvedEntry!.res! : zip!.res;
  const url = useShelf ? shelvedEntry!.url : a!.url;
  const tile = useShelf ? shelvedEntry!.size : acgTile(a!.dimensions);
  const size: [number, number] | undefined = useShelf
    ? parseTile(shelvedEntry!.size)
    : a!.dimensions?.width
      ? [a!.dimensions.width / 100, a!.dimensions.height / 100]
      : undefined;
  const kinds = useShelf ? shelvedEntry!.categories : acgKinds(a!);
  const isDecal = useShelf ? kinds.includes("decal") : a!.type === "decal";
  const isAtlas = useShelf ? kinds.includes("atlas") : a!.type === "atlas";
  const dirName = assetDirName(DIRS.texture, opts.dir);
  const dir = join(film, "assets/public", dirName);
  const name = assetName(assetId, opts.as);
  const entry = {
    title: `${titleName}, ${res}`,
    author: "ambientCG",
    url,
    license: "CC0 1.0",
    licenseUrl: CC0_URL,
    ...(tile ? { size: tile } : {}),
  };
  checkLedgerSlot(dir, name, `${dirName}/${name}`, entry.url);
  const folder = join(dir, name);
  const zipSource = useShelf
    ? { path: join(SHELF, shelvedEntry!.files[0]!), temp: false }
    : await acgZipToFile(zip!.url, zip!.size, folder);
  let downloaded = false;
  let mapFiles: string[];
  let stage: string | undefined;
  try {
    const extracted = await acgMapsFromFile(zipSource.path, folder, name, {
      alreadyHeld: (files) =>
        existsSync(folder) &&
        !existsSync(stageDirOf(folder)) &&
        existsSync(join(folder, "surface.json")) &&
        files.every(({ file, size: fileSize }) => held(join(folder, file), fileSize)),
      prepareDest: () => {
        stage = prepareStageDir(folder, entry.url);
        return stage;
      },
      skipIfHeld: (filePath, fileSize) => held(filePath, fileSize),
    });
    mapFiles = extracted.files;
    downloaded = extracted.downloaded;
  } finally {
    if (zipSource.temp) {
      rmSync(zipSource.path, { force: true, maxRetries: 6, retryDelay: 50 });
    }
  }
  let surface: ReturnType<typeof writeSurface>;
  if (stage) {
    surface = writeSurface(stage, mapFiles, size, { decal: isDecal });
    commitStageDir(stage, folder);
  } else {
    surface = writeSurface(folder, mapFiles, size, { decal: isDecal });
  }
  writeLedgerEntry(dir, name, entry);
  return {
    id: `ambientcg:${assetId}`,
    type: "texture",
    license: "CC0 1.0",
    res,
    files: mapFiles.map((f) => `assets/public/${dirName}/${name}/${f}`),
    downloaded,
    loadPath: `${dirName}/${name}/`,
    ...(useShelf ? { fromShelf: true } : {}),
    ...(a ? { prefetched: a } : {}),
    notes: [`ambientCG ${kinds.join(", ")}`, ...(tile ? [`one tile covers ${tile}`] : [])],
    next: surface.decal
      ? decalNext(`${dirName}/${name}/`, size)
      : isDecal
        ? `await loadSurface("${dirName}/${name}/", { repeat: [1, 1] }) (film-stage/assets) gives an opaque material, not a see-through decal: this set ships no _Opacity map, so it is a whole surface of its own (a strip of road with its lines, a stained metal sheet). Put it on a PlaneGeometry(${size?.join(", ") ?? "w, h"}) as a strip or panel, raised a few millimetres so it does not z-fight with what it lies on; for a mark the surface under it shows through, bun run real-asset shelf decal lists the ones not tagged "no cut-out"`
        : isAtlas
          ? `await loadSurface("${dirName}/${name}/", { repeat: [1, 1], side: THREE.DoubleSide }) (film-stage/assets) on a PlaneGeometry(${size?.join(", ") ?? "w, h"}) or cards cut from it: alphaTest cuts the _Opacity edge and DoubleSide draws both sides of leaf cards`
          : surfaceNext(`${dirName}/${name}/`),
  };
}

const ATTRIBUTION = /attribution|\bCC[ -]BY\b/i;
const creditLine = (r: Record<string, string | undefined>) =>
  [
    `"${r.title}" by ${r.author ?? r.by ?? r.source ?? "unknown"}${r.url ? ` (${r.url})` : ""}`,
    r.license && `licensed under ${r.license}${r.licenseUrl ? ` (${r.licenseUrl})` : ""}`,
    r.changes && `changes: ${r.changes}`,
  ]
    .filter(Boolean)
    .join(", ");

const readShelf = (): Record<string, ShelfEntry> =>
  existsSync(SHELF_CATALOG) ? parseJsonSafe(readFileSync(SHELF_CATALOG, "utf8")) : {};
const meaningScores = async (entries: ShelfEntry[], query: string) => {
  if (process.env.REAL_ASSET_MEANING === "off") return undefined;
  try {
    return await (await openMeaning(entries)).scores(query);
  } catch (err) {
    console.error(
      `meaning search failed (${(err as Error).message}); ranked by words only (REAL_ASSET_MEANING=off skips it)`,
    );
    return undefined;
  }
};
const writeShelf = (shelf: Record<string, ShelfEntry>) => {
  mkdirSync(SHELF, { recursive: true });
  writeAtomic(SHELF_CATALOG, `${JSON.stringify(shelf, null, 2)}\n`);
};

const LISTS = join(ROOT, "scripts", "real-asset", "stock");
const remember = (item: ListItem) => {
  const file = join(LISTS, `${listKind(item.id)}.json`);
  const list = existsSync(file) ? readJsonList(file) : [];
  const next = upsertItem(list, item);
  if (!next) return;
  mkdirSync(LISTS, { recursive: true });
  writeAtomic(file, formatList(next));
};
const listItem = (id: string, res: string | undefined, license: string): ListItem => ({
  id,
  ...(res ? { res } : {}),
  ...(SHARE_ALIKE.test(license) ? { shareAlike: true } : {}),
});
const saveShelfEntry = (entry: ShelfEntry) => {
  const shelf = readShelf();
  if (lowerRes(entry.res, shelf[entry.id]?.res)) return;
  writeShelf({ ...shelf, [entry.id]: entry });
  remember(listItem(entry.id, entry.res, entry.license));
};

async function stockPolyHaven(
  id: string,
  want?: string,
  prefetched?: Awaited<ReturnType<typeof phPlan>>,
): Promise<ShelfEntry> {
  const { a, type, res, files } =
    prefetched ??
    (await phPlan(
      id,
      defaultRes(`polyhaven:${id}`, want),
      defaultRes(`polyhaven:${id}`, want, undefined, "hdri"),
    ));
  const keys = [];
  for (const f of files) keys.push(relative(SHELF, await shelve(f.url, phKey(f.url), f.size)));
  return {
    id: `polyhaven:${id}`,
    name: a.name,
    type,
    res,
    ...(type === "hdri" ? { sun: sunOf(join(SHELF, keys[0]!)) } : {}),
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

async function stockSketchfab(
  uid: string,
  shareAlike: boolean,
  prefetched?: { m?: any; dl?: any },
): Promise<ShelfEntry> {
  return stockSketchfabEntry(uid, shareAlike, {
    shelfDir: SHELF,
    sfLicenses: SF_LICENSES,
    sketchfab,
    shelve,
    prefetched,
  });
}

async function stockAmbientCg(id: string, want: string, prefetched?: any): Promise<ShelfEntry> {
  const a = prefetched ?? (await acgInfo(id));
  const zip = acgDownload(a.downloads ?? [], want);
  const at = await shelve(zip.url, acgKey(zip.url), zip.size);
  return {
    id: `ambientcg:${a.id}`,
    name: a.title,
    type: "texture",
    res: zip.res,
    categories: acgKinds(a),
    tags: a.tags ?? [],
    size: acgTile(a.dimensions),
    license: "CC0 1.0",
    author: "ambientCG",
    url: a.url,
    files: [relative(SHELF, at).replaceAll("\\", "/")],
    MB: +(zip.size / 1e6).toFixed(1),
  };
}

const megascanListing = async (uid: string) => {
  const listing = await fabListing(uid);
  if (!isMegascan(listing))
    usageFail(
      `fab:${uid} (${listing.title}) is by ${listing.user?.sellerName ?? "an unknown seller"}, not ${MEGASCANS}: only free Megascans come in the glTF tiers this command reads, so download it in the browser and record it in SOURCES.json`,
    );
  return listing;
};

const fabShelfDir = (uid: string) => join(SHELF, "fab", uid);

async function stockFab(
  uid: string,
  want: string,
  prefetched?: { listing: FabListing; file: FabFile & { res: string } },
): Promise<ShelfEntry> {
  const listing = prefetched?.listing ?? (await megascanListing(uid));
  const file = prefetched?.file ?? fabFile(await fabGltfFiles(uid), want);
  const dir = fabShelfDir(uid);
  const shelved = readShelf()[`fab:${uid}`];
  const keptFromShelf = fabShelfFilesIfSatisfied(shelved, file.res, SHELF);
  const kept =
    keptFromShelf ??
    (await fabFetchInto(await loggedInTab(FAB), listing, file, dir)).map((f) => `fab/${uid}/${f}`);
  const type = fabType(listing);
  const metaRel =
    type === "texture"
      ? kept.find((f) => {
          const rel = f.startsWith(`fab/${uid}/`) ? f.slice(`fab/${uid}/`.length) : f;
          return !rel.includes("/") && rel.endsWith(".json");
        })
      : undefined;
  const metaPath = metaRel ? join(SHELF, metaRel) : undefined;
  const meta =
    metaPath && existsSync(metaPath) ? parseJsonSafe(readFileSync(metaPath, "utf8")) : undefined;
  const { categories, size } = fabShelfMeta(listing, kept, meta);
  return {
    id: `fab:${uid}`,
    name: listing.title,
    type,
    res: keptFromShelf ? shelved!.res! : file.res,
    categories,
    tags: (listing.tags ?? []).map((t) => t.name),
    ...(size ? { size } : {}),
    license: FAB_LICENSE,
    author: listing.user?.sellerName,
    url: `${FAB}/listings/${uid}`,
    files: kept,
    MB: +(file.size / 1e6).toFixed(1),
  };
}

async function getFab(
  uid: string,
  film: string,
  want: string,
  shelvedEntry?: ShelfEntry,
  opts: { dir?: string; as?: string } = {},
): Promise<GetReport & { fromShelf?: boolean }> {
  const useShelf = shelfReady(shelvedEntry, want);
  const listing = useShelf ? undefined : await megascanListing(uid);
  const file = useShelf ? undefined : fabFile(await fabGltfFiles(uid), want);
  const type = useShelf ? (shelvedEntry!.type as "model" | "texture") : fabType(listing!);
  const titleName = useShelf ? shelvedEntry!.name : listing!.title;
  const res = useShelf ? shelvedEntry!.res! : file!.res;
  const author = useShelf ? shelvedEntry!.author : listing!.user?.sellerName;
  const dirName = assetDirName(DIRS[type], opts.dir);
  const dir = join(film, "assets/public", dirName);
  const slug = titleName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const name = assetName(slug || uid, opts.as);
  refuseTracked(film, join(dir, name), "Fab files");
  if (filmLicenses(film).some((l) => SHARE_ALIKE.test(l)))
    usageFail(
      "this film already uses a CC BY-SA model, and the Fab license forbids combining its content with ShareAlike material: drop one of them",
    );
  const ledgerEntry = {
    title: `${titleName}, ${res}`,
    author,
    url: `${FAB}/listings/${uid}`,
    license: FAB_LICENSE,
    licenseUrl: FAB_LICENSE_URL,
    ...kindFrom(useShelf ? shelvedEntry!.categories : fabShelfMeta(listing!, [], undefined).categories),
  };
  checkLedgerSlot(dir, name, `${dirName}/${name}`, ledgerEntry.url);
  const folder = join(dir, name);
  let files: string[];
  let downloaded = true;
  let stage: string | undefined;
  const copyFabInto = (sources: string[]) => {
    const alreadyHeld =
      existsSync(folder) &&
      !existsSync(stageDirOf(folder)) &&
      (type !== "texture" || existsSync(join(folder, "surface.json"))) &&
      files.every((f, i) => held(join(folder, f), statSync(sources[i]!).size));
    downloaded = false;
    if (alreadyHeld) return;
    stage = prepareStageDir(folder, ledgerEntry.url);
    for (let i = 0; i < files.length; i++)
      downloaded = copyFromShelf(sources[i]!, join(stage, files[i]!)) || downloaded;
  };
  if (useShelf) {
    const prefix = `fab/${uid}/`;
    files = shelvedEntry!.files.map((f) => (f.startsWith(prefix) ? f.slice(prefix.length) : f));
    copyFabInto(shelvedEntry!.files.map((f) => join(SHELF, f)));
  } else if (existsSync(EXTERNAL) && !belowShelf(`fab:${uid}`, res)) {
    const entry = await stockFab(uid, want, { listing: listing!, file: file! });
    saveShelfEntry(entry);
    files = entry.files.map((f) => f.slice(`fab/${uid}/`.length));
    copyFabInto(files.map((f) => join(fabShelfDir(uid), f)));
  } else {
    const tab = await loggedInTab(FAB);
    stage = prepareStageDir(folder, ledgerEntry.url);
    files = await fabFetchInto(tab, listing!, file!, stage);
  }
  const report = {
    id: `fab:${uid}`,
    type,
    license: FAB_LICENSE,
    res,
    files: [`assets/public/${dirName}/${name}/ (${files.length} files)`],
    downloaded,
    ...(useShelf ? { fromShelf: true } : {}),
  };
  if (type === "texture") {
    const targetDir = stage ?? folder;
    const meta = files.find((f) => !f.includes("/") && f.endsWith(".json"));
    const tile = meta
      ? megascanTile(parseJsonSafe(readFileSync(join(targetDir, meta), "utf8")))
      : undefined;
    const surface = writeSurface(
      targetDir,
      files.filter((f) => /\.(png|jpe?g)$/i.test(f)),
      tile,
    );
    if (stage) commitStageDir(stage, folder);
    writeLedgerEntry(dir, name, {
      ...ledgerEntry,
      ...(tile ? { size: `${tile[0]} x ${tile[1]} m` } : {}),
    });
    const loadPath = `${dirName}/${name}/`;
    return {
      ...report,
      loadPath,
      notes: [
        "Fab Standard License: rendered video is fine; never commit or share the raw files",
        ...(tile ? [`one tile covers ${tile.join(" x ")} m`] : []),
      ],
      next: surface.decal ? decalNext(loadPath, tile) : surfaceNext(loadPath),
    };
  }
  if (stage) commitStageDir(stage, folder);
  writeLedgerEntry(dir, name, ledgerEntry);
  const mainRel = fabLoadPath(files);
  const converted = mainRel?.endsWith(".glb") ? await toMetalRough(join(folder, mainRel)) : false;
  if (converted) noteLedgerChange(dir, name, METAL_ROUGH_CHANGE);
  const loadPath = `${dirName}/${name}/${mainRel}`;
  const layout = mainRel?.endsWith(".gltf")
    ? gltfPieceLayout(parseJsonSafe(readFileSync(join(folder, mainRel), "utf8")))
    : { pieces: [], rigged: false, overlappingVariants: false };
  const layoutNote = layout.rigged
    ? [
        "rigged model: load the whole model with loadModel (pickPart / scatterModel do not take skinned parts)",
      ]
    : layout.overlappingVariants
      ? [
          `${layout.pieces.length} pieces sit at one spot: ${formatPiecePreview(layout.pieces, loadPath)}; loadModel keeps each one's full-detail mesh and drops its lower LODs`,
        ]
      : layout.pieces.length > 1
        ? [
            `${layout.pieces.length} named parts: ${formatPiecePreview(layout.pieces, loadPath)}; add the whole model when it is one prop, or if it is a kit/pack pick one with pickPart(model, "${layout.pieces[0]}") or scatter with scatterModel(model, { variants: true, count, radius })`,
          ]
        : [];
  return {
    ...report,
    loadPath,
    notes: [
      "Fab Standard License: rendered video is fine; never commit or share the raw files",
      ...(loadPath.includes("_nonUE")
        ? ["a plant: the standard/*_nonUE.gltf has the alpha-tested leaves three.js draws right"]
        : []),
      ...layoutNote,
    ],
    next: layout.overlappingVariants
      ? `in src/world.ts, const pack = await loadModel("${loadPath}", "${titleName}") (film-stage/assets), then one piece with pickPart(pack, "${layout.pieces[0]}") or a field of them mixed with scatterModel(pack, { variants: true, count, radius }); Megascans come in real metres, so no standModel`
      : `in src/world.ts, await loadModel("${loadPath}", "${titleName}") (film-stage/assets); Megascans come in real metres, so no standModel`,
  };
}

const readClips = (): string[] =>
  existsSync(MIXAMO_CLIPS) ? parseJsonSafe(readFileSync(MIXAMO_CLIPS, "utf8")) : [];
const heldClip = (id: string, inplace: boolean) => {
  const file = heldMixamo(readLedger(MIXAMO_DIR) as ClipLedger, id, inplace);
  return file && existsSync(join(MIXAMO_DIR, file)) ? file : undefined;
};

async function stockMixamo(id: string, inplace: boolean) {
  const kept = heldClip(id, inplace);
  if (kept) return { file: kept, downloaded: false };
  let got: Awaited<ReturnType<typeof exportMixamo>>;
  try {
    got = await onMixamo(mixamoTab, (tab) => exportMixamo(tab, id, inplace));
  } catch (err) {
    if (err instanceof Error && heldClip(id, !inplace))
      err.message += `. The shelf already holds the ${inplace ? "travelling" : "in-place"} copy of mixamo:${id} (offline, no login): ${inplace ? "drop" : "add"} --in-place`;
    throw err;
  }
  const ledger = readLedger(MIXAMO_DIR);
  const file =
    heldMixamo(ledger, id, inplace) ??
    mixamoFile(
      got.name,
      id,
      inplace,
      (f) => Object.hasOwn(ledger, f) || existsSync(join(MIXAMO_DIR, f)),
    );
  mkdirSync(join(MIXAMO_DIR, "_tools"), { recursive: true });
  await downloadToFile(got.url, join(MIXAMO_DIR, file), { timeoutMs: 300_000 });
  const fresh = readLedger(MIXAMO_DIR);
  fresh[file] = {
    title: got.name,
    author: "Mixamo",
    url: `${MIXAMO}/#/?query=${encodeURIComponent(got.name)}`,
    license: MIXAMO_LICENSE,
    licenseUrl: MIXAMO_LICENSE_URL,
    id,
    inplace,
  };
  writeAtomic(join(MIXAMO_DIR, "SOURCES.json"), `${JSON.stringify(fresh, null, 2)}\n`);
  const clip = file.replace(/\.fbx$/, "");
  const clips = readClips();
  if (!clips.includes(clip))
    writeAtomic(MIXAMO_CLIPS, `${JSON.stringify([...clips, clip].sort(), null, 2)}\n`);
  remember(inplace ? { id: `mixamo:${id}`, inplace } : { id: `mixamo:${id}` });
  try {
    saveFacts({ ...readFacts(), [file]: measureClip(file) });
  } catch (e) {
    console.error(
      `${file}: not measured (${e instanceof Error ? e.message : e}); bun run real-asset facts retries`,
    );
  }
  return { file, downloaded: true };
}

async function getMixamo(
  id: string,
  film: string,
  inplace: boolean,
  ignoreAs = false,
  opts: { dir?: string; as?: string } = {},
): Promise<GetReport> {
  const dirName = assetDirName("motion/mixamo", opts.dir);
  const dir = join(film, "assets/public", dirName);
  refuseTracked(film, dir, "Mixamo clips");
  const { file, downloaded } = await stockMixamo(id, inplace);
  const name = ignoreAs ? file.replace(/\.fbx$/, "") : assetName(file.replace(/\.fbx$/, ""), opts.as);
  const entry = readLedger(MIXAMO_DIR)[file];
  const ledgerEntry = {
    title: entry?.title ?? file,
    author: "Mixamo",
    url: entry?.url ?? MIXAMO,
    license: MIXAMO_LICENSE,
    licenseUrl: MIXAMO_LICENSE_URL,
    inplace,
  };
  checkLedgerSlot(dir, `${name}.fbx`, `${dirName}/${name}.fbx`, ledgerEntry.url);
  const to = join(dir, `${name}.fbx`);
  const copied = !held(to, statSync(join(MIXAMO_DIR, file)).size);
  if (copied) {
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(MIXAMO_DIR, file), to);
  }
  writeLedgerEntry(dir, `${name}.fbx`, ledgerEntry);
  const facts = readFacts()[file];
  const once = facts && !facts.loops && !facts.pose ? ", once: true" : "";
  const inPlaceHint =
    facts?.moves === "in place" && facts.loops
      ? "; moving along a path takes speed: <m/s> (or a travelling clip without --in-place)"
      : "";
  return {
    id: `mixamo:${id}`,
    type: "motion",
    license: MIXAMO_LICENSE,
    files: [`assets/public/${dirName}/${name}.fbx`],
    downloaded: downloaded || copied,
    loadPath: `${dirName}/${name}.fbx`,
    notes: [
      "films are kept out of git: the raw FBX must never be committed or shared",
      ...clipNotes(facts),
    ],
    next: `in src/world.ts, perform(person, { act: { motion: await motionLibrary("${dirName}/${name}.fbx")${once} } }, [{ t: 0, at: [x, z], act: "act" }, ...]).at(t) (real-actor/perform: a travelling clip walks the cue path at its own measured pace, no loop pop; a once clip plays one time and hands its turn and travel to the person${inPlaceHint}; the template prints its warnings as WARN lines on every render)`,
  };
}

async function getUnity(
  effect: string,
  film: string,
  opts: { dir?: string; as?: string },
): Promise<GetReport> {
  const found = unityZip(effect);
  if (!found) usageFail(`no Unity flipbook ${effect}; there are ${UNITY_EFFECTS.join(", ")}`);
  const { name, url, size, to: key, license } = found!;
  let zip: Uint8Array;
  if (existsSync(EXTERNAL)) zip = new Uint8Array(readFileSync(await shelve(url, key, size)));
  else {
    const scratch = mkdtempSync(join(tmpdir(), "unity-vfx-"));
    try {
      await download(url, join(scratch, "sheet.zip"), size);
      zip = new Uint8Array(readFileSync(join(scratch, "sheet.zip")));
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  const sheet = await unitySheet(zip, name);
  const dirName = assetDirName("vfx", opts.dir);
  const dir = join(film, "assets/public", dirName);
  const file = `${assetName(name, opts.as)}_${sheet.cols}x${sheet.rows}.webp`;
  checkLedgerSlot(dir, file, `${dirName}/${file}`, url);
  const to = join(dir, file);
  const downloaded = !held(to, sheet.webp.length);
  if (downloaded) {
    mkdirSync(dir, { recursive: true });
    writeAtomic(to, sheet.webp);
  }
  const loops = !name.startsWith("Explosion");
  writeLedgerEntry(dir, file, {
    title: `${name} flipbook (${sheet.cols}x${sheet.rows})`,
    author: "Thomas Iche, Unity Labs",
    url,
    license,
    licenseUrl: CC0_URL,
    changes: `TGA sheet re-encoded as WebP${sheet.madeAlpha ? ", alpha made from its brightness" : ""}`,
  });
  return {
    id: `unity:${name}`,
    type: "texture",
    license,
    files: [
      `assets/public/${dirName}/${file} (${sheet.width}x${sheet.height}, ${sheet.cols * sheet.rows} frames, ${(sheet.webp.length / 1e6).toFixed(1)} MB)`,
    ],
    downloaded,
    loadPath: `${dirName}/${file}`,
    notes: [],
    next: `const fx = createFlipbook(await loadFlipbook("${dirName}/${file}")${loops ? ", { loop: true }" : ""}) (film-stage/flipbook); add fx.sprite and call fx.seek((t - start) / ${loops ? "secondsPerLoop" : "life"}) every frame`,
  };
}

const stockShelfItem = (
  source: Exclude<Source, "mixamo" | "unity">,
  id: string,
  res: string | undefined,
  shareAlike: boolean,
  prefetched?: any,
) =>
  source === "polyhaven"
    ? stockPolyHaven(id, res, prefetched)
    : source === "ambientcg"
      ? stockAmbientCg(id, res ?? defaultRes(`ambientcg:${id}`), prefetched)
      : source === "fab"
        ? stockFab(id, res ?? defaultRes(`fab:${id}`))
        : stockSketchfab(id, shareAlike, prefetched);

type StockItem =
  | { id: string; res?: string; inplace: boolean; shareAlike: boolean }
  | { url: string; to: string; size?: number };
const stockItems = (path: string): StockItem[] => {
  const file = resolve(path);
  if (!existsSync(file)) usageFail(`no ${path}`);
  if (statSync(file).isDirectory()) usageFail(`${path} is a folder: stock takes a list file`);
  let raw: any;
  try {
    raw = readJsonList(file);
  } catch (e) {
    usageFail(`${path} is not JSON: ${(e as Error).message}`);
  }
  if (!Array.isArray(raw) || raw.some((item) => !item || typeof item !== "object"))
    usageFail(
      `${path} must hold a JSON array of {"id": "polyhaven:<id>", "res"?: "1k", "inplace"?: true} or {"url", "to"}`,
    );
  return raw.map((item: Record<string, any>) =>
    item.url
      ? { url: item.url, to: item.to, size: item.size }
      : {
          id: item.id?.includes(":") ? item.id : `${item.source}:${item.id}`,
          res: item.res ?? item.resolution,
          inplace: Boolean(item.inplace),
          shareAlike: Boolean(item.shareAlike),
        },
  );
};

const shellWord = (word: string) => {
  if (/^(?!-[^-]*\.)[\w.,:=/+-]+$/.test(word)) return word;
  if (!word || word.includes('"') || (/\s/.test(word) && word.endsWith("\\"))) return undefined;
  if (!/['‘’‚‛]/.test(word)) return `'${word}'`;
  return /[“”„$`]|\\\\|\\$/.test(word) ? undefined : `"${word}"`;
};
const lookHint = () => {
  const words = [...rawCliArgs, "--look"].map(shellWord);
  return `or see the pictures numbered on a contact sheet: ${words.includes(undefined) ? "add --look to the same command" : `bun run real-asset ${words.join(" ")}`}`;
};
const LOOK_MAX = 36;
const SHELF_PICTURES = join(SHELF, "_pictures");
async function motionPicture(file: string) {
  const stem = file.replace(/\.fbx$/i, "");
  const kept = cachedPicture(MOTION_PICTURES, stem);
  if (kept) return kept;
  mkdirSync(MOTION_PICTURES, { recursive: true });
  const at = join(MOTION_PICTURES, `${stem}.png`);
  await sharp(Buffer.from(fbxPoseStrip(clipBuffer(file))))
    .png()
    .toFile(at);
  return at;
}
async function shelfPicture(e: ShelfEntry) {
  if (e.type === "motion") return motionPicture(e.files[0]!);
  const kept = cachedPicture(SHELF_PICTURES, e.id);
  if (kept) return kept;
  const { source, id } = parseId(e.id);
  const url =
    source === "polyhaven"
      ? phPicture((await phInfo(id)).thumbnail_url)
      : source === "ambientcg"
        ? (await acgInfo(id)).thumbnails?.["512-JPG-242424"]
        : source === "sketchfab"
          ? pickPicture((await sketchfab(`/models/${id}`)).thumbnails?.images)
          : source === "fab"
            ? fabPicture(await fabListing(id))
            : undefined;
  return url && savePicture(url, SHELF_PICTURES, e.id);
}
async function look<T extends { id: string }>(
  rows: T[],
  picture: (row: T) => Promise<string | undefined>,
) {
  const shown = rows.slice(0, LOOK_MAX);
  const got = await Promise.all(
    shown.map((row) =>
      picture(row).then(
        (path) => path && { id: row.id, path },
        (e: Error) => console.error(`${row.id}: no picture (${e.message})`),
      ),
    ),
  );
  const pictures = got.flatMap((p, i) => (p ? [{ ...p, row: i + 1 }] : []));
  const sheets = pictures.length
    ? contactSheet(ROOT, pictures, join(tmpdir(), "real-asset-look", `${Date.now()}`))
    : [];
  return {
    sheets,
    pictured: pictures.length,
    left: rows.length - shown.length,
  };
}
const lookNote = ({ sheets, pictured, left }: Awaited<ReturnType<typeof look>>) =>
  pictured
    ? [
        ...sheets.map((s) => `sheet: ${s}`),
        `${pictured} pictures, numbered in list order${left ? `; ${left} more not shown, narrow the words` : ""}: open the sheet to look`,
      ].join("\n")
    : "no pictures for these rows (flipbooks have none: get one and open its WebP)";

const pickClipChoice = (
  clip: { name?: string; try?: string[] },
  choice?: { set?: string },
): string | null => {
  const name = typeof clip.name === "string" ? clip.name.trim() : "";
  if (!name) return null;
  const pick = typeof choice?.set === "string" ? choice.set.trim() : "";
  if (pick === "off") return null;
  if (pick && pick !== name && Array.isArray(clip.try) && clip.try.includes(pick)) {
    return pick;
  }
  return name;
};

const collectUsedAudioNames = (film: string): Set<string> => {
  const pkgPath = join(film, "package.json");
  const pkg = existsSync(pkgPath) ? parseJsonSafe(readFileSync(pkgPath, "utf8")) : {};
  const timelineRel =
    typeof pkg?.["live-studio"]?.soundTimeline === "string" &&
    pkg["live-studio"].soundTimeline.trim()
      ? pkg["live-studio"].soundTimeline.trim()
      : "src/timeline/audio.json";
  const audioFile = resolve(film, timelineRel);
  const relFromFilm = relative(film, audioFile);
  const usedAudioNames = new Set<string>();
  if (!relFromFilm || relFromFilm.startsWith("..") || !existsSync(audioFile)) {
    return usedAudioNames;
  }
  const choicesFile = ["choices.json", "sound_choices.json"]
    .map((f) => join(film, f))
    .find(existsSync);
  const choices = choicesFile ? parseJsonSafe(readFileSync(choicesFile, "utf8")) : {};
  const audio = parseJsonSafe(readFileSync(audioFile, "utf8"));
  const narrationName = typeof audio?.narration === "string" ? audio.narration : "narration";
  for (const entry of [
    ...(Array.isArray(audio?.beds) ? audio.beds : []),
    ...(Array.isArray(audio?.sfx) ? audio.sfx : []),
  ]) {
    if (!entry || typeof entry !== "object") continue;
    const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
    const choice = rawName ? (choices?.[rawName] ?? choices?.sound?.[rawName]) : undefined;
    const picked = pickClipChoice(entry, choice);
    const id = picked ?? rawName;
    if (picked !== null && id && id !== narrationName) usedAudioNames.add(id);
  }
  return usedAudioNames;
};

export function collectUsedCredits(
  film: string,
  opts: { used?: boolean; localVault?: string } = {},
) {
  const localVault = opts.localVault ?? LOCAL;
  const used = Boolean(opts.used);
  const assetEntries = liveLedgerEntries(film, join(film, "assets/public"), "assets");
  const soundEntries = liveLedgerEntries(film, join(film, "sound"), "sound");
  const knownSoundIds = new Set(
    soundEntries.flatMap((r) => {
      const name = basename(r.file);
      return [name, name.replace(/\.(wav|mp3|ogg|flac|m4a|webm)$/i, "")];
    }),
  );
  const usedAudioNames = collectUsedAudioNames(film);
  const vaultEntries: any[] = [];
  if (usedAudioNames.size) {
    for (const [sub, prefix] of [
      ["sound/SOURCES.json", "vault/sound/"],
      ["mc-sound/SOURCES.json", "vault/mc-sound/"],
    ] as const) {
      const vaultSoundFile = join(localVault, sub);
      if (!existsSync(vaultSoundFile)) continue;
      const vaultSources = parseJsonSafe(readFileSync(vaultSoundFile, "utf8")) as Record<string, any>;
      for (const id of usedAudioNames) {
        if (knownSoundIds.has(id) || !(id in vaultSources)) continue;
        knownSoundIds.add(id);
        vaultEntries.push({
          file: `${prefix}${id}`,
          ...vaultSources[id],
        });
      }
    }
  }
  const all = [...assetEntries, ...soundEntries, ...vaultEntries];
  const use = used
    ? filmUse(
        film,
        assetEntries.map((r) => join(film, r.file)),
      )
    : undefined;
  const warnings = [...(use?.warnings ?? [])];
  const unrowed = [
    ["no SOURCES.json row, so not listed (say where they come from)", use?.unrowed ?? []],
    ["no SOURCES.json row, and a built path may load them", use?.reached ?? []],
  ] as const;
  for (const [what, files] of unrowed) {
    const more = files.length > 10 ? ` and ${files.length - 10} more` : "";
    if (files.length) warnings.push(`${what}: ${files.slice(0, 10).join(", ")}${more}`);
  }
  const rows = use
    ? all.filter((r) => {
        if (r.file.startsWith("assets/public/")) {
          return use.loads(join(film, r.file));
        }
        if (r.file.startsWith("vault/sound/")) {
          return usedAudioNames.has(r.file.slice("vault/sound/".length));
        }
        if (r.file.startsWith("vault/mc-sound/")) {
          return usedAudioNames.has(r.file.slice("vault/mc-sound/".length));
        }
        const name = basename(r.file);
        const stem = name.replace(/\.(wav|mp3|ogg|flac|m4a|webm)$/i, "");
        return usedAudioNames.has(name) || usedAudioNames.has(stem) || mentionsPath(use.code, r.file);
      })
    : all;
  const must = rows.filter((r) => ATTRIBUTION.test(r.license ?? ""));
  const rest = rows.filter((r) => !must.includes(r));
  const maybe: any[] = use
    ? assetEntries.flatMap((r) => {
        if (rows.includes(r) || !ATTRIBUTION.test(r.license ?? "")) return [];
        const why = use.doubt(join(film, r.file), true);
        return why ? [{ ...r, why }] : [];
      })
    : [];
  return { rows, must, rest, maybe, warnings, allCount: all.length };
}

export type UnusedFilmAsset = {
  file: string;
  ledgerPath: string;
  key: string;
  title?: string;
};

export function findUnusedFilmAssets(film: string): {
  unused: UnusedFilmAsset[];
  unsure: (UnusedFilmAsset & { why: string })[];
  warnings: string[];
} {
  const use = filmUse(
    film,
    liveLedgerEntries(film, join(film, "assets/public"), "assets").map((r) => join(film, r.file)),
  );
  const usedAudioNames = collectUsedAudioNames(film);
  const unused: UnusedFilmAsset[] = [];
  const unsure: (UnusedFilmAsset & { why: string })[] = [];
  for (const [rootDir, kind] of [
    [join(film, "assets/public"), "assets"],
    [join(film, "sound"), "sound"],
  ] as const) {
    for (const ledgerPath of ledgersInDir(rootDir)) {
      const dir = dirname(ledgerPath);
      const ledger = parseJsonSafe(readFileSync(ledgerPath, "utf8")) as Record<string, any>;
      for (const [key] of Object.entries(ledger)) {
        const abs = join(dir, key);
        const relFile = relative(film, abs).replaceAll("\\", "/");
        let why: string | undefined;
        if (kind === "assets") {
          if (!existsSync(abs)) continue;
          if (use.loads(abs)) continue;
          why = use.doubt(abs, ATTRIBUTION.test(ledger[key]?.license ?? ""));
        } else {
          const stem = key.replace(/\.(wav|mp3|ogg|flac|m4a|webm)$/i, "");
          if (usedAudioNames.has(key) || usedAudioNames.has(stem) || mentionsPath(use.code, relFile)) {
            continue;
          }
        }
        const item = {
          file: relFile,
          ledgerPath,
          key,
          title: typeof ledger[key]?.title === "string" ? ledger[key].title : undefined,
        };
        if (why) unsure.push({ ...item, why });
        else unused.push(item);
      }
    }
  }
  return { unused, unsure, warnings: use.warnings };
}

function findExistingFilmAsset(
  film: string,
  source: Source,
  id: string,
  inplace: boolean,
  customDir?: string,
  customAs?: string,
) {
  const entries = liveLedgerEntries(film, join(film, "assets/public"), "assets");
  const matchesEntry = (e: any): boolean => {
    const url = typeof e.url === "string" ? e.url : "";
    if (source === "polyhaven") return url === `https://polyhaven.com/a/${id}`;
    if (source === "ambientcg") return url.includes(`id=${id}`) || url.endsWith(`/${id}`);
    if (source === "fab") return url === `${FAB}/listings/${id}`;
    if (source === "sketchfab") return url.endsWith(`/${id}`) || url.includes(id);
    if (source === "unity") return url === unityZip(id)?.url;
    if (source === "mixamo") {
      return e.id === id && Boolean(e.inplace) === inplace;
    }
    return false;
  };
  const hit = entries.find((e) => matchesEntry(e) && existsSync(join(film, e.file)));
  if (hit) return { file: String(hit.file), title: hit.title };
  if (customAs) {
    const baseFolder = customDir ?? (source === "mixamo" ? "motion/mixamo" : DIRS.model);
    for (const candidate of [
      join(film, "assets/public", baseFolder, customAs),
      join(film, "assets/public", baseFolder, `${customAs}.glb`),
      join(film, "assets/public", baseFolder, `${customAs}.fbx`),
    ]) {
      if (existsSync(candidate)) {
        return { file: relative(film, candidate).replaceAll("\\", "/") };
      }
    }
  }
  return undefined;
}

export async function packArmChannelsToPng(
  sources: { ao?: string; rough?: string; metal?: string },
  maxDataSize: number,
): Promise<{ png: Buffer; width: number; height: number }> {
  const probeSrc = sources.ao ?? sources.rough ?? sources.metal!;
  const probeMeta = await sharp(probeSrc).metadata();
  const srcW = probeMeta.width ?? 1024;
  const srcH = probeMeta.height ?? 1024;
  const scale = Math.min(1, maxDataSize / srcW, maxDataSize / srcH);
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const loadChan = async (src: string | undefined, fallback: number) => {
    if (!src) return new Uint8Array(targetW * targetH).fill(fallback);
    const { data } = await sharp(src)
      .resize(targetW, targetH, { fit: "fill" })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return new Uint8Array(data.buffer, data.byteOffset, targetW * targetH);
  };
  const [ao, rough, metal] = await Promise.all([
    loadChan(sources.ao, 255),
    loadChan(sources.rough, 255),
    loadChan(sources.metal, 0),
  ]);
  const rgb = new Uint8Array(targetW * targetH * 3);
  for (let i = 0; i < targetW * targetH; i++) {
    rgb[i * 3] = ao[i]!;
    rgb[i * 3 + 1] = rough[i]!;
    rgb[i * 3 + 2] = metal[i]!;
  }
  const png = await sharp(rgb, { raw: { width: targetW, height: targetH, channels: 3 } })
    .png()
    .toBuffer();
  return { png, width: targetW, height: targetH };
}

export type GetAssetOptions = {
  film: string;
  res?: string;
  as?: string;
  dir?: string;
  slim?: boolean;
  allowShareAlike?: boolean;
  inPlace?: boolean;
  skipExisting?: boolean;
  quiet?: boolean;
};

export async function getAsset(
  targetId: string | undefined,
  opts: GetAssetOptions,
): Promise<GetReport & { skipped?: boolean }> {
  const { source, id } = parseId(targetId);
  const shelvedEntry = existsSync(EXTERNAL) ? readShelf()[targetId!] : undefined;
  const shelved = shelvedEntry?.res;
  const want = defaultRes(targetId!, opts.res, shelved);
  if (!RESOLUTIONS.includes(want)) usageFail(`--res takes ${RESOLUTIONS.join(", ")}, got ${want}`);
  if ((source === "sketchfab" || source === "mixamo" || source === "unity") && opts.res)
    usageFail(`--res is not for ${source}: it offers one file`);
  if (source !== "mixamo" && opts.inPlace) usageFail("--in-place is for Mixamo clips only");
  if (opts.slim && (source === "ambientcg" || source === "mixamo"))
    usageFail(`--slim is for models, and ${source} has none`);
  let ignoreMixamoAs = false;
  if (source === "mixamo" && opts.as) {
    ignoreMixamoAs = true;
    if (!opts.quiet) {
      console.error(
        `--as "${opts.as}" ignored for Mixamo: the file name carries the clip id and its version`,
      );
    }
  }
  const { film } = opts;
  const existing = opts.skipExisting
    ? findExistingFilmAsset(
        film,
        source,
        id,
        Boolean(opts.inPlace),
        opts.dir,
        ignoreMixamoAs ? undefined : opts.as,
      )
    : undefined;
  if (existing) {
    return {
      id: targetId!,
      type: "model",
      license: "",
      skipped: true,
      downloaded: false,
      files: [existing.file],
      loadPath: existing.file.replace(/^assets\/public\//, ""),
      notes: ["already in film (--skip-existing)"],
      next: "",
    };
  }
  const pathOpts = { dir: opts.dir, as: opts.as, allowShareAlike: opts.allowShareAlike };
  const {
    fromShelf,
    prefetched,
    ...report
  }: GetReport & { fromShelf?: boolean; prefetched?: unknown } =
    source === "polyhaven"
      ? await getPolyHaven(
          id,
          film,
          want,
          defaultRes(targetId!, opts.res, shelved, "hdri"),
          shelvedEntry,
          pathOpts,
        )
      : source === "ambientcg"
        ? await getAmbientCg(id, film, want, shelvedEntry, pathOpts)
        : source === "fab"
          ? await getFab(id, film, want, shelvedEntry, pathOpts)
          : source === "unity"
            ? await getUnity(id, film, pathOpts)
            : source === "mixamo"
            ? await getMixamo(id, film, Boolean(opts.inPlace), ignoreMixamoAs, pathOpts)
            : await getSketchfab(id, film, shelvedEntry, pathOpts);
  const shareAlike = SHARE_ALIKE.test(report.license);
  const main = join(film, "assets/public", report.loadPath);
  const ledger = report.type === "model" ? ledgerEntryOf(film, report.loadPath) : undefined;
  const used = report.type === "model" ? await extensionsUsed(main) : [];
  if (opts.slim && report.type !== "model")
    report.notes.push(`--slim is for models: this ${report.type} is left as it came`);
  else if (opts.slim) {
    const assetFolder = ledger ? join(ledger.dir, ledger.key) : dirname(main);
    const ueImages: string[] = [];
    if (main.endsWith("_nonUE.gltf")) {
      const ueSibling = join(assetFolder, basename(main).replace(/_nonUE\.gltf$/, ".gltf"));
      if (resolve(ueSibling) !== resolve(main) && existsSync(ueSibling)) {
        const rootPrefix = `${resolve(assetFolder)}${sep}`;
        ueImages.push(...gltfImagePaths(ueSibling).filter((p) => p.startsWith(rootPrefix)));
        rmSync(ueSibling, { force: true });
      }
    }
    const slim = await slimModel(main, main.endsWith(".gltf") ? assetFolder : dirname(main));
    if (ueImages.length) {
      const kept = new Set(
        readdirSync(assetFolder, { recursive: true, encoding: "utf8" })
          .filter((f) => f.endsWith(".gltf"))
          .flatMap((f) => gltfImagePaths(join(assetFolder, f))),
      );
      for (const img of ueImages) if (!kept.has(img)) rmSync(img, { force: true });
    }
    if (main.endsWith(".gltf") && existsSync(assetFolder)) {
      const finalCount = readdirSync(assetFolder, {
        recursive: true,
        withFileTypes: true,
      }).filter((entry) => entry.isFile()).length;
      report.files = report.files.map((entry) =>
        entry.replace(/ \(\d+ files\)$/, ` (${finalCount} files)`),
      );
    }
    if (ledger) {
      dropLedgerChange(ledger.dir, ledger.key, SLIMMED);
      noteLedgerChange(ledger.dir, ledger.key, slimChange(slim.facesAfter));
    }
    report.notes.push(
      `slimmed: ${slim.facesBefore} to ${slim.facesAfter} triangles${main.endsWith(".glb") ? `, ${(slim.bytesBefore / 1e6).toFixed(1)} to ${(slim.bytesAfter / 1e6).toFixed(1)} MB` : ""}; the shelf keeps the original`,
    );
  } else if (ledger && !used.includes("EXT_meshopt_compression"))
    dropLedgerChange(ledger.dir, ledger.key, SLIMMED);
  if (used.includes(UNLIT)) report.notes.push(UNLIT_NOTE);
  const got = report.res ?? want;
  const restoreItem = () =>
    remember(listItem(report.id, source === "sketchfab" ? undefined : got, report.license));
  if (source === "unity") return report;
  if (source !== "mixamo" && !existsSync(EXTERNAL)) restoreItem();
  else if (!fromShelf && source !== "mixamo" && source !== "fab" && !belowShelf(report.id, got))
    await stockShelfItem(source, id, got, shareAlike, prefetched)
      .then(saveShelfEntry)
      .catch((e: Error) => {
        if (!opts.quiet) {
          console.error(
            `got it, but not catalogued on the shelf: ${e.message || e.name || "unknown error"}`,
          );
        }
        restoreItem();
      });
  return report;
}

const [command, ...rest] = words;
const target = command === "search" ? rest.join(" ") : rest[0];
const filmDir = () => needFilm(resolve(values.film ?? process.cwd()), { warnProtected: false });
const resolveAssetFile = (file: string) => {
  if (isAbsolute(file)) return resolve(file);
  const roots = values.film
    ? [values.film, join(values.film, "assets/public")]
    : [".", "assets/public"];
  return roots.map((root) => resolve(root, file)).find(existsSync) ?? resolve(roots[0]!, file);
};

let failure: string | undefined;
let failureCode = 1;
let keepBrowser = false;
if (import.meta.main) {
try {
  if (values.type !== undefined && values.kind !== undefined)
    usageFail("pass --type or --kind, not both");
  const requestedType = values.type ?? values.kind;
  if (command === "credits" && rest.length) usageFail(`credits takes no words, got ${rest.join(" ")}`);
  if ((command === "unused" || command === "prune") && rest.length)
    usageFail(`${command} takes no words, got ${rest.join(" ")}`);
  if (command === "stock" && rest.length > 1)
    usageFail(`stock takes one list file, got ${rest.join(" ")}`);
  if (command === "info" && rest.length > 1)
    usageFail(`info takes one id, got ${rest.join(" ")}`);
  if (command === "get" && rest.length > 1 && values.as)
    usageFail("--as names one asset: get those ids one at a time");
  if (command === "search") {
    if (!target) usageFail(`search what? bun run real-asset search "oil barrel" --type model`);
    let resolvedSearch: ReturnType<typeof resolveSearchOptions>;
    try {
      resolvedSearch = resolveSearchOptions({ source: values.source, type: requestedType });
    } catch (err) {
      usageFail(err instanceof Error ? err.message : String(err));
    }
    const { source, type } = resolvedSearch!;
    const limitRaw = values.n ?? values.limit;
    const n =
      limitRaw === undefined
        ? 8
        : usageNumberArg(values.n !== undefined ? "-n" : "--limit", limitRaw, {
            min: 1,
            max: 100,
            int: true,
          });
    if (source === "sketchfab" && !hasSketchfabToken()) usageFail(MISSING_TOKEN);
    const withSketchfab = (source === "all" || source === "sketchfab") && type === "model";
    const withFab = (source === "all" || source === "fab") && type !== "hdri";
    if (withSketchfab && !hasSketchfabToken())
      console.error(`Sketchfab left out: ${MISSING_TOKEN}`);
    const withAmbientCg = (source === "all" || source === "ambientcg") && type === "texture";
    const withUnity =
      (source === "all" || source === "unity") && (!requestedType || requestedType === "texture");
    const rows = [
      ...(source === "all" || source === "polyhaven"
        ? await searchPolyHaven(target, type as AssetType, n).catch((e: Error) =>
            source === "polyhaven"
              ? fail(e.message)
              : (console.error(`Poly Haven left out: ${e.message}`), []),
          )
        : []),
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
              : (console.error(`Sketchfab left out: ${e.message}`), []),
          )
        : []),
      ...(withFab
        ? await searchFab(target, type as "model" | "texture", n).catch((e: Error) =>
            source === "fab" ? fail(e.message) : (console.error(`Fab left out: ${e.message}`), []),
          )
        : []),
      ...(withUnity ? searchUnity(target, n) : []),
      ...(source === "mixamo"
        ? (await onMixamo(mixamoTab, (tab) => searchMixamo(tab, target, n))).map((r) => ({
            id: `mixamo:${r.id}`,
            name:
              r.description && r.description !== r.name ? `${r.name} (${r.description})` : r.name,
            license: MIXAMO_LICENSE,
            author: "Mixamo",
            kind: r.inplace ? "motion, in-place version on offer" : "motion",
            thumb: r.thumb,
          }))
        : []),
    ];
    const seen = values.look
      ? await look(
          rows,
          async (r) =>
            r.thumb && savePicture(r.thumb, join(tmpdir(), "real-asset-look", "search"), r.id),
        )
      : undefined;
    if (json) console.log(JSON.stringify(seen ? { rows, sheets: seen.sheets } : rows, null, 2));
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
            "likes" in r && r.likes !== undefined && `${r.likes} likes`,
            "downloads" in r && r.downloads !== undefined && `${r.downloads} downloads`,
            "rating" in r && r.rating && `rated ${r.rating}`,
          ]
            .filter(Boolean)
            .join(" | "),
        );
      const unity = rows.filter((r) => r.id.startsWith("unity:")).length;
      console.log(
        source === "mixamo"
          ? "next: bun run real-asset get <id> (add --in-place for a clip that stays on the spot)"
          : unity === rows.length
            ? "next: bun run real-asset get <id>"
            : `next: bun run real-asset info <id>, then bun run real-asset get <id>${unity ? " (a unity: id has no info: get it straight)" : ""}`,
      );
      if (seen) console.log(lookNote(seen));
      else if (rows.some((r) => r.thumb)) console.log(lookHint());
    }
  } else if (command === "info") {
    let gettable = true;
    let nextFlags = "";
    const { source, id } = parseId(target);
    if (source === "unity")
      usageFail(`info is not for unity: bun run real-asset get unity:<effect> names the grid; effects: ${UNITY_EFFECTS.join(", ")}`);
    if (source === "polyhaven") {
      const [a, files] = await Promise.all([phInfo(id), phJson("files", id)]);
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
        type: `texture (${acgKinds(a).join(", ")})`,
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
    } else if (source === "fab") {
      const [listing, files] = await Promise.all([fabListing(id), fabGltfFiles(id)]);
      gettable = isMegascan(listing) && Boolean(freeOffer(listing));
      const info = {
        id: target,
        name: listing.title,
        type: listing.listingType,
        license: isMegascan(listing)
          ? FAB_LICENSE
          : `${listing.licenses?.map((l) => l.slug).join(", ")} (not a Megascan: get refuses it)`,
        free: Boolean(freeOffer(listing)),
        author: listing.user?.sellerName,
        resolutions: RESOLUTIONS.flatMap((res) => {
          try {
            const f = fabFile(files, res);
            return f.res === res ? [`${res} (${(f.size / 1e6).toFixed(0)} MB zip)`] : [];
          } catch {
            return [];
          }
        }),
        url: `${FAB}/listings/${id}`,
      };
      console.log(
        json
          ? JSON.stringify(info, null, 2)
          : Object.entries(info)
              .filter(([, v]) => v !== undefined)
              .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
              .join("\n"),
      );
    } else if (source === "mixamo") {
      const hits = Object.entries<any>(readLedger(MIXAMO_DIR))
        .filter(([, e]) => e.id === id)
        .sort(([, a], [, b]) => Number(Boolean(a.inplace)) - Number(Boolean(b.inplace)));
      if (!hits.length)
        usageFail(
          `Mixamo clip ${target} is not in the vault: bun run real-asset search <words> --source mixamo lists name and in-place`,
        );
      const facts = readFacts();
      const variants = hits.map(([file, e]) => ({
        command: e.inplace ? `${target} --in-place` : target!,
        file,
        inplace: Boolean(e.inplace),
        ...(facts[file] ? { clip: factsLine(facts[file]), facts: facts[file] } : {}),
      }));
      const first = hits[0]![1];
      const info = {
        id: target,
        name: first.title,
        type: "motion",
        license: first.license ?? MIXAMO_LICENSE,
        author: first.author ?? "Mixamo",
        url: first.url,
        variants,
      };
      if (json) console.log(JSON.stringify(info, null, 2));
      else {
        console.log(
          [
            `id: ${info.id}`,
            `name: ${info.name}`,
            `type: ${info.type}`,
            `license: ${info.license}`,
            `author: ${info.author}`,
            info.url ? `url: ${info.url}` : "",
            "variants:",
            ...variants.map((v) => `  ${v.command}${v.clip ? ` | ${v.clip}` : ""} (${v.file})`),
          ]
            .filter(Boolean)
            .join("\n"),
        );
      }
      gettable = false;
      if (!json) console.log(`next: bun run real-asset get ${variants[0]!.command}`);
    } else {
      const shelved =
        !hasSketchfabToken() && existsSync(EXTERNAL) ? readShelf()[target!] : undefined;
      if (shelved) {
        const shareAlike = SHARE_ALIKE.test(shelved.license);
        if (shareAlike) nextFlags = " --allow-share-alike";
        const info = {
          id: target,
          name: shelved.name,
          type: shelved.type,
          license: shelved.license,
          allowed: true,
          ...(shareAlike ? { shareAlike: true, note: SHARE_ALIKE_INFO_NOTE } : {}),
          author: shelved.author,
          categories: shelved.categories.length ? shelved.categories : undefined,
          tags: shelved.tags.length ? shelved.tags : undefined,
          size: shelved.size,
          polycount: shelved.polycount,
          MB: shelved.MB,
          url: shelved.url,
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
        const allowed = SF_LICENSES.includes(m.license?.slug);
        const shareAlike =
          allowed &&
          (m.license?.slug === "by-sa" ||
            SHARE_ALIKE.test(m.license?.fullName ?? m.license?.label ?? ""));
        if (shareAlike) nextFlags = " --allow-share-alike";
        gettable = allowed;
        const info = {
          id: target,
          name: m.name,
          type: "model",
          license: m.license?.label,
          allowed,
          ...(shareAlike ? { shareAlike: true, note: SHARE_ALIKE_INFO_NOTE } : {}),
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
    }
    if (!json && gettable) console.log(`next: bun run real-asset get ${target}${nextFlags}`);
  } else if (command === "get") {
    const film = filmDir();
    const ids = rest.length > 1 ? rest : [target];
    const reports: (GetReport & { skipped?: boolean })[] = [];
    const failed: { id: string; error: unknown }[] = [];
    let blocked: BrowserBlocked | undefined;
    let tried = 0;
    for (const assetId of ids) {
      tried++;
      try {
        const result = await getAsset(assetId, {
          film,
          res: values.res,
          as: values.as,
          dir: values.dir,
          slim: values.slim,
          allowShareAlike: values["allow-share-alike"],
          inPlace: values["in-place"],
          skipExisting: values["skip-existing"],
          quiet: false,
        });
        reports.push(result);
        if (json) continue;
        if (result.skipped) console.log(`already in film, skipped: ${result.files[0]}`);
        else {
          for (const f of result.files)
            console.log(`${result.downloaded ? "wrote" : "already on disk:"} ${f}`);
          for (const note of result.notes) console.log(note);
        }
      } catch (error) {
        if (ids.length === 1) throw error;
        failed.push({ id: assetId!, error });
        if (error instanceof BrowserBlocked) {
          blocked = error;
          break;
        }
      }
    }
    if (json) console.log(JSON.stringify(ids.length === 1 ? reports[0] : reports, null, 2));
    else {
      const recipes = new Map<string, (GetReport & { skipped?: boolean })[]>();
      for (const report of reports) {
        if (report.skipped) continue;
        const recipe = report.next.replaceAll(`"${report.loadPath}"`, "");
        recipes.set(recipe, [...(recipes.get(recipe) ?? []), report]);
      }
      for (const [first, ...rest] of recipes.values()) {
        console.log(ids.length === 1 ? `next: ${first!.next}` : `next (${first!.id}): ${first!.next}`);
        if (rest.length)
          console.log(`  the same for ${rest.map((r) => `"${r.loadPath}" (${r.id})`).join(", ")}`);
      }
    }
    if (failed.length) {
      const untried = ids.slice(tried);
      const why = [
        `${failed.length} of ${ids.length} failed:`,
        ...failed.map((f) => `${f.id}: ${f.error instanceof Error ? f.error.message : f.error}`),
        ...(untried.length ? [`not tried: ${untried.join(" ")}`] : []),
      ].join("\n");
      if (blocked) throw new BrowserBlocked(why, blocked.keepOpen);
      fail(why);
    }
  } else if (command === "pack") {
    const sub = rest[0];
    if (sub === "list") {
      if (rest.length > 1) usageFail(`pack list takes no extra arguments, got ${rest.slice(1).join(" ")}`);
      const listing = listPacks();
      if (json) {
        console.log(JSON.stringify(listing, null, 2));
      } else {
        console.log(`packs (${listing.packsRoot}${listing.usingFallback ? " [fallback]" : ""}):`);
        for (const p of listing.packs) {
          const total = p.counts.assets + p.counts.cast + p.counts.local;
          const inc = p.includes.length ? ` includes=[${p.includes.join(", ")}]` : "";
          const status = p.shelfReady.ready
            ? "ready"
            : `assets ${p.shelfReady.assetsReady}/${p.shelfReady.assetsTotal}, cast ${p.shelfReady.castReady}/${p.shelfReady.castTotal}, local ${p.shelfReady.localReady}/${p.shelfReady.localTotal}`;
          console.log(
            `  ${p.name.padEnd(20)} ${String(total).padStart(2)} items (${p.counts.assets} api, ${p.counts.cast} cast, ${p.counts.local} local) | ${status}${inc}`,
          );
        }
      }
    } else if (sub === "export") {
      const packName = rest[1];
      if (!packName || rest.length > 2) usageFail("pack export takes <pack> --from <filmDir>");
      const fromArg = values.from;
      if (!fromArg) usageFail("pack export requires --from <filmDir>");
      const report = exportPack(packName, fromArg);
      if (json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(
          `exported ${report.pack} from ${report.from} -> ${report.packsRoot} (${report.exported.length} files${report.skippedOptional.length ? `, ${report.skippedOptional.length} optional skipped` : ""})`,
        );
      }
    } else if (sub === "install") {
      const packName = rest[1];
      if (!packName || rest.length > 2) usageFail("pack install takes <pack> [--part <id>] [--area <names>] [--film <dir>] [--skip-fab]");
      const getAssetForPack: GetAssetFn = async (id, opts) =>
        getAsset(id, { ...opts, quiet: true });
      const report = await installPack(
        packName,
        { film: values.film, skipFab: Boolean(values["skip-fab"]), part: values.part, areas: values.area?.split(",") },
        { getAsset: getAssetForPack },
      );
      if (json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(
          `installed ${report.pack} -> ${report.film}/assets/public (${report.installedAssets.length} api, ${report.installedCast.length} cast, ${report.installedLocal.length} local; ${report.verifiedFiles} required verified${report.skipped.length ? `, ${report.skipped.length} skipped` : ""})`,
        );
        for (const s of report.skipped) {
          console.log(`  skipped ${s.item}: ${s.reason}`);
        }
        console.log("next: bun run real-asset credits --used");
      }
    } else {
      usageFail("pack takes list, export <pack> --from <filmDir>, or install <pack> [--part <id>] [--area <names>] [--film <dir>] [--skip-fab]");
    }
  } else if (command === "stock") {
    if (!target) usageFail("stock what? bun run real-asset stock <list.json>");
    const items = stockItems(target);
    if (items.some((i) => "url" in i || !i.id.startsWith("mixamo:")) && !existsSync(EXTERNAL)) {
      const drive = /^([A-Za-z]:)/.exec(EXTERNAL);
      if (drive && !existsSync(`${drive[1]}\\`) && !existsSync(`${drive[1]}/`)) {
        usageFail(
          `${EXTERNAL} is not available: drive ${drive[1]} does not exist. Set MC_VAULT_EXTERNAL in .env.local (or vault.json "externalRoot") to a folder on a drive with room`,
        );
      }
      try {
        mkdirSync(EXTERNAL, { recursive: true });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        usageFail(
          `could not create ${EXTERNAL} (${why}): set MC_VAULT_EXTERNAL in .env.local (or vault.json "externalRoot") to a writable folder with room`,
        );
      }
    }
    const noToken = hasSketchfabToken()
      ? []
      : items.filter((i) => "id" in i && i.id.startsWith("sketchfab:"));
    if (noToken.length)
      console.error(`${noToken.length} Sketchfab items left out: ${MISSING_TOKEN}`);
    const failed = noToken.map((i) => ({
      id: "id" in i ? i.id : i.to,
      why: "no SKETCHFAB_API_TOKEN",
    }));
    let done = 0;
    for (const item of items.filter((i) => !noToken.includes(i))) {
      const label = "url" in item ? item.to : item.id;
      try {
        let shown: string;
        if ("url" in item) {
          if (!item.to || item.to.split("/").some((part) => !SAFE_NAME.test(part)))
            throw new Error(`"to" must be a path of plain names under the shelf, got ${item.to}`);
          await shelve(item.url, item.to, item.size);
          shown = item.to;
        } else {
          const { source, id } = parseId(item.id);
          if (source === "unity")
            fail(`${item.id}: the Unity zips are stocked by url, see scripts/real-asset/stock/files.json`);
          if (item.res !== undefined && !RESOLUTIONS.includes(item.res))
            fail(`${item.id}: res takes ${RESOLUTIONS.join(", ")}`);
          if (source === "mixamo") {
            const { file } = await stockMixamo(id, item.inplace);
            shown = `${item.id} -> ${relative(ROOT, join(MIXAMO_DIR, file)).replaceAll("\\", "/")}`;
          } else {
            const entry = await stockShelfItem(source, id, item.res, item.shareAlike);
            saveShelfEntry(entry);
            shown = `${entry.id} ${entry.MB} MB`;
          }
        }
        done++;
        if (!json) console.log(`[${done + failed.length}/${items.length}] ${shown}`);
      } catch (e) {
        if (e instanceof BrowserBlocked) throw e;
        const why = e instanceof Error ? e.message : String(e);
        failed.push({ id: label, why });
        if (!json)
          console.error(
            `[${done + failed.length}/${items.length}] ${label} skipped: ${failed.at(-1)!.why}`,
          );
      }
    }
    const shelf = readShelf();
    const MB = Object.values(shelf).reduce((sum, e) => sum + e.MB, 0);
    if (json) console.log(JSON.stringify({ shelved: done, failed, shelf: SHELF, MB }, null, 2));
    else
      console.log(
        `shelf ${SHELF}: ${Object.keys(shelf).length} assets, ${MB.toFixed(0)} MB${failed.length ? `; ${failed.length} skipped, rerun to retry` : ""}`,
      );
    if (failed.length) process.exitCode = 1;
  } else if (command === "shelf") {
    const rawQuery = rest.join(" ").trim();
    const kind = requestedType;
    if (kind && !["model", "hdri", "texture", "motion"].includes(kind))
      usageFail(`shelf --type takes model, hdri, texture or motion, got ${kind}`);
    const from = values.source;
    if (from && !(SHELF_SOURCES as readonly string[]).includes(from))
      usageFail(`shelf --source takes ${SHELF_SOURCES.join(", ")}, got ${from}`);
    const limitRaw = values.n ?? values.limit;
    const most =
      limitRaw === undefined
        ? 30
        : usageNumberArg(values.n !== undefined ? "-n" : "--limit", limitRaw, {
            min: 1,
            max: 10000,
            int: true,
          });
    const clips = clipEntries(
      readLedger(MIXAMO_DIR),
      readFacts(),
      (file) =>
        +((statSync(join(MIXAMO_DIR, file), { throwIfNoEntry: false })?.size ?? 0) / 1e6).toFixed(
          1,
        ),
    );
    const flipbooks = unityEntries().filter((e) => existsSync(join(SHELF, e.files[0]!)));
    const everything = [...Object.values(readShelf()), ...clips, ...flipbooks];
    const meaning = queryWords(rawQuery).length
      ? await meaningScores(everything, rawQuery)
      : undefined;
    const at = everything.flatMap((e, i) =>
      (!kind || e.type === kind) && (!from || e.id.startsWith(`${from}:`)) ? [i] : [],
    );
    const ranked = rankShelf(
      at.map((i) => everything[i]!),
      rawQuery,
      meaning && {
        scores: Float32Array.from(at, (i) => meaning[i]!),
        floor: MODELS[MEANING_MODEL].floor,
      },
    ).map(({ index, match }) => ({ ...everything[at[index]!]!, match }));
    const rows = ranked.slice(0, most);
    const worded = ranked.some((e) => e.match === "words");
    const more = ranked.length - rows.length;
    const seen = values.look ? await look(rows, shelfPicture) : undefined;
    if (json) console.log(JSON.stringify(seen ? { rows, sheets: seen.sheets } : rows, null, 2));
    else if (!rows.length)
      console.log(
        rawQuery || kind || from
          ? `nothing on the shelf for ${[rawQuery, from && `--source ${from}`, kind && `--type ${kind}`].filter(Boolean).join(" ")}: bun run real-asset search <words> looks online`
          : "the shelf is empty: bun run real-asset stock <list.json> fills it",
      );
    else {
      for (const e of rows)
        console.log(
          [
            e.inplace
              ? `${e.id} --in-place`
              : e.id.startsWith("sketchfab:") && SHARE_ALIKE.test(e.license)
                ? `${e.id} --allow-share-alike`
                : e.id,
            e.name,
            e.type,
            e.categories.join("/"),
            e.res,
            e.size,
            e.polycount && `${e.polycount} polys`,
            sunTag(e.sun),
            factsLine(e.facts),
            `${e.MB} MB`,
            e.match === "meaning" && "close in meaning, no query word",
          ]
            .filter(Boolean)
            .join(" | "),
        );
      if (more)
        console.log(
          `${more} more ranked lower: -n ${ranked.length} shows all, or add words or --type`,
        );
      if (!worded)
        console.log(
          `no shelf entry has the words "${rawQuery}"; the rows above only come close in meaning: check them with --look, or bun run real-asset search ${rawQuery} looks online`,
        );
      console.log(
        "next: bun run real-asset get <first column> copies it into the film from the shelf",
      );
      if (seen) console.log(lookNote(seen));
      else console.log(lookHint());
    }
  } else if (command === "credits") {
    const film = filmDir();
    const { rows, must, rest: restRows, maybe, warnings, allCount } = collectUsedCredits(film, {
      used: Boolean(values.used),
    });
    for (const w of warnings) console.error(`warn: ${w}`);
    if (json)
      console.log(
        JSON.stringify(
          [
            ...rows.map((r) => ({ ...r, mustCredit: must.includes(r) })),
            ...maybe.map((r) => ({ ...r, mustCredit: true })),
          ],
          null,
          2,
        ),
      );
    else if (!rows.length && !maybe.length)
      console.log(
        allCount
          ? "the film's code names none of the assets in SOURCES.json"
          : "no SOURCES.json under assets/public or sound/ yet",
      );
    else {
      if (must.length)
        console.log(
          `must be credited in the video description (${must.length}, the licence demands attribution):`,
        );
      for (const line of new Set(must.map(creditLine))) console.log(line);
      if (restRows.length)
        console.log(
          `no attribution clause recorded (${restRows.length}; CC0 asks for none, a credit is a courtesy; read the licence named on each of the others):`,
        );
      for (const line of new Set(restRows.map(creditLine))) console.log(line);
      for (const why of new Set(maybe.map((r) => r.why))) {
        const lines = new Set(maybe.filter((r) => r.why === why).map(creditLine));
        console.log(`may be used: ${why}, check (${lines.size}, the licence demands attribution):`);
        for (const line of lines) console.log(line);
      }
    }
  } else if (command === "unused" || command === "prune") {
    const film = filmDir();
    const dryRun = command === "unused" || Boolean(values["dry-run"] || values.dry);
    const { unused, unsure, warnings } = findUnusedFilmAssets(film);
    for (const w of warnings) console.error(`warn: ${w}`);
    const refused = !dryRun && !values.force && warnings.length > 0 && unused.length > 0;
    const removed: string[] = [];
    if (!dryRun && !refused && unused.length) {
      const byLedger = new Map<string, string[]>();
      for (const item of unused) {
        rmSync(join(film, item.file), { recursive: true, force: true });
        removed.push(item.file);
        const keys = byLedger.get(item.ledgerPath) ?? [];
        keys.push(item.key);
        byLedger.set(item.ledgerPath, keys);
      }
      for (const [ledgerPath, keys] of byLedger) {
        const ledger = parseJsonSafe(readFileSync(ledgerPath, "utf8")) as Record<string, any>;
        for (const k of keys) delete ledger[k];
        writeAtomic(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
      }
    }
    const report = {
      dryRun,
      refused,
      unused: unused.map((u) => ({ file: u.file, title: u.title })),
      unsure: unsure.map((u) => ({ file: u.file, title: u.title, why: u.why })),
      removed,
      warnings,
    };
    if (!json && unsure.length) {
      console.log(
        `cannot tell (${unsure.length}; they may be needed, so prune never deletes them: check by hand, --json gives the titles):`,
      );
      for (const why of new Set(unsure.map((u) => u.why))) {
        const files = unsure.filter((u) => u.why === why).map((u) => u.file.replace("assets/public/", ""));
        console.log(`  ${why} (${files.length}): ${files.join(", ")}`);
      }
    }
    if (json) console.log(JSON.stringify(report, null, 2));
    else if (!unused.length) console.log("no unused ledger assets found");
    else if (dryRun || refused) {
      const next = refused
        ? "all kept"
        : `check them against the code, then delete them with prune${warnings.length ? " --force" : ""}`;
      console.log(`unused assets (${unused.length}; ${next}):`);
      for (const u of unused) console.log(`  ${u.file}${u.title ? ` (${u.title})` : ""}`);
    } else {
      console.log(`pruned ${removed.length} unused assets:`);
      for (const f of removed) console.log(`  ${f}`);
    }
    if (refused) usageFail("nothing deleted: check the list against the code, then pass --force");
  } else if (command === "facts") {
    if (rest.length) usageFail(`facts takes no words, got ${rest.join(" ")}`);
    const facts = readFacts();
    const todo = Object.keys(readLedger(MIXAMO_DIR)).filter(
      (f) => values.again || facts[f]?.rise === undefined,
    );
    const failed: string[] = [];
    let clipsMeasured = 0;
    todo.forEach((file, i) => {
      try {
        facts[file] = measureClip(file);
        clipsMeasured++;
      } catch (e) {
        failed.push(`${file}: ${e instanceof Error ? e.message : e}`);
      }
      if ((i + 1) % 100 === 0) {
        saveFacts(facts);
        if (!json) console.log(`[${i + 1}/${todo.length}] measured`);
      }
    });
    saveFacts(facts);
    const shelf = existsSync(EXTERNAL) ? readShelf() : {};
    const skies = Object.values(shelf).filter((e) => e.type === "hdri" && (values.again || !e.sun));
    let skiesMeasured = 0;
    skies.forEach((e, i) => {
      try {
        e.sun = sunOf(join(SHELF, e.files[0]!));
        skiesMeasured++;
      } catch (err) {
        failed.push(`${e.id}: ${err instanceof Error ? err.message : err}`);
      }
      if ((i + 1) % 20 === 0 || i === skies.length - 1) {
        writeShelf(shelf);
        if (!json) console.log(`[${i + 1}/${skies.length}] skies measured`);
      }
    });
    const fabTextures = Object.values(shelf).filter(
      (e) => e.id.startsWith("fab:") && e.type === "texture",
    );
    let fabUpdated = 0;
    for (const e of fabTextures) {
      try {
        const uid = e.id.slice("fab:".length);
        const prefix = `fab/${uid}/`;
        const metaRel = e.files.find((f) => {
          const rel = f.startsWith(prefix) ? f.slice(prefix.length) : f;
          return !rel.includes("/") && rel.endsWith(".json");
        });
        const metaPath = metaRel ? join(SHELF, metaRel) : undefined;
        const meta =
          metaPath && existsSync(metaPath) ? parseJsonSafe(readFileSync(metaPath, "utf8")) : undefined;
        const { kind, size } = fabBackfillMeta(e.files, meta);
        let changed = false;
        if (size && (values.again || !e.size || e.size !== size)) {
          e.size = size;
          changed = true;
        }
        const lower = new Set(e.categories.map((c) => c.toLowerCase()));
        if (
          kind === "decal"
            ? !lower.has("decal")
            : !lower.has("decal") && !lower.has("material") && !lower.has("atlas")
        ) {
          e.categories = [...e.categories, kind];
          changed = true;
        }
        if (changed) fabUpdated++;
      } catch (err) {
        failed.push(`${e.id}: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (fabUpdated) writeShelf(shelf);
    const measured = clipsMeasured + skiesMeasured + fabUpdated;
    if (json) console.log(JSON.stringify({ measured, failed }, null, 2));
    else {
      for (const f of failed) console.error(`not measured: ${f}`);
      console.log(
        `${Object.keys(facts).length} clips measured in ${relative(ROOT, MIXAMO_FACTS).replaceAll("\\", "/")}${todo.length ? `, ${todo.length} this run` : ", nothing new"}; ${skies.length ? `${skies.length} shelf HDRIs measured` : "every shelf HDRI already measured"}${fabUpdated ? `; ${fabUpdated} Fab textures updated` : ""}`,
      );
    }
    if (failed.length) process.exitCode = 1;
  } else if (command === "sun") {
    if (!target || rest.length > 1)
      usageFail(
        "sun takes one .hdr file or shelf id: bun run real-asset sun assets/public/hdri/<file>.hdr",
      );
    const isShelfId = SHELF_ID.test(target);
    const shelved = isShelfId && existsSync(EXTERNAL) ? readShelf()[target] : undefined;
    if (isShelfId && shelved?.type !== "hdri")
      usageFail(
        `${target} is not an HDRI on the shelf: bun run real-asset shelf --type hdri lists them`,
      );
    const path = shelved ? join(SHELF, shelved.files[0]!) : resolveAssetFile(target);
    if (!existsSync(path)) usageFail(`no ${path}`);
    const sun = sunOf(path);
    const pureSky = shelved
      ? pureSkyOf(target.split(":")[1]!, shelved.categories)
      : pureSkyOf(basename(path).replace(/_\d+k\.hdr$/, ""));
    const keyId = filmKeyId(resolve(values.film ?? process.cwd()));
    console.log(
      json
        ? JSON.stringify({ ...sun, pureSky }, null, 2)
        : [sunLine(sun, keyId), pureSky].filter(Boolean).join("\n"),
    );
  } else if (command === "parts") {
    if (!target || rest.length > 1)
      usageFail(
        "parts takes one .glb, .gltf or .fbx file: bun run real-asset parts assets/public/models/<dir>/<file>.glb",
      );
    const path = resolveAssetFile(target);
    if (!existsSync(path)) usageFail(`no ${path}`);
    if (!/\.(glb|gltf|fbx)$/i.test(path))
      usageFail(`${basename(path)} is not a .glb, .gltf or .fbx file`);
    const model = await modelParts(path);
    console.log(
      json ? JSON.stringify(model, null, 2) : partsText(model, values.all ? Infinity : 80),
    );
  } else if (command === "check") {
    if (!target || rest.length > 1)
      usageFail(
        "check takes one .glb, .gltf, .fbx file, surface folder (or shelved model id): bun run real-asset check assets/public/models/<dir>/<file>.glb",
      );
    const isShelfId = SHELF_ID.test(target);
    const shelved = isShelfId && existsSync(EXTERNAL) ? readShelf()[target] : undefined;
    if (isShelfId && shelved?.type !== "model")
      usageFail(
        `${target} is not a model on the shelf: bun run real-asset shelf --type model lists them`,
      );
    let path: string;
    if (shelved) {
      const pick = target.startsWith("fab:")
        ? fabLoadPath(shelved.files)
        : shelved.files.find((f) => /\.(glb|gltf|fbx)$/i.test(f));
      if (!pick) usageFail(`${target} has no .glb, .gltf or .fbx file on the shelf`);
      path = join(SHELF, pick!);
    } else {
      path = resolveAssetFile(target!);
    }
    if (!existsSync(path)) usageFail(`no ${path}`);
    const isSurfaceDir =
      statSync(path).isDirectory() || basename(path).toLowerCase() === "surface.json";
    if (!isSurfaceDir && !/\.(glb|gltf|fbx)$/i.test(path))
      usageFail(`${basename(path)} is not a .glb, .gltf, .fbx file or surface texture folder`);
    const report = isSurfaceDir
      ? await inspectSurfaceDir(statSync(path).isDirectory() ? path : dirname(path))
      : await checkModel(path, {
          render: !values["no-render"],
          out: values.out,
          label: shelved?.name,
        });
    console.log(json ? JSON.stringify(report, null, 2) : checkText(report));
    if (!report.ok) process.exitCode = 1;
  } else if (command === "pack-surface" || (command === "compress" && target && existsSync(resolveAssetFile(target)) && (statSync(resolveAssetFile(target)).isDirectory() || basename(resolveAssetFile(target)).toLowerCase() === "surface.json"))) {
    const isCompressSurface = command === "compress";
    if (!target || rest.length > (isCompressSurface ? 2 : 1)) {
      usageFail(
        isCompressSurface
          ? "compress takes <input.glb|surface-dir> [output]: bun run real-asset compress assets/public/textures/brick --ktx2"
          : "pack-surface takes one texture folder: bun run real-asset pack-surface assets/public/textures/<dir> [--ktx2]",
      );
    }
    if (values.triangles !== undefined) usageFail("--triangles is for .glb/.gltf models, not texture folders");
    const resolvedTarget = resolveAssetFile(target);
    const srcDir = statSync(resolvedTarget).isDirectory() ? resolvedTarget : dirname(resolvedTarget);
    const outDir = isCompressSurface && rest[1] ? resolveAssetFile(rest[1]) : srcDir;
    if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) usageFail(`no texture folder ${srcDir}`);
    const useKtx2 = Boolean(values.ktx2);
    const maxSize =
      values["max-size"] === undefined
        ? 2048
        : usageNumberArg("--max-size", values["max-size"], { min: 16, max: 8192, int: true });
    const maxDataSize =
      values["max-data-size"] === undefined
        ? 2048
        : usageNumberArg("--max-data-size", values["max-data-size"], { min: 16, max: 8192, int: true });
    const hasToktx = useKtx2 ? hasToktxBinary() : false;
    if (useKtx2 && !hasToktx && !(await canUseKtx2Fallback())) {
      usageFail("--ktx2 requires toktx (KTX-Software) on PATH or ktx2-encoder installed");
    }

    const entries = readdirSync(srcDir);
    const findMap = (suffix: string, rawOnly = false) =>
      entries.find((f) =>
        new RegExp(
          `^(.+)_${suffix}(?:_\\d+[kK])?\\.(?:jpe?g|png|webp${rawOnly ? "" : "|ktx2"})$`,
          "i",
        ).exec(f),
      );
    const colorAll = entries
      .filter((f) => /_(?:Color|diff|col_?\d+|B|B-O)(?:_\d+[kK])?\.(?:jpe?g|png|webp|ktx2)$/i.test(f))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const colorSrc = findMap("Color") ?? findMap("diff") ?? colorAll[0];
    const norSrc = findMap("NormalGL") ?? findMap("nor_gl") ?? findMap("N");
    const aoSrc = findMap("AmbientOcclusion", true) ?? findMap("ao", true);
    const roughSrc = findMap("Roughness", true) ?? findMap("rough", true);
    const metalSrc = findMap("Metalness", true);
    const dispSrc = findMap("Displacement", true) ?? findMap("disp", true) ?? findMap("D", true);
    const armExisting = entries.find((f) => /_(?:arm|orm)(?:_\d+[kK])?\.[^.]+$/i.test(f));
    const opacitySrc = findMap("Opacity");
    const emissiveSrc = findMap("Emission") ?? findMap("emit");
    if (
      !colorSrc &&
      !norSrc &&
      !aoSrc &&
      !roughSrc &&
      !metalSrc &&
      !dispSrc &&
      !armExisting &&
      !opacitySrc &&
      !emissiveSrc
    ) {
      usageFail(
        `no surface texture maps found in ${srcDir} (expected *_Color/*_diff, *_NormalGL/*_nor_gl, *_AmbientOcclusion/*_ao, *_Roughness/*_rough, *_Metalness, *_Displacement/*_disp, or *_arm)`,
      );
    }
    const stemMatch = (
      colorSrc ??
      norSrc ??
      roughSrc ??
      aoSrc ??
      metalSrc ??
      dispSrc ??
      opacitySrc ??
      emissiveSrc ??
      ""
    ).match(
      /^(.+?)_(?:Color|diff|col_?\d+|B|B-O|NormalGL|nor_gl|N|AmbientOcclusion|ao|Roughness|rough|Metalness|Displacement|disp|D|Opacity|Emission|emit)(?:_\d+[kK])?\./i,
    );
    const stem = stemMatch?.[1] ?? basename(srcDir);
    const surfacePath = join(srcDir, "surface.json");
    const existingSurface = existsSync(surfacePath)
      ? (parseJsonSafe(readFileSync(surfacePath, "utf8")) as { tile?: [number, number]; decal?: boolean })
      : {};

    mkdirSync(outDir, { recursive: true });
    const scratch = useKtx2 ? mkdtempSync(join(tmpdir(), "ra-surf-ktx2-")) : "";
    if (scratch) activeKtx2ScratchDirs.add(scratch);
    const outFiles: string[] = [];
    const replacedSources = new Set<string>();
    let bytesBefore = 0;
    let bytesAfter = 0;

    const writeSurfaceMap = async (
      rawBytes: Uint8Array | Buffer,
      baseName: string,
      srgb: boolean,
      maxPx: number,
      tag: string,
    ): Promise<string> => {
      const ext = useKtx2 ? "ktx2" : isCompressSurface ? "webp" : "jpg";
      const destName = `${baseName}.${ext}`;
      const tmpPath = partPath(join(outDir, destName));
      try {
        if (useKtx2) {
          const { bytes } = await encodeImageToKtx2(rawBytes, {
            maxPx,
            srgb,
            hasToktx,
            scratchDir: scratch,
            tag,
          });
          writeFileSync(tmpPath, bytes);
        } else {
          const pipe = isCompressSurface
            ? sharp(rawBytes).resize(maxPx, maxPx, { fit: "inside", withoutEnlargement: true }).webp({ quality: 88 })
            : sharp(rawBytes)
                .resize(maxPx, maxPx, { fit: "inside", withoutEnlargement: true })
                .removeAlpha()
                .jpeg({ quality: 94 });
          await pipe.toFile(tmpPath);
        }
        renameWithRetrySync(tmpPath, join(outDir, destName));
        bytesAfter += statSync(join(outDir, destName)).size;
      } catch (err) {
        rmSync(tmpPath, { force: true });
        throw err;
      }
      return destName;
    };

    try {
      const colorList = colorAll.length > 0 ? colorAll : colorSrc ? [colorSrc] : [];
      for (let ci = 0; ci < colorList.length; ci++) {
        const srcName = colorList[ci]!;
        const srcPath = join(srcDir, srcName);
        bytesBefore += statSync(srcPath).size;
        if (srcName.toLowerCase().endsWith(".ktx2")) {
          if (srcDir !== outDir) copyFileSync(srcPath, join(outDir, srcName));
          bytesAfter += statSync(srcPath).size;
          outFiles.push(srcName);
          continue;
        }
        const rawBytes = readFileSync(srcPath);
        const colMatch = /_(col_?\d+)(?:_\d+[kK])?\./i.exec(srcName);
        const targetBase = colMatch ? `${stem}_${colMatch[1]}` : `${stem}_diff`;
        const destName = await writeSurfaceMap(rawBytes, targetBase, true, maxSize, `col_${ci}`);
        if (destName !== srcName) replacedSources.add(srcName);
        outFiles.push(destName);
      }

      if (norSrc) {
        const srcPath = join(srcDir, norSrc);
        bytesBefore += statSync(srcPath).size;
        if (norSrc.toLowerCase().endsWith(".ktx2")) {
          if (srcDir !== outDir) copyFileSync(srcPath, join(outDir, norSrc));
          bytesAfter += statSync(srcPath).size;
          outFiles.push(norSrc);
        } else {
          const destName = await writeSurfaceMap(readFileSync(srcPath), `${stem}_nor_gl`, false, maxDataSize, "nor");
          if (destName !== norSrc) replacedSources.add(norSrc);
          outFiles.push(destName);
        }
      }

      if (aoSrc || roughSrc || metalSrc) {
        for (const s of [aoSrc, roughSrc, metalSrc]) {
          if (s) {
            bytesBefore += statSync(join(srcDir, s)).size;
            replacedSources.add(s);
          }
        }
        const { png: armPng } = await packArmChannelsToPng(
          {
            ao: aoSrc ? join(srcDir, aoSrc) : undefined,
            rough: roughSrc ? join(srcDir, roughSrc) : undefined,
            metal: metalSrc ? join(srcDir, metalSrc) : undefined,
          },
          maxDataSize,
        );
        const destName = await writeSurfaceMap(armPng, `${stem}_arm`, false, maxDataSize, "arm");
        outFiles.push(destName);
      } else if (armExisting) {
        const srcPath = join(srcDir, armExisting);
        bytesBefore += statSync(srcPath).size;
        if (armExisting.toLowerCase().endsWith(".ktx2") || (!useKtx2 && !isCompressSurface)) {
          if (srcDir !== outDir) copyFileSync(srcPath, join(outDir, armExisting));
          bytesAfter += statSync(srcPath).size;
          outFiles.push(armExisting);
        } else {
          const destName = await writeSurfaceMap(readFileSync(srcPath), `${stem}_arm`, false, maxDataSize, "arm");
          if (destName !== armExisting) replacedSources.add(armExisting);
          outFiles.push(destName);
        }
      }

      if (dispSrc) {
        if (useKtx2) {
          replacedSources.add(dispSrc);
        } else {
          const srcPath = join(srcDir, dispSrc);
          bytesBefore += statSync(srcPath).size;
          const destName = await writeSurfaceMap(readFileSync(srcPath), `${stem}_disp`, false, maxDataSize, "disp");
          if (destName !== dispSrc) replacedSources.add(dispSrc);
          outFiles.push(destName);
        }
      }

      if (opacitySrc) {
        const srcPath = join(srcDir, opacitySrc);
        bytesBefore += statSync(srcPath).size;
        if (useKtx2 && !opacitySrc.toLowerCase().endsWith(".ktx2")) {
          const destName = await writeSurfaceMap(readFileSync(srcPath), `${stem}_Opacity`, false, maxSize, "opacity");
          if (destName !== opacitySrc) replacedSources.add(opacitySrc);
          outFiles.push(destName);
        } else {
          if (srcDir !== outDir) copyFileSync(srcPath, join(outDir, opacitySrc));
          bytesAfter += statSync(srcPath).size;
          outFiles.push(opacitySrc);
        }
      }

      if (emissiveSrc) {
        const srcPath = join(srcDir, emissiveSrc);
        bytesBefore += statSync(srcPath).size;
        if (useKtx2 && !emissiveSrc.toLowerCase().endsWith(".ktx2")) {
          const destName = await writeSurfaceMap(readFileSync(srcPath), `${stem}_emit`, true, maxSize, "emit");
          if (destName !== emissiveSrc) replacedSources.add(emissiveSrc);
          outFiles.push(destName);
        } else {
          if (srcDir !== outDir) copyFileSync(srcPath, join(outDir, emissiveSrc));
          bytesAfter += statSync(srcPath).size;
          outFiles.push(emissiveSrc);
        }
      }
    } finally {
      if (scratch) {
        activeKtx2ScratchDirs.delete(scratch);
        rmSync(scratch, { recursive: true, force: true });
      }
    }

    if (isCompressSurface && outDir === srcDir) {
      for (const oldFile of replacedSources) {
        if (!outFiles.includes(oldFile)) rmSync(join(outDir, oldFile), { force: true });
      }
    }

    const surface = writeSurface(outDir, outFiles, existingSurface.tile, {
      decal: Boolean(existingSurface.decal),
    });
    const report = {
      dir: relative(process.cwd(), outDir).replaceAll("\\", "/") || ".",
      files: outFiles,
      ktx2: useKtx2,
      bytesBefore,
      bytesAfter,
      surface,
    };
    console.log(
      json
        ? JSON.stringify(report, null, 2)
        : `packed ${outFiles.join(", ")} -> ${report.dir}/surface.json${useKtx2 ? " (ktx2)" : ""}`,
    );
  } else if (command === "metalrough") {
    if (!target || rest.length > 2)
      usageFail(
        "metalrough takes <input.glb> [output.glb]: bun run real-asset metalrough assets/public/models/prop.glb",
      );
    const input = resolveAssetFile(target);
    if (!existsSync(input)) usageFail(`no ${input}`);
    if (!input.toLowerCase().endsWith(".glb"))
      usageFail(`${basename(input)} is not a .glb file`);
    const output = rest[1] ? resolveAssetFile(rest[1]) : input;
    if (!output.toLowerCase().endsWith(".glb"))
      usageFail(`metalrough writes .glb output; got ${basename(output)}`);
    let converted = false;
    if (resolve(output) !== resolve(input)) {
      mkdirSync(dirname(output), { recursive: true });
      const stageOut = partPath(output, ".glb");
      copyFileSync(input, stageOut);
      try {
        converted = await toMetalRough(stageOut);
        renameWithRetrySync(stageOut, output);
      } catch (err) {
        rmSync(stageOut, { force: true });
        throw err;
      }
    } else {
      converted = await toMetalRough(input);
    }
    if (converted) {
      try {
        const film = needFilm(resolve(values.film ?? process.cwd()), { warnProtected: false });
        const rel = relative(join(film, "assets/public"), output).replaceAll("\\", "/");
        if (rel && !rel.startsWith("..")) {
          const le = ledgerEntryOf(film, rel);
          if (le) noteLedgerChange(le.dir, le.key, METAL_ROUGH_CHANGE);
        }
      } catch {
      }
    }
    const report = {
      input: relative(process.cwd(), input).replaceAll("\\", "/") || basename(input),
      output: relative(process.cwd(), output).replaceAll("\\", "/") || basename(output),
      converted,
    };
    console.log(
      json
        ? JSON.stringify(report, null, 2)
        : converted
          ? `converted spec/gloss -> metal/rough: ${report.output}`
          : `already metal/rough: ${report.input}`,
    );
  } else if (command === "compress") {
    if (!target || rest.length > 2)
      usageFail(
        "compress takes <input.glb|surface-dir> [output.glb]: bun run real-asset compress assets/public/models/prop.glb",
      );
    const input = resolveAssetFile(target);
    if (!existsSync(input)) usageFail(`no ${input}`);
    if (!/\.(glb|gltf)$/i.test(input))
      usageFail(`${basename(input)} is not a .glb, .gltf, or surface texture folder`);
    const output = rest[1] ? resolveAssetFile(rest[1]) : input.replace(/\.gltf$/i, ".glb");
    if (!output.toLowerCase().endsWith(".glb"))
      usageFail(`compress writes binary .glb output; got ${basename(output)} (use a .glb output path)`);
    const maxSize =
      values["max-size"] === undefined
        ? 1024
        : usageNumberArg("--max-size", values["max-size"], { min: 16, max: 8192, int: true });
    const maxDataSize =
      values["max-data-size"] === undefined
        ? 512
        : usageNumberArg("--max-data-size", values["max-data-size"], { min: 16, max: 8192, int: true });
    const triangles =
      values.triangles === undefined
        ? undefined
        : usageNumberArg("--triangles", values.triangles, { min: 1, max: 10_000_000, int: true });
    const fileId = (file: string) => {
      const stat = statSync(file, { bigint: true, throwIfNoEntry: false });
      return stat && `${stat.dev}:${stat.ino}`;
    };
    if (triangles !== undefined && (!rest[1] || fileId(output) === fileId(input)))
      usageFail("--triangles is lossy, so name an output other than the input: compress <in.glb> <out.glb> --triangles <n>");
    const useKtx2 = Boolean(values.ktx2);
    const keepRawManifest = Boolean(values["keep-raw-manifest"]);
    const keepRawPatterns = (values["keep-raw"] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const hasToktx = useKtx2 ? hasToktxBinary() : false;
    if (useKtx2 && !hasToktx && !(await canUseKtx2Fallback())) {
      usageFail(
        "--ktx2 requires toktx (KTX-Software) on PATH or ktx2-encoder installed; omit --ktx2 for WebP + meshopt compression",
      );
    }

    await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
    const io = new NodeIO()
      .setLogger(new Logger(Logger.Verbosity.ERROR))
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({
        "meshopt.decoder": MeshoptDecoder,
        "meshopt.encoder": MeshoptEncoder,
      });

    const sidecars = /\.gltf$/i.test(input)
      ? [...gltfUriPaths(input, "buffers"), ...gltfUriPaths(input, "images")]
      : [];
    const doc = await io.read(input);
    const bytesBefore = [...new Set([input, ...sidecars])].reduce((sum, f) => sum + statSync(f).size, 0);
    doc.setLogger(new Logger(Logger.Verbosity.ERROR));
    if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === SPEC_GLOSS)) {
      await doc.transform(metalRough());
    }
    await doc.transform(dedup(), prune({ keepLeaves: true }));
    const faces = triangles === undefined ? undefined : await reduceToTriangles(doc, triangles);

    const colorSlots = new Set([
      "baseColorTexture",
      "emissiveTexture",
      "specularColorTexture",
      "sheenColorTexture",
      "diffuseTexture",
    ]);
    const cutoutTextures = new Set(
      doc
        .getRoot()
        .listMaterials()
        .filter((m) => m.getAlphaMode() === "MASK" || m.getAlphaMode() === "BLEND")
        .map((m) => m.getBaseColorTexture())
        .filter((t): t is NonNullable<typeof t> => Boolean(t)),
    );
    const textures = doc.getRoot().listTextures();

    const manifestKeepSet = new Set<string>();
    const rawManifestPath = `${output}.raw-manifest.json`;
    if (keepRawManifest && existsSync(rawManifestPath)) {
      try {
        const existing = parseJsonSafe(readFileSync(rawManifestPath, "utf8")) as {
          textures?: { name?: string; uri?: string; keepRaw?: boolean }[];
        };
        for (const item of existing.textures ?? []) {
          if (item.keepRaw) {
            if (item.name) manifestKeepSet.add(item.name.toLowerCase());
            if (item.uri) manifestKeepSet.add(item.uri.toLowerCase());
          }
        }
      } catch {
      }
    }

    const rawEntries: {
      index: number;
      name: string;
      uri: string;
      slots: string[];
      rawFile: string;
      width: number;
      height: number;
      readbackSafe: boolean;
      keptRaw: boolean;
    }[] = [];
    const rawDir = `${output}.raw`;

    for (let i = 0; i < textures.length; i++) {
      const tex = textures[i]!;
      const img = tex.getImage();
      if (!img || tex.getMimeType() === "image/ktx2" || isKtx2Bytes(img)) continue;
      const slots = tex
        .getGraph()
        .listParentEdges(tex)
        .map((e) => e.getName());
      const srgb = slots.some((s) => colorSlots.has(s));
      const isCutout = srgb && cutoutTextures.has(tex);
      if (isCutout) {
        const bled = await bleedPngBuffer(img);
        if (bled !== img) tex.setImage(bled).setMimeType("image/png");
      }
      if (keepRawManifest) {
        const label = tex.getURI() || tex.getName() || `texture_${i}`;
        const meta = await sharp(tex.getImage()!).metadata();
        const rawName = `${String(i).padStart(2, "0")}_${basename(label).replace(/[^\w.-]+/g, "_").replace(/\.[^.]+$/, "")}.png`;
        mkdirSync(rawDir, { recursive: true });
        await sharp(tex.getImage()!).png().toFile(join(rawDir, rawName));
        const keptRaw =
          shouldKeepRawForReadback(label, keepRawPatterns, manifestKeepSet) ||
          (keepRawPatterns.length === 0 &&
            manifestKeepSet.size === 0 &&
            /(?:canvas|readback|skin|face|screen|sign|label|paper|poster)/i.test(label));
        rawEntries.push({
          index: i,
          name: tex.getName() || `texture_${i}`,
          uri: tex.getURI(),
          slots,
          rawFile: relative(dirname(output), join(rawDir, rawName)).replaceAll("\\", "/"),
          width: meta.width ?? 0,
          height: meta.height ?? 0,
          readbackSafe: true,
          keptRaw: useKtx2 ? keptRaw : true,
        });
      }
    }

    if (useKtx2) {
      const scratch = mkdtempSync(join(tmpdir(), "ra-ktx2-"));
      activeKtx2ScratchDirs.add(scratch);
      const whole4 = (n: number) => Math.max(4, Math.round(n / 4) * 4);
      let ktx2Count = 0;
      try {
        for (let i = 0; i < textures.length; i++) {
          const tex = textures[i]!;
          const img = tex.getImage();
          if (!img) continue;
          if (tex.getMimeType() === "image/ktx2" || isKtx2Bytes(img)) {
            ktx2Count++;
            continue;
          }
          const label = tex.getURI() || tex.getName() || `texture_${i}`;
          const keptEntry = rawEntries.find((e) => e.index === i);
          const skipKtx2 =
            shouldKeepRawForReadback(label, keepRawPatterns, manifestKeepSet) ||
            Boolean(keptEntry?.keptRaw);
          const slots = tex
            .getGraph()
            .listParentEdges(tex)
            .map((e) => e.getName());
          const srgb = slots.some((s) => colorSlots.has(s));
          const cap = srgb ? maxSize : maxDataSize;
          if (skipKtx2) {
            const pic = sharp(img);
            const meta = await pic.metadata();
            const w = meta.width ?? 4;
            const h = meta.height ?? 4;
            const scale = Math.min(1, cap / Math.max(w, h));
            const rw = whole4(Math.max(4, Math.round(w * scale)));
            const rh = whole4(Math.max(4, Math.round(h * scale)));
            const rawPng = await pic.resize(rw, rh, { fit: "fill" }).png().toBuffer();
            tex.setImage(new Uint8Array(rawPng)).setMimeType("image/png").setURI("");
            continue;
          }
          const { bytes } = await encodeImageToKtx2(img, {
            maxPx: cap,
            srgb,
            hasToktx,
            scratchDir: scratch,
            tag: `t_${i}`,
          });
          tex.setImage(bytes).setMimeType("image/ktx2").setURI("");
          ktx2Count++;
        }
      } finally {
        activeKtx2ScratchDirs.delete(scratch);
        rmSync(scratch, { recursive: true, force: true });
      }
      if (ktx2Count > 0) doc.createExtension(KHRTextureBasisu).setRequired(true);
      for (const ext of doc.getRoot().listExtensionsUsed()) {
        if (ext.extensionName === "EXT_texture_webp") ext.dispose();
      }
    } else {
      await doc.transform(
        textureCompress({
          encoder: sharp,
          targetFormat: "webp",
          resize: [maxSize, maxSize],
          quality: 88,
          slots: /^(baseColorTexture|emissiveTexture|specularColorTexture|sheenColorTexture|diffuseTexture)$/,
        }),
        textureCompress({
          encoder: sharp,
          targetFormat: "webp",
          resize: [maxDataSize, maxDataSize],
          quality: 88,
          slots: /^(?!baseColorTexture$|emissiveTexture$|specularColorTexture$|sheenColorTexture$|diffuseTexture$)/,
        }),
      );
    }

    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
    mkdirSync(dirname(output), { recursive: true });
    const stageOut = partPath(output, ".glb");
    try {
      await io.write(stageOut, doc);
      renameWithRetrySync(stageOut, output);
    } catch (err) {
      rmSync(stageOut, { force: true });
      throw err;
    }
    if (keepRawManifest) {
      writeAtomic(
        rawManifestPath,
        `${JSON.stringify({ model: basename(output), textures: rawEntries }, null, 2)}\n`,
      );
    }
    const bytesAfter = statSync(output).size;
    const textureCount = doc.getRoot().listTextures().length;
    const report = {
      input: relative(process.cwd(), input).replaceAll("\\", "/") || basename(input),
      output: relative(process.cwd(), output).replaceAll("\\", "/") || basename(output),
      bytesBefore,
      bytesAfter,
      textures: textureCount,
      ktx2: useKtx2,
      maxSize,
      maxDataSize,
      ...(faces ? { facesBefore: faces.facesBefore, facesAfter: faces.facesAfter } : {}),
      ...(keepRawManifest
        ? {
            rawManifest: relative(process.cwd(), rawManifestPath).replaceAll("\\", "/") || basename(rawManifestPath),
          }
        : {}),
    };
    console.log(
      json
        ? JSON.stringify(report, null, 2)
        : `compressed ${report.input} -> ${report.output}: ${(bytesBefore / 1e6).toFixed(2)} -> ${(bytesAfter / 1e6).toFixed(2)} MB (${textureCount} textures, ${useKtx2 ? "ktx2" : "webp"}+meshopt)${faces ? `, ${faces.facesBefore} -> ${faces.facesAfter} triangles` : ""}`,
    );
  } else if (command === "login") {
    if (rest.length !== 1 || (target !== "fab" && target !== "mixamo"))
      usageFail("login takes fab or mixamo: bun run real-asset login <fab|mixamo>");
    const site = target === "fab" ? FAB : MIXAMO;
    const stockList =
      target === "fab"
        ? "scripts/real-asset/stock/fab.json"
        : "scripts/real-asset/stock/mixamo.json";
    await loggedInTab(site);
    keepBrowser = true;
    const next = `bun run real-asset stock ${stockList}`;
    if (json) {
      console.log(
        JSON.stringify(
          { target, url: site, port: BROWSER_PORT, profile: BROWSER_PROFILE, next },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `Opened ${site} in Chrome (CDP port ${BROWSER_PORT}, profile ${BROWSER_PROFILE}).\nSign in to ${target} in the window, then close/confirm and run:\nnext: ${next}`,
      );
    }
  } else {
    usageFail(
      command
        ? `no ${command}: login, search, info, get, stock, shelf, facts, parts, check, pack, pack-surface, compress, metalrough, unused, prune, credits or sun (--help for everything)`
        : HELP,
    );
  }
} catch (e) {
  failure = e instanceof Error ? e.message : String(e);
  failureCode = e instanceof UsageError || e instanceof LoginNeeded ? 2 : 1;
  keepBrowser = e instanceof BrowserBlocked && e.keepOpen;
}
process.off("SIGINT", onSigInt);
process.off("SIGTERM", onSigTerm);
await closeTabs(keepBrowser);
if (failure) {
  console.error(failure);
  process.exit(failureCode);
}
}
