import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";
import { bulb, flatRoof, gableRoof, guardRoom, homeRoom, type Opening, room, sandbags } from "./build";

export type Local = (x: number, z: number) => number;

const MINE_TRIANGLE = drawnKey("dmz_mine_triangle", {
  w: 0.3,
  h: 0.26,
  pxPerM: 1800,
  alpha: true,
  roughness: 0.6,
  draw(c, w, h) {
    c.clearRect(0, 0, w, h);
    c.fillStyle = "#a81d17";
    c.beginPath();
    c.moveTo(w * 0.02, h * 0.02);
    c.lineTo(w * 0.98, h * 0.02);
    c.lineTo(w * 0.5, h * 0.98);
    c.closePath();
    c.fill();
    text(c, "지뢰", w / 2, h * 0.22, h * 0.26, { align: "center", colour: "#f1ede0", weight: 800 });
    text(c, "MINE", w / 2, h * 0.48, h * 0.2, { align: "center", colour: "#f1ede0", weight: 800 });
  },
});

const KPA_POST_SIGN = drawnKey("dmz_kpa_post", {
  w: 3.3,
  h: 0.52,
  pxPerM: 600,
  roughness: 0.6,
  draw(c, w, h) {
    c.fillStyle = "#b3201c";
    c.fillRect(0, 0, w, h);
    text(c, "조선인민군 경계초소", w / 2, h * 0.52, h * 0.56, { align: "center", colour: "#f6e7b0", weight: 800, max: w * 0.94 });
  },
});

const ROK_POST_SIGN = drawnKey("dmz_rok_post", {
  w: 1.3,
  h: 0.38,
  pxPerM: 1200,
  roughness: 0.5,
  draw(c, w, h) {
    c.fillStyle = "#2f4a38";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#e9e9e2";
    c.lineWidth = w * 0.012;
    c.strokeRect(w * 0.02, h * 0.08, w * 0.96, h * 0.84);
    text(c, "경계초소 · GOP", w / 2, h * 0.36, h * 0.34, { align: "center", colour: "#f2f2ee", weight: 800, max: w * 0.9 });
    text(c, "민간인 통제선", w / 2, h * 0.72, h * 0.22, { align: "center", colour: "#f2f2ee", weight: 700, max: w * 0.9 });
  },
});

const win = (side: Opening["side"], x: number, w = 1, h = 0.9, sill = 1, more: Partial<Opening> = {}): Opening => ({ side, x, w, h, sill, ...more });

export function floodlight(k: Kit, x: number, y: number, z: number, ry: number, tilt = 0.5, power = 5) {
  k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tilt, ry, 0, "YXZ")).setPosition(x, y, z), () => {
    k.box("paint#6d7068", 0.46, 0.34, 0.16, 0, -0.17, 0, { bevel: 0.03 });
    for (let i = -3; i <= 3; i++) k.box("paint#5b5e57", 0.02, 0.28, 0.08, i * 0.06, -0.14, -0.1, { bevel: 0.002 });
    k.box("alu#c9c7bd", 0.4, 0.28, 0.02, 0, -0.14, 0.075, { bevel: 0.004 });
    k.box(`glow${power}#fff0cf`, 0.24, 0.12, 0.012, 0, -0.06, 0.088, { bevel: 0 });
    k.sheet("glass#dfe6e2", 0.4, 0.28, 0, 0, 0.098);
    for (const s of [-1, 1]) k.box("steel#76716a", 0.02, 0.3, 0.05, s * 0.25, -0.3, 0, { bevel: 0.003 });
  });
}

function searchlight(k: Kit, x: number, y: number, z: number, ry: number) {
  k.at(x, y, z, ry, () => {
    k.cyl("paint#4f5546", 0.05, 0.55, 0, 0, 0, { sides: 10 });
    for (const s of [-1, 1]) k.box("paint#4f5546", 0.03, 0.42, 0.07, s * 0.29, 0.5, 0, { bevel: 0.006 });
    k.box("paint#4f5546", 0.6, 0.04, 0.07, 0, 0.5, 0, { bevel: 0.006 });
    k.cyl("paint#4f5546", 0.26, 0.34, 0, 0.8, 0, { axis: "z", sides: 24, bevel: 0.02 });
    k.cyl("alu#d8d6cc", 0.235, 0.02, 0, 0.8, 0.175, { axis: "z", sides: 24 });
    k.cyl("glow6#fff0cf", 0.06, 0.02, 0, 0.8, 0.19, { axis: "z", sides: 14 });
    k.cyl("glass#dfe6e2", 0.24, 0.01, 0, 0.8, 0.21, { axis: "z", sides: 24 });
  });
}

function antenna(k: Kit, x: number, y: number, z: number, h: number) {
  k.cyl("steel#6f6a62", 0.022, h, x, y, z, { r2: 0.01, sides: 7 });
  for (const f of [0.55, 0.72, 0.9]) k.box("steel#6f6a62", 0.9 * (1.3 - f), 0.012, 0.012, x, y + h * f, z, { bevel: 0 });
  for (let i = 0; i < 3; i++) k.pipe("steel#4b4842", [[x, y + h * 0.7, z], [x + Math.cos(i * 2.1) * h * 0.3, y, z + Math.sin(i * 2.1) * h * 0.3]], 0.004, { sides: 4 });
}

function railing(k: Kit, pts: readonly V3[], mat: string, h = 1.05) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [new THREE.Vector3(...pts[i]!), new THREE.Vector3(...pts[i + 1]!)];
    const n = Math.max(1, Math.round(a.distanceTo(b) / 1.1));
    for (let j = 0; j <= n; j++) {
      const p = a.clone().lerp(b, j / n);
      k.cyl(mat, 0.02, h, p.x, p.y, p.z, { sides: 7 });
    }
    for (const f of [0.5, 1]) k.pipe(mat, [[a.x, a.y + h * f, a.z], [b.x, b.y + h * f, b.z]], 0.018, { sides: 7 });
  }
}

function stairs(k: Kit, x: number, z: number, rise: number, w: number, mat: string, rail?: string) {
  const n = Math.max(1, Math.round(rise / 0.19));
  for (let i = 0; i < n; i++) k.box(mat, w, (rise * (i + 1)) / n, 0.29, x, 0, z + (n - i - 0.5) * 0.28, { bevel: 0.012 });
  if (rail) railing(k, [[x + w / 2, 0, z + n * 0.28], [x + w / 2, rise, z]], rail, 0.95);
}

export function camoNet(k: Kit, w: number, d: number, y: number, seed = 3) {
  const random = mulberry32(seed);
  const n = 12;
  const net = new THREE.PlaneGeometry(w, d, n, n).rotateX(-Math.PI / 2);
  const p = net.getAttribute("position");
  const sag = (x: number, z: number) => y - 0.35 * (1 - (2 * x / w) ** 2) * (1 - (2 * z / d) ** 2) - 0.12 * Math.sin(x * 2.3) * Math.cos(z * 1.9);
  for (let i = 0; i < p.count; i++) p.setY(i, sag(p.getX(i), p.getZ(i)));
  net.computeVertexNormals();
  k.geo("mesh#454c30", net);
  const tones = ["camo#46512e", "camo#565a36", "camo#36402a", "camo#5b5238"];
  for (let i = 0; i < w * d * 34; i++) {
    const [x, z] = [(random() - 0.5) * w, (random() - 0.5) * d];
    const s = 0.06 + random() * 0.11;
    k.box(tones[Math.floor(random() * 4)]!, s, 0.008, s * (0.4 + random() * 0.5), x, sag(x, z) + (random() - 0.5) * 0.05, z, { ry: random() * 6, rx: (random() - 0.5) * 1.3, rz: (random() - 0.5) * 1.3, bevel: 0 });
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.pipe("timber#5d4e3b", [[sx * w * 0.5, -0.4, sz * d * 0.5], [sx * w * 0.49, y + 0.1, sz * d * 0.49]], 0.035, { sides: 7 });
}

export function gopPost(k: Kit, seed = 1) {
  const wall = "camoWall#8f8a6c";
  const base = 2.5;
  k.box("concrete#8a8474", 6.4, 0.5, 5.2, 0, -0.42, 0, { bevel: 0.05 });
  room(k, {
    w: 5.6, d: 4.4, h: base, thick: 0.34, wall, lining: "whitewash#a9a690", door: "paint#46503c", lamp: 7,
    openings: [
      { side: "s", x: -1.5, w: 1.2, h: 0.34, sill: 1.35, kind: "slit" }, { side: "s", x: 1.3, w: 1.2, h: 0.34, sill: 1.35, kind: "slit" },
      { side: "e", x: 0.6, w: 1, h: 0.34, sill: 1.35, kind: "slit" }, { side: "w", x: -0.6, w: 1, h: 0.34, sill: 1.35, kind: "slit" },
      { side: "n", x: 1.7, w: 0.95, h: 2, kind: "door", open: 0.9 },
    ],
    furnish: (f) => guardRoom(f, 5.6, 4.4, base, { wallPrint: "print_dmz_military" }),
  });
  flatRoof(k, 5.6, 4.4, base, { over: 0.4, thick: 0.28, mat: wall });
  const top = base + 0.28;
  k.at(0.35, top, 0.1, 0, () => {
    room(k, {
      w: 3.4, d: 3, h: 2.35, thick: 0.18, wall, trim: "paint#4a5340", lamp: 8, door: "paint#46503c",
      openings: [win("s", 0, 2.6, 1.05, 0.95, { panes: [4, 1] }), win("e", 0.1, 2, 1.05, 0.95, { panes: [3, 1] }), win("w", -0.1, 2, 1.05, 0.95, { panes: [3, 1] }), win("n", 0.75, 1.1, 0.9, 1.05, { panes: [2, 1] }), { side: "n", x: -0.9, w: 0.85, h: 1.95, kind: "door", open: 0.4 }],
      furnish: (f) => guardRoom(f, 3.4, 3, 2.35, { wallPrint: "print_dmz_mdl" }),
    });
    flatRoof(k, 3.4, 3, 2.35, { over: 0.55, thick: 0.16, mat: wall });
    for (const s of [-1, 1]) k.at(0, 2.51, s * 1.6, 0, () => sandbags(k, 4, 2, { seed: seed + s }));
    searchlight(k, 1.35, 2.51, 0.9, 0.35);
    antenna(k, -1.4, 2.51, -0.8, 4.2);
    floodlight(k, -1.8, 2.2, 1.75, -0.3, 0.6);
  });
  k.at(0, top, 2.35, 0, () => sandbags(k, 6, 4, { seed }));
  for (const s of [-1, 1]) k.at(s * 2.95, top, 0.3, Math.PI / 2, () => sandbags(k, 4, 3, { seed: seed + 5 * s }));
  k.at(0, 0, 3.1, 0, () => sandbags(k, 6.6, 5, { seed: seed + 9, deep: 2 }));
  for (const s of [-1, 1]) k.at(s * 3.4, 0, 1, Math.PI / 2, () => sandbags(k, 4, 4, { seed: seed + 12 + s }));
  k.at(-2.25, 0, -2.5, Math.PI, () => stairs(k, 0, 0, top, 1, "concrete#857f70", "steel#767265"));
  k.at(-1.6, top, 0.8, 0, () => camoNet(k, 3, 2.9, 2.3, seed));
  k.at(-2.6, 0.9, 2.22, 0, () => {
    k.box("paint#3d4636", 0.72, 0.42, 0.03, 0, 0, 0, { bevel: 0.004 });
    k.print(ROK_POST_SIGN, 0.66, 0.32, 0, 0.21, 0.02);
  });
  for (const [x, z, r] of [[3.9, -1.8, 0.4], [4.4, -1.2, 1.3]] as const) drum(k, x, 0, z, r, "paint#4c5742");
  crate(k, 2.6, 0, -2.9, 0.2);
  crate(k, 2.65, 0.32, -2.85, 0.05);
}

export function kpaPost(k: Kit, o: { floors?: number; seed?: number; flag?: boolean; slogan?: boolean } = {}) {
  const [floors, seed] = [o.floors ?? 2, o.seed ?? 1];
  const [w, d, h] = [3.8, 3.8, 2.7];
  k.box("concrete#8a8474", w + 1, 0.6, d + 1, 0, -0.45, 0, { bevel: 0.05 });
  for (let i = 0; i < floors; i++)
    k.at(0, 0.12 + i * (h + 0.16), 0, 0, () => {
      room(k, {
        w, d, h, thick: 0.26, wall: "whitewash#c9c3b0", dado: i ? undefined : "peeling#8a6a58", trim: "paint#5b7a78", lamp: 8, door: "paint#5b7a78",
        openings: [win("s", 0, 1.1, 1.1, 1, { panes: [2, 3], bars: i === 0 }), win("e", 0, 0.9, 1.1, 1, { panes: [2, 3] }), win("w", 0, 0.9, 1.1, 1, { panes: [2, 3] }), i ? win("n", 0, 0.8, 0.8, 1.2) : { side: "n", x: 0, w: 0.95, h: 2, kind: "door", open: 1.1 }],
        furnish: (f) => (i ? guardRoom(f, w, d, h, { seed }) : homeRoom(f, w, d, h)),
      });
      k.box("concrete#8f897b", w + 0.3, 0.16, d + 0.3, 0, h, 0, { bevel: 0.02 });
    });
  const y = 0.12 + floors * (h + 0.16);
  k.box("concrete#89836f", w + 1.9, 0.18, d + 1.9, 0, y, 0, { bevel: 0.03 });
  const r = (w + 1.7) / 2;
  railing(k, [[-r, y + 0.18, -r], [r, y + 0.18, -r], [r, y + 0.18, r], [-r, y + 0.18, r], [-r, y + 0.18, -r]], "steel#7a746a", 1);
  k.at(0, y + 0.18, 0, 0, () => {
    room(k, {
      w: 3.2, d: 3.2, h: 2.25, thick: 0.16, wall: "whitewash#c9c3b0", trim: "paint#5b7a78", lamp: 9,
      openings: [win("s", 0, 2.6, 1.15, 0.85, { panes: [4, 2] }), win("e", 0, 2.4, 1.15, 0.85, { panes: [4, 2] }), win("w", 0, 2.4, 1.15, 0.85, { panes: [4, 2] }), { side: "n", x: 0, w: 0.85, h: 1.95, kind: "door", open: 0.6 }],
      furnish: (f) => guardRoom(f, 3.2, 3.2, 2.25, { seed }),
    });
    hipRoof(k, 4.3, 4.3, 2.25, 0.95);
    k.print("print_redstar", 0.55, 0.55, 0, 2.02, 1.64);
    searchlight(k, 2.2, 0, 2.1, 0.3);
    for (const s of [-1, 1]) k.with(new THREE.Matrix4().makeRotationX(Math.PI / 2 + 0.12).setPosition(s * 0.45 - 1.5, 2.75, 1.7), () => void k.lathe("paint#8d918a", [[0.035, -0.32], [0.05, -0.12], [0.11, 0], [0.24, 0.14], [0.23, 0.145], [0.09, 0], [0, -0.05]], 0, 0, 0, { sides: 20 }));
    if (o.flag !== false) {
      k.cyl("steel#a9a498", 0.035, 5.2, -1.9, 0, -1.9, { sides: 9 });
      for (const s of [0, Math.PI]) k.print("print_kpa_flag", 1.7, 0.85, -1.04, 4.65, -1.9 + (s ? -0.01 : 0.01), { ry: s });
    }
  });
  if (o.slogan !== false) {
    k.box("paint#8f1d18", 3.5, 0.6, 0.07, 0, 2.95, d / 2 + 0.08, { bevel: 0.01 });
    k.print(KPA_POST_SIGN, 3.3, 0.5, 0, 3.25, d / 2 + 0.12);
  }
  k.at(0, 0, d / 2 + 1.3, 0, () => sandbags(k, 5.4, 5, { seed, deep: 2 }));
  for (const s of [-1, 1]) k.at(s * 2.9, 0, 1, Math.PI / 2, () => sandbags(k, 3.4, 4, { seed: seed + s }));
}

export function hipRoof(k: Kit, w: number, d: number, y: number, rise: number, mat = "roofTile#6b6760") {
  const ridge = Math.max(0, w - d) / 2;
  const [a, b, c, e] = [[-w / 2, 0, d / 2], [w / 2, 0, d / 2], [w / 2, 0, -d / 2], [-w / 2, 0, -d / 2]] as const;
  const [l, r] = [[-ridge, rise, 0], [ridge, rise, 0]] as const;
  const face = (...pts: (readonly number[])[]) => {
    const g = new THREE.BufferGeometry();
    const [p0, p1] = [new THREE.Vector3(...(pts[0] as V3)), new THREE.Vector3(...(pts[1] as V3))];
    const u = p1.clone().sub(p0).normalize();
    const n = u.clone().cross(new THREE.Vector3(...(pts[2] as V3)).sub(p0)).normalize();
    const v = n.clone().cross(u);
    const at = pts.map((q) => new THREE.Vector3(...(q as V3)).sub(p0));
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts.flat(), 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(at.flatMap((q) => [q.dot(u), q.dot(v)]), 2));
    g.setIndex(pts.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]);
    g.computeVertexNormals();
    k.geo(mat, g);
  };
  k.at(0, y + 0.1, 0, 0, () => {
    face(a, b, r, l);
    face(c, e, l, r);
    face(b, c, r);
    face(e, a, l);
    for (const [p, q] of [[a, l], [b, r], [c, r], [e, l], [l, r]] as const) if (Math.hypot(p[0] - q[0], p[2] - q[2]) > 0.01) k.pipe(mat, [p as unknown as V3, q as unknown as V3], 0.075, { sides: 7 });
  });
  k.box("timber#54483a", w, 0.1, d, 0, y, 0, { bevel: 0.01 });
}

export function bunker(k: Kit, o: { w?: number; d?: number; seed?: number; wall?: string } = {}) {
  const [w, d, seed] = [o.w ?? 3.6, o.d ?? 3, o.seed ?? 1];
  room(k, {
    w, d, h: 2.05, thick: 0.4, wall: o.wall ?? "camoWall#8f8a6c", lining: "slab#9a9382", lamp: 6, door: "timber#5e4c38",
    openings: [{ side: "s", x: 0, w: w * 0.55, h: 0.32, sill: 1.2, kind: "slit" }, { side: "e", x: 0.2, w: 0.9, h: 0.32, sill: 1.2, kind: "slit" }, { side: "w", x: -0.2, w: 0.9, h: 0.32, sill: 1.2, kind: "slit" }, { side: "n", x: 0.5, w: 0.85, h: 1.8, kind: "door", open: 0.7 }],
    furnish: (f) => guardRoom(f, w, d, 2.05, { seed }),
  });
  flatRoof(k, w, d, 2.05, { over: 0.35, thick: 0.3 });
  for (let z = -d / 2; z <= d / 2; z += 0.42) k.at(0, 2.33, z, 0, () => sandbags(k, w + 0.5, z > -0.4 && z < 0.4 ? 2 : 1, { seed: seed + z }));
  k.at(0, 0, d / 2 + 0.35, 0, () => sandbags(k, w + 1.4, 5, { seed: seed + 3 }));
}

export function woodenTower(k: Kit, h = 6, seed = 1) {
  const random = mulberry32(seed);
  const [wood, plank] = ["timber#64533f", "timber#7a6a52"];
  const spread = 1.55;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.pipe(wood, [[sx * spread, -0.3, sz * spread], [sx * 1.05, h, sz * 1.05]], 0.095, { sides: 9 });
  const at = (f: number) => spread + (1.05 - spread) * f;
  for (const s of [-1, 1])
    for (const [f0, f1] of [[0.08, 0.36], [0.36, 0.66], [0.66, 0.95]] as const) {
      const [a, b] = [at(f0), at(f1)];
      k.pipe(wood, [[-a, h * f0, s * a], [b, h * f1, s * b]], 0.045, { sides: 6 });
      k.pipe(wood, [[s * a, h * f0, a], [s * b, h * f1, -b]], 0.045, { sides: 6 });
      k.pipe(wood, [[-b, h * f1, s * b], [b, h * f1, s * b]], 0.05, { sides: 6 });
      k.pipe(wood, [[s * b, h * f1, -b], [s * b, h * f1, b]], 0.05, { sides: 6 });
    }
  for (let i = 0; i < 15; i++) k.box(plank, 0.18, 0.045, 3, -1.4 + i * 0.2, h + (random() - 0.5) * 0.01, 0, { bevel: 0.004 });
  k.at(0, h + 0.05, 0, 0, () => {
    for (const s of [-1, 1])
      for (let i = 0; i < 6; i++) {
        k.box(plank, 2.5, 0.17, 0.03, 0, i * 0.18, s * 1.22, { bevel: 0.004, rz: (random() - 0.5) * 0.012 });
        k.box(plank, 0.03, 0.17, 2.5, s * 1.22, i * 0.18, 0, { bevel: 0.004, rx: (random() - 0.5) * 0.012 });
      }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(wood, 0.1, 2.15, 0.1, sx * 1.22, 0, sz * 1.22, { bevel: 0.01 });
    k.box("fabric#4d543c", 0.5, 0.62, 0.03, -0.7, 1.5, 1.2, { bevel: 0.01, rx: 0.05 });
    for (const s of [-1, 1]) k.box("tin#a88a72", 3.3, 0.03, 1.75, 0, 2.28, s * 0.8, { rx: s * 0.27, bevel: 0.002 });
    k.shaded([0.7, 0.64, 0.55], () => {
      k.cyl("timber#6d5236", 0.17, 0.45, 0.6, 0, -0.5, { sides: 12 });
      k.box("paint#4a5340", 0.4, 0.24, 0.26, -0.8, 0.6, -1, { bevel: 0.01 });
    });
    bulb(k, 0, 2.2, 0, 7);
    searchlight(k, 1.0, 1.05, 1.15, 0.2);
  });
  for (const s of [-1, 1]) k.pipe(wood, [[s * 0.24, -0.1, -2.1], [s * 0.24, h + 0.9, -1.28]], 0.035, { sides: 7 });
  for (let i = 0; i < h / 0.32; i++) k.cyl(plank, 0.02, 0.5, 0, 0.2 + i * 0.32, -2.1 + ((0.3 + i * 0.32) / (h + 1)) * 0.82, { axis: "x", sides: 6 });
}

export function lightPole(k: Kit, h = 7.5, o: { heads?: number; mat?: string } = {}) {
  const mat = o.mat ?? "paint#75796d";
  k.cyl("concrete#8a8474", 0.24, 0.4, 0, -0.2, 0, { sides: 14 });
  k.cyl(mat, 0.075, h, 0, 0, 0, { r2: 0.05, sides: 12 });
  k.box(mat, 1.3, 0.07, 0.07, 0, h - 0.15, 0, { bevel: 0.006 });
  const heads = o.heads ?? 2;
  for (let i = 0; i < heads; i++) floodlight(k, heads === 1 ? 0 : -0.48 + (0.96 * i) / (heads - 1), h - 0.02, 0.12, (i - (heads - 1) / 2) * 0.35, 0.62);
  k.box("paint#666a5f", 0.32, 0.45, 0.2, 0, 1.3, 0.15, { bevel: 0.01 });
}

export function utilityPole(k: Kit, h = 8.5, seed = 1) {
  const random = mulberry32(seed);
  k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((random() - 0.5) * 0.06, 0, (random() - 0.5) * 0.06)), () => {
    k.cyl("bark#7d766c", 0.14, h + 0.4, 0, -0.4, 0, { r2: 0.09, sides: 12, bevel: 0.01 });
    for (const [y, w] of [[h - 0.4, 1.9], [h - 1.05, 1.5]] as const) {
      k.box("timber#665c4e", w, 0.1, 0.09, 0, y, 0.09, { bevel: 0.008, rz: (random() - 0.5) * 0.05 });
      for (const s of [-1, 1]) {
        k.lathe("gloss#c9c7ba", [[0.02, 0], [0.05, 0.02], [0.03, 0.05], [0.05, 0.08], [0.02, 0.13], [0, 0.13]], s * w * 0.44, y + 0.1, 0.09, { sides: 10 });
        k.pipe("steel#6d675c", [[0, y - 0.45, 0.09], [s * w * 0.32, y, 0.12]], 0.014, { sides: 5 });
      }
    }
  });
}

export function wire(k: Kit, a: V3, b: V3, sag = 0.6, r = 0.011) {
  const pts: V3[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t]);
  }
  k.geo("plastic#2a2824", new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 14, r, 4, false));
}

export function drum(k: Kit, x: number, y: number, z: number, ry: number, mat = "rust#7a5c48", lying = false) {
  k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(lying ? Math.PI / 2 - 0.05 : 0.02, ry, 0, "YXZ")).setPosition(x, y + (lying ? 0.27 : 0), z), () => {
    if (lying) k.cyl(mat, 0.29, 0.88, 0, -0.44, 0, { sides: 24, bevel: 0.012 });
    else k.cyl(mat, 0.29, 0.88, 0, 0, 0, { sides: 24, bevel: 0.012 });
    for (const f of [0.02, 0.29, 0.58, 0.85]) k.cyl(mat, 0.302, 0.022, 0, f - (lying ? 0.44 : 0), 0, { sides: 24, bevel: 0.008 });
  });
}

export function crate(k: Kit, x: number, y: number, z: number, ry: number, mat = "timber#5f6446") {
  k.at(x, y, z, ry, () => {
    k.box(mat, 0.9, 0.28, 0.42, 0, 0.02, 0, { bevel: 0.006 });
    for (const s of [-1, 1]) k.box(mat, 0.07, 0.32, 0.46, s * 0.36, 0, 0, { bevel: 0.006 });
    for (const s of [-1, 1]) k.box("rust#8a705c", 0.03, 0.06, 0.015, s * 0.2, 0.2, 0.215, { bevel: 0.002 });
  });
}

export function jersey(k: Kit, stripes = false) {
  const shape = new THREE.Shape(([[-0.31, 0], [0.31, 0], [0.31, 0.08], [0.15, 0.33], [0.1, 0.82], [-0.1, 0.82], [-0.15, 0.33], [-0.31, 0.08]] as const).map(([x, y]) => new THREE.Vector2(x, y)));
  k.extrude("slab#a09a8c", shape, 2.4, { bevel: 0.015, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2) });
  for (const s of [-0.7, 0.7]) k.box("plastic#1f1e1b", 0.3, 0.07, 0.64, s, -0.005, 0, { bevel: 0.01 });
  if (stripes) for (const s of [-1, 1]) for (let i = -2; i <= 2; i++) k.box(i % 2 ? "paint#c9c5b6" : "paint#a3261f", 0.46, 0.2, 0.012, i * 0.46, 0.52, s * 0.128, { rx: s * -0.1, bevel: 0.002 });
}

export function hedgehog(k: Kit, s = 1.35) {
  for (const [rx, ry, rz] of [[0.6, 0.2, 0.75], [-0.62, 1.3, 0.72], [0.1, 2.4, -0.85]] as const)
    k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(0, s * 0.42, 0), () => {
      k.box("rust#6b4e3c", 0.12, s * 1.5, 0.014, 0, -s * 0.75, 0.05, { bevel: 0.002 });
      k.box("rust#6b4e3c", 0.12, s * 1.5, 0.014, 0, -s * 0.75, -0.05, { bevel: 0.002 });
      k.box("rust#6b4e3c", 0.012, s * 1.5, 0.1, 0, -s * 0.75, 0, { bevel: 0.002 });
    });
}

export function dragonTooth(k: Kit, s = 1) {
  k.box("concrete#7f796b", 1.5 * s, 0.22 * s, 1.5 * s, 0, -0.1 * s, 0, { bevel: 0.03 });
  const g = new THREE.CylinderGeometry(0.26 * s, 0.86 * s, 1.15 * s, 4, 3).toNonIndexed();
  g.computeVertexNormals();
  k.geo("slab#a39c8c", g, new THREE.Matrix4().makeRotationY(Math.PI / 4).setPosition(0, 0.66 * s, 0));
}

export function mdlMarker(k: Kit, print: string, back: string, seed = 1) {
  const random = mulberry32(seed);
  k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((random() - 0.5) * 0.14, 0, (random() - 0.5) * 0.2)), () => {
    k.box("slab#a59e8d", 0.17, 1.75, 0.17, 0, -0.2, 0, { bevel: 0.02 });
    k.box("rust#c0a080", 0.92, 0.5, 0.012, 0, 1.12, 0.1, { bevel: 0.002 });
    k.box("rust#c0a080", 0.92, 0.5, 0.012, 0, 1.12, -0.1, { bevel: 0.002 });
    k.print(print, 0.9, 0.48, 0, 1.36, 0.11);
    k.print(back, 0.9, 0.48, 0, 1.36, -0.11, { ry: Math.PI });
  });
}

export function stakeSign(k: Kit, print: string, w: number, h: number, o: { top?: number; posts?: 1 | 2; mat?: string; back?: string; seed?: number } = {}) {
  const random = mulberry32(o.seed ?? 1);
  const top = o.top ?? 1.7;
  k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((random() - 0.5) * 0.1, 0, (random() - 0.5) * 0.12)), () => {
    for (const s of o.posts === 2 ? [-1, 1] : [0]) k.cyl(o.mat ?? "paint#8a8672", 0.032, top + h / 2 + 0.25, s * w * 0.36, -0.25, 0, { sides: 9 });
    k.box(o.back ?? "rust#a8957c", w + 0.02, h + 0.02, 0.014, 0, top - h / 2 - 0.01, 0.042, { bevel: 0.003 });
    k.print(print, w, h, 0, top, 0.052);
  });
}

export function mines(k: Kit, seed = 1) {
  const random = mulberry32(seed);
  const tank = (x: number, z: number) =>
    k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((random() - 0.5) * 0.5, random() * 6, (random() - 0.5) * 0.5)).setPosition(x, -0.02, z), () => {
      k.cyl("paint#59603f", 0.165, 0.1, 0, 0, 0, { sides: 28, bevel: 0.02 });
      k.cyl("rust#a88a70", 0.1, 0.022, 0, 0.1, 0, { sides: 22, bevel: 0.006 });
      k.cyl("rust#8f7560", 0.035, 0.02, 0, 0.12, 0, { sides: 14 });
      k.pipe("rust#8f7560", [[0.16, 0.05, -0.04], [0.23, 0.06, 0], [0.16, 0.05, 0.04]], 0.006, { sides: 5 });
    });
  tank(0, 0);
  tank(1.7 + random(), 0.9);
  for (const [x, z] of [[-1.3, 0.8], [0.8, 2.2]] as const)
    k.with(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.15, random() * 6, -0.1)).setPosition(x, 0, z), () => {
      k.box("timber#7d6a50", 0.2, 0.06, 0.09, 0, -0.01, 0, { bevel: 0.004 });
      k.box("timber#8a765a", 0.21, 0.02, 0.1, 0, 0.055, 0.004, { rx: 0.09, bevel: 0.003 });
    });
  k.at(-0.4, 0, 1.7, 0, () => {
    k.cyl("timber#6b5a44", 0.018, 0.42, 0, -0.1, 0, { sides: 7 });
    k.cyl("rust#a88a70", 0.034, 0.12, 0, 0.3, 0, { sides: 14 });
    k.pipe("steel#7d7466", [[0, 0.36, 0], [-2.6, 0.12, 0.5]], 0.0018, { sides: 4 });
  });
}

export function mineTriangle(k: Kit) {
  k.print(MINE_TRIANGLE, 0.3, 0.26, 0, 0, 0.004);
  k.print(MINE_TRIANGLE, 0.3, 0.26, 0, 0, -0.004, { ry: Math.PI });
}

export function flagpole(k: Kit, height: number, flag: string, w = height * 0.2, ratio = 0.5) {
  k.cyl("slab#a39c8c", 0.5, 0.3, 0, -0.05, 0, { sides: 20, bevel: 0.03 });
  k.cyl("alu#b5b2a8", 0.06, height, 0, 0, 0, { r2: 0.035, sides: 14 });
  k.geo("gloss#c0a050", new THREE.SphereGeometry(0.09, 14, 10), new THREE.Matrix4().makeTranslation(0, height + 0.06, 0));
  const g = new THREE.PlaneGeometry(w, w * ratio, 22, 6);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w + 0.5;
    p.setZ(i, Math.sin(u * 8.5 + p.getY(i) * 1.2) * 0.075 * w * u);
    p.setY(i, p.getY(i) - 0.16 * w * u * u);
  }
  g.computeVertexNormals();
  for (const s of [1, -1]) {
    const face = g.clone();
    if (s < 0) {
      const index = face.getIndex()!;
      for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i);
        index.setX(i, index.getX(i + 2));
        index.setX(i + 2, a);
      }
      face.computeVertexNormals();
    }
    k.geo(flag, face, new THREE.Matrix4().makeTranslation(w / 2 + 0.05, height - (w * ratio) / 2 - 0.1, 0), true);
  }
}

export { gableRoof };
