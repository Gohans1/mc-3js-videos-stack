import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { Kit, polygon, roundRect, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { type Draw, text } from "../signs";

/** Economy triple in metres: 0.43 between arms, 0.79 pitch, facing -z. z = 0 is where cushion and back meet, x = 0 the middle seat. */
export const SEAT_ROW = { seat: 0.43, arm: 0.05, pitch: 0.79, width: 1.49, tilt: 0.2 } as const;
export const SCREEN = { w: 0.225, h: 0.13, y: 0.925 } as const;

const LEATHER = "leather#3b475a";
const SHELL = "plastic#c3c5c4";

/** An upholstered block: rounded box whose points `shape` may push about; UVs in metres. */
export function cushion(w: number, h: number, d: number, r: number, cells: readonly [number, number, number], shape: (p: THREE.Vector3) => void) {
  const g = new THREE.BoxGeometry(2, 2, 2, ...cells);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const half = new THREE.Vector3(w / 2, h / 2, d / 2);
  const v = new THREE.Vector3();
  const inner = new THREE.Vector3();
  // Cells crowd towards the rounded edge.
  const ease = (t: number, s: number, n: number) => {
    const [a, flat] = [Math.abs(t), Math.max(0.5, 1 - 8 / n)];
    return Math.sign(t) * s * (a < flat ? (a / flat) * (1 - r / s) : 1 - r / s + ((a - flat) / (1 - flat)) * (r / s));
  };
  for (let i = 0; i < p.count; i++) {
    const face = Math.abs(p.getX(i)) === 1 ? 0 : Math.abs(p.getY(i)) === 1 ? 1 : 2;
    v.set(ease(p.getX(i), half.x, cells[0]), ease(p.getY(i), half.y, cells[1]), ease(p.getZ(i), half.z, cells[2]));
    inner.copy(v).clamp(half.clone().subScalar(r).negate(), half.clone().subScalar(r));
    const out = v.clone().sub(inner);
    if (out.lengthSq() > 1e-12) v.copy(inner).add(out.normalize().multiplyScalar(r));
    uv.setXY(i, face === 0 ? v.z : v.x, face === 1 ? v.z : v.y);
    shape(v);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // Faces of the box share no vertices; weld by position for smooth normals across them.
  g.deleteAttribute("normal");
  const at = new Map<string, number>();
  const normals = Array.from({ length: p.count }, () => new THREE.Vector3());
  const id = Array.from({ length: p.count }, (_, i) => {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((c) => Math.round(c * 1e5)).join();
    if (!at.has(key)) at.set(key, i);
    return at.get(key)!;
  });
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const index = g.index!;
  for (let i = 0; i < index.count; i += 3) {
    const [x, y, z] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    a.fromBufferAttribute(p, x);
    b.fromBufferAttribute(p, y).sub(a);
    c.fromBufferAttribute(p, z).sub(a);
    b.cross(c);
    for (const n of [x, y, z]) normals[id[n]!]!.add(b);
  }
  g.setAttribute("normal", new THREE.Float32BufferAttribute(id.flatMap((i) => normals[i]!.clone().normalize().toArray()), 3));
  return g;
}

const groove = (d: number, w: number) => Math.exp(-((d / w) ** 2));
const smooth = THREE.MathUtils.smoothstep;

/** Creases that sitting leaves in leather: a few shallow, wandering folds. */
const creases = (v: THREE.Vector3, seed: number, deep = 0.0022) => {
  const [a, b] = [v.x * 17 + seed * 1.7, v.y * 13 + v.z * 15 + seed * 2.9];
  return deep * (1 - 2 * Math.abs(Math.sin(a + 1.6 * Math.sin(b * 0.8)) * Math.sin(b + 1.3 * Math.sin(a * 0.7))));
};

/** Jacquard of the seat inserts: staggered bars in two blues with a thread of gold, drawn on the 0.29 x 0.47 it covers. */
const weave = () =>
  drawnKey("seat_weave", { w: 0.29, h: 0.47, roughness: 0.92, pxPerM: 1800, draw: (c, w, h) => {
    c.fillStyle = "#4a5a72";
    c.fillRect(0, 0, w, h);
    const [px, py] = [w / 24, h / 78];
    for (let j = 0; j < 78; j++)
      for (let i = 0; i < 24; i++) {
        const k = (i + j * 2) % 6;
        c.fillStyle = k < 2 ? "#6b7d97" : k === 3 ? "#37455a" : (i * 7 + j * 3) % 29 === 0 ? "#b9923d" : "#506079";
        c.fillRect(i * px, j * py, px * 0.92, py * 0.78);
      }
    c.fillStyle = "rgba(12,16,24,0.16)";
    for (let y = 0; y < h; y += 2) c.fillRect(0, y, w, 1);
  } });

/** A cushion block covered with the woven cloth on its front (z < 0) or, with `up`, on its top. */
function insert(k: Kit, w: number, h: number, matrix: THREE.Matrix4, up: boolean, shape: (p: THREE.Vector3) => void) {
  const g = up ? cushion(w, 0.05, h, 0.018, [8, 2, 10], shape) : cushion(w, h, 0.05, 0.018, [8, 13, 2], shape);
  const [p, uv] = [g.getAttribute("position"), g.getAttribute("uv")];
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, (up ? -p.getZ(i) : p.getY(i)) / h + 0.5);
  k.geo(weave(), g, matrix, true);
}

const card = () =>
  drawnKey("safety_card", { w: 0.2, h: 0.13, pxPerM: 1800, draw: (c, w, h) => {
    c.fillStyle = "#eef0ee";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#16304f";
    c.fillRect(0, 0, w, h * 0.3);
    text(c, "Safety on board", w * 0.05, h * 0.17, h * 0.17);
    text(c, "737-800", w * 0.05, h * 0.42, h * 0.12, { colour: "#b3221c" });
    text(c, "Please leave this card on the aircraft", w * 0.05, h * 0.55, h * 0.07, { colour: "#33404c", weight: 400 });
    c.strokeStyle = "#8a96a0";
    for (let i = 0; i < 4; i++) c.strokeRect(w * (0.05 + i * 0.235), h * 0.66, w * 0.2, h * 0.3);
  } });

const COVERS = [
  ["Aloft", "The islands issue", "#2f6b78", "#e6c56a"],
  ["Aloft", "48 hours in Kestrel Bay", "#a84a32", "#f0dcc0"],
] as const;
const magazine = (i: number) =>
  drawnKey(`magazine_${i}`, { w: 0.2, h: 0.13, roughness: 0.28, pxPerM: 1800, draw: (c, w, h) => {
    const [name, line, back, sun] = COVERS[i]!;
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, sun);
    g.addColorStop(1, back);
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = "rgba(20,34,44,0.55)";
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= 20; x++) c.lineTo((w * x) / 20, h * (0.8 - 0.16 * Math.sin(x * 0.7 + i) - 0.05 * Math.sin(x * 2.3)));
    c.lineTo(w, h);
    c.fill();
    text(c, name, w * 0.05, h * 0.2, h * 0.28);
    text(c, line, w * 0.05, h * 0.42, h * 0.09, { weight: 500 });
  } });

const SCREENS: Record<string, { lit: number; draw: Draw }> = {
  menu: { lit: 0.55, draw(c, w, h) {
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#0d2340");
    g.addColorStop(1, "#1c5273");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    text(c, "Welcome on board", w * 0.06, h * 0.18, h * 0.1);
    for (const [i, [label, colour]] of ([["Films", "#8f4a40"], ["Music", "#4b7a63"], ["Map", "#a9822f"], ["Games", "#5d547f"]] as const).entries()) {
      c.fillStyle = colour;
      c.beginPath();
      c.roundRect(w * (0.06 + i * 0.225), h * 0.36, w * 0.2, h * 0.36, h * 0.04);
      c.fill();
      text(c, label, w * (0.16 + i * 0.225), h * 0.64, h * 0.075, { align: "center" });
    }
    text(c, "HXV  ->  KSV     3 h 42 min", w * 0.06, h * 0.88, h * 0.08, { weight: 400 });
  } },
  map: { lit: 0.5, draw(c, w, h) {
    c.fillStyle = "#173f5e";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#6f8a55";
    for (const [x, y, r] of [[0.08, 0.7, 0.34], [0.92, 0.3, 0.32]] as const) {
      c.beginPath();
      for (let a = 0; a < 6.28; a += 0.1) c.lineTo(w * x + Math.cos(a) * h * r * (1 + 0.2 * Math.sin(a * 5)), h * y + Math.sin(a) * h * r * (1 + 0.15 * Math.sin(a * 3)));
      c.fill();
    }
    c.strokeStyle = "#f4f1e4";
    c.setLineDash([4, 3]);
    c.beginPath();
    c.moveTo(w * 0.14, h * 0.66);
    c.quadraticCurveTo(w * 0.5, h * 0.1, w * 0.86, h * 0.36);
    c.stroke();
    c.setLineDash([]);
    text(c, "3 h 08 min to Kestrel Bay", w * 0.05, h * 0.92, h * 0.08, { weight: 400 });
  } },
};

/** What sets one seat apart from the next. */
interface SeatState {
  screen: "menu" | "map" | "off" | "none";
  belt: number;
  tray: boolean;
  /** Extra lean of the back in radians. */
  lean: number;
  /** Headrest pulled up by this much, its side wings folded in, 0 to 1. */
  raise: number;
  wings: number;
  /** Turn and slip of the headrest cloth. */
  askew: number;
  slip: number;
  reading: "none" | "card" | "magazine" | "both";
  cover: number;
  left?: "pillow" | "blanket" | "bottle";
  seed: number;
}

/** A tidy seat, the state of the one a film works on. */
const TIDY: SeatState = { screen: "none", belt: 1, tray: false, lean: 0, raise: 0, wings: 0.3, askew: 0.01, slip: 0, reading: "both", cover: 0, seed: 1 };

function seatState(random: () => number): SeatState {
  const roll = random();
  return {
    screen: roll < 0.42 ? "menu" : roll < 0.62 ? "map" : "off",
    belt: Math.floor(random() * 3),
    tray: random() < 0.07,
    lean: random() < 0.22 ? 0.05 + random() * 0.07 : (random() - 0.5) * 0.012,
    raise: random() < 0.3 ? random() * 0.05 : 0,
    wings: random() < 0.3 ? 0.6 + random() * 0.4 : random() * 0.25,
    askew: (random() - 0.5) * (random() < 0.25 ? 0.22 : 0.06),
    slip: (random() - 0.5) * 0.03,
    reading: (["both", "both", "card", "magazine", "both", "none"] as const)[Math.floor(random() * 6)]!,
    cover: Math.floor(random() * 2),
    left: ([undefined, undefined, undefined, undefined, undefined, undefined, "pillow", "blanket", "bottle"] as const)[Math.floor(random() * 9)],
    seed: random() * 60,
  };
}

/** Three seats as passengers left them, different for every `seed`; `bare` is the one kept tidy and without its screen. */
export function triple(k: Kit, seed: number, bare?: number) {
  const random = mulberry32(seed * 131 + 7);
  const step = SEAT_ROW.seat + SEAT_ROW.arm;
  for (const i of [0, 1, 2]) {
    const state = seatState(random);
    k.at((i - 1) * step, 0, 0, 0, () => seat(k, i === bare ? TIDY : state));
  }
  const up = random();
  for (const i of [0, 1, 2, 3]) k.at((i - 1.5) * step, 0, 0, 0, () => armrest(k, i === 0 || i === 3 ? (i ? 1 : -1) : 0, bare === undefined && up < 0.16 && i === 1 + Math.round(up / 0.16)));
  frame(k);
}

function seat(k: Kit, o: SeatState) {
  const w = SEAT_ROW.seat + 0.02;
  const base = new THREE.Matrix4().makeRotationX(0.05).setPosition(0, 0.4, -0.225);
  k.geo(LEATHER, cushion(w, 0.12, 0.47, 0.045, [20, 8, 18], (v) => {
    if (v.y > 0) {
      v.y += 0.014 * smooth(Math.abs(v.x), 0.1, 0.19) - 0.012 * groove(v.z - 0.1, 0.16) * (1 - smooth(Math.abs(v.x), 0.12, 0.2));
      v.y -= 0.006 * groove(Math.abs(v.x) - 0.15 + v.z * 0.05, 0.006);
      v.y += creases(v, o.seed);
    }
    if (v.z < -0.1) v.y -= 0.03 * smooth(-v.z, 0.1, 0.235);
  }), base);
  insert(k, 0.285, 0.33, base.clone().multiply(new THREE.Matrix4().setPosition(0, 0.0395, 0.035)), true, (v) => {
    if (v.y < 0) return;
    v.y -= 0.011 * groove(v.z - 0.06, 0.15) + 0.004 * (groove(v.z + 0.055, 0.005) + groove(v.z - 0.065, 0.005));
    v.y += creases(v, o.seed + 9, 0.0012);
  });
  k.with(new THREE.Matrix4().makeRotationX(SEAT_ROW.tilt + o.lean).setPosition(0, 0.43, 0), () => {
    k.geo(LEATHER, cushion(w, 0.62, 0.085, 0.036, [20, 24, 6], (v) => {
      if (v.z < 0) {
        v.z -= 0.026 * smooth(Math.abs(v.x), 0.12, 0.2) + 0.014 * groove(v.y + 0.14, 0.13);
        v.z += 0.007 * groove(Math.abs(v.x) - 0.152, 0.006) - creases(v, o.seed + 3);
      }
      v.x *= 1 - 0.07 * smooth(v.y, 0.1, 0.31);
    }), new THREE.Matrix4().setPosition(0, 0.31, 0));
    insert(k, 0.282, 0.47, new THREE.Matrix4().setPosition(0, 0.3, -0.0275), false, (v) => {
      if (v.z > 0) return;
      v.z -= 0.014 * groove(v.y + 0.13, 0.13);
      v.z += 0.005 * (groove(v.y - 0.12, 0.005) + groove(v.y - 0.03, 0.005) + groove(v.y + 0.06, 0.005)) - creases(v, o.seed + 5, 0.0012);
    });
    // Headrest with folding wings, on two bars when pulled up.
    k.at(0, o.raise, 0, 0, () => {
      k.geo(LEATHER, cushion(w * 0.93, 0.2, 0.1, 0.045, [24, 16, 8], (v) => {
        v.z -= (0.022 + 0.045 * o.wings) * smooth(Math.abs(v.x), 0.1, 0.2);
        if (v.z < 0) v.z += 0.006 * groove(Math.abs(v.x) - 0.115, 0.006) - creases(v, o.seed + 7, 0.0028);
        v.y += 0.008 * (1 - (v.x / 0.2) ** 2) * (v.y > 0 ? 1 : 0);
      }), new THREE.Matrix4().setPosition(0, 0.685, -0.01));
      cloth(k, o);
      if (o.raise > 0.012) for (const s of [-1, 1]) k.box("steel", 0.022, o.raise + 0.02, 0.008, s * 0.09, 0.585 - o.raise, 0.012, { bevel: 0.002 });
    });
    back(k, o, w);
  });
  belt(k, o.belt);
  if (o.left === "pillow") k.geo("fabric#c9cdd2", cushion(0.33, 0.24, 0.1, 0.045, [14, 12, 5], (v) => {
    v.multiplyScalar(1 - 0.12 * smooth(Math.hypot(v.x / 0.165, v.y / 0.12), 0.8, 1.4));
    v.z += creases(v, o.seed, 0.004);
  }), new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.42, 0.1, 0.12)).setPosition(0.02, 0.585, -0.11));
  if (o.left === "blanket") k.geo("fabric#54627a", cushion(0.27, 0.07, 0.22, 0.022, [12, 4, 12], (v) => {
    v.y += creases(v, o.seed, 0.006) + 0.008 * Math.sin(v.x * 9 + 1);
  }), new THREE.Matrix4().makeRotationY(0.3).setPosition(0.02, 0.505, -0.2));
}

/** The airline's gold cloth over the headrest: it hangs a little crooked and curls at its foot. */
function cloth(k: Kit, o: SeatState) {
  const drop = 0.03 * Math.sin(o.seed);
  const hang: V3[] = [[0, 0.605 - drop, -0.078], [0, 0.63 - drop, -0.073], [0, 0.68, -0.0705], [0, 0.735, -0.0695], [0, 0.773, -0.058], [0, 0.7985, -0.036], [0, 0.8025, -0.008], [0, 0.7945, 0.021], [0, 0.771, 0.046], [0, 0.735 + drop, 0.049]];
  k.with(new THREE.Matrix4().makeTranslation(o.slip, 0.7, 0).multiply(new THREE.Matrix4().makeRotationZ(o.askew)).multiply(new THREE.Matrix4().makeTranslation(0, -0.7, 0)), () => {
    k.strap("fabric#c79435", hang, 0.2, [0, 0, -1], 0.0016);
    for (const x of [-0.013, 0.013]) k.box("fabric#22344c", 0.011, 0.045, 0.001, x, 0.635 - drop * 0.5, -0.0752, { rz: -0.25, bevel: 0 });
  });
}

/** Everything the passenger behind looks at: shell, table, screen, pocket and what is in it. */
function back(k: Kit, o: SeatState, w: number) {
  k.geo(SHELL, cushion(w * 0.95, 0.64, 0.045, 0.022, [16, 16, 6], (v) => {
    v.x *= 1 - 0.1 * smooth(v.y, 0.16, 0.32) ** 1.5;
    if (v.z > 0) v.z -= 0.02 * smooth(Math.abs(v.x), 0.13, 0.22) + 0.012 * smooth(v.y, 0.2, 0.32);
  }), new THREE.Matrix4().setPosition(0, 0.35, 0.044));
  if (o.tray)
    k.with(new THREE.Matrix4().makeRotationX(-SEAT_ROW.tilt - o.lean).setPosition(0, 0.25, 0.06), () => {
      k.box("plastic#c6c8c8", 0.4, 0.018, 0.25, 0, 0, 0.17, { bevel: 0.007 });
      for (const s of [-1, 1]) k.box("plastic#8f9395", 0.016, 0.022, 0.2, s * 0.206, -0.004, 0.08, { bevel: 0.005 });
      if (o.seed % 2 < 1) {
        k.lathe("gloss#e9ecec", [[0, 0.001], [0.026, 0.001], [0.036, 0.075], [0.035, 0.075], [0.025, 0.004]], 0.12, 0.018, 0.13, { sides: 24 });
        k.box("paint#ecebe4", 0.12, 0.004, 0.12, -0.05, 0.018, 0.17, { ry: 0.4, bevel: 0.001 });
      }
    });
  else k.box("plastic#cbcccb", 0.385, 0.235, 0.018, 0, 0.27, 0.0655, { bevel: 0.008 });
  // Latch of the table in its cup, coat hook.
  k.box("plastic#8d9193", 0.056, 0.042, 0.012, 0, 0.506, 0.0625, { bevel: 0.005 });
  k.box("plastic#dfe0dd", 0.018, 0.052, 0.012, 0, 0.482, 0.0775, { bevel: 0.005 });
  k.box("plastic#8d9193", 0.022, 0.03, 0.02, 0.168, 0.55, 0.05, { bevel: 0.006 });
  if (o.screen !== "none") {
    const y = SCREEN.y - 0.43 + 0.102;
    k.box("plastic#9da1a2", 0.284, 0.182, 0.01, 0, y - 0.091, 0.0585, { bevel: 0.005 });
    k.box("gloss#121416", 0.262, 0.162, 0.009, 0, y - 0.081, 0.0665, { bevel: 0.004 });
    if (o.screen !== "off") {
      const { lit, draw } = SCREENS[o.screen]!;
      k.print(drawnKey(`seat_${o.screen}`, { w: SCREEN.w, h: SCREEN.h, lit, pxPerM: 2200, draw }), SCREEN.w, SCREEN.h, 0, y, 0.0762);
    }
  }
  // Pocket, pulled open by what is in it.
  const full = o.reading === "both" ? 1 : o.reading === "none" ? 0.15 : 0.55;
  k.geo("leather#2c3442", cushion(0.4, 0.2, 0.03, 0.013, [14, 12, 4], (v) => {
    if (v.z > 0) v.z += (0.008 + 0.016 * full) * smooth(v.y, -0.1, 0.09) * (1 - (v.x / 0.2) ** 2) + creases(v, o.seed + 11);
  }), new THREE.Matrix4().setPosition(0, 0.12, 0.06));
  const lip = 0.079 + 0.014 * full;
  k.pipe("rubber#17191c", [[-0.19, 0.222, 0.068], [0, 0.217, lip + 0.007], [0.19, 0.222, 0.068]], 0.005, { bend: 0.1, sides: 6 });
  if (o.reading === "card" || o.reading === "both") k.print(card(), 0.2, 0.13, -0.045, 0.25, 0.0795, { rx: -0.06, rz: 0.03 + o.askew });
  if (o.reading === "magazine" || o.reading === "both") k.print(magazine(o.cover), 0.2, 0.13, 0.035, 0.225, 0.0835, { rx: -0.08, rz: -0.05 - o.askew * 1.4 });
  if (o.left === "bottle") {
    k.cyl("glass#dbe9ee", 0.031, 0.17, 0.135, 0.12, 0.098, { sides: 24, bevel: 0.01 });
    k.cyl("plastic#2b6fb0", 0.0145, 0.016, 0.135, 0.295, 0.098, { sides: 20 });
    k.cyl("gloss#d9e3ea", 0.0316, 0.05, 0.135, 0.19, 0.098, { sides: 24, bevel: 0 });
  }
}

/** Lap belt as passengers leave it: crossed on the cushion, hanging over the edge, or fastened. */
function belt(k: Kit, way: number) {
  const web = "fabric#98a0a6";
  const y = 0.476;
  const left: V3[] = way === 1 ? [[-0.2, 0.44, -0.03], [-0.16, y + 0.012, -0.1], [-0.03, y - 0.002, -0.2], [0.05, y - 0.003, -0.26]] : [[-0.2, 0.44, -0.03], [-0.15, y + 0.014, -0.1], [-0.07, y, -0.15], [0.0, y - 0.004, -0.17]];
  const right: V3[] = way === 2 ? [[0.2, 0.44, -0.03], [0.17, y + 0.012, -0.12], [0.16, y + 0.008, -0.26], [0.13, y - 0.012, -0.38]] : [[0.2, 0.44, -0.03], [0.15, y + 0.014, -0.1], [0.08, y, -0.15], [0.02, y - 0.003, -0.172 - (way === 1 ? -0.05 : 0)]];
  k.strap(web, left, 0.046, [0, 1, 0], 0.002);
  k.strap(web, right, 0.046, [0, 1, 0], 0.002);
  const [bx, bz] = way === 1 ? [0.07, -0.28] : [0.01, -0.172];
  k.at(bx, 0, bz, way === 1 ? -0.65 : 0.1, () => {
    k.box("steel#d5d8d9", 0.062, 0.016, 0.05, 0, y - 0.002, 0, { bevel: 0.004 });
    k.box("steel#bfc3c5", 0.036, 0.006, 0.042, 0.004, y + 0.013, 0, { bevel: 0.002, rz: 0.06 });
  });
}

function armrest(k: Kit, end: number, up = false) {
  const pad = polygon([[-0.41, 0.618], [-0.405, 0.638], [-0.38, 0.648], [0, 0.655], [0.05, 0.645], [0.05, 0.618]]);
  const arm = polygon([[-0.4, 0.622], [-0.4, 0.602], [-0.37, 0.59], [-0.05, 0.578], [0.03, 0.56], [0.08, 0.585], [0.07, 0.64], [0.02, 0.645]]);
  const side = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
  // Folded up it stands beside the back, turned about its hinge.
  const hinge = new THREE.Matrix4().makeTranslation(0, 0.605, 0.045);
  k.with(up ? hinge.clone().multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2 + SEAT_ROW.tilt)).multiply(hinge.clone().invert()) : new THREE.Matrix4(), () => {
    k.extrude("plastic#24282c", pad, 0.048, { bevel: 0.007, matrix: side });
    k.extrude(SHELL, arm, 0.038, { bevel: 0.006, matrix: side });
    k.cyl("steel", 0.009, 0.004, 0.02, 0.604, -0.34, { axis: "x", sides: 16 });
  });
  k.cyl("plastic#8d9193", 0.026, 0.044, 0, 0.605, 0.045, { axis: "x", sides: 22 });
  if (!end) return;
  // Outer shroud from the arm's root down round the cushion.
  const s = new THREE.Shape();
  s.moveTo(0.1, 0.6);
  s.quadraticCurveTo(0.12, 0.36, -0.03, 0.315);
  s.lineTo(-0.42, 0.33);
  s.quadraticCurveTo(-0.455, 0.345, -0.44, 0.4);
  s.lineTo(-0.12, 0.41);
  s.quadraticCurveTo(-0.02, 0.42, 0, 0.6);
  s.closePath();
  k.extrude(SHELL, s, 0.03, { bevel: 0.008, matrix: side.clone().setPosition(end * 0.006, 0, 0) });
}

function frame(k: Kit) {
  const l = SEAT_ROW.width - 0.06;
  for (const [y, z] of [[0.3, -0.07], [0.3, -0.36]] as const) k.cyl("steel#9a9ea0", 0.021, l, 0, y, z, { axis: "x", sides: 18 });
  k.box("paint#4d5356", l, 0.012, 0.38, 0, 0.325, -0.22, { bevel: 0.003 });
  for (const s of [-1, 1]) {
    const x = s * 0.44;
    k.pipe("steel#a5a9ab", [[x, 0.012, 0.13], [x, 0.03, 0.1], [x, 0.3, -0.07]], 0.013, { bend: 0.02, sides: 12 });
    k.pipe("steel#a5a9ab", [[x, 0.3, -0.36], [x, 0.03, -0.3], [x, 0.018, -0.24]], 0.013, { bend: 0.02, sides: 12 });
    k.pipe("steel#a5a9ab", [[x, 0.03, 0.09], [x, 0.29, -0.34]], 0.009, { sides: 10 });
    k.box("steel#8b8f91", 0.028, 0.014, 0.46, x, 0.003, -0.08, { bevel: 0.003 });
  }
  // Baggage bar, power box, life vests under the cushions.
  k.pipe("steel#a5a9ab", [[-l / 2, 0.29, -0.36], [-l / 2, 0.13, -0.43], [l / 2, 0.13, -0.43], [l / 2, 0.29, -0.36]], 0.009, { bend: 0.06, sides: 10 });
  k.box("paint#2f3336", 0.26, 0.07, 0.2, 0.2, 0.22, -0.2, { bevel: 0.008 });
  for (const i of [-1, 0, 1]) k.geo("fabric#4a5157", cushion(0.3, 0.06, 0.24, 0.02, [4, 2, 4], () => {}), new THREE.Matrix4().setPosition(i * 0.48, 0.285, -0.24));
}

/** Where the screen of a seat sits, in the triple's frame: position of its face and lean about x. */
export const screenPose = (seat: 0 | 1 | 2) => {
  const [up, back] = [0.597, 0.068];
  const [c, s] = [Math.cos(SEAT_ROW.tilt), Math.sin(SEAT_ROW.tilt)];
  return { x: (seat - 1) * (SEAT_ROW.seat + SEAT_ROW.arm), y: 0.43 + up * c - back * s, z: up * s + back * c, rx: SEAT_ROW.tilt };
};

/** What the screen hides: a tray in the shell with its loom, in the frame of `screenPose`. */
export function screenBay(k: Kit) {
  k.box("rubber#0d0e10", 0.252, 0.152, 0.004, 0, -0.076, -0.0065, { bevel: 0 });
  for (const s of [-1, 1]) {
    k.box("plastic#6f7376", 0.006, 0.156, 0.01, s * 0.128, -0.078, -0.004, { bevel: 0.001 });
    k.box("plastic#6f7376", 0.256, 0.006, 0.01, 0, s * 0.077 - 0.003, -0.004, { bevel: 0.001 });
  }
  k.box("steel#8f9496", 0.09, 0.05, 0.006, -0.05, -0.03, -0.003, { bevel: 0.001 });
  k.box("plastic#1f5a3a", 0.05, 0.03, 0.003, 0.06, 0.02, -0.004, { bevel: 0 });
  for (const [i, c] of ["#b3221c", "#d9d6cc", "#2b5fa0", "#26282b", "#c98a1a"].entries())
    k.pipe(`plastic${c}`, [[-0.03 + i * 0.004, -0.005, -0.004], [i * 0.004, 0.03 + i * 0.002, -0.003], [0.045, 0.03 + i * 0.004, -0.003]], 0.0011, { bend: 0.02, sides: 6 });
}

/** The screen of one seat as its own thing, face to +z, with the four screws of its bezel out when `open`. */
export function screenBezel(k: Kit, open = false) {
  k.extrude("gloss#121416", (() => {
    const s = roundRect(0.268, 0.168, 0.012);
    s.holes.push(roundRect(SCREEN.w - 0.004, SCREEN.h - 0.004, 0.003));
    return s;
  })(), 0.012, { bevel: 0.0025 });
  k.box("plastic#1b1d20", 0.25, 0.15, 0.022, 0, -0.075, -0.012, { bevel: 0.003 });
  for (const [x, y] of [[-0.123, 0.073], [0.123, 0.073], [-0.123, -0.073], [0.123, -0.073]] as const) {
    if (open) k.cyl("rubber#050506", 0.0022, 0.001, x, y, 0.0056, { axis: "z", sides: 12, bevel: 0 });
    else k.cyl("chrome", 0.0034, 0.0016, x, y, 0.0062, { axis: "z", sides: 14, bevel: 0.0004 });
  }
}
