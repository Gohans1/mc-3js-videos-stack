import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Kit, type Mat, polygon, roundRect, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { creased, foldedQuilt, pillow, quilt } from "./bedding";
import { screenKey, type Show } from "./screens";
import { cushion } from "./seat";
import { smoothLine } from "./shell";

export type SeatMode = "upright" | "lounge" | "bed" | "slept";

const smooth = THREE.MathUtils.smoothstep;
const groove = (d: number, w: number) => Math.exp(-((d / w) ** 2));

const [SHELL, INNER, TRIM, CLOTH, HIDE, TOP] = ["laminate#d9d6ce", "leather#5a6576", "steel#a98f6d", "fabric#46566e", "leather#b9a48a", "wood#6d5342"];

/** A wall standing on its plan line; `bend` points are smoothed into a curve. */
function fence(k: Kit, mat: Mat, plan: readonly (readonly [number, number])[], y: number, h: number, thick: number, n = 28, bevel = 0.006) {
  const line = n ? smoothLine(plan, n) : plan;
  const [left, right]: [[number, number][], [number, number][]] = [[], []];
  for (const [i, [x, z]] of line.entries()) {
    const [p, q] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const [nx, nz] = [(-(q[1] - p[1]) / l) * (thick / 2), ((q[0] - p[0]) / l) * (thick / 2)];
    left.push([x + nx, -(z + nz)]);
    right.push([x - nx, -(z - nz)]);
  }
  k.extrude(mat, polygon([...left, ...right.reverse()]), h, { bevel, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, y + h / 2, 0) });
}

const slab = (k: Kit, mat: Mat, plan: readonly (readonly [number, number])[], y: number, h: number, bevel = 0.008) =>
  k.extrude(mat, polygon(plan.map(([x, z]) => [x, -z] as const)), h, { bevel, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, y + h / 2, 0) });

/** Prints stay readable inside a mirrored seat. */
const printed = (k: Kit, key: string, w: number, h: number, matrix: THREE.Matrix4, mirrored: boolean) => {
  const g = new THREE.PlaneGeometry(w, h);
  if (mirrored) {
    g.scale(-1, 1, 1);
    g.setIndex([0, 1, 2, 2, 1, 3]);
    g.computeVertexNormals();
  }
  k.geo(key, g, matrix, true);
};

function monitor(k: Kit, w: number, h: number, matrix: THREE.Matrix4, show: Show, mirrored: boolean) {
  k.with(matrix, () => {
    k.box("gloss#0e0f11", w + 0.036, h + 0.036, 0.022, 0, -h / 2 - 0.018, -0.012, { bevel: 0.005 });
    k.box(TRIM, w + 0.044, 0.005, 0.02, 0, -h / 2 - 0.023, -0.013, { bevel: 0.001 });
    if (show !== "off") printed(k, screenKey(show), w, h, new THREE.Matrix4().setPosition(0, 0, 0.0005), mirrored);
  });
}

interface Chair {
  w: number;
  mode: SeatMode;
  seed: number;
  cloth?: Mat;
  hide?: Mat;
  /** Metres from the top of the sleeper's head to the end of the bed. */
  bed: number;
  footWidth?: number;
  quilt?: Mat;
}

/** The seat itself, facing -z, its hinge line at z 0 and the cushion top at 0.46. */
function chair(k: Kit, { w, mode, seed, cloth = CLOTH, hide = HIDE, bed, footWidth = w, quilt: cover = "fabric#dcd8cd" }: Chair) {
  const flat = mode === "bed" || mode === "slept";
  const soft = (v: THREE.Vector3, deep = 0.0016) => creased(v, seed, deep);
  const channels = (v: THREE.Vector3, along: number, step: number) => 0.006 * groove(((along / step) % 1 + 1) % 1 - 0.5, 0.06);
  k.box("paint#2f3336", w - 0.08, 0.3, 0.5, 0, 0.04, -0.32, { bevel: 0.01 });
  if (flat) {
    const head = 0.2;
    const parts = [[head, -0.62, w], [-0.625, -1.12, w], [-1.125, head - bed, footWidth]] as const;
    for (const [a, b, wide] of parts) k.geo(cloth, cushion(wide, 0.11, a - b - 0.006, 0.035, [16, 6, 18], (v) => {
      if (v.y > 0) v.y -= channels(v, v.z, 0.16) - soft(v);
    }), new THREE.Matrix4().setPosition(0, 0.405, (a + b) / 2));
    k.geo("fabric#e3dfd4", cushion(w + 0.01, 0.045, bed - 0.35, 0.02, [16, 4, 40], (v) => {
      v.x *= THREE.MathUtils.lerp(1, footWidth / w, smooth(-v.z, 0.1, bed / 2 - 0.2));
      if (v.y > 0) v.y += creased(v, seed + 2, 0.005);
    }), new THREE.Matrix4().setPosition(0, 0.482, head - (bed - 0.35) / 2));
    k.at(0, 0.503, head - 0.19, 0.04 * Math.sin(seed), () => pillow(k, "fabric#eeece5", Math.min(0.62, w), 0.36, 0.13, seed, mode === "slept" ? 0.05 : 0.01));
    k.at(0, 0.5, head, 0, () => quilt(k, cover, { w: w + 0.06, from: 0.42, to: bed - 0.05, body: mode === "slept", seed }));
    return;
  }
  const lean = mode === "lounge" ? 0.62 : 0.3;
  k.geo(cloth, cushion(w, 0.14, 0.52, 0.05, [22, 8, 20], (v) => {
    if (v.y > 0) v.y += 0.012 * smooth(Math.abs(v.x), w * 0.3, w * 0.48) - 0.01 * groove(v.z - 0.12, 0.16) - channels(v, v.z, 0.125) + soft(v);
    if (v.z < -0.12) v.y -= 0.03 * smooth(-v.z, 0.12, 0.26);
  }), new THREE.Matrix4().makeRotationX(0.06).setPosition(0, 0.4, -0.3));
  const leg = mode === "lounge" ? 1.15 : 0.12;
  k.with(new THREE.Matrix4().makeRotationX(leg).setPosition(0, 0.41, -0.55), () =>
    k.geo(cloth, cushion(w - 0.03, 0.36, 0.08, 0.035, [16, 12, 6], (v) => {
      if (v.z < 0) v.z += channels(v, v.y, 0.12) - soft(v);
    }), new THREE.Matrix4().setPosition(0, -0.19, 0)));
  k.with(new THREE.Matrix4().makeRotationX(lean).setPosition(0, 0.45, -0.02), () => {
    k.geo(cloth, cushion(w, 0.66, 0.13, 0.05, [24, 26, 7], (v) => {
      if (v.z < 0) {
        v.z -= 0.03 * smooth(Math.abs(v.x), w * 0.26, w * 0.46) + 0.014 * groove(v.y + 0.16, 0.13);
        v.z += channels(v, v.y, 0.11) - soft(v);
      }
      v.x *= 1 - 0.06 * smooth(v.y, 0.1, 0.33);
    }), new THREE.Matrix4().setPosition(0, 0.31, 0));
    k.geo(hide, cushion(w * 0.82, 0.21, 0.12, 0.05, [22, 14, 8], (v) => {
      v.z -= 0.045 * smooth(Math.abs(v.x), w * 0.27, w * 0.42);
      if (v.z < 0) v.z -= creased(v, seed + 4, 0.0022);
    }), new THREE.Matrix4().setPosition(0, 0.72, -0.012));
    const hang: V3[] = [[0, 0.63, -0.086], [0, 0.72, -0.084], [0, 0.79, -0.078], [0, 0.834, -0.042], [0, 0.841, 0.01], [0, 0.808, 0.054], [0, 0.74, 0.062]];
    k.strap("fabric#ebe7dc", new THREE.CatmullRomCurve3(hang.map((p) => new THREE.Vector3(...p)), false, "centripetal").getSpacedPoints(24).map((p): V3 => [p.x, p.y, p.z]), w * 0.5, [0, 0, -1], 0.0018);
  });
  const y = 0.5;
  for (const s of [-1, 1]) k.strap("fabric#7f8890", [[s * (w / 2 - 0.02), 0.44, -0.06], [s * (w / 2 - 0.09), y, -0.16], [s * 0.05, y - 0.012, -0.24]], 0.047, [0, 1, 0], 0.002);
  k.box("steel#d5d8d9", 0.064, 0.016, 0.052, 0, y - 0.016, -0.245, { bevel: 0.004, ry: 0.08 });
}

/** What the airline leaves on a turned-down seat before departure. */
function gifts(k: Kit, seed: number, first: boolean) {
  k.with(new THREE.Matrix4().makeRotationX(1.25).setPosition(0.01, 0.52, -0.07), () => pillow(k, first ? "fabric#e9e2d3" : "fabric#d7d3c8", 0.44, 0.32, 0.11, seed));
  k.at(0, 0.485, -0.38, 0.05, () => foldedQuilt(k, "fabric#c9c2b2", 0.36, 0.24, 0.09, seed));
  k.at(0.02, 0.58, -0.38, 0.35, () => k.box(first ? "leather#3b2f28" : "leather#22344c", 0.2, 0.06, 0.12, 0, 0, 0, { bevel: 0.018 }));
}

export function lamp(k: Kit, x: number, y: number, z: number, glow = 26) {
  k.lathe(TRIM, [[0.045, 0], [0.045, 0.006], [0.008, 0.012], [0.006, 0.11]], x, y, z, { sides: 30 });
  k.lathe(`glow${glow}#ffc98a`, [[0.026, 0.1], [0.04, 0.1], [0.036, 0.2], [0.024, 0.2]], x, y, z, { sides: 30 });
}

export const glassOf = (k: Kit, x: number, y: number, z: number, wine?: string) => {
  k.lathe("glass#eef4f5", [[0.032, 0], [0.03, 0.003], [0.004, 0.008], [0.004, 0.075], [0.026, 0.1], [0.036, 0.135], [0.031, 0.185]], x, y, z, { sides: 28 });
  if (wine) k.lathe(`gloss${wine}`, [[0, 0.088], [0.02, 0.095], [0.031, 0.118], [0.033, 0.13], [0, 0.13]], x, y, z, { sides: 24 });
};

export const plate = (k: Kit, x: number, z: number, r: number) =>
  k.lathe("gloss#f1efe9", [[0, 0.004], [r * 0.6, 0.004], [r * 0.7, 0.009], [r, 0.016], [r, 0.0185], [r * 0.68, 0.012], [r * 0.58, 0.007], [0, 0.007]], x, 0, z, { sides: 48 });

/** Table laid for the main course as served in the front cabins; y 0 is the table top, 0.5 x 0.36 m. */
export function laidTable(k: Kit, seed = 1, w = 0.5, d = 0.36) {
  const random = mulberry32(seed);
  k.geo("fabric#f2f0ea", cushion(w - 0.02, 0.004, d - 0.02, 0.0018, [20, 2, 16], (v) => {
    v.y += creased(v, seed, 0.0008);
  }), new THREE.Matrix4().setPosition(0, 0.003, 0));
  k.at(0, 0.005, 0.01, random(), () => {
    plate(k, 0, 0, 0.118);
    k.geo("gloss#7a3b22", cushion(0.085, 0.028, 0.055, 0.012, [12, 6, 10], (v) => {
      v.y += creased(v, seed, 0.003);
    }), new THREE.Matrix4().makeRotationY(0.4).setPosition(-0.02, 0.022, 0.01));
    k.lathe("gloss#4c1f12", [[0, 0.0075], [0.05, 0.0078], [0.052, 0.0075]], -0.018, 0, 0.012, { sides: 30 });
    for (let i = 0; i < 9; i++) k.geo("paint#d9b45a", new THREE.SphereGeometry(0.0115, 14, 10).scale(1, 0.85, 1.2), new THREE.Matrix4().setPosition(0.04 + random() * 0.03, 0.017, -0.045 + random() * 0.045));
    for (let i = 0; i < 7; i++) k.with(new THREE.Matrix4().makeRotationY(0.25 * i).setPosition(0.022 + i * 0.004, 0.015, 0.045 + (i % 2) * 0.006), () => k.cyl("paint#4c7a2e", 0.0038, 0.07, 0, 0, 0, { axis: "x", sides: 10 }));
  });
  k.at(-0.18, 0.005, -0.1, 0, () => {
    plate(k, 0, 0, 0.055);
    k.geo("paint#c08a4a", new THREE.SphereGeometry(0.03, 24, 16).scale(1.15, 0.72, 0.9), new THREE.Matrix4().setPosition(0, 0.024, 0));
  });
  glassOf(k, 0.17, 0.005, -0.12, seed % 2 ? "#5a0f1c" : "#d9c06a");
  k.lathe("glass#e6eff2", [[0, 0.005], [0.028, 0.006], [0.033, 0.095], [0.031, 0.095], [0.026, 0.01]], 0.09, 0.0, -0.13, { sides: 28 });
  for (const [x, l, wide] of [[-0.148, 0.19, 0.018], [-0.172, 0.17, 0.016], [0.146, 0.21, 0.017], [0.166, 0.17, 0.026]] as const) {
    k.box("chrome#e2e4e4", 0.008, 0.003, l * 0.62, x, 0.005, 0.02 + l * 0.16, { bevel: 0.0012 });
    k.geo("chrome#e2e4e4", new THREE.SphereGeometry(1, 16, 10).scale(wide / 2, 0.0025, l * 0.2), new THREE.Matrix4().setPosition(x, 0.0068, 0.02 - l * 0.22));
  }
  for (const x of [-0.05, -0.022]) k.lathe("chrome#d5d8d8", [[0, 0], [0.011, 0.001], [0.0115, 0.028], [0.006, 0.036], [0, 0.037]], x, 0.005, -0.145, { sides: 20 });
}

const panelKeys = () =>
  drawnKey("suite_keys", { w: 0.075, h: 0.13, lit: 0.42, pxPerM: 3000, draw: (c, w, h) => {
    c.fillStyle = "#101316";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#c9b48e";
    c.lineWidth = w * 0.022;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 2; i++) c.strokeRect(w * (0.12 + i * 0.42), h * (0.06 + j * 0.235), w * 0.34, h * 0.17);
    for (let j = 0; j < 4; j++) for (let i = 0; i < 2; i++) {
      c.beginPath();
      c.moveTo(w * (0.2 + i * 0.42), h * (0.17 + j * 0.235));
      c.lineTo(w * (0.29 + i * 0.42), h * (0.17 + j * 0.235));
      c.lineTo(w * (0.36 + i * 0.42), h * (0.1 + j * 0.235));
      c.stroke();
    }
  } });

const berth = (letter: string) =>
  drawnKey(`berth_${letter}`, { w: 0.09, h: 0.05, pxPerM: 2600, draw: (c, w, h) => {
    c.fillStyle = "#5a4636";
    c.fillRect(0, 0, w, h);
    text(c, letter, w / 2, h * 0.54, h * 0.66, { align: "center", colour: "#e6d3ad", weight: 600 });
  } });

function belongings(k: Kit, seed: number, x: number, y: number, z: number) {
  const pick = seed % 4;
  if (pick === 0) glassOf(k, x, y, z, "#d9c06a");
  if (pick === 1) {
    k.box("gloss#15171a", 0.074, 0.008, 0.152, x, y, z, { ry: 0.4, bevel: 0.003 });
    k.lathe("glass#e6eff2", [[0, 0.002], [0.028, 0.003], [0.034, 0.085], [0.032, 0.085], [0.026, 0.008]], x + 0.1, y, z - 0.04, { sides: 28 });
  }
  if (pick === 2) for (let i = 0; i < 2; i++) k.box(i ? "paint#2f6b78" : "paint#e9e5da", 0.15, 0.014, 0.21, x + 0.01 * i, y + 0.0145 * i, z, { ry: 0.2 - i * 0.35, bevel: 0.002 });
  if (pick === 3) {
    k.lathe("gloss#f1efe9", [[0.02, 0], [0.032, 0.012], [0.04, 0.055], [0.037, 0.055], [0.028, 0.014], [0, 0.01]], x, y, z, { sides: 28 });
    k.cyl("gloss#4a2a18", 0.034, 0.002, x, y + 0.044, z, { sides: 24, bevel: 0 });
  }
}

export interface SuiteState {
  mode: SeatMode;
  seed: number;
  /** Drawn as a mirror image, so that prints must be turned back. */
  mirrored?: boolean;
  screen?: Show;
  meal?: boolean;
  /** Bedding and wash bag waiting on the seat. */
  gifts?: boolean;
  door?: number;
  place?: string;
}

export const POD = { pitch: 1.12, window: 1.27, middle: 1.1, wall: 1.14 } as const;
const angleOf = (w: number) => (w > 1.2 ? 0.436 : 0.33);
const HINGE = [0.4, 0.34] as const;
/** Where the seat's hinge line stands and how it is turned in a pod `w` wide. */
export const podSeat = (w: number) => ({ x: HINGE[0], z: HINGE[1], turn: angleOf(w) });

/** Business suite, reverse herringbone: the aisle is along x 0, the seat looks away from it, x runs to the cabin wall or the middle line.
 *  The feet go under the console of the suite ahead, so rows stand `POD.pitch` apart. */
export function pod(k: Kit, w: number, { mode, seed, mirrored = false, screen = "welcome", meal = false, gifts: given = false, door = 0, place }: SuiteState) {
  const t = angleOf(w);
  const [d, r] = [[Math.sin(t), -Math.cos(t)], [Math.cos(t), Math.sin(t)]] as const;
  const at = (along: number, right: number): [number, number] => [HINGE[0] + d[0] * along + r[0] * right, HINGE[1] + d[1] * along + r[1] * right];
  const H = POD.wall;
  const rear = 0.66;
  const back = [[0.02, 0.0], [0.016, 0.24], [0.03, 0.42], [0.1, 0.53], [0.24, 0.6], [0.45, 0.64], [0.6, rear]] as const;
  fence(k, SHELL, back, 0, H, 0.04, 30);
  fence(k, INNER, back.slice(0, 6).map(([x, z]) => [x + 0.028, z - 0.022] as const), 0.42, H - 0.48, 0.012, 26, 0.004);
  fence(k, TRIM, back, H, 0.014, 0.05, 30, 0.004);
  const mid = (0.6 + w) / 2;
  k.box(SHELL, w - 0.6, H - 0.66, 0.04, mid, 0.66, rear, { bevel: 0.004 });
  k.box(TRIM, w - 0.6, 0.014, 0.05, mid, H, rear, { bevel: 0.004 });
  k.box(SHELL, Math.max(0.04, w - 1.02), 0.66, 0.04, (1.02 + w) / 2, 0, rear, { bevel: 0.004 });
  k.box("paint#22262b", 0.42, 0.24, 0.03, 0.81, 0, rear, { bevel: 0.004 });

  const edge = [at(-0.13, 0.31), at(0.98, 0.31)] as const;
  slab(k, TOP, [[edge[0][0], edge[0][1]], [w - 0.012, rear - 0.02], [w - 0.012, edge[1][1]], [edge[1][0], edge[1][1]]], 0.64, 0.028);
  fence(k, SHELL, [edge[0], edge[1]], 0.0, 0.64, 0.022, 0, 0.003);
  fence(k, TRIM, [at(-0.12, 0.297), at(0.97, 0.297)], 0.618, 0.01, 0.006, 0, 0.001);
  fence(k, "fabric#2b323c", [at(-0.28, 0.29), at(0.98, 0.31)], 0.2, 0.44, 0.012, 0, 0.002);
  k.with(new THREE.Matrix4().makeRotationY(-t).setPosition(at(0.35, 0.5)[0], 0.33, at(0.35, 0.5)[1]), () => k.geo(CLOTH, cushion(0.36, 0.11, 1.2, 0.035, [12, 5, 24], () => {})));

  k.at(w - 0.17, 0.668, rear - 0.12, 0, () => {
    k.box(SHELL, 0.3, 0.27, 0.19, 0, 0, 0, { bevel: 0.012 });
    k.box(TOP, 0.26, 0.21, 0.008, 0, 0.03, -0.097, { bevel: 0.003 });
    k.box("steel#c9b48e", 0.05, 0.008, 0.006, 0, 0.2, -0.103, { bevel: 0.002 });
  });
  const keys = at(0.16, 0.42);
  k.box("gloss#101316", 0.1, 0.012, 0.16, keys[0], 0.667, keys[1], { ry: -t, bevel: 0.004 });
  printed(k, panelKeys(), 0.075, 0.13, new THREE.Matrix4().makeRotationY(-t).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).setPosition(keys[0], 0.6798, keys[1]), mirrored);
  const stem = at(-0.02, 0.36);
  k.cyl(TRIM, 0.022, 0.03, stem[0], 0.668, stem[1], { sides: 24 });
  k.pipe(TRIM, [[stem[0], 0.69, stem[1]], [stem[0], 0.93, stem[1]], [stem[0] - 0.05, 0.99, stem[1] - 0.03]], 0.006, { bend: 0.04 });
  k.with(new THREE.Matrix4().makeRotationZ(0.6).setPosition(stem[0] - 0.06, 0.985, stem[1] - 0.035), () => {
    k.cyl(TRIM, 0.022, 0.05, 0, -0.03, 0, { r2: 0.014, sides: 22 });
    k.cyl(mode === "slept" || mode === "bed" ? "plastic#d9d6cc" : "glow34#ffd9a8", 0.017, 0.002, 0, -0.031, 0, { sides: 18, bevel: 0 });
  });
  const kept = at(0.55, 0.47);
  belongings(k, seed, kept[0], 0.668, kept[1]);

  const view = at(0.78, 0.0);
  const facing = new THREE.Matrix4().makeRotationY(-t);
  k.with(facing.clone().setPosition(view[0], 0, view[1]), () => {
    k.box(SHELL, 0.52, 0.5, 0.09, 0, 0.66, -0.05, { bevel: 0.012 });
    k.box(TOP, 0.5, 0.03, 0.05, 0, 0.665, 0.01, { bevel: 0.006 });
    monitor(k, 0.41, 0.232, new THREE.Matrix4().setPosition(0, 0.965, 0.022), screen, mirrored);
    k.cyl("steel", 0.012, 0.03, 0.225, 0.76, 0.0, { axis: "z", sides: 18 });
  });

  k.with(facing.clone().setPosition(HINGE[0], 0, HINGE[1]), () => {
    chair(k, { w: 0.52, mode, seed, bed: 1.98, footWidth: 0.38 });
    if (given) gifts(k, seed, false);
    k.box(INNER, 0.055, 0.07, 0.42, -0.29, mode === "bed" || mode === "slept" ? 0.4 : 0.58, -0.27, { bevel: 0.018 });
    k.box("paint#30353b", 0.045, 0.42, 0.3, -0.29, 0.03, -0.24, { bevel: 0.006 });
    if (meal) k.at(0, 0.7, -0.52, 0, () => {
      k.box(TOP, 0.5, 0.018, 0.36, 0, -0.018, 0, { bevel: 0.006 });
      k.box("steel#8d9193", 0.05, 0.02, 0.3, 0.27, -0.04, -0.06, { bevel: 0.004 });
      laidTable(k, seed);
    });
  });

  const slide = 0.46 * (1 - door);
  k.box(SHELL, 0.018, H - 0.1, 0.46, -0.012, 0.08, -0.23 + slide, { bevel: 0.004 });
  k.box(INNER, 0.004, H - 0.34, 0.38, 0.0, 0.24, -0.23 + slide, { bevel: 0.001 });
  k.box(TRIM, 0.024, 0.012, 0.46, -0.012, H - 0.02, -0.23 + slide, { bevel: 0.003 });
  k.box("alu#8f9395", 0.03, 0.006, 0.94, -0.012, 0.002, 0.0, { bevel: 0.002 });
  if (place) printed(k, berth(place), 0.09, 0.05, new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(-0.0055, H - 0.1, 0.34), mirrored);
}

/** Closes the footwells of the first row: what the suite ahead does for every other row, with a ledge on top. */
export function podFront(k: Kit, w: number) {
  const [z0, z1, H] = [-1.36, -0.46, POD.wall];
  const [mid, deep] = [(z0 + z1) / 2, z1 - z0];
  k.box(SHELL, w, H - 0.66, 0.03, w / 2, 0.66, z1, { bevel: 0.004 });
  k.box(SHELL, 0.6, 0.66, 0.03, 0.3, 0, z1, { bevel: 0.004 });
  k.box(SHELL, Math.max(0.04, w - 1.04), 0.66, 0.03, (1.04 + w) / 2, 0, z1, { bevel: 0.004 });
  k.box(SHELL, 0.03, H, deep, 0.015, 0, mid, { bevel: 0.004 });
  k.box("fabric#2b323c", 0.012, 0.64, deep, 0.6, 0, mid, { bevel: 0.002 });
  k.box("fabric#2b323c", w - 0.6, 0.012, deep, (0.6 + w) / 2, 0.655, mid, { bevel: 0.002 });
  k.box("fabric#2b323c", w - 0.6, 0.64, 0.012, (0.6 + w) / 2, 0, z0 + 0.02, { bevel: 0.002 });
  k.box(TOP, w, 0.028, deep + 0.02, w / 2, H, mid, { bevel: 0.006 });
}

export const SUITE = { pitch: 2.12, window: 1.24, middle: 1.12, wall: 1.42, seat: [0.47, 1.62] } as const;

/** First-class suite with a sliding door, the aisle along x 0 and its front wall at z 0; the seat looks along -z at a 32-inch screen. */
export function suite(k: Kit, w: number, { mode, seed, mirrored = false, screen = "welcome", meal = false, gifts: given = false, door = 0, place }: SuiteState) {
  const { pitch: L, wall: H, seat: [sx, sz] } = SUITE;
  const veneer = "wood#75563f";
  const inside = "leather#d3c6b2";
  k.box(SHELL, w, H, 0.045, w / 2, 0, 0.0, { bevel: 0.006 });
  k.box(TRIM, w, 0.012, 0.052, w / 2, H, 0, { bevel: 0.003 });
  k.box(veneer, w - 0.05, H - 0.72, 0.01, w / 2, 0.7, 0.028, { bevel: 0.002 });
  monitor(k, 0.71, 0.4, new THREE.Matrix4().setPosition(sx + 0.03, 1.09, 0.062), screen, mirrored);

  k.box(SHELL, 0.76, 0.2, 0.5, sx, 0.02, 0.28, { bevel: 0.012 });
  k.geo(HIDE, cushion(0.66, 0.2, 0.46, 0.05, [18, 8, 16], (v) => {
    if (v.y > 0) v.y -= 0.006 * (groove(v.x - 0.16, 0.005) + groove(v.x + 0.16, 0.005)) - creased(v, seed, 0.002);
  }), new THREE.Matrix4().setPosition(sx, 0.36, 0.27));

  const wide = w - 0.84;
  slab(k, veneer, [[0.84, 0.03], [w - 0.012, 0.03], [w - 0.012, L - 0.04], [0.84, L - 0.04]], 0.66, 0.03, 0.009);
  k.box(SHELL, 0.03, 0.64, L - 0.1, 0.862, 0.02, L / 2, { bevel: 0.006 });
  k.box(TRIM, 0.006, 0.01, L - 0.1, 0.845, 0.63, L / 2, { bevel: 0.002 });
  for (const [z, l] of [[0.42, 0.62], [1.12, 0.62]] as const) {
    k.box(inside, 0.008, 0.36, l, 0.845, 0.2, z, { bevel: 0.003 });
    k.box("steel#c9b48e", 0.008, 0.01, 0.14, 0.839, 0.5, z, { bevel: 0.003 });
  }
  k.at(0.84 + wide / 2, 0.69, 0.17, 0, () => {
    k.box(veneer, wide - 0.04, 0.5, 0.2, 0, 0, 0, { bevel: 0.008 });
    k.box("chrome#e8eceb", wide - 0.1, 0.3, 0.004, 0, 0.12, 0.101, { bevel: 0.001 });
    k.box("glow20#ffe2bd", wide - 0.1, 0.008, 0.012, 0, 0.44, 0.103, { bevel: 0.002 });
    k.box("steel#c9b48e", 0.06, 0.008, 0.008, 0, 0.06, 0.104, { bevel: 0.002 });
  });
  lamp(k, 0.84 + wide * 0.6, 0.69, L - 0.2, mode === "slept" ? 5 : 24);
  k.at(0.84 + wide * 0.45, 0.69, 0.46, 0, () => {
    k.lathe("glass#e9f1f2", [[0, 0.004], [0.026, 0.004], [0.03, 0.05], [0.018, 0.1], [0.022, 0.13], [0.02, 0.13]], 0, 0, 0, { sides: 28 });
    for (let i = 0; i < 5; i++) {
      const a = i * 1.257 + seed;
      k.pipe("paint#5f7f45", [[0, 0.03, 0], [Math.cos(a) * 0.012, 0.13, Math.sin(a) * 0.012], [Math.cos(a) * 0.045, 0.21, Math.sin(a) * 0.045]], 0.0018, { bend: 0.06, sides: 6 });
      for (let j = 0; j < 6; j++) k.geo("paint#f0eadf", new THREE.SphereGeometry(1, 12, 8).scale(0.017, 0.005, 0.01), new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.5, j * 1.05, 0, "YXZ")).setPosition(Math.cos(a) * 0.045 + Math.cos(j * 1.05) * 0.013, 0.215 + (j % 2) * 0.004, Math.sin(a) * 0.045 - Math.sin(j * 1.05) * 0.013));
    }
  });
  belongings(k, seed, 0.84 + wide * 0.5, 0.69, 1.0);
  k.box("gloss#101316", 0.11, 0.012, 0.19, 0.93, 0.69, 1.33, { bevel: 0.004 });
  printed(k, panelKeys(), 0.085, 0.147, new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0.93, 0.703, 1.33), mirrored);

  k.at(sx, 0, sz, 0, () => {
    chair(k, { w: 0.62, mode, seed, cloth: HIDE, hide: "leather#c6b497", bed: 2.05, footWidth: 0.62, quilt: "fabric#e7e2d6" });
    if (given) gifts(k, seed, true);
    if (mode !== "bed" && mode !== "slept") k.box(veneer, 0.07, 0.05, 0.5, -0.36, 0.6, -0.28, { bevel: 0.016 });
    k.box("leather#8c7a63", 0.06, 0.56, 0.52, -0.36, 0.04, -0.28, { bevel: 0.02 });
    if (meal) k.at(0.03, 0.72, -0.66, 0, () => {
      k.box(veneer, 0.66, 0.02, 0.42, 0, -0.02, 0, { bevel: 0.008 });
      laidTable(k, seed, 0.66, 0.42);
      k.box("steel#8d9193", 0.04, 0.05, 0.34, 0.33, -0.07, 0, { bevel: 0.006 });
    });
  });

  k.box(SHELL, 0.05, H, 0.46, 0.0, 0, 0.23, { bevel: 0.008 });
  k.box(SHELL, 0.05, H, L - 1.16, 0.0, 0, 1.16 + (L - 1.16) / 2, { bevel: 0.008 });
  for (const [z, l] of [[0.23, 0.42], [1.16 + (L - 1.16) / 2, L - 1.22]] as const) {
    k.box(inside, 0.008, H - 0.28, l, 0.029, 0.16, z, { bevel: 0.003 });
    k.box(TRIM, 0.056, 0.012, l + 0.04, 0, H, z, { bevel: 0.003 });
    k.box(veneer, 0.006, 0.42, l, -0.027, H - 0.5, z, { bevel: 0.002 });
  }
  k.box("glow9#ffd3a0", 0.008, 0.008, L - 1.3, 0.032, H - 0.1, 1.16 + (L - 1.16) / 2, { bevel: 0.002 });
  for (const s of [-1, 1]) {
    const z = 0.81 + s * (0.175 + 0.33 * (1 - door));
    k.box(veneer, 0.016, H - 0.06, 0.35, -0.042, 0.03, z, { bevel: 0.004 });
    k.box("steel#c9b48e", 0.012, 0.18, 0.014, -0.053, 0.78, z - s * 0.13, { bevel: 0.004 });
  }
  k.box("alu#8f9395", 0.03, 0.006, 1.4, -0.042, 0.002, 0.81, { bevel: 0.002 });
  if (place) printed(k, berth(place), 0.09, 0.05, new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(-0.0305, H - 0.07, 1.4), mirrored);
  if (w < SUITE.window) k.box(SHELL, 0.03, H - 0.72, L - 0.05, w - 0.004, 0.69, L / 2, { bevel: 0.005 });
  k.extrude("carpet#6b6259", roundRect(w - 0.1, L - 0.1, 0.02), 0.008, { bevel: 0.002, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(w / 2, 0.005, L / 2) });
}
