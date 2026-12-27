import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, OUTSIDE, Stage } from "../area";
import type { Kit } from "../kit";
import { car } from "../models";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { FIELD_TREES, openField } from "../things/airfield";
import { fireExtinguisher, linearLamp, serviceDoor } from "../things/building";
import { cone } from "../things/carts";
import { clipboard, radio, wasteBin, wornFloor } from "../things/clutter";
import { breathingSet, fireHelmet, foamDrum, hoseRoll, readyBoots, turnoutCoat } from "../things/firegear";
import { deskPhone, keyboard, monitor, mug, papers, workDesk } from "../things/office";
import { lightMast } from "../things/ramp";
import { taskChair } from "../things/security";
import { ambulance, crashTender } from "../things/vehicles";
import { plant, type Spot, treeLine } from "../things/woods";
import { vice } from "../things/workshop";

/** Airport fire station: three open bays facing −z onto the airfield, kit wall at the back, watch room at +x. */
export const FIRE = { half: 10.8, depth: 18, height: 6.6, door: { w: 5, h: 5.1 }, bays: [-7, 0, 7], watch: { x0: 11, x1: 17, z0: 0, z1: 6, h: 3.1, floor: 0.6 }, pegs: 8 } as const;
const { half: W, depth: D, height: H, bays: BAYS, watch: R } = FIRE;
/** Pegs of the kit wall; the firefighter who fits coat n stands at [pegX(n), 0, D − 0.9]. */
export const pegX = (n: number) => -7.7 + n * 0.86;

const YARD_TREES: Spot[] = [[-24, 7, 6.5], [-29, 11, 8.5], [-34, 5, 5], [-43, 9, 9], [-52, 12, 7], [44, 12, 7.5], [49, 6, 5.5], [56, 15, 9], [64, 9, 6.5], [-21.5, 12.5, 2.4], [-26.5, 3.5, 2.1], [-37, 12.8, 2.6], [43, 4, 2.2], [52, 20, 2.8]].map(([x, z, h]) => [x!, 0.07 - 0.02 * h!, z!, h!] as const);

export const FIRE_SPEC: AreaSpec = {
  name: "firestation",
  room: { min: [-W, 0, -10], max: [R.x1, H, D] },
  eye: [0, 1.7, 9],
  spacing: 3,
  near: 0.1,
  far: 1800,
  air: 0.0035,
  exposure: { day: 1.05, overcast: 1.8, sunset: 1.2, night: 1.5 },
  dark: 2.2,
  live: { centre: [0, 1, 0], radius: 24 },
  outside: {
    day: { ...OUTSIDE.day, haze: { colour: "#b9c6d2", density: 0.0009 } },
    overcast: OUTSIDE.overcast,
    sunset: { ...OUTSIDE.sunset, haze: { colour: "#c98f6a", density: 0.0014 } },
    night: { ...OUTSIDE.night, spots: [-24, 26].map((x) => ({ at: [x, 17.6, -29.6], to: [x * 0.2, 0, -8], candela: 2200, colour: [1, 0.93, 0.8], angle: 0.8 })), haze: { colour: "#07090d", density: 0.0014 } },
  },
};

export async function firestation(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  openField(k);
  k.floor("grass#5c6142", -90, D + 9, 90, 120, -0.03);
  k.floor("asphalt#504f4b", -90, 0, 90, D + 9, -0.015);
  for (const x of [-24, 26]) k.at(x, 0, -30, 0, () => lightMast(k));
  grounds(k);
  shell(k);
  facade(k);
  doors(k);
  lamps(k);
  kitWall(k);
  sides(k);
  watchRoom(k);
  k.at(BAYS[0], 0, 8, Math.PI, () => crashTender(k, 1));
  k.at(BAYS[1], 0, -8.6, Math.PI, () => crashTender(k, 2));
  const van = await ambulance(stage);
  van.position.set(BAYS[2], 0, 6.4);
  van.rotation.y = Math.PI;
  for (const [i, [kind, colour]] of ([["hatchback", "#5b1f22"], ["suv", "#8f9497"], ["sedan", "#22303c"], ["pickup", "#d9dad5"], ["wagon", "#3d4d5c"]] as const).entries()) stage.put(await car(kind, colour), [21.75 + i * 2.7 + (i > 2 ? 2.7 : 0), -0.015, 9.2 + (i % 2) * 0.25], i % 3 ? 0 : Math.PI, "Crew car");
  await plant(stage, renderer, [...YARD_TREES, ...FIELD_TREES, ...treeLine(-88, 88, D + 24, 44, 17)]);
  return stage.finish(renderer, FIRE_SPEC, opts);
}

/** Verges, kerbs and the crews' own cars round the building; the forecourt itself carries the marks of the engines. */
function grounds(k: Kit) {
  for (const [x0, x1, z0, z1] of [[-88, -19, -21, -0.6], [-88, -14.5, 0.4, 15], [27, 88, -21, -0.6], [40, 88, 0.4, 26]] as const) {
    k.floor("grass#5c6142", x0, z0, x1, z1, 0.07);
    for (const z of [z0, z1]) k.box("concrete#a9a79f", x1 - x0 + 0.3, 0.12, 0.15, (x0 + x1) / 2, -0.02, z, { bevel: 0.02 });
    for (const x of [x0, x1]) k.box("concrete#a9a79f", 0.15, 0.12, z1 - z0, x, -0.02, (z0 + z1) / 2, { bevel: 0.02 });
  }
  for (const x of BAYS) for (const s of [-1, 1]) for (const [z, l, turn] of [[-9, 17, 0], [-13, 20, 0.05]] as const) k.stain("stain_tyre", 0.55, l, x + s * 1.2 + turn * 6, z, -0.002, turn);
  for (const [x, z, s] of [[-6.4, -6, 1.4], [0.8, -13, 1.1], [7.6, -4, 1.6], [12, -9, 1.2], [-12, -15, 1.7], [3, -20, 1.3]] as const) k.stain("stain_oil", s, s, x, z, -0.003, x);
  for (let x = 20.4; x < 38; x += 2.7) k.box("paint#dcdcd6", 0.1, 0.003, 5, x, -0.014, 9, { bevel: 0 });
  k.at(-22, 0.07, -4, Math.PI, () => {
    for (const s of [-1, 1]) k.box("paint#54595c", 0.09, 1.7, 0.09, s * 1.7, 0, 0, { bevel: 0.006 });
    k.print(plateKey("FIRE STATION   AUTHORISED VEHICLES ONLY", 3.8, 0.7, "#a3201a", "#f4f1ea"), 3.8, 0.7, 0, 1.3, 0.052);
    k.box("paint#8f1d18", 3.86, 0.76, 0.05, 0, 0.92, 0, { bevel: 0.006 });
  });
  k.cyl("paint#e6e6e0", 0.07, 9.5, 20.6, 0, -1.6, { r2: 0.04, sides: 20 });
  k.cyl("gloss#d8c06a", 0.08, 0.1, 20.6, 9.5, -1.6, { sides: 20 });
}

function shell(k: Kit) {
  k.floor("concrete#9b9d98", -W, 0, W, D, 0.004);
  for (const x of [-3.5, 3.5]) k.box("paint#d8a512", 0.12, 0.002, D - 3.4, x, 0.0045, D / 2 - 1.2, { bevel: 0 });
  for (const x of BAYS) {
    k.box("steel#5e6264", 0.34, 0.006, D - 3, x, 0.003, D / 2 - 0.6, { bevel: 0.001 });
    for (let z = 0.6; z < D - 2.4; z += 0.12) k.box("rubber#1a1b1c", 0.28, 0.002, 0.045, x, 0.0085, z, { bevel: 0 });
  }
  k.box("print_hazard", W * 2, 0.003, 0.16, 0, 0.005, D - 1.75, { bevel: 0 });
  wornFloor(k, -W + 0.6, 0.6, W - 0.6, D - 1.8, 23, 0.8);
  for (const x of BAYS) for (const [dx, z, s] of [[-0.9, 5, 0.9], [0.7, 11, 0.7], [1, 3, 0.6]] as const) k.stain("stain_oil", s, s, x + dx, z, 0.0085, z);
  for (const x of BAYS) for (const s of [-1, 1]) k.stain("stain_tyre", 0.5, 15, x + s * 1.2, 4, 0.009, 0);
  const wall = (x0: number, z0: number, x1: number, z1: number, holes: Parameters<Kit["wall"]>[8] = []) => {
    k.wall("block#a8483a", x0, z0, x1, z1, 0, 1.4, 0.24, holes.filter((h) => h.v0 < 1.4).map((h) => ({ ...h, v1: Math.min(1.4, h.v1) })));
    k.wall("block#d3d0c5", x0, z0, x1, z1, 1.4, H + 0.56 - 1.4, 0.24, holes.filter((h) => h.v1 > 1.4).map((h) => ({ ...h, v0: Math.max(0, h.v0 - 1.4), v1: h.v1 - 1.4 })));
  };
  wall(-W - 0.12, 0, -W - 0.12, D, [{ u0: 3, u1: 15, v0: 4.3, v1: 5.7 }]);
  wall(W + 0.12, 0, W + 0.12, D, [{ u0: 1.4, u1: 4.6, v0: 1.6, v1: 2.9 }, { u0: 8, u1: 15, v0: 4.3, v1: 5.7 }]);
  wall(-W, D + 0.12, W, D + 0.12);
  for (const [s, a, b] of [[-1, 3, 15], [1, 8, 15]] as const) {
    k.box("glass", 0.02, 1.4, b - a, s * (W + 0.12), 4.3, (a + b) / 2, { bevel: 0 });
    for (let z = a; z <= b + 0.1; z += 1) k.box("paint#54595c", 0.08, 1.4, 0.05, s * (W + 0.12), 4.3, z, { bevel: 0.004 });
  }
  k.box("glass", 0.02, 1.3, 3.2, W + 0.12, 1.6, 3, { bevel: 0 });
  for (const z of [1.4, 3, 4.6]) k.box("paint#3a3f42", 0.27, 1.3, 0.05, W + 0.12, 1.6, z, { bevel: 0.004 });
  k.box("corrugated#c9cccb", W * 2 + 0.8, 0.16, D + 0.8, 0, H + 0.55, D / 2, { bevel: 0 });
  for (let z = 1.2; z < D; z += 3.9) {
    k.box("paint#8b1d17", W * 2, 0.014, 0.2, 0, H + 0.53, z, { bevel: 0.002 });
    k.box("paint#8b1d17", W * 2, 0.4, 0.012, 0, H + 0.13, z, { bevel: 0 });
    k.box("paint#8b1d17", W * 2, 0.014, 0.2, 0, H + 0.12, z, { bevel: 0.002 });
  }
  /** Exhaust pipe on a rail over each bay, with its yellow hose down to the tail pipe. */
  for (const x of BAYS) {
    k.box("alu", 0.14, 0.12, D - 2, x + 1.9, H - 0.6, D / 2, { bevel: 0.006 });
    const inUse = x === BAYS[0];
    k.pipe("rubber#d3a51c", inUse ? [[x + 1.9, H - 0.6, 11], [x + 1.9, 3.4, 11.4], [x + 1.75, 2.2, 12.6], [x + 1.62, 1.5, 13.2]] : [[x + 1.9, H - 0.6, 14], [x + 1.9, 3.7, 14.1], [x + 1.9, 3.1, 14.6], [x + 1.9, 3.8, 15.1], [x + 1.9, H - 0.7, 15.3]], 0.075, { bend: inUse ? 0.7 : 0.4, sides: 18 });
    if (inUse) k.cyl("steel", 0.09, 0.2, x + 1.62, 1.36, 13.2, { sides: 20 });
  }
  k.pipe("alu#b7bbbd", [[-W, H - 0.35, D - 1.1], [W, H - 0.35, D - 1.1]], 0.24, { sides: 24 });
}

function facade(k: Kit) {
  const spans = [[-W - 0.24, BAYS[0] - 2.5], [BAYS[0] + 2.5, BAYS[1] - 2.5], [BAYS[1] + 2.5, BAYS[2] - 2.5], [BAYS[2] + 2.5, W + 0.24]] as const;
  for (const [a, b] of spans) {
    k.box("block#a8483a", b - a, FIRE.door.h, 0.3, (a + b) / 2, 0, -0.15, { bevel: 0.006 });
    for (const x of [a + 0.14, b - 0.14]) k.box("print_hazard", 0.1, 1.2, 0.006, x, 0.02, -0.304, { bevel: 0 });
  }
  k.box("alu#c43a2c", W * 2 + 0.5, H + 1 - FIRE.door.h, 0.34, 0, FIRE.door.h, -0.17, { bevel: 0.01 });
  k.box("alu#dedfdb", W * 2 + 0.7, 0.14, 0.6, 0, H + 1, -0.2, { bevel: 0.01 });
  k.print(drawnKey("fire_station_name", { w: 9.6, h: 0.86, pxPerM: 130, roughness: 0.5, draw: (c, w, h) => {
    c.fillStyle = "#c43a2c";
    c.fillRect(0, 0, w, h);
    text(c, "RESCUE & FIRE FIGHTING SERVICE", w / 2, h * 0.54, h * 0.6, { align: "center", colour: "#f4f1ea", weight: 800, max: w * 0.98 });
  } }), 9.6, 0.86, -2, 6.5, -0.345, { ry: Math.PI });
  for (const [i, x] of BAYS.entries()) k.print(plateKey(String(i + 1), 0.56, 0.56, "#f4f1ea", "#a3201a"), 0.56, 0.56, x, 5.55, -0.345, { ry: Math.PI });
  for (const x of BAYS) for (const s of [-1, 1]) k.box("glow3#fff1dc", 0.3, 0.08, 0.12, x + s * 2.9, 5.35, -0.4, { bevel: 0.02 });
  for (const x of BAYS) for (const s of [-1, 1]) k.box("paint#d8a512", 0.14, 0.003, 22, x + s * 2.1, -0.0088, -11.4, { bevel: 0 });
  k.print(drawnKey("fire_keepclear", { w: 12, h: 1.5, pxPerM: 90, roughness: 0.8, draw: (c, w, h) => {
    c.fillStyle = "#8f8d86";
    c.fillRect(0, 0, w, h);
    text(c, "FIRE STATION  KEEP CLEAR", w / 2, h * 0.55, h * 0.8, { align: "center", colour: "#d8a512", weight: 800, max: w * 0.98 });
  } }), 12, 1.5, 0, -0.0085, -25.5, { rx: -Math.PI / 2, ry: Math.PI });
  for (const [x, z] of [[-13.5, -2], [-13.5, -6], [19, -2.4]] as const) {
    k.cyl("paint#b3161a", 0.09, 0.72, x, 0, z, { sides: 24, bevel: 0.02 });
    k.cyl("paint#b3161a", 0.13, 0.06, x, 0.62, z, { sides: 24, bevel: 0.02 });
    for (const s of [-1, 1]) k.cyl("alu", 0.05, 0.1, x + s * 0.1, 0.42, z, { axis: "x", sides: 18 });
  }
}

function doors(k: Kit) {
  const { w, h } = FIRE.door;
  const roll = (x: number, bottom: number) => {
    for (let i = 0; bottom + i * 0.72 < h; i++) {
      const y = bottom + i * 0.72;
      const glazed = i === 2 || i === 3;
      k.box(glazed ? "glass" : "alu#b3281f", w - 0.1, 0.7, glazed ? 0.012 : 0.05, x, y, 0.12, { bevel: glazed ? 0 : 0.008 });
      if (glazed) for (let j = 0; j <= 5; j++) k.box("alu#b3281f", 0.07, 0.7, 0.05, x - w / 2 + 0.08 + (j * (w - 0.16)) / 5, y, 0.12, { bevel: 0.006 });
      if (glazed) k.box("alu#b3281f", w - 0.1, 0.05, 0.05, x, y, 0.12, { bevel: 0.006 });
    }
    k.box("rubber", w - 0.1, 0.05, 0.06, x, bottom - 0.04, 0.12, { bevel: 0.01 });
  };
  roll(BAYS[2], 3.6);
  for (const x of BAYS) for (const s of [-1, 1]) {
    k.box("steel", 0.06, h, 0.1, x + s * (w / 2 - 0.02), 0, 0.14, { bevel: 0.004 });
    k.pipe("steel", [[x + s * (w / 2 - 0.02), h, 0.14], [x + s * (w / 2 - 0.02), h + 0.5, 0.5], [x + s * (w / 2 - 0.02), h + 0.5, 5]], 0.03, { bend: 0.3, sides: 8 });
  }
  for (const x of [BAYS[0], BAYS[1]]) for (let i = 0; i < 6; i++) k.box("alu#b3281f", w - 0.1, 0.05, 0.7, x, h + 0.5, 0.9 + i * 0.72, { bevel: 0.008 });
}

function lamps(k: Kit) {
  for (const x of [-9.4, -3.5, 3.5, 9.4]) for (const z of [3.2, 8, 12.8]) linearLamp(k, 2.6, x, H - 0.28, z, "z", 34, 0.16);
  for (const x of [-7, -2.4, 2.4, 7]) linearLamp(k, 1.6, x, 3.5, D - 1, "x", 20, 0.08);
}

const NAMES = ["HARLOW", "OKAFOR", "BRANDT", "SILVA", "KEANE", "MORI", "DUNN", "ADEYEMI"];

function kitWall(k: Kit) {
  k.box("steel#7b8083", FIRE.pegs * 0.86 + 0.2, 0.05, 0.38, (pegX(0) + pegX(FIRE.pegs - 1)) / 2, 2, D - 0.2, { bevel: 0.004 });
  k.box("wood#a07a4c", FIRE.pegs * 0.86 + 0.2, 0.05, 0.42, (pegX(0) + pegX(FIRE.pegs - 1)) / 2, 0.42, D - 0.22, { bevel: 0.006 });
  for (let n = 0; n <= FIRE.pegs; n++) k.box("paint#8f1d18", 0.03, 2.1, 0.44, pegX(n) - 0.43, 0, D - 0.22, { bevel: 0.004 });
  for (let n = 0; n < FIRE.pegs; n++) k.at(pegX(n), 0, D, Math.PI, () => {
    k.print(plateKey(NAMES[n]!, 0.5, 0.07, "#e9e6dc", "#25292c"), 0.5, 0.07, 0, 2.13, 0.03);
    k.pipe("steel", [[0, 1.84, 0], [0, 1.84, 0.09], [0, 1.89, 0.1]], 0.007, { bend: 0.02, sides: 8 });
    if (n !== 2) k.at(0, 1.84, 0, 0, () => turnoutCoat(k, NAMES[n]!, n * 3 + 1));
    if (n !== 2) k.at((n % 3) * 0.05 - 0.05, 2.05, 0.2, (n % 4) * 0.2 - 0.3, () => fireHelmet(k, n === 0 ? "#e9e7df" : "#c9c33a"));
    if (n !== 2) k.at(0.02 * (n % 3), 0, 0.62 + 0.03 * (n % 2), 0.12 * ((n % 3) - 1), () => readyBoots(k, n));
  });
  for (let n = 0; n < 4; n++) k.at(0.6 + n * 0.46, 1.95, D, Math.PI, () => breathingSet(k));
  k.box("steel#7b8083", 1.9, 0.05, 0.05, 1.29, 1.93, D - 0.04, { bevel: 0.004 });
  k.print(plateKey("BREATHING SETS   CHECKED DAILY", 1.7, 0.09, "#20262a", "#eceae2"), 1.7, 0.09, 1.29, 2.16, D - 0.005, { ry: Math.PI });
  serviceDoor(k, 3.4, D - 0.02, { ry: Math.PI, colour: "#7c2a22", vision: true });
  k.print("print_exit", 0.5, 0.17, 3.4, 2.42, D - 0.03, { ry: Math.PI });
  k.at(6.7, 1.05, D - 0.01, Math.PI, () => {
    k.box("alu", 3.4, 2, 0.03, 0, 0, 0.015, { bevel: 0.004 });
    k.print(drawnKey("fire_grid_map", { w: 3.3, h: 1.9, pxPerM: 480, roughness: 0.45, draw: gridMap }), 3.3, 1.9, 0, 1, 0.032);
  });
  k.at(4.4, 0, D - 0.12, Math.PI, () => fireExtinguisher(k));
}

/** Crash map of the airfield: the grid the crews are sent by. */
function gridMap(c: CanvasRenderingContext2D, w: number, h: number) {
  c.fillStyle = "#dbe4cf";
  c.fillRect(0, 0, w, h);
  const P = (x: number, y: number) => [w * x, h * y] as const;
  const bar = (x0: number, y0: number, x1: number, y1: number, r: number, colour: string) => {
    c.strokeStyle = colour;
    c.lineWidth = h * r;
    c.beginPath();
    c.moveTo(...P(x0, y0));
    c.lineTo(...P(x1, y1));
    c.stroke();
  };
  c.fillStyle = "#c9c7bf";
  c.fillRect(...P(0.3, 0.6), w * 0.42, h * 0.16);
  bar(0.06, 0.42, 0.94, 0.42, 0.014, "#8d8f8c");
  for (const x of [0.08, 0.28, 0.5, 0.72, 0.92]) bar(x, 0.25, x, 0.42, 0.014, "#8d8f8c");
  for (const x of [0.36, 0.52, 0.66]) bar(x, 0.42, x, 0.62, 0.014, "#8d8f8c");
  bar(0.04, 0.25, 0.96, 0.25, 0.05, "#4c4e50");
  c.setLineDash([w * 0.012, w * 0.01]);
  bar(0.09, 0.25, 0.91, 0.25, 0.004, "#ffffff");
  c.setLineDash([]);
  c.fillStyle = "#6f7f91";
  c.fillRect(...P(0.32, 0.76), w * 0.34, h * 0.07);
  for (const x of [0.36, 0.44, 0.52, 0.6]) c.fillRect(...P(x, 0.7), w * 0.012, h * 0.08);
  c.fillStyle = "#b3281f";
  c.fillRect(...P(0.76, 0.5), w * 0.045, h * 0.05);
  text(c, "FIRE STN", w * 0.783, h * 0.585, h * 0.024, { align: "center", colour: "#b3281f", weight: 800 });
  text(c, "27", w * 0.9, h * 0.25, h * 0.034, { align: "center" });
  text(c, "09", w * 0.07, h * 0.25, h * 0.034, { align: "center" });
  text(c, "TERMINAL", w * 0.49, h * 0.797, h * 0.036, { align: "center" });
  c.strokeStyle = "rgba(30,50,110,0.5)";
  c.lineWidth = h * 0.0022;
  for (let i = 0; i <= 14; i++) {
    c.beginPath();
    c.moveTo((i / 14) * w, h * 0.06);
    c.lineTo((i / 14) * w, h);
    c.stroke();
    if (i < 14) text(c, String.fromCharCode(65 + i), ((i + 0.5) / 14) * w, h * 0.085, h * 0.028, { align: "center", colour: "#1e326e" });
  }
  for (let j = 0; j < 8; j++) {
    const y = h * (0.06 + ((j + 1) / 8) * 0.94);
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
    text(c, String(j + 1), w * 0.008, y - h * 0.06, h * 0.028, { colour: "#1e326e" });
  }
  for (const [x, y] of [[0.2, 0.36], [0.45, 0.36], [0.81, 0.36], [0.3, 0.52], [0.7, 0.5]] as const) {
    c.fillStyle = "#c22b22";
    c.beginPath();
    c.arc(...P(x, y), h * 0.011, 0, 7);
    c.fill();
  }
  c.fillStyle = "#8f1210";
  c.fillRect(0, 0, w, h * 0.06);
  text(c, "HALVEN AIRPORT   CRASH GRID MAP   RENDEZVOUS POINTS IN RED", w * 0.01, h * 0.032, h * 0.036);
}

function sides(k: Kit) {
  k.at(-W + 0.02, 0, 6, Math.PI / 2, () => {
    for (const x of [-1.6, 0, 1.6]) for (const z of [0.05, 0.5]) k.box("paint#4b5154", 0.05, 2.2, 0.05, x, 0, z, { bevel: 0.004 });
    for (const y of [0.25, 0.85, 1.45, 2.05]) k.box("steel#8b9092", 3.25, 0.03, 0.5, 0, y, 0.275, { bevel: 0.004 });
    for (let j = 0; j < 3; j++) for (let i = 0; i < 7; i++) if ((i + j * 3) % 8 !== 5) k.at(-1.36 + i * 0.45, 0.28 + j * 0.6, 0.27, (i % 3) * 0.06 - 0.06, () => hoseRoll(k, ["#c9c4b2", "#b8433a", "#c9c4b2"][j]));
  });
  k.at(-W + 0.55, 0, 10.6, Math.PI / 2, () => {
    for (const [x, z] of [[-0.7, 0], [0, 0.03], [0.7, -0.02], [-0.35, 0.62]] as const) k.at(x, 0, z, x, () => foamDrum(k));
  });
  k.at(-W + 0.5, 0, 14, Math.PI / 2, () => {
    k.box("wood#8a6b46", 2.2, 0.06, 0.75, 0, 0.86, 0, { bevel: 0.006 });
    for (const x of [-1, 1]) for (const z of [-0.3, 0.3]) k.box("paint#4b5154", 0.07, 0.86, 0.07, x, 0, z, { bevel: 0.004 });
    k.box("steel#7b8083", 2, 0.03, 0.6, 0, 0.24, 0, { bevel: 0.004 });
    k.at(-0.8, 0.92, 0.2, 0, () => vice(k));
    k.at(0.2, 0.92, 0.1, 0.3, () => fireHelmet(k));
    k.at(0.7, 0.92, 0, 0.2, () => clipboard(k, 5));
    k.at(0.45, 0.92, 0.24, 0.5, () => radio(k));
    k.at(-0.2, 0.92, -0.1, 0, () => mug(k, "#2a4f7a"));
    k.at(0.5, 0.27, 0, 0.3, () => hoseRoll(k));
  });
  k.at(-W + 0.01, 2.5, 14, Math.PI / 2, () => k.print(plateKey("CHECK IT. CLEAN IT. PUT IT BACK.", 2.2, 0.16, "#a3201a", "#f4f1ea"), 2.2, 0.16, 0, 0, 0));
  k.at(W - 0.35, 0, 15.6, 0, () => wasteBin(k));
  for (const [x, z] of [[9.9, 9.4], [9.9, 9.95], [9.4, 9.7]] as const) k.at(x, 0.004, z, 0, () => cone(k));
  /** A branch line left out to dry after the morning drill. */
  k.strap("fabric#c9c4b2", Array.from({ length: 60 }, (_, i) => [3.5 + 0.55 * Math.sin(i * 0.52) * (1 - i / 90), 0.012, 4 + i * 0.115] as const), 0.07, [0, 1, 0], 0.012);
  k.pipe("alu", [[3.5, 0.05, 4.02], [3.46, 0.05, 3.62]], 0.03, { sides: 16 });
  k.cyl("gloss#b3161a", 0.045, 0.14, 3.45, 0.05, 3.52, { axis: "z", sides: 20 });
  k.pipe("steel", [[-W + 0.1, 5.9, 1], [-W + 0.1, 5.9, D - 1]], 0.05, { sides: 12 });
}

const ALARM = () => drawnKey("fire_alarm_panel", { w: 0.7, h: 0.5, lit: 0.8, pxPerM: 1100, draw: (c, w, h) => {
  c.fillStyle = "#0c1217";
  c.fillRect(0, 0, w, h);
  text(c, "CRASH ALARM", w * 0.04, h * 0.08, h * 0.08, { colour: "#ffb347", weight: 800 });
  for (const [i, l] of ["TERMINAL", "PIER A", "PIER B", "CARGO", "HANGAR 1", "HANGAR 2", "FUEL FARM", "TOWER", "RUNWAY 27", "RUNWAY 09", "CAR PARKS", "TEST"].entries()) {
    const [x, y] = [w * (0.03 + (i % 3) * 0.325), h * (0.17 + Math.floor(i / 3) * 0.205)];
    c.fillStyle = i === 11 ? "#c98a1a" : "#1f5c39";
    c.fillRect(x, y, w * 0.3, h * 0.17);
    text(c, l, x + w * 0.15, y + h * 0.085, h * 0.055, { align: "center", max: w * 0.28 });
  }
} });

function watchRoom(k: Kit) {
  const { x0, x1, z0, z1, h, floor } = R;
  const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
  k.box("concrete#8b8c87", x1 - x0, floor, z1 - z0, cx, -0.01, cz, { bevel: 0 });
  k.floor("carpetTile#474d50", x0, z0, x1, z1, floor + 0.004);
  k.wall("block#a8483a", x0, z0, x1 + 0.1, z0, 0, floor + 0.9, 0.24);
  k.wall("block#a8483a", x1, z0, x1, z1, 0, floor + 0.9, 0.24);
  k.wall("block#d3d0c5", x0, z1, x1 + 0.1, z1, 0, floor + h, 0.2);
  k.box("alu#c43a2c", x1 - x0 + 0.6, 0.5, z1 - z0 + 0.6, cx, floor + h, cz, { bevel: 0.01 });
  k.floor("paint#dcdad2", x0, z0, x1, z1, floor + h - 0.004, true);
  for (let x = x0; x <= x1 + 0.01; x += 1.5) k.box("paint#3a3f42", 0.07, h - 0.9, 0.12, Math.min(x, x1 - 0.03), floor + 0.9, z0, { bevel: 0.004 });
  for (let z = z0 + 1.5; z <= z1; z += 1.5) k.box("paint#3a3f42", 0.12, h - 0.9, 0.07, x1, floor + 0.9, z, { bevel: 0.004 });
  k.box("glass#dfe9e6", x1 - x0, h - 0.9, 0.012, cx, floor + 0.9, z0, { bevel: 0 });
  k.box("glass#dfe9e6", 0.012, h - 0.9, z1 - z0, x1, floor + 0.9, cz, { bevel: 0 });
  for (const z of [1.6, 4.2]) linearLamp(k, 2.4, cx, floor + h - 0.08, z, "x", 14);
  k.at(cx, floor, z0 + 0.62, Math.PI, () => {
    workDesk(k, 4.6, 0.85, "#7a7f80");
    k.at(-0.75, 0.74, -0.18, 0.2, () => monitor(k, ALARM()));
    k.at(0, 0.74, -0.2, 0, () => monitor(k, drawnKey("fire_map_small", { w: 0.531, h: 0.299, lit: 0.8, pxPerM: 1700, draw: gridMap })));
    k.at(0, 0.74, 0.14, 0, () => keyboard(k));
    k.at(0.72, 0.74, 0.02, -0.2, () => deskPhone(k));
    k.box("gloss#b3161a", 0.2, 0.05, 0.2, 1.15, 0.74, -0.05, { bevel: 0.012 });
    k.cyl("gloss#d8241c", 0.05, 0.03, 1.15, 0.79, -0.05, { sides: 28, bevel: 0.012 });
    k.at(1.6, 0.74, 0, 0.2, () => papers(k, 5, 4));
    k.at(-1.5, 0.74, 0, 0, () => mug(k, "#8c2f2a"));
    k.at(-1.9, 0.74, 0.1, 0.5, () => radio(k));
    k.at(0, 0, 0.85, Math.PI + 0.2, () => taskChair(k));
  });
  k.at(cx, floor + 0.9, z1 - 0.11, Math.PI, () => k.print(drawnKey("fire_grid_map", { w: 3.3, h: 1.9, pxPerM: 480, roughness: 0.45, draw: gridMap }), 3.3, 1.9, 0, 1, 0));
  k.box("concrete#8b8c87", 2, floor / 2, 1.2, x1 + 1, -0.01, 5, { bevel: 0.01 });
}
