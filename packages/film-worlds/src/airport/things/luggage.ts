import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Stage } from "../area";
import { creaseNormals, type Kit, type Mat, roundRect } from "../kit";

export interface BagSpec {
  kind: "hard" | "soft" | "duffel" | "backpack" | "box";
  /** Width, height, depth standing up, wheels included. */
  size: readonly [number, number, number];
  colour: string;
  trim?: string;
  ribs?: "vertical" | "horizontal" | "plain";
  tag?: boolean;
  /** Trolley handle pulled out, in metres. */
  handle?: number;
  padlock?: boolean;
  seed?: number;
}

const CABIN = [0.38, 0.55, 0.21] as const;
const MEDIUM = [0.45, 0.67, 0.27] as const;
const LARGE = [0.51, 0.77, 0.31] as const;

/** A believable mix for belts, carts and queues: mostly dark cases, some colour. */
export const BAGS: readonly BagSpec[] = [
  { kind: "hard", size: MEDIUM, colour: "#23262b", ribs: "vertical" },
  { kind: "soft", size: LARGE, colour: "#1f2a3f" },
  { kind: "hard", size: LARGE, colour: "#7d8790", ribs: "horizontal" },
  { kind: "soft", size: MEDIUM, colour: "#25272a" },
  { kind: "duffel", size: [0.62, 0.32, 0.31], colour: "#2f3a2c" },
  { kind: "hard", size: MEDIUM, colour: "#8f2320", ribs: "vertical" },
  { kind: "box", size: [0.5, 0.36, 0.36], colour: "#a98456" },
  { kind: "hard", size: LARGE, colour: "#24505f", ribs: "plain" },
  { kind: "soft", size: CABIN, colour: "#4a2430" },
  { kind: "backpack", size: [0.32, 0.56, 0.26], colour: "#2b3f38" },
  { kind: "hard", size: CABIN, colour: "#c3b9a3", ribs: "horizontal" },
  { kind: "hard", size: MEDIUM, colour: "#d0d2d0", ribs: "vertical" },
  { kind: "soft", size: LARGE, colour: "#3c3f44" },
  { kind: "duffel", size: [0.7, 0.34, 0.34], colour: "#1c1e22" },
];

/** A closed rounded box as a fine grid, so ribs and dents are real relief. `push` moves a surface point outwards in metres. */
export function shellGeometry(w: number, h: number, d: number, r: number, push: (x: number, y: number, face: number) => number, cells: readonly [number, number, number], from = -1) {
  const g = new THREE.BoxGeometry(2, 2, 2, ...cells);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  const [hx, hy, hz] = [w / 2, h / 2, d / 2];
  const v = new THREE.Vector3();
  const inner = new THREE.Vector3();
  const n = new THREE.Vector3();
  const ease = (t: number, half: number) => {
    // Puts more of the grid on the rounded edge.
    const flat = 1 - r / half;
    const s = Math.sign(t);
    const a = Math.abs(t);
    return a < 0.8 ? (t / 0.8) * flat * half : s * half * (flat + ((a - 0.8) / 0.2) * (1 - flat));
  };
  for (let i = 0; i < p.count; i++) {
    const face = Math.floor(i / 1) && Math.abs(p.getZ(i)) === 1 ? 2 : Math.abs(p.getX(i)) === 1 ? 0 : 1;
    v.set(ease(p.getX(i), hx), ease(p.getY(i), hy), ease(p.getZ(i), hz));
    if (from === 0) v.z = ((p.getZ(i) + 1) / 2) * hz;
    inner.set(THREE.MathUtils.clamp(v.x, -hx + r, hx - r), THREE.MathUtils.clamp(v.y, -hy + r, hy - r), THREE.MathUtils.clamp(v.z, from === 0 ? 0 : -hz + r, hz - r));
    n.copy(v).sub(inner);
    if (n.lengthSq() > 1e-12) {
      n.normalize();
      v.copy(inner).addScaledVector(n, r);
    } else n.set(0, 0, Math.sign(v.z));
    v.addScaledVector(n, push(v.x, v.y, face) * (face === 2 ? 1 : 0));
    p.setXYZ(i, v.x, v.y, v.z);
    uv.setXY(i, face === 0 ? v.z : v.x, face === 1 ? v.z : v.y);
  }
  g.computeVertexNormals();
  return g;
}

const ribs = (kind: BagSpec["ribs"], w: number, h: number, r: number) => (x: number, y: number, face: number) => {
  if (face !== 2 || kind === "plain") return 0;
  const edge = Math.min(w / 2 - r * 0.9 - Math.abs(x), h / 2 - r * 0.9 - Math.abs(y));
  const mask = THREE.MathUtils.smoothstep(edge, 0, 0.03);
  const along = kind === "horizontal" ? y : x;
  const pitch = 0.042;
  const s = Math.abs(((along / pitch) % 1 + 1) % 1 - 0.5) * 2;
  return -0.0055 * mask * THREE.MathUtils.smoothstep(s, 0.72, 0.95);
};

function spinner(k: Kit, x: number, z: number, turn: number) {
  k.at(x, 0, z, turn, () => {
    k.cyl("plastic#1c1d1f", 0.016, 0.018, 0, 0.044, 0, { sides: 14 });
    k.box("plastic#1c1d1f", 0.02, 0.03, 0.034, 0, 0.022, 0.006, { bevel: 0.005 });
    for (const s of [-1, 1]) {
      k.cyl("rubber#2a2b2d", 0.023, 0.011, s * 0.0135, 0.023, 0.012, { axis: "x", sides: 20, bevel: 0.003 });
      k.cyl("plastic#77797c", 0.013, 0.0125, s * 0.0135, 0.023, 0.012, { axis: "x", sides: 14 });
    }
  });
}

function trolleyHandle(k: Kit, w: number, top: number, z: number, out: number) {
  const span = w * 0.42;
  k.box("plastic#1c1d1f", span + 0.05, 0.01, 0.03, 0, top - 0.004, z, { bevel: 0.004 });
  if (out > 0.02) for (const s of [-1, 1]) k.box("alu#b9bcbf", 0.014, out, 0.01, (s * span) / 2, top, z, { bevel: 0.003 });
  k.box("plastic#1c1d1f", span + 0.04, 0.026, 0.026, 0, top + out, z, { bevel: 0.01 });
  k.box("plastic#44474a", 0.035, 0.006, 0.014, 0, top + out + 0.024, z, { bevel: 0.002 });
}

function carryHandle(k: Kit, mat: Mat, length: number, matrix: THREE.Matrix4) {
  k.with(matrix, () => {
    k.pipe(mat, [[-length / 2, 0, 0], [-length / 2 + 0.018, 0.026, 0], [length / 2 - 0.018, 0.026, 0], [length / 2, 0, 0]], 0.0085, { bend: 0.025, sides: 10 });
    for (const s of [-1, 1]) k.box("plastic#1c1d1f", 0.035, 0.008, 0.026, (s * length) / 2, -0.002, 0, { bevel: 0.003 });
  });
}

/** Paper routing tag looped through a handle, hanging down the front. */
export function bagTag(k: Kit, x: number, y: number, z: number, seed: number) {
  const random = mulberry32(seed);
  const lean = (random() - 0.5) * 0.5;
  k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.1, 0, lean, "YXZ")).setPosition(x, y, z), () => {
    k.print("print_tag", 0.054, 0.24, 0, -0.13, 0.004);
    k.print("print_tag", 0.054, 0.24, 0, -0.13, 0.001, { ry: Math.PI });
    k.pipe("paint#f4f4f1", [[0, -0.012, 0.002], [0, 0.012, 0.006], [0, 0.02, -0.01], [0, 0.0, -0.014]], 0.004, { bend: 0.01, sides: 6 });
  });
}

/** The red combination padlock of the story, hanging from (0, 0, 0), about 5 cm tall. */
export function padlock(k: Kit, colour = "#b3161a", open = false) {
  const lift = open ? 0.012 : 0;
  k.pipe("chrome", [[-0.0095, -0.018, 0], [-0.0095, 0.004 + lift, 0], [0.0095, 0.004 + lift, 0], [0.0095, open ? -0.004 : -0.018, 0]], 0.0022, { bend: 0.0094, sides: 12 });
  k.box(`gloss${colour}`, 0.03, 0.031, 0.013, 0, -0.045, 0, { bevel: 0.003 });
  for (let i = 0; i < 3; i++) {
    k.cyl("chrome", 0.0062, 0.0048, -0.0075 + i * 0.0075, -0.034, 0.0032, { axis: "x", sides: 20, bevel: 0.0005 });
    k.box("rubber#101112", 0.0058, 0.0008, 0.0006, -0.0075 + i * 0.0075, -0.0302, 0.0093, { bevel: 0 });
  }
  k.cyl("chrome", 0.0035, 0.001, 0, -0.0455, 0, { sides: 16 });
}

export function bag(k: Kit, spec: BagSpec) {
  const seed = spec.seed ?? 1;
  const random = mulberry32(seed * 97 + 3);
  const [w, h, d] = spec.size;
  const trim = spec.trim ?? "#1c1d1f";
  if (spec.kind === "hard") {
    const wheels = 0.05;
    const body = h - wheels;
    const r = 0.045;
    const g = shellGeometry(w, body, d, r, ribs(spec.ribs ?? "vertical", w, body, r), [spec.ribs === "vertical" ? 56 : 18, spec.ribs === "horizontal" ? 72 : 18, 10]);
    k.at(0, wheels + body / 2, 0, 0, () => {
      k.geo(`gloss${spec.colour}`, g);
      zipLine(k, w, body, trim);
      k.box("plastic#1c1d1f", 0.012, 0.085, 0.045, w / 2 - 0.004, 0.02, 0, { bevel: 0.004 });
      k.cyl("chrome", 0.006, 0.004, w / 2 + 0.004, 0.09, 0.01, { axis: "x", sides: 14 });
      for (let i = 0; i < 3; i++) k.box("chrome", 0.004, 0.012, 0.008, w / 2 + 0.002, 0.032 + i * 0.015, -0.008, { bevel: 0.002 });
      carryHandle(k, "rubber#1c1d1f", 0.17, new THREE.Matrix4().setPosition(0, body / 2 + 0.002, 0.02));
      carryHandle(k, "rubber#1c1d1f", 0.17, new THREE.Matrix4().makeRotationZ(-Math.PI / 2).setPosition(w / 2 + 0.002, -0.12, 0));
      k.box("chrome", 0.045, 0.014, 0.002, 0, body / 2 - 0.12, d / 2 + 0.0002, { bevel: 0.0008 });
    });
    trolleyHandle(k, w, h, -d / 2 + 0.035, spec.handle ?? 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) spinner(k, sx * (w / 2 - 0.055), sz * (d / 2 - 0.045), random() * 6);
  } else if (spec.kind === "soft") {
    const foot = 0.035;
    const body = h - foot;
    const cloth = `fabric${spec.colour}`;
    const puff = (x: number, y: number, face: number) => (face === 2 ? 0.012 * Math.cos((x / w) * Math.PI) * Math.cos((y / body) * Math.PI) + 0.002 * Math.sin(x * 60 + seed) * Math.sin(y * 45) : 0);
    k.at(0, foot + body / 2, 0, 0, () => {
      k.geo(cloth, shellGeometry(w, body, d * 0.8, 0.035, puff, [18, 22, 8]), new THREE.Matrix4().setPosition(0, 0, -d * 0.08));
      const pocket = (pw: number, ph: number, y: number, out: number) => {
        k.geo(cloth, shellGeometry(pw, ph, out * 2, 0.02, (x, yy, face) => (face === 2 ? 0.009 * Math.cos((x / pw) * Math.PI) * Math.cos((yy / ph) * Math.PI) : 0), [16, 14, 4]), new THREE.Matrix4().setPosition(0, y, d * 0.32));
        const line = roundRect(pw - 0.012, ph - 0.012, 0.03).getPoints(5).map((p) => [p.x, p.y + y, d * 0.32 + out * 0.86] as const);
        k.pipe(`rubber${trim}`, line, 0.0035, { closed: true, bend: 0.004, sides: 6 });
        k.box("alu", 0.007, 0.03, 0.003, pw * 0.28, y + ph / 2 - 0.045, d * 0.32 + out + 0.004, { bevel: 0.001 });
      };
      pocket(w * 0.86, body * 0.46, -body * 0.22, d * 0.17);
      pocket(w * 0.8, body * 0.3, body * 0.24, d * 0.14);
      for (const z of [-d * 0.44, d * 0.28]) {
        const line = roundRect(w - 0.012, body - 0.012, 0.04).getPoints(5).map((p) => [p.x, p.y, z] as const);
        k.pipe(`rubber${trim}`, line, 0.005, { closed: true, bend: 0.004, sides: 6 });
      }
      carryHandle(k, "fabric#1c1d1f", 0.19, new THREE.Matrix4().setPosition(0, body / 2 + 0.002, -d * 0.05));
      carryHandle(k, "fabric#1c1d1f", 0.19, new THREE.Matrix4().makeRotationZ(-Math.PI / 2).setPosition(w / 2 + 0.002, 0, -d * 0.05));
      for (const s of [-1, 1]) k.box("plastic#1c1d1f", 0.05, 0.12, 0.07, s * (w / 2 - 0.03), -body / 2 - 0.012, -d / 2 + 0.05, { bevel: 0.012 });
    });
    for (const s of [-1, 1]) {
      k.cyl("rubber#2a2b2d", 0.034, 0.022, s * (w / 2 - 0.035), 0.034, -d / 2 + 0.03, { axis: "x", sides: 22 });
      k.box("plastic#1c1d1f", 0.03, 0.036, 0.03, s * (w / 2 - 0.05), 0, d * 0.22, { bevel: 0.006 });
    }
    trolleyHandle(k, w, h, -d / 2 + 0.03, spec.handle ?? 0);
  } else if (spec.kind === "duffel") {
    const cloth = `fabric${spec.colour}`;
    const steps = 26;
    const g = new THREE.CylinderGeometry(1, 1, w, 28, steps, true).rotateZ(Math.PI / 2);
    const p = g.getAttribute("position");
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const u = Math.abs(x) / (w / 2);
      const end = Math.sqrt(Math.max(0, 1 - Math.max(0, (u - 0.8) / 0.2) ** 2 * 0.35));
      const a = Math.atan2(p.getY(i), p.getZ(i));
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const square = 1 / (Math.abs(c) ** 3 + Math.abs(s) ** 3) ** (1 / 3);
      const crease = 1 + 0.02 * Math.sin(x * 34 + seed) * Math.sin(a * 5 + seed) + (s > 0.6 ? -0.05 * Math.cos((x / w) * Math.PI) : 0);
      p.setXYZ(i, x, h / 2 + s * square * crease * end * (h / 2), c * square * crease * end * (d / 2));
      uv.setXY(i, x, a * 0.16);
    }
    g.computeVertexNormals();
    k.geo(cloth, g);
    for (const s of [-1, 1]) {
      const cap = new THREE.CircleGeometry(1, 28);
      const cp = cap.getAttribute("position");
      for (let i = 0; i < cp.count; i++) {
        const a = Math.atan2(cp.getY(i), cp.getX(i));
        const l = Math.hypot(cp.getX(i), cp.getY(i));
        const square = l / (Math.abs(Math.cos(a)) ** 3 + Math.abs(Math.sin(a)) ** 3) ** (1 / 3);
        cp.setXYZ(i, Math.cos(a) * square * 0.806 * (d / 2), h / 2 + Math.sin(a) * square * 0.806 * (h / 2), 0);
      }
      cap.computeVertexNormals();
      k.geo(cloth, cap, new THREE.Matrix4().makeRotationY((s * Math.PI) / 2).setPosition((s * w) / 2, 0, 0));
      const x = s * w * 0.24;
      const strap: [number, number, number][] = Array.from({ length: 13 }, (_, i) => {
        const a = -0.9 + (i / 12) * (Math.PI + 1.8);
        return [x, h / 2 + Math.sin(a) * (h / 2 + 0.006) * 1.02, Math.cos(a) * (d / 2 + 0.006) * 1.02];
      });
      k.pipe("fabric#17181a", strap, 0.009, { bend: 0.03, sides: 6 });
      k.pipe("fabric#17181a", [[-w * 0.24, h * 0.9, s * d * 0.2], [-w * 0.18, h * 1.12, s * d * 0.09], [w * 0.18, h * 1.12, s * d * 0.09], [w * 0.24, h * 0.9, s * d * 0.2]], 0.009, { bend: 0.08, sides: 8 });
    }
    k.box(`rubber${trim}`, w * 0.86, 0.008, 0.02, 0, h * 0.955, 0, { bevel: 0.003 });
  } else if (spec.kind === "backpack") {
    const cloth = `fabric${spec.colour}`;
    const soft = (a: number) => (x: number, y: number, face: number) => (face === 2 ? a * Math.cos((x / w) * Math.PI) * Math.cos((y / h) * Math.PI) + 0.003 * Math.sin(y * 40 + x * 22 + seed) : 0);
    k.geo(cloth, shellGeometry(w, h, d * 0.68, 0.075, soft(0.03), [18, 24, 10]), new THREE.Matrix4().setPosition(0, h / 2, -d * 0.12));
    k.geo(cloth, shellGeometry(w * 0.82, h * 0.46, d * 0.5, 0.05, soft(0.012), [14, 14, 6]), new THREE.Matrix4().setPosition(0, h * 0.29, d * 0.2));
    k.pipe(`rubber${trim}`, Array.from({ length: 13 }, (_, i) => {
      const a = (i / 12) * Math.PI;
      return [Math.cos(a) * w * 0.45, h * 0.62 + Math.sin(a) * h * 0.31, d * 0.2] as const;
    }), 0.004, { bend: 0.02, sides: 6 });
    k.pipe("fabric#17181a", [[-0.05, h * 0.97, -d * 0.3], [-0.04, h * 1.06, -d * 0.3], [0.04, h * 1.06, -d * 0.3], [0.05, h * 0.97, -d * 0.3]], 0.008, { bend: 0.03 });
    for (const s of [-1, 1]) k.pipe("fabric#17181a", [[s * w * 0.18, h * 0.93, -d * 0.42], [s * w * 0.24, h * 0.72, -d * 0.62], [s * w * 0.27, h * 0.35, -d * 0.6], [s * w * 0.32, h * 0.08, -d * 0.38]], 0.016, { bend: 0.1, sides: 8 });
    k.box("fabric#17181a", w * 0.5, 0.02, 0.004, 0, h * 0.49, d * 0.455, { bevel: 0.001 });
  } else {
    k.box(`block${spec.colour}`, w, h, d, 0, 0, 0, { bevel: 0.003 });
    k.box("gloss#b89b6c", 0.055, 0.0012, d + 0.001, 0, h, 0, { bevel: 0 });
    for (const s of [-1, 1]) k.box("gloss#b89b6c", 0.055, 0.09, 0.0012, 0, h - 0.09, s * (d / 2 + 0.0006), { bevel: 0 });
    k.print("print_label", 0.12, 0.08, w * 0.24, h * 0.6, d / 2 + 0.001);
  }
  if (spec.tag !== false && spec.kind !== "backpack") bagTag(k, spec.kind === "box" ? 0.1 : 0.05, h + 0.02, spec.kind === "duffel" ? d * 0.1 : d * 0.32, seed);
  if (spec.padlock) k.at(w / 2 + 0.012, h * 0.62, 0.02, Math.PI / 2, () => padlock(k));
}

function zipLine(k: Kit, w: number, h: number, trim: string) {
  const outline = roundRect(w + 0.001, h + 0.001, 0.045).getPoints(6).map((p) => [p.x, p.y, 0] as const);
  k.pipe(`rubber${trim}`, outline, 0.0055, { closed: true, bend: 0.004, sides: 8 });
  for (const s of [-1, 1]) k.box("chrome", 0.004, 0.028, 0.008, w / 2 + 0.006, 0.1 + s * 0.012, 0.004, { bevel: 0.0015, rx: s * 0.3 });
}

/** A bag lying on its back with its wheels towards +x, the way bags ride belts. Its underside is at y = 0. */
export function lyingBag(k: Kit, spec: BagSpec) {
  if (spec.kind === "duffel" || spec.kind === "box") return bag(k, spec);
  const [, h, d] = spec.size;
  k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2, "YXZ")).setPosition(h / 2, d / 2, 0), () => bag(k, spec));
}

export function folded(k: Kit, colour: string, w: number, h: number, d: number, seed: number) {
  k.geo(`fabric${colour}`, shellGeometry(w, d, h, Math.min(h * 0.48, 0.03), (x, y, face) => (face === 2 ? 0.004 * Math.sin(x * 38 + seed) * Math.sin(y * 27 + seed * 2) + 0.004 * Math.cos((x / w) * Math.PI) : 0), [14, 14, 5]), new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, h / 2, 0));
}

function shoe(k: Kit, colour: string) {
  const outline = new THREE.Shape();
  outline.moveTo(-0.13, 0);
  outline.lineTo(0.14, 0);
  outline.quadraticCurveTo(0.165, 0.035, 0.12, 0.052);
  outline.quadraticCurveTo(0.03, 0.07, -0.02, 0.1);
  outline.lineTo(-0.12, 0.1);
  outline.quadraticCurveTo(-0.145, 0.05, -0.13, 0);
  k.extrude(`leather${colour}`, outline, 0.09, { bevel: 0.016, matrix: new THREE.Matrix4().setPosition(0, 0.02, 0) });
  k.box("rubber#e4e2db", 0.29, 0.024, 0.098, 0.005, 0, 0, { bevel: 0.01 });
}

/**
 * A hard case lying open on its back, packed, the hinge along its -z side. Its lid is the group "Case lid" inside it:
 * rotation.x 0 is shut, -1.9 leans back open, -Math.PI lies flat beside it.
 */
export function openCase(stage: Stage, spec: BagSpec, at: readonly [number, number, number], ry = 0, open = 1.9, contents = true) {
  const [w, full, d] = spec.size;
  const h = full - 0.05;
  const flat = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(Math.PI / 2, 0, Math.PI / 2, "YXZ")).setPosition(0, d / 2, 0);
  const half = (k: Kit) => {
    k.with(flat, () => {
      k.geo(`gloss${spec.colour}`, withoutFace(shellGeometry(w, h, d, 0.045, ribs(spec.ribs ?? "vertical", w, h, 0.045), [spec.ribs === "horizontal" ? 18 : 56, spec.ribs === "horizontal" ? 72 : 18, 6], 0)));
      k.geo("fabric#6f6a62", inward(withoutFace(shellGeometry(w - 0.012, h - 0.012, d - 0.012, 0.04, () => 0, [10, 12, 6], 0))));
      const rim = (o: number) => roundRect(w - o, h - o, 0.045 - o / 2).getPoints(8);
      k.pipe("rubber#1c1d1f", rim(0.004).map((p) => [p.x, p.y, -0.002] as const), 0.0055, { closed: true, bend: 0.004, sides: 8 });
      k.pipe("steel#8d9295", rim(0.016).map((p) => [p.x, p.y, -0.0065] as const), 0.0018, { closed: true, bend: 0.004, sides: 6 });
      for (const s of [-1, 1]) k.at(0, -h / 2 - 0.05, d * 0.3, 0, () => spinner(k, s * (w / 2 - 0.055), 0, s * 0.5));
    });
  };
  const y = 0.012;
  const base = stage.piece("Open case", (k) => {
    half(k);
    k.box("plastic#1c1d1f", 0.09, 0.034, 0.012, 0, d / 2 - 0.034, w / 2 + 0.002, { bevel: 0.004 });
    for (let i = 0; i < 3; i++) k.cyl("steel#b4b7ba", 0.007, 0.006, -0.014 + i * 0.014, d / 2 - 0.017, w / 2 + 0.006, { axis: "x", sides: 16 });
    if (contents) pack(k, w, h, y);
  }, at, ry);
  const lid = stage.piece("Case lid", (k) => {
    k.with(new THREE.Matrix4().makeRotationX(Math.PI).setPosition(0, d / 2, w / 2), () => {
      half(k);
      // Zipped divider over the lid's own packing, a little slack.
      const cover = shellGeometry(h - 0.05, w - 0.05, 0.03, 0.012, (px, py) => 0.004 * Math.sin(px * 16) * Math.sin(py * 13), [30, 24, 3]);
      k.geo("fabric#4e4b45", cover, new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, d / 2 - 0.036, 0));
      k.pipe("steel#8d9295", roundRect(h - 0.075, w - 0.075, 0.04).getPoints(8).map((p) => [p.x, d / 2 - 0.02, p.y] as const), 0.0022, { closed: true, bend: 0.004, sides: 6 });
      k.box("steel#b4b7ba", 0.03, 0.002, 0.008, h * 0.3, d / 2 - 0.018, w / 2 - 0.045, { bevel: 0.0008, ry: 0.4 });
    });
  });
  lid.position.set(0, d / 2, -w / 2);
  lid.rotation.x = -open;
  base.add(lid);
  return base;
}

/** What a traveller packs: folded shirts, trousers, shoes, a wash bag, a book, straps over the lot. */
function pack(base: Kit, w: number, h: number, y: number) {
  base.at(-h * 0.27, y, -w * 0.19, 0.03, () => {
    for (const [i, c] of ["#31465f", "#c9c4b6", "#7c2f2b", "#2c2e31"].entries()) base.at(0.004 * i, i * 0.034, 0, i * 0.03, () => folded(base, c, 0.25, 0.034, w * 0.42, i));
  });
  base.at(-h * 0.27, y, w * 0.21, -0.04, () => {
    for (const [i, c] of ["#4d5a3f", "#86909a", "#e0ddd3"].entries()) base.at(0, i * 0.04, 0, -i * 0.04, () => folded(base, c, 0.26, 0.04, w * 0.4, i + 7));
  });
  base.at(h * 0.12, y, -w * 0.2, 0.1, () => folded(base, "#20283a", 0.22, 0.11, w * 0.4, 13));
  base.at(h * 0.13, y, w * 0.16, 0.2, () => shoe(base, "#3c2a1e"));
  base.at(h * 0.12, y, w * 0.33, 3.3, () => shoe(base, "#3c2a1e"));
  base.at(h * 0.36, y, -w * 0.12, 0.05, () => {
    base.geo("leather#20242a", shellGeometry(0.15, 0.11, 0.26, 0.03, () => 0, [10, 8, 10]), new THREE.Matrix4().setPosition(0, 0.055, 0));
    base.pipe("chrome", [[-0.05, 0.111, -0.09], [0.05, 0.111, -0.09], [0.05, 0.111, 0.09]], 0.003, { bend: 0.04 });
  });
  base.at(h * 0.36, y, w * 0.27, 0, () => {
    base.box("paint#f1efe8", 0.13, 0.03, 0.19, 0, 0, 0, { bevel: 0.002 });
    base.box("gloss#1f5d6b", 0.134, 0.003, 0.194, 0, 0.03, 0, { bevel: 0.001 });
  });
  for (const s of [-1, 1]) base.strap("fabric#17181a", Array.from({ length: 13 }, (_, i) => [((i - 6) / 6) * h * 0.42, 0.15 - 0.07 * Math.abs((i - 6) / 6) ** 3, s * w * 0.4 * (-(i - 6) / 6)] as const), 0.024, [0, 1, 0], 0.0018);
  base.box("plastic#17181a", 0.045, 0.012, 0.045, 0, 0.148, 0, { bevel: 0.006 });
}

/** Drops the flat back (z = 0) of a half shell so the case is hollow. */
function withoutFace(g: THREE.BufferGeometry) {
  const flat = g.toNonIndexed();
  const p = flat.getAttribute("position");
  const keep: number[] = [];
  for (let i = 0; i < p.count; i += 3) if (!(p.getZ(i) < 1e-5 && p.getZ(i + 1) < 1e-5 && p.getZ(i + 2) < 1e-5)) keep.push(i, i + 1, i + 2);
  const out = new THREE.BufferGeometry();
  for (const name of ["position", "uv"]) {
    const a = flat.getAttribute(name);
    out.setAttribute(name, new THREE.Float32BufferAttribute(keep.flatMap((i) => Array.from({ length: a.itemSize }, (_, c) => a.array[i * a.itemSize + c]!)), a.itemSize));
  }
  return creaseNormals(out, 0.8);
}

function inward(g: THREE.BufferGeometry) {
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  for (let i = 0; i < p.count; i += 3)
    for (const a of [p, uv] as THREE.BufferAttribute[])
      for (let c = 0; c < a.itemSize; c++) {
        const t = a.array[(i + 1) * a.itemSize + c]!;
        a.array[(i + 1) * a.itemSize + c] = a.array[(i + 2) * a.itemSize + c]!;
        a.array[(i + 2) * a.itemSize + c] = t;
      }
  g.deleteAttribute("normal");
  return creaseNormals(g, 0.8);
}
