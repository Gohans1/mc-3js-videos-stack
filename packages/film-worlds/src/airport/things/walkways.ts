import * as THREE from "three";

import type { Stage } from "../area";
import { type Kit, type Mat, polygon, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { pictogram, screen, text } from "../signs";
import { copies } from "./conveyor";

export const STEP = { pitch: 0.4, width: 1, speed: 0.5, angle: Math.PI / 6, landing: 1.2, bend: 1.5 } as const;

const HAND = 0.95;

export interface Track {
  length: number;
  run: number;
  rise: number;
  at: (s: number) => readonly [z: number, y: number];
}

export function track(length: number, rise = 0): Track {
  if (!rise) return { length, run: length, rise, at: (s) => [s, 0] };
  const { angle: a, landing: f, bend: r } = STEP;
  const straight = (rise - 2 * r * (1 - Math.cos(a))) / Math.sin(a);
  const [s1, s2, s3] = [f + r * a, f + r * a + straight, f + 2 * r * a + straight];
  const [z1, y1] = [f + r * Math.sin(a), r * (1 - Math.cos(a))];
  const run = 2 * z1 + straight * Math.cos(a);
  const up = (s: number): readonly [number, number] => {
    if (s < f) return [s, 0];
    if (s < s1) return [f + r * Math.sin((s - f) / r), r * (1 - Math.cos((s - f) / r))];
    return [z1 + (s - s1) * Math.cos(a), y1 + (s - s1) * Math.sin(a)];
  };
  return {
    length: s3 + f,
    run,
    rise,
    at(s) {
      if (s <= s2) return up(s);
      const [z, y] = up(s3 + f - s);
      return [run - z, rise - y];
    },
  };
}

export const escalatorTrack = (rise: number) => track(0, rise);

function line(t: Track, up: number): [number, number][] {
  if (!t.rise) return [[0, up], [t.length, up]];
  const n = 60;
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = (i / n) * t.length;
    const [z, y] = t.at(s);
    const [z1, y1] = t.at(Math.min(t.length, s + 0.01));
    const [z0, y0] = t.at(Math.max(0, s - 0.01));
    const h = Math.hypot(z1 - z0, y1 - y0);
    return [z - ((y1 - y0) / h) * up, y + ((z1 - z0) / h) * up];
  });
}

function profile(k: Kit, mat: Mat, points: readonly (readonly [number, number])[], thick: number, x: number, bevel = 0) {
  k.extrude(mat, polygon(points), thick, { bevel, matrix: new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(x, 0, 0) });
}

const band = (t: Track, from: number, to: number) => [...line(t, from), ...line(t, to).reverse()];

function newel(t: Track, end: 0 | 1, r: number, y: number): [number, number][] {
  const z0 = end ? t.run : 0;
  const y0 = (end ? t.rise : 0) + y - r;
  const out = end ? 1 : -1;
  return Array.from({ length: 13 }, (_, i) => {
    const a = Math.PI / 2 - (i / 12) * Math.PI;
    return [z0 + out * (0.42 + Math.cos(a) * r), y0 + Math.sin(a) * r];
  });
}

export function movingFrame(k: Kit, t: Track, width: number, opts: { truss?: boolean; cladding?: Mat } = {}) {
  const half = width / 2;
  const steel = "steel#a9adaf";
  const [top0, top1] = [newel(t, 0, 0.3, HAND), newel(t, 1, 0.3, HAND)];
  const rail = [...[...top0].reverse(), ...line(t, HAND), ...top1];
  const pane = [...[...newel(t, 0, 0.26, HAND - 0.04)].reverse(), ...line(t, HAND - 0.04), ...newel(t, 1, 0.26, HAND - 0.04), ...line(t, 0.14).reverse()];
  const panes = Math.round(t.length / 1.6);
  for (const s of [-1, 1]) {
    profile(k, "glass#d3e5e0", pane, 0.012, s * (half + 0.12));
    for (let i = 0; i <= panes; i++) {
      const at = (i / panes) * t.length;
      const [[z0, y0], [z1, y1]] = [t.at(Math.max(0, at - 0.05)), t.at(Math.min(t.length, at + 0.05))];
      const [z, y] = t.at(at);
      const lean = Math.atan2(y1 - y0, z1 - z0);
      const up = (h: number): V3 => [s * (half + 0.12), y + h * Math.cos(lean), z - h * Math.sin(lean)];
      k.pipe("plastic#7fa596", [up(0.12), up(HAND - 0.05)], 0.0035, { sides: 6 });
    }
    profile(k, steel, [[-0.42, 0.1], ...line(t, 0.1), [t.run + 0.42, t.rise + 0.1], [t.run + 0.42, t.rise + 0.17], ...line(t, 0.17).reverse(), [-0.42, 0.17]], 0.035, s * (half + 0.12), 0.002);
    k.pipe("rubber#121314", rail.map(([z, y]) => [s * (half + 0.12), y, z] as V3), 0.034, { sides: 12 });
    profile(k, steel, [[-0.42, -0.02], ...line(t, -0.12), [t.run + 0.42, t.rise - 0.02], [t.run + 0.42, t.rise + 0.09], ...line(t, 0.09).reverse(), [-0.42, 0.09]], 0.006, s * (half + 0.006));
    profile(k, "rubber#1a1a1b", band(t, 0.028, 0.046), 0.022, s * (half - 0.008));
    const deck = [[-0.42, 0.085], ...line(t, 0.085), [t.run + 0.42, t.rise + 0.085], [t.run + 0.42, t.rise + 0.105], ...line(t, 0.105).reverse(), [-0.42, 0.105]] as const;
    profile(k, steel, deck, 0.27, s * (half + 0.14), 0.002);
    const low = opts.truss ? line(t, -0.95) : line(t, -0.03);
    const skirt = opts.truss ? [[-0.42, 0.09], ...line(t, 0.09), [t.run + 0.42, t.rise + 0.09], [t.run + 0.42, t.rise - 0.95], ...low.reverse().filter(([z, y]) => y > 0.001 || z > 2.2), [2.1, 0.001], [-0.42, 0.001]] as const : [[-0.42, 0.09], [t.run + 0.42, 0.09], [t.run + 0.42, -0.01], [-0.42, -0.01]] as const;
    profile(k, opts.cladding ?? steel, skirt, 0.02, s * (half + 0.265), 0.002);
  }
  if (opts.truss) {
    const belly = line(t, -0.95).filter(([, y]) => y > 0.02);
    k.strap(opts.cladding ?? steel, [...belly.map(([z, y]) => [0, y, z] as V3), [0, t.rise - 0.95, t.run + 0.42]], width + 0.55, [0, 1, 0], 0.02);
  }
  for (const [z, y, out] of [[0, 0, -1], [t.run, t.rise, 1]] as const) {
    k.box("steel#8f9496", width, 0.016, 0.24, 0, y - 0.004, z + out * -0.02, { bevel: 0.003 });
    k.print(drawnKey(`comb_${width}`, COMB(width)), width, 0.24, 0, y + 0.0125, z - out * 0.02, { rx: -Math.PI / 2, ry: 0, rz: out > 0 ? Math.PI : 0 });
    k.box("steel#777b7d", width + 0.24, 0.02, 1.3, 0, y - 0.018, z + out * 0.75, { bevel: 0.002 });
    k.print(drawnKey("landing_plate", LANDING), width + 0.2, 1.26, 0, y + 0.0032, z + out * 0.75, { rx: -Math.PI / 2 });
  }
}

const COMB = (width: number) => ({
  w: width,
  h: 0.24,
  roughness: 0.4,
  draw: (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.fillStyle = "#8d9193";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#d9b21c";
    c.fillRect(0, h * 0.62, w, h * 0.38);
    c.fillStyle = "#17181a";
    const teeth = Math.round(width / 0.0091);
    for (let i = 0; i < teeth; i++) c.fillRect(((i + 0.3) * w) / teeth, h * 0.8, (w / teeth) * 0.5, h * 0.2);
    for (let i = 0; i < 8; i++) {
      c.beginPath();
      c.arc(((i + 0.5) * w) / 8, h * 0.3, h * 0.03, 0, 7);
      c.fill();
    }
  },
});

const LANDING = {
  w: 1.2,
  h: 1.26,
  roughness: 0.42,
  draw: (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.fillStyle = "#6f7375";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      c.fillStyle = i % 2 ? "#55595b" : "#8a8e90";
      c.fillRect(0, (i * h) / 90, w, h / 180);
    }
    c.strokeStyle = "#2b2d2e";
    c.lineWidth = 3;
    c.strokeRect(2, 2, w - 4, h - 4);
  },
};

const TREAD = (width: number, flat: boolean) => ({
  w: width,
  h: STEP.pitch,
  roughness: 0.5,
  draw: (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.fillStyle = "#3b3e40";
    c.fillRect(0, 0, w, h);
    const ribs = Math.round(width / 0.0182);
    c.fillStyle = "#83888a";
    for (let i = 0; i < ribs; i++) c.fillRect(((i + 0.2) * w) / ribs, 0, (w / ribs) * 0.45, h);
    c.fillStyle = "#17181a";
    c.fillRect(0, 0, w, 2);
    if (flat) return;
    c.fillStyle = "#d9b21c";
    c.fillRect(0, 0, w * 0.045, h);
    c.fillRect(w * 0.955, 0, w * 0.045, h);
    c.fillRect(0, 0, w, h * 0.1);
  },
});

export async function movingSteps(stage: Stage, name: string, t: Track, place: THREE.Matrix4, opts: { width: number; speed: number }) {
  const n = Math.ceil(t.length / STEP.pitch) + 2;
  const stairs = t.rise > 0;
  const { width: w } = opts;
  const set = await copies(name, n, (k) => {
    k.box("steel#6f7476", w - 0.008, 0.03, STEP.pitch - 0.004, 0, -0.032, 0, { bevel: 0.002 });
    k.print(drawnKey(`tread_${w}_${stairs}`, TREAD(w, !stairs)), w - 0.01, STEP.pitch - 0.006, 0, 0, 0, { rx: -Math.PI / 2 });
    if (stairs) for (let i = 0; i < 6; i++) k.box("steel#5d6163", w - 0.01, 0.052, 0.012, 0, -0.06 - i * 0.05, -STEP.pitch / 2 + 0.008 + 0.0025 * i * i, { rx: 0.09 * i, bevel: 0.002 });
    if (stairs) k.print(drawnKey(`riser_${w}`, RISER(w)), w - 0.012, 0.2, 0, -0.1, -STEP.pitch / 2 + 0.0005, { ry: Math.PI });
  });
  set.group.applyMatrix4(place);
  stage.add(set.group, name);
  const m = new THREE.Matrix4();
  const loop = n * STEP.pitch;
  stage.tick((time) => {
    for (let i = 0; i < n; i++) {
      const s = ((((i * STEP.pitch + time * opts.speed) % loop) + loop) % loop) - STEP.pitch;
      const [z, y] = s < 0 ? [s, 0] : s > t.length ? [t.run + s - t.length, t.rise] : t.at(s);
      set.set(i, m.makeTranslation(0, y - 0.004, z));
    }
  });
}

const RISER = (width: number) => ({
  w: width,
  h: 0.2,
  roughness: 0.5,
  draw: (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.fillStyle = "#33363a";
    c.fillRect(0, 0, w, h);
    const ribs = Math.round(width / 0.0182);
    c.fillStyle = "#70757a";
    for (let i = 0; i < ribs; i++) c.fillRect(((i + 0.2) * w) / ribs, 0, (w / ribs) * 0.45, h);
  },
});

export async function movingWalk(stage: Stage, k: Kit, name: string, at: V3, ry: number, length: number, speed: number, width = 1.2) {
  const t = track(length);
  k.at(...at, ry, () => movingFrame(k, t, width));
  await movingSteps(stage, name, t, new THREE.Matrix4().makeRotationY(ry).setPosition(...at), { width, speed });
}

export async function escalator(stage: Stage, k: Kit, name: string, at: V3, ry: number, rise: number, speed: number, cladding: Mat = "steel#b4b8ba") {
  const t = escalatorTrack(rise);
  k.at(...at, ry, () => movingFrame(k, t, STEP.width, { truss: true, cladding }));
  await movingSteps(stage, name, t, new THREE.Matrix4().makeRotationY(ry).setPosition(...at), { width: STEP.width, speed });
}

export function liftDoors(stage: Stage, k: Kit, at: V3, ry: number, floorName = "2") {
  k.at(...at, ry, () => {
    const [w, h] = [1.1, 2.1];
    for (const s of [-1, 1]) {
      k.box("steel#aeb2b4", w / 2 - 0.002, h, 0.03, (s * w) / 4, 0.01, -0.05, { bevel: 0.002 });
      k.box("steel#9ba0a2", 0.12, h + 0.12, 0.13, s * (w / 2 + 0.06), 0, 0, { bevel: 0.004 });
    }
    k.box("rubber#0b0c0c", 0.004, h, 0.02, 0, 0.01, -0.04, { bevel: 0 });
    k.box("steel#9ba0a2", w, 0.12, 0.13, 0, h, 0, { bevel: 0.004 });
    k.box("alu", w + 0.1, 0.012, 0.16, 0, 0, 0.02, { bevel: 0.002 });
    k.box("steel#8b9092", 0.13, 0.34, 0.012, w / 2 + 0.34, 0.92, 0.012, { bevel: 0.003 });
    for (const [i, up] of [true, false].entries()) {
      k.cyl("glow1.4#f3f7ff", 0.024, 0.006, w / 2 + 0.34, 1.13 - i * 0.09, 0.021, { axis: "z", sides: 28 });
      k.cyl("steel#c9cccd", 0.019, 0.008, w / 2 + 0.34, 1.13 - i * 0.09, 0.022, { axis: "z", sides: 28 });
      k.print(drawnKey(`lift_${up}`, { w: 0.03, h: 0.03, draw: (c, pw, ph) => {
        c.fillStyle = "#c9cccd";
        c.fillRect(0, 0, pw, ph);
        c.fillStyle = "#1b1d1f";
        c.beginPath();
        for (const [x, y] of up ? [[0.5, 0.25], [0.8, 0.72], [0.2, 0.72]] : [[0.5, 0.75], [0.8, 0.28], [0.2, 0.28]]) c.lineTo(x! * pw, y! * ph);
        c.fill();
      } }), 0.022, 0.022, w / 2 + 0.34, 1.13 - i * 0.09, 0.0265);
    }
  });
  const m = new THREE.Matrix4().makeRotationY(ry).setPosition(...at);
  const eye = new THREE.Vector3(0, 2.34, 0.03).applyMatrix4(m);
  stage.add(screen(0.42, 0.18, (c, w, h) => {
    c.fillStyle = "#0b0d10";
    c.fillRect(0, 0, w, h);
    text(c, floorName, w * 0.36, h * 0.54, h * 0.78, { colour: "#ff9a2a", weight: 700, align: "center" });
    pictogram.arrow!(c, w * 0.7, h * 0.5, h * 0.6, "#ff9a2a");
  }, { x: eye.x, y: eye.y, z: eye.z, ry }).mesh, "Lift indicator");
}

export function defibrillator(k: Kit) {
  k.box("paint#f0f0ec", 0.38, 0.38, 0.2, 0, 0, 0.1, { bevel: 0.014 });
  k.box("glass#e2efe9", 0.28, 0.24, 0.006, 0, 0.07, 0.2, { bevel: 0.002 });
  k.box("plastic#c8202b", 0.2, 0.17, 0.05, 0, 0.09, 0.16, { bevel: 0.02 });
  k.cyl("plastic#1c1d1f", 0.012, 0.02, 0.15, 0.2, 0.208, { axis: "z", sides: 16 });
  k.print(drawnKey("aed", { w: 0.38, h: 0.38, roughness: 0.5, draw: (c, w, h) => {
    c.fillStyle = "#12854a";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.moveTo(w * 0.5, h * 0.72);
    c.bezierCurveTo(w * 0.05, h * 0.42, w * 0.22, h * 0.08, w * 0.5, h * 0.3);
    c.bezierCurveTo(w * 0.78, h * 0.08, w * 0.95, h * 0.42, w * 0.5, h * 0.72);
    c.fill();
    c.fillStyle = "#12854a";
    c.beginPath();
    for (const [x, y] of [[0.53, 0.26], [0.42, 0.45], [0.5, 0.45], [0.46, 0.62], [0.59, 0.41], [0.51, 0.41]]) c.lineTo(x! * w, y! * h);
    c.fill();
    text(c, "AED", w / 2, h * 0.86, h * 0.17, { align: "center", weight: 700, colour: "#ffffff" });
  } }), 0.38, 0.38, 0, 0.72, 0.012);
}

export function waterFountain(k: Kit) {
  const steel = "steel#b1b5b7";
  k.box(steel, 0.46, 1.3, 0.05, 0, 0.35, 0.025, { bevel: 0.006 });
  k.box(steel, 0.42, 0.3, 0.34, 0, 0.62, 0.2, { bevel: 0.05 });
  k.box("steel#7e8385", 0.34, 0.012, 0.25, 0, 0.912, 0.2, { bevel: 0.004 });
  k.pipe("chrome", [[0.12, 0.92, 0.1], [0.12, 1.0, 0.1], [0.07, 1.01, 0.14]], 0.011, { bend: 0.03 });
  k.box("plastic#17191b", 0.26, 0.24, 0.02, 0, 1.12, 0.052, { bevel: 0.01 });
  k.box("glow1.2#8fd1ff", 0.12, 0.035, 0.004, 0, 1.3, 0.064, { bevel: 0 });
  k.box("chrome", 0.05, 0.03, 0.06, 0, 1.33, 0.08, { bevel: 0.008 });
}
