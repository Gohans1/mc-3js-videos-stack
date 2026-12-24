import * as THREE from "three";

import type { Kit, Mat, V3 } from "../kit";

/** Two-storey timber house. Its front faces -z at z = 0, the garage wing stands forward on the -x side, the porch on the +x side. */
export const HOUSE = { x0: -5.5, x1: 5.5, depth: 8, wall: 5.5, wing: { x1: -1, z0: -1.6 }, floor: 0.45, pitch: 0.6 } as const;

export interface HouseOptions {
  siding?: string;
  trim?: string;
  door?: string;
  /** Which of the windows have a light on behind them, by index: 0-1 over the garage, 2-3 upstairs, 4-5 downstairs. */
  lit?: readonly number[];
}

type Hole = { u0: number; u1: number; v0: number; v1: number };

/** Overlapping boards on a wall `length` long that stands on z = 0 and faces +z; `gable` is the rise above `h` at its middle. */
function boards(k: Kit, mat: Mat, length: number, h: number, holes: readonly Hole[] = [], gable = 0) {
  const row = 0.13;
  for (let y = 0; y < h + gable - 0.05; y += row) {
    const inset = y + row > h && gable ? ((y + row - h) / gable) * (length / 2) : 0;
    let spans: [number, number][] = [[inset, length - inset]];
    for (const o of holes) {
      if (o.v1 < y + 0.02 || o.v0 > y + row - 0.02) continue;
      spans = spans.flatMap(([a, b]) => ([[a, Math.min(b, o.u0)], [Math.max(a, o.u1), b]] as [number, number][]).filter(([p, q]) => q - p > 0.01));
    }
    for (const [a, b] of spans) k.box(mat, b - a, row + 0.012, 0.014, (a + b) / 2, y, 0.012, { rx: -0.06, bevel: 0 });
  }
}

/** A sloping slab through four corners given anticlockwise seen from above; its underside is `thick` lower. */
function slope(k: Kit, mat: Mat, corners: readonly [V3, V3, V3, V3], thick = 0.1, under: Mat = "paint#d8d5ca") {
  const p = corners.map((c) => new THREE.Vector3(...c));
  const u = p[1]!.clone().sub(p[0]!).normalize();
  const n = u.clone().cross(p[3]!.clone().sub(p[0]!)).normalize();
  const v = n.clone().cross(u);
  const face = (pts: THREE.Vector3[], m: Mat) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts.flatMap((q) => q.toArray()), 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(pts.flatMap((q) => [q.clone().sub(p[0]!).dot(u), q.clone().sub(p[0]!).dot(v)]), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    k.geo(m, g);
  };
  const low = p.map((q) => q.clone().add(new THREE.Vector3(0, -thick, 0)));
  face(p, mat);
  face([...low].reverse(), under);
  for (let i = 0; i < 4; i++) face([low[i]!, low[(i + 1) % 4]!, p[(i + 1) % 4]!, p[i]!], under);
}

/** Sash window in its trim on a wall facing +z, foot at the origin's height. */
function sash(k: Kit, w: number, h: number, lit: boolean, trim: Mat) {
  for (const s of [-1, 1]) k.box(trim, 0.1, h + 0.1, 0.045, s * (w / 2 + 0.05), -0.02, 0.035, { bevel: 0.006 });
  k.box(trim, w + 0.28, 0.14, 0.055, 0, h, 0.038, { bevel: 0.008 });
  k.box(trim, w + 0.28, 0.05, 0.1, 0, -0.05, 0.05, { bevel: 0.01 });
  for (const [y, z] of [[0, 0.005], [h / 2 - 0.02, -0.03]] as const) {
    for (const s of [-1, 1]) k.box(trim, 0.05, h / 2 + 0.02, 0.035, s * (w / 2 - 0.025), y, z, { bevel: 0.004 });
    for (const v of [0, h / 2 - 0.03]) k.box(trim, w - 0.1, 0.05, 0.035, 0, y + v, z, { bevel: 0.004 });
    k.box("glass#c9d8d8", w - 0.1, h / 2 - 0.05, 0.005, 0, y + 0.04, z, { bevel: 0 });
  }
  // Drapes either side of a room that is lit or dark.
  k.box(lit ? "mood2.6#ffcf8f" : "paint#22252a", w + 0.1, h, 0.01, 0, 0, -0.42, { bevel: 0 });
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) k.cyl(`fabric${lit ? "#c9b48c" : "#a9a69c"}`, 0.032, h, s * (w / 2 - 0.03 - i * 0.05), 0, -0.12 - (i % 2) * 0.03, { sides: 10, bevel: 0 });
}

/** Panelled front door with a lit fanlight, its bell and handle, facing +z. */
function frontDoor(k: Kit, colour: string, trim: Mat) {
  const [w, h] = [0.95, 2.1];
  for (const s of [-1, 1]) k.box(trim, 0.13, h + 0.42, 0.06, s * (w / 2 + 0.065), 0, 0.03, { bevel: 0.008 });
  k.box(trim, w + 0.36, 0.14, 0.08, 0, h + 0.42, 0.035, { bevel: 0.01 });
  k.box(trim, w, 0.06, 0.06, 0, h, 0.03, { bevel: 0.006 });
  k.box("mood2#ffd296", w, 0.32, 0.01, 0, h + 0.08, -0.12, { bevel: 0 });
  k.box("glass#c9d8d8", w, 0.32, 0.008, 0, h + 0.08, 0.01, { bevel: 0 });
  k.box(`gloss${colour}`, w - 0.01, h - 0.02, 0.05, 0, 0.01, 0, { bevel: 0.004 });
  for (const s of [-1, 1]) for (const [y, ph] of [[0.16, 0.62], [0.92, 0.95]] as const) {
    k.box(`gloss${colour}`, 0.31, ph, 0.014, s * 0.21, y, 0.026, { bevel: 0.007 });
    k.box(`gloss${colour}`, 0.24, ph - 0.07, 0.02, s * 0.21, y + 0.035, 0.028, { bevel: 0.01 });
  }
  k.pipe("steel#b79a55", [[0.39, 1.0, 0.03], [0.39, 1.0, 0.075], [0.39, 1.22, 0.075], [0.39, 1.22, 0.03]], 0.009, { bend: 0.02 });
  k.cyl("steel#b79a55", 0.026, 0.012, 0.39, 1.33, 0.03, { axis: "z", sides: 24 });
  k.box("steel#b79a55", 0.22, 0.04, 0.008, 0, 0.62, 0.05, { bevel: 0.002 });
  k.box("mat#4a3d2f", 0.85, 0.018, 0.5, 0, 0, 0.42, { bevel: 0.004 });
}

function garageDoor(k: Kit, w: number, h: number) {
  const n = 4;
  for (let i = 0; i < n; i++) {
    k.box("paint#dfddd4", w, h / n - 0.008, 0.04, 0, (i * h) / n, -0.05, { bevel: 0.005 });
    for (let j = 0; j < 8; j++) {
      const x = -w / 2 + ((j + 0.5) * w) / 8;
      if (i === n - 1) k.box("glassDark#2c343a", w / 8 - 0.12, h / n - 0.17, 0.01, x, (i * h) / n + 0.08, -0.03, { bevel: 0.002 });
      k.box("paint#dfddd4", w / 8 - 0.07, h / n - 0.12, 0.012, x, (i * h) / n + 0.06, -0.034, { bevel: 0.005 });
    }
  }
}

export function house(k: Kit, opts: HouseOptions = {}) {
  const { x0, x1, depth: D, wall: H, wing, floor, pitch } = HOUSE;
  const siding = `paint${opts.siding ?? "#c9cdc6"}`;
  const trim = `gloss${opts.trim ?? "#e6e4db"}`;
  const lit = new Set(opts.lit ?? [3, 4]);
  // Foundation in brick, a step proud of the boards.
  k.box("brick", x1 - x0 + 0.06, floor, D + 0.06, 0, 0, D / 2, { bevel: 0 });
  k.box("brick", wing.x1 - x0 + 0.06, floor, -wing.z0 + 0.1, (x0 + wing.x1) / 2, 0, wing.z0 / 2 - 0.02, { bevel: 0 });
  const top = H - floor;
  const face = (ax: number, az: number, bx: number, bz: number, holes: Hole[], gable = 0) => {
    const l = Math.hypot(bx - ax, bz - az);
    k.wall("paint#8c8a82", ax, az, bx, bz, floor, top, 0.1, holes);
    k.at(ax, floor, az, -Math.atan2(bz - az, bx - ax), () => k.at(0, 0, 0.05, 0, () => boards(k, siding, l, top, holes, gable)));
  };
  // Walls run with their outside on the left, so each one's own +z looks out.
  const upper = 3.05;
  const front: Hole[] = [
    { u0: 0.75, u1: 1.75, v0: upper, v1: upper + 1.4 },
    { u0: 2.95, u1: 3.95, v0: upper, v1: upper + 1.4 },
    { u0: 0.7, u1: 2.3, v0: 0.6, v1: 2.15 },
    { u0: 4.0, u1: 5.2, v0: 0, v1: 2.6 },
  ];
  const garage = { w: 3.3, h: 2.35 };
  const mid = (x0 + wing.x1) / 2;
  const half = (wing.x1 - x0) / 2;
  const wingHoles: Hole[] = [
    { u0: half - garage.w / 2, u1: half + garage.w / 2, v0: -0.4, v1: garage.h - 0.35 },
    { u0: half - 1.35, u1: half - 0.25, v0: upper, v1: upper + 1.35 },
    { u0: half + 0.25, u1: half + 1.35, v0: upper, v1: upper + 1.35 },
  ];
  face(x1, 0, wing.x1, 0, front);
  face(wing.x1, wing.z0, x0, wing.z0, wingHoles, half * pitch * 1.25);
  face(wing.x1, 0, wing.x1, wing.z0, []);
  face(x0, wing.z0, x0, 0, []);
  face(x0, 0, x0, D, [{ u0: 2.4, u1: 3.4, v0: upper, v1: upper + 1.4 }], (D / 2) * pitch);
  face(x1, D, x1, 0, [{ u0: 2.4, u1: 3.4, v0: upper, v1: upper + 1.4 }, { u0: 4.4, u1: 5.6, v0: 0.75, v1: 2.15 }], (D / 2) * pitch);
  face(x0, D, x1, D, []);
  const at = (x: number, y: number, z: number, ry: number, draw: () => void) => k.at(x, floor + y, z, ry, draw);
  at(x1 - 1.25, upper, -0.05, Math.PI, () => sash(k, 1, 1.4, lit.has(2), trim));
  at(x1 - 3.45, upper, -0.05, Math.PI, () => sash(k, 1, 1.4, lit.has(3), trim));
  at(x1 - 1.5, 0.6, -0.05, Math.PI, () => sash(k, 1.6, 1.55, lit.has(4), trim));
  at(x1 - 4.6, 0, -0.05, Math.PI, () => frontDoor(k, opts.door ?? "#28506e", trim));
  for (const [i, dx] of [0.8, -0.8].entries()) at(mid + dx, upper, wing.z0 - 0.05, Math.PI, () => sash(k, 1.1, 1.35, lit.has(i), trim));
  at(x1 + 0.05, 0.75, D - 5, Math.PI / 2, () => sash(k, 1.2, 1.4, lit.has(5), trim));
  at(x1 + 0.05, upper, D - 2.9, Math.PI / 2, () => sash(k, 1, 1.4, false, trim));
  at(x0 - 0.05, upper, 2.9, -Math.PI / 2, () => sash(k, 1, 1.4, false, trim));
  k.at(mid, 0.06, wing.z0 + 0.02, Math.PI, () => garageDoor(k, garage.w, garage.h));
  for (const s of [-1, 1]) k.box(trim, 0.13, garage.h + 0.06, 0.07, mid + s * (garage.w / 2 + 0.06), 0.06, wing.z0 - 0.06, { bevel: 0.008 });
  k.box(trim, garage.w + 0.38, 0.18, 0.08, mid, garage.h + 0.06, wing.z0 - 0.065, { bevel: 0.01 });
  // Corner boards and a band between the storeys.
  for (const [x, z] of [[x0, wing.z0], [wing.x1, wing.z0], [x1, 0], [x0, D], [x1, D]] as const) k.box(trim, 0.17, top + 0.02, 0.17, x, floor, z, { bevel: 0.006 });
  k.box(trim, wing.x1 - x0, 0.16, 0.05, mid, floor + 2.75, wing.z0 - 0.075, { bevel: 0.006 });

  // Main roof with its ridge along x, then the wing's with the ridge along z running into it.
  const over = 0.42;
  const rise = (D / 2) * pitch;
  const edge = H - over * pitch;
  const roof = "roof";
  slope(k, roof, [[x1 + over, edge, -over], [x0 - over, edge, -over], [x0 - over, H + rise, D / 2], [x1 + over, H + rise, D / 2]]);
  slope(k, roof, [[x0 - over, edge, D + over], [x1 + over, edge, D + over], [x1 + over, H + rise, D / 2], [x0 - over, H + rise, D / 2]]);
  k.box("roof", x1 - x0 + 2 * over, 0.05, 0.26, 0, H + rise - 0.02, D / 2, { bevel: 0.02 });
  const wp = pitch * 1.25;
  const wr = H + half * wp;
  const back = (wr - H) / pitch;
  for (const s of [-1, 1]) {
    const e = mid + s * (half + over);
    const quad: [V3, V3, V3, V3] = [[e, H - over * wp, wing.z0 - over], [e, H - over * wp, 0.2], [mid, wr, back], [mid, wr, wing.z0 - over]];
    slope(k, roof, s > 0 ? [quad[1], quad[0], quad[3], quad[2]] : quad);
    // Barge boards along the gable.
    const l = Math.hypot(half + over, (half + over) * wp);
    k.with(new THREE.Matrix4().makeRotationZ(-s * Math.atan(wp)).setPosition(mid + (s * (half + over)) / 2, wr - ((half + over) * wp) / 2, wing.z0 - over - 0.02), () => k.box(trim, l, 0.2, 0.035, 0, -0.17, 0, { bevel: 0.006 }));
  }
  for (const [z, y0] of [[-over, edge], [D + over, edge]] as const) {
    k.box(trim, x1 - x0 + 2 * over, 0.17, 0.03, 0, y0 - 0.16, z, { bevel: 0.005 });
    // Gutter and its pipes.
    k.box("gloss#dcd9cf", x1 - x0 + 2 * over, 0.1, 0.11, 0, y0 - 0.11, z + Math.sign(z - D / 2) * 0.07, { bevel: 0.03 });
  }
  k.pipe("gloss#dcd9cf", [[x1 + 0.12, edge - 0.08, -over - 0.05], [x1 + 0.12, edge - 0.5, -0.12], [x1 + 0.12, 0.2, -0.12], [x1 + 0.12, 0.08, -0.4]], 0.04, { bend: 0.1, sides: 14 });
  for (const end of [-1, 1]) k.at(end > 0 ? x1 : x0, 0, 0, 0, () => {
    for (const s of [-1, 1]) {
      const l = Math.hypot(D / 2 + over, (D / 2 + over) * pitch);
      k.with(new THREE.Matrix4().makeRotationY(Math.PI / 2).multiply(new THREE.Matrix4().makeRotationZ(-s * Math.atan(pitch))).setPosition(end * (over + 0.02), H + rise - ((D / 2 + over) * pitch) / 2, D / 2 - (s * (D / 2 + over)) / 2), () => k.box(trim, l, 0.2, 0.035, 0, -0.17, 0, { bevel: 0.006 }));
    }
  });
  // Chimney, vents.
  k.box("brick", 0.75, 2.6, 0.62, 3.1, H + 0.9, D / 2 + 1.1, { bevel: 0.006 });
  k.box("concrete", 0.87, 0.08, 0.74, 3.1, H + 3.5, D / 2 + 1.1, { bevel: 0.015 });
  k.cyl("brick#9a5a40", 0.12, 0.3, 3.1, H + 3.56, D / 2 + 1.1, { r2: 0.1, sides: 20 });
  k.cyl("alu", 0.05, 0.4, -2, H + 1.9, 3.4, { sides: 14 });

  // Porch: deck, steps, posts, rail, its own low roof, a lantern by the door.
  const [px0, px1, pz] = [wing.x1 + 0.06, x1, -1.9];
  for (let i = 0; i * 0.14 < -pz; i++) k.box("paint#7d817e", px1 - px0, 0.03, 0.134, (px0 + px1) / 2, floor - 0.09, -0.07 - i * 0.14, { bevel: 0.003 });
  k.box("brick", px1 - px0, floor - 0.1, 0.2, (px0 + px1) / 2, 0, pz + 0.12, { bevel: 0 });
  const doorX = x1 - 4.6;
  for (let i = 0; i < 2; i++) k.box("concrete#a19d93", 1.7, 0.18 - i * 0.0, 0.34, doorX, i * 0.17 - 0.02, pz - 0.5 + i * 0.32, { bevel: 0.012 });
  const posts = [px0 + 0.1, doorX + 0.95, 3.6, px1 - 0.1];
  for (const x of posts) {
    k.box(trim, 0.13, 2.45, 0.13, x, floor - 0.06, pz + 0.1, { bevel: 0.01 });
    k.box(trim, 0.2, 0.16, 0.2, x, floor - 0.06, pz + 0.1, { bevel: 0.012 });
    k.box(trim, 0.2, 0.1, 0.2, x, floor + 2.29, pz + 0.1, { bevel: 0.012 });
  }
  k.box(trim, px1 - px0, 0.22, 0.12, (px0 + px1) / 2, floor + 2.37, pz + 0.1, { bevel: 0.008 });
  for (const [a, b] of [[posts[1]!, posts[2]!], [posts[2]!, posts[3]!]] as const) {
    for (const y of [0.08, 0.86]) k.box(trim, b - a, 0.06, 0.08, (a + b) / 2, floor + y, pz + 0.1, { bevel: 0.008 });
    for (let x = a + 0.17; x < b - 0.1; x += 0.115) k.box(trim, 0.032, 0.74, 0.032, x, floor + 0.13, pz + 0.1, { bevel: 0.003 });
  }
  slope(k, roof, [[px1 + 0.25, 2.92, pz - 0.28], [px0 - 0.02, 2.92, pz - 0.28], [px0 - 0.02, 3.5, 0], [px1 + 0.25, 3.5, 0]], 0.09);
  k.box(trim, px1 - px0 + 0.27, 0.14, 0.03, (px0 + px1 + 0.25) / 2, 2.78, pz - 0.29, { bevel: 0.005 });
  k.floor("paint#d8d5ca", px0, pz, px1, 0, 2.82, true);
  k.at(doorX + 0.86, floor + 1.75, -0.09, Math.PI, () => {
    k.box("paint#1b1d1f", 0.1, 0.16, 0.02, 0, 0, -0.01, { bevel: 0.004 });
    k.box("paint#1b1d1f", 0.13, 0.02, 0.13, 0, 0.18, 0.09, { bevel: 0.006 });
    k.box("mood28#ffd9a0", 0.05, 0.1, 0.05, 0, 0.05, 0.09, { bevel: 0.01 });
    k.box("glass", 0.1, 0.17, 0.1, 0, 0.01, 0.09, { bevel: 0.002 });
    k.box("paint#1b1d1f", 0.11, 0.012, 0.11, 0, 0, 0.09, { bevel: 0.003 });
  });
  k.box("wood#8a6a47", 1.3, 0.04, 0.42, 4.3, floor + 0.38, -0.42, { bevel: 0.008 });
  k.box("wood#8a6a47", 1.3, 0.42, 0.04, 4.3, floor + 0.46, -0.2, { bevel: 0.008, rx: 0.12 });
  for (const s of [-1, 1]) k.box("wood#8a6a47", 0.05, 0.62, 0.42, 4.3 + s * 0.62, floor - 0.06, -0.42, { bevel: 0.006 });
}
