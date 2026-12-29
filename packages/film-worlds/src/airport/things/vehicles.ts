import * as THREE from "three";
import { DecalGeometry } from "three/addons/geometries/DecalGeometry.js";

import { airlineMark } from "../flights";
import { type Kit, roundRect, type V3 } from "../kit";
import { car, model, truckChassis } from "../models";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import type { Stage } from "../area";
import { wheel } from "./carts";
import { axle, beacon, driverSeat, lamps, side } from "./ramp";

const WHITE = "gloss#e4e6e4";
const DARK = "paint#2b2f33";
const YELLOW = "paint#dca413";
const GLASS = "glassDark#4d5b61";

function build(stage: Stage, name: string, base: THREE.Object3D | null, draw: (k: Kit) => void) {
  const group = new THREE.Group();
  if (base) group.add(base);
  group.add(stage.piece("", draw));
  stage.add(group, name);
  return group;
}

export async function cateringTruck(stage: Stage, sill = 2.69) {
  const [w, h, z0, z1] = [2.42, 2.25, -3.88, 1.75];
  const [l, mid] = [z1 - z0, (z0 + z1) / 2];
  return build(stage, "Catering truck", await truckChassis(), (k) => {
    const y = sill;
    k.box(DARK, 2.1, 0.14, l, 0, 1.0, mid, { bevel: 0.01 });
    for (const s of [-1, 1]) for (const d of [-1, 1]) {
      const rise = y - 0.16 - 1.14;
      const run = 3.6;
      k.box("paint#c2c6c6", 0.09, Math.hypot(rise, run), 0.16, s * 0.86 + d * 0.05, 1.14 + rise / 2 - Math.hypot(rise, run) / 2, mid, { rx: d * Math.atan2(run, rise), bevel: 0.01 });
    }
    k.box(DARK, w - 0.1, 0.16, l, 0, y - 0.16, mid, { bevel: 0.01 });
    for (const s of [-1, 1]) {
      k.box(WHITE, 0.05, h, l, s * (w / 2 - 0.025), y, mid, { bevel: 0.006 });
      for (let z = z0 + 0.4; z < z1; z += 0.72) k.box("alu#c4c8c9", 0.012, h - 0.24, 0.05, s * (w / 2 + 0.004), y + 0.12, z, { bevel: 0.004 });
      k.print(drawnKey("catering_mark", { w: 3.4, h: 1, pxPerM: 380, roughness: 0.35, draw: (c, pw, ph) => {
        c.fillStyle = "#e4e6e4";
        c.fillRect(0, 0, pw, ph);
        text(c, "Pantry & Sky", pw / 2, ph * 0.42, ph * 0.42, { align: "center", colour: "#7a2338", weight: 700, font: "Georgia, serif", max: pw * 0.94 });
        text(c, "In-flight catering", pw / 2, ph * 0.8, ph * 0.17, { align: "center", colour: "#454b4f", weight: 500 });
      } }), 3.4, 1, s * (w / 2 + 0.012), y + 1.2, mid - 0.3, { ry: (s * Math.PI) / 2 });
      k.box("gloss#8f1210", 0.24, 0.1, 0.03, s * 0.95, 0.86, z0 + 0.02, { bevel: 0.008 });
    }
    k.box("paint#d4d6d3", w, 0.06, l, 0, y + h, mid, { bevel: 0.015 });
    k.box("corrugated#c7cacb", w - 0.16, h - 0.1, 0.05, 0, y + 0.04, z0 + 0.04, { bevel: 0.004 });
    k.box(WHITE, w, 0.7, 0.05, 0, y + h - 0.7, z1, { bevel: 0.006 });
    k.box("paint#4a4f53", w - 0.1, h, 0.02, 0, y, z1 - 1.4, { bevel: 0 });
    for (let i = 0; i < 5; i++) k.box("alu#b9bdbf", 0.3, 1.03, 0.8, -0.86 + i * 0.42, y + 0.02, z1 - 0.85, { bevel: 0.01 });
    k.box("glow5#fff4e0", 1.6, 0.02, 0.12, 0, y + h - 0.04, z1 - 0.8, { bevel: 0 });
    k.box("tread", 1.9, 0.05, 2, 0, y - 0.05, z1 + 1, { bevel: 0.006 });
    k.box("rubber", 1.9, 0.14, 0.1, 0, y - 0.12, z1 + 2.02, { bevel: 0.03 });
    for (const s of [-1, 1]) {
      k.pipe(YELLOW, [[s * 0.93, y, z1 + 0.05], [s * 0.93, y + 1.1, z1 + 0.05], [s * 0.93, y + 1.1, z1 + 1.95], [s * 0.93, y, z1 + 1.95]], 0.02, { bend: 0.08 });
      k.pipe(YELLOW, [[s * 0.93, y + 0.55, z1 + 0.05], [s * 0.93, y + 0.55, z1 + 1.95]], 0.016);
      for (const z of [z0 + 0.5, z1 + 0.25]) {
        k.box(YELLOW, 0.14, 0.8, 0.14, s * 1.12, 0.12, z, { bevel: 0.01 });
        k.cyl("steel", 0.16, 0.05, s * 1.12, 0, z, { sides: 24 });
      }
    }
    beacon(k, -0.9, y + h + 0.06, z1 - 0.2);
  });
}

export function passengerStairs(k: Kit, sill = 2.69) {
  const rise = 0.185;
  const n = Math.round(sill / rise);
  const run = 0.27;
  const [w, top] = [1.5, 2.2];
  const foot = top - 1.3 - n * run;
  k.box(DARK, 1.5, 0.22, 5.6, 0, 0.5, -0.4, { bevel: 0.02 });
  axle(k, 1.5, 0.86, 0.36);
  axle(k, -2.2, 0.86, 0.36);
  for (let i = 1; i <= n; i++) {
    const z = foot + i * run;
    k.box("tread", w, 0.035, run + 0.02, 0, i * (sill / n) - 0.035, z, { bevel: 0.004 });
    k.box("print_hazard", w, 0.03, 0.004, 0, i * (sill / n) - 0.033, z - run / 2 - 0.012, { bevel: 0 });
    k.box("paint#c9ccca", w, sill / n, 0.012, 0, (i - 1) * (sill / n), z - run / 2 + 0.01, { bevel: 0 });
  }
  k.box("tread", w + 0.1, 0.05, 1.32, 0, sill - 0.05, top - 0.6, { bevel: 0.006 });
  k.box("rubber", w + 0.2, 0.16, 0.1, 0, sill - 0.14, top + 0.08, { bevel: 0.03 });
  const [z0, z1] = [foot + run, top - 1.25];
  const slope = Math.atan2(sill, z1 - z0);
  for (const s of [-1, 1]) {
    const x = s * (w / 2 + 0.05);
    k.box(WHITE, 0.06, 0.28, Math.hypot(sill, z1 - z0) * 0.91, x, sill * 0.545 - 0.2, z0 + (z1 - z0) * 0.545, { rx: -slope, bevel: 0.01 });
    side(k, WHITE, [[z0, 0.25], [z1, sill + 0.1], [top, sill + 0.1], [top, sill + 0.9], [z1, sill + 0.9], [z0, 1.05]], 0.03, x, 0.004);
    k.pipe("steel", [[x - s * 0.07, 0.95, z0 - 0.25], [x - s * 0.07, sill + 1.02, z1], [x - s * 0.07, sill + 1.02, top]], 0.022, { bend: 0.2 });
    k.box("glass#d6e8e4", 0.01, 0.9, 1.2, x, sill + 0.92, top - 0.62, { bevel: 0 });
    for (const z of [0.4, 1.8]) k.pipe(YELLOW, [[x, 0.6, z - 0.4], [x, sill - 0.05, z]], 0.045, { sides: 14 });
    k.print(drawnKey("stairs_mark", { w: 1.4, h: 0.3, draw: airlineMark("", "#e4e6e4", "#16304f"), roughness: 0.35 }), 1.4, 0.3, x + s * 0.017, sill * 0.62 + 0.62, (z0 + z1) / 2 + 0.35, { ry: (s * Math.PI) / 2 });
  }
  k.box(WHITE, 0.72, 0.9, 0.9, -1.2, 0.62, 1.7, { bevel: 0.05 });
  driverSeat(k, -1.2, 1.0, 1.0);
  k.box(GLASS, 0.62, 0.5, 0.012, -1.2, 1.5, 2.1, { rx: -0.12, bevel: 0 });
  for (const s of [-1, 1]) for (const z of [-2.6, 1.9]) {
    k.box(YELLOW, 0.1, 0.5, 0.1, s * 0.98, 0.12, z, { bevel: 0.01 });
    k.cyl("steel", 0.12, 0.04, s * 0.98, 0, z, { sides: 20 });
  }
  lamps(k, 0.6, 0.62, 2.42, -3.24);
}

const bow = (x: number, half: number) => 0.13 * (x / half) ** 2 + 0.16 * Math.max(0, (Math.abs(x) / half - 0.86) / 0.14) ** 2.4;

function bowed(k: Kit, mat: string, half: number, y0: number, y1: number, z: number, thick?: number) {
  const xs = Array.from({ length: 41 }, (_, i) => half * Math.sin((-1 + i / 20) * (Math.PI / 2)));
  const edge = (inset: number) => xs.map((x) => new THREE.Vector2(x * (1 - inset / half), z - inset - bow(x, half)));
  const upright = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)).setPosition(0, (y0 + y1) / 2, 0);
  k.extrude(mat, new THREE.Shape([...edge(0), ...(thick ? edge(thick).reverse() : [new THREE.Vector2(half, z - 0.6), new THREE.Vector2(-half, z - 0.6)])]), y1 - y0, { matrix: upright });
}

export function apronBus(k: Kit, open = false) {
  const [L, W, H, floor] = [13.8, 3, 2.98, 0.34];
  const doors = [-4.1, 0.3, 4.4];
  const dw = 1.6;
  const spans: [number, number][] = [];
  let from = -L / 2 + 0.36;
  for (const d of doors) {
    spans.push([from, d - dw / 2]);
    from = d + dw / 2;
  }
  spans.push([from, L / 2 - 0.36]);
  k.box(DARK, W - 0.1, 0.12, L - 0.7, 0, floor - 0.12, 0, { bevel: 0.02 });
  k.box("mat#3f4447", W - 0.16, 0.012, L - 0.7, 0, floor, 0, { bevel: 0 });
  for (const s of [-1, 1]) {
    const x = s * (W / 2 - 0.03);
    for (const [a, b] of spans) {
      const [l, z] = [b - a, (a + b) / 2];
      k.box(WHITE, 0.06, 0.62, l, x, 0.26, z, { bevel: 0.01 });
      k.box(GLASS, 0.03, 1.5, l - 0.08, x, 0.9, z, { bevel: 0.004 });
      for (const e of [a + 0.03, b - 0.03]) k.box(DARK, 0.05, 1.52, 0.07, x, 0.88, e, { bevel: 0.006 });
    }
    k.box(WHITE, 0.06, 0.5, L - 0.62, x, 2.38, 0, { bevel: 0.02 });
    k.box("paint#16304f", 0.064, 0.1, L - 0.62, x, 2.42, 0, { bevel: 0.004 });
    k.print(drawnKey("bus_mark", { w: 3, h: 0.34, draw: airlineMark("", "#e4e6e4", "#16304f"), roughness: 0.35 }), 3, 0.34, x + s * 0.0325, 2.68, 1.6, { ry: (s * Math.PI) / 2 });
    for (const d of doors) for (const leaf of [-1, 1]) {
      const slide = open && s > 0 ? leaf * (dw / 2 - 0.05) : 0;
      const [cx, cz] = [x + (slide ? s * 0.09 : 0), d + leaf * (dw / 4) + slide];
      k.box(DARK, 0.04, 2.06, dw / 2 - 0.01, cx, 0.3, cz, { bevel: 0.01 });
      k.box(GLASS, 0.046, 1.72, dw / 2 - 0.14, cx, 0.5, cz, { bevel: 0.004 });
    }
    for (const z of [L / 2 - 1.9, -L / 2 + 2.1]) {
      wheel(k, 0.48, 0.28, s * (W / 2 - 0.2), z);
      k.box(DARK, 0.08, 0.72, 1.24, x, 0.3, z, { bevel: 0.05 });
    }
  }
  k.box(WHITE, W, 0.12, L - 1.2, 0, H - 0.12, 0, { bevel: 0.006 });
  k.box("paint#d9dbd8", 2, 0.18, 3, 0, H, -2.6, { bevel: 0.04 });
  for (const e of [1, -1]) {
    const z = L / 2;
    k.at(0, 0, 0, e > 0 ? 0 : Math.PI, () => {
      bowed(k, WHITE, W / 2, H - 0.12, H, z);
      bowed(k, WHITE, W / 2, 0.24, 1.0, z, 0.06);
      bowed(k, DARK, W / 2 - 0.01, 0.16, 0.25, z - 0.03, 0.06);
      bowed(k, "paint#1d2023", W / 2 + 0.002, 0.605, 0.62, z + 0.003, 0.02);
      bowed(k, "paint#1d2023", W / 2 + 0.002, 0.985, 1.07, z + 0.003, 0.05);
      bowed(k, GLASS, W / 2 - 0.02, 1.07, 2.44, z - 0.02, 0.012);
      bowed(k, "paint#1d2023", W / 2 + 0.002, 2.42, H - 0.03, z + 0.003, 0.06);
      for (const s of [-1, 1]) {
        k.box(WHITE, 0.07, H - 0.5, 0.32, s * (W / 2 - 0.035), 0.3, z - 0.42, { bevel: 0.015 });
        for (const [y, r] of [[0.86, 0.075], [0.7, 0.075], [0.4, 0.05]] as const) {
          const [x, face] = [s * (y < 0.5 ? 1.12 : 1.27), z - bow(y < 0.5 ? 1.12 : 1.27, W / 2)];
          k.cyl("chrome", r + 0.012, 0.03, x, y, face - 0.004, { axis: "z", sides: 28 });
          k.cyl(e > 0 ? (y === 0.7 ? "glow1.6#fff6e6" : "gloss#dfe5e8") : y === 0.86 ? "gloss#c26a10" : "glow0.6#b3100c", r, 0.034, x, y, face, { axis: "z", sides: 28 });
        }
        if (e < 0) continue;
        k.pipe("paint#1d2023", [[s * 1.4, 2.62, z - 0.3], [s * 1.72, 2.62, z + 0.06], [s * 1.72, 2.4, z + 0.06]], 0.022, { bend: 0.08 });
        k.box(WHITE, 0.24, 0.42, 0.12, s * 1.72, 1.98, z + 0.06, { bevel: 0.05 });
        k.box("chrome", 0.19, 0.34, 0.006, s * 1.72, 2.02, z - 0.002, { bevel: 0.002 });
        k.pipe("rubber#17181a", [[s * 1.05, 1.08, z - 0.12], [s * 0.72, 1.12, z - 0.035], [s * 0.12, 1.2, z + 0.012]], 0.011, { bend: 0.05 });
      }
      if (e > 0) {
        k.box("plastic#1b1d1f", W - 0.3, 0.14, 0.5, 0, 1.0, z - 0.6, { bevel: 0.05 });
        k.box("plastic#25282a", W - 0.3, 0.7, 0.3, 0, 0.36, z - 0.55, { bevel: 0.02 });
      } else {
        k.box("mat#3a3e41", 1.7, 0.012, 0.012, 0, 0.8, z + 0.002, { bevel: 0 });
        k.print(plateKey(["HXV", "A 27"], 0.52, 0.11, "#f1efe6", "#15181b"), 0.52, 0.11, 0, 0.46, z + 0.005);
      }
    });
  }
  for (const s of [-1, 1]) for (const z of [L / 2 - 1.9, -L / 2 + 2.1]) k.box("plastic#8b9093", 0.5, 0.66, 1.2, s * (W / 2 - 0.3), floor, z, { bevel: 0.04 });
  for (const s of [-1, 1]) beacon(k, s * 1.1, H, L / 2 - 0.9);
  k.print(drawnKey("bus_front", { w: 1.7, h: 0.2, lit: 1.4, pxPerM: 500, draw: (c, pw, ph) => {
    c.fillStyle = "#0a0b0c";
    c.fillRect(0, 0, pw, ph);
    text(c, "GATE 10 - 14", pw / 2, ph * 0.55, ph * 0.76, { align: "center", colour: "#ffb03a", weight: 700 });
  } }), 1.7, 0.2, 0, 2.7, L / 2 + 0.006);
  for (const x of [-0.75, 0.75]) {
    k.pipe("paint#d8a512", [[x, 2.15, -L / 2 + 0.4], [x, 2.15, L / 2 - 1.8]], 0.017);
    for (let z = -5.4; z < 5; z += 1.5) k.cyl("paint#d8a512", 0.017, 2.5, x, floor, z, { sides: 12 });
    for (let z = -5.2; z < 5; z += 0.5) k.strap("rubber#1b1c1e", [[x, 2.14, z], [x, 1.95, z]], 0.025, [1, 0, 0]);
  }
  for (let i = 0; i < 5; i++) {
    k.box("fabric#27405f", 0.44, 0.08, 0.42, -1 + i * 0.5, floor + 0.42, -L / 2 + 0.55, { bevel: 0.02 });
    k.box("fabric#27405f", 0.44, 0.5, 0.07, -1 + i * 0.5, floor + 0.48, -L / 2 + 0.33, { bevel: 0.02 });
  }
  driverSeat(k, 0.55, floor + 0.35, L / 2 - 1.15);
  for (let z = -4; z < 6; z += 2) k.box("glow3#f4f7ff", 0.1, 0.02, 1.2, 0, H - 0.14, z, { bevel: 0 });
}

export async function followMe(stage: Stage) {
  return build(stage, "Follow-me car", await car("pickup", "#e8b90a"), (k) => {
    k.box(DARK, 1.36, 0.5, 0.16, 0, 1.82, -0.5, { bevel: 0.015 });
    for (const s of [-0.5, 0.5]) k.cyl(DARK, 0.02, 0.16, s, 1.68, -0.5, { sides: 10 });
    const board = drawnKey("follow_me", { w: 1.26, h: 0.4, lit: 2.2, pxPerM: 500, draw: (c, w, h) => {
      c.fillStyle = "#0b0c0d";
      c.fillRect(0, 0, w, h);
      text(c, "FOLLOW ME", w / 2, h * 0.54, h * 0.56, { align: "center", colour: "#ffd23a", weight: 800, max: w * 0.94 });
    } });
    k.print(board, 1.26, 0.4, 0, 2.07, -0.5815, { ry: Math.PI });
    beacon(k, 0.5, 2.32, -0.5);
    beacon(k, -0.5, 2.32, -0.5);
  });
}

export async function taxi(stage: Stage, number = 214, colour = "#e9a80c") {
  return build(stage, `Taxi ${number}`, await car("sedan", colour), (k) => {
    k.box("plastic#1a1b1d", 0.5, 0.03, 0.2, 0, 1.325, -0.2, { bevel: 0.006 });
    const sign = drawnKey("taxi_sign", { w: 0.44, h: 0.12, lit: 1.8, pxPerM: 900, draw: (c, w, h) => {
      c.fillStyle = "#f6f1de";
      c.fillRect(0, 0, w, h);
      text(c, "TAXI", w / 2, h * 0.55, h * 0.84, { align: "center", colour: "#17181a", weight: 800 });
    } });
    k.box("glow1.4#f6f1de", 0.46, 0.13, 0.12, 0, 1.352, -0.2, { bevel: 0.02 });
    for (const s of [1, -1]) k.print(sign, 0.4, 0.11, 0, 1.418, -0.2 + s * 0.0615, { ry: s > 0 ? 0 : Math.PI });
  });
}

export async function deicer(stage: Stage) {
  return build(stage, "De-icing truck", await truckChassis(), (k) => {
    const [z0, z1] = [-3.9, 1.7];
    k.box(DARK, 2.2, 0.14, z1 - z0, 0, 1, (z0 + z1) / 2, { bevel: 0.01 });
    k.extrude(WHITE, roundRect(2.3, 1.5, 0.35), 4.1, { bevel: 0.03, matrix: new THREE.Matrix4().setPosition(0, 1.95, -0.4) });
    k.box(WHITE, 2.3, 1.7, 1.2, 0, 1.14, -3.2, { bevel: 0.04 });
    for (const s of [-1, 1]) {
      k.box("corrugated#b9bdbf", 0.01, 1.2, 0.9, s * 1.153, 1.4, -3.2, { bevel: 0 });
      k.print(plateKey("DE-ICING 4", 1.9, 0.34, "#e4e6e4", "#b3421c"), 1.9, 0.34, s * 1.1535, 1.95, -0.4, { ry: (s * Math.PI) / 2 });
    }
    k.cyl(YELLOW, 0.42, 0.5, 0, 2.7, -1.6, { sides: 32, bevel: 0.02 });
    const [a, b, c] = [[0, 3.2, -1.6], [0, 6.6, -3.4], [0, 7.6, 2.6]] as const;
    k.pipe(YELLOW, [a, b], 0.17, { sides: 16 });
    k.pipe(YELLOW, [b, c], 0.13, { sides: 16 });
    k.cyl(DARK, 0.24, 0.5, b[0], b[1], b[2], { axis: "x", sides: 24 });
    k.at(c[0], c[1] - 1.9, c[2] + 0.75, 0, () => {
      k.box(YELLOW, 1.2, 0.9, 1.2, 0, 0, 0, { bevel: 0.03 });
      k.box(GLASS, 1.14, 1.05, 1.14, 0, 0.9, 0, { bevel: 0.02 });
      k.box(YELLOW, 1.3, 0.1, 1.3, 0, 1.95, 0, { bevel: 0.03 });
      k.pipe("steel", [[0.3, 0.7, 0.6], [0.3, 0.8, 1.6], [0.3, 0.6, 2]], 0.035, { bend: 0.2 });
      k.cyl("rubber", 0.07, 0.24, 0.3, 0.52, 2.1, { axis: "z", sides: 16 });
    });
    beacon(k, -0.9, 2.86, -3.2);
  });
}

export async function serviceTruck(stage: Stage, waste = true) {
  const body = waste ? "#e4e6e4" : "#dfe6ea";
  return build(stage, waste ? "Lavatory service truck" : "Drinking water truck", await car("pickup", body), (k) => {
    k.extrude(waste ? "steel#a9adaf" : "gloss#2f78b5", roundRect(1.5, 1.05, 0.3), 1.8, { bevel: 0.02, matrix: new THREE.Matrix4().setPosition(0, 1.56, -1.35) });
    k.box("tread", 1.7, 0.05, 0.8, 0, 0.62, -2.95, { bevel: 0.006 });
    for (const s of [-1, 1]) k.pipe(YELLOW, [[s * 0.82, 0.64, -2.6], [s * 0.82, 1.75, -2.6], [s * 0.82, 1.75, -3.3], [s * 0.82, 0.64, -3.3]], 0.018, { bend: 0.06 });
    k.geo("rubber#1b1c1e", new THREE.TorusGeometry(0.26, 0.05, 12, 32), new THREE.Matrix4().makeRotationY(0).setPosition(0, 1.4, -2.34));
    k.geo("rubber#1b1c1e", new THREE.TorusGeometry(0.18, 0.05, 12, 32), new THREE.Matrix4().setPosition(0, 1.4, -2.34));
    for (const s of [-1, 1]) k.print(plateKey(waste ? "TOILET SERVICE" : "DRINKING WATER", 1.3, 0.2, waste ? "#c9b03a" : "#ffffff", "#15181b"), 1.3, 0.2, s * 0.7525, 1.6, -1.35, { ry: (s * Math.PI) / 2 });
    beacon(k, 0.5, 1.7, -0.3);
  });
}

export async function fuelTruck(stage: Stage) {
  return build(stage, "Fuel truck", await model("fuel-truck", 3.1), (k) => {
    beacon(k, 0, 2.58, 2.4);
    for (const s of [-1, 1]) {
      k.print(plateKey("JET A-1", 1.7, 0.36, "#15181b", "#ffffff"), 1.7, 0.36, s * 1.075, 1.98, -1.1, { ry: (s * Math.PI) / 2 });
      k.print(plateKey("NO SMOKING", 1.1, 0.16, "#b5161c", "#ffffff"), 1.1, 0.16, s * 1.075, 1.5, -2.9, { ry: (s * Math.PI) / 2 });
      hazard(k, s * 1.08, 1.98, -2.9, (s * Math.PI) / 2);
      for (let i = 0; i < 9; i++) k.box(i % 2 ? "paint#d8d8d2" : "paint#a81b1b", 0.012, 0.19, 0.19, s * 1.075, 1.12 + Math.floor(i / 3) * 0.19, 0.75 + (i % 3) * 0.19, { bevel: 0 });
    }
    hazard(k, 0, 2.05, -4.44, Math.PI);
    k.box("tread#a9adaf", 2.1, 0.05, 1.05, 0, 0.78, -4.85, { bevel: 0.006 });
    for (const x of [-1, 1]) for (const z of [-5.33, -4.4]) k.pipe(YELLOW, [[x, 0.3, z], [x, 1.86, z]], 0.022, { sides: 10 });
    for (const y of [1.34, 1.86]) k.pipe(YELLOW, [[-1, y, -4.4], [-1, y, -5.33], [1, y, -5.33], [1, y, -4.4]], 0.02, { bend: 0.05, sides: 10 });
    for (let i = 0; i < 2; i++) k.box("tread#8d9190", 0.5, 0.04, 0.24, 0.6, 0.28 + i * 0.25, -5.5 + i * 0.02, { bevel: 0.006 });
    for (const x of [-0.42, 0.42]) k.cyl("paint#a81b1b", 0.4, 0.025, x, 1.28, -4.75, { axis: "x", sides: 32 });
    k.cyl(DARK, 0.1, 0.84, 0, 1.28, -4.75, { axis: "x", sides: 20 });
    for (let i = 0; i < 9; i++) for (const r of [0.2, 0.29]) k.geo("rubber#17181a", new THREE.TorusGeometry(r, 0.043, 10, 32).rotateY(Math.PI / 2), new THREE.Matrix4().setPosition(-0.35 + i * 0.0875, 1.28, -4.75));
    for (const [x, tone] of [[-0.75, "#c22a1c"], [0.8, "#c22a1c"]] as const) k.cyl(`gloss${tone}`, 0.075, 0.5, x, 0.83, -4.62, { sides: 20, bevel: 0.03 });
    k.pipe("steel", [[1.12, 0.95, -0.4], [1.2, 0.8, -0.4], [1.2, 0.8, -1.6], [1.12, 0.95, -1.6]], 0.03, { bend: 0.06 });
    for (const z of [-0.6, -1, -1.4]) k.cyl("steel", 0.055, 0.12, 1.2, 0.8, z, { axis: "x", sides: 20 });
  });
}

function hazard(k: Kit, x: number, y: number, z: number, ry: number) {
  const key = drawnKey("flammable", { w: 0.5, h: 0.5, pxPerM: 500, roughness: 0.4, draw: (c, w, h) => {
    c.fillStyle = "#c01818";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#ffffff";
    c.lineWidth = w * 0.02;
    c.strokeRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88);
    c.save();
    c.translate(w / 2, h / 2);
    c.rotate(Math.PI / 4);
    text(c, "1863", 0, h * 0.06, h * 0.26, { align: "center", colour: "#ffffff", weight: 800 });
    text(c, "3", 0, h * 0.34, h * 0.17, { align: "center", colour: "#ffffff", weight: 800 });
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.moveTo(-w * 0.09, -h * 0.14);
    c.quadraticCurveTo(-w * 0.17, -h * 0.25, -w * 0.03, -h * 0.39);
    c.quadraticCurveTo(0, -h * 0.3, w * 0.07, -h * 0.35);
    c.quadraticCurveTo(w * 0.16, -h * 0.22, w * 0.07, -h * 0.14);
    c.fill();
    c.restore();
  } });
  k.at(x, y, z, ry, () => k.print(key, 0.46, 0.46, 0, 0, 0, { rz: Math.PI / 4 }));
}

export const ambulance = async (stage: Stage) => stage.add(await model("ambulance", 2.26), "Ambulance");

function onBody(k: Kit, body: THREE.Object3D, key: string, at: V3, ry: number, size: V3) {
  body.updateMatrixWorld(true);
  body.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !(o.material as THREE.Material).name.startsWith("Body")) return;
    const g = new DecalGeometry(o, new THREE.Vector3(...at), new THREE.Euler(0, ry, 0), new THREE.Vector3(...size));
    if (g.getAttribute("position").count) k.geo(key, g, undefined, true);
  });
}

export async function policeCar(stage: Stage, number = 41) {
  const body = await car("suv", "#0e1013");
  return build(stage, "Police car", body, (k) => {
    const door = drawnKey("police_door", { w: 2.3, h: 0.62, pxPerM: 700, roughness: 0.25, draw: (c, w, h) => {
      c.fillStyle = "#eceeec";
      c.fillRect(0, 0, w, h);
      text(c, "POLICE", w * 0.56, h * 0.42, h * 0.5, { align: "center", colour: "#11151a", weight: 800, max: w * 0.6 });
      text(c, "HALVEN AIRPORT DIVISION", w * 0.56, h * 0.78, h * 0.13, { align: "center", colour: "#1f3f6b", weight: 600 });
      const [x, y, r] = [w * 0.13, h * 0.5, h * 0.36];
      c.fillStyle = "#c79a35";
      c.beginPath();
      for (let i = 0; i < 14; i++) c.lineTo(x + Math.sin((i * Math.PI) / 7) * r * (i % 2 ? 0.55 : 1), y - Math.cos((i * Math.PI) / 7) * r * (i % 2 ? 0.55 : 1));
      c.fill();
      c.fillStyle = "#1f3f6b";
      c.beginPath();
      c.arc(x, y, r * 0.42, 0, 7);
      c.fill();
    } });
    for (const s of [-1, 1]) onBody(k, body, door, [s * 0.95, 0.88, -0.1], (s * Math.PI) / 2, [2.3, 0.62, 0.5]);
    onBody(k, body, plateKey(String(number), 0.5, 0.34, "#0e1013", "#eceeec"), [0, 1.0, -2.6], Math.PI, [0.5, 0.34, 0.9]);
    k.box("plastic#14161a", 1.14, 0.035, 0.24, 0, 1.76, -0.05, { bevel: 0.01 });
    for (const s of [-1, 1]) {
      k.box("plastic#14161a", 0.06, 0.06, 0.16, s * 0.48, 1.71, -0.05, { bevel: 0.01 });
      k.box(s < 0 ? "glow1.6#2457ff" : "glow1.6#ff2018", 0.42, 0.09, 0.22, s * 0.34, 1.795, -0.05, { bevel: 0.025 });
    }
    k.box("glow1.2#f2f4f6", 0.24, 0.09, 0.22, 0, 1.795, -0.05, { bevel: 0.025 });
  });
}

export function crashTender(k: Kit, number = 2) {
  const LIME = "gloss#b9c927";
  const PANE = "gloss#0d1215";
  const [L, W] = [11.7, 3];
  const front = L / 2;
  for (const z of [3.5, -1.6, -3.25]) axle(k, z, W / 2 - 0.27, 0.68, 0.5);
  k.box(DARK, 1.9, 0.5, L - 1.2, 0, 0.62, -0.2, { bevel: 0.03 });
  const cab: [number, number][] = [[1.9, 1.35], [2.75, 1.35], [2.75, 1.5], [4.3, 1.5], [4.3, 0.75], [front - 0.25, 0.75], [front, 0.95], [front - 0.05, 1.7], [front - 0.75, 3.1], [front - 1, 3.25], [1.9, 3.25]];
  side(k, LIME, cab, W, 0, 0.05);
  k.with(new THREE.Matrix4().makeRotationX(-0.46).setPosition(0, 1.78, front - 0.045), () => k.box(PANE, W - 0.22, 1.42, 0.06, 0, 0, 0, { bevel: 0.03 }));
  for (const s of [-1, 1]) {
    side(k, PANE, [[2.15, 1.95], [front - 0.62, 1.95], [front - 1.05, 3.02], [2.15, 3.02]], 0.02, s * (W / 2 + 0.004), 0.004);
    k.box(DARK, 0.03, 1.1, 0.07, s * (W / 2 + 0.012), 1.93, 3.6, { bevel: 0.004 });
    k.box(DARK, 0.06, 0.16, 0.22, s * (W / 2 + 0.01), 1.72, 2.4, { bevel: 0.02 });
    for (const y of [0.55, 0.95]) k.box("tread", 0.34, 0.05, 0.7, s * (W / 2 - 0.16), y, 2.35, { bevel: 0.01 });
    k.box(LIME, 0.06, 1.95, 7.55, s * (W / 2 - 0.03), 1.3, -1.92, { bevel: 0.02 });
    for (const [z, l, y, h] of [[0.75, 1.5, 0.7, 1.75], [-2.4, 2.9, 1.62, 1], [-4.85, 1.4, 0.8, 1.7]] as const) {
      k.box("corrugated#c3c7c8", 0.03, h, l, s * (W / 2 + 0.005), y, z, { bevel: 0.004 });
      k.box("steel", 0.03, 0.05, l * 0.5, s * (W / 2 + 0.025), y + 0.05, z, { bevel: 0.006 });
    }
    k.print("print_redwhite", 7.4, 0.14, s * (W / 2 + 0.0325), 1.5, -1.92, { ry: (s * Math.PI) / 2, repeat: 9 });
    k.print(drawnKey("fire_mark", { w: 3, h: 0.34, pxPerM: 400, roughness: 0.3, draw: (c, w, h) => {
      c.fillStyle = "#b9c927";
      c.fillRect(0, 0, w, h);
      text(c, "AIRPORT FIRE & RESCUE", w / 2, h * 0.55, h * 0.72, { align: "center", colour: "#8f1210", weight: 800, max: w * 0.98 });
    } }), 3, 0.34, s * (W / 2 + 0.0325), 2.95, -2.2, { ry: (s * Math.PI) / 2 });
    for (const z of [3.5, -1.6, -3.25]) side(k, "rubber#1b1c1e", Array.from({ length: 13 }, (_, i) => [z + Math.cos((i / 12) * Math.PI) * 0.84, 0.72 + Math.sin((i / 12) * Math.PI) * 0.84] as [number, number]).concat(Array.from({ length: 13 }, (_, i) => [z - Math.cos((i / 12) * Math.PI) * 0.76, 0.72 + Math.sin((i / 12) * Math.PI) * 0.76] as [number, number])), 0.5, s * (W / 2 - 0.24), 0.01);
    k.box("glow2.5#2f6bff", 0.3, 0.14, 0.5, s * 1.2, 3.28, front - 1.5, { bevel: 0.04 });
    k.box("glow1.5#fff6e6", 0.36, 0.2, 0.03, s * 1.12, 1.05, front + 0.005, { bevel: 0.02 });
    k.box("gloss#8d1512", 0.16, 0.5, 0.03, s * 1.35, 1, -front + 0.09, { bevel: 0.01 });
  }
  k.box(LIME, W, 0.1, 7.55, 0, 3.2, -1.92, { bevel: 0.03 });
  k.box(LIME, W - 0.04, 2.3, 0.08, 0, 0.95, -front + 0.14, { bevel: 0.03 });
  k.box("corrugated#a4a8aa", 1.7, 1.5, 0.03, 0, 1.3, -front + 0.09, { bevel: 0.004 });
  k.box("tread", W - 0.3, 0.02, 7.2, 0, 3.3, -1.95, { bevel: 0 });
  k.cyl(DARK, 0.22, 0.24, 0, 3.25, front - 1.9, { sides: 24 });
  k.pipe("gloss#a5151a", [[0, 3.55, front - 1.9], [0, 3.62, front - 0.6]], 0.1, { sides: 18 });
  k.cyl("steel", 0.13, 0.16, 0, 3.625, front - 0.55, { axis: "z", sides: 20 });
  k.pipe("gloss#a5151a", [[0.5, 1.25, front - 0.05], [0.5, 1.3, front + 0.45]], 0.07, { sides: 16 });
  k.box(DARK, W - 0.1, 0.3, 0.3, 0, 0.5, front - 0.1, { bevel: 0.05 });
  k.print(plateKey(String(number), 0.6, 0.6, "#b9c927", "#8f1210"), 0.6, 0.6, 0, 1.3, front + 0.012, { rx: -0.03 });
}

export async function cityBus(stage: Stage, name = "City bus") {
  return stage.add(await model("bus", 3.05), name);
}

