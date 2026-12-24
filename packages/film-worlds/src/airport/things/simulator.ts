import * as THREE from "three";

import type { Stage } from "../area";
import type { Kit, V3 } from "../kit";
import { plateKey } from "../prints";

/** Full-flight simulator: the cab's floor when level, and where the six legs meet floor and frame. */
export const SIM = { floor: 2.75, frame: 2.15, base: 2.75, top: 2.2 } as const;

const ring = (radius: number, angle: number): V3 => [Math.sin(angle) * radius, 0, Math.cos(angle) * radius];
/** Leg i runs from FEET[i] on the floor to HEADS[i] under the frame: feet stand in three pairs, heads meet in the pairs between them. */
const LEGS = Array.from({ length: 6 }, (_, i) => ({ pair: (Math.floor(i / 2) * 2 * Math.PI) / 3, side: i % 2 ? 1 : -1 }));
const FEET = LEGS.map(({ pair, side }) => ring(SIM.base, pair + side * 0.14));
const HEADS = LEGS.map(({ pair, side }) => ring(SIM.top, pair + side * (Math.PI / 3 - 0.16)));

/** Rounded visual dome in front of the cab: a squashed ball, open to the cab at the back. */
function dome(k: Kit) {
  const [a, b, c] = [2.75, 2.05, 2.5];
  const n = 0.62;
  const bend = (v: number) => Math.sign(v) * Math.abs(v) ** n;
  const at = (u: number, v: number) => {
    const [cu, su, cv, sv] = [Math.cos(u), Math.sin(u), Math.cos(v), Math.sin(v)];
    return new THREE.Vector3(a * bend(cv) * bend(su), b * bend(sv), -c * bend(cv) * bend(cu));
  };
  const [U, V] = [56, 34];
  const [u0, u1, v0, v1] = [-1.75, 1.75, -0.62, Math.PI / 2 - 0.001];
  const position: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) position.push(...at(u0 + ((u1 - u0) * i) / U, v0 + ((v1 - v0) * j) / V).toArray());
  for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) {
    const p = j * (U + 1) + i;
    index.push(p, p + U + 1, p + 1, p + 1, p + U + 1, p + U + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo("gloss#dfe2e2", g);
  // Joints between the shell's moulded panels.
  const seam = (points: THREE.Vector3[]) => k.pipe("rubber#5d6265", points.map((p) => p.multiplyScalar(1.0006).toArray()), 0.005, { sides: 5, bend: 0 });
  for (const u of [-1.15, -0.4, 0.4, 1.15]) seam(Array.from({ length: 24 }, (_, j) => at(u, v0 + ((1.35 - v0) * j) / 23)));
  seam(Array.from({ length: 40 }, (_, i) => at(u0 + ((u1 - u0) * i) / 39, 0.42)));
}

/** The cab: frame and skirt, visual dome, equipment room with door, louvres, rails and ladder. Origin on the cab's floor, nose to -z. */
export function simulatorCab(k: Kit, name = "737-800   SIM 2") {
  const white = "gloss#e3e5e4";
  // Frame under the floor with a faceted skirt.
  const outline = new THREE.Shape();
  for (const [x, z] of [[-1.5, -2.5], [1.5, -2.5], [2.35, -1.3], [2.35, 2.6], [-2.35, 2.6], [-2.35, -1.3]] as const) outline.lineTo(x, z);
  k.extrude(white, outline, 0.36, { bevel: 0.05, matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, -0.2, 0) });
  k.extrude("paint#2a2d30", outline, 0.2, { bevel: 0.02, matrix: new THREE.Matrix4().makeScale(0.9, 0.9, 0.9).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).setPosition(0, -0.47, 0) });
  for (const h of HEADS) k.box("paint#24272a", 0.34, 0.16, 0.34, h[0], -0.62, h[2], { bevel: 0.02 });
  k.at(0, 0.62, -0.55, 0, () => dome(k));
  k.box(white, 4.1, 0.9, 1.7, 0, 0, -0.2, { bevel: 0.05 });
  // Equipment room behind the dome.
  const [w, h, z0, z1] = [3.5, 2.75, 0.3, 2.35];
  const zc = (z0 + z1) / 2;
  for (const s of [-1, 1]) {
    k.box(white, 0.08, h, z1 - z0, s * (w / 2), 0, zc, { bevel: 0.01 });
    for (let i = 0; i < 3; i++) {
      const z = z0 + 0.38 + i * 0.66;
      k.box("gloss#d6d9d9", 0.012, 2.3, 0.6, s * (w / 2 + 0.044), 0.2, z, { bevel: 0.004 });
      for (let j = 0; j < 7; j++) k.box("rubber#3a3e41", 0.004, 0.012, 0.36, s * (w / 2 + 0.051), 1.95 + j * 0.045, z, { bevel: 0 });
      k.box("steel", 0.02, 0.09, 0.03, s * (w / 2 + 0.058), 1.1, z + 0.24, { bevel: 0.004 });
    }
  }
  k.box(white, w + 0.1, 0.1, z1 - z0 + 0.1, 0, h, zc, { bevel: 0.02 });
  const door = 0.94;
  for (const s of [-1, 1]) {
    const cw = (w - door) / 2;
    k.box(white, cw, h, 0.08, s * (door / 2 + cw / 2), 0, z1, { bevel: 0.01 });
    k.box("gloss#d6d9d9", cw - 0.14, 2.0, 0.012, s * (door / 2 + cw / 2), 0.35, z1 + 0.044, { bevel: 0.004 });
    for (let j = 0; j < 7; j++) k.box("rubber#3a3e41", 0.7, 0.012, 0.004, s * (door / 2 + cw / 2), 1.9 + j * 0.045, z1 + 0.052, { bevel: 0 });
  }
  k.box(white, door, h - 2.1, 0.08, 0, 2.1, z1, { bevel: 0.01 });
  for (const s of [-1, 1]) k.box("alu#8f9497", 0.04, 2.1, 0.12, s * (door / 2 - 0.02), 0, z1, { bevel: 0.004 });
  k.print(plateKey(name, 1.5, 0.26, "#dfe2e2", "#16304f"), 1.5, 0.26, 0, 2.42, z1 + 0.042);
  // Inside, seen through the open door: dark room, instructor's screens, the backs of the pilots' seats.
  k.floor("carpet#2b2f33", -w / 2, z0, w / 2, z1, 0.004);
  k.box("paint#25292c", w, h, 0.02, 0, 0, z0 + 0.02, { bevel: 0 });
  k.box("glow1.4#6f9fd0", 1.1, 0.5, 0.01, 0, 1.25, z0 + 0.04, { bevel: 0 });
  k.box("plastic#1a1c1f", 0.5, 0.75, 0.12, -0.3, 0.45, z0 + 0.5, { bevel: 0.04 });
  k.box("plastic#1a1c1f", 0.5, 0.75, 0.12, 0.45, 0.45, z0 + 0.5, { bevel: 0.04 });
  // Landing round the back with rails, ladder to the roof, rail on the roof.
  k.box("tread#7f8487", 4.5, 0.03, 0.75, 0, -0.03, 2.75, { bevel: 0.004 });
  const rail = (pts: readonly V3[]) => k.pipe("paint#e9ebea", pts, 0.022, { bend: 0.08, sides: 10 });
  for (const s of [-1, 1]) {
    for (const y of [0.55, 1.05]) rail([[s * 0.62, y, 3.08], [s * 2.2, y, 3.08], [s * 2.2, y, 2.45]]);
    for (const [x, z] of [[0.62, 3.08], [1.4, 3.08], [2.2, 3.08], [2.2, 2.45]] as const) rail([[s * x, 0, z], [s * x, 1.05, z]]);
    for (const y of [0.4, 0.8]) rail([[s * (w / 2 - 0.05), h + 0.1 + y, z0], [s * (w / 2 - 0.05), h + 0.1 + y, z1]]);
    for (const z of [z0, zc, z1]) rail([[s * (w / 2 - 0.05), h + 0.1, z], [s * (w / 2 - 0.05), h + 0.9, z]]);
    rail([[1.35 + s * 0.2, 0, z1 + 0.16], [1.35 + s * 0.2, h + 1.0, z1 + 0.12]]);
  }
  for (let y = 0.3; y < h; y += 0.29) rail([[1.15, y, z1 + 0.15], [1.55, y, z1 + 0.15]]);
  k.box("paint#d9dcdb", 0.8, 0.45, 0.9, -0.7, h + 0.1, 1.0, { bevel: 0.03 });
  k.lathe("glow3#ff8a2a", [[0, 0.12], [0.05, 0.1], [0.055, 0]], 1.3, h + 0.1, 0.6, { sides: 20 });
  k.cyl("plastic#17191b", 0.07, 0.03, 1.3, h + 0.08, 0.6, { sides: 24 });
}

/** Ribbed flexible hose through points. */
export function flexHose(k: Kit, mat: string, points: readonly V3[], r: number, pitch = 0.06) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const n = Math.round(curve.getLength() / pitch);
  const pts = curve.getSpacedPoints(n);
  k.pipe(mat, pts.map((p) => p.toArray()), r, { sides: 18, bend: 0 });
  for (let i = 0; i < n; i++) {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), pts[i + 1]!.clone().sub(pts[i]!).normalize());
    k.geo(mat, new THREE.TorusGeometry(r, pitch * 0.2, 5, 18), new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(pts[i]!));
  }
}

/** Foot blocks and cabling of one motion base, fixed to the hall's floor. */
export function motionBase(k: Kit) {
  for (let i = 0; i < 6; i += 2) {
    const [a, b] = [FEET[i]!, FEET[i + 1]!];
    const [x, z] = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
    k.at(x, 0, z, Math.atan2(x, z), () => {
      k.box("steel#54595c", 1.25, 0.04, 0.8, 0, 0, 0, { bevel: 0.006 });
      k.box("paint#25282b", 0.95, 0.24, 0.42, 0, 0.04, 0, { bevel: 0.03 });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl("steel", 0.028, 0.035, sx * 0.54, 0.04, sz * 0.32, { sides: 6 });
    });
  }
  flexHose(k, "fabric#c9a24a", [[-3.6, 0.17, 1.9], [-2.2, 0.17, 1.3], [-1.0, 0.2, 0.9], [-0.6, 0.8, 0.5], [-0.55, 1.95, 0.4]], 0.15, 0.09);
  for (let i = 0; i < 9; i++) {
    const o = i * 0.045;
    k.pipe("rubber#151618", [[-3.8, 0.03, -0.8 - o], [-1.9, 0.03, -0.6 - o * 1.2], [-0.4 + o, 0.05 + (i % 3) * 0.03, 0.1 - o], [0.1 + o * 0.6, 0.9, 0.2], [0.05 + o * 0.5, 1.95, 0.15]], 0.017, { bend: 0.4, sides: 8 });
  }
  k.box("paint#6e767b", 1.0, 0.3, 0.5, 0.9, 0, 0.3, { bevel: 0.012 });
  for (let i = 0; i < 5; i++) k.pipe("rubber#1a1b1d", [[0.5 + i * 0.18, 0.28, 0.55], [0.5 + i * 0.2, 0.42, 0.8], [0.7 + i * 0.25, 0.04, 1.2 + i * 0.1], [FEET[0]![0] + i * 0.05, 0.06, 2.3]], 0.013, { bend: 0.15, sides: 8 });
}

/** One leg along +y from the origin, `length` long when level: sleeve with motor below, rod above. */
function sleeve(k: Kit) {
  k.cyl("steel#8d9295", 0.05, 0.12, 0, 0, 0, { axis: "x", sides: 20 });
  k.cyl("paint#22252a", 0.085, 1.15, 0, 0.06, 0, { sides: 28, bevel: 0.01 });
  k.cyl("paint#22252a", 0.1, 0.1, 0, 0.3, 0, { sides: 28, bevel: 0.01 });
  k.cyl("steel#7b8083", 0.1, 0.06, 0, 1.16, 0, { sides: 28, bevel: 0.01 });
  k.box("paint#30353a", 0.17, 0.42, 0.2, 0, 0.28, 0.16, { bevel: 0.02 });
  k.box("plastic#e0b010", 0.12, 0.08, 0.004, 0, 0.5, 0.262, { bevel: 0.001 });
  k.pipe("rubber#151618", [[0.03, 0.3, 0.26], [0.03, 0.12, 0.3], [0.03, -0.02, 0.24]], 0.013, { bend: 0.06, sides: 8 });
}
function rod(k: Kit) {
  k.cyl("chrome", 0.048, 1.5, 0, -1.55, 0, { sides: 24 });
  k.box("steel#54595c", 0.13, 0.12, 0.13, 0, -0.1, 0, { bevel: 0.02 });
}

/** A simulator at (x, 0, z) whose cab moves on its legs; `pose` gives [roll, pitch, yaw] in radians and [x, y, z] in metres. */
export function simulator(stage: Stage, at: V3, name: string, pose: (t: number) => { turn: V3; move: V3 }) {
  const cab = stage.piece(name, (k) => simulatorCab(k), at);
  const legs = FEET.map(() => [stage.piece("", sleeve), stage.piece("", rod)] as const);
  const up = new THREE.Vector3(0, 1, 0);
  const update = (t: number) => {
    const { turn, move } = pose(t);
    cab.rotation.set(turn[1], turn[2], turn[0]);
    cab.position.set(at[0] + move[0], at[1] + SIM.floor + move[1], at[2] + move[2]);
    cab.updateMatrix();
    for (const [i, [low, high]] of legs.entries()) {
      const foot = new THREE.Vector3(...FEET[i]!).add(new THREE.Vector3(at[0], at[1] + 0.3, at[2]));
      const head = new THREE.Vector3(HEADS[i]![0], -0.68, HEADS[i]![2]).applyMatrix4(cab.matrix);
      const q = new THREE.Quaternion().setFromUnitVectors(up, head.clone().sub(foot).normalize());
      low.position.copy(foot);
      high.position.copy(head);
      low.quaternion.copy(q);
      high.quaternion.copy(q);
    }
  };
  update(0);
  stage.tick(update);
  return cab;
}
