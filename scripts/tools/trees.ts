import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import {
  type Accessor,
  Document,
  type Material,
  NodeIO,
  type Primitive,
} from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { copyToDocument, prune, textureCompress } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

export interface TreeSoup {
  pos: Float32Array;
  norm: Float32Array;
  uv: Float32Array;
  col: Float32Array;
  index: Uint32Array;
}

export function readPrimitiveSoup(prim: Primitive): TreeSoup | null {
  const posAcc = prim.getAttribute("POSITION");
  if (!posAcc) return null;
  const posArr = posAcc.getArray();
  if (!(posArr instanceof Float32Array)) return null;
  const count = posAcc.getCount();

  const normAcc = prim.getAttribute("NORMAL");
  const normArr = normAcc?.getArray();
  const norm =
    normArr instanceof Float32Array && normArr.length === count * 3
      ? new Float32Array(normArr)
      : new Float32Array(count * 3);
  if (!normArr) {
    for (let i = 0; i < count; i++) norm[i * 3 + 1] = 1;
  }

  const uvAcc = prim.getAttribute("TEXCOORD_0");
  const uvArr = uvAcc?.getArray();
  const uv =
    uvArr instanceof Float32Array && uvArr.length === count * 2
      ? new Float32Array(uvArr)
      : new Float32Array(count * 2);

  const colAcc = prim.getAttribute("COLOR_0");
  const colArr = colAcc?.getArray();
  const col = new Float32Array(count * 4);
  if (colArr instanceof Float32Array && colArr.length === count * 4) {
    col.set(colArr);
  } else if (colArr instanceof Float32Array && colArr.length === count * 3) {
    for (let i = 0; i < count; i++) {
      col[i * 4] = colArr[i * 3]!;
      col[i * 4 + 1] = colArr[i * 3 + 1]!;
      col[i * 4 + 2] = colArr[i * 3 + 2]!;
      col[i * 4 + 3] = 1;
    }
  } else {
    col.fill(1);
  }

  const idxAcc = prim.getIndices();
  let index: Uint32Array;
  if (idxAcc) {
    const rawIdx = idxAcc.getArray()!;
    index = new Uint32Array(rawIdx.length);
    for (let i = 0; i < rawIdx.length; i++) index[i] = rawIdx[i]!;
  } else {
    index = new Uint32Array(count);
    for (let i = 0; i < count; i++) index[i] = i;
  }

  return { pos: new Float32Array(posArr), norm, uv, col, index };
}

export function compactSoup(s: TreeSoup): TreeSoup {
  const count = Math.floor(s.pos.length / 3);
  const remap = new Int32Array(count).fill(-1);
  let nextId = 0;
  for (let i = 0; i < s.index.length; i++) {
    const v = s.index[i]!;
    if (remap[v] === -1) remap[v] = nextId++;
  }
  const pos = new Float32Array(nextId * 3);
  const norm = new Float32Array(nextId * 3);
  const uv = new Float32Array(nextId * 2);
  const col = new Float32Array(nextId * 4);
  for (let v = 0; v < count; v++) {
    const dst = remap[v]!;
    if (dst === -1) continue;
    pos.set(s.pos.subarray(v * 3, v * 3 + 3), dst * 3);
    norm.set(s.norm.subarray(v * 3, v * 3 + 3), dst * 3);
    uv.set(s.uv.subarray(v * 2, v * 2 + 2), dst * 2);
    col.set(s.col.subarray(v * 4, v * 4 + 4), dst * 4);
  }
  const index = new Uint32Array(s.index.length);
  for (let i = 0; i < s.index.length; i++) index[i] = remap[s.index[i]!]!;
  return { pos, norm, uv, col, index };
}

export async function simplifySoup(s: TreeSoup, ratio: number): Promise<TreeSoup> {
  const clamped = Math.max(0.01, Math.min(1.0, ratio));
  if (clamped >= 0.999) return compactSoup(s);
  await MeshoptSimplifier.ready;
  const targetCount = Math.max(12, Math.floor((s.index.length / 3) * clamped) * 3);
  const [simplified] = MeshoptSimplifier.simplify(
    s.index,
    s.pos,
    3,
    targetCount,
    0.04,
    ["LockBorder"],
  );
  if (!simplified || simplified.length < 3) return compactSoup(s);
  return compactSoup({
    pos: s.pos,
    norm: s.norm,
    uv: s.uv,
    col: s.col,
    index: simplified,
  });
}

export function groundRoots(s: TreeSoup, rootHeightThreshold = 0.08): TreeSoup {
  const pos = new Float32Array(s.pos);
  const vCount = Math.floor(pos.length / 3);
  if (vCount === 0) return s;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const y = pos[i * 3 + 1]!;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const height = Math.max(0.001, maxY - minY);
  const cutoff = minY + height * rootHeightThreshold;
  for (let i = 0; i < vCount; i++) {
    const idx = i * 3 + 1;
    const y = pos[idx]!;
    if (y <= cutoff) {
      pos[idx] = 0;
    } else {
      pos[idx] = y - minY;
    }
  }
  return { ...s, pos };
}

export function computeVoxelAo(s: TreeSoup, gridRes = 24): TreeSoup {
  const res = Math.max(8, Math.min(48, Math.floor(gridRes)));
  const vCount = Math.floor(s.pos.length / 3);
  if (vCount === 0) return s;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const x = s.pos[i * 3]!;
    const y = s.pos[i * 3 + 1]!;
    const z = s.pos[i * 3 + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const spanX = Math.max(1e-3, maxX - minX);
  const spanY = Math.max(1e-3, maxY - minY);
  const spanZ = Math.max(1e-3, maxZ - minZ);
  const occ = new Uint8Array(res * res * res);

  const cellOf = (x: number, y: number, z: number): [number, number, number] => [
    Math.max(0, Math.min(res - 1, Math.floor(((x - minX) / spanX) * (res - 1)))),
    Math.max(0, Math.min(res - 1, Math.floor(((y - minY) / spanY) * (res - 1)))),
    Math.max(0, Math.min(res - 1, Math.floor(((z - minZ) / spanZ) * (res - 1)))),
  ];

  for (let i = 0; i < vCount; i++) {
    const [gx, gy, gz] = cellOf(s.pos[i * 3]!, s.pos[i * 3 + 1]!, s.pos[i * 3 + 2]!);
    occ[(gz * res + gy) * res + gx] = 1;
  }

  const col = new Float32Array(s.col);
  for (let i = 0; i < vCount; i++) {
    const [gx, gy, gz] = cellOf(s.pos[i * 3]!, s.pos[i * 3 + 1]!, s.pos[i * 3 + 2]!);
    let hits = 0;
    let total = 0;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dy = 0; dy <= 3; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          const nx = gx + dx;
          const ny = gy + dy;
          const nz = gz + dz;
          total += 1;
          if (nx >= 0 && nx < res && ny >= 0 && ny < res && nz >= 0 && nz < res) {
            if (occ[(nz * res + ny) * res + nx]) hits += 1;
          }
        }
      }
    }
    const ao = Math.max(0.32, 1.0 - (hits / Math.max(1, total)) * 0.85);
    col[i * 4] = col[i * 4]! * ao;
    col[i * 4 + 1] = col[i * 4 + 1]! * ao;
    col[i * 4 + 2] = col[i * 4 + 2]! * ao;
  }
  return { ...s, col };
}

function writeSoupToPrimitive(doc: Document, prim: Primitive, s: TreeSoup): void {
  const buf = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const makeAcc = (
    name: string,
    type: Parameters<Accessor["setType"]>[0],
    arr: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>,
  ): Accessor => {
    return doc.createAccessor(name).setType(type).setArray(arr).setBuffer(buf);
  };
  prim.setAttribute("POSITION", makeAcc("POSITION", "VEC3", new Float32Array(s.pos)));
  prim.setAttribute("NORMAL", makeAcc("NORMAL", "VEC3", new Float32Array(s.norm)));
  prim.setAttribute("TEXCOORD_0", makeAcc("TEXCOORD_0", "VEC2", new Float32Array(s.uv)));
  prim.setAttribute("COLOR_0", makeAcc("COLOR_0", "VEC4", new Float32Array(s.col)));
  prim.setIndices(makeAcc("INDICES", "SCALAR", new Uint32Array(s.index)));
}

export async function bakeTreeDocument(
  inDoc: Document,
  opts: {
    ratio: number;
    groundRoots?: boolean;
    ao?: boolean;
    aoRes?: number;
    webpQuality?: number;
  },
): Promise<{ doc: Document; trianglesBefore: number; trianglesAfter: number }> {
  const outDoc = new Document();
  const rootScene = outDoc.createScene("Scene");
  outDoc.getRoot().setDefaultScene(rootScene);
  const srcScene = inDoc.getRoot().getDefaultScene() ?? inDoc.getRoot().listScenes()[0];
  if (srcScene) {
    copyToDocument(outDoc, inDoc, [srcScene]);
  }
  const copiedScene = outDoc.getRoot().listScenes().find((s) => s !== rootScene);
  if (copiedScene) {
    for (const child of copiedScene.listChildren()) {
      rootScene.addChild(child);
    }
    copiedScene.dispose();
  }

  let trianglesBefore = 0;
  let trianglesAfter = 0;
  for (const mesh of outDoc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const soup = readPrimitiveSoup(prim);
      if (!soup) continue;
      trianglesBefore += Math.floor(soup.index.length / 3);
      let next = await simplifySoup(soup, opts.ratio);
      if (opts.groundRoots) next = groundRoots(next);
      if (opts.ao) next = computeVoxelAo(next, opts.aoRes ?? 24);
      trianglesAfter += Math.floor(next.index.length / 3);
      writeSoupToPrimitive(outDoc, prim, next);
      const mat: Material | null = prim.getMaterial();
      if (mat && opts.ao && !mat.getDoubleSided()) {
        mat.setDoubleSided(true);
      }
    }
  }

  await outDoc.transform(prune());
  if ((opts.webpQuality ?? 92) > 0 && outDoc.getRoot().listTextures().length > 0) {
    await outDoc.transform(
      textureCompress({
        encoder: sharp,
        targetFormat: "webp",
        quality: opts.webpQuality ?? 92,
      }),
    );
  }
  return { doc: outDoc, trianglesBefore, trianglesAfter };
}

export async function bakeTrees({
  input,
  outputs,
  ...opts
}: {
  input: string;
  outputs: { path: string; ratio: number }[];
  groundRoots: boolean;
  ao: boolean;
  aoRes: number;
  webpQuality: number;
}) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const source = await io.read(input);
  const made = [];
  for (const { path, ratio } of outputs) {
    const { doc, ...triangles } = await bakeTreeDocument(source, { ratio, ...opts });
    mkdirSync(dirname(path), { recursive: true });
    await io.write(path, doc);
    made.push({ path, ratio, ...triangles });
  }
  return { outputs: made };
}
