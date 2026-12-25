import * as THREE from "three";

import { type Kit, roundRect } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { bag, BAGS } from "./luggage";

const BLUE = "paint#1d4a93";
const FLAT = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

export function bagWrapper(k: Kit) {
  k.box(BLUE, 0.78, 1.62, 0.86, -0.95, 0.34, 0, { bevel: 0.012 });
  k.box("steel#8b8f91", 0.1, 1.58, 0.8, -0.52, 0.36, 0, { bevel: 0.006 });
  k.box("plastic#17191b", 0.02, 0.22, 0.22, -0.465, 1.62, 0.18, { bevel: 0.004 });
  k.box("rubber#0d0e10", 0.02, 1.15, 0.13, -0.466, 0.48, -0.2, { bevel: 0.002 });
  k.cyl("wrap", 0.085, 0.5, -0.4, 0.62, -0.2, { sides: 28 });
  k.cyl("paint#c8b48a", 0.03, 0.56, -0.4, 0.59, -0.2, { sides: 18 });
  for (const y of [0.58, 1.15]) k.box("steel", 0.14, 0.012, 0.12, -0.43, y, -0.2, { bevel: 0.002 });
  for (const [y, colour] of [[1.36, "#2b6fb0"], [1.26, "#2f8a4f"], [1.02, "#c9a21c"]] as const) k.cyl(`plastic${colour}`, 0.014, 0.018, -0.462, y, 0.2, { axis: "x", sides: 18 });
  k.box("paint#d8a512", 0.012, 0.09, 0.09, -0.465, 0.9, 0.2, { bevel: 0.002 });
  k.cyl("plastic#b3181c", 0.024, 0.035, -0.445, 0.945, 0.2, { axis: "x", sides: 24, bevel: 0.006 });

  const table = roundRect(2.3, 0.86, 0.4);
  k.extrude(BLUE, table, 0.17, { bevel: 0.006, curveSegments: 24, matrix: FLAT.clone().setPosition(-0.2, 0.255, 0) });
  for (const [y, colour] of [[0.345, "rubber#7d1714"], [0.36, "rubber#c49a24"]] as const) k.extrude(colour, roundRect(2.32, 0.88, 0.41), 0.012, { bevel: 0.003, curveSegments: 24, matrix: FLAT.clone().setPosition(-0.2, y, 0) });
  k.extrude("alu#a4a8a9", roundRect(2.28, 0.84, 0.39), 0.012, { bevel: 0.002, curveSegments: 24, matrix: FLAT.clone().setPosition(-0.2, 0.372, 0) });
  k.lathe(BLUE, [[0.34, 0.378], [0.3, 0.47], [0, 0.47]], 0.53, 0, 0, { sides: 48 });
  k.cyl("mat", 0.27, 0.006, 0.53, 0.468, 0, { sides: 48 });
  for (const [x, z] of [[-1.05, 0.3], [-1.05, -0.3], [0.45, 0.28], [0.45, -0.28]] as const) {
    k.cyl("rubber#26282a", 0.055, 0.032, x, 0.055, z, { axis: "x", sides: 24 });
    k.box("steel", 0.05, 0.1, 0.05, x, 0.08, z, { bevel: 0.006 });
    k.cyl("steel", 0.045, 0.012, x, 0.165, z, { sides: 18 });
  }
  for (const [x, c] of [[-0.22, "#c6c8c8"], [-0.1, "#b9a06a"]] as const) k.cyl(`plastic${c}`, 0.045, 0.05, x, 0.378, 0.24, { sides: 24 });
  k.at(0.53, 0.475, 0, 0.5, () => {
    bag(k, { ...BAGS[1]!, seed: 611, tag: false });
    k.box("wrap", 0.56, 0.8, 0.37, 0, 0, 0, { bevel: 0.07 });
  });

  for (const x of [-1.12, -0.84]) k.cyl("steel", 0.022, 0.16, x, 1.95, 0, { sides: 14 });
  k.box(BLUE, 0.62, 0.74, 0.16, -0.98, 2.08, 0, { bevel: 0.01 });
  const sign = drawnKey("bag_wrap", { w: 0.56, h: 0.66, lit: 1.2, pxPerM: 700, draw: (c, w, h) => {
    c.fillStyle = "#f3f5f4";
    c.fillRect(0, 0, w, h);
    text(c, "BAG", w * 0.08, h * 0.17, h * 0.17, { colour: "#1b242c", weight: 700 });
    text(c, "WRAPPING", w * 0.08, h * 0.36, h * 0.13, { colour: "#1b242c", weight: 700, max: w * 0.84 });
    c.fillStyle = "#1d4a93";
    c.beginPath();
    c.arc(w * 0.62, h * 0.7, h * 0.2, 0, 7);
    c.fill();
    text(c, "15", w * 0.62, h * 0.7, h * 0.22, { align: "center", weight: 800 });
  } });
  for (const s of [1, -1]) k.print(sign, 0.56, 0.66, -0.98, 2.45, s * 0.0815, { ry: s > 0 ? 0 : Math.PI });
  k.print(plateKey(["PLEASE REMOVE", "LOOSE STRAPS"], 0.3, 0.14, "#f3f5f4", "#a01b1b"), 0.3, 0.14, -0.95, 1.5, 0.4305);
}

export function floorScale(k: Kit) {
  k.box("steel#8b8f91", 0.6, 0.1, 0.45, 0, 0.035, 0, { bevel: 0.006 });
  k.box("paint#2b4c8c", 0.57, 0.006, 0.42, 0, 0.134, 0, { bevel: 0.002 });
  for (const x of [-0.25, 0.25]) for (const z of [-0.18, 0.18]) k.cyl("rubber#17181a", 0.025, 0.036, x, 0, z, { sides: 16 });
  k.cyl("steel", 0.019, 0.82, -0.27, 0.03, -0.27, { sides: 18 });
  k.box("steel#8b8f91", 0.08, 0.03, 0.12, -0.27, 0.05, -0.24, { bevel: 0.003 });
  k.with(new THREE.Matrix4().makeRotationX(-0.5).setPosition(-0.27, 0.86, -0.27), () => {
    k.box("plastic#2b2e31", 0.24, 0.15, 0.07, 0, 0, 0, { bevel: 0.012 });
    k.print(drawnKey("scale_face", { w: 0.2, h: 0.11, lit: 0.6, pxPerM: 1800, draw: (c, w, h) => {
      c.fillStyle = "#3a3e42";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#0c1511";
      c.fillRect(w * 0.08, h * 0.1, w * 0.62, h * 0.36);
      text(c, "19.7", w * 0.67, h * 0.29, h * 0.32, { align: "right", colour: "#6dffad", weight: 700, font: "Consolas, monospace" });
      for (let i = 0; i < 10; i++) {
        c.fillStyle = i % 5 ? "#c9ccce" : "#4b8fd0";
        c.fillRect(w * (0.08 + (i % 5) * 0.17), h * (0.58 + Math.floor(i / 5) * 0.2), w * 0.13, h * 0.13);
      }
    } }), 0.2, 0.11, 0, 0.075, 0.0355);
  });
}
