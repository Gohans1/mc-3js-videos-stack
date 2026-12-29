import { loadRealModel } from "film-stage/lookdev";
import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Kit, polygon, roundRect, type V3 } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { worldUrl } from "../url";
import { AIRCRAFT, angleOf, halfWidthAt, onSkin, PANES, skin, skinNormal } from "./aircraft";
import { cushion } from "./seat";

export const DECK = {
  panel: 1.95,
  wall: 3.55,
  inset: 0.075,
  seatX: 0.53,
  hip: [0.5, 2.83],
  eye: [1.16, 2.72],
  yoke: [0.5, 0.85, 2.275],
  horn: 0.18,
  thrust: [0.61, 2.41],
} as const;

const LINING = "laminate#c4c3b9";
const PALE = "laminate#d2cfc3";
const TRIM = "plastic#5a6872";
const DARK = "paint#46545e";
const DEG = Math.PI / 180;

const fromSkin = (k: Kit, draw: () => void) => k.at(0, -AIRCRAFT.floor, 0, 0, draw);

export function deckCeiling(x: number, z: number) {
  let [low, high] = [0, 1.2];
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (Math.abs(skin(z, mid).x) < x) low = mid;
    else high = mid;
  }
  return skin(z, low).y - AIRCRAFT.floor - DECK.inset;
}

export const deckWidth = (z: number, y: number) => halfWidthAt(z, y + AIRCRAFT.floor) - DECK.inset;

function shell(k: Kit) {
  const [s0, s1] = [1.5, DECK.wall + 0.34];
  const panes = PANES.map((p) => p.map(([s, a]) => [s, a * DEG] as const));
  const grow = (p: (typeof panes)[number], f: number) => {
    const c = [0, 1].map((i) => p.reduce((sum, q) => sum + q[i]! / p.length, 0));
    return p.map(([s, a]) => [s + Math.sign(s - c[0]!) * f, Math.max(0.016, a + (Math.sign(a - c[1]!) * f) / 1.6)] as const);
  };
  fromSkin(k, () => {
    for (const side of [-1, 1]) {
      const foot = Array.from({ length: 16 }, (_, i) => s1 - ((s1 - s0) * i) / 15).map((s) => [s, angleOf(s, AIRCRAFT.floor + 0.005)] as const);
      const crown = Array.from({ length: 12 }, (_, i) => [s0 + ((s1 - s0) * i) / 11, 0.0005] as const);
      const holes = panes.map((p) => grow(p, 0.012));
      onSkin(k, LINING, [...crown, ...foot], side, -DECK.inset, { polar: true, cells: 0.09, inside: true, holes });
      onSkin(k, "rubber#17191a", [...crown, ...foot], side, -0.03, { polar: true, cells: 0.2, inside: true, holes });
      for (const p of panes) {
        const rim = grow(p, 0.012);
        for (let i = 0; i < rim.length; i++) {
          const [a, b] = [rim[i]!, rim[(i + 1) % rim.length]!];
          if (a[1] < 0.03 && b[1] < 0.03) continue;
          const at = (q: readonly [number, number], lift: number): V3 => {
            const n = skinNormal(q[0], side * q[1]);
            const v = skin(q[0], side * q[1]).addScaledVector(n, lift);
            return [v.x, v.y, v.z];
          };
          const corners = [at(a, -DECK.inset), at(b, -DECK.inset), at(b, 0.01), at(a, 0.01)];
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.Float32BufferAttribute([...corners, ...corners].flat(), 3));
          const l = Math.hypot(...corners[0]!.map((v, j) => v - corners[1]![j]!));
          g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, l, 0, l, 0.085, 0, 0.085, 0, 0, l, 0, l, 0.085, 0, 0.085], 2));
          g.setIndex([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]);
          const flat = g.toNonIndexed();
          flat.computeVertexNormals();
          k.geo(DARK, flat);
          k.pipe(TRIM, [at(a, -DECK.inset - 0.006), at(b, -DECK.inset - 0.006)], 0.013, { sides: 8 });
        }
        onSkin(k, "glass#e6eeee", grow(p, 0.02), side, -0.006, { polar: true, cells: 0.12 });
      }
    }
    const post = [1.57, 1.7, 1.85, 1.97].map((s) => skin(s, 0).toArray() as [number, number, number]);
    k.pipe(DARK, post.map(([x, y, z]) => [x, y - 0.035, z] as const), 0.026, { sides: 12, bend: 0.1 });
  });
  k.floor("mat#33373a", -1.5, 1.2, 1.5, DECK.wall + 0.34, 0);
  k.box("paint#5f6365", 3.7, 2.5, 0.02, 0, -0.05, DECK.wall + 0.34, { bevel: 0 });
  for (const s of [-1, 1]) {
    const y = deckCeiling(0.5, 3.1) - 0.012;
    k.cyl("plastic#d6d5ce", 0.066, 0.03, s * 0.5, y - 0.012, 3.1, { sides: 32, bevel: 0.006 });
    k.cyl("mood136#fff1dc", 0.05, 0.006, s * 0.5, y - 0.018, 3.1, { sides: 28 });
  }
}

function onWall(k: Kit, side: number, s: number, angle: number, draw: () => void) {
  const inward = skinNormal(s, side * angle).negate();
  const at = skin(s, side * angle).addScaledVector(inward, DECK.inset + 0.006);
  const along = new THREE.Vector3(0, 0, side).addScaledVector(inward, -inward.z * side).normalize();
  k.with(new THREE.Matrix4().makeBasis(along, inward.clone().cross(along), inward).setPosition(at), draw);
}

const wallAngle = (s: number, y: number) => angleOf(s, y + AIRCRAFT.floor);

const escapeRope = () =>
  drawnKey("escape_rope", { w: 0.13, h: 0.075, pxPerM: 2600, draw: (c, w, h) => {
    c.fillStyle = "#d2cfc3";
    c.fillRect(0, 0, w, h);
    for (const [i, l] of ["EMERGENCY", "ESCAPE", "ROPE"].entries()) text(c, l, w / 2, h * (0.2 + i * 0.3), h * 0.25, { align: "center", weight: 600, colour: "#b0332a" });
  } });

function linings(k: Kit) {
  for (const side of [-1, 1]) {
    const panel = (mat: string, outline: readonly (readonly [number, number])[], lift: number) =>
      fromSkin(k, () => onSkin(k, mat, outline.map(([s, y]) => [s, y + AIRCRAFT.floor] as const), side, -DECK.inset - lift, { cells: 0.1, inside: true }));
    panel(PALE, [[2.02, 0.62], [3.5, 0.62], [3.5, 1.3], [3.14, 1.3], [3.08, 1.05], [2.46, 0.83], [2.02, 0.86]], 0.006);
    panel("paint#46545e", [[2.14, 1.36], [3.1, 1.35], [3.2, 1.28], [3.32, 1.3], [3.36, 1.42], [3.26, 1.54], [2.3, 1.5]], 0.014);
    for (const [a, b] of [[2.36, 2.66], [2.78, 3.16]] as const) panel("rubber#191e21", [[a + 0.03, 1.392], [b - 0.03, 1.392], [b, 1.42], [b - 0.02, 1.485], [a + 0.04, 1.47], [a, 1.42]], 0.0155);
    for (const [s0, y0, s1, y1] of [[2.02, 0.62, 2.02, 0.86], [2.62, 0.62, 2.62, 0.9], [3.14, 0.62, 3.14, 1.3]] as const)
      k.pipe("rubber#8d8a80", Array.from({ length: 6 }, (_, i) => i / 5).map((t) => [side * (deckWidth(s0, y0 + (y1 - y0) * t) - 0.006), y0 + (y1 - y0) * t, s0 + (s1 - s0) * t] as const), 0.0022, { sides: 6, bend: 0.05 });
    k.pipe(TRIM, ([[2.02, 0.9], [2.44, 0.865], [3.0, 1.075], [3.08, 1.12], [3.1, 1.3]] as const).map(([z, y]) => [side * (deckWidth(z, y) - 0.012), y, z] as const), 0.015, { bend: 0.06 });
    fromSkin(k, () => {
      onWall(k, side, 2.98, 0.56, () => {
        k.extrude(PALE, roundRect(0.2, 0.2, 0.09, 0, 0), 0.008, { bevel: 0.003 });
        for (let r = 0; r < 5; r++) for (let i = 0; i < Math.max(1, r * 6); i++) {
          const a = (i / Math.max(1, r * 6)) * Math.PI * 2;
          k.cyl("rubber#17191a", 0.0052, 0.002, Math.cos(a) * r * 0.017, Math.sin(a) * r * 0.017, 0.0045, { axis: "z", sides: 8, bevel: 0 });
        }
      });
      onWall(k, side, 3.32, 0.66, () => {
        k.extrude(PALE, roundRect(0.2, 0.24, 0.03, 0, 0), 0.01, { bevel: 0.004 });
        k.print(escapeRope(), 0.13, 0.075, 0, 0.05, 0.0056);
        k.box("rubber#15181a", 0.05, 0.035, 0.004, 0, -0.07, 0.005, { bevel: 0.0015 });
        for (const [x, y] of [[-0.082, -0.1], [0.082, -0.1], [-0.082, 0.1], [0.082, 0.1]] as const) k.cyl("steel#8b8f91", 0.005, 0.002, x, y, 0.006, { axis: "z", sides: 12 });
      });
      onWall(k, side, 2.66, 0.5, () => {
        k.extrude(PALE, roundRect(0.17, 0.12, 0.02, 0, 0), 0.006, { bevel: 0.002 });
        k.box("rubber#101213", 0.075, 0.05, 0.003, 0.02, -0.025, 0.003, { bevel: 0.001 });
        k.cyl("plastic#d9d7cf", 0.013, 0.03, -0.05, 0, 0.018, { axis: "z", sides: 20 });
      });
      for (const [s, y] of [[2.52, 1.43], [2.98, 1.44]] as const) onWall(k, side, s, wallAngle(s, y), () => {
        k.cyl("plastic#1b1e20", 0.016, 0.03, 0, 0, 0.02, { axis: "z", sides: 18 });
        k.with(new THREE.Matrix4().makeRotationX(0.9).setPosition(0, -0.01, 0.045), () => {
          k.cyl("plastic#1b1e20", 0.026, 0.06, 0, 0, 0, { axis: "z", sides: 24, bevel: 0.006 });
          k.cyl("gloss#d9d4c4", 0.019, 0.002, 0, 0, 0.031, { axis: "z", sides: 20, bevel: 0 });
        });
      });
      onWall(k, side, 2.3, wallAngle(2.3, 0.75), () => {
        if (side > 0) {
          k.cyl("laminate#c9c6ba", 0.075, 0.004, 0, 0, 0, { axis: "z", sides: 36, bevel: 0.0015 });
          return;
        }
        k.cyl("plastic#22262a", 0.05, 0.02, 0, 0, 0.008, { axis: "z", sides: 30, bevel: 0.004 });
        k.cyl("plastic#15181a", 0.02, 0.055, 0, 0, 0.03, { axis: "z", sides: 20, bevel: 0.004 });
        const rim = Array.from({ length: 22 }, (_, i) => -0.6 + (i / 21) * 4.4).map((a) => [Math.cos(a) * 0.078, Math.sin(a) * 0.078, 0.055] as const);
        k.pipe("plastic#121416", rim, 0.012, { sides: 12, bend: 0.01 });
        for (const a of [0.2, 1.6, 3.2]) k.pipe("plastic#121416", [[0, 0, 0.052], [Math.cos(a) * 0.078, Math.sin(a) * 0.078, 0.055]], 0.009, { sides: 10 });
      });
      onWall(k, side, 2.74, wallAngle(2.74, 0.86), () => {
        k.cyl("steel#8d9193", 0.018, 0.016, 0, 0, 0.006, { axis: "z", sides: 20 });
        k.box("plastic#1d2022", 0.022, 0.1, 0.012, 0, -0.09, 0.014, { bevel: 0.004 });
        k.cyl("plastic#1d2022", 0.011, 0.04, 0, -0.085, 0.036, { axis: "z", sides: 16 });
      });
      onWall(k, side, 3.3, wallAngle(3.3, 0.85), () => {
        k.box("paint#6d7678", 0.2, 0.26, 0.012, 0, -0.13, 0, { bevel: 0.004 });
        k.box("rubber#15181a", 0.17, 0.018, 0.004, 0, 0.09, 0.008, { bevel: 0.001 });
        k.box("paint#e4e1d4", 0.15, 0.21, 0.01, 0.005, -0.1, 0.012, { rz: 0.03, bevel: 0.001 });
      });
    });
  }
}

function nose(k: Kit) {
  const width = (z: number, y: number) => Math.max(0.2, halfWidthAt(z, y + AIRCRAFT.floor) - 0.03);
  const outline = [1.52, 1.64, 1.76, 1.88, 1.965].map((z) => [width(z, 0.88), z] as const);
  k.extrude("fabric#1f2224", polygon([...outline.map(([x, z]) => [x, -z] as const), ...outline.reverse().map(([x, z]) => [-x, -z] as const)]), 0.03, { bevel: 0.006, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0.88, 0) });
  const front = Array.from({ length: 14 }, (_, i) => (i / 13) * 0.95).map((y) => [halfWidthAt(1.78, y + AIRCRAFT.floor) - 0.02, y] as const);
  k.extrude("rubber#1d1f20", polygon([...front, ...front.map(([x, y]) => [-x, y] as const).reverse()]), 0.02, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, 1.72) });
  for (const s of [-1, 1]) {
    const x1 = deckWidth(2.02, 0.6) + 0.03;
    k.box(DARK, x1 - 0.76, 0.56, 0.02, s * (0.76 + x1) / 2, 0.42, 1.985, { bevel: 0.004 });
    k.at(s * 0.95, 0.8, 1.996, 0, () => {
      k.lathe("plastic#202325", [[0.05, 0], [0.056, 0.006], [0.044, 0.014], [0.04, 0.004], [0, 0.004]], 0, 0, 0, { sides: 32 });
      k.cyl("plastic#202325", 0.05, 0.02, 0, 0, 0.008, { axis: "z", sides: 30 });
      for (let i = -2; i <= 2; i++) k.box("rubber#08090a", 0.07, 0.006, 0.004, 0, i * 0.014, 0.018, { bevel: 0.001 });
    });
    for (let i = 0; i < 3; i++) knob(k, s * (0.86 + i * 0.065), 0.63, 1.998, 0.014);
    for (let i = 0; i < 4; i++) screw(k, s * (0.8 + (i % 2) * (x1 - 0.86)), 0.46 + Math.floor(i / 2) * 0.48, 1.996);
    k.box("tread#8d9193", 0.42, 0.012, 0.28, s * DECK.seatX, 0.03, 1.98, { bevel: 0.002, rx: 0.12 });
  }
}

function knob(k: Kit, x: number, y: number, z: number, r: number) {
  k.cyl("plastic#1a1c1d", r, 0.018, x, y, z + 0.009, { axis: "z", sides: 20, bevel: 0.002 });
  k.box("plastic#d8d8d0", 0.002, r * 0.8, 0.001, x, y, z + 0.0182, { bevel: 0 });
}
const screw = (k: Kit, x: number, y: number, z: number) => k.cyl("steel#8b8f91", 0.005, 0.003, x, y, z + 0.001, { axis: "z", sides: 12 });

function consoles(k: Kit) {
  for (const s of [-1, 1]) {
    const inner = 0.92;
    const z = [2.02, 2.25, 2.5, 2.75, 3.0, 3.16];
    const top = polygon([...z.map((v) => [s * (deckWidth(v, 0.62) + 0.04), -v] as const), ...z.map((v) => [s * (inner + Math.max(0, 2.3 - v) * 0.1), -v] as const).reverse()]);
    k.extrude("paint#848a8c", top, 0.03, { bevel: 0.004, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0.615, 0) });
    k.box("paint#767d80", 0.02, 0.6, 1.14, s * (inner + 0.012), 0, 2.59, { bevel: 0.004 });
    k.box("paint#44494b", 0.012, 0.22, 0.34, s * (inner - 0.002), 0.3, 2.85, { bevel: 0.006 });
    k.at(s * 1.09, 0.63, 2.74, 0, () => {
      k.box("paint#4b5052", 0.2, 0.05, 0.24, 0, 0, 0, { bevel: 0.006 });
      for (const e of [-1, 1]) k.box("paint#5e6365", 0.094, 0.008, 0.2, e * 0.048, 0.048, 0, { bevel: 0.003 });
      for (const e of [-1, 1]) k.box("plastic#b3221c", 0.016, 0.022, 0.05, e * 0.014, 0.052, 0.05, { bevel: 0.004 });
      k.print(plateKey("OXYGEN MASK", 0.09, 0.016, "#4b5052", "#f2f0e6"), 0.09, 0.016, 0, 0.0572, -0.075, { rx: -Math.PI / 2 });
      k.cyl("gloss#0a0c0d", 0.018, 0.004, -0.06, 0.055, 0.075, { sides: 20 });
    });
    k.lathe("plastic#26292b", [[0.036, 0], [0.044, 0], [0.044, 0.03], [0.036, 0.03], [0.036, 0.001]], s * 1.04, 0.63, 2.47, { sides: 28 });
    if (s < 0) {
      k.lathe("paint#e7e3d8", [[0.026, 0], [0.036, 0.095], [0.0375, 0.097], [0.035, 0.0955], [0.0255, 0.012], [0, 0.012]], s * 1.04, 0.632, 2.47, { sides: 28 });
      k.cyl("gloss#2a1509", 0.033, 0.001, s * 1.04, 0.71, 2.47, { sides: 24, bevel: 0 });
    }
    k.box("rubber#222527", 0.14, 0.02, 0.17, s * 1.12, 0.63, 2.3, { bevel: 0.005 });
    k.pipe("steel", [[s * 1.09, 0.655, 2.24], [s * 1.12, 0.656, 2.36]], 0.004);
    k.at(s * (deckWidth(2.52, 0.78) - 0.025), 0.72, 2.52, (-s * Math.PI) / 2, () => {
      k.box("plastic#17191a", 0.055, 0.085, 0.032, 0, 0, 0, { bevel: 0.01 });
      for (let i = 0; i < 5; i++) k.box("rubber#050606", 0.034, 0.003, 0.002, 0, 0.05 + i * 0.006, 0.0165, { bevel: 0 });
      k.pipe("rubber#17191a", Array.from({ length: 80 }, (_, i) => [Math.sin(i * 1.25) * 0.007 + i * 0.001, -0.005 - Math.sin((i / 79) * Math.PI) * 0.06, 0.012 + Math.cos(i * 1.25) * 0.007] as const), 0.0022, { bend: 0.003, sides: 5 });
    });
    k.pipe("rubber#1b1d1e", [[s * (deckWidth(3.05, 1.1) - 0.0), 1.1, 3.05], [s * (deckWidth(3.05, 1.1) - 0.09), 1.12, 3.0], [s * (deckWidth(3, 1.2) - 0.16), 1.2, 2.92]], 0.006, { bend: 0.05 });
    k.at(s * (deckWidth(3, 1.2) - 0.16), 1.2, 2.92, 0, () => k.lathe("plastic#1b1d1e", [[0.02, -0.05], [0.024, -0.05], [0.02, 0], [0.008, 0.012], [0, 0.012]], 0, 0, 0, { sides: 20 }));
    k.pipe("steel#b9bcbd", [[s * (deckWidth(3.35, 1.45) + 0.02), 1.4, 3.35], [s * (deckWidth(3.35, 1.45) - 0.05), 1.42, 3.35], [s * (deckWidth(3.35, 1.45) - 0.05), 1.62, 3.33], [s * (deckWidth(3.3, 1.6) + 0.01), 1.65, 3.32]], 0.01, { bend: 0.03 });
  }
}

export function pilotSeat(k: Kit) {
  const random = mulberry32(3);
  const waves = Array.from({ length: 14 }, () => ({ a: random() * 6, b: random() * 6, f: 22 + random() * 60, g: 22 + random() * 60, h: 22 + random() * 60 }));
  const wool = (p: THREE.Vector3, depth: number) => {
    let n = 0;
    for (const w of waves) n += Math.sin(p.x * w.f + w.a) * Math.sin(p.y * w.g + w.b) * Math.sin(p.z * w.h + w.a + w.b);
    return Math.tanh(n * 0.7) * depth;
  };
  const fleece = (w: number, h: number, d: number, r: number, cells: readonly [number, number, number], bend: (p: THREE.Vector3) => void) =>
    cushion(w, h, d, r, cells, (p) => {
      bend(p);
      const n = wool(p, 0.006);
      p.addScaledVector(p.clone().normalize(), n);
    });
  for (const s of [-1, 1]) {
    k.box("steel#8d9193", 0.045, 0.03, 0.86, s * 0.17, 0, 0.02, { bevel: 0.004 });
    k.box("paint#7d8284", 0.05, 0.26, 0.34, s * 0.16, 0.03, 0, { bevel: 0.012 });
    k.box("paint#8b9092", 0.045, 0.08, 0.44, s * 0.235, 0.26, -0.02, { bevel: 0.014 });
    k.geo("leather#4a4f52", cushion(0.055, 0.05, 0.3, 0.02, [6, 6, 12], () => {}), new THREE.Matrix4().makeRotationX(s < 0 ? 0 : -1.25).setPosition(s * 0.27, 0.68 + (s < 0 ? 0 : 0.1), (s < 0 ? -0.02 : 0.09)));
    k.cyl("steel", 0.018, 0.03, s * 0.25, 0.68, 0.13, { axis: "x", sides: 20 });
  }
  k.box("paint#6c7173", 0.3, 0.2, 0.2, 0, 0.03, 0.02, { bevel: 0.01 });
  k.box("paint#8b9092", 0.44, 0.06, 0.44, 0, 0.3, -0.02, { bevel: 0.02 });
  k.geo("fabric#b9b8b0", fleece(0.47, 0.1, 0.47, 0.045, [44, 10, 44], (p) => {
    p.y += Math.max(0, Math.abs(p.x) - 0.12) * 0.22 - Math.max(0, -p.z - 0.12) * 0.25;
    if (p.z < -0.12) p.z += Math.exp(-((p.x / 0.07) ** 4)) * (-p.z - 0.12) * 0.75;
  }), new THREE.Matrix4().setPosition(0, 0.415, -0.03));
  k.with(new THREE.Matrix4().makeRotationX(0.16).setPosition(0, 0.42, 0.19), () => {
    k.geo("fabric#b9b8b0", fleece(0.45, 0.62, 0.09, 0.04, [40, 54, 10], (p) => {
      p.z -= Math.max(0, Math.abs(p.x) - 0.12) * 0.2;
      p.x *= 1 - Math.max(0, p.y - 0.12) * 0.35;
    }), new THREE.Matrix4().setPosition(0, 0.36, 0));
    const back = roundRect(0.46, 0.7, 0.09, 0, 0.36);
    k.extrude("paint#878c8e", back, 0.05, { bevel: 0.016, matrix: new THREE.Matrix4().setPosition(0, 0, 0.068) });
    k.extrude("fabric#6b6f6e", roundRect(0.34, 0.42, 0.04, 0, 0.42), 0.006, { bevel: 0.002, matrix: new THREE.Matrix4().setPosition(0, 0, 0.096) });
    k.geo("leather#5b4a3a", cushion(0.27, 0.17, 0.085, 0.035, [12, 10, 8], () => {}), new THREE.Matrix4().setPosition(0, 0.83, 0.03));
    for (const s of [-1, 1]) k.pipe("steel", [[s * 0.06, 0.68, 0.055], [s * 0.06, 0.78, 0.04]], 0.007);
    k.print(drawnKey("seat_warning", { w: 0.13, h: 0.09, pxPerM: 2200, draw: (c, w, h) => {
      c.fillStyle = "#f2efe6";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#b3221c";
      c.fillRect(w * 0.03, h * 0.04, w * 0.94, h * 0.92);
      for (const [i, l] of ["SEAT MUST BE LOCKED", "AND CHECKED BEFORE", "TAKE-OFF AND LANDING"].entries()) text(c, l, w / 2, h * (0.25 + i * 0.25), h * 0.13, { align: "center", max: w * 0.86 });
    } }), 0.13, 0.09, 0.1, 0.2, 0.0945);
    k.box("paint#44494b", 0.24, 0.13, 0.03, -0.04, 0.24, 0.1, { bevel: 0.008 });
    for (const s of [-1, 1]) {
      k.strap("fabric#3c4348", [[s * 0.075, 0.71, 0.06], [s * 0.08, 0.69, -0.056], [s * 0.1, 0.4, -0.06], [s * 0.11, 0.16, -0.066], [s * 0.09, 0.05, -0.12]], 0.045, [0, 0, -1]);
      k.strap("fabric#3c4348", [[s * 0.25, 0.04, 0.02], [s * 0.2, 0.05, -0.1], [s * 0.1, 0.05, -0.17]], 0.045, [0, 1, 0]);
    }
    k.cyl("steel", 0.032, 0.02, 0.09, 0.055, -0.17, { sides: 28 });
    k.cyl("paint#b3221c", 0.02, 0.006, 0.09, 0.074, -0.17, { sides: 24 });
  });
}

function breakers(k: Kit, w: number, h: number, seed: number) {
  const random = mulberry32(seed);
  const rows = Math.floor((h - 0.08) / 0.043);
  const cols = Math.floor((w - 0.05) / 0.03);
  const name = `breakers_${seed}`;
  const [px, py] = [(w - (cols - 1) * 0.03) / 2, 0.05];
  const words = ["AFDS", "ELEC", "HYD", "FUEL", "ENG 1", "ENG 2", "APU", "VHF 1", "VHF 2", "ADF", "NAV 1", "DME", "WXR", "LTS", "HEAT", "PITOT", "CAB", "AIR", "BUS 1", "BUS 2", "IRS", "XPDR", "ACARS", "FLAP"];
  const labels = Array.from({ length: rows * cols }, () => words[Math.floor(random() * words.length)]!);
  k.box("paint#5d6264", w, h, 0.03, 0, 0, -0.016, { bevel: 0.004 });
  k.print(drawnKey(name, { w, h, pxPerM: 1500, draw: (c, pw, ph) => {
    c.fillStyle = "#5d6264";
    c.fillRect(0, 0, pw, ph);
    const m = pw / w;
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < cols; i++) text(c, labels[r * cols + i]!, (px + i * 0.03) * m, ph - (py + r * 0.043 - 0.0165) * m, 0.0072 * m, { align: "center", weight: 500, colour: "#e6e7e2", max: 0.026 * m });
    c.strokeStyle = "#dfe0da";
    c.lineWidth = 0.001 * m;
    for (let r = 3; r < rows; r += 4) c.strokeRect(0.012 * m, ph - (py + r * 0.043 + 0.021) * m, pw - 0.024 * m, 0.0001);
  } }), w - 0.004, h - 0.004, 0, h / 2, 0.0002);
  for (let r = 0; r < rows; r++)
    for (let i = 0; i < cols; i++) {
      if (random() < 0.05) continue;
      const [x, y] = [-w / 2 + px + i * 0.03, py + r * 0.043];
      k.cyl("steel#8c9092", 0.0068, 0.004, x, y, 0.002, { axis: "z", sides: 10, bevel: 0 });
      k.cyl("plastic#111213", 0.005, 0.011, x, y, 0.0075, { axis: "z", sides: 10, bevel: 0.0012 });
      k.cyl("plastic#e4e4dc", 0.0034, 0.0006, x, y, 0.0132, { axis: "z", sides: 8, bevel: 0 });
    }
}

function rear(k: Kit) {
  const z = DECK.wall;
  for (const s of [-1, 1]) {
    k.at(s * 0.93, 0.62, z - 0.05, Math.PI, () => breakers(k, 0.62, 0.98, s < 0 ? 18 : 6));
    k.box("paint#6a6f70", 0.66, 0.6, 0.34, s * 0.95, 0, z - 0.2, { bevel: 0.01 });
    k.box("paint#4a4f51", 0.5, 0.42, 0.012, s * 0.93, 0.09, z - 0.374, { bevel: 0.006 });
    k.box("steel", 0.06, 0.02, 0.02, s * 0.93, 0.46, z - 0.386, { bevel: 0.004 });
  }
  k.at(0.56, 0.14, z - 0.23, -Math.PI / 2, () => {
    k.lathe("gloss#a81f1a", [[0, 0], [0.045, 0], [0.052, 0.012], [0.052, 0.24], [0.03, 0.285], [0.016, 0.295], [0.016, 0.31], [0, 0.31]], 0, 0, 0.055, { sides: 32 });
    k.box("plastic#1a1c1d", 0.03, 0.03, 0.1, 0, 0.305, 0.07, { bevel: 0.006 });
    k.pipe("rubber#141617", [[0.02, 0.32, 0.055], [0.075, 0.27, 0.055], [0.07, 0.1, 0.06]], 0.008, { bend: 0.03 });
    for (const y of [0.05, 0.2]) k.box("steel", 0.115, 0.018, 0.115, 0, y, 0.053, { bevel: 0.002 });
    k.box("paint#e9e6da", 0.06, 0.09, 0.002, 0, 0.09, 0.108, { bevel: 0 });
  });
}

const CHECKLIST = ["BEFORE TAKEOFF", "Flight controls|Checked", "Flaps|Set, green", "Stabiliser trim|Units", "Cabin|Secure", "AFTER TAKEOFF", "Engine bleeds|On", "Packs|Auto", "Landing gear|Up, off", "Flaps|Up, no lights", "DESCENT", "Pressurisation|Landing alt", "Recall|Checked", "Autobrake|Set", "Approach briefing|Done", "LANDING", "Cabin|Secure", "Speedbrake|Armed", "Landing gear|Down", "Flaps|Set, green"];

const checklist = () =>
  drawnKey("checklist", { w: 0.084, h: 0.19, pxPerM: 5200, draw: (c, w, h) => {
    c.fillStyle = "#101112";
    c.fillRect(0, 0, w, h);
    for (const [i, l] of CHECKLIST.entries()) {
      const y = h * (0.05 + i * 0.0475);
      const [a, b] = l.split("|");
      if (b) {
        text(c, a!, w * 0.06, y, h * 0.026, { weight: 400, colour: "#dfe0da" });
        text(c, b, w * 0.94, y, h * 0.026, { weight: 400, colour: "#dfe0da", align: "right" });
      } else text(c, a!, w / 2, y, h * 0.032, { align: "center" });
    }
  } });

function clutter(k: Kit) {
  const sheet = drawnKey("flight_plan", { w: 0.148, h: 0.21, pxPerM: 2600, draw: (c, w, h) => {
    c.fillStyle = "#efeee6";
    c.fillRect(0, 0, w, h);
    const random = mulberry32(4);
    text(c, "NW 218   HXV - KSV", w * 0.06, h * 0.05, h * 0.03, { colour: "#15181a", font: "Consolas, monospace" });
    for (let i = 0; i < 26; i++) text(c, Array.from({ length: 5 }, () => String(Math.floor(random() * 9000) + 1000)).join("  "), w * 0.06, h * (0.12 + i * 0.032), h * 0.021, { colour: "#24282b", weight: 400, font: "Consolas, monospace", max: w * 0.88 });
  } });
  k.print(sheet, 0.148, 0.21, 0.02, 0.4155, 2.98, { rx: -Math.PI / 2, rz: 0.22 });
  k.print(sheet, 0.148, 0.21, 1.12, 0.6525, 2.31, { rx: -Math.PI / 2, rz: -0.1 });
  for (const [x, y, z, ry] of [[-1.13, 0.65, 2.99, 0.4], [1.05, 0.65, 2.98, -0.7]] as const) k.at(x, y, z, ry, () => headset(k));
  for (const x of [-0.4975, 0.4495]) k.print(checklist(), 0.084, 0.19, x, 0.814, 2.3215);
  k.geo("leather#17191b", cushion(0.18, 0.34, 0.42, 0.03, [8, 10, 12], (p) => {
    p.x *= 1 + 0.12 * Math.sin((p.y + 0.17) * 9);
  }), new THREE.Matrix4().setPosition(-1.0, 0.175, 2.98));
  k.pipe("leather#17191b", [[-1.0, 0.34, 2.9], [-1.0, 0.42, 2.93], [-1.0, 0.42, 3.03], [-1.0, 0.34, 3.06]], 0.011, { bend: 0.03 });
}

export function headset(k: Kit) {
  for (const s of [-1, 1]) {
    k.geo("leather#1a1c1e", cushion(0.05, 0.085, 0.07, 0.024, [8, 8, 8], () => {}), new THREE.Matrix4().setPosition(s * 0.075, 0.043, 0));
    k.geo("plastic#6f7577", cushion(0.03, 0.075, 0.06, 0.014, [6, 8, 8], () => {}), new THREE.Matrix4().setPosition(s * 0.105, 0.043, 0));
  }
  k.pipe("leather#1a1c1e", Array.from({ length: 13 }, (_, i) => [Math.cos((i / 12) * Math.PI) * 0.095, 0.06 + Math.sin((i / 12) * Math.PI) * 0.03, -Math.sin((i / 12) * Math.PI) * 0.12] as const), 0.009, { bend: 0.02 });
  k.pipe("steel", [[-0.11, 0.04, 0.02], [-0.1, 0.03, 0.1], [-0.02, 0.025, 0.12]], 0.0025, { bend: 0.03, sides: 6 });
  k.geo("rubber#101112", new THREE.SphereGeometry(0.013, 14, 10), new THREE.Matrix4().setPosition(-0.015, 0.026, 0.12));
}

export function flightDeck(k: Kit) {
  shell(k);
  linings(k);
  nose(k);
  consoles(k);
  rear(k);
  clutter(k);
  for (const s of [-1, 1]) k.at(s * DECK.seatX, 0, DECK.hip[1], 0, () => pilotSeat(k));
}

export async function instruments(lamps: number) {
  const model = await loadRealModel(worldUrl("models/flightdeck.glb"), "flightdeck");
  const materials: Record<string, THREE.MeshStandardMaterial> = {
    panel: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, name: "panel" }),
    letters: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, name: "letters", emissive: "#ffe2b8", emissiveIntensity: lamps }),
    glass: new THREE.MeshStandardMaterial({ color: "#0c0d0e", roughness: 0.38, name: "glass" }),
  };
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const name = (o.material as THREE.Material).name;
    o.material = materials[name] ?? materials.panel!;
    o.castShadow = o.receiveShadow = true;
  });
  model.name = "Instruments";
  return model;
}
