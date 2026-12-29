import { fbm, mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import { INDOORS, type Kit, type V3 } from "../kit";
import { clods, ridges } from "../land";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { chair } from "./build";
import { facade } from "./facade";
import { hipRoof } from "./posts";

const smooth = THREE.MathUtils.smoothstep;

export const YALU = { water: -3.6, north: -905, friendship: -34, broken: 34, first: -6, span: 78.6, spans: 12, chord: 4.4, deck: 5.3, top: 13.6 } as const;
const PANELS = 10;
const PANEL = YALU.span / PANELS;
const HALF = 5;

export const northBankAt = (x: number) => YALU.north + 9 * Math.sin(x * 0.0062 + 1) + 4 * Math.sin(x * 0.021);
export const north = (z: number) => z < YALU.north / 2;
export const shoreAt = (x: number, z: number) => (north(z) ? northBankAt(x) - z : z);

export function yaluHeight(x: number, z: number): number {
  const shore = shoreAt(x, z);
  if (!north(z)) {
    if (z < 0.7) return YALU.water - 0.5 - 1.6 * smooth(-z, 0, 22);
    return -0.14 + 0.12 * (clods(x, z, 81) - 0.5) + ridges(x + 220, z, 620, 82) * 210 * smooth(z, 520, 1250) + ridges(x, z, 1600, 83) * 260 * smooth(z, 1100, 2900);
  }
  if (shore < 0) return YALU.water - 0.02 - 1.7 * smooth(-shore, 0, 26) + 0.14 * (noise2(x * 0.8, z * 0.8, 5) - 0.5);
  const bank = YALU.water + 0.03 + 0.7 * smooth(shore, 0, 7) + 2.7 * smooth(shore, 5, 15);
  const small = clods(x, z, 84) * 0.45 * smooth(shore, 1.5, 8);
  return bank + small + 1.2 * (fbm(x * 0.012, z * 0.012, 3, 85) - 0.4) * smooth(shore, 14, 60) + ridges(x, z, 1500, 86) * 330 * smooth(shore, 2600, 5200) + ridges(x + 90, z, 700, 87) * 60 * smooth(shore, 1500, 3000);
}

const ACROSS = new THREE.Vector3(1, 0, 0);

function member(k: Kit, mat: string, a: V3, b: V3, draw: (length: number) => void, side = ACROSS) {
  const from = new THREE.Vector3(...a);
  const up = new THREE.Vector3(...b).sub(from);
  const length = up.length();
  up.normalize();
  const x = up.clone().cross(side).normalize();
  const z = x.clone().cross(up);
  k.with(new THREE.Matrix4().makeBasis(x, up, z).setPosition(from), () => draw(length));
}

function laced(k: Kit, mat: string, a: V3, b: V3, wide: number, deep: number, side = ACROSS) {
  member(k, mat, a, b, (length) => {
    for (const s of [-1, 1]) {
      k.box(mat, 0.05, length, deep, s * (wide / 2 - 0.025), 0, 0, { bevel: 0 });
      for (const f of [-1, 1]) k.box(mat, 0.13, length, 0.035, s * (wide / 2 - 0.09), 0, f * (deep / 2 - 0.017), { bevel: 0 });
    }
    const pitch = wide * 1.15;
    const n = Math.max(2, Math.floor((length - 0.8) / pitch));
    const [step, tilt] = [(length - 0.8) / n, Math.atan2((length - 0.8) / n, wide - 0.1)];
    for (let i = 0; i < n; i++) for (const f of [-1, 1]) k.box(mat, 0.07, Math.hypot(step, wide - 0.1), 0.016, 0, 0.4 + i * step + step / 2 - Math.hypot(step, wide - 0.1) / 2, f * (deep / 2 + 0.008), { bevel: 0, rz: (i % 2 ? 1 : -1) * (Math.PI / 2 - tilt) });
    for (const y of [0, length - 0.42]) for (const f of [-1, 1]) k.box(mat, wide, 0.42, 0.018, 0, y, f * (deep / 2 + 0.008), { bevel: 0 });
  }, side);
}

function plated(k: Kit, mat: string, a: V3, b: V3, wide: number, deep: number, side = ACROSS) {
  member(k, mat, a, b, (length) => {
    k.box(mat, wide, length, deep * 0.72, 0, 0, 0, { bevel: 0 });
    for (const s of [-1, 1]) k.box(mat, 0.07, length, deep, s * (wide / 2 - 0.035), 0, 0, { bevel: 0 });
  }, side);
}

function gusset(k: Kit, mat: string, x: number, y: number, z: number, w = 1.5, h = 1.1) {
  for (const s of [-1, 1]) k.box(mat, 0.03, h, w, x + s * 0.27, y - h / 2, z, { bevel: 0 });
  for (const [dy, dz] of [[-0.35, -0.5], [0, -0.5], [0.35, -0.5], [-0.35, 0.5], [0, 0.5], [0.35, 0.5], [-0.35, 0], [0.35, 0]] as const) for (const s of [-1, 1]) k.cyl(mat, 0.045, 0.03, x + s * 0.295, y + dy * h, z + dz * w * 0.8, { axis: "x", sides: 6, bevel: 0 });
}

const STEEL = "army#332f2b";
const STEEL_B = "army#3a3530";

function rails(k: Kit, x: number, length: number) {
  for (const s of [-1, 1]) {
    k.box("army#8c8175", 0.07, 0.15, length, x + s * 0.75, YALU.deck - 0.02, 0, { bevel: 0 });
    k.box("rust#7a5a44", 0.15, 0.02, length, x + s * 0.75, YALU.deck - 0.03, 0, { bevel: 0 });
  }
  for (let z = -length / 2 + 0.3; z < length / 2; z += 0.62) k.box("timber#4d4238", 2.6, 0.2, 0.24, x, YALU.deck - 0.24, z, { bevel: 0.01 });
}

export function friendshipPanel(k: Kit) {
  const { chord, deck, top } = YALU;
  const [z0, z1] = [PANEL / 2, -PANEL / 2];
  for (const s of [-1, 1]) {
    const x = s * HALF;
    k.box(STEEL, 0.52, 0.72, PANEL, x, chord - 0.36, 0, { bevel: 0 });
    for (const y of [chord - 0.38, chord + 0.35]) k.box(STEEL_B, 0.72, 0.03, PANEL, x, y, 0, { bevel: 0 });
    k.box(STEEL, 0.56, 0.66, PANEL, x, top - 0.33, 0, { bevel: 0 });
    k.box(STEEL_B, 0.8, 0.035, PANEL, x, top + 0.33, 0, { bevel: 0 });
    laced(k, STEEL_B, [x, chord, z0], [x, top, z0], 0.42, 0.4);
    laced(k, STEEL, [x, chord, z0], [x, top, z1], 0.62, 0.5);
    plated(k, STEEL_B, [x, chord, z1], [x, top, z0], 0.46, 0.34);
    gusset(k, STEEL, x, (chord + top) / 2, 0, 1.1, 1.1);
    for (const y of [chord + 0.45, top - 0.45]) gusset(k, STEEL, x, y, z0, 2.0, 1.3);
    k.box("army#6a6258", 0.9, 0.05, PANEL, x + s * 0.95, deck - 0.1, 0, { bevel: 0 });
    for (const y of [0.5, 1.05]) k.cyl("army#7a7166", 0.025, PANEL, x + s * 1.38, deck + y, 0, { axis: "z", sides: 6 });
    for (let i = 0; i < 4; i++) k.box("army#7a7166", 0.05, 1.1, 0.05, x + s * 1.38, deck - 0.05, -PANEL / 2 + (i + 0.5) * (PANEL / 4), { bevel: 0 });
    laced(k, STEEL_B, [0, top - 0.1, s * (PANEL / 2)], [s * HALF, top - 0.1, 0], 0.3, 0.22, new THREE.Vector3(0, 1, 0));
    laced(k, STEEL_B, [0, top - 0.1, s * (PANEL / 2)], [-s * HALF, top - 0.1, 0], 0.3, 0.22, new THREE.Vector3(0, 1, 0));
    laced(k, STEEL_B, [s * HALF, top - 2, z0], [s * (HALF - 1.7), top - 0.5, z0], 0.26, 0.2, new THREE.Vector3(0, 0, 1));
  }
  k.box(STEEL, 2 * HALF, 0.75, 0.32, 0, deck - 1.32, z0, { bevel: 0 });
  laced(k, STEEL, [-HALF, top - 0.4, z0], [HALF, top - 0.4, z0], 0.7, 0.3, new THREE.Vector3(0, 0, 1));
  for (const x of [-3.6, -1.2, 1.2, 2.65, 4.1]) k.box(STEEL_B, 0.26, 0.5, PANEL, x, deck - 0.76, 0, { bevel: 0 });
  k.box("asphalt#77716a", 4.6, 0.22, PANEL, -2.35, deck - 0.22, 0, { bevel: 0 });
  for (const x of [-4.55, 0.05]) k.box("concrete#8d877a", 0.26, 0.3, PANEL, x, deck - 0.1, 0, { bevel: 0.015 });
  rails(k, 2.65, PANEL);
}

export function friendshipTower(k: Kit) {
  const { chord, top } = YALU;
  const [peak, leg] = [25.2, 2.35];
  const steps = 5;
  const reach = YALU.span / 2 - leg;
  const drop = (i: number): [number, number] => [leg + (reach * i) / steps, top + 0.4 + (peak - top - 0.6) * (1 - i / steps) ** 1.75];
  for (const s of [-1, 1]) {
    const x = s * HALF;
    for (const q of [-1, 1]) {
      laced(k, STEEL, [x, chord - 0.3, q * leg], [x, peak, q * leg], 0.8, 0.72);
      for (let i = 0; i < steps; i++) {
        const [[za, ya], [zb, yb]] = [drop(i), drop(i + 1)];
        plated(k, STEEL, [x, ya, q * za], [x, yb, q * zb], 0.62, 0.56);
        if (i) {
          laced(k, STEEL_B, [x, top, q * za], [x, ya, q * za], 0.4, 0.34);
          gusset(k, STEEL, x, ya, q * za, 1.1, 1);
        }
      }
      const [z2, y2] = drop(1);
      laced(k, STEEL_B, [x, y2, q * leg], [x, y2, q * z2], 0.36, 0.3);
      k.lathe(STEEL, [[0.5, 0], [0.42, 0.25], [0.14, 0.7], [0, 0.85]], x, peak + 0.2, q * leg, { sides: 8 });
    }
    const bays = [chord, 8.2, 12, 16, 20.6, peak];
    for (const [i, y] of bays.entries()) {
      laced(k, STEEL, [x, y, -leg], [x, y, leg], 0.5, 0.42);
      const next = bays[i + 1];
      if (!next) continue;
      laced(k, STEEL_B, [x, y, -leg], [x, next, leg], 0.4, 0.34);
      laced(k, STEEL_B, [x, y, leg], [x, next, -leg], 0.4, 0.34);
    }
    k.box(STEEL, 1.1, 0.24, 2 * leg + 1.3, x, peak, 0, { bevel: 0.03 });
  }
  for (const q of [-1, 1]) {
    const face = new THREE.Vector3(0, 0, 1);
    for (const y of [15, 19.2, peak - 0.5]) laced(k, STEEL, [-HALF, y, q * leg], [HALF, y, q * leg], 0.7, 0.4, face);
    for (const [a, b] of [[15, 19.2], [19.2, peak - 0.5]] as const) for (const s of [-1, 1]) laced(k, STEEL_B, [-s * HALF, a, q * leg], [s * HALF, b, q * leg], 0.42, 0.34, face);
  }
}

export function bridgePier(k: Kit, o: { long?: number; thick?: number; height?: number; stone?: string } = {}) {
  const [a, b, h] = [o.long ?? 7.4, o.thick ?? 2.9, o.height ?? YALU.chord - 0.75 - YALU.water];
  const stone = o.stone ?? "render#b3a78f";
  k.with(new THREE.Matrix4().makeScale(a, 1, b).setPosition(0, YALU.water, 0), () => {
    k.lathe("render#5d574b", [[1.13, -3], [1.12, 0.55], [1.03, 0.62]], 0, 0, 0, { sides: 40 });
    k.lathe("concrete#7f7767", [[1.035, 0.55], [0.99, 1.9]], 0, 0, 0, { sides: 40 });
    k.lathe(stone, [[0.99, 1.9], [0.93, h - 1.25], [1.0, h - 1.2], [1.0, h - 0.75], [1.05, h - 0.7], [1.05, h - 0.05], [0, h - 0.05]], 0, 0, 0, { sides: 40 });
  });
  for (const s of [-1, 1]) k.box("army#5a4f45", 1, 0.5, 1.3, s * HALF, YALU.water + h - 0.08, 0, { bevel: 0.03 });
}

export function approachBay(k: Kit) {
  const { deck } = YALU;
  const len = 13;
  for (const x of [-4.2, -1.4, 1.4, 4.2]) {
    k.box(STEEL, 0.06, 1.5, len, x, deck - 1.75, 0, { bevel: 0 });
    for (const y of [deck - 1.8, deck - 0.28]) k.box(STEEL_B, 0.5, 0.05, len, x, y, 0, { bevel: 0 });
    for (let z = -len / 2 + 0.6; z < len / 2; z += 1.4) k.box(STEEL_B, 0.36, 1.44, 0.03, x, deck - 1.72, z, { bevel: 0 });
  }
  k.box("concrete#8f897b", 11.6, 0.28, len, 0, deck - 0.24, 0, { bevel: 0.02 });
  k.box("asphalt#77716a", 4.6, 0.06, len, -2.35, deck + 0.02, 0, { bevel: 0 });
  rails(k, 2.65, len);
  for (const s of [-1, 1]) {
    k.box("concrete#9a9484", 0.3, 0.32, len, s * 5.65, deck, 0, { bevel: 0.02 });
    for (const y of [0.7, 1.1]) k.cyl("army#7a7166", 0.035, len, s * 5.65, deck + y, 0, { axis: "z", sides: 8 });
    for (let z = -len / 2 + 0.8; z < len / 2; z += 1.6) k.box("army#7a7166", 0.08, 0.95, 0.08, s * 5.65, deck + 0.2, z, { bevel: 0.006 });
  }
  k.box("aged#a99f8b", 11.4, 0.9, 1.9, 0, deck - 2.7, len / 2, { bevel: 0.05 });
  k.box("render#a89d86", 10.2, deck - 2.4, 1.5, 0, -0.3, len / 2, { bevel: 0.05 });
  k.box("render#8d8370", 10.9, 0.9, 2.1, 0, -0.3, len / 2, { bevel: 0.05 });
}

const BROKEN = "army#434a4e";
const BROKEN_B = "army#4a5155";
const bow = (i: number) => (i <= 0 || i >= PANELS ? YALU.chord : YALU.chord + 8.4 + 5.2 * Math.sin(((i - 1) / (PANELS - 2)) * Math.PI) ** 0.8);

function brokenFloor(k: Kit, z: number, len: number) {
  const { chord, deck } = YALU;
  k.box(BROKEN, 2 * HALF, 0.7, 0.3, 0, chord - 0.3, z + len / 2, { bevel: 0 });
  for (const x of [-3, -1, 1, 3]) k.box(BROKEN_B, 0.24, 0.45, len, x, chord + 0.2, z, { bevel: 0 });
  for (let i = 0, n = Math.round(len / 0.3); i < n; i++) k.box(["timber#7a6a58", "timber#6e6050", "timber#857462"][(i * 7) % 3]!, 8.6, 0.09, len / n - 0.012, 0, deck - 0.1, z - len / 2 + ((i + 0.5) * len) / n, { bevel: 0.006 });
}

function walkway(k: Kit, z: number, len: number) {
  const { deck } = YALU;
  const x = -HALF - 1.7;
  k.box("army#767c7c", 2.7, 0.08, len, x, deck - 0.08, z, { bevel: 0 });
  k.box(BROKEN, 2.9, 0.3, 0.22, x, deck - 0.4, z + len / 2, { bevel: 0 });
  const edge = x - 1.3;
  for (const [y, r] of [[1.12, 0.04], [0.12, 0.024]] as const) k.cyl("army#7e8483", r, len, edge, deck + y, z, { axis: "z", sides: 8 });
  for (let i = 0, n = Math.round(len / 0.14); i < n; i++) k.box("army#7e8483", i % 12 ? 0.018 : 0.06, i % 12 ? 0.98 : 1.14, i % 12 ? 0.018 : 0.06, edge, deck + (i % 12 ? 0.13 : 0), z - len / 2 + ((i + 0.5) * len) / n, { bevel: 0 });
}

function brokenSide(k: Kit, i: number, z0: number, z1: number, tear = 0) {
  const { chord } = YALU;
  const [a, b] = [bow(i), bow(i + 1)];
  for (const s of [-1, 1]) {
    const x = s * HALF;
    k.box(BROKEN, 0.5, 0.66, z0 - z1, x, chord - 0.33, (z0 + z1) / 2, { bevel: 0 });
    k.box(BROKEN_B, 0.7, 0.03, z0 - z1, x, chord + 0.33, (z0 + z1) / 2, { bevel: 0 });
    plated(k, BROKEN, [x, a, z0], [x, b, z1], 0.62, 0.6);
    if (i && !tear) laced(k, BROKEN_B, [x, chord, z0], [x, a, z0], 0.42, 0.42);
    if (i && i < PANELS - 1) laced(k, BROKEN_B, i < PANELS / 2 ? [x, a, z0] : [x, chord, z0], i < PANELS / 2 ? [x, chord, z1] : [x, b, z1], 0.46, 0.36);
    if (i > 1 && i < PANELS - 2) plated(k, BROKEN_B, i < PANELS / 2 ? [x, chord, z0] : [x, a, z0], i < PANELS / 2 ? [x, b, z1] : [x, chord, z1], 0.2, 0.2);
    gusset(k, BROKEN, x, chord + 0.45, z0, 1.7, 1.1);
    if (i) gusset(k, BROKEN, x, a - 0.2, z0, 1.6, 1);
  }
  if (i) {
    const face = new THREE.Vector3(0, 0, 1);
    laced(k, BROKEN, [-HALF, a - 0.2, z0], [HALF, a - 0.2, z0], 0.55, 0.3, face);
    laced(k, BROKEN_B, [-HALF, a - 2.2, z0], [HALF, a - 2.2, z0], 0.4, 0.26, face);
    for (const s of [-1, 1]) laced(k, BROKEN_B, [-s * HALF, a - 2.2, z0], [0, a - 0.3, z0], 0.26, 0.2, face);
    if (i < PANELS - 1) for (const s of [-1, 1]) plated(k, BROKEN_B, [-s * HALF, a, z0], [s * HALF, b, z1], 0.24, 0.2, new THREE.Vector3(0, 1, 0));
  }
}

export function brokenSpan(k: Kit) {
  for (let i = 0; i < PANELS; i++) {
    const z0 = YALU.span / 2 - i * PANEL;
    brokenSide(k, i, z0, z0 - PANEL);
    brokenFloor(k, z0 - PANEL / 2, PANEL);
    walkway(k, z0 - PANEL / 2, PANEL);
  }
}

export function tornSpan(k: Kit) {
  const { chord, deck } = YALU;
  const random = mulberry32(41);
  const last = 6;
  for (let i = 0; i < last; i++) {
    const z0 = YALU.span / 2 - i * PANEL;
    brokenSide(k, i, z0, z0 - PANEL);
    brokenFloor(k, z0 - PANEL / 2, PANEL);
    walkway(k, z0 - PANEL / 2, PANEL);
  }
  const end = YALU.span / 2 - last * PANEL;
  for (const s of [-1, 1]) {
    const x = s * HALF;
    laced(k, BROKEN, [x, chord, end], [x, bow(last) - 0.6, end], 0.46, 0.42);
    for (const [y, rise, long] of [[chord, -1.7, 6.5], [bow(last), -4.6, 5.2], [chord + 0.6, 2.6, 3.4]] as const) {
      const bend: V3[] = [[x, y, end], [x + 0.3 * s, y + rise * 0.25, end - long * 0.5], [x + (random() - 0.2) * s * 1.6, y + rise, end - long]];
      for (let i = 0; i < 2; i++) plated(k, "rust#4f4038", bend[i]!, bend[i + 1]!, 0.5 - i * 0.08, 0.42);
    }
  }
  for (let i = 0; i < 11; i++) {
    const x = -4.4 + i * 0.88;
    const [long, sag] = [1.6 + random() * 3.6, random() * 2.4];
    k.pipe("rust#4c3a31", [[x, chord + 0.2, end], [x + (random() - 0.5) * 0.8, chord + 0.1 - sag * 0.3, end - long * 0.6], [x + (random() - 0.5) * 1.6, chord - sag, end - long]], 0.05 + random() * 0.07, { sides: 6 });
  }
  for (const y of [0.35, 0.75, 1.15]) k.cyl("army#9a9f9d", 0.035, 2 * HALF - 0.8, 0, deck + y, end + 1.2, { axis: "x", sides: 8 });
  for (let x = -4.6; x <= 4.7; x += 1.15) k.box("army#9a9f9d", 0.06, 1.2, 0.06, x, deck, end + 1.2, { bevel: 0.006 });
}

export const tornEnd = YALU.span / 2 - 6 * PANEL;

export function trussFlag(k: Kit) {
  k.pipe("alu#c9c7bf", [[0, 0.3, 0], [-0.8, 2.7, 0]], 0.022, { sides: 7 });
  const [w, h] = [1.7, 1.13];
  const g = new THREE.PlaneGeometry(w, h, 14, 6);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w + 0.5;
    p.setXYZ(i, p.getX(i) * (0.86 - 0.12 * u), p.getY(i) - 0.62 * u * u, Math.sin(u * 7 + p.getY(i) * 2) * 0.13 * u);
  }
  g.computeVertexNormals();
  const back = g.clone();
  back.scale(-1, 1, 1);
  back.computeVertexNormals();
  k.geo("print_china_flag", g, new THREE.Matrix4().setPosition(-1.62, 2.02, 0.02), true);
  k.geo("print_china_flag", back.scale(-1, 1, -1), new THREE.Matrix4().setPosition(-1.62, 2.02, 0.01), true);
}

export function bridgeHead(k: Kit) {
  const { deck } = YALU;
  const stone = "block#b3a992";
  k.box(stone, 14.5, deck - 0.1, 7.5, -0.8, -0.05, 4.2, { bevel: 0.05 });
  for (let y = 0.8; y < deck - 0.4; y += 0.85) k.box("concrete#7d7464", 14.56, 0.04, 7.56, -0.8, y, 4.2, { bevel: 0 });
  k.box("block#c7bda6", 15, 0.4, 8, -0.8, deck - 0.4, 4.2, { bevel: 0.05 });
  for (const s of [-1, 1]) {
    k.box(stone, 2, 7.4, 2, s * 6 - 0.3, deck, 6.6, { bevel: 0.06 });
    k.box("block#c7bda6", 2.5, 0.5, 2.5, s * 6 - 0.3, deck + 7.4, 6.6, { bevel: 0.06 });
    k.box("block#c7bda6", 2.3, 0.6, 2.3, s * 6 - 0.3, deck, 6.6, { bevel: 0.05 });
  }
  k.box("block#c7bda6", 14.6, 1.5, 1.4, -0.3, deck + 5.3, 6.6, { bevel: 0.05 });
  k.print("print_yalu_broken_bridge", 6, 1.3, -0.3, deck + 6.05, 7.32);
  const steps = 32;
  for (let i = 0; i < steps; i++) k.box("block#bdb39c", 5.6, (deck * (i + 1)) / steps + 0.1, 0.36, -0.3, -0.1, 7.9 + (steps - i) * 0.35, { bevel: 0.012 });
  for (const s of [-1, 1]) {
    k.with(new THREE.Matrix4().makeRotationX(Math.atan2(deck, steps * 0.35)).setPosition(s * 3 - 0.3, deck / 2, 7.9 + steps * 0.175), () => {
      k.box(stone, 0.4, 0.5, 12.9, 0, -0.1, 0, { bevel: 0.03 });
      for (const y of [0.75, 1.15]) k.cyl("army#c9c7bd", 0.035, 12.6, 0, y, 0, { axis: "z", sides: 10 });
      for (let z = -6; z <= 6; z += 1.5) k.cyl("army#c9c7bd", 0.03, 0.85, 0, 0.32, z, { sides: 8 });
    });
    k.box("block#a89e87", 0.36, 2.4, 6, s * 3 - 0.3, -0.05, 11, { bevel: 0.03 });
  }
}

export function balustrade(k: Kit) {
  const len = 2.7;
  k.box("block#cbc2ad", 0.42, 1.08, 0.4, 0, 0, 0, { bevel: 0.018 });
  k.box("block#d3cab6", 0.52, 0.12, 0.5, 0, 1.08, 0, { bevel: 0.03 });
  k.box("block#bfb6a0", len - 0.42, 0.58, 0.26, len / 2, 0, 0, { bevel: 0.012 });
  k.box("block#cdc4b0", len - 0.4, 0.09, 0.36, len / 2, 0.58, 0, { bevel: 0.016 });
  k.cyl("army#8b8982", 0.055, len, len / 2, 0.93, 0, { axis: "x", sides: 14 });
  k.box("render#8e8676", len, 4.6, 0.7, len / 2, -4.7, -0.12, { bevel: 0 });
  k.box("block#b7ad97", len - 0.02, 0.32, 0.95, len / 2, -0.32, -0.14, { bevel: 0.02 });
  k.box("render#4e4a3f", len, 1.3, 0.74, len / 2, -4.7, -0.13, { bevel: 0 });
}

export function borderBoard(k: Kit) {
  k.box("block#cbc2ad", 0.7, 0.72, 0.36, 0, 0, 0, { bevel: 0.02 });
  k.with(new THREE.Matrix4().makeRotationX(-0.12).setPosition(0, 0.7, 0.02), () => {
    k.box("gloss#e9e7df", 1.42, 0.94, 0.05, 0, 0, 0, { bevel: 0.008 });
    k.print("print_drawn_yalu_border", 1.38, 0.9, 0, 0.47, 0.028);
  });
}

export function viewer(k: Kit) {
  k.cyl("army#6d7a80", 0.16, 0.05, 0, 0, 0, { sides: 20 });
  k.cyl("enamel#3f6e92", 0.055, 1.2, 0, 0.04, 0, { sides: 14 });
  k.box("enamel#3f6e92", 0.26, 0.3, 0.34, 0, 1.22, 0, { bevel: 0.05 });
  for (const s of [-1, 1]) {
    k.cyl("enamel#3f6e92", 0.055, 0.3, s * 0.065, 1.42, -0.24, { axis: "z", sides: 16, r2: 0.045 });
    k.cyl("plastic#17181a", 0.03, 0.07, s * 0.065, 1.42, 0.2, { axis: "z", sides: 12 });
  }
}

export function souvenirs(k: Kit) {
  k.box("fabric#7a2c28", 2.4, 0.72, 0.95, 0, 0, 0, { bevel: 0.02 });
  k.box("timber#8a7354", 2.46, 0.04, 1, 0, 0.72, 0, { bevel: 0.006 });
  const random = mulberry32(17);
  for (let i = 0; i < 34; i++) {
    const [x, z, pick] = [-1.1 + random() * 2.2, -0.38 + random() * 0.76, random()];
    if (pick < 0.4) k.box(["enamel#b3392c", "enamel#d9c48a", "enamel#3d6a8c", "enamel#d6d2c6"][i % 4]!, 0.14, 0.03 + random() * 0.05, 0.2, x, 0.76, z, { bevel: 0.004, ry: random() * 3 });
    else if (pick < 0.75) k.cyl(["gloss#d9d4c4", "gloss#a8322a", "gloss#3f6b56"][i % 3]!, 0.035, 0.1 + random() * 0.09, x, 0.76, z, { sides: 12 });
    else k.box("fabric#b5382f", 0.2, 0.012, 0.13, x, 0.76, z, { bevel: 0.002, ry: random() * 3 });
  }
  k.cyl("alu#c9c7bf", 0.022, 2.5, 1.35, 0, -0.2, { sides: 10 });
  k.lathe("fabric#b8412f", [[1.5, 2.08], [1.48, 2.14], [0.7, 2.4], [0, 2.55]], 1.35, 0, -0.2, { sides: 8 });
  k.lathe("fabric#5f2119", [[0, 2.5], [0.7, 2.36], [1.48, 2.1]], 1.35, 0, -0.2, { sides: 8 });
  chair(k, 0.4, -0.95, 0.2);
}

export function lorry(k: Kit, box: string, cab: string) {
  const black = "rubber#1d1c1b";
  k.box("army#2f2d2b", 0.9, 0.24, 11.6, 0, 0.92, 1.6, { bevel: 0.02 });
  for (const z of [-3.5, -1.0, 0.25, 5.0, 6.2]) for (const s of [-1, 1]) {
    k.cyl(black, 0.5, z === -3.5 ? 0.3 : 0.56, s * (z === -3.5 ? 1.02 : 0.93), 0.5, z, { axis: "x", sides: 22, bevel: 0.05 });
    k.cyl("army#8d877c", 0.27, 0.02, s * (z === -3.5 ? 1.18 : 1.215), 0.5, z, { axis: "x", sides: 16 });
  }
  k.box(cab, 2.46, 1.25, 2.1, 0, 0.72, -3.95, { bevel: 0.09 });
  k.wall(cab, -1.23, -2.98, 1.23, -2.98, 1.95, 1.55, 0.08);
  for (const s of [-1, 1]) {
    k.with(new THREE.Matrix4().makeRotationY((s * Math.PI) / 2).setPosition(s * 1.2, 1.95, -3.95), () => k.wall(cab, -1.02, 0, 1.02, 0, 0, 1.55, 0.07, [{ u0: 0.35, u1: 1.7, v0: 0.12, v1: 0.95 }]));
    k.box("plastic#232323", 0.12, 0.6, 0.24, s * 1.45, 2.3, -5.1, { bevel: 0.03 });
    k.box("glow1.4#ffeccc", 0.34, 0.18, 0.04, s * 0.85, 1.0, -5.02, { bevel: 0.01 });
    k.sheet("glass#c9d6d2", 1.35, 0.85, s * 1.21, 2.5, -3.95, { ry: Math.PI / 2 });
    k.box("army#8f8a7e", 0.6, 0.55, 1.3, s * 0.95, 0.55, -2, { bevel: 0.05 });
  }
  k.box(cab, 2.46, 0.6, 0.09, 0, 2.95, -4.98, { bevel: 0.03 });
  k.box(cab, 2.46, 0.1, 2.05, 0, 3.45, -3.97, { bevel: 0.04 });
  k.sheet("glass#c9d6d2", 2.3, 1, 0, 2.45, -4.99);
  for (let i = 0; i < 4; i++) k.box("plastic#26262a", 1.7, 0.07, 0.05, 0, 0.98 + i * 0.16, -5.02, { bevel: 0.01 });
  k.shaded(INDOORS, () => {
    for (const x of [-0.6, 0.6]) k.box("fabric#4a4742", 0.55, 1.1, 0.5, x, 1.9, -3.5, { bevel: 0.08 });
    k.box("plastic#2c2c2e", 2.2, 0.35, 0.4, 0, 1.92, -4.7, { bevel: 0.05 });
  });
  k.box(box, 2.4, 2.5, 9.6, 0, 1.2, 2.75, { bevel: 0.01 });
  for (const s of [-1, 1]) for (let z = -1.75; z < 7.4; z += 0.3) k.box(box, 0.04, 2.3, 0.15, s * 1.215, 1.3, z, { bevel: 0.01 });
  for (const s of [-1, 1]) for (const z of [-2.02, 7.52]) k.box(box, 0.14, 2.62, 0.14, s * 1.18, 1.16, z, { bevel: 0.01 });
  for (const s of [-1, 1]) for (const y of [1.16, 3.68]) k.box(box, 0.12, 0.12, 9.6, s * 1.19, y, 2.75, { bevel: 0.01 });
  for (const x of [-0.5, -0.2, 0.2, 0.5]) k.cyl("army#a5a197", 0.022, 2.3, x, 1.3, 7.62, { sides: 6 });
}

function windowUnit(k: Kit, w: number, h: number, x: number, y: number, z: number, trim: string, random: () => number, across = 2) {
  k.shaded([0.5, 0.48, 0.45], () => k.sheet(["plaster#c2b79e", "plaster#9fa8a4", "plaster#b9a88c", "fabric#c6bca4", "plaster#77787a"][Math.floor(random() * 5)]!, w, h, x, y + h / 2, z + 0.012));
  if (random() < 0.4) k.shaded([0.8, 0.77, 0.72], () => void k.box(["fabric#d8d0bd", "fabric#a98d78", "fabric#8fa0a8"][Math.floor(random() * 3)]!, w * (0.2 + random() * 0.25), h, 0.01, x + (random() < 0.5 ? -1 : 1) * w * 0.32, y, z + 0.02, { bevel: 0 }));
  k.sheet("glassDark#7d9aa6", w, h, x, y + h / 2, z + 0.05);
  for (const s of [-1, 1]) k.box(trim, 0.09, h, 0.12, x + s * (w / 2), y, z + 0.05, { bevel: 0 });
  for (const v of [0, h]) k.box(trim, w + 0.09, 0.09, 0.14, x, y + v - 0.045, z + 0.05, { bevel: 0 });
  for (let i = 1; i < across; i++) k.box(trim, 0.05, h, 0.09, x - w / 2 + (i * w) / across, y, z + 0.05, { bevel: 0 });
}

export interface TowerBlock { w: number; d: number; floors: number; wall: string; accent: string; ground?: string; crown?: "curve" | "house" | "flat"; seed?: number }

export function highrise(k: Kit, o: TowerBlock) {
  const random = mulberry32(o.seed ?? 3);
  const [storey, foot] = [3, 4.6];
  const trim = "enamel#d9dbd6";
  const top = foot + o.floors * storey;
  k.box(o.wall, o.w, top, o.d, 0, 0, 0, { bevel: 0 });
  k.box(o.ground ?? "tiles#9b9184", o.w + 0.5, foot, o.d + 0.5, 0, 0, 0, { bevel: 0.03 });
  k.box("concrete#a59e8f", o.w + 0.9, 0.35, o.d + 0.9, 0, foot, 0, { bevel: 0.03 });
  for (const [turn, along, deep] of [[0, o.w, o.d], [Math.PI / 2, o.d, o.w], [Math.PI, o.w, o.d], [-Math.PI / 2, o.d, o.w]] as const)
    k.with(new THREE.Matrix4().makeRotationY(turn).multiply(new THREE.Matrix4().makeTranslation(0, 0, deep / 2)), () => {
      const bays = Math.max(2, Math.round(along / 3.9));
      const pitch = along / bays;
      for (let b = 0; b < bays; b++) {
        const x = (b + 0.5) * pitch - along / 2;
        const bulge = (b + (bays % 2 ? 0 : b < bays / 2 ? 0 : 1)) % 2 === 0;
        if (bulge) {
          k.box(o.wall, pitch * 0.86, top - foot - 0.4, 1.1, x, foot + 0.35, 0.45, { bevel: 0.02 });
          for (const s of [-1, 1]) k.box(o.accent, 0.3, top - foot + 1, 1.3, x + s * pitch * 0.43, foot + 0.35, 0.5, { bevel: 0.02 });
        }
        windowUnit(k, pitch * 0.8, 3, x, 0.6, 0.27, "enamel#8d8a80", random, 3);
        for (let f = 0; f < o.floors; f++) {
          const y = foot + 0.35 + f * storey;
          if (bulge) {
            windowUnit(k, pitch * 0.78, 1.65, x, y + 0.95, 1.0, trim, random, 3);
            k.box(o.accent, pitch * 0.86, 0.16, 0.14, x, y + 0.02, 1.02, { bevel: 0 });
          } else {
            windowUnit(k, Math.min(1.8, pitch * 0.55), 1.5, x, y + 0.95, 0, trim, random, 2);
            if (random() < 0.4) k.box("enamel#c4c3ba", 0.8, 0.55, 0.32, x + pitch * 0.2, y + 0.25, 0.2, { bevel: 0.02 });
          }
        }
      }
    });
  k.box(o.accent, o.w + 0.5, 1.2, o.d + 0.5, 0, top, 0, { bevel: 0.03 });
  k.box(o.wall, o.w * 0.42, 5, o.d * 0.6, 0, top, 0, { bevel: 0.03 });
  k.box("tin#8d9599", o.w * 0.46, 0.3, o.d * 0.66, 0, top + 5, 0, { bevel: 0.03 });
  if (o.crown === "curve") {
    const shape = new THREE.Shape();
    shape.moveTo(-o.w / 2, 0);
    shape.quadraticCurveTo(0, 13, o.w / 2, 4);
    shape.lineTo(o.w / 2, 3.2);
    shape.quadraticCurveTo(0, 11.8, -o.w / 2 + 0.6, 0);
    for (const s of [-1, 1]) k.extrude(o.accent, shape, 0.6, { bevel: 0, matrix: new THREE.Matrix4().makeTranslation(0, top + 1.2, s * o.d * 0.42) });
    for (let x = -o.w / 2 + 2; x < o.w / 2; x += 2.6) k.box(o.accent, 0.25, 1.6 + 6.4 * Math.sin(((x / o.w + 0.5) * Math.PI) / 1.25), 0.25, x, top + 1.2, o.d * 0.42, { bevel: 0 });
  } else if (o.crown === "house") for (const s of [-1, 1]) k.at(s * o.w * 0.32, 0, 0, 0, () => hipRoof(k, o.w * 0.34, o.d * 0.9, top + 1.2, 3.6, "roofTile#8f4b3a"));
}

export function sinuijuDisc(k: Kit) {
  const [r, d, storey] = [24, 11, 3.1];
  const random = mulberry32(77);
  const shape = new THREE.Shape();
  shape.absarc(0, r - 4, r, 0, Math.PI * 2, false);
  k.extrude("render#c98a4b", shape, d, { bevel: 0, curveSegments: 48, matrix: new THREE.Matrix4().makeTranslation(0, 0, -d / 2) });
  const rim = new THREE.Shape();
  rim.absarc(0, r - 4, r + 0.5, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, r - 4, r - 1.2, 0, Math.PI * 2, true);
  rim.holes.push(hole);
  k.extrude("render#d7c29c", rim, d + 0.8, { bevel: 0, curveSegments: 48, matrix: new THREE.Matrix4().makeTranslation(0, 0, -d / 2 - 0.4) });
  for (const turn of [0, Math.PI])
    k.at(0, 0, 0, turn, () => {
      for (let y = 1; y < 2 * r - 8; y += storey) {
        const half = Math.sqrt(Math.max(0, (r - 2) ** 2 - (y + 0.8 - (r - 4)) ** 2));
        for (let x = -Math.floor(half / 3.2) * 3.2; x <= half - 0.8; x += 3.2) windowUnit(k, 2.1, 1.6, x, y, d / 2, "enamel#d5cdbb", random);
      }
    });
}

export function floatingRestaurant(k: Kit) {
  const red = "enamel#8f2f22";
  const tiers = [[30, 20], [27, 17.5], [22, 14.5], [16.5, 11.5], [11, 8.5]] as const;
  k.box("concrete#8c8678", 34, 0.9, 24, 0, 1.4, 0, { bevel: 0.05 });
  for (let x = -15; x <= 15; x += 5) for (const z of [-10.5, -3.5, 3.5, 10.5]) k.cyl("concrete#756e60", 0.45, 6, x, -4.6, z, { sides: 16 });
  let y = 2.3;
  for (const [i, [w, d]] of tiers.entries()) {
    k.at(0, y, 0, 0, () => {
      const top = facade(k, { w: w - 4, d: d - 4, floors: 1, storey: 3.5, bay: 2.6, wall: "render#cfae78", trim: red, window: { w: 2, h: 2.2, sill: 0.7, panes: [4, 3] }, curtains: ["fabric#b8412f"], drawn: 0.3, lit: 0.8, seed: 400 + i });
      for (const s of [-1, 1]) for (let x = -w / 2 + 0.7; x <= w / 2 - 0.6; x += (w - 1.4) / Math.round((w - 1.4) / 3.2)) {
        k.cyl(red, 0.17, top, x, 0, s * (d / 2 - 0.7), { sides: 14 });
        k.box("enamel#3b6a55", 0.9, 0.3, 0.16, x, top - 0.5, s * (d / 2 - 0.7), { bevel: 0.02 });
      }
      for (const s of [-1, 1]) for (let z = -d / 2 + 3.6; z < d / 2 - 2; z += 3.4) k.cyl(red, 0.17, top, s * (w / 2 - 0.7), 0, z, { sides: 14 });
      for (const s of [-1, 1]) {
        k.box(red, w - 1.4, 0.1, 0.12, 0, 0.95, s * (d / 2 - 0.7), { bevel: 0.01 });
        k.box(red, 0.12, 0.1, d - 1.4, s * (w / 2 - 0.7), 0.95, 0, { bevel: 0.01 });
        for (let x = -w / 2 + 1; x < w / 2 - 1; x += 0.42) k.box(red, 0.05, 0.9, 0.05, x, 0.05, s * (d / 2 - 0.7), { bevel: 0 });
      }
      hipRoof(k, w + 2.2, d + 2.2, top - 0.1, i === tiers.length - 1 ? 4 : 1.7, "roofTile#c08a34");
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.pipe("roofTile#c08a34", [[sx * (w / 2 - 0.4), top + 0.75, sz * (d / 2 - 0.4)], [sx * (w / 2 + 1), top + 0.12, sz * (d / 2 + 1)], [sx * (w / 2 + 1.7), top + 0.75, sz * (d / 2 + 1.7)]], 0.12, { sides: 7 });
    });
    y += 4.3;
  }
}

export function tourBoat(k: Kit, o: { length?: number; stripe?: string } = {}) {
  const L = o.length ?? 26;
  const B = 6;
  const stripe = o.stripe ?? "enamel#2d5f94";
  const [white, rail] = ["enamel#dfddd4", "enamel#c9a45a"];
  const hull = (inset: number) => {
    const s = new THREE.Shape();
    s.moveTo(-L / 2 + inset, -B / 2 + inset);
    s.lineTo(L * 0.26, -B / 2 + inset);
    s.quadraticCurveTo(L * 0.42, -B * 0.4 + inset, L / 2 - inset * 2, 0);
    s.quadraticCurveTo(L * 0.42, B * 0.4 - inset, L * 0.26, B / 2 - inset);
    s.lineTo(-L / 2 + inset, B / 2 - inset);
    s.closePath();
    return s;
  };
  const slab = (mat: string, y: number, h: number, inset: number) => k.extrude(mat, hull(inset), h, { bevel: 0, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, y, 0) });
  slab("enamel#6d2a22", -0.9, 1, 0.35);
  slab(white, 0.1, 1.3, 0.1);
  slab(stripe, 1.05, 0.22, 0.03);
  slab("army#77766d", 1.4, 0.06, 0);
  const deck = (y: number, h: number, from: number, to: number, side: number) => {
    const n = Math.round((to - from) / 1.9);
    const step = (to - from) / n;
    const holes = Array.from({ length: n }, (_, i) => ({ u0: i * step + 0.25, u1: (i + 1) * step - 0.25, v0: 0.85, v1: h - 0.45 }));
    for (const s of [-1, 1]) {
      k.at((from + to) / 2, y, s * side, 0, () => k.wall(white, -(to - from) / 2, 0, (to - from) / 2, 0, 0, h, 0.08, holes));
      for (const q of holes) k.sheet("glass#c9d6d2", q.u1 - q.u0, q.v1 - q.v0, from + (q.u0 + q.u1) / 2, y + (q.v0 + q.v1) / 2, s * side);
      for (const x of [from, to]) if (s > 0) k.at(x, y, 0, Math.PI / 2, () => k.wall(white, -side, 0, side, 0, 0, h, 0.08, [{ u0: 0.5, u1: 2 * side - 0.5, v0: 0.85, v1: h - 0.45 }]));
    }
    k.box("timber#8a7458", to - from, 0.05, 2 * side, (from + to) / 2, y, 0, { bevel: 0 });
    k.box(white, to - from + 0.8, 0.12, 2 * side + 0.7, (from + to) / 2, y + h, 0, { bevel: 0.03 });
    for (let x = from + 1; x < to - 0.8; x += 1.05) for (const s of [-1, 1]) {
      k.box("plastic#3b617f", 0.46, 0.08, side * 0.72, x, y + 0.42, s * side * 0.55, { bevel: 0.02 });
      k.box("plastic#3b617f", 0.07, 0.5, side * 0.72, x - 0.22, y + 0.46, s * side * 0.55, { bevel: 0.02, rz: 0.1 });
    }
    k.box("glow2.2#ffe9c8", to - from - 1, 0.04, 0.12, (from + to) / 2, y + h - 0.06, 0, { bevel: 0 });
  };
  deck(1.46, 2.35, -L * 0.42, L * 0.24, B / 2 - 0.55);
  const upper = 3.95;
  const railing = (x0: number, z0: number, x1: number, z1: number) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.1));
    for (const y of [0.4, 0.72, 1.05]) k.pipe(rail, [[x0, upper + y, z0], [x1, upper + y, z1]], y > 1 ? 0.03 : 0.018, { sides: 7 });
    for (let i = 0; i <= n; i++) k.pipe(rail, [[x0 + ((x1 - x0) * i) / n, upper, z0 + ((z1 - z0) * i) / n], [x0 + ((x1 - x0) * i) / n, upper + 1.05, z0 + ((z1 - z0) * i) / n]], 0.022, { sides: 6 });
  };
  const edge = B / 2 - 0.35;
  for (const s of [-1, 1]) railing(-L * 0.43, s * edge, L * 0.25, s * edge);
  railing(-L * 0.43, -edge, -L * 0.43, edge);
  railing(L * 0.25, -edge, L * 0.25, edge);
  k.at(L * 0.14, upper, 0, 0, () => {
    for (const s of [-1, 1]) {
      k.at(0, 0, s * 1.35, 0, () => k.wall(white, -1.5, 0, 1.5, 0, 0, 2.2, 0.07, [{ u0: 0.3, u1: 2.7, v0: 0.95, v1: 1.8 }]));
      k.at(s * 1.5, 0, 0, Math.PI / 2, () => k.wall(white, -1.35, 0, 1.35, 0, 0, 2.2, 0.07, [{ u0: 0.2, u1: 2.5, v0: 0.95, v1: 1.8 }]));
      k.sheet("glass#c9d6d2", 2.4, 0.85, 0, 1.38, s * 1.35);
      k.sheet("glass#c9d6d2", 2.3, 0.85, s * 1.5, 1.38, 0, { ry: Math.PI / 2 });
    }
    k.box(white, 3.5, 0.1, 3.2, 0, 2.2, 0, { bevel: 0.03 });
    k.pipe("army#a8a69c", [[0, 2.3, 0], [0, 4.6, 0]], 0.04, { sides: 8 });
    k.box("army#a8a69c", 0.1, 0.12, 1.5, 0, 4, 0, { bevel: 0.02 });
  });
  for (const x of [-L * 0.36, -L * 0.14, L * 0.04]) for (const s of [-1, 1]) k.pipe(white, [[x, upper, s * edge], [x, upper + 2.25, s * edge]], 0.04, { sides: 8 });
  k.box("sheeting#5f7f9a", L * 0.44, 0.08, B - 0.3, -L * 0.16, upper + 2.25, 0, { bevel: 0.01 });
  for (let x = -L * 0.38; x < 0; x += 1.2) k.box("plastic#b5482f", 0.5, 0.42, B * 0.55, x, upper + 0.02, 0, { bevel: 0.03 });
  for (const s of [-1, 1]) for (const x of [-L * 0.34, -L * 0.12, L * 0.12]) {
    k.geo("enamel#d8562c", new THREE.TorusGeometry(0.3, 0.07, 8, 20), new THREE.Matrix4().makeTranslation(x, upper + 0.6, s * (edge + 0.08)));
    k.geo("rubber#1c1b1a", new THREE.TorusGeometry(0.36, 0.13, 8, 18), new THREE.Matrix4().makeTranslation(x + 1.4, 0.75, s * (B / 2 + 0.06)));
  }
  k.pipe("alu#c9c7bf", [[-L * 0.47, 1.4, 0], [-L * 0.49, 4.6, 0]], 0.03, { sides: 7 });
  for (const s of [0, Math.PI]) k.print("print_china_flag", 1.5, 1, -L * 0.49 - 0.78, 4, s ? -0.01 : 0.01, { ry: s });
}

export function barge(k: Kit, seed = 1) {
  const random = mulberry32(seed);
  const [L, B] = [30, 6.4];
  const s = new THREE.Shape();
  s.moveTo(-L / 2, -B / 2);
  s.lineTo(L * 0.4, -B / 2);
  s.quadraticCurveTo(L * 0.49, -B * 0.4, L / 2, 0);
  s.quadraticCurveTo(L * 0.49, B * 0.4, L * 0.4, B / 2);
  s.lineTo(-L / 2, B / 2);
  s.closePath();
  k.extrude("rust#6a4a3a", s, 1.9, { bevel: 0.05, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, -0.7, 0) });
  k.extrude("rust#8a6a52", s, 0.16, { bevel: 0.03, matrix: new THREE.Matrix4().makeScale(1.015, 1, 1.03).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).setPosition(0, 1.1, 0) });
  for (const [x, r] of [[-3.5, 3.1], [1.5, 3.5], [6.5, 3]] as const) k.with(new THREE.Matrix4().makeScale(1.25, 1, 0.84).setPosition(x, 1.1, 0), () => void k.lathe("sand#9a8a6c", [[r, 0], [r * 0.72, 0.75], [r * 0.4, 1.6 + random() * 0.3], [r * 0.12, 2.2], [0, 2.3]], 0, 0, 0, { sides: 26 }));
  k.at(-L / 2 + 4, 1.2, 0, 0, () => {
    const top = facade(k, { w: 4.6, d: 4.2, floors: 1, storey: 2.6, bay: 1.5, wall: "peeling#a9b0a4", trim: "enamel#8f8b7e", window: { w: 0.8, h: 0.8, sill: 1.2, panes: [1, 1] }, seed, depth: 0.8, doors: [{ side: "e", x: 0.8, w: 0.8, h: 2 }] });
    k.box("tin#7a8488", 5.2, 0.12, 4.8, 0, top, 0, { bevel: 0.02 });
    k.pipe("rust#5f4a3a", [[-1.2, top, 1], [-1.2, top + 2.2, 1]], 0.12, { sides: 10 });
    k.pipe("army#8a8578", [[1.4, top, 0], [1.4, top + 4, 0]], 0.04, { sides: 7 });
    for (const q of [0, Math.PI]) k.print("print_drawn_yalu_dprk", 1.2, 0.6, 1.4 - 0.64, top + 3.6, q ? -0.01 : 0.01, { ry: q });
  });
}

export function freighter(k: Kit) {
  const [L, B] = [62, 10];
  const hull = (scale: number) => {
    const s = new THREE.Shape();
    s.moveTo(-L / 2, -B * 0.42 * scale);
    s.lineTo(-L * 0.42, (-B / 2) * scale);
    s.lineTo(L * 0.3, (-B / 2) * scale);
    s.quadraticCurveTo(L * 0.44, -B * 0.42 * scale, L / 2, 0);
    s.quadraticCurveTo(L * 0.44, B * 0.42 * scale, L * 0.3, (B / 2) * scale);
    s.lineTo(-L * 0.42, (B / 2) * scale);
    s.lineTo(-L / 2, B * 0.42 * scale);
    s.closePath();
    return s;
  };
  const slab = (mat: string, y: number, h: number, scale: number) => k.extrude(mat, hull(scale), h, { bevel: 0, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, y, 0) });
  slab("rust#7a3b30", -1, 2.4, 0.97);
  slab("rust#3d4248", 1.4, 2.4, 1);
  slab("rust#8a7a68", 3.8, 0.12, 1.01);
  const bow = new THREE.Shape();
  bow.moveTo(L * 0.3, -B / 2);
  bow.quadraticCurveTo(L * 0.45, -B * 0.42, L * 0.525, 0);
  bow.quadraticCurveTo(L * 0.45, B * 0.42, L * 0.3, B / 2);
  bow.closePath();
  k.extrude("rust#3d4248", bow, 1.7, { bevel: 0, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 3.9, 0) });
  for (const s of [-1, 1]) for (const h of [0.5, 1]) k.cyl("steel#b8b5a8", 0.025, L * 0.62, -L * 0.02, 3.9 + h, s * (B / 2 - 0.1), { axis: "x", sides: 6 });
  k.print("print_drawn_yalu_dprk", 2.2, 1.1, -L / 2 - 1.2, 8, 0.01);
  k.print("print_drawn_yalu_dprk", 2.2, 1.1, -L / 2 - 1.2, 8, -0.01, { ry: Math.PI });
  k.pipe("steel#a09c8c", [[-L / 2, 3.9, 0], [-L / 2 - 0.1, 8.7, 0]], 0.05, { sides: 7 });
  for (const x of [-6, 8, 20]) {
    k.box("rust#7d5a48", 12, 1.2, 6.6, x, 3.9, 0, { bevel: 0.05 });
    k.box("tin#7f8a86", 12.3, 0.16, 6.9, x, 5.1, 0, { bevel: 0.03 });
  }
  for (const x of [1, 14.2]) {
    k.pipe("rust#b7a887", [[x, 3.9, 0], [x, 14, 0]], 0.26, { sides: 10 });
    for (const s of [-1, 1]) k.pipe("rust#b7a887", [[x, 6.2, 0], [x + s * 6.5, 12.6, 0.4 * s]], 0.12, { sides: 8 });
  }
  let y = 3.9;
  for (const [i, [w, d]] of ([[12, 8.8], [10.4, 8.2], [6.4, 9]] as const).entries()) {
    k.at(-23, y, 0, 0, () => {
      facade(k, { w, d, floors: 1, storey: 2.6, bay: 1.7, wall: "peeling#d2d0c4", trim: "enamel#a39f90", window: { w: 0.8, h: 0.8, sill: 1.2, panes: [1, 1] }, seed: 500 + i, depth: 1.4, lit: 0.2 });
      k.box("army#a09c8c", w + 1.4, 0.12, d + 1.2, 0, 2.6, 0, { bevel: 0.02 });
      for (const s of [-1, 1]) for (const h of [0.5, 1]) k.cyl("army#b8b5a8", 0.025, w + 1.3, 0, 2.6 + h, s * (d / 2 + 0.55), { axis: "x", sides: 6 });
    });
    y += 2.72;
  }
  k.at(-28, 0, 0, 0, () => {
    k.lathe("rust#2f3b45", [[1.3, 3.9], [1.1, 12.4], [0, 12.4]], 0, 0, 0, { sides: 20 });
    k.lathe("enamel#a3382c", [[1.2, 10], [1.16, 11.4]], 0, 0, 0, { sides: 20 });
  });
  k.pipe("army#a09c8c", [[-23, y, 0], [-23, y + 6, 0]], 0.12, { sides: 8 });
}

export function shoreCrane(k: Kit) {
  const mat = "army#4b4a40";
  for (const [x, z] of [[-2.4, -2.4], [2.4, -2.4], [2.4, 2.4], [-2.4, 2.4]] as const) laced(k, mat, [x, 0, z], [x * 0.5, 9, z * 0.5], 0.4, 0.4);
  k.box(mat, 3.6, 0.4, 3.6, 0, 9, 0, { bevel: 0.03 });
  k.box("peeling#8e9a86", 2.8, 2.6, 4.2, -0.6, 9.4, 0, { bevel: 0.04 });
  k.sheet("glassDark#7d9aa6", 3, 1.1, 0.83, 11, 0, { ry: Math.PI / 2 });
  for (const s of [-1, 1]) laced(k, mat, [1, 10, s * 0.8], [17, 24, s * 0.25], 0.5, 0.35, new THREE.Vector3(0, 0, 1));
  for (let i = 1; i < 10; i++) k.pipe(mat, [[1 + i * 1.6, 10 + i * 1.4, -0.8 + i * 0.055], [1 + i * 1.6, 10 + i * 1.4, 0.8 - i * 0.055]], 0.05, { sides: 6 });
  k.pipe("army#3b3a36", [[-1.5, 13.6, 0], [17, 24, 0]], 0.03, { sides: 5 });
  k.pipe("army#3b3a36", [[17, 24, 0], [17, 6, 0]], 0.03, { sides: 5 });
}

export function millShed(k: Kit, w: number, d: number, seed: number, wall = "aged#a59c86", roof = "sheeting#7c8f95") {
  const top = facade(k, { w, d, floors: 1, storey: 7, bay: 4.4, wall, trim: "enamel#8d938b", window: { w: 2.6, h: 3.4, sill: 2, panes: [4, 5] }, depth: 4, seed, lit: 0.15, doors: [{ side: "s", x: w * 0.3, w: 3.6, h: 4.2 }] });
  const rise = d * 0.2;
  for (const s of [-1, 1]) k.box(roof, w + 1, 0.12, Math.hypot(d / 2 + 0.7, rise), 0, top + rise / 2, s * (d / 4 + 0.17), { rx: s * Math.atan2(rise, d / 2 + 0.7), bevel: 0 });
  for (const s of [-1, 1]) {
    const g = new THREE.Shape();
    g.moveTo(-d / 2, 0);
    g.lineTo(d / 2, 0);
    g.lineTo(0, rise);
    k.extrude(wall, g, 0.26, { bevel: 0, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(s * (w / 2) - 0.13, top, 0) });
  }
}

export function chimney(k: Kit, h: number, r: number) {
  k.lathe("brick#8d6250", [[r * 1.25, -0.5], [r * 1.2, 3], [r, 3.2], [r * 0.62, h], [0, h]], 0, 0, 0, { sides: 32 });
  for (const f of [0.86, 0.93, 0.985]) k.cyl("concrete#8a8272", r * (1 - 0.38 * f) + 0.14, 0.4, 0, h * f, 0, { sides: 32 });
  for (let y = 4; y < h - 1; y += 1.1) k.box("rust#5e4a3c", 0.5, 0.05, 0.05, 0, y, r * (1 - (0.38 * y) / h) + 0.14, { bevel: 0 });
}

export function riverPost(k: Kit) {
  k.box("concrete#8f8879", 2.8, 0.5, 2.8, 0, -0.35, 0, { bevel: 0.03 });
  const top = facade(k, { w: 2.2, d: 2.2, floors: 1, storey: 2.6, bay: 1.5, wall: "whitewash#d8d5c8", trim: "enamel#6f7a6c", window: { w: 0.8, h: 0.75, sill: 1.2, panes: [2, 1] }, depth: 0.5, seed: 9, doors: [{ side: "n", x: 0, w: 0.75, h: 1.95 }] });
  k.box("concrete#a8a292", 2.9, 0.16, 2.9, 0, top, 0, { bevel: 0.03 });
}

export function registerYaluPrints() {
  const dprk = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => {
    c.fillStyle = "#1f4fa3";
    c.fillRect(x, y, w, h);
    c.fillStyle = "#f3f3ef";
    c.fillRect(x, y + h * 0.17, w, h * 0.66);
    c.fillStyle = "#cf2430";
    c.fillRect(x, y + h * 0.21, w, h * 0.58);
    c.fillStyle = "#f3f3ef";
    c.beginPath();
    c.arc(x + w * 0.35, y + h / 2, h * 0.23, 0, 7);
    c.fill();
    star(c, x + w * 0.35, y + h / 2, h * 0.21, "#cf2430");
  };
  const star = (c: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string) => {
    c.fillStyle = colour;
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const [a, q] = [-Math.PI / 2 + (i * Math.PI) / 5, i % 2 ? r * 0.382 : r];
      c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    c.closePath();
    c.fill();
  };
  drawnKey("yalu_dprk", { w: 1.2, h: 0.6, pxPerM: 300, roughness: 0.8, draw: (c, w, h) => dprk(c as unknown as CanvasRenderingContext2D, 0, 0, w, h) });
  drawnKey("yalu_border", {
    w: 1.38,
    h: 0.9,
    pxPerM: 900,
    roughness: 0.35,
    draw(pen, w, h) {
      const c = pen as unknown as CanvasRenderingContext2D;
      c.fillStyle = "#e4e6e4";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#d3202a";
      c.fillRect(w * 0.02, h * 0.03, w * 0.47, h * 0.56);
      star(c, w * 0.1, h * 0.17, h * 0.09, "#ffd72e");
      for (const [x, y] of [[0.175, 0.08], [0.2, 0.14], [0.2, 0.21], [0.175, 0.27]] as const) star(c, w * x, h * y, h * 0.03, "#ffd72e");
      dprk(c, w * 0.51, h * 0.03, w * 0.47, h * 0.56);
      text(pen, "中朝边境·丹东鸭绿江", w / 2, h * 0.79, h * 0.2, { align: "center", colour: "#a81e22", weight: 800, max: w * 0.94 });
    },
  });
}
