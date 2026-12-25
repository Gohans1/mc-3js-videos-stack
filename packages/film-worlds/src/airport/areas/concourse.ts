import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type AreaSpec, type Daylight, OUTSIDE, Stage } from "../area";
import { AIRLINE, DEPARTURES, flightTable } from "../flights";
import type { Kit } from "../kit";
import { model } from "../models";
import { drawnKey, plateKey } from "../prints";
import { panel, pictogram, screen, text } from "../signs";
import { AIRCRAFT, airliner, DOORS } from "../things/aircraft";
import { ridge } from "../things/airfield";
import { binStation, domeCamera, downlight, fireExtinguisher, glassScreen, serviceDoor, skirting, sprinkler } from "../things/building";
import { baggageCart, cone } from "../things/carts";
import { gelStand, wornFloor } from "../things/clutter";
import { groundPower, jetBridge, lightMast } from "../things/ramp";
import { beamSeats, curtainWall, lightBox, planter, slidingDoors, terminalPrints } from "../things/terminal";
import { defibrillator, escalator, escalatorTrack, liftDoors, movingWalk, waterFountain } from "../things/walkways";
import { plant, type Spot, treeLine } from "../things/woods";
import { entrySeen } from "./apron";

export const PIER = {
  width: 18,
  length: 72,
  floor: 5.4,
  ceiling: 4.8,
  walks: [6.3, 8.35],
  walk: [12, 50],
  stairs: [12.3, 14.15],
  stairsFrom: 52.5,
  gates: [{ z: 14, name: "14", plane: 27 }, { z: 56, name: "16", plane: 69 }],
  lifts: [60.4, 63],
} as const;

export const CONCOURSE_SPEC: AreaSpec = {
  name: "concourse",
  room: { min: [0, PIER.floor, 0], max: [PIER.width, PIER.floor + PIER.ceiling, PIER.length] },
  probes: { min: [0, 0, 0], max: [PIER.width, PIER.floor + PIER.ceiling, PIER.length] },
  floor: PIER.floor,
  eye: [4, PIER.floor + 1.8, 30],
  spacing: 2.6,
  far: 3000,
  exposure: { day: 1.3, sunset: 1.4, night: 1.5 },
  live: { centre: [0, 5, 36], radius: 52 },
  outside: {
    day: { ...OUTSIDE.day, haze: { colour: "#b9c6d2", density: 0.0006 } },
    sunset: { ...OUTSIDE.sunset, haze: { colour: "#c98f6a", density: 0.0009 } },
    night: { ...OUTSIDE.night, haze: { colour: "#07090d", density: 0.0008 } },
  },
};

const { width: W, length: L, floor: Y, ceiling: C, stairs: STAIRS, stairsFrom: S0 } = PIER;
const RUN = escalatorTrack(Y).run;
const WELL = { x0: 11.34, x1: 15.1, z0: S0 + 1.3, z1: S0 + 11.6 } as const;
const PLANES = [-15, 27, 69] as const;
const NOSE = -15;

export async function concourse(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}) {
  terminalPrints();
  const stage = new Stage();
  const k = stage.kit;
  k.at(0, Y, 0, 0, () => {
    floorTiles(k);
    shell(k);
    ceiling(k);
    gates(k);
    rightWall(k);
  });
  below(k);
  outside(k);
  for (const [i, x] of PIER.walks.entries()) await movingWalk(stage, k, `Moving walkway ${i + 1}`, [x, Y, PIER.walk[0]], 0, PIER.walk[1] - PIER.walk[0], i ? -0.5 : 0.5);
  for (const [i, x] of STAIRS.entries()) await escalator(stage, k, `Escalator ${i ? "up" : "down"}`, [x, 0, S0 + RUN], Math.PI, Y, i ? 0.5 : -0.5);
  for (const z of PIER.lifts) liftDoors(stage, k, [W - 0.05, Y, z], -Math.PI / 2);
  seats(stage);
  await furnish(stage);
  await plant(stage, renderer, TREES);
  return stage.finish(renderer, CONCOURSE_SPEC, opts);
}

const TREES: readonly Spot[] = [...treeLine(-420, 420, 0, 210, 12).map(([x, y, z, h]) => [z - 380, y, x, h] as const), ...treeLine(-380, 200, -420, 160, 19)];

function floorTiles(k: Kit) {
  const pale = "terrazzo#d2cabb";
  const { x0, x1, z0, z1 } = WELL;
  k.floor(pale, 0, 0, W, z0, 0);
  k.floor(pale, 0, z0, x0, z1, 0);
  k.floor(pale, x1, z0, W, z1, 0);
  k.floor(pale, 0, z1, W, L + 8, 0);
  for (let z = 0.6; z < L; z += 0.6) {
    const cut = z > z0 && z < z1;
    k.box("rubber#8a8478", cut ? x0 : W, 0.0012, 0.003, cut ? x0 / 2 : W / 2, -0.0004, z, { bevel: 0 });
    if (cut) k.box("rubber#8a8478", W - x1, 0.0012, 0.003, (W + x1) / 2, -0.0004, z, { bevel: 0 });
  }
  const random = mulberry32(40);
  const taken = new Set<string>();
  for (let row = 0; row < L / 0.6; row++) {
    const shift = row % 2 ? 0.6 : 0;
    for (let x = shift; x < W; x += 1.2) {
      const z = row * 0.6 + 0.3;
      if (x > x0 - 0.1 && x < x1 && z > z0 - 0.6 && z < z1 + 0.6) continue;
      k.box("rubber#8a8478", 0.003, 0.0012, 0.6, x, -0.0004, z, { bevel: 0 });
      if (random() > 0.055 || taken.has(`${row - 1}`) && random() > 0.5) continue;
      if (x > W - 1.3 || (x > 5 && x < 9.6 && z > 10 && z < 52)) continue;
      taken.add(`${row}`);
      k.box(random() > 0.4 ? "terrazzo#5b463b" : "terrazzo#8b7a68", 1.196, 0.0014, 0.596, x + 0.6, -0.0006, z, { bevel: 0 });
    }
  }
  for (const x of [4.05, 4.12, 4.19, 4.26]) k.box("rubber#3d3b38", 0.034, 0.004, L - 4, x, -0.0005, L / 2, { bevel: 0.0015 });
  wornFloor(k, 2, 4, 5, 68, 51, 0.5);
  wornFloor(k, 10, 4, 16, 50, 52, 0.5);
}

function shell(k: Kit) {
  k.at(0, 0, L / 2, Math.PI / 2, () =>
    curtainWall(k, L, C, { module: 2, transoms: [2.8], sill: 0.4, frame: "paint#6b7478", tie: true, openings: PIER.gates.map((g) => [L / 2 - g.z - 1.99, L / 2 - g.z + 1.99, 2.8] as [number, number, number]) }),
  );
  k.at(W / 2, 0, 0, 0, () => curtainWall(k, W, C, { module: 2, transoms: [2.8], sill: 0.4, frame: "paint#6b7478", tie: true }));
  k.wall("wall#dcd9d1", 0, L, W, L, 0, C + 0.6, 0.24, [{ u0: 2, u1: 11, v0: 0, v1: 3 }]);
  k.box("wood#a98f6c", W, 3.2, 0.1, W / 2, 0, L + 7.9);
  k.floor("paint#e0dfda", 0, L, W, L + 8, 3.1, true);
  for (const x of [3.5, 6.5, 9.5]) for (const z of [L + 2, L + 5]) downlight(k, x, 3.09, z, 120);
  for (const x of [2, 11]) k.box("steel", 0.03, 3, 0.3, x, 0, L, { bevel: 0.002 });
  k.box("laminate#1d3a5c", 9.2, 0.16, 0.3, 6.5, 2.92, L, { bevel: 0.006 });
  for (const [a, b] of [[0, 2], [11, W]] as const) for (let x = a; x < b - 0.05; x += 1.5) k.box("laminate#e3e1da", Math.min(1.49, b - x - 0.01), C - 0.14, 0.02, x + Math.min(1.5, b - x) / 2, 0.12, L - 0.131, { bevel: 0.002 });
  for (const z of [6, 18, 30, 42, 54, 66]) column(k, 2.5, z);
}

function column(k: Kit, x: number, z: number) {
  k.cyl("paint#c3cdd0", 0.46, C - 1.35, x, 1.35, z, { sides: 64, bevel: 0 });
  for (const a of [0.4, 0.4 + Math.PI]) k.box("rubber#50575a", 0.006, C - 1.4, 0.012, x + Math.cos(a) * 0.4592, 1.36, z + Math.sin(a) * 0.4592, { ry: -a, bevel: 0 });
  k.lathe("steel", [[0.5, 0], [0.5, 1.33], [0.485, 1.35], [0.45, 1.35]], x, 0, z, { sides: 72 });
  k.lathe("steel#8f9496", [[0.56, 0.11], [0.585, 0.135], [0.56, 0.16], [0.535, 0.135], [0.56, 0.11]], x, 0, z, { sides: 72 });
}

function ceiling(k: Kit) {
  k.floor("paint#dfe0dc", 0, 0, W, L + 0.1, C, true);
  const pitch = 1.8;
  const step = pitch * Math.sin(Math.PI / 3);
  const black = "rubber#191b1c";
  const rows = Math.floor(L / step);
  for (let r = 0; r <= rows; r++) k.box(black, W, 0.004, 0.022, W / 2, C - 0.003, r * step, { bevel: 0 });
  for (let r = 0; r < rows; r++)
    for (let i = -1; i <= W / pitch + 1; i++) {
      const x = i * pitch + (r % 2 ? pitch / 2 : 0);
      for (const s of [-1, 1]) {
        const mid = x + (s * pitch) / 4;
        if (mid < 0.45 || mid > W - 0.45) continue;
        k.box(black, 0.022, 0.004, pitch, mid, C - 0.003, (r + 0.5) * step, { ry: s * (Math.PI / 6), bevel: 0 });
      }
      if (x > 0.1 && x < W - 0.1) k.cyl(black, 0.085, 0.004, x, C - 0.0045, r * step, { sides: 6, bevel: 0 });
    }
  for (const x of [1.35, 4.05, 6.75, 9.45, 12.15, 14.85]) for (let r = 1; r < rows; r += 3) downlight(k, x + (r % 2 ? 0 : 0.9), C - 0.004, (r + 0.5) * step - 0.25, 95);
  k.box("wall#dfddd6", 0.5, 0.42, L, W - 0.5, C - 0.42, L / 2, { bevel: 0.01 });
  k.box("glow26#ffd9a4", 0.1, 0.006, L - 1, W - 0.16, C - 0.38, L / 2, { bevel: 0 });
  for (const [x, z] of [[4.9, 10], [4.9, 34], [12.6, 22], [12.6, 46], [6, 66]] as const) domeCamera(k, x, C - 0.002, z);
  for (let z = 4; z < L; z += 7) for (const x of [3.2, 10.9]) sprinkler(k, x, C, z);
}

function gates(k: Kit) {
  for (const { z, name } of PIER.gates) {
    k.at(0, 0, z, Math.PI / 2, () => {
      slidingDoors(k, 3.98, 2.78, 1.6);
      k.box("mat", 3.2, 0.01, 1.5, 0, 0, 1.2, { bevel: 0.003 });
    });
    k.at(4.95, 0, z - 3.4, 0, () => {
      k.box("paint#1d3a5c", 0.72, 3.5, 0.34, 0, 0, 0, { bevel: 0.02 });
      for (const s of [1, -1]) k.print(plateKey(name, 0.66, 0.66, AIRLINE.gold, "#15202b"), 0.66, 0.66, 0, 3.08, s * 0.1705, { ry: s > 0 ? 0 : Math.PI });
      k.box("steel", 0.76, 0.12, 0.38, 0, 0, 0, { bevel: 0.006 });
    });
    k.at(1.5, 0, z - 3.6, Math.PI / 2, () => {
      k.box("laminate#e9e9e4", 1.9, 1.04, 0.05, 0, 0.06, 0.3, { bevel: 0.004 });
      k.box("laminate#1d3a5c", 1.91, 0.3, 0.02, 0, 0.42, 0.332, { bevel: 0.003 });
      for (const s of [-1, 1]) k.box("laminate#e9e9e4", 0.04, 1.04, 0.62, s * 0.93, 0.06, 0, { bevel: 0.004 });
      k.box("laminate#cdcdc8", 1.84, 0.03, 0.56, 0, 0.78, 0, { bevel: 0.005 });
      k.box("steel", 1.96, 0.035, 0.3, 0, 1.1, 0.24, { bevel: 0.01 });
      k.box("steel", 1.84, 0.08, 0.5, 0, 0, 0);
      k.box("plastic#1b1c1e", 0.5, 0.31, 0.03, 0.2, 0.95, -0.02, { rx: -0.12, bevel: 0.006 });
      k.box("plastic#1b1c1e", 0.05, 0.16, 0.03, 0.2, 0.81, 0);
      k.print("print_drawn_agent_screen", 0.47, 0.28, 0.2, 1.112, -0.037, { ry: Math.PI, rx: 0.12 });
      k.box("plastic#26282b", 0.43, 0.018, 0.14, 0.2, 0.81, -0.2, { bevel: 0.004 });
    });
  }
}

function rightWall(k: Kit) {
  const holes = [
    { u0: 40, u1: 43, v0: 0, v1: 2.7 },
    ...PIER.lifts.map((z) => ({ u0: z - 0.6, u1: z + 0.6, v0: 0, v1: 2.16 })),
  ];
  k.wall("wall#dcd9d1", W + 0.14, 0, W + 0.14, L, 0, C + 0.5, 0.24, holes);
  for (const z of PIER.lifts) k.box("rubber#0d0e0f", 0.1, 2.4, 1.6, W + 0.3, 0, z, { bevel: 0 });
  for (let z = 0; z < L - 0.1; z += 1.5) {
    const mid = z + 0.75;
    if (mid > 40 && mid < 43) {
      k.box("laminate#e3e1da", 0.02, C - 2.75 - 0.42, 1.49, W + 0.008, 2.73, mid, { bevel: 0.002 });
      continue;
    }
    if (mid > 59 && mid < 64.5) continue;
    for (const [y, h] of [[0.12, 1.1], [1.225, 3.13]] as const) k.box("laminate#e3e1da", 0.02, h, 1.49, W + 0.008, y, mid, { bevel: 0.002 });
  }
  for (const [y, h, a, b] of [[0, C - 0.42, 59.0, 59.8], [0, C - 0.42, 61.0, 62.4], [0, C - 0.42, 63.6, 64.5]] as const) k.box("steel#a5aaac", 0.02, h, b - a, W + 0.008, y, (a + b) / 2, { bevel: 0.002 });
  for (const z of PIER.lifts) k.box("steel#a5aaac", 0.02, C - 0.42 - 2.16, 1.2, W + 0.008, 2.16, z, { bevel: 0.002 });
  skirting(k, "steel", W - 0.03, 0, W - 0.03, 40, 0.12);
  skirting(k, "steel", W - 0.03, 43, W - 0.03, 59, 0.12);
  skirting(k, "steel", W - 0.03, 64.5, W - 0.03, L, 0.12);
  k.box("rubber#6d6f70", 0.045, 0.1, 36, W - 0.03, 0.86, 20, { bevel: 0.012 });
  k.floor("terrazzo#bdb7ab", W, 40, W + 5, 43, 0);
  k.floor("paint#e0dfda", W, 40, W + 5, 43, 2.72, true);
  k.box("wall#7d9296", 0.1, 2.8, 3, W + 5, 0, 41.5, { bevel: 0 });
  for (const z of [40, 43]) k.box("wall#d3d6d4", 5, 2.8, 0.1, W + 2.5, 0, z + (z < 41 ? -0.05 : 0.05), { bevel: 0 });
  for (const x of [W + 1.4, W + 3.4]) downlight(k, x, 2.71, 41.5, 90);
  for (const z of [40, 43]) k.box("steel", 0.3, 2.7, 0.03, W + 0.12, 0, z, { bevel: 0.002 });
  k.at(W - 0.012, 1.05, 38.6, -Math.PI / 2, () => defibrillator(k));
  k.at(W - 0.012, 0, 44.4, -Math.PI / 2, () => waterFountain(k));
  k.at(W - 0.16, 0.14, 37.6, -Math.PI / 2, () => fireExtinguisher(k));
  serviceDoor(k, W - 0.06, 49, { ry: -Math.PI / 2, colour: "#cfcdc6" });
}

function below(k: Kit) {
  const [x0, x1, z0, z1, h] = [6, W + 0.4, 46, 84, Y - 0.7];
  k.floor("terrazzo#cfc8ba", x0, z0, x1, z1, 0);
  for (let z = z0 + 0.6; z < z1; z += 0.6) k.box("rubber#8a8478", x1 - x0, 0.0012, 0.003, (x0 + x1) / 2, -0.0004, z, { bevel: 0 });
  for (let x = x0; x < x1; x += 1.2) k.box("rubber#8a8478", 0.003, 0.0012, z1 - z0, x, -0.0004, (z0 + z1) / 2, { bevel: 0 });
  k.box("laminate#d9d6cd", 0.1, Y, z1 - z0, x0, 0, (z0 + z1) / 2, { bevel: 0 });
  k.box("laminate#d9d6cd", 0.1, Y, z1 - z0, x1, 0, (z0 + z1) / 2, { bevel: 0 });
  k.box("laminate#22344a", x1 - x0, Y, 0.1, (x0 + x1) / 2, 0, z0, { bevel: 0 });
  k.box("wood#a98f6c", x1 - x0, Y, 0.1, (x0 + x1) / 2, 0, z1, { bevel: 0 });
  const w = WELL;
  for (const [a, b, c, d] of [[x0, z0, x1, w.z0], [x0, w.z0, w.x0, w.z1], [w.x1, w.z0, x1, w.z1], [x0, w.z1, x1, z1]] as const) k.floor("paint#dfdfda", a, b, c, d, h, true);
  for (const z of [w.z0, w.z1]) k.box("steel#a5aaac", w.x1 - w.x0, 0.72, 0.03, (w.x0 + w.x1) / 2, h, z, { bevel: 0.002 });
  for (const x of [w.x0, w.x1]) k.box("steel#a5aaac", 0.03, 0.72, w.z1 - w.z0, x, h, (w.z0 + w.z1) / 2, { bevel: 0.002 });
  for (let z = w.z1 + 1.4; z < z1; z += 2.6) for (const x of [8, 10.6, 13.2, 15.8]) downlight(k, x, h - 0.002, z, 110);
  for (let z = z0 + 1.4; z < w.z1; z += 2.6) for (const x of [8, 9.9, 16.6]) downlight(k, x, h - 0.002, z, 110);
  k.at((w.x0 + w.x1) / 2, Y, w.z1, 0, () => glassScreen(k, w.x1 - w.x0, 1.12));
  for (const x of [w.x0, w.x1]) k.at(x, Y, (w.z0 + w.z1) / 2, Math.PI / 2, () => glassScreen(k, w.z1 - w.z0, 1.12));
}

function outside(k: Kit) {
  k.floor("slab#a09e97", -96, -140, 0, 190, -0.01);
  k.floor("slab#a09e97", 0, -140, W, -0.1, -0.01);
  k.floor("asphalt#55554f", -170, -900, -146, 900, -0.02);
  k.floor("asphalt#5a5a55", -146, -140, -96, 190, -0.015);
  k.box("paint#d8a512", 0.2, 0.004, 1800, -158, -0.02, 0, { bevel: 0 });
  k.floor("grass", -900, -900, 900, 900, -0.06);
  k.box("wall#c8c6bf", 0.3, Y, L, 0.05, -0.4, L / 2, { bevel: 0 });
  k.box("wall#c8c6bf", W, Y, 0.3, W / 2, -0.4, 0.05, { bevel: 0 });
  k.with(new THREE.Matrix4().makeRotationY(Math.PI / 2), () => {
    ridge(k, -900, 60, "#4c5a4b", 4);
    ridge(k, -1200, 120, "#5d6d72", 11);
  });
  ridge(k, -1050, 90, "#54645f", 6);
  const door = DOORS.l1;
  for (const [i, z] of PLANES.entries()) {
    k.at(NOSE, 0, z, -Math.PI / 2, () => {
      airliner(k);
      entrySeen(k);
    });
    k.box("paint#d8a512", 62, 0.004, 0.2, NOSE - 26, 0, z, { bevel: 0 });
    for (const s of [-1, 1]) k.box("paint#b3241f", 60, 0.004, 0.15, NOSE - 25, 0, z + s * 20.5, { bevel: 0 });
    const gate = z - 13;
    jetBridge(k, [-0.4, 5.2, gate], [-7, 4.45, gate], [NOSE - (door.s0 + door.s1) / 2, door.y0, z - 1.72]);
    k.at(NOSE + 2.4, 0, z + 4.2, 0.2, () => groundPower(k));
    for (const s of [-1, 1]) k.at(NOSE - AIRCRAFT.main - 3, 0, z + s * 18.6, 0, () => cone(k));
    for (let n = 0; n < 3; n++) k.at(NOSE - 8 - n * 3.7, 0, z + 8.5 + (i % 2), 0, () => baggageCart(k, { covered: n > 0, number: 360 + i * 10 + n }));
  }
  for (const z of [-34, 6.6, 48.6, 91]) k.at(-7, 0, z, Math.PI / 2, () => lightMast(k));
}

const ISLANDS = [4.5, 9.5, 19.5, 24.5, 31, 47.6] as const;

function seats(stage: Stage) {
  stage.repeat("Pier seats", (k) => beamSeats(k, 5, "#8d2a2a"), [
    ...ISLANDS.flatMap((z) => [[13.5, Y, z, Math.PI / 2] as const, [12.75, Y, z, -Math.PI / 2] as const]).filter(([, , z]) => z < 50),
    ...[22.2, 35.5, 39.6, 46].map((z) => [1.15, Y, z, Math.PI / 2] as const),
  ]);
}

async function furnish(stage: Stage) {
  const k = stage.kit;
  k.at(0, Y, 0, 0, () => {
    for (const [x, z, ry] of [[17.5, 34.6, -Math.PI / 2], [11.2, 51.4, 0], [4.6, 52.6, Math.PI / 2]] as const) k.at(x, 0, z, ry, () => binStation(k));
    k.at(17.3, 0, 46.4, 0, () => gelStand(k));
    for (const [x, z, w] of [[13.1, 14.5, 1.7], [13.1, 27.8, 1.7]] as const) k.at(x, 0, z, 0, () => planter(k, w, 0.8, 0.52));
    for (const [x, z, key] of [[16.4, 12, PEAKS], [16.4, 30, SAILS]] as const) k.at(x, 0, z, 0, () => lightBox(k, key));
  });
  for (const [i, [x, z, h, name]] of ([[12.7, 14.5, 1.35, "potted-plant-01"], [13.5, 14.5, 0.9, "potted-plant-02"], [12.8, 27.8, 1.4, "potted-plant-01"], [13.6, 27.8, 0.95, "potted-plant-02"]] as const).entries()) {
    const green = await model(name, h);
    green.position.set(x, Y + 0.12, z);
    green.rotation.y = i * 1.9;
    stage.add(green, `Plant ${i + 1}`);
  }
  signs(stage);
}

const PEAKS = drawnKey("ad_glacier", { w: 1.2, h: 1.8, lit: 1.3, pxPerM: 420, draw: (c, w, h) => {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#1c4f86");
  g.addColorStop(0.6, "#9cc6de");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 4; i++) {
    c.fillStyle = ["#dfeaf0", "#a7bfcd", "#5d7d90", "#23414f"][i]!;
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w; x += w / 40) c.lineTo(x, h * (0.5 + i * 0.11) - Math.abs(Math.sin((x / w) * (3 + i) + i * 1.7)) * h * 0.14 - Math.sin((x / w) * 31 + i) * h * 0.008);
    c.lineTo(w, h);
    c.fill();
  }
  text(c, "Vantry Alps", w * 0.08, h * 0.12, h * 0.075, { weight: 700 });
  text(c, "First snow, first flight", w * 0.08, h * 0.19, h * 0.032, { weight: 400 });
} });

const SAILS = drawnKey("ad_bank", { w: 1.2, h: 1.8, lit: 1.3, pxPerM: 420, draw: (c, w, h) => {
  c.fillStyle = "#e9e2d3";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#c2452d";
  c.beginPath();
  c.arc(w * 0.66, h * 0.44, w * 0.3, 0, 7);
  c.fill();
  c.fillStyle = "#1c2f3c";
  c.beginPath();
  for (const [x, y] of [[0.2, 0.72], [0.62, 0.24], [0.62, 0.72]]) c.lineTo(x! * w, y! * h);
  c.fill();
  c.fillStyle = "#3d6474";
  c.fillRect(0, h * 0.74, w, h * 0.26);
  text(c, "Your money, home before you", w * 0.08, h * 0.83, h * 0.036, { weight: 700, max: w * 0.84 });
  text(c, "COLBOURNE SAVINGS", w * 0.08, h * 0.9, h * 0.03, { weight: 400 });
} });

function signs(stage: Stage) {
  const k = stage.kit;
  const hang = (x: number, z: number, w: number, lines: readonly (readonly [string, string])[], name: string, ry = 0) => {
    const h = lines.length * 0.34 + 0.08;
    const y = Y + 2.72;
    k.at(x, 0, z, ry, () => {
      k.box("paint#15293d", w + 0.08, h + 0.06, 0.14, 0, y - 0.03, 0, { bevel: 0.01 });
      for (const s of [-1, 1]) k.cyl("alu", 0.011, Y + C - y - h, s * w * 0.4, y + h, 0, { sides: 8 });
    });
    for (const s of [1, -1]) {
      const at = new THREE.Vector3(0, y + h / 2, s * 0.072).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
      stage.add(panel(w, h, (c, pw, ph) => {
        c.fillStyle = "#15293d";
        c.fillRect(0, 0, pw, ph);
        const row = ph / lines.length;
        for (const [i, [icon, words]] of lines.entries()) {
          c.fillStyle = AIRLINE.gold;
          c.fillRect(row * 0.1, row * (i + 0.1), row * 0.8, row * 0.8);
          pictogram[icon]!(c, row * 0.5, row * (i + 0.5), row * 0.58, "#15293d");
          text(c, words, row * 1.15, row * (i + 0.53), row * 0.52, { weight: 600, max: pw - row * 1.4 });
        }
      }, { x: x + at.x, y: at.y, z: z + at.z, ry: ry + (s > 0 ? 0 : Math.PI) }, { lit: 0.95, pxPerM: 300 }), `Sign: ${name}`);
    }
  };
  hang(5.2, 53.4, 3.2, [["plane", "Gates 14 to 18"], ["arrow", "Moving walkway"]], "gates");
  hang(13.2, 51.2, 3.4, [["bag", "Baggage reclaim"], ["person", "Passport control"]], "arrivals");
  hang(12.4, 9, 3, [["plane", "Gate 14"], ["person", "Toilets"]], "gate 14");
  const board = screen(2.3, 1.35, flightTable(DEPARTURES.slice(1, 10), "Departures"), { x: 14.6, y: Y + 3.25, z: 40.08 }, { lit: 0.95, pxPerM: 460 });
  stage.add(board.mesh, "Departures screen");
  k.box("plastic#141517", 2.42, 1.47, 0.09, 14.6, Y + 2.515, 40.03, { bevel: 0.01 });
  for (const s of [-1, 1]) k.cyl("alu", 0.012, C - 3.98, 14.6 + s * 0.8, Y + 3.98, 40.03, { sides: 8 });
}
