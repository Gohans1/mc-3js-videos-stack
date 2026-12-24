import * as THREE from "three";

import { type Kit, roundRect } from "../kit";
import { text, type Draw } from "../signs";

const rand = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Belt or roller surface height of the whole lane, from the makers' data sheets for cabin-bag lanes. */
export const LANE_TOP = 0.7;
export const TRAY = { w: 0.42, l: 0.6, h: 0.13 } as const;

/** A gravity roller table running along z from z0 to z1 (z0 > z1), centred on x = 0. */
export function rollerBed(k: Kit, z0: number, z1: number, opts: { width?: number; rails?: boolean; shelf?: boolean; top?: number } = {}) {
  const w = opts.width ?? 0.72;
  const top = opts.top ?? LANE_TOP;
  const length = z0 - z1;
  const mid = (z0 + z1) / 2;
  const pitch = 0.062;
  const n = Math.floor((length - 0.04) / pitch);
  for (let i = 0; i < n; i++) k.cyl("steel", 0.024, w - 0.012, 0, top - 0.024, z1 + 0.05 + i * pitch, { axis: "x", sides: 14, bevel: 0.001 });
  for (const s of [-1, 1]) {
    k.box("steel", 0.032, 0.115, length, s * (w / 2 + 0.012), top - 0.09, mid, { bevel: 0.004 });
    if (opts.rails !== false) {
      k.box("steel", 0.03, 0.05, length, s * (w / 2 + 0.04), top + 0.012, mid, { bevel: 0.006 });
      for (let z = z1 + 0.3; z < z0; z += 0.9) k.cyl("chrome", 0.007, 0.006, s * (w / 2 + 0.029), top - 0.045, z, { axis: "x", sides: 6 });
    }
  }
  k.box("paint#6d7174", w - 0.02, 0.012, length - 0.02, 0, top - 0.1, mid);
  const legs = Math.max(2, Math.round(length / 1.5) + 1);
  for (let i = 0; i < legs; i++) {
    const z = z1 + 0.14 + ((length - 0.28) * i) / (legs - 1);
    for (const s of [-1, 1]) {
      k.box("steel", 0.04, top - 0.13, 0.04, s * (w / 2 - 0.03), 0.04, z, { bevel: 0.004 });
      k.cyl("chrome", 0.009, 0.05, s * (w / 2 - 0.03), 0.008, z, { sides: 8 });
      k.cyl("rubber", 0.026, 0.01, s * (w / 2 - 0.03), 0, z, { sides: 14 });
    }
    k.box("steel", w - 0.08, 0.03, 0.03, 0, 0.2, z);
  }
  if (opts.shelf) {
    for (let i = 0; i < 9; i++) k.cyl("steel", 0.014, length - 0.3, -w / 2 + 0.09 + i * ((w - 0.18) / 8), 0.245, mid, { axis: "z", sides: 8 });
  }
}

/** A folded stainless table between two parts of a lane or for searching bags. */
export function steelTable(k: Kit, w: number, l: number, h: number) {
  k.box("steel", w, 0.03, l, 0, h - 0.03, 0, { bevel: 0.008 });
  k.box("steel", w - 0.05, 0.055, l - 0.05, 0, h - 0.085, 0);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      k.box("steel", 0.04, h - 0.1, 0.04, sx * (w / 2 - 0.05), 0.02, sz * (l / 2 - 0.05), { bevel: 0.004 });
      k.cyl("rubber", 0.024, 0.02, sx * (w / 2 - 0.05), 0, sz * (l / 2 - 0.05), { sides: 12 });
    }
  k.box("steel", w - 0.12, 0.02, l - 0.12, 0, 0.18, 0);
}

export function tray(k: Kit, colour = "#6b7178") {
  const t = 0.006;
  const m = `plastic${colour}`;
  k.box(m, TRAY.w - 0.05, t, TRAY.l - 0.05, 0, 0.004, 0);
  for (const s of [-1, 1]) {
    k.box(m, t, TRAY.h, TRAY.l - 0.03, s * (TRAY.w / 2 - 0.022), 0.004, 0, { rz: -s * 0.1, bevel: 0.002 });
    k.box(m, TRAY.w - 0.03, TRAY.h, t, 0, 0.004, s * (TRAY.l / 2 - 0.022), { rx: s * 0.1, bevel: 0.002 });
    k.box(m, 0.03, 0.01, TRAY.l + 0.004, s * (TRAY.w / 2 - 0.004), TRAY.h - 0.004, 0, { bevel: 0.004 });
    k.box(m, TRAY.w - 0.03, 0.01, 0.03, 0, TRAY.h - 0.004, s * (TRAY.l / 2 - 0.013), { bevel: 0.004 });
    for (let i = -3; i <= 3; i++) k.box(m, 0.005, TRAY.h - 0.02, 0.01, s * (TRAY.w / 2 - 0.013), 0.01, i * 0.08, { rz: -s * 0.1, bevel: 0.001 });
  }
}

export function trayStack(k: Kit, count: number, seed = 1) {
  for (let i = 0; i < count; i++) k.at((rand(seed + i) - 0.5) * 0.02, i * 0.027, (rand(seed + i * 3) - 0.5) * 0.02, (rand(seed + i * 7) - 0.5) * 0.05, () => tray(k));
}

/** Rows of overlapping lead-rubber strips closing a tunnel; `sway` parts them where a bag is passing. */
export function leadCurtain(k: Kit, width: number, height: number, y: number, z: number, seed: number) {
  const strips = 7;
  const w = width / strips;
  for (let row = 0; row < 2; row++)
    for (let i = 0; i < strips; i++) {
      const off = row ? w / 2 : 0;
      if (row && i === strips - 1) continue;
      const lean = (rand(seed + i * 5 + row * 31) - 0.5) * 0.06;
      k.box("rubber#17181a", w * 0.97, height - 0.012, 0.0045, -width / 2 + w * (i + 0.5) + off, y + 0.01, z - row * 0.012, { ry: (rand(seed + i) - 0.5) * 0.12, rx: lean, bevel: 0.001 });
    }
}

export const XRAY = { length: 2.7, width: 0.98, height: 1.42, tunnelW: 0.64, tunnelH: 0.44 } as const;

/** The cabin-bag X-ray: bags enter at +z and leave at -z. The operator sits on the +x side. */
export function xray(k: Kit, seed = 1) {
  const { length: L, width: W, height: H, tunnelW: tw, tunnelH: th } = XRAY;
  const body = "paint#d3d5d2";
  const dark = "paint#3d434a";
  const inner = L - 1.0;
  // Main cabinet: an upright rounded box with the tunnel left open.
  const side = (W - tw) / 2;
  for (const s of [-1, 1]) {
    k.extrude(body, roundRect(side, inner, 0.035), H - 0.14, { bevel: 0.004, matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(s * (tw / 2 + side / 2), 0.14 + (H - 0.14) / 2, 0) });
    // Door seams, recessed handles, hinges and vents on the long sides.
    for (const z of [-0.42, 0.42]) {
      k.box("paint#bfc2bf", 0.006, H - 0.36, 0.76, s * (W / 2 + 0.001), 0.24, z, { bevel: 0.003 });
      k.box(dark, 0.008, 0.11, 0.035, s * (W / 2 + 0.004), 0.72, z - 0.31, { bevel: 0.002 });
      k.cyl("chrome", 0.009, 0.01, s * (W / 2 + 0.008), 0.62, z - 0.31, { axis: "x", sides: 12 });
      for (let v = 0; v < 9; v++) k.box("paint#2b2f33", 0.006, 0.007, 0.34, s * (W / 2 + 0.0035), 0.32 + v * 0.018, z, { bevel: 0 });
      for (const y of [0.3, 1.2]) k.cyl(dark, 0.007, 0.05, s * (W / 2 + 0.006), y, z + 0.365, { sides: 8 });
    }
  }
  k.box(body, tw + 0.02, H - LANE_TOP - th - 0.02, inner, 0, LANE_TOP + th + 0.02, 0, { bevel: 0.002 });
  k.box(body, tw + 0.02, LANE_TOP - 0.2, inner, 0, 0.14, 0, { bevel: 0.002 });
  k.box(dark, W - 0.06, 0.13, inner - 0.06, 0, 0.03, 0);
  k.box("rubber#131415", tw, 0.012, L + 0.02, 0, LANE_TOP - 0.012, 0, { bevel: 0.004 });
  k.box("paint#17191b", tw + 0.01, 0.01, inner, 0, LANE_TOP + th + 0.012, 0);
  k.box("paint#b9bcba", W - 0.1, 0.05, inner - 0.12, 0, H - 0.005, 0, { bevel: 0.012 });
  // Stainless hoods at both ends, with louvres and the hanging curtain, as on the Vienna and Düsseldorf photographs.
  for (const s of [-1, 1]) {
    const z = s * (inner / 2 + 0.25);
    const hoodH = LANE_TOP + th + 0.17;
    for (const x of [-1, 1]) k.box("steel", 0.12, hoodH - 0.28, 0.5, x * (tw / 2 + 0.06), 0.28, z, { bevel: 0.006 });
    k.box("steel", tw + 0.24, 0.17, 0.5, 0, LANE_TOP + th, z, { bevel: 0.006 });
    const front = z + s * 0.251;
    for (let row = 0; row < 4; row++) for (let i = 0; i < 9; i++) k.box("steel#8d9093", 0.05, 0.009, 0.01, -tw / 2 + 0.05 + i * 0.068, LANE_TOP + th + 0.03 + row * 0.028, front, { rx: s * 0.6, bevel: 0.002 });
    k.cyl("paint#f1c40f", 0.034, 0.012, tw / 2 + 0.06, LANE_TOP + th + 0.09, front + s * 0.006, { axis: "z", sides: 24 });
    k.cyl("gloss#b3151a", 0.02, 0.026, tw / 2 + 0.06, LANE_TOP + th + 0.09, front + s * 0.022, { axis: "z", sides: 20, bevel: 0.005 });
    k.cyl("paint#2a2d30", 0.012, 0.012, tw / 2 + 0.06, LANE_TOP + th + 0.03, front + s * 0.006, { axis: "z", sides: 16 });
    leadCurtain(k, tw - 0.01, th, LANE_TOP, front - s * 0.05, seed + s * 13);
    leadCurtain(k, tw - 0.01, th, LANE_TOP, z - s * 0.2, seed + s * 29);
    for (const x of [-1, 1]) k.box("steel", 0.05, 0.28, 0.05, x * (tw / 2 + 0.06), 0, z + s * 0.18);
    k.cyl("steel", 0.028, tw, 0, LANE_TOP - 0.032, z + s * 0.24, { axis: "x", sides: 16 });
  }
  // Beam lamp on top: amber on a short stalk.
  k.cyl(dark, 0.022, 0.05, 0.3, H + 0.045, 0.6, { sides: 16 });
  k.cyl("glow3#ff9a2e", 0.027, 0.055, 0.3, H + 0.095, 0.6, { sides: 20, bevel: 0.01 });
  k.cyl(dark, 0.028, 0.008, 0.3, H + 0.15, 0.6, { sides: 20 });
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      k.cyl("rubber", 0.04, 0.03, sx * (W / 2 - 0.12), 0.04, sz * (inner / 2 - 0.14), { axis: "x", sides: 18 });
      k.cyl("chrome", 0.012, 0.1, sx * (W / 2 - 0.05), 0.012, sz * (inner / 2 - 0.05), { sides: 8 });
      k.cyl("rubber", 0.03, 0.014, sx * (W / 2 - 0.05), 0, sz * (inner / 2 - 0.05), { sides: 14 });
    }
}

/** The operator's console: angled steel desk with a keypad and two monitors, facing -x towards the machine. */
export function operatorDesk(k: Kit) {
  k.box("paint#34475c", 0.62, 0.03, 1.25, 0, 0.72, 0, { bevel: 0.008 });
  k.box("paint#2b3b4d", 0.56, 0.62, 0.03, 0, 0.1, 0.58);
  k.box("paint#2b3b4d", 0.56, 0.62, 0.03, 0, 0.1, -0.58);
  k.box("paint#2b3b4d", 0.02, 0.35, 1.14, -0.26, 0.37, 0);
  k.at(0.02, 0.752, 0.06, 0, () => {
    k.box("paint#26333f", 0.24, 0.03, 0.5, 0, 0, 0, { rz: -0.1, bevel: 0.006 });
    const caps = ["#d9dadb", "#d9dadb", "#3f7fbf", "#c9372c", "#46a35a", "#d8b02c"];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 13; c++) k.box(`plastic${caps[(r * 5 + c * 3) % 6]}`, 0.022, 0.008, 0.024, -0.075 + r * 0.036, 0.032 - (r - 2) * 0.0036, -0.2 + c * 0.034, { rz: -0.1, bevel: 0.002 });
    k.cyl("plastic#1b1c1e", 0.018, 0.02, 0.085, 0.026, 0.215, { sides: 18, bevel: 0.006 });
  });
  for (const z of [-0.31, 0.31]) {
    k.at(-0.2, 0.75, z, Math.PI / 2 + (z > 0 ? 0.12 : -0.12), () => {
      k.box("plastic#1d1f21", 0.24, 0.012, 0.17, 0, 0, 0, { bevel: 0.005 });
      k.box("plastic#1d1f21", 0.045, 0.2, 0.025, 0, 0.01, -0.02);
      k.box("plastic#1b1c1e", 0.56, 0.35, 0.035, 0, 0.13, 0, { bevel: 0.006 });
      k.box("plastic#1b1c1e", 0.36, 0.22, 0.03, 0, 0.19, -0.03, { bevel: 0.012 });
    });
  }
}

/** Where the two monitor pictures of `operatorDesk` go: centre and turn, in the desk's frame. */
export const DESK_SCREENS = [-0.31, 0.31].map((z) => {
  const ry = Math.PI / 2 + (z > 0 ? 0.12 : -0.12);
  return { x: -0.2 + Math.sin(ry) * 0.0182, y: 0.75 + 0.305, z: z + Math.cos(ry) * 0.0182, ry };
});

/** Office chair on five castors, seat facing -x. */
export function taskChair(k: Kit, fabric = "#2a2e35") {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    k.at(0, 0, 0, -a, () => {
      k.box("plastic#17181a", 0.29, 0.03, 0.045, 0.16, 0.07, 0, { rz: -0.1, bevel: 0.01 });
      k.cyl("rubber", 0.028, 0.022, 0.29, 0.028, 0.014, { axis: "z", sides: 14 });
      k.cyl("rubber", 0.028, 0.022, 0.29, 0.028, -0.014, { axis: "z", sides: 14 });
    });
  }
  k.cyl("chrome", 0.025, 0.3, 0, 0.1, 0, { sides: 16 });
  k.box("plastic#17181a", 0.24, 0.05, 0.2, 0, 0.38, 0, { bevel: 0.015 });
  k.extrude(`fabric${fabric}`, roundRect(0.47, 0.48, 0.09), 0.075, { bevel: 0.024, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0.468, 0) });
  k.with(new THREE.Matrix4().makeRotationZ(-0.17).setPosition(0.24, 0.5, 0), () => {
    k.box("plastic#17181a", 0.02, 0.3, 0.07, 0.04, -0.05, 0, { bevel: 0.006 });
    k.extrude(`fabric${fabric}`, roundRect(0.44, 0.52, 0.1), 0.07, { bevel: 0.024, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0, 0.36, 0) });
  });
  for (const s of [-1, 1]) {
    k.pipe("plastic#17181a", [[0.08, 0.42, s * 0.2], [0.08, 0.42, s * 0.28], [0.06, 0.66, s * 0.28]], 0.013, { bend: 0.04 });
    k.box("plastic#1b1c1e", 0.25, 0.025, 0.07, 0, 0.655, s * 0.28, { bevel: 0.01 });
  }
}

/** Walk-through metal detector. People pass along z; measured passage 0.76 x 2.05 m. */
export function metalDetector(k: Kit) {
  const [pw, ph, depth, t] = [0.76, 2.05, 0.58, 0.075];
  for (const s of [-1, 1]) {
    const x = s * (pw / 2 + t / 2);
    k.box("paint#dcdcd6", t - 0.012, ph + 0.1, depth - 0.11, x, 0.06, 0, { bevel: 0.004 });
    for (const z of [-1, 1]) {
      k.box("paint#8b8b84", t, ph + 0.16, 0.06, x, 0.05, z * (depth / 2 - 0.03), { bevel: 0.016 });
      k.box("rubber#151617", 0.014, ph + 0.14, 0.03, x + s * (t / 2 - 0.002), 0.06, z * (depth / 2 - 0.02), { bevel: 0.005 });
    }
    k.box("paint#8b8b84", t + 0.02, 0.075, depth + 0.14, x, 0, 0, { bevel: 0.02 });
    for (const z of [-1, 1]) k.cyl("rubber", 0.016, 0.004, x, 0.072, z * (depth / 2 + 0.045), { sides: 14 });
    // Column of zone lights on the exit side.
    for (let i = 0; i < 12; i++) k.box(i === 4 ? "glow2.5#ff2a1c" : "plastic#5a1512", 0.012, 0.03, 0.004, x, 0.35 + i * 0.13, -(depth / 2 + 0.001), { bevel: 0 });
    for (const z of [-0.18, 0.18]) for (const y of [0.4, 1.7]) k.cyl("chrome", 0.006, 0.003, x + s * (t / 2 - 0.005), y, z, { axis: "x", sides: 8 });
  }
  const top = ph + 0.02;
  k.box("paint#8b8b84", pw + t * 2, 0.17, depth, 0, top, 0, { bevel: 0.014 });
  k.box("plastic#1c1d1f", 0.34, 0.11, 0.01, 0, top + 0.03, -(depth / 2 + 0.003), { bevel: 0.003 });
  k.box("plastic#1c1d1f", 0.34, 0.11, 0.01, 0, top + 0.03, depth / 2 + 0.003, { bevel: 0.003 });
  k.cyl("glow2#33e06a", 0.012, 0.004, -0.12, top + 0.085, -(depth / 2 + 0.01), { axis: "z", sides: 16 });
  for (let i = 0; i < 8; i++) k.box(i < 3 ? "glow2#33e06a" : "plastic#20402a", 0.014, 0.03, 0.004, -0.06 + i * 0.02, top + 0.07, -(depth / 2 + 0.009), { bevel: 0 });
  k.box("rubber#202123", pw - 0.02, 0.012, 1.3, 0, 0, 0, { bevel: 0.004 });
}

/** Millimetre-wave body scanner: a round glazed booth, open along z, with two masts that swing round inside the glass. */
export function bodyScanner(k: Kit) {
  const [r, h] = [0.93, 2.32];
  k.cyl("paint#50565c", r + 0.1, 0.045, 0, 0, 0, { sides: 64, bevel: 0.01 });
  k.cyl("mat#2b2e31", r - 0.12, 0.006, 0, 0.045, 0, { sides: 56 });
  for (const s of [-1, 1]) k.box("paint#50565c", 0.92, 0.045, 0.5, 0, 0, s * (r + 0.18), { bevel: 0.012 });
  k.cyl("paint#e4e5e3", r + 0.12, 0.2, 0, h - 0.06, 0, { sides: 64, bevel: 0.03 });
  k.cyl("paint#50565c", r + 0.06, 0.03, 0, h - 0.09, 0, { sides: 64 });
  k.cyl("glow6#f4f8ff", 0.2, 0.008, 0, h - 0.099, 0, { sides: 40 });
  // Curved glazing on both sides, 100 degrees each, with an aluminium frame.
  for (const s of [-1, 1]) {
    const arc = (a: number, rr: number, y: number) => [Math.cos(a) * rr * s, y, Math.sin(a) * rr] as const;
    const from = -0.88;
    const steps = 20;
    const glass = new THREE.CylinderGeometry(r, r, h - 0.14, steps, 1, true, s > 0 ? Math.PI / 2 + from : -Math.PI / 2 + from, -from * 2);
    k.geo("glassDark#8fa6b2", glass, new THREE.Matrix4().setPosition(0, h / 2 - 0.02, 0));
    k.geo("glassDark#8fa6b2", glass.clone().scale(-0.985, 1, 0.985).rotateY(Math.PI), new THREE.Matrix4().setPosition(0, h / 2 - 0.02, 0));
    for (const a of [from, -from]) k.at(Math.cos(a) * r * s, 0.04, Math.sin(a) * r, s > 0 ? -a : a, () => k.box("alu", 0.055, h - 0.13, 0.05, 0, 0, 0, { bevel: 0.012 }));
    for (const y of [0.07, h - 0.11]) k.pipe("alu", Array.from({ length: 15 }, (_, i) => arc(from + (i / 14) * -from * 2, r, y)), 0.017, { bend: 0.03, sides: 8 });
  }
  // The scanning masts, parked.
  for (const s of [-1, 1]) k.at(s * Math.cos(0.55) * (r - 0.09), 0.05, Math.sin(0.55) * (r - 0.09) * s, s > 0 ? -0.55 : Math.PI - 0.55, () => k.box("plastic#24272a", 0.07, h - 0.2, 0.13, 0, 0, 0, { bevel: 0.02 }));
  // Yellow foot marks.
  for (const s of [-1, 1]) {
    k.extrude("paint#e8b90c", roundRect(0.1, 0.27, 0.048), 0.002, { bevel: 0, matrix: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-Math.PI / 2, 0, s * -0.12)).setPosition(s * 0.17, 0.0525, 0) });
  }
  k.at(r + 0.24, 0, -0.75, 0, () => {
    k.cyl("paint#50565c", 0.17, 0.02, 0, 0, 0, { sides: 30, bevel: 0.006 });
    k.cyl("alu", 0.024, 1.08, 0, 0.02, 0, { sides: 18 });
    k.box("plastic#1b1c1e", 0.36, 0.3, 0.035, 0, 1.06, 0, { rx: -0.25, bevel: 0.01 });
  });
}

/** The clear bin for bottles, with its lid cut open; bottles inside are added as loose things. */
export function bottleBin(k: Kit) {
  k.box("paint#4a4e52", 0.66, 0.09, 0.66, 0, 0.03, 0, { bevel: 0.01 });
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      k.box("alu", 0.03, 1.02, 0.03, sx * 0.305, 0.1, sz * 0.305, { bevel: 0.004 });
      k.cyl("rubber", 0.025, 0.02, sx * 0.26, 0.012, sz * 0.26, { axis: "x", sides: 12 });
    }
  for (const s of [-1, 1]) {
    k.box("glass#dfeef0", 0.58, 0.92, 0.008, 0, 0.12, s * 0.305, { bevel: 0.001 });
    k.box("glass#dfeef0", 0.008, 0.92, 0.58, s * 0.305, 0.12, 0, { bevel: 0.001 });
    k.box("alu", 0.64, 0.03, 0.03, 0, 1.05, s * 0.305, { bevel: 0.004 });
    k.box("alu", 0.03, 0.03, 0.64, s * 0.305, 1.05, 0, { bevel: 0.004 });
  }
  const lid = roundRect(0.64, 0.64, 0.02);
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.13, 0, Math.PI * 2, true);
  lid.holes.push(hole);
  k.extrude("paint#4a4e52", lid, 0.02, { bevel: 0.003, curveSegments: 24, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 1.09, 0) });
}

/** Belt post: base, post, cassette. Belts are drawn between two of them by `beltBetween`. */
export function stanchion(k: Kit) {
  k.lathe("paint#1d1f22", [[0, 0], [0.165, 0], [0.17, 0.008], [0.165, 0.02], [0.06, 0.034], [0.034, 0.045], [0, 0.045]], 0, 0, 0, { sides: 36 });
  k.cyl("alu", 0.03, 0.86, 0, 0.04, 0, { sides: 24 });
  k.cyl("plastic#1b1c1e", 0.034, 0.085, 0, 0.88, 0, { sides: 24, bevel: 0.006 });
  k.lathe("plastic#1b1c1e", [[0.034, 0], [0.034, 0.012], [0.02, 0.022], [0, 0.024]], 0, 0.965, 0, { sides: 24 });
}

export function beltBetween(k: Kit, a: readonly [number, number], b: readonly [number, number], colour = "#1c3f7a", y = 0.925) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const sag = 0.012 * (length / 2) ** 2;
  const n = 8;
  const g = new THREE.PlaneGeometry(length - 0.06, 0.048, n, 1);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = (p.getX(i) / (length / 2)) ** 2;
    p.setY(i, p.getY(i) - sag * (1 - u));
    uv.setXY(i, p.getX(i), p.getY(i));
  }
  const m = new THREE.Matrix4().makeRotationY(-Math.atan2(b[1] - a[1], b[0] - a[0])).setPosition((a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2);
  k.geo(`fabric${colour}`, g, m);
  k.geo(`fabric${colour}`, g.clone().rotateY(Math.PI), m);
}

/** Posts along a path, 2 m apart at most, joined by belts. */
export function beltLine(k: Kit, points: readonly (readonly [number, number])[], colour?: string) {
  const posts: [number, number][] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.1));
    for (let j = i ? 1 : 0; j <= n; j++) posts.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n]);
  }
  for (const [x, z] of posts) k.at(x, 0, z, 0, () => stanchion(k));
  for (let i = 0; i + 1 < posts.length; i++) beltBetween(k, posts[i]!, posts[i + 1]!, colour);
}

/** What the operator sees: a bag in the usual two-energy colours (organic orange, mixed green, metal blue). */
export const xrayPicture = (seed: number): Draw => (c, w, h) => {
  c.fillStyle = "#f4f6f4";
  c.fillRect(0, 0, w, h);
  c.globalCompositeOperation = "multiply";
  const box = (x: number, y: number, bw: number, bh: number, r: number, colour: string, a: number, turn = 0) => {
    c.save();
    c.translate(x * w, y * h);
    c.rotate(turn);
    c.globalAlpha = a;
    c.fillStyle = colour;
    c.beginPath();
    c.roundRect((-bw * w) / 2, (-bh * h) / 2, bw * w, bh * h, r * w);
    c.fill();
    c.restore();
  };
  const [cx, cy] = [0.5 + (rand(seed) - 0.5) * 0.06, 0.45];
  for (let i = 0; i < 5; i++) box(cx, cy, 0.62 - i * 0.012, 0.66 - i * 0.02, 0.05, "#f2c890", 0.35);
  c.lineWidth = w * 0.006;
  c.strokeStyle = "#3f6fae";
  c.globalAlpha = 0.8;
  c.strokeRect((cx - 0.29) * w, (cy - 0.3) * h, 0.58 * w, 0.6 * h);
  for (const x of [-0.12, 0.12]) box(cx + x, cy, 0.012, 0.62, 0.002, "#2a5aa0", 0.75);
  for (const x of [-0.26, 0.26]) box(cx + x, cy + 0.3, 0.05, 0.07, 0.02, "#274f92", 0.8);
  for (let i = 0; i < 26; i++) box(cx + (rand(seed + i) - 0.5) * 0.46, cy + (rand(seed + i * 3) - 0.5) * 0.46, 0.05 + rand(seed + i * 7) * 0.16, 0.04 + rand(seed + i * 11) * 0.16, 0.02, ["#eda04a", "#e88f3a", "#8dbb62", "#f0b56a"][i % 4]!, 0.22 + rand(seed + i * 5) * 0.2, rand(seed + i * 13) * 3);
  // Shoes, a charger, keys and a laptop.
  box(cx - 0.14, cy + 0.12, 0.2, 0.09, 0.04, "#d57c24", 0.5, 0.3);
  box(cx - 0.1, cy + 0.18, 0.2, 0.09, 0.04, "#d57c24", 0.5, 0.2);
  box(cx + 0.11, cy - 0.06, 0.26, 0.26, 0.012, "#5c9f6d", 0.55, 0.05);
  for (let i = 0; i < 4; i++) box(cx + 0.03 + i * 0.05, cy - 0.12, 0.04, 0.09, 0.004, "#1f4f9c", 0.7, 0.05);
  box(cx + 0.12, cy + 0.02, 0.2, 0.05, 0.004, "#2b62ad", 0.55, 0.05);
  c.globalAlpha = 0.85;
  c.strokeStyle = "#24539b";
  c.lineWidth = w * 0.005;
  c.beginPath();
  for (let i = 0; i <= 60; i++) {
    const a = i * 0.33;
    c.lineTo((cx - 0.14 + Math.cos(a) * (0.03 + i * 0.0004)) * w, (cy - 0.16 + Math.sin(a) * (0.045 + i * 0.0004)) * h);
  }
  c.stroke();
  for (let i = 0; i < 4; i++) box(cx + 0.18 + i * 0.012, cy + 0.2, 0.011, 0.07, 0.002, "#123a7c", 0.8, 0.5 + i * 0.4);
  c.globalCompositeOperation = "source-over";
  c.globalAlpha = 1;
  c.fillStyle = "#20262c";
  c.fillRect(0, h * 0.9, w, h * 0.1);
  for (const [i, colour] of ["#3a7bd5", "#4caf50", "#ffb300", "#8d8f92", "#8d8f92", "#c62828"].entries()) {
    c.fillStyle = colour;
    c.fillRect(w * (0.02 + i * 0.09), h * 0.92, w * 0.075, h * 0.06);
  }
  text(c, "LANE 4   BAG 0317   14:06", w * 0.98, h * 0.95, h * 0.035, { align: "right", weight: 500, colour: "#cfd6dc" });
};
