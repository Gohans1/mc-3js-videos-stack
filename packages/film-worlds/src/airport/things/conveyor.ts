import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Stage } from "../area";
import { Kit, type Mat, polygon } from "../kit";
import { loadMaterials } from "../materials";
import { bag, BAGS, lyingBag } from "./luggage";

export type P3 = readonly [number, number, number];

const FRAME = "paint#5d7f9c";

/** Turns a drawing made along +x (length, y up) onto the line from a to b. */
function along(k: Kit, a: P3, b: P3, draw: (length: number) => void) {
  const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const flat = Math.hypot(dx, dz);
  k.with(
    new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, -Math.atan2(dz, dx), Math.atan2(dy, flat), "YXZ")).setPosition(a[0], a[1], a[2]),
    () => draw(Math.hypot(flat, dy)),
  );
}

export interface BeltOptions {
  width?: number;
  frame?: Mat;
  /** Side guards in metres above the belt, 0 for none. */
  guard?: number | readonly [number, number];
  legs?: boolean;
  motor?: boolean;
  hazard?: boolean;
}

/** A belt conveyor whose carrying surface runs from a to b. */
export function belt(k: Kit, a: P3, b: P3, opts: BeltOptions = {}) {
  const w = opts.width ?? 1;
  const frame = opts.frame ?? FRAME;
  const guards = typeof opts.guard === "number" ? [opts.guard, opts.guard] : (opts.guard ?? [0.3, 0.3]);
  along(k, a, b, (l) => {
    k.box("rubber#191a1c", l - 0.06, 0.008, w - 0.03, l / 2, -0.008, 0, { bevel: 0.002 });
    k.box("alu#8f9396", l - 0.1, 0.035, w - 0.05, l / 2, -0.045, 0, { bevel: 0.002 });
    k.box("rubber#191a1c", l - 0.2, 0.006, w - 0.04, l / 2, -0.17, 0, { bevel: 0.001 });
    for (const x of [0.04, l - 0.04]) k.cyl("steel", 0.045, w - 0.02, x, -0.052, 0, { axis: "z", sides: 18 });
    for (const [i, s] of [-1, 1].entries()) {
      const g = guards[i]!;
      k.box(frame, l, 0.19, 0.035, l / 2, -0.185, s * (w / 2 + 0.012), { bevel: 0.004 });
      k.box(frame, l, 0.014, 0.07, l / 2, 0.005, s * (w / 2 + 0.022), { bevel: 0.003 });
      if (g > 0) {
        k.box("steel", l - 0.01, g, 0.004, l / 2, 0.012, s * (w / 2 + 0.008), { bevel: 0.001 });
        k.box("steel", l - 0.01, 0.018, 0.026, l / 2, 0.005 + g, s * (w / 2 + 0.016), { bevel: 0.005 });
        for (let x = 0.4; x < l; x += 1.1) k.box(frame, 0.045, g + 0.02, 0.03, x, 0.01, s * (w / 2 + 0.026), { bevel: 0.004 });
      }
      for (let x = 0.25; x < l; x += 0.5) k.cyl("chrome", 0.008, 0.007, x, -0.12, s * (w / 2 + 0.032), { axis: "z", sides: 6 });
    }
    if (opts.hazard) for (const s of [-1, 1]) k.print("print_hazard", 0.6, 0.07, 0.4, -0.09, s * (w / 2 + 0.031), { ry: s > 0 ? 0 : Math.PI });
    if (opts.motor !== false && l > 2) {
      k.box("paint#2f3438", 0.42, 0.2, 0.3, l * 0.5, -0.42, 0, { bevel: 0.01 });
      k.cyl("paint#33618a", 0.08, 0.3, l * 0.5 + 0.36, -0.32, 0, { axis: "x", sides: 22 });
      for (let i = 0; i < 8; i++) k.cyl("paint#33618a", 0.09, 0.006, l * 0.5 + 0.25 + i * 0.03, -0.32, 0, { axis: "x", sides: 22, bevel: 0.001 });
    }
  });
  if (opts.legs !== false) {
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const n = Math.max(2, Math.round(l / 2.4) + 1);
    const [ux, uz] = [(b[0] - a[0]) / l, (b[2] - a[2]) / l];
    for (let i = 0; i < n; i++) {
      const t = (0.35 + (i / (n - 1)) * (l - 0.7)) / l;
      const y = a[1] + (b[1] - a[1]) * t - 0.18;
      if (y < 0.12) continue;
      const [x, z] = [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t];
      k.at(x, 0, z, -Math.atan2(uz, ux), () => support(k, w, y, frame));
    }
  }
}

/** A braced pair of legs with foot plates; `y` is where the conveyor frame sits. */
function support(k: Kit, w: number, y: number, frame: Mat) {
  for (const s of [-1, 1]) {
    const z = s * (w / 2 + 0.01);
    k.box(frame, 0.06, y, 0.06, 0, 0, z, { bevel: 0.004 });
    k.box("steel", 0.15, 0.01, 0.15, 0, 0, z, { bevel: 0.002 });
    for (const c of [-1, 1]) k.cyl("chrome", 0.009, 0.02, c * 0.05, 0.01, z + 0.05 * s, { sides: 6 });
  }
  k.box(frame, 0.045, 0.045, w, 0, Math.min(0.3, y * 0.4), 0);
  if (y > 1.4) {
    k.box(frame, 0.045, 0.045, w, 0, y - 0.3, 0);
    const len = Math.hypot(w, y - 0.7);
    k.box(frame, 0.03, len, 0.03, 0, (y - len) / 2, 0, { rx: Math.atan2(w, y - 0.7) });
  }
}

/** A powered bend: centre (cx, cz), middle radius r, from angle a0 to a1 (radians, x towards z). */
export function beltCurve(k: Kit, cx: number, y: number, cz: number, r: number, a0: number, a1: number, opts: BeltOptions = {}) {
  const w = opts.width ?? 1;
  const frame = opts.frame ?? FRAME;
  const n = Math.max(6, Math.round((Math.abs(a1 - a0) * r) / 0.12));
  const ring = (r0: number, r1: number, y0: number, y1: number, mat: Mat) => {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, r1, a0, a1, a1 < a0);
    shape.absarc(0, 0, r0, a1, a0, a1 > a0);
    k.extrude(mat, shape, y1 - y0, { bevel: 0.002, curveSegments: n, matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(cx, (y0 + y1) / 2, cz) });
  };
  ring(r - w / 2 + 0.01, r + w / 2 - 0.01, y - 0.012, y, "rubber#191a1c");
  ring(r - w / 2, r + w / 2, y - 0.06, y - 0.014, "alu#8f9396");
  const guard = typeof opts.guard === "number" ? opts.guard : (opts.guard?.[0] ?? 0.3);
  for (const s of [-1, 1]) {
    const edge = r + s * (w / 2 + 0.015);
    ring(edge - 0.018, edge + 0.018, y - 0.19, y + 0.02, frame);
    if (guard) ring(edge - 0.003, edge + 0.003, y + 0.02, y + guard, "steel");
    if (guard) ring(edge - 0.013, edge + 0.013, y + guard - 0.005, y + guard + 0.015, "steel");
  }
  if (opts.legs !== false)
    for (const t of [0.2, 0.8]) {
      const a = a0 + (a1 - a0) * t;
      k.at(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r, -a - Math.PI / 2, () => support(k, w, y - 0.18, frame));
    }
}

/** A closed track of two straights along x joined by half circles, measured by distance s from the start of the front straight. */
export class Loop {
  readonly length: number;
  constructor(
    readonly cx: number,
    readonly cz: number,
    readonly straight: number,
    readonly r: number,
  ) {
    this.length = 2 * straight + 2 * Math.PI * r;
  }
  /** Position and heading; the front straight (larger z) runs towards +x. */
  at(distance: number) {
    const s = ((distance % this.length) + this.length) % this.length;
    const { straight: l, r, cx, cz } = this;
    if (s < l) return { x: cx - l / 2 + s, z: cz + r, heading: 0 };
    if (s < l + Math.PI * r) {
      const a = Math.PI / 2 - (s - l) / r;
      return { x: cx + l / 2 + Math.cos(a) * r, z: cz + Math.sin(a) * r, heading: (s - l) / r };
    }
    if (s < 2 * l + Math.PI * r) return { x: cx + l / 2 - (s - l - Math.PI * r), z: cz - r, heading: Math.PI };
    const a = -Math.PI / 2 - (s - 2 * l - Math.PI * r) / r;
    return { x: cx - l / 2 + Math.cos(a) * r, z: cz + Math.sin(a) * r, heading: Math.PI + (s - 2 * l - Math.PI * r) / r };
  }
  /** Outline at a distance `out` from the track's middle, as a shape in x and -z. */
  shape(out: number) {
    const s = new THREE.Shape();
    const r = this.r + out;
    s.moveTo(-this.straight / 2, -r);
    s.lineTo(this.straight / 2, -r);
    s.absarc(this.straight / 2, 0, r, -Math.PI / 2, Math.PI / 2, false);
    s.lineTo(-this.straight / 2, r);
    s.absarc(-this.straight / 2, 0, r, Math.PI / 2, Math.PI * 1.5, false);
    return s;
  }
}

/** A ring-shaped slab following a loop, between two offsets, from y0 to y1. */
export function loopRing(k: Kit, loop: Loop, mat: Mat, from: number, to: number, y0: number, y1: number, bevel = 0.004) {
  const shape = loop.shape(to);
  if (loop.r + from > 0.02) shape.holes.push(new THREE.Path(loop.shape(from).getPoints(24).reverse()));
  k.extrude(mat, shape, y1 - y0, { bevel, curveSegments: 28, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(loop.cx, (y0 + y1) / 2, loop.cz) });
}

/** Copies of one kit drawing that can be moved every frame at the cost of one draw per material. */
export async function copies(name: string, count: number, draw: (k: Kit) => void) {
  const k = new Kit();
  draw(k);
  const set = await loadMaterials(k.keys);
  const group = new THREE.Group();
  group.name = name;
  const meshes = k.build(set.get).map((m) => {
    const copy = new THREE.InstancedMesh(m.geometry, m.material, count);
    copy.castShadow = copy.receiveShadow = true;
    copy.frustumCulled = false;
    copy.userData.noBake = true;
    group.add(copy);
    return copy;
  });
  return {
    group,
    set(i: number, matrix: THREE.Matrix4) {
      for (const m of meshes) {
        m.setMatrixAt(i, matrix);
        m.instanceMatrix.needsUpdate = true;
      }
    },
  };
}

/** Overlapping rubber plates running round a loop at `speed` metres per second. `tilt` leans them towards the outside. */
export async function plates(stage: Stage, loop: Loop, opts: { width: number; y: number; speed: number; tilt?: number; name: string }) {
  const pitch = 0.24;
  const n = Math.round(loop.length / pitch);
  const step = loop.length / n;
  const w = opts.width;
  // Wider on the outside so that the plates still cover the bends.
  const spread = (step * (loop.r + w / 2)) / loop.r;
  const plate = polygon([[-step * 0.62, -w / 2], [step * 0.62, -w / 2], [spread * 0.72, w / 2], [-spread * 0.72, w / 2]]);
  const all = await copies(opts.name, n, (k) => {
    k.extrude("rubber#1c1d1f", plate, 0.007, { bevel: 0.002, matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2) });
  });
  stage.add(all.group, opts.name);
  const m = new THREE.Matrix4();
  const e = new THREE.Euler(0, 0, 0, "YXZ");
  stage.tick((t) => {
    for (let i = 0; i < n; i++) {
      const p = loop.at(i * step + t * opts.speed);
      e.set(opts.tilt ?? 0, p.heading, 0.022);
      all.set(i, m.makeRotationFromEuler(e).setPosition(p.x, opts.y, p.z));
    }
  });
}

/** Bags riding a path; `where` gives their place for a distance travelled. The same t always gives the same picture. */
export function ridingBags(
  stage: Stage,
  name: string,
  opts: { count: number; length: number; speed: number; seed: number; lying?: boolean; gapJitter?: number },
  where: (distance: number, i: number) => { x: number; y: number; z: number; heading: number; pitch?: number; roll?: number } | null,
) {
  const random = mulberry32(opts.seed);
  const riders = Array.from({ length: opts.count }, (_, i) => {
    const spec = { ...BAGS[Math.floor(random() * BAGS.length)]!, seed: opts.seed * 31 + i };
    const turn = (random() - 0.5) * 0.7 + (random() < 0.4 ? Math.PI : 0);
    const across = (random() - 0.5) * 0.12;
    const start = ((i + (random() - 0.5) * (opts.gapJitter ?? 0.5)) * opts.length) / opts.count;
    const group = stage.piece(`${name} ${i + 1}`, (k) => k.at(0, 0, across, turn, () => (opts.lying === false ? bag(k, spec) : lyingBag(k, spec))));
    return { group, start };
  });
  const e = new THREE.Euler(0, 0, 0, "YXZ");
  stage.tick((t) => {
    for (const [i, r] of riders.entries()) {
      const p = where((((r.start + t * opts.speed) % opts.length) + opts.length) % opts.length, i);
      r.group.visible = p !== null;
      if (!p) continue;
      r.group.position.set(p.x, p.y, p.z);
      r.group.quaternion.setFromEuler(e.set(p.roll ?? 0, p.heading, p.pitch ?? 0));
    }
  });
}

/** Distance along straight pieces, for ridingBags. */
export function polyline(points: readonly P3[]) {
  const legs = points.slice(1).map((b, i) => {
    const a = points[i]!;
    return { a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) };
  });
  return {
    length: legs.reduce((n, l) => n + l.length, 0),
    at(distance: number) {
      let d = distance;
      for (const { a, b, length } of legs) {
        if (d <= length) {
          const t = d / length;
          const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          return { x: a[0] + dx * t, y: a[1] + dy * t, z: a[2] + dz * t, heading: -Math.atan2(dz, dx), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
        }
        d -= length;
      }
      return null;
    },
  };
}

/** A steel slide from the sorter down to a make-up place, falling along +z. */
export function chute(k: Kit, width: number, top: number, bottom: number, run: number) {
  const slope = Math.atan2(top - bottom, run);
  const l = Math.hypot(run, top - bottom);
  k.with(new THREE.Matrix4().makeRotationX(slope).setPosition(0, top, 0), () => {
    k.box("steel", width, 0.006, l, 0, -0.006, l / 2, { bevel: 0.001 });
    for (const s of [-1, 1]) {
      k.box("steel", 0.005, 0.34, l, s * (width / 2), -0.02, l / 2, { bevel: 0.001 });
      k.box(FRAME, 0.05, 0.05, l, s * (width / 2 + 0.02), -0.08, l / 2, { bevel: 0.004 });
      k.box("steel", 0.03, 0.02, l, s * (width / 2), 0.31, l / 2, { bevel: 0.006 });
    }
  });
  const lip = 1.1;
  k.box("steel", width, 0.006, lip, 0, bottom - 0.006, run + lip / 2, { bevel: 0.001 });
  for (let i = 0; i < 12; i++) k.cyl("steel", 0.022, width - 0.05, 0, bottom + 0.006, run + 0.1 + i * 0.085, { axis: "x", sides: 12 });
  for (const s of [-1, 1]) {
    k.box(FRAME, 0.05, 0.22, lip, s * (width / 2 + 0.02), bottom - 0.12, run + lip / 2);
    k.box(FRAME, 0.07, bottom - 0.1, 0.07, s * (width / 2 + 0.02), 0, run + lip - 0.08);
    k.box(FRAME, 0.07, top - 0.25, 0.07, s * (width / 2 + 0.02), 0, 0.15);
  }
  k.box("rubber#17181a", width - 0.04, 0.12, 0.04, 0, bottom, run + lip + 0.01, { bevel: 0.012 });
  k.print("print_hazard", width, 0.09, 0, bottom - 0.06, run + lip + 0.032, { repeat: width / 0.8 });
}

/** Hold-baggage scanner: a long ring-shaped machine on the belt line, running along x, belt height y. */
export function holdScanner(k: Kit, y: number) {
  const [L, W, H] = [4.2, 2.1, 2.25];
  const body = "paint#d6d8d6";
  const blue = "paint#35506b";
  const hole = { w: 1.06, h: 0.95 };
  const ring = (l: number, w: number, h: number, x: number, mat: Mat, r: number) => {
    const s = new THREE.Shape();
    const y0 = 0.14;
    s.moveTo(-w / 2, y0);
    s.lineTo(w / 2, y0);
    s.lineTo(w / 2, y0 + h - r);
    s.quadraticCurveTo(w / 2, y0 + h, w / 2 - r, y0 + h);
    s.lineTo(-w / 2 + r, y0 + h);
    s.quadraticCurveTo(-w / 2, y0 + h, -w / 2, y0 + h - r);
    s.closePath();
    const p = new THREE.Path([[-hole.w / 2, y - 0.05], [-hole.w / 2, y + hole.h], [hole.w / 2, y + hole.h], [hole.w / 2, y - 0.05]].map(([a, b]) => new THREE.Vector2(a, b)));
    s.holes.push(p);
    k.extrude(mat, s, l, { bevel: 0.012, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(x, 0, 0) });
  };
  ring(1.7, W + 0.24, H + 0.12, 0, body, 0.32);
  ring(1.2, W - 0.22, H - 0.36, -1.45, body, 0.1);
  ring(1.2, W - 0.22, H - 0.36, 1.45, body, 0.1);
  ring(0.03, W + 0.25, H + 0.13, 0.62, blue, 0.32);
  for (const s of [-1, 1]) {
    ring(0.5, W - 0.7, H - 0.75, s * 2.28, "steel", 0.05);
    for (let i = 0; i < 9; i++) k.box("rubber#17181a", 0.005, hole.h - 0.03, 0.115, s * 2.42, y + 0.02, -hole.w / 2 + 0.06 + i * 0.117, { rz: ((i % 3) - 1) * 0.02, bevel: 0.001 });
    for (const x of [-1.45, 1.45]) {
      k.box("paint#c3c6c4", 0.98, 1.45, 0.012, x, 0.3, s * (W / 2 - 0.105), { bevel: 0.004 });
      for (let v = 0; v < 12; v++) k.box("paint#2b2f33", 0.5, 0.008, 0.006, x, 0.42 + v * 0.02, s * (W / 2 - 0.096), { bevel: 0 });
      k.box("plastic#1b1c1e", 0.03, 0.13, 0.02, x + 0.4, 1.1, s * (W / 2 - 0.09), { bevel: 0.004 });
    }
    k.print("print_warning", 0.16, 0.16, 0.35, 1.72, s * (W / 2 + 0.136), { ry: s > 0 ? 0 : Math.PI });
    k.box("plastic#17191b", 0.36, 0.24, 0.02, -0.3, 1.5, s * (W / 2 + 0.13), { bevel: 0.006 });
    k.box("glow1.2#7fd0ff", 0.31, 0.18, 0.003, -0.3, 1.53, s * (W / 2 + 0.142), { bevel: 0 });
    for (const [i, c] of ["#2fbf55", "#e2a11c", "#c42a20"].entries()) k.cyl(i === 0 ? `glow2${c}` : `plastic${c}`, 0.016, 0.012, 0.02 + i * 0.07, 1.62, s * (W / 2 + 0.13), { axis: "z", sides: 18 });
  }
  k.box("rubber#191a1c", L + 1.1, 0.008, 1, 0, y - 0.01, 0, { bevel: 0.002 });
  k.box("paint#2f3438", L, 0.14, W - 0.4, 0, 0, 0);
  k.cyl("paint#2b2f33", 0.02, 0.09, 0.5, H + 0.24, 0.6, { sides: 14 });
  k.cyl("glow3#ff9a2e", 0.04, 0.09, 0.5, H + 0.33, 0.6, { sides: 20 });
}

