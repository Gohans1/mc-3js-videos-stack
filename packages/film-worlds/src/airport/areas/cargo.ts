import * as THREE from "three";

import { type Area, type AreaSpec, type Daylight, OUTSIDE, Stage } from "../area";
import type { Kit } from "../kit";
import { model, truckChassis } from "../models";
import { drawnKey, plateKey } from "../prints";
import { domeCamera, fireExtinguisher, linearLamp, serviceDoor, sprinkler } from "../things/building";
import { FIELD_TREES, openField, ridge } from "../things/airfield";
import { cone, uldContainer, uldDolly } from "../things/carts";
import { clipboard, gloveBox, heapedCoat, notice, paperCup, radio, wasteBin, wornFloor } from "../things/clutter";
import { carton, cartonStack, loadedPallet, pallet, racking, valuablesCrate, woodCrate } from "../things/goods";
import { cargoOffice } from "../things/cargo-office";
import { truckBody } from "../things/truck";
import { plant, treeLine } from "../things/woods";
import { text } from "../signs";

/** Cargo shed, 40 x 30 m. z = 0 opens to the apron at floor level; trucks back up to z = 30, where the yard lies 1.15 lower. */
export const CARGO = { width: 40, depth: 30, height: 8, yard: -1.15, docks: [10, 14.5, 19, 23.5], truckAt: 19 } as const;

export const CARGO_SPEC: AreaSpec = {
  name: "cargo",
  room: { min: [0, 0, 0], max: [CARGO.width, CARGO.height, CARGO.depth] },
  eye: [18, 1.8, 19],
  spacing: 2,
  probes: { min: [0, -1, 0], max: [40, 8, 44] },
  far: 1500,
  exposure: { day: 1, sunset: 1.1, night: 1.25 },
  outside: OUTSIDE,
};

const { width: W, depth: D, height: H, yard: YARD } = CARGO;
const DOCK = { w: 2.6, h: 2.9 } as const;
/** Valuables cage: the corner of the shed fenced with steel mesh. */
export const CAGE = { x0: 31.5, z0: 21.5, h: 3 } as const;

export async function cargo(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  roof(k);
  docks(k);
  yard(k);
  storage(k);
  inUse(k);
  cage(stage);
  cargoOffice(stage, D);
  airside(k);
  await traffic(stage);
  await plant(stage, renderer, [
    ...FIELD_TREES.map(([x, y, z, h]) => [x + W / 2, y, z, h] as const),
    ...treeLine(-150, 150, -44, 80, 9).map(([x, , z, h]) => [W / 2 - x, YARD, D - z, h] as const),
  ]);
  return stage.finish(renderer, CARGO_SPEC, opts);
}

type Hole = { u0: number; u1: number; v0: number; v1: number };

/** Portal frames, block and sheet walls, floor marks. */
function shell(k: Kit) {
  k.floor("concrete#8b8a86", 0, 0, W, D, 0);
  const panelWall = (x0: number, z0: number, x1: number, z1: number, holes: Hole[] = []) => {
    k.wall("block#cfcec6", x0, z0, x1, z1, 0, 2.4, 0.22, holes.map((o) => ({ ...o, v1: Math.min(2.4, o.v1) })));
    k.wall("corrugated#dcdedb", x0, z0, x1, z1, 2.4, H - 2.4, 0.19, holes.filter((o) => o.v1 > 2.4).map((o) => ({ ...o, v0: 0, v1: o.v1 - 2.4 })));
  };
  panelWall(0, 0, W, 0, [{ u0: 4, u1: 9, v0: 0, v1: 4.6 }, { u0: 14, u1: 19, v0: 0, v1: 4.6 }]);
  panelWall(0, D, W, D, [{ u0: 1.2, u1: 2.2, v0: 0, v1: 2.1 }, ...CARGO.docks.map((x) => ({ u0: x - DOCK.w / 2, u1: x + DOCK.w / 2, v0: 0, v1: DOCK.h }))]);
  panelWall(0, 0, 0, D);
  panelWall(W, 0, W, D);
  const steel = "paint#3b5068";
  // The bays leave every apron door and dock clear of a column.
  for (const x of [0.3, 3.25, 12.25, 21.25, 30.25, 39.7]) {
    k.at(x, H - 0.62, D / 2, Math.PI / 2, () => {
      for (const y of [0, 0.486]) k.box(steel, D, 0.014, 0.22, 0, y, 0, { bevel: 0.002 });
      k.box(steel, D, 0.472, 0.01, 0, 0.014, 0, { bevel: 0 });
    });
    for (const z of [0.36, D - 0.36]) {
      for (const s of [-1, 1]) k.box(steel, 0.24, H - 0.6, 0.016, x, 0, z + s * 0.14, { bevel: 0.002 });
      k.box(steel, 0.01, H - 0.6, 0.27, x, 0, z, { bevel: 0 });
      k.box("steel", 0.36, 0.02, 0.42, x, 0, z, { bevel: 0.003 });
    }
  }
  serviceDoor(k, 1.7, D - 0.1, { ry: Math.PI, colour: "#33658f", vision: true });
  k.print("print_exit", 0.6, 0.2, 1.7, 2.45, D - 0.13, { ry: Math.PI });
  const line = (x: number, z: number, w: number, d: number, c = "#d9b21c") => k.box(`paint${c}`, w, 0.0016, d, x, 0, z, { bevel: 0 });
  line(18.8, 18.1, 24.6, 0.1);
  line(18.8, 19.4, 24.6, 0.1);
  for (let x = 7.4; x < 31; x += 1.7) line(x, 18.75, 0.75, 0.3, "#4a8a5a");
  for (const x of [8, 12.25, 16.75, 21.25, 25.8]) line(x, 23.4, 0.1, 6.6);
  k.at(6.62, 0.15, 21, Math.PI / 2, () => fireExtinguisher(k));
  for (const [x, z] of [[8.3, 17.8], [24, 17.8], [30.4, 20.8]] as const) domeCamera(k, x, H - 0.75, z);
}

/** Sheets between rooflights, purlins, cable ladders, sprinkler main, high bays. */
function roof(k: Kit) {
  const lights = [6, 14, 22, 30].map((x) => [x + 1.4, x + 2.6] as const);
  let x0 = 0;
  for (const [a, b] of [...lights, [W, W] as const]) {
    k.box("corrugated#b9bcba", a - x0, 0.1, D + 0.2, (x0 + a) / 2, H, D / 2, { bevel: 0 });
    if (b > a) {
      for (const [z0, z1] of [[0, 4], [12.5, 17.5], [26, 30]] as const) k.box("corrugated#b9bcba", b - a, 0.1, z1 - z0, (a + b) / 2, H, (z0 + z1) / 2, { bevel: 0 });
      for (const [z0, z1] of [[4, 12.5], [17.5, 26]] as const) {
        k.box("glass#dfe6e4", b - a, 0.02, z1 - z0, (a + b) / 2, H + 0.04, (z0 + z1) / 2, { bevel: 0 });
        for (let z = z0; z <= z1 + 0.01; z += (z1 - z0) / 6) k.box("alu#9a9ea0", b - a, 0.05, 0.05, (a + b) / 2, H + 0.02, z, { bevel: 0.004 });
      }
    }
    x0 = b;
  }
  for (let z = 1.5; z < D; z += 1.8) k.box("alu#a3a7a8", W, 0.12, 0.06, W / 2, H - 0.12, z, { bevel: 0.004 });
  k.pipe("paint#a32020", [[0.4, H - 0.85, 18.6], [W - 0.4, H - 0.85, 18.6]], 0.06);
  for (let x = 3; x < W; x += 3.2) sprinkler(k, x, H - 0.9, 18.6);
  for (const z of [4.6, 14.4]) {
    for (const s of [-1, 1]) k.box("steel#a5a9ab", W - 1, 0.06, 0.012, W / 2, H - 0.95, z + s * 0.2, { bevel: 0.002 });
    for (let x = 0.8; x < W; x += 0.5) k.box("steel#a5a9ab", 0.025, 0.012, 0.4, x, H - 0.94, z, { bevel: 0 });
    for (let c = 0; c < 5; c++) k.pipe(c % 3 ? "rubber#1d1e20" : "rubber#3a5a8a", [[0.6, H - 0.912, z - 0.12 + c * 0.05], [W - 0.6, H - 0.912, z - 0.12 + c * 0.05]], 0.014, { sides: 6 });
  }
  for (let x = 4.2; x < W; x += 6.4)
    for (const z of [3.2, 9.6, 14.4, 20.4, 26.6]) {
      k.box("alu#c9cccd", 1.24, 0.05, 0.42, x, H - 1.35, z, { bevel: 0.008 });
      for (const s of [-1, 1]) {
        k.box("glow95#fff8ee", 0.54, 0.006, 0.34, x + s * 0.3, H - 1.354, z, { bevel: 0 });
        k.cyl("steel", 0.004, 0.78, x + s * 0.5, H - 1.3, z, { sides: 6 });
      }
    }
}

/** Dock doors seen from inside: three shut, one rolled up over the truck. */
function docks(k: Kit) {
  for (const [i, x] of CARGO.docks.entries()) {
    const open = x === CARGO.truckAt;
    k.at(x, 0, D - 0.12, Math.PI, () => {
      for (let j = 0; j < 6; j++) {
        const slab = DOCK.h / 6;
        if (open) k.box("paint#d9dbd8", DOCK.w, 0.045, slab - 0.006, 0, DOCK.h + 0.28, 0.35 + j * slab, { bevel: 0.006 });
        else {
          k.box("paint#d9dbd8", DOCK.w, slab - 0.006, 0.045, 0, j * slab, 0, { bevel: 0.006 });
          for (const y of [0.13, 0.26, 0.39]) k.box("paint#c4c7c4", DOCK.w - 0.04, 0.008, 0.002, 0, j * slab + y, 0.0235, { bevel: 0 });
        }
      }
      if (!open) k.box("rubber#3a3d3f", DOCK.w, DOCK.h, 0.01, 0, 0, -0.03, { bevel: 0 });
      if (!open) k.box("glassDark#3b444a", 0.5, 0.22, 0.012, 0.55, 1.58, 0.02, { bevel: 0.002 });
      for (const s of [-1, 1]) {
        const e = s * (DOCK.w / 2 + 0.03);
        k.box("steel#8d9295", 0.07, DOCK.h + 0.25, 0.09, e, 0, 0.03, { bevel: 0.004 });
        k.pipe("steel#8d9295", [[e, DOCK.h + 0.1, 0.08], [e, DOCK.h + 0.36, 0.25], [e, DOCK.h + 0.36, 3.2]], 0.025, { bend: 0.15 });
        k.box("paint#e0b010", 0.14, 1.05, 0.14, s * (DOCK.w / 2 + 0.28), 0, 0.42, { bevel: 0.02 });
        for (let j = 0; j < 3; j++) k.box("rubber#17181a", 0.145, 0.11, 0.145, s * (DOCK.w / 2 + 0.28), 0.18 + j * 0.3, 0.42, { bevel: 0.01 });
      }
      k.cyl("steel", 0.02, DOCK.w + 0.2, 0, DOCK.h + 0.42, 0.1, { axis: "x", sides: 14 });
      k.cyl("steel#6d7173", 0.05, 0.7, 0.4, DOCK.h + 0.42, 0.1, { axis: "x", sides: 20 });
      k.print(plateKey(String(i + 1), 0.5, 0.5, "#16304f", "#ffffff"), 0.5, 0.5, 0, DOCK.h + 0.95, 0.03);
      k.box("paint#3a3f44", 0.24, 0.34, 0.12, DOCK.w / 2 + 0.62, 1.15, 0.07, { bevel: 0.01 });
      for (const [j, c] of ["#2f8f4a", "#b3221c", "#d9b21c"].entries()) k.cyl(`plastic${c}`, 0.02, 0.02, DOCK.w / 2 + 0.62, 1.26 + j * 0.075, 0.138, { axis: "z", sides: 20 });
    });
    // Leveller plate in the floor with its yellow edge.
    k.box("tread#6f7375", 2.05, 0.012, 2.3, x, 0, D - 1.3, { bevel: 0.003 });
    for (const s of [-1, 1]) k.box("paint#e0b010", 0.09, 0.0022, 2.4, x + s * 1.1, 0, D - 1.3, { bevel: 0 });
    k.box("paint#e0b010", 2.3, 0.0022, 0.09, x, 0, D - 2.5, { bevel: 0 });
  }
}

function yard(k: Kit) {
  k.floor("asphalt", -6, D, W + 6, D + 34, YARD);
  k.wall("concrete#8f8d87", 0, D + 0.1, W, D + 0.1, YARD, -YARD, 0.24);
  for (const x of CARGO.docks) {
    for (const s of [-1, 1]) {
      k.box("rubber#141516", 0.3, 0.55, 0.14, x + s * 1.0, -0.72, D + 0.29, { bevel: 0.02 });
      // Foam shelter round the opening.
      k.box("rubber#1a1c1e", 0.34, DOCK.h + 0.5, 0.5, x + s * (DOCK.w / 2 + 0.17), -0.1, D + 0.36, { bevel: 0.05 });
      k.box("paint#e0b010", 0.06, 0.9, 0.012, x + s * (DOCK.w / 2 + 0.17), 0.6, D + 0.616, { bevel: 0.002 });
      k.box("paint#e7e7e1", 0.12, 0.003, 13, x + s * 1.75, YARD, D + 7, { bevel: 0 });
    }
    k.box("rubber#1a1c1e", DOCK.w + 0.7, 0.42, 0.5, x, DOCK.h - 0.05, D + 0.36, { bevel: 0.05 });
  }
  // The other side of the yard: wall and fence, grass bank, lamp posts.
  k.box("block#a5a299", W + 12, 0.5, 0.25, W / 2, YARD, D + 30, { bevel: 0.01 });
  for (let x = -5; x < W + 6; x += 2.6) k.cyl("steel#8d9295", 0.03, 2.2, x, YARD + 0.4, D + 30, { sides: 10 });
  k.floor("grass#4f6b34", -160, D + 30.2, W + 160, D + 260, YARD + 0.1);
  for (const [x0, x1] of [[-160, -6], [W + 6, W + 160]] as const) k.floor("grass#4f6b34", x0, D - 20, x1, D + 30.2, YARD - 0.02);
  k.at(W / 2, YARD, D, Math.PI, () => {
    ridge(k, -250, 34, "#5d6d72", 8, 330);
  });
  // The neighbour across the road: another shed with its own docks.
  k.box("corrugated#a9b1b5", 46, 8.5, 20, -46, YARD, D + 48, { bevel: 0.04 });
  for (let i = 0; i < 6; i++) k.box("paint#d9dbd8", 3, 3.4, 0.12, -64 + i * 7, YARD + 1, D + 37.9, { bevel: 0.01 });
  for (let x = -2; x < W + 4; x += 11) {
    k.cyl("steel#8d9295", 0.08, 7, x, YARD, D + 29, { r2: 0.05, sides: 14 });
    k.box("paint#5b6063", 0.3, 0.1, 0.7, x, YARD + 7, D + 28.8, { bevel: 0.02 });
    k.box("glow40#fff2dd", 0.24, 0.006, 0.5, x, YARD + 6.996, D + 28.75, { bevel: 0 });
  }
}

/** Racking with mixed freight, and what waits on the floor. */
function storage(k: Kit) {
  const levels = [1.75, 3.5, 5.2];
  let seed = 1;
  for (const [row, z] of [3.9, 7.9, 9.05, 13].entries())
    k.at(22.6, 0, z, 0, () => {
      racking(k, 6, levels, 6.3, "ABCD"[row]!);
      for (let b = 0; b < 6; b++)
        for (const y of [0, ...levels])
          for (const x of [0.75, 1.95]) {
            seed++;
            if ((seed * 2654435761) % 97 < 13) continue;
            k.at(b * 2.7 + x, y, 0, (((seed * 7) % 5) - 2) * 0.012, () => loadedPallet(k, y > 5 ? 1.0 : 1.2, seed));
          }
    });
  for (const [x, z, h, ry] of [[9.3, 21.3, 1.3, 0.03], [10.9, 21.2, 0.9, -0.05], [9.2, 23.2, 1.1, 0.02], [14.6, 20.9, 1.35, 1.58], [14.7, 22.4, 1.0, 1.54], [24.4, 22.6, 1.2, 0.04], [24.5, 24.1, 0.8, -0.03], [28.2, 26.4, 1.3, 0.05], [28.3, 24.9, 1.1, 0], [29.8, 26.5, 0.9, 0.02]] as const)
    k.at(x, 0, z, ry, () => loadedPallet(k, h, Math.round(x * 13 + z * 7)));
  for (let i = 0; i < 11; i++) k.at(27.9 + Math.sin(i * 3) * 0.02, i * 0.144, 28.4, Math.sin(i * 5) * 0.03, () => pallet(k, i + 40));
  for (let i = 0; i < 6; i++) k.at(29.4 + Math.sin(i * 2) * 0.02, i * 0.144, 28.5, 1.57 + Math.sin(i * 4) * 0.03, () => pallet(k, i + 60));
  // Floor scale with its display.
  k.box("steel#7d8183", 1.5, 0.07, 1.5, 12.3, 0, 26.4, { bevel: 0.008 });
  k.box("tread#83888a", 1.4, 0.006, 1.4, 12.3, 0.07, 26.4, { bevel: 0.002 });
  k.cyl("steel", 0.025, 1.2, 11.4, 0, 25.8, { sides: 14 });
  k.box("plastic#d8d9d4", 0.28, 0.18, 0.09, 11.4, 1.18, 25.8, { bevel: 0.012 });
  k.print(drawnKey("scale_read", { w: 0.2, h: 0.07, lit: 1.2, pxPerM: 2400, draw: (c, w, h) => {
    c.fillStyle = "#0a0d08";
    c.fillRect(0, 0, w, h);
    text(c, "112.0 kg", w * 0.94, h * 0.54, h * 0.72, { align: "right", colour: "#ff5a2a", font: "Consolas, monospace" });
  } }), 0.2, 0.07, 11.4, 1.29, 25.8455);
  for (const [x, z] of [[7.6, 20.4], [26.6, 20.2], [8, 26.6]] as const) k.at(x, 0, z, 0, () => cone(k));
}

/** What a shift leaves behind. */
function inUse(k: Kit) {
  wornFloor(k, 7, 15, 31, 29, 21, 1.4);
  wornFloor(k, 1, 0.5, 21, 15, 22, 1);
  // Forklift tracks, both wheels 0.95 m apart: along the lane, into each dock, out of the apron doors, turning.
  for (const [x, z, l, ry] of [[12, 19.1, 9, 1.52], [20, 18.6, 11, 1.6], [27, 18.9, 8, 1.55], [18.8, 25, 8, 0.03], [19.3, 23.6, 7, -0.12], [10.2, 25.4, 6, 0.1], [14.7, 25.4, 6, -0.08], [23.6, 25.2, 6, 0.05], [6.4, 3, 8, 0.05], [16.4, 3.2, 8, -0.06], [17.6, 21.4, 5, 0.7], [21.2, 21, 5, -0.8], [11, 16, 7, 0.25]] as const)
    for (const s of [-0.475, 0.475]) k.stain("stain_tyre", 0.3, l, x + Math.cos(ry) * s, z - Math.sin(ry) * s, 0.0036, ry);
  for (const [x, z, s] of [[20.6, 21, 0.9], [13, 18, 0.6], [26, 17.6, 1.1], [8.6, 11.6, 0.8]] as const) k.stain("stain_oil", s, s * 0.8, x, z, 0.0034, z);
  // Wrapping bench by dock 1.
  k.at(7.5, 0, 24.2, Math.PI / 2, () => {
    k.box("wood#a3906f", 1.8, 0.04, 0.7, 0, 0.86, 0, { bevel: 0.005 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("steel#7b8184", 0.045, 0.86, 0.045, sx * 0.84, 0, sz * 0.3, { bevel: 0.003 });
    k.box("steel#8d9295", 1.7, 0.02, 0.6, 0, 0.28, 0, { bevel: 0.003 });
    for (const [i, x] of [-0.6, -0.42, 0.35].entries()) k.cyl("gloss#dfe6e6", 0.07, 0.5, x, 0.3, 0.05 * i, { sides: 32 });
    k.at(-0.62, 0.9, 0, 0.2, () => clipboard(k, 8));
    k.at(-0.2, 0.9, 0.12, 0, () => paperCup(k));
    k.at(0.1, 0.9, -0.05, 1.1, () => radio(k));
    k.at(0.42, 0.9, 0.05, 0.1, () => gloveBox(k, "#c0561e"));
    k.cyl("plastic#b59a6c", 0.05, 0.048, 0.72, 0.9, 0.1, { sides: 32 });
    k.at(0.72, 0.3, 0, 0.2, () => heapedCoat(k, "#c65a18", 6));
  });
  for (const [x, z] of [[7.3, 25.6], [30.8, 20.2], [21.3, 28.8]] as const) k.at(x, 0, z, 0, () => wasteBin(k));
  notice(k, "lift", 7.6, 1.62, D - 0.111, { ry: Math.PI });
  notice(k, "keys", 12.25 - 0.62, 1.6, D - 0.111, { ry: Math.PI, tilt: -0.03 });
  notice(k, "shift", 12.25 - 0.36, 1.63, D - 0.111, { ry: Math.PI, tilt: 0.03 });
  notice(k, "keys", 16.9, 1.6, D - 0.111, { ry: Math.PI, tilt: 0.02 });
}

/** Mesh cage for valuables with its gate, shelves, table and the bullion cases on a pallet. */
function cage(stage: Stage) {
  const k = stage.kit;
  const { x0, z0, h } = CAGE;
  const frame = "paint#5c6468";
  const post = (x: number, z: number) => {
    k.box(frame, 0.06, h + 0.05, 0.06, x, 0, z, { bevel: 0.004 });
    k.box("steel", 0.15, 0.01, 0.15, x, 0, z, { bevel: 0.002 });
  };
  const run = (x: number, z: number, l: number, ry: number, y0 = 0.08) => {
    k.at(x, 0, z, ry, () => {
      for (const y of [y0 - 0.04, h - 0.04]) k.box(frame, l, 0.04, 0.03, l / 2, y, 0, { bevel: 0.003 });
    });
    stage.piece("", (p) => p.sheet("mesh#8f979a", l, h - y0, l / 2, (y0 + h) / 2, 0), [x, 0, z], ry);
  };
  const gate = { x: 33.2, w: 1.1 };
  for (const x of [x0, gate.x, gate.x + gate.w, 36.4, 38.2]) post(x, z0);
  for (let z = z0 + 2.1; z < D - 0.3; z += 2.1) post(x0, z);
  run(x0, z0, gate.x - x0, 0);
  run(gate.x, z0, gate.w, 0, 2.2);
  run(gate.x + gate.w, z0, W - 0.12 - gate.x - gate.w, 0);
  run(x0, D - 0.12, D - 0.12 - z0, Math.PI / 2);
  stage.piece("", (p) => p.sheet("mesh#8f979a", W - x0, D - z0, (W - x0) / 2, h, (D - z0) / 2, { rx: -Math.PI / 2 }), [x0, 0, z0]);
  for (let x = x0 + 2.1; x < W; x += 2.1) k.box(frame, 0.03, 0.04, D - z0, x, h - 0.04, (z0 + D) / 2, { bevel: 0.003 });
  stage.piece("Cage gate", (p) => {
    for (const x of [0.03, gate.w - 0.05]) p.box(frame, 0.04, 2.06, 0.04, x, 0.06, 0, { bevel: 0.004 });
    for (const y of [0.06, 1.0, 2.08]) p.box(frame, gate.w - 0.06, 0.04, 0.04, gate.w / 2 - 0.01, y, 0, { bevel: 0.004 });
    p.sheet("mesh#8f979a", gate.w - 0.08, 2.0, gate.w / 2, 1.08, 0);
    p.box("steel#9da2a4", 0.12, 0.2, 0.05, gate.w - 0.12, 0.94, 0, { bevel: 0.006 });
    p.pipe("steel", [[gate.w - 0.12, 1.06, 0.03], [gate.w - 0.12, 1.06, 0.08], [gate.w - 0.24, 1.06, 0.08]], 0.009, { bend: 0.02 });
    for (const s of [-1, 1]) p.print(plateKey(["VALUABLES", "AUTHORISED STAFF ONLY"], 0.5, 0.24, "#b3221c", "#ffffff"), 0.5, 0.24, gate.w / 2, 1.5, s * 0.022, { ry: s > 0 ? 0 : Math.PI });
  }, [gate.x + 0.03, 0, z0]);
  k.box("paint#33373b", 0.1, 0.15, 0.05, gate.x + gate.w + 0.02, 1.1, z0 - 0.055, { bevel: 0.008 });
  k.box("glow2#ff3a2a", 0.014, 0.008, 0.002, gate.x + gate.w + 0.02, 1.225, z0 - 0.081, { bevel: 0 });
  k.at(35.2, 0, 24.4, 0.05, () => {
    pallet(k, 77);
    for (const [i, [x, z]] of ([[-0.3, -0.17], [0.2, -0.17], [-0.28, 0.15]] as const).entries()) k.at(x, 0.145, z, i * 0.03, () => valuablesCrate(k, i + 2));
  });
  stage.piece("Bullion case", (p) => valuablesCrate(p, 1), [35.42, 0.145, 24.56], -0.04);
  for (let b = 0; b < 3; b++) k.at(33.4 + b * 2, 0, D - 0.5, Math.PI, () => shelf(k, b));
  k.box("wood#9d8a6c", 1.6, 0.04, 0.75, 37.4, 0.84, 23.2, { bevel: 0.006 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("steel", 0.04, 0.84, 0.04, 37.4 + sx * 0.75, 0, 23.2 + sz * 0.33, { bevel: 0.003 });
  stage.piece("Air waybill", (p) => p.print("print_waybill", 0.21, 0.297, 0, 0, 0, { rx: -Math.PI / 2 }), [37.1, 0.8815, 23.25], 0.25);
  k.box("plastic#26292c", 0.24, 0.025, 0.33, 37.75, 0.88, 23.2, { bevel: 0.004, ry: -0.2 });
  linearLamp(k, 1.5, 37.4, 2.9, 24, "x", 34, 0.1);
  linearLamp(k, 1.5, 34.2, 2.9, 25.6, "x", 34, 0.1);
  domeCamera(k, W - 0.4, 2.95, D - 0.5);
}

/** Steel shelf bay with small consignments, facing +z. */
function shelf(k: Kit, b: number) {
  for (const x of [-0.95, 0.95]) for (const z of [-0.24, 0.24]) k.box("steel#8b9092", 0.04, 2.2, 0.04, x, 0, z, { bevel: 0.003 });
  for (const [l, y] of [0.12, 0.72, 1.32, 1.92].entries()) {
    k.box("steel#a2a7a9", 1.94, 0.035, 0.52, 0, y, 0, { bevel: 0.003 });
    for (let i = 0; i < 4; i++) {
      const s = b * 16 + l * 4 + i;
      if ((s * 37) % 11 < 3) continue;
      const [w, h, d] = [0.26 + ((s * 13) % 5) * 0.03, 0.14 + ((s * 7) % 6) * 0.045, 0.3 + ((s * 5) % 3) * 0.04];
      k.at(-0.72 + i * 0.47, y + 0.035, 0.02, (((s * 11) % 7) - 3) * 0.03, () => {
        if (s % 5 === 0) valuablesCrate(k, 1 + (s % 4));
        else carton(k, w, h, d, ["#a98457", "#8d9599", "#b79468"][s % 3]!, s % 3 === 0 ? s % 8 : -1);
      });
    }
  }
}

/** Container build-up on ball decks by the apron doors, and the apron outside them. */
function airside(k: Kit) {
  k.at(W / 2, 0, 0, 0, () => openField(k, -0.012));
  // Containers and dollies parked along the edge of the apron.
  for (let i = 0; i < 7; i++) k.at(-4 + i * 3.9, 0, -19 - (i % 2) * 0.3, i % 3 === 1 ? Math.PI : 0, () => {
    uldDolly(k);
    if (i !== 3) k.at(-0.22, 0.49, 0, 0, () => uldContainer(k, { code: `AKE ${40310 + i * 87} NW` }));
  });
  for (const x of [6.5, 16.5]) {
    k.cyl("paint#8f9498", 0.24, 5.3, x, 4.95, 0.42, { axis: "x", sides: 24 });
    k.box("corrugated#b4b8ba", 5, 0.5, 0.03, x, 4.15, 0.16, { bevel: 0.002 });
    for (const s of [-1, 1]) {
      k.box("steel#8d9295", 0.1, 4.7, 0.16, x + s * 2.5, 0, 0.16, { bevel: 0.004 });
      k.box("paint#e0b010", 0.16, 1.1, 0.16, x + s * 2.85, 0, 0.55, { bevel: 0.02 });
    }
  }
  const deck = (x: number, z: number, w: number, d: number) => {
    k.box("paint#4d565b", w, 0.42, d, x, 0, z, { bevel: 0.006 });
    k.box("steel#8c9193", w, 0.01, d, x, 0.42, z, { bevel: 0.002 });
    for (let i = 0.15; i < w; i += 0.3)
      for (let j = 0.15; j < d; j += 0.3) k.geo("chrome", new THREE.SphereGeometry(0.03, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.Matrix4().setPosition(x - w / 2 + i, 0.43, z - d / 2 + j));
    for (const s of [-1, 1]) k.box("paint#e0b010", w, 0.07, 0.05, x, 0.43, z + s * (d / 2 + 0.03), { bevel: 0.006 });
  };
  deck(5, 7.5, 4.6, 3.4);
  deck(14, 7.5, 6.4, 3.4);
  k.at(3.9, 0.46, 7.4, Math.PI / 2, () => {
    uldContainer(k, { code: "AKE 40817 NW", open: true });
    for (const [i, [x, y, z]] of ([[-0.45, 0.1, 0.3], [0.1, 0.1, 0.25], [-0.4, 0.45, 0.28], [-0.4, 0.1, -0.35], [0.2, 0.1, -0.3], [-0.1, 0.45, -0.3]] as const).entries()) k.at(x, y, z, 0.05 * i, () => carton(k, 0.5, 0.34, 0.44, "#a98457", i));
  });
  k.at(6.2, 0.46, 7.5, 0, () => uldContainer(k, { code: "AKE 40233 NW" }));
  k.at(12.6, 0.46, 7.5, 0, () => netPallet(k));
  k.at(15.9, 0.46, 7.5, 0, () => {
    k.box("alu#b3b7b9", 2.4, 0.025, 3.1, 0, 0, 0, { bevel: 0.004 });
    k.at(-0.4, 0.025, -0.8, 0, () => cartonStack(k, 0.7, 91));
  });
  for (const [x, z] of [[4.4, 12.3], [7.2, 12.5]] as const) k.at(x, 0, z, 0.05, () => uldDolly(k));
  k.at(4.4, 0.49, 12.3, 0.05, () => uldContainer(k, { code: "AKE 41108 NW" }));
  k.at(11.6, 0, 13.4, -0.06, () => woodCrate(k, 2.2, 1.5, 1.2, 5));
  k.at(14.4, 0, 13.6, 0.04, () => woodCrate(k, 1.3, 0.9, 1.0, 9));
  k.at(16.6, 0, 13.3, 0.02, () => loadedPallet(k, 1.3, 33));
}

/** A full-size aircraft pallet built up with freight under film and a diamond net. */
export function netPallet(k: Kit) {
  const [w, d, h] = [2.44, 3.1, 1.55];
  k.box("alu#b3b7b9", w, 0.025, d + 0.08, 0, 0, 0, { bevel: 0.004 });
  for (const x of [-0.6, 0.6]) for (const z of [-0.95, 0, 0.95]) k.at(x, 0.025, z, 0, () => cartonStack(k, h - 0.05, Math.round(x * 10 + z * 20) + 50));
  k.box("wrap#e8eef0", w - 0.02, h, d - 0.2, 0, 0.025, 0, { bevel: 0.05 });
  const cord = (a: THREE.Vector3, b: THREE.Vector3) => k.pipe("fabric#d8cfae", [a.toArray(), b.toArray()], 0.006, { sides: 6 });
  const [a, b, top] = [w / 2 + 0.008, d / 2 - 0.08, h + 0.05];
  // Diamonds on a flat sheet of width l, laid on each side; clipped at the edges.
  const net = (l: number, place: (u: number, v: number) => THREE.Vector3, v1: number) => {
    const n = Math.round(l / 0.34);
    const run = v1 * 0.62;
    for (const e of [-1, 1])
      for (let i = -4; i <= n + 4; i++) {
        const u0 = -l / 2 + (i / n) * l;
        const u1 = u0 + e * run;
        const f = [(-l / 2 - u0) / (u1 - u0), (l / 2 - u0) / (u1 - u0)].sort((p, q) => p - q);
        const [f0, f1] = [Math.max(0, f[0]!), Math.min(1, f[1]!)];
        if (f1 - f0 > 0.04) cord(place(u0 + f0 * (u1 - u0), f0 * v1), place(u0 + f1 * (u1 - u0), f1 * v1));
      }
  };
  for (const s of [-1, 1]) {
    net(2 * b, (u, v) => new THREE.Vector3(s * a, 0.03 + v, u), top - 0.03);
    net(2 * a, (u, v) => new THREE.Vector3(u, 0.03 + v, s * b), top - 0.03);
  }
  net(2 * b, (u, v) => new THREE.Vector3(-a + v, top, u), 2 * a);
  k.pipe("fabric#d8cfae", [[a, top, b], [a, top, -b], [-a, top, -b], [-a, top, b]], 0.01, { closed: true, bend: 0.06, sides: 8 });
}

/** Truck at the dock, forklift with a pallet on its way there, a hand pallet truck. */
async function traffic(stage: Stage) {
  const truck = new THREE.Group();
  truck.add(await truckChassis());
  truck.add(stage.piece("", (k) => {
    truckBody(k);
    for (const [z, s] of [[1.2, 3], [0.3, 12]] as const) k.at(-0.02, 1.16, z, 0, () => loadedPallet(k, 1.25, s));
  }));
  stage.add(truck, "Truck");
  truck.position.set(CARGO.truckAt, YARD, D + 0.75 + 3.88);
  // Lip of the leveller down onto the truck bed.
  stage.piece("", (k) => k.box("tread#6f7375", 1.95, 0.016, 0.7, 0, 0, 0, { bevel: 0.003 }), [CARGO.truckAt, 0, D + 0.42]);
  const loaded = new THREE.Group();
  loaded.add(await model("forklift", 2.1));
  loaded.add(stage.piece("", (k) => loadedPallet(k, 0.95, 21), [1.27, 0.12, 0], Math.PI / 2));
  stage.add(loaded, "Forklift");
  loaded.position.set(19.1, 0, 23.6);
  loaded.rotation.y = -Math.PI / 2;
  const hand = await model("pallet-truck", 1.22);
  hand.position.set(12.4, 0, 23.9);
  hand.rotation.y = 0.5;
  stage.add(hand, "Hand pallet truck");
}
