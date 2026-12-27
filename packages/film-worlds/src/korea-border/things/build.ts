import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";


export type Side = "s" | "e" | "n" | "w";
export const FACE: Record<Side, number> = { s: 0, e: Math.PI / 2, n: Math.PI, w: -Math.PI / 2 };

export interface Opening {
  side: Side;
  x: number;
  w: number;
  h: number;
  sill?: number;
  kind?: "window" | "door" | "slit" | "gap";
  panes?: readonly [across: number, up: number];
  open?: number;
  curtain?: string;
  bars?: boolean;
}

export interface RoomOptions {
  w: number;
  d: number;
  h: number;
  thick?: number;
  wall: string;
  dado?: string;
  lining?: string;
  floor?: string;
  ceiling?: string;
  trim?: string;
  door?: string;
  openings: readonly Opening[];
  lamp?: number;
  furnish?: (k: Kit) => void;
}

export function room(k: Kit, o: RoomOptions) {
  const thick = o.thick ?? 0.22;
  const trim = o.trim ?? "timber#6b5a45";
  k.markRoom(o.w - 2 * thick, o.h, o.d - 2 * thick);
  for (const side of ["s", "e", "n", "w"] as const) {
    const along = side === "s" || side === "n" ? o.w : o.d;
    const deep = side === "s" || side === "n" ? o.d : o.w;
    const own = o.openings.filter((q) => q.side === side);
    const holes = own.map((q) => ({ u0: along / 2 + q.x - q.w / 2, u1: along / 2 + q.x + q.w / 2, v0: q.sill ?? 0, v1: (q.sill ?? 0) + q.h }));
    k.with(new THREE.Matrix4().makeRotationY(FACE[side]).multiply(new THREE.Matrix4().makeTranslation(0, 0, deep / 2 - thick / 2)), () => {
      k.baked(() => {
        k.wall(o.wall, -along / 2, 0, along / 2, 0, 0, o.h, thick, holes);
        if (o.dado) k.wall(o.dado, -along / 2 - 0.004, thick / 2, along / 2 + 0.004, thick / 2, 0, 0.62, 0.012, holes.filter((q) => q.v0 < 0.62).map((q) => ({ ...q, v1: 0.62 })));
        for (const q of own) k.at(q.x, q.sill ?? 0, 0, 0, () => opening(k, q, thick, trim, o.door ?? "paint#4d5b4c"));
      });
      k.indoors(() => void k.wall(o.lining ?? "plaster#b9b19c", -along / 2 + thick, -thick / 2 - 0.012, along / 2 - thick, -thick / 2 - 0.012, 0, o.h, 0.022, holes.map((q) => ({ ...q, u0: q.u0 - thick, u1: q.u1 - thick }))));
    });
  }
  k.indoors(() => {
    k.floor(o.floor ?? "concrete#7d786c", -o.w / 2 + 0.05, -o.d / 2 + 0.05, o.w / 2 - 0.05, o.d / 2 - 0.05, 0.02);
    k.floor(o.ceiling ?? "plaster#a9a594", -o.w / 2 + 0.05, -o.d / 2 + 0.05, o.w / 2 - 0.05, o.d / 2 - 0.05, o.h - 0.01, true);
    if (o.lamp) bulb(k, 0, o.h - 0.02, 0, o.lamp);
  });
  if (o.furnish) k.indoors(() => o.furnish!(k), [0.95, 0.9, 0.82]);
}

export function bulb(k: Kit, x: number, top: number, z: number, power = 9) {
  k.cyl("plastic#22201d", 0.006, 0.42, x, top - 0.42, z, { sides: 5 });
  k.lathe("paint#7f8378", [[0.02, 0.1], [0.05, 0.09], [0.17, 0.0], [0.165, -0.005]], x, top - 0.46, z, { sides: 18 });
  k.geo(`room${power}#ffc98a`, new THREE.SphereGeometry(0.036, 12, 8), new THREE.Matrix4().makeTranslation(x, top - 0.47, z));
}

export function opening(k: Kit, q: Opening, thick: number, trim: string, door: string) {
  const { w, h } = q;
  const kind = q.kind ?? "window";
  if (kind === "gap") return;
  if (kind === "slit") {
    k.box("concrete#5c5850", w + 0.24, 0.1, 0.12, 0, h, thick / 2 + 0.03, { bevel: 0.02 });
    return;
  }
  const f = 0.055;
  for (const s of [-1, 1]) k.box(trim, f, h, 0.1, s * (w / 2 - f / 2), 0, 0.02, { bevel: 0.006 });
  k.box(trim, w, f, 0.1, 0, h - f, 0.02, { bevel: 0.006 });
  if (kind === "door") {
    k.at(-w / 2 + f, 0, 0.03, -(q.open ?? 0), () => {
      const [lw, lh] = [w - 2 * f, h - f - 0.01];
      k.box(door, lw, lh, 0.045, lw / 2, 0.01, 0, { bevel: 0.004 });
      for (const [y, hh] of [[0.12, lh * 0.38], [lh * 0.52, lh * 0.4]] as const) k.box(door, lw - 0.24, hh, 0.062, lw / 2, y, 0, { bevel: 0.014 });
      k.cyl("steel#8a8474", 0.014, 0.13, lw - 0.08, 0.95, 0.055, { sides: 8 });
      for (const y of [0.25, lh - 0.35]) k.cyl("steel#6a6258", 0.012, 0.11, 0.0, y, 0.03, { sides: 6 });
    });
    k.box("concrete#8b867a", w + 0.3, 0.05, 0.42, 0, 0, thick / 2 + 0.16, { bevel: 0.012 });
    return;
  }
  k.box(trim, w, f, 0.1, 0, 0, 0.02, { bevel: 0.006 });
  const [nx, ny] = q.panes ?? [2, 2];
  for (let i = 1; i < nx; i++) k.box(trim, 0.035, h - 2 * f, 0.05, -w / 2 + (i * w) / nx, f, 0.02, { bevel: 0.004 });
  for (let j = 1; j < ny; j++) k.box(trim, w - 2 * f, 0.03, 0.045, 0, (j * h) / ny - 0.015, 0.02, { bevel: 0.004 });
  k.sheet("glass#c9d6d2", w - 2 * f, h - 2 * f, 0, h / 2, 0.022);
  k.box("concrete#8f897c", w + 0.16, 0.06, 0.16, 0, -0.06, thick / 2 + 0.02, { bevel: 0.012 });
  if (q.curtain)
    k.shaded([0.7, 0.66, 0.6], () => {
      for (const s of [-1, 1]) {
        const pts: [number, number][] = [];
        for (let i = 0; i <= 14; i++) pts.push([s * (w / 2 - (i / 14) * w * 0.3), -thick / 2 - 0.06 + Math.sin(i * 2.1) * 0.022]);
        for (let i = 0; i < 14; i++) k.box(q.curtain!, Math.abs(pts[i + 1]![0] - pts[i]![0]) + 0.004, h, 0.006, (pts[i]![0] + pts[i + 1]![0]) / 2, 0, (pts[i]![1] + pts[i + 1]![1]) / 2, { bevel: 0, ry: Math.atan2(-(pts[i + 1]![1] - pts[i]![1]), pts[i + 1]![0] - pts[i]![0]) });
      }
    });
  if (q.bars) for (let i = 1; i < Math.round(w / 0.13); i++) k.cyl("steel#5f5a50", 0.008, h, -w / 2 + i * 0.13, 0, thick / 2 + 0.01, { sides: 6 });
}

export function gableRoof(k: Kit, w: number, d: number, y: number, o: { rise?: number; over?: number; tile?: string; gable?: string } = {}) {
  const [rise, over, tile] = [o.rise ?? d * 0.26, o.over ?? 0.45, o.tile ?? "roofTile#77736b"];
  const slope = Math.atan2(rise, d / 2);
  const run = (d / 2 + over) / Math.cos(slope);
  for (const s of [-1, 1]) {
    k.with(new THREE.Matrix4().makeTranslation(0, y + rise, 0).multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(slope, s > 0 ? 0 : Math.PI, 0, "YXZ"))), () => {
      k.box(tile, w + over * 2, 0.07, run, 0, 0, run / 2, { bevel: 0.01 });
      k.box("timber#5b4c3b", w + over * 1.9, 0.09, 0.04, 0, -0.06, run - 0.03, { bevel: 0.004 });
      for (let x = -w / 2; x <= w / 2 + 0.01; x += w / Math.max(3, Math.round(w / 0.7))) k.box("timber#5b4c3b", 0.06, 0.08, over + 0.2, x, -0.08, run - over / 2 - 0.1, { bevel: 0.004 });
    });
  }
  const shape = new THREE.Shape([new THREE.Vector2(-d / 2, 0), new THREE.Vector2(d / 2, 0), new THREE.Vector2(0, rise)]);
  for (const s of [-1, 1]) k.extrude(o.gable ?? "whitewash#cfcabb", shape, 0.16, { bevel: 0, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(s * (w / 2 - 0.1), y, 0) });
  for (let x = -w / 2 - over + 0.2; x < w / 2 + over; x += 0.36) k.cyl(tile, 0.085, 0.35, x, y + rise + 0.05, 0, { axis: "x", sides: 8 });
}

export function flatRoof(k: Kit, w: number, d: number, y: number, o: { over?: number; mat?: string; thick?: number; parapet?: number } = {}) {
  const [over, mat, thick] = [o.over ?? 0.35, o.mat ?? "concrete#86827a", o.thick ?? 0.2];
  k.box(mat, w + over * 2, thick, d + over * 2, 0, y, 0, { bevel: 0.025 });
  if (o.parapet)
    for (const s of [-1, 1]) {
      k.box(mat, w + over * 2, o.parapet, 0.14, 0, y + thick, s * (d / 2 + over - 0.07), { bevel: 0.015 });
      k.box(mat, 0.14, o.parapet, d + over * 2, s * (w / 2 + over - 0.07), y + thick, 0, { bevel: 0.015 });
    }
}

const sack = (() => {
  const g = new THREE.SphereGeometry(1, 20, 12);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const round = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [round(p.getX(i), 0.42), round(p.getY(i), 0.75), round(p.getZ(i), 0.5)];
    const crease = 1 + 0.07 * Math.sin(x * 9 + z * 4) * (1 - Math.abs(y)) + 0.05 * Math.sin(z * 13 - x * 5);
    const ear = 1 - 0.55 * THREE.MathUtils.smoothstep(Math.abs(x), 0.75, 1);
    p.setXYZ(i, x * 0.3, y * 0.1 * crease * ear, z * 0.19 * (0.93 + 0.07 * crease));
    uv.setXY(i, x * 0.3, z * 0.19 + y * 0.1);
  }
  g.computeVertexNormals();
  return g;
})();

export function sandbags(k: Kit, length: number, rows: number, o: { seed?: number; mat?: string; deep?: number } = {}) {
  const random = mulberry32(o.seed ?? 4);
  const tones = [o.mat ?? "sandbag#8f8466", "sandbag#7d745a", "sandbag#6f6b4e"];
  for (let layer = 0; layer < (o.deep ?? 1); layer++)
    for (let r = 0; r < rows; r++)
      for (let x = -length / 2 + (r % 2 ? 0.27 : 0); x < length / 2; x += 0.53) {
        if (r === rows - 1 && random() < 0.12) continue;
        const turn = new THREE.Euler((random() - 0.5) * 0.12, (random() - 0.5) * 0.22, (random() - 0.5) * 0.12);
        k.geo(tones[Math.floor(random() * 3)]!, sack, new THREE.Matrix4().makeRotationFromEuler(turn).setPosition(x, 0.09 + r * 0.165, layer * 0.3 + (random() - 0.5) * 0.05));
      }
}


export function desk(k: Kit, x: number, z: number, ry = 0, mat = "timber#6d543c") {
  k.at(x, 0, z, ry, () => {
    k.box(mat, 1.3, 0.04, 0.65, 0, 0.72, 0, { bevel: 0.006 });
    for (const s of [-1, 1]) k.box(mat, 0.4, 0.68, 0.58, s * 0.43, 0.04, 0, { bevel: 0.006 });
    for (const s of [-1, 1]) for (const y of [0.1, 0.32, 0.53]) k.box(mat, 0.36, 0.19, 0.02, s * 0.43, y, 0.3, { bevel: 0.006 });
    k.box("plaster#d8d3c2", 0.21, 0.03, 0.3, -0.15, 0.76, 0.05, { ry: 0.2, bevel: 0.002 });
    k.box("fabric#3f5140", 0.24, 0.035, 0.32, 0.12, 0.76, 0.08, { ry: -0.12, bevel: 0.004 });
    phone(k, 0.45, 0.76, -0.08);
  });
}

function phone(k: Kit, x: number, y: number, z: number) {
  k.box("plastic#23281f", 0.2, 0.09, 0.22, x, y, z, { bevel: 0.02 });
  k.box("plastic#1b1e19", 0.23, 0.035, 0.05, x, y + 0.1, z - 0.04, { bevel: 0.014 });
}

export function chair(k: Kit, x: number, z: number, ry = 0) {
  k.at(x, 0, z, ry, () => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("timber#6d5236", 0.035, sz < 0 ? 0.92 : 0.44, 0.035, sx * 0.19, 0, sz * 0.19, { bevel: 0.004 });
    k.box("timber#7a5d3d", 0.43, 0.03, 0.42, 0, 0.44, 0, { bevel: 0.006 });
    for (const y of [0.62, 0.8]) k.box("timber#7a5d3d", 0.38, 0.07, 0.02, 0, y, -0.19, { bevel: 0.004 });
  });
}

export function bunk(k: Kit, x: number, z: number, ry = 0) {
  k.at(x, 0, z, ry, () => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("paint#59614f", 0.045, 1.65, 0.045, sx * 0.95, 0, sz * 0.4, { bevel: 0.004 });
    for (const y of [0.4, 1.25]) {
      k.box("paint#59614f", 1.9, 0.05, 0.85, 0, y, 0, { bevel: 0.004 });
      k.box("fabric#6a6d55", 1.85, 0.12, 0.8, 0, y + 0.05, 0, { bevel: 0.04 });
      k.box("fabric#4a5238", 0.9, 0.1, 0.78, 0.45, y + 0.15, 0, { bevel: 0.04 });
      k.box("fabric#b9b4a0", 0.3, 0.1, 0.5, -0.72, y + 0.16, 0, { bevel: 0.04 });
    }
  });
}

export function stove(k: Kit, x: number, z: number, top: number) {
  k.cyl("rust#5a4a40", 0.2, 0.62, x, 0.12, z, { sides: 16 });
  k.cyl("rust#4a3d36", 0.23, 0.04, x, 0.74, z, { sides: 16 });
  k.cyl("steel#6d675c", 0.05, top - 0.78, x, 0.78, z, { sides: 10 });
  k.lathe("alu#a9a69c", [[0.0, 0], [0.11, 0], [0.12, 0.08], [0.05, 0.17], [0, 0.18]], x + 0.02, 0.78, z + 0.08, { sides: 14 });
}

export function locker(k: Kit, x: number, z: number, ry = 0, mat = "paint#5d6a5a") {
  k.at(x, 0, z, ry, () => {
    k.box(mat, 0.85, 1.8, 0.42, 0, 0, 0, { bevel: 0.01 });
    for (const s of [-1, 1]) {
      k.box(mat, 0.4, 1.7, 0.02, s * 0.208, 0.06, 0.22, { bevel: 0.006 });
      for (let i = 0; i < 4; i++) k.box("plastic#1c1f1b", 0.2, 0.008, 0.004, s * 0.208, 1.5 + i * 0.035, 0.232, { bevel: 0 });
      k.box("steel#8a8474", 0.02, 0.1, 0.02, s * 0.05, 0.9, 0.24, { bevel: 0.004 });
    }
  });
}

export function shelf(k: Kit, x: number, z: number, ry = 0, seed = 2) {
  const random = mulberry32(seed);
  k.at(x, 0, z, ry, () => {
    for (const s of [-1, 1]) k.box("timber#6b5238", 0.03, 1.75, 0.3, s * 0.5, 0, 0, { bevel: 0.004 });
    for (const y of [0.1, 0.55, 1.0, 1.45]) {
      k.box("timber#6b5238", 1.0, 0.025, 0.3, 0, y, 0, { bevel: 0.004 });
      for (let u = -0.45; u < 0.42; ) {
        const w = 0.03 + random() * 0.1;
        if (random() < 0.8) k.box(["fabric#4a3a2a", "fabric#6b2d22", "fabric#3a4a3a", "plaster#b5ab92", "rust#6b5a45"][Math.floor(random() * 5)]!, w * 0.92, 0.16 + random() * 0.16, 0.2, u + w / 2, y + 0.025, 0, { bevel: 0.003 });
        u += w;
      }
    }
  });
}

export function radio(k: Kit, x: number, y: number, z: number, ry = 0) {
  k.at(x, y, z, ry, () => {
    k.box("paint#4a5340", 0.46, 0.3, 0.3, 0, 0, 0, { bevel: 0.012 });
    k.box("paint#2d3229", 0.4, 0.24, 0.012, 0, 0.03, 0.153, { bevel: 0.004 });
    k.box("glow2#ffb45a", 0.15, 0.05, 0.004, -0.09, 0.18, 0.163, { bevel: 0 });
    for (const [dx, dy] of [[0.06, 0.19], [0.14, 0.19], [-0.13, 0.09], [-0.04, 0.09], [0.05, 0.09], [0.14, 0.09]] as const) k.cyl("plastic#15170f", 0.02, 0.022, dx, dy, 0.17, { axis: "z", sides: 12 });
    k.cyl("steel#7d776b", 0.004, 0.9, 0.18, 0.3, -0.1, { sides: 5 });
  });
}

export function rifleRack(k: Kit, x: number, z: number, ry = 0, count = 4) {
  k.at(x, 0, z, ry, () => {
    k.box("timber#5b4630", count * 0.16 + 0.1, 0.06, 0.18, 0, 0, 0.05, { bevel: 0.006 });
    k.box("timber#5b4630", count * 0.16 + 0.1, 0.05, 0.08, 0, 0.72, 0, { bevel: 0.006 });
    for (let i = 0; i < count; i++)
      k.with(new THREE.Matrix4().makeRotationX(-0.12).setPosition((i - (count - 1) / 2) * 0.16, 0.06, 0.12), () => {
        k.box("wood#5a3420", 0.035, 0.28, 0.09, 0, 0, 0, { bevel: 0.01 });
        k.box("steel#2a2b2a", 0.03, 0.26, 0.06, 0, 0.28, 0, { bevel: 0.006 });
        k.box("steel#232423", 0.022, 0.18, 0.05, 0, 0.3, 0.07, { rx: 0.35, bevel: 0.006 });
        k.cyl("steel#232423", 0.009, 0.42, 0, 0.54, 0, { sides: 6 });
      });
  });
}

export function binoculars(k: Kit, x: number, z: number, ry = 0, top = 1.35) {
  k.at(x, 0, z, ry, () => {
    for (let i = 0; i < 3; i++) k.pipe("steel#4b4d45", [[0, top - 0.1, 0], [Math.cos(i * 2.09) * 0.34, 0, Math.sin(i * 2.09) * 0.34]], 0.014, { sides: 6 });
    for (const s of [-1, 1]) {
      k.cyl("paint#3d4636", 0.05, 0.3, s * 0.075, top, 0.03, { axis: "z", sides: 14 });
      k.cyl("plastic#15170f", 0.028, 0.12, s * 0.05, top, -0.17, { axis: "z", sides: 12 });
    }
    k.box("paint#3d4636", 0.12, 0.05, 0.1, 0, top - 0.05, 0, { bevel: 0.01 });
  });
}

export function guardRoom(k: Kit, w: number, d: number, h: number, o: { wallPrint?: string; seed?: number } = {}) {
  const [x, z] = [w / 2 - 0.3, d / 2 - 0.3];
  desk(k, -x + 0.65, -z + 0.35, 0);
  radio(k, -x + 0.95, 0.76, -z + 0.2, 0.15);
  chair(k, -x + 0.6, -z + 1.0, Math.PI + 0.3);
  binoculars(k, 0.15, z - 0.25, 0);
  if (w > 2.6) rifleRack(k, x - 0.35, -z + 0.12, 0, 3);
  if (d > 2.8) stove(k, x - 0.05, 0.2, h);
  if (o.wallPrint) k.print(o.wallPrint, 0.8, 0.5, 0, h * 0.72, -d / 2 + 0.24);
}

export function homeRoom(k: Kit, w: number, d: number, h: number) {
  const [x, z] = [w / 2 - 0.3, d / 2 - 0.3];
  locker(k, -x + 0.4, -z + 0.2, 0, "wood#6a4428");
  k.box("fabric#7a3a34", 0.8, 0.14, 0.4, -x + 0.4, 1.8, -z + 0.2, { bevel: 0.05 });
  k.box("fabric#58678a", 0.75, 0.12, 0.38, -x + 0.4, 1.94, -z + 0.2, { bevel: 0.05 });
  k.box("wood#7a5233", 0.8, 0.04, 0.55, 0.1, 0.32, 0.1, { bevel: 0.01 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("wood#6a4428", 0.05, 0.32, 0.05, 0.1 + sx * 0.33, 0, 0.1 + sz * 0.2);
  stove(k, x, -z + 0.1, h);
  shelf(k, x - 0.8, -z + 0.05, 0, 9);
  for (const s of [-1, 1]) {
    k.box("wood#4a3020", 0.42, 0.54, 0.03, s * 0.26, h - 0.75, -d / 2 + 0.25, { rx: 0.1 });
    k.box("plaster#9aa3a8", 0.35, 0.46, 0.012, s * 0.26, h - 0.71, -d / 2 + 0.27, { rx: 0.1 });
  }
}
