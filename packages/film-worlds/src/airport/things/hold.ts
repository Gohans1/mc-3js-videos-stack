import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { DOORS, halfWidthAt } from "./aircraft";
import { BAGS, lyingBag } from "./luggage";

export const HOLD = { s0: 6.3, s1: 13.4, floor: 1.42, ceiling: 2.44, net: 10.35 } as const;
const { floor: F, ceiling: C } = HOLD;

const WALL: readonly (readonly [number, number])[] = [[0.84, F], [0.92, F + 0.05], [1.07, F + 0.18], [1.26, F + 0.38], [1.4, F + 0.56], [1.46, F + 0.78], [1.51, C]];
const LINING = "wall#cdcac0";
const TAPE = "plastic#bab7ad";

const wallAt = (y: number) => {
  const i = Math.max(1, WALL.findIndex((p) => p[1] >= y - 1e-6));
  const [a, b] = [WALL[i - 1]!, WALL[i]!];
  const t = (y - a[1]) / (b[1] - a[1]);
  return { x: a[0] + (b[0] - a[0]) * t, lean: Math.atan2(b[0] - a[0], b[1] - a[1]) };
};

const onWall = (side: number, y: number, s: number) => {
  const { x, lean } = wallAt(y);
  const up = new THREE.Vector3(side * Math.sin(lean), Math.cos(lean), 0);
  const into = new THREE.Vector3(-side * Math.cos(lean), Math.sin(lean), 0);
  return new THREE.Matrix4().makeBasis(up.clone().cross(into), up, into).setPosition(side * x, y, s);
};

function sheet(k: Kit, side: number, a: number, b: number, seed: number) {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const heights = WALL.flatMap(([, y], i) => (i ? [1, 2, 3].map((t) => WALL[i - 1]![1] + ((y - WALL[i - 1]![1]) * t) / 3) : [y]));
  const [rows, n] = [heights.length - 1, Math.max(2, Math.round((b - a) / 0.1))];
  for (const [j, y] of heights.entries()) {
    const { x, lean } = wallAt(y);
    for (let i = 0; i <= n; i++) {
      const s = a + ((b - a) * i) / n;
      const mid = Math.sin((i / n) * Math.PI) * Math.sin((j / rows) * Math.PI);
      const dent = 0.003 * mid * (1 + Math.sin(s * 9 + seed) * Math.sin(y * 14 + seed * 2));
      position.push(side * (x + dent * Math.cos(lean)), y, s);
      uv.push(s, j * 0.056);
    }
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < n; i++) {
      const p = j * (n + 1) + i;
      const quad = [p, p + n + 1, p + 1, p + 1, p + n + 1, p + n + 2];
      index.push(...(side > 0 ? quad.reverse() : quad));
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo(LINING, g);
}

function tape(k: Kit, side: number, s: number) {
  for (let i = 0; i + 1 < WALL.length; i++) {
    const [a, b] = [WALL[i]!, WALL[i + 1]!];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    k.with(onWall(side, (a[1] + b[1]) / 2, s), () => k.box(TAPE, 0.05, l + 0.002, 0.004, 0, -l / 2, 0.001, { bevel: 0.0008 }));
  }
  for (const y of [0.1, 0.27, 0.48, 0.71, 0.9].map((v) => F + v)) for (const d of [-0.014, 0.014]) k.with(onWall(side, y, s + d), () => k.cyl("steel#8b8d8d", 0.004, 0.002, 0, 0, 0.003, { axis: "z", sides: 8, bevel: 0 }));
}

function dirt(k: Kit, key: string, side: number, y: number, s: number, w: number, h: number, lift: number, flip = false) {
  const [position, uv, index]: [number[], number[], number[]] = [[], [], []];
  const rows = 8;
  for (let j = 0; j <= rows; j++) {
    const at = THREE.MathUtils.clamp(y + (j / rows - 0.5) * h, F + 0.004, C - 0.04);
    const { x, lean } = wallAt(at);
    for (const e of [0, 1]) {
      position.push(side * (x - lift * Math.cos(lean)), at + lift * Math.sin(lean), s + (e - 0.5) * w * side);
      uv.push(flip ? 1 - e : e, j / rows);
    }
    if (j) index.push(j * 2 - 2, j * 2 - 1, j * 2, j * 2, j * 2 - 1, j * 2 + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo(key, g, undefined, true);
}

const stencil = (words: string, w: number, h: number, colour = "#1c1e20") =>
  drawnKey(`hold_${words.replace(/\W+/g, "_")}`, { w, h, pxPerM: 900, roughness: 0.6, draw: (c, pw, ph) => {
    c.fillStyle = "#cdcac0";
    c.fillRect(0, 0, pw, ph);
    text(c, words, pw / 2, ph * 0.54, ph * 0.78, { align: "center", colour, weight: 700, max: pw * 0.96 });
  } });

const loadLine = drawnKey("hold_load_line", { w: 1.2, h: 0.05, pxPerM: 700, roughness: 0.6, draw: (c, w, h) => {
  c.fillStyle = "#cdcac0";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#1c1e20";
  c.fillRect(0, h * 0.86, w, h * 0.14);
  for (let x = 0; x < w; x += h * 0.8) {
    c.beginPath();
    c.moveTo(x, h * 0.86);
    c.lineTo(x + h * 0.35, h * 0.86);
    c.lineTo(x + h * 0.9, h * 0.1);
    c.lineTo(x + h * 0.55, h * 0.1);
    c.fill();
  }
} });

export function cargoNet(k: Kit, s: number, lean = 0.05) {
  const web = "fabric#26303f";
  const bulge = (x: number, y: number) => s - lean * Math.cos((x / 1.5) * Math.PI * 0.5) * Math.sin(((y - F) / (C - F)) * Math.PI) - 0.008 * Math.sin(x * 9 + y * 7);
  for (let i = -6; i <= 6; i++) {
    const top = i * 0.222;
    const foot = top * 0.6;
    const line: V3[] = Array.from({ length: 9 }, (_, j) => {
      const u = j / 8;
      const y = F + 0.04 + u * 0.92;
      const x = foot + (top - foot) * Math.sqrt(u);
      return [x, y, bulge(x, y)];
    });
    k.strap(web, line, 0.034, [0, 0, 1], 0.0035);
    if (i % 2 === 0) {
      k.pipe("steel", [[top, C - 0.07, bulge(top, C - 0.06)], [top + 0.012, C - 0.04, bulge(top, C - 0.06)], [top, C - 0.012, bulge(top, C - 0.06)]], 0.0045, { sides: 8 });
      k.box("steel#7d8082", 0.05, 0.014, 0.05, top, C - 0.014, bulge(top, C - 0.06), { bevel: 0.003 });
      k.cyl("steel", 0.022, 0.008, foot, F + 0.004, s, { sides: 16 });
      k.box("steel", 0.032, 0.05, 0.008, foot, F + 0.016, bulge(foot, F + 0.03), { bevel: 0.002 });
    }
  }
  for (let j = 0; j < 6; j++) {
    const y = F + 0.09 + j * 0.175;
    const half = wallAt(y).x - 0.07;
    k.strap(web, Array.from({ length: 17 }, (_, i) => {
      const x = -half + (i / 16) * half * 2;
      return [x, y - 0.012 * Math.sin((((i / 16) * 12) % 1) * Math.PI), bulge(x, y) - 0.004] as const;
    }), 0.034, [0, 0, 1], 0.0035);
  }
  k.print(drawnKey("net_card", { w: 0.15, h: 0.11, pxPerM: 2400, draw: (c, w, h) => {
    c.fillStyle = "#e6e2d4";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#a01b1b";
    c.fillRect(0, 0, w, h * 0.22);
    text(c, "CLOSE NET BEFORE DEPARTURE", w / 2, h * 0.12, h * 0.1, { align: "center", max: w * 0.92 });
    for (const [i, l] of ["All hooks must be latched.", "Do not stand or climb on net.", "Max load 1 497 kg between nets."].entries()) text(c, l, w * 0.05, h * (0.38 + i * 0.2), h * 0.1, { colour: "#1c1e20", weight: 500, max: w * 0.9 });
  } }), 0.15, 0.11, 0.35, F + 0.68, bulge(0.35, F + 0.68) - 0.012, { ry: Math.PI });
}

export function forwardHold(k: Kit) {
  const { s0, s1 } = HOLD;
  const d = DOORS.holdFront;
  const joints: number[] = [];
  for (let s = s0; s < s1 - 0.2; s += 1.015) joints.push(s);
  joints.push(s1);
  for (const side of [-1, 1])
    for (let i = 0; i + 1 < joints.length; i++) {
      const [a, b] = [joints[i]!, joints[i + 1]!];
      const parts = side < 0 ? [[a, b]] : [[a, Math.min(b, d.s0)], [Math.max(a, d.s1), b]].filter(([p, q]) => q! - p! > 0.01);
      for (const [p, q] of parts) sheet(k, side, p!, q!, i * 3 + side);
      if (side < 0 || a < d.s0 - 0.03 || a > d.s1 + 0.03) tape(k, side, a);
    }
  const width = 0.84 * 2;
  for (let i = 0; i + 1 < joints.length; i++) {
    const [a, b] = [joints[i]!, joints[i + 1]!];
    for (let c = 0; c < 3; c++) {
      const [w, x] = [width / 3, (c - 1) * (width / 3)];
      k.box(["wall#73746f", "wall#7c7c76", "wall#6b6c68"][(i + c) % 3]!, w - 0.006, 0.012, b - a - 0.006, x, F - 0.012, (a + b) / 2, { bevel: 0.0015 });
      for (const sx of [-1, 1]) for (let j = 0; j < 5; j++) k.cyl("steel#6b6e6f", 0.006, 0.0015, x + sx * (w / 2 - 0.025), F, a + 0.06 + ((b - a - 0.12) * j) / 4, { sides: 8, bevel: 0 });
    }
    for (const side of [-1, 1]) {
      k.cyl("steel#55595b", 0.034, 0.003, side * 0.72, F, (a + b) / 2, { sides: 20 });
      k.pipe("steel", [[side * 0.72 - 0.014, F + 0.002, (a + b) / 2], [side * 0.72 - 0.014, F + 0.02, (a + b) / 2], [side * 0.72 + 0.014, F + 0.02, (a + b) / 2], [side * 0.72 + 0.014, F + 0.002, (a + b) / 2]], 0.003, { sides: 6 });
    }
  }
  k.box("rubber#2a2b2c", width + 0.2, 0.02, s1 - s0, 0, F - 0.034, (s0 + s1) / 2, { bevel: 0 });
  for (let i = 0; i + 1 < joints.length; i++) {
    const [a, b] = [joints[i]!, joints[i + 1]!];
    for (const x of [-0.8, 0.8]) k.box(LINING, 1.59, 0.01, b - a - 0.004, x, C, (a + b) / 2, { bevel: 0.002 });
    k.box(TAPE, 3.02, 0.0008, 0.05, 0, C - 0.0008, a, { bevel: 0 });
    const lamp = (x: number, s: number) => {
      k.cyl("paint#d9d7cd", 0.085, 0.012, x, C - 0.012, s, { sides: 28 });
      k.geo("room130#fff0da", new THREE.SphereGeometry(0.055, 20, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1, 0.5, 1), new THREE.Matrix4().setPosition(x, C - 0.012, s));
      for (const t of [0, Math.PI / 2]) k.pipe("steel", Array.from({ length: 9 }, (_, j) => {
        const p = (j / 8) * Math.PI;
        return [x + Math.cos(p) * 0.07 * Math.cos(t), C - 0.012 - Math.sin(p) * 0.045, s + Math.cos(p) * 0.07 * Math.sin(t)] as const;
      }), 0.0022, { bend: 0.01, sides: 6 });
    };
    if (i % 2 === 0 || a > HOLD.net - 0.4) lamp(i % 4 ? 0.7 : -0.7, (a + b) / 2);
  }
  k.box(TAPE, 0.05, 0.0008, s1 - s0, 0, C - 0.0016, (s0 + s1) / 2, { bevel: 0 });
  for (const side of [-1, 1]) k.box("alu#b7b8b3", 0.035, 0.035, s1 - s0, side * 1.492, C - 0.033, (s0 + s1) / 2, { bevel: 0.004 });
  k.cyl("paint#e2e0d8", 0.06, 0.035, 0.25, C - 0.035, 8.1, { sides: 28, bevel: 0.006 });
  k.box("rubber#17181a", 0.07, 0.008, 0.02, 0.25, C - 0.042, 8.1);
  const shape = new THREE.Shape([...WALL.map(([x, y]) => new THREE.Vector2(x, y)), ...[...WALL].reverse().map(([x, y]) => new THREE.Vector2(-x, y))]);
  for (const [s, face, words] of [[s0, 1, "11"], [s1, -1, "12"]] as const) {
    k.extrude(LINING, shape, 0.02, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, s - face * 0.01) });
    for (const x of [-0.62, 0.62]) {
      k.box("paint#bdb8a8", 0.5, 0.42, 0.012, x, F + 0.3, s + face * 0.004, { bevel: 0.003 });
      k.box(LINING, 0.42, 0.34, 0.012, x, F + 0.34, s + face * 0.008, { bevel: 0.003 });
      for (const cx of [-0.23, 0.23]) for (const cy of [0.02, 0.4]) k.cyl("steel", 0.007, 0.004, x + cx, F + 0.3 + cy, s + face * 0.012, { axis: "z", sides: 10 });
    }
    k.print(stencil(words, 0.22, 0.16), 0.22, 0.16, 0, F + 0.78, s + face * 0.002, { ry: face > 0 ? 0 : Math.PI });
  }
  for (const side of [-1, 1])
    for (let i = 0; i + 1 < joints.length; i++) {
      const [a, b] = [joints[i]! + 0.03, joints[i + 1]! - 0.03];
      if (side > 0 && b > d.s0 && a < d.s1) continue;
      k.with(onWall(side, F + 0.79, (a + b) / 2), () => k.print(loadLine, b - a, 0.04, 0, 0, 0.006));
      if (i % 2) k.with(onWall(side, F + 0.72, (a + b) / 2), () => k.print(stencil("MAX LOADING HEIGHT", 0.42, 0.035), 0.42, 0.035, 0, 0, 0.006));
      if (i === 1 || i === 5) k.with(onWall(side, F + 0.47, (a + b) / 2), () => k.print(stencil(i === 1 ? "11" : "12", 0.2, 0.15), 0.2, 0.15, 0, 0, 0.006));
      const random = mulberry32(i * 7 + side + 3);
      const along = (w: number) => a + w / 2 + random() * Math.max(0, b - a - w);
      dirt(k, "stain_slab", side, F + 0.31, (a + b) / 2, b - a, 0.62, 0.0052, i % 2 > 0);
      for (let j = 0; j < 7; j++) {
        const w = 0.35 + random() * 0.5;
        dirt(k, "stain_grime", side, F + 0.06 + random() ** 1.6 * 0.6, along(w), w, 0.25 + random() * 0.3, 0.0055 + j * 0.0002, j % 2 > 0);
      }
      for (let j = 0; j < 12; j++) {
        const w = 0.35 + random() * 0.6;
        dirt(k, "stain_scuff", side, F + 0.08 + j * 0.058, along(w), w, 0.08 + random() * 0.14, 0.007 + j * 0.0001, j % 2 > 0);
      }
      for (let j = 0; j < 2; j++) {
        const [w, h] = [0.05 + random() * 0.13, 0.05 + random() * 0.09];
        const s = a + w / 2 + random() * (b - a - w);
        k.with(onWall(side, F + 0.1 + random() * 0.5, s), () => k.box(["plastic#c6c3b6", "plastic#aeaaa0", "plastic#bcb7a2"][j % 3]!, w, h, 0.0008, 0, 0, 0.003, { rz: (random() - 0.5) * 0.08, bevel: 0.0003 }));
      }
      if (i % 3 === 0) k.with(onWall(side, F + 0.38, a + 0.4), () => k.box("paint#dedbd0", 0.13, 0.1, 0.002, 0, 0, 0.004, { bevel: 0.0005 }));
    }
  doorway(k);
}

function doorway(k: Kit) {
  const d = DOORS.holdFront;
  const frame = "paint#c2bf9d";
  const skinOf = (y: number) => halfWidthAt((d.s0 + d.s1) / 2, y) - 0.015;
  const jamb = new THREE.Shape([...WALL.map(([x, y]) => new THREE.Vector2(x, y)), ...[1.02, 0.8, 0.6, 0.4, 0.2, 0].map((v) => F + v).map((y) => new THREE.Vector2(skinOf(y), y))]);
  for (const s of [d.s0 - 0.012, d.s1 + 0.012]) k.extrude(frame, jamb, 0.024, { bevel: 0.002, matrix: new THREE.Matrix4().setPosition(0, 0, s) });
  k.box("steel#a5a8a6", 0.14, 0.03, d.s1 - d.s0, 0.88, F - 0.028, (d.s0 + d.s1) / 2, { bevel: 0.004 });
  for (let i = 0; i < 6; i++) {
    const s = d.s0 + 0.11 + i * 0.2;
    k.cyl("steel", 0.013, 0.08, 0.88, F + 0.004, s, { axis: "z", sides: 14 });
    for (const e of [-0.05, 0.05]) k.box("steel#8e9190", 0.03, 0.022, 0.01, 0.88, F, s + e, { bevel: 0.002 });
  }
  const mid = (d.s0 + d.s1) / 2;
  k.at(1.08, C - 0.1, mid, 0, () => {
    k.box("gloss#dfe1e0", 0.86, 0.018, 1.18, 0, 0.045, 0, { bevel: 0.006 });
    k.box("paint#cfccb0", 0.82, 0.012, 1.14, 0, 0.032, 0, { bevel: 0.003 });
    for (const z of [-0.5, -0.17, 0.17, 0.5]) k.box("paint#c2bf9d", 0.8, 0.05, 0.03, 0, -0.012, z, { bevel: 0.004 });
    for (const x of [-0.36, 0.05, 0.36]) k.box("paint#c2bf9d", 0.03, 0.045, 1.1, x, -0.01, 0, { bevel: 0.004 });
    k.box("steel", 0.05, 0.03, 0.18, -0.28, -0.04, 0, { bevel: 0.006 });
    k.pipe("steel", [[-0.28, -0.04, -0.06], [-0.28, -0.075, -0.06], [-0.28, -0.075, 0.06], [-0.28, -0.04, 0.06]], 0.007, { bend: 0.015 });
  });
  for (const z of [-0.46, 0.46]) {
    k.pipe("steel#c5c8ca", [[1.42, C - 0.02, mid + z * 1.14], [0.86, C - 0.075, mid + z * 1.14]], 0.011, { sides: 12 });
    k.pipe("steel#5d6164", [[1.42, C - 0.02, mid + z * 1.14], [1.2, C - 0.047, mid + z * 1.14]], 0.018, { sides: 14 });
  }
  const web = "fabric#26303f";
  const drop = (y: number, out: number, s: number): V3 => {
    const m = onWall(1, y, s);
    return new THREE.Vector3(0, 0, out).applyMatrix4(m).toArray() as [number, number, number];
  };
  const heights = [0.93, 0.8, 0.66, 0.52, 0.38, 0.24, 0.12].map((v) => F + v);
  for (let i = 0; i < 7; i++) {
    const s = d.s0 - 0.04 - i * 0.03;
    k.strap(web, heights.map((y, j) => drop(y, 0.008 + (i % 3) * 0.008 + 0.003 * Math.sin(j * 1.7 + i * 2), s + 0.006 * Math.sin(j * 1.1 + i))), 0.034, [-0.9, 0.35, (i % 2 ? 0.25 : -0.25)], 0.003);
    const [x, y, z] = drop(F + 0.95, 0.03, s);
    if (i % 2 === 0) k.box("steel#b4b7ba", 0.012, 0.045, 0.03, x, y - 0.02, z, { bevel: 0.003 });
  }
  for (const [j, y] of [0.72, 0.5, 0.3].map((v) => F + v).entries())
    k.strap(web, Array.from({ length: 15 }, (_, i) => drop(y - 0.03 * Math.sin((i / 14) * Math.PI) - 0.012 * (i % 2), 0.045 + 0.022 * Math.abs(Math.sin(i * 1.35 + j)), d.s0 - 0.03 - (i / 14) * 0.2)), 0.034, [-0.9, 0.35, 0], 0.003);
  k.strap("fabric#b3221c", Array.from({ length: 9 }, (_, i) => drop(F + 0.6, 0.006 + 0.062 * Math.sin((i / 8) * Math.PI), d.s0 - 0.01 - (i / 8) * 0.24)), 0.026, [-0.9, 0.35, 0], 0.003);
  k.print(plateKey(["CARGO DOOR", "KEEP SILL CLEAR"], 0.2, 0.05, "#d8cf9c"), 0.2, 0.05, 0.74, F + 0.0035, d.s1 + 0.09, { rx: -Math.PI / 2, ry: -Math.PI / 2 });
}

export function stowedBags(k: Kit) {
  const random = mulberry32(23);
  const mix = [2, 11, 5, 10, 7, 12, 6, 8, 2, 1, 11, 4, 10, 0];
  let n = 0;
  for (let s = HOLD.net + 0.34; s < HOLD.s1 - 0.2; s += 0.5)
    for (const side of [-1, 1]) {
      let y: number = F;
      for (let layer = 0; layer < 3; layer++) {
        const spec = { ...BAGS[mix[n % mix.length]!]!, seed: 700 + n };
        n++;
        const tall = spec.kind === "duffel" || spec.kind === "box" ? spec.size[1] : spec.size[2];
        if (y + tall > C - 0.18) break;
        const x = side * (0.4 + layer * 0.07) + (random() - 0.5) * 0.06;
        const at = y;
        k.at(x, at, s + (random() - 0.5) * 0.05, (random() - 0.5) * 0.16 + (random() < 0.4 ? Math.PI : 0), () => lyingBag(k, spec));
        y += tall + 0.012;
      }
    }
}
