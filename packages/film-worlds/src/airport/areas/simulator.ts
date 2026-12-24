import * as THREE from "three";

import { type Area, type AreaSpec, type Daylight, OUTSIDE, Stage } from "../area";
import type { Kit } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { fireExtinguisher, serviceDoor, skirting } from "../things/building";
import { cone } from "../things/carts";
import { beltBetween, stanchion } from "../things/security";
import { motionBase, SIM, simulator } from "../things/simulator";

/** Simulator hall, 27 x 19 x 10 m. The cabs face -z; people cross from the gallery at z > 4.3 over a drawbridge. */
export const SIM_HALL = { x0: -9, x1: 18, z0: -9.5, z1: 9.5, height: 10, sims: [[0, 0, 0], [10.4, 0, 0]], gallery: 6.2 } as const;

export const SIMULATOR_SPEC: AreaSpec = {
  name: "simulator",
  room: { min: [SIM_HALL.x0, 0, SIM_HALL.z0], max: [SIM_HALL.x1, SIM_HALL.height, SIM_HALL.z1] },
  eye: [-5.5, 1.7, -5.5],
  spacing: 1.6,
  exposure: { day: 1.1, sunset: 1.2, night: 1.3 },
  outside: OUTSIDE,
};

const { x0: X0, x1: X1, z0: Z0, z1: Z1, height: H, gallery: G } = SIM_HALL;
const xc = (X0 + X1) / 2;

export async function simulatorHall(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  roof(k);
  gallery(k);
  floorThings(k);
  for (const [x, , z] of SIM_HALL.sims) k.at(x, 0, z, 0, () => motionBase(k));
  // The near one flies a session, slowly banking and riding small bumps; the other rests level.
  simulator(stage, SIM_HALL.sims[0], "Simulator cab", (t) => ({
    turn: [0.1 * Math.sin(t * 0.55) + 0.012 * Math.sin(t * 2.9), 0.05 * Math.sin(t * 0.38 + 1) + 0.006 * Math.sin(t * 3.7), 0.03 * Math.sin(t * 0.3)],
    move: [0.09 * Math.sin(t * 0.55 + 0.4), 0.1 + 0.05 * Math.sin(t * 0.8) + 0.008 * Math.sin(t * 5.3), 0.05 * Math.sin(t * 0.38)],
  }));
  simulator(stage, SIM_HALL.sims[1], "Second simulator cab", () => ({ turn: [0, 0, 0], move: [0, -0.35, 0] }));
  return stage.finish(renderer, SIMULATOR_SPEC, opts);
}

function shell(k: Kit) {
  k.floor("concrete#7f8c98", X0, Z0, X1, Z1, 0);
  // White block to 3 m, flat metal panels above; a band of industrial glazing in the wall at -x.
  const wall = (ax: number, az: number, bx: number, bz: number, holes: { u0: number; u1: number; v0: number; v1: number }[] = []) => {
    k.wall("block#c9c9c4", ax, az, bx, bz, 0, 3, 0.2, holes.filter((h) => h.v0 < 3).map((h) => ({ ...h, v1: Math.min(3, h.v1) })));
    k.wall("wall#d5d6d2", ax, az, bx, bz, 3, H - 3, 0.16, holes.filter((h) => h.v1 > 3).map((h) => ({ ...h, v0: Math.max(0, h.v0 - 3), v1: h.v1 - 3 })));
  };
  const band = [{ u0: 2.2, u1: 16.8, v0: 5.2, v1: 8.4 }];
  wall(X0, Z0, X0, Z1, band);
  wall(X1, Z0, X1, Z1, []);
  wall(X0, Z1, X1, Z1, []);
  wall(X0, Z0, X1, Z0, [{ u0: 17, u1: 22, v0: 0, v1: 5 }]);
  for (let i = 0; i <= 12; i++) k.box("paint#8e9496", 0.06, 3.2, 0.05, X0, 5.2, Z0 + 2.2 + (i * 14.6) / 12, { bevel: 0.004 });
  for (let j = 0; j <= 4; j++) k.box("paint#8e9496", 0.06, 0.05, 14.6, X0, 5.2 + j * 0.79, (Z0 + Z1) / 2, { bevel: 0.004 });
  k.box("glass#dbe6e2", 0.01, 3.2, 14.6, X0, 5.2, (Z0 + Z1) / 2, { bevel: 0 });
  // Panel joints, steel frames, base rail.
  for (let x = X0 + 1.5; x < X1; x += 1.5) for (const z of [Z0 + 0.083, Z1 - 0.083]) if (!(z < 0 && x > 7.9 && x < 13.1)) k.box("rubber#8c8f8e", 0.012, H - 3, 0.004, x, 3, z, { bevel: 0 });
  for (let x = X0; x <= X1 + 0.1; x += 6.75) for (const z of [Z0 + 0.3, Z1 - 0.3]) {
    for (const s of [-1, 1]) k.box("paint#aeb4b6", 0.24, H - 0.6, 0.016, Math.min(Math.max(x, X0 + 0.24), X1 - 0.24), 0, z + s * 0.14, { bevel: 0.002 });
    k.box("paint#aeb4b6", 0.012, H - 0.6, 0.28, Math.min(Math.max(x, X0 + 0.24), X1 - 0.24), 0, z, { bevel: 0 });
  }
  skirting(k, "paint#4e5a66", X0 + 0.11, Z0, X0 + 0.11, Z1, 0.16);
  skirting(k, "paint#4e5a66", X1 - 0.11, Z0, X1 - 0.11, Z1, 0.16);
  // Equipment door for bringing a cab in.
  for (let j = 0; j < 14; j++) k.box("alu#a9adaf", 5, 0.34, 0.03, X0 + 19.5, 0.02 + j * 0.355, Z0 + 0.05, { bevel: 0.012 });
  for (const s of [-1, 1]) k.box("paint#e0b010", 0.16, 5.05, 0.18, X0 + 19.5 + s * 2.58, 0, Z0 + 0.12, { bevel: 0.01 });
  serviceDoor(k, -4, Z0 + 0.13, { colour: "#4e6478", vision: true });
  k.print("print_exit", 0.6, 0.2, -4, 2.4, Z0 + 0.12);
  k.at(-2.9, 0.15, Z0 + 0.12, 0, () => fireExtinguisher(k));
  for (const [i, [x]] of SIM_HALL.sims.entries()) k.print(plateKey(`${i + 1}`, 1.6, 1.6, "#d5d6d2", "#3d5a76"), 1.6, 1.6, x, 6.6, Z0 + 0.09);
}

function roof(k: Kit) {
  k.box("corrugated#c6c9c8", X1 - X0, 0.08, Z1 - Z0, xc, H, 0, { bevel: 0 });
  for (let x = X0 + 6.75; x < X1; x += 6.75) {
    for (const y of [H - 1.25, H - 0.2]) k.box("paint#b9bebf", 0.12, 0.1, Z1 - Z0 - 0.3, x, y, 0, { bevel: 0.006 });
    const n = 14;
    for (let i = 0; i < n; i++) {
      const [za, zb] = [Z0 + 0.4 + (i * (Z1 - Z0 - 0.8)) / n, Z0 + 0.4 + ((i + 1) * (Z1 - Z0 - 0.8)) / n];
      k.pipe("paint#b9bebf", [[x, i % 2 ? H - 1.2 : H - 0.15, za], [x, i % 2 ? H - 0.15 : H - 1.2, zb]], 0.03, { sides: 8 });
    }
  }
  for (let z = Z0 + 1.6; z < Z1; z += 1.7) k.box("alu#aab0b1", X1 - X0, 0.1, 0.06, xc, H - 0.1, z, { bevel: 0.004 });
  k.pipe("paint#a32020", [[X0 + 0.3, H - 1.5, 3.6], [X1 - 0.3, H - 1.5, 3.6]], 0.05);
  k.pipe("alu#a7abad", [[X0 + 0.4, H - 1.7, -5.6], [X1 - 0.4, H - 1.7, -5.6]], 0.32, { sides: 28 });
  for (let x = X0 + 2; x < X1; x += 3.4) k.box("alu#8d9294", 0.4, 0.05, 0.3, x, H - 2.05, -5.6, { bevel: 0.006 });
  for (let x = X0 + 2.4; x < X1; x += 4.4)
    for (const z of [-6.6, -2.2, 2.2, 6.6]) {
      k.cyl("steel", 0.006, 0.9, x, H - 1.0, z, { sides: 6 });
      k.lathe("alu#c4c8c9", [[0.05, 0.3], [0.1, 0.27], [0.24, 0.02], [0.25, 0], [0.235, 0], [0.09, 0.25]], x, H - 1.4, z, { sides: 32 });
      k.cyl("glow70#fff4e2", 0.2, 0.01, x, H - 1.385, z, { sides: 28, bevel: 0 });
    }
}

/** Gallery along the back at cab height: deck, rails, stair, a drawbridge to each cab, the windows of the computer room below. */
function gallery(k: Kit) {
  const y = SIM.floor;
  k.box("paint#a7adaf", X1 - X0 - 0.2, 0.2, Z1 - G - 0.1, xc, y - 0.23, (G + Z1) / 2, { bevel: 0.01 });
  k.box("tread#7f8487", X1 - X0 - 0.2, 0.03, Z1 - G - 0.1, xc, y - 0.03, (G + Z1) / 2, { bevel: 0.003 });
  k.box("paint#e0b010", X1 - X0 - 0.2, 0.1, 0.012, xc, y - 0.13, G - 0.056 + 0.1, { bevel: 0 });
  for (let x = X0 + 1.5; x < X1; x += 4) k.box("paint#a7adaf", 0.14, y - 0.23, 0.14, x, 0, G + 0.2, { bevel: 0.006 });
  const rail = (xa: number, xb: number) => {
    const n = Math.max(1, Math.round((xb - xa) / 1.5));
    for (let i = 0; i <= n; i++) k.cyl("paint#e9ebea", 0.021, 1.08, xa + ((xb - xa) * i) / n, y, G + 0.08, { sides: 12 });
    for (const h of [0.55, 1.08]) k.pipe("paint#e9ebea", [[xa, y + h, G + 0.08], [xb, y + h, G + 0.08]], 0.021, { sides: 12 });
    k.box("paint#e9ebea", xb - xa, 0.1, 0.006, (xa + xb) / 2, y, G + 0.08, { bevel: 0.001 });
  };
  const gaps = SIM_HALL.sims.map(([x]) => x);
  rail(X0 + 1.7, gaps[0]! - 0.6);
  rail(gaps[0]! + 0.6, gaps[1]! - 0.6);
  rail(gaps[1]! + 0.6, X1 - 0.2);
  for (const [i, x] of gaps.entries()) {
    // Bridge: down onto the resting cab, folded up by the one that flies.
    k.with(new THREE.Matrix4().makeRotationX(i ? 0.115 : 1.28).setPosition(x, y, G), () => {
      k.box("tread#7f8487", 1.05, 0.035, 2.95, 0, -0.035, -1.475, { bevel: 0.004 });
      for (const s of [-1, 1]) {
        k.box("paint#e0b010", 0.05, 0.08, 2.95, s * 0.52, -0.03, -1.475, { bevel: 0.004 });
        for (const h of [0.5, 1.0]) k.pipe("paint#e9ebea", [[s * 0.52, h, -0.05], [s * 0.52, h, -2.9]], 0.02, { sides: 10 });
        for (const z of [-0.05, -1.47, -2.9]) k.cyl("paint#e9ebea", 0.02, 1.0, s * 0.52, 0, z, { sides: 10 });
      }
    });
    k.box("paint#33383c", 0.3, 0.42, 0.14, x + 0.95, y + 0.75, G + 0.12, { bevel: 0.01 });
    for (const [j, c] of ["#2f8f4a", "#b3221c", "#e0b010"].entries()) k.cyl(`plastic${c}`, 0.02, 0.02, x + 0.88 + j * 0.07, y + 1.02, G + 0.045, { axis: "z", sides: 18 });
    k.box(i ? "glow3#4ad06a" : "glow4#ff4a3a", 0.12, 0.12, 0.02, x - 0.85, y + 1.25, G + 0.06, { bevel: 0.004 });
  }
  // Stair down at -x.
  const steps = 15;
  for (let i = 0; i < steps; i++) k.box("tread#7f8487", 1.1, 0.03, 0.29, X0 + 0.85, y - ((i + 1) * y) / (steps + 0.001), G - 0.1 - i * 0.27, { bevel: 0.004 });
  for (const x of [X0 + 0.28, X0 + 1.42]) {
    k.pipe("paint#a7adaf", [[x, y - 0.12, G], [x, 0.02, G - 0.1 - steps * 0.27]], 0.06, { sides: 8 });
    k.pipe("paint#e9ebea", [[x, y + 1, G + 0.05], [x, 1.0, G - 0.05 - steps * 0.27], [x, 0, G - 0.05 - steps * 0.27]], 0.021, { bend: 0.1, sides: 12 });
    for (const f of [0.3, 0.6]) k.cyl("paint#e9ebea", 0.018, 1.0, x, y * (1 - f), G - 0.05 - steps * 0.27 * f, { sides: 10 });
  }
  // Under the gallery: computer room wall with a long window and server lights; above it, a door to the briefing rooms.
  k.wall("wall#cfd0cb", X0 + 2.4, G + 1.4, X1, G + 1.4, 0, y - 0.23, 0.12, [{ u0: 2, u1: 11, v0: 0.95, v1: 2.1 }]);
  for (let i = 0; i <= 6; i++) k.box("alu#8f9497", 0.05, 1.15, 0.14, X0 + 4.4 + i * 1.5, 0.95, G + 1.4, { bevel: 0.004 });
  k.box("glass#d3e2df", 9, 1.15, 0.01, X0 + 8.9, 0.95, G + 1.4, { bevel: 0 });
  for (let i = 0; i < 9; i++) {
    const x = X0 + 4.9 + i * 0.95;
    k.box("paint#1d2023", 0.62, 2.05, 0.8, x, 0, Z1 - 0.7, { bevel: 0.006 });
    for (let j = 0; j < 14; j++) {
      k.box("paint#2b3034", 0.52, 0.1, 0.006, x, 0.18 + j * 0.13, Z1 - 1.104, { bevel: 0.001 });
      if ((i * 5 + j * 3) % 4) k.box(`glow3${(i + j) % 5 ? "#5fd08a" : "#ffb04a"}`, 0.012, 0.012, 0.002, x + 0.2 - ((i + j) % 3) * 0.03, 0.23 + j * 0.13, Z1 - 1.1085, { bevel: 0 });
    }
  }
  k.box("glow12#f4f7ff", 8.6, 0.01, 0.14, X0 + 8.9, y - 0.26, Z1 - 1.5, { bevel: 0 });
  for (const x of [-6.5, 5.2, 15]) serviceDoor(k, x, Z1 - 0.13, { y, ry: Math.PI, colour: "#4e6478", vision: true });
  for (const x of [-5.4, 1, 7, 13]) k.box("glow9#fff6ea", 1.4, 0.03, 0.1, x, y - 0.27, G + 0.75, { bevel: 0 });
}

const CAUTION = drawnKey("caution_tape", {
  w: 1.4,
  h: 0.075,
  pxPerM: 1200,
  roughness: 0.4,
  draw(c, w, h) {
    c.fillStyle = "#e7bd12";
    c.fillRect(0, 0, w, h);
    text(c, "MOTION AREA   KEEP OUT", w / 2, h * 0.54, h * 0.62, { align: "center", colour: "#15181b", weight: 700 });
  },
});

/** Floor marks, barrier, workbench, trolley, spare parts. */
function floorThings(k: Kit) {
  for (const [x] of SIM_HALL.sims) {
    for (const [w, d, dx, dz] of [[8.2, 0.12, 0, -4.4], [8.2, 0.12, 0, 4.4], [0.12, 8.9, -4.1, 0], [0.12, 8.9, 4.1, 0]] as const) {
      const long = w > d;
      k.print("print_hazard", long ? w : d, 0.12, x + dx, 0.0015, dz, { rx: -Math.PI / 2, ry: long ? 0 : Math.PI / 2, repeat: Math.round(Math.max(w, d) / 0.8) });
    }
    const posts = [[-4.3, -4.7], [-2.1, -4.7], [0.1, -4.7], [2.3, -4.7], [4.4, -4.7]] as const;
    for (const [px, pz] of posts) k.at(x + px, 0, pz, 0, () => stanchion(k));
    for (let i = 0; i + 1 < posts.length; i++) {
      beltBetween(k, [x + posts[i]![0], posts[i]![1]], [x + posts[i + 1]![0], posts[i + 1]![1]], "#e7bd12");
      const mid = x + (posts[i]![0] + posts[i + 1]![0]) / 2;
      for (const s of [-1, 1]) k.print(CAUTION, 1.7, 0.045, mid, 0.925, -4.7 + s * 0.004, { ry: s > 0 ? 0 : Math.PI });
    }
  }
  // Workbench by the wall at -x with a vice, tool chest, drawings; a trolley with gas bottles.
  k.at(X0 + 0.55, 0, -4.2, Math.PI / 2, () => {
    k.box("wood#94744f", 2.4, 0.05, 0.75, 0, 0.86, 0, { bevel: 0.006 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("paint#4e5a66", 0.06, 0.86, 0.06, sx * 1.12, 0, sz * 0.3, { bevel: 0.004 });
    k.box("paint#4e5a66", 2.2, 0.03, 0.6, 0, 0.25, 0, { bevel: 0.003 });
    k.box("paint#8f2320", 0.66, 0.36, 0.42, -0.7, 0.91, -0.08, { bevel: 0.01 });
    for (let j = 0; j < 4; j++) k.box("steel", 0.5, 0.012, 0.016, -0.7, 0.98 + j * 0.08, 0.135, { bevel: 0.003 });
    k.box("paint#2f5a86", 0.14, 0.13, 0.26, 0.85, 0.91, 0.2, { bevel: 0.02 });
    k.box("steel", 0.15, 0.05, 0.05, 0.85, 1.02, 0.32, { bevel: 0.006 });
    k.box("paint#e9e7dd", 0.6, 0.002, 0.42, 0.1, 0.911, 0.06, { bevel: 0, ry: 0.15 });
    k.box("alu#b9bdbf", 2.4, 0.9, 0.02, 0, 1.15, -0.4, { bevel: 0.003 });
    for (let i = 0; i < 9; i++) k.box(i % 3 ? "steel" : "plastic#b3221c", 0.022, 0.2 + (i % 4) * 0.05, 0.015, -0.95 + i * 0.23, 1.45, -0.38, { bevel: 0.004 });
  });
  for (let i = 0; i < 3; i++) k.at(X0 + 0.5, 0, -7.2 + i * 1.0, Math.PI / 2, () => {
    k.box("paint#59636b", 0.9, 1.95, 0.45, 0, 0, 0, { bevel: 0.006 });
    for (const s of [-1, 1]) {
      k.box("paint#636e76", 0.43, 1.86, 0.012, s * 0.22, 0.05, 0.23, { bevel: 0.003 });
      k.box("steel", 0.015, 0.14, 0.02, s * 0.04, 0.95, 0.245, { bevel: 0.003 });
    }
  });
  k.at(X0 + 2.6, 0, -8.6, 0.3, () => {
    for (const s of [-1, 1]) for (let i = 0; i < 9; i++) if (s < 0) k.box("paint#d9822b", 0.42 - i * 0.012, 0.03, 0.05, 0, 0.28 + i * 0.28, 0.3 - i * 0.03, { bevel: 0.004 });
    for (const [z, l] of [[0.35, -0.03], [-0.35, 0.03]] as const) for (const s of [-1, 1]) k.pipe("paint#d9822b", [[s * 0.25, 0, z], [s * 0.16, 2.75, z > 0 ? 0.02 : l - 0.04]], 0.02, { sides: 8 });
    k.box("paint#2b2e31", 0.36, 0.06, 0.2, 0, 2.73, 0, { bevel: 0.01 });
  });
  for (const [x, z] of [[-4.6, 3.9], [4.75, -5.2], [6, 3.6]] as const) k.at(x, 0, z, 0, () => cone(k));
  k.box("paint#3b444c", 1.3, 0.9, 0.8, 5.2, 0, -1.4, { bevel: 0.02 });
  k.box("paint#e0b010", 1.32, 0.06, 0.82, 5.2, 0.1, -1.4, { bevel: 0.01 });
  for (let i = 0; i < 4; i++) k.pipe("rubber#161719", [[5.2 - 0.4 + i * 0.12, 0.4, -1.0], [4.4 + i * 0.05, 0.03, -0.6 + i * 0.05], [2.2, 0.03, -0.2 + i * 0.06], [1.2, 0.05, 0.2]], 0.02, { bend: 0.3, sides: 8 });
}
