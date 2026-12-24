import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { DOORS, halfWidthAt } from "./aircraft";
import { BAGS, lyingBag } from "./luggage";

/** Forward hold of a 737: about 7 m long and 1.02 m high, so a handler works on his knees. Aircraft coordinates; section from Boeing D6-58325-7, sheet 2-30. */
export const HOLD = { s0: 6.3, s1: 13.4, floor: 1.42, ceiling: 2.44, net: 10.35 } as const;
const { floor: F, ceiling: C } = HOLD;

/** Half of the lined cross-section, floor to ceiling: [half width, height]. */
const WALL: readonly (readonly [number, number])[] = [[0.84, F], [0.92, F + 0.05], [1.07, F + 0.18], [1.26, F + 0.38], [1.4, F + 0.56], [1.46, F + 0.78], [1.51, C]];
const LINING = "paint#cdcac0";
const TAPE = "plastic#bab7ad";

const wallAt = (y: number) => {
  const i = Math.max(1, WALL.findIndex((p) => p[1] >= y - 1e-6));
  const [a, b] = [WALL[i - 1]!, WALL[i]!];
  const t = (y - a[1]) / (b[1] - a[1]);
  return { x: a[0] + (b[0] - a[0]) * t, lean: Math.atan2(b[0] - a[0], b[1] - a[1]) };
};

/** A frame on the lining: x along the hold, y up the wall, z into the room. */
const onWall = (side: number, y: number, s: number) => {
  const { x, lean } = wallAt(y);
  const up = new THREE.Vector3(side * Math.sin(lean), Math.cos(lean), 0);
  const into = new THREE.Vector3(-side * Math.cos(lean), Math.sin(lean), 0);
  return new THREE.Matrix4().makeBasis(up.clone().cross(into), up, into).setPosition(side * x, y, s);
};

/** Glass-fibre lining between two stations, a little wavy like the real sheets. */
function sheet(k: Kit, side: number, a: number, b: number, seed: number) {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  // Rows meet the corners of WALL, so that tape and stencils laid on it are never buried.
  const heights = WALL.flatMap(([, y], i) => (i ? [1, 2, 3].map((t) => WALL[i - 1]![1] + ((y - WALL[i - 1]![1]) * t) / 3) : [y]));
  const [rows, n] = [heights.length - 1, Math.max(2, Math.round((b - a) / 0.1))];
  for (const [j, y] of heights.entries()) {
    const { x, lean } = wallAt(y);
    for (let i = 0; i <= n; i++) {
      const s = a + ((b - a) * i) / n;
      const mid = Math.sin((i / n) * Math.PI) * Math.sin((j / rows) * Math.PI);
      const dent = 0.003 * mid * (1 + Math.sin(s * 9 + seed) * Math.sin(y * 14 + seed * 2));
      position.push(side * (x + dent * Math.cos(lean)), y, s);
      uv.push(s, j * 0.056);
    }
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < n; i++) {
      const p = j * (n + 1) + i;
      const quad = [p, p + n + 1, p + 1, p + 1, p + n + 1, p + n + 2];
      index.push(...(side > 0 ? quad.reverse() : quad));
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo(LINING, g);
}

/** Tape over a joint, running up the wall at station s. */
function tape(k: Kit, side: number, s: number) {
  for (let i = 0; i + 1 < WALL.length; i++) {
    const [a, b] = [WALL[i]!, WALL[i + 1]!];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    k.with(onWall(side, (a[1] + b[1]) / 2, s), () => k.box(TAPE, 0.05, l + 0.002, 0.004, 0, -l / 2, 0.001, { bevel: 0.0008 }));
  }
  for (const y of [0.1, 0.27, 0.48, 0.71, 0.9].map((v) => F + v)) for (const d of [-0.014, 0.014]) k.with(onWall(side, y, s + d), () => k.cyl("steel#8b8d8d", 0.004, 0.002, 0, 0, 0.003, { axis: "z", sides: 8, bevel: 0 }));
}

const stencil = (words: string, w: number, h: number, colour = "#1c1e20") =>
  drawnKey(`hold_${words.replace(/\W+/g, "_")}`, { w, h, pxPerM: 900, roughness: 0.6, draw: (c, pw, ph) => {
    c.fillStyle = "#cdcac0";
    c.fillRect(0, 0, pw, ph);
    text(c, words, pw / 2, ph * 0.54, ph * 0.78, { align: "center", colour, weight: 700, max: pw * 0.96 });
  } });

const loadLine = drawnKey("hold_load_line", { w: 1.2, h: 0.05, pxPerM: 700, roughness: 0.6, draw: (c, w, h) => {
  c.fillStyle = "#cdcac0";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#1c1e20";
  c.fillRect(0, h * 0.86, w, h * 0.14);
  for (let x = 0; x < w; x += h * 0.8) {
    c.beginPath();
    c.moveTo(x, h * 0.86);
    c.lineTo(x + h * 0.35, h * 0.86);
    c.lineTo(x + h * 0.9, h * 0.1);
    c.lineTo(x + h * 0.55, h * 0.1);
    c.fill();
  }
} });

/** Cargo net from wall to wall: webbing with hooks at ceiling and floor. `lean` pushes it along the hold where bags press on it. */
export function cargoNet(k: Kit, s: number, lean = 0.05) {
  const web = "fabric#26303f";
  const bulge = (x: number, y: number) => s - lean * Math.cos((x / 1.5) * Math.PI * 0.5) * Math.sin(((y - F) / (C - F)) * Math.PI) - 0.008 * Math.sin(x * 9 + y * 7);
  for (let i = -6; i <= 6; i++) {
    const top = i * 0.222;
    const foot = top * 0.6;
    const line: V3[] = Array.from({ length: 9 }, (_, j) => {
      const u = j / 8;
      const y = F + 0.04 + u * 0.92;
      const x = foot + (top - foot) * Math.sqrt(u);
      return [x, y, bulge(x, y)];
    });
    k.strap(web, line, 0.034, [0, 0, 1], 0.0035);
    if (i % 2 === 0) {
      k.pipe("steel", [[top, C - 0.07, bulge(top, C - 0.06)], [top + 0.012, C - 0.04, bulge(top, C - 0.06)], [top, C - 0.012, bulge(top, C - 0.06)]], 0.0045, { sides: 8 });
      k.box("steel#7d8082", 0.05, 0.014, 0.05, top, C - 0.014, bulge(top, C - 0.06), { bevel: 0.003 });
      k.cyl("steel", 0.022, 0.008, foot, F + 0.004, s, { sides: 16 });
      k.box("steel", 0.032, 0.05, 0.008, foot, F + 0.016, bulge(foot, F + 0.03), { bevel: 0.002 });
    }
  }
  for (let j = 0; j < 6; j++) {
    const y = F + 0.09 + j * 0.175;
    const half = wallAt(y).x - 0.07;
    k.strap(web, Array.from({ length: 17 }, (_, i) => {
      const x = -half + (i / 16) * half * 2;
      return [x, y - 0.012 * Math.sin((((i / 16) * 12) % 1) * Math.PI), bulge(x, y) - 0.004] as const;
    }), 0.034, [0, 0, 1], 0.0035);
  }
  k.print(drawnKey("net_card", { w: 0.15, h: 0.11, pxPerM: 2400, draw: (c, w, h) => {
    c.fillStyle = "#e6e2d4";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#a01b1b";
    c.fillRect(0, 0, w, h * 0.22);
    text(c, "CLOSE NET BEFORE DEPARTURE", w / 2, h * 0.12, h * 0.1, { align: "center", max: w * 0.92 });
    for (const [i, l] of ["All hooks must be latched.", "Do not stand or climb on net.", "Max load 1 497 kg between nets."].entries()) text(c, l, w * 0.05, h * (0.38 + i * 0.2), h * 0.1, { colour: "#1c1e20", weight: 500, max: w * 0.9 });
  } }), 0.15, 0.11, 0.35, F + 0.68, bulge(0.35, F + 0.68) - 0.012, { ry: Math.PI });
}

/** The lined hold itself, with its door folded up under the ceiling. */
export function forwardHold(k: Kit) {
  const { s0, s1 } = HOLD;
  const d = DOORS.holdFront;
  const joints: number[] = [];
  for (let s = s0; s < s1 - 0.2; s += 1.015) joints.push(s);
  joints.push(s1);
  for (const side of [-1, 1])
    for (let i = 0; i + 1 < joints.length; i++) {
      const [a, b] = [joints[i]!, joints[i + 1]!];
      const parts = side < 0 ? [[a, b]] : [[a, Math.min(b, d.s0)], [Math.max(a, d.s1), b]].filter(([p, q]) => q! - p! > 0.01);
      for (const [p, q] of parts) sheet(k, side, p!, q!, i * 3 + side);
      if (side < 0 || a < d.s0 - 0.03 || a > d.s1 + 0.03) tape(k, side, a);
    }
  // Floor: worn metal sheets with screw heads and tie-down pans.
  const width = 0.84 * 2;
  for (let i = 0; i + 1 < joints.length; i++) {
    const [a, b] = [joints[i]!, joints[i + 1]!];
    for (let c = 0; c < 3; c++) {
      const [w, x] = [width / 3, (c - 1) * (width / 3)];
      k.box(["steel#8d9090", "steel#989a98", "steel#868a8b"][(i + c) % 3]!, w - 0.006, 0.012, b - a - 0.006, x, F - 0.012, (a + b) / 2, { bevel: 0.0015 });
      for (const sx of [-1, 1]) for (let j = 0; j < 5; j++) k.cyl("steel#6b6e6f", 0.006, 0.0015, x + sx * (w / 2 - 0.025), F, a + 0.06 + ((b - a - 0.12) * j) / 4, { sides: 8, bevel: 0 });
    }
    for (const side of [-1, 1]) {
      k.cyl("steel#55595b", 0.034, 0.003, side * 0.72, F, (a + b) / 2, { sides: 20 });
      k.pipe("steel", [[side * 0.72 - 0.014, F + 0.002, (a + b) / 2], [side * 0.72 - 0.014, F + 0.02, (a + b) / 2], [side * 0.72 + 0.014, F + 0.02, (a + b) / 2], [side * 0.72 + 0.014, F + 0.002, (a + b) / 2]], 0.003, { sides: 6 });
    }
  }
  k.box("rubber#2a2b2c", width + 0.2, 0.02, s1 - s0, 0, F - 0.034, (s0 + s1) / 2, { bevel: 0 });
  // Ceiling panels, taped, with caged lamps and a smoke detector.
  for (let i = 0; i + 1 < joints.length; i++) {
    const [a, b] = [joints[i]!, joints[i + 1]!];
    for (const x of [-0.8, 0.8]) k.box(LINING, 1.59, 0.01, b - a - 0.004, x, C, (a + b) / 2, { bevel: 0.002 });
    k.box(TAPE, 3.02, 0.003, 0.05, 0, C - 0.003, a, { bevel: 0.0008 });
    const lamp = (x: number, s: number) => {
      k.cyl("paint#d9d7cd", 0.085, 0.012, x, C - 0.012, s, { sides: 28 });
      k.geo("glow130#fff0da", new THREE.SphereGeometry(0.055, 20, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1, 0.5, 1), new THREE.Matrix4().setPosition(x, C - 0.012, s));
      for (const t of [0, Math.PI / 2]) k.pipe("steel", Array.from({ length: 9 }, (_, j) => {
        const p = (j / 8) * Math.PI;
        return [x + Math.cos(p) * 0.07 * Math.cos(t), C - 0.012 - Math.sin(p) * 0.045, s + Math.cos(p) * 0.07 * Math.sin(t)] as const;
      }), 0.0022, { bend: 0.01, sides: 6 });
    };
    if (i % 2 === 0) lamp(i % 4 ? 0.7 : -0.7, (a + b) / 2);
  }
  k.box(TAPE, 0.05, 0.003, s1 - s0, 0, C - 0.004, (s0 + s1) / 2, { bevel: 0.0008 });
  for (const side of [-1, 1]) k.box("alu#b7b8b3", 0.035, 0.035, s1 - s0, side * 1.492, C - 0.033, (s0 + s1) / 2, { bevel: 0.004 });
  k.cyl("paint#e2e0d8", 0.06, 0.035, 0.25, C - 0.035, 8.1, { sides: 28, bevel: 0.006 });
  k.box("rubber#17181a", 0.07, 0.008, 0.02, 0.25, C - 0.042, 8.1);
  // Bulkheads with decompression panels.
  const shape = new THREE.Shape([...WALL.map(([x, y]) => new THREE.Vector2(x, y)), ...[...WALL].reverse().map(([x, y]) => new THREE.Vector2(-x, y))]);
  for (const [s, face, words] of [[s0, 1, "11"], [s1, -1, "12"]] as const) {
    k.extrude(LINING, shape, 0.02, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, s - face * 0.01) });
    for (const x of [-0.62, 0.62]) {
      k.box("paint#bdb8a8", 0.5, 0.42, 0.012, x, F + 0.3, s + face * 0.004, { bevel: 0.003 });
      k.box(LINING, 0.42, 0.34, 0.012, x, F + 0.34, s + face * 0.008, { bevel: 0.003 });
      for (const cx of [-0.23, 0.23]) for (const cy of [0.02, 0.4]) k.cyl("steel", 0.007, 0.004, x + cx, F + 0.3 + cy, s + face * 0.012, { axis: "z", sides: 10 });
    }
    k.print(stencil(words, 0.22, 0.16), 0.22, 0.16, 0, F + 0.78, s + face * 0.002, { ry: face > 0 ? 0 : Math.PI });
  }
  // Stencils and scuffs.
  for (const side of [-1, 1])
    for (let i = 0; i + 1 < joints.length; i++) {
      const [a, b] = [joints[i]! + 0.03, joints[i + 1]! - 0.03];
      if (side > 0 && b > d.s0 && a < d.s1) continue;
      k.with(onWall(side, F + 0.79, (a + b) / 2), () => k.print(loadLine, b - a, 0.04, 0, 0, 0.006));
      if (i % 2) k.with(onWall(side, F + 0.72, (a + b) / 2), () => k.print(stencil("MAX LOADING HEIGHT", 0.42, 0.035), 0.42, 0.035, 0, 0, 0.006));
      if (i === 1 || i === 5) k.with(onWall(side, F + 0.47, (a + b) / 2), () => k.print(stencil(i === 1 ? "11" : "12", 0.2, 0.15), 0.2, 0.15, 0, 0, 0.006));
      const random = mulberry32(i * 7 + side + 3);
      for (let j = 0; j < 5; j++) k.with(onWall(side, F + 0.12 + random() * 0.55, a + random() * (b - a)), () => k.box(random() < 0.4 ? "paint#d8d4c6" : "paint#8f8b7f", 0.02 + random() * 0.12, 0.004 + random() * 0.01, 0.001, 0, 0, 0.003, { bevel: 0, rz: (random() - 0.5) * 0.7 }));
      if (i % 3 === 0) k.with(onWall(side, F + 0.38, a + 0.4), () => k.box("paint#dedbd0", 0.13, 0.1, 0.002, 0, 0, 0.004, { bevel: 0.0005 }));
    }
  doorway(k);
}

/** Cut edge of the door opening from lining to skin, sill with rollers, and the door swung up inside. */
function doorway(k: Kit) {
  const d = DOORS.holdFront;
  const frame = "paint#c2bf9d";
  const skinOf = (y: number) => halfWidthAt((d.s0 + d.s1) / 2, y) - 0.015;
  const jamb = new THREE.Shape([...WALL.map(([x, y]) => new THREE.Vector2(x, y)), ...[1.02, 0.8, 0.6, 0.4, 0.2, 0].map((v) => F + v).map((y) => new THREE.Vector2(skinOf(y), y))]);
  for (const s of [d.s0 - 0.012, d.s1 + 0.012]) k.extrude(frame, jamb, 0.024, { bevel: 0.002, matrix: new THREE.Matrix4().setPosition(0, 0, s) });
  k.box("steel#a5a8a6", 0.14, 0.03, d.s1 - d.s0, 0.88, F - 0.028, (d.s0 + d.s1) / 2, { bevel: 0.004 });
  for (let i = 0; i < 6; i++) {
    const s = d.s0 + 0.11 + i * 0.2;
    k.cyl("steel", 0.013, 0.08, 0.88, F + 0.004, s, { axis: "z", sides: 14 });
    for (const e of [-0.05, 0.05]) k.box("steel#8e9190", 0.03, 0.022, 0.01, 0.88, F, s + e, { bevel: 0.002 });
  }
  // The leaf, hinged at the top and folded in under the ceiling.
  const mid = (d.s0 + d.s1) / 2;
  k.at(1.08, C - 0.1, mid, 0, () => {
    k.box("gloss#dfe1e0", 0.86, 0.018, 1.18, 0, 0.045, 0, { bevel: 0.006 });
    k.box("paint#cfccb0", 0.82, 0.012, 1.14, 0, 0.032, 0, { bevel: 0.003 });
    for (const z of [-0.5, -0.17, 0.17, 0.5]) k.box("paint#c2bf9d", 0.8, 0.05, 0.03, 0, -0.012, z, { bevel: 0.004 });
    for (const x of [-0.36, 0.05, 0.36]) k.box("paint#c2bf9d", 0.03, 0.045, 1.1, x, -0.01, 0, { bevel: 0.004 });
    k.box("steel", 0.05, 0.03, 0.18, -0.28, -0.04, 0, { bevel: 0.006 });
    k.pipe("steel", [[-0.28, -0.04, -0.06], [-0.28, -0.075, -0.06], [-0.28, -0.075, 0.06], [-0.28, -0.04, 0.06]], 0.007, { bend: 0.015 });
  });
  for (const z of [-0.46, 0.46]) {
    k.pipe("steel#c5c8ca", [[1.42, C - 0.02, mid + z * 1.14], [0.86, C - 0.075, mid + z * 1.14]], 0.011, { sides: 12 });
    k.pipe("steel#5d6164", [[1.42, C - 0.02, mid + z * 1.14], [1.2, C - 0.047, mid + z * 1.14]], 0.018, { sides: 14 });
  }
  // Door net, unhooked and tied back at the forward jamb.
  for (let i = 0; i < 6; i++) {
    const s = d.s0 - 0.05 + i * 0.016;
    k.strap("fabric#26303f", [[1.44 - i * 0.012, C - 0.08, s], [1.36 - i * 0.02, F + 0.62, s + 0.03], [1.22 - i * 0.008, F + 0.4, s + 0.02], [1.05 - i * 0.024, F + 0.2, s + 0.05], [0.88 - i * 0.02, F + 0.06 + i * 0.012, s + 0.03]], 0.034, [i % 2 ? 0.6 : -1, 0.4, 0.7]);
  }
  k.print(plateKey(["CARGO DOOR", "KEEP SILL CLEAR"], 0.2, 0.05, "#d8cf9c"), 0.2, 0.05, 0.74, F + 0.0035, d.s1 + 0.09, { rx: -Math.PI / 2, ry: -Math.PI / 2 });
}

/** Bags stacked on their backs behind the net, three high. */
export function stowedBags(k: Kit) {
  const random = mulberry32(23);
  let n = 0;
  for (let s = HOLD.net + 0.34; s < HOLD.s1 - 0.2; s += 0.5)
    for (const side of [-1, 1]) {
      let y: number = F;
      for (let layer = 0; layer < 3; layer++) {
        const spec = { ...BAGS[(n * 5 + 2) % BAGS.length]!, seed: 700 + n };
        n++;
        const tall = spec.kind === "duffel" || spec.kind === "box" ? spec.size[1] : spec.size[2];
        if (y + tall > C - 0.06) break;
        const x = side * (0.4 + layer * 0.07) + (random() - 0.5) * 0.06;
        const at = y;
        k.at(x, at, s + (random() - 0.5) * 0.05, (random() - 0.5) * 0.16 + (random() < 0.4 ? Math.PI : 0), () => lyingBag(k, spec));
        y += tall + 0.012;
      }
    }
}
