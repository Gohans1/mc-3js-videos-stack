import * as THREE from "three";

import type { Kit, Mat, V3 } from "../kit";

export interface Hull {
  x: (y: number) => number;
  window: { pitch: number; y: number; low: number; high: number; half: readonly [number, number] };
}

export const PANEL = "laminate#e4e2dc";

export function grid(k: Kit, mat: Mat, rows: readonly (readonly V3[])[], flip: boolean, closed = false) {
  const n = rows[0]!.length;
  const uv: number[] = [];
  for (const [j, r] of rows.entries()) {
    let run = 0;
    for (const [i, p] of r.entries()) {
      if (i) run += Math.hypot(p[0] - r[i - 1]![0], p[1] - r[i - 1]![1], p[2] - r[i - 1]![2]);
      const o = rows[0]![i]!;
      uv.push(run, j ? Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2]) : 0);
    }
  }
  const index: number[] = [];
  for (let j = 0; j + 1 < rows.length; j++)
    for (let i = 0; i + 1 < n; i++) {
      const p = j * n + i;
      const quad = [p, p + 1, p + n, p + 1, p + n + 1, p + n];
      index.push(...(flip ? quad.reverse() : quad));
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(rows.flatMap((r) => r.flatMap((p) => [...p])), 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  if (closed) {
    const normal = g.getAttribute("normal");
    const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
    for (let j = 0; j < rows.length; j++) {
      const [first, last] = [j * n, j * n + n - 1];
      a.fromBufferAttribute(normal, first).add(b.fromBufferAttribute(normal, last)).normalize();
      for (const i of [first, last]) normal.setXYZ(i, a.x, a.y, a.z);
    }
  }
  k.geo(mat, g);
}

export function loft(k: Kit, mat: Mat, line: readonly (readonly [number, number])[], z0: number, z1: number, side: number, cells = 0.5) {
  const n = Math.max(1, Math.round((z1 - z0) / cells));
  grid(k, mat, line.map(([x, y]) => Array.from({ length: n + 1 }, (_, i) => [side * x, y, z0 + ((z1 - z0) * i) / n] as const)), side < 0);
}

export const smoothLine = (points: readonly (readonly [number, number])[], n: number) =>
  new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, "centripetal").getPoints(n).map((p) => [p.x, p.y] as const);

export const oval = (angle: number, a: number, b: number) => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const r = (Math.abs(c / a) ** 3 + Math.abs(s / b) ** 3) ** (-1 / 3);
  return [c * r, s * r] as const;
};

export const onSide = (hull: Hull, side: number, y: number, z: number, off = 0) => {
  const lean = Math.atan2(hull.x(y + 0.08) - hull.x(y - 0.08), 0.16);
  return new THREE.Matrix4().makeRotationZ(-side * lean).multiply(new THREE.Matrix4().makeRotationY((-side * Math.PI) / 2)).setPosition(side * (hull.x(y) - off), y, z);
};

export function windowBay(k: Kit, hull: Hull, side: number, z: number, shade: number) {
  const { pitch, y: cy, low, high, half: [a, b] } = hull.window;
  const corners = [[-1, low], [1, low], [1, high], [-1, high]].map(([s, y]) => Math.atan2(y! - cy, (s! * pitch) / 2));
  const even = Array.from({ length: 80 }, (_, i) => (i / 80) * Math.PI * 2 - Math.PI + 0.013).filter((t) => corners.every((c) => Math.abs(c - t) > 0.04));
  const angles = [...even, ...corners].sort((p, q) => p - q);
  angles.push(angles[0]! + Math.PI * 2);
  const edge = (t: number) => {
    const [c, s] = [Math.cos(t), Math.sin(t)];
    const r = Math.min(pitch / 2 / Math.max(1e-9, Math.abs(c)), (s > 0 ? high - cy : cy - low) / Math.max(1e-9, Math.abs(s)));
    return [c * r, s * r] as const;
  };
  const rings = smoothLine([[1, 0.085], [1.06, 0.06], [1.15, 0.032], [1.25, 0.011], [1.33, 0], [1.38, -0.0045], [1.44, -0.003], [1.5, 0]], 12);
  const point = (dz: number, dy: number, depth: number): V3 => [side * (hull.x(cy + dy) + depth), cy + dy, z + dz];
  const rows = rings.map(([s, depth]) => angles.map((t) => point(...oval(t, a * s, b * s), depth)));
  for (const f of [0.2, 0.45, 0.72, 1])
    rows.push(angles.map((t) => {
      const [p, q] = [oval(t, a * 1.5, b * 1.5), edge(t)];
      return point(p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, 0);
    }));
  grid(k, PANEL, rows, side > 0, true);
  loft(k, PANEL, [0.16, 0.16 + (low - 0.16) / 3, 0.16 + ((low - 0.16) * 2) / 3, low].map((y) => [hull.x(y), y] as const), z - pitch / 2, z + pitch / 2, side);
  const pane = (mat: Mat, s: number, depth: number, cut = -9) => {
    const shape = new THREE.Shape();
    for (let i = 0; i <= 64; i++) {
      const [u, v] = oval((i / 64) * Math.PI * 2, a * s, b * s);
      if (i) shape.lineTo(u, Math.max(v, cut));
      else shape.moveTo(u, Math.max(v, cut));
    }
    k.extrude(mat, shape, 0.004, { bevel: 0.0008, matrix: onSide(hull, side, cy, z, -depth) });
  };
  pane("glass#e2ecee", 1.02, 0.088);
  if (shade > 0.02) {
    const cut = b - 2 * b * Math.min(1, shade);
    pane("plastic#d5d3cb", 1.03, 0.066, cut);
    if (shade < 0.98) k.box("plastic#c4c2ba", 0.012, 0.014, 0.12, side * (hull.x(cy + cut) + 0.058), cy + cut - 0.002, z, { bevel: 0.004 });
  }
}
