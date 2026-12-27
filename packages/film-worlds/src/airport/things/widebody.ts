import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, Mat } from "../kit";
import { plateKey } from "../prints";
import { beltSign, cabinDoor, cabinExit, curtain, partition, rowPlate } from "./cabin";
import { crewStation, galleyWall } from "./galley";
import { type Hull, loft, onSide, PANEL, smoothLine, windowBay } from "./shell";

const [ROUND, AXIS] = [2.945, 0.95] as const;
/** The cabin of a Boeing 777-300ER: 5.84 m wide inside, floor at y 0, nose to -z. */
export const WIDE: Hull = { x: (y) => Math.sqrt(ROUND ** 2 - (y - AXIS) ** 2), window: { pitch: 0.533, y: 1.02, low: 0.42, high: 1.62, half: [0.128, 0.19] } };
export const WIDE_DOOR = [1.07, 1.88] as const;

const SEAM = "rubber#7f7d77";
const DARK = "rubber#2a2c2e";

const SIDE_BIN = smoothLine([[2.4, 1.635], [2.2, 1.65], [2.0, 1.7], [1.86, 1.79], [1.785, 1.92], [1.775, 2.04], [1.81, 2.12]], 22);
const MID_BIN = smoothLine([[0.5, 1.695], [0.68, 1.71], [0.83, 1.77], [0.915, 1.87], [0.945, 1.99], [0.925, 2.09]], 20).reverse();

interface WideOptions {
  z0: number;
  z1: number;
  /** Closed bins over the middle seats, as in economy; without them the ceiling runs up to a high vault. */
  middle?: boolean;
  carpet?: Mat;
  seed?: number;
  /** Share of window blinds pulled down. */
  shut?: number;
  wall?: Mat;
}

/** `line` runs with the closed face on its left: up for the wall bins, down for the middle ones. */
function binRun(k: Kit, line: readonly (readonly [number, number])[], side: number, z0: number, z1: number, length: number) {
  const n = Math.round((z1 - z0) / length);
  const l = (z1 - z0) / n;
  const up = line.at(-1)![1] > line[0]![1] ? 1 : -1;
  const m = Math.floor(line.length / 2);
  const [p, q] = [line[m - up]!, line[m + up]!];
  const lean = Math.atan2(q[0] - p[0], q[1] - p[1]);
  loft(k, DARK, line.map(([x, y]) => [x + up * 0.02, y + 0.005] as const), z0, z1, side, 4);
  for (let i = 0; i < n; i++) {
    const [a, b] = [z0 + i * l + 0.004, z0 + (i + 1) * l - 0.004];
    loft(k, PANEL, line, a, b, side, 0.17);
    for (const e of [a, b]) k.pipe(PANEL, line.map(([x, y]) => [side * (x + up * 0.0035), y + 0.001, e] as const), 0.0035, { bend: 0.01, sides: 6 });
    k.with(new THREE.Matrix4().makeRotationZ(-side * lean).multiply(new THREE.Matrix4().makeRotationY((-up * side * Math.PI) / 2)).setPosition(side * line[m]![0], line[m]![1], (a + b) / 2), () => {
      k.box("rubber#54585b", 0.19, 0.04, 0.006, 0, -0.02, -0.002, { bevel: 0.002 });
      k.box("plastic#cfd0cc", 0.17, 0.026, 0.012, 0, -0.012, 0.002, { bevel: 0.005 });
      k.box("steel", 0.05, 0.004, 0.003, 0, -0.018, 0.0085, { bevel: 0.001 });
    });
  }
}

export function wideCabin(k: Kit, { z0, z1, middle = false, carpet = "carpet#4c5869", seed = 3, shut = 0.12, wall = PANEL }: WideOptions) {
  const random = mulberry32(seed);
  const { pitch } = WIDE.window;
  const bays = Math.floor((z1 - z0) / pitch);
  const first = (z0 + z1 - (bays - 1) * pitch) / 2;
  const [w0, w1] = [first - pitch / 2, first - pitch / 2 + bays * pitch];
  const mid = (z0 + z1) / 2;
  const long = z1 - z0;
  const plain = [0.16, 0.42, 0.7, 1, 1.3, 1.62].map((y) => [WIDE.x(y), y] as const);
  for (const s of [-1, 1]) {
    for (let i = 0; i < bays; i++) {
      const z = first + i * pitch;
      const roll = random();
      windowBay(k, WIDE, s, z, roll < shut ? 1 : roll < shut + 0.12 ? 0.3 + random() * 0.35 : 0.03);
      if (i % 2 === 0) k.pipe(SEAM, [0.17, 0.4, 0.7, 1, 1.3, 1.61].map((y) => [s * (WIDE.x(y) + 0.0015), y, z - pitch / 2] as const), 0.0022, { bend: 0.1, sides: 6 });
    }
    if (w0 - z0 > 0.01) loft(k, wall, plain, z0, w0, s);
    if (z1 - w1 > 0.01) loft(k, wall, plain, w1, z1, s);
    loft(k, "rubber#3a3d40", [[WIDE.x(0), 0], [WIDE.x(0.17) - 0.012, 0.17]], z0, z1, s, 2);
    k.box("alu#a9adaf", 0.01, 0.012, long, s * (WIDE.x(0.17) - 0.01), 0.165, mid, { bevel: 0.003 });
    for (let j = 0; j < 7; j++) k.box("alu#8f9395", 0.008, 0.006, long, s * (WIDE.x(0.03 + j * 0.018) - 0.006), 0.03 + j * 0.018, mid, { bevel: 0.002 });

    loft(k, "laminate#d8d6cf", [[WIDE.x(1.62), 1.62], [WIDE.x(1.62) - 0.02, 1.7], [2.62, 1.72], [2.62, 1.64]], z0, z1, s, 4);
    loft(k, PANEL, [[2.62, 1.64], [2.5, 1.632], [2.4, 1.635]], z0, z1, s, 0.533);
    k.box("mood14#ffffff", 0.05, 0.006, long - 0.1, s * 2.72, 1.712, mid, { bevel: 0 });
    binRun(k, SIDE_BIN, s, z0, z1, 1.066);
    k.box("alu#d5d6d4", 0.012, 0.026, long, s * 1.8, 2.118, mid, { bevel: 0.003 });

    if (middle) {
      binRun(k, MID_BIN, s, z0, z1, 1.066);
      loft(k, PANEL, [[0.5, 1.695], [0.25, 1.688], [0, 1.688]], z0, z1, s, 0.533);
      k.box("alu#d5d6d4", 0.012, 0.026, long, s * 0.935, 2.088, mid, { bevel: 0.003 });
      const aisle = smoothLine([[1.86, 2.15], [1.8, 2.24], [1.62, 2.31], [1.38, 2.33], [1.12, 2.3], [0.95, 2.22], [0.88, 2.12]], 22);
      for (let z = z0; z < z1 - 0.01; z += 1.6) loft(k, PANEL, aisle, z + 0.002, Math.min(z1, z + 1.6) - 0.002, s);
      loft(k, DARK, aisle.map(([x, y]) => [x, y + 0.012] as const), z0, z1, s, 4);
      k.box("wash16#ffffff", 0.05, 0.006, long - 0.06, s * 1.83, 2.13, mid, { bevel: 0 });
      k.box("wash9#ffffff", 0.04, 0.006, long - 0.06, s * 0.905, 2.105, mid, { bevel: 0 });
    } else {
      const vault = smoothLine([[1.88, 2.15], [1.86, 2.24], [1.74, 2.32], [1.5, 2.365], [1.3, 2.375]], 20);
      const dome = smoothLine([[1.3, 2.425], [1.0, 2.455], [0.6, 2.48], [0, 2.492]], 16);
      for (let z = z0; z < z1 - 0.01; z += 1.6) {
        loft(k, PANEL, vault, z + 0.002, Math.min(z1, z + 1.6) - 0.002, s);
        loft(k, PANEL, dome, z + 0.002, Math.min(z1, z + 1.6) - 0.002, s);
      }
      loft(k, PANEL, [[1.3, 2.375], [1.285, 2.385], [1.285, 2.44]], z0, z1, s, 2);
      loft(k, DARK, [...vault, ...dome].map(([x, y]) => [x, y + 0.014] as const), z0, z1, s, 4);
      k.box("wash20#ffffff", 0.055, 0.006, long - 0.06, s * 1.845, 2.13, mid, { bevel: 0 });
      k.box("wash16#ffffff", 0.05, 0.006, long - 0.06, s * 1.34, 2.392, mid, { bevel: 0 });
    }
  }
  if (!middle) for (let z = z0 + 0.8; z < z1; z += 1.6) for (const x of [-0.55, 0.55]) {
    k.lathe("plastic#d9d7cf", [[0.03, 0.01], [0.036, 0], [0.046, 0], [0.046, 0.005], [0.036, 0.01]], x, 2.474, z, { sides: 22 });
    k.cyl("mood60#fff0dc", 0.03, 0.003, x, 2.477, z, { sides: 18 });
  }
  k.floor(carpet, -WIDE.x(0), z0, WIDE.x(0), z1, 0);
}

export function aisleStrips(k: Kit, x: number, half: number, z0: number, z1: number) {
  for (const a of [-1, 1]) for (const e of [-1, 1]) {
    k.box("rubber#2b2f33", 0.045, 0.002, z1 - z0, a * x + e * half, -0.0002, (z0 + z1) / 2, { bevel: 0 });
    k.box("plastic#c3cfa4", 0.022, 0.0025, z1 - z0, a * x + e * half, 0, (z0 + z1) / 2, { bevel: 0.0008 });
  }
}

export function wideExit(k: Kit, x: number, z: number, y = 2.2) {
  k.box("plastic#dedcd4", 0.32, 0.12, 0.05, x, y - 0.06, z, { bevel: 0.012 });
  for (const s of [-1, 1]) k.print(cabinExit(), 0.3, 0.1, x, y, z + s * 0.0256, { ry: s > 0 ? 0 : Math.PI });
}

/** Reading lamps, air, call button and belt sign over `seats` seats, looking down from y; x is their middle. */
export function serviceStrip(k: Kit, x: number, y: number, z: number, seats: number, lit: readonly number[] = []) {
  k.at(x, y, z, 0, () => {
    const w = 0.1 + seats * 0.065;
    k.box("plastic#cfcdc5", w, 0.012, 0.4, 0, 0, 0, { bevel: 0.004 });
    for (let i = 0; i < seats; i++) {
      const u = (i - (seats - 1) / 2) * 0.065;
      k.cyl("plastic#26282a", 0.021, 0.008, u, -0.006, 0.12, { sides: 24 });
      k.geo("plastic#d5d4cd", new THREE.SphereGeometry(0.016, 18, 10), new THREE.Matrix4().setPosition(u, -0.006, 0.12));
      k.cyl("plastic#d5d4cd", 0.022, 0.006, u, -0.005, 0.03, { sides: 24 });
      k.cyl(lit.includes(i) ? "glow46#fff0da" : "plastic#8d9294", 0.015, 0.002, u, -0.0065, 0.03, { sides: 20, bevel: 0 });
    }
    k.box("plastic#5d87a8", 0.026, 0.005, 0.018, 0, -0.0055, -0.05, { bevel: 0.002 });
    k.print(beltSign(), 0.15, 0.05, 0, -0.0042, -0.13, { rx: Math.PI / 2 });
  });
}

export const VENEER = "wood#7a5a42";
export const BRONZE = "steel#a98f6d";

/** A cross wall over the full cabin with an opening for each aisle at ±aisle, `gap` wide, curtains tied back or drawn in it. */
export function crossWall(k: Kit, z: number, aisle: number, gap: number, opts: { mat?: Mat; drawn?: readonly boolean[]; top?: number; thick?: number } = {}) {
  const { mat = "laminate#cfcdc6", top = 2.36, thick = 0.05 } = opts;
  const [a, b] = [aisle - gap / 2, aisle + gap / 2];
  partition(k, -a, a, z, { h: 2.5, mat, thick, hull: WIDE });
  for (const s of [-1, 1]) {
    partition(k, s * b, s * 2.95, z, { h: top + 0.14, mat, thick, hull: WIDE });
    k.box(mat, gap, 0.42, thick, s * aisle, 2.08, z, { bevel: 0.002 });
    k.box("alu#aeb2b4", gap, 0.022, 0.03, s * aisle, 2.05, z + thick / 2, { bevel: 0.004 });
    for (const e of [a, b]) k.box("alu#aeb2b4", 0.012, 2.08, thick + 0.012, s * e, 0, z, { bevel: 0.003 });
    const drawn = opts.drawn?.[s < 0 ? 0 : 1] ?? false;
    if (drawn) curtain(k, s * aisle, z, gap - 0.02, true);
    else curtain(k, s * (b - 0.1), z, 0.2);
  }
}

/** The end of a cabin whose neighbour is not built: curtains drawn over both aisles, dark behind them. */
export function cabinEnd(k: Kit, z: number, aisle: number, gap: number, outward: 1 | -1 = 1) {
  crossWall(k, z, aisle, gap, { drawn: [true, true] });
  k.box("rubber#15171a", 5.6, 0.02, 0.5, 0, -0.02, z + outward * 0.24, { bevel: 0 });
  k.box("rubber#15171a", 5.6, 2.6, 0.02, 0, -0.05, z + outward * 0.4, { bevel: 0 });
}

/** Row number and letters on the lower edge of the bins, readable from the aisle. */
export function wideRowPlates(k: Kit, n: number, z: number, left: string, middle: string, right: string) {
  const plate = (line: readonly (readonly [number, number])[], side: number, i: number, letters: string) => {
    const [p, q] = [line[i - 1]!, line[i + 1]!];
    const up = line.at(-1)![1] > line[0]![1] ? 1 : -1;
    const lean = Math.atan2(q[0] - p[0], q[1] - p[1]) + (up < 0 ? Math.PI : 0);
    rowPlate(k, letters, n, new THREE.Matrix4().makeRotationZ(-side * lean).multiply(new THREE.Matrix4().makeRotationY((-up * side * Math.PI) / 2)).setPosition(side * line[i]![0], line[i]![1], z).multiply(new THREE.Matrix4().setPosition(0, 0, 0.004)));
  };
  plate(SIDE_BIN, -1, 6, left);
  plate(SIDE_BIN, 1, 6, right);
  for (const s of [-1, 1]) plate(MID_BIN, s, MID_BIN.length - 7, middle);
}

const lavatoryFront = (k: Kit, taken: boolean) => {
  k.box("laminate#bfc1bf", 0.62, 1.9, 0.014, 0, 0.03, 0, { bevel: 0.004 });
  k.box("rubber#3a3d40", 0.004, 1.88, 0.004, 0, 0.04, 0.006, { bevel: 0 });
  k.box("steel#9da1a3", 0.05, 0.12, 0.008, 0.24, 0.95, 0.009, { bevel: 0.003 });
  k.print(plateKey("LAVATORY", 0.2, 0.035, "#bfc1bf", "#1c2226"), 0.2, 0.035, 0, 1.66, 0.0085);
  k.print(plateKey(taken ? "OCCUPIED" : "VACANT", 0.05, 0.014, taken ? "#b3221c" : "#2f7a4f", "#ffffff"), 0.05, 0.014, 0.24, 1.1, 0.0085);
};

/** The service zone at a pair of doors: hard floor, both doors, a galley or bar in the middle, lavatories, crew seats. Its length is 2.9 m. */
export const SERVICE = 2.9;
export function wideService(k: Kit, z0: number, opts: { middle?: () => void; blind?: "front" | "aft" } = {}) {
  const [z1, door] = [z0 + SERVICE, z0 + 0.95];
  for (const s of [-1, 1]) {
    const wall = [0, 0.16, 0.42, 0.7, 1, 1.3, 1.6, 1.88, 2.1, 2.3, 2.42].map((y) => [WIDE.x(y), y] as const);
    const [d0, d1] = [door - WIDE_DOOR[0] / 2, door + WIDE_DOOR[0] / 2];
    loft(k, PANEL, wall, z0, d0, s);
    loft(k, PANEL, wall, d1, z1, s);
    loft(k, PANEL, wall.filter(([, y]) => y >= 1.88), d0, d1, s);
    loft(k, "rubber#191a1c", wall.map(([x, y]) => [x + 0.09, y] as const), z0 - 0.05, z1 + 0.05, s);
    cabinDoor(k, s, door, WIDE, WIDE_DOOR);
    k.at(s * 2.02, 0, z0 + 2.02, 0, () => {
      k.box("laminate#cfcdc6", 1.5, 2.42, 0.03, 0.18 * s, 0, -0.42, { bevel: 0.003 });
      k.box("laminate#cfcdc6", 0.03, 2.42, 1.3, -0.6 * s, 0, 0.23, { bevel: 0.003 });
      k.at(-0.615 * s, 0, 0.2, (-s * Math.PI) / 2, () => lavatoryFront(k, s > 0));
      k.at(0.05 * s, 0, -0.44, Math.PI, () => crewStation(k));
    });
  }
  k.box(PANEL, 5.3, 0.014, SERVICE, 0, 2.4, (z0 + z1) / 2, { bevel: 0 });
  k.floor("mat#565b60", -WIDE.x(0), z0, WIDE.x(0), z1, 0);
  for (const x of [-2.1, -1.3, -0.5, 0.5, 1.3, 2.1]) for (const z of [z0 + 0.5, z0 + 1.35]) {
    k.lathe("plastic#d9d7cf", [[0.034, 0.012], [0.04, 0], [0.052, 0], [0.052, 0.006], [0.04, 0.012]], x, 2.394, z, { sides: 24 });
    k.cyl("mood120#fff2df", 0.034, 0.003, x, 2.3965, z, { sides: 20 });
  }
  for (const s of [-1, 1]) wideExit(k, s * 1.28, door, 2.32);
  (opts.middle ?? (() => {
    k.at(0, 0, z0 + 2.21, Math.PI, () => galleyWall(k, 6, 4));
    for (const s of [-1, 1]) k.box("laminate#cfcdc6", 0.03, 2.4, 1.0, s * 1.03, 0, z0 + 2.36, { bevel: 0.003 });
    k.box("laminate#cfcdc6", 2.06, 0.32, 0.66, 0, 2.08, z0 + 2.53, { bevel: 0.003 });
  }))();
  if (opts.blind) {
    const z = opts.blind === "front" ? z0 : z1;
    partition(k, -2.95, 2.95, z, { h: 2.44, hull: WIDE, thick: 0.05 });
  }
}

export const windowSeat = (side: number, y: number, z: number, off: number) => onSide(WIDE, side, y, z, off);
