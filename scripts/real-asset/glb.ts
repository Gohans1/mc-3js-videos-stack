import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { type Document, Logger, type Node, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import {
  dedup,
  meshopt,
  metalRough,
  prune,
  simplify,
  textureCompress,
  type TextureCompressOptions,
  weld,
} from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

export const SPEC_GLOSS = "KHR_materials_pbrSpecularGlossiness";
export const METAL_ROUGH_CHANGE =
  "specular-glossiness materials converted to metal-roughness (glTF-Transform metalRough)";
export const SLIM_ERROR = 0.001;
export const SLIM_TEXTURE = 2048;

const SLIM_WEBP: TextureCompressOptions = {
  encoder: sharp,
  targetFormat: "webp",
  resize: [SLIM_TEXTURE, SLIM_TEXTURE],
};

const io = async () => {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  return new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.ERROR))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      "meshopt.decoder": MeshoptDecoder,
      "meshopt.encoder": MeshoptEncoder,
    });
};

export async function toMetalRough(path: string) {
  const files = await io();
  const doc = await files.read(path);
  if (
    !doc
      .getRoot()
      .listExtensionsUsed()
      .some((e) => e.extensionName === SPEC_GLOSS)
  )
    return false;
  await doc.transform(metalRough());
  await files.write(path, doc);
  return true;
}

const facesOf = (doc: Document) =>
  doc
    .getRoot()
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .reduce(
      (sum, p) => sum + Math.floor((p.getIndices() ?? p.getAttribute("POSITION"))!.getCount() / 3),
      0,
    );

export const SLIMMED = "slimmed with glTF-Transform";
export const slimChange = (faces: number) =>
  `${SLIMMED} (weld, simplify to ${SLIM_ERROR * 100}% error, textures WebP at most ${SLIM_TEXTURE} px, PNG normal maps near-lossless and JPEG ones kept, meshopt): ${faces} triangles`;

export const extensionsUsed = async (path: string): Promise<string[]> =>
  (await (await io()).readAsJSON(path)).json.extensionsUsed ?? [];
export const UNLIT = "KHR_materials_unlit";
export const UNLIT_NOTE =
  "baked lighting (KHR_materials_unlit): three.js draws it with MeshBasicMaterial, so the HDRI, the key light and shadows never touch it; keep it for a far backdrop or pick another model";

const imageFiles = (gltf: string, uris: (string | undefined)[]) =>
  uris
    .filter((uri): uri is string => !!uri && !uri.startsWith("data:"))
    .map((uri) => resolve(dirname(gltf), decodeURIComponent(uri)));

const imagesOfOtherGltfs = (folder: string, except: string) =>
  new Set(
    readdirSync(folder, { recursive: true, encoding: "utf8" })
      .map((f) => join(folder, f))
      .filter((f) => f.endsWith(".gltf") && resolve(f) !== resolve(except))
      .flatMap((f) =>
        imageFiles(
          f,
          (JSON.parse(readFileSync(f, "utf8")).images ?? []).map((i: { uri?: string }) => i.uri),
        ),
      ),
  );

const texturesOf = (doc: Document, path: string) =>
  imageFiles(
    path,
    doc
      .getRoot()
      .listTextures()
      .map((t) => t.getURI()),
  );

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

const stripLowerLods = (doc: Document) => {
  const root = doc.getRoot();
  const scenes = root.listScenes();
  const roots = scenes.length ? scenes.flatMap((s) => s.listChildren()) : root.listNodes();
  if (!roots.some(hasPrimaryMesh)) return;
  for (const node of root.listNodes()) {
    if (!node.isDisposed() && isLowerLod(node)) disposeTree(node);
  }
};

export async function slimModel(path: string, folder = dirname(path)) {
  await MeshoptSimplifier.ready;
  const files = await io();
  const doc = await files.read(path);
  const imagesBefore = texturesOf(doc, path);
  const facesBefore = facesOf(doc);
  const bytesBefore = statSync(path).size;
  stripLowerLods(doc);
  await doc.transform(
    dedup(),
    prune({ keepLeaves: true }),
    weld(),
    simplify({ simplifier: MeshoptSimplifier, error: SLIM_ERROR }),
    textureCompress({ ...SLIM_WEBP, slots: /^(?!normalTexture$)/ }),
    textureCompress({ ...SLIM_WEBP, slots: /^normalTexture$/, formats: /png/, nearLossless: true }),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  await files.write(path, doc);
  const kept = new Set([...texturesOf(doc, path), ...imagesOfOtherGltfs(folder, path)]);
  for (const image of imagesBefore) if (!kept.has(image)) rmSync(image, { force: true });
  return {
    facesBefore,
    facesAfter: facesOf(doc),
    bytesBefore,
    bytesAfter: statSync(path).size,
  };
}

type Mat4 = number[];

const isFiniteNums = (v: unknown, len: number): v is number[] =>
  Array.isArray(v) &&
  v.length === len &&
  v.every((n) => typeof n === "number" && Number.isFinite(n));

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

const compose = (t?: unknown, r?: unknown, s?: unknown): Mat4 => {
  const tr = isFiniteNums(t, 3) ? t : [0, 0, 0];
  const [x, y, z, w] = isFiniteNums(r, 4) ? r : [0, 0, 0, 1];
  const sc = isFiniteNums(s, 3) ? s : [1, 1, 1];
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sc[0]!,
    2 * (x! * y! + z! * w!) * sc[0]!,
    2 * (x! * z! - y! * w!) * sc[0]!,
    0,
    2 * (x! * y! - z! * w!) * sc[1]!,
    (1 - 2 * (x! * x! + z! * z!)) * sc[1]!,
    2 * (y! * z! + x! * w!) * sc[1]!,
    0,
    2 * (x! * z! + y! * w!) * sc[2]!,
    2 * (y! * z! - x! * w!) * sc[2]!,
    (1 - 2 * (x! * x! + y! * y!)) * sc[2]!,
    0,
    tr[0]!,
    tr[1]!,
    tr[2]!,
    1,
  ];
};

export type GlbBounds = {
  min: number[];
  size: number[];
  rigged: boolean;
  clips: string[];
};

export function glbBounds(path: string): GlbBounds | null {
  const buf = readFileSync(path);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) return null;
  const chunkLen = buf.readUInt32LE(12);
  if (20 + chunkLen > buf.length) return null;
  let doc: any;
  try {
    doc = JSON.parse(buf.subarray(20, 20 + chunkLen).toString("utf8"));
  } catch {
    return null;
  }
  const roots = doc?.scenes?.[doc.scene ?? 0]?.nodes;
  if (!Array.isArray(roots) || !Array.isArray(doc.nodes)) return null;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const visited = new Set<number>();
  const visit = (index: unknown, parent: Mat4) => {
    if (typeof index !== "number" || visited.has(index)) return;
    const node = doc.nodes[index];
    if (!node || typeof node !== "object") return;
    visited.add(index);
    const local = isFiniteNums(node.matrix, 16)
      ? node.matrix
      : compose(node.translation, node.rotation, node.scale);
    const world = multiply(parent, local);
    const primitives =
      typeof node.mesh === "number" ? doc.meshes?.[node.mesh]?.primitives : undefined;
    for (const prim of Array.isArray(primitives) ? primitives : []) {
      const posIdx = prim?.attributes?.POSITION;
      const acc = typeof posIdx === "number" ? doc.accessors?.[posIdx] : undefined;
      if (!isFiniteNums(acc?.min, 3) || !isFiniteNums(acc?.max, 3)) continue;
      const { min, max } = acc;
      for (let c = 0; c < 8; c++) {
        const p = [c & 1 ? max[0]! : min[0]!, c & 2 ? max[1]! : min[1]!, c & 4 ? max[2]! : min[2]!];
        for (let k = 0; k < 3; k++) {
          const v =
            world[k]! * p[0]! + world[4 + k]! * p[1]! + world[8 + k]! * p[2]! + world[12 + k]!;
          if (!Number.isFinite(v)) continue;
          lo[k] = Math.min(lo[k]!, v);
          hi[k] = Math.max(hi[k]!, v);
        }
      }
    }
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child, world);
  };
  for (const root of roots) visit(root, compose());
  if (!lo.every(Number.isFinite) || !hi.every(Number.isFinite)) return null;
  const clips: string[] = (Array.isArray(doc.animations) ? doc.animations : []).map(
    (clip: { name?: string }, i: number) => clip?.name ?? `clip ${i}`,
  );
  return { min: lo, size: hi.map((h, k) => h - lo[k]!), rigged: Boolean(doc.skins?.length), clips };
}
