import * as THREE from "three";

import { type AreaSpec, type BuildOptions, OUTSIDE, Stage } from "../area";
import { AIRLINE, DEPARTURES, flightTable } from "../flights";
import { type Kit, polygon } from "../kit";
import { car, type CarKind, model, scannedBag } from "../models";
import { drawnKey, plateKey } from "../prints";
import { pictogram, text } from "../signs";
import { binStation, domeCamera, downlight } from "../things/building";
import { gelStand, wornFloor } from "../things/clutter";
import { bag, BAGS } from "../things/luggage";
import { ridge } from "../things/airfield";
import { stanchion } from "../things/security";
import { beamSeats, checkinDesk, curtainWall, DESK, planter, slidingDoors, trolley } from "../things/terminal";
import { cityBus, policeCar, taxi } from "../things/vehicles";
import { plant, type Spot, treeLine } from "../things/woods";
import { CHECKIN } from "./checkin";

export const KERB = { front: CHECKIN.depth, edge: 31.5, lane: 3.4, island: [41.7, 45], far: 49.2, x0: -32, x1: 80, canopy: 7.4, road: -0.16 } as const;

export const KERB_SPEC: AreaSpec = {
  name: "kerb",
  room: { min: [-14, 0, 24], max: [62, 7.2, 46] },
  eye: [24, 1.8, 35],
  spacing: 3.2,
  exposure: { day: 2.4, overcast: 2.8, sunset: 2, night: 3 },
  live: { centre: [24, 0, 38], radius: 44 },
  outside: {
    day: { ...OUTSIDE.day, haze: { colour: "#b9c6d2", density: 0.0009 } },
    overcast: OUTSIDE.overcast,
    sunset: { ...OUTSIDE.sunset, haze: { colour: "#c98f6a", density: 0.0014 } },
    night: { ...OUTSIDE.night, haze: { colour: "#07090d", density: 0.0014 } },
  },
};

const { front: Z, edge: E, lane: LANE, island: [I0, I1], far: F, x0: X0, x1: X1, canopy: C, road: Y } = KERB;
const [WIDE, MID] = [X1 - X0, (X0 + X1) / 2];
const DOORS = [10.5, 37.5] as const;
const dropOff = E + LANE / 2;
const ROOFLIGHT = [E + 5.3, E + 7.3] as const;

export async function kerbside(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}) {
  const stage = new Stage();
  const k = stage.kit;
  front(k);
  ground(k);
  canopy(k);
  carPark(k);
  signs(k);
  furniture(k);
  await luggage(stage);
  await traffic(stage, opts.daylight === "night" && !opts.lampsOff);
  beyond(k);
  await plant(stage, renderer, TREES);
  return stage.finish(renderer, KERB_SPEC, opts);
}

const REACH = 420;
const WINGS = [[X0 - 46, X0], [X1, X1 + 46]] as const;
const TREES: readonly Spot[] = ([[1, X1 + 60, 21], [-1, X0 - 60, 22]] as const).flatMap(([s, from, seed]) => [
  ...treeLine(0, REACH - 60, F + 8, 60, seed, -40).map(([x, , z, h]) => [from + s * x, Y, z, h] as const),
  ...treeLine(0, REACH - 60, Z - 4, 60, seed + 2, 40).map(([x, , z, h]) => [from + s * x, Y, z, h] as const),
]);

function beyond(k: Kit) {
  for (const [side, x0, x1] of [[-1, X0 - REACH, X0], [1, X1, X1 + REACH]] as const) {
    const [w, mid] = [x1 - x0, (x0 + x1) / 2];
    for (const [z0, z1] of [[E, I0], [I1, F]] as const) k.floor("asphalt#4b4b49", x0, z0, x1, z1, Y);
    for (const z of [E - 0.08, I0 + 0.08, I1 - 0.08, F + 0.08]) k.box("block#b7b4ab", w, 0.17, 0.16, mid, Y - 0.005, z, { bevel: 0.012 });
    k.floor("grass#4f6b34", x0, I0 + 0.16, x1, I1 - 0.16, -0.02);
    k.floor("slab#a8a59d", x0, E - 2.6, x1, E - 0.16, -0.002);
    k.floor("grass#4f6b34", x0, -500, x1, E - 2.6, -0.02);
    k.floor("grass#4f6b34", x0, F + 0.16, x1, 700, -0.02);
    k.floor("grass#4f6b34", side < 0 ? x0 - 900 : x1, -900, side < 0 ? x0 : x1 + 900, 900, -0.2);
    for (let x = x0; x < x1; x += 9) k.box("paint#dcdcd6", 3, 0.003, 0.12, x + 1.5, Y + 0.0005, E + LANE * 2, { bevel: 0 });
    for (let x = x0; x < x1; x += 3) k.box("paint#dcdcd6", 1.5, 0.003, 0.12, x + 0.75, Y + 0.0005, E + LANE, { bevel: 0 });
    for (const z of [I0 - 0.3, I1 + 0.3]) k.box("paint#d8a512", w, 0.003, 0.12, mid, Y + 0.0005, z, { bevel: 0 });
    for (let i = 0; i < 12; i++) {
      const x = (side < 0 ? x1 : x0) + side * (14 + i * 32);
      k.cyl("steel#8d9295", 0.09, 9, x, 0, (I0 + I1) / 2, { r2: 0.05, sides: 14 });
      for (const s of [-1, 1]) {
        k.box("steel#8d9295", 0.06, 0.06, 1.6, x, 8.9, (I0 + I1) / 2 + s * 0.8, { bevel: 0.01 });
        k.box("paint#5b6063", 0.3, 0.1, 0.7, x, 8.86, (I0 + I1) / 2 + s * 1.7, { bevel: 0.02 });
        k.box("glow40#fff2dd", 0.24, 0.006, 0.5, x, 8.855, (I0 + I1) / 2 + s * 1.7, { bevel: 0 });
      }
    }
  }
  k.floor("grass#4f6b34", X0, F + 25, X1, 700, -0.06);
  for (const [x0, x1] of WINGS) {
    const [w, mid, h, depth] = [x1 - x0, (x0 + x1) / 2, 7.4, Z - 1.2];
    k.box("concrete#bab8b1", w, h, depth, mid, 0, depth / 2, { bevel: 0.03 });
    k.box("paint#5b6165", w + 0.3, 0.5, depth + 0.3, mid, h, depth / 2, { bevel: 0.02 });
    for (const y of [0.9, 4.5]) for (let x = x0 + 1.4; x < x1 - 2; x += 3.2) {
      k.box("paint#4b5257", 2.24, 1.84, 0.06, x + 1, y - 0.02, depth + 0.01, { bevel: 0.006 });
      k.box("glassDark", 2.1, 1.7, 0.03, x + 1, y + 0.05, depth + 0.04, { bevel: 0 });
      k.box("alu#b9bdbd", 2.3, 0.05, 0.16, x + 1, y - 0.07, depth + 0.08, { bevel: 0.006 });
    }
  }
  for (const ry of [Math.PI / 2, -Math.PI / 2, Math.PI]) k.at((X0 + X1) / 2, Y, 40, ry, () => ridge(k, -1100, 80, "#5d6d72", 14 + ry));
}

function front(k: Kit) {
  const { width: W, depth: D, roof: R } = CHECKIN;
  k.at(W / 2, 0, D, Math.PI, () => curtainWall(k, W, R, { module: 1.5, transoms: [3, 5.6], openings: DOORS.map((x) => [W / 2 - x - 3, W / 2 - x + 3, 3]), tie: true }));
  for (const x of DOORS) k.at(x, 0, D, 0, () => {
    for (const s of [-1.5, 1.5]) k.at(s, 0, 0, 0, () => slidingDoors(k, 3, 3, 1.3));
    k.box("mat", 5.4, 0.008, 2, 0, 0, -1.4, { bevel: 0.003 });
    k.box("mat", 5.4, 0.008, 1.4, 0, 0, 1.1, { bevel: 0.003 });
  });
  for (const [x0, x1] of [[X0, 0], [W, X1]] as const) {
    k.box("laminate#d6d4cd", x1 - x0, R, 0.2, (x0 + x1) / 2, 0, D, { bevel: 0 });
    for (let x = x0; x < x1 - 0.1; x += 2) for (const [y, h] of [[0.35, 2.7], [3.08, 2.5], [5.61, 2.5]] as const) k.box("laminate#dddbd4", 1.985, h, 0.03, Math.min(x + 1, x1 - 0.5), y, D + 0.115, { bevel: 0.003 });
    k.box("concrete#a9a7a0", x1 - x0, 0.33, 0.24, (x0 + x1) / 2, 0, D + 0.04, { bevel: 0.01 });
  }
  k.floor("terrazzo#cfccc4", 0, 0, W, D, 0);
  k.box("wall#dcdbd6", W, R, 0.25, W / 2, 0, -0.125, { bevel: 0 });
  k.box("wood#b39470", W, 2.8, 0.03, W / 2, 4.6, 0.015, { bevel: 0 });
  for (const x of [0, W]) k.box("wall#dcdbd6", 0.24, R, D, x, 0, D / 2, { bevel: 0 });
  k.floor("paint#d9dad6", 0, 0, W, D, R - 0.05, true);
  const deskX = (i: number) => W / 2 + (i - (CHECKIN.desks - 1) / 2) * DESK.pitch;
  for (let i = 0; i < CHECKIN.desks; i++) k.at(deskX(i), 0, CHECKIN.deskZ, 0, () => checkinDesk(k, CHECKIN.firstDesk + i));
  k.box("laminate#1d3a5c", deskX(15) - deskX(0) + 3.4, 0.7, 0.34, W / 2, 2.9, CHECKIN.deskZ - 0.75, { bevel: 0.008 });
  for (let i = 0; i < CHECKIN.desks; i++) {
    k.print(plateKey(`CHECK-IN ${String(CHECKIN.firstDesk + i).padStart(2, "0")}`, 1.3, 0.24, "#1d3a5c", "#ffffff"), 1.3, 0.24, deskX(i), 3.3, CHECKIN.deskZ - 0.575);
    k.box("glow1#dfe8ee", 1, 0.54, 0.05, deskX(i), 2.27, CHECKIN.deskZ - 0.73, { bevel: 0.004 });
    k.box("glow40#fff4e4", 1, 0.004, 0.07, deskX(i), 2.897, CHECKIN.deskZ - 0.6, { bevel: 0 });
  }
  for (let x = 2.35; x < W; x += 6) for (let z = 2; z < D; z += 4) for (const s of [-0.32, 0.32]) k.cyl("glow60#fff3e2", 0.075, 0.005, x + s, CHECKIN.truss - 0.124, z, { sides: 18 });
  k.box("paint#22282e", 6.3, 2.75, 0.3, W / 2, 3.55, 14.6, { bevel: 0.012 });
  k.print(drawnKey("kerb_board", { w: 6.1, h: 2.55, lit: 1, pxPerM: 330, draw: flightTable(DEPARTURES.slice(2, 13), "Departures") }), 6.1, 2.55, W / 2, 4.92, 14.76);
  for (const [x0, x1] of [[8, 20], [28, 40]] as const) for (const z of [7.4, 9.6, 11.9]) for (let x = x0; x <= x1; x += 2) k.at(x, 0, z, 0, () => stanchion(k));
}

function ground(k: Kit) {
  k.floor("slab#a8a59d", X0, Z, X1, E - 0.16, 0);
  for (let x = X0; x < X1; x += 0.6) k.box("rubber#77746d", 0.006, 0.0012, E - Z - 0.2, x, -0.0004, (Z + E) / 2 - 0.1, { bevel: 0 });
  for (let z = Z + 0.6; z < E - 0.2; z += 0.6) k.box("rubber#77746d", WIDE, 0.0012, 0.006, MID, -0.0004, z, { bevel: 0 });
  k.box("steel#6d7072", WIDE, 0.008, 0.14, MID, -0.003, Z + 0.55, { bevel: 0.002 });
  for (const [z, s] of [[E - 0.08, 1], [I0 + 0.08, -1], [I1 - 0.08, 1], [F + 0.08, -1]] as const)
    for (let x = X0; x < X1; x += 1) {
      const low = DOORS.some((d) => Math.abs(x + 0.5 - d) < 2.1);
      if (low) k.extrude("block#b7b4ab", polygon([[-0.08, Y - 0.01], [0.08, Y - 0.01], [0.08, Y + 0.025], [-0.08, 0]]), 0.992, { bevel: 0.004, matrix: new THREE.Matrix4().makeRotationY(-s * Math.PI / 2).setPosition(x + 0.5, 0, z) });
      else k.box("block#b7b4ab", 0.992, 0.17, 0.16, x + 0.5, Y - 0.005, z, { bevel: 0.012 });
    }
  for (const [z, s] of [[E, -1], [I0, 1], [I1, -1], [F, 1]] as const) k.box("concrete#6f6d68", WIDE, 0.14, 0.56, MID, Y - 0.12, z + s * 0.28, { bevel: 0 });
  k.floor("asphalt#4b4b49", X0, E, X1, I0, Y);
  k.floor("asphalt#4b4b49", X0, I1, X1, F, Y);
  k.floor("slab#a8a59d", X0, I0 + 0.16, X1, I1 - 0.16, -0.002);
  k.floor("slab#a09d95", X0, F + 0.16, X1, F + 30, -0.002);
  const paint = (w: number, d: number, x: number, z: number, colour = "#dcdcd6", ry = 0) => k.box(`paint${colour}`, w, 0.003, d, x, Y + 0.0005, z, { bevel: 0, ry });
  for (let x = X0; x < X1; x += 2) paint(1, 0.12, x + 0.5, E + LANE);
  for (let x = X0; x < X1; x += 9) paint(3, 0.12, x + 1.5, E + LANE * 2);
  for (const z of [I0 - 0.3, I1 + 0.3]) paint(WIDE, 0.12, MID, z, "#d8a512");
  for (const x of DOORS) {
    for (let z = E + 0.5; z < I0 - 0.3; z += 1) paint(4.2, 0.5, x, z + 0.1);
    for (let z = I1 + 0.5; z < F - 0.3; z += 1) paint(4.2, 0.5, x, z + 0.1);
    for (const [z0, n] of [[E - 0.95, 2], [I0 + 0.25, 1], [I1 - 0.6, 1]] as const) for (let r = 0; r < n; r++) for (let i = 0; i < 10; i++) k.box("paint#d8a512", 0.4, 0.012, 0.34, x - 1.89 + i * 0.42, 0, z0 + r * 0.38 + 0.17, { bevel: 0.004 });
    for (const s of [3.4, 5.2]) paint(0.45, 3, x + s, E + LANE * 1.5, "#dcdcd6");
  }
  for (const [words, x, z, w] of [["TAXI", 58, dropOff, 3], ["BUS", 24, (I1 + F) / 2, 2.6], ["SLOW", 64, E + LANE * 1.5, 3]] as const)
    k.print(plateKey(words, w, 1.5, "#4b4b49", "#dcdcd6"), w, 1.5, x, Y + 0.004, z, { rx: -Math.PI / 2, ry: Math.PI / 2 });
  for (let i = 0; i < 26; i++) k.stain("stain_oil", 0.6 + (i % 5) * 0.35, 0.6 + (i % 4) * 0.3, X0 + ((i * 37) % 100) * 1.1, dropOff + ((i * 13) % 7 - 3) * 0.16, Y + 0.006, i);
  for (let i = 0; i < 18; i++) for (const s of [-0.75, 0.75]) k.stain("stain_tyre", 0.6, 14, X0 + ((i * 29) % 100) * 1.1, E + LANE * (0.5 + (i % 3)) + s, Y + 0.005, Math.PI / 2);
  for (const [x, z, w, d] of [[3, E + 5.4, 7, 1.6], [31, E + 8.1, 4, 2.1], [52, I1 + 2.2, 8, 1.2]] as const) k.floor("asphalt#3b3b3a", x, z, x + w, z + d, Y + 0.002);
  for (let x = X0 + 6; x < X1; x += 14) for (const z of [E + 0.25, I1 + 0.25]) {
    k.box("steel#4a4d4f", 0.6, 0.01, 0.4, x, Y - 0.004, z, { bevel: 0.002 });
    for (let i = 0; i < 9; i++) k.box("rubber#0c0d0e", 0.035, 0.002, 0.32, x - 0.24 + i * 0.06, Y + 0.0055, z, { bevel: 0 });
  }
  wornFloor(k, -6, Z + 0.8, 54, E - 0.5, 91, 1);
}

function canopy(k: Kit) {
  const z1 = I1 - 0.4;
  for (const [a, b] of [[Z - 0.4, ROOFLIGHT[0]], [ROOFLIGHT[1], z1 + 1]] as const) {
    k.box("paint#e4e5e1", WIDE, 0.45, b - a, MID, C + 0.25, (a + b) / 2, { bevel: 0.03 });
    k.box("paint#dfe0dc", WIDE - 0.02, 0.02, b - a - 0.1, MID, C + 0.22, (a + b) / 2, { bevel: 0 });
    for (let x = X0 + 0.6; x < X1 - 0.1; x += 0.6) k.box("paint#84878a", 0.008, 0.001, b - a - 0.1, x, C + 0.2192, (a + b) / 2, { bevel: 0 });
  }
  const [from, to] = ROOFLIGHT;
  k.box("glass#dfe9e8", WIDE, 0.02, to - from + 0.2, MID, C + 0.71, (from + to) / 2, { bevel: 0 });
  for (let x = X0 + 1; x < X1; x += 2) k.box("alu#b9bdbd", 0.05, 0.1, to - from, x, C + 0.6, (from + to) / 2, { bevel: 0.004 });
  k.box("paint#1d3a5c", WIDE + 0.02, 0.7, 0.12, MID, C + 0.12, z1 + 1, { bevel: 0.01 });
  for (let x = -26; x < X1; x += 10) {
    for (const z of [30.4, I0 + 1.65]) {
      k.cyl("paint#5b6165", 0.2, C - 0.6, x, 0, z, { sides: 32, bevel: 0.004 });
      k.lathe("steel", [[0.26, 0], [0.26, 0.02], [0.22, 0.05], [0.2, 0.05]], x, 0, z, { sides: 32 });
      k.box("paint#e8a81c", 0.415, 0.12, 0.415, x, 1.1, z, { bevel: 0.05 });
      for (const s of [-1, 1]) k.pipe("paint#5b6165", [[x, C - 0.7, z], [x + s * 2.2, C + 0.2, z]], 0.09, { sides: 14 });
    }
    k.box("paint#5b6165", 0.22, 0.4, z1 - Z + 0.8, x, C - 0.2, (Z + z1) / 2 + 0.2, { bevel: 0.01 });
  }
  for (let x = -29; x < X1; x += 5) {
    for (const z of [E + 4, E + 8.6]) {
      k.box("alu#b9bdbd", 2.4, 0.07, 0.16, x, C + 0.13, z, { bevel: 0.006 });
      k.box("glow26#fff0da", 2.34, 0.008, 0.12, x, C + 0.124, z, { bevel: 0 });
    }
    for (const dx of [-1.2, 1.2]) for (const z of [Z + 1.6, Z + 4.6]) downlight(k, x + dx, C + 0.219, z, 60);
  }
  for (const x of [4, 24, 44]) domeCamera(k, x, C + 0.2, E - 0.7);
}

function carPark(k: Kit) {
  const z0 = F + 7;
  for (let level = 0; level < 4; level++) {
    const y = level * 2.9 - 0.36;
    k.box("concrete#a9a7a0", WIDE + 20, 0.35, 18, MID, y, z0 + 9, { bevel: 0.02 });
    if (level) k.box("concrete#bab8b1", WIDE + 20, 1.05, 0.16, MID, y + 0.35, z0 + 0.1, { bevel: 0.01 });
    for (let x = X0 - 6; x < X1 + 8; x += 5) for (const z of [z0 + 3.4, z0 + 10]) k.box("glow9#fff2d8", 1.3, 0.05, 0.13, x, y + 2.76, z, { bevel: 0 });
    if (level) for (let x = X0; x < X1; x += 1.4) k.box("alu#8f9497", 0.05, 1.7, 0.14, x, y + 1.4, z0 + 0.05, { bevel: 0.004 });
  }
  k.box("alu#8f9497", WIDE + 20, 0.1, 0.18, MID, 3 * 2.9 + 2.72, z0 + 0.05, { bevel: 0.006 });
  carParkGate(k, 36.5, z0 - 2.4);
  for (let x = X0 - 6; x < X1 + 8; x += 7.8) for (const z of [z0 + 0.6, z0 + 8.6]) k.box("concrete#a9a7a0", 0.45, 11.3, 0.6, x, -0.1, z, { bevel: 0.02 });
  k.box("concrete#8f8d87", WIDE + 20, 11.4, 0.3, MID, 0, z0 + 18);
  k.box("paint#15293d", 8, 1.7, 0.3, 24, 9, z0 - 0.1, { bevel: 0.02 });
  k.print(drawnKey("carpark", { w: 7.8, h: 1.5, lit: 1.2, pxPerM: 160, draw: (c, w, h) => {
    c.fillStyle = "#15293d";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#2a68b8";
    c.fillRect(h * 0.12, h * 0.12, h * 0.76, h * 0.76);
    text(c, "P", h * 0.5, h * 0.54, h * 0.7, { align: "center", weight: 800 });
    text(c, "Short stay  1", h * 1.15, h * 0.54, h * 0.5, { weight: 700, max: w - h * 1.4 });
  } }), 7.8, 1.5, 24, 9.85, z0 - 0.255, { ry: Math.PI });
}

function carParkGate(k: Kit, x: number, z: number) {
  k.box("concrete#a9a7a0", 1.1, 0.14, 4.4, x, 0, z, { bevel: 0.03 });
  for (const s of [-1, 1]) {
    const e = x + s * 0.2;
    k.box("paint#e8a81c", 0.3, 1.05, 0.34, e, 0.14, z + s * 1.3, { bevel: 0.02 });
    k.box("paint#e6e6e1", 3, 0.09, 0.05, x + s * 1.9, 0.98, z + s * 1.3, { bevel: 0.01 });
    for (let i = 0; i < 4; i++) k.box("paint#b51d1d", 0.32, 0.092, 0.052, x + s * (0.9 + i * 0.68), 0.979, z + s * 1.3, { bevel: 0.01 });
    k.box("paint#1f6f9f", 0.34, 1.35, 0.3, e, 0.14, z - s * 0.2, { bevel: 0.03 });
    k.box("glow1.2#cfe6ff", 0.02, 0.12, 0.18, e + s * 0.171, 1.18, z - s * 0.2, { bevel: 0.002 });
    k.box("rubber#17181a", 0.02, 0.05, 0.16, e + s * 0.171, 0.98, z - s * 0.2, { bevel: 0.002 });
    k.cyl("paint#5b6165", 0.05, 2.75, x + s * 3.7, 0, z - 1.6, { sides: 16 });
    k.pipe("rubber#1b1c1e", [[x + s * 0.7, 2.16, z - 1.6], [x + s * 3.5, 2.16, z - 1.6]], 0.05, { sides: 14 });
    for (const d of [0.9, 3.3]) k.cyl("steel", 0.004, 0.46, x + s * d, 2.2, z - 1.6, { sides: 6 });
    k.print(plateKey(s < 0 ? "ENTRANCE" : "EXIT", 1.7, 0.36, "#15293d", "#ffffff"), 1.7, 0.36, x + s * 2, 2.88, z - 1.675, { ry: Math.PI });
    k.print(plateKey("MAX HEIGHT 2.1 m", 1.1, 0.14, "#e8a81c", "#15181b"), 1.1, 0.14, x + s * 2, 2.32, z - 1.655, { ry: Math.PI });
    k.box("rubber#17181a", 1.12, 0.16, 0.02, x + s * 2, 2.24, z - 1.64, { bevel: 0.002 });
  }
  k.box("paint#15293d", 7.6, 0.46, 0.14, x, 2.65, z - 1.6, { bevel: 0.01 });
}

const board = (name: string, w: number, h: number, words: string, sub: string, icon: keyof typeof pictogram, mark = "") =>
  drawnKey(name, { w, h, lit: 1.1, pxPerM: 240, draw: (c, pw, ph) => {
    c.fillStyle = "#15293d";
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = AIRLINE.gold;
    c.fillRect(0, 0, ph, ph);
    if (mark) text(c, mark, ph / 2, ph * 0.54, ph * 0.66, { align: "center", colour: "#15293d", weight: 800 });
    else pictogram[icon]!(c, ph / 2, ph / 2, ph * 0.72, "#15293d");
    text(c, words, ph * 1.22, ph * (sub ? 0.36 : 0.53), ph * 0.36, { weight: 700, max: pw - ph * 1.35 });
    if (sub) text(c, sub, ph * 1.22, ph * 0.74, ph * 0.22, { weight: 500, max: pw - ph * 1.35, colour: "#cfd8e0" });
  } });

function signs(k: Kit) {
  for (const [i, x] of DOORS.entries()) {
    for (const dx of [-5, 5]) for (const s of [-1, 1]) k.at(x + dx, 0, Z + 3.4, (s * Math.PI) / 2, () => {
      if (s > 0) {
        k.box("paint#15293d", 3.3, 0.76, 0.12, 0, 3.5, 0, { bevel: 0.01 });
        for (const e of [-1.3, 1.3]) k.cyl("steel", 0.012, C - 4.05, e, 4.26, 0, { sides: 8 });
      }
      k.print(board(`door_${i}`, 3.2, 0.68, "Departures", i ? "Doors 3-4   Bag drop" : "Doors 1-2   Check-in", "plane", String(i + 1)), 3.2, 0.68, 0, 3.88, 0.062);
    });
    k.box("paint#15293d", 6.1, 0.62, 0.14, x, 3.06, Z + 0.22, { bevel: 0.01 });
    k.print(board(`over_${i}`, 5.9, 0.54, i ? "Doors 3 and 4" : "Doors 1 and 2", "", "plane"), 5.9, 0.54, x, 3.37, Z + 0.292);
  }
  k.box("paint#15293d", 0.2, 1.5, 9.4, 47, 5.4, E + 5.2, { bevel: 0.02 });
  for (const z of [E + 1.4, E + 8.8]) k.cyl("paint#5b6165", 0.05, C - 6.6, 47, 6.8, z, { sides: 12 });
  k.print(drawnKey("gantry", { w: 9.2, h: 1.36, lit: 1.1, pxPerM: 170, draw: (c, w, h) => {
    c.fillStyle = "#15293d";
    c.fillRect(0, 0, w, h);
    for (const [i, [a, b]] of ([["Through traffic", "Car park   Exit"], ["Departures", "Stop here only to unload"]] as const).entries()) {
      text(c, a, w * (0.04 + i * 0.52), h * 0.36, h * 0.32, { weight: 700, max: w * 0.4 });
      text(c, b, w * (0.04 + i * 0.52), h * 0.74, h * 0.19, { weight: 500, max: w * 0.4, colour: i ? AIRLINE.gold : "#cfd8e0" });
      c.save();
      c.translate(w * (0.46 + i * 0.5), h * 0.5);
      c.rotate(Math.PI);
      pictogram.arrow!(c, 0, 0, h * 0.5, "#ffffff");
      c.restore();
    }
    c.fillStyle = "#ffffff";
    c.fillRect(w * 0.5, h * 0.12, w * 0.003, h * 0.76);
  } }), 9.2, 1.36, 47.102, 6.15, E + 5.2, { ry: Math.PI / 2 });
  for (let x = -26; x < X1; x += 20) k.print(drawnKey("no_wait", { w: 0.4, h: 0.6, pxPerM: 700, draw: (c, w, h) => {
    c.fillStyle = "#f2f2ee";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#b51d1d";
    c.lineWidth = w * 0.09;
    c.beginPath();
    c.arc(w / 2, h * 0.33, w * 0.32, 0, 7);
    c.moveTo(w * 0.28, h * 0.18);
    c.lineTo(w * 0.72, h * 0.48);
    c.stroke();
    text(c, "UNLOADING", w / 2, h * 0.73, h * 0.09, { align: "center", colour: "#15181b", weight: 700, max: w * 0.88 });
    text(c, "10 MINUTES", w / 2, h * 0.86, h * 0.09, { align: "center", colour: "#b51d1d", weight: 700, max: w * 0.88 });
  } }), 0.4, 0.6, x, 2, 30.4 + 0.205);
}

function furniture(k: Kit) {
  for (let x = X0 + 1; x < X1; x += 1.8) if (DOORS.every((d) => Math.abs(x - d) > 2.4)) {
    k.cyl("steel#a9aeb0", 0.075, 0.98, x, 0, E - 0.75, { sides: 28, bevel: 0.012 });
    k.cyl("paint#e8a81c", 0.0765, 0.08, x, 0.8, E - 0.75, { sides: 28, bevel: 0 });
  }
  for (const [x, ry] of [[5.2, 0], [16.2, 0], [31.6, 0], [43.4, 0]] as const) k.at(x, 0, Z + 0.62, ry, () => binStation(k));
  for (const x of [19.6, 28.4]) k.at(x, 0, Z + 0.8, 0, () => planter(k, 3, 0.8, 0.5));
  for (const x of [22, 24.6, 26]) if (x !== 24.6) k.at(x, 0, Z + 1.3, 0, () => beamSeats(k, 3, "#4b5155"));
  k.at(2, 0, Z + 0.7, 0, () => gelStand(k));
  k.at(50.5, 0, Z + 1.8, 0, () => {
    for (const s of [-1, 1]) k.pipe("steel", [[s * 0.45, 0.05, 1.8], [s * 0.45, 0.5, 1.8], [s * 0.45, 0.5, -1.2], [s * 0.45, 0.05, -1.2]], 0.02, { bend: 0.08, sides: 12 });
    k.box("paint#e8a81c", 0.5, 1.6, 0.35, -0.95, 0, 1.2, { bevel: 0.02 });
    k.print(plateKey(["TROLLEYS", "FREE"], 0.44, 0.3, "#15293d", "#ffffff"), 0.44, 0.3, -0.95, 1.32, 1.377);
    k.box("rubber#101112", 0.24, 0.12, 0.02, -0.95, 0.85, 1.38, { bevel: 0.006 });
  });
  k.at(28.4, 0, E - 2.4, 0, () => {
    k.box("laminate#1d3a5c", 1.9, 1, 0.6, 0, 0.06, 0, { bevel: 0.012 });
    k.box("laminate#dedbd2", 2, 0.04, 0.7, 0, 1.06, 0, { bevel: 0.008 });
    k.box("steel", 0.8, 0.12, 0.7, 1.55, 0, 0, { bevel: 0.01 });
    k.box("rubber#17181a", 0.74, 0.01, 0.64, 1.55, 0.12, 0, { bevel: 0.002 });
    k.box("plastic#17191b", 0.36, 0.26, 0.03, -0.5, 1.14, 0, { rx: -0.15, bevel: 0.006 });
    k.box("plastic#c9cac6", 0.2, 0.14, 0.24, 0.1, 1.1, 0, { bevel: 0.012 });
    for (const s of [-0.9, 0.9]) k.cyl("steel", 0.02, 1.4, s, 1.1, -0.2, { sides: 12 });
    k.box("paint#15293d", 2, 0.5, 0.08, 0, 2.4, -0.2, { bevel: 0.008 });
    for (const s of [1, -1]) k.print(board("kerb_check", 1.9, 0.42, "Kerbside bag check", "", "bag"), 1.9, 0.42, 0, 2.65, -0.2 + s * 0.042, { ry: s > 0 ? 0 : Math.PI });
  });
  k.at(26, 0, (I0 + I1) / 2, 0, () => {
    for (const x of [-2.4, 0, 2.4]) k.box("paint#4b5257", 0.08, 2.5, 0.08, x, 0, -0.7, { bevel: 0.008 });
    for (const x of [-1.2, 1.2]) k.box("glass#d6e8e4", 2.24, 2, 0.012, x, 0.25, -0.7, { bevel: 0 });
    k.box("paint#4b5257", 5.2, 0.12, 1.7, 0, 2.5, -0.05, { bevel: 0.03 });
    k.box("glow14#fff2dc", 3.6, 0.02, 0.1, 0, 2.485, 0, { bevel: 0 });
    k.box("timber#8f7450", 3.4, 0.05, 0.36, -0.4, 0.45, -0.4, { bevel: 0.01 });
    for (const x of [-1.8, 1]) k.box("paint#4b5257", 0.06, 0.45, 0.3, x, 0, -0.4, { bevel: 0.006 });
    k.cyl("paint#4b5257", 0.035, 3, 3.6, 0, 0.6, { sides: 16 });
    k.box("paint#1f6f9f", 0.05, 0.6, 0.6, 3.6, 2.4, 0.6, { bevel: 0.01 });
    for (const s of [-1, 1]) k.print(plateKey(["BUS", "A1  A4  N9"], 0.56, 0.5, "#1f6f9f", "#ffffff"), 0.56, 0.5, 3.6 + s * 0.026, 2.7, 0.6, { ry: (s * Math.PI) / 2 });
  });
}

async function luggage(stage: Stage) {
  stage.put(await scannedBag("soft-large"), [21.05, 0, 29.6], 2.3, "Large soft case");
  stage.put(await scannedBag("hard"), [28.95, 0, 30.35], 0.5, "Hard case");
  stage.piece("Trolleys in the bay", (t) => {
    for (let i = 0; i < 9; i++) t.at(50.5, 0, Z + 2.9 - i * 0.24, 0, () => trolley(t));
  });
  stage.piece("Loaded trolley", (t) => {
    trolley(t);
    t.at(0, 0.21, -0.08, 0, () => bag(t, { ...BAGS[2]!, seed: 311, tag: false }));
    t.at(0.02, 0.21, 0.24, 0.05, () => bag(t, { ...BAGS[9]!, seed: 312, tag: false }));
  }, [14.6, 0, 28.9], 2.5);
  stage.piece("Bags on the pavement", (b) => {
    b.at(20.4, 0, 30.1, 0.3, () => bag(b, { ...BAGS[0]!, seed: 313, handle: 0.35, tag: false }));
    b.at(20.95, 0, 30.2, 0.1, () => bag(b, { ...BAGS[6]!, seed: 314, tag: false }));
    b.at(29.95, 0.13, E - 2.4, 0.05, () => bag(b, { ...BAGS[5]!, seed: 315 }));
    for (let i = 0; i < 3; i++) b.at(25.8 + i * 0.5, 0, E - 2.7 + (i % 2) * 0.1, i * 0.2 - 0.1, () => bag(b, { ...BAGS[(i * 4 + 1) % 14]!, seed: 316 + i }));
  });
}

const WEST = -Math.PI / 2;

let poolMap: THREE.Texture | null = null;
function poolTexture() {
  if (poolMap) return poolMap;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,0.85)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.35)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  poolMap = new THREE.CanvasTexture(c);
  return poolMap;
}

function carLights(o: THREE.Object3D, halfLen: number, halfWid: number, headY: number, tailY: number) {
  const head = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.9, 2.2) });
  const tail = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.16, 0.08) });
  const box = new THREE.BoxGeometry(1, 1, 1);
  for (const s of [-1, 1]) {
    const h = new THREE.Mesh(box, head);
    h.scale.set(0.34, 0.13, 0.05);
    h.position.set(s * (halfWid - 0.3), headY, halfLen + 0.01);
    o.add(h);
    const t = new THREE.Mesh(box, tail);
    t.scale.set(0.3, 0.11, 0.05);
    t.position.set(s * (halfWid - 0.28), tailY, -halfLen - 0.01);
    o.add(t);
  }
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 5.6),
    new THREE.MeshBasicMaterial({ map: poolTexture(), color: new THREE.Color(0.5, 0.45, 0.34), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(0, 0.015, halfLen + 3.1);
  o.add(pool);
}

async function traffic(stage: Stage, night: boolean) {
  const put = (o: THREE.Object3D, x: number, z: number, ry = WEST) => {
    o.position.set(x, Y, z);
    o.rotation.y = ry;
  };
  const parked = async (kind: CarKind, colour: string, x: number, z: number, name: string, ry = WEST, y: number = Y) => {
    const c = await car(kind, colour);
    c.position.set(x, y, z);
    c.rotation.y = ry;
    stage.add(c, name);
    return c;
  };
  const lit = async (kind: CarKind, colour: string, x: number, z: number, name: string, halfLen = 2.25, halfWid = 0.92, headY = 0.68, tailY = 0.82) => {
    const c = await parked(kind, colour, x, z, name);
    if (night) carLights(c, halfLen, halfWid, headY, tailY);
  };
  await lit("suv", "#23282d", 20.4, dropOff - 0.35, "Black car unloading", 2.35, 0.95, 0.82, 0.95);
  await lit("sedan", "#b9bec0", 28.6, dropOff - 0.3, "Silver car");
  await lit("minivan", "#23364d", 3.2, dropOff - 0.4, "Family van", 2.45, 0.98, 0.78, 0.95);
  await lit("hatchback", "#8f1c1c", -5.4, dropOff - 0.3, "Red hatchback", 2.05, 0.88, 0.68, 0.82);
  for (const [i, x] of [52, 58.2, 64.4].entries()) {
    const t = await taxi(stage, 214 + i * 37);
    put(t, x, dropOff - 0.3);
    if (night) carLights(t, 2.25, 0.92, 0.68, 0.82);
  }
  const police = await policeCar(stage);
  put(police, -13, dropOff - 0.2);
  if (night) carLights(police, 2.35, 0.95, 0.82, 0.95);
  const bus = await cityBus(stage);
  put(bus, 24, I1 + 1.75);
  if (night) carLights(bus, 5.8, 1.25, 0.75, 1.0);
  const colours = ["#c9ccce", "#2a2c30", "#5c6266", "#23364d", "#8f1c1c", "#e2e3e0", "#4b5a3c", "#a9b4ba"];
  const kinds: CarKind[] = ["sedan", "suv", "hatchback", "wagon", "compact", "minivan", "pickup", "coupe"];
  for (let i = 0; i < 22; i++) {
    if (i % 5 === 3) continue;
    await parked(kinds[(i * 3) % 8]!, colours[(i * 5) % 8]!, X0 + 8 + (i % 11) * 7.8 + (i % 2) * 2.6, F + 10.2, "", i % 3 ? 0 : Math.PI, i < 11 ? -0.01 : 2.89);
  }
  const passing = [await car("sedan", "#3d4d5c"), await car("suv", "#8f9497"), await car("hatchback", "#22303c")];
  for (const c of passing) {
    stage.add(c, "Passing car");
    if (night) carLights(c, 2.25, 0.92, 0.68, 0.82);
  }
  const coach = await model("bus", 3.05);
  stage.add(coach, "Passing coach");
  if (night) carLights(coach, 5.8, 1.25, 0.75, 1.0);
  stage.tick((t) => {
    for (const [i, c] of passing.entries()) put(c, 320 - ((t * 7.5 + 258 + i * 197) % 590), E + LANE * 1.5);
    put(coach, 320 - ((t * 6.5 + 324) % 590), E + LANE * 2.5);
  });
}
