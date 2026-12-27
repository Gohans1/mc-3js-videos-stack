import { fbm, mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit } from "../kit";
import { clods, ridges } from "../land";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { chair, flatRoof, room } from "./build";
import { facade } from "./facade";
import { hipRoof } from "./posts";

const smooth = THREE.MathUtils.smoothstep;

export const JSA = { huts: [-10, 0, 10], greys: [-21.5, 21], long: 15, wide: 5.6, road: [10.4, 20.6], half: 47 } as const;

const within = (v: number, to: number, soft = 0.4) => 1 - smooth(Math.abs(v), to - soft, to);
export const yardAt = (x: number, z: number) => within(x, 27.5) * within(z, 10.4);
export const roadAt = (x: number, z: number) => Math.max(within(Math.abs(z) - 15.5, 5.2) * within(x, 47), within(Math.abs(x) - 40.5, 3.6) * smooth(Math.abs(z), 15, 16) * within(z, 75));
export const plazaAt = (x: number, z: number) => Math.max(within(x, 9.5) * within(z + 26, 6), within(x, 24) * within(z - 33, 13));

export function jsaHeight(x: number, z: number): number {
  const out = Math.hypot(Math.max(Math.abs(x) - JSA.half, 0), Math.max(Math.abs(z) - 60, 0));
  const paved = Math.max(yardAt(x, z), roadAt(x, z), plazaAt(x, z));
  const beside = smooth(Math.abs(z), 20.6, 30) * smooth(Math.abs(x), 9.5, 13);
  const lawn = 0.12 + 0.7 * beside * smooth(fbm(x * 0.05, z * 0.05, 3, 201), 0.25, 0.75) + clods(x, z, 202) * 0.07;
  const hills = ridges(x + 60, z, 420, 204) * 26 * smooth(out, 60, 460) + ridges(x, z, 1500, 205) * 130 * smooth(out, 500, 2400) + 6 * smooth(out, 4, 60) * fbm(x * 0.012, z * 0.012, 3, 206);
  return lawn * (1 - paved) - 0.06 * paved + hills;
}

function table(k: Kit) {
  k.box("timber#6b4a30", 4.4, 0.06, 1.15, 0, 0.7, 0, { bevel: 0.01 });
  k.box("fabric#2f5a45", 4.42, 0.012, 1.17, 0, 0.76, 0, { bevel: 0.004 });
  for (const s of [-1, 1]) {
    k.box("fabric#2f5a45", 4.42, 0.5, 0.012, 0, 0.27, s * 0.585, { bevel: 0.002 });
    for (const x of [-1.6, 0, 1.6]) k.box("timber#5a3d28", 0.09, 0.7, 0.8, x, 0, 0, { bevel: 0.008 });
  }
  for (let i = -2; i <= 2; i++) {
    k.pipe("plastic#1b1c1c", [[i * 0.8, 0.77, 0], [i * 0.8, 0.92, 0.02], [i * 0.8 + 0.03, 1.02, 0.08]], 0.007, { sides: 6 });
    k.cyl("plastic#1b1c1c", 0.05, 0.02, i * 0.8, 0.772, 0, { sides: 14 });
    k.cyl("plastic#101111", 0.015, 0.05, i * 0.8 + 0.03, 1.0, 0.08, { sides: 8 });
    for (const s of [-1, 1]) k.box("plaster#d8d3c2", 0.21, 0.01, 0.3, i * 0.8 + 0.3, 0.772, s * 0.32, { ry: i * 0.1, bevel: 0.002 });
  }
  for (const s of [-1, 1]) for (let i = -1.5; i <= 1.5; i++) chair(k, i * 1.05, s * 1.05, s > 0 ? Math.PI : 0);
}

function panelRoof(k: Kit, w: number, d: number, y: number, rise: number, over: number, mat: string, gable: string) {
  const slope = Math.atan2(rise, d / 2);
  const run = (d / 2 + over) / Math.cos(slope);
  for (const s of [0, Math.PI])
    k.with(new THREE.Matrix4().makeTranslation(0, y + rise, 0).multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(slope, s, 0, "YXZ"))), () => {
      k.box(mat, w + over * 2, 0.05, run, 0, 0, run / 2, { bevel: 0.006 });
      k.box(mat, w + over * 2, 0.16, 0.03, 0, -0.11, run - 0.01, { bevel: 0.005 });
      const n = Math.max(2, Math.round((w + over * 2) / 0.62));
      for (let i = 0; i <= n; i++) k.box(mat, 0.028, 0.03, run, -w / 2 - over + (i * (w + over * 2)) / n, 0.05, run / 2, { bevel: 0.004 });
      k.box(mat, w + over * 2, 0.012, 0.03, 0, 0.05, run * 0.52, { bevel: 0 });
    });
  k.box(mat, w + over * 2, 0.07, 0.3, 0, y + rise + 0.02, 0, { bevel: 0.03 });
  const shape = new THREE.Shape([new THREE.Vector2(-d / 2, 0), new THREE.Vector2(d / 2, 0), new THREE.Vector2(0, rise)]);
  for (const s of [-1, 1]) k.extrude(gable, shape, 0.1, { bevel: 0, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(s * (w / 2 - 0.05) - 0.05, y, 0) });
}

function porch(k: Kit, wall: string, trim: string, roof: string, open: boolean) {
  const [w, d, h] = [2.5, 1.9, 2.5];
  k.box("concrete#9e9786", w + 0.3, 0.16, d + 0.9, 0, -0.16, d / 2 + 0.3, { bevel: 0.02 });
  if (open) for (const s of [-1, 1]) k.box(trim, 0.11, h, 0.11, s * (w / 2 - 0.06), 0, d - 0.06, { bevel: 0.01 });
  else {
    k.wall(wall, -w / 2, d, w / 2, d, 0, h, 0.09, [{ u0: w / 2 - 0.5, u1: w / 2 + 0.5, v0: 0, v1: 2.08 }]);
    for (const s of [-1, 1]) k.wall(wall, s * (w / 2 - 0.045), 0.04, s * (w / 2 - 0.045), d, 0, h, 0.09);
    k.at(-0.48, 0.02, d, -0.02, () => {
      k.box(wall, 0.94, 2.03, 0.05, 0.48, 0, 0, { bevel: 0.005 });
      k.box("glassDark", 0.5, 0.62, 0.056, 0.48, 1.25, 0, { bevel: 0 });
      k.cyl("steel#a7a59b", 0.02, 0.12, 0.86, 1, 0.06, { sides: 8 });
    });
    for (const s of [-1, 1]) k.box(trim, 0.07, 2.12, 0.13, s * 0.53, 0, d, { bevel: 0.008 });
    k.box(trim, 1.13, 0.07, 0.13, 0, 2.08, d, { bevel: 0.008 });
  }
  k.at(0, 0, d / 2 + 0.29, Math.PI / 2, () => panelRoof(k, d + 0.2, w, h, 0.62, 0.22, roof, wall));
  k.geo("glow4#ffe2b0", new THREE.SphereGeometry(0.06, 12, 8), new THREE.Matrix4().makeTranslation(0, h - 0.12, d + 0.14));
}

export function conferenceHut(k: Kit, o: { wall?: string; trim?: string; roof?: string; open?: boolean } = {}) {
  const [w, d, h] = [JSA.long, JSA.wide, 2.9];
  const [wall, trim, roof] = [o.wall ?? "enamel#6da3c4", o.trim ?? "enamel#82b1cb", o.roof ?? "enamel#a3c1da"];
  k.box("concrete#a39c8c", w + 0.3, 0.46, d + 0.3, 0, -0.3, 0, { bevel: 0.03 });
  k.at(0, 0.16, 0, 0, () => {
    const at = [-5.9, -4.1, -2.3, -0.5, 1.3, 3.1, 4.9];
    room(k, {
      w, d, h, thick: 0.16, wall, lining: "enamel#d9ded8", trim, floor: "mat#75614a", ceiling: "enamel#e6eefa",
      openings: [
        ...at.flatMap((x) => (["s", "n"] as const).map((side) => ({ side, x: side === "s" ? x : -x, w: 1.3, h: 0.95, sill: 1.35, panes: [2, 1] as const }))),
        { side: "e", x: 0, w: 1, h: 2.05, kind: "gap" }, { side: "w", x: 0, w: 1, h: 2.05, kind: "gap" },
        { side: "e", x: 2, w: 0.9, h: 0.95, sill: 1.35, panes: [2, 1] }, { side: "w", x: 2, w: 0.9, h: 0.95, sill: 1.35, panes: [2, 1] },
      ],
      furnish: (f) => {
        f.at(0, 0, 0, Math.PI / 2, () => table(f));
        for (const s of [-1, 1]) {
          for (const z of [-1.75, 1.75]) {
            f.box("timber#6d543c", 1.8, 0.05, 0.62, s * 4.6, 0.72, z, { bevel: 0.006 });
            for (const x of [-0.8, 0.8]) f.box("timber#6d543c", 0.05, 0.7, 0.55, s * 4.6 + x, 0, z, { bevel: 0.004 });
            for (const x of [-0.45, 0.45]) chair(f, s * 4.6 + x, z - Math.sign(z) * 0.62, z > 0 ? 0 : Math.PI);
          }
          f.cyl("alu#b5b2a8", 0.012, 1.7, s * 6.6, 0, -2.2, { sides: 8 });
          f.print(s < 0 ? "print_un_flag" : "print_kpa_flag", 0.5, 0.8, s * 6.6 + 0.2, 1.25, -2.19);
          f.box("paint#c9c7bb", 0.9, 0.3, 0.22, s * 3.2, 2.42, -d / 2 + 0.3, { bevel: 0.03 });
        }
        for (const x of [-5, -1.7, 1.7, 5]) f.box("glow7#fff0d6", 1.2, 0.05, 0.16, x, h - 0.09, 0, { bevel: 0.01 });
      },
    });
    for (const s of [-1, 1]) {
      for (let x = -w / 2 + 0.3; x <= w / 2; x += 0.6) if (!at.some((c) => Math.abs(c * s - x) < 0.7)) k.box(wall, 0.05, h, 0.02, x, 0, s * (d / 2 + 0.008), { bevel: 0.005 });
      k.box(wall, w, 0.07, 0.07, 0, 1.24, s * (d / 2 + 0.03), { bevel: 0.01 });
      k.box("mat#55524b", w, 0.18, 0.02, 0, 0, s * (d / 2 + 0.01), { bevel: 0.004 });
      k.pipe(trim, [[s * 7.1, h - 0.02, d / 2 + 0.36], [s * 7.1, h - 0.24, d / 2 + 0.07], [s * 7.1, 0.02, d / 2 + 0.07]], 0.038, { sides: 8 });
      k.at((s * w) / 2, 0, 0, (s * Math.PI) / 2, () => porch(k, wall, trim, roof, s < 0 && !!o.open));
      k.print("print_drawn_jsa_hut", 1.5, 0.3, s * (w / 2 + 2.12), 2.32, 0, { ry: (s * Math.PI) / 2 });
      k.at(s * 5.4, -0.02, -d / 2 - 0.42, 0, () => {
        k.box("paint#c4c3b8", 0.86, 0.66, 0.34, 0, 0, 0, { bevel: 0.02 });
        k.cyl("plastic#2c2e2e", 0.23, 0.02, -0.12, 0.33, -0.18, { axis: "z", sides: 20 });
        for (let r = 0.06; r < 0.23; r += 0.055) k.geo("plastic#b9b8ae", new THREE.TorusGeometry(r, 0.005, 4, 20), new THREE.Matrix4().makeTranslation(-0.12, 0.33, -0.195));
        k.pipe("plastic#c9c7ba", [[0.4, 0.4, 0], [0.55, 0.5, 0.2], [0.55, 1.9, 0.38]], 0.03, { sides: 7 });
      });
    }
    panelRoof(k, w, d, h, 1.05, 0.42, roof, wall);
    k.cyl(roof, 0.17, 0.42, 3.6, h + 1.0, 0, { sides: 14 });
    k.lathe(roof, [[0.34, 0], [0.3, 0.1], [0.05, 0.2], [0, 0.2]], 3.6, h + 1.42, 0, { sides: 16 });
  });
}

export function greyHut(k: Kit) {
  const [w, d, h] = [15.5, 7.4, 3.1];
  k.box("concrete#a39c8c", w + 0.5, 0.4, d + 0.5, 0, -0.26, 0, { bevel: 0.03 });
  k.at(0, 0.14, 0, 0, () => {
    const at = [-5.6, -4.3, 0.2, 1.5, 4.6, 5.9];
    room(k, {
      w, d, h, thick: 0.24, wall: "block#c9bfa8", trim: "paint#4a453d", door: "paint#4a453d", lamp: 9, lining: "plaster#c4bda6", floor: "mat#6d5a44",
      openings: [...at.flatMap((x) => (["s", "n"] as const).map((side) => ({ side, x, w: 1, h: 1.15, sill: 1.1, panes: [2, 1] as const }))), { side: "e", x: 0, w: 1.1, h: 2.15, kind: "door" }, { side: "w", x: 0, w: 1.1, h: 2.15, kind: "door", open: 0.4 }],
      furnish: (f) => {
        f.at(-3, 0, 0, Math.PI / 2, () => table(f));
        for (const x of [2.4, 5.4])
          for (const s of [-1, 1]) {
            f.box("timber#6d543c", 1.4, 0.05, 0.7, x, 0.72, s * 2.1, { bevel: 0.006 });
            for (const e of [-0.6, 0.6]) f.box("timber#6d543c", 0.05, 0.7, 0.6, x + e, 0, s * 2.1, { bevel: 0.004 });
            chair(f, x, s * 1.4, s > 0 ? 0 : Math.PI);
          }
      },
    });
    for (const s of [-1, 1]) k.box("block#beb49d", w + 0.06, 0.16, 0.08, 0, h - 0.2, s * (d / 2), { bevel: 0.01 });
    hipRoof(k, w + 1.3, d + 1.3, h, 1.75, "sheeting#c9cbc6");
    for (const s of [-1, 1])
      k.at((s * w) / 2, 0, 0, (s * Math.PI) / 2, () => {
        for (const e of [-1, 1]) {
          k.box("block#c9bfa8", 0.9, 2.55, 0.24, e * 1.35, 0, 1.9, { bevel: 0.02 });
          k.box("block#c9bfa8", 0.24, 2.55, 1.9, e * 1.68, 0, 0.95, { bevel: 0.02 });
        }
        k.at(0, 0, 1.33, Math.PI / 2, () => panelRoof(k, 2.1, 3.6, 2.55, 0.6, 0.25, "enamel#c9cbc6", "block#c9bfa8"));
      });
  });
}

function stairsWide(k: Kit, w: number, rise: number, z: number, dir: number, mat = "concrete#aaa392") {
  const n = Math.round(rise / 0.16);
  for (let i = 0; i < n; i++) k.box(mat, w, (rise * (i + 1)) / n, 0.36, 0, 0, z + dir * (n - i - 0.5) * 0.35, { bevel: 0.014 });
  for (const s of [-1, 1]) k.box("concrete#9f9887", 0.6, rise + 0.35, n * 0.35 + 0.2, s * (w / 2 + 0.3), 0, z + (dir * n * 0.35) / 2, { bevel: 0.03 });
}

function glazing(k: Kit, w: number, h: number, bay: number, depth: number, seed: number, frame = "paint#3c4244") {
  const random = mulberry32(seed);
  const n = Math.round(w / bay);
  k.sheet("glass#b4c8c8", w, h, 0, h / 2, 0);
  k.baked(() => {
    for (let i = 0; i <= n; i++) k.box(frame, 0.07, h, 0.12, -w / 2 + (i * w) / n, 0, 0, { bevel: 0.008 });
    for (const y of [0, h * 0.3, h - 0.07]) k.box(frame, w, 0.07, 0.11, 0, y, 0, { bevel: 0.008 });
  });
  k.indoors(() => {
    k.box("concrete#8d877a", w, 0.08, depth, 0, -0.08, -depth / 2, { bevel: 0 });
    k.box("plaster#b9b6aa", w, 0.08, depth, 0, h, -depth / 2, { bevel: 0 });
    k.box("plaster#b5ab95", w, h, 0.1, 0, 0, -depth, { bevel: 0 });
    for (let x = -w / 2; x <= w / 2 + 0.01; x += w / Math.max(1, Math.round(w / 6))) k.box("plaster#c0b8a4", 0.14, h, depth, x, 0, -depth / 2, { bevel: 0 });
    for (let x = -w / 2 + 1.3; x < w / 2 - 1; x += 2.2) {
      const kind = random();
      if (kind < 0.35) {
        k.box("timber#7a5f42", 1.5, 0.06, 0.7, x, 0.7, -depth + 1.6, { bevel: 0.006 });
        for (const e of [-0.65, 0.65]) k.box("timber#6b5238", 0.06, 0.7, 0.6, x + e, 0, -depth + 1.6, { bevel: 0 });
        k.box("plastic#24282b", 0.5, 0.34, 0.05, x, 0.78, -depth + 1.45, { bevel: 0.006 });
      } else if (kind < 0.6) k.box("timber#6b5238", 1.1, 1.9, 0.4, x, 0, -depth + 0.25, { bevel: 0.01 });
      else if (kind < 0.8) k.box("fabric#7d3a34", 1.7, 0.75, 0.7, x, 0, -depth + 0.6, { bevel: 0.08 });
    }
    for (let x = -w / 2 + 1.6; x < w / 2; x += 3.2) k.box("glow5#ffe3bd", 1.3, 0.04, 0.24, x, h - 0.05, -depth * 0.45, { bevel: 0 });
  });
}

const sail = (x: number) => 3.1 * (Math.abs(x) / 21) ** 2.1;

export function freedomHouse(k: Kit) {
  const [stone, light, base, front] = ["block#b3aca0", "block#c6c0b4", 1.2, 8] as const;
  k.box("concrete#b1a998", 44, base + 0.3, 23, 0, -0.3, 0.5, { bevel: 0.04 });
  stairsWide(k, 20, base, 12, 1);
  k.at(0, base, 0, 0, () => {
    k.at(0, 0, front - 1.6, 0, () => glazing(k, 26, 4, 1.45, 7, 301));
    k.box(light, 7.4, 0.3, 1.6, 0, 2.75, front - 0.9, { bevel: 0.02 });
    for (let i = 0; i < 7; i++) k.box("paint#2f3436", 0.08, 2.7, 0.12, -3.3 + i * 1.1, 0, front - 1.45, { bevel: 0.01 });
    for (const x of [-11.5, -5.2, 5.2, 11.5]) k.cyl(light, 0.62, 4.2, x, 0, front - 0.6, { sides: 32 });
    k.box(stone, 32, 0.6, 16.4, 0, 4, -0.1, { bevel: 0.03 });
    const holes = [{ u0: 5, u1: 27, v0: 0.5, v1: 3.5 }, { u0: 1.6, u1: 2.8, v0: 0.5, v1: 3.4 }, { u0: 29.2, u1: 30.4, v0: 0.5, v1: 3.4 }];
    for (const s of [0, Math.PI])
      k.at(0, 0, 0, s, () => {
        k.wall(stone, -16, front - 0.15, 16, front - 0.15, 4.6, 7, 0.3, holes);
        k.at(0, 5.1, front - 0.22, 0, () => glazing(k, 22, 3, 1.38, 5, 302 + s));
        for (const x of [-13.8, 13.8]) k.at(x, 5.1, front - 0.2, 0, () => glazing(k, 1.2, 2.9, 1.2, 3, 303));
        for (let i = 0; i < 9; i++)
          k.at(-12.8 + i * 3.2, 9.55, front + 0.02, 0, () => {
            k.box(light, 1.25, 1.25, 0.07, 0, 0, 0, { bevel: 0.015 });
            k.box(stone, 1.0, 1.0, 0.09, 0, 0.125, 0, { bevel: 0.01 });
            for (const [w, h, y] of [[0.75, 0.09, 0.58], [0.09, 0.75, 0.25], [0.45, 0.45, 0.4]] as const) k.box(light, w, h, 0.12, 0, y, 0, { bevel: 0.01 });
          });
        for (const y of [4.6, 8.35, 11.3]) k.box(light, 32.2, 0.28, 0.18, 0, y, front + 0.04, { bevel: 0.02 });
        for (let x = -15.6; x <= 15.7; x += 1.04) k.box("mat#6b665c", 0.02, 2.65, 0.01, x, 8.64, front + 0.003, { bevel: 0 });
        k.at(0, 11.6, front - 3.4, 0, () => glazing(k, 24, 2.6, 1.6, 4, 305));
      });
    for (const s of [-1, 1]) {
      k.wall(stone, s * 15.85, -front, s * 15.85, front, 0, 11.6, 0.3, [2.2, 6.7, 11.2].flatMap((u) => [0.9, 5.1].map((v) => ({ u0: u, u1: u + 2.6, v0: v, v1: v + 2.6 }))));
      k.at(s * 15.8, 0, 0, (s * Math.PI) / 2, () => {
        for (const x of [-4.5, 0, 4.5]) for (const y of [0.9, 5.1]) k.at(x, y, 0, 0, () => glazing(k, 2.6, 2.6, 1.3, 3, 306 + y));
      });
      k.wall(stone, s * 12, -4.6, s * 12, 4.6, 11.6, 2.8, 0.25);
      for (const e of [-1, 1]) {
        for (const [x, r] of [[14.4, 0.42], [16.9, 0.5], [18.6, 0.5]] as const) k.cyl(light, r, 14.8 + sail(x), s * x, 0, e * (front + (x > 15 ? 0.4 : 0.9)), { sides: 28 });
        k.cyl(light, 0.36, 3.4 + sail(9), s * 9, 11.6, e * 6.6, { sides: 24 });
      }
    }
    k.box("concrete#a59d8d", 31.6, 0.2, 15.6, 0, 11.45, 0, { bevel: 0.02 });
    const n = 28;
    for (let i = 0; i < n; i++) {
      const [a, b] = [-21 + (42 * i) / n, -21 + (42 * (i + 1)) / n];
      const [ya, yb] = [15 + sail(a), 15 + sail(b)];
      const long = Math.hypot(b - a, yb - ya) + 0.03;
      k.with(new THREE.Matrix4().makeRotationZ(Math.atan2(yb - ya, b - a)).setPosition((a + b) / 2, (ya + yb) / 2, 0), () => {
        k.box("enamel#a9adae", long, 0.75, 21, 0, 0, 0, { bevel: 0 });
        k.box("enamel#8f9596", long, 0.12, 21.3, 0, 0.75, 0, { bevel: 0 });
        k.box("mat#5c5f5f", 0.03, 0.75, 21.04, long / 2, 0, 0, { bevel: 0 });
      });
    }
    hipRoof(k, 11, 8, 15.9, 1.5, "enamel#8f9c9e");
    k.box("paint#8d9190", 2.6, 1.1, 1.8, -7, 15.9, -2, { bevel: 0.03 });
    for (const [x, h] of [[-6, 5], [-5.4, 3.6]] as const) k.pipe("steel#8b8a80", [[x, 16, -2], [x, 16 + h, -2]], 0.03, { sides: 6 });
    k.print("print_drawn_jsa_freedom", 4.4, 0.62, 0, 3.42, front - 0.72);
  });
}

export function bluePost(k: Kit) {
  const o = { wall: "enamel#7ba4c2", trim: "paint#c9cbc4", window: { w: 1.5, h: 1.15, sill: 1.0, panes: [2, 1] as const }, curtains: ["fabric#9aa5a8"], drawn: 0.4, lit: 0.4 };
  const top = facade(k, { ...o, w: 13, d: 8, floors: 2, storey: 2.9, bay: 2.4, coolers: 0.3, seed: 311, doors: [{ side: "s", x: 0, w: 1.2, h: 2.2 }] });
  hipRoof(k, 14.4, 9.4, top, 1.8, "roofTile#6f665c");
  k.at(-3, 0, -2.4, 0, () => {
    const high = facade(k, { ...o, w: 5, d: 5, floors: 4, storey: 2.7, bay: 2, seed: 312 });
    flatRoof(k, 5, 5, high, { over: 0.3, parapet: 0.9 });
    k.pipe("steel#8b8a80", [[1.6, high, 0], [1.6, high + 6, 0]], 0.04, { sides: 6 });
    k.geo("paint#c2331f", new THREE.SphereGeometry(0.3, 16, 12), new THREE.Matrix4().makeTranslation(1.6, high + 5.4, 0));
  });
  k.at(8.6, 0, -2, 0, () => mast(k, 13));
}

function mast(k: Kit, h: number) {
  for (const a of [0, 2.094, 4.189]) {
    const [x, z] = [Math.cos(a) * 0.32, Math.sin(a) * 0.32];
    k.pipe("steel#9a978c", [[x, 0, z], [x, h, z]], 0.026, { sides: 6 });
    for (let y = 0; y < h - 0.6; y += 0.6) k.pipe("steel#9a978c", [[x, y, z], [Math.cos(a + 2.094) * 0.32, y + 0.6, Math.sin(a + 2.094) * 0.32]], 0.012, { sides: 5 });
  }
  for (const [y, r] of [[h - 1, 0.5], [h - 2.4, 0.35]] as const) k.with(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, y, 0.45), () => void k.lathe("paint#d1d0c8", [[0, 0], [r * 0.7, 0.06], [r, 0.2], [r * 0.98, 0.21], [0, 0.03]], 0, 0, 0, { sides: 20 }));
}

export function panmungak(k: Kit) {
  const stone = "render#c9c3b2";
  const base = 1.7;
  const window = { w: 1.5, h: 2.1, sill: 0.8, panes: [2, 3] as const };
  k.box("concrete#a19a8a", 46, base + 0.3, 15, 0, -0.3, 0, { bevel: 0.04 });
  stairsWide(k, 15, base, 7.5, 1);
  k.at(0, base, 0, 0, () => {
    for (const s of [-1, 1])
      k.at(s * 14.2, 0, 0, 0, () => {
        const top = facade(k, { w: 14.4, d: 11, floors: 2, storey: 3.9, bay: 2.75, wall: stone, ground: "concrete#aaa493", band: "concrete#b1ab9b", trim: "paint#7f7a68", window, curtains: ["fabric#b5ae98"], drawn: 0.8, lit: 0.18, depth: 3.6, seed: 220 + s });
        flatRoof(k, 14.4, 11, top, { over: 0.6, mat: "concrete#b1ab9b", parapet: 0.7 });
        for (let x = -5.5; x <= 5.5; x += 2.75) k.box("concrete#b5af9f", 0.42, top, 0.3, x, 0, 5.6, { bevel: 0.03 });
      });
    const top = facade(k, { w: 14, d: 12, floors: 3, storey: 3.9, bay: 2.6, wall: stone, band: "concrete#b1ab9b", trim: "paint#7f7a68", window, curtains: ["fabric#b5ae98"], drawn: 0.6, lit: 0.25, depth: 3.6, seed: 223, doors: [{ side: "s", x: 0, w: 3.6, h: 3, glazed: true }] });
    flatRoof(k, 14, 12, top, { over: 0.8, mat: "concrete#b1ab9b", parapet: 1.1 });
    for (const x of [-6, -3.6, 3.6, 6]) k.box("concrete#b5af9f", 0.75, 7.6, 0.75, x, 0, 8.6, { bevel: 0.04 });
    k.box("concrete#b1ab9b", 14, 0.5, 4, 0, 3.72, 7.6, { bevel: 0.04 });
    k.box("concrete#b1ab9b", 14.6, 0.6, 4.2, 0, 7.6, 7.5, { bevel: 0.04 });
    for (let x = -6.6; x <= 6.6; x += 0.55) k.box("concrete#b5af9f", 0.16, 0.7, 0.16, x, 4.2, 9.4, { bevel: 0.02 });
    k.box("concrete#b1ab9b", 14, 0.16, 0.3, 0, 4.9, 9.4, { bevel: 0.03 });
    k.box("paint#8c887c", 4.6, 1.15, 0.12, 0, 7.35, 9.62, { bevel: 0.01 });
    k.print("print_drawn_jsa_panmungak", 4.4, 1, 0, 7.93, 9.69);
    k.print("print_redstar", 1.4, 1.4, 0, top + 0.75, 6.9);
    for (const s of [-1, 1]) k.with(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(s * 5.6, top + 1.7, 5.8), () => void k.lathe("paint#8d918a", [[0.05, -0.4], [0.07, -0.15], [0.16, 0], [0.36, 0.2], [0.35, 0.21], [0.13, 0], [0, -0.05]], 0, 0, 0, { sides: 22 }));
  });
}

export function lineSlab(k: Kit, length: number) {
  k.box("concrete#bdb6a6", length, 0.17, 0.52, 0, -0.05, 0, { bevel: 0.025 });
}

export function hutYard(k: Kit) {
  k.floor("sand#c7ab7c", -1.35, -9.8, 1.35, 9.8, 0.012);
  for (const s of [-1, 1]) {
    for (const x of [1.42, 1.86]) k.box("concrete#a39b89", 0.1, 0.14, 19.6, s * x, -0.1, 0, { bevel: 0.012 });
    for (let z = -9.6; z < 9.7; z += 0.6) k.box("concrete#8f8878", 0.34, 0.05, 0.56, s * 1.64, -0.03, z, { bevel: 0.01 });
  }
}

export function flagTower(k: Kit, height: number, flag: string, ratio: number) {
  const half = (y: number) => 7.5 * (1 - y / height) ** 1.5 + 1.1;
  const levels = 20;
  for (let i = 0; i < levels; i++) {
    const [y0, y1] = [(height * i) / levels, (height * (i + 1)) / levels];
    const [a, b] = [half(y0), half(y1)];
    const mat = i % 4 < 2 ? "paint#c4c2b6" : "paint#a5482f";
    for (let s = 0; s < 4; s++)
      k.with(new THREE.Matrix4().makeRotationY((s * Math.PI) / 2), () => {
        k.pipe(mat, [[a, y0, a], [b, y1, b]], 0.28, { sides: 6 });
        k.pipe(mat, [[-a, y0, a], [b, y1, b]], 0.12, { sides: 5 });
        k.pipe(mat, [[a, y0, a], [-b, y1, b]], 0.12, { sides: 5 });
        k.pipe(mat, [[-b, y1, b], [b, y1, b]], 0.14, { sides: 5 });
      });
  }
  const w = height * 0.19;
  k.at(0, height, 0, 0, () => {
    k.cyl("paint#c4c2b6", 0.35, w * ratio + 2, 0, -1, 0, { sides: 10 });
    const g = new THREE.PlaneGeometry(w, w * ratio, 24, 6);
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin((p.getX(i) / w) * 8) * 0.06 * w * (p.getX(i) / w + 0.5));
    g.computeVertexNormals();
    for (const s of [0, Math.PI]) k.geo(flag, g, new THREE.Matrix4().makeRotationY(s).setPosition(w / 2, (w * ratio) / 2, s ? -0.05 : 0.05), true);
  });
}

export function registerJsaPrints() {
  drawnKey("jsa_dprk_flag", {
    w: 3,
    h: 1.5,
    pxPerM: 340,
    roughness: 0.85,
    draw(c, w, h) {
      for (const [y, tall, colour] of [[0, 1, "#1f4a8c"], [1 / 6, 2 / 3, "#e8e4da"], [2 / 9, 5 / 9, "#b81f24"]] as const) {
        c.fillStyle = colour;
        c.fillRect(0, h * y, w, h * tall);
      }
      const [x, y, r] = [w / 3, h / 2, h * 0.222];
      c.fillStyle = "#e8e4da";
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#b81f24";
      c.beginPath();
      for (let i = 0; i < 10; i++) c.lineTo(x + Math.sin((i * Math.PI) / 5) * r * (i % 2 ? 0.382 : 1), y - Math.cos((i * Math.PI) / 5) * r * (i % 2 ? 0.382 : 1));
      c.fill();
    },
  });
  drawnKey("jsa_hut", {
    w: 1.3,
    h: 0.3,
    pxPerM: 1100,
    roughness: 0.5,
    draw(c, w, h) {
      c.fillStyle = "#e4e2d8";
      c.fillRect(0, 0, w, h);
      text(c, "MAC CONFERENCE ROOM", w / 2, h * 0.32, h * 0.3, { align: "center", colour: "#1d3f6e", weight: 800, max: w * 0.94 });
      text(c, "군사정전위원회 회의실", w / 2, h * 0.7, h * 0.3, { align: "center", colour: "#1d3f6e", weight: 700, max: w * 0.94 });
    },
  });
  for (const [name, line, w, colour, ground] of [["jsa_freedom", "자유의 집", 7, "#22282b", "#b9b5a8"], ["jsa_panmungak", "판 문 각", 4.4, "#8f1d18", "#d3cdbb"]] as const)
    drawnKey(name, {
      w,
      h: 1,
      pxPerM: 260,
      roughness: 0.7,
      draw(c, pw, ph) {
        c.fillStyle = ground;
        c.fillRect(0, 0, pw, ph);
        text(c, line, pw / 2, ph * 0.52, ph * 0.72, { align: "center", colour, weight: 800, max: pw * 0.9 });
      },
    });
}
