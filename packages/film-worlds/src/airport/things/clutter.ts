import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Kit, roundRect, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { pictogram, text } from "../signs";
import { shellGeometry } from "./luggage";

/** What people leave about where they work. Every thing stands on y = 0 at the origin, its front to +z. */

const FLAT = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
const flat = (y = 0) => FLAT.clone().setPosition(0, y, 0);

/** A4 notices printed in the office and taped up, a corner lifting. */
const NOTICES: Record<string, readonly [string, string, readonly string[]]> = {
  tray: ["#1f5f9f", "ONE ITEM PER TRAY", ["Laptops flat, nothing on top.", "Coats and belts in the next tray."]],
  fault: ["#b3221c", "DO NOT ADJUST", ["Belt speed set by engineering.", "Report faults on ext. 4417."]],
  hands: ["#c98a1a", "MIND YOUR HANDS", ["Moving belt. Keep hair, straps", "and sleeves clear of the rollers."]],
  shift: ["#3a4650", "SHIFT ROTA WK 51", ["A  04:30 - 12:30   lanes 2, 3", "B  12:15 - 20:15   lanes 2 - 5", "C  20:00 - 04:45   lane 4"]],
  lift: ["#2f7a4f", "LIFT WITH YOUR KNEES", ["Over 23 kg: two people.", "Over 32 kg: refuse the bag."]],
  face: ["#22344a", "SHOW YOUR FACE", ["Take off hats and sunglasses.", "Take your passport out of its cover."]],
  animals: ["#2f7a4f", "FOOD AND ANIMALS", ["Meat, plants, seeds and live animals", "must be shown to a customs officer."]],
  keys: ["#b3221c", "KEYS OUT, ENGINE OFF", ["Chock both sides.", "Horn at every doorway."]],
};
export function notice(k: Kit, name: keyof typeof NOTICES & string, x: number, y: number, z: number, opts: { ry?: number; tilt?: number; scale?: number } = {}) {
  const [colour, title, lines] = NOTICES[name]!;
  const [w, h] = [0.21 * (opts.scale ?? 1), 0.297 * (opts.scale ?? 1)];
  const key = drawnKey(`notice_${name}`, { w: 0.21, h: 0.297, pxPerM: 1500, roughness: 0.6, draw: (c, pw, ph) => {
    c.fillStyle = "#efeee8";
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = colour;
    c.fillRect(0, 0, pw, ph * 0.26);
    text(c, title, pw / 2, ph * 0.14, ph * 0.085, { align: "center", max: pw * 0.88 });
    for (const [i, l] of lines.entries()) text(c, l, pw * 0.08, ph * (0.4 + i * 0.09), ph * 0.045, { colour: "#23282c", weight: 500, max: pw * 0.84 });
    c.fillStyle = "rgba(90,80,60,0.12)";
    c.beginPath();
    c.arc(pw * 0.78, ph * 0.83, pw * 0.13, 0, 7);
    c.arc(pw * 0.78, ph * 0.83, pw * 0.115, 0, 7, true);
    c.fill();
  } });
  k.with(new THREE.Matrix4().makeRotationY(opts.ry ?? 0).multiply(new THREE.Matrix4().makeRotationZ(opts.tilt ?? 0.02)).setPosition(x, y, z), () => {
    k.print(key, w, h, 0, 0, 0.0015);
    for (const [sx, sy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) k.box("gloss#d9d3bd", 0.035, 0.014, 0.0006, sx * (w / 2 - 0.004), sy * (h / 2 - 0.004) - 0.007, 0.002, { rz: sx * sy * -0.75, bevel: 0 });
  });
}

/** Moulded stool people sit on to take their shoes off. */
export function stepStool(k: Kit, colour = "#2553a4") {
  const m = `plastic${colour}`;
  k.extrude(m, roundRect(0.4, 0.28, 0.05), 0.02, { bevel: 0.008, matrix: flat(0.2) });
  for (const s of [-1, 1]) {
    k.box(m, 0.03, 0.2, 0.24, s * 0.165, 0, 0, { rz: s * 0.12, bevel: 0.01 });
    k.box(m, 0.3, 0.05, 0.02, 0, 0.145, s * 0.11, { bevel: 0.006 });
  }
  for (let i = 0; i < 5; i++) k.box("rubber#23262a", 0.3, 0.003, 0.02, 0, 0.227, -0.08 + i * 0.04, { bevel: 0.001 });
}

/** Black ribbed mat for people who stand all day. */
export function standMat(k: Kit, w: number, d: number) {
  k.box("mat#26282a", w, 0.012, d, 0, 0, 0, { bevel: 0.005 });
  for (const s of [-1, 1]) k.box("rubber#c7a013", w, 0.0126, 0.05, 0, 0, s * (d / 2 - 0.03), { bevel: 0.004 });
}

export function gloveBox(k: Kit, colour = "#2f6ea3") {
  k.box("paint#e9ebea", 0.24, 0.07, 0.125, 0, 0, 0, { bevel: 0.002 });
  k.box(`paint${colour}`, 0.241, 0.03, 0.126, 0, 0.018, 0, { bevel: 0.002 });
  k.extrude("rubber#15171a", roundRect(0.12, 0.045, 0.02), 0.0006, { bevel: 0, matrix: flat(0.0701) });
  k.geo("fabric#4d86c4", shellGeometry(0.08, 0.05, 0.05, 0.018, (x, y) => 0.006 * Math.sin(x * 160 + y * 90), [8, 6, 6]), new THREE.Matrix4().makeRotationZ(0.3).setPosition(0.01, 0.086, 0));
}

export function sprayBottle(k: Kit, colour = "#3f8f5a") {
  k.lathe("plastic#e6ebea", [[0, 0], [0.036, 0], [0.038, 0.01], [0.038, 0.12], [0.016, 0.16], [0.014, 0.175]], 0, 0, 0, { sides: 24 });
  k.cyl(`plastic${colour}`, 0.0384, 0.07, 0, 0.03, 0, { sides: 24, bevel: 0 });
  k.box("plastic#23262a", 0.028, 0.035, 0.06, 0, 0.175, 0.008, { bevel: 0.006 });
  k.box("plastic#23262a", 0.012, 0.05, 0.012, 0, 0.13, 0.036, { rx: 0.35, bevel: 0.003 });
}

/** Paper cup with a lid; `spent` lies on its side. */
export function paperCup(k: Kit, spent = false) {
  k.with(spent ? new THREE.Matrix4().makeRotationZ(1.51).setPosition(0.06, 0.036, 0) : new THREE.Matrix4(), () => {
    k.lathe("paint#e7e2d6", [[0, 0.003], [0.028, 0.002], [0.029, 0], [0.041, 0.108], [0.043, 0.11]], 0, 0, 0, { sides: 32 });
    k.lathe("paint#7a5638", [[0.0332, 0.03], [0.0385, 0.078]], 0, 0, 0, { sides: 32 });
    k.lathe("plastic#1b1d1f", [[0.044, 0.108], [0.044, 0.116], [0.038, 0.12], [0.036, 0.114], [0, 0.114]], 0, 0, 0, { sides: 32 });
  });
}

export function clipboard(k: Kit, seed = 1) {
  k.box("wood#7d6242", 0.23, 0.004, 0.32, 0, 0, 0, { bevel: 0.0015 });
  k.box("paint#efeee7", 0.21, 0.003, 0.28, 0.002, 0.004, 0.012, { ry: 0.02, bevel: 0.0005 });
  const random = mulberry32(seed);
  for (let i = 0; i < 14; i++) k.box("paint#7c848a", 0.05 + random() * 0.12, 0.0002, 0.0016, -0.09 + 0.06, 0.0072, -0.09 + i * 0.016, { bevel: 0 });
  k.box("steel", 0.12, 0.012, 0.03, 0, 0.005, -0.145, { bevel: 0.004 });
  k.cyl("plastic#1f3f8f", 0.004, 0.14, 0.03, 0.0112, 0.05, { axis: "x", sides: 12 });
}

/** Hand-held radio lying on its back. */
export function radio(k: Kit) {
  k.box("plastic#17191b", 0.056, 0.034, 0.12, 0, 0, 0, { bevel: 0.006 });
  k.cyl("rubber#111213", 0.007, 0.13, -0.016, 0.017, -0.125, { axis: "z", sides: 14 });
  k.cyl("plastic#2b2e31", 0.008, 0.014, 0.012, 0.017, -0.066, { axis: "z", sides: 16 });
  k.box("glow0.6#cfe6b0", 0.034, 0.001, 0.02, 0, 0.034, -0.03, { bevel: 0 });
  for (let i = 0; i < 6; i++) k.box("rubber#0a0b0c", 0.036, 0.001, 0.003, 0, 0.034, 0.012 + i * 0.007, { bevel: 0 });
}

/** Closed laptop. */
export function laptop(k: Kit, colour = "#9da1a4") {
  k.box(`alu${colour}`, 0.32, 0.008, 0.22, 0, 0.001, 0, { bevel: 0.0025 });
  k.box(`alu${colour}`, 0.32, 0.007, 0.22, 0, 0.0095, 0, { bevel: 0.0025 });
}

/** A pair of shoes, toes to +z. */
export function shoes(k: Kit, colour = "#2b211b") {
  for (const s of [-1, 1])
    k.with(new THREE.Matrix4().makeRotationY(s * 0.12 + 0.05).setPosition(s * 0.055, 0, s * 0.012), () => {
      k.geo("rubber#1a1817", shellGeometry(0.095, 0.022, 0.29, 0.011, () => 0, [6, 2, 12]), new THREE.Matrix4().setPosition(0, 0.011, 0));
      const g = shellGeometry(0.088, 0.085, 0.27, 0.035, () => 0, [10, 8, 18]);
      const p = g.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const [y, z] = [p.getY(i), p.getZ(i)];
        const toe = THREE.MathUtils.smoothstep(z, -0.03, 0.12);
        const top = y > 0 ? 1 - 0.62 * toe : 1;
        const collar = y > 0.03 && z < -0.02 && Math.abs(p.getX(i)) < 0.03 ? -0.05 : 0;
        p.setY(i, y * top + collar + (y > 0 ? -0.0 : 0) - toe * 0.012);
      }
      g.computeVertexNormals();
      k.geo(`leather${colour}`, g, new THREE.Matrix4().setPosition(0, 0.06, -0.004));
      for (let i = 0; i < 4; i++) k.box("fabric#15120f", 0.036, 0.003, 0.005, 0, 0.083 - i * 0.009, 0.012 + i * 0.022, { bevel: 0.001 });
    });
}

/** Leather belt rolled up with its buckle outside. */
export function rolledBelt(k: Kit, colour = "#3a281b") {
  const turns: V3[] = Array.from({ length: 66 }, (_, i) => {
    const [a, r] = [i * 0.36, 0.014 + i * 0.00052];
    return [Math.cos(a) * r, 0.018, Math.sin(a) * r];
  });
  for (let i = 0; i + 8 < turns.length; i += 8) k.strap(`leather${colour}`, turns.slice(i, i + 9), 0.034, [0, 0, 1], 0.003);
  k.box("steel#b7a067", 0.05, 0.04, 0.004, 0.03, 0, 0.05, { ry: 0.5, bevel: 0.002 });
}

/** Clear zip bag of small bottles and tubes. */
export function liquidsBag(k: Kit) {
  for (const [x, z, r, l, c] of [[-0.05, -0.02, 0.014, 0.09, "#d8d2c0"], [-0.02, 0.03, 0.012, 0.1, "#3c78a8"], [0.03, -0.01, 0.016, 0.08, "#e7e4dc"], [0.055, 0.035, 0.011, 0.07, "#b04a6a"]] as const) {
    k.cyl(`plastic${c}`, r, l, x, r + 0.003, z, { axis: "z", sides: 20, bevel: 0.002 });
    k.cyl("plastic#f0f0ec", r * 0.6, 0.016, x, r + 0.003, z + l / 2 + 0.008, { axis: "z", sides: 16 });
  }
  k.geo("glass#e6eef2", shellGeometry(0.2, 0.045, 0.18, 0.02, (x, y) => 0.003 * Math.sin(x * 70 + y * 50), [10, 4, 10]), new THREE.Matrix4().setPosition(0, 0.024, 0));
  k.box("plastic#2f6ea3", 0.19, 0.004, 0.006, 0, 0.022, -0.094, { bevel: 0.001 });
}

/** A coat or jacket dropped in a heap. */
export function heapedCoat(k: Kit, colour = "#38424c", seed = 1, w = 0.42, d = 0.3) {
  const g = shellGeometry(w, 0.11, d, 0.045, () => 0, [26, 6, 20]);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    if (y < -0.03) continue;
    const fold = 1 - Math.abs(Math.sin(x * 21 + seed + 1.8 * Math.sin(z * 14 + seed * 2)));
    const edge = 1 - Math.max((x / (w / 2)) ** 4, (z / (d / 2)) ** 4);
    p.setXYZ(i, x + 0.01 * Math.sin(z * 25 + seed), y + 0.03 * fold ** 2 - 0.045 * (1 - edge) + 0.014 * Math.sin(z * 16 + x * 9 + seed), z + 0.012 * Math.sin(x * 23 + seed * 3));
  }
  g.computeVertexNormals();
  k.geo(`fabric${colour}`, g, new THREE.Matrix4().setPosition(0, 0.055, 0));
}

/** Waste bin with its bag folded over the rim. */
export function wasteBin(k: Kit, full = true) {
  k.lathe("plastic#4d5458", [[0, 0.01], [0.13, 0.01], [0.135, 0.02], [0.165, 0.55], [0.172, 0.56], [0.162, 0.56], [0.13, 0.05]], 0, 0, 0, { sides: 40 });
  const g = new THREE.CylinderGeometry(0.176, 0.171, 0.13, 60, 5, true);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const f = 1 + 0.02 * Math.sin(a * 19) * Math.sin(p.getY(i) * 30 + a * 3);
    p.setXYZ(i, p.getX(i) * f, p.getY(i) - 0.012 * Math.sin(a * 7) * (p.getY(i) < 0 ? 1 : 0), p.getZ(i) * f);
  }
  g.computeVertexNormals();
  k.geo("gloss#1c1e20", g, new THREE.Matrix4().setPosition(0, 0.505, 0));
  if (!full) return;
  for (const [i, [x, z, r]] of ([[-0.05, 0.03, 0.06], [0.06, -0.02, 0.055], [0, -0.08, 0.05], [0.03, 0.08, 0.045]] as const).entries()) {
    const ball = new THREE.IcosahedronGeometry(r, 3);
    const b = ball.getAttribute("position");
    for (let j = 0; j < b.count; j++) {
      const n = 1 + 0.16 * Math.sin(b.getX(j) * 130 + i) * Math.sin(b.getY(j) * 110) + 0.1 * Math.sin(b.getZ(j) * 170);
      b.setXYZ(j, b.getX(j) * n, b.getY(j) * n, b.getZ(j) * n);
    }
    ball.computeVertexNormals();
    k.geo(`paint${["#e2e1da", "#b9c6cf", "#d8cfb6", "#e8e8e4"][i]}`, ball, new THREE.Matrix4().setPosition(x, 0.52, z));
  }
  k.at(-0.02, 0.555, 0.02, 0.6, () => paperCup(k, true));
}

/** Post with a round base holding a small sign, as "Please wait here". */
export function signPost(k: Kit, words: readonly string[], colour = "#1d2730", y = 1.15) {
  k.lathe("plastic#1f2225", [[0, 0.03], [0.03, 0.03], [0.05, 0.022], [0.17, 0.014], [0.175, 0]], 0, 0, 0, { sides: 40 });
  k.cyl("alu#b4b8ba", 0.017, y, 0, 0.02, 0, { sides: 20 });
  k.box("plastic#1f2225", 0.42, 0.3, 0.016, 0, y - 0.05, 0.012, { bevel: 0.005 });
  k.print(drawnKey(`post_${words.join("_").replace(/\W+/g, "_")}`, { w: 0.4, h: 0.28, pxPerM: 900, draw: (c, w, h) => {
    c.fillStyle = colour;
    c.fillRect(0, 0, w, h);
    for (const [i, l] of words.entries()) text(c, l, w * 0.08, h * (0.5 + (i - (words.length - 1) / 2) * 0.25), h * 0.2, { max: w * 0.84 });
  } }), 0.4, 0.28, 0, y + 0.1, 0.0205);
}

/** Hand gel dispenser on its stand. */
export function gelStand(k: Kit) {
  k.box("steel#a9adaf", 0.3, 0.008, 0.3, 0, 0, 0, { bevel: 0.003 });
  k.box("alu#b4b8ba", 0.05, 1.35, 0.03, 0, 0.008, -0.05, { bevel: 0.004 });
  k.box("plastic#dcdedd", 0.11, 0.24, 0.09, 0, 0.98, 0.0, { bevel: 0.015 });
  k.box("glass#9fc4de", 0.06, 0.09, 0.004, 0, 1.05, 0.045, { bevel: 0.002 });
  k.box("steel", 0.13, 0.012, 0.11, 0, 0.84, 0.02, { bevel: 0.004 });
  k.print(drawnKey("gel", { w: 0.21, h: 0.2, pxPerM: 900, draw: (c, w, h) => {
    c.fillStyle = "#1f5f9f";
    c.fillRect(0, 0, w, h);
    pictogram.person!(c, w / 2, h * 0.38, h * 0.5, "#ffffff");
    text(c, "Clean hands", w / 2, h * 0.82, h * 0.15, { align: "center" });
  } }), 0.21, 0.2, 0, 1.36, -0.03);
}

/** What one passenger puts into one tray; `kind` picks the owner. Origin on the tray's floor, tray along z. */
export function trayLoad(k: Kit, kind: number) {
  if (kind === 0) {
    k.at(-0.02, 0, 0.1, 0.06, () => laptop(k));
    k.at(0.05, 0.018, 0.08, 1.3, () => laptop(k, "#3a3d41"));
    k.at(-0.04, 0, -0.17, 0.2, () => liquidsBag(k));
  } else if (kind === 1) {
    k.at(0, 0, 0.05, 1.5, () => heapedCoat(k, "#4a5660", 2, 0.44, 0.3));
    k.at(0.06, 0, -0.2, 0.7, () => rolledBelt(k));
    k.box("leather#2a1c14", 0.095, 0.018, 0.11, -0.08, 0, -0.2, { ry: 0.4, bevel: 0.005 });
  } else if (kind === 2) {
    k.at(0, 0, -0.1, 0.1, () => shoes(k));
    k.at(0.02, 0, 0.18, 0.5, () => rolledBelt(k, "#1b1a1a"));
    k.box("gloss#101214", 0.074, 0.009, 0.15, -0.08, 0, 0.16, { ry: 0.3, bevel: 0.003 });
  } else {
    k.at(0, 0, -0.08, 1.7, () => heapedCoat(k, "#7a3b34", 5, 0.4, 0.28));
    k.at(0.01, 0, 0.18, 0.1, () => shoes(k, "#d8d5cc"));
  }
}

/** Rubber wheel marks, scuffs and tracked-in dirt over an area of hard floor. */
export function wornFloor(k: Kit, x0: number, z0: number, x1: number, z1: number, seed: number, amount = 1) {
  const random = mulberry32(seed);
  const n = Math.round(((x1 - x0) * (z1 - z0) * amount) / 5);
  for (let i = 0; i < n; i++) {
    const [x, z] = [x0 + random() * (x1 - x0), z0 + random() * (z1 - z0)];
    const size = 0.6 + random() * 1.6;
    k.stain(random() < 0.55 ? "stain_scuff" : "stain_grime", size, size * (0.6 + random() * 0.8), x, z, 0.0022 + (i % 7) * 0.0001, random() * 6.28);
  }
}
