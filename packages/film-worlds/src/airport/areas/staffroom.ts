import * as THREE from "three";

import { type AreaSpec, type BuildOptions, Stage } from "../area";
import { AIRLINE } from "../flights";
import type { Kit } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { screen, text } from "../signs";
import { fireExtinguisher, panelLamp, serviceDoor, skirting, sprinkler } from "../things/building";
import { clipboard, notice, paperCup, radio, shoes, wasteBin, wornFloor } from "../things/clutter";
import { cupStack } from "../things/galley";
import { mug, papers, tileCeiling, workDesk } from "../things/office";
import { earDefenders, newspaper } from "../things/props";
import { type LaySoft, softGoods } from "../things/soft";
import { pinBoard, sofa, vendingMachine, waterCooler } from "../things/breakroom";
import { cartonStack } from "../things/goods";
import { plainChair } from "./interview";

export const STAFF = { width: 9, depth: 6.5, height: 2.7, locker: { w: 0.3, d: 0.48, h: 1.8, count: 14, z0: 0.9 }, table: [5.2, 3.1] } as const;

export const STAFF_SPEC: AreaSpec = {
  name: "staffroom",
  room: { min: [0, 0, 0], max: [STAFF.width, STAFF.height, STAFF.depth] },
  eye: [4, 1.6, 4.6],
  near: 0.03,
  spacing: 1.2,
  exposure: 1.8,
  outside: { day: { ambient: [0.03, 0.033, 0.036] } },
};

const { width: W, depth: D, height: H, locker: L, table: [TX, TZ] } = STAFF;
const DOOR = "paint#5b7f9c";

export async function staffroom(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}) {
  const stage = new Stage();
  const k = stage.kit;
  const lay = await softGoods();
  shell(k);
  lockers(stage, lay);
  bench(k, lay);
  briefing(stage, lay);
  kitchen(k);
  middle(k);
  rest(k);
  return stage.finish(renderer, STAFF_SPEC, opts);
}

function shell(k: Kit) {
  k.floor("rubber#7b827f", 0, 0, W, D, 0);
  tileCeiling(k, 0, 0, W, D, H);
  for (const x of [1.8, 4.8, 7.8]) for (const z of [1.8, 4.8]) panelLamp(k, 0.58, 1.16, x, H, z, 11);
  k.box("wall#dcdad0", W + 0.4, H, 0.2, W / 2, 0, -0.1, { bevel: 0 });
  k.box("wall#dcdad0", 0.2, H, D, -0.1, 0, D / 2, { bevel: 0 });
  k.box("wall#dcdad0", 0.2, H, D, W + 0.1, 0, D / 2, { bevel: 0 });
  k.wall("wall#dcdad0", 0, D + 0.1, W, D + 0.1, 0, H, 0.2, [{ u0: 6.2, u1: 7.3, v0: 0, v1: 2.12 }]);
  k.box("wall#8ea3af", W, 1.12, 0.003, W / 2, 0, 0.0015, { bevel: 0 });
  k.box("wall#8ea3af", 0.003, 1.12, D, W - 0.0015, 0, D / 2, { bevel: 0 });
  k.box("wall#8ea3af", 0.003, 1.12, D, 0.0015, 0, D / 2, { bevel: 0 });
  k.box("wall#8ea3af", 6.15, 1.12, 0.003, 3.075, 0, D - 0.0015, { bevel: 0 });
  k.box("wall#8ea3af", W - 7.35, 1.12, 0.003, (W + 7.35) / 2, 0, D - 0.0015, { bevel: 0 });
  for (const [x, z, l, along] of [[W / 2, 0.006, W, 0], [W - 0.006, D / 2, D, 1], [0.006, D / 2, D, 1], [3.075, D - 0.006, 6.15, 0]] as const) k.box("wood#9a7a52", along ? 0.022 : l, 0.09, along ? l : 0.022, x, 1.1, z, { bevel: 0.005 });
  skirting(k, "rubber#2f3335", 0, 0.012, W, 0.012, 0.1);
  skirting(k, "rubber#2f3335", W - 0.012, 0, W - 0.012, D, 0.1);
  serviceDoor(k, 6.75, D + 0.04, { ry: Math.PI, w: 1, colour: "#6d7a82", vision: true });
  k.box("wall#c9c7bd", 2.6, 2.7, 0.1, 6.75, 0, D + 1.9);
  k.at(7.75, 0, D - 0.02, Math.PI, () => fireExtinguisher(k));
  k.print("print_exit", 0.6, 0.2, 6.75, 2.32, D - 0.004, { ry: Math.PI });
  for (const x of [3.3, 6.3]) sprinkler(k, x, H, 3.3);
  k.pipe("paint#d9d8d2", [[0.02, 2.44, D - 0.25], [W - 0.02, 2.44, D - 0.25]], 0.09, { sides: 24 });
  for (const x of [1.5, 4.5, 7.5]) k.box("steel", 0.03, 0.2, 0.2, x, 2.4, D - 0.25, { bevel: 0.003 });
  wornFloor(k, 0.6, 0.6, W - 0.5, D - 0.3, 93, 1);
}

function lockers(stage: Stage, lay: LaySoft) {
  const k = stage.kit;
  const l = L.count * L.w;
  const mid = L.z0 + l / 2;
  k.box("rubber#2b2e30", L.d - 0.04, 0.1, l, L.d / 2, 0, mid, { bevel: 0.003 });
  for (let i = 0; i <= L.count; i++) k.box("paint#8b9296", L.d - 0.02, L.h, 0.012, (L.d - 0.02) / 2, 0.1, L.z0 + i * L.w, { bevel: 0.001 });
  k.box("paint#8b9296", 0.01, L.h, l, 0.01, 0.1, mid, { bevel: 0 });
  for (const y of [0.1, 1.6, 0.1 + L.h - 0.01]) k.box("paint#8b9296", L.d - 0.02, 0.012, l, (L.d - 0.02) / 2, y, mid, { bevel: 0.001 });
  k.with(new THREE.Matrix4().makeTranslation(L.d / 2, 0.1 + L.h + 0.07, mid).multiply(new THREE.Matrix4().makeRotationZ(-0.32)), () => k.box("paint#8b9296", L.d + 0.02, 0.012, l, 0, 0, 0, { bevel: 0.002 }));
  const open: Record<number, number> = { 5: 1.75, 9: 0.12 };
  for (let i = 0; i < L.count; i++) {
    stage.piece(`Locker door ${i + 1}`, (p) => {
      p.box(DOOR, 0.018, L.h - 0.03, L.w - 0.016, 0.009, 0.015, -L.w / 2, { bevel: 0.003 });
      for (const y of [0.2, 1.52]) for (let v = 0; v < 4; v++) p.box("rubber#15181a", 0.002, 0.006, 0.14, 0.0185, y + v * 0.03, -L.w / 2, { bevel: 0 });
      p.box("chrome", 0.012, 0.09, 0.022, 0.022, 0.95, -L.w + 0.045, { bevel: 0.004 });
      p.print(plateKey(String(i + 41), 0.06, 0.03, "#e9e6dd", "#22262a"), 0.06, 0.03, 0.0186, 1.66, -L.w / 2, { ry: Math.PI / 2 });
      if (!(i in open) && i % 4 !== 3) {
        p.box("steel#c29a3d", 0.016, 0.03, 0.026, 0.034, 0.885, -L.w + 0.045, { bevel: 0.004 });
        p.pipe("chrome", [[0.034, 0.912, -L.w + 0.037], [0.034, 0.935, -L.w + 0.037], [0.034, 0.935, -L.w + 0.053], [0.034, 0.912, -L.w + 0.053]], 0.0025, { bend: 0.008, sides: 8 });
      }
      if (i === 2) p.print(plateKey(["FC HALVEN", "till I die"], 0.1, 0.06, "#a81b1b", "#ffffff"), 0.1, 0.06, 0.0188, 1.36, -L.w / 2 - 0.02, { ry: Math.PI / 2 });
    }, [L.d - 0.02, 0.1, L.z0 + (i + 1) * L.w - 0.008], -(open[i] ?? 0));
  }
  k.at(L.d / 2, 0, L.z0 + 5.5 * L.w, 0, () => {
    k.at(0.04, 1.55, 0, Math.PI / 2, () => k.with(new THREE.Matrix4().makeScale(0.72, 1.2, 1), () => lay(k, "vest_hung_askew", "fabric#1f3a5c")));
    k.at(0, 0.112, 0, Math.PI / 2, () => shoes(k, "#201d1b"));
    k.box("fabric#2b2e33", 0.32, 0.16, 0.2, 0, 1.612, 0, { bevel: 0.05 });
  });
}

function bench(k: Kit, lay: LaySoft) {
  k.at(1.42, 0, 3, Math.PI / 2, () => {
    for (const x of [-1.5, 0, 1.5]) {
      k.box("steel#777c7f", 0.04, 0.4, 0.04, x, 0, 0, { bevel: 0.004 });
      k.box("steel#777c7f", 0.04, 0.04, 0.34, x, 0, 0, { bevel: 0.004 });
      k.box("steel#777c7f", 0.04, 0.03, 0.34, x, 0.39, 0, { bevel: 0.004 });
    }
    for (const z of [-0.13, -0.043, 0.043, 0.13]) k.box("wood#b08c5a", 3.4, 0.028, 0.075, 0, 0.42, z, { bevel: 0.006 });
    k.at(0.9, 0, 0.05, 0.3, () => shoes(k, "#2a2420"));
    k.at(-0.7, 0.449, 0, 0, () => lay(k, "vest_bench", "fabric#c9d62b"));
    k.at(0.1, 0.448, 0, 0.5, () => earDefenders(k));
  });
}

function briefing(stage: Stage, lay: LaySoft) {
  const k = stage.kit;
  const names = ["DORAN", "OKAFOR", "LINDQVIST", "REYES", "PATEL", "NOVAK", "HASSAN", "BRANDT"];
  k.print(drawnKey("shift_board", { w: 1.8, h: 1.1, pxPerM: 700, roughness: 0.25, draw: (c, w, h) => {
    c.fillStyle = "#f3f4f3";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#20497a";
    c.fillRect(0, 0, w, h * 0.12);
    text(c, "RAMP TEAM B    LATE SHIFT 13:30 - 22:00", w * 0.03, h * 0.065, h * 0.055, { weight: 700 });
    c.strokeStyle = "#8f979c";
    c.lineWidth = 2;
    for (let i = 0; i <= names.length; i++) {
      const y = h * (0.2 + i * 0.096);
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
      if (i === names.length) break;
      text(c, names[i]!, w * 0.03, y + h * 0.05, h * 0.05, { colour: "#1b2024" });
      for (let j = 0; j < 4; j++) {
        c.fillStyle = ["#d95b43", "#3f8f5a", "#e0b32a", "#4a7fb5"][(i * 3 + j * 5) % 4]!;
        if ((i + j * 2) % 3) c.fillRect(w * (0.33 + j * 0.17), y + h * 0.016, w * 0.13, h * 0.066);
        text(c, ["NW 0412", "NW 0418", "SA 2207", "HV 0091", "BREAK", "BELT 3"][(i + j * 2) % 6]!, w * (0.395 + j * 0.17), y + h * 0.05, h * 0.036, { align: "center", colour: (i + j * 2) % 3 ? "#ffffff" : "#33393d", weight: 600 });
      }
    }
    for (const [j, l] of ["13:30", "15:30", "17:30", "19:30"].entries()) text(c, l, w * (0.395 + j * 0.17), h * 0.16, h * 0.04, { align: "center", colour: "#4b5358" });
  } }), 1.8, 1.1, 5.1, 1.75, 0.012);
  k.box("alu", 1.86, 1.16, 0.01, 5.1, 1.17, 0.006, { bevel: 0.003 });
  k.box("alu", 1.7, 0.02, 0.06, 5.1, 1.15, 0.04, { bevel: 0.004 });
  for (const [i, colour] of ["#1d3f8f", "#a81b1b", "#1c1c1e"].entries()) k.cyl(`plastic${colour}`, 0.008, 0.13, 4.7 + i * 0.19, 1.178, 0.045, { axis: "x", sides: 14 });
  k.box("rubber#17191b", 1.02, 0.6, 0.05, 7.1, 1.45, 0.035, { bevel: 0.008 });
  const stands = screen(0.98, 0.55, (c, w, h, t) => {
    c.fillStyle = "#0d1a27";
    c.fillRect(0, 0, w, h);
    text(c, "STANDS NOW", w * 0.04, h * 0.09, h * 0.08, { colour: "#f0b91a" });
    text(c, `${String(14 + Math.floor((t / 60) % 1)).padStart(2, "0")}:${String(22 + Math.floor(t / 60)).padStart(2, "0")}`, w * 0.96, h * 0.09, h * 0.08, { align: "right" });
    for (const [i, row] of [["12", "NW 0412", "LOADING", "13 min"], ["14", "NW 0418", "ON BLOCKS", "28 min"], ["09", "SA 2207", "LANDED", "6 min"], ["17", "HV 0091", "DELAYED", "55 min"]].entries()) {
      c.fillStyle = i % 2 ? "#122436" : "#16293d";
      c.fillRect(0, h * (0.2 + i * 0.19), w, h * 0.18);
      for (const [j, cell] of row.entries()) text(c, cell!, w * [0.04, 0.18, 0.46, 0.8][j]!, h * (0.29 + i * 0.19), h * 0.075, { weight: 500, colour: cell === "DELAYED" ? "#ff8a5c" : "#e8eef3" });
    }
  }, { x: 7.1, y: 1.75, z: 0.062 }, { lit: 1.3, key: (t) => Math.floor(t / 60) });
  stage.add(stands.mesh, "Stand screen");
  stage.tick(stands.update);
  k.box("laminate#8d9296", 1.1, 0.03, 0.26, 3.3, 1.16, 0.13, { bevel: 0.004 });
  for (let i = 0; i < 6; i++) k.at(2.88 + i * 0.17, 1.19, 0.12, 0, () => {
    k.box("plastic#202326", 0.09, 0.05, 0.1, 0, 0, 0, { bevel: 0.01 });
    k.box("glow2#3dff7a", 0.006, 0.006, 0.002, 0.03, 0.02, 0.0505, { bevel: 0 });
    if (i !== 2) k.box("plastic#17191b", 0.058, 0.14, 0.036, 0, 0.03, 0, { bevel: 0.008, rx: -0.08 });
    if (i !== 2) k.cyl("rubber#17191b", 0.006, 0.12, 0.018, 0.165, -0.01, { sides: 10 });
  });
  k.print(plateKey(["SIGN RADIOS OUT AND IN"], 0.9, 0.08, "#f0b91a", "#15181b"), 0.9, 0.08, 3.3, 1.52, 0.003);
  k.box("plastic#d6d8d6", 0.22, 0.28, 0.1, 2.35, 1.25, 0.05, { bevel: 0.015 });
  k.print(plateKey("14:22", 0.14, 0.05, "#1b2b1f", "#a9f5b0"), 0.14, 0.05, 2.35, 1.44, 0.1015);
  k.box("wood#8d6f4c", 1.1, 0.09, 0.02, 1.4, 1.75, 0.01, { bevel: 0.004 });
  for (let i = 0; i < 5; i++) {
    const x = 0.98 + i * 0.21;
    k.pipe("chrome", [[x, 1.8, 0.02], [x, 1.78, 0.07], [x, 1.81, 0.08]], 0.005, { bend: 0.01, sides: 8 });
    if (i % 2 === 0) k.at(x, 1.785, 0.07, 0, () => lay(k, i === 2 ? "vest_hung_askew" : "vest_hung", i === 2 ? "fabric#e06a22" : "fabric#c9d62b"));
  }
  notice(k, "lift", 8.25, 1.75, 0.004, { tilt: 0.02 });
  notice(k, "keys", 8.55, 1.72, 0.004, { tilt: -0.03 });
}

function kitchen(k: Kit) {
  k.at(W, 0, 2.2, -Math.PI / 2, () => {
    k.box("laminate#d4d1c8", 2.8, 0.78, 0.56, 0, 0.1, 0.3, { bevel: 0.003 });
    k.box("rubber#2b2e30", 2.8, 0.1, 0.5, 0, 0, 0.27, { bevel: 0 });
    for (let i = 0; i < 4; i++) {
      k.box("laminate#7f98a6", 0.692, 0.74, 0.018, -1.05 + i * 0.7, 0.12, 0.589, { bevel: 0.003 });
      k.box("alu", 0.14, 0.012, 0.024, -1.05 + i * 0.7, 0.8, 0.61, { bevel: 0.004 });
      k.box("laminate#7f98a6", 0.692, 0.62, 0.018, -1.05 + i * 0.7, 1.52, 0.329, { bevel: 0.003 });
    }
    k.box("laminate#d4d1c8", 2.8, 0.64, 0.32, 0, 1.51, 0.16, { bevel: 0.003 });
    k.box("laminate#5e5a52", 2.84, 0.035, 0.62, 0, 0.88, 0.31, { bevel: 0.006 });
    k.box("gloss#e2e1da", 2.8, 0.42, 0.008, 0, 0.92, 0.004, { bevel: 0.001 });
    k.box("steel", 0.5, 0.006, 0.4, 0.75, 0.914, 0.3, { bevel: 0.002 });
    k.box("rubber#3a3d3f", 0.36, 0.002, 0.3, 0.75, 0.9205, 0.3, { bevel: 0 });
    k.pipe("chrome", [[0.75, 0.92, 0.07], [0.75, 1.17, 0.07], [0.75, 1.17, 0.24], [0.75, 1.12, 0.25]], 0.011, { bend: 0.06, sides: 14 });
    k.box("plastic#26292b", 0.48, 0.28, 0.36, -0.95, 0.915, 0.24, { bevel: 0.012 });
    k.box("gloss#0c0e10", 0.31, 0.2, 0.006, -1.0, 0.955, 0.423, { bevel: 0.002 });
    k.print(plateKey("0:00", 0.07, 0.024, "#0c0e10", "#5affa0"), 0.07, 0.024, -0.775, 1.13, 0.4215);
    k.box("plastic#1c1e20", 0.24, 0.34, 0.3, -0.3, 0.915, 0.22, { bevel: 0.02 });
    k.lathe("glassDark#4a2f1c", [[0, 0], [0.055, 0], [0.065, 0.05], [0.05, 0.11], [0.04, 0.12]], -0.3, 0.95, 0.4, { sides: 28 });
    k.at(0.1, 0.915, 0.3, 0.7, () => mug(k, "#b8432f"));
    k.at(0.22, 0.915, 0.18, -0.4, () => mug(k));
    cupStack(k, 0.33, 0.915, 0.32, 11);
    k.box("paint#e6e4dc", 0.6, 1.72, 0.6, 1.78, 0.02, 0.32, { bevel: 0.015 });
    k.box("rubber#6d7072", 0.6, 0.006, 0.004, 1.78, 1.2, 0.622, { bevel: 0 });
    for (const [y, h] of [[0.8, 0.34], [1.25, 0.26]] as const) k.box("alu", 0.02, h, 0.03, 1.54, y, 0.64, { bevel: 0.006 });
    k.print(plateKey(["LABEL YOUR FOOD", "Cleared every Friday"], 0.2, 0.13, "#fdf3b0", "#23282c"), 0.2, 0.13, 1.86, 1.5, 0.6205, { rz: 0.04 });
    k.print(plateKey(["WASH UP AFTER YOURSELF", "Your mother works at gate 9"], 0.3, 0.14, "#f1f0ea", "#23282c"), 0.3, 0.14, 1.12, 1.2, 0.0095);
  });
}

function middle(k: Kit) {
  k.at(TX, 0, TZ + 0.2, 0, () => {
    workDesk(k, 2.2, 0.95, "#cdc9bf");
    for (const [x, s, turn] of [[-0.7, 1, 0.1], [0.1, 1, -0.2], [0.8, 1, 0.5], [-0.5, -1, 0], [0.55, -1, 0.15]] as const) k.at(x, 0, s * 0.78, (s > 0 ? Math.PI : 0) + turn, () => plainChair(k, "#3b4f63"));
    k.at(-0.6, 0.74, 0.15, 0.2, () => papers(k, 6, 23));
    k.at(0.3, 0.74, -0.2, -0.4, () => clipboard(k, 5));
    k.at(0.75, 0.74, 0.1, 0.9, () => radio(k));
    k.at(-0.1, 0.74, 0.22, 0, () => paperCup(k));
    k.at(-0.9, 0.74, -0.25, 0, () => paperCup(k, true));
    k.at(0.05, 0.74, -0.3, 0, () => mug(k, AIRLINE.navy));
    k.at(0.55, 0.741, 0.24, 0.5, () => newspaper(k));
  });
  k.at(W - 0.35, 0, 4.7, -Math.PI / 2, () => wasteBin(k));
}

function rest(k: Kit) {
  k.at(5.55, 0, D - 0.04, Math.PI, () => vendingMachine(k, "snacks", 5));
  k.at(4.58, 0, D - 0.04, Math.PI, () => vendingMachine(k, "drinks", 8));
  k.at(3.86, 0, D - 0.03, Math.PI, () => waterCooler(k));
  k.at(2.15, 0, D - 0.44, Math.PI, () => sofa(k, 3, "fabric#5d6b4e", { worn: 1, seed: 3 }));
  k.at(1.7, 0.46, D - 0.42, Math.PI + 0.3, () => newspaper(k));
  k.at(2.2, 1.78, D - 0.012, Math.PI, () => pinBoard(k, 2.4, 1.0, 21));
  k.at(2.1, 0, D - 1.45, 0.06, () => {
    k.box("laminate#a98a62", 1.05, 0.028, 0.52, 0, 0.4, 0, { bevel: 0.008 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl("steel#3b3e41", 0.016, 0.4, sx * 0.46, 0, sz * 0.2, { sides: 12 });
    k.at(-0.28, 0.428, 0.05, 0.4, () => newspaper(k));
    k.at(0.2, 0.428, -0.1, 0, () => mug(k, "#3f7d43"));
    k.at(0.36, 0.428, 0.12, 0, () => paperCup(k));
    k.at(0.02, 0.428, 0.14, 1.1, () => paperCup(k, true));
  });
  k.at(0.62, 0, D - 0.4, Math.PI - 0.5, () => sofa(k, 1, "leather#4b3a2c", { worn: 0.9, seed: 6 }));
  k.at(8.55, 0, 0.42, -0.3, () => cartonStack(k, 0.7, 31));
}
