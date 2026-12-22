import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { Accessor, type Animation, type Material, type Node, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { getBounds } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import sharp from "sharp";

import {
  type ClipFacts,
  clipFacts,
  factsLine,
  type RigNode,
  rigClipFacts,
  type RigTrack,
} from "../../packages/real-actor/src/clip-facts";

type Size = [number, number, number];
type Bounds = { size: Size | null; min: Size | null; max: Size | null };
const EMPTY_BOUNDS: Bounds = { size: null, min: null, max: null };

export interface ModelParts {
  size: Size | null;
  min: Size | null;
  max: Size | null;
  parts: { name: string; size: Size | null; min: Size | null; max: Size | null; meshes: number }[];
  materials: { name: string; maps: string[] }[];
  skins: { joints: number; root: string }[];
  shapes: number;
  clips: { name: string; seconds: number; facts?: ClipFacts }[];
  tris?: number;
  uvs?: string[];
  quantized?: string[];
  textureMB?: number;
}

const threeName = (name: string) => name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");

const r3 = (x: number) => Math.round(x * 1000) / 1000;

const boundsOf = (node: Parameters<typeof getBounds>[0]): Bounds => {
  const raw = getBounds(node);
  const min = raw.min.map(r3) as Size;
  const max = raw.max.map(r3) as Size;
  const size = raw.max.map((hi, axis) => r3(hi - raw.min[axis]!)) as Size;
  return min.every(Number.isFinite) && max.every(Number.isFinite) && size.every(Number.isFinite)
    ? { size, min, max }
    : EMPTY_BOUNDS;
};

const MAPS: [string, (material: Material) => unknown][] = [
  ["baseColor", (m) => m.getBaseColorTexture()],
  ["normal", (m) => m.getNormalTexture()],
  ["metallicRoughness", (m) => m.getMetallicRoughnessTexture()],
  ["occlusion", (m) => m.getOcclusionTexture()],
  ["emissive", (m) => m.getEmissiveTexture()],
];

const meshesUnder = (node: Node): number =>
  (node.getMesh() ? 1 : 0) +
  node.listChildren().reduce((sum, child) => sum + meshesUnder(child), 0);

const hasSkin = (node: Node): boolean =>
  Boolean(node.getSkin()) || node.listChildren().some(hasSkin);

const isLowerLod = (node: Node) => {
  const lod = (node.getExtras() as { lod?: { index?: number } })?.lod?.index;
  return typeof lod === "number" && lod > 0;
};

const hasPrimaryMesh = (node: Node): boolean => {
  if (isLowerLod(node)) return false;
  return Boolean(node.getMesh()) || node.listChildren().some(hasPrimaryMesh);
};

const disposeTree = (node: Node) => {
  for (const child of node.listChildren()) disposeTree(child);
  node.dispose();
};

const COMPONENT_TYPE_NAME: Record<number, string> = {
  [Accessor.ComponentType.BYTE]: "INT8",
  [Accessor.ComponentType.UNSIGNED_BYTE]: "UINT8",
  [Accessor.ComponentType.SHORT]: "INT16",
  [Accessor.ComponentType.UNSIGNED_SHORT]: "UINT16",
  [Accessor.ComponentType.UNSIGNED_INT]: "UINT32",
  [Accessor.ComponentType.FLOAT]: "FLOAT32",
};

const ktx2Dims = (bytes: Uint8Array): { width: number; height: number } | null => {
  if (bytes.length < 28) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const w = view.getUint32(20, true);
  const h = view.getUint32(24, true);
  return w > 0 && h > 0 ? { width: w, height: h } : null;
};

const tracksOf = (clip: Animation, indexOf: Map<Node, number>): RigTrack[] =>
  clip.listChannels().flatMap((channel) => {
    const path = { translation: "position", rotation: "quaternion" }[channel.getTargetPath() as string];
    const sampler = channel.getSampler();
    const times = sampler?.getInput()?.getArray();
    const output = sampler?.getOutput();
    const node = indexOf.get(channel.getTargetNode()!);
    if (!path || !times || !output || node === undefined) return [];
    const [step, first] = sampler!.getInterpolation() === "CUBICSPLINE" ? [3, 1] : [1, 0];
    const values = Array.from(times, (_, k) => output.getElement(k * step + first, [])).flat();
    return [{ node, path: path as RigTrack["path"], times, values }];
  });

async function gltfParts(path: string): Promise<ModelParts> {
  await MeshoptDecoder.ready;
  const doc = await new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.decoder": MeshoptDecoder })
    .read(path);
  const root = doc.getRoot();
  const scenes = root.listScenes();
  const topNodes = scenes.length ? scenes.flatMap((s) => s.listChildren()) : root.listNodes();
  if (topNodes.some(hasPrimaryMesh)) {
    for (const node of root.listNodes()) {
      if (!node.isDisposed() && isLowerLod(node)) disposeTree(node);
    }
  }
  const skins = root.listSkins();
  const joints = new Set(skins.flatMap((skin) => skin.listJoints()));
  const scene = root.getDefaultScene() ?? scenes[0];
  const usedMaterials = new Set<Material>();
  const shapeNames = new Set<string>();
  const uvSet = new Set<string>();
  const quantSet = new Set<string>();
  let maxTargets = 0;
  let tris = 0;
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute("POSITION");
      if (idx) tris += Math.floor(idx.getCount() / 3);
      else if (pos) tris += Math.floor(pos.getCount() / 3);
      for (const semantic of prim.listSemantics()) {
        if (semantic.startsWith("TEXCOORD_")) uvSet.add(semantic);
        const acc = prim.getAttribute(semantic);
        if (acc && acc.getComponentType() !== Accessor.ComponentType.FLOAT) {
          const typeName = COMPONENT_TYPE_NAME[acc.getComponentType()] ?? String(acc.getComponentType());
          quantSet.add(`${semantic}:${typeName}`);
        }
      }
      const material = prim.getMaterial();
      if (material) usedMaterials.add(material);
      const targets = prim.listTargets();
      if (targets.length > maxTargets) maxTargets = targets.length;
      for (const target of targets) {
        const name = target.getName();
        if (name) shapeNames.add(name);
      }
    }
  }
  let textureBytes = 0;
  for (const tex of root.listTextures()) {
    const img = tex.getImage();
    if (!img) continue;
    if (tex.getMimeType() === "image/ktx2") {
      const dims = ktx2Dims(img);
      if (dims) textureBytes += dims.width * dims.height * 4;
      continue;
    }
    try {
      const meta = await sharp(img).metadata();
      if (meta.width && meta.height) textureBytes += meta.width * meta.height * 4;
    } catch {}
  }
  const rootBounds = skins.length > 0 || !scene ? EMPTY_BOUNDS : boundsOf(scene);
  const nodes = root.listNodes();
  const indexOf = new Map(nodes.map((node, i) => [node, i]));
  const rig: RigNode[] = nodes.map((node) => ({
    name: node.getName(),
    parent: indexOf.get(node.getParentNode()!) ?? -1,
    position: node.getTranslation(),
    quaternion: node.getRotation(),
    scale: node.getScale(),
  }));
  return {
    ...rootBounds,
    parts: root
      .listNodes()
      .filter((node) => node.getName() && !joints.has(node))
      .map((node) => ({ node, meshes: meshesUnder(node) }))
      .filter(({ meshes }) => meshes > 0)
      .map(({ node, meshes }) => ({
        name: threeName(node.getName()),
        ...(hasSkin(node) ? EMPTY_BOUNDS : boundsOf(node)),
        meshes,
      })),
    materials: root
      .listMaterials()
      .filter((material) => usedMaterials.has(material))
      .map((material) => ({
        name: material.getName(),
        maps: MAPS.filter(([, read]) => read(material)).map(([slot]) => slot),
      })),
    skins: skins.map((skin) => ({
      joints: skin.listJoints().length,
      root: threeName((skin.getSkeleton() ?? skin.listJoints()[0])?.getName() ?? ""),
    })),
    shapes: Math.max(shapeNames.size, maxTargets),
    clips: root.listAnimations().map((clip) => {
      const seconds = Math.max(
        0,
        ...clip.listSamplers().map((sampler) => sampler.getInput()?.getMax([])[0] ?? 0),
      );
      const facts = rigClipFacts(rig, seconds, tracksOf(clip, indexOf));
      return { name: clip.getName(), seconds: r3(seconds), ...(facts ? { facts } : {}) };
    }),
    tris,
    uvs: [...uvSet].sort(),
    quantized: [...quantSet].sort(),
    textureMB: +(textureBytes / 1e6).toFixed(2),
  };
}

type FbxMaterial = {
  name?: string;
  map?: unknown;
  normalMap?: unknown;
  roughnessMap?: unknown;
  metalnessMap?: unknown;
  aoMap?: unknown;
  emissiveMap?: unknown;
  alphaMap?: unknown;
  bumpMap?: unknown;
  specularMap?: unknown;
};

type FbxObject = {
  name: string;
  parent?: FbxObject | null;
  isMesh?: boolean;
  isSkinnedMesh?: boolean;
  isBone?: boolean;
  children: FbxObject[];
  material?: FbxMaterial | FbxMaterial[];
  morphTargetDictionary?: Record<string, number>;
  skeleton?: { bones: { name: string }[] };
  animations?: { name: string; duration: number; tracks?: { name: string }[] }[];
  traverse: (cb: (o: FbxObject) => void) => void;
};

type ThreeFbx = {
  LoadingManager: new () => { addHandler: (re: RegExp, loader: unknown) => void };
  Texture: new () => unknown;
  Box3: new () => {
    min: { x: number; y: number; z: number };
    max: { x: number; y: number; z: number };
    setFromObject: (o: FbxObject) => {
      min: { x: number; y: number; z: number };
      max: { x: number; y: number; z: number };
      isEmpty: () => boolean;
      getSize: (v: { x: number; y: number; z: number }) => { x: number; y: number; z: number };
    };
  };
  Vector3: new () => { x: number; y: number; z: number };
  FBXLoader: new (manager?: unknown) => { parse: (buf: ArrayBuffer, path: string) => FbxObject };
};

let cachedThreeFbx: Promise<ThreeFbx> | undefined;
const loadThreeFbx = () =>
  (cachedThreeFbx ??= (async () => {
    const req = createRequire(new URL("../../packages/real-actor/package.json", import.meta.url));
    const fbxPath = req.resolve("three/addons/loaders/FBXLoader.js");
    const threePath = resolve(fbxPath, "../../../../build/three.module.js");
    const [threeMod, fbxMod] = await Promise.all([
      import(pathToFileURL(threePath).href),
      import(pathToFileURL(fbxPath).href),
    ]);
    return {
      LoadingManager: threeMod.LoadingManager,
      Texture: threeMod.Texture,
      Box3: threeMod.Box3,
      Vector3: threeMod.Vector3,
      FBXLoader: fbxMod.FBXLoader,
    } as ThreeFbx;
  })());

const FBX_MAPS: [string, (m: FbxMaterial) => unknown][] = [
  ["baseColor", (m) => m.map],
  ["normal", (m) => m.normalMap],
  ["roughness", (m) => m.roughnessMap],
  ["metalness", (m) => m.metalnessMap],
  ["occlusion", (m) => m.aoMap],
  ["emissive", (m) => m.emissiveMap],
  ["alpha", (m) => m.alphaMap],
  ["bump", (m) => m.bumpMap],
  ["specular", (m) => m.specularMap],
];

const fbxMeshesUnder = (obj: FbxObject): number =>
  (obj.isMesh ? 1 : 0) + obj.children.reduce((sum, c) => sum + fbxMeshesUnder(c), 0);

const fbxHasSkin = (obj: FbxObject): boolean =>
  Boolean(obj.isSkinnedMesh) || obj.children.some(fbxHasSkin);

async function fbxParts(path: string): Promise<ModelParts> {
  const { LoadingManager, Texture, Box3, Vector3, FBXLoader } = await loadThreeFbx();
  const manager = new LoadingManager();
  const stub = {
    path: "",
    setPath(p: string) {
      stub.path = p;
      return stub;
    },
    load: () => new Texture(),
  };
  manager.addHandler(/.*/, stub);
  const bytes = readFileSync(path);
  const rig = new FBXLoader(manager).parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    "",
  );
  const boxBounds = (obj: FbxObject): Bounds => {
    const box = new Box3().setFromObject(obj);
    if (box.isEmpty()) return EMPTY_BOUNDS;
    const v = box.getSize(new Vector3());
    const min: Size = [r3(box.min.x), r3(box.min.y), r3(box.min.z)];
    const max: Size = [r3(box.max.x), r3(box.max.y), r3(box.max.z)];
    const size: Size = [r3(v.x), r3(v.y), r3(v.z)];
    return min.every(Number.isFinite) && max.every(Number.isFinite) && size.every(Number.isFinite)
      ? { size, min, max }
      : EMPTY_BOUNDS;
  };
  const parts: ModelParts["parts"] = [];
  const materials = new Map<string, string[]>();
  const skinsMap = new Map<string, { joints: number; root: string }>();
  const bones: FbxObject[] = [];
  const shapeNames = new Set<string>();
  rig.traverse((obj) => {
    if (obj.isBone) bones.push(obj);
    if (obj !== rig && obj.name && !obj.isBone) {
      const meshes = fbxMeshesUnder(obj);
      if (meshes > 0)
        parts.push({
          name: threeName(obj.name),
          ...(fbxHasSkin(obj) ? EMPTY_BOUNDS : boxBounds(obj)),
          meshes,
        });
    }
    if (obj.isMesh && obj.morphTargetDictionary) {
      for (const name of Object.keys(obj.morphTargetDictionary)) shapeNames.add(name);
    }
    if (obj.isMesh && obj.material) {
      for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
        const key = m.name ?? "";
        if (!materials.has(key))
          materials.set(
            key,
            FBX_MAPS.filter(([, read]) => read(m)).map(([slot]) => slot),
          );
      }
    }
    if (obj.isSkinnedMesh && obj.skeleton) {
      const rootName = threeName(obj.skeleton.bones[0]?.name ?? "");
      const joints = obj.skeleton.bones.length;
      skinsMap.set(`${joints}:${rootName}`, { joints, root: rootName });
    }
  });
  if (skinsMap.size === 0 && bones.length > 0) {
    const rootBone = bones.find((b) => !b.parent?.isBone) ?? bones[0]!;
    const rootName = threeName(rootBone.name);
    skinsMap.set(`${bones.length}:${rootName}`, { joints: bones.length, root: rootName });
  }
  const skins = [...skinsMap.values()];
  const rootBounds = skins.length > 0 ? EMPTY_BOUNDS : boxBounds(rig);
  return {
    ...rootBounds,
    parts,
    materials: [...materials.entries()].map(([name, maps]) => ({ name, maps })),
    skins,
    shapes: shapeNames.size,
    clips: (rig.animations ?? []).map((clip) => {
      let facts: ClipFacts | undefined;
      if (clip.tracks?.some((t) => t.name === "mixamorigHips.position")) {
        try {
          facts = clipFacts(
            clip as Parameters<typeof clipFacts>[0],
            rig as Parameters<typeof clipFacts>[1],
          );
        } catch {}
      }
      return {
        name: clip.name,
        seconds: r3(clip.duration),
        ...(facts ? { facts } : {}),
      };
    }),
  };
}

export const modelParts = (path: string): Promise<ModelParts> =>
  /\.fbx$/i.test(path) ? fbxParts(path) : gltfParts(path);

const metres = (size: Size | null, rigged: boolean) =>
  size ? `${size.join(" x ")} m` : rigged ? "rigged" : "no geometry";

const boundsNote = (min: Size | null, max: Size | null) =>
  min && max ? ` at [${min.join(", ")}]..[${max.join(", ")}]` : "";

export function partsText(model: ModelParts, limit = 80): string {
  const rigged = model.skins.length > 0;
  const shared = new Map<string, number>();
  for (const part of model.parts) shared.set(part.name, (shared.get(part.name) ?? 0) + 1);
  const shown = model.parts.slice(0, limit);
  const namesHint = rigged
    ? "(names as three.js gives them: getObjectByName):"
    : "(names as three.js gives them: pass to pickPart / getObjectByName):";
  return [
    model.parts.length
      ? `${model.parts.length} named parts, whole model ${metres(model.size, rigged)}${boundsNote(model.min, model.max)} ${namesHint}`
      : "",
    ...shown.map((part) => {
      const twins = shared.get(part.name)!;
      return `  ${part.name}  ${metres(part.size, rigged)}${boundsNote(part.min, part.max)}${part.meshes > 1 ? `, ${part.meshes} meshes` : ""}${twins > 1 ? ` (${twins} parts share this name: three.js adds _1, _2 in load order, so pick one by its position)` : ""}`;
    }),
    model.parts.length > limit
      ? `  and ${model.parts.length - limit} more: --all lists every part`
      : "",
    model.materials.length ? `${model.materials.length} materials:` : "",
    ...model.materials.map(
      (material) =>
        `  ${material.name || "(unnamed)"}  ${material.maps.length ? material.maps.join(", ") : "flat colour, no textures"}`,
    ),
    ...new Set(
      model.skins.map((skin) => `skin: ${skin.joints} bones, root ${skin.root || "(unnamed)"}`),
    ),
    model.shapes > 0 || (rigged && model.parts.length > 0) ? `shapes: ${model.shapes}` : "",
    model.clips.length ? `${model.clips.length} clips:` : "no clips",
    ...model.clips.map(
      (clip) =>
        `  ${clip.name}  ${clip.seconds} s${clip.facts ? `  (${factsLine(clip.facts)})` : ""}`,
    ),
    ...(model.tris !== undefined
      ? [
          `mesh: ${model.tris} tris${model.uvs?.length ? `, UVs ${model.uvs.join(", ")}` : ""}${model.quantized?.length ? `, quantized ${model.quantized.join(", ")}` : ""}${model.textureMB !== undefined ? `, decoded textures ~${model.textureMB.toFixed(1)} MB` : ""}`,
        ]
      : []),
  ]
    .filter(Boolean)
    .join("\n");
}
