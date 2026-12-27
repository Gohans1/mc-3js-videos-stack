import { createCanvasTexture } from "film-stage/canvas";
import { fbm, mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";

const smooth = THREE.MathUtils.smoothstep;

export const DMZ = {
  fenceSouth: 18,
  fenceInner: 14.2,
  fenceNorth: -18,
  mdl: 0,
  trackSouth: 21.2,
  trackNorth: -21.0,
  half: 118,
  extent: { x0: -320, x1: 320, z0: -260, z1: 120 },
} as const;

/** Ground height in metres. Flat at both fence lines (z = ±18) and at the camera (0, 26); rolling hills beyond. */
export function dmzHeight(x: number, z: number): number {
  const n = (px: number, pz: number, s: number, o = 3) => fbm(px, pz, o, s) * 2 - 1;
  const az = Math.abs(z);
  const win = 1 - smooth(az, 13, 17.5);
  const mid = Math.exp(-((z / 8.5) ** 2));
  const nmz = win * (0.46 * mid * (0.78 + 0.22 * n(x * 0.05, 0, 3)) + 0.11 * n(x * 0.17, z * 0.17, 7, 2) * (1 - 0.55 * mid));
  const southT = smooth(z, 25, 100);
  const south = southT * (1.6 + 2.0 * n(x * 0.02 + 3, z * 0.02, 13) + 0.7 * n(x * 0.07, z * 0.07, 17, 2));
  const northT = smooth(-z, 23, 100);
  const north = northT * (4.6 + 3.4 * n(x * 0.017 + 9, z * 0.017, 19) + 1.0 * n(x * 0.055, z * 0.055, 29, 2));
  const farT = smooth(-z, 95, 250);
  const far = farT * (30 + 18 * n(x * 0.008 + 2, z * 0.008, 31) + 6 * n(x * 0.028, z * 0.028, 37, 2));
  const sideT = smooth(Math.abs(x), 120, 210);
  const side = sideT * (4.5 + 3.5 * n(x * 0.014, z * 0.014, 41) + 1.2 * n(x * 0.05, z * 0.05, 43, 2));
  return nmz + south + north + far + side;
}

function gridLines() {
  const xs: number[] = [];
  for (let x = DMZ.extent.x0; x <= DMZ.extent.x1; x += 5) xs.push(x);
  const zs: number[] = [];
  for (let z = -260; z < -60; z += 8) zs.push(z);
  for (let z = -60; z < -27; z += 2) zs.push(z);
  for (let z = -27; z <= 27.001; z += 1.5) zs.push(Math.round(z * 100) / 100);
  for (let z = 29; z < 60; z += 2) zs.push(z);
  for (let z = 60; z <= 120; z += 6) zs.push(z);
  return { xs, zs };
}

function stripGeometry(xs: readonly number[], zs: readonly number[], rows: readonly number[]) {
  const cols = xs.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (const j of rows) {
    const z = zs[j]!;
    for (const x of xs) {
      pos.push(x, dmzHeight(x, z), z);
      uv.push(x, -z);
    }
  }
  for (let r = 0; r + 1 < rows.length; r++) {
    for (let i = 0; i + 1 < cols; i++) {
      const a = r * cols + i;
      idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** One continuous heightfield split into three material strips: bare north, no-man's land, lush south. */
export function buildTerrain(k: Kit) {
  const { xs, zs } = gridLines();
  const at = (z: number) => zs.findIndex((v) => Math.abs(v - z) < 1e-6);
  const iNorth = at(DMZ.fenceNorth);
  const iSouth = at(DMZ.fenceSouth);
  if (iNorth < 0 || iSouth < 0) throw new Error("dmz: fence rows missing from terrain grid");
  const north = Array.from({ length: iNorth + 1 }, (_, i) => i);
  const corridor = Array.from({ length: iSouth - iNorth + 1 }, (_, i) => iNorth + i);
  const south = Array.from({ length: zs.length - iSouth }, (_, i) => iSouth + i);
  k.geo("dirt#7f684e", stripGeometry(xs, zs, north));
  k.geo("reed#596034", stripGeometry(xs, zs, corridor));
  k.geo("field#46602e", stripGeometry(xs, zs, south));
}

function ridge(k: Kit, o: { x0: number; x1: number; base: number; amp: number; seed: number; mat: string; depth: number; cols?: number }) {
  const cols = o.cols ?? 64;
  const rows = [-1, -0.62, -0.3, 0, 0.3, 0.68, 1];
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= cols; i++) {
    const x = o.x0 + ((o.x1 - o.x0) * i) / cols;
    const crest = o.base + o.amp * (0.52 * fbm(x * 0.0034 + o.seed, o.seed * 0.7, 4, o.seed) + 0.48 * Math.pow(fbm(x * 0.011 + o.seed * 2, 3.1, 3, o.seed + 5), 1.5));
    for (const r of rows) {
      const zz = r <= 0 ? -r * o.depth : -r * o.depth * 1.7;
      const yy = -12 + (crest + 12) * Math.pow(1 - Math.abs(r), 1.12);
      pos.push(x, yy, zz);
      uv.push(x, zz);
    }
  }
  const stride = rows.length;
  for (let i = 0; i < cols; i++) {
    for (let r = 0; r + 1 < stride; r++) {
      const a = i * stride + r;
      idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.getAttribute("normal").getY(0) < 0) {
    g.index!.array.reverse();
    g.computeVertexNormals();
  }
  k.geo(o.mat, g);
}

/** Layered mountain ridges: bare brown north, hazy far ranges, valley walls east and west. */
export function buildRidges(k: Kit) {
  const north = [
    { z: -330, x0: -950, x1: 950, base: 34, amp: 62, depth: 110, mat: "dirt#6f5c46", seed: 3 },
    { z: -530, x0: -1350, x1: 1350, base: 62, amp: 100, depth: 160, mat: "dirt#6b5d52", seed: 7 },
    { z: -830, x0: -1850, x1: 1850, base: 108, amp: 156, depth: 220, mat: "dirt#67615b", seed: 11 },
    { z: -1260, x0: -2500, x1: 2500, base: 152, amp: 220, depth: 300, mat: "dirt#646260", seed: 13 },
  ];
  for (const r of north) k.at(0, 0, r.z, 0, () => ridge(k, r));
  const side = [
    { ox: 430, oz: -120, ry: -Math.PI / 2, x0: -520, x1: 520, base: 30, amp: 56, depth: 120, mat: "dirt#6f5c46", seed: 17 },
    { ox: -430, oz: -120, ry: Math.PI / 2, x0: -520, x1: 520, base: 30, amp: 56, depth: 120, mat: "dirt#6f5c46", seed: 19 },
    { ox: 780, oz: -160, ry: -Math.PI / 2, x0: -820, x1: 820, base: 72, amp: 104, depth: 180, mat: "dirt#70665c", seed: 23 },
    { ox: -780, oz: -160, ry: Math.PI / 2, x0: -820, x1: 820, base: 72, amp: 104, depth: 180, mat: "dirt#70665c", seed: 29 },
  ];
  for (const r of side) k.at(r.ox, 0, r.oz, r.ry, () => ridge(k, r));
}

function coil(k: Kit, x0: number, x1: number, y: number, o: { radius: number; pitch: number; seed: number; mat: string; z?: number; tube?: number; sides?: number }) {
  const random = mulberry32(o.seed);
  const len = x1 - x0;
  const rings = Math.max(2, Math.round(len / o.pitch));
  const ring = new THREE.TorusGeometry(o.radius, o.tube ?? 0.006, 3, o.sides ?? 10);
  const m = new THREE.Matrix4();
  const z0 = o.z ?? 0;
  for (let i = 0; i < rings; i++) {
    m.makeRotationFromEuler(new THREE.Euler((random() - 0.5) * 0.32, Math.PI / 2 + (random() - 0.5) * 0.24, (random() - 0.5) * 0.28));
    m.setPosition(x0 + (i + 0.5) * (len / rings), y + (random() - 0.5) * 0.07, z0 + (random() - 0.5) * 0.06);
    k.geo(o.mat, ring, m);
  }
  for (const dy of [-o.radius * 0.5, o.radius * 0.5]) {
    const pts: V3[] = [];
    for (let i = 0; i <= 8; i++) pts.push([x0 + (i / 8) * len, y + dy + Math.sin(i * 1.7 + o.seed) * 0.024, z0 + Math.cos(i * 1.3 + o.seed) * 0.035]);
    k.pipe(o.mat, pts, 0.004, { sides: 4 });
  }
}

/** Tall chain-link fence with razor-wire concertina on top (and optionally a base coil on the no-man's land side). */
export function razorFence(
  k: Kit,
  x0: number,
  x1: number,
  z: number,
  o: { height?: number; postEvery?: number; seed?: number; post?: string; postR?: number; mesh?: string; wire?: string; coil?: boolean; baseCoil?: boolean; lean?: number; armDir?: number } = {},
) {
  const height = o.height ?? 3.5;
  const postEvery = o.postEvery ?? 3;
  const random = mulberry32(o.seed ?? 11);
  const len = x1 - x0;
  const n = Math.max(1, Math.round(len / postEvery));
  const step = len / n;
  const post = o.post ?? "steel#7c8486";
  const wire = o.wire ?? "steel#8f979a";
  const pr = o.postR ?? 0.055;
  // armDir: which way the top arm (and the concertina it carries) leans; -1 = towards -z (no-man's land for the south rows), +1 = towards +z (north row).
  const armDir = o.armDir ?? -1;
  k.at(x0, 0, z, 0, () => {
    for (let i = 0; i <= n; i++) {
      const x = i * step;
      const lean = (random() - 0.5) * (o.lean ?? 0.05);
      k.with(new THREE.Matrix4().makeRotationZ(lean).setPosition(x, 0, 0), () => {
        k.cyl(post, pr, height + 0.3, 0, 0, 0, { sides: 6 });
        k.box(post, pr * 2.6, 0.06, pr * 2.6, 0, height + 0.26, 0, { bevel: 0.006 });
        k.pipe(post, [[0, height + 0.04, 0], [0, height + 0.56, armDir * 0.44]], 0.028, { sides: 5 });
      });
      k.cyl(post, pr * 1.35, 0.14, x, 0, 0, { sides: 6, bevel: 0.004 });
    }
    for (let i = 0; i < n; i++) {
      const mid = (i + 0.5) * step;
      k.sheet(o.mesh ?? "mesh#8f979a", step, height - 0.08, mid, height / 2 + 0.02, 0);
      for (const y of [0.18, height - 0.06]) k.box(wire, step, 0.026, 0.026, mid, y, 0.035, { bevel: 0 });
    }
    for (const y of [height * 0.3, height * 0.66, height * 0.94]) {
      const pts: V3[] = [];
      for (let i = 0; i <= 24; i++) pts.push([(i / 24) * len, y + Math.sin(i * 1.9 + random() * 2) * 0.018, 0.045]);
      k.pipe(wire, pts, 0.0038, { sides: 4 });
    }
    if (o.coil !== false) coil(k, 0, len, height + 0.44, { radius: 0.42, pitch: 0.62, seed: o.seed ?? 11, mat: wire, z: armDir * 0.44 });
    if (o.baseCoil) coil(k, 0, len, 0.34, { radius: 0.32, pitch: 1.0, seed: (o.seed ?? 11) + 5, mat: wire, z: armDir * 0.52, tube: 0.0055, sides: 6 });
  });
}

/** Dirt strip following the terrain. */
export function ribbon(k: Kit, pts: readonly [number, number][], width: number, mat: string, yOff = 0.03, cross = 4, offset = 0) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const m = Math.max(2, Math.round(curve.getLength() / 1.5));
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= m; i++) {
    const p = curve.getPointAt(i / m);
    const t = curve.getTangentAt(i / m);
    for (let j = 0; j <= cross; j++) {
      const o = (j / cross - 0.5) * width + offset;
      const x = p.x + t.z * o;
      const z = p.z - t.x * o;
      pos.push(x, dmzHeight(x, z) + yOff, z);
      uvs.push(x, -z);
    }
    if (i) {
      for (let j = 0; j < cross; j++) {
        const a = (i - 1) * (cross + 1) + j;
        idx.push(a, a + cross + 1, a + 1, a + 1, a + cross + 1, a + cross + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.getAttribute("normal").getY(0) < 0) {
    g.index!.array.reverse();
    g.computeVertexNormals();
  }
  k.geo(mat, g);
}

export function patrolTrack(k: Kit, pts: readonly [number, number][], width: number, mat: string, rutMat: string, yOff = 0.03) {
  ribbon(k, pts, width, mat, yOff, 4);
  const off = width * 0.26;
  ribbon(k, pts, 0.46, rutMat, yOff + 0.012, 2, -off);
  ribbon(k, pts, 0.46, rutMat, yOff + 0.012, 2, off);
}

/** Two-post sign board. */
export function boardSign(k: Kit, x: number, z: number, ry: number, print: string, w: number, h: number, top: number, o: { post?: string; gap?: number; back?: string; postR?: number } = {}) {
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, ry, () => {
    const gap = o.gap ?? w * 0.36;
    for (const s of [-1, 1]) k.cyl(o.post ?? "steel#8a9093", o.postR ?? 0.045, top + h / 2, s * gap, 0, 0, { sides: 8 });
    k.box(o.back ?? "steel#7d8487", w + 0.05, h + 0.05, 0.03, 0, top - h / 2 - 0.025, 0.02, { bevel: 0.006 });
    k.print(print, w, h, 0, top, 0.045);
  });
}

/** Concrete MDL marker post on the Military Demarcation Line. */
export function mdlMarker(k: Kit, x: number, z: number, ry: number, no: string) {
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, ry, () => {
    k.box("concrete#9a968e", 0.92, 0.18, 0.92, 0, 0, 0, { bevel: 0.03 });
    k.box("whitewash#d2d0c6", 0.46, 1.62, 0.46, 0, 0.18, 0, { bevel: 0.025 });
    k.box("paint#b3201c", 0.48, 0.22, 0.48, 0, 1.6, 0, { bevel: 0.02 });
    k.box("paint#b3201c", 0.48, 0.1, 0.48, 0, 0.18, 0, { bevel: 0.02 });
    k.print(`print_drawn_dmz_mdl_${no}`, 0.4, 0.29, 0, 1.2, 0.236);
    k.print(`print_drawn_dmz_mdl_${no}`, 0.4, 0.29, 0, 1.2, -0.236, { ry: Math.PI });
  });
}

/** Truncated concrete pyramid anti-tank block. */
export function antiTankBlock(k: Kit, x: number, z: number, ry: number, s = 1) {
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, ry, () => {
    k.box("concrete#7a766e", 1.5 * s, 0.16 * s, 1.5 * s, 0, 0, 0, { bevel: 0.03 });
    const g = new THREE.CylinderGeometry(0.24 * s, 0.72 * s, 1.12 * s, 4, 1).toNonIndexed();
    g.computeVertexNormals();
    k.geo("concrete#86827a", g, new THREE.Matrix4().makeRotationY(Math.PI / 4).setPosition(0, 0.12 * s + 0.56 * s, 0));
  });
}

/** South-side ROK guard post: octagonal concrete tower, green trim, glazed cabin, searchlight, ladder. */
export function rokPost(k: Kit, x: number, z: number, ry = 0, o: { height?: number } = {}) {
  const h = o.height ?? 7.2;
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, ry, () => {
    k.box("concrete#9a968e", 4.2, 0.35, 4.2, 0, 0, 0, { bevel: 0.04 });
    k.box("concrete#8f8b82", 3.4, 0.25, 3.4, 0, 0.35, 0, { bevel: 0.03 });
    k.cyl("whitewash#c9c8bf", 1.25, h - 2.5, 0, 0.6, 0, { r2: 0.95, sides: 8, bevel: 0.03 });
    k.cyl("paint#3f5a45", 1.27, 0.3, 0, 0.6 + (h - 2.5) * 0.6, 0, { r2: 1.2, sides: 8, bevel: 0.012 });
    k.box("concrete#8f8d87", 3.6, 0.24, 3.6, 0, h - 1.9, 0, { bevel: 0.03 });
    k.box("whitewash#c4c4bb", 2.5, 2.15, 2.3, 0, h - 1.66, -0.1, { bevel: 0.02 });
    k.box("paint#3f5a45", 2.64, 0.16, 2.44, 0, h + 0.49, -0.1, { bevel: 0.02 });
    k.box("roofTile#4a4f4c", 2.95, 0.16, 2.75, 0, h + 0.65, -0.1, { bevel: 0.03 });
    k.box("glassDark#33424a", 1.9, 0.85, 0.05, 0, h - 0.55, 1.06, { bevel: 0.008 });
    k.box("glassDark#33424a", 0.05, 0.85, 1.6, 1.26, h - 0.55, -0.1, { bevel: 0.008 });
    k.box("glassDark#33424a", 0.05, 0.85, 1.6, -1.26, h - 0.55, -0.1, { bevel: 0.008 });
    for (const s of [-0.32, 0.32]) k.box("paint#3f5a45", 0.05, 0.9, 0.06, s, h - 0.58, 1.07, { bevel: 0.004 });
    k.box("paint#3f5a45", 2.0, 0.06, 0.06, 0, h - 0.14, 1.07, { bevel: 0.004 });
    for (const s of [-1, 1]) {
      k.box("steel#6f7678", 3.6, 0.05, 0.05, 0, h - 0.58, s * 1.78, { bevel: 0.004 });
      k.box("steel#6f7678", 0.05, 0.05, 3.6, s * 1.78, h - 0.58, 0, { bevel: 0.004 });
      for (let i = -3; i <= 3; i++) {
        k.box("steel#6f7678", 0.04, 1.08, 0.04, i * 0.55, h - 1.66, s * 1.78, { bevel: 0.002 });
        k.box("steel#6f7678", 0.04, 1.08, 0.04, s * 1.78, h - 1.66, i * 0.55, { bevel: 0.002 });
      }
    }
    for (const s of [-0.22, 0.22]) k.box("steel#6f7678", 0.04, h - 0.4, 0.04, 1.52 + s, 0.4, 1.2, { bevel: 0.002 });
    for (let y = 0.62; y < h - 0.3; y += 0.34) k.box("steel#6f7678", 0.46, 0.03, 0.03, 1.52, y, 1.2, { bevel: 0.002 });
    k.cyl("steel#5d6467", 0.07, 0.5, -0.9, h + 0.8, 0.7, { sides: 10 });
    k.cyl("steel#4d5457", 0.2, 0.34, -0.9, h + 1.3, 0.7, { axis: "z", sides: 16 });
    k.cyl("glow4#fff1c9", 0.17, 0.03, -0.9, h + 1.3, 0.88, { axis: "z", sides: 16 });
    k.cyl("steel#5d6467", 0.018, 2.6, 0.9, h + 0.8, -0.9, { sides: 6 });
    k.box("steel#5d6467", 0.7, 0.025, 0.025, 0.9, h + 3.3, -0.9, { bevel: 0.002 });
    k.box("steel#5d6467", 0.025, 0.025, 0.7, 0.9, h + 3.3, -0.9, { bevel: 0.002 });
    k.print("print_drawn_dmz_rok_post", 1.3, 0.38, 0, h - 1.25, 1.07);
    k.box("paint#3f5a45", 1.38, 0.44, 0.03, 0, h - 1.47, 1.05, { bevel: 0.006 });
    for (let i = 0; i < 4; i++) k.box("sandbag#9b8c6d", 0.56, 0.2, 0.36, -1.6 + i * 0.56, 0.35, 2.05, { bevel: 0.06, ry: (i % 2) * 0.06 });
    for (let i = 0; i < 3; i++) k.box("sandbag#9b8c6d", 0.56, 0.2, 0.36, -1.32 + i * 0.56, 0.55, 2.05, { bevel: 0.06, ry: (i % 2) * 0.06 });
  });
}

/** North-side KPA guard post: weathered concrete frame, red star emblem, searchlight, loudspeaker, DPRK flag, slogan board. */
export function kpaPost(k: Kit, x: number, z: number, ry = 0, o: { height?: number; flag?: boolean; slogan?: boolean; star?: boolean } = {}) {
  const h = o.height ?? 7.4;
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, ry, () => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      k.box("concrete#8f8b82", 0.64, 0.42, 0.64, sx * 1.3, 0, sz * 1.3, { bevel: 0.03 });
      k.box("plaster#a8a294", 0.3, h - 0.18, 0.3, sx * 1.3, 0.42, sz * 1.3, { bevel: 0.02 });
    }
    for (const y of [h * 0.36, h * 0.7]) {
      for (const s of [-1, 1]) {
        k.box("plaster#a8a294", 2.9, 0.16, 0.16, 0, y, s * 1.3, { bevel: 0.01 });
        k.box("plaster#a8a294", 0.16, 0.16, 2.9, s * 1.3, y, 0, { bevel: 0.01 });
      }
    }
    k.pipe("plaster#a8a294", [[-1.3, 0.55, 1.3], [1.3, h * 0.36, 1.3]], 0.06, { sides: 6 });
    k.pipe("plaster#a8a294", [[1.3, 0.55, 1.3], [-1.3, h * 0.36, 1.3]], 0.06, { sides: 6 });
    k.box("concrete#8f8d87", 3.7, 0.24, 3.7, 0, h, 0, { bevel: 0.03 });
    k.box("plaster#b3ac9c", 2.6, 2.2, 2.4, 0, h + 0.24, -0.15, { bevel: 0.02 });
    k.box("roofTile#4a4b4c", 3.1, 0.18, 2.9, 0, h + 2.44, -0.15, { bevel: 0.03 });
    k.box("roofTile#3f4042", 3.3, 0.12, 0.55, 0, h + 2.6, 1.05, { bevel: 0.02, rx: 0.25 });
    k.box("glassDark#2f3a3d", 2.0, 0.9, 0.05, 0, h + 1.1, 1.07, { bevel: 0.008 });
    k.box("glassDark#2f3a3d", 0.05, 0.9, 1.7, 1.31, h + 1.1, -0.15, { bevel: 0.008 });
    k.box("glassDark#2f3a3d", 0.05, 0.9, 1.7, -1.31, h + 1.1, -0.15, { bevel: 0.008 });
    for (const s of [-0.34, 0.34]) k.box("plaster#8f8878", 0.05, 0.95, 0.06, s, h + 1.07, 1.08, { bevel: 0.004 });
    if (o.star !== false) {
      k.box("paint#b3201c", 0.42, 0.42, 0.04, 0, h + 2.02, 1.07, { bevel: 0.008 });
      k.print("print_drawn_dmz_kpa_emblem", 0.38, 0.38, 0, h + 2.23, 1.1);
    }
    for (const s of [-1, 1]) {
      k.box("steel#6f7678", 3.7, 0.05, 0.05, 0, h + 1.0, s * 1.82, { bevel: 0.004 });
      k.box("steel#6f7678", 0.05, 0.05, 3.7, s * 1.82, h + 1.0, 0, { bevel: 0.004 });
      for (let i = -3; i <= 3; i++) {
        k.box("steel#6f7678", 0.04, 0.76, 0.04, i * 0.56, h + 0.24, s * 1.82, { bevel: 0.002 });
        k.box("steel#6f7678", 0.04, 0.76, 0.04, s * 1.82, h + 0.24, i * 0.56, { bevel: 0.002 });
      }
    }
    for (const s of [-0.22, 0.22]) k.box("steel#6f7678", 0.04, h - 0.3, 0.04, -1.55 + s, 0.3, 1.25, { bevel: 0.002 });
    for (let y = 0.55; y < h - 0.2; y += 0.34) k.box("steel#6f7678", 0.46, 0.03, 0.03, -1.55, y, 1.25, { bevel: 0.002 });
    k.cyl("steel#5d6467", 0.08, 0.5, 1.0, h + 2.6, 0.7, { sides: 10 });
    k.cyl("steel#4d5457", 0.24, 0.4, 1.0, h + 3.1, 0.7, { axis: "z", sides: 16 });
    k.cyl("glow5#fff1c9", 0.2, 0.03, 1.0, h + 3.1, 0.92, { axis: "z", sides: 16 });
    k.cyl("steel#6f7678", 0.03, 1.6, -1.0, h + 2.6, -0.9, { sides: 6 });
    k.cyl("paint#8a8f8c", 0.06, 0.42, -1.0, h + 4.1, -0.9, { r2: 0.24, axis: "z", sides: 14 });
    if (o.flag !== false) {
      k.cyl("steel#b9bdc0", 0.045, 4.2, -1.55, h + 0.24, 1.5, { sides: 8 });
      k.print("print_kpa_flag", 1.5, 0.75, -1.55 + 0.78, h + 3.6, 1.5);
      k.print("print_kpa_flag", 1.5, 0.75, -1.55 + 0.78, h + 3.6, 1.47, { ry: Math.PI });
    }
    if (o.slogan !== false) {
      k.box("paint#b3201c", 3.5, 0.64, 0.08, 0, 1.0, 1.42, { bevel: 0.01 });
      k.print("print_drawn_dmz_kpa_post", 3.3, 0.52, 0, 1.32, 1.47);
    }
    k.box("concrete#8f8b82", 3.0, 0.42, 0.6, 0, 0, 1.72, { bevel: 0.03 });
    for (let i = 0; i < 5; i++) k.box("sandbag#9b8c6d", 0.56, 0.2, 0.36, -1.1 + i * 0.55, 0.42, 1.72, { bevel: 0.06, ry: (i % 2) * 0.08 });
    for (let i = 0; i < 4; i++) k.box("sandbag#9b8c6d", 0.56, 0.2, 0.36, -0.83 + i * 0.55, 0.62, 1.72, { bevel: 0.06, ry: (i % 2) * 0.08 });
  });
}

/** Low concrete listening post with a slit window. */
export function listeningPost(k: Kit, x: number, z: number, ry = 0) {
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, ry, () => {
    k.box("concrete#8f8b82", 2.9, 0.22, 2.5, 0, 0, 0, { bevel: 0.03 });
    k.box("block#9a968c", 2.5, 1.9, 2.1, 0, 0.22, 0, { bevel: 0.03 });
    k.box("concrete#8f8d87", 2.9, 0.24, 2.5, 0, 2.12, 0, { bevel: 0.03 });
    k.box("glassDark#2f3a3d", 1.7, 0.24, 0.06, 0, 1.5, -1.07, { bevel: 0.01 });
    k.box("glassDark#2f3a3d", 1.7, 0.24, 0.06, 0, 1.5, 1.07, { bevel: 0.01 });
    k.box("plastic#1c1e20", 0.9, 1.75, 0.05, 0.6, 0.22, 1.06, { bevel: 0.01 });
    k.cyl("steel#5d6467", 0.025, 2.4, -1.0, 2.36, -0.8, { sides: 6 });
    k.cyl("steel#5d6467", 0.03, 0.5, -1.0, 4.7, -0.8, { sides: 6 });
  });
}

/** Leaning wooden utility pole with insulators. */
export function woodenPole(k: Kit, x: number, z: number, h: number, lean: number, ry = 0) {
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, ry, () => {
    k.cyl("timber#5a4a3a", 0.14, h, 0, 0, 0, { r2: 0.09, sides: 10, bevel: 0.01 });
    k.box("timber#5a4a3a", 2.0, 0.1, 0.1, 0, h - 0.7, 0, { bevel: 0.01, rz: lean });
    k.box("timber#5a4a3a", 1.5, 0.09, 0.09, 0, h - 1.35, 0, { bevel: 0.01, rz: lean });
    for (const sx of [-0.85, -0.35, 0.35, 0.85]) k.cyl("gloss#d7d9d8", 0.045, 0.16, sx, h - 0.6 + sx * lean, 0, { sides: 8 });
  });
}

/** Catenary wires between pole tops. */
export function wires(k: Kit, from: readonly [number, number, number], to: readonly [number, number, number], sag: number, mat = "steel#3a3d3f", r = 0.012) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    pts.push(new THREE.Vector3(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t - sag * 4 * t * (1 - t), from[2] + (to[2] - from[2]) * t));
  }
  k.geo(mat, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, r, 4, false));
}

/** Low shrub made of a few squashed icosahedra. */
export function shrub(k: Kit, x: number, z: number, r: number, seed: number) {
  const random = mulberry32(seed);
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, random() * 6.28, () => {
    for (let i = 0; i < 5; i++) {
      const g = new THREE.IcosahedronGeometry(r * (0.36 + random() * 0.3), 1);
      g.scale(1, 0.72 + random() * 0.3, 1);
      k.geo(i % 2 ? "field#3a4a24" : "reed#48502a", g, new THREE.Matrix4().makeTranslation((random() - 0.5) * r * 1.5, r * 0.28 + random() * r * 0.2, (random() - 0.5) * r * 1.5));
    }
  });
}

/** Broadleaf tree for the lush south side. */
export function broadleaf(k: Kit, x: number, z: number, h: number, seed: number) {
  const random = mulberry32(seed);
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, random() * 6.28, () => {
    k.cyl("bark#5a4a3a", 0.2, h * 0.6, 0, 0, 0, { r2: 0.1, sides: 8 });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * 6.28 + random();
      const r = h * (0.2 + random() * 0.12);
      const g = new THREE.IcosahedronGeometry(r, 1);
      g.scale(1, 0.8 + random() * 0.25, 1);
      k.geo(i % 2 ? "field#3f5a2c" : "field#4a6a34", g, new THREE.Matrix4().makeTranslation(Math.cos(a) * h * 0.14, h * (0.62 + random() * 0.22), Math.sin(a) * h * 0.14));
    }
  });
}

/** Deforested north slope: cut stump or bare snag. */
export function stump(k: Kit, x: number, z: number, h: number, seed: number) {
  const random = mulberry32(seed);
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, random() * 6.28, () => {
    k.cyl("bark#5a4a3a", 0.2, h, 0, 0, 0, { r2: 0.09, sides: 7 });
    if (h > 1.2) {
      for (let i = 0; i < 2; i++) {
        const a = random() * 6.28;
        const y = h * (0.55 + random() * 0.3);
        k.pipe("bark#5a4a3a", [[0, y, 0], [Math.cos(a) * 0.55, y + 0.45, Math.sin(a) * 0.55]], 0.022, { sides: 4 });
      }
    }
  });
}

/** Rusted oil drum. */
export function drum(k: Kit, x: number, z: number, ry: number, mat = "rust#8a5a3c") {
  const y0 = dmzHeight(x, z);
  k.at(x, y0, z, ry, () => {
    k.cyl(mat, 0.29, 0.88, 0, 0, 0, { sides: 16, bevel: 0.015 });
    for (const y of [0.28, 0.6]) k.cyl(mat, 0.3, 0.035, 0, y, 0, { sides: 16, bevel: 0.008 });
  });
}

/** Soft dawn mist billboards drifting over no-man's land. */
export function makeMist(seed = 5) {
  const random = mulberry32(seed);
  const map = createCanvasTexture(4, 2, (c, w, h) => {
    const pen = c as unknown as CanvasRenderingContext2D;
    pen.clearRect(0, 0, w, h);
    for (let i = 0; i < 22; i++) {
      const x = w * (0.1 + random() * 0.8);
      const y = h * (0.46 + random() * 0.36);
      const r = h * (0.14 + random() * 0.24);
      const g = pen.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${0.07 + random() * 0.11})`);
      g.addColorStop(0.55, `rgba(255,255,255,${0.025 + random() * 0.045})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      pen.fillStyle = g;
      pen.fillRect(0, 0, w, h);
    }
  }, { pxPerM: 96, maxPx: 512 });
  const group = new THREE.Group();
  group.name = "Mist";
  const sheets = [
    { x: -14, y: 1.0, z: 8.5, w: 30, h: 2.0, o: 0.5 },
    { x: 12, y: 0.9, z: 3.0, w: 28, h: 1.9, o: 0.5 },
    { x: -5, y: 1.1, z: -3.5, w: 40, h: 2.4, o: 0.55 },
    { x: 16, y: 1.1, z: -10, w: 34, h: 2.4, o: 0.5 },
    { x: -18, y: 1.3, z: -15, w: 44, h: 2.8, o: 0.5 },
    { x: 0, y: 1.8, z: -25, w: 64, h: 3.8, o: 0.42 },
    { x: -6, y: 2.8, z: -44, w: 96, h: 6.0, o: 0.36 },
    { x: 10, y: 4.4, z: -72, w: 140, h: 9, o: 0.3 },
  ];
  const moving: { mesh: THREE.Mesh; x: number; phase: number; amp: number }[] = [];
  for (const [i, s] of sheets.entries()) {
    const mat = new THREE.MeshBasicMaterial({ map, color: "#c8d2d6", transparent: true, opacity: s.o, depthWrite: false, side: THREE.DoubleSide, fog: true });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), mat);
    mesh.position.set(s.x, s.y, s.z);
    mesh.scale.x = i % 2 ? -1 : 1;
    mesh.renderOrder = 2;
    mesh.userData.noBake = true;
    mesh.userData.noShadow = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    moving.push({ mesh, x: s.x, phase: i * 1.7, amp: 0.8 + (i % 3) * 0.5 });
  }
  return {
    group,
    update(t: number) {
      for (const m of moving) m.mesh.position.x = m.x + Math.sin(t * 0.06 + m.phase) * m.amp;
    },
  };
}

const MDL_NUMBERS = ["1012", "1014", "1016", "1018", "1020", "1022", "1024"] as const;

export function registerDmzPrints() {
  for (const no of MDL_NUMBERS) {
    drawnKey(`dmz_mdl_${no}`, {
      w: 0.36,
      h: 0.26,
      pxPerM: 2600,
      roughness: 0.55,
      draw(c, w, h) {
        c.fillStyle = "#e9e6da";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#b3201c";
        c.fillRect(0, 0, w, h * 0.26);
        text(c, "MDL", w / 2, h * 0.135, h * 0.2, { align: "center", colour: "#fff", weight: 800 });
        text(c, no, w / 2, h * 0.5, h * 0.36, { align: "center", colour: "#17191b", weight: 800 });
        text(c, "군사분계선", w / 2, h * 0.82, h * 0.14, { align: "center", colour: "#17191b", weight: 700 });
      },
    });
  }
  drawnKey("dmz_zone", {
    w: 2.6,
    h: 0.9,
    pxPerM: 800,
    roughness: 0.5,
    draw(c, w, h) {
      c.fillStyle = "#1f5a3a";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#f2f2ee";
      c.lineWidth = w * 0.012;
      c.strokeRect(w * 0.015, h * 0.04, w * 0.97, h * 0.92);
      c.fillStyle = "#b3201c";
      c.fillRect(w * 0.03, h * 0.72, w * 0.94, h * 0.22);
      text(c, "비무장지대 DMZ", w / 2, h * 0.26, h * 0.26, { align: "center", colour: "#fff", weight: 800, max: w * 0.9 });
      text(c, "민간인통제선 · CIVILIAN CONTROL LINE", w / 2, h * 0.52, h * 0.11, { align: "center", colour: "#f2f2ee", weight: 700, max: w * 0.9 });
      text(c, "출입금지 · NO ENTRY", w / 2, h * 0.83, h * 0.15, { align: "center", colour: "#fff", weight: 800, max: w * 0.9 });
    },
  });
  drawnKey("dmz_mines_red", {
    w: 1.0,
    h: 0.75,
    pxPerM: 1200,
    roughness: 0.55,
    draw(c, w, h) {
      c.fillStyle = "#f0eee6";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#b3201c";
      c.lineWidth = w * 0.035;
      c.strokeRect(w * 0.03, h * 0.04, w * 0.94, h * 0.92);
      c.fillStyle = "#b3201c";
      c.fillRect(w * 0.03, h * 0.04, w * 0.94, h * 0.24);
      text(c, "위 험", w / 2, h * 0.16, h * 0.17, { align: "center", colour: "#fff", weight: 800 });
      text(c, "지뢰지대", w / 2, h * 0.43, h * 0.2, { align: "center", colour: "#b3201c", weight: 800 });
      text(c, "MINES · DANGER", w / 2, h * 0.62, h * 0.11, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "출입금지 · KEEP OUT", w / 2, h * 0.8, h * 0.1, { align: "center", colour: "#17191b", weight: 700 });
    },
  });
  drawnKey("dmz_north_warning", {
    w: 1.1,
    h: 0.78,
    pxPerM: 1200,
    roughness: 0.6,
    draw(c, w, h) {
      c.fillStyle = "#e6e2d6";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#b3201c";
      c.lineWidth = w * 0.03;
      c.strokeRect(w * 0.03, h * 0.04, w * 0.94, h * 0.92);
      text(c, "경 고", w / 2, h * 0.17, h * 0.17, { align: "center", colour: "#b3201c", weight: 800 });
      text(c, "지뢰지대", w / 2, h * 0.4, h * 0.2, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "출입을 금지한다", w / 2, h * 0.6, h * 0.13, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "조선인민군", w / 2, h * 0.82, h * 0.11, { align: "center", colour: "#b3201c", weight: 800 });
    },
  });
  drawnKey("dmz_kpa_post", {
    w: 3.3,
    h: 0.52,
    pxPerM: 600,
    roughness: 0.6,
    draw(c, w, h) {
      c.fillStyle = "#b3201c";
      c.fillRect(0, 0, w, h);
      text(c, "조선인민군 경계초소", w / 2, h * 0.52, h * 0.56, { align: "center", colour: "#f6e7b0", weight: 800, max: w * 0.94 });
    },
  });
  drawnKey("dmz_kpa_emblem", {
    w: 0.7,
    h: 0.7,
    pxPerM: 1600,
    roughness: 0.55,
    draw(c, w, h) {
      c.fillStyle = "#e9e2cf";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#b3201c";
      c.lineWidth = w * 0.05;
      c.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
      c.fillStyle = "#b3201c";
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? w * 0.15 : w * 0.36;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        c.lineTo(w / 2 + Math.cos(a) * r, h * 0.44 + Math.sin(a) * r);
      }
      c.closePath();
      c.fill();
      text(c, "조선인민군", w / 2, h * 0.86, h * 0.11, { align: "center", colour: "#b3201c", weight: 800, max: w * 0.86 });
    },
  });
  drawnKey("dmz_rok_post", {
    w: 1.3,
    h: 0.38,
    pxPerM: 1200,
    roughness: 0.5,
    draw(c, w, h) {
      c.fillStyle = "#2f4a38";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#e9e9e2";
      c.lineWidth = w * 0.012;
      c.strokeRect(w * 0.02, h * 0.08, w * 0.96, h * 0.84);
      text(c, "경계초소 · GOP", w / 2, h * 0.36, h * 0.34, { align: "center", colour: "#f2f2ee", weight: 800, max: w * 0.9 });
      text(c, "민간인 통제선", w / 2, h * 0.72, h * 0.22, { align: "center", colour: "#f2f2ee", weight: 700, max: w * 0.9 });
    },
  });
}
