import * as THREE from "three";

import { type Kit, roundRect, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { shellGeometry } from "./luggage";

const ORANGE = "gloss#e0340f";
const FLAT = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

/** Solid-state flight recorder after the AlliedSignal unit: tray 495 mm long, electronics box, crash-proof drum, underwater beacon at the front (+z). */
export function flightRecorder(k: Kit) {
  k.box(ORANGE, 0.124, 0.022, 0.495, 0, 0, 0, { bevel: 0.002 });
  k.box(ORANGE, 0.124, 0.138, 0.2, 0, 0.022, -0.145, { bevel: 0.002 });
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) k.cyl("chrome", 0.0035, 0.002, s * 0.052, 0.16, -0.23 + i * 0.042, { sides: 12 });
  k.cyl(ORANGE, 0.062, 0.168, 0, 0.09, 0.066, { axis: "z", sides: 48, bevel: 0.006 });
  for (const s of [-1, 1]) for (const z of [0.0, 0.13]) k.box(ORANGE, 0.018, 0.045, 0.02, s * 0.05, 0.022, z, { bevel: 0.002 });
  // Words round the drum, read from either side.
  const words = drawnKey("flight_recorder", { w: 0.13, h: 0.09, pxPerM: 4000, roughness: 0.4, draw: (c, w, h) => {
    c.fillStyle = "#efeee9";
    c.fillRect(0, 0, w, h);
    text(c, "FLIGHT RECORDER", w / 2, h * 0.34, h * 0.24, { align: "center", colour: "#101112", weight: 800, max: w * 0.92 });
    text(c, "DO NOT OPEN", w / 2, h * 0.7, h * 0.24, { align: "center", colour: "#101112", weight: 800, max: w * 0.92 });
  } });
  for (const s of [-1, 1]) {
    // Built round +x, its lines along the drum: u runs along z, v up the curve.
    const label = new THREE.PlaneGeometry(0.13, 1.4, 1, 24);
    const p = label.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const [along, a] = [p.getX(i), p.getY(i) + 0.45];
      p.setXYZ(i, s * Math.cos(a) * 0.0626, Math.sin(a) * 0.0626, -s * along);
    }
    label.computeVertexNormals();
    k.geo(words, label, new THREE.Matrix4().setPosition(0, 0.09, 0.066), true);
  }
  for (const s of [-1, 1]) k.box("plastic#141516", 0.016, 0.07, 0.05, s * 0.046, 0.022, 0.215, { bevel: 0.003 });
  k.cyl("steel", 0.0165, 0.1, 0, 0.058, 0.215, { axis: "x", sides: 28 });
}

/** Chain handcuffs lying shut, 23 cm end to end. */
export function handcuffs(k: Kit) {
  for (const s of [-1, 1])
    k.at(s * 0.062, 0.006, 0, s > 0 ? 0 : Math.PI, () => {
      const arc = (r: number, from: number, to: number, wide: number, high: number, mat: string) => {
        const pts: V3[] = Array.from({ length: 33 }, (_, i) => {
          const a = from + ((to - from) * i) / 32;
          return [Math.cos(a) * r, 0, Math.sin(a) * r * 0.86];
        });
        k.strap(mat, pts, high, [0, 1, 0], wide);
      };
      arc(0.033, 1.9, Math.PI * 2 - 1.9, 0.006, 0.009, "chrome");
      arc(0.0335, -2.0, 2.0, 0.005, 0.0055, "chrome");
      for (let i = 0; i < 16; i++) {
        const a = -0.7 + i * 0.09;
        k.box("steel", 0.0015, 0.005, 0.0015, Math.cos(a) * 0.0365, -0.0025, Math.sin(a) * 0.0365 * 0.86, { ry: -a, bevel: 0 });
      }
      k.box("chrome", 0.024, 0.011, 0.036, -0.036, -0.0055, 0, { bevel: 0.0035 });
      k.cyl("mat#0b0c0d", 0.0022, 0.0004, -0.036, 0.0055, 0.006, { sides: 14 });
      k.cyl("steel", 0.0035, 0.0125, 0.0325, -0.00625, 0.004, { sides: 16 });
    });
  const link = (x: number, turn: number) => k.geo("chrome", new THREE.TorusGeometry(0.0065, 0.0016, 10, 22).scale(1.35, 1, 1), new THREE.Matrix4().makeRotationX(turn).setPosition(x, 0.0065, 0));
  link(-0.0085, Math.PI / 2);
  link(0, 0.25);
  link(0.0085, Math.PI / 2);
}

/** Sealed evidence bag lying flat, 23 x 31 cm, something small inside. */
export function evidenceBag(k: Kit) {
  const head = drawnKey("evidence_bag", { w: 0.23, h: 0.15, pxPerM: 2400, roughness: 0.35, draw: (c, w, h) => {
    c.fillStyle = "#eceae4";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#b3221c";
    c.fillRect(0, 0, w, h * 0.2);
    text(c, "EVIDENCE", w / 2, h * 0.11, h * 0.15, { align: "center", weight: 800 });
    for (const [i, line] of ["Case no.", "Item", "Date / time", "Found by", "Sealed by"].entries()) {
      const y = h * (0.31 + i * 0.145);
      text(c, line, w * 0.05, y, h * 0.062, { colour: "#33383c", weight: 600 });
      c.fillStyle = "#8b8f92";
      c.fillRect(w * 0.3, y + h * 0.04, w * 0.64, h * 0.006);
      text(c, ["HXV-24-0517", "Coin-sized tracker", "24 May  06:40", "B. ORTEGA", "B. ORTEGA"][i]!, w * 0.32, y - h * 0.004, h * 0.075, { colour: "#1f3f7a", weight: 500, font: "'Segoe Script', 'Bradley Hand', cursive" });
    }
  } });
  k.geo("wrap", shellGeometry(0.23, 0.31, 0.012, 0.005, (x, y, face) => (face === 2 ? 0.004 * Math.sin(x * 40) * Math.sin(y * 30 + 1) : 0), [18, 22, 2]), FLAT.clone().setPosition(0, 0.007, 0));
  k.print(head, 0.225, 0.147, 0, 0.0145, -0.078, { rx: -Math.PI / 2 });
  k.box("paint#c6271d", 0.23, 0.0006, 0.018, 0, 0.0128, -0.145, { bevel: 0 });
  k.cyl("plastic#e8e8e6", 0.016, 0.007, 0.03, 0.002, 0.07, { sides: 32, bevel: 0.002 });
}

/** A mask's cup, bag and tube; y 0 is the panel it hangs from. */
function mask(k: Kit, drop: number) {
  const y = -drop;
  k.pipe("plastic#e9e7df", [[0, 0, 0], [0.012, y * 0.4, 0.008], [0, y + 0.03, 0]], 0.0028, { bend: 0.1, sides: 10 });
  k.lathe("plastic#eebc1a", [[0.004, 0.034], [0.02, 0.032], [0.027, 0.02], [0.034, 0], [0.041, -0.03], [0.0425, -0.034], [0.0405, -0.034], [0.032, -0.002], [0.024, 0.018], [0.018, 0.029], [0, 0.031]], 0, y, 0, { sides: 40 });
  for (let i = 0; i < 3; i++) k.cyl("plastic#d8d6cc", 0.004, 0.004, Math.cos(i * 2.1) * 0.014, y + 0.032, Math.sin(i * 2.1) * 0.014, { sides: 14 });
  k.pipe("fabric#eae7dc", [[-0.041, y - 0.03, 0], [-0.06, y - 0.075, 0.02], [0, y - 0.105, 0.045], [0.06, y - 0.075, 0.02], [0.041, y - 0.03, 0]], 0.0016, { bend: 0.03, sides: 8 });
  // The clear bag hangs beside the cup from the end of the tube.
  k.geo("wrap", shellGeometry(0.07, 0.15, 0.014, 0.006, (x, yy, face) => (face === 2 ? 0.004 * Math.sin(yy * 60 + x * 30) : 0), [10, 18, 2]), new THREE.Matrix4().makeRotationY(0.4).setPosition(0.012, y - 0.045, -0.052));
}

/** Drop-down oxygen masks hanging from their open flap; y 0 is the underside of the panel above the seats. */
export function oxygenMasks(k: Kit, count = 4) {
  k.box("plastic#d9d7cf", 0.36, 0.006, 0.12, 0, 0, 0, { bevel: 0.002 });
  k.box("mat#2a2c2d", 0.33, 0.002, 0.1, 0, -0.0012, 0, { bevel: 0 });
  k.box("plastic#d9d7cf", 0.34, 0.1, 0.005, 0, -0.1, 0.06, { rx: 0.18, bevel: 0.002 });
  for (let i = 0; i < count; i++) k.at((i - (count - 1) / 2) * 0.09, 0, (i % 2) * 0.03 - 0.015, i * 1.3, () => mask(k, 0.5 + ((i * 37) % 5) * 0.018));
}

/** Life vest in its sealed pouch as it lies under a seat, 20 x 28 cm. */
export function lifeVest(k: Kit) {
  k.geo("plastic#efb51a", shellGeometry(0.2, 0.28, 0.05, 0.02, (x, y, face) => (face === 2 ? 0.006 * Math.cos(x * 14) * Math.cos(y * 10) + 0.0025 * Math.sin(x * 70 + y * 22) : 0), [22, 26, 5]), FLAT.clone().setPosition(0, 0.027, 0));
  const label = drawnKey("life_vest", { w: 0.12, h: 0.13, pxPerM: 3200, roughness: 0.4, draw: (c, w, h) => {
    c.fillStyle = "#f1efe8";
    c.fillRect(0, 0, w, h);
    text(c, "LIFE VEST", w / 2, h * 0.14, h * 0.13, { align: "center", colour: "#15181a", weight: 800 });
    text(c, "ADULT / CHILD", w / 2, h * 0.27, h * 0.07, { align: "center", colour: "#15181a", weight: 600 });
    for (const [i, l] of ["Pull tab to open. Do not inflate", "inside the aircraft.", "Removal is an offence.", "Inspect by  08/27"].entries()) text(c, l, w * 0.07, h * (0.44 + i * 0.115), h * 0.062, { colour: "#33383c", weight: 500, max: w * 0.88 });
    c.fillStyle = "#c6271d";
    c.fillRect(0, h * 0.92, w, h * 0.08);
  } });
  k.print(label, 0.12, 0.13, -0.01, 0.0612, 0.02, { rx: -Math.PI / 2 });
  k.box("fabric#c6271d", 0.03, 0.0015, 0.05, 0.06, 0.052, -0.15, { bevel: 0.0005 });
}

/** The same vest out of its pouch and inflated, lying on its back, neck to -z. */
export function lifeVestInflated(k: Kit) {
  const outline = roundRect(0.4, 0.58, 0.12);
  const neck = new THREE.Path();
  neck.absellipse(0, 0.12, 0.075, 0.13, 0, Math.PI * 2, true);
  outline.holes.push(neck);
  const g = new THREE.ExtrudeGeometry(outline, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.045, bevelSize: 0.05, bevelOffset: -0.05, bevelSegments: 10, curveSegments: 40 });
  g.translate(0, 0, 0.045);
  k.geo("plastic#efb51a", g, FLAT);
  k.strap("fabric#15171a", [[-0.2, 0.05, 0.16], [-0.1, 0.122, 0.17], [0.1, 0.122, 0.17], [0.2, 0.05, 0.16]], 0.025);
  k.box("plastic#15171a", 0.05, 0.012, 0.035, 0.02, 0.121, 0.17, { bevel: 0.004 });
  k.pipe("rubber#1b1c1e", [[0.1, 0.12, -0.02], [0.1, 0.15, 0.03], [0.1, 0.14, 0.08]], 0.007, { bend: 0.02 });
  for (const s of [-1, 1]) k.box("fabric#c6271d", 0.018, 0.002, 0.05, s * 0.09, 0.118, 0.255, { bevel: 0.0005 });
}

/** Single-lane escape slide down from a door `sill` metres up; the door is at the origin's height line, the slide runs to +z. */
export function escapeSlide(k: Kit, sill = 2.69) {
  const [r, half] = [0.2, 0.66];
  const foot = sill / Math.tan((36 * Math.PI) / 180);
  const skin = "plastic#b9bcbd";
  const line = (x: number, up: number): V3[] => [[x, sill - 0.05 + up, -0.05], [x, sill - 0.12 + up, 0.45], [x, r + 0.22 + up, foot - 0.25], [x, r + up, foot + 0.55]];
  for (const s of [-1, 1]) {
    k.pipe(skin, line(s * half, 0), r, { bend: 0.5, sides: 28 });
    const [, , , end] = line(s * half, 0);
    k.geo(skin, new THREE.SphereGeometry(r, 28, 16), new THREE.Matrix4().makeScale(1, 1, 0.7).setPosition(...end!));
    // Hand rails along the top third.
    k.pipe(skin, [[s * half, sill + 0.24, 0.05], [s * half, sill + 0.18, 0.5], [s * half, sill * 0.62 + 0.3, 0.45 + (foot - 0.7) * 0.36]], 0.075, { bend: 0.3, sides: 20 });
    k.strap("fabric#c6271d", [[s * (half + r + 0.006), sill - 0.15, 0.4], [s * (half + r + 0.006), r + 0.25, foot - 0.3]], 0.025, [s, 0, 0]);
  }
  for (const [y, z] of [[sill - 0.14, 0.5], [r + 0.16, foot - 0.1], [r, foot + 0.55]] as const) k.cyl(skin, r * 0.8, half * 2, 0, y, z, { axis: "x", sides: 24 });
  const run = line(0, r * 0.45);
  k.strap("plastic#8e9294", run, half * 2 - 0.05, [0, 1, 0], 0.004);
  const steps = 7;
  for (let i = 0; i < steps; i++) {
    const t = 0.3 + i * 0.028;
    const [y, z] = [run[1]![1] + (run[2]![1] - run[1]![1]) * t, run[1]![2] + (run[2]![2] - run[1]![2]) * t];
    k.box("rubber#17181a", 0.62, 0.006, 0.045, 0, y + 0.004, z, { rx: (36 * Math.PI) / 180, bevel: 0.001 });
  }
  // The girt that holds it to the door sill.
  k.box("fabric#d8b21c", 1.0, 0.012, 0.5, 0, sill - 0.004, -0.22, { bevel: 0.004 });
}
