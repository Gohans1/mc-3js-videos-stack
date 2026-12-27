import { buildImpostorForest, type ImpostorSubject } from "film-stage/forest";
import { createProceduralTree } from "film-stage/grass";
import { addMaterialHook } from "film-stage/material-hooks";
import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Stage } from "../area";
import type { Kit } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";

// ---------------------------------------------------------------------------
// Prints drawn for the JSA only. Registered at import time so materials.ts can
// find them before the area builds.
// ---------------------------------------------------------------------------

drawnKey("jsa_hut_sign", {
  w: 2.0,
  h: 0.44,
  pxPerM: 900,
  roughness: 0.45,
  draw(c, w, h) {
    c.fillStyle = "#1c4f8c";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#f2f4f4";
    c.lineWidth = w * 0.012;
    c.strokeRect(w * 0.012, h * 0.08, w * 0.976, h * 0.84);
    text(c, "판문점", w * 0.5, h * 0.36, h * 0.4, { align: "center", colour: "#ffffff", weight: 800 });
    text(c, "PANMUNJOM", w * 0.5, h * 0.74, h * 0.2, { align: "center", colour: "#dfe8f2", weight: 700 });
  },
});

drawnKey("jsa_freedom", {
  w: 5.0,
  h: 0.95,
  pxPerM: 700,
  roughness: 0.4,
  draw(c, w, h) {
    c.fillStyle = "#1b2a3a";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#c9b27a";
    c.lineWidth = w * 0.006;
    c.strokeRect(w * 0.012, h * 0.07, w * 0.976, h * 0.86);
    text(c, "자유의 집", w * 0.5, h * 0.36, h * 0.42, { align: "center", colour: "#f6f3ea", weight: 800 });
    text(c, "FREEDOM HOUSE", w * 0.5, h * 0.74, h * 0.19, { align: "center", colour: "#d9c99c", weight: 700 });
  },
});

drawnKey("jsa_panmungak", {
  w: 3.6,
  h: 0.9,
  pxPerM: 800,
  roughness: 0.45,
  draw(c, w, h) {
    c.fillStyle = "#262b2f";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#d8d6ce";
    c.lineWidth = w * 0.008;
    c.strokeRect(w * 0.012, h * 0.07, w * 0.976, h * 0.86);
    text(c, "판문각", w * 0.5, h * 0.36, h * 0.42, { align: "center", colour: "#f4f2ea", weight: 800 });
    text(c, "PANMUNGAK", w * 0.5, h * 0.74, h * 0.19, { align: "center", colour: "#cfd2d0", weight: 700 });
  },
});

drawnKey("jsa_slogan", {
  w: 7.6,
  h: 2.6,
  pxPerM: 420,
  roughness: 0.55,
  draw(c, w, h) {
    c.fillStyle = "#a81b18";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#f0e2c0";
    c.lineWidth = w * 0.004;
    c.strokeRect(w * 0.012, h * 0.04, w * 0.976, h * 0.92);
    text(c, "위대한 김일성동지와 김정일동지의", w * 0.5, h * 0.3, h * 0.2, { align: "center", colour: "#fbf3dc", weight: 800, max: w * 0.94 });
    text(c, "태양은 영원히 빛날 것입니다", w * 0.5, h * 0.7, h * 0.2, { align: "center", colour: "#fbf3dc", weight: 800, max: w * 0.94 });
  },
});

drawnKey("jsa_clock", {
  w: 1.7,
  h: 1.7,
  pxPerM: 900,
  roughness: 0.35,
  alpha: true,
  draw(c, w, h) {
    c.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const r = w * 0.46;
    c.fillStyle = "#f1efe6";
    c.beginPath();
    c.arc(cx, cy, r, 0, 7);
    c.fill();
    c.strokeStyle = "#1b1e20";
    c.lineWidth = w * 0.035;
    c.stroke();
    c.strokeStyle = "#1b1e20";
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      const long = i % 3 === 0;
      c.lineWidth = long ? w * 0.03 : w * 0.016;
      c.beginPath();
      c.moveTo(cx + Math.sin(a) * r * (long ? 0.72 : 0.8), cy - Math.cos(a) * r * (long ? 0.72 : 0.8));
      c.lineTo(cx + Math.sin(a) * r * 0.9, cy - Math.cos(a) * r * 0.9);
      c.stroke();
    }
    const hand = (angle: number, len: number, width: number) => {
      c.strokeStyle = "#16181a";
      c.lineWidth = width;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(cx + Math.sin(angle) * len, cy - Math.cos(angle) * len);
      c.stroke();
    };
    hand(((10 + 10 / 60) * Math.PI) / 6, r * 0.5, w * 0.04);
    hand((2 * Math.PI) / 6, r * 0.74, w * 0.028);
    c.fillStyle = "#16181a";
    c.beginPath();
    c.arc(cx, cy, w * 0.035, 0, 7);
    c.fill();
  },
});

drawnKey("jsa_rok_flag", {
  w: 1.8,
  h: 1.2,
  pxPerM: 900,
  roughness: 0.7,
  draw(c, w, h) {
    c.fillStyle = "#f3f3ef";
    c.fillRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const r = h * 0.25;
    c.save();
    c.beginPath();
    c.arc(cx, cy, r, Math.PI, 0);
    c.closePath();
    c.fillStyle = "#cd2e3a";
    c.fill();
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI);
    c.closePath();
    c.fillStyle = "#0047a0";
    c.fill();
    c.beginPath();
    c.arc(cx - r / 2, cy, r / 2, 0, 7);
    c.fillStyle = "#cd2e3a";
    c.fill();
    c.beginPath();
    c.arc(cx + r / 2, cy, r / 2, 0, 7);
    c.fillStyle = "#0047a0";
    c.fill();
    c.restore();
    const trigram = (x: number, y: number, angle: number, broken: readonly boolean[]) => {
      c.save();
      c.translate(x, y);
      c.rotate(angle);
      c.fillStyle = "#16181a";
      const len = h * 0.24;
      const thick = h * 0.036;
      for (let i = 0; i < 3; i++) {
        const yy = (i - 1) * h * 0.062 - thick / 2;
        if (broken[i]) {
          c.fillRect(-len / 2, yy, len * 0.42, thick);
          c.fillRect(len * 0.08, yy, len * 0.42, thick);
        } else c.fillRect(-len / 2, yy, len, thick);
      }
      c.restore();
    };
    trigram(cx - w * 0.25, cy - h * 0.25, -Math.PI / 4, [false, false, false]);
    trigram(cx + w * 0.25, cy - h * 0.25, Math.PI / 4, [true, false, true]);
    trigram(cx - w * 0.25, cy + h * 0.25, Math.PI / 4, [false, true, false]);
    trigram(cx + w * 0.25, cy + h * 0.25, -Math.PI / 4, [true, true, true]);
  },
});

for (const name of ["T1", "T2", "T3"]) {
  drawnKey(`jsa_hut_${name.toLowerCase()}`, {
    w: 0.34,
    h: 0.22,
    pxPerM: 1400,
    roughness: 0.45,
    draw(c, w, h) {
      c.fillStyle = "#eef0ee";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#1c4f8c";
      c.lineWidth = w * 0.05;
      c.strokeRect(w * 0.05, h * 0.07, w * 0.9, h * 0.86);
      text(c, name, w * 0.5, h * 0.38, h * 0.42, { align: "center", colour: "#1c4f8c", weight: 800 });
      text(c, "회담장", w * 0.5, h * 0.76, h * 0.2, { align: "center", colour: "#1c4f8c", weight: 700 });
    },
  });
}

drawnKey("jsa_mdl", {
  w: 0.9,
  h: 0.45,
  pxPerM: 1000,
  roughness: 0.5,
  draw(c, w, h) {
    c.fillStyle = "#f0eee6";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#b3201c";
    c.fillRect(0, 0, w, h * 0.3);
    text(c, "군사분계선", w / 2, h * 0.15, h * 0.2, { align: "center", colour: "#ffffff", weight: 800 });
    text(c, "MDL", w / 2, h * 0.52, h * 0.26, { align: "center", colour: "#17191b", weight: 800 });
    text(c, "Military Demarcation Line", w / 2, h * 0.82, h * 0.095, { align: "center", colour: "#17191b", weight: 700, max: w * 0.94 });
  },
});

drawnKey("jsa_booth", {
  w: 1.2,
  h: 0.3,
  pxPerM: 1000,
  roughness: 0.5,
  draw(c, w, h) {
    c.fillStyle = "#1c4f8c";
    c.fillRect(0, 0, w, h);
    text(c, "JSA 공동경비구역", w / 2, h * 0.5, h * 0.46, { align: "center", colour: "#ffffff", weight: 800, max: w * 0.94 });
  },
});

drawnKey("jsa_un_plaque", {
  w: 2.6,
  h: 0.62,
  pxPerM: 800,
  roughness: 0.4,
  draw(c, w, h) {
    c.fillStyle = "#1c4f8c";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#e9eef4";
    c.lineWidth = w * 0.008;
    c.strokeRect(w * 0.012, h * 0.08, w * 0.976, h * 0.84);
    text(c, "UNITED NATIONS COMMAND", w / 2, h * 0.34, h * 0.24, { align: "center", colour: "#ffffff", weight: 800, max: w * 0.92 });
    text(c, "군사정전위원회 · MAC", w / 2, h * 0.68, h * 0.2, { align: "center", colour: "#dbe6f2", weight: 700, max: w * 0.92 });
  },
});

// ---------------------------------------------------------------------------
// Shared building parts
// ---------------------------------------------------------------------------

export interface WindowOptions {
  frame?: string;
  glass?: string;
  mullions?: boolean;
  sill?: boolean;
  depth?: number;
  curtain?: boolean;
}

/** A framed window centred on (x, y, z), facing local +z turned by ry. */
export function windowUnit(k: Kit, x: number, y: number, z: number, ry: number, w: number, h: number, opts: WindowOptions = {}) {
  const frame = opts.frame ?? "paint#e4e6e4";
  const glass = opts.glass ?? "glassDark#182832";
  const d = opts.depth ?? 0.07;
  k.at(x, y, z, ry, () => {
    k.box("mat#0b0e11", w, h, 0.02, 0, -h / 2, 0.012, { bevel: 0.002 });
    if (opts.curtain) k.box("whitewash#cfcfc6", w - 0.12, h - 0.12, 0.012, 0, -h / 2 + 0.06, 0.026, { bevel: 0.002 });
    k.box(glass, w - 0.08, h - 0.08, 0.02, 0, -h / 2 + 0.04, 0.04, { bevel: 0.002 });
    k.box(frame, w + 0.14, 0.075, d, 0, h / 2 - 0.035, 0.025, { bevel: 0.01 });
    k.box(frame, w + 0.14, 0.075, d, 0, -h / 2 - 0.025, 0.025, { bevel: 0.01 });
    k.box(frame, 0.075, h, d, -w / 2 - 0.025, -h / 2, 0.025, { bevel: 0.01 });
    k.box(frame, 0.075, h, d, w / 2 - 0.05, -h / 2, 0.025, { bevel: 0.01 });
    if (opts.mullions !== false) {
      k.box(frame, 0.045, h - 0.1, 0.05, 0, -h / 2 + 0.05, 0.045, { bevel: 0.006 });
      k.box(frame, w - 0.1, 0.04, 0.05, 0, -0.02, 0.045, { bevel: 0.006 });
    }
    if (opts.sill !== false) k.box("concrete#c6c3ba", w + 0.28, 0.075, 0.18, 0, -h / 2 - 0.1, 0.07, { bevel: 0.012 });
  });
}

function doorLeaf(k: Kit, x: number, y: number, z: number, ry: number, w: number, h: number, opts: { frame?: string; leaf?: string; glass?: string; double?: boolean } = {}) {
  const frame = opts.frame ?? "paint#e2e4e2";
  const leaf = opts.leaf ?? "paint#1d4a80";
  const glass = opts.glass ?? "glassDark#15242e";
  k.at(x, y, z, ry, () => {
    k.box("mat#0a0d10", w, h, 0.02, 0, 0, 0.012, { bevel: 0.002 });
    k.box(leaf, w - 0.06, h - 0.06, 0.05, 0, 0.03, 0.03, { bevel: 0.012 });
    k.box(glass, w - 0.36, h * 0.52, 0.02, 0, h * 0.36, 0.058, { bevel: 0.004 });
    k.box(frame, w + 0.16, 0.09, 0.11, 0, h - 0.045, 0.035, { bevel: 0.012 });
    k.box(frame, 0.09, h + 0.02, 0.11, -w / 2 - 0.035, 0, 0.035, { bevel: 0.012 });
    k.box(frame, 0.09, h + 0.02, 0.11, w / 2 - 0.055, 0, 0.035, { bevel: 0.012 });
    if (opts.double !== false) k.box(frame, 0.055, h - 0.06, 0.08, 0, 0.03, 0.045, { bevel: 0.008 });
    const hx = opts.double !== false ? 0.13 : w / 2 - 0.16;
    for (const s of opts.double !== false ? [-1, 1] : [-1]) k.box("steel#c8ccce", 0.03, 0.36, 0.05, s * hx, h * 0.42, 0.085, { bevel: 0.008 });
  });
}

// ---------------------------------------------------------------------------
// The three UN-blue conference huts that straddle the MDL
// ---------------------------------------------------------------------------

export const HUT = { width: 9.4, depth: 5.4, height: 3.3, plinth: 0.08, xs: [-13.5, 0, 13.5] as const };

export function blueHut(k: Kit, cx: number, index: number) {
  const W = HUT.width;
  const D = HUT.depth;
  const H = HUT.height;
  const P = HUT.plinth;
  const blue = "paint#2b6db3";
  const blueDark = "paint#1f5590";
  const blueLight = "paint#3479c2";
  k.at(cx, 0, 0, 0, () => {
    // concrete plinth the hut sits on; the MDL slab meets it flush
    k.box("concrete#b9b6ad", W + 0.8, P, D + 0.8, 0, 0, 0, { bevel: 0.018 });
    // body
    k.box(blue, W, H, D, 0, P, 0, { bevel: 0.03 });
    // darker base band and top fascia
    k.box(blueDark, W + 0.05, 0.3, D + 0.05, 0, P, 0, { bevel: 0.022 });
    k.box(blueDark, W + 0.07, 0.18, D + 0.07, 0, P + H - 0.18, 0, { bevel: 0.022 });
    // corner pilasters
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) k.box(blueLight, 0.24, H, 0.24, sx * (W / 2 - 0.03), P, sz * (D / 2 - 0.03), { bevel: 0.025 });
    // vertical panel seams on the long facades
    for (const x of [-3.3, -1.65, 1.65, 3.3])
      for (const sz of [-1, 1]) k.box("paint#2561a2", 0.055, H - 0.48, 0.035, x, P + 0.3, sz * (D / 2 + 0.004), { bevel: 0.005 });
    // roof: overhanging blue slab with a pale metal gutter edge
    k.box("paint#235a97", W + 0.95, 0.26, D + 0.95, 0, P + H, 0, { bevel: 0.035 });
    k.box("paint#e9e9e4", W + 1.02, 0.075, D + 1.02, 0, P + H + 0.015, 0, { bevel: 0.022 });
    k.box("paint#2a67a8", W + 0.55, 0.06, D + 0.55, 0, P + H + 0.26, 0, { bevel: 0.012 });
    // roof vents and a small AC box
    k.box("steel#9aa0a3", 0.7, 0.34, 0.55, -W / 2 + 1.6, P + H + 0.32, -1.2, { bevel: 0.03 });
    k.box("steel#7d8487", 0.5, 0.05, 0.5, -W / 2 + 1.6, P + H + 0.66, -1.2, { bevel: 0.02 });
    k.cyl("steel#8a9094", 0.09, 0.5, W / 2 - 1.5, P + H + 0.32, 1.1, { sides: 12 });
    k.cyl("steel#6f7678", 0.14, 0.08, W / 2 - 1.5, P + H + 0.82, 1.1, { sides: 12 });
    k.cyl("steel#8a9094", 0.06, 0.36, W / 2 - 2.1, P + H + 0.32, -1.4, { sides: 10 });

    // south (+z) and north (-z) facades
    for (const sz of [1, -1] as const) {
      const ry = sz > 0 ? 0 : Math.PI;
      const zf = sz * (D / 2);
      doorLeaf(k, 0, P + 0.02, zf + sz * 0.02, ry, 1.7, 2.28);
      // concrete step in front of the door
      k.box("concrete#c2bfb6", 2.7, 0.045, 0.55, 0, 0, sz * (D / 2 + 0.68), { bevel: 0.012 });
      // sign above the door
      k.print("print_drawn_jsa_hut_sign", 2.0, 0.44, 0, P + 2.72, sz * (D / 2 + 0.035), { ry });
      // wall lamps either side of the door
      for (const sx of [-1, 1]) {
        k.box("steel#5a6064", 0.16, 0.11, 0.14, sx * 1.22, P + 2.36, sz * (D / 2 + 0.07), { bevel: 0.02 });
        k.box("glow3#fff0cf", 0.12, 0.07, 0.06, sx * 1.22, P + 2.34, sz * (D / 2 + 0.13), { bevel: 0.012 });
      }
      // windows: two on each side of the door
      for (const [wx, ww] of [[-2.35, 1.35], [-3.8, 1.15], [2.35, 1.35], [3.8, 1.15]] as const) {
        windowUnit(k, wx, P + 1.78, zf + sz * 0.012, ry, ww, 1.42, { frame: "paint#e8eae8", glass: "glassDark#17262f", curtain: index === 1 && wx > 0 && sz > 0 });
      }
      // hut number plate on the blank wall between the door and the right window
      k.box("paint#e8eae8", 0.38, 0.26, 0.03, 1.3, P + 2.0, zf + sz * 0.03, { bevel: 0.01 });
      k.print(`print_drawn_jsa_hut_t${index + 1}`, 0.34, 0.22, 1.3, P + 2.13, zf + sz * 0.05, { ry });
    }
    // east and west end walls
    for (const sx of [1, -1] as const) {
      const ry = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
      for (const wz of [-1.25, 1.25]) windowUnit(k, sx * (W / 2 + 0.012), P + 1.78, wz, ry, 1.3, 1.42, { frame: "paint#e8eae8", glass: "glassDark#17262f" });
    }
  });
}

// ---------------------------------------------------------------------------
// Freedom House (south): four storeys of pale stone under a blue-green hip roof
// ---------------------------------------------------------------------------

export function freedomHouse(k: Kit) {
  const Z0 = 24.5; // front face
  const Z1 = 38.5; // back face
  const ZC = (Z0 + Z1) / 2;
  const D = Z1 - Z0;
  const W = 34;
  const P = 1.1; // podium height
  const F = 4.1; // storey height
  const H = F * 4; // 16.4
  const TOP = P + H; // 17.5
  const stone = "block#dcd8ce";
  const stoneDark = "block#c7c3b8";
  const trim = "whitewash#eae7de";
  const frame = "paint#dfe2e2";
  const glass = "glassDark#1d2f3b";

  // podium and terrace
  k.box("block#c6c2b7", 38, P, 18.5, 0, 0, 30.75, { bevel: 0.04 });
  k.box(trim, 38.3, 0.12, 18.8, 0, P - 0.02, 30.75, { bevel: 0.03 });
  // front steps (6 risers) down to the plaza
  for (let i = 0; i < 6; i++) {
    const h = 0.185 * (i + 1);
    k.box("block#c9c5ba", 12.4, h, 0.4, 0, 0, 21.5 - (5 - i) * 0.4 - 0.2, { bevel: 0.02 });
  }
  // cheek walls either side of the steps
  for (const s of [-1, 1]) {
    k.box("block#c2beb3", 0.55, 0.95, 2.7, s * 6.5, 0, 20.3, { bevel: 0.04 });
    k.box(trim, 0.68, 0.1, 2.82, s * 6.5, 0.95, 20.3, { bevel: 0.03 });
    k.box("block#c2beb3", 0.55, 0.3, 0.55, s * 6.5, 1.05, 19.15, { bevel: 0.04 });
    k.box("whitewash#e6e2d8", 0.7, 0.1, 0.7, s * 6.5, 1.35, 19.15, { bevel: 0.04 });
    k.box("field#3c5a2c", 0.42, 0.26, 0.42, s * 6.5, 1.45, 19.15, { bevel: 0.12 });
  }

  // main body
  k.box(stone, W, H, D, 0, P, ZC, { bevel: 0.04 });
  k.box(stoneDark, W + 0.06, F, D + 0.06, 0, P, ZC, { bevel: 0.03 });

  // horizontal cornice bands
  for (const y of [P + F, P + F * 2, P + F * 3, TOP - 0.1]) k.box(trim, W + 0.5, 0.3, D + 0.5, 0, y - 0.15, ZC, { bevel: 0.04 });

  // vertical pilasters on the front and back
  const pilasterX = [-16.7, -12.6, -9.0, -5.4, -1.8, 1.8, 5.4, 9.0, 12.6, 16.7];
  for (const x of pilasterX) {
    const y0 = Math.abs(x) === 1.8 ? P + 3.7 : P;
    k.box(trim, 0.6, TOP - y0, 0.42, x, y0, Z0 - 0.14, { bevel: 0.04 });
    k.box(trim, 0.6, H, 0.42, x, P, Z1 + 0.14, { bevel: 0.04 });
  }
  // pilasters on the side walls
  for (const z of [25.6, 29.5, 33.5, 37.4]) {
    for (const s of [-1, 1]) k.box(trim, 0.42, H, 0.6, s * (W / 2 + 0.14), P, z, { bevel: 0.04 });
  }

  // front windows: 9 bays, 4 floors; the centre bay carries the entrance and sign
  const bays = [-14.4, -10.8, -7.2, -3.6, 0, 3.6, 7.2, 10.8, 14.4];
  for (let f = 0; f < 4; f++) {
    const y = P + f * F + 2.32;
    for (const x of bays) {
      if (f === 0 && (Math.abs(x) <= 3.7 || x === -10.8)) continue; // entrance portal and UN plaque
      if (f === 1 && x === 0) continue; // sign panel
      windowUnit(k, x, y, Z0 - 0.03, Math.PI, 2.0, 2.5, { frame, glass, curtain: (Math.abs(x) === 7.2 && f % 2 === 1) || (x === -14.4 && f === 2) });
    }
  }
  // back windows
  for (let f = 0; f < 4; f++) {
    const y = P + f * F + 2.32;
    for (const x of [-12, -8, -4, 0, 4, 8, 12]) windowUnit(k, x, y, Z1 + 0.03, 0, 1.8, 2.3, { frame, glass });
  }
  // side windows
  for (let f = 0; f < 4; f++) {
    const y = P + f * F + 2.32;
    for (const z of [27.55, 31.5, 35.45]) {
      windowUnit(k, W / 2 + 0.03, y, z, Math.PI / 2, 1.9, 2.4, { frame, glass });
      windowUnit(k, -W / 2 - 0.03, y, z, -Math.PI / 2, 1.9, 2.4, { frame, glass });
    }
  }

  // entrance portal (ground floor, centre three bays)
  k.box("mat#0b0f13", 9.4, 3.62, 0.05, 0, P + 0.02, Z0 - 0.04, { bevel: 0.004 });
  k.box("glassDark#1b2d39", 9.2, 3.5, 0.03, 0, P + 0.08, Z0 - 0.075, { bevel: 0.004 });
  for (const x of [-4.6, -2.3, 0, 2.3, 4.6]) k.box("steel#c6c9cb", 0.1, 3.66, 0.14, x, P, Z0 - 0.08, { bevel: 0.02 });
  k.box("steel#c6c9cb", 9.3, 0.12, 0.14, 0, P + 3.56, Z0 - 0.08, { bevel: 0.02 });
  k.box("steel#c6c9cb", 9.3, 0.1, 0.14, 0, P + 2.62, Z0 - 0.08, { bevel: 0.02 });
  for (const x of [-0.28, 0.28]) k.box("steel#d2d5d6", 0.035, 0.5, 0.06, x, P + 1.15, Z0 - 0.16, { bevel: 0.01 });
  // canopy over the entrance
  k.box(trim, 11.4, 0.32, 3.6, 0, P + 3.72, 22.95, { bevel: 0.05 });
  k.box("steel#8f9598", 11.5, 0.08, 3.7, 0, P + 3.66, 22.95, { bevel: 0.02 });
  for (const x of [-5.1, 5.1]) {
    k.cyl("steel#c6c9cb", 0.13, P + 3.72, x, 0, 21.45, { sides: 16 });
    k.cyl("concrete#b5b1a7", 0.24, 0.18, x, 0, 21.45, { sides: 16 });
  }
  for (const x of [-3.6, -1.2, 1.2, 3.6]) k.box("glow4#fff0d4", 0.5, 0.05, 0.2, x, P + 3.64, 22.6, { bevel: 0.012 });
  // sign on the facade above the canopy
  // the sign stands proud of the facade, in front of the pilasters either side of the entrance
  k.box("paint#16222e", 5.3, 1.05, 0.12, 0, P + 4.42, Z0 - 0.45, { bevel: 0.03 });
  k.print("print_drawn_jsa_freedom", 5.0, 0.95, 0, P + 4.945, Z0 - 0.52, { ry: Math.PI });
  // UN command plaque beside the entrance
  k.box("paint#163f70", 2.7, 0.72, 0.08, -10.8, P + 1.55, Z0 - 0.05, { bevel: 0.02 });
  k.print("print_drawn_jsa_un_plaque", 2.6, 0.62, -10.8, P + 1.91, Z0 - 0.1, { ry: Math.PI });

  // traditional blue-green hip roof
  const roofA = "roofTile#2f5457";
  const roofB = "roofTile#24474a";
  k.box("whitewash#e8e4d8", 36.2, 0.5, 16.2, 0, TOP, ZC, { bevel: 0.05 });
  k.box(roofA, 38.4, 0.32, 18.4, 0, TOP + 0.5, ZC, { bevel: 0.06 });
  k.box(roofB, 39.1, 0.14, 19.1, 0, TOP + 0.5, ZC, { bevel: 0.05 });
  // upturned eave corners
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      k.box(roofB, 1.0, 0.34, 1.0, sx * 18.9, TOP + 0.62, ZC + sz * 9.1, { bevel: 0.08, rx: sz * -0.28, rz: sx * 0.28 });
      k.box(roofB, 0.34, 0.5, 0.34, sx * 19.35, TOP + 0.86, ZC + sz * 9.55, { bevel: 0.06 });
    }
  // lower hip (base 38.4 x 18.4 at y 18.32 -> 29.0 x 9.0 at y 20.7)
  const yL0 = TOP + 0.82;
  const yL1 = yL0 + 2.38;
  const yLm = (yL0 + yL1) / 2;
  const aL = Math.atan2(2.38, 4.7);
  const lenL = Math.hypot(2.38, 4.7);
  k.box(roofA, 38.4, 0.32, lenL, 0, yLm - 0.16, ZC + 6.85, { rx: -aL, bevel: 0.04 });
  k.box(roofA, 38.4, 0.32, lenL, 0, yLm - 0.16, ZC - 6.85, { rx: aL, bevel: 0.04 });
  k.box(roofA, lenL, 0.32, 9.0, 16.85, yLm - 0.16, ZC, { rz: -aL, bevel: 0.04 });
  k.box(roofA, lenL, 0.32, 9.0, -16.85, yLm - 0.16, ZC, { rz: aL, bevel: 0.04 });
  // upper roof (base 29.0 x 9.0 at y 20.7 -> ridge 19.0 x 0.7 at y 23.1)
  const yU0 = yL1;
  const yU1 = yU0 + 2.4;
  const yUm = (yU0 + yU1) / 2;
  const aU = Math.atan2(2.4, 4.15);
  const lenU = Math.hypot(2.4, 4.15);
  k.box(roofA, 29.0, 0.32, lenU, 0, yUm - 0.16, ZC + 2.425, { rx: -aU, bevel: 0.04 });
  k.box(roofA, 29.0, 0.32, lenU, 0, yUm - 0.16, ZC - 2.425, { rx: aU, bevel: 0.04 });
  const aS = Math.atan2(2.4, 5.0);
  const lenS = Math.hypot(2.4, 5.0);
  k.box(roofA, lenS, 0.32, 1.1, 12.0, yUm - 0.16, ZC, { rz: -aS, bevel: 0.04 });
  k.box(roofA, lenS, 0.32, 1.1, -12.0, yUm - 0.16, ZC, { rz: aS, bevel: 0.04 });
  // ridge and end ornaments
  k.box(roofB, 19.8, 0.42, 0.72, 0, yU1 - 0.04, ZC, { bevel: 0.1 });
  for (const s of [-1, 1]) {
    k.box(roofB, 0.55, 0.62, 0.86, s * 9.95, yU1 + 0.02, ZC, { bevel: 0.1 });
    k.box(roofB, 0.3, 0.42, 0.3, s * 10.2, yU1 + 0.5, ZC, { bevel: 0.06 });
  }
  // roof vents on the lower slope
  for (const x of [-8, 8]) {
    k.box(roofB, 0.9, 0.5, 0.9, x, yLm + 0.55, ZC + 5.6, { bevel: 0.06, rx: -aL });
  }
}

// ---------------------------------------------------------------------------
// Panmungak (north): three grey storeys with a central tower, slogan and clock
// ---------------------------------------------------------------------------

export function panmungak(k: Kit) {
  const Z0 = -25.5; // front face (towards the huts)
  const Z1 = -39.5;
  const ZC = (Z0 + Z1) / 2;
  const D = Z1 - Z0;
  const W = 26;
  const P = 0.9;
  const F = 4.1;
  const H = F * 3; // 12.3
  const TOP = P + H; // 13.2
  const grey = "block#9c9c98";
  const greyDark = "block#888884";
  const greyLight = "block#adada8";
  const frame = "paint#6e7376";
  const glass = "glassDark#1c2a32";

  // podium and steps
  k.box("block#8f8d88", 30, P, 17.5, 0, 0, -32.75, { bevel: 0.04 });
  k.box(greyLight, 30.3, 0.1, 17.8, 0, P - 0.02, -32.75, { bevel: 0.03 });
  for (let i = 0; i < 5; i++) {
    const h = 0.18 * (i + 1);
    k.box("block#94928c", 9.6, h, 0.4, 0, 0, -24.5 + (4 - i) * 0.4 + 0.2, { bevel: 0.02 });
  }
  for (const s of [-1, 1]) {
    k.box("block#8f8d88", 0.5, 0.62, 2.4, s * 5.05, 0, -23.3, { bevel: 0.04 });
    k.box(greyLight, 0.62, 0.1, 2.52, s * 5.05, 0.62, -23.3, { bevel: 0.03 });
  }

  // main body
  k.box(grey, W, H, D, 0, P, ZC, { bevel: 0.04 });
  k.box(greyDark, W + 0.06, F, D + 0.06, 0, P, ZC, { bevel: 0.03 });
  for (const y of [P + F, P + F * 2, TOP - 0.12]) k.box(greyLight, W + 0.4, 0.26, D + 0.4, 0, y - 0.13, ZC, { bevel: 0.04 });

  // wing pilasters
  for (const x of [-12.7, -8.6, 8.6, 12.7]) {
    k.box(greyLight, 0.55, H, 0.36, x, P, Z0 - 0.12, { bevel: 0.04 });
    k.box(greyLight, 0.55, H, 0.36, x, P, Z1 + 0.12, { bevel: 0.04 });
  }
  for (const z of [-27.6, -32.5, -37.4]) for (const s of [-1, 1]) k.box(greyLight, 0.36, H, 0.55, s * (W / 2 + 0.12), P, z, { bevel: 0.04 });

  // wing windows, front
  for (let f = 0; f < 3; f++) {
    const y = P + f * F + 2.25;
    for (const x of [-10.65, -6.6, 6.6, 10.65]) {
      windowUnit(k, x, y, Z0 + 0.03, 0, 2.1, 2.15, { frame, glass, curtain: (x < 0 && f === 1) || (x > 0 && f === 2) });
    }
  }
  // wing windows, back and sides
  for (let f = 0; f < 3; f++) {
    const y = P + f * F + 2.25;
    for (const x of [-10.65, -6.6, 6.6, 10.65]) windowUnit(k, x, y, Z1 - 0.03, Math.PI, 1.9, 2.05, { frame, glass });
    for (const z of [-29.0, -32.5, -36.0]) {
      windowUnit(k, W / 2 + 0.03, y, z, Math.PI / 2, 1.8, 2.0, { frame, glass });
      windowUnit(k, -W / 2 - 0.03, y, z, -Math.PI / 2, 1.8, 2.0, { frame, glass });
    }
  }

  // wing roof decks and parapets
  k.box("roof#55565a", 25.6, 0.1, 13.6, 0, TOP, ZC, { bevel: 0.01 });
  for (const s of [-1, 1]) {
    k.box(greyDark, 26.4, 0.55, 0.3, 0, TOP, ZC + s * 6.95, { bevel: 0.04 });
    k.box(greyDark, 0.3, 0.55, 14.2, s * 13.05, TOP, ZC, { bevel: 0.04 });
  }
  // rooftop plant on the wings
  k.box("steel#9aa0a3", 2.2, 1.1, 1.6, -9.5, TOP + 0.1, -35.5, { bevel: 0.05 });
  k.box("steel#7d8487", 1.8, 0.8, 1.4, 9.8, TOP + 0.1, -35.0, { bevel: 0.05 });
  k.cyl("steel#8f9598", 0.75, 1.7, 10.2, TOP + 0.1, -28.6, { sides: 18 });
  k.cyl("steel#6f7678", 0.8, 0.12, 10.2, TOP + 1.8, -28.6, { sides: 18 });

  // central tower: projects 0.6 m forward of the wings
  const TZ0 = Z0 + 0.6; // -24.9
  const TW = 9.2;
  const TT = 22.9; // tower body top
  k.box(greyLight, TW, TT - P, D + 0.6, 0, P, ZC + 0.3, { bevel: 0.05 });
  k.box(greyDark, TW + 0.06, F, D + 0.66, 0, P, ZC + 0.3, { bevel: 0.03 });
  // tower pilasters and bands
  for (const x of [-4.45, -2.25, 2.25, 4.45]) k.box(grey, 0.62, TT - P, 0.42, x, P, TZ0 - 0.12, { bevel: 0.04 });
  for (const x of [-4.45, 4.45]) k.box(grey, 0.62, TT - P, 0.42, x, P, Z1 + 0.42, { bevel: 0.04 });
  for (const y of [P + F, P + F * 2, 17.3, TT - 0.2]) k.box(grey, TW + 0.4, 0.28, 0.5, 0, y - 0.14, TZ0 - 0.12, { bevel: 0.04 });

  // tower entrance
  k.box("mat#0b0f13", 3.5, 3.0, 0.05, 0, P + 0.02, TZ0 + 0.04, { bevel: 0.004 });
  k.box("glassDark#1b2d39", 3.3, 2.86, 0.03, 0, P + 0.08, TZ0 + 0.075, { bevel: 0.004 });
  for (const x of [-1.7, 0, 1.7]) k.box("steel#b9bdbf", 0.1, 3.06, 0.14, x, P, TZ0 + 0.08, { bevel: 0.02 });
  k.box("steel#b9bdbf", 3.5, 0.12, 0.14, 0, P + 2.94, TZ0 + 0.08, { bevel: 0.02 });
  for (const x of [-0.24, 0.24]) k.box("steel#d2d5d6", 0.035, 0.46, 0.06, x, P + 1.0, TZ0 + 0.16, { bevel: 0.01 });
  // entrance canopy
  k.box(greyLight, 5.8, 0.28, 2.4, 0, P + 3.3, TZ0 + 1.0, { bevel: 0.05 });
  k.box("steel#8f9598", 5.9, 0.07, 2.5, 0, P + 3.25, TZ0 + 1.0, { bevel: 0.02 });
  for (const x of [-2.55, 2.55]) k.cyl("steel#b9bdbf", 0.11, P + 3.3, x, 0, TZ0 + 1.95, { sides: 14 });
  for (const x of [-1.8, 0, 1.8]) k.box("glow4#fff0d4", 0.42, 0.05, 0.18, x, P + 3.23, TZ0 + 0.9, { bevel: 0.012 });
  // name sign above the canopy
  k.box("paint#1c2226", 3.9, 1.0, 0.12, 0, P + 4.24, TZ0 + 0.05, { bevel: 0.03 });
  k.print("print_drawn_jsa_panmungak", 3.6, 0.9, 0, P + 4.74, TZ0 + 0.12);

  // tower windows: floors 2 and 3
  for (const x of [-3.35, 0, 3.35]) {
    windowUnit(k, x, P + F + 2.3, TZ0 + 0.03, 0, 1.2, 2.3, { frame, glass });
    windowUnit(k, x, P + F * 2 + 2.3, TZ0 + 0.03, 0, 1.2, 2.3, { frame, glass, curtain: x === 0 });
  }
  // clock below the slogan
  k.cyl("paint#2a2d30", 1.0, 0.14, 0, 16.15, TZ0 + 0.03, { axis: "z", sides: 36 });
  k.print("print_drawn_jsa_clock", 1.7, 1.7, 0, 16.15, TZ0 + 0.11);
  // red slogan panel
  k.box("paint#8f1714", 7.9, 2.86, 0.14, 0, 18.55, TZ0 + 0.04, { bevel: 0.03 });
  k.print("print_drawn_jsa_slogan", 7.6, 2.6, 0, 19.98, TZ0 + 0.12);
  // small vertical red banners either side of the slogan
  for (const s of [-1, 1]) {
    k.box("paint#a81b18", 0.44, 3.4, 0.08, s * 3.78, 18.2, TZ0 + 0.1, { bevel: 0.02 });
  }

  // tower cornice and cap
  k.box(grey, TW + 0.7, 0.5, D + 1.1, 0, TT, ZC + 0.3, { bevel: 0.06 });
  k.box(greyLight, TW + 0.2, 0.35, D + 0.8, 0, TT + 0.5, ZC + 0.3, { bevel: 0.05 });
  k.box(grey, 5.2, 0.45, 1.2, 0, TT + 0.85, TZ0 + 0.2, { bevel: 0.06 });
  // flagpole and flag on the tower
  k.cyl("steel#b9bdc0", 0.055, 4.6, 0, TT + 0.85, ZC + 0.3, { sides: 12 });
  k.cyl("steel#8d9295", 0.15, 0.2, 0, TT + 0.85, ZC + 0.3, { sides: 14 });
  k.print("print_kpa_flag", 2.5, 1.25, 1.3, TT + 4.55, ZC + 0.3 + 0.03);
  k.print("print_kpa_flag", 2.5, 1.25, 1.3, TT + 4.55, ZC + 0.3 - 0.03, { ry: Math.PI });
}

// ---------------------------------------------------------------------------
// Street furniture
// ---------------------------------------------------------------------------

export function hedge(k: Kit, x0: number, z0: number, x1: number, z1: number, h = 0.75, d = 1.0, mat = "field#3c5a2c") {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const ry = -Math.atan2(z1 - z0, x1 - x0);
  k.at((x0 + x1) / 2, 0, (z0 + z1) / 2, ry, () => {
    k.box("block#a9a59b", len + 0.12, 0.14, d + 0.14, 0, 0, 0, { bevel: 0.025 });
    const n = Math.max(1, Math.round(len / 2.2));
    for (let i = 0; i < n; i++) {
      const px = -len / 2 + (i + 0.5) * (len / n);
      k.box(mat, len / n + 0.08, h, d, px, 0.1, 0, { bevel: Math.min(0.2, d * 0.42) });
    }
  });
}

export function lowWall(k: Kit, x0: number, z0: number, x1: number, z1: number, h = 0.5, thick = 0.36) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const ry = -Math.atan2(z1 - z0, x1 - x0);
  k.at((x0 + x1) / 2, 0, (z0 + z1) / 2, ry, () => {
    k.box("block#b3afa5", len, h, thick, 0, 0, 0, { bevel: 0.03 });
    k.box("whitewash#dcd8ce", len + 0.06, 0.08, thick + 0.1, 0, h, 0, { bevel: 0.025 });
    const n = Math.max(1, Math.round(len / 3.2));
    for (let i = 0; i <= n; i++) {
      const px = -len / 2 + (i / n) * len;
      k.box("block#a6a298", 0.42, h + 0.14, thick + 0.1, px, 0, 0, { bevel: 0.03 });
      k.box("whitewash#dcd8ce", 0.5, 0.07, thick + 0.18, px, h + 0.14, 0, { bevel: 0.025 });
    }
  });
}

export function lampPost(k: Kit, x: number, z: number, ry = 0, h = 6.2) {
  k.at(x, 0, z, ry, () => {
    k.cyl("concrete#a5a299", 0.22, 0.35, 0, 0, 0, { sides: 12 });
    k.cyl("steel#5d6468", 0.08, h, 0, 0.3, 0, { r2: 0.05, sides: 10 });
    k.box("steel#5d6468", 1.5, 0.07, 0.07, 0, h + 0.22, 0, { bevel: 0.01 });
    for (const s of [-1, 1]) {
      k.box("steel#5d6468", 0.44, 0.1, 0.26, s * 0.72, h + 0.2, 0, { bevel: 0.025 });
      k.box("glow4#fff0d2", 0.36, 0.04, 0.2, s * 0.72, h + 0.17, 0, { bevel: 0.012 });
    }
  });
}

export function cctv(k: Kit, x: number, y: number, z: number, ry: number, tilt = 0.22) {
  k.at(x, y, z, ry, () => {
    k.box("steel#8a9094", 0.08, 0.08, 0.5, 0, -0.04, -0.25, { bevel: 0.01 });
    k.box("paint#e8e8e4", 0.2, 0.18, 0.46, 0, -0.09, 0.05, { bevel: 0.03, rx: tilt });
    k.cyl("glassDark#0c141a", 0.075, 0.06, 0, 0.0, 0.29, { axis: "z", sides: 14 });
  });
}

export function cctvPole(k: Kit, x: number, z: number, ry: number, h = 5.2) {
  k.at(x, 0, z, ry, () => {
    k.cyl("concrete#a5a299", 0.2, 0.3, 0, 0, 0, { sides: 12 });
    k.cyl("steel#7d8487", 0.07, h, 0, 0.3, 0, { r2: 0.045, sides: 10 });
    k.box("steel#7d8487", 0.06, 0.06, 0.7, 0, h + 0.2, 0.3, { bevel: 0.01 });
    cctv(k, 0, h + 0.16, 0.62, 0, 0.3);
    cctv(k, 0.12, h - 0.25, 0.05, Math.PI * 0.5, 0.35);
  });
}

export function guardBooth(k: Kit, x: number, z: number, ry: number, body = "paint#e2e0d8", roof = "paint#33465a") {
  k.at(x, 0, z, ry, () => {
    k.box("concrete#a8a59c", 2.3, 0.12, 2.3, 0, 0, 0, { bevel: 0.02 });
    k.box(body, 1.9, 2.45, 1.9, 0, 0.12, 0, { bevel: 0.035 });
    k.box(roof, 2.4, 0.16, 2.4, 0, 2.57, 0, { bevel: 0.045 });
    k.box(roof, 2.0, 0.1, 2.0, 0, 2.73, 0, { bevel: 0.03 });
    windowUnit(k, 0, 1.68, 0.955, 0, 1.25, 0.9, { frame: "paint#d8d8d4", glass: "glassDark#16242e", sill: false });
    windowUnit(k, 0.955, 1.68, 0, Math.PI / 2, 1.25, 0.9, { frame: "paint#d8d8d4", glass: "glassDark#16242e", sill: false });
    windowUnit(k, -0.955, 1.68, 0, -Math.PI / 2, 1.25, 0.9, { frame: "paint#d8d8d4", glass: "glassDark#16242e", sill: false });
    k.box("paint#2a3a4a", 0.85, 2.0, 0.05, 0, 0.14, -0.96, { bevel: 0.012 });
    k.print("print_drawn_jsa_booth", 1.2, 0.3, 0, 2.36, 0.965);
    k.box("glow3#fff0cf", 0.3, 0.06, 0.12, 0, 2.5, 1.02, { bevel: 0.012 });
  });
}

export function bench(k: Kit, x: number, z: number, ry: number) {
  k.at(x, 0, z, ry, () => {
    for (const s of [-1, 1]) k.box("concrete#a8a59c", 0.12, 0.42, 0.55, s * 0.75, 0, 0, { bevel: 0.02 });
    for (let i = 0; i < 4; i++) k.box("wood#8a6a45", 1.9, 0.05, 0.11, 0, 0.42, -0.2 + i * 0.13, { bevel: 0.012 });
    for (let i = 0; i < 3; i++) k.box("wood#8a6a45", 1.9, 0.11, 0.045, 0, 0.55 + i * 0.14, -0.27, { bevel: 0.012, rx: -0.12 });
    for (const s of [-1, 1]) k.box("steel#5d6468", 0.05, 0.5, 0.05, s * 0.75, 0.42, -0.27, { bevel: 0.008 });
  });
}

export function planter(k: Kit, x: number, z: number, s = 1.6) {
  k.at(x, 0, z, 0, () => {
    k.box("block#c2beb3", s, 0.55, s, 0, 0, 0, { bevel: 0.04 });
    k.box("whitewash#ddd9cf", s + 0.12, 0.1, s + 0.12, 0, 0.55, 0, { bevel: 0.03 });
    k.box("field#3c5a2c", s - 0.3, 0.5, s - 0.3, 0, 0.6, 0, { bevel: 0.2 });
    k.box("field#466a33", s - 0.7, 0.35, s - 0.7, 0, 0.95, 0, { bevel: 0.16 });
  });
}

export function bollard(k: Kit, x: number, z: number, h = 0.9) {
  k.cyl("steel#5f666a", 0.06, h, x, 0, z, { sides: 12 });
  k.cyl("steel#9aa0a4", 0.072, 0.05, x, h, z, { sides: 12 });
  k.cyl("paint#d8b21a", 0.063, 0.07, x, h - 0.16, z, { sides: 12 });
}

export function mdlMarker(k: Kit, x: number, z: number, ry: number) {
  k.at(x, 0, z, ry, () => {
    k.cyl("concrete#b0ada4", 0.17, 0.25, 0, 0, 0, { sides: 12 });
    k.cyl("steel#8a9094", 0.035, 1.5, 0, 0.25, 0, { sides: 10 });
    k.box("steel#7d8487", 0.94, 0.49, 0.03, 0, 1.305, 0.02, { bevel: 0.008 });
    k.print("print_drawn_jsa_mdl", 0.9, 0.45, 0, 1.55, 0.04);
  });
}

// ---------------------------------------------------------------------------
// Trees: impostor forest around the enclave (same approach as the airport)
// ---------------------------------------------------------------------------

export type TreeSpot = readonly [x: number, y: number, z: number, h: number];

let grown: Promise<ImpostorSubject[]> | undefined;
const kinds = () =>
  (grown ??= Promise.all(
    (["Oak Medium", "Ash Medium", "Aspen Medium"] as const).map(async (preset, i) => {
      const tree = await createProceduralTree({ preset, seed: 40 + i });
      tree.updateMatrixWorld(true);
      const parts: ImpostorSubject["parts"][number][] = [];
      tree.traverse((o) => {
        if (o instanceof THREE.Mesh) parts.push({ geometry: o.geometry.clone().applyMatrix4(o.matrixWorld), material: o.material as THREE.Material });
      });
      const size = new THREE.Box3().setFromObject(tree).getSize(new THREE.Vector3());
      return { name: preset, parts, height: size.y, width: Math.max(size.x, size.z) };
    }),
  ));

export function jsaTreeSpots(): TreeSpot[] {
  const random = mulberry32(2024);
  const spots: TreeSpot[] = [];
  const add = (x: number, z: number, min = 7, max = 13) => {
    const h = min + random() * (max - min);
    spots.push([x, -0.1 * h, z, h]);
  };
  // south belt behind Freedom House
  for (let i = 0; i < 28; i++) add(-62 + random() * 124, 45 + random() * 22);
  // north belt behind Panmungak
  for (let i = 0; i < 28; i++) add(-62 + random() * 124, -67 + random() * 22);
  // east and west flanks
  for (let i = 0; i < 16; i++) add(-68 + random() * 20, -42 + random() * 84);
  for (let i = 0; i < 16; i++) add(48 + random() * 20, -42 + random() * 84);
  // a few specimen trees on the lawns between the plazas and the belt
  for (const [x, z] of [[-36, 27], [36, 27], [-36, -27], [36, -27], [-45, 15], [45, 15], [-45, -15], [45, -15], [-41, 37], [41, 37], [-41, -37], [41, -37]] as const) {
    add(x + (random() - 0.5) * 2, z + (random() - 0.5) * 2, 8, 12);
  }
  return spots;
}

export async function plantTrees(stage: Stage, renderer: THREE.WebGLRenderer, spots: readonly TreeSpot[]) {
  const subjects = await kinds();
  const random = mulberry32(spots.length + 5);
  const forest = buildImpostorForest(
    renderer,
    subjects,
    spots.map(([x, y, z, h]) => {
      const kind = Math.min(2, Math.floor(random() * 3));
      return { x, y, z, kind, turn: random() * 6.283, size: h / subjects[kind]!.height, tone: random() };
    }),
    { name: "Woods", fadeStart: 0, fadeEnd: 0.1, cellSize: 192, chunkSize: 800 },
  );
  forest.group.traverse((o) => {
    o.userData.noBake = o.userData.noShadow = true;
  });
  forest.material.envMapIntensity = 1.4;
  addMaterialHook(forest.material, {
    id: "korea-jsa-far-trees",
    key: "korea-jsa-far-trees",
    uniforms: {},
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <roughnessmap_fragment>",
        "diffuseColor.rgb = mix(diffuseColor.rgb * 1.5, vec3(0.2, 0.25, 0.25), 0.7 * (1.0 - exp(-vDist * 0.0007)));\n#include <roughnessmap_fragment>",
      );
    },
  });
  stage.add(forest.group);
  stage.tick(forest.update);
}
