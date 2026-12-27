import { fbm, mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";

const LEAF = ["leaf#3a5522", "leaf#4c6a2b", "leaf#2b4219", "leaf#5f7a35"] as const;

const roundness = (v: number) => Math.sqrt(Math.max(0, 1 - (v * 1.45 - 0.45) ** 2));
const spire = (v: number) => Math.min(1, 6 * v + 0.55) * (1 - v) ** 0.62;

export function clipped(k: Kit, shape: "ball" | "box" | "cone", w: number, h: number, d: number, seed = 1) {
  const random = mulberry32(seed);
  const profile = shape === "cone" ? spire : roundness;
  const area = shape === "box" ? w * d + 2 * h * (w + d) : 2.4 * h * Math.max(w, d);
  const each = Math.round((area * 620) / LEAF.length);
  const onBox = (): [THREE.Vector3, THREE.Vector3] => {
    const faces = [w * d, w * h, w * h, d * h, d * h];
    let left = random() * faces.reduce((a, b) => a + b);
    const f = faces.findIndex((a) => (left -= a) <= 0);
    const [u, v] = [random() - 0.5, random()];
    if (f === 0) return [new THREE.Vector3(u * w, h, (v - 0.5) * d), new THREE.Vector3(0, 1, 0)];
    const s = f % 2 ? 1 : -1;
    return f < 3 ? [new THREE.Vector3(u * w, v * h, (s * d) / 2), new THREE.Vector3(0, 0.2, s)] : [new THREE.Vector3((s * w) / 2, v * h, u * d), new THREE.Vector3(s, 0.2, 0)];
  };
  const onRound = (): [THREE.Vector3, THREE.Vector3] => {
    const [a, v] = [random() * 6.283, random()];
    const r = profile(v);
    return [new THREE.Vector3((Math.cos(a) * r * w) / 2, v * h, (Math.sin(a) * r * d) / 2), new THREE.Vector3(Math.cos(a), shape === "ball" ? (v * 1.45 - 0.45) * 1.4 : 0.35, Math.sin(a)).normalize()];
  };
  const [up, side, tip] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const mat of LEAF) {
    const position: number[] = [];
    const normal: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    for (let i = 0; i < each; i++) {
      const [at, out] = shape === "box" ? onBox() : onRound();
      const bump = fbm(at.x * 2.6 + seed, at.y * 2.6 + at.z * 2.6, 2, 231) - 0.5;
      at.addScaledVector(out, bump * 0.16 - 0.05 * random());
      up.set(random() - 0.5, random() - 0.2, random() - 0.5).addScaledVector(out, 0.9).normalize();
      side.set(random() - 0.5, random() - 0.5, random() - 0.5).cross(up).normalize();
      const size = 0.028 + 0.034 * random();
      const n = position.length / 3;
      for (const [a, b] of [[0, 0], [0.42, 0.45], [0, 1.15], [-0.42, 0.45]] as const) {
        tip.copy(at).addScaledVector(side, a * size).addScaledVector(up, b * size * 1.6);
        position.push(tip.x, Math.max(0.01, tip.y), tip.z);
        normal.push(out.x + up.x * 0.35, out.y + 0.25, out.z + up.z * 0.35);
        uv.push(a + at.x, b * 0.1 + at.y);
      }
      index.push(n, n + 1, n + 2, n, n + 2, n + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    g.normalizeNormals();
    k.geo(mat, g, undefined, true);
  }
  const core = "leaf#141d0c";
  if (shape === "box") k.box(core, w - 0.14, h - 0.08, d - 0.14, 0, 0, 0, { bevel: 0.04 });
  else k.lathe(core, Array.from({ length: 13 }, (_, i): [number, number] => [Math.max(0, (profile(i / 12) * w) / 2 - 0.09), (i / 12) * (h - 0.08)]), 0, 0, 0, { sides: 18 });
}

export function pavilion(k: Kit) {
  const ring = (r: number, draw: (x: number, z: number, a: number) => void) => {
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) * Math.PI) / 4;
      draw(Math.cos(a) * r, Math.sin(a) * r, a);
    }
  };
  k.with(new THREE.Matrix4().makeRotationY(Math.PI / 8), () => {
    k.lathe("slab#aaa392", [[5.2, -0.3], [5.2, 0.35], [4.7, 0.35], [4.7, 0.6], [0, 0.6]], 0, 0, 0, { sides: 8 });
    k.lathe("render#d5d0c2", [[0, 3.5], [4.4, 3.5], [4.5, 3.6], [4.5, 3.95], [0, 3.95]], 0, 0, 0, { sides: 8 });
    for (const [y, r, mat] of [[7.1, 3.35, "paint#2f6a57"], [7.4, 3.6, "paint#8f3027"], [7.65, 3.9, "paint#3a7a68"]] as const) k.lathe(mat, [[r - 0.3, y], [r, y], [r, y + 0.26], [r - 0.3, y + 0.26]], 0, 0, 0, { sides: 8 });
    k.lathe("roofTile#4a4d4d", [[0, 8], [3.2, 8], [5.3, 8.15], [5.35, 8.3], [4.1, 8.75], [2.7, 9.5], [1.5, 10.5], [0.65, 11.6], [0.4, 12], [0, 12]], 0, 0, 0, { sides: 8 });
  });
  k.lathe("slab#8b877b", [[0.45, 11.9], [0.5, 12.1], [0.2, 12.3], [0.33, 12.6], [0.12, 12.9], [0.05, 13.4], [0, 13.4]], 0, 0, 0, { sides: 14 });
  ring(3.7, (x, z) => void k.cyl("render#d5d0c2", 0.27, 3, x, 0.55, z, { sides: 18 }));
  ring(3.15, (x, z) => void k.cyl("paint#93322a", 0.19, 3.3, x, 3.9, z, { sides: 18 }));
  ring(1, (x, z) => void k.pipe("roofTile#3f4242", [[x * 5.3, 8.42, z * 5.3], [x * 3, 9.35, z * 3], [x * 1.5, 10.6, z * 1.5], [x * 0.5, 11.9, z * 0.5]], 0.1, { sides: 7, bend: 0.4 }));
  const corners = Array.from({ length: 9 }, (_, i): V3 => [Math.cos(((i + 0.5) * Math.PI) / 4) * 4.4, 0, Math.sin(((i + 0.5) * Math.PI) / 4) * 4.4]);
  for (const y of [4.15, 4.5, 4.95]) k.pipe("enamel#a9c6d6", corners.map(([x, , z]) => [x, y, z] as const), 0.03, { sides: 6 });
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 12; j++) {
      const [p, q] = [corners[i]!, corners[i + 1]!];
      k.cyl("enamel#a9c6d6", j ? 0.013 : 0.04, 1, p[0] + ((q[0] - p[0]) * j) / 12, 3.95, p[2] + ((q[2] - p[2]) * j) / 12, { sides: 6 });
    }
  for (let i = 0; i < 17; i++) k.box("slab#a59d8d", 1.3, 0.12, 0.34, 0, 0.6 + i * 0.2, 3.2 - i * 0.3, { bevel: 0.01 });
}

export function parkLamp(k: Kit) {
  k.cyl("slab#a59d8d", 0.17, 0.2, 0, -0.05, 0, { sides: 16 });
  k.lathe("enamel#d6d8d2", [[0.09, 0.1], [0.065, 0.5], [0.05, 3], [0.09, 3.1], [0.2, 3.16], [0.2, 3.2], [0, 3.2]], 0, 0, 0, { sides: 14 });
  k.cyl("glow3#ffe4b8", 0.13, 0.34, 0, 3.2, 0, { sides: 14 });
  k.lathe("enamel#c9ccc6", [[0.24, 3.54], [0.22, 3.6], [0.07, 3.74], [0, 3.8]], 0, 0, 0, { sides: 16 });
}

export function lowWall(k: Kit, length: number) {
  k.box("block#cdc3ae", length, 0.55, 0.38, 0, -0.15, 0, { bevel: 0.02 });
  k.box("block#d6cdba", length + 0.04, 0.1, 0.5, 0, 0.4, 0, { bevel: 0.02 });
}

export function plinth(k: Kit) {
  k.box("block#cdc3ae", 1.5, 1.0, 1.5, 0, -0.15, 0, { bevel: 0.025 });
  k.box("block#d6cdba", 1.7, 0.16, 1.7, 0, 0.85, 0, { bevel: 0.03 });
}
