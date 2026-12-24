import * as THREE from "three";

import { type AreaSpec, type Daylight, OUTSIDE, Stage } from "../area";
import type { Kit } from "../kit";
import { model } from "../models";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { AIRCRAFT, airliner, DOORS, engine } from "../things/aircraft";
import { ridge, treeLine } from "../things/airfield";
import { fireExtinguisher, serviceDoor } from "../things/building";
import { cone } from "../things/carts";
import { clipboard, radio, wasteBin, wornFloor } from "../things/clutter";
import { cartonStack, racking } from "../things/goods";
import { binders, monitor, workDesk } from "../things/office";
import { groundPower } from "../things/ramp";
import { taskChair } from "../things/security";
import { platform, toolChest } from "../things/workshop";
import { passengerStairs } from "../things/vehicles";
import { entrySeen } from "./apron";

/** Maintenance hangar for one 737: 48 m wide, 56 m deep, 17 m to the trusses. The doors at z = 0 stand open to the apron (-z); the aircraft faces them. */
export const HANGAR = { half: 24, depth: 56, height: 17, door: 13.8, plane: [0, 9] } as const;

export const HANGAR_SPEC: AreaSpec = {
  name: "hangar",
  room: { min: [-24, 0, 0], max: [24, HANGAR.height, 56] },
  eye: [-9, 1.8, 12],
  spacing: 4,
  exposure: { day: 1.25, sunset: 1.35, night: 1.4 },
  outside: {
    day: { ...OUTSIDE.day, haze: { colour: "#b9c6d2", density: 0.0009 } },
    sunset: { ...OUTSIDE.sunset, haze: { colour: "#c98f6a", density: 0.0014 } },
    night: { ...OUTSIDE.night, haze: { colour: "#07090d", density: 0.0014 } },
  },
};

const { half: W, depth: D, height: H, door: DH, plane: [PX, PZ] } = HANGAR;

export async function hangar(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}) {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  roof(k);
  outside(k);
  k.at(PX, 0, PZ, 0, () => {
    airliner(k, { open: ["l1", "holdFront"], flaps: 30 });
    entrySeen(k);
    lining(k);
  });
  docks(stage);
  workshop(k);
  stores(k);
  glassOffice(k);
  await loose(stage);
  return stage.finish(renderer, HANGAR_SPEC, opts);
}

function shell(k: Kit) {
  // Sealed pale floor with a clearance outline of the aircraft and walkways.
  k.floor("concrete#b3b4ae", -W, -0.6, W, D, 0);
  for (let x = -W; x <= W; x += 6) k.box("rubber#6d6e69", 0.02, 0.0015, D, x, -0.0004, D / 2, { bevel: 0 });
  for (let z = 0; z <= D; z += 6) k.box("rubber#6d6e69", W * 2, 0.0015, 0.02, 0, -0.0004, z, { bevel: 0 });
  const line = (w: number, d: number, x: number, z: number, colour = "#d8a512", ry = 0) => k.box(`paint${colour}`, w, 0.002, d, x, 0.0006, z, { bevel: 0, ry });
  line(0.15, D - 4, PX, D / 2);
  for (const s of [-1, 1]) {
    line(0.1, D - 2, s * (W - 3.4), D / 2 + 0.5);
    line(0.1, 16.5, s * 9.6, PZ + 18, "#b52a1c", s * -0.42);
  }
  // Walls: block to 3 m, sheet above, columns every 8 m with their yellow feet.
  for (const s of [-1, 1]) {
    k.box("block#b9b7ae", 0.3, 3, D, s * (W + 0.15), 0, D / 2, { bevel: 0.004 });
    k.box("corrugated#c3c7c7", 0.12, H - 3, D, s * (W + 0.2), 3, D / 2, { bevel: 0 });
    for (let z = 0.4; z <= D; z += 7.9) column(k, s * (W - 0.32), z);
    for (let z = 6; z < D - 4; z += 7.9) k.box("glass#dfe6e4", 0.02, 1.8, 5.6, s * (W + 0.06), 8.6, z + 1.2, { bevel: 0 });
  }
  k.box("block#b9b7ae", W * 2, 3, 0.3, 0, 0, D + 0.15, { bevel: 0.004 });
  k.box("corrugated#c3c7c7", W * 2, H - 3, 0.12, 0, 3, D + 0.2, { bevel: 0 });
  for (let x = -W + 8; x < W; x += 8) column(k, x, D - 0.32);
  serviceDoor(k, 18.6, D - 0.02, { ry: Math.PI, colour: "#51626e", vision: true });
  k.print("print_exit", 0.6, 0.2, 18.6, 2.45, D - 0.03, { ry: Math.PI });
  k.print(drawnKey("hangar_name", { w: 9, h: 2.2, pxPerM: 110, roughness: 0.6, draw: (c, w, h) => {
    c.fillStyle = "#c3c7c7";
    c.fillRect(0, 0, w, h);
    text(c, "HANGAR 2", w / 2, h * 0.42, h * 0.6, { align: "center", colour: "#1d3a5c", weight: 800 });
    text(c, "ONE LOOSE BOLT IS ONE TOO MANY", w / 2, h * 0.86, h * 0.14, { align: "center", colour: "#5c6266", weight: 600 });
  } }), 9, 2.2, 0, 13.6, D + 0.13, { ry: Math.PI });
  // Sliding door leaves on three rails, stacked to the right; header over them.
  k.box("corrugated#c3c7c7", W * 2, H - DH, 0.3, 0, DH, -0.15, { bevel: 0 });
  for (const z of [-0.25, -0.65, -1.05]) {
    k.box("steel#777b7d", W * 2, 0.012, 0.09, 0, -0.004, z, { bevel: 0.002 });
    k.box("steel#777b7d", W * 2, 0.2, 0.14, 0, DH - 0.1, z, { bevel: 0.004 });
  }
  const leaf = (x: number, z: number, w: number) => {
    k.box("corrugated#b6bcbd", w, 4.5, 0.1, x, 0.06, z, { bevel: 0.004 });
    k.box("corrugated#b6bcbd", w, DH - 6.1, 0.1, x, 5.9, z, { bevel: 0.004 });
    k.box("glass#dfe6e4", w, 1.34, 0.02, x, 4.56, z, { bevel: 0 });
    for (const e of [-1, 0, 1]) k.box("paint#8d979b", 0.2, DH - 0.2, 0.2, x + e * (w / 2 - 0.1), 0.06, z + 0.04, { bevel: 0.006 });
    for (let y = 0.1; y < DH; y += 3.3) k.box("paint#8d979b", w, 0.18, 0.16, x, y, z + 0.06, { bevel: 0.006 });
    k.box("print_hazard", w, 0.14, 0.004, x, 1.15, z + 0.155, { bevel: 0 });
  };
  for (const [x, z, w] of [[19.7, -0.25, 8.6], [18.9, -0.65, 8.6], [18.2, -1.05, 8.6], [-21.6, -0.25, 4.8]] as const) leaf(x, z, w);
  wornFloor(k, -20, 3, 20, D - 3, 71, 0.5);
  for (const [x, z, s] of [[-5, 25, 1.1], [4.6, 25.4, 0.8], [0.6, 13.4, 0.5], [-14, 40, 1.4], [15, 18, 0.9]] as const) k.stain("stain_oil", s, s, x, z, 0.004, x);
}

function column(k: Kit, x: number, z: number) {
  k.box("paint#8d979b", 0.42, H, 0.03, x, 0, z - 0.2, { bevel: 0.002 });
  k.box("paint#8d979b", 0.42, H, 0.03, x, 0, z + 0.2, { bevel: 0.002 });
  k.box("paint#8d979b", 0.025, H, 0.4, x, 0, z, { bevel: 0.002 });
  k.box("paint#d8a512", 0.46, 1.3, 0.47, x, 0, z, { bevel: 0.01 });
  k.box("rubber#17181a", 0.465, 0.2, 0.475, x, 0.55, z, { bevel: 0.01 });
}

/** Lattice trusses across the hall, purlins, bay lamps, an overhead crane and heaters. */
function roof(k: Kit) {
  k.box("corrugated#cfd3d2", W * 2 + 1, 0.12, D + 2, 0, H + 2.6, D / 2, { bevel: 0 });
  for (let x = -W + 1.5; x < W; x += 3) k.box("alu#a3a7a8", 0.08, 0.2, D, x, H + 2.4, D / 2, { bevel: 0 });
  const grey = "paint#cfd2cf";
  for (let z = 0.4; z <= D; z += 7.9) {
    k.pipe(grey, [[-W, H, z], [W, H, z]], 0.13, { sides: 14 });
    k.pipe(grey, [[-W, H + 2.3, z], [W, H + 2.3, z]], 0.13, { sides: 14 });
    for (let x = -W; x < W; x += 3) {
      k.pipe(grey, [[x, H, z], [x + 1.5, H + 2.3, z]], 0.06, { sides: 8 });
      k.pipe(grey, [[x + 1.5, H + 2.3, z], [x + 3, H, z]], 0.06, { sides: 8 });
    }
  }
  for (let x = -19.5; x < W; x += 6.5) for (let z = 4.4; z < D; z += 7.9) {
    k.lathe("alu#c4c7c9", [[0.12, 0.3], [0.2, 0.26], [0.3, 0.02], [0.31, 0], [0.29, 0], [0.2, 0.2]], x, H - 0.4, z, { sides: 28 });
    k.cyl("glow210#fff4e4", 0.2, 0.01, x, H - 0.37, z, { sides: 24 });
    k.cyl("steel", 0.008, 0.9, x, H - 0.1, z, { sides: 6 });
  }
  // Travelling crane.
  for (const s of [-1, 1]) k.box("paint#d8a512", 0.3, 0.5, D - 2, s * (W - 0.9), H - 1.6, D / 2, { bevel: 0.01 });
  k.box("paint#d8a512", W * 2 - 1.8, 0.8, 0.5, 0, H - 1.3, 52, { bevel: 0.01 });
  k.box("paint#2b2f33", 1.4, 0.7, 1.1, -7, H - 2, 52, { bevel: 0.03 });
  k.cyl("steel", 0.014, 6.4, -7, H - 8.4, 52, { sides: 8 });
  k.box("paint#d8a512", 0.35, 0.5, 0.25, -7, H - 8.8, 52, { bevel: 0.03 });
  for (const s of [-1, 1]) k.pipe("alu#b9bdbf", [[s * (W - 2), H - 2.6, 3], [s * (W - 2), H - 2.6, D - 3]], 0.45, { sides: 24 });
  k.pipe("paint#a32020", [[-W + 1, H - 0.6, 24], [W - 1, H - 0.6, 24]], 0.07);
}

function outside(k: Kit) {
  k.floor("slab#9b9991", -90, -70, 90, -0.6, -0.01);
  for (let x = -90; x < 90; x += 7.5) k.box("rubber#4c4b48", 0.022, 0.002, 70, x, -0.0108, -35, { bevel: 0 });
  for (let z = -67.5; z < -1; z += 7.5) k.box("rubber#4c4b48", 180, 0.002, 0.022, 0, -0.0108, z, { bevel: 0 });
  k.box("paint#d8a512", 0.18, 0.003, 70, PX, -0.0095, -35.5, { bevel: 0 });
  k.floor("asphalt#504f4b", -500, -100, 500, -70, -0.012);
  k.box("paint#d8a512", 1000, 0.003, 0.2, 0, -0.0115, -85, { bevel: 0 });
  k.floor("grass#56613a", -500, -700, 500, -100, -0.03);
  k.floor("grass#56613a", -500, -70, -90, 60, -0.03);
  k.floor("grass#56613a", 90, -70, 500, 60, -0.03);
  treeLine(k, -420, 420, -360, 150, 31);
  ridge(k, -640, 60, "#5d6d72", 5, 700);
}

/** Lined hold behind the open cargo door, so that the skin does not look hollow. */
function lining(k: Kit) {
  const h = DOORS.holdFront;
  const c = (h.s0 + h.s1) / 2;
  k.box("tread#a5a8aa", 2.7, 0.02, 4.4, 0.25, h.y0 - 0.04, c, { bevel: 0 });
  k.box("paint#d2cdbd", 2.7, 0.02, 4.4, 0.25, 2.42, c, { bevel: 0 });
  k.box("paint#cfcaba", 0.02, 1, 4.4, -1.1, h.y0 - 0.02, c, { bevel: 0 });
  for (const s of [-2.2, 2.2]) k.box("paint#cfcaba", 2.7, 1, 0.02, 0.25, h.y0 - 0.02, c + s, { bevel: 0 });
}

function docks(stage: Stage) {
  const { engine: e, nose, main, track } = AIRCRAFT;
  // Stairs at the front door on the port side, a platform at each engine, one at the wing's rear edge and a tail dock.
  stage.piece("Stairs at the front door", (k) => passengerStairs(k, DOORS.l1.y0), [PX - 1.72 - 2.3, 0, PZ + (DOORS.l1.s0 + DOORS.l1.s1) / 2], Math.PI / 2);
  for (const s of [-1, 1]) stage.piece(s < 0 ? "Left engine platform" : "Right engine platform", (k) => platform(k, 3.4, 1.1, 1.05, -1), [PX + s * (e.x + 1.95), 0, PZ + e.inlet + 2.6], (s * Math.PI) / 2);
  stage.piece("Wing platform", (k) => platform(k, 5, 1.4, 1.7, -1), [PX - 9, 0, PZ + 24.2], 0);
  for (const s of [-1, 1]) stage.piece("Tail dock", (k) => platform(k, 6, 1.6, 4, 1), [PX + s * 2.6, 0, PZ + 35.2], -(s * Math.PI) / 2);
  // Jacks beside the wheels, chocks, drip trays under the engines.
  stage.piece("Wheel gear", (k) => {
    for (const s of [-1, 1]) {
      k.at(PX + s * (track + 1.6), 0, PZ + main - 0.4, 0, () => {
        for (let i = 0; i < 3; i++) k.at(0, 0, 0, (i / 3) * Math.PI * 2, () => k.pipe("paint#a81b1b", [[0, 0.06, 0.6], [0, 0.85, 0.1]], 0.04, { sides: 12 }));
        k.cyl("paint#a81b1b", 0.11, 0.9, 0, 0.1, 0, { sides: 24 });
        k.cyl("chrome", 0.06, 0.3, 0, 1, 0, { sides: 20 });
      });
      k.box("steel#a9adaf", 1.2, 0.05, 0.8, PX + s * e.x, 0, PZ + e.inlet + 2, { bevel: 0.01 });
      k.stain("stain_oil", 0.6, 0.4, PX + s * e.x, PZ + e.inlet + 2.1, 0.052, s);
      for (const d of [-0.66, 0.66]) k.box("paint#d8a512", 0.9, 0.16, 0.2, PX + s * track, 0, PZ + main + d, { bevel: 0.03 });
    }
    for (const d of [-0.44, 0.44]) k.box("paint#d8a512", 0.5, 0.12, 0.16, PX, 0, PZ + nose + d, { bevel: 0.03 });
  });
  stage.piece("Ground power unit", (k) => groundPower(k), [PX + 6.4, 0, PZ - 1.4], -0.7);
  stage.kit.pipe("rubber#1b1c1e", [[PX + 5.6, 0.9, PZ - 1], [PX + 4.6, 0.03, PZ - 0.4], [PX + 2.4, 0.03, PZ + 1.8], [PX + 0.9, 0.03, PZ + 3.4], [PX + 0.72, 1.4, PZ + 3.6]], 0.026, { bend: 0.5 });
}

/** Benches, tool boards and chests along the left wall; oil drums; extinguisher trolleys. */
function workshop(k: Kit) {
  k.at(-W + 1.3, 0, 33, Math.PI / 2, () => {
    for (let i = 0; i < 4; i++) k.at(-4.5 + i * 2.4, 0, 0, 0, () => {
      workDesk(k, 2.3, 0.8, "#9b7b52", 0.92);
      k.box("paint#5c6a73", 2.3, 1.2, 0.03, 0, 1.1, -0.42, { bevel: 0.004 });
      for (let n = 0; n < 11; n++) {
        const l = 0.16 + ((n * 7) % 5) * 0.05;
        k.box(n % 3 ? "chrome" : "plastic#a81b1b", 0.022, l, 0.012, -1 + n * 0.2, 2.08 - l, -0.395, { bevel: 0.003 });
      }
      k.box("glow24#fff4e4", 1.8, 0.03, 0.08, 0, 2.34, -0.2, { bevel: 0 });
      k.box("alu#c4c7c9", 1.9, 0.05, 0.16, 0, 2.37, -0.2, { bevel: 0.006 });
    });
    k.at(-4.6, 0.92, 0.1, 0.4, () => clipboard(k, 3));
    k.at(-1.9, 0.92, 0.12, 0, () => radio(k));
    // Vice, and brake discs from a wheel under repair.
    k.box("paint#2d4f7d", 0.16, 0.16, 0.24, 0.3, 0.92, 0.28, { bevel: 0.02 });
    k.box("steel", 0.18, 0.06, 0.06, 0.3, 1.06, 0.4, { bevel: 0.004 });
    for (let n = 0; n < 6; n++) k.cyl(n % 2 ? "steel#7d6f60" : "steel", 0.21, 0.022, 2.6, 0.92 + n * 0.026, 0.05, { sides: 40 });
  });
  for (const [z, c, o] of [[26.6, "#a81b1b", 3], [38.6, "#1f4b8c", 2], [39.5, "#a81b1b", -1]] as const) k.at(-W + 1.2, 0, z, Math.PI / 2, () => toolChest(k, c, o));
  for (const [x, z, ry] of [[-6.6, 23.6, 0.6], [7.2, 26.2, 2.5], [2.6, 12.4, -1.9]] as const) k.at(x, 0, z, ry, () => toolChest(k, "#a81b1b", x < 0 ? 4 : 3));
  k.at(-W + 1.4, 0, 44.4, 0, () => {
    k.box("plastic#d8a512", 1.3, 0.2, 2.4, 0, 0, 0, { bevel: 0.02 });
    for (const [z, c] of [[-0.75, "#1f4b8c"], [0, "#2b2f33"], [0.75, "#1f4b8c"]] as const) {
      k.cyl(`gloss${c}`, 0.29, 0.88, 0, 0.2, z, { sides: 36, bevel: 0.01 });
      for (const y of [0.49, 0.78]) k.cyl(`gloss${c}`, 0.298, 0.02, 0, y, z, { sides: 36, bevel: 0.006 });
      k.cyl("steel", 0.03, 0.03, 0.17, 1.08, z, { sides: 14 });
    }
  });
  for (const [x, z] of [[-W + 0.9, 12], [W - 0.9, 34], [W - 0.9, 12]] as const) k.at(x, 0, z, 0, () => {
    k.at(0, 0.2, 0, 0, () => k.with(new THREE.Matrix4().makeScale(1.9, 1.9, 1.9), () => fireExtinguisher(k)));
    for (const s of [-1, 1]) k.cyl("rubber", 0.2, 0.05, s * 0.24, 0.2, 0, { axis: "x", sides: 26 });
    k.pipe("paint#a81b1b", [[-0.18, 0.2, -0.16], [-0.18, 1.25, -0.3], [0.18, 1.25, -0.3], [0.18, 0.2, -0.16]], 0.016, { bend: 0.08, sides: 10 });
  });
}

/** Right wall: racking with cartons, wheels on a stand, a spare engine on its cradle. */
function stores(k: Kit) {
  k.at(W - 1.6, 0, 50, Math.PI / 2, () => {
    racking(k, 4, [1.5, 3], 4.2, "P");
    for (let i = 0; i < 8; i++) if (i % 3 !== 2) k.at(0.75 + i * 1.3, [0.02, 1.5, 3][i % 3]!, 0, 0, () => void cartonStack(k, 0.7 + (i % 2) * 0.3, i + 40));
  });
  k.at(W - 4.8, 0, 19, 0, () => {
    for (const s of [-1, 1]) k.box("paint#d8a512", 0.16, 0.2, 4.6, s * 1.1, 0.22, 0, { bevel: 0.01 });
    for (const z of [-1.9, 1.9]) {
      k.box("paint#d8a512", 2.36, 0.2, 0.16, 0, 0.22, z, { bevel: 0.01 });
      for (const s of [-1, 1]) {
        k.cyl("rubber", 0.15, 0.09, s * 1.1, 0.15, z + 0.2, { axis: "x", sides: 24 });
        k.pipe("paint#d8a512", [[s * 1.1, 0.4, z], [s * 0.96, 1.5, z * 0.62]], 0.06, { sides: 14 });
      }
    }
    k.at(-AIRCRAFT.engine.x, 0.06, -AIRCRAFT.engine.inlet - 1.9, 0, () => engine(k, 1));
    // Inlet blanked with its red cover.
    k.cyl("fabric#a81b1b", 0.8, 0.05, 0, AIRCRAFT.engine.y + 0.06, -1.9, { axis: "z", sides: 48, bevel: 0.02 });
    k.print(plateKey(["REMOVE BEFORE", "FLIGHT"], 1, 0.34, "#a81b1b", "#ffffff"), 1, 0.34, 0, AIRCRAFT.engine.y + 0.06, -1.928, { ry: Math.PI });
  });
  k.at(W - 1.2, 0, 27, -Math.PI / 2, () => {
    for (const x of [-1.6, 0, 1.6]) for (const y of [0.67, 1.82]) {
      k.cyl("rubber#1a1b1c", 0.56, 0.4, x, y, 0, { axis: "z", sides: 48, bevel: 0.07 });
      k.cyl("paint#d2d4d3", 0.29, 0.38, x, y, 0.03, { axis: "z", sides: 32, bevel: 0.01 });
      for (let i = 0; i < 9; i++) k.cyl("rubber#26282a", 0.03, 0.01, x + Math.cos((i / 9) * 6.283) * 0.19, y + Math.sin((i / 9) * 6.283) * 0.19, 0.222, { axis: "z", sides: 12 });
    }
    for (const x of [-2.4, -0.8, 0.8, 2.4]) for (const z of [-0.26, 0.26]) k.box("paint#1f4b8c", 0.07, 2.5, 0.07, x, 0, z, { bevel: 0.006 });
    for (const y of [0.04, 1.19]) for (const z of [-0.26, 0.26]) k.box("paint#1f4b8c", 4.9, 0.07, 0.07, 0, y, z, { bevel: 0.006 });
  });
}

/** Lit office in the back left corner with a look over the floor. */
function glassOffice(k: Kit) {
  k.at(-W + 4.4, 0, D - 3, 0, () => {
    k.box("laminate#d8d6cf", 8, 1, 0.12, 0, 0, -2.4, { bevel: 0.004 });
    k.box("glass#d6e8e4", 7.8, 1.4, 0.012, 0, 1, -2.4, { bevel: 0 });
    for (let x = -4; x <= 4.01; x += 1.6) k.box("paint#51626e", 0.07, 2.7, 0.12, x, 0, -2.4, { bevel: 0.004 });
    k.box("paint#51626e", 8.1, 0.35, 0.16, 0, 2.4, -2.4, { bevel: 0.006 });
    k.box("laminate#d8d6cf", 0.12, 2.75, 5.2, 4, 0, 0.1, { bevel: 0.004 });
    k.box("paint#d9dad5", 8.4, 0.16, 5.6, 0, 2.75, 0.2, { bevel: 0.02 });
    k.floor("carpet#4b5661", -4, -2.4, 4, 2.8, 0.006);
    for (const x of [-2, 2]) {
      k.box("glow12#f4f7ff", 1.2, 0.02, 0.3, x, 2.72, 0, { bevel: 0 });
      k.at(x, 0, -0.9, Math.PI, () => workDesk(k, 1.7));
      k.at(x, 0.74, -1, Math.PI, () => monitor(k, plateKey(["WORK ORDERS", "VX-NWB  C CHECK", "DAY 4 OF 12"], 0.531, 0.299, "#23364d", "#dfe6ee")));
      k.at(x + 0.1, 0, 0.1, Math.PI / 2, () => taskChair(k));
    }
    k.at(-1.2, 1.5, 2.6, Math.PI, () => binders(k, 12, 6));
    k.box("steel#8f9497", 3, 0.03, 0.34, -1.9, 1.47, 2.6, { bevel: 0.003 });
  });
  k.at(-W + 9.4, 0, D - 1, 0, () => wasteBin(k));
}

async function loose(stage: Stage) {
  const tug = await model("baggage-tractor", 1.95);
  tug.position.set(11, 0, 6);
  tug.rotation.y = 2.4;
  stage.add(tug, "Tow tractor");
  stage.piece("Cones", (k) => {
    for (const [x, z] of [[-18.3, PZ + 23], [18.3, PZ + 23], [-3.4, 5.4], [3.4, 5.4], [-15, 50]] as const) k.at(x, 0, z, x, () => cone(k));
  });
}
