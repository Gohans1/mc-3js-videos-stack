import * as THREE from "three";

import type { Kit, V3 } from "../kit";
import { plateKey } from "../prints";

/** Ground-station antenna: reflector 9 m across on a pedestal. `mount` is the height of its tilting axis. */
export const DISH = { r: 4.5, depth: 1.45, mount: 5.1, pad: 0.55 } as const;

const curve = (r: number) => (DISH.depth * r * r) / (DISH.r * DISH.r);

/** Reflector with its back frame and feed, looking along +y from its own vertex; tilt it with a matrix. */
export function reflector(k: Kit) {
  const { r: R } = DISH;
  const rings = Array.from({ length: 15 }, (_, i) => (i / 14) * R);
  k.lathe("paint#dcdcd6", rings.map((r) => [Math.max(r, 0.001), curve(r)] as const), 0, 0, 0, { sides: 96 });
  k.lathe("paint#b9bab4", [...rings].reverse().map((r) => [Math.max(r, 0.001), curve(r) - 0.035] as const), 0, 0, 0, { sides: 96 });
  k.lathe("paint#c9cac4", [[R, curve(R) - 0.035], [R + 0.03, curve(R) - 0.03], [R + 0.03, curve(R) + 0.01], [R, curve(R)]], 0, 0, 0, { sides: 96 });
  // Panel joints: rings and spokes standing a hair proud of the face.
  for (const r of [1.3, 2.9]) k.pipe("rubber#77786f", Array.from({ length: 72 }, (_, i) => [Math.cos((i / 72) * Math.PI * 2) * r, curve(r) + 0.002, Math.sin((i / 72) * Math.PI * 2) * r] as const), 0.007, { closed: true, sides: 5, bend: 0 });
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const from = i % 2 ? 2.9 : i % 4 ? 1.3 : 0.4;
    const line = Array.from({ length: 9 }, (_, j) => {
      const r = from + ((R - 0.02 - from) * j) / 8;
      return [Math.cos(a) * r, curve(r) + 0.002, Math.sin(a) * r] as const;
    });
    k.pipe("rubber#77786f", line, 0.006, { sides: 5, bend: 0 });
  }
  // Back frame: radial trusses tied by two hoops into a hub drum.
  const steel = "paint#a9aba6";
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const at = (r: number, y: number): V3 => [Math.cos(a) * r, y, Math.sin(a) * r];
    k.pipe(steel, [0.7, 1.7, 2.7, 3.7, 4.35].map((r) => at(r, curve(r) - 0.09)), 0.032, { sides: 8, bend: 0 });
    k.pipe(steel, [at(0.7, -0.75), at(2.0, -0.42), at(3.1, 0.18), at(4.2, curve(4.2) - 0.1)], 0.032, { sides: 8, bend: 0 });
    for (const [r, y] of [[1.2, -0.62], [2.0, -0.42], [3.1, 0.18]] as const) k.pipe(steel, [at(r, y), at(r + 0.5, curve(r + 0.5) - 0.09)], 0.02, { sides: 6 });
    for (const [r, y] of [[1.2, -0.62], [2.0, -0.42], [3.1, 0.18]] as const) k.pipe(steel, [at(r, y), at(r - 0.35, curve(r - 0.35) - 0.09)], 0.02, { sides: 6 });
  }
  for (const [r, y] of [[2.0, -0.42], [3.1, 0.18]] as const) k.pipe(steel, Array.from({ length: 48 }, (_, i) => [Math.cos((i / 48) * Math.PI * 2) * r, y, Math.sin((i / 48) * Math.PI * 2) * r] as const), 0.026, { closed: true, sides: 6, bend: 0 });
  k.cyl("paint#c9cac4", 0.75, 0.75, 0, -0.85, 0, { sides: 40, bevel: 0.02 });
  // Feed: horn from the middle, small mirror held by four struts.
  k.lathe("paint#d8d8d2", [[0.42, 0.02], [0.4, 0.5], [0.22, 1.25], [0.24, 1.3], [0.2, 1.3]], 0, 0, 0, { sides: 40 });
  k.cyl("gloss#e9e7dd", 0.21, 0.01, 0, 1.3, 0, { sides: 32 });
  k.lathe("paint#dcdcd6", [[0, 3.0], [0.25, 3.05], [0.52, 3.2], [0.54, 3.24], [0.3, 3.4], [0, 3.45]], 0, 0, 0, { sides: 48 });
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    k.pipe("paint#c9cac4", [[Math.cos(a) * 0.5, 3.24, Math.sin(a) * 0.5], [Math.cos(a) * 3.1, curve(3.1), Math.sin(a) * 3.1]], 0.035, { sides: 10 });
  }
  k.lathe("glow3#ff3a2a", [[0, 0.1], [0.05, 0.08], [0.06, 0]], 0, 3.45, 0, { sides: 16 });
}

/** Concrete pad, turning pedestal, yoke, drives, ladder, platform and cabinet. `aim` is [turn, height above the horizon] in radians. */
export function groundStation(k: Kit, aim: readonly [number, number]) {
  const { mount, pad } = DISH;
  k.box("concrete#a19d92", 6.2, pad, 6.2, 0, pad - 0.75 + 0.2 - pad + 0.1, 0, { bevel: 0.02 });
  k.box("concrete#a19d92", 3.2, 0.55, 3.2, 0, 0.05, 0, { bevel: 0.02 });
  const white = "paint#cfcfc8";
  k.lathe(white, [[0.95, 0.6], [0.95, 0.68], [0.72, 0.76], [0.62, 3.4], [0.78, 3.5], [0.78, 3.6]], 0, 0, 0, { sides: 48 });
  for (let i = 0; i < 16; i++) k.cyl("steel", 0.025, 0.05, Math.cos((i / 16) * Math.PI * 2) * 0.86, 0.68, Math.sin((i / 16) * Math.PI * 2) * 0.86, { sides: 6 });
  k.box(white, 0.02, 1.7, 0.72, -0.66, 0.95, 0, { bevel: 0.006 });
  k.at(0, 0, 0, aim[0], () => {
    k.lathe("steel#8d9190", [[0.82, 3.6], [0.86, 3.62], [0.86, 3.74], [0.82, 3.76]], 0, 0, 0, { sides: 48 });
    k.box(white, 1.9, 0.35, 1.3, 0, 3.76, 0.1, { bevel: 0.03 });
    for (const s of [-1, 1]) {
      const arm = new THREE.Shape([[-0.6, 0], [0.7, 0], [0.32, 1.35], [-0.26, 1.35]].map(([x, y]) => new THREE.Vector2(x, y)));
      k.extrude(white, arm, 0.14, { bevel: 0.015, matrix: new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(s * 0.98, 4.05, 0.05) });
      k.cyl("steel#8d9190", 0.16, 0.24, s * 1.02, mount + 0.02, 0, { axis: "x", sides: 32 });
    }
    // Jack screw behind, motor boxes, cable loops.
    const lean = Math.PI / 2 - aim[1];
    k.pipe("steel#7d8285", [[0, 3.95, -1.25], [0, mount - 0.55 * Math.cos(lean) - 0.4, -1.1 + 0.2 * Math.sin(lean)]], 0.055, { sides: 14 });
    k.box("paint#8d9190", 0.5, 0.42, 0.7, 0, 3.72, -1.2, { bevel: 0.03 });
    k.box("paint#8d9190", 0.5, 0.5, 0.42, 0.75, 3.8, 0.95, { bevel: 0.03 });
    for (let i = 0; i < 4; i++) k.pipe("rubber#1c1d1e", [[0.3 + i * 0.06, 4.1, -0.5], [0.45 + i * 0.07, 3.3, -0.95], [0.5 + i * 0.03, 2.2, -0.68], [0.45 + i * 0.03, 0.8, -0.62]], 0.022, { bend: 0.3, sides: 8 });
    k.with(new THREE.Matrix4().makeRotationX(lean).setPosition(0, mount, 0), () => k.at(0, 0.62, 0, 0, () => reflector(k)));
  });
  // Ladder and ring platform.
  for (const s of [-1, 1]) k.pipe("steel#9b9f9f", [[1.0, 0.6, s * 0.2], [0.95, 4.4, s * 0.2]], 0.02, { sides: 10 });
  for (let y = 0.85; y < 3.5; y += 0.29) k.pipe("steel#9b9f9f", [[0.99, y, -0.2], [0.99, y, 0.2]], 0.013, { sides: 8 });
  k.box("paint#59636b", 0.9, 1.5, 0.45, -1.9, 0.05, 1.95, { bevel: 0.01 });
  for (const s of [-1, 1]) k.box("paint#626d75", 0.42, 1.38, 0.012, -1.9 + s * 0.215, 0.1, 2.18, { bevel: 0.003 });
  k.print(plateKey(["DANGER", "RF RADIATION"], 0.34, 0.2, "#e9b90e", "#15181b"), 0.34, 0.2, -1.68, 1.12, 2.188);
}

/** Site office on two axles: ribbed cream walls, windows with a light on, air conditioner, steps, drawbar. Door side to +z. */
export function siteTrailer(k: Kit) {
  const [w, h, d, y] = [6.4, 2.35, 2.45, 0.68];
  k.box("paint#cbc7b8", w, h, d, 0, y, 0, { bevel: 0.03 });
  for (const s of [-1, 1]) for (let x = -w / 2 + 0.12; x < w / 2; x += 0.16) k.box("paint#c4c0b0", 0.05, h - 0.2, 0.014, x, y + 0.08, s * (d / 2 + 0.004), { bevel: 0.005 });
  k.box("alu#9da2a4", w + 0.1, 0.07, d + 0.1, 0, y + h - 0.02, 0, { bevel: 0.02 });
  k.box("paint#4b4f52", w, 0.14, 0.12, 0, y - 0.14, 0.9, { bevel: 0.006 });
  k.box("paint#4b4f52", w, 0.14, 0.12, 0, y - 0.14, -0.9, { bevel: 0.006 });
  const window = (x: number, z: number, ry: number, lit: boolean) => k.at(x, y + 0.95, z, ry, () => {
    k.box("alu#b9bdbe", 1.16, 0.86, 0.05, 0, 0, 0.012, { bevel: 0.006 });
    k.box(lit ? "mood3#ffd9a4" : "glassDark#20282d", 1.04, 0.74, 0.012, 0, 0.06, 0.034, { bevel: 0 });
    if (lit) for (let i = 0; i < 17; i++) k.box("paint#dcd8cb", 1.02, 0.004, 0.02, 0, 0.09 + i * 0.041, 0.05, { bevel: 0, rx: 0.5 });
    k.box("glass", 1.04, 0.74, 0.004, 0, 0.06, 0.064, { bevel: 0 });
    k.box("alu#b9bdbe", 0.035, 0.74, 0.02, 0, 0.06, 0.06, { bevel: 0.003 });
  });
  window(-1.9, d / 2, 0, true);
  window(1.9, d / 2, 0, true);
  window(-1.6, -d / 2, Math.PI, false);
  window(w / 2, 0, Math.PI / 2, true);
  k.box("paint#7f8a8f", 0.86, 1.95, 0.05, 0, y + 0.1, d / 2 + 0.012, { bevel: 0.008 });
  k.box("alu#b9bdbe", 0.03, 0.12, 0.05, 0.34, y + 1.02, d / 2 + 0.05, { bevel: 0.006 });
  for (let i = 0; i < 3; i++) k.box("tread#83888a", 0.95, 0.04, 0.26, 0, 0.17 + i * 0.2, d / 2 + 0.72 - i * 0.25, { bevel: 0.004 });
  for (const s of [-1, 1]) k.box("paint#4b4f52", 0.04, 0.12, 0.85, s * 0.45, 0.3, d / 2 + 0.45, { rx: 0.66, bevel: 0.003 });
  k.box("paint#d0cec4", 0.9, 0.62, 0.42, w / 2 - 0.9, y + h + 0.05, -0.3, { bevel: 0.02 });
  for (const x of [0.4, 1.3]) for (const s of [-1, 1]) {
    k.cyl("rubber#1a1b1c", 0.34, 0.2, x, 0.34, s * (d / 2 - 0.16), { axis: "z", sides: 36, bevel: 0.04 });
    k.cyl("steel#8d9190", 0.17, 0.21, x, 0.34, s * (d / 2 - 0.16), { axis: "z", sides: 24 });
  }
  for (const s of [-1, 1]) k.pipe("paint#4b4f52", [[-w / 2, y - 0.08, s * 0.8], [-w / 2 - 1.5, y - 0.1, 0]], 0.045, { sides: 8 });
  k.cyl("steel#7d8285", 0.04, 0.62, -w / 2 - 1.3, 0, 0, { sides: 14 });
  for (const x of [-2.7, 2.7]) for (const s of [-1, 1]) k.box("concrete#99958a", 0.3, 0.54, 0.3, x, 0, s * 0.9, { bevel: 0.01 });
  k.box("mood14#ffe0b0", 0.16, 0.06, 0.1, 0.62, y + 2.05, d / 2 + 0.06, { bevel: 0.01 });
}
