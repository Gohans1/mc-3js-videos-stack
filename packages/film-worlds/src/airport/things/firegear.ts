import * as THREE from "three";

import type { Kit } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { shellGeometry } from "./luggage";

const TAN = "fabric#8f7748";
const BAND = "gloss#cfd43a";
const SILVER = "paint#c9ccca";

const cloth = (k: Kit, mat: string, w: number, h: number, d: number, x: number, y: number, z: number, seed: number, hem = 0) => {
  const g = shellGeometry(w, h, d, Math.min(w, d) * 0.4, () => 0, [22, 26, 10]);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [px, py, pz] = [p.getX(i), p.getY(i), p.getZ(i)];
    const low = 0.5 - py / h;
    p.setXYZ(i, px * (1 + hem * low) + 0.008 * Math.sin(py * 23 + seed), py + 0.007 * Math.sin(px * 26 + seed * 2), pz * (1 - 0.25 * (1 - low)) + low * 0.018 * Math.sin(px * 34 + seed * 3 + py * 5));
  }
  g.computeVertexNormals();
  k.geo(mat, g, new THREE.Matrix4().setPosition(x, y, z));
};

/** Fire coat on a peg: origin at the peg, on a wall facing +z. */
export function turnoutCoat(k: Kit, name: string, seed = 1) {
  cloth(k, TAN, 0.54, 0.82, 0.17, 0, -0.5, 0.12, seed, 0.12);
  cloth(k, "fabric#24262a", 0.3, 0.13, 0.15, 0, -0.1, 0.1, seed + 4);
  for (const s of [-1, 1]) k.with(new THREE.Matrix4().makeRotationZ(s * 0.13).setPosition(s * 0.31, -0.46, 0.12), () => {
    cloth(k, TAN, 0.15, 0.66, 0.15, 0, 0, 0, seed + s);
    k.cyl(BAND, 0.079, 0.05, 0, -0.24, 0, { sides: 22, bevel: 0.004 });
    k.cyl("fabric#1c1d20", 0.068, 0.05, 0, -0.35, 0, { sides: 22, bevel: 0.01 });
  });
  for (const [y, w] of [[-0.82, 0.605], [-0.44, 0.572]] as const) {
    k.box(BAND, w, 0.05, 0.196, 0, y, 0.12, { bevel: 0.06 });
    k.box(SILVER, w + 0.003, 0.02, 0.199, 0, y + 0.015, 0.12, { bevel: 0.06 });
  }
  k.box("steel", 0.012, 0.6, 0.004, 0, -0.84, 0.212, { bevel: 0.001 });
  k.print(drawnKey(`coat_${name}`, { w: 0.3, h: 0.07, pxPerM: 900, roughness: 0.6, draw: (c, w, h) => {
    c.fillStyle = "#cfd43a";
    c.fillRect(0, 0, w, h);
    text(c, name, w / 2, h * 0.54, h * 0.78, { align: "center", colour: "#1b1c1e", weight: 800, max: w * 0.92 });
  } }), 0.3, 0.07, 0, -0.62, 0.222);
}

export function fireHelmet(k: Kit, colour = "#c9c33a") {
  k.lathe(`gloss${colour}`, [[0.17, 0], [0.165, 0.012], [0.142, 0.03], [0.138, 0.08], [0.118, 0.135], [0.07, 0.172], [0, 0.182]], 0, 0, 0, { sides: 40 });
  k.box(`gloss${colour}`, 0.035, 0.025, 0.24, 0, 0.165, -0.01, { bevel: 0.012 });
  k.sheet("glassDark", 0.25, 0.12, 0, 0.055, 0.165, { rx: -0.2 });
  k.box("rubber#17181a", 0.27, 0.02, 0.02, 0, 0.105, 0.14, { bevel: 0.008 });
  k.box("paint#8f1210", 0.07, 0.06, 0.01, 0, 0.1, 0.139, { bevel: 0.004, rx: -0.3 });
}

/** Boots standing ready with the trousers rolled down over them, toes to +z. */
export function readyBoots(k: Kit, seed = 1) {
  for (const s of [-1, 1]) k.at(s * 0.11, 0, 0, s * 0.08, () => {
    k.box("rubber#1d1e20", 0.11, 0.03, 0.31, 0, 0, 0.04, { bevel: 0.012 });
    k.box("rubber#2a2b2d", 0.105, 0.09, 0.29, 0, 0.025, 0.04, { bevel: 0.04 });
    k.cyl("rubber#2a2b2d", 0.057, 0.24, 0, 0.08, -0.045, { sides: 24, bevel: 0.01 });
    k.box("steel#b9a03c", 0.09, 0.035, 0.05, 0, 0.055, 0.165, { bevel: 0.016 });
    for (let i = 0; i < 4; i++) {
      const g = new THREE.TorusGeometry(0.074 + 0.009 * Math.sin(i * 2.1 + seed + s), 0.024, 12, 30);
      k.geo(TAN, g, new THREE.Matrix4().makeRotationX(Math.PI / 2 + 0.07 * Math.sin(i * 1.7 + seed)).setPosition(0.005 * Math.sin(i * 3 + seed), 0.25 + i * 0.034, -0.045));
    }
  });
  for (const s of [-1, 1]) k.strap("fabric#b3231d", [[s * 0.1, 0.38, 0.03], [s * 0.13, 0.36, 0.09], [s * 0.15, 0.22, 0.12], [s * 0.13, 0.13, 0.1]], 0.036);
}

export function hoseRoll(k: Kit, colour = "#c9c4b2") {
  for (let i = 0; i < 9; i++) k.geo(`fabric${colour}`, new THREE.TorusGeometry(0.05 + i * 0.019, 0.0095, 8, 44).scale(1, 1, 4.2), new THREE.Matrix4().setPosition(0, 0.225, 0));
  k.cyl("alu", 0.042, 0.1, 0.2, 0.36, 0, { axis: "z", sides: 24, bevel: 0.006 });
  k.cyl("alu#9da0a2", 0.05, 0.02, 0.2, 0.36, 0.035, { axis: "z", sides: 6, bevel: 0.004 });
}

/** Breathing set hung on its bracket, wall facing +z, origin at the bracket. */
export function breathingSet(k: Kit) {
  k.box("plastic#1a1b1d", 0.28, 0.6, 0.03, 0, -0.62, 0.05, { bevel: 0.02 });
  k.cyl("gloss#d9c92c", 0.082, 0.46, 0, -0.52, 0.15, { sides: 30, bevel: 0.05 });
  k.cyl("paint#e8e8e2", 0.0825, 0.1, 0, -0.3, 0.15, { sides: 30, bevel: 0 });
  k.cyl("steel", 0.03, 0.07, 0, -0.59, 0.15, { sides: 18 });
  for (const s of [-1, 1]) k.strap("fabric#26282b", [[s * 0.09, -0.04, 0.05], [s * 0.15, -0.14, 0.12], [s * 0.16, -0.38, 0.13], [s * 0.1, -0.58, 0.07]], 0.05);
  k.pipe("rubber#111214", [[0.05, -0.58, 0.16], [0.17, -0.5, 0.2], [0.15, -0.2, 0.22], [0.05, -0.24, 0.25]], 0.009, { bend: 0.05, sides: 10 });
  k.box("glassDark", 0.15, 0.13, 0.05, 0.02, -0.4, 0.27, { bevel: 0.024 });
  k.box("rubber#141517", 0.17, 0.05, 0.06, 0.02, -0.44, 0.265, { bevel: 0.02 });
}

export function foamDrum(k: Kit) {
  k.cyl("plastic#2458a6", 0.29, 0.86, 0, 0, 0, { sides: 40, bevel: 0.03 });
  for (const y of [0.28, 0.57]) k.cyl("plastic#2458a6", 0.302, 0.04, 0, y, 0, { sides: 40, bevel: 0.014 });
  for (const x of [-0.15, 0.15]) k.cyl("plastic#d9dad4", 0.035, 0.02, x, 0.86, 0, { sides: 20 });
  k.print(drawnKey("foam_label", { w: 0.3, h: 0.34, pxPerM: 1000, roughness: 0.6, draw: (c, w, h) => {
    c.fillStyle = "#eeece4";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#b3161a";
    c.fillRect(0, 0, w, h * 0.24);
    text(c, "FOAM 3%", w / 2, h * 0.125, h * 0.17, { align: "center", weight: 800 });
    for (const [i, l] of ["Fluorine free concentrate", "ICAO Level B   200 L", "Mix 3 parts to 97 water", "Keep above 4 °C"].entries()) text(c, l, w * 0.06, h * (0.36 + i * 0.15), h * 0.075, { colour: "#22262a", weight: 500 });
  } }), 0.3, 0.34, 0, 0.3, 0.3035);
}
