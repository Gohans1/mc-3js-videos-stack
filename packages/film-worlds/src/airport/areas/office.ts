import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, OUTSIDE, Stage } from "../area";
import type { Kit } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { caseBoard } from "../things/board";
import { newspaper } from "../things/props";
import { panelLamp, serviceDoor, skirting } from "../things/building";
import { document } from "../things/feeds";
import { binders, blind, deskLamp, deskPhone, filingCabinet, keyboard, MONITOR, monitor, mug, PAGE, papers, tileCeiling, workDesk } from "../things/office";
import { taskChair } from "../things/security";
import { screen, text } from "../signs";

export const BUREAU = { width: 5.4, depth: 4.6, height: 2.75, board: [0.06, 1.55, 2.35], desk: [3.1, 0, 1.75] } as const;

export const OFFICE_SPEC: AreaSpec = {
  name: "office",
  room: { min: [0, 0, 0], max: [BUREAU.width, BUREAU.height, BUREAU.depth] },
  eye: [2.4, 1.5, 3],
  spacing: 0.9,
  exposure: { day: 2, sunset: 1.9, night: 1.9 },
  dark: 15,
  live: { centre: [3, -2, -8], radius: 22 },
  outside: { ...OUTSIDE, day: { ...OUTSIDE.day, sky: { ...OUTSIDE.day.sky!, strength: 2.5 } }, night: { sky: { ...OUTSIDE.night.sky!, strength: 0.05 }, spots: [{ at: [13, 7, -18.3], to: [2.7, 1.5, 0], candela: 110, colour: [1, 0.78, 0.5], angle: 0.24 }] } },
};

const { width: W, depth: D, height: H } = BUREAU;

export async function office(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  street(k);
  let threads: (kit: Kit) => void = () => {};
  k.at(BUREAU.board[0], BUREAU.board[1], BUREAU.board[2], Math.PI / 2, () => (threads = caseBoard(k, PAGE.report)));
  stage.piece("Red thread", threads, [...BUREAU.board], Math.PI / 2);
  desk(stage);
  furniture(k);
  return stage.finish(renderer, OFFICE_SPEC, opts);
}

const WINDOWS = [[0.75, 2.35], [3.05, 4.65]] as const;

function shell(k: Kit) {
  k.floor("carpetTile#59605f", 0, 0, W, D, 0);
  tileCeiling(k, 0, 0, W, D, H, "#d6d2c6");
  k.box("wall#b9b3a4", W + 0.4, 0.2, D + 0.4, W / 2, H + 0.1, D / 2, { bevel: 0 });
  panelLamp(k, 1.2, 0.6, 3.3, H - 0.012, 2.1, 7);
  panelLamp(k, 1.2, 0.6, 1.5, H - 0.012, 2.7, 7);
  k.wall("wall#c9c3b2", -0.1, 0, W + 0.1, 0, 0, H + 0.1, 0.24, WINDOWS.map(([a, b]) => ({ u0: a + 0.1, u1: b + 0.1, v0: 0.92, v1: 2.35 })));
  k.wall("wall#c9c3b2", -0.1, D, W + 0.1, D, 0, H + 0.1, 0.12, [{ u0: 4.2, u1: 5.2, v0: 0, v1: 2.15 }]);
  k.wall("wall#c9c3b2", 0, 0, 0, D, 0, H + 0.1, 0.12);
  k.wall("wall#c9c3b2", W, 0, W, D, 0, H + 0.1, 0.12);
  skirting(k, "paint#6b6f70", 0.066, 0.12, 0.066, D, 0.09);
  skirting(k, "paint#6b6f70", W - 0.066, 0.12, W - 0.066, D, 0.09);
  skirting(k, "paint#6b6f70", 0, 0.126, W, 0.126, 0.09);
  skirting(k, "paint#6b6f70", 0, D - 0.066, 4.05, D - 0.066, 0.09);
  serviceDoor(k, 4.6, D, { ry: Math.PI, colour: "#7a6a52", w: 0.92 });
  k.box("wall#b9b3a4", 1.2, H, 0.1, 4.6, 0, D + 0.4, { bevel: 0 });
  for (const [a, b] of WINDOWS) {
    const [c, w] = [(a + b) / 2, b - a];
    k.at(c, 0, 0, 0, () => {
      for (const s of [-1, 1]) k.box("alu#8d9194", 0.05, 1.43, 0.07, s * (w / 2 - 0.025), 0.92, -0.05, { bevel: 0.004 });
      for (const y of [0.92, 2.3]) k.box("alu#8d9194", w - 0.1, 0.05, 0.07, 0, y, -0.05, { bevel: 0.004 });
      k.box("alu#8d9194", 0.045, 1.33, 0.06, 0, 0.97, -0.05, { bevel: 0.004 });
      k.box("glass#d3e2df", w - 0.1, 1.33, 0.008, 0, 0.97, -0.06, { bevel: 0 });
      k.box("laminate#cfcbc0", w + 0.1, 0.03, 0.26, 0, 0.89, 0.09, { bevel: 0.008 });
      k.at(0, 2.33, 0.065, 0, () => blind(k, w - 0.04, 1.33, a < 1 ? 0.55 : 0.62));
    });
    for (let i = 0; i < 16; i++) k.box("paint#dedbd1", 0.05, 0.56, 0.055, c - 0.6 + i * 0.08, 0.16, 0.2, { bevel: 0.018 });
    for (const y of [0.19, 0.67]) k.cyl("paint#dedbd1", 0.018, 1.3, c, y, 0.2, { axis: "x", sides: 14 });
    k.pipe("steel#b1aea6", [[c + 0.66, 0.19, 0.2], [c + 0.72, 0.19, 0.2], [c + 0.72, 0, 0.2]], 0.009, { bend: 0.03 });
  }
}

function street(k: Kit) {
  const z = -19;
  const y0 = -9.5;
  const holes = [];
  for (let f = 0; f < 5; f++) for (let i = 0; i < 9; i++) holes.push({ u0: 1.3 + i * 3.3, u1: 2.7 + i * 3.3, v0: 1.1 + f * 3, v1: 2.75 + f * 3 });
  k.wall("block#9a6f58", -12, z, 19, z, y0, 16, 0.3, holes);
  for (const [i, h] of holes.entries()) {
    const lit = (i * 7) % 5 === 0;
    const x = -12 + (h.u0 + h.u1) / 2;
    k.box(lit ? "glow0.25#ffd79a" : "glassDark#26333b", 1.4, 1.65, 0.01, x, y0 + h.v0, z + 0.05, { bevel: 0 });
    if (!lit) k.box("paint#22282c", 1.4, 1.65, 0.01, x, y0 + h.v0, z - 0.1, { bevel: 0 });
    k.box("paint#d6d2c6", 1.4, 0.05, 0.08, x, y0 + h.v0 + 0.8, z + 0.07, { bevel: 0 });
    k.box("concrete#a9a59a", 1.6, 0.12, 0.25, x, y0 + h.v0 - 0.12, z + 0.16, { bevel: 0.01 });
  }
  k.box("concrete#a9a59a", 31.4, 0.35, 0.6, 3.5, y0 + 16, z + 0.1, { bevel: 0.02 });
  for (const x of [-7, 1, 9, 15]) k.box("block#8f6650", 1.1, 1.5, 0.7, x, y0 + 16.3, z - 1.5, { bevel: 0.02 });
  k.floor("asphalt", -30, z, 36, -0.3, y0);
  k.floor("slab#8f8d87", -30, z, 36, z + 3, y0 + 0.14);
}

function desk(stage: Stage) {
  const k = stage.kit;
  const [x, , z] = BUREAU.desk;
  k.at(x, 0, z, Math.PI, () => {
    workDesk(k, 1.8, 0.85, "#a68a66");
    k.at(0.52, 0.74, -0.18, -0.25, () => monitor(k));
    k.at(0.38, 0.74, 0.18, -0.1, () => keyboard(k));
    k.at(-0.7, 0.74, -0.2, 0.3, () => deskPhone(k));
    k.at(-0.78, 0.74, -0.33, 0, () => {});
    k.at(-0.2, 0.74, 0.1, 0.15, () => papers(k, 5, 4));
    k.at(-0.62, 0.74, 0.18, -0.3, () => papers(k, 9, 14));
    k.at(-0.05, 0.74, -0.25, 0, () => mug(k, "#2f4f3f"));
    k.at(-0.45, 0.74, -0.32, 0.4, () => deskLamp(k, 90));
    k.lathe("steel#8f9496", [[0, 0], [0.036, 0], [0.036, 0.1], [0.034, 0.1], [0.034, 0.004]], 0.1, 0.74, -0.33, { sides: 28 });
    for (const [i, c] of ["#2b5fa3", "#b3221c", "#1b1d20", "#e0b010"].entries()) k.pipe(`plastic${c}`, [[0.1 + Math.sin(i * 2) * 0.012, 0.745, -0.33 + Math.cos(i * 2) * 0.012], [0.1 + Math.sin(i * 2) * 0.032, 0.885 + i * 0.005, -0.33 + Math.cos(i * 2) * 0.03]], 0.0038, { sides: 8 });
    k.box("plastic#22262a", 0.036, 0.045, 0.14, 0.78, 0.74, 0.2, { bevel: 0.01, ry: 0.5 });
    k.box("paint#5e646a", 0.42, 0.55, 0.52, 0.62, 0.05, 0.02, { bevel: 0.005 });
    for (let j = 0; j < 3; j++) k.box("steel", 0.12, 0.012, 0.02, 0.62, 0.2 + j * 0.17, 0.29, { bevel: 0.003 });
    k.at(-0.05, 0, 0.82, Math.PI + 0.2, () => taskChair(k, "#2f2a26"));
  });
  const s = screen(MONITOR.w, MONITOR.h, (c, w, h) => document(c, w, h), { x: x - 0.52 - Math.sin(0.25) * -MONITOR.z, y: 0.74 + MONITOR.y, z: z + 0.18 - Math.cos(0.25) * MONITOR.z, ry: Math.PI - 0.25 }, { lit: 0.9, pxPerM: 1700 });
  stage.add(s.mesh, "Office screen");
  stage.piece("Newspaper", newspaper, [x + 0.62, 0.742, z - 0.02], Math.PI + 0.2);
}

const WHITEBOARD = drawnKey("office_whiteboard", {
  w: 1.16,
  h: 0.86,
  pxPerM: 1100,
  roughness: 0.3,
  draw(c, w, h) {
    c.fillStyle = "#f0efe9";
    c.fillRect(0, 0, w, h);
    const hand = "'Segoe Print', 'Comic Sans MS', cursive";
    const write = (words: string, x: number, y: number, size: number, colour: string, turn = 0) => {
      c.save();
      c.translate(x * w, y * h);
      c.rotate(turn);
      text(c, words, 0, 0, size * h, { colour, weight: 400, font: hand });
      c.restore();
    };
    for (const [x, y, r] of [[0.7, 0.3, 0.2], [0.35, 0.75, 0.16]] as const) {
      const smear = c.createRadialGradient(x * w, y * h, 0, x * w, y * h, r * w);
      smear.addColorStop(0, "rgba(70,90,140,0.09)");
      smear.addColorStop(1, "rgba(70,90,140,0)");
      c.fillStyle = smear;
      c.fillRect(0, 0, w, h);
    }
    write("NIGHT OF THE 9th", 0.05, 0.1, 0.075, "#9c2622", -0.012);
    for (const [i, [at, what]] of ([["02:14", "badge used, gate B"], ["02:20", "camera 7 dark"], ["02:31", "cart leaves hall 2"], ["02:44", "camera 7 back"]] as const).entries()) {
      write(at, 0.05, 0.26 + i * 0.125, 0.062, "#1f3f86", (i % 2 ? 1 : -1) * 0.008);
      write(what, 0.23, 0.262 + i * 0.124, 0.06, "#1f3f86", (i % 3) * 0.006 - 0.008);
    }
    c.strokeStyle = "#9c2622";
    c.lineWidth = h * 0.006;
    c.beginPath();
    c.moveTo(w * 0.62, h * 0.38);
    c.quadraticCurveTo(w * 0.73, h * 0.5, w * 0.62, h * 0.63);
    c.stroke();
    write("24 min ?", 0.7, 0.5, 0.075, "#9c2622", -0.05);
    write("who signs for the cage key?", 0.05, 0.83, 0.058, "#25282c", -0.01);
    write("ask cargo  Mon", 0.66, 0.9, 0.05, "#2c7a45", 0.02);
  },
});

function furniture(k: Kit) {
  for (const [x, ry] of [[2.6, 0.2], [3.6, -0.15]] as const)
    k.at(x, 0, 3.05, ry, () => {
      for (const s of [-1, 1]) k.pipe("steel#7d8285", [[s * 0.24, 0, 0.24], [s * 0.24, 0.44, 0.22], [s * 0.24, 0.44, -0.2], [s * 0.24, 0, -0.24]], 0.011, { bend: 0.03 });
      for (const s of [-1, 1]) k.pipe("steel#7d8285", [[s * 0.24, 0.44, 0.22], [s * 0.24, 0.86, 0.3]], 0.011);
      k.box("fabric#5b4a3a", 0.5, 0.06, 0.47, 0, 0.45, 0, { bevel: 0.022 });
      k.box("fabric#5b4a3a", 0.48, 0.32, 0.045, 0, 0.56, 0.265, { bevel: 0.018, rx: -0.18 });
    });
  for (let i = 0; i < 3; i++) k.at(W - 0.37, 0, 2.55 + i * 0.47, -Math.PI / 2, () => filingCabinet(k, 4, "#6d7467"));
  k.at(W - 0.36, 1.34, 2.36, -Math.PI / 2, () => binders(k, 9, 3));
  const archive = (x: number, y: number, z: number, ry: number, n: number) =>
    k.at(x, y, z, ry, () => {
      k.box("wall#b08e63", 0.33, 0.24, 0.4, 0, 0, 0, { bevel: 0.004 });
      k.box("wall#b99870", 0.345, 0.055, 0.415, 0, 0.2, 0, { bevel: 0.004 });
      k.print(plateKey([`CASE 24/${100 + n}`, "HALVEN INTL"], 0.16, 0.08, "#f2f0e6", "#1b1e21"), 0.16, 0.08, 0, 0.12, 0.2025);
    });
  archive(0.36, 0, 0.75, Math.PI / 2 + 0.1, 4);
  archive(0.38, 0.256, 0.76, Math.PI / 2 - 0.08, 9);
  archive(0.37, 0, 1.18, Math.PI / 2, 12);
  archive(0.36, 0.512, 0.78, Math.PI / 2 + 0.05, 17);
  k.at(1.9, 0, D - 0.24, Math.PI, () => {
    for (const s of [-1, 1]) k.box("wood#8f6b45", 0.025, 2.0, 0.32, s * 0.6, 0, 0, { bevel: 0.002 });
    k.box("paint#7d6a52", 1.2, 2.0, 0.008, 0, 0, -0.15, { bevel: 0 });
    for (const [i, y] of [0.06, 0.45, 0.84, 1.23, 1.62, 1.975].entries()) {
      k.box("wood#8f6b45", 1.18, 0.025, 0.31, 0, y, 0, { bevel: 0.002 });
      if (i < 5) k.at(-0.58, y + 0.025, 0, 0, () => binders(k, [15, 11, 14, 9, 12][i]!, i + 30));
    }
  });
  k.at(0.4, 0, D - 0.45, 0, () => {
    k.lathe("wood#6f5033", [[0.03, 0.02], [0.022, 0.4], [0.028, 1.0], [0.02, 1.6], [0.03, 1.72], [0, 1.76]], 0, 0, 0, { sides: 20 });
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.4;
      k.pipe("wood#6f5033", [[0, 0.24, 0], [Math.cos(a) * 0.2, 0.12, Math.sin(a) * 0.2], [Math.cos(a) * 0.27, 0.012, Math.sin(a) * 0.27]], 0.014, { bend: 0.08 });
      k.pipe("wood#6f5033", [[0, 1.52, 0], [Math.cos(a) * 0.13, 1.56, Math.sin(a) * 0.13], [Math.cos(a) * 0.17, 1.68, Math.sin(a) * 0.17]], 0.01, { bend: 0.05 });
    }
  });
  k.box("paint#f0efe9", 1.2, 0.9, 0.018, W - 0.075, 1.0, 1.2, { ry: -Math.PI / 2, bevel: 0.004 });
  k.at(W - 0.088, 1.45, 1.2, -Math.PI / 2, () => k.print(WHITEBOARD, 1.16, 0.86, 0, 0, 0.001));
  k.box("alu#b5b9bb", 0.6, 0.02, 0.05, W - 0.11, 0.99, 1.2, { ry: -Math.PI / 2, bevel: 0.004 });
}
