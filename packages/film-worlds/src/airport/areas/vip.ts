import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { airlineMark, DEPARTURES, flightTable } from "../flights";
import type { Kit } from "../kit";
import { model } from "../models";
import { drawnKey, plateKey } from "../prints";
import { screen, text } from "../signs";
import { wallAdvert } from "../things/adverts";
import { barStool, diningChair, drapes, loopChair, roundTable, shadeLamp, tubChair } from "../things/lounge-seats";
import { sofa } from "../things/breakroom";
import { breadBoard, chafingDish, coffeeMachine, fruitBowl, glassRow, juiceJar, plateStack, soupKettle, spirits, wineCooler } from "../things/buffet";
import { domeCamera, downlight, fireExtinguisher, serviceDoor, skirting, sprinkler } from "../things/building";
import { laptop, wasteBin } from "../things/clutter";
import { keyboard } from "../things/office";
import { exitSign } from "../things/overhead";
import { newspaper } from "../things/props";
import { glassOf, laidTable } from "../things/suites";
import { AGENT_SCREEN, curtainWall, planter, slidingDoors } from "../things/terminal";
import { airside, APRON_SPEC, LOUNGE, terminalFront } from "./apron";

/** Business and first lounge, on the same upper floor and behind the same glass as the gate lounge; z 0 of the apron is the terminal's back, the aircraft stands at -z. */
export const VIP = { x0: -8, x1: 20, z0: LOUNGE.z0, z1: 3, floor: LOUNGE.floor, ceiling: 3.7 } as const;
const { x0: A, x1: B, z0: Z, z1: E, floor: Y, ceiling: H } = VIP;

export const VIP_SPEC: AreaSpec = {
  name: "vip",
  room: { min: [A, Y, Z], max: [B, Y + H, E] },
  floor: Y,
  eye: [9, Y + 1.5, -3],
  spacing: 1.7,
  far: 2000,
  air: 0.002,
  exposure: { day: 1.7, overcast: 2, sunset: 1.7, night: 2 },
  live: { centre: [8, 3, -26], radius: 36 },
  outside: APRON_SPEC.outside,
};

type Seat = readonly [x: number, z: number, ry: number];
const [EAST, WEST, SOUTH] = [Math.PI / 2, -Math.PI / 2, Math.PI];
/** Armchairs in facing pairs along the glass. */
export const LOOP_CHAIRS: readonly Seat[] = [-6.4, -2.6, 1.2].flatMap((x): Seat[] => [[x - 0.85, -10.2, EAST], [x + 0.85, -10.2, WEST], [x - 0.85, -8.5, EAST], [x + 0.85, -8.5, WEST]]);
export const TUB_CHAIRS: readonly Seat[] = [[5.6, -7.9, EAST + 0.3], [7.5, -8.05, WEST - 0.25], [5.7, -4.3, EAST - 0.25], [10.4, -4.4, WEST + 0.3], [15.6, -10.3, EAST + 0.2], [17.4, -10.35, WEST - 0.2], [15.55, -7.1, EAST - 0.2], [17.4, -7.05, WEST + 0.25]];
export const SOFAS: readonly Seat[] = [[8.05, -5.75, 0], [8.05, -2.85, SOUTH], [-4.6, -6.25, 0], [18.9, -8.7, WEST]];
export const TABLES: readonly (readonly [number, number])[] = [[-6.2, -3.4], [-3.4, -3.4], [-0.6, -3.4], [-6.2, -1.4], [-3.4, -1.4], [-0.6, -1.4]];
export const STOOLS: readonly Seat[] = [4.7, 5.55, 6.4, 7.25, 8.1, 8.95].map((x) => [x, 0.0, 0]);
export const BAR = { x: 6.8, z: 0.62, w: 5.4, top: 1.08 } as const;
export const RECEPTION = { x: 14.9, z: 0.9 } as const;

export async function vipLounge(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  terminalFront(k, true);
  await airside(stage, renderer);
  k.at(0, Y, 0, 0, () => {
    shell(k);
    ceiling(k);
    reception(k);
    bar(k);
    buffet(k);
    dining(k);
    corners(k);
    firstCorner(k);
  });
  chairs(stage);
  await loose(stage);
  return stage.finish(renderer, VIP_SPEC, opts);
}

const OAK = "wood#9c7a52";
const WALNUT = "wood#6d4c33";

function shell(k: Kit) {
  const w = B - A;
  const cx = (A + B) / 2;
  k.floor("carpetStreak#4c5257", A, Z, 3.3, -4.7, 0);
  k.floor("carpetStreak#4c5257", 3.3, Z, B, -2.3, 0);
  k.floor("terrazzo#c9c1b3", 3.3, -2.3, B, E, 0);
  k.floor("wood#a98a64", A, -4.7, 3.3, E, 0);
  k.box("steel#a88f5e", 0.02, 0.006, E + 4.7, 3.3, 0, (E - 4.7) / 2, { bevel: 0.001 });
  k.box("steel#a88f5e", B - 3.3, 0.006, 0.02, (B + 3.3) / 2, 0, -2.3, { bevel: 0.001 });
  k.at(cx, 0, Z, 0, () => curtainWall(k, w, H + 0.3, { module: 2, transoms: [2.7], sill: 0.3, frame: "paint#3a3f42" }));
  k.wall("wall#d8d1c4", A, Z, A, E, 0, H + 0.3, 0.2);
  k.wall("wall#d8d1c4", B + 0.1, Z, B + 0.1, E, 0, H + 0.3, 0.2, [{ u0: 12.5, u1: 14.7, v0: 0, v1: 2.6 }]);
  k.wall("wall#d8d1c4", A, E + 0.1, B, E + 0.1, 0, H + 0.3, 0.2, [{ u0: 20.6, u1: 21.6, v0: 0, v1: 2.12 }]);
  for (let z = Z + 0.5; z < -5; z += 0.13) k.box(OAK, 0.05, H, 0.045, A + 0.13, 0, z, { bevel: 0.004 });
  k.box("paint#33302b", 0.02, H, 7, A + 0.105, 0, Z + 3.9, { bevel: 0 });
  for (const z of [-4.6, -1.9, 0.8]) k.at(A + 0.1, 1.15, z + 0.4, EAST, () => wallAdvert(k, z < -4 ? "rocks" : z < 0 ? "harbour" : "sunrise", 1.7, 1.15));
  skirting(k, WALNUT, A + 0.11, -5, A + 0.11, E, 0.12);
  skirting(k, WALNUT, 9.8, E - 0.01, 12.5, E - 0.01, 0.12);
  for (const [x0, x1] of [[A + 0.25, A + 1.5], [B - 1.5, B - 0.25], [3.2, 4.1], [11.8, 12.7]] as const) drapes(k, x0, x1, Z + 0.36, H - 0.05);
  for (const x of [3.2, 12.6]) {
    k.cyl("wood#a98a64", 0.31, H, x, 0, -5.2, { sides: 48, bevel: 0 });
    for (const y of [0.0, 2.55]) k.lathe("steel#a88f5e", [[0.325, 0], [0.325, 0.05], [0.31, 0.06]], x, y, -5.2, { sides: 48 });
    k.lathe("glow16#ffdcae", [[0.34, 0], [0.34, 0.02], [0.312, 0.02]], x, 2.62, -5.2, { sides: 48 });
  }
  k.at(B, 0, 1.6, WEST, () => {
    slidingDoors(k, 2.2, 2.6, 1.3, "glass#dfe6e2");
    k.box("mat", 2, 0.01, 1.3, 0, 0, 0.95, { bevel: 0.003 });
  });
  k.box("wall#cfc7b8", 0.1, H, 7, B + 2.6, 0, 1, { bevel: 0 });
  k.floor("terrazzo#cbc6bb", B, -2.5, B + 2.6, 4.5, 0);
  k.floor("paint#e4e2db", B, -2.5, B + 2.6, 4.5, 2.9, true);
  for (const z of [0, 1.6, 3.2]) downlight(k, B + 1.4, 2.895, z, 60);
  serviceDoor(k, 13.1, E, { ry: SOUTH, colour: "#8b7a62", vision: true });
  exitSign(k, B - 0.03, 2.75, 1.6, { ry: WEST });
  k.at(12.3, 0.14, E - 0.02, SOUTH, () => fireExtinguisher(k));
}

function ceiling(k: Kit) {
  const cx = (A + B) / 2;
  k.floor("paint#edeae2", A, Z, B, E + 0.2, H, true);
  /** Oak rafts hang under the bar, the buffet and the first class corner, lit along their edges. */
  for (const [x0, x1, z0, z1] of [[3.9, 9.8, -1.5, E - 0.3], [A + 0.3, 1.6, -0.8, E - 0.3], [14.2, B - 0.4, -11.2, -5.9]] as const) {
    const [x, z] = [(x0 + x1) / 2, (z0 + z1) / 2];
    k.box("paint#2c2823", x1 - x0, 0.05, z1 - z0, x, H - 0.42, z, { bevel: 0.004 });
    for (let u = x0 + 0.06; u < x1; u += 0.11) k.box(OAK, 0.06, 0.09, z1 - z0, u, H - 0.5, z, { bevel: 0.004 });
    for (const s of [-1, 1]) {
      k.box("glow12#ffe0b4", x1 - x0 - 0.1, 0.012, 0.03, x, H - 0.355, z + s * ((z1 - z0) / 2 - 0.06), { bevel: 0 });
      k.box("glow12#ffe0b4", 0.03, 0.012, z1 - z0 - 0.1, x + s * ((x1 - x0) / 2 - 0.06), H - 0.355, z, { bevel: 0 });
    }
    for (let u = x0 + 0.9; u < x1 - 0.3; u += 1.5) for (let v = z0 + 0.8; v < z1 - 0.3; v += 1.6) downlight(k, u, H - 0.505, v, 90);
  }
  for (let x = A + 1.6; x < B; x += 2.6) for (const z of [-10.9, -9.2, -6.6, -3.8]) if (x < 14 || z > -5) downlight(k, x, H - 0.003, z, 62);
  k.box("rubber#1f2122", B - A - 1, 0.006, 0.12, cx, H - 0.006, Z + 0.75, { bevel: 0 });
  for (const [x, z] of [[-4, -7.6], [4, -9.8], [11, -6.8], [17, -3.6]] as const) sprinkler(k, x, H, z);
  for (const [x, z] of [[2.2, -1.9], [12, -1.2]] as const) domeCamera(k, x, H, z);
  for (const x of [5.1, 6.8, 8.5]) {
    k.cyl("rubber#17181a", 0.004, 1.05, x, H - 1.5, BAR.z - 0.2, { sides: 8 });
    k.lathe("glow5#ffd8a4", [[0.05, 0], [0.13, 0.05], [0.165, 0.14], [0.13, 0.24], [0.04, 0.3], [0, 0.302]], x, H - 1.78, BAR.z - 0.2, { sides: 40 });
    k.lathe("steel#a88f5e", [[0.045, 0.295], [0.045, 0.34], [0, 0.345]], x, H - 1.78, BAR.z - 0.2, { sides: 24 });
  }
}

function reception(k: Kit) {
  const { x, z } = RECEPTION;
  k.at(x - 1.25, 0, z, EAST, () => {
    k.box(WALNUT, 4, H, 0.16, 0, 0, 0, { bevel: 0.004 });
    for (let i = 0; i < 26; i++) k.box("wood#7b583c", 0.05, H, 0.05, -1.95 + i * 0.156, 0, 0.1, { bevel: 0.005 });
    k.box("terrazzo#2b2d30", 2.7, 1.5, 0.05, 0, 1.35, 0.14, { bevel: 0.004 });
    k.print(drawnKey("vip_mark", { w: 2.4, h: 0.62, lit: 1.1, pxPerM: 620, draw: airlineMark("", "#2b2d30") }), 2.4, 0.62, 0, 2.3, 0.1665);
    k.print(drawnKey("vip_name", { w: 2.4, h: 0.3, lit: 1, pxPerM: 800, draw: (c, w, h) => {
      c.fillStyle = "#2b2d30";
      c.fillRect(0, 0, w, h);
      text(c, "The Meridian Lounge", w / 2, h * 0.36, h * 0.46, { align: "center", weight: 500, font: "Georgia, serif", colour: "#e2c88d" });
      text(c, "First  ·  Business", w / 2, h * 0.78, h * 0.24, { align: "center", weight: 400, colour: "#cfc7b4" });
    } }), 2.4, 0.3, 0, 1.78, 0.1665);
  });
  k.at(x, 0, z, EAST, () => {
    k.box(WALNUT, 2.5, 1.02, 0.12, 0, 0.06, 0.32, { bevel: 0.01 });
    k.box("steel#a88f5e", 2.52, 0.012, 0.13, 0, 0.72, 0.322, { bevel: 0.002 });
    k.box("rubber#17181a", 2.44, 0.06, 0.1, 0, 0, 0.3, { bevel: 0.002 });
    k.box("glow8#ffe0b4", 2.4, 0.008, 0.02, 0, 0.062, 0.385, { bevel: 0 });
    k.box("terrazzo#d9d4ca", 2.62, 0.04, 0.4, 0, 1.08, 0.24, { bevel: 0.01 });
    k.box("laminate#c9c1b2", 2.44, 0.03, 0.6, 0, 0.74, -0.02, { bevel: 0.005 });
    for (const s of [-1, 1]) {
      k.box(WALNUT, 0.06, 1.02, 0.7, s * 1.25, 0.06, 0, { bevel: 0.01 });
      k.at(s * 0.6, 0.77, 0, SOUTH, () => {
        k.box("plastic#1b1c1e", 0.05, 0.14, 0.03, 0, 0, -0.06);
        k.box("plastic#1b1c1e", 0.5, 0.3, 0.025, 0, 0.09, -0.08, { rx: -0.12, bevel: 0.006 });
        k.print(AGENT_SCREEN, 0.47, 0.27, 0, 0.245, -0.0645, { rx: -0.12 });
        k.at(0, 0, 0.12, 0, () => keyboard(k));
      });
    }
    k.at(0.95, 1.12, 0.24, 0, () => flowers(k));
    k.box("gloss#101214", 0.09, 0.05, 0.12, -0.3, 1.12, 0.3, { bevel: 0.01 });
    k.box("glow1.5#58d6ff", 0.07, 0.003, 0.06, -0.3, 1.171, 0.3, { bevel: 0 });
    k.box("paint#e9e3d5", 0.2, 0.012, 0.1, 0.25, 1.12, 0.3, { bevel: 0.002, ry: 0.1 });
  });
  for (const dz of [-1.1, 0, 1.1]) for (const dx of [-0.35, 0.95]) downlight(k, x + dx, H - 0.003, z + dz, 110);
  k.at(B - 0.9, 0, E - 0.5, 0, () => planter(k, 1.1, 0.5, 0.52));
  k.at(16.9, 0, E - 0.34, SOUTH, () => magazines(k));
}

function flowers(k: Kit) {
  k.lathe("glass#e3eeee", [[0, 0.004], [0.06, 0.006], [0.07, 0.1], [0.055, 0.2], [0.052, 0.2], [0.064, 0.1], [0.055, 0.012]], 0, 0, 0, { sides: 36 });
  for (let i = 0; i < 17; i++) {
    const [a, lean] = [i * 2.4, 0.05 + (i % 5) * 0.035];
    const h = 0.34 + (i % 4) * 0.05;
    const [x, z] = [Math.cos(a) * lean, Math.sin(a) * lean];
    k.pipe("paint#4f7037", [[x * 0.2, 0.02, z * 0.2], [x * 0.7, h * 0.6, z * 0.7], [x * 1.5, h, z * 1.5]], 0.0025, { bend: 0.05, sides: 6 });
    if (i % 3 === 2) k.box("paint#5d7d42", 0.03, 0.1, 0.002, x * 1.1, h * 0.55, z * 1.1, { ry: a, rz: 0.4, bevel: 0 });
    else k.lathe(i % 2 ? "paint#f0ece0" : "paint#e7d9d2", [[0.004, 0], [0.026, 0.012], [0.036, 0.034], [0.026, 0.05], [0.018, 0.044], [0.008, 0.046], [0, 0.04]], x * 1.5, h - 0.01, z * 1.5, { sides: 12 });
  }
}

function magazines(k: Kit) {
  k.box(WALNUT, 1.2, 1.7, 0.04, 0, 0, 0.02, { bevel: 0.004 });
  const covers = ["#8d2f27", "#e9e4d8", "#22405f", "#d8b45a", "#2c4a3c", "#d9d6cc", "#7a4a6a", "#1d1f22"];
  const titles = ["MERIDIAN", "The Harbour Post", "NORTH", "Terrace", "FIELD & SEA", "Ledger", "HALVEN", "Motor"];
  for (let r = 0; r < 4; r++) {
    k.box("steel#a88f5e", 1.16, 0.01, 0.06, 0, 0.18 + r * 0.38, 0.07, { bevel: 0.002 });
    for (let i = 0; i < 4; i++) {
      const n = (r * 3 + i) % 8;
      const dark = ["#e9e4d8", "#d8b45a", "#d9d6cc"].includes(covers[n]!);
      k.box("paint#eceae2", 0.21, 0.28, 0.008, -0.42 + i * 0.28, 0.19 + r * 0.38, 0.065, { rx: -0.16, bevel: 0.001 });
      k.print(drawnKey(`magazine_${n}`, { w: 0.21, h: 0.28, pxPerM: 1100, roughness: 0.3, draw: (c, w, h) => {
        c.fillStyle = covers[n]!;
        c.fillRect(0, 0, w, h);
        const g = c.createLinearGradient(0, h * 0.3, 0, h);
        g.addColorStop(0, dark ? "rgba(120,140,150,0.5)" : "rgba(230,220,200,0.35)");
        g.addColorStop(1, "rgba(20,24,28,0.55)");
        c.fillStyle = g;
        c.beginPath();
        c.arc(w * (0.3 + (n % 3) * 0.2), h * 0.62, w * (0.2 + (n % 4) * 0.05), 0, 7);
        c.fill();
        c.fillRect(0, h * (0.7 + (n % 3) * 0.05), w, h * 0.3);
        text(c, titles[n]!, w / 2, h * 0.12, h * 0.1, { align: "center", weight: 800, font: n % 2 ? "Georgia, serif" : undefined, max: w * 0.88, colour: dark ? "#1d1f22" : "#f7f2e6" });
      } }), 0.206, 0.276, -0.42 + i * 0.28, 0.33 + r * 0.38, 0.0705, { rx: -0.16 });
    }
  }
}

function bar(k: Kit) {
  const { x, z, w, top } = BAR;
  k.at(x, 0, 0, 0, () => {
    k.box(WALNUT, w, top - 0.1, 0.1, 0, 0.06, z, { bevel: 0.008 });
    for (let i = 0; i < 18; i++) k.box("wood#7b583c", 0.24, top - 0.14, 0.02, -w / 2 + 0.17 + i * 0.298, 0.08, z - 0.055, { bevel: 0.006 });
    k.box("glow9#ffdcae", w - 0.1, 0.01, 0.02, 0, top - 0.065, z - 0.1, { bevel: 0 });
    k.box("terrazzo#e2ded5", w + 0.16, 0.045, 0.66, 0, top - 0.045, z + 0.06, { bevel: 0.012 });
    k.pipe("steel#a88f5e", [[-w / 2, 0.2, z - 0.2], [w / 2, 0.2, z - 0.2]], 0.02, { sides: 16 });
    k.box("steel", w - 0.1, 0.03, 0.5, 0, 0.86, z + 0.38, { bevel: 0.004 });
    for (const s of [-1, 1]) k.box(WALNUT, 0.1, top - 0.05, 0.7, s * (w / 2 - 0.05), 0, z + 0.32, { bevel: 0.008 });
    k.box(WALNUT, w + 0.4, 0.95, 0.45, 0, 0, E - 0.24, { bevel: 0.006 });
    k.box("terrazzo#e2ded5", w + 0.44, 0.035, 0.5, 0, 0.95, E - 0.26, { bevel: 0.008 });
    k.box("chrome#6d6a64", w + 0.2, 1.7, 0.01, 0, 1.1, E - 0.02, { bevel: 0 });
    for (const y of [1.42, 1.86, 2.3]) {
      k.box(WALNUT, w + 0.2, 0.035, 0.24, 0, y, E - 0.14, { bevel: 0.005 });
      k.box("glow10#ffcf94", w, 0.006, 0.014, 0, y - 0.007, E - 0.05, { bevel: 0 });
    }
    for (const s of [-1, 0, 1]) k.box(WALNUT, 0.05, 1.75, 0.25, s * (w / 2 + 0.1), 0.98, E - 0.14, { bevel: 0.005 });
    for (const [r, y] of [1.455, 1.895, 2.335].entries()) for (const s of [-1, 1]) k.at(s * 1.42, y, E - 0.14, 0, () => (r === 2 && s > 0 ? glassRow(k, 22, 2, "wine") : spirits(k, 27, r * 5 + s)));
    k.at(-1.9, 0.985, E - 0.52, SOUTH, () => coffeeMachine(k));
    k.at(0.3, 0.985, E - 0.3, 0, () => glassRow(k, 10, 3, "tumbler"));
    k.at(1.7, 0.985, E - 0.3, 0, () => plateStack(k, 9, 0.075));
    k.at(2.1, 0.985, E - 0.3, 0, () => glassRow(k, 4, 3, "cup"));
    k.at(1.3, top, z + 0.12, 0, () => wineCooler(k));
    k.at(-0.55, top, z + 0.2, 0, () => glassRow(k, 6, 2, "wine"));
    for (const [gx, wine] of [[-1.95, "#d9c06a"], [0.42, "#5a0f1c"], [2.2, "#d9c06a"]] as const) glassOf(k, gx, top, z - 0.12, wine);
    k.at(-2.3, top, z + 0.14, 0, () => fruitBowl(k, 4));
    for (let i = 0; i < 3; i++) k.cyl("chrome", 0.016, 0.2, 0.85, top, z + 0.2 + i * 0.001, { sides: 18 });
  });
}

function buffet(k: Kit) {
  const top = 0.92;
  k.at(-3.3, 0, 0, 0, () => {
    k.box(WALNUT, 8.4, top - 0.12, 0.6, 0, 0.08, E - 0.32, { bevel: 0.006 });
    for (let i = 0; i < 14; i++) k.box("wood#7b583c", 0.585, top - 0.18, 0.018, -3.9 + i * 0.6, 0.1, E - 0.627, { bevel: 0.004 });
    k.box("rubber#17181a", 8.3, 0.08, 0.5, 0, 0, E - 0.3, { bevel: 0.002 });
    k.box("terrazzo#e2ded5", 8.46, 0.04, 0.7, 0, top - 0.04, E - 0.34, { bevel: 0.01 });
    k.box("gloss#3e4a45", 8.4, 0.62, 0.012, 0, top, E - 0.008, { bevel: 0.002 });
    for (const y of [1.62, 2.05]) {
      k.box(OAK, 8.2, 0.04, 0.3, 0, y, E - 0.15, { bevel: 0.006 });
      k.box("glow10#ffdcae", 8, 0.006, 0.016, 0, y - 0.007, E - 0.2, { bevel: 0 });
    }
    for (let i = 0; i < 5; i++) k.at(-3.4 + i * 1.7, 1.66, E - 0.15, 0, () => (i % 2 ? plateStack(k, 12, 0.11) : glassRow(k, 7, 2, "cup")));
    for (let i = 0; i < 6; i++) k.at(-3.6 + i * 1.44, 2.09, E - 0.15, i, () => (i % 2 ? k.lathe("wood#8f673f", [[0.05, 0], [0.13, 0.08], [0.12, 0.08], [0.04, 0.012], [0, 0.01]], 0, 0, 0, { sides: 30 }) : k.lathe("gloss#c9b48e", [[0, 0], [0.06, 0.004], [0.09, 0.1], [0.04, 0.2], [0.045, 0.24]], 0, 0, 0, { sides: 30 })));
    const facing = (x: number, draw: () => void) => k.at(x, top, E - 0.36, SOUTH, draw);
    facing(3.6, () => coffeeMachine(k));
    facing(2.95, () => coffeeMachine(k));
    facing(2.3, () => glassRow(k, 5, 4, "cup"));
    facing(1.5, () => juiceJar(k, "#e08a1e", "Orange juice"));
    facing(1.15, () => juiceJar(k, "#a3231c", "Berry and mint"));
    facing(0.8, () => juiceJar(k, "#d9d2a0", "Cloudy apple"));
    facing(0.3, () => glassRow(k, 6, 4, "tumbler"));
    facing(-0.5, () => soupKettle(k));
    facing(-0.95, () => { for (let i = 0; i < 3; i++) k.at(0, i * 0.028, 0, 0, () => k.lathe("gloss#f1efe9", [[0.03, 0], [0.05, 0.01], [0.075, 0.055], [0.071, 0.055], [0.045, 0.014], [0, 0.01]], 0, 0, 0, { sides: 30 })); });
    facing(-1.6, () => wineCooler(k));
    facing(-2.2, () => glassRow(k, 6, 3, "wine"));
    k.at(-3.5, 0, E - 0.36, 0, () => {
      k.box("steel", 0.66, 0.78, 0.01, 0, 0.1, -0.29, { bevel: 0.004 });
      k.box("glassDark#3a4a50", 0.58, 0.7, 0.012, 0, 0.14, -0.297, { bevel: 0.003 });
    });
    facing(-3.5, () => breadBoard(k, 11));
  });
  k.at(-3.2, 0, 0.35, 0, () => {
    k.box(OAK, 4.6, top - 0.1, 0.95, 0, 0.06, 0, { bevel: 0.02 });
    k.box("rubber#17181a", 4.4, 0.06, 0.8, 0, 0, 0, { bevel: 0.002 });
    k.box("terrazzo#e2ded5", 4.72, 0.045, 1.06, 0, top - 0.045, 0, { bevel: 0.012 });
    const row = [["eggs", -1.9], ["potatoes", -1.3], ["shut", -0.7]] as const;
    for (const [food, x] of row) k.at(x, top, 0.22, 0, () => chafingDish(k, food, 3));
    for (const [food, x] of [["rice", -1.9], ["beans", -1.3], ["shut", -0.7]] as const) k.at(x, top, -0.24, SOUTH, () => chafingDish(k, food, 7));
    k.at(0.05, top, 0.2, 0.1, () => breadBoard(k, 2));
    k.at(0.05, top, -0.22, 0.05, () => { k.box("gloss#22272a", 0.5, 0.012, 0.32, 0, 0, 0, { bevel: 0.004 }); });
    k.at(0.75, top, 0.18, 0, () => fruitBowl(k, 9));
    k.at(0.75, top, -0.25, 0, () => { k.box("wood#a47a4c", 0.44, 0.022, 0.3, 0, 0, 0, { bevel: 0.006 }); cheese(k); });
    for (const [x, z] of [[1.35, 0.24], [1.35, -0.08], [1.65, 0.24], [1.65, -0.08]] as const) k.at(x, top, z, 0, () => plateStack(k, 14));
    k.at(2.05, top, 0.05, 0, () => {
      for (let i = 0; i < 3; i++) {
        k.lathe("steel", [[0.045, 0], [0.05, 0.12], [0.047, 0.12], [0.042, 0.01]], 0, 0, -0.25 + i * 0.14, { sides: 26 });
        for (let j = 0; j < 8; j++) k.box("chrome", 0.012, 0.19, 0.003, Math.cos(j * 0.8) * 0.024, 0.01, -0.25 + i * 0.14 + Math.sin(j * 0.8) * 0.024, { ry: j, rz: 0.08, bevel: 0.001 });
      }
      k.box("fabric#efece4", 0.18, 0.09, 0.16, 0, 0, 0.26, { bevel: 0.012 });
    });
  });
}

function cheese(k: Kit) {
  for (const [x, z, w, c, a] of [[-0.12, 0.02, 0.09, "#e8c468", 0.3], [0.02, -0.05, 0.08, "#f0e6c8", 1.1], [0.13, 0.05, 0.085, "#d99a3c", -0.4]] as const) k.box(`paint${c}`, w, 0.045, w * 0.8, x, 0.022, z, { ry: a, bevel: 0.006 });
  for (let i = 0; i < 22; i++) k.lathe("gloss#4b2340", [[0, 0], [0.0085, 0.005], [0.0085, 0.012], [0, 0.017]], 0.02 + Math.cos(i * 2.4) * 0.035, 0.022 + (i > 13 ? 0.013 : 0), 0.09 + Math.sin(i * 2.4) * 0.02, { sides: 12 });
}

function dining(k: Kit) {
  for (const [i, [x, z]] of TABLES.entries()) {
    k.at(x, 0, z, 0, () => {
      k.box("terrazzo#d9d4ca", 0.95, 0.028, 0.75, 0, 0.72, 0, { bevel: 0.008 });
      k.cyl("steel#4a4d50", 0.03, 0.7, 0, 0.015, 0, { sides: 20 });
      k.box("steel#4a4d50", 0.5, 0.015, 0.45, 0, 0, 0, { bevel: 0.006 });
      k.at(0, 0.748, 0, 0, () => {
        if (i % 3 === 0) k.at(-0.22, 0, 0, EAST * 3, () => laidTable(k, i + 2));
        if (i % 3 === 1) k.at(0.24, 0, 0, EAST, () => laidTable(k, i + 5));
        if (i % 3 !== 2) k.at(0.02, 0, 0.22, 0.4, () => glassRow(k, 1, 1, "cup"));
        else k.at(0.1, 0, 0.05, 0.6, () => newspaper(k));
        k.lathe("gloss#e9e3d5", [[0, 0], [0.028, 0.002], [0.032, 0.05], [0.026, 0.055], [0, 0.03]], 0, 0, -0.28, { sides: 24 });
        for (let j = 0; j < 5; j++) k.pipe("paint#5d7d42", [[0, 0.03, -0.28], [Math.cos(j * 1.3) * 0.03, 0.13 + (j % 2) * 0.02, -0.28 + Math.sin(j * 1.3) * 0.03]], 0.0022, { sides: 6 });
      });
    });
  }
}

function corners(k: Kit) {
  for (const x of [-6.4, -2.6, 1.2]) for (const z of [-10.2, -8.5]) {
    roundTable(k, x, z, 0.29, 0.5);
    if (z < -9) shadeLamp(k, x, 0.5, z - 0.08);
    else k.at(x + 0.05, 0.5, z, x, () => glassRow(k, 1, 1, x > 0 ? "cup" : "tumbler"));
  }
  k.box("carpet#8a7f70", 4.4, 0.012, 2.7, 8, 0, -4.3, { bevel: 0.005 });
  k.at(8.05, 0, -4.3, 0, () => {
    k.box("terrazzo#d9d4ca", 1.2, 0.03, 0.6, 0, 0.37, 0, { bevel: 0.01 });
    for (const s of [-1, 1]) k.box("steel#a88f5e", 0.03, 0.37, 0.5, s * 0.5, 0, 0, { bevel: 0.004 });
    k.at(-0.35, 0.4, 0.05, 0.3, () => newspaper(k));
    k.at(0.3, 0.4, -0.1, 0, () => glassRow(k, 2, 1, "cup"));
    k.at(0.05, 0.4, 0.12, 0.2, () => laptop(k));
  });
  roundTable(k, 6.55, -8.0, 0.26, 0.5);
  k.at(6.6, 0.5, -8, 0, () => glassRow(k, 1, 1, "wine"));
  shadeLamp(k, 10.9, 0, -5.8, 1.5);
  shadeLamp(k, -7.2, 0, -6.2, 1.5);
  roundTable(k, -4.6, -5.35, 0.3, 0.4);
  k.at(-4.6, 0.4, -5.35, 0, () => fruitBowl(k, 12));
  for (const [x, z, l] of [[2.7, -7.2, 2], [11.9, -3.2, 1.5]] as const) k.at(x, 0, z, EAST, () => planter(k, l, 0.42, 0.7));
  k.at(12.6, 0, -9.2, EAST, () => {
    k.box(WALNUT, 4.2, 0.05, 1, 0, 0.71, 0, { bevel: 0.01 });
    for (const s of [-1, 1]) k.box("steel#4a4d50", 0.05, 0.71, 0.9, s * 1.9, 0, 0, { bevel: 0.006 });
    k.box("fabric#5f6c6a", 4, 0.36, 0.05, 0, 0.76, 0, { bevel: 0.012 });
    for (const x of [-1.2, 0.15, 1.4]) shadeLamp(k, x, 0.76, 0.12, 0.42, 5);
    for (const x of [-1.6, 0.9]) k.at(x, 0.76, 0.3, 0.05, () => laptop(k));
    for (const x of [-0.6, 1.1]) k.at(x, 0.76, -0.3, SOUTH, () => laptop(k, "#3a3d40"));
    for (let i = 0; i < 4; i++) k.box("plastic#e4e4df", 0.08, 0.012, 0.08, -1.5 + i, 0.76, 0.02, { bevel: 0.004 });
  });
  k.at(2.4, 0, E - 0.35, SOUTH, () => wasteBin(k, false));
}

function firstCorner(k: Kit) {
  for (const [x0, x1] of [[14.0, 16.0], [17.6, B]] as const) for (let x = x0; x < x1; x += 0.14) k.box(WALNUT, 0.045, 2.5, 0.07, x, 0, -5.5, { bevel: 0.005 });
  for (const [x0, x1] of [[13.95, 16.05], [17.55, B]] as const) for (const y of [0, 2.47]) k.box(WALNUT, x1 - x0, 0.07, 0.1, (x0 + x1) / 2, y, -5.5, { bevel: 0.005 });
  k.print(plateKey("First", 0.5, 0.16, "#3a2a1e", "#e2c88d"), 0.5, 0.16, 15.0, 1.62, -5.462);
  k.box("carpet#6b5a4b", 4.6, 0.012, 4.6, 16.7, 0, -8.6, { bevel: 0.005 });
  for (const z of [-10.3, -7.08]) {
    roundTable(k, 16.5, z, 0.24, 0.52, "wood#6d4c33");
    k.at(16.55, 0.52, z, 0, () => glassRow(k, 1, 1, "wine"));
  }
  shadeLamp(k, 14.5, 0, -11.2, 1.5);
  shadeLamp(k, 19.4, 0, -6.6, 1.5);
  k.at(B - 0.02, 1.35, -8.7, WEST, () => wallAdvert(k, "frozen-lake", 2.2, 1.2));
}

function chairs(stage: Stage) {
  const on = (seats: readonly Seat[]) => seats.map(([x, z, ry]) => [x, Y, z, ry] as const);
  stage.repeat("Quilted armchairs", (k) => loopChair(k), on(LOOP_CHAIRS));
  stage.repeat("Tub chairs", (k) => tubChair(k), on(TUB_CHAIRS.slice(0, 4)));
  stage.repeat("Leather tub chairs", (k) => tubChair(k, "leather#7a4a2c"), on(TUB_CHAIRS.slice(4)));
  stage.repeat("Sofas", (k) => sofa(k, 3, "fabric#a59a88", { worn: 0.25, legs: "steel#a88f5e" }), on(SOFAS));
  stage.repeat("Bar stools", (k) => barStool(k), on(STOOLS));
  stage.repeat("Dining chairs", (k) => diningChair(k), on(TABLES.flatMap(([x, z]): Seat[] => [[x - 0.72, z, EAST], [x + 0.72, z, WEST]])));
  stage.repeat("Desk chairs", (k) => diningChair(k, "leather#33383c", "steel#4a4d50"), on([-10.7, -9.4, -8.1].flatMap((z): Seat[] => [[11.75, z, EAST], [13.45, z, WEST]])));
}

async function loose(stage: Stage) {
  for (const [i, [x, z, h, name]] of ([[2.7, -7.7, 1.15, "potted-plant-01"], [2.7, -6.7, 0.95, "potted-plant-02"], [11.9, -3.2, 1.0, "potted-plant-01"], [B - 0.9, E - 0.5, 1.3, "potted-plant-01"]] as const).entries()) {
    const plant = await model(name, h);
    plant.position.set(x, Y + (z > 0 ? 0.12 : 0.3), z);
    plant.rotation.y = i * 1.9;
    stage.add(plant, `Plant ${i + 1}`);
  }
  for (let i = 0; i < 10; i++) {
    const cake = i > 7;
    const pastry = await model(cake ? "carrot_cake" : "croissant", cake ? 0.075 : 0.055);
    pastry.position.set(-3.34 + (cake ? -0.02 + (i - 8) * 0.2 : (i % 4) * 0.115), Y + 0.932, cake ? 0.04 : 0.06 + Math.floor(i / 4) * 0.11);
    pastry.rotation.y = i * 1.3;
    if (!cake) stage.add(pastry, `Croissant ${i + 1}`);
  }
  const board = screen(1.5, 0.86, flightTable(DEPARTURES.slice(1, 9), "Departures"), { x: 11.2, y: Y + 2.05, z: E - 0.075, ry: SOUTH }, { lit: 0.9, pxPerM: 700 });
  stage.kit.box("plastic#141517", 1.56, 0.92, 0.05, 11.2, Y + 1.59, E - 0.035, { bevel: 0.006 });
  stage.add(board.mesh, "Departures screen");
}
