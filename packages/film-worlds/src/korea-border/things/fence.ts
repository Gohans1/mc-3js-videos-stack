import { mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import type { Stage } from "../area";
import type { Kit, V3 } from "../kit";
import type { Height } from "../land";

export type Path = readonly (readonly [x: number, z: number])[];

export interface Station { x: number; y: number; z: number; ry: number; at: number }

export function stations(path: Path, step: number, heightAt: Height): Station[] {
  const out: Station[] = [];
  let run = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const [[ax, az], [bx, bz]] = [path[i]!, path[i + 1]!];
    const length = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(length / step));
    for (let j = 0; j < n; j++) {
      const [x, z] = [ax + ((bx - ax) * j) / n, az + ((bz - az) * j) / n];
      out.push({ x, y: heightAt(x, z), z, ry: -Math.atan2(bz - az, bx - ax), at: run + (length * j) / n });
    }
    run += length;
  }
  const [x, z] = path[path.length - 1]!;
  out.push({ x, y: heightAt(x, z), z, ry: out[out.length - 1]!.ry, at: run });
  return out;
}

export function bays(path: Path, length: number, heightAt: Height) {
  const spots = stations(path, length, heightAt);
  return spots.slice(0, -1).map((a, i) => {
    const b = spots[i + 1]!;
    const [dx, dy, dz] = [(b.x - a.x) / length, (b.y - a.y) / length, (b.z - a.z) / length];
    const flat = Math.hypot(dx, dz);
    return new THREE.Matrix4().makeBasis(new THREE.Vector3(dx, dy, dz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-dz / flat, 0, dx / flat)).setPosition(a.x, a.y, a.z);
  });
}

export function coil(k: Kit, length: number, y: number, z: number, radius: number, o: { seed?: number; mat?: string; loops?: number; squash?: number; wire?: number } = {}) {
  const random = mulberry32(o.seed ?? 1);
  const loops = o.loops ?? Math.round(length * 5);
  const mat = o.mat ?? "steel#8b7f70";
  const jitter = Array.from({ length: loops + 2 }, () => [0.9 + random() * 0.2, (random() - 0.5) * 0.09, (random() - 0.5) * 0.09] as const);
  const at = (t: number) => {
    const i = Math.min(loops - 1, Math.floor(t * loops));
    const f = t * loops - i;
    const [a, b] = [jitter[i]!, jitter[i + 1]!];
    const mix = (n: 0 | 1 | 2) => a[n] + (b[n] - a[n]) * f;
    const angle = t * loops * Math.PI * 2;
    const r = radius * (i === 0 ? 1 + (mix(0) - 1) * f : i === loops - 1 ? 1 + (mix(0) - 1) * (1 - f) : mix(0));
    return new THREE.Vector3(t * length + Math.sin(angle) * 0.13, y + Math.cos(angle) * r * (o.squash ?? 1) + mix(1) * Math.sin(Math.PI * t), z + Math.sin(angle) * r + mix(2) * Math.sin(Math.PI * t));
  };
  class Helix extends THREE.Curve<THREE.Vector3> {
    constructor() {
      super();
    }
    override getPoint(t: number) {
      return at(t);
    }
    override getPointAt(t: number) {
      return at(t);
    }
  }
  k.geo(mat, new THREE.TubeGeometry(new Helix(), loops * 18, o.wire ?? 0.0042, 3, false));
  const blade = new THREE.BufferGeometry();
  blade.setAttribute("position", new THREE.Float32BufferAttribute([-0.024, 0, 0, 0, 0.006, 0, 0.024, 0, 0, 0, -0.006, 0, -0.024, 0, 0, 0, 0, 0.006, 0.024, 0, 0, 0, 0, -0.006], 3));
  blade.setIndex([0, 1, 2, 0, 2, 1, 0, 2, 3, 0, 3, 2, 4, 5, 6, 4, 6, 5, 4, 6, 7, 4, 7, 6]);
  blade.computeVertexNormals();
  const count = Math.round(loops * 11);
  for (let i = 0; i < count; i++) {
    const p = at((i + 0.5) / count);
    k.geo(mat, blade, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(random() * 6, random() * 6, random() * 6)).setPosition(p));
  }
}

function strand(k: Kit, length: number, y: number, z: number, sag: number, seed: number, mat = "steel#857a6c") {
  const pts: V3[] = [];
  for (let i = 0; i <= 6; i++) pts.push([(i / 6) * length, y - sag * 4 * (i / 6) * (1 - i / 6), z]);
  k.pipe(mat, pts, 0.0028, { sides: 4 });
  const random = mulberry32(seed);
  for (let x = 0.06; x < length; x += 0.13) {
    const f = x / length;
    k.box(mat, 0.004, 0.035, 0.004, x, y - sag * 4 * f * (1 - f) - 0.017, z, { rx: random() * 3, rz: random() * 3, bevel: 0 });
  }
}

export type FenceKind = "gop" | "kpa" | "china" | "picket";

const VARIANTS = 3;

export function fence(stage: Stage, name: string, kind: FenceKind, path: Path, heightAt: Height, seed = 1) {
  const length = kind === "kpa" ? 3.4 : kind === "picket" ? 3 : 2.8;
  const all = bays(path, length, heightAt);
  for (let v = 0; v < VARIANTS; v++)
    stage.repeat(`${name} ${v + 1}`, (k) => DRAW[kind](k, length, seed * 10 + v), all.filter((_, i) => Math.floor(noise2(i * 3.7, seed) * 97) % VARIANTS === v));
}

const DRAW: Record<FenceKind, (k: Kit, length: number, seed: number) => void> = {
  gop(k, length, seed) {
    const random = mulberry32(seed);
    const tan = "paint#a08a4e";
    const h = 2.75;
    const lean = (random() - 0.5) * 0.03;
    k.with(new THREE.Matrix4().makeRotationX(lean), () => {
      k.cyl(tan, 0.045, h, 0, 0, 0, { sides: 10 });
      for (const s of [-1, 1]) k.pipe(tan, [[0, h - 0.03, 0], [0, h + 0.5, s * 0.42]], 0.024, { sides: 7 });
      k.cyl(tan, 0.05, 0.05, 0, h * 0.5, 0, { sides: 10 });
    });
    k.box("concrete#86806f", 0.32, 0.2, 0.32, 0, -0.08, 0, { bevel: 0.03, ry: random() });
    if (seed % 3 === 0) k.pipe(tan, [[0.05, h * 0.78, -0.03], [0.05, 0, -1.25]], 0.03, { sides: 7 });
    for (const y of [0.12, h * 0.5, h - 0.06]) k.cyl(tan, 0.021, length, length / 2, y, 0, { axis: "x", sides: 7 });
    k.sheet("mesh#8e8468", length, h - 0.16, length / 2, h / 2 + 0.03, 0.03, { cells: 0.5 });
    for (const s of [-1, 1]) for (const f of [0.35, 0.7, 1]) strand(k, length, h + 0.5 * f, s * 0.42 * f, 0.03 + random() * 0.03, seed + f * 10);
    coil(k, length, h + 0.42, 0, 0.36, { seed });
    coil(k, length, 0.4, 0.62, 0.42, { seed: seed + 3, squash: 0.92 });
    coil(k, length, 0.38, 1.38, 0.4, { seed: seed + 4, squash: 0.9 });
    coil(k, length, 0.98, 1.0, 0.4, { seed: seed + 5, squash: 0.9 });
  },
  kpa(k, length, seed) {
    const random = mulberry32(seed);
    const post = "concrete#8d877a";
    const h = 2.7;
    const lean = (random() - 0.5) * 0.09;
    k.with(new THREE.Matrix4().makeRotationZ(lean), () => {
      k.box(post, 0.15, h, 0.15, 0, -0.1, 0, { bevel: 0.014 });
      k.box(post, 0.13, 0.62, 0.13, 0, h - 0.18, 0.18, { bevel: 0.012, rx: 0.7 });
      for (let i = 0; i < 10; i++) k.cyl("gloss#d9d8d0", 0.022, 0.06, 0, 0.2 + i * 0.25, 0.1, { axis: "z", sides: 8 });
    });
    for (let i = 0; i < 10; i++) if (random() > 0.07) strand(k, length, 0.2 + i * 0.25, 0.14, 0.015 + random() * 0.05, seed + i, "rust#c0a890");
    for (const f of [0.35, 0.75]) strand(k, length, h - 0.1 + f * 0.45, 0.14 + f * 0.42, 0.03, seed + 20 + f, "rust#c0a890");
    coil(k, length, 0.36, 0.75, 0.38, { seed: seed + 7, mat: "steel#6f5a48" });
  },
  china(k, length, seed) {
    const random = mulberry32(seed);
    const green = "paint#2f5a41";
    const h = 2.6;
    k.box(green, 0.07, h, 0.07, 0, 0, 0, { bevel: 0.006 });
    for (const s of [-1, 1]) k.pipe(green, [[0, h - 0.02, 0], [0, h + 0.42, s * 0.36]], 0.022, { sides: 7 });
    k.box("concrete#9a958a", length, 0.32, 0.2, length / 2, -0.12, 0, { bevel: 0.02 });
    for (const y of [0.25, h - 0.05]) k.cyl(green, 0.02, length, length / 2, y, 0, { axis: "x", sides: 7 });
    for (let i = 1; i < 28; i++) k.box(green, 0.006, h - 0.3, 0.006, (i / 28) * length, 0.25, 0.012, { bevel: 0 });
    for (let j = 1; j < 14; j++) k.box(green, length, 0.006, 0.006, length / 2, 0.25 + (j / 14) * (h - 0.3), 0.018, { bevel: 0 });
    for (const s of [-1, 1]) for (const f of [0.5, 1]) strand(k, length, h + 0.42 * f, s * 0.36 * f, 0.02 + random() * 0.03, seed + f * 10);
    coil(k, length, h + 0.36, 0, 0.33, { seed, mat: "steel#6f6d68" });
  },
  picket(k, length, seed) {
    const random = mulberry32(seed);
    k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((random() - 0.5) * 0.3, 0, (random() - 0.5) * 0.25)), () => {
      k.box("rust#a08672", 0.035, 1.15, 0.035, 0, -0.1, 0, { bevel: 0.004 });
    });
    for (const y of [0.35, 0.65, 0.95]) strand(k, length, y, 0, 0.05 + random() * 0.1, seed + y * 9, "rust#b89a80");
  },
};
