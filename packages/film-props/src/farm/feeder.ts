import { metreBox } from "film-stage/assets";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { createRng, disposeObject3D, shadowed } from "../shared";
import { createRibbedSheet } from "./barn";
import { applyGroundGrime, type FarmSurfaces, hayMaterial, rawTimber, roofMetal } from "./materials";

export interface HayScatterOptions {
  center?: readonly [number, number];
  radius?: number;
  count?: number;
  length?: readonly [number, number];
  heightAt?: (x: number, z: number) => number;
  surfaces?: FarmSurfaces;
  seed?: number;
}

export interface HayScatterHandle {
  mesh: THREE.InstancedMesh;
  dispose: () => void;
}

function strandGeometry(): THREE.BufferGeometry {
  const segs = 4;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const bend = Math.sin(t * Math.PI) * 0.06;
    const w = 0.0045 * (1 - t * 0.45);
    pos.push(-w, bend, t - 0.5, w, bend, t - 0.5);
    uv.push(0.45, t, 0.55, t);
    if (i > 0) {
      const k = i * 2;
      idx.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createHayScatter(opts: HayScatterOptions = {}): HayScatterHandle {
  const [cx, cz] = opts.center ?? [0, 0];
  const radius = opts.radius ?? 2;
  const count = Math.max(1, Math.round(opts.count ?? 3500));
  const [l0, l1] = opts.length ?? [0.12, 0.34];
  const ground = opts.heightAt ?? (() => 0);
  const rng = createRng(opts.seed ?? 17);
  const material = hayMaterial(opts.surfaces);
  material.map = null;
  material.normalMap = null;
  material.color.set("#ffffff");
  const mesh = new THREE.InstancedMesh(strandGeometry(), material, count);
  mesh.name = "HayScatter";
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const tones = [new THREE.Color("#b39456"), new THREE.Color("#9a7c44"), new THREE.Color("#8a8070"), new THREE.Color("#c2a466")];
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const r = radius * Math.pow(rng(), 0.75);
    const th = rng() * Math.PI * 2;
    const x = cx + Math.cos(th) * r;
    const z = cz + Math.sin(th) * r;
    const pile = 1 - r / radius;
    p.set(x, ground(x, z) + 0.004 + rng() * 0.03 * pile, z);
    e.set((rng() - 0.5) * 0.35, rng() * Math.PI * 2, (rng() - 0.5) * 0.6);
    q.setFromEuler(e);
    const len = l0 + (l1 - l0) * rng();
    s.set(1, 1, len);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    c.copy(tones[Math.floor(rng() * tones.length)]!).multiplyScalar(0.75 + rng() * 0.4);
    mesh.setColorAt(i, c);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return {
    mesh,
    dispose: () => {
      mesh.geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}

export interface HayFeederOptions {
  width?: number;
  depth?: number;
  height?: number;
  surfaces?: FarmSurfaces;
  scatter?: false | { radius?: number; count?: number };
  seed?: number;
}

export interface HayFeederHandle {
  group: THREE.Group;
  scatter: HayScatterHandle | null;
  dispose: () => void;
}

function hayMound(w: number, d: number, h: number, seed: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.5, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
  const rng = createRng(seed);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const phase = [rng() * 6, rng() * 6, rng() * 6];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n =
      1 +
      0.12 * Math.sin(x * 13 + phase[0]!) * Math.cos(z * 11 + phase[1]!) +
      0.07 * Math.sin((x + z) * 29 + phase[2]!);
    pos.setXYZ(i, x * w * n, y * h * 2 * n, z * d * n);
  }
  g.computeVertexNormals();
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) + pos.getZ(i) * 0.3, pos.getY(i) + pos.getZ(i));
  return g;
}

export function createHayFeeder(opts: HayFeederOptions = {}): HayFeederHandle {
  const W = opts.width ?? 1.8;
  const D = opts.depth ?? 1.1;
  const H = opts.height ?? 1.55;
  const seed = opts.seed ?? 23;
  const timber = applyGroundGrime(rawTimber(opts.surfaces, seed), { height: 0.4, strength: 0.7 });
  const roof = roofMetal(opts.surfaces, seed + 1);
  const hay = hayMaterial(opts.surfaces);
  const group = new THREE.Group();
  group.name = "HayFeeder";

  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, pos: THREE.Vector3, rot = new THREE.Euler()) => {
    g.applyMatrix4(new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromEuler(rot), new THREE.Vector3(1, 1, 1)));
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    parts.push(ni);
  };
  const leg = 0.09;
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) add(metreBox(leg, H, leg), new THREE.Vector3((sx * (W - leg)) / 2, H / 2, (sz * (D - leg)) / 2));
  for (const sx of [-1, 1]) add(metreBox(leg, 0.5, leg), new THREE.Vector3((sx * (W - leg)) / 2, H + 0.25, 0));
  const binY = 0.55;
  const binH = 0.55;
  for (const sz of [-1, 1]) {
    add(metreBox(W, 0.1, 0.05), new THREE.Vector3(0, binY, (sz * (D - 0.05)) / 2));
    add(metreBox(W, 0.08, 0.05), new THREE.Vector3(0, binY + binH, (sz * (D + 0.05)) / 2));
    const slats = 9;
    for (let i = 0; i < slats; i++) {
      const x = -W / 2 + 0.12 + (i * (W - 0.24)) / (slats - 1);
      add(metreBox(0.045, binH + 0.08, 0.03), new THREE.Vector3(x, binY + binH / 2, sz * (D / 2 - 0.02)), new THREE.Euler(sz * -0.18, 0, 0));
    }
  }
  add(metreBox(W - 0.1, 0.04, D - 0.12), new THREE.Vector3(0, binY - 0.02, 0));
  for (const sx of [-1, 1]) add(metreBox(0.05, 0.1, D), new THREE.Vector3((sx * (W - 0.05)) / 2, binY + binH, 0));
  add(metreBox(W + 0.3, 0.09, 0.07), new THREE.Vector3(0, H + 0.48, 0));
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  if (merged) group.add(new THREE.Mesh(merged, timber));

  const mound = new THREE.Mesh(hayMound(W * 0.46, D * 0.42, 0.28, seed), hay);
  mound.position.set(0, binY + 0.02, 0);
  group.add(mound);

  const ridgeY = H + 0.52;
  const eaveY = H + 0.12;
  const halfSpan = D / 2 + 0.22;
  for (const side of [-1, 1]) {
    const eave = new THREE.Vector2(side * halfSpan, eaveY);
    const ridge = new THREE.Vector2(0, ridgeY);
    const sheet = new THREE.Mesh(createRibbedSheet(eave, ridge, -W / 2 - 0.2, W / 2 + 0.2, 0.0), roof);
    sheet.rotation.y = Math.PI / 2;
    group.add(sheet);
  }
  shadowed(group);

  let scatter: HayScatterHandle | null = null;
  if (opts.scatter !== false) {
    scatter = createHayScatter({
      radius: opts.scatter?.radius ?? 2.1,
      count: opts.scatter?.count ?? 3200,
      surfaces: opts.surfaces,
      seed: seed + 5,
    });
    group.add(scatter.mesh);
  }

  return {
    group,
    scatter,
    dispose: () => {
      scatter?.dispose();
      disposeObject3D(group);
    },
  };
}

export interface WaterBucketOptions {
  color?: THREE.ColorRepresentation;
  fill?: number;
}

export function createWaterBucket(opts: WaterBucketOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "WaterBucket";
  const plastic = applyGroundGrime(
    new THREE.MeshPhysicalMaterial({ color: opts.color ?? "#d4d3cd", roughness: 0.48, clearcoat: 0.15, clearcoatRoughness: 0.5 }),
    { height: 0.12, strength: 0.5 },
  );
  const H = 0.31;
  const rTop = 0.155;
  const rBot = 0.125;
  const t = 0.006;
  const prof = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(rBot, 0),
    new THREE.Vector2(rTop, H - 0.02),
    new THREE.Vector2(rTop + 0.012, H - 0.012),
    new THREE.Vector2(rTop + 0.008, H),
    new THREE.Vector2(rTop - t, H - 0.005),
    new THREE.Vector2(rBot - t, t),
    new THREE.Vector2(0, t),
  ];
  const shell = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), plastic);
  group.add(shell);
  const fill = Math.min(1, Math.max(0, opts.fill ?? 0.6));
  if (fill > 0.02) {
    const y = t + (H - 0.03) * fill;
    const r = rBot - t + (rTop - rBot) * (y / H);
    const water = new THREE.Mesh(
      new THREE.CircleGeometry(r, 40).rotateX(-Math.PI / 2),
      new THREE.MeshPhysicalMaterial({ color: "#3d4a3e", roughness: 0.05, ior: 1.33, specularIntensity: 1 }),
    );
    water.position.y = y;
    group.add(water);
  }
  const bail = new THREE.Mesh(
    new THREE.TorusGeometry(rTop + 0.01, 0.0035, 6, 32, Math.PI),
    new THREE.MeshStandardMaterial({ color: "#8d8f91", roughness: 0.35, metalness: 1 }),
  );
  bail.position.y = H - 0.015;
  bail.rotation.z = 0.25;
  group.add(bail);
  return shadowed(group);
}
