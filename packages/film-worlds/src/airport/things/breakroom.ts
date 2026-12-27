import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, Mat } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { bottle } from "./galley";
import { cushion } from "./seat";

const PLUMP = (v: THREE.Vector3, w: number, d: number, by: number) => {
  if (v.y > 0) v.y += by * Math.cos((v.x / w) * Math.PI) * Math.cos((v.z / d) * Math.PI);
};

/** A sofa (or, with one seat, an armchair) facing +z. `worn` 0..1 sinks the seats. */
export function sofa(k: Kit, seats: number, cloth: Mat, opts: { legs?: Mat; worn?: number; arm?: number; back?: number; seed?: number } = {}) {
  const { legs = "steel#3b3e41", worn = 0.4, arm = 0.16, back = 0.44, seed = 1 } = opts;
  const each = 0.62;
  const l = seats * each;
  const [seat, depth] = [0.43, 0.6];
  const soft = (w: number, h: number, d: number, x: number, y: number, z: number, rx: number, by: number, i: number) => {
    const g = cushion(w, h, d, 0.045, [16, 8, 16], (v) => {
      PLUMP(v, w * 1.15, d * 1.15, by);
      v.y += 0.004 * Math.sin(v.x * 23 + seed * 3 + i) * Math.sin(v.z * 19 + i * 2);
    });
    k.geo(cloth, g, new THREE.Matrix4().makeRotationX(rx).setPosition(x, y, z));
  };
  k.box(cloth, l + arm * 2, 0.2, depth + 0.16, 0, 0.12, 0.06, { bevel: 0.03 });
  for (const s of [-1, 1]) k.geo(cloth, cushion(arm, 0.46, depth + 0.2, 0.05, [8, 10, 14], () => {}), new THREE.Matrix4().setPosition(s * (l / 2 + arm / 2), 0.36, 0.05));
  k.geo(cloth, cushion(l + arm * 2, 0.62, 0.17, 0.06, [20, 12, 8], () => {}), new THREE.Matrix4().makeRotationX(-0.1).setPosition(0, 0.44, -0.3));
  for (let i = 0; i < seats; i++) {
    const x = (i - (seats - 1) / 2) * each;
    soft(each - 0.008, 0.16, depth - 0.02, x, seat - 0.075, 0.09, 0, 0.018 - worn * 0.034, i);
    k.geo(cloth, cushion(each - 0.012, back, 0.17, 0.06, [14, 12, 8], (v) => { if (v.z > 0) v.z += 0.03 * Math.cos((v.x / each) * Math.PI) * Math.cos((v.y / back) * Math.PI); }), new THREE.Matrix4().makeRotationX(-0.2).setPosition(x, seat + back / 2 - 0.01, -0.14));
  }
  for (const sx of [-1, 1]) for (const z of [-0.24, 0.34]) k.cyl(legs, 0.018, 0.12, sx * (l / 2 + 0.05), 0, z, { sides: 14 });
}

const SNACKS = ["#c0392b", "#e2b13c", "#3f7d43", "#27608f", "#d36b24", "#e9e4d8", "#5a2c1c", "#7b3f8c"] as const;

/** A lit snack or drinks machine, 0.92 m wide, front at +z, back at z 0. */
export function vendingMachine(k: Kit, kind: "snacks" | "drinks", seed = 1) {
  const random = mulberry32(seed);
  const [w, h, d] = [0.92, 1.83, 0.8];
  const body = kind === "snacks" ? "paint#23272b" : "paint#1d4b7c";
  k.box(body, w, h, d - 0.12, 0, 0.03, (d - 0.12) / 2, { bevel: 0.012 });
  k.box(body, 0.05, h, 0.12, -w / 2 + 0.025, 0.03, d - 0.06, { bevel: 0.01 });
  k.box(body, 0.26, h, 0.12, w / 2 - 0.13, 0.03, d - 0.06, { bevel: 0.01 });
  k.box(body, w, 0.42, 0.12, 0, 0.03, d - 0.06, { bevel: 0.01 });
  k.box(body, w, 0.13, 0.12, 0, h - 0.1, d - 0.06, { bevel: 0.01 });
  k.box("rubber#0c0d0e", 0.5, 0.14, 0.004, -0.1, 0.2, d + 0.001, { bevel: 0.001 });
  const inner = w - 0.33;
  const x0 = -w / 2 + 0.05;
  k.box("paint#e6e8e6", inner, h - 0.58, 0.004, x0 + inner / 2, 0.45, d - 0.115, { bevel: 0 });
  for (let r = 0; r < 5; r++) {
    const y = 0.48 + r * 0.245;
    k.box("alu", inner, 0.012, 0.1, x0 + inner / 2, y, d - 0.065, { bevel: 0.002 });
    k.box("glow14#f1f6ff", inner - 0.02, 0.006, 0.008, x0 + inner / 2, y + 0.226, d - 0.024, { bevel: 0 });
    const n = kind === "snacks" ? 6 : 7;
    for (let i = 0; i < n; i++) {
      if (random() < 0.1) continue;
      const x = x0 + ((i + 0.5) * inner) / n;
      const colour = SNACKS[Math.floor(random() * SNACKS.length)]!;
      if (kind === "drinks") bottle(k, x, y + 0.012, d - 0.06, 0.2, r < 2 ? "glass#cfe6f2" : `gloss${colour}`, colour);
      else {
        k.geo(`gloss${colour}`, cushion(0.078, 0.13 + random() * 0.035, 0.034, 0.012, [6, 8, 4], (v) => { v.z += 0.006 * Math.sin(v.y * 70 + i); }), new THREE.Matrix4().makeRotationX(-0.1).setPosition(x, y + 0.09, d - 0.055));
        k.box("paint#f4f1e6", 0.05, 0.032, 0.002, x, y + 0.075, d - 0.034, { rx: -0.1, bevel: 0 });
      }
      k.box("paint#f6f4ee", 0.03, 0.014, 0.002, x, y - 0.001, d - 0.0135, { bevel: 0 });
    }
  }
  k.box("glass#e6efec", inner, h - 0.6, 0.006, x0 + inner / 2, 0.46, d - 0.004, { bevel: 0 });
  k.box("gloss#0c0e10", 0.17, 0.1, 0.006, w / 2 - 0.13, 1.42, d + 0.002, { bevel: 0.002 });
  k.print(drawnKey("vend_price", { w: 0.14, h: 0.05, lit: 1.4, pxPerM: 1500, draw: (c, pw, ph) => { c.fillStyle = "#0c0e10"; c.fillRect(0, 0, pw, ph); text(c, "2.40", pw / 2, ph / 2, ph * 0.72, { align: "center", colour: "#59d6ff", font: "Courier New, monospace" }); } }), 0.14, 0.05, w / 2 - 0.13, 1.47, d + 0.0055);
  for (let i = 0; i < 12; i++) k.box("alu", 0.034, 0.026, 0.008, w / 2 - 0.175 + (i % 3) * 0.045, 1.33 - Math.floor(i / 3) * 0.036, d + 0.003, { bevel: 0.003 });
  k.box("plastic#17191b", 0.1, 0.14, 0.03, w / 2 - 0.13, 1.0, d + 0.012, { bevel: 0.008 });
  k.box("glow3#4ad06a", 0.03, 0.006, 0.002, w / 2 - 0.13, 1.115, d + 0.0275, { bevel: 0 });
  k.box("chrome", 0.012, 0.06, 0.012, w / 2 - 0.08, 0.86, d + 0.004, { bevel: 0.003 });
  k.print(drawnKey(`vend_${kind}`, { w: 0.86, h: 0.1, lit: 1.3, pxPerM: 900, draw: (c, pw, ph) => { c.fillStyle = kind === "snacks" ? "#b3331f" : "#1d4b7c"; c.fillRect(0, 0, pw, ph); text(c, kind === "snacks" ? "snack corner" : "cold drinks", pw / 2, ph * 0.52, ph * 0.66, { align: "center", weight: 700, font: "Georgia, serif" }); } }), 0.86, 0.1, 0, h - 0.035, d + 0.0025);
}

/** Cork board thick with paper, centre at the origin of the wall plane. */
export function pinBoard(k: Kit, w: number, h: number, seed: number) {
  const random = mulberry32(seed);
  const key = drawnKey(`pinboard_${seed}`, { w, h, pxPerM: 1100, roughness: 0.8, draw: (c, pw, ph) => {
    c.fillStyle = "#b08a5a";
    c.fillRect(0, 0, pw, ph);
    const px = pw / w;
    for (let i = 0; i < 5000; i++) {
      c.fillStyle = random() < 0.5 ? "rgba(70,45,20,0.25)" : "rgba(230,190,140,0.25)";
      c.fillRect(random() * pw, random() * ph, 2 + random() * 3, 2 + random() * 3);
    }
    const titles = ["WINTER ROTA", "FLU JABS FRI", "FOR SALE: BIKE", "FIRE WARDENS", "NEW STAND PLAN", "LOST: GLOVES", "5-A-SIDE THU", "TOOL CHECK", "CANTEEN MENU", "SAFETY BULLETIN 48", "CAR SHARE NORTH", "PENSION TALK"];
    for (let i = 0; i < Math.round(w * h * 17); i++) {
      const wide = random() < 0.25;
      const [a, b] = wide ? [0.297 * px, 0.21 * px] : random() < 0.3 ? [0.148 * px, 0.21 * px] : [0.21 * px, 0.297 * px];
      const [x, y] = [a * 0.45 + random() * Math.max(1, pw - a * 0.9), b * 0.45 + random() * Math.max(1, ph - b * 0.9)];
      c.save();
      c.translate(x, y);
      c.rotate((random() - 0.5) * 0.12);
      c.fillStyle = "rgba(30,18,8,0.35)";
      c.fillRect(-a / 2 + 3, -b / 2 + 5, a, b);
      c.fillStyle = ["#f4f2ea", "#f4f2ea", "#fbf4c8", "#e2ecf2", "#f6dcd2"][Math.floor(random() * 5)]!;
      c.fillRect(-a / 2, -b / 2, a, b);
      const head = ["#1f5f9f", "#b3221c", "#2f7a4f", "#22282c"][Math.floor(random() * 4)]!;
      text(c, titles[i % titles.length]!, 0, -b * 0.36, a * 0.1, { align: "center", weight: 800, colour: head, max: a * 0.86 });
      if (random() < 0.3) {
        c.fillStyle = head;
        c.globalAlpha = 0.5;
        c.fillRect(-a * 0.38, -b * 0.24, a * 0.76, b * 0.36);
        c.globalAlpha = 1;
      }
      c.fillStyle = "rgba(40,44,48,0.55)";
      for (let l = 0; l < 9; l++) c.fillRect(-a * 0.4, b * (0.16 + l * 0.032), a * (0.4 + random() * 0.4), Math.max(1.5, b * 0.009));
      c.fillStyle = ["#c0392b", "#2a6fb0", "#e2b13c"][i % 3]!;
      c.beginPath();
      c.arc(0, -b * 0.46, 0.0045 * px, 0, 7);
      c.fill();
      c.restore();
    }
  } });
  k.box("alu", w + 0.05, h + 0.05, 0.018, 0, -(h + 0.05) / 2, 0.009, { bevel: 0.004 });
  k.print(key, w, h, 0, 0, 0.0195);
}

/** Bottled water cooler, back at z 0. */
export function waterCooler(k: Kit) {
  k.box("plastic#e4e5e2", 0.31, 0.95, 0.32, 0, 0, 0.17, { bevel: 0.02 });
  k.box("plastic#3a3f44", 0.24, 0.2, 0.012, 0, 0.62, 0.332, { bevel: 0.004 });
  k.box("plastic#c9cbc8", 0.22, 0.02, 0.09, 0, 0.6, 0.35, { bevel: 0.006 });
  for (const [x, c] of [[-0.05, "#2a6fb0"], [0.05, "#c0392b"]] as const) k.box(`plastic${c}`, 0.03, 0.03, 0.045, x, 0.76, 0.35, { bevel: 0.006 });
  k.lathe("glass#a9d3ea", [[0.05, 0], [0.06, 0.05], [0.13, 0.1], [0.135, 0.13], [0.128, 0.2], [0.135, 0.27], [0.135, 0.36], [0.11, 0.4], [0, 0.4]], 0, 0.95, 0.17, { sides: 36 });
  k.cyl("plastic#d9dad6", 0.036, 0.3, 0.19, 0.55, 0.2, { sides: 20 });
}
