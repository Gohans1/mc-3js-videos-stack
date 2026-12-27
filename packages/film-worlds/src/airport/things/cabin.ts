import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Kit, type Mat, polygon, roundRect, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { pictogram, text } from "../signs";
import { cushion, bench } from "./seat";
import { grid, type Hull, loft, onSide, PANEL, smoothLine, windowBay } from "./shell";

export const CABIN = {
  front: 3.62,
  entry: 5.95,
  row1: 7.05,
  rows: 27,
  pitch: 0.79,
  aft: 28.6,
  back: 31.4,
  window: { first: 6.55, pitch: 0.508, y: 0.98 },
} as const;

const WALL: readonly (readonly [number, number])[] = [[1.655, 0], [1.7, 0.12], [1.755, 0.4], [1.772, 0.7], [1.755, 1.02], [1.69, 1.35], [1.6, 1.6], [1.5, 1.78], [1.32, 2], [1.2, 2.12]];
export const wallX = (y: number) => {
  const i = Math.min(WALL.length - 1, Math.max(1, WALL.findIndex((p) => p[1] >= y)));
  const [p, a, b, q] = [WALL[Math.max(0, i - 2)]!, WALL[i - 1]!, WALL[i]!, WALL[Math.min(WALL.length - 1, i + 1)]!];
  const h = b[1] - a[1];
  const t = Math.min(1, (y - a[1]) / h);
  const slope = (r: readonly [number, number], s: readonly [number, number]) => (s[1] === r[1] ? 0 : (s[0] - r[0]) / (s[1] - r[1]));
  const [ma, mb] = [slope(p, b) * h, slope(a, q) * h];
  return a[0] * (2 * t ** 3 - 3 * t * t + 1) + ma * (t ** 3 - 2 * t * t + t) + b[0] * (3 * t * t - 2 * t ** 3) + mb * (t ** 3 - t * t);
};

export const NARROW: Hull = { x: wallX, window: { ...CABIN.window, low: 0.36, high: 1.6, half: [0.112, 0.168] } };

export const READERS = [[5, 3], [8, 0], [11, 2], [14, 5], [17, 0], [22, 4]] as const;
const PSU = { x: 1.31, y: 1.575, ahead: 0.5, lens: 0.065 } as const;
export const readingLamp = (row: number, seat: number): V3 => [(seat < 3 ? -1 : 1) * PSU.x + ((seat % 3) - 1) * PSU.lens, PSU.y - 0.015, CABIN.row1 + (row - 1) * CABIN.pitch - PSU.ahead + 0.03];

const GREY = "laminate#b9bcbd";

const noBags = () =>
  drawnKey("bin_sign", { w: 0.055, h: 0.055, pxPerM: 4000, draw: (c, w, h) => {
    c.fillStyle = "#f3f2ee";
    c.fillRect(0, 0, w, h);
    pictogram.bag!(c, w / 2, h * 0.54, h * 0.62, "#22262a");
    pictogram.no!(c, w / 2, h / 2, h * 0.86, "");
  } });

const rowSheet = (letters: string) =>
  drawnKey(`rows_${letters.replaceAll(" ", "").toLowerCase()}`, { w: 0.13, h: 0.03 * 48, pxPerM: 1900, draw: (c, w, h) => {
    c.fillStyle = "#dedcd5";
    c.fillRect(0, 0, w, h);
    for (let n = 0; n < 48; n++) {
      const y = (h * (n + 0.54)) / 48;
      text(c, String(n + 1), w * 0.08, y, (h / 48) * 0.86, { colour: "#1b2329", weight: 700 });
      text(c, letters, w * 0.5, y, (h / 48) * 0.62, { colour: "#3a444c", weight: 500 });
    }
  } });

export function rowPlate(k: Kit, letters: string, n: number, matrix: THREE.Matrix4) {
  const g = new THREE.PlaneGeometry(0.13, 0.03);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < 4; i++) uv.setY(i, 1 - (n - uv.getY(i)) / 48);
  k.geo(rowSheet(letters), g, matrix, true);
}

function bins(k: Kit, z0: number, z1: number, rows: readonly CabinRow[]) {
  const front = smoothLine([[1.14, 1.602], [1.05, 1.625], [0.965, 1.72], [0.905, 1.85], [0.885, 1.97], [0.915, 2.055]], 18);
  const n = Math.round((z1 - z0) / 1.016);
  const l = (z1 - z0) / n;
  const leanAt = (i: number) => Math.atan2(front[i + 1]![0] - front[i - 1]![0], front[i + 1]![1] - front[i - 1]![1]);
  const onFront = (side: number, i: number, z: number) =>
    new THREE.Matrix4().makeRotationZ(-side * leanAt(i)).multiply(new THREE.Matrix4().makeRotationY((-side * Math.PI) / 2)).setPosition(side * front[i]![0], front[i]![1], z);
  for (const side of [-1, 1]) {
    loft(k, "rubber#2a2c2e", front.map(([x, y]) => [x + 0.018, y + 0.004] as const), z0, z1, side, 4);
    loft(k, PANEL, [[1.545, 1.575], [1.5, 1.566], [1.4, 1.578], [1.18, 1.59], [1.14, 1.594]], z0, z1, side, 0.508);
    loft(k, "laminate#d8d6cf", [[1.625, 1.585], [1.612, 1.675], [1.54, 1.675], [1.54, 1.574]], z0, z1, side, 4);
    loft(k, "rubber#2a2c2e", [[1.545, 1.67], [1.54, 1.8], [1.165, 2.01]], z0, z1, side, 4);
    k.box("mood18#fff1de", 0.055, 0.006, z1 - z0 - 0.1, side * 1.576, 1.662, (z0 + z1) / 2, { bevel: 0 });
    k.box("alu#d5d6d4", 0.012, 0.03, z1 - z0, side * 0.905, 2.045, (z0 + z1) / 2, { bevel: 0.003 });
    k.box("mood18#fff4e6", 0.08, 0.006, z1 - z0 - 0.1, side * 1.09, 2.03, (z0 + z1) / 2, { bevel: 0, rz: side * 0.3 });
    for (let i = 0; i < n; i++) {
      const [a, b] = [z0 + i * l + 0.004, z0 + (i + 1) * l - 0.004];
      const mid = (a + b) / 2;
      loft(k, PANEL, front, a, b, side, 0.17);
      for (const e of [a, b]) k.pipe(PANEL, front.map(([x, y]) => [side * (x + 0.0035), y + 0.001, e] as const), 0.0035, { bend: 0.01, sides: 6 });
      k.with(onFront(side, 8, mid), () => {
        k.geo(GREY, new THREE.SphereGeometry(1, 28, 14).scale(0.1, 0.034, 0.004));
        k.geo("plastic#8f9294", new THREE.SphereGeometry(1, 24, 12).scale(0.05, 0.022, 0.0055), new THREE.Matrix4().setPosition(0.024, -0.004, 0));
        k.box("plastic#d9d9d4", 0.055, 0.03, 0.012, -0.045, -0.012, 0.003, { bevel: 0.005 });
        if (i % 2 === 0) k.print(noBags(), 0.055, 0.055, 0.22, 0, 0.004);
      });
    }
    for (const { n, z, seats } of rows) {
      const letters = seats === 2 ? (side < 0 ? "B A" : "E F") : side < 0 ? "C B A" : "D E F";
      rowPlate(k, letters, n, onFront(side, 3, z - 0.2).multiply(new THREE.Matrix4().setPosition(0, 0, 0.004)));
    }
  }
  const arch = smoothLine([[1.17, 2.0], [1.16, 2.08], [1.06, 2.095], [0.97, 2.108], [0.9, 2.135], [0.7, 2.185], [0.4, 2.218], [0.035, 2.232]], 24);
  for (const side of [-1, 1]) for (let z = z0; z < z1 - 0.01; z += l * 2) loft(k, PANEL, arch, z + 0.0025, Math.min(z1, z + l * 2) - 0.0025, side);
  k.box(GREY, 0.075, 0.012, z1 - z0, 0, 2.228, (z0 + z1) / 2, { bevel: 0.003 });
  k.box("rubber#3f4346", 0.004, 0.012, z1 - z0, 0, 2.226, (z0 + z1) / 2, { bevel: 0 });
  k.box("rubber#2a2c2e", 2.1, 0.01, z1 - z0, 0, 2.245, (z0 + z1) / 2, { bevel: 0 });
}

export const beltSign = () =>
  drawnKey("belt_sign", { w: 0.15, h: 0.05, lit: 1.3, pxPerM: 3000, draw: (c, w, h) => {
    c.fillStyle = "#33373a";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#ffb43c";
    c.lineWidth = h * 0.08;
    c.strokeRect(w * 0.1, h * 0.3, w * 0.13, h * 0.4);
    c.beginPath();
    c.moveTo(w * 0.02, h * 0.5);
    c.lineTo(w * 0.1, h * 0.5);
    c.moveTo(w * 0.23, h * 0.5);
    c.lineTo(w * 0.34, h * 0.5);
    c.stroke();
    text(c, "FASTEN SEAT BELT", w * 0.4, h * 0.52, h * 0.24, { colour: "#ffb43c", max: w * 0.55 });
  } });

function serviceUnit(k: Kit, side: number, { n: row, z, seats }: CabinRow) {
  k.with(new THREE.Matrix4().makeRotationZ(side * -0.05).setPosition(side * PSU.x, PSU.y, z - PSU.ahead), () => {
    k.box("plastic#cfcdc5", 0.24, 0.012, 0.44, 0, 0, 0, { bevel: 0.004 });
    k.box("plastic#bfbeb8", 0.2, 0.004, 0.13, 0, -0.003, -0.13, { bevel: 0.0015 });
    for (const [i, x] of (seats === 2 ? [-PSU.lens / 2, PSU.lens / 2] : [-PSU.lens, 0, PSU.lens]).entries()) {
      k.cyl("plastic#26282a", 0.021, 0.008, x, -0.006, 0.12, { sides: 24 });
      k.geo("plastic#d5d4cd", new THREE.SphereGeometry(0.016, 18, 10), new THREE.Matrix4().setPosition(x, -0.006, 0.12));
      k.cyl("rubber#0c0d0e", 0.007, 0.002, x, -0.0232, 0.12, { sides: 14, bevel: 0 });
      k.cyl("plastic#d5d4cd", 0.022, 0.006, x, -0.005, 0.03, { sides: 24 });
      k.cyl(seats === 3 && READERS.some(([r, seat]) => r === row && seat === i + (side > 0 ? 3 : 0)) ? "glow46#fff0da" : "plastic#8d9294", 0.015, 0.002, x, -0.0065, 0.03, { sides: 20, bevel: 0 });
      k.box("plastic#e6e4dc", 0.018, 0.004, 0.018, x, -0.005, -0.03, { bevel: 0.002 });
    }
    k.box("plastic#5d87a8", 0.026, 0.005, 0.018, 0, -0.0055, -0.055, { bevel: 0.002 });
    k.print(beltSign(), 0.15, 0.05, 0, -0.0042, -0.13, { rx: Math.PI / 2 });
    for (let i = 0; i < 30; i++) k.cyl("rubber#26282a", 0.002, 0.001, -0.05 + (i % 10) * 0.011, -0.0008, 0.185 + Math.floor(i / 10) * 0.011, { sides: 6, bevel: 0 });
  });
}

export const cabinExit = () =>
  drawnKey("cabin_exit", { w: 0.3, h: 0.1, lit: 1.6, pxPerM: 1800, draw: (c, w, h) => {
    c.fillStyle = "#e9e6dc";
    c.fillRect(0, 0, w, h);
    text(c, "EXIT", w / 2, h * 0.55, h * 0.72, { align: "center", colour: "#b3221c", weight: 800 });
  } });

export interface CabinRow {
  n: number;
  /** Where the backrests of the row are hinged. */
  z: number;
  seats: 2 | 3;
}
export const ECONOMY_ROWS: readonly CabinRow[] = Array.from({ length: CABIN.rows }, (_, i) => ({ n: i + 1, z: CABIN.row1 + i * CABIN.pitch, seats: 3 }));

export function mainCabin(k: Kit, aft: number = CABIN.aft, rows: readonly CabinRow[] = ECONOMY_ROWS.filter(({ z }) => z + CABIN.pitch < aft)) {
  const { entry, window: w } = CABIN;
  const random = mulberry32(8);
  const bays = Math.floor((aft - w.first + w.pitch / 2) / w.pitch);
  const z0 = w.first - w.pitch / 2;
  const end = z0 + bays * w.pitch;
  const plain = WALL.slice(0, 7);
  for (const side of [-1, 1]) {
    for (let i = 0; i < bays; i++) {
      const z = w.first + i * w.pitch;
      const roll = random();
      windowBay(k, NARROW, side, z, roll < 0.58 ? 0.04 : roll < 0.75 ? 0.25 + random() * 0.4 : roll < 0.84 ? 1 : 0.1);
      if (i % 2 === 0) k.pipe("rubber#7f7d77", [0.02, 0.2, 0.4, 0.7, 1, 1.3, 1.58].map((y) => [side * (wallX(y) + 0.0015), y, z - w.pitch / 2] as const), 0.0022, { bend: 0.1, sides: 6 });
    }
    const mid = (z0 + end) / 2;
    loft(k, "rubber#1f2122", [[1.7, 0.01], [1.72, 0.165]], z0, end, side, 2);
    for (let j = 0; j < 9; j++) k.box("alu#a9adaf", 0.008, 0.007, bays * w.pitch, side * (wallX(0.02 + j * 0.0165) + 0.002), 0.018 + j * 0.0165, mid, { bevel: 0.002, rz: side * 0.5 });
    loft(k, PANEL, plain, entry, z0, side);
    if (end < aft) loft(k, PANEL, plain, end, aft, side);
  }
  bins(k, entry, aft, rows);
  for (const z of [entry - 0.02, aft + 0.02]) k.box(PANEL, 2.5, 0.2, 0.035, 0, 2.08, z, { bevel: 0 });
  for (const row of rows) for (const side of [-1, 1]) serviceUnit(k, side, row);
  k.floor("carpet#4c5869", -1.7, entry, 1.7, aft, 0);
  for (const side of [-1, 1]) {
    k.box("plastic#c3cfa4", 0.022, 0.0025, aft - entry, side * 0.236, 0, (entry + aft) / 2, { bevel: 0.0008 });
    k.box("rubber#2b2f33", 0.045, 0.002, aft - entry, side * 0.236, -0.0002, (entry + aft) / 2, { bevel: 0 });
    for (const x of [0.575, 1.455]) k.box("rubber#59616a", 0.036, 0.004, aft - entry, side * x, 0, (entry + aft) / 2, { bevel: 0.0015 });
  }
  for (const z of [9.2, 16.6, 24]) if (z < aft) {
    k.box("plastic#dedcd4", 0.32, 0.12, 0.05, 0, 2.105, z, { bevel: 0.012 });
    for (const s of [-1, 1]) k.print(cabinExit(), 0.3, 0.1, 0, 2.165, z + s * 0.0256, { ry: s > 0 ? 0 : Math.PI });
  }
  for (const z of [11.6, 20.5]) if (z < aft) {
    k.cyl("plastic#d5d3cb", 0.055, 0.022, 0.32, 2.2, z, { sides: 28 });
    k.cyl("plastic#d5d3cb", 0.045, 0.014, -0.3, 2.206, z + 1.4, { sides: 24 });
  }
}

export function shortCabin(k: Kit, rows: number) {
  const end = CABIN.row1 + rows * CABIN.pitch + 0.1;
  mainCabin(k, end);
  for (let r = 0; r < rows; r++) for (const s of [-1, 1]) k.at(s * 1.015, 0, CABIN.row1 + r * CABIN.pitch, 0, () => bench(k, r * 2 + (s > 0 ? 4 : 3)));
  return end;
}

export function partition(k: Kit, x0: number, x1: number, z: number, opts: { h?: number; mat?: Mat; thick?: number; hull?: Hull } = {}) {
  const h = opts.h ?? 2.108;
  const hull = opts.hull ?? NARROW;
  const clip = (x: number, y: number) => Math.sign(x) * Math.min(Math.abs(x), hull.x(y) + 0.02);
  const up = Array.from({ length: 15 }, (_, i) => (h * i) / 14);
  k.extrude(opts.mat ?? "laminate#cfcdc6", polygon([...up.map((y) => [clip(x1, y), y] as const), ...up.reverse().map((y) => [clip(x0, y), y] as const)]), opts.thick ?? 0.035, { bevel: 0.003, matrix: new THREE.Matrix4().setPosition(0, 0, z) });
}

const crewOnly = () =>
  drawnKey("crew_only", { w: 0.2, h: 0.05, pxPerM: 2600, draw: (c, w, h) => {
    c.fillStyle = "#b3221c";
    c.fillRect(0, 0, w, h);
    text(c, "CREW ONLY", w / 2, h * 0.54, h * 0.6, { align: "center" });
  } });

export const DECK_DOOR = { w: 0.56, h: 1.88 } as const;

export function flightDeckFrame(k: Kit) {
  const { w, h } = DECK_DOOR;
  for (const s of [-1, 1]) k.box("alu#aeb2b4", 0.035, h + 0.05, 0.07, s * (w / 2 + 0.022), 0, 0, { bevel: 0.006 });
  k.box("alu#aeb2b4", w + 0.08, 0.035, 0.07, 0, h + 0.018, 0, { bevel: 0.006 });
  k.at(-0.44, 1.22, 0.022, 0, () => {
    k.box("plastic#23262a", 0.075, 0.13, 0.018, 0, 0, 0, { bevel: 0.005 });
    for (let i = 0; i < 12; i++) k.box("plastic#c9cac6", 0.014, 0.014, 0.004, -0.02 + (i % 3) * 0.02, 0.018 + Math.floor(i / 3) * 0.02, 0.01, { bevel: 0.002 });
    for (const [x, c] of [[-0.02, "glow2#ff3a2a"], [0, "glow1.2#ffb43c"], [0.02, "glow1#3aff6a"]] as const) k.cyl(c, 0.003, 0.002, x, 0.113, 0.01, { axis: "z", sides: 10, bevel: 0 });
  });
}

export function flightDeckLeaf(k: Kit) {
  const { w, h } = DECK_DOOR;
  k.box("laminate#c6c7c4", w, h, 0.045, 0, 0.012, 0, { bevel: 0.004 });
  for (const f of [-1, 1]) {
    k.box("laminate#bcbebb", w - 0.08, 0.78, 0.006, 0, 0.98, f * 0.024, { bevel: 0.003 });
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) k.cyl("steel", 0.0055, 0.003, s * (w / 2 - 0.055), 1.01 + i * 0.144, f * 0.027, { axis: "z", sides: 12 });
    k.cyl("steel", 0.017, 0.008, 0, 1.56, f * 0.029, { axis: "z", sides: 24 });
    k.cyl("gloss#07080a", 0.009, 0.0095, 0, 1.56, f * 0.029, { axis: "z", sides: 18 });
    for (const y of [0.2, 0.56]) {
      k.box("laminate#bcbebb", w - 0.12, 0.3, 0.006, 0, y, f * 0.024, { bevel: 0.003 });
      for (let i = 0; i < 7; i++) k.box("rubber#55595b", w - 0.18, 0.006, 0.002, 0, y + 0.05 + i * 0.03, f * 0.0275, { bevel: 0 });
    }
    k.box("steel", w - 0.02, 0.14, 0.003, 0, 0.02, f * 0.024, { bevel: 0.001 });
    k.box("steel#a9adaf", 0.05, 0.15, 0.012, -w / 2 + 0.05, 0.93, f * 0.026, { bevel: 0.005 });
    k.pipe("steel", [[-w / 2 + 0.05, 1.03, f * 0.028], [-w / 2 + 0.05, 1.03, f * 0.066], [-w / 2 + 0.05, 0.93, f * 0.066]], 0.0085, { bend: 0.014 });
  }
  k.print(crewOnly(), 0.2, 0.05, 0, 1.68, 0.024);
  k.box("paint#3f4447", 0.11, 0.2, 0.035, -w / 2 + 0.07, 1.14, -0.038, { bevel: 0.006 });
  for (const y of [1.18, 1.3]) k.cyl("steel", 0.012, 0.09, -w / 2 + 0.02, y, -0.044, { axis: "x", sides: 16 });
  for (const y of [0.25, 0.95, 1.65]) k.cyl("steel", 0.01, 0.1, w / 2 + 0.002, y, 0.02, { sides: 12 });
}

export function cabinDoor(k: Kit, side: number, z: number, hull: Hull = NARROW, [w, h]: readonly [number, number] = [0.86, 1.83]) {
  const at = (y: number, off = 0) => side * (hull.x(y) - off);
  const ys = [0.02, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.7, h];
  loft(k, "rubber#26282a", ys.map((y) => [hull.x(y) - 0.004, y] as const), z - w / 2 - 0.012, z + w / 2 + 0.012, side);
  loft(k, "laminate#d3d2cb", ys.map((y) => [hull.x(y) - 0.02, y + 0.004] as const), z - w / 2, z + w / 2, side);
  k.geo("laminate#c2c3bf", cushion(0.17, 0.46, w - 0.06, 0.05, [6, 10, 12], () => {}), new THREE.Matrix4().setPosition(at(0.3, 0.09), 0.29, z));
  k.box("paint#b3221c", 0.03, 0.03, w - 0.02, at(0.02, 0.1), 0.004, z, { bevel: 0.006 });
  k.with(onSide(hull, side, 1.36, z, 0.024), () => {
    const s = roundRect(0.27, 0.34, 0.1);
    s.holes.push(roundRect(0.17, 0.24, 0.07));
    k.extrude("plastic#c9c8c1", s, 0.02, { bevel: 0.006 });
    k.extrude("gloss#5f7282", roundRect(0.18, 0.25, 0.07), 0.004, { bevel: 0 });
  });
  k.with(onSide(hull, side, 0.92, z, 0.03), () => {
    k.cyl("plastic#b3b6b7", 0.085, 0.02, 0, 0, 0, { axis: "z", sides: 40 });
    k.cyl("steel", 0.03, 0.045, 0, 0, 0.01, { axis: "z", sides: 24 });
    k.with(new THREE.Matrix4().makeRotationZ(0.55), () => {
      k.box("steel#b7babc", 0.3, 0.04, 0.016, 0.13, -0.02, 0.035, { bevel: 0.006 });
      k.cyl("paint#b3221c", 0.014, 0.09, 0.27, 0, 0.07, { axis: "z", sides: 16 });
    });
    k.print(drawnKey("door_arrow", { w: 0.3, h: 0.09, pxPerM: 1600, draw: (c, pw, ph) => {
      c.fillStyle = "#d3d2cb";
      c.fillRect(0, 0, pw, ph);
      c.fillStyle = "#b3221c";
      c.fillRect(pw * 0.24, ph * 0.36, pw * 0.72, ph * 0.28);
      c.beginPath();
      c.moveTo(0, ph / 2);
      c.lineTo(pw * 0.26, 0);
      c.lineTo(pw * 0.26, ph);
      c.fill();
      text(c, "OPEN", pw * 0.6, ph * 0.52, ph * 0.26, { align: "center" });
    } }), 0.3, 0.09, 0.02, 0.17, -0.004);
  });
  for (const s of [-1, 1]) {
    const e = z + s * (w / 2 + 0.06);
    k.pipe("steel", [[at(0.85, 0.004), 0.85, e], [at(0.88, 0.06), 0.88, e], [at(1.25, 0.06), 1.25, e], [at(1.28, 0.004), 1.28, e]], 0.011, { bend: 0.03 });
  }
  k.with(onSide(hull, side, h + 0.07, z, 0.045), () => {
    k.box("plastic#dedcd4", 0.33, 0.12, 0.05, 0, -0.06, 0, { bevel: 0.012 });
    k.print(cabinExit(), 0.3, 0.1, 0, 0, 0.0256);
  });
}

export function vestibule(k: Kit, z0: number, z1: number, doors: readonly number[]) {
  const cuts = [z0, ...doors.flatMap((d) => [d - 0.43, d + 0.43]), z1];
  for (const side of [-1, 1]) {
    for (let i = 0; i + 1 < cuts.length; i += 2) if (cuts[i + 1]! - cuts[i]! > 0.01) loft(k, PANEL, WALL.slice(0, 7), cuts[i]!, cuts[i + 1]!, side);
    for (const d of doors) cabinDoor(k, side, d);
    loft(k, PANEL, WALL.slice(6), z0, z1, side);
    loft(k, "rubber#191a1c", WALL.map(([x, y]) => [x + 0.07, y + 0.03] as const), z0 - 0.4, z1, side);
  }
  k.box(PANEL, 2.5, 0.012, z1 - z0, 0, 2.1, (z0 + z1) / 2, { bevel: 0 });
  k.floor("mat#565b60", -1.7, z0, 1.7, z1, 0);
  for (const x of [-0.7, 0, 0.7]) {
    k.lathe("plastic#d9d7cf", [[0.034, 0.012], [0.04, 0], [0.052, 0], [0.052, 0.006], [0.04, 0.012]], x, 2.094, (z0 + z1) / 2, { sides: 24 });
    k.cyl("mood155#fff2df", 0.034, 0.003, x, 2.0965, (z0 + z1) / 2, { sides: 20 });
  }
}

export function curtain(k: Kit, x: number, z: number, width: number, drawn = false) {
  const folds = drawn ? 15 : 7;
  const columns = folds * 8;
  // Front and back lie 6 mm apart along the cloth, not along z: a shift along z closes up on the steep sides of the folds and the baked light leaks through there.
  const side = (off: number) => Array.from({ length: 11 }, (_, j) => {
    const pinch = 1 - (drawn ? 0 : 0.35) * Math.exp(-((((j / 10) * 1.72 - 0.73) / 0.16) ** 2));
    const at = (i: number) => [x + (i / columns - 0.5) * width * pinch, z + Math.sin((i / columns) * folds * Math.PI * 2) * (0.02 + 0.008 * Math.sin((i / columns) * 23 + j * 0.35))] as const;
    return Array.from({ length: columns + 1 }, (_, i): V3 => {
      const [here, before, after] = [at(i), at(i - 0.1), at(i + 0.1)];
      const [dx, dz] = [after[0] - before[0], after[1] - before[1]];
      const l = Math.hypot(dx, dz);
      return [here[0] - (dz / l) * off, 0.22 + (j / 10) * 1.72, here[1] + (dx / l) * off];
    });
  });
  grid(k, "fabric#2b4664", side(0.003), false);
  grid(k, "fabric#2b4664", side(-0.003), true);
  if (!drawn) k.strap("fabric#1d3148", [[x - width * 0.34, 0.95, z + 0.034], [x, 0.94, z + 0.045], [x + width * 0.34, 0.95, z + 0.034]], 0.05, [0, 0, 1]);
}
