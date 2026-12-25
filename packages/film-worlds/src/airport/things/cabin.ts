import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Kit, type Mat, polygon, roundRect, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { pictogram, text } from "../signs";
import { cushion } from "./seat";

/** Cabin of a 737-800 in aircraft coordinates with the floor at y = 0: nose towards -z, starboard +x, walls 3.54 apart. */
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

/** Half width of the lining from floor to ceiling. */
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

const PANEL = "laminate#e4e2dc";
const GREY = "laminate#b9bcbd";

function grid(k: Kit, mat: Mat, rows: readonly (readonly V3[])[], flip: boolean) {
  const n = rows[0]!.length;
  const uv: number[] = [];
  for (const [j, r] of rows.entries()) {
    let run = 0;
    for (const [i, p] of r.entries()) {
      if (i) run += Math.hypot(p[0] - r[i - 1]![0], p[1] - r[i - 1]![1], p[2] - r[i - 1]![2]);
      const o = rows[0]![i]!;
      uv.push(run, j ? Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2]) : 0);
    }
  }
  const index: number[] = [];
  for (let j = 0; j + 1 < rows.length; j++)
    for (let i = 0; i + 1 < n; i++) {
      const p = j * n + i;
      const quad = [p, p + 1, p + n, p + 1, p + n + 1, p + n];
      index.push(...(flip ? quad.reverse() : quad));
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(rows.flatMap((r) => r.flatMap((p) => [...p])), 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo(mat, g);
}

/** Pushes a cross-section line [half width, height] along the cabin; going up the wall and over the ceiling faces the room. */
export function loft(k: Kit, mat: Mat, line: readonly (readonly [number, number])[], z0: number, z1: number, side: number, cells = 0.5) {
  const n = Math.max(1, Math.round((z1 - z0) / cells));
  grid(k, mat, line.map(([x, y]) => Array.from({ length: n + 1 }, (_, i) => [side * x, y, z0 + ((z1 - z0) * i) / n] as const)), side < 0);
}

const smoothLine = (points: readonly (readonly [number, number])[], n: number) =>
  new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, "centripetal").getPoints(n).map((p) => [p.x, p.y] as const);

/** Window outline as a superellipse of half width a and half height b. */
const oval = (angle: number, a: number, b: number) => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const r = (Math.abs(c / a) ** 3 + Math.abs(s / b) ** 3) ** (-1 / 3);
  return [c * r, s * r] as const;
};

/** Turns a flat drawing (x right, y up, front +z) to lie on the side wall at height y, facing the room. */
const onSide = (side: number, y: number, z: number, off = 0) => {
  const lean = Math.atan2(wallX(y + 0.08) - wallX(y - 0.08), 0.16);
  return new THREE.Matrix4().makeRotationZ(-side * lean).multiply(new THREE.Matrix4().makeRotationY((-side * Math.PI) / 2)).setPosition(side * (wallX(y) - off), y, z);
};

/** One bay of side wall, 0.508 long, with a window hole and its deep reveal. `shade` is how far the blind is down, 0 to 1. */
function windowBay(k: Kit, side: number, z: number, shade: number) {
  const { pitch, y: cy } = CABIN.window;
  const [low, high] = [0.36, 1.6];
  const [a, b] = [0.112, 0.168];
  const corners = [[-1, low], [1, low], [1, high], [-1, high]].map(([s, y]) => Math.atan2(y! - cy, (s! * pitch) / 2));
  const angles = [...Array.from({ length: 60 }, (_, i) => (i / 60) * Math.PI * 2 - Math.PI + 0.013), ...corners].sort((p, q) => p - q);
  angles.push(angles[0]! + Math.PI * 2);
  const edge = (t: number) => {
    const [c, s] = [Math.cos(t), Math.sin(t)];
    const r = Math.min(pitch / 2 / Math.max(1e-9, Math.abs(c)), (s > 0 ? high - cy : cy - low) / Math.max(1e-9, Math.abs(s)));
    return [c * r, s * r] as const;
  };
  // Rings from the pane outwards: [size of the oval, metres behind the wall].
  const rings: [number, number][] = [[1, 0.085], [1.06, 0.06], [1.15, 0.032], [1.25, 0.011], [1.33, 0], [1.38, -0.0045], [1.44, -0.003], [1.5, 0]];
  const point = (dz: number, dy: number, depth: number): V3 => [side * (wallX(cy + dy) + depth), cy + dy, z + dz];
  const rows = rings.map(([s, depth]) => angles.map((t) => point(...oval(t, a * s, b * s), depth)));
  for (const f of [0.2, 0.45, 0.72, 1])
    rows.push(angles.map((t) => {
      const [p, q] = [oval(t, a * 1.5, b * 1.5), edge(t)];
      return point(p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, 0);
    }));
  grid(k, PANEL, rows, side > 0);
  loft(k, PANEL, [0.16, 0.22, 0.29, 0.36].map((y) => [wallX(y), y] as const), z - pitch / 2, z + pitch / 2, side);
  const pane = (mat: Mat, s: number, depth: number, cut = -9) => {
    const shape = new THREE.Shape();
    for (let i = 0; i <= 64; i++) {
      const [u, v] = oval((i / 64) * Math.PI * 2, a * s, b * s);
      if (i) shape.lineTo(u, Math.max(v, cut));
      else shape.moveTo(u, Math.max(v, cut));
    }
    k.extrude(mat, shape, 0.004, { bevel: 0.0008, matrix: onSide(side, cy, z, -depth) });
  };
  pane("glass#e2ecee", 1.02, 0.088);
  if (shade > 0.02) {
    const cut = b - 2 * b * Math.min(1, shade);
    pane("plastic#d5d3cb", 1.03, 0.066, cut);
    if (shade < 0.98) k.box("plastic#c4c2ba", 0.012, 0.014, 0.12, side * (wallX(cy + cut) + 0.058), cy + cut - 0.002, z, { bevel: 0.004 });
  }
}

const noBags = () =>
  drawnKey("bin_sign", { w: 0.055, h: 0.055, pxPerM: 4000, draw: (c, w, h) => {
    c.fillStyle = "#f3f2ee";
    c.fillRect(0, 0, w, h);
    pictogram.bag!(c, w / 2, h * 0.54, h * 0.62, "#22262a");
    pictogram.no!(c, w / 2, h / 2, h * 0.86, "");
  } });

/** All row numbers of one side on one sheet, so that 54 plates share two textures. */
const rowSheet = (side: number) =>
  drawnKey(`rows_${side < 0 ? "abc" : "def"}`, { w: 0.13, h: 0.03 * 32, pxPerM: 1900, draw: (c, w, h) => {
    c.fillStyle = "#dedcd5";
    c.fillRect(0, 0, w, h);
    for (let n = 0; n < 32; n++) {
      const y = (h * (n + 0.54)) / 32;
      text(c, String(n + 1), w * 0.08, y, (h / 32) * 0.86, { colour: "#1b2329", weight: 700 });
      text(c, side < 0 ? "C B A" : "D E F", w * 0.5, y, (h / 32) * 0.62, { colour: "#3a444c", weight: 500 });
    }
  } });

function rowPlate(k: Kit, side: number, n: number, matrix: THREE.Matrix4) {
  const g = new THREE.PlaneGeometry(0.13, 0.03);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < 4; i++) uv.setY(i, 1 - (n - uv.getY(i)) / 32);
  k.geo(rowSheet(side), g, matrix, true);
}

/** Closed bin fronts of the curved kind, their latches, the rail with lamps and air outlets below, the ceiling cove above. */
function bins(k: Kit, z0: number, z1: number) {
  const front = smoothLine([[1.14, 1.602], [1.05, 1.625], [0.965, 1.72], [0.905, 1.85], [0.885, 1.97], [0.915, 2.055]], 18);
  const n = Math.round((z1 - z0) / 1.016);
  const l = (z1 - z0) / n;
  const leanAt = (i: number) => Math.atan2(front[i + 1]![0] - front[i - 1]![0], front[i + 1]![1] - front[i - 1]![1]);
  const onFront = (side: number, i: number, z: number) =>
    new THREE.Matrix4().makeRotationZ(-side * leanAt(i)).multiply(new THREE.Matrix4().makeRotationY((-side * Math.PI) / 2)).setPosition(side * front[i]![0], front[i]![1], z);
  for (const side of [-1, 1]) {
    // Dark hollow behind the gaps between bins; the rail from the wall to the bin.
    loft(k, "rubber#2a2c2e", front.map(([x, y]) => [x + 0.018, y + 0.004] as const), z0, z1, side, 4);
    loft(k, PANEL, [[1.545, 1.575], [1.5, 1.566], [1.4, 1.578], [1.18, 1.59], [1.14, 1.594]], z0, z1, side, 0.508);
    loft(k, "rubber#2a2c2e", [[1.61, 1.625], [1.545, 1.61]], z0, z1, side, 4);
    // Light down the side wall from behind the rail, light over the ceiling from behind the bins.
    k.box("mood34#fff1de", 0.03, 0.006, z1 - z0 - 0.1, side * 1.572, 1.6, (z0 + z1) / 2, { bevel: 0, rz: side * 0.9 });
    k.box("alu#d5d6d4", 0.012, 0.045, z1 - z0, side * 0.905, 2.062, (z0 + z1) / 2, { bevel: 0.003 });
    k.box("mood34#fff4e6", 0.03, 0.006, z1 - z0 - 0.1, side * 0.945, 2.075, (z0 + z1) / 2, { bevel: 0, rz: side * -0.5 });
    for (let i = 0; i < n; i++) {
      const [a, b] = [z0 + i * l + 0.004, z0 + (i + 1) * l - 0.004];
      const mid = (a + b) / 2;
      loft(k, PANEL, front, a, b, side, 0.17);
      for (const e of [a, b]) k.pipe(PANEL, front.map(([x, y]) => [side * (x + 0.0035), y + 0.001, e] as const), 0.0035, { bend: 0.01, sides: 6 });
      // Latch: an oval cup with a paddle.
      k.with(onFront(side, 8, mid), () => {
        k.geo(GREY, new THREE.SphereGeometry(1, 28, 14).scale(0.1, 0.034, 0.004));
        k.geo("plastic#8f9294", new THREE.SphereGeometry(1, 24, 12).scale(0.05, 0.022, 0.0055), new THREE.Matrix4().setPosition(0.024, -0.004, 0));
        k.box("plastic#d9d9d4", 0.055, 0.03, 0.012, -0.045, -0.012, 0.003, { bevel: 0.005 });
        if (i % 2 === 0) k.print(noBags(), 0.055, 0.055, 0.22, 0, 0.004);
      });
    }
    for (let r = 1; r <= CABIN.rows; r++) {
      const z = CABIN.row1 + (r - 1) * CABIN.pitch - 0.2;
      if (z < z1 - 0.1) rowPlate(k, side, r, onFront(side, 3, z).multiply(new THREE.Matrix4().setPosition(0, 0, 0.004)));
    }
  }
  // Ceiling between the coves, with its centre channel.
  const arch = smoothLine([[0.985, 2.09], [0.9, 2.135], [0.7, 2.185], [0.4, 2.218], [0.035, 2.232]], 12);
  for (const side of [-1, 1]) for (let z = z0; z < z1 - 0.01; z += l * 2) loft(k, PANEL, arch, z + 0.0025, Math.min(z1, z + l * 2) - 0.0025, side);
  k.box(GREY, 0.075, 0.012, z1 - z0, 0, 2.228, (z0 + z1) / 2, { bevel: 0.003 });
  k.box("rubber#3f4346", 0.004, 0.012, z1 - z0, 0, 2.226, (z0 + z1) / 2, { bevel: 0 });
  k.box("rubber#2a2c2e", 2.1, 0.01, z1 - z0, 0, 2.245, (z0 + z1) / 2, { bevel: 0 });
}

const beltSign = () =>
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

/** Reading lamps, air outlets, call buttons and belt sign over one triple, seen from below. `lit` has a bit per lamp. */
function serviceUnit(k: Kit, side: number, z: number, lit: number) {
  k.with(new THREE.Matrix4().makeRotationZ(side * -0.05).setPosition(side * 1.31, 1.575, z), () => {
    k.box("plastic#cfcdc5", 0.24, 0.012, 0.44, 0, 0, 0, { bevel: 0.004 });
    k.box("plastic#bfbeb8", 0.2, 0.004, 0.13, 0, -0.003, -0.13, { bevel: 0.0015 });
    for (const [i, x] of [-0.065, 0, 0.065].entries()) {
      k.cyl("plastic#26282a", 0.021, 0.008, x, -0.006, 0.12, { sides: 24 });
      k.geo("plastic#d5d4cd", new THREE.SphereGeometry(0.016, 18, 10), new THREE.Matrix4().setPosition(x, -0.006, 0.12));
      k.cyl("rubber#0c0d0e", 0.007, 0.002, x, -0.0232, 0.12, { sides: 14, bevel: 0 });
      k.cyl("plastic#d5d4cd", 0.022, 0.006, x, -0.005, 0.03, { sides: 24 });
      k.cyl((lit >> i) & 1 ? "glow46#fff0da" : "plastic#8d9294", 0.015, 0.002, x, -0.0065, 0.03, { sides: 20, bevel: 0 });
      k.box("plastic#e6e4dc", 0.018, 0.004, 0.018, x, -0.005, -0.03, { bevel: 0.002 });
    }
    k.box("plastic#5d87a8", 0.026, 0.005, 0.018, 0, -0.0055, -0.055, { bevel: 0.002 });
    k.print(beltSign(), 0.15, 0.05, 0, -0.0042, -0.13, { rx: Math.PI / 2 });
    for (let i = 0; i < 30; i++) k.cyl("rubber#26282a", 0.002, 0.001, -0.05 + (i % 10) * 0.011, -0.0008, 0.185 + Math.floor(i / 10) * 0.011, { sides: 6, bevel: 0 });
  });
}

const exitSign = () =>
  drawnKey("cabin_exit", { w: 0.3, h: 0.1, lit: 1.6, pxPerM: 1800, draw: (c, w, h) => {
    c.fillStyle = "#e9e6dc";
    c.fillRect(0, 0, w, h);
    text(c, "EXIT", w / 2, h * 0.55, h * 0.72, { align: "center", colour: "#b3221c", weight: 800 });
  } });

/** The long room without its seats: walls, windows, bins, ceiling, floor. */
export function mainCabin(k: Kit) {
  const { entry, aft, window: w } = CABIN;
  const random = mulberry32(8);
  const bays = Math.floor((aft - w.first + w.pitch / 2) / w.pitch);
  const z0 = w.first - w.pitch / 2;
  const end = z0 + bays * w.pitch;
  const plain = WALL.slice(0, 7);
  for (const side of [-1, 1]) {
    for (let i = 0; i < bays; i++) {
      const z = w.first + i * w.pitch;
      const roll = random();
      windowBay(k, side, z, roll < 0.58 ? 0.04 : roll < 0.75 ? 0.25 + random() * 0.4 : roll < 0.84 ? 1 : 0.1);
      // Shadow gap at every second window.
      if (i % 2 === 0) k.pipe("rubber#7f7d77", [0.02, 0.2, 0.4, 0.7, 1, 1.3, 1.58].map((y) => [side * (wallX(y) + 0.0015), y, z - w.pitch / 2] as const), 0.0022, { bend: 0.1, sides: 6 });
    }
    // Return-air grille along the floor.
    const mid = (z0 + end) / 2;
    loft(k, "rubber#1f2122", [[1.7, 0.01], [1.72, 0.165]], z0, end, side, 2);
    for (let j = 0; j < 9; j++) k.box("alu#a9adaf", 0.008, 0.007, bays * w.pitch, side * (wallX(0.02 + j * 0.0165) + 0.002), 0.018 + j * 0.0165, mid, { bevel: 0.002, rz: side * 0.5 });
    loft(k, PANEL, plain, entry, z0, side);
    if (end < aft) loft(k, PANEL, plain, end, aft, side);
  }
  bins(k, entry, aft);
  for (const z of [entry - 0.02, aft + 0.02]) k.box(PANEL, 2.5, 0.2, 0.035, 0, 2.08, z, { bevel: 0 });
  for (let i = 0; i < CABIN.rows; i++) for (const side of [-1, 1]) serviceUnit(k, side, CABIN.row1 + i * CABIN.pitch - 0.5, [0, 0, 1, 0, 4, 0, 0, 2][(i * 3 + (side > 0 ? 5 : 0)) % 8]!);
  // Carpet, glow strips along the aisle, covers over the seat tracks.
  k.floor("carpet#39424f", -1.7, entry, 1.7, aft, 0);
  for (const side of [-1, 1]) {
    k.box("plastic#c3cfa4", 0.022, 0.0025, aft - entry, side * 0.236, 0, (entry + aft) / 2, { bevel: 0.0008 });
    k.box("rubber#2b2f33", 0.045, 0.002, aft - entry, side * 0.236, -0.0002, (entry + aft) / 2, { bevel: 0 });
    for (const x of [0.575, 1.455]) k.box("rubber#59616a", 0.036, 0.004, aft - entry, side * x, 0, (entry + aft) / 2, { bevel: 0.0015 });
  }
  for (const z of [9.2, 16.6, 24]) {
    k.box("plastic#dedcd4", 0.32, 0.12, 0.05, 0, 2.105, z, { bevel: 0.012 });
    for (const s of [-1, 1]) k.print(exitSign(), 0.3, 0.1, 0, 2.165, z + s * 0.0256, { ry: s > 0 ? 0 : Math.PI });
  }
  for (const z of [11.6, 20.5]) {
    k.cyl("plastic#d5d3cb", 0.055, 0.022, 0.32, 2.2, z, { sides: 28 });
    k.cyl("plastic#d5d3cb", 0.045, 0.014, -0.3, 2.206, z + 1.4, { sides: 24 });
  }
}

/** Partition across part of the cabin, cut to the curve of the wall. */
export function partition(k: Kit, x0: number, x1: number, z: number, opts: { h?: number; mat?: Mat; thick?: number } = {}) {
  const h = opts.h ?? 2.108;
  const clip = (x: number, y: number) => Math.sign(x) * Math.min(Math.abs(x), wallX(y) + 0.02);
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

/** Frame of the flight-deck door with its keypad, seen from the cabin (+z). */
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

/** The reinforced leaf, 45 mm thick with bolts on the flight-deck side (-z); its hinge line is x = +w/2. */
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
  // Bolts and lock case towards the flight deck.
  k.box("paint#3f4447", 0.11, 0.2, 0.035, -w / 2 + 0.07, 1.14, -0.038, { bevel: 0.006 });
  for (const y of [1.18, 1.3]) k.cyl("steel", 0.012, 0.09, -w / 2 + 0.02, y, -0.044, { axis: "x", sides: 16 });
  for (const y of [0.25, 0.95, 1.65]) k.cyl("steel", 0.01, 0.1, w / 2 + 0.002, y, 0.02, { sides: 12 });
}

/** Passenger or service door in the side wall, closed and armed; `z` is its centre. */
export function cabinDoor(k: Kit, side: number, z: number) {
  const [w, h] = [0.86, 1.83];
  const at = (y: number, off = 0) => side * (wallX(y) - off);
  const ys = [0.02, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.7, h];
  loft(k, "rubber#26282a", ys.map((y) => [wallX(y) - 0.004, y] as const), z - w / 2 - 0.012, z + w / 2 + 0.012, side);
  loft(k, "laminate#d3d2cb", ys.map((y) => [wallX(y) - 0.02, y + 0.004] as const), z - w / 2, z + w / 2, side);
  // Slide pack at the foot, red girt bar, window, lever, assist handles.
  k.geo("laminate#c2c3bf", cushion(0.17, 0.46, w - 0.06, 0.05, [6, 10, 12], () => {}), new THREE.Matrix4().setPosition(at(0.3, 0.09), 0.29, z));
  k.box("paint#b3221c", 0.03, 0.03, w - 0.02, at(0.02, 0.1), 0.004, z, { bevel: 0.006 });
  k.with(onSide(side, 1.36, z, 0.024), () => {
    const s = roundRect(0.27, 0.34, 0.1);
    s.holes.push(roundRect(0.17, 0.24, 0.07));
    k.extrude("plastic#c9c8c1", s, 0.02, { bevel: 0.006 });
    k.extrude("gloss#5f7282", roundRect(0.18, 0.25, 0.07), 0.004, { bevel: 0 });
  });
  k.with(onSide(side, 0.92, z, 0.03), () => {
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
  k.with(onSide(side, 1.9, z, 0.045), () => {
    k.box("plastic#dedcd4", 0.33, 0.12, 0.05, 0, -0.06, 0, { bevel: 0.012 });
    k.print(exitSign(), 0.3, 0.1, 0, 0, 0.0256);
  });
}

/** Vestibule walls, ceiling and hard floor between two stations, with a door each side at every centre in `doors`. */
export function vestibule(k: Kit, z0: number, z1: number, doors: readonly number[]) {
  const cuts = [z0, ...doors.flatMap((d) => [d - 0.43, d + 0.43]), z1];
  for (const side of [-1, 1]) {
    for (let i = 0; i + 1 < cuts.length; i += 2) if (cuts[i + 1]! - cuts[i]! > 0.01) loft(k, PANEL, WALL.slice(0, 7), cuts[i]!, cuts[i + 1]!, side);
    for (const d of doors) cabinDoor(k, side, d);
    loft(k, PANEL, WALL.slice(6), z0, z1, side);
    // The skin outside, which shuts out the sky wherever two panels only touch.
    loft(k, "rubber#191a1c", WALL.map(([x, y]) => [x + 0.07, y + 0.03] as const), z0 - 0.4, z1, side);
  }
  k.box(PANEL, 2.5, 0.012, z1 - z0, 0, 2.1, (z0 + z1) / 2, { bevel: 0 });
  k.floor("mat#565b60", -1.7, z0, 1.7, z1, 0);
  for (const x of [-0.7, 0, 0.7]) {
    k.lathe("plastic#d9d7cf", [[0.034, 0.012], [0.04, 0], [0.052, 0], [0.052, 0.006], [0.04, 0.012]], x, 2.094, (z0 + z1) / 2, { sides: 24 });
    k.cyl("mood155#fff2df", 0.034, 0.003, x, 2.0965, (z0 + z1) / 2, { sides: 20 });
  }
}

/** Curtain gathered to one side of an opening. */
export function curtain(k: Kit, x: number, z: number, width: number) {
  const folds = 7;
  const rows: V3[][] = [];
  for (let j = 0; j <= 10; j++) {
    const y = 0.22 + (j / 10) * 1.72;
    const pinch = 1 - 0.35 * Math.exp(-(((y - 0.95) / 0.16) ** 2));
    rows.push(Array.from({ length: folds * 8 + 1 }, (_, i) => {
      const u = i / (folds * 8);
      return [x + (u - 0.5) * width * pinch, y, z + Math.sin(u * folds * Math.PI * 2) * 0.026 * (0.7 + 0.3 * Math.sin(j + i))] as const;
    }));
  }
  grid(k, "fabric#2b4664", rows, false);
  grid(k, "fabric#2b4664", rows.map((r) => r.map(([a, b, c]) => [a, b, c - 0.002] as const)), true);
  k.strap("fabric#1d3148", [[x - width * 0.34, 0.95, z + 0.034], [x, 0.94, z + 0.045], [x + width * 0.34, 0.95, z + 0.034]], 0.05, [0, 0, 1]);
}
