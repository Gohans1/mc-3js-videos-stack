import * as THREE from "three";

import type { Kit, Mat } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { wheel } from "./carts";

const EDGE = "alu#b9bdbf";
const BLUE = "laminate#22426a";

function latch(k: Kit, x: number, y: number, z: number, turn = 0) {
  k.with(new THREE.Matrix4().makeRotationZ(turn).setPosition(x, y, z), () => {
    k.box("gloss#8e1a1c", 0.02, 0.062, 0.009, 0, -0.05, 0.004, { bevel: 0.004 });
    k.cyl("steel", 0.012, 0.014, 0, 0, 0.004, { axis: "z", sides: 18 });
    k.box("rubber#2a2b2c", 0.016, 0.0022, 0.001, 0, -0.001, 0.0113, { bevel: 0 });
  });
}

const seal = () =>
  drawnKey("galley_tag", { w: 0.045, h: 0.1, pxPerM: 2600, draw: (c, w, h) => {
    c.fillStyle = "#eeece4";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#2b4a78";
    c.fillRect(w * 0.1, h * 0.06, w * 0.8, h * 0.1);
    for (let i = 0; i < 7; i++) {
      c.fillStyle = "#5c5f60";
      c.fillRect(w * 0.12, h * (0.26 + i * 0.09), w * (0.35 + ((i * 37) % 40) / 100), h * 0.022);
    }
  } });

function atlasBox(k: Kit, x: number, y: number, z: number, i: number) {
  k.box("rubber#141516", 0.285, 0.285, 0.02, x, y, z - 0.03, { bevel: 0 });
  k.box("alu#c1c2bd", 0.268, 0.27, 0.02, x, y + 0.004, z, { bevel: 0.004 });
  k.box("alu#b2b4b0", 0.09, 0.1, 0.003, x - 0.055, y + 0.145, z + 0.01, { bevel: 0.0012 });
  k.cyl("steel#9ba0a2", 0.036, 0.006, x + 0.08, y + 0.19, z + 0.011, { axis: "z", sides: 28 });
  k.box("steel", 0.05, 0.012, 0.012, x + 0.08, y + 0.184, z + 0.016, { bevel: 0.003, rz: i });
  k.pipe("steel", [[x - 0.045, y + 0.115, z + 0.008], [x - 0.045, y + 0.1, z + 0.02], [x + 0.03, y + 0.1, z + 0.02], [x + 0.03, y + 0.115, z + 0.008]], 0.004, { bend: 0.01, sides: 8 });
  for (const sx of [-0.12, 0.12]) for (let j = 0; j < 5; j++) k.cyl("steel#8d9193", 0.0032, 0.002, x + sx, y + 0.03 + j * 0.05, z + 0.0105, { axis: "z", sides: 8, bevel: 0 });
  if (i % 2 === 0) k.print(seal(), 0.045, 0.1, x - 0.008, y + 0.055, z + 0.0215, { rz: 0.06 * (i - 2) });
}

function oven(k: Kit, x: number, y: number, z: number, n: number) {
  k.box("rubber#1b1c1d", 0.31, 0.5, 0.02, x, y, z - 0.02, { bevel: 0 });
  k.box("laminate#d2cfc3", 0.285, 0.47, 0.03, x, y + 0.012, z, { bevel: 0.006 });
  k.box("alu#9b9fa0", 0.075, 0.05, 0.002, x - 0.03, y + 0.32, z + 0.0155, { bevel: 0.0006 });
  k.box("steel#8f9395", 0.062, 0.05, 0.004, x + 0.095, y + 0.2, z + 0.016, { bevel: 0.001 });
  k.box("steel", 0.032, 0.036, 0.008, x + 0.098, y + 0.207, z + 0.019, { bevel: 0.003 });
  k.cyl("plastic#e6e4dc", 0.01, 0.014, x - 0.01, y + 0.225, z + 0.02, { axis: "z", sides: 16 });
  k.print(plateKey(`OVEN No. ${n}`, 0.09, 0.016, "#b9bdbf", "#1c2024"), 0.09, 0.016, x, y + 0.512, z + 0.014);
}

export function trolleyFront(k: Kit, x: number, z: number, body = 0.4) {
  k.box("alu#b4b8b9", 0.3, 0.93, body, x, 0.07, z - body / 2, { bevel: 0.006 });
  k.box(BLUE, 0.25, 0.72, 0.006, x, 0.2, z + 0.001, { bevel: 0.002 });
  k.box("steel#a3a7a9", 0.12, 0.13, 0.008, x + 0.045, 0.62, z + 0.004, { bevel: 0.003 });
  k.box("rubber#2c2e30", 0.075, 0.022, 0.006, x + 0.045, 0.7, z + 0.007, { bevel: 0.004 });
  k.pipe("steel", [[x + 0.01, 0.65, z + 0.008], [x + 0.01, 0.65, z + 0.024], [x + 0.08, 0.64, z + 0.024]], 0.006, { bend: 0.01 });
  k.pipe("steel", [[x - 0.1, 0.965, z + 0.002], [x - 0.1, 0.965, z + 0.03], [x + 0.1, 0.965, z + 0.03], [x + 0.1, 0.965, z + 0.002]], 0.007, { bend: 0.012 });
  k.print(plateKey("NORTHWAY", 0.13, 0.026, "#22426a", "#e8a81c"), 0.13, 0.026, x, 0.86, z + 0.0045);
  k.box("steel#8d9193", 0.24, 0.05, 0.004, x, 0.1, z + 0.002, { bevel: 0.001 });
  for (const s of [-1, 1]) {
    k.at(x + s * 0.11, 0, z - 0.05, 0, () => wheel(k, 0.035, 0.024, 0, 0));
    k.box(s < 0 ? "paint#8e1a1c" : "paint#2f7a4f", 0.04, 0.01, 0.05, x + s * 0.05, 0.05, z + 0.012, { rx: 0.3, bevel: 0.003 });
  }
}

export function bottle(k: Kit, x: number, y: number, z: number, h = 0.3, liquid: Mat = "glass#cfe6f2", cap = "#2b6fb0") {
  const r = h * 0.14;
  k.lathe(liquid, [[r * 0.6, 0], [r, h * 0.03], [r, h * 0.3], [r * 0.93, h * 0.34], [r, h * 0.38], [r, h * 0.62], [r * 0.8, h * 0.74], [r * 0.42, h * 0.88], [r * 0.4, h * 0.94]], x, y, z, { sides: 24 });
  k.lathe(liquid, [[0, h * 0.02], [r * 0.93, h * 0.04], [r * 0.93, h * 0.55], [0, h * 0.55]], x, y, z, { sides: 20 });
  k.lathe("paint#e9eef2", [[r * 1.005, h * 0.4], [r * 1.005, h * 0.58]], x, y, z, { sides: 24 });
  k.cyl(`plastic${cap}`, r * 0.45, h * 0.06, x, y + h * 0.92, z, { sides: 18 });
}

export function cupStack(k: Kit, x: number, y: number, z: number, n = 8) {
  for (let i = 0; i < n; i++) k.lathe("paint#f0eee8", [[0.026, i * 0.009], [0.036, 0.085 + i * 0.009], [0.0385, 0.086 + i * 0.009], [0.0385, 0.089 + i * 0.009], [0.035, 0.088 + i * 0.009]], x, y, z, { sides: 24 });
}

function brewer(k: Kit, x: number) {
  k.box("steel#a4a8aa", 0.29, 0.5, 0.012, x, 1.09, -0.4, { bevel: 0 });
  k.box("laminate#c7c8c3", 0.014, 0.5, 0.6, x + 0.153, 1.09, -0.34, { bevel: 0 });
  k.box("laminate#c7c8c3", 0.32, 0.49, 0.6, x, 1.59, -0.34, { bevel: 0 });
  k.box("steel#b1b5b7", 0.285, 0.2, 0.34, x, 1.375, -0.21, { bevel: 0.006 });
  k.box("plastic#26282b", 0.24, 0.05, 0.006, x, 1.51, -0.038, { bevel: 0.002 });
  for (let i = 0; i < 4; i++) k.box(i === 1 ? "glow1.6#ffb03a" : i === 3 ? "glow1.2#58d078" : "plastic#d9d7cf", 0.03, 0.02, 0.004, x - 0.08 + i * 0.054, 1.525, -0.034, { bevel: 0.002 });
  k.print(plateKey("HOT WATER", 0.08, 0.014, "#b9bdbf", "#a02420"), 0.08, 0.014, x - 0.075, 1.47, -0.0385);
  k.cyl("chrome", 0.012, 0.05, x - 0.075, 1.425, -0.02, { axis: "z", sides: 18 });
  k.pipe("chrome", [[x - 0.075, 1.425, 0.002], [x - 0.075, 1.39, 0.004]], 0.008, { sides: 14 });
  k.box("gloss#a3221d", 0.016, 0.05, 0.012, x - 0.075, 1.432, 0.002, { rx: -0.35, bevel: 0.005 });
  k.box("plastic#26282b", 0.1, 0.045, 0.12, x + 0.055, 1.335, -0.12, { bevel: 0.01 });
  k.pipe("steel", [[x + 0.005, 1.4, -0.036], [x + 0.005, 1.4, -0.01], [x + 0.105, 1.4, -0.01], [x + 0.105, 1.4, -0.036]], 0.006, { bend: 0.015 });
  k.box("plastic#2b2d30", 0.13, 0.018, 0.16, x + 0.055, 1.092, -0.12, { bevel: 0.006 });
  k.lathe("steel#c3c7c8", [[0, 0], [0.054, 0.002], [0.057, 0.015], [0.055, 0.1], [0.042, 0.15], [0.043, 0.17], [0, 0.172]], x + 0.055, 1.11, -0.12, { sides: 36 });
  k.lathe("plastic#1d1f21", [[0.044, 0.168], [0.04, 0.186], [0, 0.19]], x + 0.055, 1.11, -0.12, { sides: 30 });
  k.pipe("plastic#1d1f21", [[x + 0.055, 1.265, -0.08], [x + 0.055, 1.265, -0.03], [x + 0.055, 1.15, -0.026], [x + 0.055, 1.15, -0.066]], 0.009, { bend: 0.02, sides: 12 });
  k.box("tread#8d9294", 0.11, 0.008, 0.13, x - 0.075, 1.09, -0.08, { bevel: 0.002 });
}

export function galleyWall(k: Kit, bays: number, gap = -1) {
  const w = bays * 0.32;
  const x = (i: number) => -w / 2 + 0.32 * (i + 0.5);
  for (let i = 0; i <= bays; i++) {
    k.box(EDGE, 0.028, 1.04, 0.62, -w / 2 + i * 0.32, 0, -0.32, { bevel: 0.004 });
    k.box(EDGE, 0.03, 0.98, 0.04, -w / 2 + i * 0.32, 1.09, -0.02, { bevel: 0.004 });
  }
  k.box("laminate#8f9496", w, 1.04, 0.02, 0, 0, -0.62, { bevel: 0 });
  const brews = bays > 2;
  const solid = brews ? w - 0.305 : w + 0.03;
  k.box("laminate#c7c8c3", solid, 0.99, 0.6, (solid - w - 0.03) / 2, 1.09, -0.34, { bevel: 0 });
  if (brews) brewer(k, x(bays - 1));
  k.box("steel#a9adaf", w + 0.05, 0.035, 0.68, 0, 1.04, -0.3, { bevel: 0.008 });
  k.box("steel#a9adaf", w + 0.05, 0.05, 0.014, 0, 1.025, 0.036, { bevel: 0.005 });
  k.box(EDGE, w + 0.03, 0.045, 0.03, 0, 1.585, -0.015, { bevel: 0.004 });
  k.box(EDGE, w + 0.03, 0.03, 0.03, 0, 1.9, -0.015, { bevel: 0.004 });
  k.box(BLUE, w + 0.03, 0.15, 0.03, 0, 1.93, -0.025, { bevel: 0.003 });
  for (let i = 0; i < bays; i++) {
    if (!brews || i < bays - 1) oven(k, x(i), 1.082, 0.002, i + 1);
    atlasBox(k, x(i), 1.622, 0.004, i);
    for (const s of [-0.05, 0.05]) latch(k, x(i) + s, 1.62, 0.006, s * 3);
    latch(k, x(i) + 0.07, 1.585, 0.006, 0.05);
    if (gap !== i) trolleyFront(k, x(i), -0.01);
    else k.box("mat#3b3f42", 0.29, 0.01, 0.6, x(i), 0, -0.3, { bevel: 0 });
    for (const s of [-0.055, 0.055]) latch(k, x(i) + s, 1.028, 0.044, gap === i ? s * 24 : s * 2);
    k.box("steel#9da1a3", 0.26, 0.075, 0.008, x(i), 1.975, -0.006, { bevel: 0.003 });
    k.cyl("plastic#2a2c2f", 0.019, 0.016, x(i) + 0.075, 2.012, 0.004, { axis: "z", sides: 22 });
    for (let j = 0; j < 3; j++) k.box(j === i % 3 ? "glow1.6#ffb03a" : "plastic#d9d7cf", 0.022, 0.014, 0.004, x(i) - 0.09 + j * 0.032, 2.005, 0, { bevel: 0.002 });
  }
  k.box("glow14#fff3e2", w * 0.8, 0.008, 0.035, 0, 1.572, 0.02, { bevel: 0 });
  bottle(k, -w / 2 + 0.1, 1.075, -0.005);
  bottle(k, -w / 2 + 0.22, 1.075, 0.0, 0.22, "gloss#c8641b", "#e8a81c");
  cupStack(k, 0.12, 1.075, 0);
  cupStack(k, 0.21, 1.075, -0.002, 5);
  k.print(drawnKey("galley_note", { w: 0.12, h: 0.05, pxPerM: 2200, draw: (c, pw, ph) => {
    c.fillStyle = "#f0eee6";
    c.fillRect(0, 0, pw, ph);
    text(c, "Latch doors closed during", pw * 0.06, ph * 0.3, ph * 0.2, { colour: "#a02420", weight: 500 });
    text(c, "taxi, take-off and landing", pw * 0.06, ph * 0.62, ph * 0.2, { colour: "#a02420", weight: 500 });
  } }), 0.12, 0.05, x(Math.min(1, bays - 1)), 1.64, 0.0162);
}

export function crewStation(k: Kit) {
  k.box("laminate#b7babb", 0.88, 0.98, 0.09, 0, 0.36, 0.045, { bevel: 0.012 });
  for (const s of [-0.22, 0.22]) {
    k.box("leather#3a4654", 0.4, 0.5, 0.06, s, 0.86, 0.11, { bevel: 0.02 });
    k.box("leather#3a4654", 0.4, 0.34, 0.07, s, 0.44, 0.13, { bevel: 0.022 });
    k.box("leather#3a4654", 0.36, 0.2, 0.06, s, 1.42, 0.08, { bevel: 0.022 });
    for (const d of [-0.07, 0.07]) k.strap("fabric#8f2a26", [[s + d, 1.36, 0.145], [s + d * 0.9, 1.05, 0.152], [s + d * 0.4, 0.82, 0.172]], 0.045, [0, 0, 1]);
    k.box("steel", 0.06, 0.055, 0.02, s, 0.78, 0.172, { bevel: 0.006 });
  }
  k.box("plastic#cfcfc8", 0.34, 0.24, 0.04, -0.2, 1.7, 0.02, { bevel: 0.008 });
  k.print(drawnKey("crew_panel", { w: 0.26, h: 0.16, lit: 0.8, pxPerM: 2200, draw: (c, w, h) => {
    c.fillStyle = "#13202c";
    c.fillRect(0, 0, w, h);
    text(c, "CABIN STATUS", w * 0.05, h * 0.1, h * 0.09);
    for (const [i, [a, b, colour]] of ([["Doors", "Armed", "#58c878"], ["Lights", "Bright", "#e8e8e0"], ["Water", "82 %", "#e8e8e0"], ["Waste", "31 %", "#e8e8e0"], ["Temp", "22 C", "#e8e8e0"]] as const).entries()) {
      text(c, a, w * 0.05, h * (0.28 + i * 0.145), h * 0.08, { weight: 400 });
      text(c, b, w * 0.95, h * (0.28 + i * 0.145), h * 0.08, { align: "right", colour });
    }
  } }), 0.26, 0.16, -0.2, 1.82, 0.0405);
  k.box("plastic#2b2e31", 0.075, 0.24, 0.05, 0.16, 1.68, 0.03, { bevel: 0.014 });
  k.box("plastic#1c1e20", 0.055, 0.2, 0.04, 0.16, 1.7, 0.065, { bevel: 0.016 });
  k.pipe("rubber#1c1e20", Array.from({ length: 60 }, (_, i) => [0.16 + Math.sin(i * 1.3) * 0.009, 1.69 - Math.sin((i / 59) * Math.PI) * 0.2, 0.06 + Math.cos(i * 1.3) * 0.009] as const), 0.0028, { bend: 0.004, sides: 5 });
}
