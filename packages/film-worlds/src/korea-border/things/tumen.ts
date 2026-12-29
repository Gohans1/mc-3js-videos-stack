import { fbm, mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";
import { clods, ridges } from "../land";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { gableRoof, homeRoom, type Opening, room } from "./build";
import { hipRoof } from "./posts";

const smooth = THREE.MathUtils.smoothstep;

export const TUMEN = { water: -4.1, road: 30, fence: 23, half: 230, fields: 82 } as const;

export const riverAt = (x: number) => -14 + 9 * Math.sin(x * 0.0075 + 0.6) + 4 * Math.sin(x * 0.021);
const halfWidth = (x: number) => 21 + 3 * Math.sin(x * 0.017);
export const shoreAt = (x: number, z: number) => Math.abs(z - riverAt(x)) - halfWidth(x);
export const roadAt = (x: number) => TUMEN.road + 2.4 * Math.sin(x * 0.014);
export const fenceAt = (x: number) => TUMEN.fence + 1.6 * Math.sin(x * 0.014) + 0.5 * Math.sin(x * 0.05);
export const northFenceAt = (x: number) => riverAt(x) - halfWidth(x) - 21 + 1.2 * Math.sin(x * 0.05);
export const northRoadAt = (x: number) => northFenceAt(x) - 8;
export const north = (x: number, z: number) => z < riverAt(x);

function natural(x: number, z: number) {
  const shore = shoreAt(x, z);
  const small = clods(x, z, 21);
  if (shore < 0) {
    const bar = smooth(fbm(x * 0.028 + 3, z * 0.075, 3, 33), 0.53, 0.66);
    return TUMEN.water - 0.02 - 1.05 * smooth(-shore, 0, 7) + bar * 1.45 * smooth(-shore, -1, 5) + 0.12 * (noise2(x * 0.8, z * 0.8, 4) - 0.5);
  }
  const beach = TUMEN.water + 0.03 + 0.55 * smooth(shore, 0, 6);
  if (!north(x, z)) {
    const hills = ridges(x, z, 520, 44) * 190 * smooth(z, 62, 420) + ridges(x + 500, z, 1500, 45) * 330 * smooth(z, 400, 2000);
    return beach + 3.5 * smooth(shore, 3.5, 13) + small * 0.42 * smooth(shore, 2, 8) * (1 - 0.6 * smooth(z, 20, 26)) + hills;
  }
  const inland = Math.max(0, shore - 18);
  const hills = ridges(x + 260, z, 560, 52) * 235 * smooth(inland, TUMEN.fields, 560) + ridges(x - 700, z, 1700, 53) * 430 * smooth(inland, 500, 2300);
  return beach + 2.3 * smooth(shore, 5, 17) + inland * 0.022 + 1.1 * (fbm(x * 0.017, z * 0.017, 3, 61) - 0.5) * smooth(inland, 0, 30) + small * 0.45 * smooth(shore, 2, 9) + hills;
}

export function tumenHeight(x: number, z: number): number {
  let y = natural(x, z);
  const road = Math.abs(z - roadAt(x));
  if (road < 9) y = THREE.MathUtils.lerp(y, road < 3.2 ? -0.32 : -0.06 - 0.35 * Math.exp(-(((road - 4.6) / 0.7) ** 2)) + clods(x, z, 21) * 0.12, 1 - smooth(road, 5, 9));
  const track = Math.abs(z - northRoadAt(x));
  if (track < 5 && north(x, z)) {
    const level = natural(x, northRoadAt(x));
    y = THREE.MathUtils.lerp(y, level - 0.1 * Math.exp(-(((track - 0.8) / 0.28) ** 2)), 1 - smooth(track, 1.8, 5));
  }
  return y;
}

const cellHash = (i: number, j: number, k: number) => noise2(i * 7.31 + k * 19, j * 5.17 - k * 7, 87);

export function cropsAt(x: number, z: number): [number, number, number] {
  if (!north(x, z)) {
    const field = smooth(z, 38, 39.5) * (1 - smooth(z, 57, 59)) * (1 - smooth(Math.abs(x + 24), 9, 11) * (1 - smooth(Math.abs(x + 24), 11, 13)));
    return [field, Math.PI / 2, 0.2];
  }
  const inland = shoreAt(x, z) - 18;
  const lean = 0.18 * Math.sin(x * 0.011);
  const [w, d] = [58, 26];
  const [u, v] = [(x + z * lean) / w, (inland - 15) / d];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [fu, fv] = [u - i, v - j];
  const own = cellHash(i, j, 1);
  const flat = smooth(inland, 15, 17) * (1 - smooth(inland, 470, 520));
  const steep = smooth(inland, 95, 150);
  const kept = own < THREE.MathUtils.lerp(0.72, 0.56, steep) ? 1 : 0;
  const edge = Math.min(smooth(fu, 0.01, 0.035), smooth(1 - fu, 0.01, 0.035), smooth(fv, 0.02, 0.07), smooth(1 - fv, 0.02, 0.07));
  const village = inHamlet(x, z) ? 0 : 1;
  return [flat * kept * edge * village, cellHash(i, j, 2) < 0.7 ? Math.PI / 2 : 0.2, cellHash(i, j, 3) ** 2];
}

export interface Home { x: number; z: number; ry: number; kind: number }
const HAMLETS = [{ x: -14, inland: 60, rows: 4, across: 7 }, { x: 118, inland: 76, rows: 3, across: 5 }, { x: -150, inland: 70, rows: 4, across: 5 }, { x: -340, inland: 90, rows: 3, across: 6 }, { x: 330, inland: 84, rows: 3, across: 6 }] as const;

function inHamlet(x: number, z: number) {
  const inland = shoreAt(x, z) - 18;
  return HAMLETS.some((h) => Math.abs(x - h.x) < h.across * 9 + 3 && inland > h.inland - 10 && inland < h.inland + h.rows * 17 + 2);
}

export const HOMES: readonly Home[] = (() => {
  const random = mulberry32(17);
  const out: Home[] = [];
  for (const h of HAMLETS)
    for (let r = 0; r < h.rows; r++)
      for (let i = 0; i < h.across; i++) {
        if (random() < 0.1) continue;
        const x = h.x + (i - (h.across - 1) / 2) * 18 + (r % 2) * 5 + (random() - 0.5) * 3;
        const z = riverAt(x) - halfWidth(x) - 18 - h.inland - r * 17 + (random() - 0.5) * 3;
        out.push({ x, z, ry: (random() - 0.5) * 0.2, kind: Math.floor(random() * 5) });
      }
  return out;
})();

const blueFrame = "paint#6f93a0";

export function northHouse(k: Kit, kind: number) {
  const w = [8.4, 11.6, 9.2, 13.5, 7.6][kind]!;
  const [d, h] = [5.2, 2.55];
  const wall = ["aged#dcd6c6", "whitewash#d6d2c6", "aged#c9cdc4", "whitewash#cfc7b4", "aged#d8c9ac"][kind]!;
  const trim = [blueFrame, "timber#6b5a45", blueFrame, "paint#7f8f73", "timber#5d4d3b"][kind]!;
  const win = (x: number): Opening => ({ side: "s", x, w: 1.25, h: 1.1, sill: 0.95, panes: [3, 2], curtain: kind % 2 ? "fabric#b9a98a" : "fabric#8d9aa0" });
  k.box("concrete#878073", w + 0.5, 0.9, d + 0.5, 0, -0.72, 0, { bevel: 0.03 });
  k.at(0, 0.18, 0, 0, () => {
    room(k, {
      w, d, h, thick: 0.28, wall, dado: "concrete#9a9484", trim, lamp: 7, door: trim,
      openings: [
        { side: "s", x: -w * 0.08, w: 0.95, h: 2, kind: "door", open: kind === 1 ? 1 : 0.05 }, win(-w * 0.32), win(w * 0.2),
        ...(w > 11 ? [win(w * 0.38)] : []),
        { side: "e", x: 0.4, w: 0.8, h: 0.8, sill: 1.2, panes: [2, 1] }, { side: "n", x: -w * 0.2, w: 0.8, h: 0.7, sill: 1.3, panes: [2, 1] },
      ],
      furnish: (f) => {
        homeRoom(f, w * 0.62, d, h);
        f.box("plaster#b3a88d", 0.12, h, d - 0.6, w * 0.32, 0, 0, { bevel: 0 });
      },
    });
    if (kind === 1 || kind === 3) hipRoof(k, w + 1.1, d + 1.2, h, 1.5, "roofTile#6f6d68");
    else gableRoof(k, w, d, h, { over: 0.5, rise: 1.45, tile: kind === 4 ? "tin#9a7a62" : "roofTile#77736b", gable: wall });
    k.box("brick#8a6a5a", 0.42, 3.1, 0.42, w / 2 + 0.35, -0.2, -0.8, { bevel: 0.015 });
    k.cyl("rust#5f5145", 0.09, 0.7, w / 2 + 0.35, 2.85, -0.8, { sides: 10 });
  });
  jars(k, -w / 2 - 1.1, 0.9, kind);
  woodpile(k, w * 0.3, -d / 2 - 0.6, 2.2, kind + 3);
  yard(k, w + 5.4, d + 8.4, kind);
}

function yard(k: Kit, w: number, d: number, seed: number) {
  const random = mulberry32(seed + 40);
  k.at(0, 0, 1.6, 0, () => {
    const sides: [number, number, number, number][] = [[-w / 2, d / 2, -1.3, d / 2], [1.3, d / 2, w / 2, d / 2], [w / 2, d / 2, w / 2, -d / 2], [-w / 2, -d / 2, -w / 2, d / 2]];
    for (const [ax, az, bx, bz] of sides) {
      const length = Math.hypot(bx - ax, bz - az);
      k.at(ax, 0, az, -Math.atan2(bz - az, bx - ax), () => {
        if (seed % 2) {
          k.box("block#a19a8a", length, 1.55, 0.16, length / 2, -0.5, 0, { bevel: 0.015 });
          k.box("concrete#8d8678", length, 0.08, 0.26, length / 2, 1.05, 0, { bevel: 0.015 });
        } else
          for (let x = 0.05; x < length; x += 0.13) k.box("timber#6a5a46", 0.09, 1.35 + random() * 0.25, 0.025, x, -0.35, (random() - 0.5) * 0.03, { bevel: 0, rz: (random() - 0.5) * 0.05 });
      });
    }
    for (const s of [-1, 1]) k.box("concrete#928b7d", 0.28, 2.3, 0.28, s * 1.3, -0.4, d / 2, { bevel: 0.02 });
  });
}

function jars(k: Kit, x: number, z: number, seed: number) {
  const random = mulberry32(seed + 5);
  for (let i = 0; i < 5; i++) {
    const s = 0.75 + random() * 0.55;
    const [px, pz] = [x + (random() - 0.5) * 1.3, z + (random() - 0.5) * 1.5];
    k.lathe("gloss#3e2a1e", [[0, 0], [0.18, 0.01], [0.27, 0.2], [0.29, 0.4], [0.22, 0.6], [0.24, 0.66], [0.19, 0.67]].map(([r, h]) => [r! * s, h! * s] as const), px, 0, pz, { sides: 18 });
    k.lathe("gloss#4a3323", [[0, 0.74], [0.05, 0.73], [0.21, 0.69], [0.25, 0.66]].map(([r, h]) => [r! * s, h! * s] as const), px, 0, pz, { sides: 18 });
  }
}

export function woodpile(k: Kit, x: number, z: number, w: number, seed: number) {
  const random = mulberry32(seed);
  for (let r = 0; r < 7; r++) for (let i = 0; i < w / 0.15; i++) k.cyl("bark#8a7660", 0.055 + random() * 0.025, 0.5, x - w / 2 + (i + (r % 2) * 0.5) * 0.15, 0.06 + r * 0.125, z + (random() - 0.5) * 0.07, { axis: "z", sides: 7 });
}

export function cornGeometry(h: number, seed: number): THREE.BufferGeometry {
  const random = mulberry32(seed);
  const [position, normal, uv, index]: [number[], number[], number[], number[]] = [[], [], [], []];
  const push = (p: V3, n: V3, u: number, v: number) => (position.push(...p), normal.push(...n), uv.push(u, v), position.length / 3 - 1);
  const bend = (y: number) => 0.05 * Math.sin((y / h) * 1.7 + seed) * (y / h);
  for (let r = 0; r <= 4; r++)
    for (let s = 0; s <= 5; s++) {
      const [a, y] = [(s / 5) * Math.PI * 2, (r / 4) * h];
      const thick = 0.016 - 0.009 * (r / 4);
      push([Math.cos(a) * thick + bend(y), y, Math.sin(a) * thick], [Math.cos(a), 0.2, Math.sin(a)], s * 0.02, y);
      if (r && s) {
        const b = position.length / 3 - 1;
        index.push(b - 7, b - 1, b - 6, b - 6, b - 1, b);
      }
    }
  for (let i = 0; i < 11; i++) {
    const y0 = h * (0.12 + 0.07 * i + random() * 0.02);
    const turn = i * Math.PI + (random() - 0.5) * 0.9;
    const [dx, dz] = [Math.cos(turn), Math.sin(turn)];
    const [length, rise, droop] = [(0.6 + random() * 0.4) * (i > 8 ? 0.65 : 1), 0.3 + random() * 0.2, 0.75 + random() * 0.55];
    let last = -1;
    for (let j = 0; j <= 6; j++) {
      const t = j / 6;
      const [out, y] = [length * t * (1 - 0.18 * t), y0 + rise * t * 1.7 - droop * t * t];
      const wide = 0.042 * Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.9)) ** 0.7;
      const n: V3 = [dx * 0.35 * (t - 0.4), 0.9, dz * 0.35 * (t - 0.4)];
      const ripple = 0.018 * Math.sin(j * 2.3 + i);
      const a = push([dx * out - dz * wide + bend(y0), y + ripple, dz * out + dx * wide], n, t * length, 0);
      push([dx * out + bend(y0), y - 0.014, dz * out], n, t * length, 0.04);
      push([dx * out + dz * wide + bend(y0), y - ripple, dz * out - dx * wide], n, t * length, 0.08);
      if (last >= 0) index.push(last, last + 1, a, a, last + 1, a + 1, last + 1, last + 2, a + 1, a + 1, last + 2, a + 2);
      last = a;
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = i * 1.05 + seed;
    const p = push([bend(h), h, 0], [0, 1, 0], 0, 0);
    push([bend(h) + 0.012, h, 0.012], [0, 1, 0], 0, 0.02);
    push([bend(h) + Math.cos(a) * 0.09, h + 0.24 + random() * 0.06, Math.sin(a) * 0.09], [0, 1, 0], 0.2, 0);
    index.push(p, p + 1, p + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

export function cameraPole(k: Kit, h = 6) {
  k.cyl("concrete#8f897c", 0.3, 0.35, 0, -0.2, 0, { sides: 16 });
  k.cyl("paint#c9cac4", 0.09, h, 0, 0, 0, { r2: 0.06, sides: 14 });
  k.box("paint#c9cac4", 1.5, 0.06, 0.06, 0, h - 0.35, 0, { bevel: 0.006 });
  for (const [s, turn] of [[-1, 0.5], [1, -0.7]] as const)
    k.at(s * 0.62, h - 0.62, 0.05, turn, () => {
      k.box("paint#dcdcd6", 0.13, 0.13, 0.36, 0, 0, 0.05, { bevel: 0.02, rx: 0.25 });
      k.box("paint#dcdcd6", 0.17, 0.02, 0.44, 0, 0.14, 0.06, { bevel: 0.006, rx: 0.25 });
      k.cyl("plastic#101214", 0.045, 0.03, 0, 0.03, 0.24, { axis: "z", sides: 14 });
    });
  k.geo("paint#d8d8d2", new THREE.SphereGeometry(0.14, 18, 12), new THREE.Matrix4().makeTranslation(0, h + 0.05, 0.12));
  k.box("paint#9aa09a", 0.45, 0.6, 0.25, 0, 1.4, 0.16, { bevel: 0.015 });
  k.box("plastic#141c30", 0.95, 0.03, 0.6, 0, h + 0.55, -0.05, { rx: 0.6, bevel: 0.005 });
  k.cyl("steel#8a877d", 0.03, 0.5, 0, h, 0, { sides: 8 });
}

export function registerTumenPrints() {
  drawnKey("tumen_road", {
    w: 2.4,
    h: 1.5,
    pxPerM: 700,
    roughness: 0.45,
    draw(c, w, h) {
      c.fillStyle = "#33306f";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#e9e7e0";
      c.lineWidth = w * 0.012;
      c.strokeRect(w * 0.02, h * 0.03, w * 0.96, h * 0.94);
      c.lineWidth = w * 0.045;
      c.beginPath();
      c.moveTo(w * 0.52, h * 0.86);
      c.lineTo(w * 0.52, h * 0.2);
      c.moveTo(w * 0.52, h * 0.6);
      c.lineTo(w * 0.33, h * 0.38);
      c.stroke();
      for (const [x, y, a] of [[0.52, 0.12, 0], [0.29, 0.33, -0.75]] as const) {
        c.save();
        c.translate(w * x, h * y);
        c.rotate(a);
        c.fillStyle = "#e9e7e0";
        c.beginPath();
        c.moveTo(0, -h * 0.05);
        c.lineTo(w * 0.05, h * 0.1);
        c.lineTo(-w * 0.05, h * 0.1);
        c.fill();
        c.restore();
      }
      for (const [line, x, y, s] of [["白金", 0.15, 0.17, 0.12], ["백금", 0.15, 0.31, 0.1], ["三合口岸", 0.78, 0.17, 0.12], ["삼합통상구", 0.78, 0.31, 0.1], ["图们 도문 86km", 0.76, 0.75, 0.085]] as const) text(c, line, w * x, h * y, h * s, { align: "center", colour: "#f2f0ea", weight: 700 });
    },
  });
  drawnKey("tumen_warning", {
    w: 1.2,
    h: 1.6,
    pxPerM: 900,
    roughness: 0.45,
    draw(c, w, h) {
      c.fillStyle = "#1d3f86";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#e9e7e0";
      c.lineWidth = w * 0.015;
      c.strokeRect(w * 0.03, h * 0.025, w * 0.94, h * 0.95);
      text(c, "警 告", w / 2, h * 0.12, h * 0.12, { align: "center", colour: "#f2f0ea", weight: 800 });
      c.fillStyle = "#e3b51d";
      c.beginPath();
      c.moveTo(w / 2, h * 0.22);
      c.lineTo(w * 0.68, h * 0.43);
      c.lineTo(w * 0.32, h * 0.43);
      c.fill();
      text(c, "!", w / 2, h * 0.36, h * 0.15, { align: "center", colour: "#15130e", weight: 800 });
      for (const [i, line] of ["边境管理区", "严禁越境 严禁喊话", "国境管理区 촬영금지", "NO CROSSING"].entries()) text(c, line, w / 2, h * (0.54 + i * 0.1), h * 0.062, { align: "center", colour: "#f2f0ea", weight: 700, max: w * 0.86 });
      text(c, "延边边境管理支队", w / 2, h * 0.93, h * 0.045, { align: "center", colour: "#e9e7e0", weight: 600 });
    },
  });
  drawnKey("tumen_slogan", {
    w: 9,
    h: 1.5,
    pxPerM: 220,
    roughness: 0.6,
    draw(c, w, h) {
      c.fillStyle = "#a81c18";
      c.fillRect(0, 0, w, h);
      text(c, "국경을 굳건히 지키자!", w * 0.5, h * 0.52, h * 0.6, { align: "center", colour: "#f1ead4", weight: 800, max: w * 0.92 });
    },
  });
}
