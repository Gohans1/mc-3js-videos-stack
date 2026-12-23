import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";

import { type Accessor, type Document, Logger, type Node, NodeIO, Primitive } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import {
  compactPrimitive,
  dedup,
  dequantize,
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

import { parseJsonSafe, partPath, renameWithRetrySync } from "./ledger";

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

const writeDocumentAtomic = async (files: NodeIO, path: string, doc: Document) => {
  if (extname(path).toLowerCase() !== ".glb") {
    await files.write(path, doc);
    return;
  }
  const tmp = partPath(path, ".glb");
  try {
    await files.write(tmp, doc);
    renameWithRetrySync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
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
  await writeDocumentAtomic(files, path, doc);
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
      .flatMap((f) => {
        try {
          const parsed = parseJsonSafe<{ images?: { uri?: string }[] }>(readFileSync(f, "utf8"));
          return imageFiles(
            f,
            (parsed.images ?? []).map((i) => i.uri),
          );
        } catch {
          return [];
        }
      }),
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

const DETAIL_JOINT_RE = /head|jaw|eye|hand|thumb|index|middle|ring|pinky|finger/i;
const DETAIL_MESH_RE = /head|eye|hair|hand|finger|glass|visor/i;

export function computeRigSignature(doc: Document): string {
  const root = doc.getRoot();
  const skins = root.listSkins().map((skin) => {
    const joints = skin.listJoints();
    const jointIdx = new Map<Node, number>();
    joints.forEach((joint, idx) => jointIdx.set(joint, idx));
    return {
      skeleton: skin.getSkeleton()?.getName().trim() ?? null,
      joints: joints.map((joint) => {
        const parent = joint.getParentNode();
        const children = joint
          .listChildren()
          .map((child) => jointIdx.get(child))
          .filter((idx): idx is number => idx !== undefined)
          .sort((a, b) => a - b);
        return {
          name: joint.getName().trim(),
          parent: parent ? (jointIdx.get(parent) ?? null) : null,
          children,
        };
      }),
    };
  });
  return createHash("sha256").update(JSON.stringify(skins)).digest("hex");
}

const PROTECT_SEAM = 2;

const protectUvSeams = (position: Accessor, uv: Accessor, locks: Uint8Array) => {
  const at = Array.from({ length: position.getCount() }, (_, i) => position.getElement(i, []).join());
  const uvAt = new Map<string, string>();
  const seams = new Set<string>();
  at.forEach((key, i) => {
    const here = uv.getElement(i, []).join();
    if ((uvAt.get(key) ?? here) !== here) seams.add(key);
    uvAt.set(key, here);
  });
  at.forEach((key, i) => {
    if (seams.has(key)) locks[i]! |= PROTECT_SEAM;
  });
};

export async function simplifyWithAttributes(
  doc: Document,
  opts: {
    targetRatio?: number;
    targetTriangles?: number;
    detailMultiplier?: number;
    error?: number;
    acrossSeams?: boolean;
  } = {},
): Promise<{ usedAttributeSimplifier: boolean; facesBefore: number; facesAfter: number }> {
  await MeshoptSimplifier.ready;
  const facesBefore = facesOf(doc);
  const error = opts.error ?? SLIM_ERROR;
  const plain = async () => {
    const ratio = opts.targetTriangles === undefined ? 0 : opts.targetTriangles / facesBefore;
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, error, ratio }));
    return { usedAttributeSimplifier: false, facesBefore, facesAfter: facesOf(doc) };
  };
  if (typeof MeshoptSimplifier.simplifyWithAttributes !== "function" || facesBefore === 0) {
    return plain();
  }

  const root = doc.getRoot();
  const nodes = root.listNodes();
  type PartSpec = {
    primitive: Primitive;
    indices: Uint32Array;
    regions: Uint8Array;
    counts: [number, number];
    triangles: number;
    locks: Uint8Array;
  };
  const parts: PartSpec[] = [];

  for (const mesh of root.listMeshes()) {
    const meshSkins = nodes
      .filter((n) => n.getMesh() === mesh && n.getSkin())
      .map((n) => n.getSkin()!);
    const faceOrHandMasks = meshSkins.map((skin) =>
      skin.listJoints().map((joint) => DETAIL_JOINT_RE.test(joint.getName())),
    );
    for (const primitive of mesh.listPrimitives()) {
      const pos = primitive.getAttribute("POSITION");
      if (primitive.getMode() !== Primitive.Mode.TRIANGLES || !pos) {
        return plain();
      }
      const posArr = pos.getArray();
      if (!(posArr instanceof Float32Array)) {
        return plain();
      }
      const rawIdx = primitive.getIndices()?.getArray();
      const indices =
        rawIdx instanceof Uint32Array
          ? rawIdx
          : rawIdx
            ? Uint32Array.from(rawIdx)
            : Uint32Array.from({ length: pos.getCount() }, (_, i) => i);
      const triangles = Math.floor(indices.length / 3);
      if (triangles === 0) continue;

      const joints = primitive.getAttribute("JOINTS_0");
      const weights = primitive.getAttribute("WEIGHTS_0");
      const detail = new Uint8Array(pos.getCount());
      if (joints && weights && faceOrHandMasks.length > 0) {
        const ji: number[] = [];
        const wt: number[] = [];
        for (let i = 0; i < detail.length; i++) {
          joints.getElement(i, ji);
          weights.getElement(i, wt);
          const isDetail = faceOrHandMasks.some(
            (mask) => wt.reduce((sum, w, k) => sum + (mask[ji[k] ?? -1] ? w : 0), 0) >= 0.55,
          );
          detail[i] = isDetail ? 1 : 0;
        }
      } else if (DETAIL_MESH_RE.test(mesh.getName())) {
        detail.fill(1);
      }

      const counts: [number, number] = [0, 0];
      const regions = new Uint8Array(triangles);
      const usage = new Uint8Array(detail.length);
      for (let t = 0; t < triangles; t++) {
        const a = indices[3 * t]!;
        const b = indices[3 * t + 1]!;
        const c = indices[3 * t + 2]!;
        const region = detail[a]! + detail[b]! + detail[c]! >= 2 ? 1 : 0;
        regions[t] = region;
        counts[region]++;
        usage[a] = (usage[a] ?? 0) | (1 << region);
        usage[b] = (usage[b] ?? 0) | (1 << region);
        usage[c] = (usage[c] ?? 0) | (1 << region);
      }
      const locks = new Uint8Array(usage.length);
      for (let i = 0; i < usage.length; i++) locks[i] = usage[i] === 3 ? 1 : 0;
      parts.push({ primitive, indices, regions, counts, triangles, locks });
    }
  }

  const total = parts.reduce((sum, p) => sum + p.triangles, 0);
  if (total === 0) {
    return { usedAttributeSimplifier: false, facesBefore, facesAfter: facesBefore };
  }
  const detailMultiplier = opts.detailMultiplier ?? 2.5;
  const target = Math.max(
    1,
    opts.targetTriangles ?? Math.round(total * (opts.targetRatio ?? 0.5)),
  );
  if (total <= target) {
    return { usedAttributeSimplifier: true, facesBefore, facesAfter: facesBefore };
  }

  const minRegionTris = Math.min(96, Math.max(4, Math.floor(target / Math.max(1, parts.length * 4))));
  const allowance = (n: number, region: number, multiplier: number) =>
    Math.min(
      n,
      Math.max(Math.min(minRegionTris, n), Math.round(n * multiplier * (region ? detailMultiplier : 1))),
    );
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const needed = parts.reduce(
      (sum, p) => sum + allowance(p.counts[0], 0, mid) + allowance(p.counts[1], 1, mid),
      0,
    );
    if (needed > target) hi = mid;
    else lo = mid;
  }

  try {
    for (const { primitive, indices, regions, counts, triangles, locks } of parts) {
      const pos = primitive.getAttribute("POSITION")!;
      const posArr = pos.getArray() as Float32Array;
      const normal = primitive.getAttribute("NORMAL");
      const uv = primitive.getAttribute("TEXCOORD_0");
      const n = pos.getCount();
      if (opts.acrossSeams && uv) protectUvSeams(pos, uv, locks);
      const channels = [...(normal ? [normal] : []), ...(uv ? [uv] : [])];
      const importance = [...(normal ? [0.2, 0.2, 0.2] : []), ...(uv ? [0.55, 0.55] : [])];
      if (!importance.length) importance.push(0);
      const stride = importance.length;
      const attrs = new Float32Array(n * stride);
      const v: number[] = [];
      let offset = 0;
      for (const acc of channels) {
        const size = acc.getElementSize();
        for (let i = 0; i < n; i++) {
          acc.getElement(i, v);
          for (let k = 0; k < size; k++) attrs[i * stride + offset + k] = v[k] ?? 0;
        }
        offset += size;
      }

      const split: [Uint32Array, Uint32Array] = [
        new Uint32Array(3 * counts[0]),
        new Uint32Array(3 * counts[1]),
      ];
      const at = [0, 0];
      for (let t = 0; t < triangles; t++) {
        const r = regions[t]!;
        split[r]![at[r]!++] = indices[3 * t]!;
        split[r]![at[r]!++] = indices[3 * t + 1]!;
        split[r]![at[r]!++] = indices[3 * t + 2]!;
      }

      const out = split.map((ids, r) => {
        if (!ids.length) return ids;
        const budget = 3 * allowance(counts[r]!, r, lo);
        if (budget >= ids.length) return ids;
        return MeshoptSimplifier.simplifyWithAttributes(
          ids,
          posArr,
          3,
          attrs,
          stride,
          importance,
          locks,
          budget,
          error,
          opts.acrossSeams ? ["PreserveFolds", "Permissive"] : ["PreserveFolds"],
        )[0];
      });

      const length = out[0]!.length + out[1]!.length;
      if (length === indices.length) continue;
      const merged = new Uint32Array(length);
      merged.set(out[0]!);
      merged.set(out[1]!, out[0]!.length);
      const old = primitive.getIndices();
      const buf = pos.getBuffer() ?? root.listBuffers()[0] ?? doc.createBuffer();
      primitive.setIndices(doc.createAccessor().setType("SCALAR").setBuffer(buf).setArray(merged));
      if (old && old.listParents().length === 1) old.dispose();
      compactPrimitive(primitive);
    }
    return { usedAttributeSimplifier: true, facesBefore, facesAfter: facesOf(doc) };
  } catch {
    return plain();
  }
}

export async function reduceToTriangles(doc: Document, triangles: number) {
  stripLowerLods(doc);
  await doc.transform(dequantize(), weld());
  return simplifyWithAttributes(doc, { targetTriangles: triangles, error: 1, acrossSeams: true });
}

export async function slimModel(
  path: string,
  folder = dirname(path),
  opts: { preserveRigDetail?: boolean; targetRatio?: number; targetTriangles?: number } = {},
) {
  await MeshoptSimplifier.ready;
  const files = await io();
  const doc = await files.read(path);
  const imagesBefore = texturesOf(doc, path);
  const facesBefore = facesOf(doc);
  const bytesBefore = statSync(path).size;
  stripLowerLods(doc);
  if (opts.preserveRigDetail) {
    await doc.transform(dedup(), prune({ keepLeaves: true }), weld());
    await simplifyWithAttributes(doc, {
      targetRatio: opts.targetRatio,
      targetTriangles: opts.targetTriangles,
      error: SLIM_ERROR,
    });
    await doc.transform(
      textureCompress({ ...SLIM_WEBP, slots: /^(?!normalTexture$)/ }),
      textureCompress({ ...SLIM_WEBP, slots: /^normalTexture$/, formats: /png/, nearLossless: true }),
      meshopt({ encoder: MeshoptEncoder, level: "medium" }),
    );
  } else {
    await doc.transform(
      dedup(),
      prune({ keepLeaves: true }),
      weld(),
      simplify({ simplifier: MeshoptSimplifier, error: SLIM_ERROR }),
      textureCompress({ ...SLIM_WEBP, slots: /^(?!normalTexture$)/ }),
      textureCompress({ ...SLIM_WEBP, slots: /^normalTexture$/, formats: /png/, nearLossless: true }),
      meshopt({ encoder: MeshoptEncoder, level: "medium" }),
    );
  }
  await writeDocumentAtomic(files, path, doc);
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

const NORMALIZED_COMPONENT: Record<number, { divisor: number; signed: boolean }> = {
  5120: { divisor: 127, signed: true },
  5121: { divisor: 255, signed: false },
  5122: { divisor: 32767, signed: true },
  5123: { divisor: 65535, signed: false },
};

const normalizeAccessorBound = (acc: { normalized?: boolean; componentType?: number }, v: number) => {
  if (!acc?.normalized || typeof acc.componentType !== "number") return v;
  const spec = NORMALIZED_COMPONENT[acc.componentType];
  if (!spec) return v;
  const scaled = v / spec.divisor;
  return spec.signed ? Math.max(-1, Math.min(1, scaled)) : Math.max(0, Math.min(1, scaled));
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
      const min = acc.min.map((v: number) => normalizeAccessorBound(acc, v));
      const max = acc.max.map((v: number) => normalizeAccessorBound(acc, v));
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
