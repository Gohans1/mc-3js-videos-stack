import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { airlineMark } from "../flights";
import type { Kit, V3 } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { DOORS, halfWidthAt } from "./aircraft";
import { cartonStack, filmWrap, woodCrate } from "./goods";
import { grid, onSide } from "./shell";

export const DECK = { s0: 5.45, s1: 29.4, floor: 2.72, ceiling: 4.86, tracks: [-1.12, -0.38, 0.38, 1.12], balls: 9.75 } as const;
const { floor: F, ceiling: C } = DECK;
const door = DOORS.main;
const LINER = "laminate#d9d4c2";
const TAPE = "plastic#bfb9a6";

const reach = (s: number, y: number) => halfWidthAt(s, y) - 0.115;
const wallAt = (side: number, y: number, s: number, off = 0) => onSide({ x: (v) => reach(s, v), window: { pitch: 0, y: 0, low: 0, high: 0, half: [0, 0] } }, side, y, s, off);

const HEIGHTS = [F, 2.95, 3.2, 3.45, 3.7, 3.95, 4.2, 4.4, 4.56, 4.7, 4.79, C];
const JOINTS = [DECK.s0, door.s0, 7.13, 8.27, door.s1, ...Array.from({ length: 20 }, (_, i) => door.s1 + ((DECK.s1 - door.s1) * (i + 1)) / 20)];

const placard = (name: string, w: number, h: number, lines: readonly string[], colour = "#1c1e20", ground = "#e6e2d2", border?: string) =>
  drawnKey(`deck_${name}`, { w, h, pxPerM: 900, roughness: 0.55, draw: (c, pw, ph) => {
    c.fillStyle = ground;
    c.fillRect(0, 0, pw, ph);
    if (border) {
      c.strokeStyle = border;
      c.lineWidth = ph * 0.07;
      c.strokeRect(ph * 0.05, ph * 0.05, pw - ph * 0.1, ph * 0.9);
    }
    const step = 0.84 / lines.length;
    for (const [i, l] of lines.entries()) text(c, l, pw / 2, ph * (0.1 + step * (i + 0.5)), ph * Math.min(0.62, step * 0.8), { align: "center", colour, weight: 700, max: pw * 0.86 });
  } });

function band(k: Kit, side: number, y0: number, y1: number, s0: number, s1: number, mat: Parameters<Kit["box"]>[0], off: number) {
  const n = Math.max(2, Math.ceil((y1 - y0) / 0.09));
  const rows = Array.from({ length: n + 1 }, (_, j) => {
    const y = y0 + ((y1 - y0) * j) / n;
    return [s0, s1].map((s): V3 => [side * (reach(s, y) - off), y, s]);
  });
  grid(k, mat, rows, side < 0);
}

function walls(k: Kit) {
  const random = mulberry32(8);
  for (const side of [-1, 1])
    for (let i = 0; i + 1 < JOINTS.length; i++) {
      const [a, b] = [JOINTS[i]!, JOINTS[i + 1]!];
      const open = side === door.side && a >= door.s0 && b <= door.s1;
      const heights = open ? HEIGHTS.filter((y) => y > door.y1) : HEIGHTS;
      if (open) heights.unshift(door.y1);
      grid(k, LINER, heights.map((y) => Array.from({ length: 5 }, (_, j): V3 => {
        const s = a + ((b - a) * j) / 4;
        return [side * (reach(s, y) + 0.004 * Math.sin((j / 4) * Math.PI)), y, s];
      })), side < 0);
      if (open) continue;
      band(k, side, F + 0.02, C - 0.02, a - 0.028, a + 0.028, TAPE, 0.003);
      for (let y = F + 0.1; y < C; y += 0.12) for (const d of [-0.017, 0.017]) k.with(wallAt(side, y, a + d, 0.004), () => k.cyl("steel#8b8d8d", 0.0042, 0.0022, 0, 0, 0, { axis: "z", sides: 6, bevel: 0 }));
      for (const y of [3.55, 4.3]) band(k, side, y - 0.022, y + 0.022, a, b, TAPE, 0.0025);
      const mid = (a + b) / 2;
      if (b - a > 0.8) {
        for (const d of [-0.25, 0.25]) k.with(wallAt(side, F + 0.2, mid + d, 0.004), () => {
          k.box("alu#a7a9a4", 0.4, 0.2, 0.012, 0, -0.1, 0, { bevel: 0.004 });
          k.box("rubber#26282a", 0.34, 0.145, 0.006, 0, -0.0725, 0.008, { bevel: 0.001 });
          for (let g = -3; g <= 3; g++) k.box("alu#8f928e", 0.34, 0.005, 0.01, 0, g * 0.019, 0.01, { rx: 0.5, bevel: 0.001 });
        });
        k.with(wallAt(side, F + 0.2, mid, 0.0045), () => k.stain("stain_grime", b - a, 0.5, 0, 0, 0, 0, new THREE.Matrix4().setPosition(0, 0.05, 0.02)));
      }
      for (let j = 0; j < 3; j++) {
        const w = 0.3 + random() * 0.4;
        k.with(wallAt(side, 3.05 + random() * 0.75, mid + (random() - 0.5) * 0.35, 0.006 + j * 0.0004), () => k.stain("stain_scuff", w, 0.12 + random() * 0.12, 0, 0, 0, 0, new THREE.Matrix4()));
      }
    }
}

function ceiling(k: Kit) {
  for (let i = 0; i + 1 < JOINTS.length; i++) {
    const [a, b] = [JOINTS[i]!, JOINTS[i + 1]!];
    const half = reach((a + b) / 2, C) + 0.01;
    k.box(LINER, half * 2, 0.012, b - a - 0.004, 0, C, (a + b) / 2, { bevel: 0.002 });
    k.box(TAPE, half * 2, 0.002, 0.05, 0, C - 0.002, a, { bevel: 0 });
    if (i % 2 === 0)
      for (const x of [-0.42, 0.42]) {
        k.box("alu#c9cbc8", 0.24, 0.02, 0.17, x, C - 0.02, (a + b) / 2, { bevel: 0.005 });
        k.box("room70#fff6ea", 0.19, 0.006, 0.12, x, C - 0.025, (a + b) / 2, { bevel: 0.001 });
      }
    else if (i % 4 === 1) {
      k.cyl("paint#e2e0d8", 0.065, 0.035, 0, C - 0.035, (a + b) / 2, { sides: 28, bevel: 0.006 });
      k.print(placard("smoke", 0.2, 0.05, ["SMOKE DETECTOR"]), 0.2, 0.05, 0, C - 0.003, (a + b) / 2 + 0.16, { rx: Math.PI / 2 });
    }
  }
  k.box(TAPE, 0.05, 0.002, DECK.s1 - DECK.s0, 0, C - 0.003, (DECK.s0 + DECK.s1) / 2, { bevel: 0 });
}

function floor(k: Kit) {
  const { s0, s1, tracks, balls } = DECK;
  const random = mulberry32(31);
  k.box("rubber#2a2b2c", 3.46, 0.02, s1 - s0, 0, F - 0.045, (s0 + s1) / 2, { bevel: 0 });
  for (let s = s0, i = 0; s < balls - 0.05; s += 0.71, i++)
    for (let c = 0; c < 4; c++) k.box(["paint#4b4f52", "paint#53575a", "paint#474b4d"][(i + c) % 3]!, 0.85, 0.02, 0.704, -1.283 + c * 0.855, F - 0.025, s + 0.355, { bevel: 0.0025 });
  const strips: [number, number][] = [];
  let from = -1.7;
  for (const t of tracks) {
    strips.push([from, t - 0.075]);
    from = t + 0.075;
  }
  strips.push([from, 1.7]);
  for (let s = balls, i = 0; s < s1; s += 1.02, i++)
    for (const [c, [a, b]] of strips.entries()) {
      const l = Math.min(1.015, s1 - s);
      k.box(["paint#8d8d83", "paint#96958a", "paint#84847b"][(i + c * 2) % 3]!, b - a - 0.004, 0.02, l, (a + b) / 2, F - 0.025, s + l / 2, { bevel: 0.0025 });
      for (const e of [a + 0.03, b - 0.03]) for (const d of [0.05, 0.5, 0.95]) if (d < l) k.cyl("steel#5e6163", 0.006, 0.0015, e, F - 0.005, s + d, { sides: 8, bevel: 0 });
    }
  for (const x of tracks) {
    k.box("alu#8c8f90", 0.13, 0.008, s1 - balls, x, F - 0.03, (balls + s1) / 2, { bevel: 0.001 });
    for (const e of [-1, 1]) k.box("alu#a9acad", 0.012, 0.034, s1 - balls, x + e * 0.066, F - 0.03, (balls + s1) / 2, { bevel: 0.002 });
  }
  for (const side of [-1, 1]) {
    const spans: [number, number][] = side === door.side ? [[s0, door.s0], [door.s1, s1]] : [[s0, s1]];
    for (const [a, b] of spans) {
      k.box("alu#9da0a1", 0.05, 0.075, b - a, side * 1.65, F - 0.005, (a + b) / 2, { bevel: 0.004 });
      k.box("alu#b2b5b6", 0.075, 0.012, b - a, side * 1.625, F + 0.066, (a + b) / 2, { bevel: 0.003 });
    }
  }
  k.box("steel#a5a8a6", 0.2, 0.03, door.s1 - door.s0, door.side * 1.72, F - 0.028, (door.s0 + door.s1) / 2, { bevel: 0.004 });
  for (const s of [door.s0 + 0.04, door.s1 - 0.04]) k.print("print_hazard", 0.9, 0.05, door.side * 1.2, F - 0.0035, s, { rx: -Math.PI / 2, repeat: 6 });
  for (let i = 0; i < 26; i++) {
    const w = 0.5 + random() * 0.9;
    k.stain(i % 3 ? "stain_scuff" : "stain_grime", w, 0.4 + random() * 0.8, (random() - 0.5) * 2.4, 6 + random() * 16, F - 0.0035 + i * 0.0001, random() * 6);
  }
}

export const ballUnit = (k: Kit) => {
  k.cyl("steel#7e8284", 0.034, 0.004, 0, -0.006, 0, { sides: 18 });
  k.cyl("rubber#1c1d1f", 0.022, 0.0008, 0, -0.002, 0, { sides: 16, bevel: 0 });
  k.geo("chrome", new THREE.SphereGeometry(0.0165, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2));
};

export const deckRoller = (k: Kit) => {
  k.cyl("steel#a9adaf", 0.019, 0.112, 0, -0.012, 0, { axis: "x", sides: 16 });
  k.cyl("steel#54585a", 0.008, 0.128, 0, -0.012, 0, { axis: "x", sides: 10 });
};

export const palletLock = (k: Kit) => {
  k.box("steel#6f7375", 0.13, 0.012, 0.2, 0, -0.008, 0, { bevel: 0.003 });
  k.box("rubber#1a1b1d", 0.09, 0.002, 0.16, 0, 0.003, 0, { bevel: 0 });
  k.box("paint#b3251d", 0.075, 0.014, 0.055, 0, 0.004, -0.045, { bevel: 0.004 });
  k.box("paint#a41f18", 0.075, 0.014, 0.05, 0, 0.004, 0.04, { rx: 0.18, bevel: 0.004 });
  k.cyl("steel", 0.008, 0.1, 0, 0.01, 0, { axis: "x", sides: 10 });
};

export const LOCKS: readonly (readonly [number, number])[] = [
  ...[-1.32, -0.42, 0.42, 1.32].flatMap((x) => [6.25, 7.7, 9.15].map((s) => [x, s] as const)),
  ...[10.3, 12.55, 14.8].flatMap((s) => [-0.76, 0, 0.76].map((x) => [x, s] as const)),
];
export const BALLS: readonly (readonly [number, number])[] = Array.from({ length: 13 }, (_, i) => -1.5 + i * 0.25).flatMap((x) =>
  Array.from({ length: 17 }, (_, j) => [x, 5.66 + j * 0.2475] as const)).filter(([x, s]) => LOCKS.every(([a, b]) => Math.abs(a - x) > 0.09 || Math.abs(b - s) > 0.13));
export const ROLLERS: readonly (readonly [number, number])[] = DECK.tracks.flatMap((x) => Array.from({ length: 40 }, (_, j) => [x, DECK.balls + 0.12 + j * 0.2] as const));

function ends(k: Kit) {
  const outline = (s: number, grow = 0.02) => new THREE.Shape([...HEIGHTS.map((y) => new THREE.Vector2(reach(s, y) + grow, y - (y === F ? 0.04 : 0))), ...[...HEIGHTS].reverse().map((y) => new THREE.Vector2(-reach(s, y) - grow, y - (y === F ? 0.04 : 0)))]);
  const { s0, s1 } = DECK;
  k.extrude("laminate#e3dfd0", outline(s0), 0.05, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, s0 - 0.05) });
  for (const x of [-1.2, -0.72, 0.62, 1.1]) k.box("alu#b4b6b3", 0.05, Math.min(2, x * x > 1 ? 1.75 : 2.02), 0.035, x, F, s0 + 0.016, { bevel: 0.004 });
  for (const y of [F + 0.35, F + 0.95, F + 1.55]) for (const [a, b] of [[-1.45, -0.7], [0.6, 1.45]] as const) k.box("alu#b4b6b3", b - a, 0.05, 0.03, (a + b) / 2, y, s0 + 0.013, { bevel: 0.004 });
  k.at(-0.05, F, s0 + 0.005, 0, () => {
    k.box("alu#a5a8a6", 1.06, 1.86, 0.03, 0, 0, 0, { bevel: 0.006 });
    k.box("laminate#d2cdbb", 0.96, 1.8, 0.02, 0, 0.02, 0.016, { bevel: 0.006 });
    k.box("glassDark#1b2024", 0.2, 0.2, 0.006, 0, 1.4, 0.026, { bevel: 0.004 });
    k.box("steel", 0.14, 0.03, 0.03, 0.36, 0.95, 0.03, { bevel: 0.008 });
    k.print(placard("barrier", 0.5, 0.14, ["9G RIGID CARGO BARRIER", "KEEP DOOR CLOSED IN FLIGHT"], "#a01b1b"), 0.5, 0.14, 0, 1.64, 0.028);
  });
  k.print(placard("limit", 0.34, 0.2, ["MAIN DECK", "MAX 20 000 KG", "11 PALLETS 88 x 125"]), 0.34, 0.2, 0.93, F + 1.25, s0 + 0.034);
  k.extrude("laminate#d6d1bf", outline(s1), 0.04, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, s1) });
  k.box("alu#a5a8a6", 0.9, 1.7, 0.02, 0, F, s1 - 0.012, { bevel: 0.006 });
}

function doorway(k: Kit) {
  const frame = "paint#c9c4a8";
  for (const s of [door.s0 - 0.03, door.s1 + 0.03]) band(k, door.side, F, door.y1, s - 0.03, s + 0.03, frame, 0.02);
  k.box(frame, 0.05, 0.05, door.s1 - door.s0 + 0.1, door.side * (reach(7.7, door.y1) - 0.02), door.y1 - 0.03, 7.7, { bevel: 0.006 });
  const web = "fabric#d3a51a";
  const [a, b] = [door.s0 + 0.03, door.s1 - 0.03];
  for (const y of [F + 1.1]) k.strap(web, Array.from({ length: 13 }, (_, i): V3 => [door.side * 1.66, y - 0.05 * Math.sin((i / 12) * Math.PI), a + ((b - a) * i) / 12]), 0.045, [0, 1, 0]);
  k.with(wallAt(door.side, F + 1.25, door.s1 + 0.5, 0.004), () => {
    k.box("paint#8f9492", 0.3, 0.4, 0.05, 0, 0, 0.02, { bevel: 0.008 });
    for (const [i, c] of ["#1f7a35", "#b3251d", "#d8a512"].entries()) k.cyl(`plastic${c}`, 0.018, 0.02, -0.08 + i * 0.08, 0.27, 0.052, { axis: "z", sides: 18 });
    k.box("rubber#17181a", 0.06, 0.09, 0.03, 0, 0.08, 0.05, { bevel: 0.006 });
    k.print(placard("doorpanel", 0.22, 0.05, ["CARGO DOOR  OPEN / CLOSE"]), 0.22, 0.05, 0, 0.35, 0.0465);
  });
}

function marks(k: Kit) {
  for (const side of [-1, 1])
    for (let n = 0; n < 9; n++) {
      const s = 7.7 + n * 2.29;
      const words = `${n + 1}${side < 0 ? "L" : "R"}`;
      if (n === 0 && side === door.side) continue;
      k.with(wallAt(side, 3.98, s + 0.05, 0.007), () => k.print(placard(`pos${words}`, 0.24, 0.2, [words], "#1f6b3b", "#e6e2d2", "#1f6b3b"), 0.24, 0.2, 0, 0, 0));
      if (n % 3 === 1) k.with(wallAt(side, 3.8, s + 0.62, 0.007), () => k.print(placard("max", 0.36, 0.18, ["COMPT 2", "MAXIMUM WEIGHT", "8500 LBS   3856 KGS"]), 0.36, 0.18, 0, 0, 0));
    }
  k.with(wallAt(1, 3.42, 9.85, 0.006), () => {
    k.box("paint#b3251d", 0.13, 0.42, 0.1, 0, -0.2, 0.06, { bevel: 0.03 });
    k.print(placard("extinguisher", 0.2, 0.06, ["FIRE EXTINGUISHER"], "#a01b1b"), 0.2, 0.06, 0, 0.3, 0.002);
  });
}

export function freighterDeck(k: Kit) {
  walls(k);
  ceiling(k);
  floor(k);
  ends(k);
  doorway(k);
  marks(k);
}

const SPAN = { w: 3.12, d: 2.2 } as const;

export function palletBase(k: Kit) {
  k.box("alu#b3b6b7", SPAN.w, 0.012, SPAN.d, 0, 0, 0, { bevel: 0.002 });
  for (const s of [-1, 1]) {
    k.box("alu#9b9ea0", SPAN.w, 0.022, 0.05, 0, 0, s * (SPAN.d / 2 - 0.025), { bevel: 0.005 });
    k.box("alu#9b9ea0", 0.05, 0.022, SPAN.d, s * (SPAN.w / 2 - 0.025), 0, 0, { bevel: 0.005 });
  }
}

export function nettedPallet(k: Kit, seed = 1, high = 1.5) {
  palletBase(k);
  const random = mulberry32(seed * 13);
  let top = 0;
  for (const [i, x] of [-0.98, 0, 0.98].entries())
    for (const z of [-0.61, 0.61])
      k.at(x * 0.86, 0.02, z * 0.82, Math.PI / 2, () => {
        const n = seed * 7 + i * 2 + (z > 0 ? 1 : 0);
        if (n % 5 === 3) {
          woodCrate(k, 0.92, high * 0.66, 0.78, n);
          return;
        }
        const h = cartonStack(k, high * (0.82 + random() * 0.18), n);
        top = Math.max(top, h);
        if (n % 3 === 0) filmWrap(k, h);
      });
  const [hx, hz, h] = [1.27, 1.08, top + 0.03];
  const web = "fabric#c9a838";
  const drape = (from: V3, a: V3, b: V3, to: V3, up: V3) => {
    const pts: V3[] = [];
    for (const [p, q] of [[from, a], [a, b], [b, to]] as const) for (let i = 0; i < 8; i++) pts.push([0, 1, 2].map((c) => p[c]! + ((q[c]! - p[c]!) * i) / 8) as unknown as V3);
    pts.push(to);
    k.strap(web, pts, 0.028, pts.map((_, i) => (i < 8 || i > 16 ? up : [0, 1, 0] as V3)), 0.004);
  };
  for (let x = -hx + 0.06; x < hx; x += 0.24) drape([x, 0.03, -SPAN.d / 2 + 0.03], [x, h - 0.05, -hz], [x, h - 0.05, hz], [x, 0.03, SPAN.d / 2 - 0.03], [0, 0, 1]);
  for (let z = -hz + 0.06; z < hz; z += 0.24) drape([-SPAN.w / 2 + 0.03, 0.03, z], [-hx, h - 0.045, z], [hx, h - 0.045, z], [SPAN.w / 2 - 0.03, 0.03, z], [1, 0, 0]);
  for (let y = 0.28; y < h - 0.1; y += 0.24) {
    const f = 1 - y / h;
    const [ex, ez] = [hx + f * 0.24 + 0.006, hz + f * 0.02 + 0.006];
    for (const s of [-1, 1]) {
      k.strap(web, [[-ex, y, s * ez], [0, y - 0.01, s * ez], [ex, y, s * ez]], 0.028, [0, 0, s], 0.004);
      k.strap(web, [[s * ex, y, -ez], [s * ex, y - 0.01, 0], [s * ex, y, ez]], 0.028, [s, 0, 0], 0.004);
    }
  }
}

const MAIN = { h: 1.98 } as const;

export function mainDeckContainer(k: Kit, opts: { code?: string; sub?: string } = {}) {
  const [half, shoulder, crown] = [1.55, 1.18, 0.86];
  const line: [number, number][] = [[half, 0.1], [half, 1.12], [1.46, 1.42], [1.33, 1.67], [shoulder, 1.83], [crown, MAIN.h]];
  const outline = [...line, ...[...line].reverse().map(([x, y]): [number, number] => [-x, y])];
  const D = 2.2;
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  k.box("alu#a4a7a9", 3.12, 0.1, D, 0, 0, 0, { bevel: 0.012 });
  for (const s of [-1, 1]) k.extrude("alu#bcbfc0", shape, 0.004, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, s * (D / 2 - 0.02)) });
  for (const [i, a] of outline.entries()) {
    const b = outline[(i + 1) % outline.length]!;
    if (i === outline.length - 1) continue;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    k.with(new THREE.Matrix4().makeRotationZ(Math.atan2(b[1] - a[1], b[0] - a[0])).setPosition(a[0], a[1], 0), () => {
      k.box("alu#c4c7c8", l, 0.004, D - 0.04, l / 2, -0.004, 0, { bevel: 0 });
      for (const s of [-1, 1]) {
        k.box("alu#a5a8aa", l + 0.012, 0.055, 0.03, l / 2, -0.05, s * (D / 2 - 0.013), { bevel: 0.005 });
        for (let x = 0.04; x < l; x += 0.08) k.cyl("alu#8b8e90", 0.0045, 0.003, x, -0.022, s * (D / 2 + 0.003), { axis: "z", sides: 8 });
      }
    });
  }
  const code = plateKey(opts.code ?? "AAY 20417 NW", 1, 0.13, "#c0c3c5", "#17202b");
  const badge = drawnKey("deck_badge", { w: 0.9, h: 0.42, pxPerM: 700, roughness: 0.45, draw: airlineMark("Cargo") });
  for (const s of [-1, 1]) {
    const z = s * (D / 2 - 0.018);
    const ry = s > 0 ? 0 : Math.PI;
    for (const x of [-1.1, 1.1]) k.box("alu#a5a8aa", 0.05, 1.6, 0.02, x, 0.12, z + s * 0.008, { bevel: 0.004 });
    for (let y = 0.2; y < 1.75; y += 0.13) k.box("alu#b1b4b5", 2.14, 0.012, 0.008, 0, y, z + s * 0.004, { bevel: 0.002 });
    k.box("steel#7d8183", 2.1, 0.05, 0.03, 0, 0.2, z + s * 0.014, { bevel: 0.006 });
    for (const x of [-0.7, 0.7]) k.strap("fabric#c8a21a", [[x, 1.78, z + s * 0.03], [x, 1, z + s * 0.045], [x, 0.24, z + s * 0.035]], 0.045, [0, 0, s]);
    k.print(badge, 0.9, 0.42, 0, 1.02, z + s * 0.012, { ry });
    k.print(code, 1, 0.13, 0, 1.6, z + s * 0.013, { ry });
    k.print(placard("tare", 0.24, 0.15, ["MAX GROSS 6033 KG", "TARE 235 KG", "VOL 12.3 M3"]), 0.24, 0.15, s * 1.32, 0.75, z + s * 0.004, { ry });
    for (const [x, y, w, h] of [[-1.3, 0.35, 0.26, 0.2], [1.28, 1.1, 0.18, 0.28]] as const) k.box("alu#cfd2d3", w, h, 0.003, x * s, y, z + s * 0.004, { rz: 0.03, bevel: 0.0008 });
  }
}
