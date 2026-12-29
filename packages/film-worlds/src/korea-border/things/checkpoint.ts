import { fbm, mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import type { Kit } from "../kit";
import { clods, ridges } from "../land";
import { drawnKey } from "../prints";
import { pictogram, text } from "../signs";
import { chair, desk, flatRoof, locker, room } from "./build";
import { facade, type FacadeOptions } from "./facade";
import { floodlight, hipRoof } from "./posts";

const smooth = THREE.MathUtils.smoothstep;

export const PORT = { water: -5.6, south: -34, north: -128, yard: 27, booth: 3, gate: -17, bridge: 4, newBridge: 44 } as const;

export const riverAt = (x: number) => (PORT.south + PORT.north) / 2 + 7 * Math.sin(x * 0.009) * smooth(Math.abs(x), 10, 90) + 5 * Math.sin(x * 0.0043 + 1) * smooth(Math.abs(x), 60, 260);
export const shoreAt = (x: number, z: number) => Math.abs(z - riverAt(x)) - 34 + 2 * Math.sin(x * 0.05);
export const north = (x: number, z: number) => z < riverAt(x);
export const yardAt = (x: number, z: number) => Math.min(1 - smooth(Math.abs(x), PORT.yard - 1, PORT.yard + 1), smooth(z, -33, -31), 1 - smooth(z, 31, 33));
export const approachAt = (x: number, z: number) => Math.max((1 - smooth(Math.abs(x), 5.2, 6.4)) * smooth(z, 28, 31), north(x, z) ? (1 - smooth(Math.abs(x), 4.4, 5.6)) * smooth(-z, 125, 128) * (1 - smooth(-z, 172, 176)) : 0);

function natural(x: number, z: number) {
  const shore = shoreAt(x, z);
  const small = clods(x, z, 51);
  if (shore < 0) {
    const bar = smooth(fbm(x * 0.024 + 9, z * 0.05, 3, 54), 0.5, 0.64);
    return PORT.water - 0.02 - 1.1 * smooth(-shore, 0, 9) + bar * 1.6 * smooth(-shore, 0, 6) + 0.14 * (noise2(x * 0.8, z * 0.8, 5) - 0.5);
  }
  const beach = PORT.water + 0.03 + 0.8 * smooth(shore, 0, 7);
  const bank = beach + 5 * smooth(shore, 5, 17) + small * 0.45 * smooth(shore, 2, 9);
  if (!north(x, z)) return bank + ridges(x, z, 560, 64) * 170 * smooth(z, 150, 560) + ridges(x + 300, z, 1500, 65) * 260 * smooth(z, 500, 2000) + 14 * smooth(Math.abs(x), 90, 300) * noise2(x / 90, z / 90, 66) * smooth(shore, 20, 90);
  const inland = shore - 17;
  const foot = 0.72 + 0.5 * noise2(x / 160, 4, 67);
  return bank + ridges(x + 80, z, 640, 68) * 165 * smooth(inland, 95 * foot, 520) + ridges(x, z, 1500, 69) * 270 * smooth(inland, 420, 2200) + 9 * smooth(inland, 70, 190);
}

export function checkpointHeight(x: number, z: number): number {
  const paved = Math.max(yardAt(x, z), approachAt(x, z));
  const town = smooth(z, 20, 32) * (1 - smooth(Math.abs(x), 80, 110)) * (1 - smooth(z, 150, 230));
  const road = smooth(z, 20, 32) * (1 - smooth(Math.abs(x), 8, 15)) * (1 - smooth(z, 230, 330));
  const city = north(x, z) ? smooth(shoreAt(x, z), 13, 19) * (1 - smooth(-z, 232, 270)) * (1 - smooth(Math.abs(x), 88, 115)) : 0;
  const level = Math.max(paved, town, road, city);
  return THREE.MathUtils.lerp(natural(x, z), 0.16 * (clods(x, z, 58) - 0.5) * (1 - paved) - 0.06 - 0.1 * paved, level);
}

export function portGate(k: Kit) {
  const tile = "tiles#cfc9ba";
  for (const s of [-1, 1])
    k.at(s * 9.4, 0, 0, 0, () => {
      const top = facade(k, { w: 5.4, d: 5.4, floors: 4, storey: 3, bay: 2.2, wall: tile, ground: "block#a9a293", band: "slab#b8b1a1", trim: "paint#5a6f75", window: { w: 1.05, h: 1.6, sill: 0.85, panes: [2, 1] }, curtains: ["fabric#8b9a93"], drawn: 0.4, lit: 0.4, coolers: 0.12, seed: 40 + s, doors: [{ side: "s", x: 0, w: 1.1, h: 2.2 }] });
      flatRoof(k, 5.4, 5.4, top, { over: 0.35, mat: "slab#b3ac9c", parapet: 0.55 });
      k.box(tile, 3.2, 1.5, 3.2, 0, top + 0.2, 0, { bevel: 0.03 });
      hipRoof(k, 4.1, 4.1, top + 1.7, 1.5, "roofTile#5d6a72");
      k.print("print_drawn_ck_tower", 0.9, 3.4, -s * 1.95, 6.2, 2.75);
      floodlight(k, -s * 2.4, top + 0.9, 2.9, 0, 0.75, 6);
    });
  k.at(0, 7.2, 0, 0, () => {
    k.box("slab#aca595", 13.6, 0.5, 4.4, 0, -0.5, 0, { bevel: 0.04 });
    const top = facade(k, { w: 13.5, d: 4.2, floors: 1, storey: 3.1, bay: 2.05, wall: tile, band: "slab#b8b1a1", trim: "paint#5a6f75", window: { w: 1.5, h: 1.6, sill: 0.8, panes: [2, 1] }, curtains: ["fabric#8b9a93"], drawn: 0.3, lit: 0.6, blind: ["e", "w"], seed: 44 });
    flatRoof(k, 13.5, 4.2, top, { over: 0.3, mat: "slab#b3ac9c", parapet: 0.4 });
    for (const s of [0, Math.PI])
      k.at(0, top + 0.25, 0, s, () => {
        k.box("paint#8d8a80", 11.2, 1.7, 0.18, 0, 0, 1.9, { bevel: 0.02 });
        k.print("print_drawn_ck_port", 11, 1.5, 0, 0.85, 2);
        for (const x of [-4.6, -1.5, 1.5, 4.6]) k.pipe("steel#6f6c62", [[x, 0.1, 1.2], [x, 1.5, 1.8]], 0.03, { sides: 6 });
      });
  });
  for (const x of [-4.4, 0, 4.4]) k.box("glow5#ffe9c4", 0.9, 0.05, 0.22, x, 6.66, 0, { bevel: 0.01 });
}

export function customsHall(k: Kit) {
  const top = facade(k, { w: 34, d: 12, floors: 2, storey: 3.6, bay: 3.4, wall: "tiles#c8c3b4", ground: "tiles#a7a89e", band: "slab#b3ac9c", trim: "paint#4f6a78", window: { w: 2.3, h: 1.9, sill: 0.85, panes: [3, 1] }, curtains: ["fabric#8b9a93", "fabric#a79c84"], drawn: 0.45, lit: 0.45, coolers: 0.3, depth: 4, seed: 51, doors: [{ side: "s", x: 0, w: 4.4, h: 2.7, glazed: true }, { side: "s", x: -10.2, w: 2.2, h: 2.4, glazed: true }] });
  flatRoof(k, 34, 12, top, { over: 0.45, mat: "slab#aaa392", parapet: 0.7 });
  k.box("slab#a59e8e", 10, 0.35, 4, 0, 3.25, 7.7, { bevel: 0.03 });
  for (const x of [-4.4, 4.4]) k.cyl("tiles#bdb7a8", 0.26, 3.25, x, 0, 9.1, { sides: 20 });
  for (const x of [-2.4, 2.4]) k.box("glow5#ffe9c4", 1.1, 0.05, 0.3, x, 3.2, 7.8, { bevel: 0.01 });
  k.box("paint#8f8d84", 8.2, 1.2, 0.14, 0, 3.6, 9.55, { bevel: 0.02 });
  k.print("print_drawn_ck_hall", 8, 1, 0, 4.2, 9.63);
  for (const [x, z, h] of [[-12, 2, 1.6], [-5, -2, 1.2], [9, 1, 1.9]] as const) {
    k.box("paint#a6a69d", 2.4, h, 1.6, x, top + 0.2, z, { bevel: 0.03 });
    k.cyl("plastic#2c2e2e", 0.5, 0.05, x, top + 0.2 + h, z, { sides: 20 });
  }
  k.lathe("steel#a9a79c", [[0, 0], [0.4, 0.05], [0.8, 0.2], [1.1, 0.42]], 13, top + 1.1, 1, { sides: 26 });
  k.cyl("steel#6d6a61", 0.05, 1, 13, top + 0.2, 1, { sides: 8 });
  for (const s of [-1, 1]) k.pipe("steel#77746a", [[s * 16.6, 0.2, 6.1], [s * 16.6, top, 6.1]], 0.055, { sides: 9 });
}

export function barracks(k: Kit, seed = 1) {
  const top = facade(k, { w: 22, d: 9, floors: 2, storey: 3.1, bay: 2.75, wall: "render#c9c2ae", ground: "render#b3b6a4", band: "concrete#8f897b", trim: "paint#5a6b5c", window: { w: 1.35, h: 1.45, sill: 0.95, panes: [2, 2] }, curtains: ["fabric#5d6b4c", "fabric#8f8a70"], drawn: 0.6, lit: 0.35, coolers: 0.4, seed: 60 + seed, doors: [{ side: "s", x: -2.75, w: 1.7, h: 2.3 }] });
  hipRoof(k, 23.2, 10.2, top, 2.2, "roofTile#6b5f55");
}

export function guardBooth(k: Kit, o: { stop?: boolean } = {}) {
  const [w, d, h] = [2.3, 2.9, 2.65];
  k.box("slab#a09988", w + 1, 0.2, d + 3.4, 0, 0, 0, { bevel: 0.04 });
  for (const s of [-1, 1]) for (let i = 0; i < 10; i++) k.box(i % 2 ? "paint#b8962c" : "paint#25241f", 0.03, 0.13, 0.62, s * (w / 2 + 0.5), 0.05, (i - 4.5) * 0.62, { bevel: 0.004 });
  k.at(0, 0.2, 0, 0, () => {
    room(k, {
      w, d, h, thick: 0.12, wall: "paint#c3c4bb", dado: "paint#36598a", lining: "plaster#c9c6b8", trim: "alu#a7a9a4", door: "paint#8f9a9c", lamp: 11, floor: "tiles#8c8a80",
      openings: [
        { side: "s", x: 0, w: 1.9, h: 1.3, sill: 0.98, panes: [2, 1] }, { side: "e", x: 0.35, w: 1.8, h: 1.3, sill: 0.98, panes: [2, 1] }, { side: "w", x: 0.35, w: 1.3, h: 1.3, sill: 0.98, panes: [2, 1] },
        { side: "w", x: -0.92, w: 0.85, h: 2.1, kind: "door", open: 0.7 }, { side: "n", x: 0, w: 1.6, h: 1, sill: 1.2, panes: [2, 1] },
      ],
      furnish: (f) => {
        desk(f, 0.25, 0.75, Math.PI, "timber#8a7350");
        chair(f, 0.2, 0.05, 0.3);
        locker(f, 0.55, -1.12, 0, "paint#9aa39c");
        for (const [x, r] of [[0.55, 0.4], [-0.1, -0.2]] as const)
          f.at(x, 0.76, 0.95, Math.PI + r, () => {
            f.box("plastic#1a1c1e", 0.46, 0.3, 0.03, 0, 0.1, 0, { bevel: 0.006 });
            f.box("glow1.2#8fb4d8", 0.42, 0.25, 0.004, 0, 0.12, 0.018, { bevel: 0 });
            f.box("plastic#1a1c1e", 0.06, 0.1, 0.05, 0, 0, 0, { bevel: 0.004 });
            f.box("plastic#26282a", 0.4, 0.02, 0.13, 0, 0, 0.22, { bevel: 0.004 });
          });
      },
    });
    k.box("paint#36598a", w + 0.7, 0.32, d + 0.7, 0, h, 0, { bevel: 0.04 });
    k.box("paint#b9bab2", w + 0.5, 0.1, d + 0.5, 0, h + 0.32, 0, { bevel: 0.03 });
    for (const s of [0, Math.PI]) k.at(0, h + 0.16, 0, s, () => k.print("print_drawn_ck_booth", 1.9, 0.3, 0, 0, d / 2 + 0.356));
    k.box("paint#c4c3ba", 0.8, 0.56, 0.32, 0.3, 0.3, -d / 2 - 0.18, { bevel: 0.02 });
    k.cyl("plastic#33363a", 0.2, 0.02, 0.18, 0.58, -d / 2 - 0.345, { axis: "z", sides: 18 });
    if (o.stop) k.print("print_drawn_ck_stop", 0.42, 0.42, -0.72, 0.62, d / 2 + 0.03);
  });
  for (const s of [-1, 1]) for (const e of [-1, 1]) k.cyl("paint#b8962c", 0.075, 1, s * 1.35, 0.1, e * 2.85, { sides: 14, bevel: 0.03 });
}

export function boomGate(k: Kit, length: number, o: { raised?: number; stop?: boolean } = {}) {
  k.box("paint#b4702a", 0.42, 1.05, 0.38, 0, 0, 0, { bevel: 0.03 });
  k.box("paint#54524a", 0.46, 0.06, 0.42, 0, 1.05, 0, { bevel: 0.02 });
  k.box("slab#958f80", 0.7, 0.14, 0.66, 0, -0.04, 0, { bevel: 0.02 });
  k.with(new THREE.Matrix4().makeRotationZ(o.raised ?? 0).setPosition(0, 0.92, 0.25), () => {
    k.box("steel#6c6a60", 0.5, 0.24, 0.08, -0.35, -0.12, 0, { bevel: 0.01 });
    const n = Math.round(length / 0.42);
    for (let i = 0; i < n; i++) k.box(i % 2 ? "paint#cfcabb" : "paint#a3261f", length / n, 0.1, 0.05, ((i + 0.5) * length) / n, -0.05, 0, { bevel: 0.004 });
    for (let x = 0.5; x < length - 0.2; x += 0.42) k.cyl("paint#cfcabb", 0.009, 0.55, x, -0.6, 0, { sides: 5 });
    k.cyl("paint#a3261f", 0.012, length - 0.6, length / 2 + 0.1, -0.6, 0, { axis: "x", sides: 6 });
    if (o.stop)
      k.at(length * 0.55, 0, 0.035, 0, () => {
        k.box("paint#8b8a82", 0.5, 0.5, 0.015, 0, -0.25, -0.004, { bevel: 0.002 });
        k.print("print_drawn_ck_stop", 0.48, 0.48, 0, 0, 0.006);
      });
  });
  k.at(length + 0.12, 0, 0.25, 0, () => {
    k.cyl("paint#54524a", 0.045, 0.86, 0, 0, 0, { sides: 10 });
    for (const s of [-1, 1]) k.box("steel#6c6a60", 0.16, 0.12, 0.03, 0, 0.84, s * 0.05, { bevel: 0.004 });
  });
}

export function laneRoof(k: Kit, w: number, d: number, h = 5.4) {
  for (const x of [-w / 2 + 0.6, 0, w / 2 - 0.6])
    for (const s of [-1, 1]) {
      k.box("slab#a09988", 0.7, 0.7, 0.7, x, -0.05, s * (d / 2 - 0.8), { bevel: 0.03 });
      k.box("paint#8c9596", 0.26, h, 0.26, x, 0.5, s * (d / 2 - 0.8), { bevel: 0.01 });
    }
  k.at(0, h + 0.4, 0, 0, () => {
    for (const s of [-1, 1]) k.box("paint#7f898a", w, 0.42, 0.16, 0, 0, s * (d / 2 - 0.8), { bevel: 0.01 });
    for (let x = -w / 2 + 0.6; x <= w / 2; x += (w - 1.2) / 6) k.box("paint#7f898a", 0.1, 0.3, d - 0.4, x, 0.12, 0, { bevel: 0.006 });
    k.box("corrugated#9aa1a0", w, 0.08, d, 0, 0.44, 0, { bevel: 0.006 });
    for (const s of [-1, 1]) {
      k.box("paint#36598a", w + 0.1, 0.72, 0.07, 0, 0.02, s * (d / 2), { bevel: 0.01 });
      k.box("paint#36598a", 0.07, 0.72, d, s * (w / 2), 0.02, 0, { bevel: 0.01 });
    }
    k.print("print_drawn_ck_hall", 5.4, 0.62, 0, 0.38, d / 2 + 0.045);
    for (const x of [-w / 3, 0, w / 3])
      for (const s of [-1, 1]) {
        k.box("paint#b9bab2", 1.3, 0.09, 0.32, x, -0.02, s * d * 0.22, { bevel: 0.01 });
        k.box("glow5#fff0d4", 1.1, 0.012, 0.2, x, -0.034, s * d * 0.22, { bevel: 0 });
      }
  });
}

export function crowdBarrier(k: Kit) {
  const mat = "paint#5f8fae";
  for (const y of [0.18, 1.05]) k.cyl(mat, 0.021, 2.1, 0, y, 0, { axis: "x", sides: 8 });
  for (const s of [-1, 1]) {
    k.cyl(mat, 0.021, 1.05, s * 1.05, 0.02, 0, { sides: 8 });
    k.box(mat, 0.05, 0.03, 0.52, s * 0.8, 0, 0, { bevel: 0.006 });
    k.cyl(mat, 0.014, 0.18, s * 0.8, 0.01, 0, { sides: 6 });
  }
  for (let i = -8; i <= 8; i++) k.cyl(i % 2 ? "paint#cbccc4" : mat, 0.009, 0.86, i * 0.118, 0.18, 0, { sides: 6 });
}

export function spikes(k: Kit, w: number) {
  k.box("paint#25241f", w, 0.05, 0.5, 0, 0, 0, { bevel: 0.012 });
  for (let x = -w / 2 + 0.15; x < w / 2; x += 0.2) for (const z of [-0.12, 0.12]) k.cyl("steel#8f8a7c", 0.02, 0.13, x + (z > 0 ? 0.1 : 0), 0.04, z, { r2: 0.002, sides: 6 });
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) k.box(i % 2 ? "paint#b8962c" : "paint#25241f", w / 6, 0.052, 0.09, -w / 2 + ((i + 0.5) * w) / 6, 0, s * 0.27, { bevel: 0.004 });
}

export function cone(k: Kit) {
  k.box("rubber#262624", 0.36, 0.035, 0.36, 0, 0, 0, { bevel: 0.012 });
  for (const [r, r2, y, h, c] of [[0.14, 0.104, 0.035, 0.26, "paint#b2452a"], [0.104, 0.078, 0.295, 0.14, "paint#cfcabb"], [0.078, 0.028, 0.435, 0.27, "paint#b2452a"]] as const) k.cyl(c, r, h, 0, y, 0, { r2, sides: 18, bevel: 0.003 });
}

export const BAY = 13.6;
export const SPANS = Math.round((PORT.south - PORT.north + 4) / BAY);

export function oldBridgeBay(k: Kit, variant: number) {
  const random = mulberry32(variant + 9);
  const [w, len] = [PORT.bridge, BAY];
  for (const s of [-1, 1]) k.box(["slab#a39b88", "slab#9a9380", "slab#a89f8b"][variant % 3]!, w - 0.02, 0.32, len - 0.05, (s * w) / 2, -0.32, 0, { bevel: 0.012 });
  for (const x of [-2.6, 0, 2.6]) {
    const shape = new THREE.Shape();
    shape.moveTo(-len / 2, 0);
    shape.lineTo(len / 2, 0);
    shape.lineTo(len / 2, -1.55);
    shape.quadraticCurveTo(0, -0.35, -len / 2, -1.55);
    k.extrude("concrete#8e8777", shape, 0.42, { bevel: 0.02, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(x, -0.3, 0) });
  }
  for (const s of [-1, 1]) {
    const x = s * (w - 0.16);
    k.box("concrete#918a79", 0.5, 0.2, len, x, 0, 0, { bevel: 0.02 });
    for (let i = 0; i < 4; i++) {
      const z = (i / 4 - 0.5) * len;
      k.box("aged#a99f88", 0.3, 1.02, 0.42, x, 0.18, z + 0.21, { bevel: 0.03 });
      for (let j = 1; j < 6; j++) if (random() > 0.03) k.box("concrete#8e8674", 0.16, 0.62, 0.17, x, 0.2, z + 0.21 + (j * len) / 24, { bevel: 0.02 });
    }
    k.box("aged#a99c80", 0.3, 0.2, len, x, 0.8, 0, { bevel: 0.03 });
    for (let i = 0; i < 170; i++) {
      const wide = 0.008 + 0.042 * random() ** 2;
      k.cyl(["aged#b9853c", "aged#a8763a", "aged#bfa05a"][i % 3]!, wide, 0.004, x + (random() - 0.5) * (0.28 - wide), 1, (random() + (i % 5) - 2.5) * 0.2 * (len - 0.4), { sides: 7, bevel: 0 });
    }
  }
  k.box("paint#c89a2e", 0.13, 0.006, len * 0.86, -1.1, 0, 0, { bevel: 0.001 });
}

export function bridgePier(k: Kit) {
  k.box("concrete#8a8372", 6.6, 0.7, 1.5, 0, -2.4, 0, { bevel: 0.05 });
  for (const s of [-1, 1]) k.cyl("concrete#857e6d", 0.75, 6, s * 2.3, -8.4, 0, { sides: 24, r2: 0.68 });
  k.box("concrete#857e6d", 4.6, 6, 0.8, 0, -8.4, 0, { bevel: 0.03 });
  k.box("concrete#7d7767", 8, 1.9, 3, 0, -8.6, 0, { bevel: 0.12 });
}

export function bridgeLamp(k: Kit) {
  k.box("aged#b8ac8e", 0.46, 1.25, 0.46, 0, 0.15, 0, { bevel: 0.03 });
  k.cyl("paint#b99a4a", 0.1, 2.5, 0, 1.35, 0, { r2: 0.08, sides: 14 });
  for (const y of [1.4, 2.2, 3.7]) k.cyl("paint#b99a4a", 0.13, 0.07, 0, y, 0, { sides: 14 });
  k.lathe("paint#22231f", [[0.06, 0], [0.16, 0.08], [0.2, 0.42], [0.25, 0.46], [0.1, 0.62], [0.03, 0.72], [0, 0.72]], 0, 3.8, 0, { sides: 8 });
}

export function borderGate(k: Kit) {
  const frame = "paint#26302a";
  for (const s of [-1, 1]) {
    for (const x of [0.12, 3.6]) k.cyl(frame, 0.05, 2.9, s * x, 0, 0, { sides: 10 });
    for (const y of [0.12, 1.5, 2.8]) k.cyl(frame, 0.03, 3.48, s * 1.86, y, 0, { axis: "x", sides: 8 });
    k.sheet("mesh#4b524b", 3.48, 2.7, s * 1.86, 1.47, 0.01, { cells: 0.5 });
    k.print("print_china_warning", 1, 0.5, s * 1.86, 1.9, 0.05);
  }
  k.pipe("steel#6d675c", [[-0.12, 1.2, 0.05], [0, 1.05, 0.1], [0.12, 1.2, 0.05], [0, 1.3, 0.09]], 0.012, { sides: 5, closed: true });
  k.box("steel#8f8a78", 0.09, 0.11, 0.04, 0, 0.96, 0.1, { bevel: 0.008 });
}

export function newBridgeBay(k: Kit) {
  const len = 24;
  k.box("concrete#8f8c82", 11, 0.28, len, 0, -0.28, 0, { bevel: 0.02 });
  for (const x of [-4, -1.3, 1.3, 4]) {
    k.box("paint#47534d", 0.05, 1.5, len, x, -1.8, 0, { bevel: 0.004 });
    for (const y of [-1.84, -0.34]) k.box("paint#47534d", 0.5, 0.05, len, x, y, 0, { bevel: 0.004 });
    for (let z = -len / 2 + 1; z < len / 2; z += 2) k.box("paint#47534d", 0.4, 1.44, 0.03, x, -1.78, z, { bevel: 0.002 });
  }
  for (const s of [-1, 1]) {
    k.box("concrete#96938a", 0.4, 0.42, len, s * 5.3, 0, 0, { bevel: 0.02 });
    for (const y of [0.75, 1.05]) k.cyl("paint#3a7a55", 0.045, len, s * 5.3, y, 0, { axis: "z", sides: 8 });
    for (let z = -len / 2 + 1; z < len / 2; z += 2) k.box("paint#3a7a55", 0.09, 0.72, 0.12, s * 5.3, 0.4, z, { bevel: 0.008 });
  }
  k.box("concrete#8f8b80", 11, 1.3, 1.7, 0, -3.2, len / 2, { bevel: 0.05 });
  for (const x of [-3.4, 3.4]) k.cyl("concrete#8a867a", 0.8, 8, x, -11, len / 2, { sides: 24 });
}

export function block(k: Kit, x: number, z: number, ry: number, o: FacadeOptions & { roof?: string; rise?: number }) {
  k.at(x, 0, z, ry, () => {
    const top = facade(k, { curtains: ["fabric#a79c84", "fabric#8d9aa0", "fabric#b9a98a"], drawn: 0.5, lit: 0.06, band: "concrete#8f897b", ...o });
    if (o.roof) hipRoof(k, o.w + 0.9, o.d + 0.9, top, o.rise ?? 1.7, o.roof);
    else flatRoof(k, o.w, o.d, top, { over: 0.3, mat: "concrete#8d877a", parapet: 0.6 });
  });
}

export function namyang(k: Kit) {
  const small = { w: 1.3, h: 1.4, sill: 0.95, panes: [2, 2] as const };
  const white = "render#d6d1c2";
  block(k, -31, -166, 0.02, { w: 38, d: 11, floors: 3, storey: 3.1, bay: 3, wall: "render#68b39b", trim: "paint#c8cabf", window: small, seed: 70, doors: [{ side: "s", x: 6, w: 1.8, h: 2.3 }], roof: "roofTile#6a7a80" });
  block(k, -19, -153, 0.02, { w: 17, d: 7, floors: 1, storey: 3.6, bay: 3.2, wall: "render#4f9f86", trim: "paint#c8cabf", window: { w: 2.2, h: 1.7, sill: 0.9, panes: [3, 1] }, seed: 71, roof: "tin#7f9db0", rise: 1.1 });
  block(k, 8, -181, 0, { w: 46, d: 12, floors: 2, storey: 3.7, bay: 3.2, wall: white, trim: "paint#8d9893", window: { w: 1.5, h: 2, sill: 0.9, panes: [2, 3] }, seed: 72 });
  k.at(0, 0, -174.4, 0, () => {
    const top = facade(k, { w: 11, d: 5, floors: 3, storey: 3.6, bay: 3, wall: white, trim: "paint#8d9893", window: { w: 1.5, h: 2.1, sill: 0.8, panes: [2, 3] }, seed: 73, lit: 0.1, doors: [{ side: "s", x: 0, w: 3, h: 2.8 }] });
    flatRoof(k, 11, 5, top, { over: 0.4, mat: "aged#cfc9b8", parapet: 1.6 });
    for (const x of [-5, -2.4, 2.4, 5]) k.box(white, 0.6, top, 0.5, x, 0, 2.7, { bevel: 0.03 });
    k.print("print_redstar", 1.5, 1.5, 0, top + 1, 3.05);
    k.print("print_drawn_ck_namyang", 9, 0.96, 0, 3.55, 3.2);
  });
  block(k, 40, -162, -0.04, { w: 26, d: 10, floors: 3, storey: 3.1, bay: 2.9, wall: "render#d0c8a8", trim: "paint#6f8f86", window: small, seed: 74, balconies: 0.3, roof: "roofTile#b06a3a" });
  for (const [x, z, ry, w, floors, wall, seed] of [[-66, -176, 0.08, 24, 4, "render#c3bda9", 75], [69, -178, -0.06, 26, 5, "render#c4a893", 76], [-44, -204, 0.02, 30, 5, "render#b9bfae", 77], [36, -208, 0, 34, 4, "render#cbbfa6", 78]] as const) block(k, x, z, ry, { w, d: 10, floors, storey: 2.9, bay: 2.8, wall, trim: "paint#8a9088", window: small, seed, balconies: 0.42 });
  k.at(24, 0, -150, -0.03, () => {
    k.box("paint#8f1d18", 14.2, 1.7, 0.14, 0, 1.7, 0, { bevel: 0.01 });
    k.print("print_drawn_ck_namyang", 14, 1.5, 0, 2.55, 0.08);
    for (let x = -6; x <= 6; x += 3) k.box("concrete#8d8779", 0.22, 3.6, 0.22, x, -0.3, -0.2, { bevel: 0.015 });
  });
  k.cyl("brick#8a5a48", 1.6, 27, 83, -0.5, -196, { r2: 0.95, sides: 28 });
  for (const y of [22, 25.8]) k.cyl("concrete#8a8272", 1.2, 0.35, 83, y, -196, { sides: 28 });
}

export function chinaTown(k: Kit) {
  const glass = { w: 1.7, h: 1.6, sill: 0.85, panes: [2, 1] as const };
  for (const [x, z, ry, w, floors, wall, seed] of [[-27, 62, Math.PI / 2, 30, 6, "tiles#c7bfae", 80], [27, 58, -Math.PI / 2, 26, 5, "render#d0b79a", 81], [-28, 104, Math.PI / 2, 34, 7, "tiles#b9c0bc", 82], [28, 98, -Math.PI / 2, 38, 6, "tiles#cbb9a0", 83], [58, 74, -Math.PI / 2, 30, 8, "render#c9c4b6", 84], [-60, 84, Math.PI / 2, 30, 8, "tiles#c4bcb0", 85]] as const)
    block(k, x, z, ry, { w, d: 12, floors, storey: 3, bay: 3.1, wall, ground: "tiles#8f8a80", trim: "paint#c9cbc6", window: glass, coolers: 0.55, balconies: 0.15, lit: 0.2, seed, doors: [-9.3, 0, 9.3].map((at) => ({ side: "s" as const, x: at, w: 2.1, h: 2.5, glazed: true })), roof: floors < 7 ? "roofTile#8a5a48" : undefined });
}

export function registerCheckpointPrints() {
  drawnKey("ck_plate", {
    w: 0.44,
    h: 0.14,
    pxPerM: 2400,
    draw(c, w, h) {
      c.fillStyle = "#f2f2ee";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#17191b";
      c.lineWidth = w * 0.025;
      c.strokeRect(w * 0.02, h * 0.08, w * 0.96, h * 0.84);
      text(c, "吉H·D7392", w * 0.4, h * 0.54, h * 0.4, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "警", w * 0.88, h * 0.54, h * 0.4, { align: "center", colour: "#c81e1e", weight: 800 });
    },
  });
  drawnKey("ck_booth", {
    w: 2.0,
    h: 0.42,
    pxPerM: 1000,
    draw(c, w, h) {
      c.fillStyle = "#1f4f9a";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#f2f2ee";
      c.lineWidth = w * 0.008;
      c.strokeRect(w * 0.012, h * 0.08, w * 0.976, h * 0.84);
      c.fillStyle = "#f2f2ee";
      c.beginPath();
      c.arc(h * 0.52, h * 0.5, h * 0.27, 0, 7);
      c.fill();
      pictogram.star!(c, h * 0.52, h * 0.5, h * 0.44, "#c81e1e");
      text(c, "边防检查", w * 0.56, h * 0.42, h * 0.44, { align: "center", colour: "#fff", weight: 800 });
      text(c, "BORDER INSPECTION", w * 0.56, h * 0.8, h * 0.15, { align: "center", colour: "#fff", weight: 700 });
    },
  });
  drawnKey("ck_stop", {
    w: 0.6,
    h: 0.6,
    pxPerM: 1200,
    draw(c, w, h) {
      c.fillStyle = "#c81e1e";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#f4f2ec";
      c.lineWidth = w * 0.05;
      c.strokeRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88);
      text(c, "停", w / 2, h * 0.42, h * 0.5, { align: "center", colour: "#fff", weight: 800 });
      text(c, "STOP", w / 2, h * 0.8, h * 0.15, { align: "center", colour: "#fff", weight: 800 });
    },
  });
  drawnKey("ck_speed", {
    w: 0.62,
    h: 0.62,
    pxPerM: 1200,
    draw(c, w, h) {
      c.fillStyle = "#f4f2ec";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#c81e1e";
      c.beginPath();
      c.arc(w / 2, h / 2, w * 0.48, 0, 7);
      c.fill();
      c.fillStyle = "#f4f2ec";
      c.beginPath();
      c.arc(w / 2, h / 2, w * 0.37, 0, 7);
      c.fill();
      text(c, "30", w / 2, h * 0.47, h * 0.42, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "限速", w / 2, h * 0.74, h * 0.11, { align: "center", colour: "#17191b", weight: 700 });
    },
  });
  drawnKey("ck_inspect", {
    w: 1.3,
    h: 0.9,
    pxPerM: 900,
    draw(c, w, h) {
      c.fillStyle = "#f2f0ea";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#1f4f9a";
      c.fillRect(0, 0, w, h * 0.2);
      text(c, "边防检查", w / 2, h * 0.1, h * 0.14, { align: "center", colour: "#fff", weight: 800 });
      text(c, "停车受检", w / 2, h * 0.42, h * 0.22, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "请出示有效证件", w / 2, h * 0.63, h * 0.11, { align: "center", colour: "#17191b", weight: 700 });
      text(c, "STOP FOR INSPECTION", w / 2, h * 0.8, h * 0.085, { align: "center", colour: "#c81e1e", weight: 800 });
      c.strokeStyle = "#1f4f9a";
      c.lineWidth = w * 0.012;
      c.strokeRect(w * 0.015, h * 0.02, w * 0.97, h * 0.96);
    },
  });
  drawnKey("ck_gate", {
    w: 1.8,
    h: 0.9,
    pxPerM: 800,
    draw(c, w, h) {
      c.fillStyle = "#1f4f9a";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#f2f2ee";
      c.lineWidth = w * 0.012;
      c.strokeRect(w * 0.02, h * 0.05, w * 0.96, h * 0.9);
      text(c, "边境管理区", w / 2, h * 0.3, h * 0.24, { align: "center", colour: "#fff", weight: 800 });
      text(c, "禁止非法越界", w / 2, h * 0.56, h * 0.17, { align: "center", colour: "#ffd84a", weight: 800 });
      text(c, "BORDER CONTROL ZONE · NO ENTRY", w / 2, h * 0.8, h * 0.085, { align: "center", colour: "#fff", weight: 700 });
    },
  });
  drawnKey("ck_port", {
    w: 11,
    h: 1.5,
    pxPerM: 180,
    roughness: 0.6,
    draw(c, w, h) {
      c.fillStyle = "#d8d3c4";
      c.fillRect(0, 0, w, h);
      text(c, "中华人民共和国图们口岸", w / 2, h * 0.42, h * 0.52, { align: "center", colour: "#a81c18", weight: 800, max: w * 0.9 });
      text(c, "TUMEN PORT · 도문통상구", w / 2, h * 0.84, h * 0.18, { align: "center", colour: "#3a3d40", weight: 700 });
    },
  });
  drawnKey("ck_hall", {
    w: 8,
    h: 1,
    pxPerM: 240,
    roughness: 0.5,
    draw(c, w, h) {
      c.fillStyle = "#1c4386";
      c.fillRect(0, 0, w, h);
      text(c, "边防检查 · 海关", w / 2, h * 0.4, h * 0.5, { align: "center", colour: "#f1efe8", weight: 800 });
      text(c, "IMMIGRATION INSPECTION · CUSTOMS", w / 2, h * 0.82, h * 0.18, { align: "center", colour: "#f1efe8", weight: 700 });
    },
  });
  drawnKey("ck_line", {
    w: 6.4,
    h: 1.1,
    pxPerM: 260,
    roughness: 0.8,
    draw(c, w, h) {
      c.fillStyle = "#3a2322";
      c.fillRect(0, 0, w, h);
      for (const [i, line] of ["边", "界", "线", "경", "계", "선"].entries()) {
        c.fillStyle = "#d79f22";
        c.fillRect(w * (0.05 + i * 0.158), h * 0.16, w * 0.115, h * 0.68);
        text(c, line, w * (0.107 + i * 0.158), h * 0.52, h * 0.5, { align: "center", colour: "#efe9da", weight: 800 });
      }
    },
  });
  drawnKey("ck_namyang", {
    w: 14,
    h: 1.5,
    pxPerM: 140,
    roughness: 0.7,
    draw(c, w, h) {
      c.fillStyle = "#a81c18";
      c.fillRect(0, 0, w, h);
      text(c, "조국통일만세! 국경경비를 강화하자!", w / 2, h * 0.52, h * 0.55, { align: "center", colour: "#f1ead4", weight: 800, max: w * 0.94 });
    },
  });
  drawnKey("ck_tower", {
    w: 0.9,
    h: 3.4,
    pxPerM: 400,
    roughness: 0.5,
    draw(c, w, h) {
      c.fillStyle = "#a81c18";
      c.fillRect(0, 0, w, h);
      for (const [i, line] of ["严", "守", "国", "门"].entries()) text(c, line, w / 2, h * (0.15 + i * 0.235), w * 0.66, { align: "center", colour: "#f1ead4", weight: 800 });
    },
  });
}
