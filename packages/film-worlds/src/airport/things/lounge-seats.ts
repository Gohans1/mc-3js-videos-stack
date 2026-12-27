import * as THREE from "three";

import { type Kit, type Mat, roundRect } from "../kit";
import { cushion } from "./seat";

const OAK: Mat = "wood#b08a5e";

/** Quilts the faces of a cushion in diamonds of about `size` metres. */
const diamonds = (v: THREE.Vector3, a: number, b: number, size: number, deep: number) => {
  const line = (t: number) => Math.abs(((((t / size) % 1) + 1) % 1) - 0.5) * 2;
  return deep * Math.min(1, 3.2 * Math.min(1 - line(a + b), 1 - line(a - b)));
};

/** Lounge armchair with a quilted seat between two oak loops, facing +z, seat at 0.43 m. */
export function loopChair(k: Kit, cloth: Mat = "fabric#8d3327", oak: Mat = OAK) {
  for (const s of [-1, 1]) {
    const loop = roundRect(0.66, 0.6, 0.1);
    loop.holes.push(new THREE.Path(roundRect(0.55, 0.49, 0.07).getPoints(10).reverse()));
    k.extrude(oak, loop, 0.075, { bevel: 0.01, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(s * 0.335 - 0.0375, 0.315, 0.02), curveSegments: 10 });
  }
  k.geo(cloth, cushion(0.585, 0.17, 0.64, 0.05, [26, 6, 28], (v) => {
    if (v.y > 0) v.y += diamonds(v, v.x, v.z, 0.15, 0.012) + 0.012 * Math.cos(v.x * 4) - 0.02;
  }), new THREE.Matrix4().makeRotationX(-0.05).setPosition(0, 0.355, 0.05));
  k.geo(cloth, cushion(0.585, 0.56, 0.14, 0.05, [26, 26, 6], (v) => {
    const d = diamonds(v, v.x, v.y, 0.15, 0.012);
    v.z += v.z > 0 ? d - 0.006 : 0.006 - d;
  }), new THREE.Matrix4().makeRotationX(-0.22).setPosition(0, 0.66, -0.26));
  for (const z of [-0.16, 0.2]) k.box("steel#54585b", 0.6, 0.03, 0.05, 0, 0.245, z, { bevel: 0.006 });
}

/** Tub chair on a swivel plate, facing +z, seat at 0.43 m. */
export function tubChair(k: Kit, cloth: Mat = "fabric#3a4652") {
  const wrap = new THREE.Shape();
  const [a, out, inn] = [2.35, 0.37, 0.27];
  wrap.absarc(0, 0, out, Math.PI / 2 - a, Math.PI / 2 + a, false);
  wrap.absarc(0, 0, inn, Math.PI / 2 + a, Math.PI / 2 - a, true);
  k.extrude(cloth, wrap, 0.5, { bevel: 0.035, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0.27, 0), curveSegments: 30 });
  k.geo(cloth, cushion(0.55, 0.16, 0.6, 0.06, [18, 6, 18], (v) => {
    if (v.y > 0) v.y += 0.014 * Math.cos(v.x * 5) * Math.cos(v.z * 5);
  }), new THREE.Matrix4().setPosition(0, 0.345, 0.05));
  k.lathe("steel", [[0, 0.018], [0.27, 0.014], [0.28, 0.006], [0.28, 0]], 0, 0, 0, { sides: 48 });
  k.cyl("steel", 0.03, 0.26, 0, 0.015, 0, { sides: 24 });
}

/** Counter stool, seat at `h`, facing +z. */
export function barStool(k: Kit, cloth: Mat = "leather#5a3b28", h = 0.76) {
  k.lathe("steel", [[0, 0.016], [0.21, 0.012], [0.22, 0]], 0, 0, 0, { sides: 40 });
  k.cyl("steel", 0.026, h - 0.08, 0, 0.01, 0, { sides: 20 });
  k.lathe("steel", [[0.16, 0], [0.172, 0.01], [0.16, 0.02], [0.15, 0.01], [0.16, 0]], 0, 0.28, 0, { sides: 36 });
  k.box("steel", 0.3, 0.012, 0.02, 0, 0.284, 0, { bevel: 0.004 });
  k.geo(cloth, cushion(0.4, 0.08, 0.38, 0.035, [14, 4, 14], () => {}), new THREE.Matrix4().setPosition(0, h - 0.04, 0));
  k.geo(cloth, cushion(0.4, 0.24, 0.05, 0.024, [14, 10, 4], (v) => void (v.z += 0.9 * v.x * v.x)), new THREE.Matrix4().makeRotationX(-0.14).setPosition(0, h + 0.17, -0.2));
}

/** Upholstered dining chair, facing +z, seat at 0.46 m. */
export function diningChair(k: Kit, cloth: Mat = "fabric#6d7b6a", legs: Mat = OAK) {
  k.geo(cloth, cushion(0.47, 0.08, 0.46, 0.032, [14, 4, 14], (v) => void (v.y += v.y > 0 ? 0.01 * Math.cos(v.x * 6) * Math.cos(v.z * 6) : 0)), new THREE.Matrix4().setPosition(0, 0.425, 0.01));
  k.geo(cloth, cushion(0.46, 0.4, 0.055, 0.026, [16, 14, 4], (v) => void (v.z += 0.55 * v.x * v.x)), new THREE.Matrix4().makeRotationX(-0.16).setPosition(0, 0.66, -0.235));
  for (const sx of [-1, 1]) for (const [z, lean] of [[0.18, 0.03], [-0.19, -0.05]] as const) k.pipe(legs, [[sx * 0.2, 0, z + lean], [sx * 0.185, 0.39, z]], 0.015, { sides: 12 });
}

export function roundTable(k: Kit, x: number, z: number, r: number, h: number, top: Mat = "terrazzo#d9d4ca") {
  k.lathe(top, [[0, h], [r - 0.006, h], [r, h - 0.006], [r, h - 0.018], [r - 0.02, h - 0.024], [0, h - 0.024]], x, 0, z, { sides: 56 });
  k.cyl("steel#4a4d50", 0.024, h - 0.03, x, 0.01, z, { sides: 20 });
  k.lathe("steel#4a4d50", [[0, 0.014], [r * 0.62, 0.01], [r * 0.64, 0]], x, 0, z, { sides: 44 });
}

/** Lamp with a cloth shade; `h` 0.42 stands on a table, 1.5 on the floor. */
export function shadeLamp(k: Kit, x: number, y: number, z: number, h = 0.42, glow = 7) {
  const s = h > 1 ? 0.19 : 0.11;
  k.lathe("steel#a88f5e", [[0, 0.016], [s * 0.72, 0.012], [s * 0.75, 0]], x, y, z, { sides: 32 });
  k.cyl("steel#a88f5e", h > 1 ? 0.012 : 0.008, h - s, x, y + 0.01, z, { sides: 14 });
  k.lathe(`glow${glow}#ffd9a0`, [[s, h - s * 1.5], [s * 0.74, h], [s * 0.735, h], [s * 0.995, h - s * 1.5]], x, y, z, { sides: 40 });
}

/** Full-height curtain hanging in folds between two x, facing z. */
export function drapes(k: Kit, x0: number, x1: number, z: number, h: number, cloth: Mat = "fabric#b9ad9a", fold = 0.13) {
  const l = x1 - x0;
  const g = new THREE.PlaneGeometry(l, h, Math.max(8, Math.round(l / (fold / 10))), 6);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [x, y] = [p.getX(i), p.getY(i)];
    const down = 0.5 - y / h;
    const phase = (x / fold) * Math.PI * 2;
    p.setZ(i, Math.sin(phase + 0.5 * Math.sin(x * 3.1)) * (0.036 + 0.014 * down) + 0.012 * Math.sin(x * 2.3 + down * 2));
    p.setX(i, x + 0.012 * Math.sin(phase * 2) * (0.4 + down));
  }
  g.computeVertexNormals();
  const back = g.clone();
  back.setIndex([...back.index!.array].reverse());
  for (const i of Array.from({ length: p.count }, (_, n) => n)) back.getAttribute("normal").setXYZ(i, -g.getAttribute("normal").getX(i), -g.getAttribute("normal").getY(i), -g.getAttribute("normal").getZ(i));
  k.geo(cloth, g, new THREE.Matrix4().setPosition((x0 + x1) / 2, h / 2 + 0.01, z + 0.003));
  k.geo(cloth, back, new THREE.Matrix4().setPosition((x0 + x1) / 2, h / 2 + 0.01, z - 0.003));
  k.box("alu#5d5f60", l + 0.1, 0.03, 0.05, (x0 + x1) / 2, h + 0.005, z, { bevel: 0.004 });
}
