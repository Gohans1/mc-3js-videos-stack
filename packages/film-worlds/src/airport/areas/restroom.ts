import * as THREE from "three";

import { type AreaSpec, type BuildOptions, Stage } from "../area";
import { insideOut, type Kit, roundRect, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { pictogram, text } from "../signs";
import { downlight, skirting, sprinkler } from "../things/building";
import { paperCup, wasteBin, wornFloor } from "../things/clutter";
import { mirror } from "../things/mirror";
import { exitSign } from "../things/overhead";

export const RESTROOM = { width: 8.4, depth: 6, height: 2.8, cubicle: 1.02, wide: 1.62, stalls: 5, basins: 5 } as const;

export const RESTROOM_SPEC: AreaSpec = {
  name: "restroom",
  room: { min: [0, 0, 0], max: [RESTROOM.width, RESTROOM.height, RESTROOM.depth] },
  eye: [4.6, 1.6, 3.6],
  near: 0.03,
  spacing: 1.1,
  exposure: 1.9,
  outside: { day: { ambient: [0.05, 0.052, 0.055] } },
};

const { width: W, depth: D, height: H, cubicle: C, wide: WIDE, stalls: N } = RESTROOM;
const TILE = "gloss#e2e2de";
const PANEL = "wood#ad9474";
const S0 = 0.5;
const PITCH = C + 0.02;
const LAST = S0 + (N - 1) * PITCH;
const END = LAST + WIDE + 0.02;
const TOP = 0.86;
const LYING = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
const lying = (x: number, y: number, z: number) => LYING.clone().setPosition(x, y, z);
const oval = (rx: number, ry: number) => new THREE.Shape().absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, 0);
const ovalHole = (x: number, y: number, rx: number, ry: number) => new THREE.Path().absellipse(x, y, rx, ry, 0, Math.PI * 2, true, 0);
const ring = (rx: number, ry: number, width: number) => {
  const s = oval(rx, ry);
  s.holes.push(ovalHole(0, 0, rx - width, ry - width));
  return s;
};

export async function restroom(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}) {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  for (let i = 0; i < N - 1; i++) k.at(S0 + (i + 0.5) * PITCH, 0, 0, 0, () => toilet(k));
  k.at(LAST + 0.46, 0, 0, 0, () => toilet(k, 0.45));
  accessible(k);
  cubicles(stage);
  for (let i = 0; i < RESTROOM.basins; i++) k.at(W, 0, 1.15 + i * 0.86, -Math.PI / 2, () => basin(k));
  counter(k);
  for (const [x, z] of [[W - 0.34, 1.6], [W - 0.4, 2.46], [W - 0.3, 3.31], [W - 0.42, 4.2]] as const) for (let i = 0; i < 9; i++) k.lathe("glass#e8f2f4", [[0, 0.0016], [0.6 * (0.004 + (i % 4) * 0.003), 0.0012], [0.004 + (i % 4) * 0.003, 0]], x + Math.sin(i * 2.7 + z) * 0.13, TOP + 0.0152, z + Math.cos(i * 1.9 + x) * 0.11, { sides: 14 });
  k.at(W - 0.16, TOP + 0.015, 4.95, 0.3, () => paperCup(k));
  for (const [x, z, r] of [[W - 1.1, 2.2, 0.4], [W - 0.95, 3.7, 1.9], [3.1, 2.4, 2.6], [W - 2.7, D - 0.7, 0.9]] as const) k.with(new THREE.Matrix4().makeRotationY(r).setPosition(x, 0.004, z), () => k.geo("paint#efeee9", crumpled(), new THREE.Matrix4()));
  k.at(W - 3, 0, D - 0.28, Math.PI, () => wasteBin(k));
  stage.put(mirror(4.34, 1.14), [W - 0.0185, 1.695, 2.875], -Math.PI / 2, "Mirrors");
  stage.piece("Wet floor sign", wetFloor, [5.4, 0, 3.1], 0.5);
  return stage.finish(renderer, RESTROOM_SPEC, opts);
}

function crumpled() {
  const g = new THREE.IcosahedronGeometry(0.035, 2);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const s = 1 + 0.28 * Math.sin(x * 190 + 1) * Math.sin(y * 170) + 0.2 * Math.sin(z * 230 + 2);
    p.setXYZ(i, x * s * 1.3, (y + 0.03) * s * 0.6, z * s);
  }
  g.computeVertexNormals();
  return g;
}

function tiles(k: Kit, l: number, h: number) {
  k.box("wall#b9b7b0", l, h, 0.05, l / 2, 0, -0.032, { bevel: 0 });
  for (let r = 0; r * 0.3 < h - 0.01; r++) for (let x = r % 2 ? -0.3 : 0; x < l; x += 0.6) {
    const [a, b] = [Math.max(0, x), Math.min(l, x + 0.6)];
    const top = Math.min(h, (r + 1) * 0.3);
    if (b - a > 0.01) k.box(TILE, b - a - 0.003, top - r * 0.3 - 0.003, 0.008, (a + b) / 2, r * 0.3, -0.004, { bevel: 0.0012 });
  }
}

function shell(k: Kit) {
  k.box("rubber#7d7c77", W, 0.02, D, W / 2, -0.024, D / 2, { bevel: 0 });
  for (let x = 0; x < W - 0.01; x += 0.6) for (let z = 0; z < D - 0.01; z += 0.6) k.box("gloss#8d9094", 0.597, 0.006, 0.597, x + 0.3, -0.006, z + 0.3, { bevel: 0.0012 });
  tiles(k, W, H);
  k.at(0, 0, D, Math.PI / 2, () => tiles(k, D, H));
  k.at(W, 0, 0, -Math.PI / 2, () => {
    tiles(k, D, 1.05);
    k.box("wall#d0cfca", D, H - 1.05, 0.05, D / 2, 1.05, -0.025, { bevel: 0 });
  });
  k.at(W, 0, D, Math.PI, () => tiles(k, W - 1.7, H));
  for (const x of [1.7, 0.02]) k.box("steel", 0.05, H, 0.16, x, 0, D + 0.02, { bevel: 0.004 });
  k.box("wall#d0cfca", 1.72, 0.5, 0.1, 0.86, H - 0.44, D + 0.03, { bevel: 0.004 });
  exitSign(k, 0.86, H - 0.38, D - 0.045, { ry: Math.PI });
  k.floor("terrazzo#c4c0b8", -3, D, W, D + 3.4, 0);
  k.box("wall#d0cfca", W + 3, H, 0.1, W / 2 - 1.5, 0, D + 1.9, { bevel: 0 });
  for (const x of [-3, W]) k.box("wall#d0cfca", 0.1, H, 2, x, 0, D + 0.95, { bevel: 0 });
  k.box("wall#d0cfca", 3, H, 0.1, -1.5, 0, D - 0.05, { bevel: 0 });
  k.floor("paint#e0dfda", -3, D, W, D + 3.4, H - 0.1, true);
  for (const x of [-0.8, 0.9, 2.8]) downlight(k, x, H - 0.105, D + 1, 34);
  k.print(drawnKey("wc_sign", { w: 0.7, h: 0.9, pxPerM: 500, draw: (c, w, h) => {
    c.fillStyle = "#15293d";
    c.fillRect(0, 0, w, h);
    pictogram.person!(c, w / 2, h * 0.42, h * 0.62, "#ffffff");
    text(c, "Toilets", w / 2, h * 0.86, h * 0.13, { align: "center" });
  } }), 0.7, 0.9, 0.86, 1.7, D + 1.845, { ry: Math.PI });
  k.floor("paint#2b2d2f", 0, 0, W, D, H + 0.06, true);
  for (let x = 0; x < W - 0.01; x += 0.2) k.box("paint#e4e4df", 0.192, 0.02, D, x + 0.1, H, D / 2, { bevel: 0.004 });
  for (let i = 0; i * PITCH < W - 1; i++) for (const z of [0.75, 2.6, 4.5]) if (z > 1 || i < N) downlight(k, S0 + (i + 0.5) * PITCH, H - 0.002, z, 75);
  k.box("alu#c4c7c9", 0.12, 0.06, 4.6, W - 0.3, H - 0.06, 2.9, { bevel: 0.004 });
  k.box("glow14#fff2e0", 0.08, 0.006, 4.54, W - 0.3, H - 0.067, 2.9, { bevel: 0 });
  for (const x of [2.4, 6]) sprinkler(k, x, H, 3.6);
  k.cyl("steel#8d9190", 0.07, 0.004, 4.2, 0.001, 3.6, { sides: 28 });
  for (let i = 0; i < 5; i++) k.box("rubber#0f1011", 0.09, 0.001, 0.008, 4.2, 0.0052, 3.572 + i * 0.014, { bevel: 0 });
  skirting(k, "steel", 0.012, 0, 0.012, D, 0.08);
  wornFloor(k, 0.4, 1.7, W - 0.6, D - 0.2, 83, 0.8);
}

function accessible(k: Kit) {
  k.box("laminate#d9d7cf", END - LAST - 0.99, 1.25, 0.16, (LAST + 0.97 + END) / 2, 0, 0.08, { bevel: 0.006 });
  k.box("steel", END - LAST - 0.99, 0.02, 0.18, (LAST + 0.97 + END) / 2, 1.25, 0.09, { bevel: 0.004 });
  const rail = (points: V3[]) => k.pipe("steel", points, 0.017, { bend: 0.03, sides: 16 });
  rail([[LAST + 0.01, 0.86, 0.3], [LAST + 0.07, 0.86, 0.3], [LAST + 0.07, 0.86, 1.37], [LAST + 0.01, 0.86, 1.37]]);
  rail([[LAST + 0.16, 0.86, 0.17], [LAST + 0.16, 0.86, 0.23], [LAST + 1.07, 0.86, 0.23], [LAST + 1.07, 0.86, 0.17]]);
  for (const z of [0.3, 1.37]) k.cyl("steel", 0.038, 0.006, LAST + 0.016, 0.86, z, { axis: "x", sides: 24 });
  for (const x of [0.16, 1.07]) k.cyl("steel", 0.038, 0.006, LAST + x, 0.86, 0.183, { axis: "z", sides: 24 });
}

function toilet(k: Kit, left = C / 2) {
  const china = "gloss#e9e9e5";
  k.box("laminate#d9d7cf", C / 2 + left, 1.25, 0.16, (C / 2 - left) / 2, 0, 0.08, { bevel: 0.006 });
  k.box("steel", C / 2 + left, 0.02, 0.18, (C / 2 - left) / 2, 1.25, 0.09, { bevel: 0.004 });
  k.box("steel", 0.22, 0.15, 0.008, 0, 0.98, 0.164, { bevel: 0.003 });
  for (const [x, w] of [[-0.05, 0.09], [0.055, 0.07]] as const) k.box("chrome", w, 0.11, 0.008, x, 1, 0.169, { bevel: 0.006 });
  k.geo(china, new THREE.CylinderGeometry(0.18, 0.1, 0.3, 40, 1, true).scale(1, 1, 1.38), new THREE.Matrix4().setPosition(0, 0.255, 0.44));
  k.box(china, 0.3, 0.26, 0.2, 0, 0.14, 0.26, { bevel: 0.05 });
  k.extrude(china, ring(0.185, 0.25, 0.06), 0.03, { bevel: 0.008, matrix: lying(0, 0.42, 0.44), curveSegments: 32 });
  k.geo(china, insideOut(new THREE.SphereGeometry(1, 32, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(0.128, 0.2, 0.193)), new THREE.Matrix4().setPosition(0, 0.42, 0.44));
  k.extrude("glassDark#5d7a84", oval(0.05, 0.07), 0.003, { bevel: 0, matrix: lying(0, 0.25, 0.45) });
  k.extrude("plastic#e6e6e2", ring(0.185, 0.25, 0.055), 0.018, { bevel: 0.006, matrix: lying(0, 0.446, 0.442), curveSegments: 32 });
  k.with(new THREE.Matrix4().makeTranslation(0, 0.455, 0.2).multiply(new THREE.Matrix4().makeRotationX(-0.12)), () => k.extrude("plastic#e6e6e2", roundRect(0.36, 0.43, 0.16, 0, 0.22), 0.018, { bevel: 0.006 }));
  k.cyl("plastic#d9dad8", 0.14, 0.12, -left + 0.1, 0.78, 0.62, { axis: "x", sides: 36, bevel: 0.012 });
  k.box("paint#f3f2ee", 0.1, 0.09, 0.002, -left + 0.1, 0.6, 0.66, { bevel: 0 });
  k.cyl("steel", 0.05, 0.12, C / 2 - 0.12, 0.12, 0.26, { sides: 22 });
  k.cyl("steel", 0.008, 0.34, C / 2 - 0.12, 0.2, 0.26, { sides: 10 });
  k.lathe("steel", [[0.1, 0], [0.11, 0.02], [0.11, 0.26], [0.1, 0.29], [0, 0.3]], C / 2 - 0.16, 0, 0.62, { sides: 30 });
}

function cubicles(stage: Stage) {
  const k = stage.kit;
  const [d, foot, top] = [1.55, 0.15, 2.05];
  for (let i = 0; i <= N; i++) {
    const x = (i < N ? S0 + i * PITCH : END) - 0.01;
    k.box(PANEL, 0.02, top - foot, d - 0.02, x, foot, d / 2, { bevel: 0.002 });
    for (const z of [0.5, d - 0.1]) k.cyl("steel", 0.012, foot, x, 0, z, { sides: 14 });
    k.box(PANEL, 0.2, top - foot, 0.02, x, foot, d, { bevel: 0.002 });
    k.cyl("steel", 0.016, foot, x, 0, d, { sides: 14 });
  }
  k.box(PANEL, S0 - 0.11, top - foot, 0.02, (S0 - 0.11) / 2, foot, d, { bevel: 0.002 });
  k.box("alu", END + 0.1, 0.04, 0.04, (END + 0.1) / 2, top, d, { bevel: 0.004 });
  const jamb = END - LAST - 1.16;
  k.box(PANEL, jamb, top - foot, 0.02, END - 0.11 - jamb / 2, foot, d, { bevel: 0.002 });
  for (let i = 0; i < N; i++) {
    const wide = i === N - 1;
    const w = wide ? 0.95 : PITCH - 0.2;
    const open = [0, 1.1, 0, 0.35, 0][i]!;
    stage.piece(`Cubicle door ${i + 1}`, (p) => {
      p.box(PANEL, w - 0.01, top - foot - 0.02, 0.02, w / 2, foot + 0.01, 0, { bevel: 0.002 });
      for (const y of [0.35, 1.75]) p.cyl("steel", 0.011, 0.09, 0.004, y, 0.012, { sides: 12 });
      for (const s of [-1, 1]) p.cyl("steel", 0.026, 0.02, w - 0.07, 1.02, s * 0.018, { axis: "z", sides: 22 });
      p.box(open ? "paint#3f8f5a" : "paint#a81b1b", 0.03, 0.012, 0.002, w - 0.07, 1.055, 0.0115, { bevel: 0 });
      p.box("steel", 0.02, 0.03, 0.05, w / 2, 1.75, -0.034, { bevel: 0.006 });
      if (!wide) return;
      p.pipe("steel", [[w - 0.12, 0.9, 0.01], [w - 0.12, 0.9, 0.05], [w - 0.32, 0.9, 0.05], [w - 0.32, 0.9, 0.01]], 0.009, { bend: 0.02, sides: 12 });
      p.print(drawnKey("wc_accessible", { w: 0.2, h: 0.2, pxPerM: 1200, draw: (c, cw, ch) => {
        c.fillStyle = "#1d3a5c";
        c.fillRect(0, 0, cw, ch);
        pictogram.wheelchair!(c, cw / 2, ch / 2, ch * 0.8, "#ffffff");
      } }), 0.2, 0.2, w / 2, 1.5, 0.0115);
    }, [S0 + i * PITCH + 0.09, 0, d], open);
  }
  const x0 = END;
  k.box("laminate#d9d7cf", W - x0 - 0.06, 0.03, 0.62, (x0 + W) / 2, 0.86, 0.32, { bevel: 0.006 });
  k.box("leather#c9d8dc", 0.8, 0.06, 0.5, (x0 + W) / 2, 0.89, 0.32, { bevel: 0.025 });
}

function basin(k: Kit) {
  k.geo("gloss#e9e9e5", insideOut(new THREE.SphereGeometry(1, 36, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(0.21, 0.13, 0.155)), new THREE.Matrix4().setPosition(0, TOP - 0.006, 0.31));
  k.cyl("chrome", 0.022, 0.004, 0, TOP - 0.133, 0.31, { sides: 24 });
  k.extrude("gloss#e9e9e5", ring(0.222, 0.167, 0.016), 0.012, { bevel: 0.004, matrix: lying(0, TOP + 0.002, 0.31), curveSegments: 36 });
  k.pipe("chrome", [[0, TOP, 0.09], [0, TOP + 0.17, 0.09], [0, TOP + 0.17, 0.24], [0, TOP + 0.13, 0.255]], 0.013, { bend: 0.05, sides: 16 });
  k.cyl("chrome", 0.024, 0.012, 0, TOP, 0.09, { sides: 22 });
  k.pipe("chrome", [[0.2, TOP, 0.1], [0.2, TOP + 0.09, 0.1], [0.2, TOP + 0.09, 0.18]], 0.008, { bend: 0.03, sides: 12 });
}

function counter(k: Kit) {
  const [z0, z1] = [0.7, 5.05];
  const l = z1 - z0;
  k.at(W, 0, (z0 + z1) / 2, -Math.PI / 2, () => {
    const slab = new THREE.Shape([[-l / 2, -0.55], [l / 2, -0.55], [l / 2, 0], [-l / 2, 0]].map(([x, y]) => new THREE.Vector2(x, y)));
    for (let i = 0; i < RESTROOM.basins; i++) slab.holes.push(ovalHole(1.15 + i * 0.86 - (z0 + z1) / 2, -0.31, 0.215, 0.16));
    k.extrude("terrazzo#5f6264", slab, 0.03, { bevel: 0.003, matrix: lying(0, TOP - 0.015, 0), curveSegments: 32 });
    k.box("terrazzo#5f6264", l, 0.16, 0.025, 0, TOP - 0.17, 0.54, { bevel: 0.003 });
    k.box("laminate#4b555b", l - 0.1, 0.5, 0.02, 0, 0.16, 0.36, { rx: 0.12, bevel: 0.003 });
    k.box("chrome#e3e6e6", l, 1.15, 0.006, 0, 1.12, 0.01, { bevel: 0 });
    for (let i = 1; i < 4; i++) k.box("rubber#2b2d2f", 0.003, 1.15, 0.002, -l / 2 + (i * l) / 4, 1.12, 0.0185, { bevel: 0 });
    k.box("steel", l + 0.02, 0.02, 0.05, 0, 1.1, 0.025, { bevel: 0.003 });
  });
  for (const x of [W - 1.3, W - 2.1]) k.at(x, 0, D, Math.PI, () => {
    k.box("steel", 0.28, 0.32, 0.19, 0, 1.05, 0.1, { bevel: 0.05 });
    k.cyl("rubber#101112", 0.035, 0.03, 0, 1.03, 0.12, { sides: 20 });
    k.print(drawnKey("dryer", { w: 0.12, h: 0.05, pxPerM: 1400, draw: (c, w, h) => {
      c.fillStyle = "#b4b7ba";
      c.fillRect(0, 0, w, h);
      text(c, "HANDS UNDER", w / 2, h / 2, h * 0.34, { align: "center", colour: "#2b2f33", max: w * 0.9 });
    } }), 0.12, 0.05, 0, 1.2, 0.1955);
  });
}

export function wetFloor(k: Kit) {
  for (const s of [-1, 1]) k.with(new THREE.Matrix4().makeTranslation(0, 0, s * 0.13).multiply(new THREE.Matrix4().makeRotationX(-s * 0.21)), () => {
    k.extrude("plastic#e8b81c", roundRect(0.29, 0.62, 0.03, 0, 0.32), 0.008, { bevel: 0.002 });
    k.print(drawnKey("wet_floor", { w: 0.24, h: 0.44, pxPerM: 900, draw: (c, w, h) => {
      c.fillStyle = "#e8b81c";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#15181b";
      c.beginPath();
      c.moveTo(w / 2, h * 0.26);
      c.lineTo(w * 0.88, h * 0.72);
      c.lineTo(w * 0.12, h * 0.72);
      c.fill();
      text(c, "!", w / 2, h * 0.56, h * 0.3, { align: "center", colour: "#e8b81c", weight: 800 });
      text(c, "WET FLOOR", w / 2, h * 0.12, h * 0.11, { align: "center", colour: "#15181b", weight: 800, max: w * 0.9 });
      text(c, "CAUTION", w / 2, h * 0.88, h * 0.1, { align: "center", colour: "#15181b", weight: 800, max: w * 0.9 });
    } }), 0.24, 0.44, 0, 0.32, s * 0.0045, { ry: s > 0 ? 0 : Math.PI });
  });
}
