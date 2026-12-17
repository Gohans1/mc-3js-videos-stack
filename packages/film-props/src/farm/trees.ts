import { createProceduralTree, type ForestTreePresetName } from "film-stage/grass";
import { createFoliageMaterial, type FoliageLeafLook, type FoliageMaterialHandle } from "film-stage/nature";
import * as THREE from "three";

import { createRng, disposeObject3D } from "../shared";
import { flattenByMaterial } from "./geometry";

export interface TreeSpot {
  x: number;
  z: number;
  height: number;
  yaw?: number;
  kind?: number;
}

export interface TreeBeltOptions {
  variants: readonly THREE.Object3D[];
  spots: readonly TreeSpot[];
  heightAt?: (x: number, z: number) => number;
  leaf?: FoliageLeafLook;
  wind?: number;
  shadowCenter?: readonly [number, number, number];
  shadowReach?: number;
}

export interface TreeBeltHandle {
  group: THREE.Group;
  foliage: FoliageMaterialHandle[];
  update: (t: number) => void;
  dispose: () => void;
}

const LEAF_WORDS = /(leaf|leaves|foliage|canopy|frond|needle)/i;

function isLeafMaterial(mat: THREE.Material): boolean {
  const m = mat as THREE.MeshStandardMaterial;
  return LEAF_WORDS.test(mat.name) || m.alphaTest > 0 || m.transparent || !!m.alphaMap;
}

interface VariantPart {
  geometry: THREE.BufferGeometry;
  source: THREE.MeshStandardMaterial;
  leafy: boolean;
}

function variantParts(tree: THREE.Object3D): { parts: VariantPart[]; height: number } {
  const parts: VariantPart[] = flattenByMaterial(tree).map(({ geometry, material }) => ({
    geometry,
    source: material as THREE.MeshStandardMaterial,
    leafy: isLeafMaterial(material),
  }));
  const box = new THREE.Box3();
  for (const p of parts) {
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox!);
  }
  let trunkX = (box.min.x + box.max.x) / 2;
  let trunkZ = (box.min.z + box.max.z) / 2;
  const bark = parts.find((p) => !p.leafy);
  if (bark) {
    const pos = bark.geometry.getAttribute("position") as THREE.BufferAttribute;
    let sx = 0;
    let sz = 0;
    let n = 0;
    const cut = box.min.y + (box.max.y - box.min.y) * 0.05;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) > cut) continue;
      sx += pos.getX(i);
      sz += pos.getZ(i);
      n++;
    }
    if (n > 0) {
      trunkX = sx / n;
      trunkZ = sz / n;
    }
  }
  for (const p of parts) p.geometry.translate(-trunkX, -box.min.y, -trunkZ);
  return { parts, height: Math.max(0.1, box.max.y - box.min.y) };
}

export function createTreeBelt(opts: TreeBeltOptions): TreeBeltHandle {
  const group = new THREE.Group();
  group.name = "TreeBelt";
  const ground = opts.heightAt ?? (() => 0);
  const variantCount = opts.variants.length;
  const spotsByVariant = opts.variants.map((_, vi) =>
    opts.spots.filter((s, i) => ((s.kind ?? i) % variantCount) === vi),
  );
  const shared = {
    uTime: { value: 0 },
    uWind: { value: opts.wind ?? 0.6 },
    uShadowCentre: { value: new THREE.Vector3(...(opts.shadowCenter ?? [0, 0, 0])) },
    uShadowReach: { value: opts.shadowReach ?? 30 },
  };
  const foliage: FoliageMaterialHandle[] = [];
  const owned: THREE.BufferGeometry[] = [];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const disposeBuilt = () => {
    for (const child of group.children) (child as THREE.InstancedMesh).dispose();
    for (const g of owned) g.dispose();
    for (const f of foliage) f.dispose();
    group.removeFromParent();
  };
  try {
    opts.variants.forEach((tree, vi) => {
      const spots = spotsByVariant[vi]!;
      if (!spots.length) return;
      const variant = variantParts(tree);
      const tallest = Math.max(...spots.map((s) => s.height));
      for (const part of variant.parts) {
        owned.push(part.geometry);
        const handle = createFoliageMaterial({
          source: part.source,
          leaf: part.leafy ? (opts.leaf ?? { tint: "#9fb57c", through: "#b9c96a", throughGain: 1.8, varied: 0.45 }) : false,
          height: tallest,
          shaded: false,
          sharedUniforms: shared,
          flutter: 0.006,
        });
        foliage.push(handle);
        const mesh = new THREE.InstancedMesh(part.geometry, handle.material, spots.length);
        mesh.name = `Tree${vi}_${part.leafy ? "leaves" : "bark"}`;
        mesh.customDepthMaterial = handle.depth;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        spots.forEach((s, n) => {
          const k = s.height / variant.height;
          q.setFromAxisAngle(up, s.yaw ?? 0);
          m4.compose(new THREE.Vector3(s.x, ground(s.x, s.z) - 0.05, s.z), q, new THREE.Vector3(k, k, k));
          mesh.setMatrixAt(n, m4);
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        group.add(mesh);
      }
    });
  } catch (err) {
    disposeBuilt();
    throw err;
  }
  return {
    group,
    foliage,
    update: (t: number) => {
      shared.uTime.value = Number.isFinite(t) ? t : 0;
    },
    dispose: disposeBuilt,
  };
}

export async function growTreeVariants(
  presets: readonly ForestTreePresetName[] = ["Oak Large", "Ash Large", "Oak Medium", "Ash Medium"],
  seed = 7,
): Promise<THREE.Object3D[]> {
  const rng = createRng(seed);
  const results = await Promise.allSettled(
    presets.map((preset) => createProceduralTree({ preset, seed: Math.floor(rng() * 1e6) })),
  );
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) {
    for (const r of results) {
      if (r.status === "fulfilled") disposeObject3D(r.value);
    }
    throw failed.reason;
  }
  return results.map((r) => (r as PromiseFulfilledResult<THREE.Object3D>).value);
}

export interface BeltSpotsOptions {
  area: readonly (readonly [number, number])[];
  spacing?: number;
  height?: readonly [number, number];
  avoid?: readonly (readonly [number, number, number])[];
  seed?: number;
}

export function treeSpotsIn(opts: BeltSpotsOptions): TreeSpot[] {
  const rng = createRng(opts.seed ?? 13);
  const spacing = opts.spacing ?? 7;
  const [h0, h1] = opts.height ?? [9, 15];
  const xs = opts.area.map((p) => p[0]);
  const zs = opts.area.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const inside = (x: number, z: number) => {
    let ins = false;
    const poly = opts.area;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i]!;
      const [xj, zj] = poly[j]!;
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins;
    }
    return ins;
  };
  const target = Math.ceil(((x1 - x0) * (z1 - z0)) / (spacing * spacing));
  const out: TreeSpot[] = [];
  for (let tries = 0; tries < target * 60 && out.length < target; tries++) {
    const x = x0 + rng() * (x1 - x0);
    const z = z0 + rng() * (z1 - z0);
    if (!inside(x, z)) continue;
    if ((opts.avoid ?? []).some(([ax, az, r]) => Math.hypot(x - ax, z - az) < r)) continue;
    if (out.some((s) => Math.hypot(s.x - x, s.z - z) < spacing * 0.72)) continue;
    out.push({ x, z, height: h0 + (h1 - h0) * rng(), yaw: rng() * Math.PI * 2, kind: Math.floor(rng() * 64) });
  }
  return out;
}
