import * as THREE from "three";

import { type AreaSpec, type Daylight, Stage } from "../area";
import { type Kit, polygon } from "../kit";
import { drawnKey } from "../prints";
import { type Draw, pictogram, text } from "../signs";
import { mirror } from "../things/mirror";

/**
 * Aircraft toilet, about the size of the 737's forward one: 0.88 m wide, 0.98 m deep, 1.95 m high. The folding door is at z = 0,
 * the toilet stands against the back wall (-z), the basin on the right (+x).
 */
export const LAV = { w: 0.88, d: 0.98, h: 1.95 } as const;

export const LAVATORY_SPEC: AreaSpec = {
  name: "lavatory",
  room: { min: [-LAV.w / 2, 0, -LAV.d], max: [LAV.w / 2, LAV.h, 0] },
  eye: [-0.1, 1.45, -0.35],
  near: 0.01,
  spacing: 0.4,
  exposure: 2,
  outside: { day: {} },
};

const SHELL = "laminate#e2e3e0";
const { w: W, d: D, h: H } = LAV;
const FLAT = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
const flat = (x: number, y: number, z: number) => FLAT.clone().setPosition(x, y, z);
const oval = (x: number, y: number, rx: number, ry: number, hole = false) => new THREE.Path().absellipse(x, y, rx, ry, 0, Math.PI * 2, hole, 0);

export async function lavatory(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}) {
  const stage = new Stage();
  const k = stage.kit;
  room(k);
  bowl(k);
  basin(k);
  small(k);
  stage.put(mirror(0.734, 0.81), [W / 2 - 0.009, 1.41, -0.46], -Math.PI / 2, "Mirror");
  stage.piece("Lavatory door", door, [-W / 2 + 0.02, 0, 0.012], -1.15);
  return stage.finish(renderer, LAVATORY_SPEC, opts);
}

function room(k: Kit) {
  k.box("mat#5c6166", W, 0.02, D + 0.9, 0, -0.02, -D / 2 + 0.45, { bevel: 0 });
  k.box("steel", W - 0.1, 0.012, 0.06, 0, 0, 0.01, { bevel: 0.004 });
  k.box(SHELL, W, 0.02, D, 0, H, -D / 2, { bevel: 0 });
  // The left wall leans in towards the ceiling as the cabin's side does.
  k.extrude(SHELL, polygon([[-W / 2 - 0.03, 0], [-W / 2, 0], [-W / 2, 1.2], [-W / 2 + 0.09, H], [-W / 2 - 0.03, H]]), D, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, -D / 2) });
  k.box(SHELL, 0.03, H, D, W / 2 + 0.015, 0, -D / 2, { bevel: 0 });
  k.box(SHELL, W, H, 0.03, 0, 0, -D - 0.015, { bevel: 0 });
  k.box(SHELL, 0.16, H, 0.03, W / 2 - 0.08, 0, 0, { bevel: 0.004 });
  k.box(SHELL, W, H - 1.84, 0.03, 0, 1.84, 0, { bevel: 0.004 });
  k.box("alu", 0.02, 1.84, 0.04, W / 2 - 0.165, 0, 0, { bevel: 0.003 });
  for (const x of [-W / 2 + 0.012, W / 2 - 0.012]) k.cyl(SHELL, 0.014, H, x, 0, -D + 0.012, { sides: 14 });
  k.box("alu#c4c7c9", 0.42, 0.02, 0.2, -0.05, H - 0.016, -0.4, { bevel: 0.006 });
  k.box("glow7#f7f8ff", 0.38, 0.004, 0.16, -0.05, H - 0.02, -0.4, { bevel: 0 });
  k.lathe("plastic#d5d4cc", [[0, -0.012], [0.02, -0.012], [0.055, 0], [0.05, 0.03]], 0.24, H, -0.2, { sides: 28 });
  // The corridor outside.
  k.box("laminate#dadbd8", 0.03, 2.1, 0.9, -0.75, 0, 0.5, { bevel: 0 });
  k.box("laminate#dadbd8", 2, 2.1, 0.03, 0, 0, 0.95, { bevel: 0 });
  k.box("laminate#dadbd8", 2, 0.03, 0.95, 0, 2.05, 0.5, { bevel: 0 });
  k.box("glow5#fff2df", 0.5, 0.005, 0.08, 0, 2.045, 0.5, { bevel: 0 });
}

/** Vacuum toilet: moulded shroud, dark seat and raised lid, steel bowl, flush button. */
function bowl(k: Kit) {
  const [x, z] = [-0.1, -D + 0.3];
  const plan = new THREE.Shape();
  plan.moveTo(-0.33, 0.3);
  plan.lineTo(-0.33, 0.02);
  plan.bezierCurveTo(-0.3, -0.24, -0.14, -0.28, 0, -0.28);
  plan.bezierCurveTo(0.14, -0.28, 0.27, -0.24, 0.3, 0.02);
  plan.lineTo(0.3, 0.3);
  plan.closePath();
  plan.holes.push(oval(0, -0.02, 0.125, 0.16, true));
  k.extrude("laminate#d3d4d0", plan, 0.38, { bevel: 0.012, matrix: flat(x, 0.2, z) });
  const seat = new THREE.Shape();
  seat.absellipse(0, -0.03, 0.18, 0.225, 0, Math.PI * 2, false, 0);
  seat.holes.push(oval(0, -0.02, 0.115, 0.15, true));
  k.extrude("plastic#4a4e52", seat, 0.022, { bevel: 0.008, curveSegments: 28, matrix: flat(x, 0.405, z) });
  k.lathe("steel#c9ccce", [[0.128, 0.392], [0.11, 0.3], [0.06, 0.2], [0.03, 0.18]], x, 0, z + 0.03, { sides: 36 });
  k.cyl("rubber#1b1c1d", 0.032, 0.004, x, 0.185, z + 0.03, { sides: 22 });
  const lid = new THREE.Shape();
  lid.absellipse(0, 0.2, 0.19, 0.225, 0, Math.PI * 2, false, 0);
  k.extrude("plastic#4a4e52", lid, 0.018, { bevel: 0.007, curveSegments: 28, matrix: new THREE.Matrix4().makeRotationX(-0.14).setPosition(x, 0.43, z - 0.23) });
  k.box("laminate#d3d4d0", W, 0.62, 0.05, 0, 0, -D + 0.025, { bevel: 0.008 });
  k.cyl("steel", 0.028, 0.012, 0.3, 0.72, -D + 0.006, { axis: "z", sides: 28 });
  k.cyl("paint#2f6ea3", 0.02, 0.01, 0.3, 0.72, -D + 0.016, { axis: "z", sides: 24 });
  k.print(sign("flush", 0.11, 0.06, (c, w, h) => {
    c.fillStyle = "#1f5f9f";
    c.fillRect(0, 0, w, h);
    text(c, "PRESS TO FLUSH", w / 2, h * 0.36, h * 0.2, { align: "center", max: w * 0.9 });
    text(c, "Close lid first", w / 2, h * 0.7, h * 0.16, { align: "center", weight: 400, max: w * 0.9 });
  }), 0.11, 0.06, 0.3, 0.8, -D + 0.0015);
}

const sign = (name: string, w: number, h: number, draw: Draw) => drawnKey(`lav_${name}`, { w, h, pxPerM: 2400, draw });

/** Steel basin in a corner shelf, tap with two push heads, mirror, towels, soap and the waste flap. */
function basin(k: Kit) {
  const top = 0.83;
  const plan = new THREE.Shape();
  plan.moveTo(0.44, -0.02);
  plan.lineTo(0.44, 0.74);
  plan.lineTo(0.2, 0.74);
  plan.bezierCurveTo(0.17, 0.6, 0.06, 0.5, 0.06, 0.36);
  plan.bezierCurveTo(0.06, 0.2, 0.2, 0.14, 0.24, -0.02);
  plan.closePath();
  plan.holes.push(oval(0.255, 0.36, 0.13, 0.155, true));
  k.extrude("laminate#a9adad", plan, 0.03, { bevel: 0.008, curveSegments: 24, matrix: flat(0, top, -0.08) });
  k.lathe("steel#c4c7c9", [[0.14, top + 0.016], [0.115, top - 0.05], [0.06, top - 0.096], [0.012, top - 0.1]], 0.255, 0, -0.44, { sides: 40 });
  k.cyl("chrome", 0.016, 0.004, 0.255, top - 0.098, -0.44, { sides: 20 });
  // Curved cupboard front that follows the shelf, with the waste door in it.
  const front = new THREE.Shape();
  front.moveTo(0.225, 0.72);
  front.bezierCurveTo(0.2, 0.6, 0.095, 0.5, 0.095, 0.36);
  front.bezierCurveTo(0.095, 0.2, 0.23, 0.14, 0.265, 0);
  front.lineTo(0.29, 0);
  front.bezierCurveTo(0.255, 0.15, 0.117, 0.21, 0.117, 0.36);
  front.bezierCurveTo(0.117, 0.49, 0.22, 0.59, 0.247, 0.72);
  front.closePath();
  k.extrude("laminate#d3d4d0", front, top - 0.09, { bevel: 0.003, curveSegments: 24, matrix: flat(0, 0.09 + (top - 0.09) / 2, -0.08) });
  k.box("laminate#3f4346", 0.02, 0.09, 0.6, 0.27, 0, -0.44, { bevel: 0.002 });
  k.pipe("chrome", [[0.4, top + 0.015, -0.44], [0.4, top + 0.1, -0.44], [0.3, top + 0.1, -0.44], [0.29, top + 0.08, -0.44]], 0.011, { bend: 0.03, sides: 16 });
  for (const [z, colour] of [[-0.51, "#b3221c"], [-0.37, "#1f5f9f"]] as const) {
    k.cyl("chrome", 0.017, 0.045, 0.4, top + 0.015, z, { sides: 22 });
    k.cyl(`paint${colour}`, 0.008, 0.002, 0.4, top + 0.06, z, { sides: 16 });
  }
  k.box("chrome#eef1f1", 0.006, 0.82, 0.74, W / 2 - 0.004, 1, -0.46, { bevel: 0.002 });
  for (const y of [0.985, 1.82]) k.box("alu", 0.02, 0.016, 0.76, W / 2 - 0.01, y, -0.46, { bevel: 0.003 });
  k.box("glow9#f7f8ff", 0.03, 0.05, 0.66, W / 2 - 0.02, 1.85, -0.46, { bevel: 0.006 });
  k.box("steel", 0.2, 0.13, 0.012, 0.32, 1.26, -D + 0.006, { bevel: 0.003 });
  k.box("rubber#0f1011", 0.15, 0.045, 0.01, 0.32, 1.3, -D + 0.01, { bevel: 0.002 });
  k.box("paint#f0efe9", 0.13, 0.03, 0.02, 0.32, 1.303, -D + 0.018, { rx: 0.3, bevel: 0.002 });
  k.cyl("plastic#e4e6e2", 0.02, 0.1, 0.38, top + 0.015, -0.68, { sides: 22 });
  k.cyl("chrome", 0.006, 0.03, 0.38, top + 0.115, -0.68, { sides: 12 });
  k.box("steel", 0.006, 0.1, 0.17, 0.0945, 0.56, -0.44, { bevel: 0.002 });
  k.box("rubber#1a1c1d", 0.004, 0.012, 0.13, 0.092, 0.63, -0.44, { bevel: 0.001 });
  k.print(sign("waste", 0.1, 0.05, (c, w, h) => {
    c.fillStyle = "#b9bcbe";
    c.fillRect(0, 0, w, h);
    text(c, "TOWEL DISPOSAL", w / 2, h * 0.5, h * 0.24, { align: "center", colour: "#15181b", max: w * 0.92 });
  }), 0.1, 0.05, 0.3, 1.2, -D + 0.0015);
}

/** Paper, grab handle, placards, call button, changing table. */
function small(k: Kit) {
  const wall = -W / 2;
  k.box("steel", 0.02, 0.16, 0.28, wall + 0.01, 0.62, -0.46, { bevel: 0.004 });
  for (const z of [-0.53, -0.4]) {
    k.cyl("paint#f1f0ea", 0.05, 0.1, wall + 0.06, 0.7, z, { axis: "z", sides: 32 });
    k.cyl("paint#b7a98c", 0.018, 0.102, wall + 0.06, 0.7, z, { axis: "z", sides: 18 });
  }
  k.strap("paint#f1f0ea", [[wall + 0.108, 0.7, -0.4], [wall + 0.11, 0.64, -0.4], [wall + 0.106, 0.57, -0.4]], 0.095, [1, 0, 0], 0.0006);
  k.pipe("chrome", [[wall + 0.005, 0.85, -0.72], [wall + 0.05, 0.85, -0.72], [wall + 0.05, 0.85, -0.3], [wall + 0.005, 0.85, -0.3]], 0.011, { bend: 0.03, sides: 16 });
  k.print(sign("smoke", 0.16, 0.1, (c, w, h) => {
    c.fillStyle = "#f2f1ec";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#3a4046";
    c.fillRect(w * 0.1, h * 0.44, w * 0.24, h * 0.1);
    pictogram.no!(c, w * 0.22, h * 0.49, h * 0.72, "");
    text(c, "No smoking", w * 0.45, h * 0.32, h * 0.17, { colour: "#b3221c", weight: 700, max: w * 0.52 });
    text(c, "in the lavatory.", w * 0.45, h * 0.52, h * 0.13, { colour: "#23282c", weight: 500, max: w * 0.52 });
    text(c, "Smoke detector fitted.", w * 0.45, h * 0.7, h * 0.11, { colour: "#23282c", weight: 500, max: w * 0.52 });
  }), 0.16, 0.1, -0.12, 1.56, -D + 0.0015);
  k.print(sign("seat", 0.16, 0.045, (c, w, h) => {
    c.fillStyle = "#1c2024";
    c.fillRect(0, 0, w, h);
    text(c, "RETURN TO SEAT", w / 2, h * 0.52, h * 0.44, { align: "center", colour: "#e9a13a", max: w * 0.9 });
  }), 0.16, 0.045, -0.12, 1.68, -D + 0.0015);
  k.box("plastic#cfcec6", 0.05, 0.05, 0.01, 0.3, 0.62, -D + 0.055, { bevel: 0.004 });
  k.box("glow0.8#ffb04a", 0.03, 0.03, 0.002, 0.3, 0.63, -D + 0.061, { bevel: 0 });
  // Changing table, folded shut.
  k.box("laminate#dadbd8", 0.5, 0.42, 0.03, -0.14, 1.0, -D + 0.012, { bevel: 0.012 });
  k.box("steel", 0.08, 0.02, 0.012, -0.14, 1.36, -D + 0.032, { bevel: 0.004 });
}

/** Two-leaf folding door hinged on the left; closed when its angle is 0. */
function door(k: Kit) {
  const w = W - 0.19;
  for (const x of [0, w / 2]) {
    k.box(SHELL, w / 2 - 0.004, 1.82, 0.022, x + w / 4, 0.01, 0, { bevel: 0.004 });
    k.box("alu", 0.012, 1.82, 0.026, x + w / 2 - 0.006, 0.01, 0, { bevel: 0.003 });
  }
  k.box("steel", 0.09, 0.05, 0.012, w - 0.07, 1.02, -0.016, { bevel: 0.004 });
  k.box("chrome", 0.03, 0.03, 0.02, w - 0.07, 1.03, -0.026, { bevel: 0.006 });
  k.box("steel", 0.12, 0.06, 0.01, w - 0.09, 1.02, 0.015, { bevel: 0.004 });
  k.print(sign("vacant", 0.08, 0.025, (c, pw, ph) => {
    c.fillStyle = "#1f7a45";
    c.fillRect(0, 0, pw, ph);
    text(c, "VACANT", pw / 2, ph * 0.55, ph * 0.66, { align: "center", weight: 700 });
  }), 0.08, 0.025, w - 0.09, 1.05, 0.0205);
  k.print(sign("door", 0.14, 0.14, (c, pw, ph) => {
    c.fillStyle = "#dddcd5";
    c.fillRect(0, 0, pw, ph);
    for (const x of [0.33, 0.67]) pictogram.person!(c, pw * x, ph * 0.45, ph * 0.56, "#2b3136");
    text(c, "Lavatory", pw / 2, ph * 0.88, ph * 0.13, { align: "center", colour: "#2b3136" });
  }), 0.14, 0.14, w / 4, 1.42, 0.0125);
}
