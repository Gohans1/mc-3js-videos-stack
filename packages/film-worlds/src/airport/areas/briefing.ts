import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, OUTSIDE, Stage } from "../area";
import { AIRLINE } from "../flights";
import type { Kit } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { screen, text } from "../signs";
import { FIELD_TREES, openField } from "../things/airfield";
import { fireExtinguisher, linearLamp, serviceDoor, skirting } from "../things/building";
import { clipboard, laptop, paperCup, wasteBin } from "../things/clutter";
import { clock } from "../things/feeds";
import { binders, blind, mug, papers, tileCeiling } from "../things/office";
import { bag } from "../things/luggage";
import { taskChair } from "../things/security";
import { plant } from "../things/woods";

/** Crew briefing room, first floor: one long table, the route screen on the −x wall, windows over the apron at −z, a glass front to the corridor at +z. */
export const BRIEFING = { x0: -4.6, x1: 4.6, z0: -3.2, z1: 3.2, height: 2.75, table: { w: 4.2, d: 1.35, x: -0.3, h: 0.74 } } as const;
const { x0: X0, x1: X1, z0: Z0, z1: Z1, height: H, table: T } = BRIEFING;
const GROUND = -4.6;

/** Chairs round the table: [x, z, yaw of the sitter]. The captain has the first one, nearest the screen. */
export const BRIEFING_SEATS: readonly (readonly [number, number, number])[] = [Math.PI, 0].flatMap((yaw) =>
  [-1.5, -0.5, 0.5, 1.5].map((x) => [T.x + x, (yaw ? 1 : -1) * (T.d / 2 + 0.36), yaw] as const),
);

export const BRIEFING_SPEC: AreaSpec = {
  name: "briefing",
  room: { min: [X0, 0, Z0], max: [X1, H, Z1] },
  eye: [1.6, 1.6, 1.9],
  spacing: 1.1,
  near: 0.05,
  far: 1500,
  exposure: { day: 1.45, overcast: 1.6, sunset: 1.3, night: 1.5 },
  outside: OUTSIDE,
};

export async function briefingRoom(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  k.at(0, GROUND, Z0 - 1, 0, () => openField(k));
  shell(k);
  corridor(k);
  route(stage);
  table(k);
  sideboard(k);
  bags(k);
  await plant(stage, renderer, FIELD_TREES.map(([x, , z, h]) => [x, GROUND, z, h] as const));
  return stage.finish(renderer, BRIEFING_SPEC, opts);
}

function shell(k: Kit) {
  k.floor("carpetTile#4a5661", X0, Z0, X1, Z1, 0);
  tileCeiling(k, X0, Z0, X1, Z1, H);
  for (const z of [-1.5, 1.5]) for (const x of [-2.6, 0.4, 3.2]) linearLamp(k, 1.5, x, H - 0.012, z, "x", 24, 0.12);
  const paint = "wall#d9d8d1";
  k.box("wall#33475a", 0.16, H, Z1 - Z0, X0 - 0.08, 0, 0, { bevel: 0 });
  k.box(paint, 0.16, H, Z1 - Z0, X1 + 0.08, 0, 0, { bevel: 0 });
  k.wall(paint, X0 - 0.16, Z0 - 0.12, X1 + 0.16, Z0 - 0.12, 0, H, 0.24, [{ u0: 1.16, u1: 8.36, v0: 0.85, v1: 2.45 }]);
  k.box("laminate#ece9e0", 7.3, 0.03, 0.2, (1.16 + 8.36) / 2 + X0 - 0.16, 0.85, Z0 - 0.06, { bevel: 0.006 });
  for (let i = 0; i <= 4; i++) k.box("paint#e4e4de", 0.055, 1.6, 0.07, X0 + 1 + i * 1.8, 0.85, Z0 - 0.16, { bevel: 0.006 });
  for (const y of [0.88, 2.4]) k.box("paint#e4e4de", 7.2, 0.05, 0.07, X0 + 4.6, y, Z0 - 0.16, { bevel: 0.006 });
  k.box("glass", 7.2, 1.6, 0.01, X0 + 4.6, 0.85, Z0 - 0.17, { bevel: 0 });
  for (let i = 0; i < 4; i++) k.at(X0 + 1.9 + i * 1.8, 2.44, Z0 + 0.03, 0, () => blind(k, 1.76, [0.3, 0.3, 0.62, 0.3][i]!, 0.9));
  k.box("paint#e8e7e1", 7, 0.56, 0.1, X0 + 4.6, 0.14, Z0 + 0.06, { bevel: 0.02 });
  for (let i = 0; i < 46; i++) k.box("paint#dfded7", 0.012, 0.46, 0.012, X0 + 1.2 + i * 0.151, 0.19, Z0 + 0.114, { bevel: 0.004 });
  skirting(k, "paint#e4e4de", X0, Z0 + 0.006, X1, Z0 + 0.006, 0.09);
  for (const x of [X0 + 0.006, X1 - 0.006]) skirting(k, "paint#e4e4de", x, Z0, x, Z1, 0.09);
}

function corridor(k: Kit) {
  const open = [2.9, 3.8] as const;
  for (const [a, b] of [[X0, open[0]], [open[1], X1]] as const) {
    k.box("glass", b - a, H - 0.1, 0.012, (a + b) / 2, 0.05, Z1, { bevel: 0 });
    for (let y = 1; y < 1.5; y += 0.05) k.box("paint#dfe5e6", b - a, 0.03, 0.001, (a + b) / 2, y, Z1 - 0.0065, { bevel: 0 });
    for (const y of [0, H - 0.05]) k.box("alu#3b4043", b - a, 0.05, 0.06, (a + b) / 2, y, Z1, { bevel: 0.004 });
  }
  for (const x of [X0 + 0.03, -2.1, 0.4, ...open, X1 - 0.03]) k.box("alu#3b4043", 0.045, H, 0.06, x, 0, Z1, { bevel: 0.004 });
  k.box("alu#3b4043", 0.9, H - 2.15, 0.05, 3.35, 2.15, Z1, { bevel: 0.004 });
  k.at(open[1], 0, Z1, -1.25, () => {
    k.box("wood#a98a62", 0.86, 2.12, 0.045, -0.44, 0.01, 0, { bevel: 0.004 });
    for (const s of [-1, 1]) k.pipe("steel", [[-0.8, 1.02, s * 0.022], [-0.8, 1.02, s * 0.06], [-0.68, 1.02, s * 0.06]], 0.009, { bend: 0.015, sides: 10 });
  });
  k.floor("rubber#8a8f8d", X0 - 2, Z1, X1 + 2, Z1 + 2.2, -0.002);
  k.box("wall#c9ccc8", X1 - X0 + 4, H, 0.12, 0, 0, Z1 + 2.26, { bevel: 0 });
  for (const s of [-1, 1]) k.box("wall#c9ccc8", 0.12, H, 2.2, s * (X1 + 2.06), 0, Z1 + 1.1, { bevel: 0 });
  tileCeiling(k, X0 - 2, Z1 + 0.03, X1 + 2, Z1 + 2.2, H);
  for (const x of [-3.2, 0, 3.2]) linearLamp(k, 1.2, x, H - 0.012, Z1 + 1.1, "x", 17, 0.12);
  k.box("wood#9a7a52", X1 - X0 + 4, 0.1, 0.02, 0, 0.9, Z1 + 2.19, { bevel: 0.005 });
  serviceDoor(k, -1.4, Z1 + 2.18, { ry: Math.PI, colour: "#5b7f9c" });
  k.at(1.2, 0, Z1 + 2.08, Math.PI, () => fireExtinguisher(k));
  k.at(2.6, 1.05, Z1 + 2.19, Math.PI, () => {
    k.box("alu", 1.5, 1, 0.02, 0, 0, 0.01, { bevel: 0.004 });
    k.print(drawnKey("crew_roster", { w: 1.44, h: 0.94, pxPerM: 900, roughness: 0.7, draw: roster }), 1.44, 0.94, 0, 0.5, 0.022);
  });
}

function roster(c: CanvasRenderingContext2D, w: number, h: number) {
  c.fillStyle = "#f0efe9";
  c.fillRect(0, 0, w, h);
  c.fillStyle = AIRLINE.navy;
  c.fillRect(0, 0, w, h * 0.1);
  text(c, "CREW ROOM ALLOCATION   SATURDAY", w * 0.02, h * 0.054, h * 0.055);
  const rows = [["NW 412", "13:20", "ROOM 1", "Report 12:05"], ["NW 118", "13:55", "ROOM 3", "Report 12:40"], ["NW 640", "14:30", "ROOM 2", "Report 13:00"], ["NW 077", "15:10", "ROOM 1", "Report 13:40"], ["NW 233", "15:45", "ROOM 4", "Report 14:30"], ["NW 905", "17:05", "ROOM 2", "Report 15:35"]];
  for (const [i, row] of rows.entries()) {
    const y = h * (0.18 + i * 0.13);
    if (i % 2) {
      c.fillStyle = "#e0e3e4";
      c.fillRect(0, y - h * 0.062, w, h * 0.126);
    }
    for (const [j, v] of row.entries()) text(c, v, w * [0.03, 0.27, 0.45, 0.68][j]!, y, h * 0.055, { colour: "#23282c", weight: j ? 500 : 700 });
  }
}

/** The flight on the wall: route, weather and the numbers the captain reads out. */
function route(stage: Stage) {
  const k = stage.kit;
  k.at(X0, 0, 0, Math.PI / 2, () => {
    k.box("plastic#101214", 2.5, 1.43, 0.06, -0.5, 0.92, 0.04, { bevel: 0.01 });
    k.print(plateKey("BRIEFING ROOM 1", 1.2, 0.12, "#33475a", "#e9ecee"), 1.2, 0.12, -0.5, 2.5, 0.004);
    k.box("alu", 1.5, 1.1, 0.02, 1.85, 1.05, 0.01, { bevel: 0.004 });
    k.print(drawnKey("crew_whiteboard", { w: 1.44, h: 1.04, pxPerM: 900, roughness: 0.18, draw: board }), 1.44, 1.04, 1.85, 1.6, 0.022);
    k.box("alu", 1.2, 0.02, 0.07, 1.85, 1.02, 0.045, { bevel: 0.004 });
    for (const [i, colour] of ["#1d3f8f", "#a81b1b", "#1b1c1e"].entries()) k.cyl(`plastic${colour}`, 0.008, 0.12, 1.5 + i * 0.17, 1.05, 0.05, { axis: "x", sides: 12 });
    k.box("fabric#2b2e31", 0.13, 0.035, 0.05, 2.15, 1.04, 0.05, { bevel: 0.01 });
  });
  const s = screen(2.42, 1.36, flightPage, { x: X0 + 0.0715, y: 1.635, z: 0.5, ry: Math.PI / 2 }, { lit: 0.95, pxPerM: 760, key: (t) => Math.floor(t) });
  stage.add(s.mesh, "Route screen");
  stage.tick(s.update);
}

function flightPage(c: CanvasRenderingContext2D, w: number, h: number, t: number) {
  c.fillStyle = "#0c1b2a";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#12273b";
  c.fillRect(w * 0.015, h * 0.13, w * 0.655, h * 0.84);
  c.save();
  c.beginPath();
  c.rect(w * 0.015, h * 0.13, w * 0.655, h * 0.84);
  c.clip();
  const land = (colour: string, pts: readonly (readonly [number, number])[]) => {
    c.fillStyle = colour;
    c.beginPath();
    for (const [i, [x, y]] of pts.entries()) {
      const [px, py] = [w * x, h * y];
      if (i) c.lineTo(px, py);
      else c.moveTo(px, py);
    }
    c.fill();
  };
  land("#28503f", [[0.015, 0.3], [0.08, 0.27], [0.12, 0.36], [0.17, 0.4], [0.2, 0.52], [0.18, 0.64], [0.13, 0.72], [0.1, 0.86], [0.015, 0.9]]);
  land("#28503f", [[0.67, 0.2], [0.6, 0.22], [0.55, 0.32], [0.57, 0.42], [0.53, 0.5], [0.56, 0.6], [0.6, 0.66], [0.61, 0.8], [0.67, 0.86]]);
  land("#28503f", [[0.3, 0.2], [0.36, 0.16], [0.42, 0.2], [0.4, 0.27], [0.34, 0.29]]);
  c.strokeStyle = "rgba(160,190,210,0.16)";
  c.lineWidth = h * 0.0015;
  for (let i = 1; i < 9; i++) c.strokeRect(w * (0.015 + i * 0.073), 0, 0.1, h);
  for (let i = 1; i < 7; i++) c.strokeRect(0, h * (0.13 + i * 0.12), w * 0.67, 0.1);
  for (let i = 0; i < 14; i++) {
    const [x, y, r] = [w * (0.36 + 0.022 * Math.sin(i * 2.3)), h * (0.42 + i * 0.03), h * (0.05 + (i % 4) * 0.012)];
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, i % 3 ? "rgba(230,190,60,0.42)" : "rgba(215,80,50,0.5)");
    g.addColorStop(1, "rgba(230,190,60,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  }
  const way = [[0.15, 0.53], [0.22, 0.44], [0.32, 0.37], [0.43, 0.35], [0.52, 0.38], [0.585, 0.46]] as const;
  c.strokeStyle = "#f3b52f";
  c.lineWidth = h * 0.006;
  c.beginPath();
  for (const [i, [x, y]] of way.entries()) if (i) c.lineTo(w * x, h * y); else c.moveTo(w * x, h * y);
  c.stroke();
  for (const [i, [x, y]] of way.entries()) {
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.arc(w * x, h * y, h * 0.008, 0, 7);
    c.fill();
    text(c, ["HALVEN", "KELSO", "58N020", "59N035", "LOSTI", "KESTREL BAY"][i]!, w * x, h * (y - 0.032), h * 0.024, { align: "center", weight: 600 });
  }
  text(c, "TS  FL340-380", w * 0.395, h * 0.62, h * 0.024, { colour: "#ffcf6a" });
  c.restore();
  text(c, "NW 412   HALVEN  →  KESTREL BAY", w * 0.02, h * 0.068, h * 0.058, { weight: 700 });
  text(c, clock(t), w * 0.98, h * 0.068, h * 0.058, { align: "right", font: "Consolas, monospace", colour: "#f3b52f" });
  for (const [i, [a, b]] of ([["Aircraft", "widebody, NW-LKA"], ["Flight time", "7 h 42 min"], ["Cruise", "FL360 / 380"], ["Trip fuel", "48.6 t"], ["Passengers", "8 / 42 / 28 / 236"], ["Crew", "3 pilots, 11 cabin"], ["Turbulence", "after 2 h 10, 25 min"], ["Alternate", "Cold Harbour"], ["Doors closed", "13:10"]] as const).entries()) {
    const y = h * (0.175 + i * 0.09);
    text(c, a, w * 0.69, y - h * 0.018, h * 0.024, { colour: "#8fa9bd", weight: 500 });
    text(c, b, w * 0.69, y + h * 0.018, h * 0.034, { max: w * 0.3 });
  }
}

function board(c: CanvasRenderingContext2D, w: number, h: number) {
  c.fillStyle = "#f3f4f2";
  c.fillRect(0, 0, w, h);
  const pen = (l: string, x: number, y: number, s: number, colour = "#1d3f8f") => text(c, l, w * x, h * y, h * s, { colour, weight: 500, font: "'Segoe Print', 'Segoe Script', cursive" });
  pen("Welcome crew NW412", 0.05, 0.09, 0.08);
  pen("- 2 wheelchairs, row 21", 0.06, 0.24, 0.058);
  pen("- 4 infants, bassinets 31 D G", 0.06, 0.34, 0.058);
  pen("- nut allergy 7A !", 0.06, 0.44, 0.058, "#a81b1b");
  pen("- service early, bumps after 2 h", 0.06, 0.54, 0.058);
  pen("bus 12:35 door C", 0.06, 0.68, 0.064, "#1b1c1e");
  c.strokeStyle = "#a81b1b";
  c.lineWidth = h * 0.006;
  c.beginPath();
  c.ellipse(w * 0.32, h * 0.68, w * 0.3, h * 0.06, -0.02, 0.2, 6.4);
  c.stroke();
  c.strokeStyle = "#1d3f8f";
  c.beginPath();
  c.roundRect(w * 0.62, h * 0.78, w * 0.32, h * 0.13, h * 0.06);
  c.stroke();
  for (const x of [0.7, 0.8, 0.88]) c.strokeRect(w * x, h * 0.78, 1, h * 0.13);
  for (const x of [0.66, 0.75, 0.84, 0.91]) pen(String(Math.round((x - 0.57) * 11)), x - 0.01, 0.845, 0.05);
  c.fillStyle = "rgba(80,110,150,0.06)";
  for (let i = 0; i < 7; i++) c.fillRect(w * 0.5, h * (0.1 + i * 0.05), w * 0.45, h * 0.03);
}

function table(k: Kit) {
  k.box("wood#b8986c", T.w, 0.03, T.d, T.x, T.h - 0.03, 0, { bevel: 0.008 });
  for (const s of [-1, 1]) {
    k.box("paint#3b4043", 0.06, T.h - 0.05, 0.09, T.x + s * (T.w / 2 - 0.42), 0.02, 0, { bevel: 0.008 });
    k.box("paint#3b4043", 0.07, 0.03, T.d - 0.2, T.x + s * (T.w / 2 - 0.42), 0, 0, { bevel: 0.01 });
    k.box("paint#3b4043", 0.06, 0.04, T.d - 0.24, T.x + s * (T.w / 2 - 0.42), T.h - 0.07, 0, { bevel: 0.004 });
  }
  k.box("paint#3b4043", T.w - 0.9, 0.05, 0.06, T.x, T.h - 0.09, 0, { bevel: 0.004 });
  k.box("plastic#1b1d1f", 0.3, 0.006, 0.12, T.x + 0.2, T.h, 0, { bevel: 0.003 });
  for (const [i, [x, z, yaw]] of BRIEFING_SEATS.entries()) k.at(x, 0, z + (yaw ? 0.02 : -0.02), yaw + ((i * 7) % 5) * 0.05 - 0.1, () => taskChair(k, "#2c3b4c"));
  const on = (x: number, z: number, ry: number, draw: () => void) => k.at(T.x + x, T.h, z, ry, draw);
  on(-1.45, 0.38, 0.05, () => papers(k, 6, 3));
  on(-1.05, 0.4, -0.2, () => mug(k, AIRLINE.navy));
  on(-1.5, -0.36, Math.PI + 0.1, () => papers(k, 4, 8));
  on(-0.5, 0.36, 0.1, () => clipboard(k, 4));
  on(-0.52, -0.34, Math.PI, () => laptop(k));
  on(-0.95, -0.4, 0.4, () => paperCup(k));
  on(0.5, 0.4, -0.12, () => papers(k, 2, 12));
  on(0.88, 0.42, 0, () => paperCup(k));
  on(0.5, -0.38, Math.PI - 0.15, () => clipboard(k, 9));
  on(1.5, -0.36, Math.PI + 0.2, () => papers(k, 3, 21));
  on(1.45, 0.36, 0.1, () => laptop(k, "#3a3d40"));
  on(-0.1, 0.02, 0, () => {
    k.lathe("glass", [[0, 0.004], [0.045, 0.004], [0.05, 0.02], [0.05, 0.17], [0.035, 0.21], [0.038, 0.235]], 0, 0, 0, { sides: 32 });
    for (const [x, z] of [[0.14, 0.06], [0.2, -0.05], [0.13, -0.09]] as const) k.lathe("glass", [[0, 0.004], [0.028, 0.004], [0.034, 0.1]], x, 0, z, { sides: 26 });
  });
}

function sideboard(k: Kit) {
  k.at(X1 - 0.26, 0, -1.3, -Math.PI / 2, () => {
    k.box("laminate#d9d6cc", 2.6, 0.84, 0.48, 0, 0, 0, { bevel: 0.006 });
    k.box("wood#b8986c", 2.64, 0.03, 0.51, 0, 0.84, 0, { bevel: 0.006 });
    for (let i = 0; i < 4; i++) {
      k.box("laminate#e4e1d8", 0.635, 0.76, 0.016, -0.975 + i * 0.65, 0.04, 0.244, { bevel: 0.004 });
      k.box("steel", 0.12, 0.012, 0.02, -0.975 + i * 0.65, 0.72, 0.256, { bevel: 0.004 });
    }
    k.at(-1.15, 0.87, 0, 0, () => binders(k, 9, 14));
    k.box("plastic#d9dad7", 0.44, 0.27, 0.42, 0.85, 0.87, 0, { bevel: 0.03 });
    k.box("plastic#2b2e31", 0.32, 0.03, 0.2, 0.85, 1.14, 0.03, { bevel: 0.01 });
    k.box("paint#f1f1ec", 0.21, 0.02, 0.16, 0.85, 0.99, 0.23, { bevel: 0.002 });
    k.box("glow0.8#7fd3a0", 0.05, 0.02, 0.002, 1, 1.08, 0.211, { bevel: 0 });
    k.at(0.35, 0.87, 0.06, 0.2, () => papers(k, 12, 17));
  });
  for (const [i, [city, hours]] of ([["HALVEN", 0], ["KESTREL BAY", -5], ["PORT SAYA", 7]] as const).entries()) k.at(X1 - 0.004, 1.95, -2.1 + i * 0.8, -Math.PI / 2, () => {
    k.cyl("plastic#1b1d1f", 0.16, 0.035, 0, 0, 0.018, { axis: "z", sides: 48, bevel: 0.008 });
    k.print(drawnKey(`crew_clock_${i}`, { w: 0.29, h: 0.29, pxPerM: 1400, roughness: 0.4, draw: (c, w) => dial(c, w, 12.2 + hours) }), 0.205, 0.205, 0, 0, 0.0365);
    k.print(plateKey(city, 0.4, 0.06, "#d9d8d1", "#2b3034"), 0.4, 0.06, 0, -0.24, 0.002);
  });
  k.at(X1 - 0.35, 0, 1.3, 0, () => wasteBin(k));
}

function dial(c: CanvasRenderingContext2D, w: number, hour: number) {
  c.fillStyle = "#f4f4ef";
  c.fillRect(0, 0, w, w);
  const hand = (turn: number, r: number, wide: number) => {
    c.lineWidth = w * wide;
    c.beginPath();
    c.moveTo(w / 2, w / 2);
    c.lineTo(w / 2 + Math.sin(turn * Math.PI * 2) * w * r, w / 2 - Math.cos(turn * Math.PI * 2) * w * r);
    c.stroke();
  };
  c.strokeStyle = "#1b1d1f";
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    text(c, String(i || 12), w / 2 + Math.sin(a) * w * 0.4, w / 2 - Math.cos(a) * w * 0.4, w * 0.13, { align: "center", colour: "#1b1d1f" });
  }
  hand((hour / 12) % 1, 0.22, 0.045);
  hand(hour % 1, 0.33, 0.03);
}

function bags(k: Kit) {
  for (const [i, [x, z, ry]] of ([[-4.1, 2.75, 0.1], [-3.55, 2.8, -0.08], [-3.05, 2.72, 0.05], [-2.5, 2.8, 0.2], [4.05, 2.3, -1.5]] as const).entries())
    k.at(x, 0, z, ry, () => bag(k, { kind: i % 3 === 1 ? "hard" : "soft", size: [0.36, 0.54, 0.22], colour: i % 2 ? "#1b1d20" : "#1d2a3e", ribs: "vertical", tag: true, handle: i === 2 ? 0.36 : 0, seed: i + 3 }));
}
