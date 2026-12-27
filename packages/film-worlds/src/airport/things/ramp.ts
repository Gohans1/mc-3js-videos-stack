import * as THREE from "three";

import { type Kit, type Mat, polygon, roundRect, type V3 } from "../kit";
import { plateKey } from "../prints";
import { wheel } from "./carts";

const YELLOW = "paint#dca413";
const WHITE = "gloss#dfe1df";
const DARK = "paint#2b2f33";

export function axle(k: Kit, z: number, half: number, r: number, w = 0.24) {
  for (const s of [-1, 1]) k.at(0, 0, 0, 0, () => wheel(k, r, w, s * half, z));
  k.cyl(DARK, 0.06, half * 2, 0, r, z, { axis: "x", sides: 14 });
}

export function side(k: Kit, mat: Mat, points: readonly (readonly [number, number])[], width: number, x = 0, bevel = 0.02) {
  k.extrude(mat, polygon(points), width, { bevel, matrix: new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(x, 0, 0) });
}

export function beacon(k: Kit, x: number, y: number, z: number) {
  k.cyl(DARK, 0.06, 0.03, x, y, z, { sides: 20 });
  k.cyl("glow3#ff9a2e", 0.05, 0.1, x, y + 0.03, z, { sides: 20, bevel: 0.012 });
}

export function lamps(k: Kit, half: number, y: number, front: number, back: number) {
  for (const s of [-1, 1]) {
    k.cyl("glow1.5#fff6e6", 0.07, 0.03, s * half, y, front, { axis: "z", sides: 20 });
    k.cyl("chrome", 0.085, 0.02, s * half, y, front - 0.008, { axis: "z", sides: 20 });
    k.box("gloss#8d1512", 0.12, 0.16, 0.03, s * half, y - 0.08, back, { bevel: 0.008 });
  }
}

export function driverSeat(k: Kit, x: number, y: number, z: number) {
  k.box("leather#1b1c1e", 0.48, 0.12, 0.48, x, y, z, { bevel: 0.03 });
  k.box("leather#1b1c1e", 0.46, 0.5, 0.11, x, y + 0.1, z - 0.26, { rx: -0.15, bevel: 0.03 });
  k.with(new THREE.Matrix4().makeRotationX(-0.5).setPosition(x, y + 0.38, z + 0.52), () => {
    k.geo("rubber", new THREE.TorusGeometry(0.18, 0.014, 10, 32), new THREE.Matrix4().makeRotationX(Math.PI / 2 - 0.5));
    k.cyl("plastic", 0.03, 0.4, 0, -0.4, 0.04, { sides: 12 });
  });
}

export const LOADER = { length: 7.6, low: 0.72, width: 0.61 } as const;

export function beltLoader(k: Kit, top = 1.95, number = 7) {
  const { length: L, low, width } = LOADER;
  axle(k, 1.6, 0.82, 0.36);
  axle(k, -1.7, 0.82, 0.36);
  k.box(DARK, 1.35, 0.18, 6, 0, 0.42, -0.1, { bevel: 0.02 });
  side(k, YELLOW, [[-3.1, 0.42], [2.6, 0.42], [2.75, 0.6], [2.75, 0.74], [1.15, 0.78], [1.05, 0.68], [-3.1, 0.68]], 0.5, -0.78);
  side(k, YELLOW, [[-3.1, 0.42], [2.6, 0.42], [2.7, 0.66], [-3.1, 0.66]], 0.3, 0.88);
  for (const z of [1.6, -1.7]) for (const s of [-1, 1]) k.box("rubber", 0.34, 0.02, 1, s * 0.84, 0.76, z, { bevel: 0.006 });
  k.box(YELLOW, 0.75, 0.55, 0.12, -0.92, 0.7, 2.45, { bevel: 0.03 });
  k.box("plastic", 0.6, 0.1, 0.2, -0.92, 1.18, 2.36, { bevel: 0.03 });
  driverSeat(k, -0.92, 0.78, 1.6);
  for (const x of [-1.27, -0.57]) for (const z of [1.18, 2.48]) k.pipe(DARK, [[x, 0.7, z], [x, 2.02, z - (z > 2 ? 0.16 : 0)]], 0.022, { sides: 10 });
  k.box(WHITE, 0.86, 0.06, 1.5, -0.92, 2.02, 1.75, { bevel: 0.02 });
  k.box("glass#cfe2dd", 0.66, 0.72, 0.008, -0.92, 1.24, 2.4, { rx: -0.13, bevel: 0 });
  beacon(k, -0.92, 2.08, 1.3);
  lamps(k, 0.9, 0.62, 2.78, -3.12);
  k.print(plateKey(`BL ${String(number).padStart(2, "0")}`, 0.6, 0.18, "#dca413", "#15181b"), 0.6, 0.18, -1.032, 0.56, 0, { ry: -Math.PI / 2 });
  const rise = Math.asin((top - low) / L);
  k.with(new THREE.Matrix4().makeRotationX(-rise).setPosition(0.12, low, -L / 2 - 0.1), () => {
    k.box("rubber#1a1b1d", width, 0.008, L - 0.06, 0, -0.008, L / 2, { bevel: 0.002 });
    for (let z = 0.15; z < L; z += 0.24) k.box("rubber#212225", width - 0.03, 0.006, 0.014, 0, 0, z, { bevel: 0.001 });
    for (const z of [0.05, L - 0.05]) k.cyl("steel", 0.055, width, 0, -0.06, z, { axis: "x", sides: 18 });
    for (const s of [-1, 1]) {
      k.box(YELLOW, 0.07, 0.22, L, s * (width / 2 + 0.045), -0.18, L / 2, { bevel: 0.01 });
      k.box("rubber#17181a", 0.06, 0.03, L, s * (width / 2 + 0.045), 0.04, L / 2, { bevel: 0.01 });
      for (let z = 0.4; z < L; z += 1) k.box("paint#b88709", 0.012, 0.16, 0.06, s * (width / 2 + 0.082), -0.15, z, { bevel: 0.003 });
    }
    k.box(DARK, width, 0.05, L - 0.5, 0, -0.16, L / 2);
    k.cyl("rubber#17181a", 0.09, width + 0.2, 0, -0.08, L + 0.05, { axis: "x", sides: 20 });
    k.print("print_hazard", width + 0.16, 0.07, 0, -0.06, -0.003, { ry: Math.PI });
    k.pipe("steel", [[width / 2 + 0.08, 0, 1.4], [width / 2 + 0.08, 0.9, 1.4], [width / 2 + 0.08, 0.9, L - 1.2], [width / 2 + 0.08, 0, L - 1.2]], 0.018, { bend: 0.1 });
    for (const z of [2.9, 4.4]) k.pipe("steel", [[width / 2 + 0.08, 0, z], [width / 2 + 0.08, 0.9, z]], 0.014);
  });
  for (const [z, at] of [[1.3, 5.4], [-1.9, 2.1]] as const) {
    const y = low + Math.sin(rise) * at - 0.18;
    for (const s of [-0.24, 0.24]) {
      k.pipe("chrome", [[s + 0.12, 0.6, z], [s + 0.12, y, z + 0.25]], 0.028, { sides: 14 });
      k.pipe(DARK, [[s + 0.12, 0.55, z], [s + 0.12, 0.55 + (y - 0.55) * 0.55, z + 0.14]], 0.045, { sides: 16 });
    }
  }
}

export function pushbackTug(k: Kit, number = 3) {
  axle(k, 1.55, 1.02, 0.52, 0.36);
  axle(k, -1.5, 1.02, 0.52, 0.36);
  side(k, WHITE, [[-2.6, 0.38], [2.55, 0.38], [2.62, 0.6], [2.6, 1.12], [1.1, 1.24], [-2.5, 1.24], [-2.6, 1.05]], 1.6);
  for (const s of [-1, 1]) {
    side(k, WHITE, [[-0.78, 0.38], [0.82, 0.38], [0.82, 1.2], [-0.78, 1.2]], 0.42, s * 1.0);
    for (const [a, b] of [[-2.6, -2.2], [2.27, 2.6]] as const) side(k, WHITE, [[a, 0.45], [b, 0.45], [b, 1.12], [a, 1.12]], 0.42, s * 1.0);
    for (const z of [1.55, -1.5]) k.box(DARK, 0.42, 0.03, 1.36, s * 1.0, 1.14, z, { bevel: 0.01 });
    k.print("print_redwhite", 1.5, 0.16, s * 1.214, 0.55, 0.02, { ry: (s * Math.PI) / 2, repeat: 1.2 });
    k.box("steel", 0.3, 0.02, 0.5, s * 1.08, 0.36, 0.4, { bevel: 0.005 });
  }
  k.box(DARK, 2.2, 0.26, 0.16, 0, 0.42, 2.66, { bevel: 0.03 });
  k.box(DARK, 2.2, 0.26, 0.16, 0, 0.42, -2.66, { bevel: 0.03 });
  for (const z of [2.68, -2.68]) {
    k.box("steel#55585a", 0.3, 0.12, 0.24, 0, 0.5, z, { bevel: 0.015 });
    k.print("print_hazard", 2.1, 0.12, 0, 0.55, z > 0 ? 2.742 : -2.742, { ry: z > 0 ? 0 : Math.PI, repeat: 1.6 });
  }
  k.box(WHITE, 1.5, 0.12, 1.45, -0.25, 1.24, 0.75, { bevel: 0.02 });
  for (const x of [-0.97, 0.47]) for (const z of [0.08, 1.42]) k.box(DARK, 0.06, 0.62, 0.06, x, 1.34, z, { bevel: 0.01 });
  k.box(WHITE, 1.6, 0.08, 1.55, -0.25, 1.95, 0.75, { bevel: 0.03 });
  for (const z of [0.07, 1.43]) k.box("glassDark#56656b", 1.38, 0.58, 0.012, -0.25, 1.36, z, { bevel: 0 });
  for (const x of [-0.98, 0.48]) k.box("glassDark#56656b", 0.012, 0.58, 1.28, x, 1.36, 0.75, { bevel: 0 });
  driverSeat(k, -0.5, 1.0, 0.55);
  beacon(k, 0.2, 2.03, 0.4);
  for (let i = 0; i < 9; i++) k.box(DARK, 1.2, 0.012, 0.05, 0, 1.245, -2.1 + i * 0.12, { bevel: 0.002 });
  k.cyl("steel#6b6d6f", 0.05, 0.5, 0.7, 1.24, -0.2, { sides: 16 });
  lamps(k, 0.85, 0.92, 2.62, -2.62);
  k.print(plateKey(`T ${number}`, 0.5, 0.24, "#dfe1df", "#16304f"), 0.5, 0.24, 0, 0.92, 2.625);
}

export function towbar(k: Kit, length = 3.8) {
  k.cyl("paint#c9421c", 0.055, length - 0.5, 0, 0.36, length / 2, { axis: "z", sides: 18 });
  k.box("steel", 0.36, 0.08, 0.16, 0, 0.32, length - 0.1, { bevel: 0.01 });
  k.geo("steel", new THREE.TorusGeometry(0.08, 0.022, 10, 24), new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0.36, 0.1));
  for (const s of [-1, 1]) k.at(0, 0, 0, 0, () => wheel(k, 0.17, 0.1, s * 0.3, length * 0.55));
  k.cyl("steel", 0.025, 0.6, 0, 0.17, length * 0.55, { axis: "x", sides: 12 });
}

export function groundPower(k: Kit) {
  axle(k, 0.85, 0.7, 0.28, 0.18);
  axle(k, -0.85, 0.7, 0.28, 0.18);
  k.box(DARK, 1.4, 0.14, 2.7, 0, 0.36, 0, { bevel: 0.015 });
  k.extrude(YELLOW, roundRect(1.5, 1.2, 0.07), 2.6, { bevel: 0.012, matrix: new THREE.Matrix4().setPosition(0, 1.08, 0) });
  for (const s of [-1, 1]) {
    for (const z of [-0.8, 0.1]) {
      k.box("paint#c79210", 0.012, 0.9, 0.82, s * 0.753, 0.62, z, { bevel: 0.003 });
      for (let i = 0; i < 9; i++) k.box(DARK, 0.008, 0.016, 0.5, s * 0.762, 1.1 + i * 0.035, z, { bevel: 0 });
      k.box("steel", 0.02, 0.05, 0.12, s * 0.765, 0.9, z + 0.3, { bevel: 0.004 });
    }
  }
  k.box("plastic#1f2124", 0.02, 0.45, 0.5, 0.758, 0.98, 0.92, { bevel: 0.005 });
  k.box("glow1.2#7fffb0", 0.006, 0.07, 0.16, 0.77, 1.28, 0.96, { bevel: 0 });
  for (let i = 0; i < 4; i++) k.cyl(["paint#a81b1b", "paint#2f7a3f", "chrome", "chrome"][i]!, 0.018, 0.014, 0.772, 1.12, 0.78 + i * 0.09, { axis: "x", sides: 14 });
  for (let i = 0; i < 5; i++) k.geo("rubber#1b1c1e", new THREE.TorusGeometry(0.33 - i * 0.012, 0.024, 8, 36), new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(-0.8 - (i % 2) * 0.045, 0.98 - i * 0.02, 0.7));
  k.cyl("steel#6b6d6f", 0.045, 0.3, 0.4, 1.66, -0.9, { sides: 16 });
  k.pipe("steel", [[0, 0.42, 1.35], [0, 0.4, 2.2]], 0.035);
  k.print(plateKey("GPU 90 kVA", 0.8, 0.2, "#dca413", "#15181b"), 0.8, 0.2, 0, 1.2, 1.313);
}

export function containerLoader(k: Kit, { bridge = 2.1, platform = 0.95 } = {}) {
  for (const z of [2.9, 0.6, -2.6]) axle(k, z, 1.35, 0.42, 0.3);
  k.box(YELLOW, 2.3, 0.4, 8.4, 0, 0.4, 0, { bevel: 0.03 });
  for (const s of [-1, 1]) k.print("print_hazard", 8.2, 0.14, s * 1.153, 0.5, 0, { ry: (s * Math.PI) / 2, repeat: 10 });
  const deck = (z0: number, z1: number, y: number) => {
    const l = z1 - z0;
    k.box(YELLOW, 2.7, 0.2, l, 0, y - 0.22, (z0 + z1) / 2, { bevel: 0.015 });
    for (let z = z0 + 0.12; z < z1; z += 0.16) k.cyl("steel", 0.035, 2.4, 0, y, z, { axis: "x", sides: 12 });
    for (const s of [-1, 1]) {
      k.box("steel", 0.06, 0.1, l, s * 1.28, y - 0.02, (z0 + z1) / 2, { bevel: 0.008 });
      k.pipe(YELLOW, [[s * 1.5, y - 0.1, z0 + 0.1], [s * 1.5, y + 1, z0 + 0.1], [s * 1.5, y + 1, z1 - 0.1], [s * 1.5, y - 0.1, z1 - 0.1]], 0.02, { bend: 0.08 });
      k.pipe(YELLOW, [[s * 1.5, y + 0.5, z0 + 0.1], [s * 1.5, y + 0.5, z1 - 0.1]], 0.016);
      k.box("tread", 0.36, 0.02, l, s * 1.46, y - 0.12, (z0 + z1) / 2, { bevel: 0.004 });
    }
  };
  deck(-4.3, 1.5, platform);
  deck(1.7, 4.3, bridge);
  /** Bridge scissor: the arms open with the height, always from the chassis top to the bridge's underside. */
  const lift = bridge - 1.05;
  const arm = Math.max(2.35, Math.hypot(lift, 1.5));
  for (const s of [-1, 1]) for (const d of [-1, 1]) k.box(DARK, 0.08, arm, 0.12, s * 1.02, 0.8 + lift / 2 - arm / 2, 3, { rx: d * Math.acos(Math.min(1, lift / arm)), bevel: 0.01 });
  k.cyl("steel", 0.045, 2.1, 0, 0.8 + lift / 2, 3, { axis: "x", sides: 16 });
  if (platform > 1.5) {
    const rise = platform - 0.95;
    for (const s of [-1, 1]) for (const d of [-1, 1]) k.box(DARK, 0.08, 4.4, 0.14, s * 0.94, (0.65 + platform) / 2 - 2.27, -1.5, { rx: d * Math.acos(rise / 4.4), bevel: 0.01 });
    k.cyl("steel", 0.05, 2.1, 0, (0.65 + platform) / 2 - 0.07, -1.5, { axis: "x", sides: 16 });
  }
  const cab = bridge - 0.1;
  k.at(-1.95, cab, 3.7, 0, () => {
    k.box("tread", 0.86, 0.04, 1.1, 0, 0, 0, { bevel: 0.006 });
    for (const x of [-0.4, 0.4]) k.box(WHITE, 0.03, 0.82, 1.04, x, 0.04, 0, { bevel: 0.008 });
    k.box(WHITE, 0.8, 0.82, 0.03, 0, 0.04, 0.51, { bevel: 0.008 });
    for (const x of [-0.39, 0.39]) for (const z of [-0.5, 0.5]) k.box(DARK, 0.05, 1.96, 0.05, x, 0.04, z, { bevel: 0.006 });
    for (const x of [-0.4, 0.4]) k.box("glass#cfdcd8", 0.008, 1.06, 0.95, x, 0.87, 0, { bevel: 0 });
    k.box("glass#cfdcd8", 0.73, 1.06, 0.008, 0, 0.87, 0.51, { bevel: 0 });
    k.box(WHITE, 0.92, 0.07, 1.16, 0, 2, 0, { bevel: 0.02 });
    k.box(DARK, 0.7, 0.05, 0.3, 0, 0.96, 0.33, { rx: 0.35, bevel: 0.012 });
    for (const [i, c] of ["#c42a20", "#2f8a4a", "#d8a512", "#e8e8e4"].entries()) k.cyl(`gloss${c}`, 0.018, 0.03, -0.24 + i * 0.09, 1.01, 0.3, { sides: 16, bevel: 0.006 });
    for (const x of [0.16, 0.26]) {
      k.cyl("steel", 0.008, 0.12, x, 1, 0.3, { sides: 10 });
      k.cyl("rubber", 0.02, 0.04, x, 1.11, 0.3, { sides: 16, bevel: 0.008 });
    }
    k.box("rubber#1d1f21", 0.42, 0.07, 0.38, 0, 0.6, -0.26, { bevel: 0.025 });
    k.box("rubber#1d1f21", 0.42, 0.44, 0.07, 0, 0.68, -0.45, { bevel: 0.025 });
    k.cyl("steel", 0.03, 0.56, 0, 0.04, -0.26, { sides: 14 });
  });
  beacon(k, -1.95, cab + 2.07, 3.7);
}

export function lightMast(k: Kit, h = 18, radiance = 900) {
  k.cyl("concrete#aaa8a1", 0.55, 0.7, 0, 0, 0, { sides: 32, bevel: 0.03 });
  k.cyl("steel#a5a9ab", 0.22, h - 0.7, 0, 0.7, 0, { r2: 0.12, sides: 24 });
  k.box(YELLOW, 0.35, 0.5, 0.2, 0.3, 1.2, 0, { bevel: 0.01 });
  k.box("steel#a5a9ab", 3, 0.12, 0.16, 0, h, 0);
  k.box("steel#a5a9ab", 2.4, 0.1, 0.14, 0, h - 0.8, 0);
  for (const [y, n] of [[h, 5], [h - 0.8, 4]] as const)
    for (let i = 0; i < n; i++)
      k.with(new THREE.Matrix4().makeRotationX(0.75).setPosition((i - (n - 1) / 2) * 0.62, y - 0.06, 0.16), () => {
        k.box(DARK, 0.46, 0.38, 0.14, 0, -0.19, 0, { bevel: 0.02 });
        k.box(`glow${radiance}#fff4e0`, 0.4, 0.32, 0.004, 0, -0.16, 0.072, { bevel: 0 });
      });
}

function tunnel(k: Kit, length: number, w: number, h: number, colour: string) {
  for (const s of [-1, 1]) {
    k.box(`paint${colour}`, 0.05, h, length, s * (w / 2), -0.15, length / 2, { bevel: 0.006 });
    for (let z = 0.12; z < length - 0.05; z += 0.2) k.box(`paint${colour}`, 0.035, h - 0.3, 0.09, s * (w / 2 + 0.035), 0, z, { bevel: 0.012 });
    for (const y of [-0.22, h - 0.22]) k.box(`paint${colour}`, 0.12, 0.14, length, s * (w / 2 + 0.03), y, length / 2, { bevel: 0.012 });
  }
  k.box(`paint${colour}`, w + 0.1, 0.12, length, 0, h - 0.16, length / 2, { bevel: 0.01 });
  k.box(DARK, w, 0.16, length, 0, -0.2, length / 2);
  k.box("paint#33373b", w - 0.08, 0.01, length, 0, -0.03, length / 2, { bevel: 0 });
  k.box("paint#dcdcd7", w - 0.1, 0.01, length, 0, h - 0.2, length / 2, { bevel: 0 });
}

export const HOOD = 0.35;

export function jetBridge(k: Kit, number: number, wall: V3, rotunda: V3, door: V3, out = 0) {
  const skin = "#d3d6d6";
  const line = (a: V3, b: V3, draw: (length: number) => void) => {
    const flat = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-Math.atan2(b[1] - a[1], flat), Math.atan2(b[0] - a[0], b[2] - a[2]), 0, "YXZ")).setPosition(...a);
    k.with(m, () => draw(Math.hypot(flat, b[1] - a[1])));
  };
  line(wall, rotunda, (l) => tunnel(k, l - 1.1, 2.3, 2.7, skin));
  const cabCentre: V3 = [door[0] + 2.1 * Math.cos(out), door[1], door[2] - 2.1 * Math.sin(out)];
  const toCab = Math.hypot(cabCentre[0] - rotunda[0], cabCentre[2] - rotunda[2]);
  line(rotunda, cabCentre, (l) => {
    const half = l * 0.5;
    k.at(0, 0, 1.1, 0, () => tunnel(k, half + 0.3, 2.1, 2.55, skin));
    k.at(0, 0.02, half, 0, () => tunnel(k, half - 1.3, 2.45, 2.85, skin));
    k.box("rubber#1b1c1e", 2.6, 3, 0.1, 0, -0.2, half, { bevel: 0.01 });
    for (const s of [-1, 1]) k.print(plateKey(String(number), 1.2, 1.2, "#16304f", "#ffffff"), 1.2, 1.2, s * 1.31, 1.5, half + 3, { ry: (s * Math.PI) / 2 });
  });
  const [rx, ry, rz] = rotunda;
  k.cyl(`paint${skin}`, 1.55, 3, rx, ry - 0.25, rz, { sides: 40, bevel: 0.02 });
  k.cyl(`paint${skin}`, 1.75, 0.16, rx, ry + 2.75, rz, { sides: 40, bevel: 0.03 });
  k.cyl("concrete#aaa8a1", 0.5, ry - 0.2, rx, 0, rz, { sides: 32, bevel: 0.01 });
  k.cyl("concrete#aaa8a1", 0.95, 0.3, rx, 0, rz, { sides: 32, bevel: 0.03 });
  const t = 1 - 5.6 / toCab;
  const [dx, dy, dz] = [rotunda[0] + (cabCentre[0] - rotunda[0]) * t, rotunda[1] + (cabCentre[1] - rotunda[1]) * t, rotunda[2] + (cabCentre[2] - rotunda[2]) * t];
  k.at(dx, 0, dz, Math.atan2(cabCentre[0] - rotunda[0], cabCentre[2] - rotunda[2]), () => {
    for (const s of [-1, 1]) {
      k.box("paint#c2c6c6", 0.3, dy + 2.5, 0.3, s * 1.65, 0.75, 0, { bevel: 0.02 });
      k.box("chrome#b4b7b8", 0.2, 0.7, 0.2, s * 1.65, 0.45, 0, { bevel: 0.01 });
      k.at(s * 0.85, 0, 0, 0, () => {
        for (const e of [-1, 1]) wheel(k, 0.48, 0.3, e * 0.28, 0);
        k.box(DARK, 0.24, 0.3, 0.7, 0, 0.42, 0, { bevel: 0.02 });
      });
    }
    k.box("paint#c2c6c6", 3.6, 0.28, 0.4, 0, 0.72, 0, { bevel: 0.02 });
    k.box("paint#c2c6c6", 3.6, 0.25, 0.3, 0, dy + 3.1, 0, { bevel: 0.02 });
    k.print("print_redwhite", 3.5, 0.16, 0, 0.86, 0.203, { repeat: 4 });
    beacon(k, 1.65, 1.6, 0.25);
  });
  k.at(door[0], door[1], door[2], out, () => {
    k.cyl(`paint${skin}`, 1.75, 2.95, 2.1, -0.3, 0, { sides: 40, bevel: 0.02 });
    k.box(`paint${skin}`, 1.6, 0.14, 3.1, 0.95, 2.5, 0, { bevel: 0.02 });
    for (const s of [-1, 1]) {
      k.box(`paint${skin}`, 1.3, 2.7, 0.08, 0.95, -0.2, s * 1.5, { bevel: 0.01 });
      k.box("glassDark#4d5b61", 0.7, 0.9, 0.09, 0.95, 1.15, s * 1.5, { bevel: 0.004 });
    }
    k.box(DARK, 1.6, 0.22, 3, 0.9, -0.24, 0, { bevel: 0.02 });
    k.box("rubber#17181a", 0.14, 0.16, 2.9, 0.12, -0.18, 0, { bevel: 0.04 });
    for (let i = 0; i < 6; i++) {
      const g = 1 - i * 0.022;
      const x = 0.55 - i * 0.1;
      const hoop = new THREE.Shape();
      hoop.moveTo(-1.45 * g, 0);
      hoop.lineTo(1.45 * g, 0);
      hoop.lineTo(1.45 * g, 2.2 * g);
      hoop.quadraticCurveTo(1.4 * g, 2.6 * g, 1.0 * g, 2.62 * g);
      hoop.lineTo(-1.0 * g, 2.62 * g);
      hoop.quadraticCurveTo(-1.4 * g, 2.6 * g, -1.45 * g, 2.2 * g);
      hoop.closePath();
      const inner = new THREE.Path([[-1.2 * g, 0.02], [-1.2 * g, 2.3 * g], [1.2 * g, 2.3 * g], [1.2 * g, 0.02]].map(([a, b]) => new THREE.Vector2(a, b)));
      hoop.holes.push(inner);
      k.extrude("fabric#1d1f22", hoop, 0.085, { bevel: 0.03, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(x, -0.1, 0) });
    }
    k.box("glow5#fff1d6", 0.5, 0.02, 0.2, 1.4, 2.46, 0, { bevel: 0 });
  });
  k.at(door[0], 0, door[2], out, () => k.at(3.2, 0, -1.9, 0, () => {
    const steps = Math.round(door[1] / 0.2);
    for (let i = 0; i < steps; i++) k.box("tread", 0.28, 0.03, 0.75, i * 0.25, door[1] - 0.2 - i * 0.2, 0, { bevel: 0.004 });
    for (const s of [-1, 1]) {
      const len = Math.hypot(steps * 0.25, steps * 0.2);
      k.box(YELLOW, len, 0.16, 0.03, (steps * 0.25) / 2 - 0.12, door[1] / 2 - 0.18, s * 0.39, { rz: -Math.atan2(0.2, 0.25), bevel: 0.004 });
      k.pipe(YELLOW, [[-0.1, door[1] + 0.8, s * 0.39], [steps * 0.25 - 0.2, 0.95, s * 0.39], [steps * 0.25 - 0.2, 0, s * 0.39]], 0.02, { bend: 0.1 });
    }
  }));
}

export function controlTower(k: Kit) {
  k.lathe("concrete#c1beb5", [[4.6, 0], [4.2, 3], [3.3, 10], [2.9, 20], [3.1, 26], [4.4, 29], [6.4, 30.2], [6.6, 30.6], [6.6, 31], [0, 31]], 0, 0, 0, { sides: 16 });
  for (let a = 0; a < 4; a++) k.at(0, 0, 0, (a * Math.PI) / 2, () => {
    for (let y = 5; y < 26; y += 4) k.box("glassDark#3c474d", 0.5, 1.4, 0.4, 0, y, 3.05 + Math.max(0, (12 - y) * 0.06), { bevel: 0.01 });
  });
  const n = 12;
  for (let i = 0; i < n; i++)
    k.at(0, 31, 0, ((i + 0.5) / n) * Math.PI * 2, () => {
      const w = 2 * 5.2 * Math.tan(Math.PI / n);
      k.box("paint#d9dad5", w, 1, 0.14, 0, 0, 5.2, { bevel: 0.01 });
      k.box("glassDark#5d7478", w - 0.12, 2.75, 0.05, 0, 0.97, 5.62, { rx: 0.24, bevel: 0 });
      k.box("paint#3a4045", 0.1, 2.85, 0.12, w / 2, 0.97, 5.66, { rx: 0.24, bevel: 0.01 });
    });
  k.cyl("paint#33383c", 4.9, 0.05, 0, 31.6, 0, { sides: 24 });
  k.cyl("paint#e6e6e1", 6.5, 0.5, 0, 34.7, 0, { sides: 48, bevel: 0.1 });
  k.cyl("glow1.2#fff0d8", 2.6, 0.02, 0, 34.66, 0, { sides: 32 });
  for (const [x, z, h] of [[2, 1, 4], [-1.5, 2, 3], [0.5, -2.5, 5.5], [-3, -1, 2.5]] as const) k.cyl("paint#c9421c", 0.05, h, x, 35.2, z, { sides: 10 });
  k.geo("paint#e6e6e1", new THREE.SphereGeometry(1.1, 28, 18), new THREE.Matrix4().setPosition(-2.4, 36.3, -2.6));
}

export function barrier(k: Kit, white = false) {
  side(k, white ? "plastic#d9d9d4" : "plastic#b3271c", [[-0.22, 0], [0.22, 0], [0.2, 0.3], [0.08, 0.45], [0.07, 0.85], [-0.07, 0.85], [-0.08, 0.45], [-0.2, 0.3]], 1.48, 0, 0.02);
}

export function marshallingWands(k: Kit) {
  for (const x of [-0.06, 0.06]) {
    k.cyl("plastic#17191b", 0.019, 0.17, x, 0.02, 0.14, { axis: "z", sides: 20, bevel: 0.004 });
    k.cyl("rubber#0f1011", 0.021, 0.02, x, 0.02, 0.05, { axis: "z", sides: 20, bevel: 0.004 });
    k.cyl("glow4#ff5a14", 0.017, 0.27, x, 0.02, -0.095, { axis: "z", sides: 20, bevel: 0.006 });
    k.box("plastic#c9421c", 0.012, 0.008, 0.025, x, 0.037, 0.1, { bevel: 0.003 });
  }
}
