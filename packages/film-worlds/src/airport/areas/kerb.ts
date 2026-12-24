import * as THREE from "three";

import { type AreaSpec, type Daylight, OUTSIDE, Stage } from "../area";
import { AIRLINE, DEPARTURES, flightTable } from "../flights";
import type { Kit } from "../kit";
import { car, type CarKind, model, scannedBag } from "../models";
import { drawnKey, plateKey } from "../prints";
import { pictogram, text } from "../signs";
import { binStation, domeCamera, downlight } from "../things/building";
import { gelStand, wornFloor } from "../things/clutter";
import { bag, BAGS } from "../things/luggage";
import { stanchion } from "../things/security";
import { beamSeats, checkinDesk, curtainWall, DESK, planter, slidingDoors, terminalPrints, trolley } from "../things/terminal";
import { cityBus, policeCar, taxi } from "../things/vehicles";
import { CHECKIN } from "./checkin";

/**
 * Departures kerb outside the check-in hall, in that hall's own metres: the doors stand in the glass front at z = 24 (x = 9, 12, 36 and 39),
 * the pavement runs to z = 31.5. Traffic keeps right and comes from +x: a drop-off lane, two through lanes, an island with the bus
 * stop, the bus lane, then the car park. The canopy covers everything as far as the island.
 */
export const KERB = { front: CHECKIN.depth, edge: 31.5, lane: 3.4, island: [41.7, 45], far: 49.2, x0: -32, x1: 80, canopy: 7.4, road: -0.16 } as const;

export const KERB_SPEC: AreaSpec = {
  name: "kerb",
  room: { min: [-14, 0, 24], max: [62, 7.2, 46] },
  eye: [24, 1.8, 35],
  spacing: 3.2,
  exposure: { day: 0.95, sunset: 1.15, night: 1.3 },
  live: { centre: [24, 0, 38], radius: 44 },
  outside: {
    day: { ...OUTSIDE.day, haze: { colour: "#b9c6d2", density: 0.0009 } },
    sunset: { ...OUTSIDE.sunset, haze: { colour: "#c98f6a", density: 0.0014 } },
    night: { ...OUTSIDE.night, haze: { colour: "#07090d", density: 0.0014 } },
  },
};

const { front: Z, edge: E, lane: LANE, island: [I0, I1], far: F, x0: X0, x1: X1, canopy: C, road: Y } = KERB;
const [WIDE, MID] = [X1 - X0, (X0 + X1) / 2];
const DOORS = [10.5, 37.5] as const;
const dropOff = E + LANE / 2;

export async function kerbside(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}) {
  terminalPrints();
  const stage = new Stage();
  const k = stage.kit;
  front(k);
  ground(k);
  canopy(k);
  carPark(k);
  signs(k);
  furniture(k);
  await luggage(stage);
  await traffic(stage);
  return stage.finish(renderer, KERB_SPEC, opts);
}

/** Glass front with the lit check-in hall behind it. */
function front(k: Kit) {
  const { width: W, depth: D, roof: R } = CHECKIN;
  // The wall is built looking out of the hall, so its openings are mirrored about x = 24.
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
  for (let x = 2.35; x < W; x += 6) for (let z = 2; z < D; z += 4) for (const s of [-0.32, 0.32]) k.cyl("glow60#fff3e2", 0.075, 0.12, x + s, CHECKIN.truss - 0.12, z, { sides: 18 });
  k.box("paint#22282e", 6.3, 2.75, 0.3, W / 2, 3.55, 14.6, { bevel: 0.012 });
  k.print(drawnKey("kerb_board", { w: 6.1, h: 2.55, lit: 1, pxPerM: 330, draw: flightTable(DEPARTURES.slice(2, 13), "Departures") }), 6.1, 2.55, W / 2, 4.92, 14.76);
  for (const [x0, x1] of [[8, 20], [28, 40]] as const) for (const z of [7.4, 9.6, 11.9]) for (let x = x0; x <= x1; x += 2) k.at(x, 0, z, 0, () => stanchion(k));
}

function ground(k: Kit) {
  // Pavement: 60 cm slabs, a dished channel, granite kerb, tactile strips at the crossings.
  k.floor("slab#a8a59d", X0, Z, X1, E - 0.16, 0);
  for (let x = X0; x < X1; x += 0.6) k.box("rubber#77746d", 0.006, 0.0012, E - Z - 0.2, x, -0.0004, (Z + E) / 2 - 0.1, { bevel: 0 });
  for (let z = Z + 0.6; z < E - 0.2; z += 0.6) k.box("rubber#77746d", WIDE, 0.0012, 0.006, MID, -0.0004, z, { bevel: 0 });
  k.box("steel#6d7072", WIDE, 0.008, 0.14, MID, -0.003, Z + 0.55, { bevel: 0.002 });
  for (const [z, s] of [[E - 0.08, 1], [I0 + 0.08, -1], [I1 - 0.08, 1], [F + 0.08, -1]] as const)
    for (let x = X0; x < X1; x += 1) {
      const low = DOORS.some((d) => Math.abs(x + 0.5 - d) < 2.1);
      k.box("block#b7b4ab", 0.992, low ? 0.03 : 0.17, 0.16, x + 0.5, Y - 0.005, z + s * 0, { bevel: 0.012 });
    }
  k.floor("asphalt#4b4b49", X0, E, X1, I0, Y);
  k.floor("asphalt#4b4b49", X0, I1, X1, F, Y);
  k.floor("slab#a8a59d", X0, I0 + 0.16, X1, I1 - 0.16, -0.002);
  k.floor("slab#a09d95", X0, F + 0.16, X1, F + 30, -0.002);
  const paint = (w: number, d: number, x: number, z: number, colour = "#dcdcd6", ry = 0) => k.box(`paint${colour}`, w, 0.003, d, x, Y + 0.0005, z, { bevel: 0, ry });
  // Drop-off lane line, lane line, edge line, bus lane.
  for (let x = X0; x < X1; x += 2) paint(1, 0.12, x + 0.5, E + LANE);
  for (let x = X0; x < X1; x += 9) paint(3, 0.12, x + 1.5, E + LANE * 2);
  for (const z of [I0 - 0.3, I1 + 0.3]) paint(WIDE, 0.12, MID, z, "#d8a512");
  for (const x of DOORS) {
    // Zebra on a flat-topped hump, with dropped kerbs and studs for blind walkers.
    for (let z = E + 0.5; z < I0 - 0.3; z += 1) paint(4.2, 0.5, x, z + 0.1);
    for (let z = I1 + 0.5; z < F - 0.3; z += 1) paint(4.2, 0.5, x, z + 0.1);
    for (const [z0, n] of [[E - 0.95, 2], [I0 + 0.25, 1], [I1 - 0.6, 1]] as const) for (let r = 0; r < n; r++) for (let i = 0; i < 10; i++) k.box("paint#d8a512", 0.4, 0.012, 0.34, x - 1.89 + i * 0.42, 0, z0 + r * 0.38 + 0.17, { bevel: 0.004 });
    for (const s of [3.4, 5.2]) paint(0.45, 3, x + s, E + LANE * 1.5, "#dcdcd6");
  }
  for (const [words, x, z, w] of [["TAXI", 58, dropOff, 3], ["BUS", 24, (I1 + F) / 2, 2.6], ["SLOW", 64, E + LANE * 1.5, 3]] as const)
    k.print(plateKey(words, w, 1.5, "#4b4b49", "#dcdcd6"), w, 1.5, x, Y + 0.004, z, { rx: -Math.PI / 2, ry: Math.PI / 2 });
  // Oil, tyre marks, patches, gum and stains on the slabs, drains.
  for (let i = 0; i < 26; i++) k.stain("stain_oil", 0.6 + (i % 5) * 0.35, 0.6 + (i % 4) * 0.3, X0 + ((i * 37) % 100) * 1.1, dropOff + ((i * 13) % 7 - 3) * 0.16, Y + 0.006, i);
  for (let i = 0; i < 18; i++) for (const s of [-0.75, 0.75]) k.stain("stain_tyre", 0.6, 14, X0 + ((i * 29) % 100) * 1.1, E + LANE * (0.5 + (i % 3)) + s, Y + 0.005, Math.PI / 2);
  for (const [x, z, w, d] of [[3, E + 5.4, 7, 1.6], [31, E + 8.1, 4, 2.1], [52, I1 + 2.2, 8, 1.2]] as const) k.floor("asphalt#3b3b3a", x, z, x + w, z + d, Y + 0.002);
  for (let x = X0 + 6; x < X1; x += 14) for (const z of [E + 0.25, I1 + 0.25]) {
    k.box("steel#4a4d4f", 0.6, 0.01, 0.4, x, Y - 0.004, z, { bevel: 0.002 });
    for (let i = 0; i < 9; i++) k.box("rubber#0c0d0e", 0.035, 0.002, 0.32, x - 0.24 + i * 0.06, Y + 0.0055, z, { bevel: 0 });
  }
  wornFloor(k, -6, Z + 0.8, 54, E - 0.5, 91, 1);
}

/** Steel canopy on raking columns, soffit of white boards with strip lamps and spots over the pavement. */
function canopy(k: Kit) {
  const z1 = I1 - 0.4;
  k.box("paint#e4e5e1", WIDE, 0.45, z1 - Z + 1.4, MID, C + 0.25, (Z + z1) / 2 + 0.3, { bevel: 0.05 });
  k.box("paint#1d3a5c", WIDE + 0.02, 0.7, 0.12, MID, C + 0.12, z1 + 1, { bevel: 0.01 });
  for (let x = X0; x < X1; x += 0.3) k.box("paint#dfe0dc", 0.285, 0.02, z1 - Z + 1.2, x + 0.15, C + 0.22, (Z + z1) / 2 + 0.3, { bevel: 0.004 });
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

/** Multi-storey car park across the road, with parked cars' shapes left to `traffic`. */
function carPark(k: Kit) {
  const z0 = F + 7;
  for (let level = 0; level < 4; level++) {
    const y = level * 2.9 - 0.36;
    k.box("concrete#a9a7a0", WIDE + 20, 0.35, 18, MID, y, z0 + 9, { bevel: 0.02 });
    if (level) k.box("concrete#bab8b1", WIDE + 20, 1.05, 0.16, MID, y + 0.35, z0 + 0.1, { bevel: 0.01 });
    for (let x = X0 - 6; x < X1 + 8; x += 5) for (const z of [z0 + 3.4, z0 + 10]) k.box("glow9#fff2d8", 1.3, 0.05, 0.13, x, y + 2.76, z, { bevel: 0 });
    if (level) for (let x = X0; x < X1; x += 1.4) k.box("alu#8f9497", 0.05, 1.7, 0.14, x, y + 1.4, z0 + 0.05, { bevel: 0.004 });
  }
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
  // Hung across the pavement, read by people walking along it.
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
  // Gantry over the road, read by drivers coming from +x.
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
  // No stopping plates on the columns, and a crossing sign at each zebra.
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
  // Trolley bay: rails with nested trolleys, fee machine.
  k.at(50.5, 0, Z + 1.8, 0, () => {
    for (const s of [-1, 1]) k.pipe("steel", [[s * 0.45, 0.05, 1.8], [s * 0.45, 0.5, 1.8], [s * 0.45, 0.5, -1.2], [s * 0.45, 0.05, -1.2]], 0.02, { bend: 0.08, sides: 12 });
    k.box("paint#e8a81c", 0.5, 1.6, 0.35, -0.95, 0, 1.2, { bevel: 0.02 });
    k.print(plateKey(["TROLLEYS", "FREE"], 0.44, 0.3, "#15293d", "#ffffff"), 0.44, 0.3, -0.95, 1.32, 1.377);
    k.box("rubber#101112", 0.24, 0.12, 0.02, -0.95, 0.85, 1.38, { bevel: 0.006 });
  });
  // Kerbside bag check: a stand with a scale, tags and a small canopy sign.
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
  // Bus stop on the island: glass shelter, bench, flag.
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

/** Kerb on the driver's right, so every car points to -x. */
const WEST = -Math.PI / 2;

async function traffic(stage: Stage) {
  const put = (o: THREE.Object3D, x: number, z: number, ry = WEST) => {
    o.position.set(x, Y, z);
    o.rotation.y = ry;
  };
  const parked = async (kind: CarKind, colour: string, x: number, z: number, name: string, ry = WEST, y: number = Y) => {
    const c = await car(kind, colour);
    c.position.set(x, y, z);
    c.rotation.y = ry;
    stage.add(c, name);
  };
  await parked("suv", "#23282d", 20.4, dropOff - 0.35, "Black car unloading");
  await parked("sedan", "#b9bec0", 28.6, dropOff - 0.3, "Silver car");
  await parked("minivan", "#23364d", 3.2, dropOff - 0.4, "Family van");
  await parked("hatchback", "#8f1c1c", -5.4, dropOff - 0.3, "Red hatchback");
  for (const [i, x] of [52, 58.2, 64.4].entries()) put(await taxi(stage, 214 + i * 37), x, dropOff - 0.3);
  put(await policeCar(stage), -13, dropOff - 0.2);
  put(await cityBus(stage), 24, I1 + 1.75);
  // Cars in the car park: along the front row of the ground and first floors.
  const colours = ["#c9ccce", "#2a2c30", "#5c6266", "#23364d", "#8f1c1c", "#e2e3e0", "#4b5a3c", "#a9b4ba"];
  const kinds: CarKind[] = ["sedan", "suv", "hatchback", "wagon", "compact", "minivan", "pickup", "coupe"];
  for (let i = 0; i < 22; i++) {
    if (i % 5 === 3) continue;
    await parked(kinds[(i * 3) % 8]!, colours[(i * 5) % 8]!, X0 + 8 + (i % 11) * 7.8 + (i % 2) * 2.6, F + 10.2, "", i % 3 ? 0 : Math.PI, i < 11 ? -0.01 : 2.89);
  }
  // One car and a coach that keep passing in the through lanes.
  const passing = await car("sedan", "#3d4d5c");
  stage.add(passing, "Passing car");
  const coach = await model("bus", 3.05);
  stage.add(coach, "Passing coach");
  stage.tick((t) => {
    put(passing, 92 - ((t * 7.5 + 30) % 136), E + LANE * 1.5);
    put(coach, 100 - ((t * 6.5 + 104) % 156), E + LANE * 2.5);
  });
}
