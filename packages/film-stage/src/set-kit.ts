import * as THREE from "three";

import { metreBox } from "./assets";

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
        box(b - a, hole.v0 - v, thick, resolved, [a, v, 0], group);
      }
      v = Math.max(v, hole.v1);
    }
    if (height - v > 1e-5) {
      box(b - a, height - v, thick, resolved, [a, v, 0], group);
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
  let carved = 0;

  const cloneWithPlanes = (mat: THREE.Material): THREE.Material => {
    const existing = cloned.get(mat);
    if (existing) return existing;
    const copy = mat.clone();
    copy.clippingPlanes = planes;
    copy.clipIntersection = true;
    copy.clipShadows = true;
    cloned.set(mat, copy);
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

type TypedArrayCtor = new (length: number) => THREE.TypedArray;

function buildSubsetGeometry(
  source: THREE.BufferGeometry,
  vertexIndices: readonly number[],
): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const used: number[] = [];
  const remap = new Map<number, number>();
  const triIndices: number[] = [];

  for (let i = 0; i < vertexIndices.length; i++) {
    const srcIdx = vertexIndices[i]!;
    let nextIdx = remap.get(srcIdx);
    if (nextIdx === undefined) {
      nextIdx = used.length;
      used.push(srcIdx);
      remap.set(srcIdx, nextIdx);
    }
    triIndices.push(nextIdx);
  }

  for (const [name, attr] of Object.entries(source.attributes)) {
    const src = attr as THREE.BufferAttribute;
    const Ctor = src.array.constructor as TypedArrayCtor;
    const data = new Ctor(used.length * src.itemSize);
    const dst = new THREE.BufferAttribute(data, src.itemSize, src.normalized);
    for (let i = 0; i < used.length; i++) {
      const u = used[i]!;
      for (let k = 0; k < src.itemSize; k++) {
        dst.setComponent(i, k, src.getComponent(u, k));
      }
    }
    out.setAttribute(name, dst);
  }

  out.setIndex(triIndices);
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
  let strippedTriangles = 0;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute("position");
    if (!pos) return;
    const index = geo.index;
    const count = index ? index.count : pos.count;
    const keep: number[] = [];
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
      } else {
        meshStripped++;
      }
    }

    if (meshStripped > 0) {
      obj.geometry = buildSubsetGeometry(geo, keep);
      strippedTriangles += meshStripped;
    }
  });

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
      } else {
        indicesB.push(i0, i1, i2);
      }
    }
  }

  const makePart = (indices: readonly number[], suffix: string): THREE.Mesh => {
    const part = new THREE.Mesh(buildSubsetGeometry(geo, indices), mesh.material);
    part.name = `${mesh.name || "part"}-${suffix}`;
    part.position.copy(mesh.position);
    part.quaternion.copy(mesh.quaternion);
    part.scale.copy(mesh.scale);
    part.castShadow = mesh.castShadow;
    part.receiveShadow = mesh.receiveShadow;
    return part;
  };

  return {
    partA: makePart(indicesA, "a"),
    partB: makePart(indicesB, "b"),
  };
}

export function gpuResidency(
  root: THREE.Object3D,
  bandCentersX: readonly number[],
): (cameraPos: THREE.Vector3) => number {
  if (bandCentersX.length === 0) return () => 0;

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
      band.geometries.add(geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture && !value.isRenderTargetTexture) {
            band.textures.add(value);
          }
        }
      }
    });

    const kept = byBand[keep]!;
    for (let i = 0; i < byBand.length; i++) {
      if (i === keep) continue;
      const band = byBand[i]!;
      for (const geo of band.geometries) {
        if (!kept.geometries.has(geo)) geo.dispose();
      }
      for (const tex of band.textures) {
        if (!kept.textures.has(tex)) tex.dispose();
      }
    }
  };

  return (cameraPos: THREE.Vector3): number => {
    const band = bandOf(cameraPos.x);
    if (band === active) return band;
    active = band;
    release(band);
    return band;
  };
}

export interface InstancedBoxBatch {
  add: (
    minOrCenter: readonly [number, number, number],
    size: readonly [number, number, number],
    material: THREE.Material,
    opts?: { rotation?: readonly [number, number, number]; centered?: boolean },
  ) => void;
  build: () => THREE.Group;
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
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => `${prevKey.call(material)}:world-metre-uv`;
  material.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace(
      "#include <uv_vertex>",
      WORLD_METRE_UV_SNIPPET,
    );
  };
  material.needsUpdate = true;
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
      const dummy = new THREE.Object3D();

      for (const [material, items] of buckets) {
        if (items.length === 0) continue;
        if (worldMetreUv) patchWorldMetreUv(material);
        const mesh = new THREE.InstancedMesh(unitBox, material, items.length);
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
  };
}
