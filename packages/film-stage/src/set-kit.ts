import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { metreBox, toFloatAttributes } from "./assets";
import { addMaterialHook } from "./material-hooks";
import { mulberry32 } from "./random";

export interface WallHole {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

export interface WallMaterials {
  outer: THREE.Material;
  inner?: THREE.Material;
  jamb?: THREE.Material;
}

export function box(
  w: number,
  h: number,
  d: number,
  material: THREE.Material | THREE.Material[],
  minCorner: readonly [number, number, number],
  parent?: THREE.Object3D,
): THREE.Mesh {
  const mesh = new THREE.Mesh(metreBox(w, h, d), material);
  mesh.position.set(minCorner[0] + w * 0.5, minCorner[1] + h * 0.5, minCorner[2] + d * 0.5);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (parent) parent.add(mesh);
  return mesh;
}

function resolveWallMaterial(
  material: THREE.Material | WallMaterials,
): THREE.Material | THREE.Material[] {
  if (material instanceof THREE.Material) return material;
  const outer = material.outer;
  const inner = material.inner ?? outer;
  const jamb = material.jamb ?? outer;
  return [jamb, jamb, jamb, jamb, outer, inner];
}

function runOn(piece: THREE.Mesh, a: number, v: number, length: number) {
  const uv = piece.geometry.getAttribute("uv") as THREE.BufferAttribute;
  const position = piece.geometry.getAttribute("position") as THREE.BufferAttribute;
  const normal = piece.geometry.getAttribute("normal") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const along = position.getX(i) + piece.position.x;
    const facing = normal.getZ(i);
    if (Math.abs(normal.getY(i)) > 0.5) uv.setX(i, uv.getX(i) + a);
    else uv.setXY(i, facing > 0.5 ? along : facing < -0.5 ? length - along : uv.getX(i), uv.getY(i) + v);
  }
}

export function wall(
  length: number,
  height: number,
  thick: number,
  material: THREE.Material | WallMaterials,
  holes: readonly WallHole[] = [],
): THREE.Group {
  const group = new THREE.Group();
  group.name = "wall";
  const resolved = resolveWallMaterial(material);
  const clamped = holes
    .map((hole) => ({
      u0: Math.max(0, Math.min(length, hole.u0)),
      u1: Math.max(0, Math.min(length, hole.u1)),
      v0: Math.max(0, Math.min(height, hole.v0)),
      v1: Math.max(0, Math.min(height, hole.v1)),
    }))
    .filter((hole) => hole.u1 - hole.u0 > 1e-5 && hole.v1 - hole.v0 > 1e-5);

  const us = Array.from(
    new Set([0, length, ...clamped.flatMap((hole) => [hole.u0, hole.u1])]),
  ).sort((a, b) => a - b);

  for (let i = 0; i + 1 < us.length; i++) {
    const a = us[i]!;
    const b = us[i + 1]!;
    if (b - a < 1e-5) continue;
    const mid = (a + b) * 0.5;
    const active = clamped
      .filter((hole) => hole.u0 < mid && mid < hole.u1)
      .sort((x, y) => x.v0 - y.v0);
    let v = 0;
    for (const hole of active) {
      if (hole.v0 - v > 1e-5) {
        runOn(box(b - a, hole.v0 - v, thick, resolved, [a, v, 0], group), a, v, length);
      }
      v = Math.max(v, hole.v1);
    }
    if (height - v > 1e-5) {
      runOn(box(b - a, height - v, thick, resolved, [a, v, 0], group), a, v, length);
    }
  }
  return group;
}

export function shadowed<T extends THREE.Object3D>(
  root: T,
  opts: { cast?: boolean; receive?: boolean } = {},
): T {
  const cast = opts.cast ?? true;
  const receive = opts.receive ?? true;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = cast;
      obj.receiveShadow = receive;
    }
  });
  return root;
}

export function hideWithin(
  root: THREE.Object3D,
  lot: THREE.Box3,
  opts: { maxFootprintArea?: number } = {},
): number {
  const maxArea = opts.maxFootprintArea ?? 400;
  const part = new THREE.Box3();
  const size = new THREE.Vector3();
  let hidden = 0;
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    part.setFromObject(obj);
    if (part.isEmpty()) return;
    part.getSize(size);
    if (size.x * size.z < maxArea && part.intersectsBox(lot)) {
      if (obj.visible) hidden++;
      obj.visible = false;
    }
  });
  return hidden;
}

export function carveOut(root: THREE.Object3D, lot: THREE.Box3): number {
  const { min, max } = lot;
  const planes = [
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), min.x),
    new THREE.Plane(new THREE.Vector3(1, 0, 0), -max.x),
    new THREE.Plane(new THREE.Vector3(0, -1, 0), min.y),
    new THREE.Plane(new THREE.Vector3(0, 1, 0), -max.y),
    new THREE.Plane(new THREE.Vector3(0, 0, -1), min.z),
    new THREE.Plane(new THREE.Vector3(0, 0, 1), -max.z),
  ];
  const part = new THREE.Box3();
  const cloned = new Map<THREE.Material, THREE.Material>();
  const replaced = new Set<THREE.Material>();
  let carved = 0;

  const cloneWithPlanes = (mat: THREE.Material): THREE.Material => {
    const existing = cloned.get(mat);
    if (existing) return existing;
    const copy = mat.clone();
    const nextUserData = { ...copy.userData };
    delete nextUserData.shared;
    delete nextUserData.cached;
    copy.userData = nextUserData;
    copy.clippingPlanes = planes;
    copy.clipIntersection = true;
    copy.clipShadows = true;
    cloned.set(mat, copy);
    if (!mat.userData?.shared && !mat.userData?.cached) {
      replaced.add(mat);
    }
    return copy;
  };

  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    part.setFromObject(obj);
    if (part.isEmpty() || !part.intersectsBox(lot)) return;
    obj.material = Array.isArray(obj.material)
      ? obj.material.map(cloneWithPlanes)
      : cloneWithPlanes(obj.material);
    carved++;
  });
  if (replaced.size > 0) {
    const referenced = new Set<THREE.Material>();
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line)) {
        return;
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m) referenced.add(m);
      }
    });
    for (const oldMat of replaced) {
      if (!referenced.has(oldMat)) oldMat.dispose();
    }
  }
  return carved;
}

export function cutFrom(
  pack: THREE.Object3D,
  region: THREE.Box3,
  opts: { centerXZ?: boolean; groundY?: boolean } = {},
): THREE.Group {
  const centerXZ = opts.centerXZ ?? true;
  const groundY = opts.groundY ?? true;
  pack.updateMatrixWorld(true);
  const group = new THREE.Group();
  const bounds = new THREE.Box3();
  const center = new THREE.Vector3();

  pack.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    bounds.setFromObject(obj);
    if (bounds.isEmpty()) return;
    bounds.getCenter(center);
    if (!region.containsPoint(center)) return;
    const copy = obj.clone();
    obj.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
    group.add(copy);
  });

  if (group.children.length === 0) {
    throw new Error(`cutFrom: no mesh centered inside ${JSON.stringify(region)}`);
  }

  group.updateMatrixWorld(true);
  const all = new THREE.Box3().setFromObject(group);
  const shift = new THREE.Vector3(
    centerXZ ? (all.min.x + all.max.x) * 0.5 : 0,
    groundY ? all.min.y : 0,
    centerXZ ? (all.min.z + all.max.z) * 0.5 : 0,
  );
  for (const child of group.children) {
    child.position.sub(shift);
  }
  return shadowed(group);
}

function materialIndexForOffset(
  groups: readonly { start: number; count: number; materialIndex?: number }[],
  offset: number,
): number {
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    if (offset >= g.start && offset < g.start + g.count) return g.materialIndex ?? 0;
  }
  return 0;
}

function buildSubsetGeometry(
  source: THREE.BufferGeometry,
  vertexIndices: readonly number[],
  triMaterialIndices?: readonly number[],
): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const hasGroups = source.groups.length > 0 && triMaterialIndices !== undefined;
  let orderedIndices: readonly number[] = vertexIndices;
  const outGroups: { start: number; count: number; materialIndex: number }[] = [];

  if (hasGroups) {
    const byMat = new Map<number, number[]>();
    const triCount = Math.floor(vertexIndices.length / 3);
    for (let t = 0; t < triCount; t++) {
      const matIdx = triMaterialIndices[t] ?? 0;
      let bucket = byMat.get(matIdx);
      if (!bucket) {
        bucket = [];
        byMat.set(matIdx, bucket);
      }
      bucket.push(vertexIndices[t * 3]!, vertexIndices[t * 3 + 1]!, vertexIndices[t * 3 + 2]!);
    }
    const flat: number[] = [];
    for (const [matIdx, tris] of byMat) {
      if (tris.length === 0) continue;
      outGroups.push({ start: flat.length, count: tris.length, materialIndex: matIdx });
      for (let i = 0; i < tris.length; i++) flat.push(tris[i]!);
    }
    orderedIndices = flat;
  }

  const used: number[] = [];
  const remap = new Map<number, number>();
  const triIndices: number[] = [];

  for (let i = 0; i < orderedIndices.length; i++) {
    const srcIdx = orderedIndices[i]!;
    let nextIdx = remap.get(srcIdx);
    if (nextIdx === undefined) {
      nextIdx = used.length;
      used.push(srcIdx);
      remap.set(srcIdx, nextIdx);
    }
    triIndices.push(nextIdx);
  }

  for (const [name, attr] of Object.entries(source.attributes)) {
    const src = attr as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    const data = new Float32Array(used.length * src.itemSize);
    const dst = new THREE.Float32BufferAttribute(data, src.itemSize);
    for (let i = 0; i < used.length; i++) {
      const u = used[i]!;
      if (src.itemSize >= 1) dst.setX(i, src.getX(u));
      if (src.itemSize >= 2) dst.setY(i, src.getY(u));
      if (src.itemSize >= 3) dst.setZ(i, src.getZ(u));
      if (src.itemSize >= 4) dst.setW(i, src.getW(u));
    }
    out.setAttribute(name, dst);
  }

  out.setIndex(triIndices);
  for (const g of outGroups) out.addGroup(g.start, g.count, g.materialIndex);
  if (used.length > 0) {
    out.computeBoundingBox();
    out.computeBoundingSphere();
  }
  return out;
}

export function stripBelow(root: THREE.Object3D, liftMetres: number): number {
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(root, true);
  if (bounds.isEmpty()) return 0;
  const floor = bounds.min.y + liftMetres;
  const v = new THREE.Vector3();
  const replaced = new Set<THREE.BufferGeometry>();
  let strippedTriangles = 0;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute("position");
    if (!pos) return;
    const index = geo.index;
    const count = index ? index.count : pos.count;
    const keep: number[] = [];
    const keepGroups: number[] = [];
    const hasGroups = geo.groups.length > 0;
    let meshStripped = 0;

    for (let f = 0; f + 2 < count; f += 3) {
      const i0 = index ? index.getX(f) : f;
      const i1 = index ? index.getX(f + 1) : f + 1;
      const i2 = index ? index.getX(f + 2) : f + 2;
      const tri = [i0, i1, i2] as const;
      const hasAbove = tri.some(
        (idx) => v.fromBufferAttribute(pos, idx).applyMatrix4(obj.matrixWorld).y > floor,
      );
      if (hasAbove) {
        keep.push(i0, i1, i2);
        if (hasGroups) keepGroups.push(materialIndexForOffset(geo.groups, f));
      } else {
        meshStripped++;
      }
    }

    if (meshStripped > 0) {
      obj.geometry = buildSubsetGeometry(geo, keep, hasGroups ? keepGroups : undefined);
      if (!geo.userData?.shared && !geo.userData?.cached) {
        replaced.add(geo);
      }
      strippedTriangles += meshStripped;
    }
  });

  if (replaced.size > 0) {
    const referenced = new Set<THREE.BufferGeometry>();
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
        if (obj.geometry) referenced.add(obj.geometry as THREE.BufferGeometry);
      }
    });
    for (const oldGeo of replaced) {
      if (!referenced.has(oldGeo)) oldGeo.dispose();
    }
  }

  return strippedTriangles;
}

export function splitMeshByPredicate(
  mesh: THREE.Mesh,
  keepA: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => boolean,
): { partA: THREE.Mesh; partB: THREE.Mesh } {
  const geo = mesh.geometry as THREE.BufferGeometry;
  const pos = geo.getAttribute("position");
  const index = geo.index;
  const count = index ? index.count : pos ? pos.count : 0;
  const indicesA: number[] = [];
  const indicesB: number[] = [];
  const groupsA: number[] = [];
  const groupsB: number[] = [];
  const hasGroups = geo.groups.length > 0;
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();

  if (pos) {
    for (let f = 0; f + 2 < count; f += 3) {
      const i0 = index ? index.getX(f) : f;
      const i1 = index ? index.getX(f + 1) : f + 1;
      const i2 = index ? index.getX(f + 2) : f + 2;
      va.fromBufferAttribute(pos, i0);
      vb.fromBufferAttribute(pos, i1);
      vc.fromBufferAttribute(pos, i2);
      if (keepA(va, vb, vc)) {
        indicesA.push(i0, i1, i2);
        if (hasGroups) groupsA.push(materialIndexForOffset(geo.groups, f));
      } else {
        indicesB.push(i0, i1, i2);
        if (hasGroups) groupsB.push(materialIndexForOffset(geo.groups, f));
      }
    }
  }

  const makePart = (
    indices: readonly number[],
    matGroups: readonly number[] | undefined,
    suffix: string,
  ): THREE.Mesh => {
    const part = new THREE.Mesh(buildSubsetGeometry(geo, indices, matGroups), mesh.material);
    part.name = `${mesh.name || "part"}-${suffix}`;
    part.position.copy(mesh.position);
    part.quaternion.copy(mesh.quaternion);
    part.scale.copy(mesh.scale);
    part.castShadow = mesh.castShadow;
    part.receiveShadow = mesh.receiveShadow;
    return part;
  };

  return {
    partA: makePart(indicesA, hasGroups ? groupsA : undefined, "a"),
    partB: makePart(indicesB, hasGroups ? groupsB : undefined, "b"),
  };
}

export type GpuResidencyHandle = ((cameraPos: THREE.Vector3) => number) & {
  empty: () => void;
  evictAll: () => void;
};

function isProtectedGeometry(geo: THREE.BufferGeometry | null | undefined): boolean {
  return !geo || Boolean(geo.userData?.shared || geo.userData?.cached);
}

function isProtectedTexture(tex: THREE.Texture): boolean {
  if (tex.isRenderTargetTexture || tex.userData?.shared || tex.userData?.cached || tex.userData?.isImageBitmap) {
    return true;
  }
  const img = (tex.source?.data ?? tex.image) as { close?: unknown } | null | undefined;
  if ((typeof ImageBitmap !== "undefined" && img instanceof ImageBitmap) || typeof img?.close === "function") {
    return true;
  }
  if (
    Object.prototype.hasOwnProperty.call(tex, "dispose") &&
    tex.dispose !== THREE.Texture.prototype.dispose
  ) {
    return true;
  }
  return false;
}

export function gpuResidency(
  root: THREE.Object3D,
  bandCentersX: readonly number[],
): GpuResidencyHandle {
  const disposeAll = (): void => {
    const geometries = new Set<THREE.BufferGeometry>();
    const textures = new Set<THREE.Texture>();
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line)) {
        return;
      }
      const geo = obj.geometry as THREE.BufferGeometry | undefined;
      if (geo && !isProtectedGeometry(geo)) geometries.add(geo);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture && !isProtectedTexture(value)) {
            textures.add(value);
          }
        }
      }
    });
    for (const geo of geometries) geo.dispose();
    for (const tex of textures) tex.dispose();
  };

  if (bandCentersX.length === 0) {
    return Object.assign(() => 0, { empty: disposeAll, evictAll: disposeAll });
  }

  const bandOf = (x: number): number => {
    let bestIdx = 0;
    let bestDist = Math.abs(x - bandCentersX[0]!);
    for (let i = 1; i < bandCentersX.length; i++) {
      const dist = Math.abs(x - bandCentersX[i]!);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const center = new THREE.Vector3();
  let active = -1;

  const release = (keep: number): void => {
    const byBand = bandCentersX.map(() => ({
      geometries: new Set<THREE.BufferGeometry>(),
      textures: new Set<THREE.Texture>(),
    }));
    root.updateMatrixWorld(true);
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line)) {
        return;
      }
      const geometry = obj.geometry as THREE.BufferGeometry;
      if (geometry.getAttribute("position")?.count) {
        if (!geometry.boundingSphere) geometry.computeBoundingSphere();
        center.copy(geometry.boundingSphere!.center).applyMatrix4(obj.matrixWorld);
      } else {
        obj.getWorldPosition(center);
      }
      const band = byBand[bandOf(center.x)]!;
      if (!isProtectedGeometry(geometry)) band.geometries.add(geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture && !isProtectedTexture(value)) {
            band.textures.add(value);
          }
        }
      }
    });

    const kept = byBand[keep]!;
    const evictGeos = new Set<THREE.BufferGeometry>();
    const evictTexs = new Set<THREE.Texture>();
    for (let i = 0; i < byBand.length; i++) {
      if (i === keep) continue;
      const band = byBand[i]!;
      for (const geo of band.geometries) {
        if (!kept.geometries.has(geo)) evictGeos.add(geo);
      }
      for (const tex of band.textures) {
        if (!kept.textures.has(tex)) evictTexs.add(tex);
      }
    }
    for (const geo of evictGeos) geo.dispose();
    for (const tex of evictTexs) tex.dispose();
  };

  const empty = (): void => {
    disposeAll();
    active = -1;
  };

  const handle = ((cameraPos: THREE.Vector3): number => {
    const band = bandOf(cameraPos.x);
    if (band === active) return band;
    active = band;
    release(band);
    return band;
  }) as GpuResidencyHandle;
  handle.empty = empty;
  handle.evictAll = empty;
  return handle;
}

export interface InstancedBoxBatch {
  add: (
    minOrCenter: readonly [number, number, number],
    size: readonly [number, number, number],
    material: THREE.Material,
    opts?: { rotation?: readonly [number, number, number]; centered?: boolean },
  ) => void;
  build: () => THREE.Group;
  dispose: () => void;
}

const WORLD_METRE_UV_MATERIALS = new WeakSet<THREE.Material>();

const WORLD_METRE_UV_SNIPPET = `
#include <uv_vertex>
#ifdef USE_INSTANCING
vec3 instBoxDims = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
vec2 instFaceSpan = abs(normal.x) > 0.5 ? instBoxDims.zy : abs(normal.y) > 0.5 ? instBoxDims.xz : instBoxDims.xy;
#ifdef USE_MAP
vMapUv *= instFaceSpan;
#endif
#ifdef USE_NORMALMAP
vNormalMapUv *= instFaceSpan;
#endif
#ifdef USE_ROUGHNESSMAP
vRoughnessMapUv *= instFaceSpan;
#endif
#ifdef USE_METALNESSMAP
vMetalnessMapUv *= instFaceSpan;
#endif
#ifdef USE_AOMAP
vAoMapUv *= instFaceSpan;
#endif
#endif
`;

function patchWorldMetreUv(material: THREE.Material): void {
  if (WORLD_METRE_UV_MATERIALS.has(material)) return;
  WORLD_METRE_UV_MATERIALS.add(material);
  addMaterialHook(material, {
    id: "world-metre-uv",
    key: "world-metre-uv",
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader.replace(
        "#include <uv_vertex>",
        WORLD_METRE_UV_SNIPPET,
      );
    },
  });
}

interface BatchItem {
  center: [number, number, number];
  size: [number, number, number];
  rotation: [number, number, number];
}

export function createInstancedBoxBatch(
  opts: { worldMetreUv?: boolean } = {},
): InstancedBoxBatch {
  const worldMetreUv = opts.worldMetreUv ?? true;
  const buckets = new Map<THREE.Material, BatchItem[]>();
  const ownedMaterials: THREE.Material[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMeshes: THREE.InstancedMesh[] = [];

  return {
    add(minOrCenter, size, material, itemOpts = {}) {
      const centered = itemOpts.centered ?? false;
      const rotation: [number, number, number] = itemOpts.rotation
        ? [itemOpts.rotation[0], itemOpts.rotation[1], itemOpts.rotation[2]]
        : [0, 0, 0];
      const center: [number, number, number] = centered
        ? [minOrCenter[0], minOrCenter[1], minOrCenter[2]]
        : [
            minOrCenter[0] + size[0] * 0.5,
            minOrCenter[1] + size[1] * 0.5,
            minOrCenter[2] + size[2] * 0.5,
          ];
      let list = buckets.get(material);
      if (!list) {
        list = [];
        buckets.set(material, list);
      }
      list.push({
        center,
        size: [size[0], size[1], size[2]],
        rotation,
      });
    },

    build() {
      const group = new THREE.Group();
      group.name = "instanced-box-batch";
      const unitBox = new THREE.BoxGeometry(1, 1, 1);
      ownedGeometries.push(unitBox);
      const dummy = new THREE.Object3D();

      for (const [material, items] of buckets) {
        if (items.length === 0) continue;
        const batchMat = worldMetreUv ? material.clone() : material;
        if (worldMetreUv) {
          patchWorldMetreUv(batchMat);
          ownedMaterials.push(batchMat);
        }
        const mesh = new THREE.InstancedMesh(unitBox, batchMat, items.length);
        ownedMeshes.push(mesh);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        for (let i = 0; i < items.length; i++) {
          const item = items[i]!;
          dummy.position.set(item.center[0], item.center[1], item.center[2]);
          dummy.rotation.set(item.rotation[0], item.rotation[1], item.rotation[2]);
          dummy.scale.set(item.size[0], item.size[1], item.size[2]);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        group.add(mesh);
      }
      return group;
    },

    dispose() {
      for (const mesh of ownedMeshes) mesh.dispose();
      ownedMeshes.length = 0;
      for (const m of ownedMaterials) m.dispose();
      ownedMaterials.length = 0;
      for (const g of ownedGeometries) g.dispose();
      ownedGeometries.length = 0;
      buckets.clear();
    },
  };
}

export class GeometryBatch {
  private readonly parts = new Map<string, THREE.BufferGeometry[]>();
  private readonly placeMat = new THREE.Matrix4();
  private readonly euler = new THREE.Euler();
  private readonly quat = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);

  add(
    materialKey: string,
    geometry: THREE.BufferGeometry,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
  ): void {
    const transformed = toFloatAttributes(geometry.clone());
    transformed.applyMatrix4(
      this.placeMat.compose(
        new THREE.Vector3(x, y, z),
        this.quat.setFromEuler(this.euler.set(rx, ry, rz)),
        this.one,
      ),
    );
    const flat = transformed.index ? transformed.toNonIndexed() : transformed;
    if (flat !== transformed) transformed.dispose();
    for (const name of Object.keys(flat.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "uv") {
        flat.deleteAttribute(name);
      }
    }
    const list = this.parts.get(materialKey) ?? [];
    list.push(flat);
    this.parts.set(materialKey, list);
  }

  box(
    materialKey: string,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    ry = 0,
  ): void {
    const g = metreBox(w, h, d);
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    const jump = (x * 0.37 + y * 0.71) % 5;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + jump, uv.getY(i) + jump * 1.7);
    this.add(materialKey, g, x, y + h * 0.5, z, 0, ry, 0);
    g.dispose();
  }

  wall(materialKey: string, x0: number, x1: number, y0: number, y1: number, z: number): void {
    if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return;
    const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + (x0 + x1) * 0.5, p.getY(i) + (y0 + y1) * 0.5);
    this.add(materialKey, g, (x0 + x1) * 0.5, (y0 + y1) * 0.5, z);
    g.dispose();
  }

  flank(
    materialKey: string,
    x: number,
    side: number,
    z0: number,
    z1: number,
    y0: number,
    y1: number,
  ): void {
    if (Math.abs(z1 - z0) < 1e-3 || y1 - y0 < 1e-3) return;
    const g = new THREE.PlaneGeometry(Math.abs(z1 - z0), y1 - y0);
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + (z0 + z1) * 0.5, p.getY(i) + (y0 + y1) * 0.5);
    this.add(materialKey, g, x, (y0 + y1) * 0.5, (z0 + z1) * 0.5, 0, (side * Math.PI) * 0.5, 0);
    g.dispose();
  }

  rod(
    materialKey: string,
    r: number,
    from: THREE.Vector3,
    to: THREE.Vector3,
    sides = 6,
  ): void {
    const way = to.clone().sub(from);
    const len = way.length();
    if (len < 1e-6) return;
    const g = new THREE.CylinderGeometry(r, r, len, sides, 1, true);
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.divideScalar(len)),
    );
    const c = from.clone().lerp(to, 0.5);
    this.add(materialKey, g, c.x, c.y, c.z);
    g.dispose();
  }

  absorb(other: GeometryBatch, x: number, y: number, z: number, ry: number): void {
    const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
    for (const [key, list] of other.parts) {
      const mine = this.parts.get(key) ?? [];
      for (const g of list) mine.push(toFloatAttributes(g).applyMatrix4(m));
      this.parts.set(key, mine);
    }
    other.parts.clear();
  }

  meshes(
    look: Record<string, readonly [material: THREE.Material, tint: THREE.ColorRepresentation]>,
    name: string,
  ): THREE.Mesh[] {
    const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const tint = new THREE.Color();
    for (const [key, list] of this.parts) {
      const entry = look[key];
      if (!entry) throw new Error(`GeometryBatch("${name}"): unknown material key "${key}"`);
      const [material, color] = entry;
      tint.set(color);
      const all = groups.get(material) ?? [];
      for (const g of list) {
        const n = g.getAttribute("position").count;
        const c = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) tint.toArray(c, i * 3);
        g.setAttribute("color", new THREE.BufferAttribute(c, 3));
        all.push(g);
      }
      groups.set(material, all);
    }
    this.parts.clear();
    return [...groups].map(([material, list]) => {
      const merged = mergeGeometries(list) ?? new THREE.BufferGeometry();
      for (const g of list) g.dispose();
      const m = new THREE.Mesh(merged, material);
      m.name = `${name} ${material.name || "part"}`;
      m.castShadow = m.receiveShadow = true;
      return m;
    });
  }
}

const PLAIN_ATTRS = ["position", "normal", "uv", "color"] as const;

function normalizeBatchGeometry(
  source: THREE.BufferGeometry,
  matrix?: THREE.Matrix4,
): THREE.BufferGeometry {
  const from = source.index ? source.toNonIndexed() : source;
  const posAttr = from.getAttribute("position");
  const count = posAttr.count;
  const out = new THREE.BufferGeometry();
  const hasNormal = Boolean(from.getAttribute("normal"));
  for (const name of PLAIN_ATTRS) {
    if (name === "normal" && !hasNormal) continue;
    const a = from.getAttribute(name);
    const size = name === "uv" ? 2 : 3;
    const data = new Float32Array(count * size);
    if (a) {
      for (let i = 0; i < count; i++) {
        if (size >= 1) data[i * size] = a.getX(i);
        if (size >= 2) data[i * size + 1] = a.getY(i);
        if (size >= 3) data[i * size + 2] = a.getZ(i);
      }
    } else if (name === "color") {
      data.fill(1);
    }
    out.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  }
  if (!hasNormal) {
    out.computeVertexNormals();
  }
  if (from !== source) from.dispose();
  if (matrix) {
    out.applyMatrix4(matrix);
    if (matrix.determinant() < 0) {
      for (const name of PLAIN_ATTRS) {
        const a = out.getAttribute(name) as THREE.BufferAttribute;
        for (let i = 0; i < count; i += 3) {
          for (let k = 0; k < a.itemSize; k++) {
            const keep = a.getComponent(i + 1, k);
            a.setComponent(i + 1, k, a.getComponent(i + 2, k));
            a.setComponent(i + 2, k, keep);
          }
        }
      }
    }
  }
  return out;
}

export function createTimberGeometry(
  width: number,
  height: number,
  length: number,
  next: () => number,
  worn = 0.006,
): THREE.BufferGeometry {
  const raw = new RoundedBoxGeometry(
    width,
    height,
    length,
    2,
    Math.min(worn, width / 3, height / 3),
  );
  const g = raw.index ? raw.toNonIndexed() : raw;
  if (g !== raw) raw.dispose();
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const n = g.getAttribute("normal") as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  const color = new Float32Array(p.count * 3);
  const u0 = next() * 10;
  const v0 = next() * 10;
  const tone = 0.82 + next() * 0.32;
  const warm = (next() - 0.5) * 0.08;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const az = Math.abs(n.getZ(i));
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    if (az > ax && az > ay) uv.set([x + u0, y * 0.4 + v0], i * 2);
    else if (ax > ay) uv.set([y + u0 + 3, z + v0], i * 2);
    else uv.set([x + u0, z + v0], i * 2);
    color.set([tone * (1 + warm), tone, tone * (1 - warm)], i * 3);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.BufferAttribute(color, 3));
  return g;
}

export function createPileGeometry(
  radius: number,
  height: number,
  next: () => number,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius * 0.94, radius, height, 22, 8);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  const bumps = [next() * 6, next() * 6] as const;
  const u0 = next() * 9;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const k =
      1 +
      0.03 * Math.sin(a * 3 + bumps[0] + p.getY(i) * 1.3) +
      0.02 * Math.sin(a * 7 + bumps[1]);
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
    uv.setXY(i, uv.getX(i) * Math.PI * 2 * radius + u0, uv.getY(i) * height + bumps[0]);
  }
  g.computeVertexNormals();
  const tone = 0.8 + next() * 0.25;
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(p.count * 3).fill(tone), 3));
  return g;
}

export interface FlattenedMeshPart {
  material: THREE.Material;
  geometry: THREE.BufferGeometry;
}

export function flattenMeshes(root: THREE.Object3D): FlattenedMeshPart[] {
  root.updateMatrixWorld(true);
  const lists = new Map<THREE.Material, THREE.BufferGeometry[]>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible) return;
    let geometry = o.geometry as THREE.BufferGeometry;
    let clonedSkinned = false;
    const matrix = o.matrixWorld;
    if (o instanceof THREE.SkinnedMesh) {
      geometry = geometry.clone();
      clonedSkinned = true;
      const p = new THREE.Vector3();
      const data = new Float32Array(geometry.getAttribute("position").count * 3);
      o.skeleton.update();
      for (let i = 0; i < data.length / 3; i++) o.getVertexPosition(i, p).toArray(data, i * 3);
      geometry.setAttribute("position", new THREE.BufferAttribute(data, 3));
      geometry.computeVertexNormals();
    }
    const groups = Array.isArray(o.material)
      ? geometry.groups
      : [{ start: 0, count: Infinity, materialIndex: 0 }];
    for (const g of groups) {
      const material = [o.material].flat()[g.materialIndex ?? 0];
      if (!material) continue;
      let part = geometry;
      let sliced = false;
      if (Number.isFinite(g.count)) {
        if (geometry.index) {
          part = geometry.clone();
          part.setIndex(Array.from(geometry.index.array.slice(g.start, g.start + g.count)));
          sliced = true;
        } else {
          const sliceOut = new THREE.BufferGeometry();
          const vertCount = geometry.getAttribute("position")?.count ?? 0;
          const end = Math.min(vertCount, g.start + g.count);
          for (const attrName of Object.keys(geometry.attributes)) {
            const attr = geometry.getAttribute(attrName);
            if (!(attr instanceof THREE.BufferAttribute)) continue;
            const stride = attr.itemSize;
            const slicedArr = (attr.array as THREE.TypedArray).slice(g.start * stride, end * stride);
            sliceOut.setAttribute(attrName, new THREE.BufferAttribute(slicedArr, stride, attr.normalized));
          }
          part = sliceOut;
          sliced = true;
        }
      }
      const list = lists.get(material) ?? [];
      list.push(normalizeBatchGeometry(part, matrix));
      lists.set(material, list);
      if (sliced) part.dispose();
    }
    if (clonedSkinned) geometry.dispose();
  });
  return [...lists].map(([material, list]) => {
    const merged = mergeGeometries(list) ?? new THREE.BufferGeometry();
    for (const g of list) g.dispose();
    return { material, geometry: merged };
  });
}

export function createInstancedCopies(
  parts: readonly FlattenedMeshPart[],
  spots: readonly THREE.Matrix4[],
  name: string,
  shadows = true,
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  for (const { material, geometry } of parts) {
    const count = Math.max(1, spots.length);
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    if (spots.length === 0) {
      mesh.count = 0;
    } else {
      spots.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
    }
    mesh.computeBoundingSphere();
    mesh.castShadow = mesh.receiveShadow = shadows;
    mesh.name = name;
    group.add(mesh);
  }
  return group;
}

export class TimberBuilder {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  readonly next: () => number;

  constructor(seed = 17) {
    this.next = mulberry32(seed);
  }

  add(
    material: THREE.Material,
    geometry: THREE.BufferGeometry,
    at: readonly [number, number, number],
    turn: readonly [number, number, number] = [0, 0, 0],
    size: number | readonly [number, number, number] = 1,
  ): this {
    const s =
      typeof size === "number"
        ? new THREE.Vector3(size, size, size)
        : new THREE.Vector3(size[0], size[1], size[2]);
    return this.place(
      material,
      geometry,
      new THREE.Matrix4().compose(
        new THREE.Vector3(at[0], at[1], at[2]),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(turn[0], turn[1], turn[2])),
        s,
      ),
    );
  }

  place(material: THREE.Material, geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): this {
    const list = this.parts.get(material) ?? [];
    list.push(normalizeBatchGeometry(geometry, matrix));
    this.parts.set(material, list);
    return this;
  }

  timber(
    material: THREE.Material,
    width: number,
    height: number,
    length: number,
    at: readonly [number, number, number],
    turn: readonly [number, number, number] = [0, 0, 0],
    worn = 0.006,
  ): this {
    const g = createTimberGeometry(width, height, length, this.next, worn);
    this.add(material, g, at, turn);
    g.dispose();
    return this;
  }

  pile(
    material: THREE.Material,
    radius: number,
    height: number,
    at: readonly [number, number, number],
  ): this {
    const g = createPileGeometry(radius, height, this.next);
    this.add(material, g, [at[0], at[1] + height * 0.5, at[2]]);
    g.dispose();
    return this;
  }

  beam(
    material: THREE.Material,
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    width: number,
    height: number,
    worn?: number,
  ): this {
    const from = new THREE.Vector3(a[0], a[1], a[2]);
    const to = new THREE.Vector3(b[0], b[1], b[2]);
    const dist = from.distanceTo(to);
    if (dist < 1e-5) return this;
    const m = new THREE.Matrix4().lookAt(
      to,
      from,
      Math.abs(to.y - from.y) > 0.95 * dist
        ? new THREE.Vector3(0, 0, 1)
        : new THREE.Vector3(0, 1, 0),
    );
    m.setPosition(from.clone().lerp(to, 0.5));
    const g = createTimberGeometry(width, height, dist, this.next, worn);
    this.place(material, g, m);
    g.dispose();
    return this;
  }

  flatten(root: THREE.Object3D): this {
    for (const { material, geometry } of flattenMeshes(root)) {
      const list = this.parts.get(material) ?? [];
      list.push(geometry);
      this.parts.set(material, list);
    }
    return this;
  }

  copies(
    parts: readonly FlattenedMeshPart[],
    spots: readonly THREE.Matrix4[],
    name: string,
    shadows = true,
  ): THREE.Group {
    return createInstancedCopies(parts, spots, name, shadows);
  }

  done(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [material, list] of this.parts) {
      const merged = mergeGeometries(list) ?? new THREE.BufferGeometry();
      for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = `${name} ${material.name || "part"}`;
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.parts.clear();
    return group;
  }
}

export function splitMeshClusters<K extends string = string>(
  mesh: THREE.Mesh,
  classify: (
    centroid: THREE.Vector3,
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
  ) => K | null | undefined,
): Map<K, THREE.Mesh> {
  const geo = mesh.geometry as THREE.BufferGeometry;
  const pos = geo.getAttribute("position");
  const index = geo.index;
  const count = index ? index.count : pos ? pos.count : 0;
  const buckets = new Map<K, { indices: number[]; groups: number[] }>();
  const hasGroups = geo.groups.length > 0;
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const centroid = new THREE.Vector3();

  if (pos) {
    for (let f = 0; f + 2 < count; f += 3) {
      const i0 = index ? index.getX(f) : f;
      const i1 = index ? index.getX(f + 1) : f + 1;
      const i2 = index ? index.getX(f + 2) : f + 2;
      va.fromBufferAttribute(pos, i0);
      vb.fromBufferAttribute(pos, i1);
      vc.fromBufferAttribute(pos, i2);
      centroid.copy(va).add(vb).add(vc).multiplyScalar(1 / 3);
      const key = classify(centroid, va, vb, vc);
      if (key === null || key === undefined) continue;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { indices: [], groups: [] };
        buckets.set(key, bucket);
      }
      bucket.indices.push(i0, i1, i2);
      if (hasGroups) bucket.groups.push(materialIndexForOffset(geo.groups, f));
    }
  }

  const out = new Map<K, THREE.Mesh>();
  for (const [key, bucket] of buckets) {
    const part = new THREE.Mesh(
      buildSubsetGeometry(geo, bucket.indices, hasGroups ? bucket.groups : undefined),
      mesh.material,
    );
    part.name = `${mesh.name || "cluster"}-${key}`;
    part.position.copy(mesh.position);
    part.quaternion.copy(mesh.quaternion);
    part.scale.copy(mesh.scale);
    part.castShadow = mesh.castShadow;
    part.receiveShadow = mesh.receiveShadow;
    out.set(key, part);
  }
  return out;
}
