import { createCanvasTexture } from "film-stage/canvas";
import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";
import { drawnKey } from "../prints";
import { pictogram, text } from "../signs";
import { concertina, reeds, utilityPole } from "./shared";

export const PRINT_TUMEN_SLOGAN = drawnKey("tumen_slogan", {
  w: 5.2,
  h: 1.0,
  pxPerM: 520,
  draw(c, w, h) {
    c.fillStyle = "#a81c18";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#f6e7b0";
    c.fillRect(0, 0, w, h * 0.035);
    c.fillRect(0, h * 0.965, w, h * 0.035);
    pictogram.star!(c, w * 0.075, h * 0.42, h * 0.5, "#f6e7b0");
    text(c, "국경을 굳게 지키자!", w * 0.54, h * 0.42, h * 0.4, { align: "center", colour: "#f6e7b0", weight: 800, max: w * 0.8 });
    text(c, "하나의 조선 · 자력갱생", w * 0.54, h * 0.8, h * 0.14, { align: "center", colour: "#f2d9a0", weight: 700, max: w * 0.8 });
  },
});

export const PRINT_TUMEN_MARKER = drawnKey("tumen_marker", {
  w: 0.42,
  h: 0.86,
  pxPerM: 1400,
  draw(c, w, h) {
    c.fillStyle = "#e6e2d6";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#b3201c";
    c.lineWidth = w * 0.03;
    c.strokeRect(w * 0.05, h * 0.03, w * 0.9, h * 0.94);
    pictogram.star!(c, w * 0.5, h * 0.17, h * 0.2, "#c81e1e");
    text(c, "中", w * 0.5, h * 0.42, h * 0.22, { align: "center", colour: "#c81e1e", weight: 800 });
    text(c, "国", w * 0.5, h * 0.66, h * 0.22, { align: "center", colour: "#c81e1e", weight: 800 });
    text(c, "74", w * 0.5, h * 0.86, h * 0.09, { align: "center", colour: "#c81e1e", weight: 700 });
  },
});

export const WATER_Y = -0.55;

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** River cross-section: gravel bed at |z| < 7, banks rising to y = 0 at |z| = 15. */
export function riverY(x: number, z: number) {
  const d = Math.abs(z);
  const bed = -1.18 + 0.07 * Math.sin(x * 0.11 + z * 0.4) + 0.05 * Math.sin(x * 0.27 - z * 0.9 + 1.3);
  if (d <= 7) return bed;
  const t = Math.min(1, (d - 7) / 8);
  return bed * (1 - t * t * (3 - 2 * t));
}

/** North bank: rises to a village plateau (~1.85 m) then bare hills to the horizon. */
export function northY(x: number, z: number) {
  const s = smooth(-40, -15, z);
  const rise = 1 - s;
  let y = 1.85 * rise + 0.2 * Math.sin(x * 0.055 + 0.7) * Math.sin(z * 0.09 + 0.4) * rise;
  y += 0.22 * Math.sin(x * 0.045 + 1.2) * (1 - Math.abs(2 * smooth(-74, -40, z) - 1));
  const t = smooth(-76, -178, z);
  if (t > 0) {
    const h = 24 + 10 * Math.sin(x * 0.019 + 1.1) + 5 * Math.sin(x * 0.047 + 0.4) + 3 * Math.sin(x * 0.11 + 2.0) + 0.08 * Math.abs(x);
    y += Math.pow(t, 1.25) * Math.max(9, h);
  }
  return y;
}

/** South bank: flat farmland, a low rise far behind the road. */
export function southY(x: number, z: number) {
  const t = smooth(84, 120, z);
  return t * (9 + 4 * Math.sin(x * 0.03 + 0.5) + 2 * Math.sin(x * 0.08));
}

export function heightfield(x0: number, x1: number, z0: number, z1: number, nx: number, nz: number, h: (x: number, z: number) => number) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nz; j++) {
    const z = z0 + ((z1 - z0) * j) / nz;
    for (let i = 0; i <= nx; i++) {
      const x = x0 + ((x1 - x0) * i) / nx;
      pos.push(x, h(x, z), z);
      uv.push(x, z);
    }
  }
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Dirt track ribbon that follows the ground. */
export function pathRibbon(k: Kit, mat: string, pts: readonly (readonly [number, number])[], width: number, yAt: (x: number, z: number) => number, lift = 0.03) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let run = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i]!;
    const [px, pz] = pts[Math.max(0, i - 1)]!;
    const [nx, nz] = pts[Math.min(pts.length - 1, i + 1)]!;
    let tx = nx - px;
    let tz = nz - pz;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    if (i) run += Math.hypot(x - px, z - pz);
    const w = width * (0.86 + 0.28 * Math.sin(i * 1.7 + x * 0.3));
    for (const s of [-1, 1]) {
      const qx = x - tz * s * w * 0.5;
      const qz = z + tx * s * w * 0.5;
      pos.push(qx, yAt(qx, qz) + lift, qz);
      uv.push(run, s * w * 0.5);
    }
    if (i) {
      const a = (i - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  k.geo(mat, g);
}

/** One corn plant: 4-sided stalk, 8 arching leaves (2 segments each), tassel. About 84 triangles. */
export function cornGeometry(h: number, seed: number) {
  const rnd = mulberry32(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const push = (p: V3, n: V3, u: number, v: number) => {
    pos.push(p[0], p[1], p[2]);
    nor.push(n[0], n[1], n[2]);
    uv.push(u, v);
    return pos.length / 3 - 1;
  };
  const sides = 4;
  const rings = 2;
  const base = pos.length / 3;
  for (let r = 0; r <= rings; r++) {
    const y = (r / rings) * h;
    const rad = 0.03 - 0.014 * (r / rings);
    const lean = 0.06 * Math.sin(r * 1.1 + seed) * (r / rings);
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2 + 0.4;
      push([Math.cos(a) * rad + lean, y, Math.sin(a) * rad], [Math.cos(a), 0.12, Math.sin(a)], s * 0.03, y);
    }
  }
  for (let r = 0; r < rings; r++)
    for (let s = 0; s < sides; s++) {
      const a = base + r * (sides + 1) + s;
      idx.push(a, a + sides + 1, a + 1, a + 1, a + sides + 1, a + sides + 2);
    }
  for (let i = 0; i < 8; i++) {
    const y0 = h * (0.2 + 0.095 * i + rnd() * 0.025);
    const ang = i * 2.4 + rnd() * 0.5 + seed * 0.7;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const sx = -dz;
    const sz = dx;
    const len = 0.72 + rnd() * 0.34;
    const rise = 0.16 + rnd() * 0.1;
    const droop = 0.3 + rnd() * 0.22;
    const bw = 0.06;
    const mw = 0.07;
    const tw = 0.018;
    const p0: V3 = [dx * 0.025, y0, dz * 0.025];
    const p1: V3 = [dx * len * 0.55, y0 + rise, dz * len * 0.55];
    const p2: V3 = [dx * len, y0 + rise - droop, dz * len];
    const n: V3 = [dx * 0.3, 0.92, dz * 0.3];
    const nl: V3 = [-dx * 0.3, -0.92, -dz * 0.3];
    for (const [sign, nn] of [[1, n], [-1, nl]] as const) {
      const a = push([p0[0] - sx * bw, p0[1], p0[2] - sz * bw], nn, 0, -bw);
      const b = push([p0[0] + sx * bw, p0[1], p0[2] + sz * bw], nn, 0, bw);
      const c = push([p1[0] - sx * mw, p1[1], p1[2] - sz * mw], nn, len * 0.55, -mw);
      const d = push([p1[0] + sx * mw, p1[1], p1[2] + sz * mw], nn, len * 0.55, mw);
      const e = push([p2[0] - sx * tw, p2[1], p2[2] - sz * tw], nn, len, -tw);
      const f = push([p2[0] + sx * tw, p2[1], p2[2] + sz * tw], nn, len, tw);
      if (sign > 0) idx.push(a, b, c, b, d, c, c, d, e, d, f, e);
      else idx.push(a, c, b, b, c, d, c, e, d, d, e, f);
    }
  }
  const tb = pos.length / 3;
  for (let s = 0; s <= 4; s++) {
    const a = (s / 4) * Math.PI * 2;
    push([Math.cos(a) * 0.022, h, Math.sin(a) * 0.022], [Math.cos(a), 0.4, Math.sin(a)], s * 0.02, h);
  }
  const tip = push([0.01, h + 0.17, 0.01], [0, 1, 0], 0.05, h + 0.17);
  for (let s = 0; s < 4; s++) idx.push(tb + s, tip, tb + s + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export function cornPlant(k: Kit, h: number, seed: number) {
  k.geo("field#6b7a45", cornGeometry(h, seed));
}

/** Shallow gravel bar with boulders and driftwood. */
export function gravelBar(k: Kit, x: number, z: number, len: number, wid: number, top: number, seed: number) {
  const rnd = mulberry32(seed);
  const bed = riverY(x, z);
  const mound = new THREE.SphereGeometry(1, 16, 8);
  k.geo("gravel#a39a88", mound, new THREE.Matrix4().makeScale(len / 2, top - bed + 0.35, wid / 2).setPosition(x, bed - 0.35, z));
  k.geo("gravel#8a8274", new THREE.SphereGeometry(1, 12, 6), new THREE.Matrix4().makeScale(len * 0.32, 0.22, wid * 0.42).setPosition(x + len * 0.18, top - 0.12, z + wid * 0.12));
  const rock = new THREE.IcosahedronGeometry(1, 0);
  const n = 10 + Math.floor(rnd() * 6);
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 0.55 + rnd() * 0.6;
    const px = x + Math.cos(a) * (len / 2) * r;
    const pz = z + Math.sin(a) * (wid / 2) * r * 1.25;
    const s = 0.16 + rnd() * 0.42;
    const m = new THREE.Matrix4()
      .makeRotationFromEuler(new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3))
      .scale(new THREE.Vector3(s * (0.8 + rnd() * 0.6), s * (0.55 + rnd() * 0.4), s * (0.8 + rnd() * 0.6)))
      .setPosition(px, riverY(px, pz) + s * 0.3, pz);
    k.geo(rnd() < 0.5 ? "gravel#7d776c" : "concrete#8a857c", rock, m);
  }
  if (rnd() < 0.8) {
    const lx = x + (rnd() - 0.5) * len * 0.5;
    const lz = z + (rnd() - 0.5) * wid * 0.4;
    k.cyl("timber#6a5a48", 0.09, 1.6 + rnd() * 1.4, lx, top + 0.06, lz, { axis: "x", sides: 7, ry: rnd() * 1.2 });
  }
}

export function reedPatch(k: Kit, x: number, z: number, w: number, d: number, count: number, seed: number, y = riverY(x, z)) {
  k.at(0, y, 0, 0, () => reeds(k, x, z, 0, w, d, count, seed));
}

/** Low-poly conifer for the bare hills. */
export function conifer(k: Kit, x: number, y: number, z: number, h: number, seed: number) {
  const rnd = mulberry32(seed);
  const mat = rnd() < 0.5 ? "field#2f3a2a" : "field#3a4430";
  k.cyl("timber#3e342a", 0.1 + h * 0.012, h * 0.34, x, y - 0.2, z, { r2: 0.05, sides: 5 });
  for (let i = 0; i < 3; i++) {
    const t = i / 3;
    k.cyl(mat, h * (0.2 - t * 0.05), h * 0.42, x, y + h * (0.2 + t * 0.24), z, { r2: 0.02, sides: 6 });
  }
}

function gableRoof(k: Kit, w: number, d: number, y: number, rh: number, mat: string, gableMat: string, over = 0.45) {
  const half = d / 2 + over;
  const len = Math.hypot(half, rh);
  const ang = Math.atan2(rh, half);
  for (const s of [1, -1]) k.box(mat, w + over * 2, 0.11, len, 0, y + rh / 2 - 0.02, (s * half) / 2, { rx: s * ang, bevel: 0.015 });
  k.box(mat, w + over * 2 + 0.08, 0.13, 0.26, 0, y + rh - 0.04, 0, { bevel: 0.02 });
  const tri = new THREE.Shape();
  tri.moveTo(-d / 2, 0);
  tri.lineTo(d / 2, 0);
  tri.lineTo(0, rh);
  tri.closePath();
  for (const s of [-1, 1]) k.at(s * (w / 2 - 0.08), y, 0, Math.PI / 2, () => k.extrude(gableMat, tri, 0.16, { bevel: 0.01 }));
}

export interface HouseOptions {
  w?: number;
  d?: number;
  h?: number;
  roof?: "tile" | "rust" | "corrugated";
  wall?: "whitewash" | "plaster" | "block";
  chimney?: "brick" | "pipe" | "none";
  porch?: boolean;
  slogan?: string;
  seed?: number;
}

/** A low, weathered North Korean village house facing +z (the river). */
export function nkHouse(k: Kit, x: number, y: number, z: number, ry: number, o: HouseOptions = {}) {
  const w = o.w ?? 8.5;
  const d = o.d ?? 5.2;
  const h = o.h ?? 2.5;
  const roofMat = o.roof === "rust" ? "rust#6a5a4c" : o.roof === "corrugated" ? "corrugated#8a8c8a" : "roofTile#4a4a48";
  const wallMat = o.wall === "plaster" ? "plaster#a89f8e" : o.wall === "block" ? "block#9a968c" : "whitewash#c9c2b0";
  const rnd = mulberry32(o.seed ?? 1);
  const rh = 0.95 + rnd() * 0.35;
  const top = 0.2 + h;
  k.at(x, y, z, ry, () => {
    k.box("concrete#8a857c", w + 0.36, 0.55, d + 0.36, 0, -0.35, 0, { bevel: 0.02 });
    k.box(wallMat, w, h, d, 0, 0.2, 0, { bevel: 0.025 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("timber#54443a", 0.17, h + 0.04, 0.17, sx * (w / 2 - 0.02), 0.2, sz * (d / 2 - 0.02), { bevel: 0.012 });
    for (const sz of [-1, 1]) k.box("timber#54443a", w + 0.08, 0.15, 0.12, 0, top - 0.12, sz * (d / 2 + 0.02), { bevel: 0.012 });
    gableRoof(k, w, d, top, rh, roofMat, wallMat);
    const dx = -w * 0.24 + (rnd() - 0.5) * 0.5;
    k.box("timber#4a3a2c", 1.0, 1.95, 0.07, dx, 0.2, d / 2 + 0.035, { bevel: 0.012 });
    for (const s of [-1, 1]) k.box("timber#3a2e24", 0.08, 2.0, 0.1, dx + s * 0.54, 0.2, d / 2 + 0.04, { bevel: 0.01 });
    k.box("timber#3a2e24", 1.16, 0.09, 0.1, dx, 2.15, d / 2 + 0.04, { bevel: 0.01 });
    k.box("concrete#8f8a80", 1.3, 0.16, 0.6, dx, 0.02, d / 2 + 0.3, { bevel: 0.02 });
    const wins = w > 8.6 ? [w * 0.1, w * 0.36] : [w * 0.22];
    for (const wx of wins) {
      k.box("paint#cfc9b8", 1.12, 0.98, 0.07, wx, 1.05, d / 2 + 0.03, { bevel: 0.012 });
      k.box("glassDark#26303a", 0.94, 0.8, 0.05, wx, 1.14, d / 2 + 0.05, { bevel: 0.006 });
      k.box("paint#cfc9b8", 0.045, 0.8, 0.06, wx, 1.14, d / 2 + 0.07, { bevel: 0.004 });
      k.box("paint#cfc9b8", 0.94, 0.045, 0.06, wx, 1.52, d / 2 + 0.07, { bevel: 0.004 });
      k.box("concrete#9a958a", 1.24, 0.07, 0.16, wx, 1.0, d / 2 + 0.08, { bevel: 0.01 });
    }
    for (const s of [-1, 1]) {
      k.box("paint#cfc9b8", 0.07, 0.9, 1.0, s * (w / 2 + 0.03), 1.1, 0.2, { bevel: 0.012 });
      k.box("glassDark#26303a", 0.05, 0.72, 0.82, s * (w / 2 + 0.05), 1.19, 0.2, { bevel: 0.006 });
    }
    if (o.porch) {
      k.box(roofMat, w * 0.44, 0.08, 1.15, dx, 2.3, d / 2 + 0.55, { rx: 0.2, bevel: 0.015 });
      for (const s of [-1, 1]) k.box("timber#4a3a2c", 0.1, 2.0, 0.1, dx + s * w * 0.2, 0.2, d / 2 + 1.02, { bevel: 0.01 });
    }
    if (o.chimney === "brick") {
      k.box("brick#8a6a5a", 0.46, rh + 1.15, 0.46, w * 0.3, top + 0.15, -d * 0.16, { bevel: 0.02 });
      k.box("concrete#8f8a80", 0.58, 0.09, 0.58, w * 0.3, top + rh + 1.28, -d * 0.16, { bevel: 0.02 });
    } else if (o.chimney === "pipe") {
      k.cyl("rust#6a5a4a", 0.075, rh + 1.5, w * 0.3, top + 0.1, -d * 0.16, { sides: 8 });
      k.cyl("rust#5a4c40", 0.16, 0.08, w * 0.3, top + rh + 1.55, -d * 0.16, { r2: 0.03, sides: 8 });
    }
    if (o.slogan) k.print(o.slogan, Math.min(3.8, w * 0.46), 0.46, 0, top - 0.36, d / 2 + 0.045);
  });
}

export function yardFence(k: Kit, x: number, y: number, z: number, ry: number, w: number, d: number, mat = "timber#5b4a3a", h = 0.95) {
  k.at(x, y, z, ry, () => {
    const t = 0.22;
    const foot = 0.3;
    k.box(mat, w, h + foot, t, 0, -foot, -d / 2, { bevel: 0.02 });
    k.box(mat, t, h + foot, d, -w / 2, -foot, 0, { bevel: 0.02 });
    k.box(mat, t, h + foot, d, w / 2, -foot, 0, { bevel: 0.02 });
    k.box(mat, w * 0.36, h + foot, t, -w * 0.32, -foot, d / 2, { bevel: 0.02 });
    k.box(mat, w * 0.36, h + foot, t, w * 0.32, -foot, d / 2, { bevel: 0.02 });
    for (const s of [-1, 1]) k.box("timber#4a3a2c", 0.16, h + foot + 0.35, 0.16, s * w * 0.14, -foot, d / 2, { bevel: 0.012 });
  });
}

export function onggi(k: Kit, x: number, y: number, z: number, s = 1) {
  const profile: [number, number][] = [[0, 0], [0.2, 0.02], [0.3, 0.22], [0.32, 0.42], [0.24, 0.62], [0.26, 0.7], [0.2, 0.72], [0.19, 0.66]];
  k.lathe("brick#4a3a30", profile.map(([r, h]) => [r * s, h * s] as const), x, y, z, { sides: 12 });
}

export function woodStack(k: Kit, x: number, y: number, z: number, ry: number, w = 1.6, rows = 4) {
  k.at(x, y, z, ry, () => {
    const n = Math.floor(w / 0.14);
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < n; i++) k.cyl("timber#6a5540", 0.06, 0.55, -w / 2 + (i + 0.5) * 0.14, r * 0.115 + 0.06, 0, { axis: "z", sides: 6 });
  });
}

/** Chinese border guard booth with roof sign, windows and eave light. */
export function chinaBooth(k: Kit, x: number, z: number, ry = 0) {
  k.at(x, 0, z, ry, () => {
    k.box("concrete#8f8a80", 3.6, 0.16, 3.0, 0, 0, 0, { bevel: 0.02 });
    k.box("paint#e4e4de", 2.7, 2.55, 2.3, 0, 0.16, 0, { bevel: 0.03 });
    k.box("paint#1f4f9a", 2.74, 0.34, 2.34, 0, 1.02, 0, { bevel: 0.01 });
    k.box("paint#46525c", 2.74, 0.42, 2.34, 0, 0.16, 0, { bevel: 0.01 });
    k.box("paint#3c4a58", 3.2, 0.16, 2.8, 0, 2.71, 0, { bevel: 0.03 });
    k.box("paint#3c4a58", 3.0, 0.1, 2.6, 0, 2.87, 0, { bevel: 0.02 });
    k.box("paint#d8d8d2", 1.7, 1.15, 0.08, 0.2, 1.5, 1.16, { bevel: 0.015 });
    k.box("glassDark#26323a", 1.5, 0.95, 0.06, 0.2, 1.6, 1.19, { bevel: 0.008 });
    k.box("paint#d8d8d2", 0.05, 0.95, 0.07, 0.2, 1.6, 1.21, { bevel: 0.004 });
    k.box("paint#d8d8d2", 0.08, 1.1, 1.3, 1.36, 1.5, 0, { bevel: 0.015 });
    k.box("glassDark#26323a", 0.06, 0.9, 1.1, 1.39, 1.6, 0, { bevel: 0.008 });
    k.box("paint#9aa4ac", 0.07, 2.0, 0.9, -1.37, 0.16, 0.2, { bevel: 0.012 });
    k.box("steel#8a9093", 0.05, 0.12, 0.05, -1.42, 1.15, 0.5, { bevel: 0.01 });
    k.box("paint#1f4f9a", 2.5, 0.86, 0.1, 0, 2.95, 1.2, { bevel: 0.02 });
    k.print("print_china_border", 2.3, 0.72, 0, 3.38, 1.26);
    for (const s of [-1, 1]) k.box("steel#7d8487", 0.06, 0.5, 0.06, s * 1.0, 2.87, 1.2, { bevel: 0.006 });
    k.box("glow2#fff1c9", 0.3, 0.07, 0.14, 0.2, 2.62, 1.3, { bevel: 0.01 });
    k.box("paint#d0d0ca", 0.85, 0.6, 0.34, 1.0, 0.3, -1.3, { bevel: 0.02 });
    k.cyl("plastic#2a2c2e", 0.2, 0.03, 1.0, 0.6, -1.48, { axis: "z", sides: 16 });
  });
}

export function boomGate(k: Kit, x: number, z: number, ry: number, len: number) {
  k.at(x, 0, z, ry, () => {
    k.box("concrete#8f8a80", 0.7, 0.12, 0.7, 0, 0, 0, { bevel: 0.02 });
    k.box("paint#d8b21a", 0.34, 1.15, 0.34, 0, 0.12, 0, { bevel: 0.03 });
    k.box("paint#2a2e32", 0.4, 0.16, 0.4, 0, 1.27, 0, { bevel: 0.02 });
    const n = 8;
    const seg = len / n;
    for (let i = 0; i < n; i++) k.box(i % 2 ? "paint#d8d8d2" : "paint#c81e1e", seg, 0.09, 0.09, 0.2 + (i + 0.5) * seg, 1.02, 0, { bevel: 0.012 });
    k.box("paint#2a2e32", 0.5, 0.12, 0.12, -0.15, 1.02, 0, { bevel: 0.02 });
  });
}

export function borderMarker(k: Kit, x: number, z: number, ry = 0) {
  k.at(x, 0, z, ry, () => {
    k.box("concrete#9a958a", 0.78, 0.26, 0.56, 0, 0, 0, { bevel: 0.03 });
    k.box("whitewash#d6d0c0", 0.52, 1.05, 0.22, 0, 0.26, 0, { bevel: 0.025 });
    k.box("concrete#9a958a", 0.6, 0.08, 0.3, 0, 1.31, 0, { bevel: 0.02 });
    k.print(PRINT_TUMEN_MARKER, 0.42, 0.86, 0, 0.8, 0.115);
  });
}

export function sloganBoard(k: Kit, x: number, y: number, z: number, ry: number, print: string, w: number, h: number, postH = 1.2) {
  k.at(x, y, z, ry, () => {
    for (const s of [-1, 1]) k.box("timber#4e4034", 0.14, postH + h, 0.14, s * w * 0.36, 0, -0.06, { bevel: 0.012 });
    k.box("paint#b8b2a4", w + 0.12, h + 0.12, 0.07, 0, postH - 0.06, 0, { bevel: 0.015 });
    k.print(print, w, h, 0, postH + h / 2, 0.045);
  });
}

/** A line of utility poles along x with sagging wires. */
export function poleLine(k: Kit, xs: readonly number[], z: number, height = 9) {
  for (const x of xs) utilityPole(k, x, z, Math.PI / 2, { height });
  for (let i = 0; i + 1 < xs.length; i++) {
    const [a, b] = [xs[i]!, xs[i + 1]!];
    for (const [dy, dz] of [[height - 0.5, -0.85], [height - 0.5, 0.85], [height - 1.15, -0.35], [height - 1.15, 0.35]] as const) {
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(a, dy, z + dz), new THREE.Vector3((a + b) / 2, dy - 1.1, z + dz), new THREE.Vector3(b, dy, z + dz));
      k.geo("plastic#16181a", new THREE.TubeGeometry(curve, 12, 0.012, 4, false));
    }
  }
}

/** One leaf of a chain-link gate, hinged at (x, z) and extending along local +x. */
export function gateLeaf(k: Kit, x: number, z: number, ry: number, w: number, h: number) {
  k.at(x, 0, z, ry, () => {
    k.box("steel#7d8588", w, 0.06, 0.06, w / 2, 0.08, 0, { bevel: 0.008 });
    k.box("steel#7d8588", w, 0.06, 0.06, w / 2, h, 0, { bevel: 0.008 });
    for (const s of [0, w]) k.box("steel#7d8588", 0.06, h + 0.06, 0.06, s, 0.08, 0, { bevel: 0.008 });
    k.box("steel#7d8588", 0.05, 0.05, 0.05, w / 2, 0.08, 0, { bevel: 0.006, rz: Math.atan2(h, w) });
    k.sheet("mesh#8f979a", w, h - 0.1, w / 2, h / 2 + 0.08, 0);
    for (const y of [h * 0.4, h * 0.7]) k.box("steel#7d8588", w, 0.03, 0.03, w / 2, y, 0.02, { bevel: 0.004 });
  });
}

/** Cut concertina and dangling wire at the hole in the north fence. */
export function cutFenceGap(k: Kit, x0: number, x1: number, z: number) {
  const mid = (x0 + x1) / 2;
  const lean = (x: number, rz: number) => k.with(new THREE.Matrix4().makeRotationZ(rz).setPosition(x, 0, z), () => k.cyl("timber#5b4a3a", 0.055, 2.3, 0, 0, 0, { sides: 8, bevel: 0.004 }));
  lean(x0, -0.28);
  lean(x1, 0.34);
  concertina(k, x0 + 0.2, z + 0.35, x1 - 0.1, z + 0.9, 0.3, { radius: 0.3, pitch: 0.3, seed: 91 });
  for (const [y, sag] of [[0.5, 0.35], [1.0, 0.5], [1.5, 0.42]] as const) {
    const pts: V3[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      pts.push([x0 + (x1 - x0) * t, y - sag * 4 * t * (1 - t), z + 0.15 * Math.sin(t * 3.1)]);
    }
    k.pipe("steel#8a9093", pts, 0.003, { sides: 4 });
  }
  k.with(new THREE.Matrix4().makeRotationZ(0.9).setPosition(mid, 0.9, z + 0.2), () => k.cyl("steel#8a9093", 0.004, 1.4, 0, -0.7, 0, { sides: 4 }));
}

const WATER_VERT = /* glsl */ `
varying vec3 vWorld;
#include <common>
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir, uSunColor, uSkyHorizon, uSkyZenith, uShallow, uDeep, uFoam;
varying vec3 vWorld;
#include <common>
#include <fog_pars_fragment>

float wHash(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.5); return fract(p.x * p.y); }
float wNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float wHeight(vec2 p) {
  float t = uTime;
  float h = 0.0;
  h += 0.55 * wNoise(p * vec2(0.5, 1.1) + vec2(-t * 0.85, 0.0));
  h += 0.28 * wNoise(p * vec2(1.2, 2.4) + vec2(-t * 1.9, 0.37));
  h += 0.13 * wNoise(p * vec2(2.8, 4.8) + vec2(-t * 3.6, 1.7));
  h += 0.06 * wNoise(p * vec2(6.5, 9.5) + vec2(-t * 5.6, 4.1));
  return h;
}
void main() {
  vec2 p = vWorld.xz;
  float e = 0.09;
  float hx = wHeight(p + vec2(e, 0.0)) - wHeight(p - vec2(e, 0.0));
  float hz = wHeight(p + vec2(0.0, e)) - wHeight(p - vec2(0.0, e));
  vec3 N = normalize(vec3(-hx * 1.5, 1.0, -hz * 1.5));
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = max(dot(N, V), 0.0);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N);
  vec3 sky = mix(uSkyHorizon, uSkyZenith, clamp(R.y * 1.6, 0.0, 1.0)) * 0.6;
  float sunDot = max(dot(R, uSunDir), 0.0);
  float spec = pow(sunDot, 260.0) * 6.0 + pow(sunDot, 24.0) * 0.25;
  float depth = smoothstep(11.4, 5.0, abs(p.y));
  vec3 body = mix(uShallow, uDeep, depth);
  float streak = wNoise(vec2(p.x * 0.9 - uTime * 1.6, p.y * 3.2)) * wNoise(vec2(p.x * 2.3 - uTime * 2.6, p.y * 5.5 + 3.0));
  float edge = 1.0 - smoothstep(0.0, 0.55, depth);
  float foam = smoothstep(0.55, 0.85, streak) * 0.35 * (0.25 + 0.75 * edge);
  foam += smoothstep(0.62, 0.92, wNoise(vec2(p.x * 0.35 - uTime * 0.9, p.y * 0.8))) * 0.08;
  vec3 col = mix(body, sky, F) + uSunColor * spec;
  col = mix(col, uFoam, clamp(foam, 0.0, 0.6));
  float alpha = clamp(mix(0.35, 0.8, F) + foam * 0.35, 0.0, 0.9);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export interface TumenWater {
  mesh: THREE.Mesh;
  update: (t: number) => void;
}

export interface WaterLook {
  sunDir: V3;
  sunColour: V3;
  horizon: string;
  zenith: string;
  shallow: string;
  deep: string;
  foam: string;
}

/** Flowing river surface: fresnel sky reflection, sun glint, foam streaks, fog. */
export function createTumenWater(look: WaterLook): TumenWater {
  const geo = new THREE.PlaneGeometry(340, 23.6, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(...look.sunDir).normalize() },
    uSunColor: { value: new THREE.Color(...look.sunColour) },
    uSkyHorizon: { value: new THREE.Color(look.horizon) },
    uSkyZenith: { value: new THREE.Color(look.zenith) },
    uShallow: { value: new THREE.Color(look.shallow) },
    uDeep: { value: new THREE.Color(look.deep) },
    uFoam: { value: new THREE.Color(look.foam) },
    fogColor: { value: new THREE.Color("#b8c2c0") },
    fogDensity: { value: 0.0012 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, fog: true, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, WATER_Y, 0);
  mesh.name = "tumen-water";
  mesh.renderOrder = 2;
  return { mesh, update: (t) => void (uniforms.uTime.value = t) };
}

/** Soft low mist cards drifting over the river and the village. */
export function mistCards(tint = "#f2e6d8", strength = 1) {
  const group = new THREE.Group();
  group.name = "Mist";
  const tex = createCanvasTexture(8, 2, (c, w, h) => {
    const rnd = mulberry32(77);
    for (let i = 0; i < 30; i++) {
      const x = w * (0.1 + rnd() * 0.8);
      const y = h * (0.42 + rnd() * 0.34);
      const rx = w * (0.05 + rnd() * 0.11);
      const ry = h * (0.12 + rnd() * 0.22);
      c.save();
      c.translate(x, y);
      c.scale(1, ry / rx);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, "rgba(255,255,255,0.2)");
      g.addColorStop(0.55, "rgba(255,255,255,0.08)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, rx, 0, 7);
      c.fill();
      c.restore();
    }
  }, { pxPerM: 128, maxPx: 1024 });
  const cards: [number, number, number, number, number, number][] = [
    [0, 1.7, -14, 130, 3.0, 0.4],
    [-24, 2.8, -25, 160, 7, 0.34],
    [30, 4.4, -41, 180, 10, 0.3],
    [-8, 7.0, -65, 210, 14, 0.28],
    [10, 11.5, -100, 260, 22, 0.3],
  ];
  for (const [x, y, z, w, h, opacity] of cards) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: opacity * strength, depthWrite: false, fog: true, color: tint, side: THREE.DoubleSide }),
    );
    m.position.set(x, y, z);
    m.renderOrder = 3;
    m.name = "mist";
    group.add(m);
  }
  return group;
}
