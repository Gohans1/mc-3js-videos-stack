import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { creaseNormals, type Kit, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";

interface Section { at: number; low: number; high: number; wide: number; round?: number; top?: number }

const KPA_PLATE = drawnKey("kpa_truck_plate", {
  w: 0.52,
  h: 0.14,
  pxPerM: 1800,
  roughness: 0.6,
  draw(c, w, h) {
    c.fillStyle = "#1b1c19";
    c.fillRect(0, 0, w, h);
    text(c, "ㅈ 74-1586", w / 2, h * 0.54, h * 0.62, { align: "center", colour: "#d9d5c6", weight: 800, max: w * 0.92 });
  },
});

export function loft(k: Kit, mat: string, sections: readonly Section[], crease = 0.7) {
  const steps = 5;
  const ring = (s: Section) => {
    const out: [number, number][] = [];
    const [h, w] = [(s.high - s.low) / 2, s.wide / 2];
    const taper = (s.top ?? s.wide) / 2;
    const r = Math.min(s.round ?? 0.08, h * 0.95, w * 0.95);
    for (const [cx, cy, a0] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]] as const)
      for (let i = 0; i <= steps; i++) {
        const a = ((a0 + i / steps) * Math.PI) / 2;
        const half = cy > 0 ? taper : w;
        out.push([cx * (half - r) + Math.cos(a) * r, s.low + h + cy * (h - r) + Math.sin(a) * r]);
      }
    return out;
  };
  const rings = sections.map(ring);
  const n = rings[0]!.length;
  const [position, uv, index]: number[][] = [[], [], []];
  for (const [j, pts] of rings.entries()) {
    let run = 0;
    for (let i = 0; i <= n; i++) {
      const [x, y] = pts[i % n]!;
      if (i) run += Math.hypot(x - pts[i - 1]![0], y - pts[i - 1]![1]);
      position!.push(x, y, sections[j]!.at);
      uv!.push(run, sections[j]!.at);
    }
  }
  for (let j = 0; j + 1 < rings.length; j++)
    for (let i = 0; i < n; i++) {
      const [a, b] = [j * (n + 1) + i, (j + 1) * (n + 1) + i];
      index!.push(a, a + 1, b, a + 1, b + 1, b);
    }
  for (const [j, flip] of [[0, true], [rings.length - 1, false]] as const) {
    const from = position!.length / 3;
    const s = sections[j]!;
    position!.push(0, (s.low + s.high) / 2, s.at);
    uv!.push(0, 0);
    for (const [x, y] of rings[j]!) {
      position!.push(x, y, s.at);
      uv!.push(x, y);
    }
    for (let i = 0; i < n; i++) {
      const [a, b] = [from + 1 + i, from + 1 + ((i + 1) % n)];
      index!.push(from, flip ? b : a, flip ? a : b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position!, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv!, 2));
  g.setIndex(index!);
  k.geo(mat, creaseNormals(g, crease));
}

export function wheel(k: Kit, r: number, w: number, rim: string) {
  const turned = new THREE.Matrix4().makeRotationZ(-Math.PI / 2);
  k.with(turned, () => {
    k.lathe("rubber#2a2723", [[r * 0.58, -w * 0.42], [r * 0.72, -w * 0.5], [r * 0.93, -w * 0.47], [r * 0.985, -w * 0.38], [r, -w * 0.1], [r, w * 0.1], [r * 0.985, w * 0.38], [r * 0.93, w * 0.47], [r * 0.72, w * 0.5], [r * 0.58, w * 0.42]], 0, 0, 0, { sides: 36 });
    k.lathe(rim, [[r * 0.58, w * 0.42], [r * 0.6, w * 0.47], [r * 0.55, w * 0.44], [r * 0.52, w * 0.12], [r * 0.4, w * 0.02], [r * 0.26, w * 0.2], [r * 0.24, w * 0.34], [r * 0.12, w * 0.4], [0, w * 0.4]], 0, 0, 0, { sides: 30 });
    k.lathe(rim, [[0, -w * 0.05], [r * 0.5, -w * 0.05], [r * 0.58, -w * 0.42]], 0, 0, 0, { sides: 24 });
    for (let i = 0; i < 8; i++) k.cyl("rust#6a5444", r * 0.035, w * 0.09, Math.cos(i * 0.785) * r * 0.33, w * 0.1, Math.sin(i * 0.785) * r * 0.33, { sides: 6 });
  });
  const lugs = Math.round((r * 6.283) / 0.115);
  for (let i = 0; i < lugs; i++)
    for (const s of [-1, 1])
      k.with(new THREE.Matrix4().makeRotationX(((i + (s > 0 ? 0.5 : 0)) / lugs) * Math.PI * 2), () => void k.box("rubber#24211e", w * 0.44, 0.024, 0.062, s * w * 0.24, r - 0.008, 0, { bevel: 0.005, ry: s * 0.45 }));
}

function lamp(k: Kit, mat: string, x: number, y: number, z: number, r: number) {
  k.at(x, y, z, 0, () => {
    k.with(new THREE.Matrix4().makeRotationX(Math.PI / 2), () => {
      k.lathe(mat, [[0, -0.12], [r * 0.7, -0.09], [r * 1.08, 0.0], [r * 1.13, 0.03], [r * 1.08, 0.05], [r * 0.98, 0.035]], 0, 0, 0, { sides: 24 });
      k.lathe("alu#cfcdc4", [[r, 0.03], [r * 0.75, -0.005], [r * 0.4, -0.03], [0, -0.035]], 0, 0, 0, { sides: 24 });
      k.lathe("glass#d9ded8", [[r, 0.032], [r * 0.6, 0.05], [0, 0.055]], 0, 0, 0, { sides: 24 });
    });
  });
}

function fender(k: Kit, mat: string, x: number, z: number, r: number, w: number, reach: readonly [back: number, front: number], y: number) {
  const outer: [number, number][] = [];
  const inner: [number, number][] = [];
  const [a0, a1] = [Math.PI - reach[0], reach[1]];
  for (let i = 0; i <= 18; i++) {
    const a = a0 + ((a1 - a0) * i) / 18;
    outer.push([Math.cos(a) * (r + 0.045) * 1.06, Math.sin(a) * (r + 0.045)]);
    inner.unshift([Math.cos(a) * r * 1.06, Math.sin(a) * r]);
  }
  const shape = new THREE.Shape([...outer, ...inner].map(([u, v]) => new THREE.Vector2(-u, v)));
  k.extrude(mat, shape, w, { bevel: 0.012, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(x, y, z) });
}

function canvasTop(k: Kit, mat: string, o: { w: number; low: number; high: number; from: number; to: number; hoops: number; seed: number }) {
  const [across, along] = [22, o.hoops * 8];
  const g = new THREE.PlaneGeometry(1, 1, across, along);
  const [p, uv] = [g.getAttribute("position"), g.getAttribute("uv") as THREE.BufferAttribute];
  const [rise, wide] = [o.high - o.low, o.w / 2];
  for (let j = 0; j <= along; j++)
    for (let i = 0; i <= across; i++) {
      const at = j * (across + 1) + i;
      const [s, t] = [(i / across) * 2 - 1, j / along];
      const a = s * Math.PI * 0.5;
      const [cx, cy] = [Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.42, Math.abs(Math.cos(a)) ** 0.5];
      const sag = Math.sin(t * o.hoops * Math.PI) ** 2;
      const crease = 0.008 * Math.sin(s * 17 + t * 31 + o.seed) + 0.006 * Math.sin(t * 73 + s * 5);
      p.setXYZ(at, cx * (wide - 0.035 * sag + crease), o.low + rise * cy - (0.05 * sag + crease) * cy, o.from + (o.to - o.from) * t);
      uv.setXY(at, s * (rise + wide), (o.to - o.from) * t);
    }
  if (o.to > o.from) g.setIndex([...g.getIndex()!.array].reverse());
  g.computeVertexNormals();
  k.geo(mat, g);
  k.shaded([0.4, 0.38, 0.34], () => {
    const inside = g.clone();
    inside.setIndex([...inside.getIndex()!.array].reverse());
    inside.computeVertexNormals();
    k.geo(mat, inside, new THREE.Matrix4().makeScale(0.985, 0.995, 1));
  });
  for (let i = 0; i <= o.hoops; i++) {
    const z = o.from + ((o.to - o.from) * i) / o.hoops;
    const pts: V3[] = [];
    for (let j = 0; j <= 14; j++) {
      const a = ((j / 14) * 2 - 1) * Math.PI * 0.5;
      pts.push([Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.42 * (wide - 0.03), o.low + (rise - 0.03) * Math.abs(Math.cos(a)) ** 0.5, z]);
    }
    k.pipe("steel#4a483e", pts, 0.014, { sides: 6 });
  }
}

export function armyTruck(k: Kit, o: { body?: string; canvas?: string | false; plate?: string; load?: "benches" | "sacks"; seed?: number } = {}) {
  const [paint, dark, seed] = [o.body ?? "army#566047", "army#23241f", o.seed ?? 1];
  const random = mulberry32(seed);
  for (const s of [-1, 1]) {
    k.box(dark, 0.09, 0.22, 6.2, s * 0.42, 0.68, -0.2, { bevel: 0.01 });
    k.at(s * 0.98, 0.5, 2, s > 0 ? 0 : Math.PI, () => wheel(k, 0.5, 0.27, paint));
    for (const x of [0.76, 1.06]) k.at(s * x, 0.5, -1.9, s > 0 ? 0 : Math.PI, () => wheel(k, 0.5, 0.26, paint));
    fender(k, paint, s * 0.93, 2, 0.6, 0.46, [0.05, 0.62], 0.52);
    k.box(paint, 0.4, 0.05, 1.05, s * 0.98, 0.56, 0.85, { bevel: 0.012 });
    k.box("rubber#262422", 0.55, 0.42, 0.02, s * 0.92, 0.28, -2.52, { bevel: 0.004 });
    k.box("rubber#262422", 0.42, 0.34, 0.02, s * 0.96, 0.3, 1.38, { bevel: 0.004 });
    lamp(k, paint, s * 0.74, 1.06, 2.98, 0.115);
    lamp(k, dark, s * 0.98, 1.2, 2.5, 0.05);
  }
  for (const z of [2, -1.9]) {
    k.cyl(dark, 0.07, 1.9, 0, 0.5, z, { axis: "x", sides: 12 });
    k.geo(dark, new THREE.SphereGeometry(0.2, 16, 12), new THREE.Matrix4().makeTranslation(0.1, 0.5, z));
  }
  k.cyl(dark, 0.045, 3.7, 0.05, 0.62, 0.05, { axis: "z", sides: 10 });
  k.with(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(-0.72, 0.62, -0.45), () => void k.cyl(paint, 0.24, 0.9, 0, -0.45, 0, { sides: 20 }));
  k.box("rust#5d4a3c", 0.42, 0.36, 0.7, 0.86, 0.5, -0.45, { bevel: 0.03 });

  loft(k, paint, [{ at: 1.28, low: 0.98, high: 1.7, wide: 1.5, top: 1.3, round: 0.2 }, { at: 2.2, low: 0.96, high: 1.62, wide: 1.3, top: 1.08, round: 0.2 }, { at: 2.86, low: 0.94, high: 1.52, wide: 1.12, top: 0.92, round: 0.19 }, { at: 2.95, low: 0.96, high: 1.46, wide: 1.04, top: 0.84, round: 0.17 }], 0.9);
  k.box("plastic#141512", 0.86, 0.42, 0.03, 0, 0.98, 2.95, { bevel: 0.01 });
  for (let i = -5; i <= 5; i++) k.box(paint, 0.026, 0.42, 0.035, i * 0.078, 0.98, 2.965, { bevel: 0.006 });
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) k.box("plastic#161713", 0.012, 0.2, 0.05, s * (0.66 - 0.012 * i), 1.18, 1.62 + i * 0.13, { bevel: 0.003 });
  loft(k, paint, [{ at: 2.55, low: 0.7, high: 1.0, wide: 1.9, round: 0.06 }, { at: 2.92, low: 0.7, high: 0.98, wide: 1.86, round: 0.08 }]);
  k.box(dark, 2.32, 0.2, 0.09, 0, 0.56, 3.08, { bevel: 0.025 });
  for (const s of [-1, 1]) k.pipe("rust#6b5a4a", [[s * 0.55, 0.62, 3.12], [s * 0.55, 0.55, 3.24], [s * 0.45, 0.62, 3.12]], 0.018, { sides: 7 });
  k.print(o.plate ?? KPA_PLATE, 0.52, 0.14, 0, 0.66, 3.13);

  cab(k, paint, dark);

  const [bw, floor, from, to] = [2.34, 1.16, -3.25, -0.08];
  for (const z of [-2.9, -1.9, -0.9, -0.3]) k.box(dark, 1.9, 0.1, 0.09, 0, floor - 0.16, z, { bevel: 0.006 });
  for (let i = 0; i < 9; i++) k.box("timber#6a5b45", bw / 9 - 0.012, 0.045, to - from, -bw / 2 + ((i + 0.5) * bw) / 9, floor - 0.045, (from + to) / 2, { bevel: 0.004 });
  const board = (w: number, x: number, z: number, ry: number) =>
    k.at(x, floor, z, ry, () => {
      for (let j = 0; j < 4; j++) k.box(paint, w, 0.142, 0.028, 0, j * 0.152, 0, { bevel: 0.004 });
      for (let u = -w / 2 + 0.12; u <= w / 2; u += (w - 0.24) / Math.max(1, Math.round(w / 0.8))) k.box(paint, 0.06, 0.64, 0.03, u, -0.03, 0.026, { bevel: 0.004 });
    });
  for (const s of [-1, 1]) board(to - from, (s * bw) / 2, (from + to) / 2, (s * Math.PI) / 2);
  board(bw, 0, from, Math.PI);
  board(bw, 0, to, 0);
  for (const s of [-1, 1]) {
    k.box("gloss#7c1712", 0.16, 0.1, 0.03, s * 0.95, 0.98, from - 0.03, { bevel: 0.008 });
    k.box(dark, 0.22, 0.16, 0.05, s * 0.95, 0.95, from, { bevel: 0.01 });
  }
  k.print(o.plate ?? KPA_PLATE, 0.52, 0.14, 0.2, 1, from - 0.045, { ry: Math.PI });
  k.shaded([0.7, 0.66, 0.6], () => {
    if (o.load === "sacks") for (let i = 0; i < 26; i++) loadSack(k, (i % 3) * 0.62 - 0.62 + (random() - 0.5) * 0.08, floor + 0.1 + Math.floor(i / 12) * 0.2, from + 0.45 + (Math.floor(i / 3) % 4) * 0.72, random);
    else for (const s of [-1, 1]) {
      k.box("timber#6d5b43", 0.34, 0.035, to - from - 0.2, s * 0.92, floor + 0.42, (from + to) / 2, { bevel: 0.004 });
      for (const z of [-2.8, -1.7, -0.6]) k.box("timber#6d5b43", 0.05, 0.42, 0.05, s * 0.8, floor, z, { bevel: 0.004 });
    }
  });
  if (o.canvas !== false) canvasTop(k, o.canvas ?? "camo#5d6148", { w: bw + 0.03, low: floor + 0.45, high: 2.72, from: from - 0.02, to: to + 0.02, hoops: 5, seed });
  if (o.canvas !== false) k.box(o.canvas ?? "camo#5d6148", bw - 0.1, 1.35, 0.03, 0, floor + 0.1, to + 0.02, { bevel: 0.01 });
}

function loadSack(k: Kit, x: number, y: number, z: number, random: () => number) {
  const g = new THREE.SphereGeometry(0.3, 14, 10);
  k.geo(["sandbag#c4bfae", "sandbag#b5ad98", "sandbag#a8b0a8"][Math.floor(random() * 3)]!, g, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (random() - 0.5) * 0.4, 0)), new THREE.Vector3(1, 0.36, 1.35)));
}

function cab(k: Kit, paint: string, dark: string) {
  const [low, belt, roof] = [0.92, 1.62, 2.34];
  for (const s of [-1, 1]) {
    loftSide(k, paint, s * 0.99, low, belt);
    for (const z of [0.22, 1.24]) k.box("plastic#1d1e1a", 0.006, belt - low - 0.03, 0.012, s * 1.018, low + 0.02, z, { bevel: 0 });
    k.box(dark, 0.02, 0.035, 0.13, s * 1.03, 1.46, 0.36, { bevel: 0.006 });
    k.pipe(paint, [[s * 0.96, belt, 1.3], [s * 0.88, roof, 1.0]], 0.035, { sides: 9 });
    k.pipe(paint, [[s * 0.97, belt, 0.16], [s * 0.9, roof, 0.16]], 0.05, { sides: 9 });
    k.pipe(paint, [[s * 0.95, belt, 0.9], [s * 0.885, roof, 0.86]], 0.014, { sides: 6 });
    k.sheet("glass#c4d0cc", 1.02, roof - belt - 0.02, s * 0.93, (belt + roof) / 2, 0.66, { ry: (s * Math.PI) / 2, rx: -0.1 });
    k.pipe(dark, [[s * 1.0, 1.5, 1.32], [s * 1.28, 1.6, 1.4], [s * 1.28, 2.12, 1.4], [s * 0.93, 2.12, 1.14]], 0.011, { sides: 6, bend: 0.05 });
    k.box(dark, 0.17, 0.3, 0.03, s * 1.28, 1.74, 1.38, { bevel: 0.01 });
    k.box("alu#c5c9c8", 0.14, 0.26, 0.006, s * 1.28, 1.76, 1.362, { bevel: 0.002 });
    k.pipe("plastic#1a1b18", [[s * 0.42 + 0.22, 1.66, 1.38], [s * 0.42 - 0.1, 2.08, 1.17]], 0.008, { sides: 5 });
  }
  k.box(paint, 1.9, belt - low, 0.05, 0, low, 0.1, { bevel: 0.01 });
  k.box(paint, 1.86, 0.08, 0.08, 0, belt - 0.04, 1.3, { bevel: 0.02 });
  k.box(paint, 1.8, roof - belt, 0.03, 0, belt, 0.12, { bevel: 0.005 });
  k.box("plastic#1a1c1b", 0.9, 0.36, 0.036, 0, belt + 0.18, 0.12, { bevel: 0.02 });
  k.box(paint, 1.84, 0.05, 1.14, 0, low, 0.68, { bevel: 0.005 });
  k.with(new THREE.Matrix4().makeRotationX(-0.4).setPosition(0, belt + 0.01, 1.3), () => void k.sheet("glass#c4d0cc", 1.78, 0.76, 0, 0.38, 0));
  k.pipe(paint, [[0, belt, 1.3], [0, roof, 1.0]], 0.018, { sides: 7 });
  k.with(new THREE.Matrix4().makeRotationX(-Math.PI / 2), () => loft(k, paint, [{ at: roof - 0.02, low: -1.12, high: -0.06, wide: 1.92, round: 0.12 }, { at: roof + 0.07, low: -1.06, high: -0.1, wide: 1.8, round: 0.16 }, { at: roof + 0.11, low: -0.9, high: -0.24, wide: 1.4, round: 0.2 }], 1.2));
  k.shaded([0.5, 0.47, 0.42], () => {
    k.box("rubber#3c352a", 1.7, 0.16, 0.5, 0, 1.24, 0.46, { bevel: 0.05 });
    k.box("rubber#3c352a", 1.7, 0.56, 0.13, 0, 1.36, 0.21, { bevel: 0.05, rx: -0.12 });
    k.box("army#4b5342", 1.8, 0.24, 0.16, 0, 1.4, 1.2, { bevel: 0.04 });
    for (const x of [0.32, 0.48, 0.64]) k.cyl("plastic#1b1c19", 0.05, 0.02, x, 1.53, 1.115, { axis: "z", sides: 14 });
    k.with(new THREE.Matrix4().makeRotationX(0.55).setPosition(0.46, 1.6, 0.92), () => {
      k.geo("plastic#191a17", new THREE.TorusGeometry(0.21, 0.014, 8, 28));
      for (const a of [0.3, 2.4, 4.5]) k.pipe("plastic#191a17", [[0, 0, 0], [Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0]], 0.01, { sides: 5 });
    });
    k.pipe("steel#5b594f", [[0.05, 0.95, 0.9], [0.02, 1.48, 0.78]], 0.011, { sides: 6 });
  });
}

function loftSide(k: Kit, paint: string, x: number, low: number, belt: number) {
  k.box(paint, 0.05, belt - low, 1.22, x, low, 0.7, { bevel: 0.02 });
  k.box(paint, 0.058, 0.035, 1.22, x, belt - 0.22, 0.7, { bevel: 0.012 });
}

export function jeep(k: Kit, o: { body?: string; canvas?: string | false; plate?: string; seed?: number } = {}) {
  const [paint, dark] = [o.body ?? "army#59614a", "army#22231e"];
  const canvas = o.canvas || "camo#5b5a44";
  for (const s of [-1, 1]) {
    for (const z of [1.18, -1.2]) k.at(s * 0.74, 0.38, z, s > 0 ? 0 : Math.PI, () => wheel(k, 0.38, 0.22, paint));
    fender(k, paint, s * 0.76, 1.18, 0.48, 0.28, [0.35, 0.95], 0.4);
    fender(k, paint, s * 0.79, -1.2, 0.47, 0.2, [0.45, 0.45], 0.4);
    k.box(paint, 0.05, 0.58, 1.5, s * 0.83, 0.52, -0.06, { bevel: 0.02 });
    k.box(paint, 0.05, 0.34, 0.95, s * 0.83, 0.78, -1.28, { bevel: 0.02 });
    for (const z of [0.66, -0.06, -0.72]) k.box("plastic#1c1d19", 0.006, 0.54, 0.012, s * 0.857, 0.55, z, { bevel: 0 });
    for (const z of [0.05, -0.62]) k.box(dark, 0.02, 0.03, 0.1, s * 0.868, 0.98, z, { bevel: 0.006 });
    lamp(k, paint, s * 0.56, 0.86, 1.83, 0.095);
    lamp(k, dark, s * 0.72, 1.0, 1.62, 0.042);
    k.pipe(paint, [[s * 0.78, 1.1, 0.72], [s * 0.72, 1.74, 0.56]], 0.022, { sides: 8 });
    k.pipe(dark, [[s * 0.8, 1.12, 0.75], [s * 1.0, 1.22, 0.78]], 0.009, { sides: 6 });
    k.box(dark, 0.14, 0.18, 0.025, s * 1.03, 1.16, 0.78, { bevel: 0.01 });
    k.box("gloss#7c1712", 0.07, 0.12, 0.03, s * 0.74, 0.86, -1.79, { bevel: 0.01 });
    k.box(dark, 0.09, 0.14, 3.5, s * 0.4, 0.44, 0, { bevel: 0.01 });
  }
  for (const z of [1.18, -1.2]) k.cyl(dark, 0.05, 1.4, 0, 0.38, z, { axis: "x", sides: 10 });
  loft(k, paint, [{ at: 0.62, low: 0.58, high: 1.13, wide: 1.52, top: 1.4, round: 0.1 }, { at: 1.4, low: 0.56, high: 1.08, wide: 1.32, top: 1.2, round: 0.1 }, { at: 1.8, low: 0.56, high: 1.02, wide: 1.26, top: 1.14, round: 0.09 }], 0.8);
  k.box("plastic#141512", 0.72, 0.28, 0.02, 0, 0.68, 1.8, { bevel: 0.01 });
  for (let i = -6; i <= 6; i++) k.box(paint, 0.02, 0.28, 0.03, i * 0.055, 0.68, 1.81, { bevel: 0.004 });
  k.box(dark, 1.62, 0.13, 0.07, 0, 0.46, 1.93, { bevel: 0.02 });
  k.box(dark, 1.5, 0.11, 0.06, 0, 0.46, -1.86, { bevel: 0.02 });
  k.print(o.plate ?? KPA_PLATE, 0.5, 0.13, 0, 0.6, 1.975);
  k.box(paint, 1.62, 0.6, 0.05, 0, 0.55, -1.76, { bevel: 0.015 });
  k.at(0.3, 0.98, -1.92, Math.PI / 2, () => wheel(k, 0.37, 0.2, paint));
  k.box(paint, 1.62, 0.05, 2.4, 0, 0.5, -0.55, { bevel: 0.005 });
  k.with(new THREE.Matrix4().makeRotationX(-0.24).setPosition(0, 1.12, 0.74), () => {
    k.sheet("glass#c4d0cc", 1.44, 0.6, 0, 0.32, 0);
    for (const [w, h, x, y] of [[1.56, 0.05, 0, 0], [1.5, 0.05, 0, 0.61], [0.03, 0.62, 0, 0.02]] as const) k.box(paint, w, h, 0.045, x, y, 0, { bevel: 0.01 });
    for (const s of [-1, 1]) k.pipe("plastic#1a1b18", [[s * 0.36 + 0.2, 0.06, 0.03], [s * 0.36 - 0.05, 0.42, 0.03]], 0.007, { sides: 5 });
  });
  k.shaded([0.5, 0.47, 0.42], () => {
    for (const [x, z, w] of [[-0.38, 0.05, 0.56], [0.38, 0.05, 0.56], [0, -0.85, 1.3]] as const) {
      k.box("rubber#3a3228", w, 0.15, 0.48, x, 0.72, z, { bevel: 0.05 });
      k.box("rubber#3a3228", w, 0.52, 0.11, x, 0.84, z - 0.27, { bevel: 0.045, rx: -0.16 });
    }
    k.box("army#474e3d", 1.42, 0.2, 0.13, 0, 0.94, 0.62, { bevel: 0.03 });
    k.with(new THREE.Matrix4().makeRotationX(0.45).setPosition(0.38, 1.12, 0.42), () => void k.geo("plastic#191a17", new THREE.TorusGeometry(0.19, 0.012, 8, 26)));
  });
  if (o.canvas !== false) {
    for (const s of [-1, 1]) {
      for (const [z, w] of [[0.24, 0.54], [-0.4, 0.52], [-1.22, 0.74]] as const) k.sheet("glass#b9c2b4", w, 0.36, s * 0.79, 1.4, z, { ry: (s * Math.PI) / 2, rx: -0.09 });
      for (const z of [0.55, -0.08, -0.74, -1.72]) k.pipe(canvas, [[s * 0.83, 1.08, z], [s * 0.765, 1.68, z]], 0.032, { sides: 7 });
      for (const y of [1.14, 1.62]) k.pipe(canvas, [[s * (0.86 - (y - 1) * 0.12), y, 0.6], [s * (0.86 - (y - 1) * 0.12), y, -1.74]], 0.04, { sides: 7 });
    }
    k.with(new THREE.Matrix4().makeRotationX(-Math.PI / 2), () => loft(k, canvas, [{ at: 1.64, low: -0.64, high: 1.78, wide: 1.58, round: 0.12 }, { at: 1.74, low: -0.6, high: 1.74, wide: 1.5, round: 0.14 }, { at: 1.8, low: -0.4, high: 1.5, wide: 1.2, round: 0.2 }], 1.3));
    k.box(canvas, 1.5, 0.12, 0.03, 0, 1.58, -1.76, { bevel: 0.01 });
    k.sheet("glass#b9c2b4", 1.3, 0.4, 0, 1.38, -1.76, { ry: Math.PI });
    k.box(canvas, 1.56, 0.1, 0.04, 0, 1.1, -1.76, { bevel: 0.012 });
  }
}
