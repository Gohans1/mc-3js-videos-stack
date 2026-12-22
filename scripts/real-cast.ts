import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  type Accessor,
  type Document,
  Logger,
  type Node,
  NodeIO,
  Primitive,
  type Scene,
  type Texture,
} from "@gltf-transform/core";
import { ALL_EXTENSIONS, type Specular } from "@gltf-transform/extensions";
import { meshopt, textureCompress } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

import { cliArgs, needFilm } from "../packages/live-studio/src/cli.mjs";
import { partPath, renameWithRetrySync, writeAtomic } from "./real-asset/ledger";
import {
  buildCastSheet,
  type CastListEntry,
  filterCastList,
  filterMpfbAssets,
  findMpfbDataDir,
  LOOK_MAX,
  lookSummary,
  MPFB_KINDS,
  type MpfbKind,
  parseAssetsArgs,
  preflightMpfbRecipes,
  scanMpfbAssets,
} from "./real-cast/browse";
import { licenseOf, personLicense } from "./real-cast/license";
import {
  type Avatar,
  fetchRocketbox,
  fetchRocketboxPreview,
  ROCKETBOX_REPO,
  ROCKETBOX_SHA,
  rocketboxAvatars,
} from "./real-cast/rocketbox";
import { setupMpfb } from "./real-cast/setup";
import { EXTERNAL, LOCAL, ROOT } from "./vault.mjs";

const PACKS = "https://static.makehumancommunity.org/assets/assetpacks.html";

const HELP = `Usage: bun run real-cast [name ...] [options]

Build realistic people as rigged GLBs into the film's assets/public/cast/, with a SOURCES.json ledger.
Two kinds, both on the Mixamo skeleton and meshopt-compressed, every face carrying the 52 ARKit shapes plus 15 Oculus visemes:
  recipe people   MakeHuman humans (CC0, or CC BY with CC-BY clothes, hair or skin) made by the MPFB add-on in Blender from
                  scripts/real-cast/cast.json, 3 to 5 MB, with teeth and tongue. Pick body, age, skin, hair and clothes.
  rocketbox:<Name> one of Microsoft Rocketbox's 115 ready people (MIT): 38 adults, 2 party outfits, 4 children and 71 in work clothes
                  (police, medical, fire, military, pilot, chef, construction, business...), 2 to 5 MB. The raw files
                  download once to <externalRoot>/real/rocketbox and the MIT notice is copied next to the GLB.
Run inside a film, or pass --film. Each person takes 10 to 30 s; a film from templates/real-film starts with rocketbox:Male_Adult_08 only.

  bun run real-cast --list
  bun run real-cast --list construction --look
  bun run real-cast --assets clothes jacket --look
  bun run real-cast --assets hair
  bun run real-cast                       every person in the recipe book
  bun run real-cast woman_young man_old
  bun run real-cast rocketbox:Police_Female_01 rocketbox:Medical_Male_02
  bun run real-cast --recipe cast/extras.json

--setup           Install MPFB 2.0.18 (pinned, checksum checked) and its 35 asset packs (scripts/real-cast/packs.json)
                  into Blender, then stop.
                  Packs go to MPFB's user data folder; zips are kept in vault/tools/mpfb; a rerun skips what is
                  already installed or unpacked.
--list [words...] Names in the recipe book and the Rocketbox people, and who each one is. Optional words filter by
                  name, group or description; add --look to tile Rocketbox preview PNGs onto a contact sheet.
--assets <kind> [words...]
                  Browse installed MPFB assets without launching Blender (alias --wardrobe). Kinds: clothes, hair,
                  skins, eyebrows, teeth, or all; omit <kind> to list counts per kind. Pre-checked against build
                  license rules (CC0 / CC BY); blocked assets are hidden unless --all is passed.
--wardrobe        Alias for --assets.
--look            With --list or --assets, lay matching preview PNGs or MPFB .thumb images out on contact sheets.
--all             With --assets, also show license-blocked assets (tagged [blocked: ...]).
--recipe <file>   Your own recipe book, same shape as scripts/real-cast/cast.json: name -> who, macro (gender 0-1,
                  age 0-1 where 0.5 is 25 and 0.875 is 70, muscle, weight, height, race), skin, assets [[folder, name]].
                  targets {"stomach-pregnant-incr": 0.8, "neck-double-incr": 1} sculpts past the macro sliders (a very
                  fat or lopsided body): file names under MPFB's data/targets; clothes are fitted to the result.
                  Skins, hair, clothes and shoes on offer: folder names under MPFB's user data folder
                  (<Blender user folder>/extensions/.user/user_default/mpfb/data).
--texture <px>    Shrink every texture to at most <px> square (WebP), for crowds and background extras: Rocketbox
                  ships 2048 px maps, about 150 MB of GPU memory per person, so a dozen extras can fill a 6 GB card.
--film <path>     Film folder (default the current folder).
--json            Machine-readable output.

In code (real-actor package):
  castPerson("cast/<name>.glb", { mannequin, mannequinColor, hair, dye, realism })
                                                real-actor/perform: load once, a clone per person; shadows, hair cut-outs;
                                                mannequin = matte clay (mannequinColor tints it); hair/dye tint hair or clothes
                                                Rocketbox people need { realism: { groomHair: true } } or their hair streaks grey:
                                                castPerson("cast/Male_Adult_08.glb", { realism: { groomHair: true } })
  motionLibrary(url)                             a UAL glTF or Mixamo FBX library (cached), rig detected from its hips bone
  perform(person, acts, cues, opts?).at(seconds) real-actor/perform: acts { motion, clip?, once?, from?, to?, rate?, speed? },
                                                cues { t, at: [x, z], act, yaw?, hide?, fade?, blend? },
                                                opts { fade?, blend?: "dead" | "inertial" | "crossfade" }; walks travelling or
                                                speed-set loops along the path; warnings flag foot slide, >45° spins, and posture seams
  hold(person, prop, bone?, pos?, rot?)          real-actor/perform: attach a prop to a bone (default mixamorigRightHand)
  setFace(person, { mouthSmileLeft: 1, ... })    real-actor/face: the whole face for this frame (ARKit or viseme_* names,
                                                0-1, names left out rest at 0); mouthFromCues for voice:lips cues
Look at the result: bun run render stills --at <seconds>.

Setup once (the command says when it is missing):
  Blender 4.2 or newer; set BLENDER to its executable when it is not in ${defaultBlender()}.
  bun run real-cast --setup (about 2 GB of zips the first time; bun run setup:real runs it too).
  Packs come from ${PACKS}. CC0 and CC-BY packs both work: a person wearing anything CC-BY
  carries those CC BY versions in SOURCES.json with its makers credited (bun run real-asset credits); any other
  license in an asset's .mhclo/.mhmat header stops the build.`;

export type Recipe = { who: string; skin: string; macro?: object; targets?: Record<string, number>; assets: [string, string][] };
export type LedgerEntry = Record<string, string>;

function isZeroAccessor(acc: Accessor | null): boolean {
  if (!acc) return true;
  const arr = acc.getArray();
  if (!arr) return true;
  for (let i = 0; i < arr.length; i++) {
    if (Math.abs(arr[i]!) > 1e-5) return false;
  }
  return true;
}

async function isConstantOpaqueAlphaImage(bytes: Uint8Array): Promise<boolean> {
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels < 4 || data.length < 4) return false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return false;
  }
  return true;
}

function sliceGltfAccessor(doc: Document, src: Accessor, vertList: Uint32Array): Accessor {
  const srcArr = src.getArray();
  if (!srcArr) return src;
  const elemSize = src.getElementSize();
  const Ctor = srcArr.constructor as new (length: number) => typeof srcArr;
  const dstArr = new Ctor(vertList.length * elemSize);
  for (let i = 0; i < vertList.length; i++) {
    const sOff = vertList[i]! * elemSize;
    const dOff = i * elemSize;
    for (let k = 0; k < elemSize; k++) {
      dstArr[dOff + k] = srcArr[sOff + k]!;
    }
  }
  return doc
    .createAccessor()
    .setType(src.getType())
    .setNormalized(src.getNormalized())
    .setArray(dstArr)
    .setBuffer(src.getBuffer());
}

function splitPrimitiveStaticMorph(
  doc: Document,
  prim: Primitive,
  unusedAccessors: Set<Accessor>,
): { staticPrim: Primitive; morphPrim: Primitive } | null {
  if (prim.getMode() !== Primitive.Mode.TRIANGLES) return null;
  const posAcc = prim.getAttribute("POSITION");
  if (!posAcc) return null;
  const verts = posAcc.getCount();
  const targets = prim.listTargets();
  if (verts === 0 || targets.length === 0) return null;

  const idxAcc = prim.getIndices();
  const rawIndexCount = idxAcc ? idxAcc.getCount() : verts;
  if (rawIndexCount < 3) return null;

  let hasPos = false;
  let hasNorm = false;
  let hasColor = false;
  const moved = new Uint8Array(verts);
  const elem: number[] = [];

  for (const target of targets) {
    for (const semantic of target.listSemantics()) {
      if (semantic === "POSITION") hasPos = true;
      else if (semantic === "NORMAL") hasNorm = true;
      else if (semantic === "COLOR_0") hasColor = true;
      const acc = target.getAttribute(semantic);
      if (!acc) continue;
      const elemSize = acc.getElementSize();
      const count = Math.min(verts, acc.getCount());
      elem.length = elemSize;
      for (let v = 0; v < count; v++) {
        if (moved[v]) continue;
        acc.getElement(v, elem);
        let sq = 0;
        for (let c = 0; c < elemSize; c++) {
          const d = elem[c]!;
          sq += d * d;
        }
        if (sq > 1e-10) moved[v] = 1;
      }
    }
  }
  const vdc = Math.max(1, (hasPos ? 1 : 0) + (hasNorm ? 1 : 0) + (hasColor ? 1 : 0));

  const staticRemap = new Int32Array(verts).fill(-1);
  const morphRemap = new Int32Array(verts).fill(-1);
  const staticVertsArr: number[] = [];
  const morphVertsArr: number[] = [];
  const staticIndices: number[] = [];
  const morphIndices: number[] = [];
  let staticTris = 0;
  let morphTris = 0;

  const mapStatic = (v: number): number => {
    let id = staticRemap[v]!;
    if (id === -1) {
      id = staticVertsArr.length;
      staticRemap[v] = id;
      staticVertsArr.push(v);
    }
    return id;
  };
  const mapMorph = (v: number): number => {
    let id = morphRemap[v]!;
    if (id === -1) {
      id = morphVertsArr.length;
      morphRemap[v] = id;
      morphVertsArr.push(v);
    }
    return id;
  };

  for (let i = 0; i + 2 < rawIndexCount; i += 3) {
    const a = idxAcc ? idxAcc.getScalar(i) : i;
    const b = idxAcc ? idxAcc.getScalar(i + 1) : i + 1;
    const c = idxAcc ? idxAcc.getScalar(i + 2) : i + 2;
    if (moved[a] || moved[b] || moved[c]) {
      morphIndices.push(mapMorph(a), mapMorph(b), mapMorph(c));
      morphTris++;
    } else {
      staticIndices.push(mapStatic(a), mapStatic(b), mapStatic(c));
      staticTris++;
    }
  }

  const morphVerts = morphVertsArr.length;
  if (
    staticTris === 0 ||
    morphTris === 0 ||
    !(verts * vdc > 16384 || morphVerts < verts * 0.75)
  ) {
    return null;
  }

  const staticVertices = Uint32Array.from(staticVertsArr);
  const morphVertices = Uint32Array.from(morphVertsArr);
  const buf = posAcc.getBuffer();

  const staticPrim = doc
    .createPrimitive()
    .setMode(prim.getMode())
    .setMaterial(prim.getMaterial())
    .setExtras({ ...prim.getExtras() });
  const morphPrim = doc
    .createPrimitive()
    .setMode(prim.getMode())
    .setMaterial(prim.getMaterial())
    .setExtras({ ...prim.getExtras() });

  for (const semantic of prim.listSemantics()) {
    const acc = prim.getAttribute(semantic);
    if (!acc) continue;
    staticPrim.setAttribute(semantic, sliceGltfAccessor(doc, acc, staticVertices));
    morphPrim.setAttribute(semantic, sliceGltfAccessor(doc, acc, morphVertices));
    unusedAccessors.add(acc);
  }
  if (idxAcc) unusedAccessors.add(idxAcc);

  const staticIdxArr =
    staticVertices.length <= 65535 ? new Uint16Array(staticIndices) : new Uint32Array(staticIndices);
  const morphIdxArr =
    morphVertices.length <= 65535 ? new Uint16Array(morphIndices) : new Uint32Array(morphIndices);
  staticPrim.setIndices(
    doc.createAccessor().setType("SCALAR").setArray(staticIdxArr).setBuffer(buf),
  );
  morphPrim.setIndices(
    doc.createAccessor().setType("SCALAR").setArray(morphIdxArr).setBuffer(buf),
  );

  for (const target of targets) {
    const nextTarget = doc.createPrimitiveTarget(target.getName());
    for (const semantic of target.listSemantics()) {
      const acc = target.getAttribute(semantic);
      if (!acc) continue;
      nextTarget.setAttribute(semantic, sliceGltfAccessor(doc, acc, morphVertices));
      unusedAccessors.add(acc);
    }
    morphPrim.addTarget(nextTarget);
  }

  return { staticPrim, morphPrim };
}

export async function optimizeCastDocument(doc: Document): Promise<{
  strippedSpecularMaps: number;
  strippedZeroMorphs: number;
  splitMeshes: number;
}> {
  const root = doc.getRoot();
  let strippedSpecularMaps = 0;
  let strippedZeroMorphs = 0;
  let splitMeshes = 0;

  const alphaCache = new Map<Texture, boolean>();
  const removedTextures = new Set<Texture>();
  for (const mat of root.listMaterials()) {
    const spec = mat.getExtension<Specular>("KHR_materials_specular");
    const specTex = spec?.getSpecularTexture();
    if (!spec || !specTex) continue;
    let isOpaque = alphaCache.get(specTex);
    if (isOpaque === undefined) {
      const img = specTex.getImage();
      isOpaque = img ? await isConstantOpaqueAlphaImage(img) : false;
      alphaCache.set(specTex, isOpaque);
    }
    if (isOpaque) {
      spec.setSpecularTexture(null);
      removedTextures.add(specTex);
      strippedSpecularMaps++;
    }
  }
  for (const tex of removedTextures) {
    if (tex.listParents().every((p) => p === root)) {
      tex.dispose();
    }
  }

  const unusedAccessors = new Set<Accessor>();
  for (const mesh of root.listMeshes()) {
    const prims = mesh.listPrimitives();
    if (!prims.length) continue;
    const targetCount = prims[0]!.listTargets().length;
    if (targetCount === 0) continue;

    const extras = { ...(mesh.getExtras() as Record<string, unknown>) };
    const origNames = Array.isArray(extras.targetNames)
      ? (extras.targetNames as string[])
      : undefined;
    const origWeights = mesh.getWeights();

    const perPrimKeep = prims.map((prim) => {
      const targets = prim.listTargets();
      const keep: number[] = [];
      for (let i = 0; i < targets.length; i++) {
        if (!isZeroAccessor(targets[i]!.getAttribute("POSITION"))) keep.push(i);
      }
      return keep;
    });

    if (perPrimKeep.every((keep) => keep.length === targetCount)) continue;

    const prunePrimitive = (prim: (typeof prims)[number], keepSet: Set<number>) => {
      for (const [i, target] of [...prim.listTargets()].entries()) {
        if (keepSet.has(i)) continue;
        for (const attr of target.listAttributes()) unusedAccessors.add(attr);
        prim.removeTarget(target);
        target.dispose();
        strippedZeroMorphs++;
      }
    };

    const setMeshMorphMeta = (targetMesh: typeof mesh, keep: number[]) => {
      const nextExtras = { ...extras };
      if (keep.length > 0 && origNames) {
        nextExtras.targetNames = keep.map((i) => origNames[i]!);
      } else {
        delete nextExtras.targetNames;
      }
      targetMesh.setExtras(nextExtras);
      targetMesh.setWeights(
        keep.length > 0 && origWeights.length > 0 ? keep.map((i) => origWeights[i] ?? 0) : [],
      );
    };

    const firstKey = perPrimKeep[0]!.join(",");
    const allSame = perPrimKeep.every((keep) => keep.join(",") === firstKey);

    if (allSame || prims.length === 1) {
      const keep = perPrimKeep[0]!;
      const keepSet = new Set(keep);
      for (const prim of prims) prunePrimitive(prim, keepSet);
      setMeshMorphMeta(mesh, keep);
      for (const node of root.listNodes()) {
        if (node.getMesh() !== mesh) continue;
        const nodeWeights = node.getWeights();
        if (nodeWeights.length > 0) {
          node.setWeights(keep.length > 0 ? keep.map((i) => nodeWeights[i] ?? 0) : []);
        }
      }
      continue;
    }

    splitMeshes++;
    const splitList: { mesh: typeof mesh; name: string; keep: number[] }[] = [];
    for (let pIdx = 0; pIdx < prims.length; pIdx++) {
      const prim = prims[pIdx]!;
      const keep = perPrimKeep[pIdx]!;
      const keepSet = new Set(keep);
      prunePrimitive(prim, keepSet);
      mesh.removePrimitive(prim);
      const subName = prim.getMaterial()?.getName() || `${mesh.getName() || "Mesh"}_${pIdx}`;
      const subMesh = doc.createMesh(subName).addPrimitive(prim);
      setMeshMorphMeta(subMesh, keep);
      splitList.push({ mesh: subMesh, name: subName, keep });
    }

    for (const node of root.listNodes()) {
      if (node.getMesh() !== mesh) continue;
      const skin = node.getSkin();
      const nodeExtras = node.getExtras();
      const hasExtras = Object.keys(nodeExtras).length > 0;
      const nodeWeights = node.getWeights();
      node.setMesh(null);
      node.setSkin(null);
      if (nodeWeights.length > 0) node.setWeights([]);
      for (const entry of splitList) {
        const child = doc.createNode(entry.name).setMesh(entry.mesh);
        if (hasExtras) child.setExtras({ ...nodeExtras });
        if (skin) child.setSkin(skin);
        if (nodeWeights.length > 0 && entry.keep.length > 0) {
          child.setWeights(entry.keep.map((i) => nodeWeights[i] ?? 0));
        }
        node.addChild(child);
      }
    }
    mesh.dispose();
  }

  for (const mesh of root.listMeshes()) {
    const prims = mesh.listPrimitives();
    if (prims.length !== 1) continue;
    const prim = prims[0]!;
    if (prim.listTargets().length === 0) continue;

    const split = splitPrimitiveStaticMorph(doc, prim, unusedAccessors);
    if (!split) continue;

    const meshName = mesh.getName() || "Mesh";
    const origExtras = { ...(mesh.getExtras() as Record<string, unknown>) };
    const origWeights = mesh.getWeights();
    const staticExtras = { ...origExtras };
    delete staticExtras.targetNames;

    const morphMesh = doc.createMesh(`${meshName}__morph`).addPrimitive(split.morphPrim);
    morphMesh.setExtras(origExtras);
    if (origWeights.length > 0) morphMesh.setWeights(origWeights);

    mesh.removePrimitive(prim);
    for (const target of prim.listTargets()) {
      prim.removeTarget(target);
      target.dispose();
    }
    prim.dispose();
    mesh.addPrimitive(split.staticPrim);
    mesh.setExtras(staticExtras);
    mesh.setWeights([]);

    for (const node of root.listNodes()) {
      if (node.getMesh() !== mesh) continue;
      const morphNode = doc
        .createNode(`${node.getName() || meshName}__morph`)
        .setMesh(morphMesh)
        .setTranslation(node.getTranslation())
        .setRotation(node.getRotation())
        .setScale(node.getScale())
        .setExtras({ ...node.getExtras() });
      const skin = node.getSkin();
      if (skin) morphNode.setSkin(skin);
      const nodeWeights = node.getWeights();
      if (nodeWeights.length > 0) {
        morphNode.setWeights(nodeWeights);
        node.setWeights([]);
      }
      for (const parent of node.listParents()) {
        if (parent.propertyType === "Node") {
          (parent as Node).addChild(morphNode);
        } else if (parent.propertyType === "Scene") {
          (parent as Scene).addChild(morphNode);
        }
      }
    }
    splitMeshes++;
  }

  for (const acc of unusedAccessors) {
    if (acc.listParents().every((p) => p === root)) {
      acc.dispose();
    }
  }

  return { strippedSpecularMaps, strippedZeroMorphs, splitMeshes };
}

export function ledgerEntryFromCastLog(
  name: string,
  recipe: Recipe,
  log: string,
): { entry?: LedgerEntry; error?: string } {
  const credits = [...log.matchAll(/CAST_CREDIT (\S+)\|(.*)\|(.*)/g)].map(
    ([, asset, by, license]) => ({
      asset: asset!,
      by: by!.trim(),
      license: licenseOf(license!.trim()),
    }),
  );
  const byAsset = new Map(credits.map((c) => [c.asset, c]));
  const expected = [`skins/${recipe.skin}`, ...recipe.assets.map(([d, a]) => `${d}/${a}`)];
  const bad = [
    ...new Set([
      ...expected.filter((asset) => !byAsset.has(asset)),
      ...credits.filter((c) => !c.license).map((c) => c.asset),
    ]),
  ];
  if (bad.length) {
    return {
      error: `${name}: ${bad.join(", ")} name no CC0 or CC-BY license in their .mhclo/.mhmat header; check the pack page (${PACKS}) and pick another asset`,
    };
  }
  const makers = [...new Set(credits.map((c) => c.by).filter((a) => a !== "unknown"))];
  return {
    entry: {
      title: `${name}: ${recipe.who}`,
      author: `MakeHuman community${makers.length ? `; clothes, hair and skin by ${makers.join(", ")}` : ""} (built with MPFB 2)`,
      url: PACKS,
      ...personLicense(credits.map((c) => c.license!)),
      changes: `skin ${recipe.skin}; ${recipe.assets.map(([d, a]) => `${d}/${a}`).join(", ")}`,
    },
  };
}

function parseBlenderVersion(dirName: string): [number, number] | null {
  const match = /^Blender\s+(\d+)(?:\.(\d+))?(?:\b|$)/i.exec(dirName.trim());
  if (!match) return null;
  const major = Number.parseInt(match[1]!, 10);
  const minor = match[2] ? Number.parseInt(match[2], 10) : 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return null;
  return [major, minor];
}

export function defaultBlender(opts?: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  which?: (cmd: string) => string | null;
  programFiles?: string;
}): string {
  const env = opts?.env ?? process.env;
  const platform = opts?.platform ?? process.platform;
  const which = opts?.which ?? Bun.which;
  const fromEnv = env.BLENDER?.trim();
  if (fromEnv) return fromEnv;
  const onPath = which("blender");
  if (onPath) return onPath;
  if (platform !== "win32") return "blender";
  const base = join(opts?.programFiles ?? env.ProgramFiles ?? "C:/Program Files", "Blender Foundation");
  if (existsSync(base)) {
    const found = readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const version = parseBlenderVersion(d.name);
        return version ? { name: d.name, major: version[0], minor: version[1] } : null;
      })
      .filter(
        (entry): entry is { name: string; major: number; minor: number } =>
          entry !== null && (entry.major > 4 || (entry.major === 4 && entry.minor >= 2)),
      )
      .sort((a, b) => b.major - a.major || b.minor - a.minor);
    for (const entry of found) {
      const exe = join(base, entry.name, "blender.exe");
      if (existsSync(exe)) return exe;
    }
  }
  return "C:/Program Files/Blender Foundation/Blender 4.2/blender.exe";
}

export class CliFailError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
  ) {
    super(message);
    this.name = "CliFailError";
  }
}

export async function runRealCast(
  argv?: string[],
  deps: { spawnSyncImpl?: typeof spawnSync } = {},
) {
  const spawnSyncFn = deps.spawnSyncImpl ?? spawnSync;
  const rawArgs = cliArgs(
    HELP,
    [
      "--setup",
      "--list",
      "--assets",
      "--wardrobe",
      "--look",
      "--all",
      "--recipe <file>",
      "--texture <px>",
      "--film <path>",
      "--json",
    ],
    Infinity,
    argv,
  );
  const normalizedArgs = rawArgs.flatMap((arg) => {
    const m = /^--(assets|wardrobe)=(.+)$/.exec(arg);
    return m ? [`--${m[1]}`, m[2]!] : [arg];
  });
  let values: {
    setup?: boolean;
    list?: boolean;
    assets?: boolean;
    wardrobe?: boolean;
    look?: boolean;
    all?: boolean;
    recipe?: string;
    texture?: string;
    film?: string;
    json?: boolean;
  };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: normalizedArgs,
      options: {
        setup: { type: "boolean" },
        list: { type: "boolean" },
        assets: { type: "boolean" },
        wardrobe: { type: "boolean" },
        look: { type: "boolean" },
        all: { type: "boolean" },
        recipe: { type: "string" },
        texture: { type: "string" },
        film: { type: "string" },
        json: { type: "boolean" },
      },
      allowPositionals: true,
    }));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    throw new CliFailError(err instanceof Error ? err.message : String(err), 2);
  }

  const fail = (why: string, code = 1): never => {
    console.error(why);
    throw new CliFailError(why, code);
  };
  const browseAssets = Boolean(values.assets || values.wardrobe);
  if (
    values.setup &&
    (positionals.length ||
      values.list ||
      browseAssets ||
      values.look ||
      values.all ||
      values.recipe)
  )
    fail("--setup runs alone: run it first, then bun run real-cast <names>", 2);
  if (values.list && browseAssets) fail("pick either --list or --assets, not both", 2);
  if (values.look && !values.list && !browseAssets)
    fail("--look goes with --list or --assets", 2);
  if (values.all && !browseAssets) fail("--all goes with --assets", 2);

  if (browseAssets) {
    const dataDir =
      findMpfbDataDir() ??
      fail(
        "no MPFB user data folder found: run bun run real-cast --setup first (or set MPFB_DATA)",
      );
    const { kind: kindArg, words } = parseAssetsArgs(normalizedArgs, positionals);
    if (!kindArg) {
      if (values.look)
        fail(
          "--look with --assets needs a kind: bun run real-cast --assets clothes [words] --look",
          2,
        );
      const summary = MPFB_KINDS.map((kind) => {
        const all = scanMpfbAssets(dataDir, [kind]);
        const usable = all.filter((a) => a.ok).length;
        return { kind, usable, blocked: all.length - usable, total: all.length };
      });
      if (values.json) console.log(JSON.stringify({ dataDir, kinds: summary }, null, 2));
      else {
        for (const s of summary)
          console.log(
            `${s.kind.padEnd(10)} ${String(s.usable).padStart(3)} usable (${s.blocked} blocked)`,
          );
        console.log("next: bun run real-cast --assets <kind> [words...] [--look]");
      }
      return;
    }
    const kindKey = kindArg.toLowerCase();
    const isKnownKind = kindKey === "all" || MPFB_KINDS.includes(kindKey as MpfbKind);
    const isAll = kindKey === "all" || !isKnownKind;
    const kinds = isAll ? MPFB_KINDS : [kindKey as MpfbKind];
    const searchWords = isKnownKind ? words : [kindArg, ...words];
    const scanned = scanMpfbAssets(dataDir, kinds);
    const { items, hiddenBlocked } = filterMpfbAssets(scanned, searchWords, {
      includeBlocked: Boolean(values.all),
    });
    let seen: { sheets: string[]; pictured: number; left: number } | undefined;
    if (values.look) {
      const pictured = items.filter((a) => a.thumb);
      const shown = pictured.slice(0, LOOK_MAX);
      const sheets = buildCastSheet(
        ROOT,
        shown.map((a) => ({ id: isAll ? `${a.kind}/${a.name}` : a.name, path: a.thumb! })),
        join(tmpdir(), "real-cast-look", `${Date.now()}`),
      );
      seen = { sheets, pictured: shown.length, left: pictured.length - shown.length };
    }
    if (values.json) {
      console.log(
        JSON.stringify(
          seen ? { items, hiddenBlocked, sheets: seen.sheets } : { items, hiddenBlocked },
          null,
          2,
        ),
      );
    } else if (!items.length) {
      const suffix = hiddenBlocked
        ? ` (${hiddenBlocked} blocked by license hidden; pass --all to inspect)`
        : "";
      console.log(
        `no usable ${isAll ? "MPFB" : kindKey} assets${searchWords.length ? ` matching "${searchWords.join(" ")}"` : ""}${suffix}`,
      );
    } else {
      for (const a of items) {
        const label = isAll ? `${a.kind}/${a.name}` : a.name;
        const status = a.ok ? a.license! : `[blocked: ${a.rawLicense}]`;
        const tags = a.tags.length ? ` | ${a.tags.join(", ")}` : "";
        console.log(`${label.padEnd(36)} ${status}${tags}`);
      }
      if (hiddenBlocked)
        console.log(`(${hiddenBlocked} blocked by license hidden; pass --all to include)`);
      if (seen) {
        if (seen.pictured) console.log(lookSummary(seen.sheets, seen.pictured, seen.left));
        else console.log("no .thumb previews found for the matched assets");
      }
    }
    return;
  }

  const bookPath = values.recipe
    ? resolve(values.recipe)
    : join(ROOT, "scripts", "real-cast", "cast.json");
  if (!existsSync(bookPath)) fail(`no recipe book at ${bookPath}`);
  const book: Record<string, Recipe> = JSON.parse(readFileSync(bookPath, "utf8"));

  const ROCKETBOX = "rocketbox:";
  const shelf = join(
    existsSync(EXTERNAL) ? join(EXTERNAL, "real") : join(LOCAL, "cache"),
    "rocketbox",
  );
  const wantsRocketbox = values.list || positionals.some((n) => n.startsWith(ROCKETBOX));
  const avatars = new Map<string, Avatar>(
    wantsRocketbox ? (await rocketboxAvatars(shelf)).map((a) => [`${ROCKETBOX}${a.name}`, a]) : [],
  );

  if (values.list) {
    const allEntries: CastListEntry[] = [
      ...Object.entries(book).map(([name, r]) => ({
        name,
        who: r.who,
        source: "recipe" as const,
      })),
      ...[...avatars].map(([name, a]) => ({
        name,
        who: a.who,
        source: "rocketbox" as const,
        group: a.group,
        avatar: a,
      })),
    ];
    const matched = filterCastList(allEntries, positionals);
    let seen: { sheets: string[]; pictured: number; left: number } | undefined;
    if (values.look) {
      const withPreview = matched.filter((e) => e.avatar?.preview);
      const shown = withPreview.slice(0, LOOK_MAX);
      const got = await Promise.all(
        shown.map((e) =>
          fetchRocketboxPreview(e.avatar!, shelf).then(
            (path) => (path ? { id: e.name, path } : undefined),
            (err: Error) => {
              console.error(`${e.name}: no preview (${err.message})`);
              return undefined;
            },
          ),
        ),
      );
      const pictures = got.filter((p): p is { id: string; path: string } => Boolean(p));
      const sheets = buildCastSheet(
        ROOT,
        pictures,
        join(tmpdir(), "real-cast-look", `${Date.now()}`),
      );
      seen = { sheets, pictured: pictures.length, left: withPreview.length - shown.length };
    }
    const everyone = Object.fromEntries(
      matched.map((e) =>
        e.source === "recipe" ? [e.name, book[e.name]!] : [e.name, { who: e.who, group: e.group }],
      ),
    );
    if (values.json)
      console.log(
        JSON.stringify(seen ? { cast: everyone, sheets: seen.sheets } : everyone, null, 2),
      );
    else if (!matched.length) console.log(`no cast entries matching "${positionals.join(" ")}"`);
    else {
      for (const e of matched) console.log(`${e.name.padEnd(14)} ${e.who}`);
      if (seen) {
        if (seen.pictured) console.log(lookSummary(seen.sheets, seen.pictured, seen.left));
        else console.log("no Rocketbox preview pictures among the matched entries");
      }
    }
    return;
  }

  const blender = process.env.BLENDER?.trim() || defaultBlender();
  if (/[/\\]/.test(blender) && !existsSync(blender))
    fail(
      `no Blender at ${blender}: install Blender 4.2 or newer (https://www.blender.org/download/ or winget install BlenderFoundation.Blender), or set BLENDER to its executable`,
    );

  if (values.setup) {
    const packs = JSON.parse(
      readFileSync(join(ROOT, "scripts", "real-cast", "packs.json"), "utf8"),
    );
    const ready = await setupMpfb(blender, join(LOCAL, "tools", "mpfb"), packs, (line) => {
      if (!values.json) console.log(line);
    }).catch((e: Error) => fail(e.message));
    if (values.json) console.log(JSON.stringify(ready));
    else
      console.log(
        `MPFB ready with ${ready.packs} packs in ${ready.data}\nnext: bun run real-cast --list`,
      );
    return;
  }

  const unknown = positionals.filter((n) => !Object.hasOwn(book, n) && !avatars.has(n));
  if (unknown.length)
    fail(`not in the recipe book or Rocketbox: ${unknown.join(", ")} (bun run real-cast --list)`, 2);
  const names = positionals.length ? positionals : Object.keys(book);
  const texture = values.texture === undefined ? undefined : Number(values.texture);
  if (texture !== undefined && !(Number.isInteger(texture) && texture >= 64))
    fail(`--texture wants a whole number of pixels, 64 or more (got ${values.texture})`, 2);

  const film = needFilm(resolve(values.film ?? process.cwd()), { warnProtected: false });
  const recipePeople = names
    .filter((n) => !avatars.has(n))
    .map((n) => [n, book[n]!] as [string, Recipe]);
  if (recipePeople.length) {
    const mpfbData = findMpfbDataDir();
    if (mpfbData) {
      const problems = preflightMpfbRecipes(mpfbData, recipePeople);
      if (problems.length) {
        fail(
          `${problems.join("\n")}\ncheck the pack page (${PACKS}) or pick another asset (bun run real-cast --assets <kind>)`,
        );
      }
    }
  }
  const dir = join(film, "assets", "public", "cast");
  mkdirSync(dir, { recursive: true });
  const ledgerPath = join(dir, "SOURCES.json");
  const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf8")) : {};
  const SETUP = "Blender is missing MPFB or its asset packs: run bun run real-cast --setup";

  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.WARN))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });

  const blenderRun = (script: string, args: string[]) => {
    const run = spawnSyncFn(
      blender,
      [
        "-b",
        "--python-exit-code",
        "1",
        "-P",
        join(ROOT, "scripts", "real-cast", script),
        "--",
        ...args,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 300_000, maxBuffer: 64 * 1024 * 1024 },
    );
    return { run, log: `${run.stdout ?? ""}\n${run.stderr ?? ""}` };
  };

  const blenderFailed = (name: string, run: ReturnType<typeof spawnSync>, log: string) =>
    fail(
      `${name}: Blender failed (exit ${run.status ?? run.error?.message}):\n${log.split("\n").slice(-25).join("\n")}`,
    );

  function makeHuman(name: string, raw: string): LedgerEntry {
    const recipe = book[name]!;
    const { run, log } = blenderRun("build.py", [JSON.stringify(recipe), raw]);
    const missing = log.match(/CAST_MISSING (\S+)/)?.[1];
    if (missing) fail(`${name}: no ${missing} in MPFB's assets. ${SETUP}`);
    if (/No module named 'bl_ext\.user_default\.mpfb/.test(log)) fail(`${name}: ${SETUP}`);
    if (!log.includes("CAST_OK") || !existsSync(raw)) blenderFailed(name, run, log);
    const parsed = ledgerEntryFromCastLog(name, recipe, log);
    if (parsed.error) fail(parsed.error);
    return parsed.entry!;
  }

  async function makeRocketbox(avatar: Avatar, raw: string): Promise<LedgerEntry> {
    const got = await fetchRocketbox(avatar, shelf);
    const { run, log } = blenderRun("rocketbox.py", [got.fbx, got.textures, raw, "hipoly"]);
    const missing = log.match(/CAST_MISSING (.+)/)?.[1];
    if (missing) fail(`${avatar.name}: no ${missing.trim()} next to ${got.fbx}`);
    const noShapes = log.match(/CAST_NO_SHAPES (.+)/)?.[1];
    if (noShapes) fail(`${avatar.name}: ${noShapes.trim()}`);
    if (!log.includes("CAST_OK") || !existsSync(raw)) blenderFailed(avatar.name, run, log);
    copyFileSync(got.license, join(dir, "LICENSE-rocketbox.txt"));
    return {
      title: `${avatar.name}: ${avatar.who}`,
      author: "Microsoft Rocketbox avatar library (Microsoft Research and Rocketbox)",
      url: `${ROCKETBOX_REPO}/tree/${ROCKETBOX_SHA}/${avatar.folder}`,
      license: "MIT",
      licenseUrl: `${ROCKETBOX_REPO}/blob/${ROCKETBOX_SHA}/LICENSE.md`,
      changes:
        "bones renamed to Mixamo names, face shapes to ARKit and viseme_* names (other shapes dropped), TGA to WebP; MIT notice in LICENSE-rocketbox.txt",
    };
  }

  const built: { name: string; file: string; MB: number }[] = [];
  for (const name of names) {
    const avatar = avatars.get(name);
    const file = `${avatar ? avatar.name : name}.glb`;
    const out = join(dir, file);
    const raw = partPath(out, ".blender.glb");
    const stagedOut = partPath(out, ".glb");
    try {
      const entry = avatar ? await makeRocketbox(avatar, raw) : makeHuman(name, raw);
      const person = await io.read(raw);
      await optimizeCastDocument(person);
      if (texture) {
        await person.transform(
          textureCompress({ encoder: sharp, targetFormat: "webp", resize: [texture, texture] }),
        );
        entry.changes += `; textures shrunk to at most ${texture} px`;
      }
      await person.transform(meshopt({ encoder: MeshoptEncoder, level: "high" }));
      await io.write(stagedOut, person);
      renameWithRetrySync(stagedOut, out);
      ledger[file] = entry;
      writeAtomic(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
      built.push({
        name,
        file: `assets/public/cast/${file}`,
        MB: +(statSync(out).size / 1e6).toFixed(1),
      });
      if (!values.json) console.log(`wrote assets/public/cast/${file} (${built.at(-1)!.MB} MB)`);
    } finally {
      rmSync(raw, { force: true, maxRetries: 6, retryDelay: 50 });
      rmSync(stagedOut, { force: true, maxRetries: 6, retryDelay: 50 });
    }
  }
  if (values.json)
    console.log(JSON.stringify({ built, ledger: "assets/public/cast/SOURCES.json" }));
  else {
    const rocketbox = built.find((p) => avatars.has(p.name));
    const calls = [];
    if (rocketbox)
      calls.push(
        `castPerson("${rocketbox.file.replace("assets/public/", "")}", { realism: { groomHair: true } })${built.filter((p) => avatars.has(p.name)).length > 1 ? " (the same look for each Rocketbox person)" : ""}`,
      );
    if (built.some((p) => !avatars.has(p.name))) calls.push('castPerson("cast/<name>.glb")');
    console.log(
      `next: ${calls.join(" and ")}, then perform (real-actor/perform); look with bun run render stills`,
    );
  }
}

if (import.meta.main) {
  try {
    await runRealCast();
  } catch (err) {
    if (err instanceof CliFailError) process.exit(err.exitCode);
    throw err;
  }
}
