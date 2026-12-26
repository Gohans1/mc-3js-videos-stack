import * as THREE from "three";

import { type Kit, polygon, roundRect } from "../kit";
import { drawnKey, plateKey } from "../prints";

const RAIL = "paint#d8a512";

export function platform(k: Kit, w: number, d: number, y: number, gap: 1 | -1) {
  for (const x of [-w / 2 + 0.06, w / 2 - 0.06]) for (const z of [-d / 2 + 0.06, d / 2 - 0.06]) {
    k.box(RAIL, 0.08, y - 0.18, 0.08, x, 0.18, z, { bevel: 0.006 });
    k.cyl("rubber", 0.09, 0.05, x, 0.09, z, { axis: "x", sides: 20 });
  }
  for (const z of [-d / 2 + 0.06, d / 2 - 0.06]) {
    k.pipe(RAIL, [[-w / 2, 0.5, z], [w / 2, y - 0.2, z]], 0.025, { sides: 10 });
    k.pipe(RAIL, [[w / 2, 0.5, z], [-w / 2, y - 0.2, z]], 0.025, { sides: 10 });
  }
  k.box("tread#9a9ea0", w, 0.05, d, 0, y - 0.05, 0, { bevel: 0.006 });
  const post = (x: number, z: number) => k.cyl(RAIL, 0.02, 1.1, x, y, z, { sides: 12 });
  for (const h of [0.55, 1.1])
    k.pipe(RAIL, [[-w / 2, y + h, gap * (d / 2)], [-w / 2, y + h, -gap * (d / 2)], [w / 2, y + h, -gap * (d / 2)], [w / 2, y + h, gap * (d / 2)]], 0.019, { sides: 12, bend: 0.05 });
  k.box(RAIL, w, 0.12, 0.012, 0, y, -gap * (d / 2), { bevel: 0.002 });
  for (let x = -w / 2; x <= w / 2 + 0.01; x += w / Math.ceil(w / 1.6)) post(x, -gap * (d / 2));
  for (const x of [-w / 2, w / 2]) post(x, gap * (d / 2));
  for (let r = 0.3; r < y; r += 0.28) k.cyl("alu", 0.014, 0.5, -w / 2 - 0.12, r, 0, { axis: "z", sides: 10 });
  for (const z of [-0.25, 0.25]) k.pipe("alu", [[-w / 2 - 0.12, 0.05, z], [-w / 2 - 0.12, y + 0.9, z], [-w / 2 + 0.2, y + 0.9, z]], 0.02, { bend: 0.15, sides: 12 });
}

export function toolChest(k: Kit, colour = "#a81b1b", open = 3) {
  for (const x of [-0.32, 0.32]) for (const z of [-0.18, 0.18]) k.cyl("rubber", 0.06, 0.03, x, 0.06, z, { axis: "x", sides: 18 });
  k.box(`gloss${colour}`, 0.74, 0.86, 0.46, 0, 0.12, 0, { bevel: 0.008 });
  k.box("mat", 0.74, 0.02, 0.46, 0, 0.98, 0, { bevel: 0.004 });
  let y = 0.15;
  for (const [i, h] of [0.2, 0.15, 0.12, 0.09, 0.09, 0.075].entries()) {
    const out = i === open ? 0.26 : 0;
    k.box(`gloss${colour}`, 0.68, h - 0.008, 0.02, 0, y, 0.236 + out, { bevel: 0.003 });
    k.box("alu", 0.64, 0.016, 0.018, 0, y + h - 0.03, 0.25 + out, { bevel: 0.004 });
    if (out) {
      const mid = 0.23 + out / 2;
      k.box(`gloss${colour}`, 0.66, 0.012, out, 0, y, mid, { bevel: 0.002 });
      for (const s of [-1, 1]) k.box(`gloss${colour}`, 0.012, h - 0.02, out, s * 0.325, y, mid, { bevel: 0.002 });
      k.box("rubber#1c2b45", 0.63, 0.01, out - 0.03, 0, y + 0.012, mid, { bevel: 0.002 });
      for (let n = 0; n < 9; n++) {
        const [x, l] = [-0.27 + n * 0.066, 0.1 + n * 0.012];
        k.box("chrome", 0.009 + n * 0.0008, 0.005, l, x, y + 0.022, mid, { bevel: 0.0015 });
        for (const e of [-1, 1]) k.cyl("chrome", 0.009 + n * 0.0014, 0.006, x, y + 0.0215, mid + (e * l) / 2, { sides: 12, bevel: 0.001 });
      }
    }
    y += h;
  }
}

function spanner(k: Kit, l: number) {
  const r = l * 0.075;
  k.box("chrome", r * 0.95, l - r * 3.4, 0.006, 0, -l + r * 1.7, 0, { bevel: 0.002 });
  const ring = new THREE.Shape().absarc(0, -r, r, 0, Math.PI * 2, false);
  ring.holes.push(new THREE.Path().absarc(0, -r, r * 0.6, 0, Math.PI * 2, true));
  k.extrude("chrome", ring, 0.009, { bevel: 0.0015 });
  const jaw = [[-1.1, -0.2], [-0.95, -1.2], [-0.5, -1.7], [0.5, -1.7], [0.95, -1.2], [1.1, -0.2], [0.55, 0], [0.45, -0.95], [-0.45, -0.95], [-0.55, 0]] as const;
  k.with(new THREE.Matrix4().makeRotationZ(Math.PI - 0.26).setPosition(0, -l + r * 0.4, 0), () => k.extrude("chrome", polygon(jaw.map(([x, y]) => [x * r, y * r] as const)), 0.007, { bevel: 0.0015 }));
}

function screwdriver(k: Kit, l: number, colour: string) {
  k.lathe(`plastic${colour}`, [[0, 0], [0.013, 0.002], [0.0155, 0.02], [0.0125, 0.07], [0.0145, 0.1], [0.008, 0.112], [0, 0.112]].map(([r, h]) => [r!, h! - 0.112] as const), 0, 0, 0, { sides: 12 });
  k.cyl("chrome", 0.0032, l, 0, -0.112 - l, 0, { sides: 10 });
}

function pliers(k: Kit, colour: string) {
  for (const s of [-1, 1]) {
    k.pipe(`plastic${colour}`, [[s * 0.004, -0.075, 0], [s * 0.026, -0.11, 0], [s * 0.022, -0.2, 0]], 0.0075, { bend: 0.03, sides: 10 });
    k.extrude("steel#83888b", polygon([[0, 0], [s * 0.012, -0.012], [s * 0.018, -0.055], [s * 0.004, -0.085], [0, -0.06]]), 0.011, { bevel: 0.002 });
  }
  k.cyl("steel", 0.008, 0.015, 0, -0.056, 0, { axis: "z", sides: 14 });
}

function hammer(k: Kit) {
  k.box("wood#b58a55", 0.024, 0.3, 0.017, 0, -0.32, 0, { bevel: 0.006 });
  k.cyl("steel#6f7476", 0.0165, 0.06, 0.035, -0.02, 0, { axis: "x", sides: 20, bevel: 0.003 });
  k.box("steel#6f7476", 0.05, 0.034, 0.026, 0, -0.037, 0, { bevel: 0.004 });
  k.geo("steel#6f7476", new THREE.SphereGeometry(0.017, 16, 12), new THREE.Matrix4().setPosition(-0.036, -0.02, 0));
}

function ratchet(k: Kit, l: number) {
  k.cyl("chrome", 0.0095, l * 0.5, 0, -l * 0.62, 0, { sides: 14 });
  k.cyl("chrome#9ea3a5", 0.0135, l * 0.38, 0, -l, 0, { sides: 14, bevel: 0.003 });
  k.extrude("chrome", roundRect(0.036, 0.06, 0.017, 0, -0.04), 0.022, { bevel: 0.004 });
}

const pegs = () =>
  drawnKey("pegboard", { w: 0.6, h: 0.6, pxPerM: 700, roughness: 0.55, draw: (c, w, h) => {
    c.fillStyle = "#62717b";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#1d2428";
    for (let x = 0.5; x < 16; x++) for (let y = 0.5; y < 16; y++) {
      c.beginPath();
      c.arc((x * w) / 16, (y * h) / 16, w * 0.0085, 0, 7);
      c.fill();
    }
  } });

export function toolBoard(k: Kit, seed: number) {
  const [w, h] = [2.3, 1.2];
  k.box("paint#5c6a73", w, h, 0.03, 0, 0, -0.017, { bevel: 0.004 });
  for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) k.print(pegs(), w / 4 - 0.004, h / 2 - 0.004, -w / 2 + (i + 0.5) * (w / 4), (j + 0.5) * (h / 2), 0);
  const hang = (x: number, y: number, draw: () => void) => {
    k.cyl("steel", 0.003, 0.03, x, y, 0.012, { axis: "z", sides: 8 });
    k.at(x, y + 0.004, 0.016, 0, draw);
  };
  const flip = seed % 2 ? -1 : 1;
  for (let i = 0; i < 11; i++) if ((i * 7 + seed * 3) % 10) hang(flip * (-1.05 + i * 0.082), 1.08, () => spanner(k, 0.34 - i * 0.02));
  for (let i = 0; i < 8; i++) if ((i + seed) % 7) hang(flip * (0.02 + i * 0.062), 1.05, () => screwdriver(k, 0.2 - (i % 4) * 0.035, i < 4 ? "#a81b1b" : "#d8a512"));
  for (let i = 0; i < 4; i++) if ((i + seed) % 5) hang(flip * (0.6 + i * 0.12), 1.08, () => pliers(k, i % 2 ? "#1f4b8c" : "#a81b1b"));
  for (let i = 0; i < 3; i++) hang(flip * (-1 + i * 0.17), 0.52, () => hammer(k));
  for (let i = 0; i < 3; i++) hang(flip * (-0.44 + i * 0.1), 0.6, () => ratchet(k, 0.36 - i * 0.07));
  k.box("steel#8d9295", 0.62, 0.02, 0.05, flip * 0.12, 0.42, 0.022, { bevel: 0.002 });
  for (let i = 0; i < 12; i++) k.cyl("chrome", 0.0085 + i * 0.0011, 0.036, flip * (-0.15 + i * 0.05), 0.44, 0.024, { sides: 16, bevel: 0.002 });
  for (const [x, words] of [[-0.78, "SPANNERS"], [0.24, "DRIVERS"], [0.78, "PLIERS"]] as const) k.print(plateKey(words, 0.18, 0.03, "#e8a81c", "#15202b"), 0.18, 0.03, flip * x, 1.155, 0.001);
  k.print(plateKey("COUNT EVERY TOOL BACK IN", 0.5, 0.05, "#a81b1b", "#ffffff"), 0.5, 0.05, flip * 0.75, 0.34, 0.001);
}

export function vice(k: Kit) {
  const blue = "gloss#24508a";
  k.cyl(blue, 0.085, 0.03, 0, 0, 0, { sides: 32, bevel: 0.006 });
  k.cyl(blue, 0.055, 0.05, 0, 0.03, 0, { sides: 28 });
  k.extrude(blue, polygon([[-0.13, 0.075], [0.06, 0.07], [0.07, 0.17], [0.012, 0.18], [-0.02, 0.125], [-0.13, 0.12]]), 0.09, { bevel: 0.01, matrix: new THREE.Matrix4().makeRotationY(-Math.PI / 2) });
  k.extrude(blue, polygon([[0.11, 0.085], [0.19, 0.085], [0.18, 0.175], [0.11, 0.18]]), 0.09, { bevel: 0.01, matrix: new THREE.Matrix4().makeRotationY(-Math.PI / 2) });
  k.box("steel#8b9092", 0.055, 0.04, 0.24, 0, 0.08, 0.08, { bevel: 0.004 });
  for (const z of [0.068, 0.106]) k.box("steel#7b8083", 0.12, 0.035, 0.012, 0, 0.148, z, { bevel: 0.002 });
  k.cyl("steel", 0.014, 0.12, 0, 0.115, 0.245, { axis: "z", sides: 18 });
  k.cyl("steel", 0.006, 0.2, 0.02, 0.115, 0.29, { axis: "x", sides: 12 });
  for (const x of [-0.08, 0.12]) k.cyl("steel", 0.01, 0.014, x, 0.115, 0.29, { axis: "x", sides: 14 });
}

export function benchGrinder(k: Kit) {
  k.box("paint#3f484d", 0.2, 0.05, 0.16, 0, 0, 0, { bevel: 0.01 });
  k.cyl("paint#4f7d62", 0.078, 0.2, 0, 0.15, 0, { axis: "x", sides: 32, bevel: 0.01 });
  k.box("paint#3f484d", 0.09, 0.05, 0.1, 0, 0.045, 0, { bevel: 0.008 });
  for (const s of [-1, 1]) {
    k.cyl("concrete#8e8a86", 0.088, 0.024, s * 0.155, 0.15, 0, { axis: "x", sides: 40, bevel: 0.002 });
    k.cyl("paint#3f484d", 0.1, 0.034, s * 0.157, 0.15, -0.012, { axis: "x", sides: 40, bevel: 0.004 });
    k.cyl("steel", 0.018, 0.02, s * 0.186, 0.15, 0, { axis: "x", sides: 6 });
    k.box("steel#8b9092", 0.045, 0.006, 0.045, s * 0.155, 0.12, 0.115, { bevel: 0.001 });
    k.box("glass#dfe8e4", 0.07, 0.09, 0.004, s * 0.155, 0.23, 0.11, { rx: 0.7, bevel: 0.001 });
  }
}

export function brakeStack(k: Kit) {
  for (let i = 0; i < 6; i++) {
    const rotor = i % 2 === 0;
    const y = 0.02 + i * 0.027;
    const [r0, r1] = rotor ? [0.12, 0.205] : [0.1, 0.19];
    const mat = rotor ? "steel#6c665e" : "steel#8f8b84";
    k.lathe(mat, [[r0, 0], [r1, 0], [r1, 0.02], [r0, 0.02], [r0, 0]], 0, y, 0, { sides: 48 });
    for (let n = 0; n < 9; n++) {
      const a = (n / 9) * Math.PI * 2 + i * 0.02;
      const r = rotor ? r1 + 0.008 : r0 - 0.006;
      k.box(mat, 0.02, 0.02, 0.034, Math.sin(a) * r, y, Math.cos(a) * r, { ry: a, bevel: 0.002 });
    }
  }
  k.box("paint#e9e6da", 0.09, 0.002, 0.13, 0.13, 0.177, 0.06, { ry: 0.4, bevel: 0 });
}

export function pumpBody(k: Kit) {
  k.box("rubber#24272a", 0.44, 0.012, 0.32, 0, 0, 0, { bevel: 0.004 });
  k.cyl("alu#a9adae", 0.062, 0.17, -0.02, 0.078, 0, { axis: "x", sides: 32, bevel: 0.006 });
  k.cyl("steel#7f8587", 0.082, 0.018, 0.075, 0.09, 0, { axis: "x", sides: 32, bevel: 0.003 });
  k.cyl("steel", 0.014, 0.06, 0.115, 0.09, 0, { axis: "x", sides: 16 });
  for (let i = 0; i < 6; i++) k.cyl("steel#c2c5c6", 0.007, 0.012, 0.09, 0.09 + Math.sin(i * 1.047) * 0.066, Math.cos(i * 1.047) * 0.066, { axis: "x", sides: 6 });
  for (const x of [-0.06, 0.02]) {
    k.cyl("alu#b9bcbd", 0.02, 0.04, x, 0.135, 0, { sides: 6 });
    k.cyl("plastic#a81b1b", 0.017, 0.016, x, 0.175, 0, { sides: 18, bevel: 0.003 });
  }
  for (let i = 0; i < 5; i++) k.cyl("steel#c2c5c6", 0.008, 0.007, 0.16 + (i % 2) * 0.03, 0.012, -0.1 + i * 0.045, { sides: 6 });
  k.print(plateKey(["UNSERVICEABLE", "WO 41872"], 0.11, 0.06, "#a81b1b", "#ffffff"), 0.11, 0.06, -0.12, 0.0135, 0.11, { rx: -Math.PI / 2, rz: 0.2 });
}

export function partsBins(k: Kit, columns = 5, rows = 3) {
  const [w, h, d] = [0.16, 0.13, 0.2];
  k.box("paint#5c6a73", columns * w + 0.04, rows * h + 0.04, 0.012, 0, 0, -d / 2 - 0.008, { bevel: 0.002 });
  for (let c = 0; c < columns; c++) for (let r = 0; r < rows; r++) k.at(-(columns - 1) * w * 0.5 + c * w, 0.004 + r * h, 0, 0, () => {
    const colour = `plastic${(c + r) % 3 === 1 ? "#d8a512" : "#1f4b8c"}`;
    k.box(colour, w - 0.012, 0.004, d, 0, 0, 0, { bevel: 0.001 });
    for (const s of [-1, 1]) k.box(colour, 0.004, h - 0.02, d - 0.03, s * (w / 2 - 0.008), 0, -0.015, { bevel: 0.001 });
    k.box(colour, w - 0.012, h - 0.02, 0.004, 0, 0, -d / 2 + 0.002, { bevel: 0.001 });
    k.box(colour, w - 0.012, 0.05, 0.004, 0, 0, d / 2 - 0.002, { bevel: 0.001 });
    k.box("paint#efece2", 0.07, 0.024, 0.002, 0, 0.014, d / 2 + 0.001, { bevel: 0 });
    for (let n = 0; n < 9; n++) k.cyl(n % 2 ? "steel#a7abad" : "steel#8a7d63", 0.007 + (r % 2) * 0.004, 0.018, -0.045 + (n % 4) * 0.03, 0.004 + (n % 3) * 0.012, -0.02 + ((n * 5) % 7) * 0.014, { axis: n % 2 ? "x" : "z", sides: 6 });
  });
}
