import * as THREE from "three";

import { airlineMark } from "../flights";
import { creaseNormals, type Kit, type Mat, roundRect } from "../kit";
import { SKIN_ROUND } from "../materials";
import { drawnKey, plateKey } from "../prints";
import type { Draw } from "../signs";

export interface Opening {
  s0: number;
  s1: number;
  y0: number;
  y1: number;
  side: number;
}

export const AIRCRAFT = {
  length: 39.47,
  floor: 2.69,
  nose: 4.09,
  main: 19.69,
  track: 2.86,
  seatWindows: { first: 6.48, last: 29.6, pitch: 0.508, y: 3.65 },
  engine: { x: 4.83, y: 1.5, inlet: 13.36 },
} as const;

export const DOORS = {
  l1: { s0: 4.25, s1: 5.11, y0: 2.69, y1: 4.52, side: -1 },
  main: { s0: 6, s1: 9.4, y0: 2.72, y1: 4.8, side: -1 },
  holdFront: { s0: 7.94, s1: 9.16, y0: 1.4, y1: 2.29, side: 1 },
  holdAft: { s0: 27.36, s1: 28.58, y0: 1.5, y1: 2.34, side: 1 },
} as const satisfies Record<string, Opening>;

const SECTIONS: readonly (readonly [number, number, number, number])[] = [
  [0, 2.63, 2.61, 0.006], [0.02, 2.76, 2.49, 0.11], [0.08, 2.89, 2.38, 0.2], [0.2, 3.04, 2.28, 0.32], [0.32, 3.14, 2.21, 0.41], [0.57, 3.28, 2.1, 0.56], [1.09, 3.49, 1.915, 0.8], [1.36, 3.6, 1.82, 0.92],
  [1.56, 3.695, 1.755, 1], [1.75, 3.88, 1.695, 1.08], [1.97, 4.095, 1.63, 1.16], [2.33, 4.34, 1.545, 1.28], [2.64, 4.48, 1.485, 1.37], [3.16, 4.67, 1.415, 1.49], [3.88, 4.88, 1.345, 1.63], [4.71, 5.03, 1.27, 1.75],
  [5.75, 5.15, 1.205, 1.84], [6.6, 5.19, 1.18, 1.87], [8, 5.19, 1.18, 1.88], [16, 5.19, 1.18, 1.88], [24.2, 5.19, 1.18, 1.88], [26.5, 5.19, 1.27, 1.88], [28.5, 5.19, 1.41, 1.85], [30.5, 5.19, 1.75, 1.75],
  [32.5, 5.18, 2.13, 1.5], [34.5, 5.16, 2.61, 1.04], [36.2, 5.07, 3.15, 0.57], [37.4, 4.78, 3.61, 0.26], [38.02, 4.43, 3.89, 0.2],
];

function track(column: 1 | 2 | 3) {
  const x = SECTIONS.map((r) => r[0]);
  const y = SECTIONS.map((r) => r[column]);
  const d = x.slice(1).map((v, i) => (y[i + 1]! - y[i]!) / (v - x[i]!));
  const slope = (a: number, b: number) => (a * b <= 0 ? 0 : (2 * a * b) / (a + b));
  const m = x.map((_, i) => (i === 0 ? d[0]! : i === x.length - 1 ? d[i - 1]! : slope(d[i - 1]!, d[i]!)));
  return (s: number) => {
    let i = 0;
    while (i < x.length - 2 && s > x[i + 1]!) i++;
    const h = x[i + 1]! - x[i]!;
    const t = Math.min(1, Math.max(0, (s - x[i]!) / h));
    return (1 + 2 * t) * (1 - t) ** 2 * y[i]! + t * (1 - t) ** 2 * h * m[i]! + t * t * (3 - 2 * t) * y[i + 1]! + t * t * (t - 1) * h * m[i + 1]!;
  };
}
const [topAt, bottomAt, widthAt] = [track(1), track(2), track(3)];

export const angleOf = (s: number, y: number) => {
  const [t, b] = [topAt(s), bottomAt(s)];
  return Math.acos(Math.min(1, Math.max(-1, (y - (t + b) / 2) / ((t - b) / 2))));
};

export function skin(s: number, angle: number, out = new THREE.Vector3()) {
  const [t, b] = [topAt(s), bottomAt(s)];
  return out.set(widthAt(s) * Math.sin(angle), (t + b) / 2 + ((t - b) / 2) * Math.cos(angle), s);
}

export function skinNormal(s: number, angle: number, out = new THREE.Vector3()) {
  const e = 0.01;
  const a = skin(s + e, angle).sub(skin(Math.max(0, s - e), angle));
  const b = skin(s, angle + e).sub(skin(s, angle - e));
  return out.crossVectors(a, b).normalize();
}

export const halfWidthAt = (s: number, y: number) => widthAt(s) * Math.sin(angleOf(s, y));

function mesh(position: number[], opts: { normal?: number[]; uv?: number[]; index?: number[] } = {}) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  if (opts.uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(opts.uv, 2));
  if (opts.index) g.setIndex(opts.index);
  if (opts.normal) g.setAttribute("normal", new THREE.Float32BufferAttribute(opts.normal, 3));
  else g.computeVertexNormals();
  return g;
}

type Outline = readonly (readonly [number, number])[];

export function onSkin(k: Kit, mat: Mat, outline: Outline, side: number, lift = 0.003, opts: { polar?: boolean; cells?: number; holes?: readonly Outline[]; inside?: boolean } = {}) {
  const cells = opts.cells ?? 0.14;
  const holes = (opts.holes ?? []).map((h) => {
    const p = h.map(([a, b]) => new THREE.Vector2(a, b));
    return THREE.ShapeUtils.isClockWise(p) === THREE.ShapeUtils.isClockWise(outline.map(([a, b]) => new THREE.Vector2(a, b))) ? p.reverse() : p;
  });
  const rim = outline.map(([a, b]) => new THREE.Vector2(a, b));
  const pts = [rim, ...holes].flat();
  let tris = THREE.ShapeUtils.triangulateShape(rim, holes).map((t) => t.map((i) => pts[i]!) as [THREE.Vector2, THREE.Vector2, THREE.Vector2]);
  const scale = (a: THREE.Vector2, b: THREE.Vector2) => Math.hypot(a.x - b.x, (a.y - b.y) * (opts.polar ? 1.8 : 1));
  for (let pass = 0; pass < 14; pass++) {
    const next: typeof tris = [];
    let split = false;
    for (const [a, b, c] of tris) {
      const l = [scale(a, b), scale(b, c), scale(c, a)];
      const longest = Math.max(...l);
      if (longest <= cells) next.push([a, b, c]);
      else {
        split = true;
        const [p, q, r] = l[0] === longest ? [a, b, c] : l[1] === longest ? [b, c, a] : [c, a, b];
        const mid = p.clone().add(q).multiplyScalar(0.5);
        next.push([p, mid, r], [mid, q, r]);
      }
    }
    tris = next;
    if (!split) break;
  }
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const flat = new THREE.Vector3();
  for (const t of tris) {
    const corners = t.map((p) => {
      const angle = side * (opts.polar ? p.y : angleOf(p.x, p.y));
      const n = skinNormal(p.x, angle);
      return { p, at: skin(p.x, angle).addScaledVector(n, lift), n };
    });
    flat.crossVectors(corners[1]!.at.clone().sub(corners[0]!.at), corners[2]!.at.clone().sub(corners[0]!.at));
    if (flat.dot(corners[0]!.n) < 0 !== Boolean(opts.inside)) [corners[1], corners[2]] = [corners[2]!, corners[1]!];
    for (const c of corners) {
      position.push(...c.at.toArray());
      normal.push(...(opts.inside ? c.n.negate() : c.n).toArray());
      uv.push(c.p.x, c.p.y * (opts.polar ? 1.9 : 1));
    }
  }
  k.geo(mat, mesh(position, { normal, uv }));
}

const outlineOf = (s0: number, y0: number, s1: number, y1: number, r: number) =>
  roundRect(s1 - s0, y1 - y0, r, (s0 + s1) / 2, (y0 + y1) / 2)
    .getPoints(4)
    .slice(0, -1)
    .map((p) => [p.x, p.y] as const);

function seam(k: Kit, outline: readonly (readonly [number, number])[], side: number, width = 0.012, mat: Mat = "paint#4a4e52", lift = 0.0025) {
  for (let i = 0; i < outline.length; i++) {
    const [a, b] = [outline[i]!, outline[(i + 1) % outline.length]!];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const l = Math.hypot(dx, dy);
    if (l < 1e-4) continue;
    const [nx, ny] = [(-dy / l) * width * 0.5, (dx / l) * width * 0.5];
    const [ex, ey] = [(dx / l) * width * 0.3, (dy / l) * width * 0.3];
    onSkin(k, mat, [[a[0] + nx - ex, a[1] + ny - ey], [b[0] + nx + ex, b[1] + ny + ey], [b[0] - nx + ex, b[1] - ny + ey], [a[0] - nx - ex, a[1] - ny - ey]], side, lift);
  }
}

function fuselage(k: Kit, openings: readonly Opening[]) {
  const stations = new Set<number>();
  const edges = openings.flatMap((o) => [o.s0, o.s1]);
  const add = (s: number) => {
    if (edges.every((e) => Math.abs(e - s) > 0.12)) stations.add(Math.round(s * 1e4) / 1e4);
  };
  for (let i = 0; i <= 26; i++) add(3.6 * (i / 26) ** 1.7);
  for (let s = 3.9; s < 37.9; s += s > 25 ? 0.2 : 0.45) add(s);
  add(38.02);
  for (const e of edges) stations.add(e);
  const list = [...stations].sort((a, b) => a - b);
  const n = 96;
  const angles = (s: number) => {
    const a = Array.from({ length: n + 1 }, (_, j) => -Math.PI + (j / n) * Math.PI * 2);
    for (const o of openings)
      if (s > o.s0 - 1.2 && s < o.s1 + 1.2)
        for (const y of [o.y0, o.y1]) a[Math.round(((o.side * angleOf((o.s0 + o.s1) / 2, y) + Math.PI) / (Math.PI * 2)) * n)] = o.side * angleOf(s, y);
    return a;
  };
  const rows = list.map(angles);
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const [i, s] of list.entries())
    for (const a of rows[i]!) {
      position.push(...skin(s, a).toArray());
      normal.push(...skinNormal(s, a).toArray());
      uv.push(s, a * SKIN_ROUND);
    }
  const row = n + 1;
  for (let i = 0; i + 1 < list.length; i++) {
    const s = (list[i]! + list[i + 1]!) / 2;
    for (let j = 0; j < n; j++) {
      const mid = (rows[i]![j]! + rows[i]![j + 1]! + rows[i + 1]![j]! + rows[i + 1]![j + 1]!) / 4;
      const y = skin(s, mid).y;
      if (openings.some((o) => s > o.s0 && s < o.s1 && y > o.y0 && y < o.y1 && Math.sign(mid) === o.side)) continue;
      const p = i * row + j;
      index.push(p, p + row, p + 1, p + 1, p + row, p + row + 1);
    }
  }
  k.geo("airframe#e8eaea", mesh(position, { normal, uv, index }));
  k.cyl("steel#6d6f70", 0.17, 0.12, 0, 4.16, 38, { axis: "z", sides: 24 });
}

function reveal(k: Kit, o: Opening, depth: number, mat: Mat, outward = false) {
  const steps = 6;
  const edge: [number, number][] = [];
  for (let i = 0; i < steps; i++) edge.push([o.s0 + ((o.s1 - o.s0) * i) / steps, o.y0]);
  for (let i = 0; i < steps; i++) edge.push([o.s1, o.y0 + ((o.y1 - o.y0) * i) / steps]);
  for (let i = 0; i < steps; i++) edge.push([o.s1 - ((o.s1 - o.s0) * i) / steps, o.y1]);
  for (let i = 0; i < steps; i++) edge.push([o.s0, o.y1 - ((o.y1 - o.y0) * i) / steps]);
  const position: number[] = [];
  for (const [i, e] of edge.entries()) {
    const f = edge[(i + 1) % edge.length]!;
    const [a, b] = [e, f].map(([s, y]) => skin(s, o.side * angleOf(s, y)));
    const [ai, bi] = [a!, b!].map((p) => new THREE.Vector3(p.x - o.side * depth, p.y, p.z));
    for (const p of o.side > 0 !== outward ? [a!, b!, ai!, b!, bi!, ai!] : [a!, ai!, b!, b!, ai!, bi!]) position.push(...p.toArray());
  }
  k.geo(mat, mesh(position));
}

function doorLeaf(k: Kit, o: Opening) {
  const { side } = o;
  const thick = 0.12;
  const [a, b] = [3.05, 4.1].map((y) => skin(o.s0, side * angleOf(o.s0, y)));
  const swing = new THREE.Matrix4()
    .makeTranslation(a!.x + side * 0.15, a!.y + 0.02, a!.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(b!.clone().sub(a!).normalize(), side * 3.02))
    .multiply(new THREE.Matrix4().makeTranslation(-a!.x, -a!.y, -a!.z));
  const inner = (s: number, y: number, off = 0) => new THREE.Vector3(side * (halfWidthAt(s, y) - thick - off), y, s);
  const mid = (o.s0 + o.s1) / 2;
  const lining = "laminate#d3d2cb";
  k.with(swing, () => {
    const outline = [[o.s0, o.y0], [o.s1, o.y0], [o.s1, o.y1], [o.s0, o.y1]] as const;
    onSkin(k, "airframe#e8eaea", outline, side, 0);
    onSkin(k, lining, outline, side, -thick, { inside: true });
    reveal(k, o, thick, "alu#b9bcbe", true);
    onSkin(k, "gloss#15191d", outlineOf(mid - 0.1, o.y0 + 1.25, mid + 0.1, o.y0 + 1.5, 0.08), side, 0.004);
    onSkin(k, "plastic#b9b8b1", outlineOf(mid - 0.14, o.y0 + 1.2, mid + 0.14, o.y0 + 1.55, 0.1), side, -thick - 0.003, { inside: true });
    onSkin(k, "gloss#5f7282", outlineOf(mid - 0.1, o.y0 + 1.25, mid + 0.1, o.y0 + 1.5, 0.08), side, -thick - 0.006, { inside: true });
    const at = (y: number, out: number) => inner(mid, y, out);
    const slide = at(o.y0 + 0.3, 0.075);
    k.box("laminate#c2c3bf", 0.17, 0.46, 0.76, slide.x, o.y0 + 0.07, mid, { bevel: 0.04 });
    k.box("paint#b3221c", 0.03, 0.03, 0.8, at(o.y0 + 0.03, 0.05).x, o.y0 + 0.015, mid, { bevel: 0.008 });
    const hub = at(o.y0 + 0.92, 0.015);
    k.cyl("plastic#b3b6b7", 0.085, 0.03, hub.x, hub.y, hub.z, { axis: "x", sides: 32 });
    k.pipe("steel#b7babc", [[hub.x, hub.y, hub.z], [hub.x - side * 0.05, hub.y, hub.z], [hub.x - side * 0.05, hub.y + 0.12, hub.z + 0.24]], 0.015, { bend: 0.03 });
    for (const s of [o.s0 + 0.06, o.s1 - 0.06]) {
      const [low, high] = [inner(s, o.y0 + 0.85, 0), inner(s, o.y0 + 1.2, 0)];
      k.pipe("steel", [[low.x, low.y, s], [low.x - side * 0.06, low.y + 0.03, s], [high.x - side * 0.06, high.y - 0.03, s], [high.x, high.y, s]], 0.011, { bend: 0.03 });
    }
  });
  for (const y of [3.05, 4.1]) {
    const p = skin(o.s0, side * angleOf(o.s0, y));
    k.pipe("steel#a9adaf", [[p.x - side * 0.1, y, o.s0 + 0.03], [p.x + side * 0.1, y, o.s0 + 0.02], [p.x + side * 0.17, y + 0.01, o.s0 - 0.16]], 0.024, { bend: 0.05 });
  }
}

const foil = (x: number, t: number) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);

interface Rib {
  x: number;
  y: number;
  le: number;
  te: number;
  t: number;
  lean?: number;
}

function surface(k: Kit, mat: Mat, ribs: readonly Rib[], side: number, upright = false) {
  const m = 26;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const r of ribs) {
    const c = r.te - r.le;
    for (let i = 0; i <= m * 2; i++) {
      const u = i <= m ? 1 - i / m : (i - m) / m;
      const x = u * u * (3 - 2 * u) * 0.5 + u * u * 0.5;
      const h = (i <= m ? 1 : -1) * foil(x, r.t) * c + (upright ? 0 : 0.012 * c * Math.sin(Math.PI * x));
      const lean = r.lean ?? 0;
      if (upright) position.push(r.x + h, r.y, r.le + x * c);
      else position.push(side * (r.x - Math.sin(lean) * h), r.y + Math.cos(lean) * h, r.le + x * c);
      uv.push(upright ? r.y : r.x, r.le + x * c);
    }
  }
  const row = m * 2 + 1;
  const flip = side < 0 !== upright;
  const push = (...tri: number[]) => index.push(...(flip ? tri.reverse() : tri));
  for (let j = 0; j + 1 < ribs.length; j++)
    for (let i = 0; i < m * 2; i++) {
      const a = j * row + i;
      push(a, a + row, a + 1);
      push(a + 1, a + row, a + row + 1);
    }
  const last = (ribs.length - 1) * row;
  for (let i = 1; i < m * 2 - 1; i++) push(last, last + i + 1, last + i);
  k.geo(mat, creaseNormals(mesh(position, { uv, index }), 0.5));
}

const WING: readonly Rib[] = [
  { x: 1.5, y: 1.92, le: 14.6, te: 21.36, t: 0.15 },
  { x: 2.6, y: 2.06, le: 15.45, te: 21.36, t: 0.14 },
  { x: 5.6, y: 2.43, le: 17.42, te: 21.36, t: 0.12 },
  { x: 11, y: 3.12, le: 20.31, te: 23.03, t: 0.11 },
  { x: 16.4, y: 3.85, le: 23.07, te: 24.69, t: 0.1 },
];

const wingAt = (x: number) => {
  const i = Math.max(0, WING.findIndex((r) => r.x >= x) - 1);
  const [a, b] = [WING[i]!, WING[i + 1]!];
  const t = (x - a.x) / (b.x - a.x);
  const mix = (key: "y" | "le" | "te" | "t") => a[key] + (b[key] - a[key]) * t;
  return { y: mix("y"), le: mix("le"), te: mix("te"), t: mix("t") };
};

function wing(k: Kit, side: number) {
  const grey = "paint#a9adaf";
  surface(k, grey, WING, side);
  const lip: Rib[] = [];
  for (let i = 0; i <= 12; i++) {
    const u = i / 12;
    const bend = Math.min(1, u / 0.45) * 1.31;
    const r = 0.95;
    const past = Math.max(0, u - 0.45) / 0.55;
    lip.push({
      x: 16.4 + Math.sin(bend) * r + past * 0.45,
      y: 3.85 + (1 - Math.cos(bend)) * r + past * 2.05,
      le: 23.07 + u * 1.95 + u * u * 0.35,
      te: 24.69 + u * 1 + u * u * 0.35,
      t: 0.095,
      lean: bend,
    });
  }
  surface(k, "gloss#1d3a5c", lip, side);

  const strip = (mat: Mat, x0: number, x1: number, u0: number, u1: number, top: boolean, lift = 0.004) => {
    const point = (x: number, u: number) => {
      const w = wingAt(x);
      const c = w.te - w.le;
      return [side * x, w.y + (top ? 1 : -1) * (foil(u, w.t) * c + lift) + 0.012 * c * Math.sin(Math.PI * u), w.le + u * c] as const;
    };
    const position: number[] = [];
    const [n, m] = [Math.ceil((x1 - x0) / 0.5), u1 - u0 > 0.02 ? 6 : 1];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const [a, b] = [x0 + ((x1 - x0) * i) / n, x0 + ((x1 - x0) * (i + 1)) / n];
        const [u, v] = [u0 + (u1 - u0) * (j / m) ** 2, u0 + (u1 - u0) * ((j + 1) / m) ** 2];
        const q = [point(a, u), point(b, u), point(b, v), point(a, v)];
        for (const o of side > 0 === top ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) position.push(...q[o]!);
      }
    k.geo(mat, creaseNormals(mesh(position), 0.5));
  };
  for (const [a, b] of [[2.2, 4], [5.75, 8.2], [8.23, 10.7], [10.73, 13.2], [13.23, 15.9]] as const) {
    strip("steel#c4c8ca", a, b, 0, 0.075, true);
    strip("steel#c4c8ca", a, b, 0, 0.05, false);
  }
  for (const [a, b, u] of [[2.2, 5.6, 0.79], [5.72, 11.6, 0.73], [11.9, 16, 0.76]] as const) for (const top of [true, false]) strip("paint#53575a", a, b, u, u + 0.006, top);
  for (const x of [2.25, 5.66, 11.75, 16]) strip("paint#53575a", x, x + 0.02, 0.74, 0.985, true);
  for (let i = 0; i < 6; i++) {
    const x = 2.9 + i * 1.42 + (i > 1 ? 0.5 : 0);
    for (const e of [x, x + 1.32]) strip("paint#6d7174", e, e + 0.012, 0.6, 0.72, true);
    strip("paint#6d7174", x, x + 1.32, 0.6, 0.604, true);
  }
  for (const x of [2.5, 6.6, 9.2, 11.6]) {
    const w = wingAt(x);
    const long = x < 3 ? 1.9 : 2.7;
    const start = w.te - long * 0.68;
    const y = w.y - foil(Math.min(0.99, (start - w.le) / (w.te - w.le)), w.t) * (w.te - w.le);
    k.geo(grey, new THREE.SphereGeometry(1, 20, 14), new THREE.Matrix4().compose(new THREE.Vector3(side * x, y - 0.12, start + long / 2), new THREE.Quaternion(), new THREE.Vector3(0.14, 0.21, long / 2)));
  }
  for (let i = 0; i < 4; i++) k.cyl("rubber", 0.005, 0.12, side * (12.4 + i), wingAt(12.4 + i).y, wingAt(12.4 + i).te + 0.05, { axis: "z", sides: 6 });
  k.box(side < 0 ? "glow2#ff3a2a" : "glow2#35ff6a", 0.05, 0.05, 0.2, side * 16.42, 3.87, 23.02, { bevel: 0.015 });
}

function flaps(k: Kit, side: number, degrees: number) {
  const out = Math.min(1, degrees / 30);
  const swing = (degrees * Math.PI) / 180;
  const hinged = (mat: Mat, x0: number, x1: number, at: (x: number) => readonly [number, number], chord: number, angle: number, thick: number) => {
    const [a, b] = [at(x0), at(x1)];
    const from = new THREE.Vector3(side * x0, a[0], a[1]);
    const axis = new THREE.Vector3(side * x1, b[0], b[1]).sub(from).multiplyScalar(side).normalize();
    const turn = new THREE.Matrix4().makeTranslation(from.x, from.y, from.z).multiply(new THREE.Matrix4().makeRotationAxis(axis, angle)).multiply(new THREE.Matrix4().makeTranslation(-from.x, -from.y, -from.z));
    k.with(turn, () => surface(k, mat, [{ x: x0, y: a[0], le: a[1], te: a[1] + chord, t: thick }, { x: x1, y: b[0], le: b[1], te: b[1] + chord * 0.86, t: thick }], side));
  };
  const behind = (x: number, share: number, drop: number): readonly [number, number] => {
    const w = wingAt(x);
    return [w.y - drop, w.te - (w.te - w.le) * share];
  };
  for (const [x0, x1, chord] of [[2.2, 5.58, 1.25], [5.74, 11.55, 1.05]] as const) {
    hinged("paint#b4b8ba", x0, x1, (x) => { const [y, z] = behind(x, 0.2 - 0.12 * out, 0.1 + 0.08 * out); return [y, z]; }, chord, swing * 0.7, 0.16);
    hinged("paint#b4b8ba", x0, x1, (x) => { const [y, z] = behind(x, 0.2 - 0.12 * out, 0.12 + 0.12 * out + chord * 0.92 * Math.sin(swing * 0.7)); return [y, z + chord * 0.96 * Math.cos(swing * 0.7)]; }, chord * 0.42, swing * 1.25, 0.14);
  }
  for (const [x0, x1] of [[5.8, 8.2], [8.26, 10.7], [10.76, 13.2], [13.26, 15.9]] as const)
    hinged("steel#c4c8ca", x0, x1, (x) => { const w = wingAt(x); return [w.y - 0.06 - 0.1 * out, w.le - 0.3 * out - 0.08]; }, 0.52, -0.42 * out, 0.22);
}

export function engine(k: Kit, side: number, pylon = true) {
  const { x, y, inlet } = AIRCRAFT.engine;
  const n = 64;
  const squash = (a: number) => 1 - 0.13 * Math.max(0, -Math.cos(a)) ** 1.6 + 0.02 * Math.abs(Math.sin(a));
  const loft = (mat: Mat, rows: readonly (readonly [number, number, number])[], inward = false) => {
    const position: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    for (const [z, r, flat] of rows)
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const q = r * (1 + (squash(a) - 1) * flat);
        position.push(Math.sin(a) * q, Math.cos(a) * q, z);
        uv.push(a * r, z);
      }
    for (let j = 0; j + 1 < rows.length; j++)
      for (let i = 0; i < n; i++) {
        const p = j * (n + 1) + i;
        const quad = [p, p + n + 1, p + 1, p + 1, p + n + 1, p + n + 2];
        index.push(...(inward ? quad.reverse() : quad));
      }
    k.geo(mat, creaseNormals(mesh(position, { uv, index }), 0.55), new THREE.Matrix4().setPosition(side * x, y, inlet));
  };
  loft("chrome#cfd2d4", [[0.2, 0.755, 0.55], [0.06, 0.768, 0.8], [0.012, 0.79, 0.9], [0, 0.815, 1], [0.01, 0.84, 1], [0.07, 0.885, 1], [0.2, 0.93, 1]]);
  loft("gloss#e8eaea", [[0.2, 0.93, 1], [0.6, 1.0, 1], [1.2, 1.045, 1], [2, 1.05, 0.95], [2.8, 1.0, 0.8], [3.35, 0.9, 0.5]]);
  loft("gloss#1d3a5c", [[1.62, 1.053, 0.98], [2.06, 1.053, 0.95]]);
  loft("paint#9a9ea0", [[0.2, 0.755, 0.55], [0.55, 0.77, 0.2], [1.3, 0.785, 0]], true);
  loft("steel#8b8d8e", [[2.7, 0.86, 0.3], [3.33, 0.885, 0.5], [3.35, 0.9, 0.5]], true);
  loft("steel#9b9386", [[2.7, 0.66, 0], [3.5, 0.6, 0], [4.1, 0.46, 0], [4.12, 0.44, 0]]);
  loft("steel#6f675c", [[3.9, 0.33, 0], [4.3, 0.28, 0], [4.75, 0.1, 0], [4.82, 0.02, 0]]);
  for (const z of [2.72, 4.0]) k.cyl("rubber#0b0b0c", z < 3 ? 0.87 : 0.45, 0.02, side * x, y, inlet + z, { axis: "z", sides: 40 });
  for (const v of [0.62, 1.6, 2.1, 2.82]) loft("paint#7b7f82", [[v, v < 1 ? 1.006 : v > 2.5 ? 1.001 : 1.055, 1], [v + 0.012, v < 1 ? 1.007 : v > 2.5 ? 0.999 : 1.055, 1]]);
  k.at(side * x, y, inlet + 0.98, 0, () => {
    k.cyl("rubber#101112", 0.78, 0.02, 0, 0, 0.32, { axis: "z", sides: 48 });
    for (let i = 0; i < 24; i++) k.geo("steel#77797c", fanBlade(), new THREE.Matrix4().makeRotationZ((i / 24) * Math.PI * 2));
    k.with(new THREE.Matrix4().makeRotationX(-Math.PI / 2), () => k.lathe("paint#2a2c2f", [[0.21, -0.1], [0.2, 0], [0.15, 0.14], [0.07, 0.25], [0, 0.29]], 0, 0, 0, { sides: 32 }));
    const spiral = Array.from({ length: 14 }, (_, i) => {
      const r = 0.05 + (i / 13) * 0.125;
      return [Math.cos((i / 13) * 5) * r, Math.sin((i / 13) * 5) * r, -(0.29 - r * 1.05 - Math.max(0, r - 0.12) * 1.4)] as const;
    });
    k.pipe("paint#f0f0ec", spiral, 0.012, { sides: 6, bend: 0.02 });
  });
  if (pylon) surface(k, "gloss#e8eaea", [
    { x: side * x, y: y + 0.72, le: inlet + 1.1, te: inlet + 5.4, t: 0.09 },
    { x: side * x, y: y + 0.98, le: inlet + 1.75, te: inlet + 6.2, t: 0.08 },
    { x: side * x, y: y + 1.12, le: inlet + 3, te: inlet + 6.4, t: 0.07 },
  ], 1, true);
  k.print("print_warning", 0.2, 0.2, side * (x + 1.075), y + 0.1, inlet + 1.1, { ry: (side * Math.PI) / 2 });
}

function fanBlade() {
  const rows: [number, number, number][][] = [];
  for (let j = 0; j <= 8; j++) {
    const twist = 0.55 + 0.6 * (j / 8);
    const c = 0.12 + 0.05 * Math.sin((j / 8) * 2.4);
    rows.push([-1, 0, 1].map((e) => [Math.sin(twist) * c * e, 0.2 + (0.575 * j) / 8, Math.cos(twist) * c * e + 0.12 - (1 - e * e) * 0.012]));
  }
  const position: number[] = [];
  for (let j = 0; j < 8; j++)
    for (let e = 0; e < 2; e++) {
      const [a, b, c, d] = [rows[j]![e]!, rows[j]![e + 1]!, rows[j + 1]![e]!, rows[j + 1]![e + 1]!];
      for (const p of [a, b, c, b, d, c, a, c, b, b, c, d]) position.push(...p);
    }
  return mesh(position);
}

const STRUT = "paint#c9ccce";

export function noseGear(k: Kit) {
  const strut = STRUT;
  {
    for (const s of [-1, 1]) k.with(new THREE.Matrix4().makeTranslation(s * 0.2, 0.345, 0), () => tyre(k, 0.345, 0.2));
    k.cyl("chrome", 0.045, 0.45, 0, 0.36, 0, { sides: 20 });
    k.cyl(strut, 0.085, 1, 0, 0.78, 0, { sides: 22 });
    k.cyl(strut, 0.035, 0.5, 0, 0.345, 0, { axis: "x", sides: 14 });
    k.pipe(strut, [[0, 1.02, -0.06], [0, 1.45, -0.8]], 0.035);
    k.pipe("steel", [[0, 0.8, 0.1], [0, 0.62, 0.26], [0, 0.42, 0.06]], 0.022);
    k.cyl("steel", 0.07, 0.05, 0, 1.12, -0.12, { axis: "z", sides: 20 });
    k.cyl("glow1.5#eef4ff", 0.06, 0.006, 0, 1.12, -0.146, { axis: "z", sides: 20 });
    for (const s of [-1, 1])
      k.with(new THREE.Matrix4().makeTranslation(s * 0.3, 1.08, -0.86).multiply(new THREE.Matrix4().makeRotationZ(s * 0.1)).multiply(new THREE.Matrix4().makeRotationX(0.1)), () => {
        k.box("gloss#e8eaea", 0.025, 0.42, 1.72, 0, -0.2, 0, { bevel: 0.008 });
        k.box("paint#a81b1b", 0.027, 0.42, 0.025, 0, -0.2, 0.62, { bevel: 0 });
        k.print(plateKey("WB", 0.36, 0.2, "#e8eaea", "#1d3a5c"), 0.36, 0.2, s * 0.0135, 0, -0.1, { ry: (s * Math.PI) / 2 });
      });
  }
}

export function mainGear(k: Kit, s: number) {
  const strut = STRUT;
  {
      for (const d of [-1, 1]) k.with(new THREE.Matrix4().makeTranslation(d * 0.43, 0.565, 0), () => tyre(k, 0.565, 0.4));
      k.cyl(strut, 0.06, 1, 0, 0.565, 0, { axis: "x", sides: 18 });
      k.cyl("chrome", 0.075, 0.5, 0, 0.58, 0, { sides: 22 });
      k.cyl(strut, 0.13, 1.3, 0, 1, 0, { sides: 24 });
      k.pipe(strut, [[-s * 0.05, 1.35, 0], [-s * 1.5, 1.85, 0]], 0.055);
      k.pipe("steel", [[0, 1.05, 0.14], [0, 0.82, 0.34], [0, 0.6, 0.1]], 0.03);
      k.pipe("rubber", [[0.1, 0.7, 0.05], [0.14, 1.2, 0.12], [0.1, 1.9, 0.1]], 0.012, { bend: 0.1 });
      k.box("gloss#e8eaea", 0.03, 0.85, 0.7, s * 0.2, 1.1, 0, { rz: -s * 0.05, bevel: 0.008 });
  }
}

function tyre(k: Kit, r: number, w: number) {
  const half: [number, number][] = [[0.985, 0.02], [1.006, 0.03], [1.003, 0.16], [0.98, 0.17], [0.98, 0.2], [1, 0.21], [0.995, 0.3], [0.96, 0.42], [0.86, 0.5], [0.62, 0.47], [0.52, 0.42]];
  const profile = [...half.map(([a, b]) => [a, -b] as const).reverse(), ...half];
  k.geo("rubber#1a1b1c", creaseNormals(new THREE.LatheGeometry(profile.map(([a, b]) => new THREE.Vector2(a * r, b * w)), 44), 0.5), new THREE.Matrix4().makeRotationZ(Math.PI / 2));
  for (const s of [-1, 1]) {
    k.with(new THREE.Matrix4().makeRotationZ((-s * Math.PI) / 2), () =>
      k.lathe("paint#d2d4d3", [[0, 0.43 * w], [0.17 * r, 0.42 * w], [0.2 * r, 0.26 * w], [0.44 * r, 0.3 * w], [0.5 * r, 0.42 * w], [0.54 * r, 0.4 * w]].reverse() as [number, number][], 0, 0, 0, { sides: 32 }),
    );
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      k.cyl("rubber#26282a", 0.052 * r, 0.004, s * 0.285 * w, Math.sin(a) * 0.33 * r, Math.cos(a) * 0.33 * r, { axis: "x", sides: 12 });
    }
  }
}

function tail(k: Kit) {
  const navy = "gloss#1d3a5c";
  surface(k, navy, [{ x: 0, y: 4.93, le: 31.6, te: 36.9, t: 0.1 }, { x: 0, y: 6.28, le: 32.55, te: 37.1, t: 0.1 }, { x: 0, y: 12.03, le: 36.65, te: 38.4, t: 0.09 }, { x: 0, y: 12.33, le: 37, te: 38.45, t: 0.08 }, { x: 0, y: 12.49, le: 37.4, te: 38.47, t: 0.06 }], 1, true);
  surface(k, navy, [{ x: 0, y: 5.08, le: 28.7, te: 33.5, t: 0.045 }, { x: 0, y: 5.58, le: 29.95, te: 33.5, t: 0.045 }, { x: 0, y: 6.78, le: 32.9, te: 33.9, t: 0.05 }], 1, true);
  for (const s of [-1, 1]) {
    surface(k, "paint#c9ccce", [{ x: 0.15, y: 4.36, le: 33.1, te: 37.25, t: 0.1 }, { x: 1.2, y: 4.5, le: 33.75, te: 37.55, t: 0.1 }, { x: 6.6, y: 5.2, le: 37.65, te: 39.25, t: 0.09 }, { x: 7.05, y: 5.26, le: 38.05, te: 39.4, t: 0.08 }, { x: 7.18, y: 5.28, le: 38.4, te: 39.42, t: 0.06 }], s);
    for (const j of [0, 1]) finBar(k, s, j);
    k.pipe("paint#0f2036", [[s * 0.158, 5.43, 35.45], [s * 0.054, 12.03, 37.87]], 0.008, { sides: 6 });
  }
}

function finBar(k: Kit, side: number, j: number) {
  const [z0, z1, z2, z3] = [34.25 + j * 0.95, 34.8 + j * 0.95, 36.4 + j * 0.75, 35.9 + j * 0.75];
  const point = (a: number, b: number) => {
    const z = (z0 * (1 - a) + z1 * a) * (1 - b) + (z3 * (1 - a) + z2 * a) * b;
    const y = 6.73 + 3 * b;
    const u = (y - 6.28) / 5.75;
    const [le, te] = [32.55 + u * 4.1, 37.1 + u * 1.3];
    return [side * (foil(Math.min(0.99, (z - le) / (te - le)), 0.1 - u * 0.01) * (te - le) + 0.012), y, z] as const;
  };
  const position: number[] = [];
  for (let a = 0; a < 4; a++)
    for (let b = 0; b < 12; b++) {
      const c = [point(a / 4, b / 12), point((a + 1) / 4, b / 12), point((a + 1) / 4, (b + 1) / 12), point(a / 4, (b + 1) / 12)];
      for (const o of side > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) position.push(...c[o]!);
    }
  k.geo("gloss#e8a81c", creaseNormals(mesh(position), 0.5));
}

const DEG = Math.PI / 180;
export const PANES: readonly (readonly (readonly [number, number])[])[] = [
  [[1.6, 1.6], ...([[1.88, 3.7], [2.1, 4.03]] as const).map(([st, y]) => [st, angleOf(st, y) / DEG] as const), [1.95, 1.6]],
  ([[1.94, 3.68], [2.33, 3.56], [2.55, 4.02], [2.15, 4.035]] as const).map(([st, y]) => [st, angleOf(st, y) / DEG] as const),
  ([[2.44, 3.595], [2.99, 3.81], [3.02, 4], [2.62, 4.02]] as const).map(([st, y]) => [st, angleOf(st, y) / DEG] as const),
];

function details(k: Kit, openings: readonly Opening[], cargo: boolean) {
  const cutAt = (side: number, s: number) => openings.some((o) => o.side === side && s > o.s0 - 0.05 && s < o.s1 + 0.05);
  const w = AIRCRAFT.seatWindows;
  for (const side of [-1, 1]) {
    const ring = (s: number, half: number, mat: Mat) => {
      const line = Array.from({ length: 25 }, (_, i) => (i / 24) * Math.PI * 0.999);
      onSkin(k, mat, [...line.map((a) => [s - half, a] as const), ...line.reverse().map((a) => [s + half, a] as const)], side, 0.0018, { polar: true, cells: 0.3 });
    };
    ring(1.16, 0.004, "rubber#8d9192");
    for (const s of [3.62, 6.2, 8.6, 11.2, 13.2, 22.6, 25.2, 28.3, 31.2, 34.2, 36.6]) if (!cutAt(side, s)) ring(s, 0.003, "paint#a5a9aa");
    for (const a of [0.55, 1.12, 1.98, 2.5]) {
      const gaps = openings.filter((o) => o.side === side && skin(o.s0, side * a).y < o.y1 + 0.05 && skin(o.s0, side * a).y > o.y0 - 0.05);
      let from = 3.62;
      for (const to of [...gaps.map((o) => o.s0 - 0.08), 33.5]) {
        onSkin(k, "paint#b4b8b8", [[from, a - 0.0014], [to, a - 0.0014], [to, a + 0.0014], [from, a + 0.0014]], side, 0.0016, { polar: true, cells: 0.4 });
        from = gaps.find((o) => o.s0 - 0.08 === to)?.s1 ?? to;
        from += 0.08;
      }
    }
    const plate = (s: number, y: number, r: number, mat: Mat, lift = 0.004) => {
      const c = angleOf(s, y);
      onSkin(k, mat, Array.from({ length: 16 }, (_, i) => [s + Math.cos((i / 16) * Math.PI * 2) * r, c + (Math.sin((i / 16) * Math.PI * 2) * r) / 1.9] as const), side, lift, { polar: true, cells: 0.1 });
    };
    plate(1.57, 2.54, 0.05, "steel#8f9496");
    for (const [s, y] of [[6.05, 2.33], [6.35, 2.33]] as const) {
      plate(s, y, 0.07, "alu#b9bcbe", 0.003);
      for (const d of [-0.02, 0.02]) plate(s + d, y, 0.006, "rubber#101112", 0.0045);
    }
    onSkin(k, "paint#a81b1b", [[5.42, 1.62], [5.45, 1.62], [5.52, 2.25], [5.49, 2.25]], side, 0.003, { polar: true });
    for (const [s, y, sw, sh, colour] of [[3.95, 3.33, 0.2, 0.03, "#8d2020"], [3.95, 3.78, 0.16, 0.025, "#40474c"], [7.3, 1.73, 0.18, 0.05, "#40474c"], [9.4, 2.13, 0.14, 0.1, "#40474c"], [10.5, 1.93, 0.16, 0.04, "#8d2020"], [24.4, 2.03, 0.2, 0.05, "#40474c"], [25.6, 2.18, 0.14, 0.1, "#40474c"], [30.9, 3.53, 0.18, 0.03, "#8d2020"]] as const)
      if (!cutAt(side, s)) for (let i = 0; i < 3; i++) onSkin(k, `paint${colour}`, outlineOf(s, y + i * sh * 0.4, s + sw * (i === 1 ? 0.7 : 1), y + (i + 0.55) * sh * 0.4, 0.002), side, 0.003);
    for (const [s, y, sw, sh] of [[5.9, 1.58, 0.5, 0.34], [9.9, 1.9, 0.42, 0.3], [11.6, 1.83, 0.5, 0.36], [24.1, 1.73, 0.44, 0.32], [29.2, 2.2, 0.5, 0.36], [31, 2.6, 0.32, 0.32]] as const) if (!cutAt(side, s)) seam(k, outlineOf(s, y, s + sw, y + sh, 0.05), side, 0.005, "paint#9da1a2");
    for (let s: number = w.first; s < w.last; s += w.pitch) {
      if (cargo) {
        if (!cutAt(side, s)) seam(k, outlineOf(s - 0.13, w.y - 0.18, s + 0.13, w.y + 0.18, 0.11), side, 0.004, "paint#b9bdbd");
        continue;
      }
      onSkin(k, "alu#c6c9cb", outlineOf(s - 0.15, w.y - 0.2, s + 0.15, w.y + 0.2, 0.12), side, 0.002);
      onSkin(k, "paint#e8eaea", outlineOf(s - 0.135, w.y - 0.185, s + 0.135, w.y + 0.185, 0.11), side, 0.003);
      onSkin(k, "gloss#15191d", outlineOf(s - 0.115, w.y - 0.165, s + 0.115, w.y + 0.165, 0.095), side, 0.004);
      const shade = Math.sin(s * 91.7) * 0.5 + 0.5;
      if (shade > 0.62) onSkin(k, "paint#c9c7c0", outlineOf(s - 0.11, w.y + 0.16 - 0.3 * shade, s + 0.11, w.y + 0.16, 0.05), side, 0.0045);
    }
    for (const p of PANES) {
      const c = [0, 1].map((i) => p.reduce((sum, q) => sum + q[i]! / p.length, 0));
      const grown = (f: number) => p.map(([a, b]) => [a + Math.sign(a - c[0]!) * f, Math.max(0, b + Math.sign(b - c[1]!) * f * 32) * DEG] as const);
      onSkin(k, "rubber#5b6063", grown(0.018), side, 0.003, { polar: true, cells: 0.09 });
      onSkin(k, "gloss#0b0f13", grown(0), side, 0.007, { polar: true, cells: 0.09 });
    }
    const wiper = [[1.6, 5], [1.72, 14], [1.86, 21]].map(([st, a]) => skin(st!, side * a! * DEG).addScaledVector(skinNormal(st!, side * a! * DEG), 0.02).toArray() as [number, number, number]);
    k.pipe("rubber#17181a", wiper, 0.01, { sides: 6 });
    for (const [s0, y0, dw, dh] of side < 0 ? ([[4.25, AIRCRAFT.floor, 0.86, 1.83], [31.5, AIRCRAFT.floor, 0.76, 1.83]] as const) : ([[4.38, AIRCRAFT.floor, 0.76, 1.65], [31.5, AIRCRAFT.floor, 0.76, 1.65]] as const)) {
      seam(k, outlineOf(s0 - 0.05, y0 - 0.05, s0 + dw + 0.05, y0 + dh + 0.05, 0.16), side, 0.02, "paint#1d3a5c");
      if (cutAt(side, s0 + 0.4)) continue;
      seam(k, outlineOf(s0, y0, s0 + dw, y0 + dh, 0.13), side);
      onSkin(k, "gloss#15191d", outlineOf(s0 + dw / 2 - 0.1, y0 + 1.25, s0 + dw / 2 + 0.1, y0 + 1.5, 0.08), side, 0.004);
      onSkin(k, "steel", outlineOf(s0 + dw * 0.62, y0 + 0.86, s0 + dw * 0.92, y0 + 0.95, 0.03), side, 0.012);
      onSkin(k, "paint#a81b1b", outlineOf(s0 + 0.12, y0 + 0.62, s0 + 0.34, y0 + 0.66, 0.005), side, 0.003);
    }
    for (const s0 of [16.46, 17.55]) seam(k, outlineOf(s0, 3.05, s0 + 0.51, 4.02, 0.09), side, 0.009, "paint#7b7f82");
    const sweep = ([[27.4, 5.23], [28.8, 4.6], [30, 4.1], [31.2, 3.55], [32.3, 3], [33.2, 2.62]] as const).map(([st, y]) => [st, angleOf(st, y)] as const);
    onSkin(k, "gloss#1d3a5c", [...sweep, [34, Math.PI * 0.86], [34.6, Math.PI * 0.999], [37.7, Math.PI * 0.999], [37.7, 0.001]], side, 0.007, { cells: 0.16, polar: true });
    const line = cargo && side === DOORS.main.side ? DOORS.main.s1 + 0.2 : 5.3;
    onSkin(k, "gloss#e8a81c", [[line, 2.95], [31.4, 2.95], [31.4, 3], [line, 3]], side, 0.0026, { cells: 0.3 });
    if (cargo) lettering(k, "aircraft_cargo", 7.4, 1.35, 14.6, 4.12, side, airlineMark("C A R G O", "#e8eaea", "#16304f"));
    else lettering(k, "aircraft_name", 5.6, 0.8, 10.6, 4.5, side, airlineMark("", "#e8eaea", "#16304f"));
    lettering(k, "aircraft_reg", 1.2, 0.28, 33.6, 3.9, side, (c, pw, ph) => {
      c.fillStyle = "#1d3a5c";
      c.fillRect(0, 0, pw, ph);
      c.fillStyle = "#ffffff";
      c.font = `700 ${ph * 0.8}px Arial`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("VX-NWB", pw / 2, ph * 0.55);
    });
    for (const [s, y] of [[1.57, 3.07], [1.57, 2.77]] as const) {
      const p = skin(s, side * angleOf(s, y));
      k.pipe("steel", [[p.x, p.y, p.z], [p.x + side * 0.09, p.y, p.z - 0.02], [p.x + side * 0.1, p.y, p.z - 0.22]], 0.011, { sides: 8 });
    }
  }
  for (const o of [DOORS.holdFront, DOORS.holdAft]) {
    if (!cutAt(o.side, o.s0 + 0.5)) seam(k, outlineOf(o.s0, o.y0, o.s1, o.y1, 0.08), o.side);
    seam(k, outlineOf(o.s0 - 0.06, o.y0 - 0.06, o.s1 + 0.06, o.y1 + 0.06, 0.1), o.side, 0.02, "paint#1d3a5c");
  }
  for (const [s, h, up] of [[8.2, 0.3, true], [14.4, 0.32, true], [9.4, 0.28, false], [23.8, 0.3, false]] as const)
    k.box("gloss#e8eaea", 0.025, h, 0.24, 0, up ? topAt(s) - 0.02 : bottomAt(s) - h + 0.02, s, { rx: up ? 0.3 : -0.3, bevel: 0.01 });
  k.cyl("glow1.5#ff2a1c", 0.05, 0.08, 0, 5.18, 17, { sides: 18 });
}

function lettering(k: Kit, name: string, w: number, h: number, s: number, y: number, side: number, draw: Draw) {
  const key = drawnKey(name, { w, h, draw, roughness: 0.25, pxPerM: 260 });
  const [nx, ny] = [Math.ceil(w / 0.2), Math.ceil(h / 0.08)];
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      const at = s + (i / nx - 0.5) * w;
      const a = side * angleOf(at, y + (j / ny - 0.5) * h);
      const n = skinNormal(at, a);
      position.push(...skin(at, a).addScaledVector(n, 0.009).toArray());
      normal.push(...n.toArray());
      uv.push(side > 0 ? 1 - i / nx : i / nx, j / ny);
    }
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const p = j * (nx + 1) + i;
      const quad = [p, p + 1, p + nx + 1, p + 1, p + nx + 2, p + nx + 1];
      index.push(...(side > 0 ? quad.reverse() : quad));
    }
  k.geo(key, mesh(position, { normal, uv, index }), undefined, true);
}

function belly(k: Kit) {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const [rows, n] = [40, 28];
  for (let j = 0; j <= rows; j++) {
    const s = 13.4 + (j / rows) * 10.2;
    const e = Math.sin(Math.min(1, Math.min(j, rows - j) / 13) * (Math.PI / 2));
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI;
      position.push(-Math.cos(a) * (1.6 + 0.36 * e), 1.97 - Math.sin(a) ** 0.72 * (e + 0.12), s);
      uv.push((i / n) * 5, s);
    }
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < n; i++) {
      const p = j * (n + 1) + i;
      index.push(p, p + 1, p + n + 1, p + 1, p + n + 2, p + n + 1);
    }
  k.geo("gloss#d9dbdb", mesh(position, { uv, index }));
}

export interface AirlinerOptions {
  open?: readonly (keyof typeof DOORS)[];
  gear?: boolean;
  flaps?: number;
  cargo?: boolean;
}

function mainDoorLeaf(k: Kit, open: number) {
  const o = DOORS.main;
  const hinge = skin((o.s0 + o.s1) / 2, o.side * angleOf((o.s0 + o.s1) / 2, o.y1));
  const swing = new THREE.Matrix4().makeTranslation(hinge.x, hinge.y, 0).multiply(new THREE.Matrix4().makeRotationZ(o.side * open)).multiply(new THREE.Matrix4().makeTranslation(-hinge.x, -hinge.y, 0));
  k.with(swing, () => {
    const outline = outlineOf(o.s0 + 0.01, o.y0 + 0.01, o.s1 - 0.01, o.y1 - 0.01, 0.06);
    onSkin(k, "airframe#e8eaea", outline, o.side, 0);
    onSkin(k, "laminate#dcd8c8", outline, o.side, -0.12, { inside: true });
    reveal(k, o, 0.12, "alu#b9bcbe", true);
    for (let s = o.s0 + 0.2; s < o.s1; s += 0.5) onSkin(k, "alu#a9adaf", outlineOf(s - 0.03, o.y0 + 0.08, s + 0.03, o.y1 - 0.08, 0.004), o.side, -0.135, { inside: true });
    for (const y of [3.1, 3.7, 4.3]) onSkin(k, "alu#a9adaf", outlineOf(o.s0 + 0.06, y - 0.025, o.s1 - 0.06, y + 0.025, 0.004), o.side, -0.137, { inside: true });
    for (let s = o.s0 + 0.25; s < o.s1; s += 0.42) onSkin(k, "steel#6c7174", outlineOf(s - 0.05, o.y0 + 0.02, s + 0.05, o.y0 + 0.12, 0.01), o.side, -0.15, { inside: true });
  });
  for (const s of [o.s0 + 0.35, o.s1 - 0.35]) {
    const from = skin(s, o.side * angleOf(s, 4.35));
    const to = skin(s, o.side * angleOf(s, 4.05)).applyMatrix4(swing);
    k.pipe("steel#c5c8ca", [[from.x + 0.1, from.y, s], [to.x, to.y, s]], 0.022, { sides: 14 });
    k.pipe("steel#5d6164", [[from.x + 0.1, from.y, s], [(from.x + 0.1 + to.x) / 2, (from.y + to.y) / 2, s]], 0.036, { sides: 16 });
  }
}

export function airliner(k: Kit, opts: AirlinerOptions = {}) {
  const openings: Opening[] = (opts.open ?? []).map((name) => DOORS[name]);
  fuselage(k, openings);
  belly(k);
  for (const o of openings) reveal(k, o, 0.12, "alu#b9bcbe");
  if (opts.open?.includes("l1")) doorLeaf(k, DOORS.l1);
  if (opts.open?.includes("main")) mainDoorLeaf(k, 2.5);
  for (const s of [-1, 1]) {
    wing(k, s);
    engine(k, s);
  }
  tail(k);
  if (opts.gear !== false) {
    k.at(0, 0, AIRCRAFT.nose, 0, () => noseGear(k));
    for (const s of [-1, 1]) k.at(s * AIRCRAFT.track, 0, AIRCRAFT.main, 0, () => mainGear(k, s));
  }
  if (opts.flaps) for (const s of [-1, 1]) flaps(k, s, opts.flaps);
  details(k, openings, opts.cargo === true);
}
