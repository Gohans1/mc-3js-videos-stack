import type * as THREE from "three";

import { type AreaSpec, type Daylight, Stage } from "../area";
import type { Kit } from "../kit";
import { drawnKey } from "../prints";
import { screen, text } from "../signs";
import { serviceDoor, skirting } from "../things/building";
import { paperCup, wasteBin, wornFloor } from "../things/clutter";
import { papers, tileCeiling } from "../things/office";
import { taskChair } from "../things/security";

/** Airport police interview room, 4.2 x 3.4 m, no window: table, recorder, camera, one-way glass in the +x wall, door in the +z wall. */
export const INTERVIEW = { width: 4.2, depth: 3.4, height: 2.55, table: [1.15, 1.5] } as const;

export const INTERVIEW_SPEC: AreaSpec = {
  name: "interview",
  room: { min: [0, 0, 0], max: [INTERVIEW.width, INTERVIEW.height, INTERVIEW.depth] },
  eye: [2.8, 1.5, 2.2],
  near: 0.03,
  spacing: 0.9,
  exposure: 1.8,
  outside: { day: { ambient: [0.03, 0.033, 0.036] } },
};

const { width: W, depth: D, height: H, table: [TX, TZ] } = INTERVIEW;

export async function interviewRoom(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}) {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  recorder(stage);
  k.at(TX, 0, TZ, 0, () => table(k));
  k.at(TX - 0.1, 0, TZ - 0.95, 0.12, () => plainChair(k));
  k.at(TX - 0.25, 0, TZ + 0.95, Math.PI - 0.1, () => plainChair(k));
  k.at(TX + 0.45, 0, TZ + 1.05, Math.PI + 0.25, () => plainChair(k));
  k.at(3.6, 0, 0.6, -2.4, () => taskChair(k));
  k.at(2.35, 0, 0.3, 0, () => wasteBin(k, false));
  const top = 0.752;
  k.at(TX - 0.2, top, TZ + 0.22, 0.1, () => papers(k, 9, 11));
  k.at(TX + 0.42, top, TZ - 0.18, 0, () => paperCup(k));
  k.at(TX + 0.55, top, TZ + 0.2, 0.7, () => paperCup(k, true));
  k.box("paint#7fa3b5", 0.23, 0.08, 0.12, TX - 0.42, top, TZ - 0.12, { ry: 0.3, bevel: 0.003 });
  k.box("paint#f3f2ee", 0.09, 0.05, 0.02, TX - 0.42, top + 0.075, TZ - 0.12, { ry: 0.5, rx: 0.3, bevel: 0.006 });
  wornFloor(k, 0.4, 0.4, W - 0.4, D - 0.3, 61, 0.6);
  return stage.finish(renderer, INTERVIEW_SPEC, opts);
}

function shell(k: Kit) {
  k.floor("carpet#4a4f55", 0, 0, W, D, 0);
  tileCeiling(k, 0, 0, W, D, H);
  for (const x of [1.5, 3.3]) {
    k.box("paint#e8e8e4", 0.58, 0.03, 1.16, x, H - 0.012, 1.7, { bevel: 0.004 });
    k.box("glow11#f4f7ff", 0.52, 0.006, 1.1, x, H - 0.017, 1.7, { bevel: 0 });
  }
  k.box("wall#c9cbc6", W + 0.4, H, 0.1, W / 2, 0, -0.05, { bevel: 0 });
  k.box("wall#c9cbc6", 0.1, H, D, -0.05, 0, D / 2, { bevel: 0 });
  k.wall("wall#c9cbc6", W + 0.05, 0, W + 0.05, D, 0, H, 0.1, [{ u0: 0.8, u1: 2.6, v0: 1.05, v1: 2 }]);
  k.wall("wall#c9cbc6", 0, D + 0.05, W, D + 0.05, 0, H, 0.1, [{ u0: 2.75, u1: 3.75, v0: 0, v1: 2.12 }]);
  // Fabric sound panels round the table, a timber rail below them, skirting.
  for (const z of [0.6, 1.7, 2.8]) k.box("fabric#59656c", 0.035, 1.15, 1.06, 0.018, 0.98, z, { bevel: 0.008 });
  for (const x of [0.62, 1.72, 2.82]) k.box("fabric#59656c", 1.06, 1.15, 0.035, x, 0.98, 0.018, { bevel: 0.008 });
  k.box("wood#8d6f4c", W, 0.09, 0.02, W / 2, 0.82, 0.01, { bevel: 0.004 });
  k.box("wood#8d6f4c", 0.02, 0.09, D, 0.01, 0.82, D / 2, { bevel: 0.004 });
  skirting(k, "rubber#3a3e42", 0, 0.012, W, 0.012, 0.1);
  skirting(k, "rubber#3a3e42", 0.012, 0, 0.012, D, 0.1);
  // One-way mirror in a deep frame.
  k.box("chrome#9aa3a6", 0.012, 0.93, 1.78, W + 0.03, 1.06, 1.7, { bevel: 0 });
  for (const y of [1.02, 1.98]) k.box("alu#8b9093", 0.04, 0.045, 1.88, W - 0.01, y, 1.7, { bevel: 0.004 });
  for (const z of [0.78, 2.62]) k.box("alu#8b9093", 0.04, 1, 0.045, W - 0.01, 1.02, z, { bevel: 0.004 });
  serviceDoor(k, 3.25, D + 0.04, { ry: Math.PI, w: 0.9, colour: "#6d7a82", vision: true });
  k.box("block#bdbab2", 2.4, 2.6, 0.1, 3.2, 0, D + 1.5);
  k.box("paint#b3221c", W - 1.6, 0.03, 0.012, 1.6, 0.75, 0.012, { bevel: 0.004 });
  k.print(drawnKey("interview_notice", { w: 0.3, h: 0.42, pxPerM: 1200, draw: (c, w, h) => {
    c.fillStyle = "#f1f0ea";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#22344a";
    c.fillRect(0, 0, w, h * 0.16);
    text(c, "THIS ROOM IS RECORDED", w / 2, h * 0.085, h * 0.055, { align: "center", max: w * 0.9 });
    for (const [i, l] of ["Sound and pictures are kept.", "You may ask for a copy.", "Tell an officer if you feel unwell.", "Phones off and on the table."].entries()) text(c, l, w * 0.08, h * (0.28 + i * 0.1), h * 0.042, { colour: "#23282c", weight: 500, max: w * 0.84 });
  } }), 0.3, 0.42, 3.65, 1.55, 0.0015);
}

/** Recorder on a wall shelf beside the table with its running clock, and a camera in the corner. */
function recorder(stage: Stage) {
  const k = stage.kit;
  k.box("laminate#d6d3ca", 0.26, 0.025, 0.46, 0.15, 0.93, TZ, { bevel: 0.004 });
  k.box("plastic#1d2023", 0.22, 0.12, 0.38, 0.15, 0.955, TZ, { bevel: 0.01 });
  const clock = screen(0.2, 0.05, (c, w, h, t) => {
    c.fillStyle = "#0a0f0c";
    c.fillRect(0, 0, w, h);
    const s = 11 * 60 + 42 + Math.floor(t);
    c.fillStyle = "#e0322a";
    c.beginPath();
    c.arc(w * 0.1, h / 2, h * 0.2, 0, 7);
    c.fill();
    text(c, `REC  00:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`, w * 0.2, h * 0.54, h * 0.56, { colour: "#63e08a", font: "Courier New, monospace" });
  }, { x: 0.262, y: 1.03, z: TZ, ry: Math.PI / 2 }, { pxPerM: 2600, key: Math.floor, lit: 1.2 });
  stage.add(clock.mesh, "Recorder display");
  stage.tick(clock.update);
  k.at(0.09, H - 0.36, 0.09, Math.PI / 4, () => {
    k.box("plastic#dcdedd", 0.07, 0.07, 0.16, 0, 0.08, 0.06, { rx: 0.45, bevel: 0.012 });
    k.cyl("gloss#0c0d0f", 0.024, 0.02, 0, 0.085, 0.145, { axis: "z", sides: 22 });
    k.box("plastic#dcdedd", 0.04, 0.1, 0.05, 0, 0.12, -0.02, { bevel: 0.006 });
  });
}

function table(k: Kit) {
  k.box("laminate#c9c2b0", 1.5, 0.032, 0.8, 0, 0.72, 0, { bevel: 0.006 });
  k.box("rubber#2a2c2e", 1.506, 0.026, 0.806, 0, 0.723, 0, { bevel: 0.006 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    k.box("steel#6d7174", 0.045, 0.72, 0.045, sx * 0.68, 0, sz * 0.33, { bevel: 0.005 });
    k.cyl("steel", 0.045, 0.006, sx * 0.68, 0, sz * 0.33, { sides: 20 });
  }
  for (const s of [-1, 1]) k.box("steel#6d7174", 1.32, 0.05, 0.02, 0, 0.66, s * 0.33, { bevel: 0.003 });
}

/** Stacking chair, bent tube with padded seat and back, seat 0.48 m high; the sitter faces +z. */
export function plainChair(k: Kit, colour = "#34455a") {
  for (const s of [-1, 1]) {
    k.pipe("steel#7f8487", [[s * 0.21, 0, 0.2], [s * 0.21, 0.44, 0.18], [s * 0.2, 0.44, -0.19], [s * 0.19, 0.84, -0.27]], 0.0115, { bend: 0.05, sides: 12 });
    k.pipe("steel#7f8487", [[s * 0.21, 0.43, -0.12], [s * 0.21, 0, -0.24]], 0.0115, { sides: 12 });
  }
  k.box(`fabric${colour}`, 0.44, 0.05, 0.42, 0, 0.435, 0, { bevel: 0.018 });
  k.box(`fabric${colour}`, 0.42, 0.28, 0.035, 0, 0.56, -0.235, { rx: -0.18, bevel: 0.014 });
}
