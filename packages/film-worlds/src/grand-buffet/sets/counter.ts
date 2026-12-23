import * as THREE from "three";

import { toeGlow } from "../contact";
import { fuse, mesh, pane, panels, rod, sign, slab } from "../kit";
import { COUNTER_TOP, type V3 } from "../layout";
import type { Materials } from "../materials";

const WELL_FLOOR = COUNTER_TOP - 0.16;

export interface Well {
  x: number;
  z: number;
  w: number;
  d: number;
}
export interface CounterOptions {
  w: number;
  d: number;
  body: THREE.Material;
  top: THREE.Material;
  wells?: Well[];
  guard?: "both" | "front" | "none";
  lamps?: number;
  lampZ?: number;
  niches?: [number, number][];
  fluted?: boolean;
}

export function counter(m: Materials, name: string, opts: CounterOptions) {
  const g = new THREE.Group();
  g.name = name;
  const still = new THREE.Group();
  const { w, d } = opts;
  const t = 0.05;
  const h = COUNTER_TOP - t;
  slab(w - 0.12, 0.1, d - 0.12, m.blackMatte, [0, 0, 0], still);
  slab(w - 0.1, 0.012, d - 0.1, m.warmGlow, [0, 0.1, 0], still, 0.003);
  const side = 0.04;
  const niches = opts.niches ?? [];
  const face = (z: number, gaps: [number, number][]) => {
    const edges = [-w / 2, ...gaps.flat(), w / 2];
    for (let i = 0; i < edges.length; i += 2) {
      const [a, b] = [edges[i]!, edges[i + 1]!];
      if (b - a > 0.01) panels(b - a, h - 0.112, side, opts.body, [(a + b) / 2, 0.112, z], still);
      if (opts.fluted) for (let x = a + 0.03; x < b - 0.02; x += 0.055) rod([x, 0.12, z + Math.sign(z) * side * 0.5], [x, h - 0.01, z + Math.sign(z) * side * 0.5], 0.02, opts.body, still, 8);
    }
    for (const [a, b] of gaps) {
      slab(b - a, 0.06, side, opts.body, [(a + b) / 2, 0.112, z], still, 0.004);
      slab(b - a, 0.07, side, opts.body, [(a + b) / 2, h - 0.07, z], still, 0.004);
      const inward = z - Math.sign(z) * 0.2;
      slab(b - a, 0.02, 0.4, m.walnut, [(a + b) / 2, 0.16, inward], still, 0.003);
      slab(b - a, 0.018, 0.36, m.walnut, [(a + b) / 2, 0.45, inward], still, 0.003);
      slab(b - a - 0.06, 0.01, 0.02, m.warmGlow, [(a + b) / 2, h - 0.085, z - Math.sign(z) * 0.06], still, 0.003);
      slab(b - a - 0.06, 0.01, 0.02, m.warmGlow, [(a + b) / 2, 0.437, z - Math.sign(z) * 0.06], still, 0.003);
      panels(b - a, WELL_FLOOR - 0.122, 0.02, m.walnut, [(a + b) / 2, 0.112, z - Math.sign(z) * 0.41], still);
    }
  };
  face(d / 2 - side / 2, niches);
  face(-d / 2 + side / 2, []);
  for (const s of [-1, 1]) slab(side, h - 0.112, d - 0.02, opts.body, [s * (w / 2 - side / 2), 0.112, 0], still, 0.004);

  const over = 0.035;
  const [X0, X1, Z0, Z1] = [-w / 2 - over, w / 2 + over, -d / 2 - over, d / 2 + over];
  const wells = [...(opts.wells ?? [])].sort((a, b) => a.x - b.x);
  const top = (x0: number, x1: number, z0: number, z1: number) => {
    if (x1 - x0 > 0.002 && z1 - z0 > 0.002) slab(x1 - x0, t, z1 - z0, opts.top, [(x0 + x1) / 2, h, (z0 + z1) / 2], still, 0.002);
  };
  const xs = [...new Set([X0, X1, ...wells.flatMap((o) => [o.x - o.w / 2, o.x + o.w / 2])])].sort((a, b) => a - b);
  for (let i = 0; i + 1 < xs.length; i++) {
    const mid = (xs[i]! + xs[i + 1]!) / 2;
    const cut = wells.filter((o) => Math.abs(mid - o.x) < o.w / 2).sort((a, b) => a.z - b.z);
    let z = Z0;
    for (const o of cut) {
      top(xs[i]!, xs[i + 1]!, z, o.z - o.d / 2);
      z = o.z + o.d / 2;
    }
    top(xs[i]!, xs[i + 1]!, z, Z1);
  }
  for (const o of wells) {
    const r = 0.018;
    for (const s of [-1, 1]) {
      slab(o.w + 2 * r, 0.008, r * 2, m.rim, [o.x, COUNTER_TOP, o.z + (s * o.d) / 2], still, 0.002);
      slab(r * 2, 0.008, o.d, m.rim, [o.x + (s * o.w) / 2, COUNTER_TOP, o.z], still, 0.002);
      slab(o.w, 0.16, 0.004, m.steel, [o.x, WELL_FLOOR, o.z + (s * o.d) / 2], still, 0.001);
      slab(0.004, 0.16, o.d, m.steel, [o.x + (s * o.w) / 2, WELL_FLOOR, o.z], still, 0.001);
    }
    slab(o.w, 0.004, o.d, m.steel, [o.x, WELL_FLOOR, o.z], still, 0.001);
  }

  const sides = opts.guard === "both" ? [1, -1] : opts.guard === "front" ? [1] : [];
  const posts = Math.max(2, Math.round(w / 1.25) + 1);
  const shelfY = COUNTER_TOP + 0.52;
  const shelfD = opts.guard === "both" ? 0.5 : 0.34;
  const shelfZ = opts.guard === "both" ? 0 : -d / 2 + 0.22;
  if (sides.length) {
    for (let i = 0; i < posts; i++) {
      const x = -w / 2 + 0.06 + (i * (w - 0.12)) / (posts - 1);
      rod([x, COUNTER_TOP, shelfZ], [x, shelfY + 0.02, shelfZ], 0.014, m.brass, still);
      for (const s of sides) {
        const zTop = shelfZ + (s * shelfD) / 2;
        const zLow = s * (d / 2 - 0.06);
        rod([x, shelfY, zTop], [x, shelfY - 0.21, zLow], 0.009, m.brass, still);
        rod([x, shelfY, shelfZ], [x, shelfY, zTop], 0.009, m.brass, still);
      }
    }
    pane(w - 0.04, shelfD, m.guard, [0, shelfY + 0.012, shelfZ], [-Math.PI / 2, 0, 0], still, { edge: m.glassEdge });
    for (const s of sides) {
      const zTop = shelfZ + (s * shelfD) / 2;
      const zLow = s * (d / 2 - 0.06);
      const run = Math.hypot(0.21, zLow - zTop);
      pane(w - 0.04, run, m.guard, [0, shelfY - 0.105, (zTop + zLow) / 2], [s * -Math.atan2(Math.abs(zLow - zTop), 0.21), 0, 0], still, { edge: m.glassEdge });
      rod([-w / 2 + 0.02, shelfY, zTop], [w / 2 - 0.02, shelfY, zTop], 0.01, m.brass, still);
      rod([-w / 2 + 0.02, shelfY - 0.21, zLow], [w / 2 - 0.02, shelfY - 0.21, zLow], 0.01, m.brass, still);
    }
  }
  if (opts.lamps) {
    const z = opts.lampZ ?? 0;
    const rail = COUNTER_TOP + 1.18;
    for (const s of [-1, 1]) rod([s * (w / 2 - 0.08), COUNTER_TOP, z], [s * (w / 2 - 0.08), rail, z], 0.018, m.brass, still);
    rod([-w / 2 + 0.06, rail, z], [w / 2 - 0.06, rail, z], 0.018, m.brass, still);
    for (let i = 0; i < opts.lamps; i++) heatLamp(m, still, [-w / 2 + ((i + 0.5) * w) / opts.lamps, rail, z]);
  }
  g.add(fuse(still, `${name} counter`));
  toeGlow(g, w - 0.04, d - 0.04);
  return g;
}

export function heatLamp(m: Materials, parent: THREE.Object3D, at: V3, drop = 0.2) {
  const [x, y, z] = at;
  rod([x, y, z], [x, y - drop, z], 0.007, m.brass, parent, 8);
  const shade = mesh(
    new THREE.LatheGeometry(
      [[0.02, 0.17], [0.034, 0.165], [0.042, 0.13], [0.07, 0.1], [0.1, 0.05], [0.112, 0], [0.108, 0], [0.095, 0.05], [0.066, 0.096], [0.03, 0.12]].map(([a, b]) => new THREE.Vector2(a!, b!)),
      32,
    ),
    m.copper,
    [x, y - drop - 0.17, z],
    parent,
  );
  mesh(new THREE.SphereGeometry(0.036, 16, 12), m.heat, [x, y - drop - 0.11, z], parent).castShadow = false;
  return shade;
}

export function spill(parent: THREE.Object3D, at: V3, target: V3, opts: { colour?: string; candela: number; angle?: number; reach?: number }) {
  const light = new THREE.SpotLight(opts.colour ?? "#ffc48a", opts.candela, opts.reach ?? 3.2, opts.angle ?? 0.95, 1, 2);
  light.name = "Lamp spill";
  light.position.set(...at);
  light.target.position.set(...target);
  parent.add(light, light.target);
  return light;
}

export function dishLabel(m: Materials, text: string, opts: { note?: string; width?: number } = {}) {
  const w = opts.width ?? 0.13;
  const g = new THREE.Group();
  g.name = `Label ${text}`;
  const card = sign(w, 0.062, {
    bg: "#1b1c1e",
    pxPerM: 2600,
    lines: [
      { text, size: 0.34, y: opts.note ? 0.36 : 0.52 },
      ...(opts.note ? [{ text: opts.note, size: 0.2, y: 0.74, ink: "#d9b27c", weight: "400" }] : []),
    ],
  });
  card.position.set(0, 0.0365, 0.002);
  card.rotation.x = -0.28;
  slab(0.05, 0.007, 0.03, m.brass, [0, 0, 0], g, 0.002);
  g.add(card);
  return g;
}
