import { fbm } from "film-stage/random";
import * as THREE from "three";

import { AIRLINE, airlineMark } from "../flights";
import { type Kit, type Mat, polygon, roundRect } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { pictogram, text } from "../signs";

const NAVY = "laminate#1d3a5c";

export function curtainWall(k: Kit, length: number, h: number, opts: { module?: number; transoms?: readonly number[]; sill?: number; openings?: readonly [number, number, number][]; frame?: Mat; tie?: boolean } = {}) {
  const module = opts.module ?? 1.5;
  const n = Math.round(length / module);
  const w = length / n;
  const frame = opts.frame ?? "paint#5b6165";
  const rows = [0, ...(opts.transoms ?? [2.6]), h];
  const open = (x: number, y: number) => (opts.openings ?? []).some(([a, b, top]) => x > a && x < b && y < top - 0.01);
  for (let i = 0; i <= n; i++) {
    const x = -length / 2 + i * w;
    const foot = Math.max(0, ...(opts.openings ?? []).filter(([a, b]) => x > a + 0.01 && x < b - 0.01).map((o) => o[2]));
    k.box(frame, 0.06, h - foot, 0.16, x, foot, 0.04, { bevel: 0.004 });
    k.box("rubber#1b1c1d", 0.05, h - foot, 0.02, x, foot, -0.05, { bevel: 0.002 });
    k.box(frame, 0.055, h - foot, 0.03, x, foot, -0.075, { bevel: 0.004 });
    if (opts.tie && i % 2 === 0) {
      k.pipe("steel", [[x, 0.4, 0.12], [x, h * 0.35, 0.42], [x, h * 0.65, 0.42], [x, h - 0.3, 0.12]], 0.02, { bend: 0.4 });
      for (const v of [0.35, 0.5, 0.65]) k.cyl("steel", 0.013, 0.32, x, h * v, 0.27, { axis: "z", sides: 12 });
    }
  }
  for (const [r, y] of rows.entries())
    for (let i = 0; i < n; i++) {
      const x = -length / 2 + (i + 0.5) * w;
      if (open(x, y)) continue;
      k.box(frame, w - 0.06, 0.055, 0.13, x, Math.min(y, h - 0.055), 0.025, { bevel: 0.003 });
      const next = rows[r + 1];
      if (next === undefined) continue;
      if (r === 0 && opts.sill) {
        k.box("paint#4b5155", w - 0.06, opts.sill - 0.055, 0.05, x, 0.055, -0.02, { bevel: 0.003 });
        k.box(frame, w - 0.06, 0.05, 0.13, x, opts.sill, 0.025, { bevel: 0.003 });
      }
      const foot = r === 0 && opts.sill ? opts.sill + 0.05 : y + 0.055;
      k.box("glass#cfe2dd", w - 0.07, next - foot, 0.014, x, foot, -0.03, { bevel: 0 });
    }
}

export function slidingDoors(k: Kit, w: number, h: number, gap = 1.2, pane: Mat = "glass#cfe2dd") {
  for (const s of [-1, 1]) k.box("alu", 0.09, h, 0.24, s * (w / 2 - 0.045), 0, 0.05, { bevel: 0.006 });
  k.box("alu", w, 0.26, 0.28, 0, h - 0.26, 0.05, { bevel: 0.008 });
  k.box("plastic#17181a", 0.24, 0.06, 0.05, 0, h - 0.2, 0.21, { bevel: 0.012 });
  k.box("alu", w, 0.008, 0.2, 0, 0, 0.05, { bevel: 0.002 });
  const leaf = w / 4;
  const panes: [number, number][] = [[-w / 2 + leaf / 2, 0], [w / 2 - leaf / 2, 0], [-gap / 2 - leaf / 2, 0.08], [gap / 2 + leaf / 2, 0.08]];
  for (const [x, z] of panes) {
    k.box(pane, leaf - 0.06, h - 0.4, 0.012, x, 0.09, z, { bevel: 0 });
    for (const s of [-1, 1]) k.box("alu", 0.045, h - 0.27, 0.045, x + s * (leaf / 2 - 0.022), 0.01, z, { bevel: 0.004 });
    for (const y of [0.01, h - 0.32]) k.box("alu", leaf, 0.08, 0.045, x, y, z, { bevel: 0.004 });
    k.print(drawnKey("door_dots", { w: 0.9, h: 0.07, roughness: 0.6, draw: (c, pw, ph) => { c.fillStyle = "#eceeed"; c.fillRect(0, 0, pw, ph); c.fillStyle = "#1d3a5c"; for (let i = 0; i < 6; i++) c.fillRect((i + 0.25) * (pw / 6), ph * 0.2, pw / 12, ph * 0.6); } }), leaf - 0.1, 0.05, x, 1.45, z + 0.008);
  }
}

export const DESK = { pitch: 2.4, beltX: -0.72, beltY: 0.24, counterX: 0.42, top: 1, collectorZ: -2.9 } as const;

export function checkinDesk(k: Kit, number: number, kg = "0.0") {
  const { beltX: bx, beltY: by, counterX: cx, top } = DESK;
  k.box("steel", 1.16, 0.1, 0.62, cx, 0, -0.4, { bevel: 0.004 });
  k.box("laminate#e7e7e2", 1.2, top - 0.13, 0.06, cx, 0.1, -0.06, { bevel: 0.004 });
  k.box(NAVY, 0.9, 0.6, 0.012, cx, 0.34, -0.024, { bevel: 0.003 });
  k.print(drawnKey("desk_mark", { w: 0.8, h: 0.24, draw: airlineMark("", "#1d3a5c"), roughness: 0.4 }), 0.8, 0.24, cx, 0.66, -0.0165);
  k.box("steel", 1.24, 0.035, 0.36, cx, top - 0.035, -0.12, { bevel: 0.008 });
  k.box("steel", 1.24, 0.06, 0.03, cx, top - 0.095, 0.05, { bevel: 0.006 });
  for (const s of [-1, 1]) k.box("laminate#e7e7e2", 0.035, top - 0.115, 0.95, cx + s * 0.585, 0.08, -0.52, { bevel: 0.004 });
  k.box("laminate#cdcdc8", 1.13, 0.03, 0.72, cx, 0.74, -0.62, { bevel: 0.005 });
  k.at(cx - 0.12, 0.77, -0.5, Math.PI, () => {
    k.box("plastic#1b1c1e", 0.2, 0.012, 0.16, 0, 0, 0, { bevel: 0.004 });
    k.box("plastic#1b1c1e", 0.05, 0.2, 0.03, 0, 0.01, 0.02);
    k.box("plastic#1b1c1e", 0.5, 0.31, 0.03, 0, 0.12, -0.02, { rx: -0.12, bevel: 0.006 });
    k.print("print_drawn_agent_screen", 0.47, 0.28, 0, 0.283, -0.0365, { rx: 0.12, ry: Math.PI });
    k.box("plastic#26282b", 0.43, 0.018, 0.14, 0, 0, -0.24, { rx: 0.04, bevel: 0.004 });
    k.box("plastic#26282b", 0.06, 0.03, 0.1, 0.31, 0, -0.24, { bevel: 0.012 });
  });
  k.box("plastic#d8d8d3", 0.17, 0.19, 0.26, cx + 0.42, 0.77, -0.44, { bevel: 0.012 });
  k.box("plastic#2b2d30", 0.13, 0.02, 0.03, cx + 0.42, 0.9, -0.575, { bevel: 0.002 });
  k.sheet("paint#f4f4ef", 0.054, 0.16, cx + 0.42, 0.86, -0.605, { rx: -0.5 });
  k.box("plastic#2b2d30", 0.19, 0.14, 0.22, cx - 0.43, 0.77, -0.42, { bevel: 0.01 });
  k.box("plastic#2b2d30", 0.13, 0.05, 0.12, cx - 0.4, top, -0.13, { bevel: 0.01 });
  k.box("glow1.5#58d6ff", 0.09, 0.003, 0.07, cx - 0.4, top + 0.051, -0.13, { bevel: 0 });
  for (let i = 0; i < 4; i++) k.box(i % 2 ? "paint#f2f1ea" : "paint#dfe6ee", 0.21, 0.003, 0.29, cx + 0.12 + i * 0.006, 0.77 + i * 0.003, -0.84 - i * 0.004, { ry: 0.2 - i * 0.05, bevel: 0 });
  k.box("plastic#202225", 0.05, 0.03, 0.2, cx - 0.45, 0.77, -0.72, { bevel: 0.012 });
  k.cyl("steel", 0.014, 0.16, cx - 0.52, top, -0.02, { sides: 14 });
  k.box("plastic#141517", 0.2, 0.09, 0.05, cx - 0.52, top + 0.15, -0.02, { bevel: 0.008 });
  const weight = drawnKey(`kg_${kg}`, { w: 0.17, h: 0.06, lit: 1.6, pxPerM: 2400, draw: (c, w, h) => { c.fillStyle = "#04100a"; c.fillRect(0, 0, w, h); text(c, `${kg} kg`, w * 0.94, h * 0.55, h * 0.78, { align: "right", colour: "#4dff9a", weight: 700, font: "Consolas, monospace" }); } });
  for (const s of [1, -1]) k.print(weight, 0.17, 0.06, cx - 0.52, top + 0.195, -0.02 + s * 0.026, { ry: s > 0 ? 0 : Math.PI });
  for (const [z0, z1, y0, y1] of [[0.12, -1.02, by, by], [-1.08, -2.38, by + 0.01, 0.52]] as const) {
    const l = Math.hypot(z0 - z1, y1 - y0);
    k.with(new THREE.Matrix4().makeRotationX(Math.atan2(y1 - y0, z0 - z1)).setPosition(bx, y0, z0), () => {
      k.box("rubber#1a1b1d", 0.56, 0.008, l - 0.04, 0, -0.008, -l / 2, { bevel: 0.002 });
      for (let i = 1; i < l / 0.05; i++) k.box("rubber#232426", 0.55, 0.0025, 0.008, 0, 0, -i * 0.05, { bevel: 0 });
      for (const z of [-0.03, -l + 0.03]) k.cyl("steel", 0.03, 0.56, 0, -0.035, z, { axis: "x", sides: 16 });
      for (const s of [-1, 1]) {
        k.box("steel", 0.05, 0.2, l, s * 0.31, -0.16, -l / 2, { bevel: 0.006 });
        k.box("steel", 0.02, 0.1, l, s * 0.325, 0.04, -l / 2, { bevel: 0.005 });
      }
      k.box("steel", 0.57, 0.12, 0.01, 0, -0.16, 0, { bevel: 0.003 });
      k.box("paint#33373b", 0.5, 0.1, l - 0.2, 0, -0.17, -l / 2);
    });
  }
  for (const [x, z] of [[-0.29, 0.02], [0.29, 0.02], [-0.29, -0.96], [0.29, -0.96], [-0.29, -1.2], [0.29, -1.2], [-0.29, -2.3], [0.29, -2.3]] as const) k.box("steel", 0.05, z < -2 ? 0.34 : 0.1, 0.05, bx + x, 0, z, { bevel: 0.004 });
  k.print("print_hazard", 0.5, 0.05, bx, 0.12, 0.128);
  staffSide(k, cx, number);
  k.print(plateKey(["MAX 32 kg", "one bag at a time"], 0.26, 0.1, "#f0efe9", "#8c1b1b"), 0.26, 0.1, bx + 0.336, 0.22, -0.3, { ry: Math.PI / 2 });
  k.print(plateKey(String(number).padStart(2, "0"), 0.16, 0.12, "#f2f2ee", "#16304f"), 0.16, 0.12, cx + 0.46, 0.85, -0.028);
}

function staffSide(k: Kit, cx: number, number: number) {
  const turn = ((number * 7) % 5) / 5;
  k.box("laminate#cdcdc8", 0.38, 0.56, 0.5, cx + 0.36, 0.14, -0.5, { bevel: 0.004 });
  for (let i = 0; i < 3; i++) {
    k.box("laminate#dcdcd6", 0.36, 0.17, 0.016, cx + 0.36, 0.16 + i * 0.18, -0.758, { bevel: 0.003 });
    k.box("steel", 0.12, 0.012, 0.018, cx + 0.36, 0.27 + i * 0.18, -0.77, { bevel: 0.004 });
  }
  k.box("plastic#1d1f21", 0.18, 0.4, 0.42, cx - 0.42, 0.14, -0.34, { bevel: 0.006 });
  k.box("glow1.2#7ab8ff", 0.006, 0.006, 0.003, cx - 0.42, 0.48, -0.552, { bevel: 0 });
  for (const [dx, r] of [[-0.24, 0.0045], [-0.2, 0.0035], [-0.17, 0.005]] as const) k.pipe("rubber#141516", [[cx + dx, 0.75, -0.12], [cx + dx - 0.03, 0.5 - turn * 0.12, -0.14], [cx - 0.36, 0.28 + dx * 0.3, -0.12]], r, { bend: 0.09, sides: 8 });
  k.box("plastic#26282b", 0.3, 0.05, 0.06, cx - 0.1, 0.62, -0.11, { bevel: 0.004 });
  for (let i = 0; i < 3; i++) k.box("plastic#e9e9e4", 0.05, 0.035, 0.035, cx - 0.2 + i * 0.085, 0.627, -0.155, { bevel: 0.004 });
  k.pipe("steel", [[cx - 0.28, 0.24, -0.4], [cx + 0.12, 0.24, -0.4]], 0.012, { sides: 12 });
  k.box("paint#efeeea", 0.15, 0.206, 0.0015, cx - 0.32 + turn * 0.12, 0.772, -0.0915, { rz: 0.02 - turn * 0.05, bevel: 0 });
  k.print(drawnKey("desk_notes", { w: 0.2, h: 0.28, pxPerM: 1400, roughness: 0.7, draw: (c, w, h) => {
    c.fillStyle = "#f1f0ea";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#8c1b1b";
    c.fillRect(0, 0, w, h * 0.13);
    text(c, "ASK EVERY PASSENGER", w / 2, h * 0.07, h * 0.055, { align: "center", max: w * 0.9 });
    for (const [i, l] of ["Did you pack this bag yourself?", "Any batteries or power banks?", "Any liquids in hand baggage?", "Fragile or oversize item?", "Passport valid six months?", "Bag over 32 kg: repack, no exception"].entries()) text(c, `${i + 1}. ${l}`, w * 0.07, h * (0.24 + i * 0.115), h * 0.042, { colour: "#23282c", weight: 500, max: w * 0.86 });
  } }), 0.142, 0.198, cx - 0.32 + turn * 0.12, 0.875, -0.0935, { ry: Math.PI, rz: turn * 0.05 - 0.02 });
  k.sheet("paint#f3dc6b", 0.075, 0.075, cx + 0.02, 0.91, -0.0925, { ry: Math.PI, rz: 0.06 });
  k.sheet("paint#f3dc6b", 0.075, 0.075, cx + 0.13, 0.86 + turn * 0.04, -0.0925, { ry: Math.PI, rz: -0.09 });
  k.cyl("paint#f1f0ea", 0.055, 0.056, cx + 0.42, 0.965, -0.4, { axis: "x", sides: 28 });
  k.cyl("steel", 0.012, 0.062, cx + 0.42, 0.965, -0.4, { axis: "x", sides: 14 });
  if (number % 2) {
    k.cyl("plastic#3f6f93", 0.034, 0.17, cx - 0.5, 0.77, -0.86, { sides: 24 });
    k.cyl("plastic#e9ecec", 0.022, 0.03, cx - 0.5, 0.94, -0.86, { sides: 20 });
  }
  if (number % 3 === 0) k.box("paint#a5855c", 0.3, 0.18, 0.22, cx + 0.02, 0.1, -0.24, { ry: 0.12, bevel: 0.003 });
}

export function kiosk(k: Kit) {
  k.box("steel", 0.6, 0.02, 0.5, 0, 0, 0, { bevel: 0.006 });
  k.box(NAVY, 0.5, 0.9, 0.3, 0, 0.02, -0.04, { bevel: 0.02 });
  k.box("laminate#e7e7e2", 0.44, 0.7, 0.012, 0, 0.12, 0.114, { bevel: 0.003 });
  k.with(new THREE.Matrix4().makeRotationX(-0.3).setPosition(0, 0.92, 0), () => {
    k.box(NAVY, 0.52, 0.62, 0.12, 0, 0, -0.02, { bevel: 0.018 });
    k.box("gloss#0f1012", 0.44, 0.38, 0.008, 0, 0.19, 0.042, { bevel: 0.002 });
    k.print("print_drawn_kiosk", 0.4, 0.34, 0, 0.38, 0.0475);
    k.box("plastic#2b2d30", 0.13, 0.03, 0.05, -0.13, 0.11, 0.05, { bevel: 0.006 });
    k.box("glow1.5#58ff9a", 0.09, 0.004, 0.003, -0.13, 0.145, 0.05, { bevel: 0 });
    k.box("plastic#2b2d30", 0.14, 0.05, 0.03, 0.12, 0.09, 0.05, { bevel: 0.006 });
    k.box("rubber#050505", 0.1, 0.012, 0.004, 0.12, 0.11, 0.066, { bevel: 0 });
  });
  k.box("steel", 0.5, 0.02, 0.26, 0, 0.9, 0.16, { bevel: 0.006 });
  k.box("plastic#2b2d30", 0.1, 0.03, 0.09, 0.14, 0.92, 0.2, { rx: 0.2, bevel: 0.005 });
}

export function trolley(k: Kit, colour = "#c9ccce") {
  const m = `alu${colour}`;
  for (const s of [-1, 1]) {
    k.pipe(m, [[s * 0.2, 0.17, 0.5], [s * 0.28, 0.2, -0.3], [s * 0.27, 0.98, -0.5]], 0.016, { bend: 0.1, sides: 12 });
    k.cyl("rubber", 0.075, 0.035, s * 0.29, 0.075, -0.38, { axis: "x", sides: 24 });
    k.cyl("plastic#b8babc", 0.04, 0.04, s * 0.29, 0.075, -0.38, { axis: "x", sides: 18 });
    k.box(m, 0.03, 0.15, 0.05, s * 0.265, 0.07, -0.36, { bevel: 0.004 });
    k.pipe(m, [[s * 0.25, 0.52, -0.37], [s * 0.25, 0.54, -0.16], [s * 0.2, 0.72, -0.16]], 0.007, { bend: 0.03, sides: 8 });
  }
  k.cyl("rubber", 0.06, 0.04, 0, 0.06, 0.46, { axis: "x", sides: 22 });
  k.box(m, 0.07, 0.1, 0.05, 0, 0.08, 0.46, { bevel: 0.006 });
  for (let i = 0; i < 7; i++) k.pipe(m, [[-0.24 + i * 0.012, 0.19 - i * 0.002, -0.25 + i * 0.12], [0.24 - i * 0.012, 0.19 - i * 0.002, -0.25 + i * 0.12]], 0.007, { sides: 8 });
  k.pipe(m, [[-0.2, 0.17, 0.5], [-0.17, 0.3, 0.54], [0.17, 0.3, 0.54], [0.2, 0.17, 0.5]], 0.013, { bend: 0.04, sides: 10 });
  k.pipe("rubber#1b1c1e", [[-0.27, 0.99, -0.5], [0.27, 0.99, -0.5]], 0.018, { sides: 14 });
  k.pipe("plastic#b51d1d", [[-0.24, 0.96, -0.56], [0.24, 0.96, -0.56]], 0.009, { sides: 10 });
  k.box(NAVY, 0.42, 0.24, 0.012, 0, 0.62, -0.395, { rx: 0.24, bevel: 0.004 });
  for (let i = 0; i < 5; i++) k.pipe(m, [[-0.24 + i * 0.12, 0.53, -0.37], [-0.24 + i * 0.12, 0.54, -0.16], [-0.2 + i * 0.1, 0.72, -0.16]], 0.004, { bend: 0.02, sides: 6 });
  k.pipe(m, [[-0.2, 0.72, -0.16], [0.2, 0.72, -0.16]], 0.007, { sides: 8 });
}

export const SEAT = { pitch: 0.6, height: 0.44 } as const;

export function beamSeats(k: Kit, seats: number, colour = "#1f3f63", opts: { table?: boolean; skin?: "leather" | "fabric" } = {}) {
  const p = SEAT.pitch;
  const l = seats * p;
  const skin = `${opts.skin ?? "leather"}${colour}`;
  k.box("alu", l + 0.1, 0.05, 0.08, 0, 0.31, -0.02, { bevel: 0.008 });
  const legs = Math.max(2, Math.ceil(seats / 2.5));
  for (let i = 0; i < legs; i++) {
    const x = -l / 2 + p * 0.5 + (i / (legs - 1)) * (l - p);
    k.extrude("alu", polygon([[-0.3, 0], [-0.25, 0], [-0.06, 0.25], [0.03, 0.25], [0.27, 0], [0.32, 0], [0.32, 0.018], [0.07, 0.31], [-0.1, 0.31], [-0.3, 0.018]]), 0.05, { bevel: 0.006, matrix: new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(x, 0, 0) });
    for (const z of [-0.28, 0.3]) k.cyl("rubber", 0.028, 0.012, x, 0, z, { sides: 16 });
  }
  for (let i = 0; i < seats; i++)
    k.at(-l / 2 + p * (i + 0.5), 0, 0, 0, () => {
      if (opts.table && i === seats - 1) {
        k.box("laminate#d9d8d2", p - 0.08, 0.03, 0.48, 0, 0.4, 0.02, { bevel: 0.012 });
        return;
      }
      cushion(k, skin);
    });
  for (let i = 0; i <= seats; i++) {
    const x = -l / 2 + p * i;
    k.pipe("alu", [[x, 0.33, -0.08], [x, 0.63, -0.12], [x, 0.645, 0.2], [x, 0.36, 0.1]], 0.013, { bend: 0.06, sides: 12 });
    k.box("plastic#17181a", 0.05, 0.028, 0.29, x, 0.645, 0.04, { bevel: 0.011 });
  }
}

function cushion(k: Kit, skin: Mat) {
  const w = 0.5;
  const line: [number, number][] = [[0.3, 0.405], [0.29, 0.43], [0.24, 0.443], [0.1, 0.432], [-0.08, 0.418], [-0.16, 0.425], [-0.205, 0.47], [-0.225, 0.56], [-0.255, 0.72], [-0.29, 0.86], [-0.3, 0.885]];
  const across = 24;
  const curve = new THREE.CatmullRomCurve3(line.map(([z, y]) => new THREE.Vector3(0, y, z)));
  const rows = 64;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const t = 0.032;
  const ring = across * 2 + 2;
  for (let j = 0; j <= rows; j++) {
    const at = curve.getPointAt(j / rows);
    const d = curve.getTangentAt(j / rows);
    const n = new THREE.Vector3(0, d.z, -d.y).multiplyScalar(-1);
    if (n.y < 0 && j < rows / 2) n.negate();
    const seam = Math.min(1, Math.abs(((j / rows) * 5 + 0.5) % 1 - 0.5) * 14);
    const end = Math.sin(Math.min(1, Math.min(j, rows - j) / 3) * (Math.PI / 2));
    for (let i = 0; i < ring; i++) {
      const front = i <= across;
      const u = front ? i / across : 1 - (i - across - 1) / across;
      const x = (u - 0.5) * w;
      const edge = Math.sqrt(Math.max(0, 1 - Math.abs(u * 2 - 1) ** 6));
      const v = j / rows;
      const sat = Math.exp(-(((u - 0.5) / 0.3) ** 2)) * (Math.exp(-(((v - 0.24) / 0.13) ** 2)) * 0.011 + Math.exp(-(((v - 0.66) / 0.14) ** 2)) * 0.007);
      const crease = (Math.abs(fbm(u * 5, v * 34, 3, 17) - 0.5) * 2) ** 0.6 * (0.0014 + 0.0035 * Math.exp(-(((v - 0.42) / 0.07) ** 2)));
      const puff = front ? edge * end * (t * (0.62 + 0.38 * seam) - sat - crease) : -t * 0.35 * edge * end;
      position.push(x, at.y + n.y * puff, at.z + n.z * puff);
      uv.push(x + (front ? 0 : 0.6), (j / rows) * 0.95);
    }
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < ring; i++) {
      const [a, b] = [j * ring + i, j * ring + ((i + 1) % ring)];
      index.push(a, b, a + ring, b, b + ring, a + ring);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  if (g.getAttribute("normal").getY(rows * 0.25 * ring + across / 2) < 0) {
    for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1]!, index[i]!];
    g.setIndex(index);
    g.computeVertexNormals();
  }
  k.geo(skin, g);
  for (const s of [-1, 1]) k.box("alu", 0.03, 0.07, 0.2, s * 0.14, 0.345, -0.02, { bevel: 0.004 });
}

export function lightBox(k: Kit, key: string, w = 1.2, h = 1.8) {
  k.box("alu#3a3f44", w + 0.12, h + 0.3, 0.2, 0, 0.06, 0, { bevel: 0.012 });
  k.box("steel", w + 0.2, 0.06, 0.4, 0, 0, 0, { bevel: 0.006 });
  for (const s of [1, -1]) k.print(key, w, h, 0, 0.06 + h / 2 + 0.18, s * 0.102, { ry: s > 0 ? 0 : Math.PI });
}

export function terminalPrints() {
  drawnKey("agent_screen", { w: 0.47, h: 0.28, lit: 0.95, pxPerM: 2200, draw: agentScreen });
  drawnKey("kiosk", { w: 0.4, h: 0.34, lit: 1.1, pxPerM: 1800, draw: kioskScreen });
}

const agentScreen = (c: CanvasRenderingContext2D, w: number, h: number) => {
  c.fillStyle = "#e9edf0";
  c.fillRect(0, 0, w, h);
  c.fillStyle = AIRLINE.navy;
  c.fillRect(0, 0, w, h * 0.09);
  text(c, "NW 0412   KESTREL BAY   14:35   GATE 12", w * 0.02, h * 0.05, h * 0.05);
  for (let r = 0; r < 24; r++)
    for (let s = 0; s < 6; s++) {
      c.fillStyle = (r * 7 + s * 5) % 4 ? "#7e8c98" : "#79b98a";
      c.fillRect(w * (0.04 + r * 0.038), h * (0.18 + s * 0.05 + (s > 2 ? 0.04 : 0)), w * 0.03, h * 0.038);
    }
  for (let i = 0; i < 6; i++) {
    c.fillStyle = i % 2 ? "#f7f8f9" : "#dde3e8";
    c.fillRect(w * 0.02, h * (0.58 + i * 0.06), w * 0.62, h * 0.058);
    text(c, ["ARLEN, M", "BOYCE, T", "CARDEW, I", "DORAN, P", "ELLERY, S", "FINCH, R"][i]!, w * 0.03, h * (0.612 + i * 0.06), h * 0.04, { colour: "#26313b", weight: 500 });
    text(c, `${12 + i}${"ACDF"[i % 4]}   ${i % 3} bag`, w * 0.4, h * (0.612 + i * 0.06), h * 0.04, { colour: "#26313b", weight: 500 });
  }
  c.fillStyle = "#2f7a4f";
  c.fillRect(w * 0.7, h * 0.78, w * 0.26, h * 0.14);
  text(c, "PRINT TAG", w * 0.83, h * 0.855, h * 0.055, { align: "center" });
};

const kioskScreen = (c: CanvasRenderingContext2D, w: number, h: number) => {
  c.fillStyle = "#f2f5f7";
  c.fillRect(0, 0, w, h);
  c.fillStyle = AIRLINE.navy;
  c.fillRect(0, 0, w, h * 0.2);
  text(c, "Check in here", w * 0.06, h * 0.1, h * 0.095);
  for (const [i, words] of ["Scan passport", "Booking code", "Print bag tag"].entries()) {
    c.fillStyle = i === 0 ? AIRLINE.gold : "#1f4a75";
    c.beginPath();
    c.roundRect(w * 0.06, h * (0.27 + i * 0.225), w * 0.88, h * 0.18, h * 0.02);
    c.fill();
    text(c, words, w * 0.28, h * (0.365 + i * 0.225), h * 0.085, { colour: i === 0 ? "#15202b" : "#ffffff" });
    pictogram[["person", "plane", "bag"][i]!]!(c, w * 0.16, h * (0.36 + i * 0.225), h * 0.13, i === 0 ? "#15202b" : "#ffffff");
  }
};

export function planter(k: Kit, w: number, d: number, h = 0.5) {
  k.extrude("laminate#e2e1dc", roundRect(w, d, 0.06), h, { bevel: 0.01, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, h / 2, 0) });
  k.box("asphalt#3a2c20", w - 0.1, 0.02, d - 0.1, 0, h - 0.004, 0, { bevel: 0.005 });
}

export function bagSizer(k: Kit) {
  const [w, h, d] = [0.45, 0.56, 0.25];
  for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) k.box("steel", 0.025, h + 0.28, 0.025, x * 1.06, 0, z * 1.1, { bevel: 0.004 });
  for (const y of [0.28, 0.56, 0.82]) {
    for (const z of [-d / 2, d / 2]) k.box("steel", w * 1.06, 0.02, 0.012, 0, y, z * 1.1, { bevel: 0.003 });
    for (const x of [-w / 2, w / 2]) k.box("steel", 0.012, 0.02, d * 1.1, x * 1.06, y, 0, { bevel: 0.003 });
  }
  k.box("laminate#1d3a5c", w * 1.06, 0.03, d * 1.1, 0, 0.25, 0, { bevel: 0.004 });
  k.box("steel", 0.56, 0.02, 0.36, 0, 0, 0, { bevel: 0.006 });
  k.box("paint#1d3a5c", 0.5, 0.6, 0.02, 0, 0.84, -d * 0.55, { bevel: 0.006 });
  k.print(drawnKey("bag_sizer", { w: 0.48, h: 0.56, pxPerM: 900, draw: (c, pw, ph) => {
    c.fillStyle = "#1d3a5c";
    c.fillRect(0, 0, pw, ph);
    pictogram.bag!(c, pw / 2, ph * 0.33, ph * 0.42, "#ffffff");
    text(c, "Does your bag fit?", pw / 2, ph * 0.68, ph * 0.085, { align: "center", weight: 700 });
    text(c, "56 x 45 x 25 cm", pw / 2, ph * 0.81, ph * 0.065, { align: "center", colour: AIRLINE.gold });
  } }), 0.48, 0.56, 0, 1.14, -d * 0.55 + 0.0115);
}
