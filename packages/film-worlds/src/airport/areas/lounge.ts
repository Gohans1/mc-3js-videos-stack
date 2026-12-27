import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { AIRLINE, airlineMark, DEPARTURES, flightTable } from "../flights";
import type { Kit, Mat } from "../kit";
import { model, scannedBag } from "../models";
import { drawnKey, plateKey } from "../prints";
import { panel, pictogram, screen, text } from "../signs";
import { advert } from "../things/adverts";
import { binStation, domeCamera, downlight, fireExtinguisher, serviceDoor, skirting, sprinkler } from "../things/building";
import { bag, BAGS } from "../things/luggage";
import { exitSign } from "../things/overhead";
import { passage } from "../things/passage";
import { beltLine } from "../things/security";
import { beamSeats, curtainWall, lightBox, planter, slidingDoors, AGENT_SCREEN } from "../things/terminal";
import { airside, APRON_SPEC, LOUNGE, terminalFront } from "./apron";

const { x0: X0, x1: X1, z0: Z0, z1: Z1, floor: Y, ceiling: C } = LOUNGE;
const GATE_X = 27;

export const LOUNGE_SPEC: AreaSpec = {
  name: "lounge",
  room: { min: [X0, Y, Z0], max: [X1, Y + C, Z1] },
  floor: Y,
  eye: [10, Y + 1.8, -3],
  spacing: 2.4,
  far: 2000,
  air: 0.003,
  exposure: { day: 1.45, overcast: 1.67, sunset: 1.5, night: 1.5 },
  live: { centre: [10, 3, -28], radius: 44 },
  outside: APRON_SPEC.outside,
};

export async function lounge(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  terminalFront(k, true);
  await airside(stage, renderer);
  k.at(0, Y, 0, 0, () => {
    shell(k);
    chargers(k);
    gate(k);
    shops(k);
  });
  seating(stage);
  await furnish(stage);
  return stage.finish(renderer, LOUNGE_SPEC, opts);
}

function shell(k: Kit) {
  const w = X1 - X0;
  const cx = (X0 + X1) / 2;
  k.floor("terrazzo#cbc6bb", X0, Z0, X1, Z1 + 6, 0);
  for (let x = X0; x <= X1; x += 0.8) k.box("rubber#8f8a80", 0.003, 0.0012, Z1 + 6 - Z0, x, -0.0004, (Z0 + Z1 + 6) / 2, { bevel: 0 });
  for (let z = Z0; z <= Z1 + 6; z += 0.8) k.box("rubber#8f8a80", w, 0.0012, 0.003, cx, -0.0004, z, { bevel: 0 });
  for (const [a, b] of [[X0 + 2, 22.4], [31.6, X1 - 1]] as const) {
    k.box("carpetStreak#6d7886", b - a, 0.006, 11.4, (a + b) / 2, 0, -5, { bevel: 0.002 });
    for (const z of [-10.7, 0.7]) k.box("alu", b - a, 0.008, 0.03, (a + b) / 2, 0, z, { bevel: 0.002 });
  }
  k.at(cx, 0, Z0, 0, () => curtainWall(k, w, 5.4, { module: 2, transoms: [2.7], sill: 0.4, frame: "paint#4b5257", openings: [[GATE_X - cx - 1.99, GATE_X - cx + 1.99, 2.7]] }));
  for (let x = X0 + 1; x < X1 - 1; x += 2) if (Math.abs(x + 1 - GATE_X) > 2.4) {
    k.box("alu#b9bdbf", 1.94, 0.3, 0.2, x + 1, 0.04, Z0 + 0.32, { bevel: 0.01 });
    for (let i = 0; i < 12; i++) k.box("rubber#1b1c1d", 0.11, 0.003, 0.13, x + 0.2 + i * 0.145, 0.339, Z0 + 0.32, { bevel: 0 });
  }
  for (const s of [0, 1]) {
    const x = s ? X1 : X0;
    const face = s ? -1 : 1;
    k.wall("wall#d5d0c5", x - face * 0.12, Z0, x - face * 0.12, Z1 + 6, 0, C + 0.8, 0.24, [{ u0: 13.4, u1: 19.4, v0: 0, v1: 3 }]);
    for (let z = Z0 + 0.3; z < Z1; z += 1.2)
      for (const [y, h] of [[0.12, 0.88], [1.005, 0.99], [2, 0.99], [2.995, 0.99], [3.99, 1]] as const) {
        if (z > 0.4 && z < 7.2 && y < 2.9) continue;
        k.box("laminate#cfc3ae", 0.024, h - 0.005, 1.195, x + face * 0.012, y, z + 0.6, { bevel: 0.002 });
      }
    k.at(x - face * 0.24, 0, 4.4, (face * Math.PI) / 2, () => passage(k, 6, 3, { floor: "terrazzo#cbc6bb" }));
    exitSign(k, x + face * 0.05, 3.14, 4.4, { ry: (face * Math.PI) / 2 });
    skirting(k, "steel", x + face * 0.03, Z0, x + face * 0.03, 1.2, 0.12);
  }
  k.floor("paint#1f2122", X0, Z0, X1, Z1 + 0.2, C + 0.55, true);
  for (let z = Z0 + 0.14; z < Z1; z += 0.24) k.box("wood#cda97c", w, 0.022, 0.2, cx, C, z, { bevel: 0.003 });
  for (let x = X0 + 2.5; x < X1 - 1; x += 5) for (const z of [-9.94, -6.58, -3.22, 0.14, 3.5, 6.86]) {
    k.box("alu#e8e8e4", 2.5, 0.03, 0.15, x, C - 0.008, z, { bevel: 0.004 });
    k.box("glow36#fff4e4", 2.44, 0.006, 0.09, x, C - 0.012, z, { bevel: 0 });
  }
  for (let x = X0 + 5; x < X1 - 1; x += 5) for (const z of [-8.38, -5.02, 5.06]) downlight(k, x, C - 0.003, z, 60);
  for (let x = X0 + 4.3; x < X1; x += 5) for (const z of [-7.9, -2.6, 3.8]) sprinkler(k, x, C, z);
  for (const [x, z] of [[-6, -5.8], [14, 1.4], [33, -5.8]] as const) domeCamera(k, x, C, z);
  for (const x of [-8, 6, 20, 34]) {
    k.cyl("paint#e6e5df", 0.36, C, x, 0, 1.7, { sides: 48, bevel: 0 });
    k.lathe("steel", [[0.39, 0], [0.39, 0.2], [0.375, 0.215], [0.36, 0.215]], x, 0, 1.7, { sides: 48 });
  }
  k.at(X0 + 0.16, 0.14, -11, Math.PI / 2, () => fireExtinguisher(k));
}

export const ROWS: readonly { x: number; z: number; n: number; ry: number }[] = [-12.6, -8.6, -1.4, 2.6, 10.8, 15.6].flatMap((x, i) =>
  [
    { z: -8.75, ry: Math.PI },
    { z: -8.0, ry: 0 },
    { z: -4.35, ry: Math.PI },
    { z: -3.6, ry: 0 },
  ].map((r) => ({ x, n: i > 3 ? 6 : 5, ...r })),
);

function seating(stage: Stage) {
  const more = [[35, -8.2, 0], [35, -8.95, Math.PI], [39, -8.2, 0], [39, -8.95, Math.PI], [36, -3.6, 0], [36, -4.35, Math.PI]] as const;
  for (const n of [5, 6])
    stage.repeat("Lounge seats", (k) => beamSeats(k, n, "#1c1e22", { table: n === 6 }), [
      ...ROWS.filter((r) => r.n === n).map((r) => [r.x + 1, Y + 0.005, r.z, r.ry] as const),
      ...(n === 5 ? more.map(([x, z, ry]) => [x, Y + 0.005, z, ry] as const) : []),
    ]);
}

function chargers(k: Kit) {
  for (const x of [-9.6, 1.6, 14.2]) {
    k.box("laminate#2c3034", 0.3, 0.72, 0.22, x, 0, -6.2, { bevel: 0.02 });
    k.box("wood#b3885a", 0.5, 0.03, 0.42, x, 0.72, -6.2, { bevel: 0.008 });
    for (const s of [-1, 1]) for (const y of [0.42, 0.56]) k.box("plastic#e8e8e4", 0.075, 0.075, 0.006, x, y, -6.2 + s * 0.112, { bevel: 0.004 });
  }
}

export function gate(k: Kit) {
  k.at(GATE_X, 0, Z0, 0, () => {
    slidingDoors(k, 3.98, 2.68, 1.6);
    k.box("mat", 3.2, 0.01, 1.6, 0, 0, 1.2, { bevel: 0.003 });
  });
  k.at(GATE_X, -0.2, Z0 - 0.4, 0, () => {
    k.box("carpet#40464d", 2.2, 0.02, 6, 0, 0.19, -3);
    for (const s of [-1, 1]) k.box("paint#dcdcd7", 0.04, 2.4, 6, s * 1.08, 0.2, -3);
    k.box("paint#dcdcd7", 2.2, 0.04, 6, 0, 2.55, -3);
    k.box("glow8#f6f7ff", 0.5, 0.01, 3, 0, 2.54, -3, { bevel: 0 });
  });
  k.at(GATE_X - 3.1, 0, -7.4, 0, () => {
    k.box("steel", 2.3, 0.09, 0.62, 0, 0, 0);
    k.box("laminate#e9e9e4", 2.4, 1, 0.05, 0, 0.09, 0.34, { bevel: 0.004 });
    k.box("laminate#1d3a5c", 2.41, 0.3, 0.02, 0, 0.42, 0.372, { bevel: 0.003 });
    k.print(drawnKey("gate_mark", { w: 1.2, h: 0.26, draw: airlineMark("", "#1d3a5c"), roughness: 0.4 }), 1.2, 0.26, 0, 0.57, 0.3825);
    for (const s of [-1, 1]) k.box("laminate#e9e9e4", 0.04, 1.02, 0.7, s * 1.18, 0.07, 0, { bevel: 0.004 });
    k.box("laminate#cdcdc8", 2.32, 0.03, 0.62, 0, 0.78, 0, { bevel: 0.005 });
    k.box("steel", 2.46, 0.035, 0.32, 0, 1.09, 0.28, { bevel: 0.01 });
    for (const x of [-0.55, 0.55]) {
      k.box("plastic#1b1c1e", 0.5, 0.31, 0.03, x, 0.95, -0.02, { rx: -0.12, bevel: 0.006 });
      k.box("plastic#1b1c1e", 0.05, 0.16, 0.03, x, 0.81, 0);
      k.print(AGENT_SCREEN, 0.47, 0.28, x, 1.112, -0.037, { ry: Math.PI, rx: 0.12 });
      k.box("plastic#26282b", 0.43, 0.018, 0.14, x, 0.81, -0.2, { bevel: 0.004 });
    }
    k.box("plastic#26282b", 0.2, 0.1, 0.18, 1, 0.81, -0.05, { bevel: 0.012 });
    k.pipe("plastic#1b1c1e", [[-1.0, 0.82, 0.05], [-1.0, 1.12, 0.02], [-0.96, 1.3, -0.12]], 0.007, { bend: 0.06 });
    k.cyl("plastic#1b1c1e", 0.016, 0.05, -0.955, 1.3, -0.14, { sides: 14 });
  });
  k.at(GATE_X - 3.4, 0, -9.7, 0, () => {
    k.box("laminate#1d3a5c", 3, 2.9, 0.16, 0, 0, 0, { bevel: 0.008 });
    k.print(plateKey("12", 1.3, 1.3, AIRLINE.gold, "#15202b"), 1.3, 1.3, -0.65, 2.0, 0.082);
    k.box("plastic#141517", 1.12, 0.66, 0.05, 0.78, 1.68, 0.1, { bevel: 0.006 });
  });
  for (const x of [GATE_X - 0.95, GATE_X, GATE_X + 0.95]) k.at(x, 0, -8.6, 0, () => boardingGate(k));
  for (const x of [-1.42, 0, 1.42]) beltLine(k, [[GATE_X + x, -7.5], [GATE_X + x, -4.8], [GATE_X + x, -2.1]]);
  k.box("carpet#1d3a5c", 1.12, 0.012, 5.5, GATE_X + 0.71, 0, -4.8, { bevel: 0.003 });
  for (const s of [-1, 1]) k.box("carpet#a98a3c", 0.05, 0.0135, 5.5, GATE_X + 0.71 + s * 0.51, 0, -4.8, { bevel: 0.002 });
  laneSign(k, GATE_X + 1.42, -1.75, "priority", ["Priority", "First  |  Business", "Families with infants"], "#1d3a5c", AIRLINE.gold);
  laneSign(k, GATE_X - 1.42, -1.75, "general", ["General boarding", "Groups 3 - 4 - 5", "Have your boarding pass ready"], "#e9e9e4", "#15202b");
}

function laneSign(k: Kit, x: number, z: number, name: string, [title, who, note]: readonly [string, string, string], ground: string, ink: string) {
  k.cyl("steel", 0.17, 0.014, x, 0, z, { sides: 36 });
  k.cyl("steel", 0.02, 1.32, x, 0.014, z, { sides: 18 });
  k.box("steel", 0.4, 0.54, 0.024, x, 1.3, z, { bevel: 0.006 });
  const face = drawnKey(`lane_${name}`, { w: 0.37, h: 0.51, pxPerM: 1400, roughness: 0.4, draw: (c, w, h) => {
    c.fillStyle = ground;
    c.fillRect(0, 0, w, h);
    c.fillStyle = ink;
    c.fillRect(w * 0.08, h * 0.36, w * 0.84, h * 0.008);
    text(c, title, w * 0.08, h * 0.22, h * 0.1, { colour: ink, weight: 700, max: w * 0.84 });
    text(c, who, w * 0.08, h * 0.5, h * 0.075, { colour: ink, weight: 600, max: w * 0.84 });
    text(c, note, w * 0.08, h * 0.63, h * 0.048, { colour: ink, weight: 400, max: w * 0.84 });
    text(c, "NW 0412  Kestrel Bay", w * 0.08, h * 0.88, h * 0.055, { colour: ink, weight: 500, max: w * 0.84 });
  } });
  k.print(face, 0.37, 0.51, x, 1.57, z + 0.0125);
}

function boardingGate(k: Kit) {
  k.box("steel", 0.2, 0.98, 1.2, 0, 0.02, 0, { bevel: 0.02 });
  k.box("gloss#17191c", 0.19, 0.03, 1.16, 0, 1, 0, { bevel: 0.01 });
  k.box("glass#d6e8e4", 0.012, 0.85, 0.42, 0.28, 0.2, 0.1, { ry: Math.PI / 2, bevel: 0.001 });
  k.with(new THREE.Matrix4().makeRotationX(-0.5).setPosition(0, 1.03, 0.42), () => {
    k.box("plastic#17191c", 0.16, 0.12, 0.05, 0, 0, 0, { bevel: 0.01 });
    k.box("glow2#4dff8e", 0.1, 0.06, 0.003, 0, 0.03, 0.026, { bevel: 0 });
  });
}

const SHOPS = [
  { x: -11, w: 12, name: "PAGE & POST", kind: "books", colour: "#7c2a22" },
  { x: 3, w: 13, name: "Harbour Roast", kind: "coffee", colour: "#2c4a3c" },
  { x: 17.5, w: 13, name: "NORTH FINE GOODS", kind: "gifts", colour: "#1f2226" },
  { x: 33, w: 13, name: "Corner Pantry", kind: "food", colour: "#a5611d" },
] as const;

function shops(k: Kit) {
  const depth = 5.6;
  k.box("wall#d9d5ca", X1 - X0, C + 0.6 - 3.1, 0.3, (X0 + X1) / 2, 3.1, Z1 + 0.05, { bevel: 0 });
  k.box("wall#d9d5ca", X1 - X0, 3.3, 0.2, (X0 + X1) / 2, 0, Z1 + depth + 0.2, { bevel: 0 });
  k.floor("paint#dddcd6", X0, Z1, X1, Z1 + depth + 0.2, 3.12, true);
  const edges: number[] = [X0];
  for (const s of SHOPS) edges.push(s.x - s.w / 2, s.x + s.w / 2);
  edges.push(X1);
  for (let i = 0; i + 1 < edges.length; i += 2) {
    const [a, b] = [edges[i]!, edges[i + 1]!];
    if (b - a > 0.02) k.box("laminate#cfc3ae", b - a, 3.1, depth, (a + b) / 2, 0, Z1 + depth / 2 - 0.1, { bevel: 0.004 });
  }
  const random = mulberry32(5);
  for (const s of SHOPS) {
    k.at(s.x, 0, Z1, 0, () => {
      k.box(`laminate${s.colour}`, s.w, 0.62, 0.12, 0, 2.5, -0.16, { bevel: 0.006 });
      k.box("alu", s.w, 0.03, 0.14, 0, 2.48, -0.16, { bevel: 0.004 });
      const sign = drawnKey(`shop_${s.kind}`, { w: 4.4, h: 0.5, lit: 1.6, pxPerM: 260, draw: (c, w, h) => { c.fillStyle = s.colour; c.fillRect(0, 0, w, h); text(c, s.name, w / 2, h * 0.54, h * 0.62, { align: "center", weight: 600, font: s.kind === "coffee" || s.kind === "food" ? "Georgia, serif" : undefined, colour: "#fff6e4" }); } });
      k.print(sign, 4.4, 0.5, 0, 2.81, -0.2215, { ry: Math.PI });
      for (let x = -s.w / 2 + 1; x < s.w / 2; x += 1.6) for (const z of [1, 2.8, 4.6]) downlight(k, x, 3.117, z, 130);
      if (s.kind === "coffee") coffeeBar(k, s.w);
      else shelves(k, s.w, s.kind, random);
      k.floor(s.kind === "coffee" || s.kind === "books" ? "wood#9b7750" : "terrazzo#b9b4a9", -s.w / 2, 0, s.w / 2, depth, 0.004);
    });
  }
}

const GOODS: Record<string, readonly string[]> = {
  books: ["#8d2f27", "#2a4d74", "#d8c9a3", "#3c5e42", "#c9762c", "#e4e1d6", "#4b3560", "#1d1f22"],
  gifts: ["#b99655", "#1d1f22", "#e3ddd0", "#6e1f2a", "#27405f", "#d9d9d6"],
  food: ["#c0392b", "#e2b13c", "#3f7d43", "#e9e4d8", "#27608f", "#d36b24"],
};

const NAMES: Record<string, readonly (readonly [string, string])[]> = {
  books: [["THE COLD", "HARBOUR"], ["Small", "Tides"], ["NINE", "DAYS"], ["The Orchard", "Year"], ["LAST", "FERRY"], ["Paper", "Birds"], ["GREY", "SIGNAL"], ["Salt &", "Stone"]],
  gifts: [["NORTH", "No. 4"], ["Fjell", "eau de parfum"], ["COAST", "gin"], ["Maris", "silk"], ["HALVEN", "chocolate"], ["Brume", "candle"], ["TIDE", "watch"], ["Lys", "soap"]],
  food: [["SEA SALT", "crisps"], ["Oat bar", "honey"], ["NUTS", "roasted"], ["Mint", "gum"], ["Rye", "crackers"], ["COCOA", "70 %"], ["Berry", "juice"], ["RICE", "cakes"]],
};
const wares = (kind: string) =>
  drawnKey(`wares_${kind}`, { w: 0.6, h: 0.44, roughness: 0.4, pxPerM: 2200, draw: (c, w, h) => {
    const goods = GOODS[kind]!;
    for (const [i, [a, b]] of NAMES[kind]!.entries()) {
      const [x, y, cw, ch] = [((i % 4) * w) / 4, (Math.floor(i / 4) * h) / 2, w / 4, h / 2];
      const [ground, mark] = [goods[i % goods.length]!, goods[(i * 3 + 2) % goods.length]!];
      c.fillStyle = ground;
      c.fillRect(x, y, cw, ch);
      c.fillStyle = mark === ground ? "#e9e4d8" : mark;
      c.beginPath();
      if (i % 3 === 0) c.arc(x + cw * 0.5, y + ch * 0.66, cw * 0.28, 0, 7);
      else if (i % 3 === 1) c.rect(x, y + ch * 0.55, cw, ch * 0.28);
      else for (const [px, py] of [[0, 1], [0, 0.72], [0.3, 0.5], [0.55, 0.7], [0.8, 0.55], [1, 0.75], [1, 1]] as const) c.lineTo(x + cw * px, y + ch * py);
      c.fill();
      const dark = ["#d8c9a3", "#e4e1d6", "#e3ddd0", "#d9d9d6", "#e9e4d8", "#e2b13c"].includes(ground);
      text(c, a, x + cw / 2, y + ch * 0.17, ch * 0.13, { align: "center", weight: 800, max: cw * 0.86, colour: dark ? "#1d1f22" : "#f6f1e2" });
      text(c, b, x + cw / 2, y + ch * 0.32, ch * 0.1, { align: "center", weight: 600, max: cw * 0.86, colour: dark ? "#1d1f22" : "#f6f1e2" });
    }
  } });
function ware(k: Kit, kind: string, i: number, w: number, h: number, x: number, y: number, z: number, rx = 0) {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.getAttribute("uv");
  for (let v = 0; v < uv.count; v++) uv.setXY(v, ((i % 4) + uv.getX(v)) / 4, (1 - Math.floor(i / 4) + uv.getY(v)) / 2);
  k.geo(wares(kind), g, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, Math.PI, 0)).setPosition(x, y, z), true);
}

function shelves(k: Kit, w: number, kind: string, random: () => number) {
  const goods = GOODS[kind]!;
  const unit = (x: number, z: number, l: number, levels: number, turn: number) =>
    k.at(x, 0, z, turn, () => {
      const top = 0.18 + levels * 0.36;
      k.box("laminate#d9d2c4", l, top, 0.03, 0, 0.02, 0.2, { bevel: 0.003 });
      for (const s of [-1, 1]) k.box("laminate#d9d2c4", 0.03, top, 0.42, (s * l) / 2, 0.02, 0, { bevel: 0.003 });
      for (let i = 0; i < levels; i++) {
        const y = 0.14 + i * 0.36;
        k.box("laminate#d9d2c4", l, 0.024, 0.42, 0, y, 0, { bevel: 0.003 });
        k.box("paint#f3f2ec", l, 0.03, 0.006, 0, y - 0.004, -0.213, { bevel: 0 });
        let u = -l / 2 + 0.06;
        while (u < l / 2 - 0.1) {
          const design = Math.floor(random() * 8);
          const colour = goods[design % goods.length]!;
          const n = 2 + Math.floor(random() * 5);
          const pw = kind === "books" ? 0.13 : 0.07 + random() * 0.08;
          const ph = kind === "books" ? 0.2 + random() * 0.04 : 0.12 + random() * 0.14;
          for (let j = 0; j < n && u < l / 2 - 0.1; j++) {
            if (random() < 0.08) {
              u += pw;
              continue;
            }
            if (kind !== "books" && ph > 0.2) k.cyl(`gloss${colour}`, pw * 0.42, ph, u + pw / 2, y + 0.024, -0.08, { sides: 12 });
            else if (kind === "books") {
              k.box("paint#e8e4d8", pw - 0.01, ph, 0.03, u + pw / 2, y + 0.024, -0.05, { rx: 0.12, bevel: 0.001 });
              ware(k, kind, design, pw - 0.006, ph, u + pw / 2, y + 0.026 + ph / 2, -0.0657, 0.12);
            } else {
              k.box(`gloss${colour}`, pw - 0.008, ph, 0.12, u + pw / 2, y + 0.024, -0.1, { bevel: 0.003 });
              ware(k, kind, design, pw - 0.014, ph - 0.006, u + pw / 2, y + 0.024 + ph / 2, -0.1606);
            }
            u += pw;
          }
          u += 0.015;
        }
      }
      k.box("glow12#fff0d8", l - 0.1, 0.01, 0.03, 0, top - 0.02, -0.16, { bevel: 0 });
    });
  for (let x = -w / 2 + 1.1; x < w / 2 - 0.9; x += 2.02) unit(x, 5.2, 2, 6, 0);
  for (const s of [-1, 1]) for (const z of [1.6, 3.7]) unit(s * (w / 2 - 0.26), z, 2, 6, s * (Math.PI / 2));
  for (const x of [-w / 4, w / 4]) for (const d of [0, 1]) unit(x, 2.4 + (d ? 0.23 : -0.23), 2.6, 3, d ? Math.PI : 0);
  k.box("laminate#d9d2c4", 1.8, 0.95, 0.7, 0, 0.004, 3.9, { bevel: 0.01 });
  k.box("plastic#1b1c1e", 0.36, 0.28, 0.04, 0.3, 1.08, 3.95, { rx: 0.2, bevel: 0.008 });
}

function coffeeBar(k: Kit, w: number) {
  k.box("wood#7d5a3a", 7, 1.02, 0.7, 0, 0.02, 2.2, { bevel: 0.006 });
  for (let i = 0; i < 34; i++) k.box("wood#a47a4e", 0.05, 0.96, 0.02, -3.4 + i * 0.206, 0.04, 1.84, { bevel: 0.004 });
  k.box("laminate#2a2d30", 7.1, 0.04, 0.84, 0, 1.04, 2.2, { bevel: 0.01 });
  k.box("glass#dfeae6", 2.2, 0.4, 0.6, 2, 1.08, 2.2, { bevel: 0.004 });
  k.at(-1.4, 1.08, 2.25, 0, () => {
    k.box("steel", 0.9, 0.42, 0.5, 0, 0.04, 0, { bevel: 0.02 });
    for (const x of [-0.25, 0.25]) k.cyl("chrome", 0.035, 0.09, x, 0.02, 0.28, { sides: 18 });
    for (let i = 0; i < 14; i++) k.cyl("gloss#eeece6", 0.04, 0.07, -0.38 + (i % 7) * 0.125, 0.46, -0.1 + Math.floor(i / 7) * 0.12, { sides: 16 });
  });
  k.box("wood#7d5a3a", w - 1, 2.2, 0.36, 0, 0.02, 5.2, { bevel: 0.006 });
  for (const y of [1.2, 1.65]) for (let i = 0; i < 26; i++) k.cyl(["gloss#eeece6", "glass#cfd8d3", "gloss#3d2a1c"][i % 3]!, 0.045, 0.12 + (i % 4) * 0.03, -4.4 + i * 0.35, y, 4.98, { sides: 14 });
  for (const y of [1.17, 1.62]) k.box("wood#a47a4e", w - 1.6, 0.03, 0.26, 0, y, 4.95, { bevel: 0.004 });
  for (const y of [1.61, 2.1]) k.box("glow30#ffdcae", w - 1.7, 0.008, 0.02, 0, y, 4.86, { bevel: 0 });
  k.box("glow24#ffe6c4", 2.1, 0.006, 0.02, 2, 1.465, 1.95, { bevel: 0 });
  k.box("steel", 2.1, 0.01, 0.5, 2, 1.27, 2.2, { bevel: 0.002 });
  const menu = drawnKey("menu", { w: 3.6, h: 0.8, lit: 0.9, pxPerM: 380, draw: (c, pw, ph) => {
    c.fillStyle = "#17191a";
    c.fillRect(0, 0, pw, ph);
    for (const [i, [a, b]] of ([["Flat white", "4.20"], ["Filter", "3.40"], ["Cappuccino", "4.40"], ["Tea", "3.10"], ["Toastie", "7.50"], ["Croissant", "3.90"], ["Porridge", "5.20"], ["Orange juice", "4.60"]] as const).entries()) {
      const x = pw * (0.03 + 0.25 * (i % 4));
      const y = ph * (i < 4 ? 0.32 : 0.72);
      text(c, a, x, y, ph * 0.13, { weight: 500, colour: "#f1e8d6" });
      text(c, b, x, y + ph * 0.17, ph * 0.11, { weight: 400, colour: "#c9a86a" });
    }
  } });
  k.print(menu, 3.6, 0.8, 0, 2.5, 4.9, { ry: Math.PI });
  for (const [x, z] of [[-4.6, 0.9], [-2.8, 0.8], [3.4, 0.8], [5, 0.95]] as const) {
    k.cyl("laminate#e2ded3", 0.34, 0.03, x, 0.72, z, { sides: 36 });
    k.cyl("steel", 0.03, 0.72, x, 0, z, { sides: 16 });
    k.cyl("steel", 0.22, 0.015, x, 0, z, { sides: 30 });
    for (const s of [-1, 1]) chair(k, x + s * 0.62, z, s * -Math.PI / 2);
  }
}

function chair(k: Kit, x: number, z: number, ry: number) {
  const m: Mat = "wood#8a6440";
  k.at(x, 0, z, ry, () => {
    k.box(m, 0.4, 0.025, 0.4, 0, 0.44, 0, { bevel: 0.01 });
    k.box(m, 0.4, 0.22, 0.02, 0, 0.62, -0.19, { rx: -0.12, bevel: 0.008 });
    for (const sx of [-1, 1]) {
      k.pipe("steel#2b2d30", [[sx * 0.18, 0, 0.18], [sx * 0.17, 0.44, 0.16]], 0.011);
      k.pipe("steel#2b2d30", [[sx * 0.19, 0, -0.2], [sx * 0.17, 0.44, -0.17], [sx * 0.17, 0.83, -0.215]], 0.011, { bend: 0.03 });
    }
  });
}

async function furnish(stage: Stage) {
  const k = stage.kit;
  k.at(0, Y, 0, 0, () => {
    for (const [x, z, ry] of [[-5.4, 0.1, 0], [21.4, -0.4, 0], [8, 8.6, Math.PI]] as const) k.at(x, 0, z, ry, () => binStation(k));
    for (const [x, z, w] of [[-17, -10.8, 1.6], [22.2, 0.9, 2.4], [31.2, 0.9, 2.4], [6.4, -11, 2.4]] as const) k.at(x, 0, z, 0, () => planter(k, w, 0.7, 0.52));
    k.at(26.8, 0, 3.6, 0, () => lightBox(k, advert("sunrise")));
    serviceDoor(k, X1 - 0.06, -9, { ry: -Math.PI / 2, colour: "#a99c86" });
    exitSign(k, X1 - 0.05, 2.35, -9, { ry: -Math.PI / 2 });
    for (const x of [-3, 20]) exitSign(k, x, 3.4, 3.4, { ceiling: C });
  });
  for (const [i, [x, z, h, name]] of ([[-17, -10.8, 1.35, "potted-plant-01"], [21.6, 0.9, 0.9, "potted-plant-02"], [22.7, 0.9, 1.4, "potted-plant-01"], [30.6, 0.9, 1.35, "potted-plant-01"], [31.8, 0.9, 0.9, "potted-plant-02"], [5.8, -11, 0.95, "potted-plant-02"], [7, -11, 0.85, "potted-plant-02"]] as const).entries()) {
    const plant = await model(name, h);
    plant.position.set(x, Y + 0.12, z);
    plant.rotation.y = i * 1.7;
    stage.add(plant, `Plant ${i + 1}`);
  }
  for (let i = 0; i < 15; i++) {
    const cake = i > 11;
    const pastry = await model(cake ? "carrot_cake" : "croissant", cake ? 0.075 : 0.058);
    pastry.position.set(SHOPS[1].x + (cake ? 1.2 + (i - 12) * 0.75 : 1.1 + (i % 6) * 0.34), Y + (cake ? 1.081 : 1.281), Z1 + (i % 12 > 5 ? 2.32 : 2.06));
    pastry.rotation.y = i * 1.3;
    stage.add(pastry, cake ? `Cake ${i - 11}` : `Croissant ${i + 1}`);
  }
  const at = (x: number, y: number, z: number, ry = 0) => ({ x, y: Y + y, z, ry });
  const gateScreen = screen(1.06, 0.6, (c, w, h, t) => {
    const later = Math.floor(t / 7) % 2;
    airlineMark("", AIRLINE.navy)(c, w, h * 0.26);
    c.fillStyle = "#f3f5f6";
    c.fillRect(0, h * 0.26, w, h * 0.74);
    text(c, "NW 0412", w * 0.05, h * 0.42, h * 0.15, { colour: "#16304f", weight: 700 });
    text(c, "14:35", w * 0.95, h * 0.42, h * 0.15, { colour: "#16304f", weight: 700, align: "right" });
    text(c, "Kestrel Bay", w * 0.05, h * 0.62, h * 0.17, { colour: "#1b242c", weight: 700 });
    c.fillStyle = later ? "#2f7a4f" : AIRLINE.gold;
    c.fillRect(0, h * 0.76, w, h * 0.24);
    text(c, later ? "Boarding: rows 18 to 32" : "Boarding group 2", w * 0.05, h * 0.885, h * 0.12, { colour: later ? "#ffffff" : "#15202b", weight: 600 });
  }, at(GATE_X - 3.4 + 0.78, 2.01, -9.572), { pxPerM: 900, key: (t) => Math.floor(t / 7) % 2, lit: 0.95 });
  stage.add(gateScreen.mesh, "Gate screen");
  stage.tick(gateScreen.update);
  const hang = (x: number, z: number, w: number, h: number, name: string, draw: Parameters<typeof panel>[2], y = 3.3) => {
    k.box("paint#15293d", w + 0.06, h + 0.06, 0.14, x, Y + y, z, { bevel: 0.01 });
    for (const s of [-1, 1]) {
      k.cyl("alu", 0.01, C - y - h - 0.05, x + s * w * 0.4, Y + y + h + 0.05, z, { sides: 8 });
      stage.add(panel(w, h, draw, at(x, y + h / 2 + 0.03, z + s * 0.072, s > 0 ? 0 : Math.PI), { lit: 0.95, pxPerM: 260 }), name);
    }
  };
  for (const [x, n] of [[-8, "10"], [6, "11"], [GATE_X, "12"], [37, "14"]] as const)
    hang(x, -1.6, 1.5, 0.75, `Gate ${n} sign`, (c, w, h) => {
      c.fillStyle = AIRLINE.gold;
      c.fillRect(0, 0, w, h);
      pictogram.plane!(c, w * 0.24, h * 0.5, h * 0.62, "#15202b");
      text(c, n, w * 0.68, h * 0.54, h * 0.72, { align: "center", colour: "#15202b", weight: 700 });
    });
  hang(13, 4.4, 5, 0.6, "Gates sign", (c, w, h) => {
    c.fillStyle = "#15293d";
    c.fillRect(0, 0, w, h);
    c.fillStyle = AIRLINE.gold;
    c.fillRect(0, 0, h, h);
    pictogram.plane!(c, h / 2, h / 2, h * 0.7, "#15293d");
    text(c, "Gates 10-14", h * 1.3, h * 0.54, h * 0.46);
    text(c, "Baggage reclaim   Way out", w * 0.98, h * 0.54, h * 0.34, { align: "right", weight: 400 });
  });
  hang(-1.5, 2.6, 2.3, 1.35, "Departures screen", flightTable(DEPARTURES.slice(2, 11), "Departures"), 2.7);
  stage.put(await scannedBag("soft-cabin"), [3.05, Y, -2.95], 0.25, "Cabin case");
  stage.put(await scannedBag("hand"), [11.75, Y, -3.05], -0.3, "Tote");
  stage.put(await scannedBag("shoulder"), [-11.3, Y, -7.35], 0.5, "Backpack");
  stage.piece("Bags by the seats", (b) => {
    b.at(-9.9, 0, -7.2, 0.5, () => bag(b, { ...BAGS[10]!, seed: 501, handle: 0.35 }));
    b.at(12.7, 0, -2.8, -0.3, () => bag(b, { ...BAGS[9]!, seed: 502 }));
    b.at(17.4, 0, -7, 1.2, () => bag(b, { ...BAGS[8]!, seed: 503 }));
  }, [0, Y, 0]);
}
