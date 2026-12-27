import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, Mat, V3 } from "../kit";
import { drawnKey } from "../prints";
import { creased, foldedQuilt, pillow } from "./bedding";
import { screenKey, type Show } from "./screens";
import { cushion } from "./seat";

const smooth = THREE.MathUtils.smoothstep;
const groove = (d: number, w: number) => Math.exp(-((d / w) ** 2));

export interface ReclinerStyle {
  /** Seat width between the consoles, and width of a console. */
  seat: number;
  arm: number;
  cloth: Mat;
  head: Mat;
  trim: Mat;
  /** Thread that quilts the cushions into channels this far apart. */
  channel: number;
  screen: boolean;
}
export const PREMIUM: ReclinerStyle = { seat: 0.47, arm: 0.1, cloth: "fabric#3f4c5f", head: "leather#7d6a55", trim: "wood#6d5342", channel: 0.13, screen: true };
export const DOMESTIC_FIRST: ReclinerStyle = { seat: 0.53, arm: 0.12, cloth: "leather#4a4f58", head: "leather#3b4048", trim: "gloss#2b2e33", channel: 0.105, screen: false };
export const RECLINER = { tilt: 0.24, premium: 0.965, domestic: 0.94 } as const;

export const reclinerStep = (s: ReclinerStyle) => s.seat + s.arm;
export const reclinersWidth = (s: ReclinerStyle, n: number) => n * reclinerStep(s) + s.arm;

export interface ReclinerState {
  show: Show;
  /** Leg rest and foot bar up, back further down. */
  back?: boolean;
  /** Pillow and folded blanket on the seat. */
  ready?: boolean;
}

export function recliners(k: Kit, style: ReclinerStyle, n: number, seed: number, states: readonly ReclinerState[]) {
  const step = reclinerStep(style);
  for (let i = 0; i < n; i++) k.at((i - (n - 1) / 2) * step, 0, 0, 0, () => recliner(k, style, seed * 7 + i, states[i % states.length]!));
  for (let i = 0; i <= n; i++) k.at((i - n / 2) * step, 0, 0, 0, () => console_(k, style, i === 0 ? -1 : i === n ? 1 : 0, seed + i));
  const l = reclinersWidth(style, n) - 0.12;
  for (const z of [-0.06, -0.38]) k.cyl("steel#9a9ea0", 0.022, l, 0, 0.27, z, { axis: "x", sides: 18 });
  k.box("paint#3b4044", l, 0.1, 0.42, 0, 0.21, -0.22, { bevel: 0.01 });
  for (const s of [-1, 1]) {
    const x = s * (l / 2 - 0.2);
    k.box("steel#a5a9ab", 0.05, 0.22, 0.05, x, 0.01, -0.05, { bevel: 0.006, rx: 0.2 });
    k.box("steel#a5a9ab", 0.05, 0.22, 0.05, x, 0.01, -0.36, { bevel: 0.006, rx: -0.2 });
    k.box("steel#8b8f91", 0.045, 0.014, 0.5, x, 0.002, -0.2, { bevel: 0.003 });
  }
}

function recliner(k: Kit, { seat: w, cloth, head, channel, screen }: ReclinerStyle, seed: number, state: ReclinerState) {
  const channels = (v: number) => 0.007 * groove((((v / channel) % 1) + 1) % 1 - 0.5, 0.05);
  const tilt = RECLINER.tilt + (state.back ? 0.2 : 0);
  k.geo(cloth, cushion(w, 0.15, 0.5, 0.05, [22, 8, 22], (v) => {
    if (v.y > 0) v.y += 0.014 * smooth(Math.abs(v.x), w * 0.3, w * 0.48) - 0.012 * groove(v.z - 0.1, 0.16) - channels(v.z) + creased(v, seed, 0.0016);
    if (v.z < -0.12) v.y -= 0.03 * smooth(-v.z, 0.12, 0.25);
  }), new THREE.Matrix4().makeRotationX(0.05).setPosition(0, 0.395, -0.25));
  k.with(new THREE.Matrix4().makeRotationX(state.back ? 1.0 : 0.1).setPosition(0, 0.4, -0.49), () => {
    k.geo(cloth, cushion(w - 0.04, 0.3, 0.07, 0.03, [14, 12, 5], (v) => {
      if (v.z < 0) v.z += channels(v.y) - creased(v, seed + 2, 0.0014);
    }), new THREE.Matrix4().setPosition(0, -0.16, 0));
  });
  k.with(new THREE.Matrix4().makeRotationX(tilt).setPosition(0, 0.44, 0), () => {
    k.geo(cloth, cushion(w, 0.62, 0.12, 0.045, [22, 26, 7], (v) => {
      if (v.z < 0) {
        v.z -= 0.032 * smooth(Math.abs(v.x), w * 0.27, w * 0.46) + 0.014 * groove(v.y + 0.14, 0.13);
        v.z += channels(v.y) - creased(v, seed, 0.0016);
      }
    }), new THREE.Matrix4().setPosition(0, 0.31, 0));
    k.geo(head, cushion(w * 0.92, 0.23, 0.11, 0.045, [24, 16, 8], (v) => {
      v.z -= 0.06 * smooth(Math.abs(v.x), w * 0.24, w * 0.44);
      if (v.z < 0) v.z -= creased(v, seed + 4, 0.002);
    }), new THREE.Matrix4().setPosition(0, 0.715, -0.012));
    const hang: V3[] = [[0, 0.62, -0.08], [0, 0.72, -0.077], [0, 0.79, -0.072], [0, 0.836, -0.04], [0, 0.842, 0.004], [0, 0.81, 0.047], [0, 0.75, 0.054]];
    k.strap("fabric#e9e5da", new THREE.CatmullRomCurve3(hang.map((p) => new THREE.Vector3(...p)), false, "centripetal").getSpacedPoints(24).map((p): V3 => [p.x, p.y, p.z]), w * 0.44, [0, 0, -1], 0.0018);
    k.geo("plastic#b9bab7", cushion(w + 0.03, 0.8, 0.07, 0.032, [18, 20, 7], (v) => {
      v.x *= 1 - 0.12 * smooth(v.y, 0.2, 0.4) ** 1.4;
      if (v.z > 0) v.z -= 0.016 * smooth(Math.abs(v.x), w * 0.3, w * 0.52) + 0.012 * smooth(v.y, 0.24, 0.4);
    }), new THREE.Matrix4().setPosition(0, 0.37, 0.07));
    if (screen) {
      k.box("gloss#0f1012", 0.33, 0.215, 0.012, 0, 0.46, 0.103, { bevel: 0.006 });
      if (state.show !== "off") k.print(screenKey(state.show), 0.295, 0.167, 0, 0.5675, 0.1095);
      k.cyl("plastic#d5d4cd", 0.012, 0.004, 0.13, 0.435, 0.104, { axis: "z", sides: 18 });
    }
    k.geo("leather#2c3442", cushion(w - 0.08, 0.22, 0.035, 0.014, [14, 12, 4], (v) => {
      if (v.z > 0) v.z += 0.018 * smooth(v.y, -0.1, 0.1) * (1 - (v.x / (w * 0.42)) ** 2) + creased(v, seed + 11, 0.002);
    }), new THREE.Matrix4().setPosition(0, 0.18, 0.112));
    k.print(drawnKey("recliner_reading", { w: 0.21, h: 0.12, pxPerM: 1500, draw: (c, pw, ph) => {
      const g = c.createLinearGradient(0, 0, 0, ph);
      g.addColorStop(0, "#d8b36a");
      g.addColorStop(1, "#2f5d6b");
      c.fillStyle = g;
      c.fillRect(0, 0, pw, ph);
      c.fillStyle = "#ffffff";
      c.font = `700 ${ph * 0.3}px Georgia`;
      c.fillText("Aloft", pw * 0.06, ph * 0.36);
    } }), 0.21, 0.12, 0.02, 0.352, 0.13, { rx: -0.05, rz: 0.03 * Math.sin(seed) });
  });
  for (const s of [-1, 1]) k.strap("fabric#7f8890", [[s * (w / 2 - 0.02), 0.44, -0.04], [s * (w / 2 - 0.09), 0.486, -0.13], [s * 0.05, 0.474, -0.21]], 0.047, [0, 1, 0], 0.002);
  k.box("steel#d5d8d9", 0.064, 0.016, 0.052, 0, 0.47, -0.215, { bevel: 0.004, ry: 0.1 * Math.sin(seed) });
  if (state.ready) {
    k.with(new THREE.Matrix4().makeRotationX(1.25).setPosition(0.01, 0.5, -0.03), () => pillow(k, "fabric#d3cfc4", 0.4, 0.28, 0.1, seed));
    k.at(0, 0.475, -0.3, 0.05, () => foldedQuilt(k, "fabric#56657d", 0.34, 0.22, 0.07, seed));
  }
}

function console_(k: Kit, { arm: a, trim }: ReclinerStyle, end: number, seed: number) {
  const w = end ? a * 0.72 : a;
  const x = end * (a - w) * 0.5 * -1;
  k.geo("plastic#a6a8a6", cushion(w, 0.34, 0.5, 0.024, [6, 10, 14], (v) => {
    if (v.z < 0) v.y += 0.06 * smooth(-v.z, 0.05, 0.25) * (v.y < 0 ? 1 : 0);
  }), new THREE.Matrix4().setPosition(x, 0.44, -0.2));
  k.geo("leather#3a4049", cushion(w - 0.012, 0.03, 0.3, 0.013, [6, 4, 12], () => {}), new THREE.Matrix4().setPosition(x, 0.622, -0.1));
  k.box(trim, w - 0.01, 0.014, 0.17, x, 0.61, -0.355, { bevel: 0.005 });
  k.box("rubber#24272a", w * 0.5, 0.002, 0.045, x, 0.6245, -0.33, { bevel: 0.0008 });
  if (!end && seed % 2) k.lathe("glass#e6eff2", [[0, 0.002], [0.026, 0.003], [0.032, 0.08], [0.03, 0.08], [0.024, 0.008]], x, 0.625, -0.39, { sides: 26 });
}

/** The table out of the armrest, in front of a sitter whose backrest is hinged at z 0. */
export function armTable(k: Kit, lay: () => void) {
  k.box("plastic#4a4e52", 0.42, 0.018, 0.27, 0, 0.665, -0.5, { bevel: 0.007 });
  k.box("steel#8d9193", 0.03, 0.03, 0.26, 0.2, 0.638, -0.42, { bevel: 0.006 });
  k.at(0, 0.683, -0.5, 0, lay);
}

/** Tray meal of the back cabins: hot dish in foil, salad, roll, cake, water, cutlery roll. 0.34 x 0.23 m. */
export function trayMeal(k: Kit, seed: number) {
  const random = mulberry32(seed + 40);
  k.box("plastic#8b9095", 0.345, 0.008, 0.235, 0, 0, 0, { bevel: 0.004 });
  k.box("paint#e8e6e0", 0.325, 0.001, 0.215, 0, 0.008, 0, { bevel: 0 });
  const dish = (x: number, z: number, w: number, d: number, h: number, mat: Mat) => {
    for (const [dx, dz, bw, bd] of [[0, d / 2, w, 0.004], [0, -d / 2, w, 0.004], [w / 2, 0, 0.004, d], [-w / 2, 0, 0.004, d]] as const) k.box(mat, bw + 0.004, h, bd, x + dx, 0.009, z + dz, { bevel: 0.0015 });
    k.box(mat, w, 0.004, d, x, 0.009, z, { bevel: 0.001 });
  };
  const pile = (mat: Mat, x: number, z: number, n: number, spread: readonly [number, number], r: number, y = 0.018) => {
    for (let i = 0; i < n; i++) k.geo(mat, new THREE.SphereGeometry(r * (0.75 + random() * 0.5), 12, 9).scale(1.25, 0.7, 1), new THREE.Matrix4().makeRotationY(random() * 3).setPosition(x + (random() - 0.5) * spread[0], y + random() * 0.008, z + (random() - 0.5) * spread[1]));
  };
  dish(-0.075, 0.045, 0.155, 0.11, 0.032, "alu#cfd2d3");
  pile("paint#ece6d2", -0.11, 0.045, 60, [0.06, 0.085], 0.006, 0.022);
  pile(seed % 2 ? "gloss#8a4a22" : "gloss#c08a2e", -0.045, 0.045, 14, [0.05, 0.08], 0.013, 0.02);
  pile("paint#4c7a2e", -0.075, 0.07, 6, [0.03, 0.03], 0.007, 0.03);
  dish(0.09, 0.055, 0.1, 0.085, 0.03, "gloss#eef0ee");
  pile("paint#5f8d3a", 0.09, 0.055, 16, [0.07, 0.055], 0.012);
  pile("gloss#c2321f", 0.09, 0.055, 4, [0.06, 0.05], 0.011, 0.028);
  dish(0.1, -0.05, 0.075, 0.075, 0.025, "gloss#eef0ee");
  k.box("paint#5a3421", 0.055, 0.022, 0.05, 0.1, 0.012, -0.05, { bevel: 0.005 });
  k.box("paint#f0e6d6", 0.053, 0.006, 0.048, 0.1, 0.034, -0.05, { bevel: 0.0025 });
  k.geo("paint#c08a4a", new THREE.SphereGeometry(0.03, 24, 16).scale(1.2, 0.72, 0.9), new THREE.Matrix4().setPosition(0.02, 0.028, -0.062));
  k.lathe("glass#e6eff2", [[0, 0.002], [0.024, 0.003], [0.033, 0.07], [0.031, 0.07], [0.022, 0.008]], -0.05, 0.009, -0.062, { sides: 26 });
  k.cyl("glass#cfe3ea", 0.027, 0.045, -0.05, 0.013, -0.062, { sides: 24 });
  k.box("paint#dfe3e6", 0.045, 0.012, 0.16, -0.135, 0.009, -0.03, { bevel: 0.004, ry: 0.05 });
}

/** The folding table of an economy seat let down in front of the sitter behind it; the seat ahead is hinged at z 0. */
export function trayTable(k: Kit, lay?: () => void) {
  k.box("plastic#c6c8c8", 0.4, 0.018, 0.25, 0, 0.695, 0.29, { bevel: 0.007 });
  for (const s of [-1, 1]) k.box("plastic#8f9395", 0.016, 0.022, 0.24, s * 0.206, 0.69, 0.2, { bevel: 0.005 });
  if (lay) k.at(0, 0.713, 0.29, Math.PI, lay);
}
