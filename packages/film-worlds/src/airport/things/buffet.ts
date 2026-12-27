import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, Mat } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { glassOf, plate } from "./suites";

const heap = (k: Kit, mat: Mat, n: number, r: number, grain: number, y: number, seed: number, stretch: readonly [number, number, number] = [1, 1, 1]) => {
  const random = mulberry32(seed);
  for (let i = 0; i < n; i++) {
    const [a, d] = [random() * 6.28, Math.sqrt(random()) * r];
    const g = new THREE.SphereGeometry(grain * (0.8 + random() * 0.4), 10, 7).scale(...stretch);
    k.geo(mat, g, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(random() * 0.6, random() * 6, random() * 0.6)).setPosition(Math.cos(a) * d, y + (1 - (d / r) ** 2) * grain * 2.4, Math.sin(a) * d));
  }
};

const label = (k: Kit, words: string, x: number, z: number) => {
  k.print(drawnKey(`food_${words.replace(/[^a-z]/gi, "")}`, { w: 0.11, h: 0.05, pxPerM: 1800, roughness: 0.6, draw: (c, w, h) => {
    c.fillStyle = "#24282b";
    c.fillRect(0, 0, w, h);
    text(c, words, w / 2, h * 0.52, h * 0.36, { align: "center", colour: "#f2e9d6", font: "Georgia, serif", weight: 500, max: w * 0.9 });
  } }), 0.11, 0.05, x, 0.032, z, { rx: -0.35 });
  k.box("plastic#1a1c1e", 0.115, 0.006, 0.04, x, 0.003, z - 0.012, { bevel: 0.002 });
};

export function fruitBowl(k: Kit, seed = 1) {
  k.lathe("wood#8f673f", [[0.07, 0], [0.09, 0.01], [0.17, 0.09], [0.162, 0.09], [0.085, 0.018], [0, 0.014]], 0, 0, 0, { sides: 40 });
  const random = mulberry32(seed);
  for (let i = 0; i < 11; i++) {
    const [a, d, up] = [i * 2.4, i < 6 ? 0.088 : i < 10 ? 0.045 : 0, i < 6 ? 0.075 : i < 10 ? 0.125 : 0.165];
    const red = (["#a3211c", "#5f8f2c", "#d8861f", "#b83a22"] as const)[Math.floor(random() * 4)]!;
    k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(random(), random() * 6, random() * 0.7)).setPosition(Math.cos(a) * d, up, Math.sin(a) * d), () => {
      k.lathe(`gloss${red}`, [[0, 0.026], [0.012, 0.031], [0.03, 0.022], [0.037, 0], [0.03, -0.024], [0.014, -0.034], [0, -0.031]].map(([r, y]) => [r!, y!] as const).reverse(), 0, 0, 0, { sides: 22 });
      k.cyl("wood#4a3520", 0.0018, 0.018, 0, 0.026, 0, { sides: 6 });
    });
  }
}

/** Steel chafing dish with its lid rolled back or shut. */
export function chafingDish(k: Kit, food: "eggs" | "potatoes" | "beans" | "rice" | "shut", seed = 1) {
  k.box("steel", 0.5, 0.03, 0.36, 0, 0.13, 0, { bevel: 0.006 });
  k.box("steel", 0.46, 0.09, 0.32, 0, 0.05, 0, { bevel: 0.03 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.pipe("steel", [[sx * 0.24, 0, sz * 0.15], [sx * 0.23, 0.14, sz * 0.15]], 0.007, { sides: 10 });
  const open = food !== "shut";
  k.with(new THREE.Matrix4().makeRotationX(open ? -1.35 : 0).setPosition(0, 0.16, open ? -0.17 : 0), () => {
    const lid = new THREE.CylinderGeometry(0.17, 0.17, 0.47, 28, 1, false, -Math.PI / 2, Math.PI);
    k.geo("chrome", lid, new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(0, 0, open ? 0.17 : 0));
    k.box("plastic#1b1c1e", 0.12, 0.018, 0.02, 0, 0.16, open ? 0.2 : 0.06, { bevel: 0.006 });
  });
  if (!open) return;
  k.box("rubber#241c14", 0.44, 0.004, 0.3, 0, 0.155, 0, { bevel: 0 });
  const [mat, n, grain, stretch] = ({ eggs: ["gloss#e8c24f", 190, 0.02, [1.3, 0.6, 1]], potatoes: ["gloss#c98f3f", 120, 0.026, [1, 0.8, 1.2]], beans: ["gloss#9c3f1c", 330, 0.011, [1, 0.8, 1.5]], rice: ["paint#efe9da", 420, 0.0085, [0.6, 0.5, 1.7]] } as const)[food];
  for (const [i, x] of [-0.13, 0.02, 0.15].entries()) k.at(x, 0, 0, i, () => heap(k, mat, Math.round(n / 3), 0.125, grain, 0.158, seed + i, stretch as never));
  k.pipe("steel", [[0.12, 0.2, 0.05], [0.24, 0.25, 0.16], [0.3, 0.27, 0.22]], 0.006, { bend: 0.04, sides: 10 });
  k.geo("steel", new THREE.SphereGeometry(0.04, 18, 10, 0, 6.3, Math.PI / 2, Math.PI / 2).scale(1, 0.4, 1.3), new THREE.Matrix4().setPosition(0.1, 0.2, 0.04));
}

export function plateStack(k: Kit, n: number, r = 0.125) {
  for (let i = 0; i < n; i++) k.at(0, i * 0.0075, 0, 0, () => plate(k, 0, 0, r));
}

export function glassRow(k: Kit, columns: number, rows: number, kind: "wine" | "tumbler" | "cup" = "tumbler") {
  for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
    const [x, z] = [(i - (columns - 1) / 2) * 0.085, (j - (rows - 1) / 2) * 0.085];
    if (kind === "wine") glassOf(k, x, 0, z);
    else if (kind === "cup") k.lathe("gloss#f1efe9", [[0.022, 0], [0.034, 0.012], [0.041, 0.055], [0.038, 0.055], [0.03, 0.014], [0, 0.01]], x, 0, z, { sides: 24 });
    else k.lathe("glass#e6eff2", [[0, 0.004], [0.028, 0.004], [0.034, 0.1], [0.032, 0.1], [0.026, 0.012]], x, 0, z, { sides: 24 });
  }
}

/** Glass drinks dispenser with a tap. */
export function juiceJar(k: Kit, colour: string, words: string) {
  k.cyl("steel", 0.09, 0.14, 0, 0, 0, { sides: 36 });
  k.lathe("glass#eef4f5", [[0.085, 0], [0.105, 0.02], [0.105, 0.24], [0.07, 0.28], [0.066, 0.29]], 0, 0.14, 0, { sides: 40 });
  k.lathe(`gloss${colour}`, [[0, 0.02], [0.1, 0.022], [0.1, 0.19], [0, 0.19]], 0, 0.14, 0, { sides: 36 });
  k.lathe("steel", [[0.075, 0], [0.075, 0.02], [0.01, 0.03], [0.01, 0.05], [0, 0.05]], 0, 0.425, 0, { sides: 32 });
  k.cyl("chrome", 0.012, 0.07, 0, 0.19, 0.13, { axis: "z", sides: 14 });
  k.pipe("chrome", [[0, 0.19, 0.16], [0, 0.15, 0.162]], 0.008, { sides: 12 });
  k.box("plastic#1b1c1e", 0.012, 0.04, 0.01, 0, 0.2, 0.155, { bevel: 0.003 });
  label(k, words, 0.0, 0.2);
}

export function breadBoard(k: Kit, seed = 1) {
  const random = mulberry32(seed);
  k.box("wood#a47a4c", 0.56, 0.025, 0.32, 0, 0, 0, { bevel: 0.006 });
  for (let i = 0; i < 9; i++) {
    const g = new THREE.SphereGeometry(0.044, 24, 14).scale(1.15 + random() * 0.3, 0.7, 0.95);
    const p = g.getAttribute("position");
    for (let j = 0; j < p.count; j++) if (p.getY(j) > 0) p.setY(j, p.getY(j) - 0.007 * Math.exp(-((p.getZ(j) / 0.007) ** 2)));
    g.computeVertexNormals();
    k.geo(["paint#b9803f", "paint#a3672c", "paint#8a5426"][i % 3]!, g, new THREE.Matrix4().makeRotationY(random() * 3).setPosition(-0.2 + (i % 5) * 0.1, 0.055 + (i > 4 ? 0.045 : 0), i > 4 ? 0.02 : -0.06 + (i % 2) * 0.12));
  }
}

export function soupKettle(k: Kit) {
  k.lathe("plastic#1d1f21", [[0.13, 0], [0.165, 0.03], [0.17, 0.2], [0.15, 0.24], [0.16, 0.245]], 0, 0, 0, { sides: 44 });
  k.lathe("steel", [[0.165, 0.245], [0.16, 0.26], [0.03, 0.3], [0, 0.302]], 0, 0, 0, { sides: 44 });
  k.lathe("plastic#1d1f21", [[0.012, 0.3], [0.022, 0.325], [0, 0.33]], 0, 0, 0, { sides: 20 });
}

/** Bean-to-cup coffee machine, back at z 0. */
export function coffeeMachine(k: Kit) {
  k.box("plastic#1c1e20", 0.42, 0.62, 0.46, 0, 0.02, 0.24, { bevel: 0.015 });
  k.box("alu", 0.38, 0.035, 0.2, 0, 0.02, 0.5, { bevel: 0.006 });
  for (let i = 0; i < 9; i++) k.box("rubber#0e0f10", 0.34, 0.003, 0.008, 0, 0.0545, 0.43 + i * 0.017, { bevel: 0 });
  k.box("chrome", 0.12, 0.05, 0.1, 0, 0.3, 0.49, { bevel: 0.01 });
  for (const s of [-1, 1]) k.cyl("chrome", 0.007, 0.03, s * 0.025, 0.275, 0.51, { sides: 12 });
  k.print(drawnKey("coffee_menu", { w: 0.3, h: 0.2, lit: 1.2, pxPerM: 1600, draw: (c, w, h) => {
    c.fillStyle = "#15110d";
    c.fillRect(0, 0, w, h);
    for (const [i, name] of ["Espresso", "Americano", "Flat white", "Cappuccino", "Latte", "Hot water"].entries()) {
      const [x, y] = [w * (0.18 + (i % 3) * 0.32), h * (i < 3 ? 0.28 : 0.74)];
      c.fillStyle = "#e9ddc8";
      c.beginPath();
      c.arc(x, y, h * 0.11, 0, 7);
      c.fill();
      c.fillStyle = ["#2b1408", "#4a2814", "#a87a4e", "#b98a5c", "#c79c70", "#a9c8d6"][i]!;
      c.beginPath();
      c.arc(x, y, h * 0.085, 0, 7);
      c.fill();
      text(c, name, x, y + h * 0.17, h * 0.075, { align: "center", weight: 500, colour: "#efe4d0" });
    }
  } }), 0.3, 0.2, 0, 0.5, 0.4715);
  for (const s of [-1, 1]) k.lathe("glass#cfd6d6", [[0.075, 0], [0.09, 0.16], [0.09, 0.18]], s * 0.1, 0.64, 0.24, { sides: 28 });
  for (const s of [-1, 1]) k.lathe("gloss#2b170c", [[0.07, 0], [0.083, 0.11], [0, 0.125]], s * 0.1, 0.642, 0.24, { sides: 28 });
}

const LABELS = ["#7c2a22", "#c9a24a", "#22344c", "#e6e0cf", "#2c4a3c", "#1c1d1f"] as const;
/** A row of spirits, `n` bottles about 85 mm apart. */
export function spirits(k: Kit, n: number, seed = 1) {
  const random = mulberry32(seed);
  for (let i = 0; i < n; i++) {
    const tint = ["glass#c98a3a", "glass#e6eef0", "glassDark#2f4a2c", "glass#d9b46a", "glassDark#3a1d12"][Math.floor(random() * 5)]!;
    const [r, h] = [0.032 + random() * 0.01, 0.26 + random() * 0.07];
    const x = (i - (n - 1) / 2) * 0.092;
    k.lathe(tint, [[0, 0], [r, 0.004], [r, h * 0.58], [r * 0.9, h * 0.65], [0.014, h * 0.78], [0.013, h * 0.95], [0, h * 0.95]], x, 0, 0, { sides: 22 });
    k.lathe(`paint${LABELS[Math.floor(random() * LABELS.length)]}`, [[r + 0.0006, h * 0.14], [r + 0.0006, h * 0.46]], x, 0, 0, { sides: 22 });
    k.cyl(random() < 0.5 ? "steel#b99655" : "plastic#17181a", 0.0155, h * 0.11, x, h * 0.9, 0, { sides: 16 });
  }
}

export function wineCooler(k: Kit) {
  k.lathe("steel", [[0.08, 0], [0.105, 0.02], [0.12, 0.2], [0.125, 0.205], [0.112, 0.2], [0.098, 0.03], [0, 0.02]], 0, 0, 0, { sides: 40 });
  for (const [a, tilt] of [[0.3, 0.22], [2.5, 0.25], [4.4, 0.18]] as const) k.with(new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationZ(-tilt)).setPosition(Math.cos(a) * 0.035, 0.03, -Math.sin(a) * 0.035), () => {
    k.lathe("glassDark#24401f", [[0, 0], [0.036, 0.004], [0.037, 0.18], [0.016, 0.24], [0.014, 0.31], [0, 0.31]], 0, 0, 0, { sides: 22 });
    k.cyl("gloss#b99655", 0.0165, 0.07, 0, 0.245, 0, { sides: 16 });
  });
  heap(k, "glass#e9f3f6", 40, 0.09, 0.016, 0.175, 4, [1, 0.8, 1]);
}

