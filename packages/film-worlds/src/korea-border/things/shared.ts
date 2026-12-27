import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";
import { findPrint } from "../prints";

export interface FenceOptions {
  height?: number;
  postEvery?: number;
  post?: string;
  mesh?: string;
  barbed?: boolean;
  concertina?: boolean;
  coilRadius?: number;
  coilPitch?: number;
  wires?: number;
  seed?: number;
}

const along = (x0: number, z0: number, x1: number, z1: number) => ({
  len: Math.hypot(x1 - x0, z1 - z0),
  ry: -Math.atan2(z1 - z0, x1 - x0),
});

export function concertina(k: Kit, x0: number, z0: number, x1: number, z1: number, y: number, opts: { radius?: number; pitch?: number; wire?: number; seed?: number; mat?: string } = {}) {
  const { len, ry } = along(x0, z0, x1, z1);
  const radius = opts.radius ?? 0.42;
  const pitch = opts.pitch ?? 0.34;
  const wire = opts.wire ?? 0.0045;
  const mat = opts.mat ?? "steel#9aa0a3";
  const random = mulberry32(opts.seed ?? 17);
  const rings = Math.max(2, Math.round(len / pitch));
  const ring = new THREE.TorusGeometry(radius, wire, 3, 8);
  k.at(x0, y, z0, ry, () => {
    for (let i = 0; i < rings; i++) {
      const m = new THREE.Matrix4()
        .makeRotationFromEuler(new THREE.Euler((random() - 0.5) * 0.35, Math.PI / 2 + (random() - 0.5) * 0.25, (random() - 0.5) * 0.3))
        .setPosition((i + 0.5) * (len / rings), (random() - 0.5) * 0.08, (random() - 0.5) * 0.08);
      k.geo(mat, ring, m);
    }
    for (const dy of [-radius * 0.55, 0, radius * 0.55]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 12; i++) pts.push(new THREE.Vector3((i / 12) * len, dy + Math.sin(i * 1.7) * 0.03, Math.cos(i * 1.3) * 0.04));
      k.geo(mat, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, wire * 0.9, 4, false));
    }
  });
}

export function chainLinkFence(k: Kit, x0: number, z0: number, x1: number, z1: number, opts: FenceOptions = {}) {
  const { len, ry } = along(x0, z0, x1, z1);
  const height = opts.height ?? 3.2;
  const postEvery = opts.postEvery ?? 3;
  const postMat = opts.post ?? "steel#7d8588";
  const meshMat = opts.mesh ?? "mesh#8f979a";
  const random = mulberry32(opts.seed ?? 3);
  k.at(x0, 0, z0, ry, () => {
    const n = Math.max(1, Math.round(len / postEvery));
    for (let i = 0; i <= n; i++) {
      const x = (i / n) * len;
      k.cyl(postMat, 0.045, height + 0.15, x, 0, 0, { sides: 8 });
      k.box(postMat, 0.12, 0.05, 0.12, x, height + 0.12, 0, { bevel: 0.006 });
      if (i < n) {
        const mid = x + len / n / 2;
        k.sheet(meshMat, len / n, height - 0.12, mid, height / 2 + 0.02, 0);
        for (const y of [0.25, height * 0.5, height - 0.12]) k.box(postMat, len / n, 0.022, 0.022, mid, y, 0.02, { bevel: 0.002 });
      }
    }
    for (const y of [height * 0.35, height * 0.62, height * 0.9]) {
      const pts: V3[] = [];
      for (let i = 0; i <= 16; i++) pts.push([(i / 16) * len, y + Math.sin(i * 2.1 + random()) * 0.015, 0.035]);
      k.pipe("steel#8f979a", pts, 0.0035, { sides: 4 });
    }
    if (opts.barbed !== false) {
      for (const y of [height + 0.05, height + 0.2, height + 0.35]) {
        const pts: V3[] = [];
        for (let i = 0; i <= 18; i++) pts.push([(i / 18) * len, y + Math.sin(i * 1.9) * 0.025, 0.03]);
        k.pipe("steel#8f979a", pts, 0.003, { sides: 4 });
      }
    }
    if (opts.concertina !== false) concertina(k, 0, 0, len, 0, height + 0.55, { radius: opts.coilRadius ?? 0.4, pitch: opts.coilPitch ?? 0.32, seed: opts.seed });
  });
}

export function barbedWireFence(k: Kit, x0: number, z0: number, x1: number, z1: number, opts: FenceOptions = {}) {
  const { len, ry } = along(x0, z0, x1, z1);
  const height = opts.height ?? 2.2;
  const postEvery = opts.postEvery ?? 3;
  const postMat = opts.post ?? "timber#5b4a3a";
  const random = mulberry32(opts.seed ?? 5);
  k.at(x0, 0, z0, ry, () => {
    const n = Math.max(1, Math.round(len / postEvery));
    for (let i = 0; i <= n; i++) {
      const x = (i / n) * len;
      k.cyl(postMat, 0.055, height + 0.1, x, 0, 0, { sides: 8, bevel: 0.004 });
      k.box(postMat, 0.09, 0.04, 0.09, x, height + 0.08, 0, { bevel: 0.004 });
    }
    const wires = opts.wires ?? 6;
    for (let w = 0; w < wires; w++) {
      const y = 0.22 + (w / Math.max(1, wires - 1)) * (height - 0.25);
      const pts: V3[] = [];
      for (let i = 0; i <= 20; i++) pts.push([(i / 20) * len, y + Math.sin(i * 1.8 + w) * 0.012, 0.02]);
      k.pipe("steel#8a9093", pts, 0.0028, { sides: 4 });
    }
    if (opts.concertina !== false) concertina(k, 0, 0, len, 0, height + 0.35, { radius: opts.coilRadius ?? 0.36, pitch: opts.coilPitch ?? 0.3, seed: opts.seed });
  });
}

export function guardTower(k: Kit, x: number, z: number, ry = 0, opts: { height?: number; concrete?: boolean; star?: boolean; light?: boolean; label?: string } = {}) {
  const h = opts.height ?? 7.5;
  k.at(x, 0, z, ry, () => {
    const base = opts.concrete === false ? "timber#5b4a3a" : "block#9a968c";
    const leg = opts.concrete === false ? 0.14 : 0.26;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      k.box(base, leg, h, leg, sx * 1.25, 0, sz * 1.25, { bevel: 0.02 });
      if (opts.concrete !== false) k.box("block#8f8b82", 0.55, 0.35, 0.55, sx * 1.25, 0, sz * 1.25, { bevel: 0.02 });
    }
    for (const y of [h * 0.35, h * 0.7]) {
      for (const s of [-1, 1]) {
        k.box(base, 2.7, 0.16, 0.16, 0, y, s * 1.25, { bevel: 0.01 });
        k.box(base, 0.16, 0.16, 2.7, s * 1.25, y, 0, { bevel: 0.01 });
      }
    }
    k.box("concrete#8f8d87", 3.6, 0.22, 3.6, 0, h, 0, { bevel: 0.02 });
    k.box("steel#6f7678", 3.6, 0.06, 0.06, 0, h + 1.05, 1.75, { bevel: 0.004 });
    for (const s of [-1, 1]) k.box("steel#6f7678", 0.06, 1.05, 0.06, s * 1.75, h + 0.22, 1.75, { bevel: 0.004 });
    for (let i = -3; i <= 3; i++) k.box("steel#6f7678", 0.035, 1.0, 0.035, i * 0.5, h + 0.22, 1.75, { bevel: 0.002 });
    k.box("plaster#b7b2a6", 2.5, 2.25, 2.2, 0, h + 0.22, -0.25, { bevel: 0.02 });
    k.box("glassDark#3f4b4f", 2.2, 0.95, 0.04, 0, h + 1.2, 0.87, { bevel: 0.006 });
    k.box("glassDark#3f4b4f", 0.04, 0.95, 1.8, 1.26, h + 1.2, -0.25, { bevel: 0.006 });
    k.box("glassDark#3f4b4f", 0.04, 0.95, 1.8, -1.26, h + 1.2, -0.25, { bevel: 0.006 });
    k.box("roofTile#4a4b4c", 3.0, 0.18, 2.8, 0, h + 2.47, -0.25, { bevel: 0.03 });
    k.box("roofTile#3f4042", 3.2, 0.12, 0.5, 0, h + 2.62, 1.0, { bevel: 0.02, rx: 0.25 });
    k.box("roofTile#3f4042", 3.2, 0.12, 0.5, 0, h + 2.62, -1.5, { bevel: 0.02, rx: -0.25 });
    if (opts.star !== false) k.print("print_redstar", 0.62, 0.62, 0, h + 0.72, 0.9);
    if (opts.light !== false) {
      k.cyl("steel#5d6467", 0.09, 0.22, 1.1, h + 2.65, 0.6, { axis: "z", sides: 12 });
      k.cyl("glow4#fff1c9", 0.075, 0.03, 1.1, h + 2.65, 0.72, { axis: "z", sides: 12 });
    }
    k.cyl("steel#5d6467", 0.02, 2.2, -1.0, h + 2.65, -0.9, { sides: 6 });
    k.box("steel#5d6467", 0.7, 0.025, 0.025, -1.0, h + 4.3, -0.9, { bevel: 0.002 });
    k.box("steel#5d6467", 0.025, 0.025, 0.7, -1.0, h + 4.3, -0.9, { bevel: 0.002 });
    for (let y = 0.3; y < h; y += 0.34) k.box("steel#6f7678", 0.5, 0.035, 0.035, 0, y, 1.42, { bevel: 0.002 });
    for (const s of [-1, 1]) k.box("steel#6f7678", 0.035, h, 0.035, s * 0.25, 0, 1.42, { bevel: 0.002 });
  });
}

export function woodenWatchtower(k: Kit, x: number, z: number, ry = 0, opts: { height?: number } = {}) {
  const h = opts.height ?? 5.5;
  k.at(x, 0, z, ry, () => {
    const wood = "timber#5b4a3a";
    const plank = "timber#7a6448";
    // four round posts, slightly splayed, on concrete footings
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      k.box("concrete#8f8b82", 0.5, 0.3, 0.5, sx * 1.25, 0, sz * 1.25, { bevel: 0.02 });
      k.cyl(wood, 0.13, h + 0.15, sx * 1.25, 0.3, sz * 1.25, { r2: 0.1, sides: 8 });
    }
    // cross braces on all four sides
    for (const s of [-1, 1]) {
      for (const y of [h * 0.32, h * 0.62]) {
        k.box(wood, 2.6, 0.1, 0.1, 0, y, s * 1.25, { bevel: 0.01 });
        k.box(wood, 0.1, 0.1, 2.6, s * 1.25, y, 0, { bevel: 0.01 });
      }
      k.box(wood, 3.1, 0.09, 0.09, 0, h * 0.32, s * 1.25, { bevel: 0.01, rz: 0.62 });
      k.box(wood, 3.1, 0.09, 0.09, 0, h * 0.32, s * 1.25, { bevel: 0.01, rz: -0.62 });
      k.box(wood, 0.09, 0.09, 3.1, s * 1.25, h * 0.32, 0, { bevel: 0.01, rx: 0.62 });
      k.box(wood, 0.09, 0.09, 3.1, s * 1.25, h * 0.32, 0, { bevel: 0.01, rx: -0.62 });
    }
    // plank deck and joists
    k.box(wood, 3.3, 0.14, 3.3, 0, h, 0, { bevel: 0.02 });
    for (let i = -3; i <= 3; i++) k.box(plank, 0.42, 0.05, 3.2, i * 0.46, h + 0.14, 0, { bevel: 0.01 });
    // plank railing on three sides, open towards the ladder (+z)
    for (const s of [-1, 1]) {
      k.box(plank, 0.06, 1.0, 3.2, s * 1.6, h + 0.19, 0, { bevel: 0.01 });
      k.box(wood, 0.09, 0.09, 3.3, s * 1.6, h + 1.2, 0, { bevel: 0.01 });
      k.box(wood, 0.09, 0.09, 3.3, s * 1.6, h + 0.72, 0, { bevel: 0.01 });
    }
    k.box(plank, 3.2, 1.0, 0.06, 0, h + 0.19, -1.6, { bevel: 0.01 });
    k.box(wood, 3.3, 0.09, 0.09, 0, h + 1.2, -1.6, { bevel: 0.01 });
    k.box(wood, 3.3, 0.09, 0.09, 0, h + 0.72, -1.6, { bevel: 0.01 });
    // corner posts up to the roof
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(wood, 0.11, 2.3, 0.11, sx * 1.55, h + 0.19, sz * 1.55, { bevel: 0.01 });
    // pitched corrugated tin roof
    k.box("corrugated#8a8f92", 3.9, 0.06, 2.1, 0, h + 2.55, 0.95, { bevel: 0.01, rx: 0.42 });
    k.box("corrugated#8a8f92", 3.9, 0.06, 2.1, 0, h + 2.55, -0.95, { bevel: 0.01, rx: -0.42 });
    k.box(wood, 3.9, 0.1, 0.1, 0, h + 3.0, 0, { bevel: 0.01 });
    // wooden ladder up the +z face
    for (const s of [-1, 1]) k.box(wood, 0.07, h + 0.4, 0.07, s * 0.28, 0, 1.72, { bevel: 0.01, rx: -0.12 });
    for (let y = 0.4; y < h; y += 0.36) k.box(plank, 0.62, 0.05, 0.06, 0, y, 1.72 - (y / h) * 0.42, { bevel: 0.008 });
  });
}

export function sandbagWall(k: Kit, x: number, z: number, ry: number, length: number, rows = 4, opts: { mat?: string } = {}) {
  const mat = opts.mat ?? "sandbag#9b8c6d";
  k.at(x, 0, z, ry, () => {
    for (let r = 0; r < rows; r++) {
      const n = Math.max(1, Math.round(length / 0.55));
      for (let i = 0; i < n; i++) {
        const off = r % 2 ? 0.27 : 0;
        const px = -length / 2 + (i + 0.5) * (length / n) + off;
        if (px > length / 2) continue;
        k.box(mat, 0.52, 0.2, 0.34, px, r * 0.2, 0, { bevel: 0.06, ry: (i % 3 - 1) * 0.04 });
      }
    }
  });
}

export function jerseyBarrier(k: Kit, x: number, z: number, ry = 0, mat = "concrete#9a9790") {
  k.at(x, 0, z, ry, () => {
    k.box(mat, 2.0, 0.28, 0.62, 0, 0, 0, { bevel: 0.04 });
    k.box(mat, 2.0, 0.5, 0.34, 0, 0.28, 0, { bevel: 0.04 });
    k.box(mat, 2.0, 0.22, 0.2, 0, 0.78, 0, { bevel: 0.03 });
  });
}

export function flagpole(k: Kit, x: number, z: number, height: number, flag: string, ry = 0) {
  k.at(x, 0, z, ry, () => {
    k.cyl("steel#b9bdc0", 0.06, height, 0, 0, 0, { sides: 12 });
    k.cyl("steel#8d9295", 0.16, 0.25, 0, 0, 0, { sides: 16 });
    k.cyl("steel#b9bdc0", 0.035, 0.25, 0, height, 0, { sides: 10 });
    const w = height * 0.24;
    const p = findPrint(flag);
    const h = w * (p.h / p.w);
    k.print(flag, w, h, w / 2 + 0.06, height - h / 2 - 0.15, 0.02);
    k.print(flag, w, h, w / 2 + 0.06, height - h / 2 - 0.15, -0.02, { ry: Math.PI });
  });
}

export function signPost(k: Kit, x: number, z: number, ry: number, print: string, w: number, h: number, opts: { height?: number; post?: string; two?: boolean } = {}) {
  const top = opts.height ?? 2.4;
  k.at(x, 0, z, ry, () => {
    k.cyl(opts.post ?? "steel#8a9093", 0.04, top + h / 2, 0, 0, 0, { sides: 8 });
    k.print(print, w, h, 0, top, 0.045);
    if (opts.two !== false) k.box("steel#7d8487", w + 0.04, h + 0.04, 0.025, 0, top - h / 2 - 0.02, 0.02, { bevel: 0.006 });
  });
}

export function utilityPole(k: Kit, x: number, z: number, ry = 0, opts: { height?: number; wiresTo?: readonly [number, number, number][] } = {}) {
  const h = opts.height ?? 9;
  k.at(x, 0, z, ry, () => {
    k.cyl("timber#5a4a3a", 0.13, h, 0, 0, 0, { r2: 0.09, sides: 10 });
    for (const y of [h - 0.7, h - 1.35]) {
      k.box("timber#5a4a3a", 2.0, 0.1, 0.1, 0, y, 0, { bevel: 0.01 });
      for (const sx of [-0.85, -0.35, 0.35, 0.85]) k.cyl("gloss#d7d9d8", 0.045, 0.16, sx, y + 0.1, 0, { sides: 8 });
    }
  });
}

export function boat(k: Kit, x: number, z: number, ry = 0, opts: { length?: number; colour?: string; motor?: boolean } = {}) {
  const L = opts.length ?? 5.2;
  const colour = opts.colour ?? "paint#3d5a6b";
  k.at(x, 0, z, ry, () => {
    const shape = new THREE.Shape();
    shape.moveTo(-L / 2, -0.65);
    shape.lineTo(L * 0.28, -0.72);
    shape.quadraticCurveTo(L * 0.48, -0.35, L / 2, 0);
    shape.quadraticCurveTo(L * 0.48, 0.35, L * 0.28, 0.72);
    shape.lineTo(-L / 2, 0.65);
    shape.closePath();
    k.extrude(colour, shape, 0.55, { bevel: 0.04, matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0.55, 0) });
    k.box("timber#8a6a45", L * 0.72, 0.05, 1.15, -L * 0.08, 0.52, 0, { bevel: 0.01 });
    for (const s of [-1, 1]) k.box(colour, L * 0.78, 0.22, 0.06, -L * 0.06, 0.55, s * 0.64, { bevel: 0.02 });
    k.box("timber#8a6a45", L * 0.3, 0.06, 0.32, -L * 0.1, 0.6, 0.2, { bevel: 0.01 });
    if (opts.motor !== false) {
      k.box("plastic#2a2d30", 0.42, 0.5, 0.36, -L / 2 - 0.12, 0.55, 0, { bevel: 0.04 });
      k.cyl("steel#7d8487", 0.03, 0.7, -L / 2 - 0.12, 0.1, 0, { sides: 8 });
    }
  });
}

export function tent(k: Kit, x: number, z: number, ry = 0, opts: { w?: number; d?: number; h?: number; colour?: string } = {}) {
  const w = opts.w ?? 4.5;
  const d = opts.d ?? 3.2;
  const h = opts.h ?? 2.3;
  const colour = opts.colour ?? "camo#4f5a3c";
  k.at(x, 0, z, ry, () => {
    k.box(colour, w, h * 0.55, d, 0, 0, 0, { bevel: 0.02 });
    const roof = new THREE.Shape();
    roof.moveTo(-w / 2 - 0.15, 0);
    roof.lineTo(0, h * 0.55);
    roof.lineTo(w / 2 + 0.15, 0);
    roof.closePath();
    k.extrude(colour, roof, d + 0.2, { bevel: 0.02, matrix: new THREE.Matrix4().setPosition(0, h * 0.55, 0) });
    k.box("plastic#1c1e20", 0.9, 1.7, 0.04, 0, 0, d / 2 + 0.03, { bevel: 0.01 });
    for (const s of [-1, 1]) {
      k.cyl("steel#7d8487", 0.025, h + 0.6, s * (w / 2 + 0.1), 0, d / 2 + 0.1, { sides: 6 });
      k.cyl("steel#7d8487", 0.025, h + 0.6, s * (w / 2 + 0.1), 0, -d / 2 - 0.1, { sides: 6 });
    }
  });
}

export function concreteBunker(k: Kit, x: number, z: number, ry = 0, opts: { w?: number; d?: number; h?: number } = {}) {
  const w = opts.w ?? 6;
  const d = opts.d ?? 4;
  const h = opts.h ?? 2.6;
  k.at(x, 0, z, ry, () => {
    k.box("block#8f8b82", w, h, d, 0, 0, 0, { bevel: 0.03 });
    k.box("concrete#8f8d87", w + 0.8, 0.35, d + 0.8, 0, h, 0, { bevel: 0.03 });
    k.box("glassDark#2f3a3d", w * 0.55, 0.28, 0.05, 0, h * 0.62, d / 2 + 0.02, { bevel: 0.01 });
    k.box("plastic#1c1e20", 0.95, 1.9, 0.05, -w * 0.25, 0, d / 2 + 0.03, { bevel: 0.01 });
    for (let i = 0; i < 4; i++) k.box("sandbag#9b8c6d", 0.55, 0.2, 0.36, -w * 0.3 + i * 0.55, 0.35, d / 2 + 0.25, { bevel: 0.06 });
  });
}

export function watchFire(k: Kit, x: number, z: number, y = 0.3) {
  k.at(x, y, z, 0, () => {
    k.cyl("glow5#ff8a2a", 0.18, 0.35, 0, 0, 0, { r2: 0.02, sides: 8 });
    k.cyl("glow3#ffd27a", 0.09, 0.25, 0, 0.05, 0, { r2: 0.01, sides: 8 });
  });
}

export function reeds(k: Kit, x: number, z: number, ry: number, w: number, d: number, count: number, seed = 1) {
  const random = mulberry32(seed);
  k.at(x, 0, z, ry, () => {
    for (let i = 0; i < count; i++) {
      const px = (random() - 0.5) * w;
      const pz = (random() - 0.5) * d;
      const h = 1.1 + random() * 1.3;
      k.cyl("reed#8a8a4a", 0.008, h, px, 0, pz, { sides: 4, r2: 0.004 });
      k.cyl("reed#b7a66a", 0.025, 0.22, px, h - 0.05, pz, { sides: 6, r2: 0.012 });
    }
  });
}
