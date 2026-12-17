import { createFoliageMaterial, type FoliageMaterialHandle } from "film-stage/nature";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { createRng } from "../shared";

export interface CropRowsOptions {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  angle?: number;
  rowSpacing?: number;
  plantSpacing?: number;
  height?: readonly [number, number];
  heightAt?: (x: number, z: number) => number;
  wind?: number;
  gaps?: number;
  seed?: number;
}

export interface CropRowsHandle {
  mesh: THREE.InstancedMesh;
  foliage: FoliageMaterialHandle;
  count: number;
  update: (t: number) => void;
  dispose: () => void;
}

export function createMaizePlantGeometry(seed = 3): THREE.BufferGeometry {
  const rng = createRng(seed);
  const parts: THREE.BufferGeometry[] = [];
  const stalk = new THREE.CylinderGeometry(0.008, 0.014, 0.9, 5, 4, true);
  stalk.translate(0, 0.45, 0);
  parts.push(stalk.toNonIndexed());
  stalk.dispose();
  const leaves = 11;
  for (let i = 0; i < leaves; i++) {
    const t = i / (leaves - 1);
    const y0 = 0.08 + t * 0.72;
    const len = 0.5 * (1 - Math.abs(t - 0.45) * 0.9) + 0.12;
    const width = 0.045 * (1 - t * 0.35);
    const yaw = i * Math.PI + (rng() - 0.5) * 0.7;
    const lift = 0.9 - t * 0.35 + (rng() - 0.5) * 0.2;
    const segs = 7;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const out = len * u;
      const rise = Math.sin(lift) * out - 1.15 * out * out * (0.6 + t * 0.6);
      const w = width * Math.sin(Math.min(1, u * 1.4 + 0.15) * Math.PI * 0.55) * (1 - u * 0.75);
      const fold = w * 0.28;
      pos.push(-w, rise, out * Math.cos(lift * 0.4), 0, rise + fold, out * Math.cos(lift * 0.4), w, rise, out * Math.cos(lift * 0.4));
      uv.push(0, u, 0.5, u, 1, u);
      if (s > 0) {
        const k = s * 3;
        idx.push(k - 3, k - 2, k, k - 2, k + 1, k, k - 2, k - 1, k + 1, k - 1, k + 2, k + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.rotateY(yaw);
    g.translate(0, y0, 0);
    g.computeVertexNormals();
    parts.push(g.toNonIndexed());
    g.dispose();
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const g = new THREE.CylinderGeometry(0.0015, 0.0025, 0.16, 3, 1, true);
    g.translate(0, 0.08, 0);
    g.rotateZ(0.35);
    g.rotateY(a);
    g.translate(0, 0.9, 0);
    parts.push(g.toNonIndexed());
    g.dispose();
  }
  const merged = mergeGeometries(parts, false)!;
  for (const g of parts) g.dispose();
  const pos = merged.getAttribute("position") as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const ao = 0.25 + 0.75 * Math.min(1, Math.max(0, pos.getY(i) / 0.85));
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = ao;
  }
  merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return merged;
}

export function createCropRows(opts: CropRowsOptions): CropRowsHandle {
  const rng = createRng(opts.seed ?? 29);
  const rowSpacing = opts.rowSpacing ?? 0.75;
  const plantSpacing = opts.plantSpacing ?? 0.38;
  const [h0, h1] = opts.height ?? [2.0, 2.5];
  const ground = opts.heightAt ?? (() => 0);
  const angle = opts.angle ?? 0;
  const cx = (opts.x0 + opts.x1) / 2;
  const cz = (opts.z0 + opts.z1) / 2;
  const hw = Math.abs(opts.x1 - opts.x0) / 2;
  const hd = Math.abs(opts.z1 - opts.z0) / 2;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const spots: Array<[number, number, number]> = [];
  for (let z = -hd; z <= hd; z += rowSpacing) {
    for (let x = -hw; x <= hw; x += plantSpacing) {
      if (rng() < (opts.gaps ?? 0.04)) continue;
      const lx = x + (rng() - 0.5) * plantSpacing * 0.5;
      const lz = z + (rng() - 0.5) * 0.08;
      spots.push([cx + lx * ca + lz * sa, cz - lx * sa + lz * ca, h0 + (h1 - h0) * rng()]);
    }
  }
  const geometry = createMaizePlantGeometry(opts.seed ?? 29);
  const foliage = createFoliageMaterial({
    leaf: { tint: "#5f7d33", through: "#a9c45a", throughGain: 1.6, varied: 0.35, roughness: 0.6 },
    tint: "#5f7d33",
    height: h1,
    wind: opts.wind ?? 0.8,
    flutter: 0.01,
    alphaTest: 0,
    shaded: true,
  });
  foliage.material.side = THREE.DoubleSide;
  const mesh = new THREE.InstancedMesh(geometry, foliage.material, spots.length);
  mesh.name = "CropRows";
  mesh.customDepthMaterial = foliage.depth;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  spots.forEach(([x, z, h], i) => {
    e.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
    q.setFromEuler(e);
    m4.compose(new THREE.Vector3(x, ground(x, z), z), q, new THREE.Vector3(h, h, h));
    mesh.setMatrixAt(i, m4);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return {
    mesh,
    foliage,
    count: spots.length,
    update: (t: number) => foliage.update(t),
    dispose: () => {
      geometry.dispose();
      foliage.dispose();
      mesh.dispose();
    },
  };
}
