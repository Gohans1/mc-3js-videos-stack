import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit } from "../kit";
import { FACE, type Side } from "./build";

export interface FacadeOptions {
  w: number;
  d: number;
  floors: number;
  storey?: number;
  bay?: number;
  wall: string;
  ground?: string;
  trim?: string;
  band?: string;
  window?: { w: number; h: number; sill: number; panes?: readonly [across: number, up: number] };
  curtains?: readonly string[];
  drawn?: number;
  lit?: number;
  coolers?: number;
  balconies?: number;
  blind?: readonly Side[];
  doors?: readonly { side: Side; x: number; w: number; h: number; glazed?: boolean }[];
  depth?: number;
  seed?: number;
}

const INSIDE = ["plaster#b8b39c", "plaster#a3ac9f", "plaster#a89a80", "plaster#8fa0a0", "plaster#b5a78d"] as const;

export function facade(k: Kit, o: FacadeOptions): number {
  const random = mulberry32(o.seed ?? 1);
  const [storey, bay, thick] = [o.storey ?? 3, o.bay ?? 3.2, 0.26];
  const glass = o.window ?? { w: 1.4, h: 1.5, sill: 0.9 };
  const depth = Math.min(o.depth ?? 3.2, o.w * 0.4, o.d * 0.4);
  const trim = o.trim ?? "paint#c8c6bb";
  k.baked(() => {
    for (let f = 0; f < o.floors; f++) {
      k.at(0, f * storey, 0, 0, () => {
        for (const side of ["s", "e", "n", "w"] as const) {
          const [along, deep] = side === "s" || side === "n" ? [o.w, o.d] : [o.d, o.w];
          const doors = f ? [] : (o.doors ?? []).filter((q) => q.side === side);
          const n = o.blind?.includes(side) ? 0 : Math.max(1, Math.floor((along - 0.7) / bay));
          const xs = Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * bay);
          const windows = xs.filter((x) => !doors.some((q) => Math.abs(q.x - x) < (q.w + glass.w) / 2 + 0.15));
          const holes = [
            ...windows.map((x) => ({ u0: along / 2 + x - glass.w / 2, u1: along / 2 + x + glass.w / 2, v0: glass.sill, v1: glass.sill + glass.h })),
            ...doors.map((q) => ({ u0: along / 2 + q.x - q.w / 2, u1: along / 2 + q.x + q.w / 2, v0: 0, v1: q.h })),
          ];
          k.with(new THREE.Matrix4().makeRotationY(FACE[side]).multiply(new THREE.Matrix4().makeTranslation(0, 0, deep / 2)), () => {
            k.wall(f ? o.wall : (o.ground ?? o.wall), -along / 2, -thick / 2, along / 2, -thick / 2, 0, storey, thick, holes);
            if (o.band) k.box(o.band, along + 0.12, 0.14, 0.08, 0, storey - 0.14, 0.03, { bevel: 0.012 });
            for (const x of windows) k.at(x, glass.sill, 0, 0, () => pane(k, glass, trim, thick, o, random));
            for (const q of doors) k.at(q.x, 0, 0, 0, () => entry(k, q.w, q.h, trim, thick, q.glazed ?? false));
            if (f && o.balconies) for (const x of windows) if (random() < o.balconies) k.at(x, 0, 0, 0, () => balcony(k, Math.min(bay * 0.86, glass.w + 0.9), o.wall));
            k.indoors(() => {
              for (const x of xs.length ? [...xs.map((v) => v - bay / 2), xs[n - 1]! + bay / 2] : []) if (random() < 0.7) k.box(INSIDE[1], 0.12, storey - 0.18, depth, x, 0.09, -thick - depth / 2, { bevel: 0 });
              for (const x of windows) if (random() < 0.75) furnish(k, x, -thick - depth, random);
            });
            for (const x of windows) if (random() < (o.lit ?? 0.12)) k.box("glow5#ffd9a3", 0.9, 0.05, 0.14, x, storey - 0.24, -thick - depth * 0.5, { bevel: 0 });
          });
        }
        k.indoors(() => {
          k.box(INSIDE[Math.floor(random() * INSIDE.length)]!, o.w - 2 * (depth + thick), storey - 0.1, o.d - 2 * (depth + thick), 0, 0.05, 0, { bevel: 0 });
          k.box("plaster#a7a496", o.w - thick, 0.09, o.d - thick, 0, storey - 0.09, 0, { bevel: 0 });
          k.box("concrete#77736a", o.w - thick, 0.09, o.d - thick, 0, 0, 0, { bevel: 0 });
        });
      });
    }
  });
  return o.floors * storey;
}

function pane(k: Kit, g: NonNullable<FacadeOptions["window"]>, trim: string, thick: number, o: FacadeOptions, random: () => number) {
  const { w, h } = g;
  const [f, z] = [0.06, -0.09];
  for (const s of [-1, 1]) k.box(trim, f, h, 0.08, s * (w / 2 - f / 2), 0, z, { bevel: 0 });
  for (const y of [0, h - f]) k.box(trim, w, f, 0.08, 0, y, z, { bevel: 0 });
  const [nx, ny] = g.panes ?? [2, 1];
  for (let i = 1; i < nx; i++) k.box(trim, 0.045, h, 0.05, -w / 2 + (i * w) / nx, 0, z, { bevel: 0 });
  for (let j = 1; j < ny; j++) k.box(trim, w, 0.04, 0.045, 0, (j * h) / ny - 0.02, z, { bevel: 0 });
  k.sheet("glass#c9d6d2", w - 2 * f, h - 2 * f, 0, h / 2, z);
  k.box("concrete#8f897c", w + 0.14, 0.07, 0.14, 0, -0.07, 0.04, { bevel: 0.01 });
  const cloth = o.curtains;
  if (cloth?.length && random() < (o.drawn ?? 0.55)) {
    const colour = cloth[Math.floor(random() * cloth.length)]!;
    const share = random() < 0.25 ? 0.5 : 0.16 + random() * 0.22;
    k.shaded([0.72, 0.68, 0.62], () => {
      const folds = Math.max(3, Math.round((w * share) / 0.075));
      for (const s of [-1, 1]) for (let i = 0; i < folds; i++) k.shaded(i % 2 ? [1, 1, 1] : [0.62, 0.6, 0.58], () => void k.box(colour, (w * share) / folds + 0.012, h, 0.008, s * (w / 2 - ((i + 0.5) * w * share) / folds), 0, -thick + 0.03 + (i % 2) * 0.025, { bevel: 0, ry: i % 2 ? 0.6 : -0.6 }));
    });
  }
  if (o.coolers && random() < o.coolers)
    k.at((random() - 0.5) * 0.3, -0.72, 0.24, 0, () => {
      k.box("paint#c4c3ba", 0.8, 0.56, 0.3, 0, 0, 0, { bevel: 0.02 });
      k.cyl("plastic#33363a", 0.2, 0.02, -0.12, 0.28, 0.155, { axis: "z", sides: 14 });
      for (const s of [-1, 1]) k.box("steel#6d675c", 0.03, 0.03, 0.36, s * 0.32, -0.03, -0.02, { bevel: 0 });
    });
}

function entry(k: Kit, w: number, h: number, trim: string, thick: number, glazed: boolean) {
  const leaves = Math.max(1, Math.round(w / 1));
  for (const s of [-1, 1]) k.box(trim, 0.09, h, 0.14, s * (w / 2 - 0.045), 0, -0.09, { bevel: 0.008 });
  k.box(trim, w, 0.09, 0.14, 0, h - 0.09, -0.09, { bevel: 0.008 });
  for (let i = 0; i < leaves; i++) {
    const [lw, x] = [(w - 0.18) / leaves, -w / 2 + 0.09 + ((i + 0.5) * (w - 0.18)) / leaves];
    if (glazed) {
      k.sheet("glass#c9d6d2", lw - 0.08, h - 0.3, x, h / 2, -0.09);
      for (const s of [-1, 1]) k.box(trim, 0.05, h - 0.1, 0.05, x + s * (lw / 2 - 0.025), 0, -0.09, { bevel: 0.004 });
      k.cyl("steel#a7a59b", 0.014, 0.5, x + (i % 2 ? -1 : 1) * (lw / 2 - 0.12), 0.85, -0.04, { sides: 7 });
    } else {
      k.box("paint#59695a", lw - 0.02, h - 0.12, 0.05, x, 0.01, -0.1, { bevel: 0.005 });
      for (const y of [0.15, h * 0.52]) k.box("paint#59695a", lw - 0.26, h * 0.32, 0.065, x, y, -0.1, { bevel: 0.012 });
    }
  }
  k.box("concrete#8b867a", w + 0.7, 0.16, 1.1, 0, -0.1, 0.5, { bevel: 0.015 });
  k.box("concrete#857f72", w + 0.9, 0.12, 1.2, 0, h + 0.25, 0.55, { bevel: 0.015 });
  k.box("concrete#77736a", 0.1, h, thick, w / 2 + 0.05, 0, -thick / 2, { bevel: 0 });
}

function balcony(k: Kit, w: number, wall: string) {
  k.box("concrete#8b867a", w, 0.12, 1, 0, 0, 0.5, { bevel: 0.01 });
  k.box(wall, w, 0.85, 0.08, 0, 0.12, 0.96, { bevel: 0.01 });
  for (const s of [-1, 1]) k.box(wall, 0.08, 0.85, 0.92, s * (w / 2 - 0.04), 0.12, 0.5, { bevel: 0.01 });
}

function furnish(k: Kit, x: number, back: number, random: () => number) {
  const kind = random();
  if (kind < 0.4) k.box("timber#6b5238", 0.95, 1.7 + random() * 0.3, 0.4, x + (random() - 0.5) * 1.2, 0.09, back + 0.22, { bevel: 0 });
  else if (kind < 0.75) {
    k.box("timber#7a6146", 1.3, 0.05, 0.65, x, 0.8, back + 1.5, { bevel: 0 });
    for (const s of [-1, 1]) k.box("timber#6b5238", 0.06, 0.72, 0.6, x + s * 0.58, 0.09, back + 1.5, { bevel: 0 });
    k.box("plastic#26292b", 0.42, 0.3, 0.05, x + 0.15, 0.88, back + 1.4, { bevel: 0 });
  } else k.box("plaster#c9c0a8", 0.9, 0.6, 0.02, x, 1.5, back + 0.02, { bevel: 0 });
}
