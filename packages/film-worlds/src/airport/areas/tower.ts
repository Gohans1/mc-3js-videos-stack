import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, skyHour, type SkyHour, type SkyLight, Stage } from "../area";
import type { Kit } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { screen, text } from "../signs";
import { fireExtinguisher } from "../things/building";
import { clock, type Feed, feedPicture, loadFeeds } from "../things/feeds";
import { clipboard, paperCup, radio, wasteBin } from "../things/clutter";
import { binders, deskPhone, filingCabinet, keyboard, MONITOR, monitor, mug, papers } from "../things/office";
import { taskChair } from "../things/security";
import { plant } from "../things/woods";
import { airfield, RUNWAY_SPEC, RUNWAY_TREES, TOWER } from "./runway";

export const CAB = { sides: 12, foot: 5.2, sill: 1, glass: 2.75, lean: 0.24, ceiling: 3.55, desk: 3.95, height: 31.6, seats: [0.62, 0, -0.62] } as const;

const MOOD: Record<SkyHour, [number, number, number]> = { day: [2.6, 2.3, 1.9], overcast: [1.6, 1.4, 1.15], sunset: [1, 0.86, 0.68], night: [0.85, 0.78, 0.68] };

export const TOWER_SPEC: AreaSpec = {
  name: "tower",
  room: { min: [-7, 0, -7], max: [7, CAB.ceiling, 7] },
  eye: [-1, 1.6, 0],
  spacing: 1.6,
  near: 0.1,
  far: 12000,
  exposure: { day: 2.1, overcast: 2.6, sunset: 1.9, night: 2.4 },
  live: { centre: [-160, -20, 0], radius: 250 },
  outside: Object.fromEntries(Object.entries(RUNWAY_SPEC.outside).map(([d, sky]) => [d, { ...sky, mood: MOOD[d as SkyHour] }])) as Record<SkyHour, SkyLight>,
};

const step = (Math.PI * 2) / CAB.sides;
const toward = (k: Kit, a: number, draw: () => void) => k.at(0, 0, 0, a, draw);
const RUNWAY_SIDE = -Math.PI / 2;

export async function towerCab(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const field = airfield(stage, skyHour(opts.daylight), [-TOWER.x, -CAB.height, -TOWER.z]);
  field.userData.skyLit = true;
  await plant(stage, renderer, RUNWAY_TREES.map(([x, y, z, h]) => [x - TOWER.x, y - CAB.height, z - TOWER.z, h] as const));
  const k = stage.kit;
  shell(k);
  desks(stage, opts.daylight === "night", await loadFeeds([["apron", "STAND 21"], ["runway", "THRESHOLD 27"]]));
  middle(k);
  gallery(k);
  const area = await stage.finish(renderer, TOWER_SPEC, opts);
  if (opts.daylight === "night") for (const m of area.fixed) if (m.name.startsWith("glass")) for (const mat of [m.material].flat()) if (mat instanceof THREE.MeshStandardMaterial) mat.envMapIntensity = 0.15;
  return area;
}

function shell(k: Kit) {
  k.cyl("carpetTile#a39a8c", 5.36, 0.02, 0, -0.02, 0, { sides: CAB.sides, bevel: 0 });
  k.cyl("wall#e4e1d8", 6.35, 0.06, 0, CAB.ceiling, 0, { sides: 48, bevel: 0 });
  const [grid, reach] = [0.6, 5.85];
  for (let n = -9; n <= 9; n++) {
    const half = Math.sqrt(reach ** 2 - (n * grid) ** 2);
    k.box("paint#d2d0c8", 0.024, 0.008, half * 2, n * grid, CAB.ceiling - 0.008, 0, { bevel: 0 });
    k.box("paint#d2d0c8", half * 2, 0.0076, 0.024, 0, CAB.ceiling - 0.0076, n * grid, { bevel: 0 });
  }
  k.cyl("paint#e6e6e1", 6.6, 0.4, 0, CAB.ceiling + 0.08, 0, { sides: 48, bevel: 0.08 });
  for (let i = 0; i < CAB.sides; i++)
    toward(k, (i + 0.5) * step, () => {
      const w = 2 * CAB.foot * Math.tan(Math.PI / CAB.sides);
      k.box("fabric#a9b2b6", w - 0.02, CAB.sill - 0.04, 0.1, 0, 0, CAB.foot - 0.05, { bevel: 0.006 });
      k.box("paint#d9dad5", w + 0.1, CAB.sill, 0.1, 0, 0, CAB.foot + 0.06, { bevel: 0.01 });
      k.box("laminate#33393e", w + 0.02, 0.03, 0.28, 0, CAB.sill - 0.03, CAB.foot - 0.06, { bevel: 0.006 });
      k.with(new THREE.Matrix4().makeTranslation(0, CAB.sill, CAB.foot).multiply(new THREE.Matrix4().makeRotationX(CAB.lean)), () => {
        k.sheet("glass#dcebe6", w + 0.62, CAB.glass, 0, CAB.glass / 2, 0, { ry: Math.PI });
        k.box("paint#24282b", w + 0.1, 0.05, 0.07, 0, 0, 0, { bevel: 0.006 });
        k.box("paint#24282b", w + 0.66, 0.05, 0.07, 0, CAB.glass - 0.05, 0, { bevel: 0.006 });
      });
      const c = CAB.foot / Math.cos(Math.PI / CAB.sides);
      const top = c + (CAB.glass * Math.sin(CAB.lean)) / Math.cos(Math.PI / CAB.sides);
      k.at(0, 0, 0, step / 2, () => {
        k.pipe("paint#24282b", [[0, CAB.sill, c], [0, CAB.sill + CAB.glass * Math.cos(CAB.lean), top]], 0.036, { sides: 10 });
      });
      const down = [0, 0, 0, 0.5, 0, 0.35, 0.9, 0.62, 0.62, 1.15, 0.3, 0][i]!;
      if (i % 3 === 1) k.box("fabric#5d666b", 0.9, 0.62, 0.02, 0, 0.2, CAB.foot - 0.115, { bevel: 0.004 });
      k.with(new THREE.Matrix4().makeTranslation(0, CAB.ceiling - 0.04, CAB.foot + (CAB.ceiling - 0.04 - CAB.sill) * Math.tan(CAB.lean) - 0.07), () => {
        k.cyl("alu#8f9497", 0.028, w + 0.36, 0, 0, 0, { axis: "x", sides: 14 });
        if (!down) return;
        k.with(new THREE.Matrix4().makeRotationX(CAB.lean), () => {
          k.sheet("mesh#2c3134", w + 0.3 - down * 0.2, down, 0, -down / 2, 0, { ry: Math.PI });
          k.box("alu#8f9497", w + 0.3 - down * 0.2, 0.02, 0.012, 0, -down, 0, { bevel: 0.003 });
        });
      });
      if (i % 2) k.box("rubber#17191b", 0.6, 0.012, 0.1, 0, CAB.sill + 0.001, CAB.foot - 0.1, { bevel: 0.002 });
    });
  for (let i = 0; i < 12; i++) toward(k, i * step, () => {
    k.cyl("paint#111315", 0.05, 0.12, 0, CAB.ceiling - 0.12, 3.5, { sides: 20 });
    k.cyl("mood95#ffe2b8", 0.034, 0.004, 0, CAB.ceiling - 0.123, 3.5, { sides: 20 });
    if (i % 3 === 0) {
      k.box("alu#5b5f62", 0.6, 0.02, 0.14, 0, CAB.ceiling - 0.02, 4.7, { bevel: 0.003 });
      k.cyl("plastic#d9d9d4", 0.05, 0.04, 0.4, CAB.ceiling - 0.04, 2.4, { sides: 20 });
    }
  });
}

const strip = (n: number) => {
  const flights = [["NW412", "B738", "KBAY", "27"], ["KS2207", "A320", "HLVN", "27"], ["HV118", "B738", "CLDR", "27"], ["CG55", "AT76", "ELSN", "27"], ["NW933", "B738", "HLVN", "27"]] as const;
  const f = flights[n % flights.length]!;
  return drawnKey(`strip_${n}`, { w: 0.2, h: 0.025, pxPerM: 2400, roughness: 0.8, draw: (c, w, h) => {
    c.fillStyle = n % 2 ? "#f3efdf" : "#e6eef2";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#6d7072";
    c.lineWidth = 1;
    for (const u of [0.26, 0.42, 0.6, 0.72, 0.84]) c.strokeRect(w * u, 0, 1, h);
    c.strokeRect(w * 0.6, h * 0.5, w * 0.4, 1);
    text(c, f[0], w * 0.02, h * 0.52, h * 0.62, { colour: "#15181b", weight: 700, font: "Consolas, monospace" });
    text(c, f[1], w * 0.28, h * 0.3, h * 0.38, { colour: "#15181b", font: "Consolas, monospace" });
    text(c, String(4100 + n * 137), w * 0.28, h * 0.76, h * 0.38, { colour: "#15181b", font: "Consolas, monospace" });
    text(c, f[2], w * 0.44, h * 0.52, h * 0.5, { colour: "#15181b", font: "Consolas, monospace" });
    text(c, f[3], w * 0.62, h * 0.28, h * 0.42, { colour: "#15181b", font: "Consolas, monospace" });
    c.strokeStyle = "#23408a";
    c.lineWidth = h * 0.07;
    c.beginPath();
    c.moveTo(w * (0.74 + (n % 3) * 0.02), h * 0.8);
    c.lineTo(w * 0.78, h * 0.25);
    c.lineTo(w * 0.82, h * 0.7);
    if (n % 2) c.arc(w * 0.92, h * 0.3, h * 0.16, 0, 6);
    c.stroke();
  } });
};

function radar(c: CanvasRenderingContext2D, w: number, h: number, t: number) {
  c.fillStyle = "#050a0c";
  c.fillRect(0, 0, w, h);
  const [cx, cy, r] = [w / 2, h / 2, h * 0.46];
  c.strokeStyle = "#1f3b40";
  c.lineWidth = h * 0.003;
  for (let i = 1; i < 5; i++) {
    c.beginPath();
    c.arc(cx, cy, (r * i) / 4, 0, 7);
    c.stroke();
  }
  c.strokeStyle = "#dfe6e2";
  c.lineWidth = h * 0.008;
  c.beginPath();
  c.moveTo(cx - h * 0.035, cy);
  c.lineTo(cx + h * 0.035, cy);
  c.stroke();
  c.setLineDash([h * 0.012, h * 0.012]);
  c.lineWidth = h * 0.003;
  c.beginPath();
  c.moveTo(cx + h * 0.04, cy);
  c.lineTo(cx + r, cy);
  c.stroke();
  c.setLineDash([]);
  const seen = Math.floor(t / 4.8) * 4.8;
  for (const [i, [id, x, y, dx, dy, level, kt]] of ([["NW412", 0.62, 0.02, -0.004, 0, "021", 15], ["KS2207", 0.85, -0.36, -0.003, 0.0025, "046", 21], ["HV118", -0.4, 0.05, -0.0045, 0, "038", 23], ["CG55", 0.2, 0.7, 0.003, -0.002, "060", 19], ["N37VA", -0.3, -0.55, 0.0015, 0.001, "012", 9]] as const).entries()) {
    const [px, py] = [cx + (x + dx * (seen % 90)) * r, cy + (y + dy * (seen % 90)) * r];
    c.fillStyle = "#62f08c";
    c.fillRect(px - h * 0.006, py - h * 0.006, h * 0.012, h * 0.012);
    c.fillStyle = "#2a6d42";
    for (let j = 1; j < 5; j++) c.fillRect(px - dx * 14 * j * r - h * 0.003, py - dy * 14 * j * r - h * 0.003, h * 0.006, h * 0.006);
    text(c, id, px + h * 0.03, py - h * 0.035, h * 0.03, { colour: "#62f08c", weight: 500, font: "Consolas, monospace" });
    text(c, `${level} ${kt}`, px + h * 0.03, py - h * 0.004, h * 0.03, { colour: "#62f08c", weight: 500, font: "Consolas, monospace" });
    c.strokeStyle = "#2f7d4c";
    c.beginPath();
    c.moveTo(px, py);
    c.lineTo(px + h * 0.028, py - h * 0.02);
    c.stroke();
    if (i === 0) text(c, "ILS 27", w * 0.03, h * 0.05, h * 0.035, { colour: "#c9d2cf", weight: 500, font: "Consolas, monospace" });
  }
  text(c, `${clock(t)} Z`, w * 0.97, h * 0.05, h * 0.035, { colour: "#c9d2cf", weight: 500, align: "right", font: "Consolas, monospace" });
}

function weather(c: CanvasRenderingContext2D, w: number, h: number, t: number) {
  c.fillStyle = "#06090b";
  c.fillRect(0, 0, w, h);
  const gust = (n: number) => Math.round(8 + 2 * Math.sin(Math.floor(t / 2) * 1.7 + n));
  const [cx, cy, r] = [w * 0.27, h * 0.5, h * 0.38];
  c.strokeStyle = "#8fa3a8";
  c.lineWidth = h * 0.012;
  c.beginPath();
  c.arc(cx, cy, r, 0, 7);
  c.stroke();
  const a = ((262 + 6 * Math.sin(Math.floor(t / 2))) * Math.PI) / 180;
  c.strokeStyle = "#ffd23e";
  c.lineWidth = h * 0.03;
  c.beginPath();
  c.moveTo(cx + Math.sin(a) * r, cy - Math.cos(a) * r);
  c.lineTo(cx + Math.sin(a) * r * 0.35, cy - Math.cos(a) * r * 0.35);
  c.stroke();
  text(c, `${gust(0)}`, cx, cy, h * 0.24, { align: "center", colour: "#ffffff" });
  for (const [i, [label, value]] of ([["RWY", "27"], ["ALTM", "30.02"], ["VIS", "10 SM"], ["TEMP", "17/9"]] as const).entries()) {
    text(c, label, w * 0.56, h * (0.16 + i * 0.23), h * 0.1, { colour: "#8fa3a8", weight: 500 });
    text(c, value, w * 0.97, h * (0.16 + i * 0.23), h * 0.16, { colour: i ? "#ffffff" : "#62f08c", align: "right" });
  }
}

const RADIO = drawnKey("tower_radio", { w: 0.3, h: 0.2, pxPerM: 2000, lit: 0.8, draw: (c, w, h) => {
  c.fillStyle = "#1b1e21";
  c.fillRect(0, 0, w, h);
  const keys = ["TWR 118.700", "GND 121.900", "CLR 119.250", "APP 124.350", "GUARD 121.5", "ATIS 127.85", "FIRE 1", "OPS", "MET", "TWR 2", "RAMP N", "RAMP S"];
  for (const [i, words] of keys.entries()) {
    const [x, y] = [w * (0.03 + (i % 3) * 0.325), h * (0.05 + Math.floor(i / 3) * 0.24)];
    c.fillStyle = i === 0 ? "#2f9b54" : i === 6 ? "#9b2a22" : i === 4 ? "#a67a18" : "#3c4a57";
    c.beginPath();
    c.roundRect(x, y, w * 0.295, h * 0.2, h * 0.02);
    c.fill();
    text(c, words, x + w * 0.147, y + h * 0.1, h * 0.062, { align: "center", weight: 600, max: w * 0.27 });
  }
} });

const FIELD_LAMPS = drawnKey("tower_field_lamps", { w: 0.52, h: 0.2, pxPerM: 1500, lit: 0.7, draw: (c, w, h) => {
  c.fillStyle = "#0d1316";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#39424a";
  c.fillRect(w * 0.03, h * 0.2, w * 0.7, h * 0.12);
  c.fillRect(w * 0.03, h * 0.56, w * 0.7, h * 0.06);
  for (const x of [0.05, 0.3, 0.66]) c.fillRect(w * x, h * 0.3, w * 0.025, h * 0.3);
  for (let i = 0; i < 30; i++) for (const [y, colour] of [[0.19, "#fff3d6"], [0.33, "#fff3d6"], [0.59, "#2bff7a"]] as const) {
    c.fillStyle = colour;
    c.fillRect(w * (0.035 + i * 0.0238), h * y, w * 0.005, h * 0.02);
  }
  c.fillStyle = "#ff3a26";
  for (const x of [0.05, 0.3, 0.66]) c.fillRect(w * x, h * 0.44, w * 0.025, h * 0.03);
  for (const [i, words] of ["EDGE 3", "CENTRE 3", "APPROACH 4", "PAPI ON", "STOP BARS", "TAXIWAY A"].entries()) {
    const [x, y] = [w * (0.76 + (i % 2) * 0.12), h * (0.06 + Math.floor(i / 2) * 0.31)];
    c.fillStyle = i === 4 ? "#7d2a22" : i % 3 ? "#2c5b46" : "#3c4a57";
    c.fillRect(x, y, w * 0.11, h * 0.26);
    text(c, words, x + w * 0.055, y + h * 0.13, h * 0.075, { align: "center", weight: 600, max: w * 0.1 });
  }
  text(c, "27", w * 0.71, h * 0.26, h * 0.09, { align: "right", colour: "#0d1316", weight: 800 });
  text(c, "FIELD LIGHTING   LOCAL CONTROL", w * 0.03, h * 0.86, h * 0.08, { colour: "#9fb0b4", weight: 500 });
} });

function consolePanel(k: Kit, i: number) {
  const besideRadio = i === -2 || i === 1 || i === 4;
  const { desk } = CAB;
  k.with(new THREE.Matrix4().makeTranslation(0, 0.86, desk + 0.42).multiply(new THREE.Matrix4().makeRotationX(0.35)).multiply(new THREE.Matrix4().makeRotationY(Math.PI)).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.0155)), () => {
    if (i === -4 || i === -1 || i === 2 || i === 5) {
      k.box("plastic#15181a", 0.56, 0.236, 0.014, 0, -0.118, 0.004, { bevel: 0.004 });
      k.print(FIELD_LAMPS, 0.52, 0.2, 0, 0, 0.0115);
      k.box("plastic#1b1e21", 0.055, 0.2, 0.045, 0.37, -0.1, 0.02, { bevel: 0.014 });
      k.pipe("rubber#141516", [[0.37, -0.09, 0.04], [0.33, -0.12, 0.05], [0.31, -0.06, 0.02]], 0.003, { bend: 0.03, sides: 6 });
    } else {
      for (const [x, w] of besideRadio ? ([[0.2, 0.44]] as const) : ([[-0.24, 0.36], [0.2, 0.44]] as const)) {
        k.box("paint#30363a", w, 0.2, 0.006, x, -0.1, 0.002, { bevel: 0.002 });
        for (const sx of [-1, 1]) for (const y of [-0.085, 0.085]) k.cyl("steel", 0.004, 0.002, x + sx * (w / 2 - 0.012), y, 0.006, { axis: "z", sides: 8, bevel: 0 });
      }
      if (!besideRadio) for (let n = 0; n < 12; n++) k.box(n === 4 ? "glow1.2#58d078" : n === 9 ? "glow1.2#ffb03a" : "plastic#c9cbc6", 0.032, 0.026, 0.008, -0.36 + (n % 6) * 0.048, 0.03 - Math.floor(n / 6) * 0.06, 0.008, { bevel: 0.002 });
      for (const n of [0, 1, 2]) {
        k.cyl("rubber#17181a", 0.016, 0.022, 0.05 + n * 0.09, -0.045, 0.014, { axis: "z", sides: 20, bevel: 0.003 });
        k.box("paint#e6e3da", 0.003, 0.012, 0.001, 0.05 + n * 0.09, -0.037, 0.0256, { bevel: 0 });
      }
      for (let n = 0; n < 60; n++) k.box("rubber#0c0d0e", 0.004, 0.004, 0.001, 0.02 + (n % 12) * 0.012, 0.02 + Math.floor(n / 12) * 0.012, 0.0055, { bevel: 0 });
      k.print(plateKey("CRASH ALARM TEST  0600", 0.14, 0.02, "#30363a", "#e6e3da"), 0.14, 0.02, 0.32, 0.05, 0.0056);
    }
  });
}

function desks(stage: Stage, night: boolean, feeds: readonly Feed[]) {
  const camera = (n: number) => (c: CanvasRenderingContext2D, w: number, h: number, t: number) => feedPicture(c, feeds[n]!, 0, 0, w, h, t);
  const k = stage.kit;
  const { desk } = CAB;
  const lit = night ? 0.3 : 1.3;
  for (let i = -5; i <= 5; i++) {
    const a = RUNWAY_SIDE + i * 0.21;
    toward(k, a, () => {
      k.box("plastic#a49a88", 0.94, 0.03, 0.86, 0, 0.7, desk, { bevel: 0.005 });
      k.box("wood#6f5336", 0.94, 0.034, 0.03, 0, 0.698, desk - 0.43, { bevel: 0.01 });
      k.box("paint#a3aaad", 0.9, 0.6, 0.02, 0, 0.09, desk + 0.3, { bevel: 0.002 });
      if (Math.abs(i) % 2) k.box("paint#a3aaad", 0.03, 0.7, 0.78, 0, 0, desk + 0.02, { bevel: 0.004 });
      k.box("paint#24292d", 0.92, 0.26, 0.03, 0, 0.73, desk + 0.42, { rx: 0.35, bevel: 0.004 });
      if (i % 3) consolePanel(k, i);
    });
  }
  const put = (a: number, x: number, z: number, turn: number, w: number, h: number, y: number, draw: Parameters<typeof screen>[2], every: number) => {
    const holder = new THREE.Group();
    holder.rotation.y = a;
    const s = screen(w, h, draw, { x, y, z, ry: Math.PI + turn, rx: 0 }, { lit, pxPerM: 1500, key: (t) => Math.floor(t / every) });
    holder.add(s.mesh);
    stage.add(holder);
    stage.tick(s.update);
  };
  for (const [i, off] of CAB.seats.entries()) {
    const a = RUNWAY_SIDE - off;
    toward(k, a, () => {
      for (const [x, turn] of [[-0.36, 0.22], [0.3, -0.18]] as const) k.at(x, 0.6, desk + 0.2, Math.PI + turn, () => k.with(new THREE.Matrix4().makeScale(0.92, 0.92, 0.92), () => monitor(k)));
      k.with(new THREE.Matrix4().makeTranslation(0.62, 0.79, desk + 0.36).multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.4, Math.PI, 0, "YXZ"))), () => {
        k.box("plastic#17191b", 0.32, 0.22, 0.03, 0, -0.03, -0.016, { bevel: 0.004 });
        k.print(RADIO, 0.3, 0.2, 0, 0.08, 0.001);
      });
      k.at(-0.02, 0.73, desk - 0.16, Math.PI + 0.05, () => keyboard(k));
      k.with(new THREE.Matrix4().makeTranslation(-0.62, 0.745, desk - 0.12).multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.16, Math.PI, 0, "YXZ"))), () => {
        k.box("paint#3a4045", 0.24, 0.02, 0.42, 0, 0, 0, { bevel: 0.004 });
        for (const s of [-1, 1]) k.box("alu", 0.008, 0.012, 0.4, s * 0.112, 0.02, 0, { bevel: 0.002 });
        for (let n = 0; n < 6 + i; n++) {
          const z = 0.17 - n * 0.031 - (n > 3 ? 0.05 : 0);
          k.box(n % 2 ? "plastic#b3a23a" : "plastic#3a6ea3", 0.21, 0.007, 0.028, 0, 0.02, z, { bevel: 0.002 });
          k.print(strip(n + i * 3), 0.2, 0.025, 0, 0.0278, z, { rx: -Math.PI / 2 });
        }
      });
      k.at(0.42, 0.73, desk - 0.24, Math.PI - 0.3, () => papers(k, 2 + i, i + 4));
      if (i !== 1) k.at(0.68, 0.73, desk - 0.1, 0, () => mug(k, i ? "#8c2f2a" : "#e6e3da"));
      headset(k, -0.92, 0.73, desk - 0.05);
      k.at(0.86, 0.73, desk + 0.1, Math.PI + 0.5, () => deskMicrophone(k));
      if (i !== 1) k.at(-0.92, 0.73, desk + 0.12, Math.PI + 0.3, () => deskPhone(k));
    });
    stage.piece(["Local controller's chair", "Ground controller's chair", "Clearance controller's chair"][i]!, (p) => taskChair(p, "#2a2f38"), [Math.sin(a) * 3.05, 0, Math.cos(a) * 3.05], a + (i - 1) * 0.12);
    put(a, -0.36 - Math.sin(0.22) * MONITOR.z * 0.92, desk + 0.2 - Math.cos(0.22) * (MONITOR.z * 0.92 + 0.001), 0.22, MONITOR.w * 0.92, MONITOR.h * 0.92, 0.6 + MONITOR.y * 0.92, radar, 4.8);
    put(a, 0.3 + Math.sin(0.18) * MONITOR.z * 0.92, desk + 0.2 - Math.cos(0.18) * (MONITOR.z * 0.92 + 0.001), -0.18, MONITOR.w * 0.92, MONITOR.h * 0.92, 0.6 + MONITOR.y * 0.92, weather, 2);
  }
  for (const [i, a] of [RUNWAY_SIDE + 0.31, RUNWAY_SIDE - 0.31, RUNWAY_SIDE + 1.05, RUNWAY_SIDE - 1.05].entries()) {
    const raised = (ry: number) => k.with(new THREE.Matrix4().makeTranslation(0, 0.99, desk + 0.36).multiply(new THREE.Matrix4().makeRotationY(ry)), () => {
      k.cyl("steel#5d6265", 0.016, 0.3, 0, -0.26, 0.05, { sides: 12 });
      k.box("plastic#17191b", 0.4, 0.27, 0.03, 0, 0.0, 0, { bevel: 0.006 });
      k.box("plastic#1d2023", 0.2, 0.14, 0.05, 0, 0.06, -0.03, { bevel: 0.012 });
    });
    toward(k, a, () => raised(Math.PI));
    put(a, 0, desk + 0.3445, 0, 0.37, 0.235, 1.128, [SEQUENCE, camera(0), camera(1), SEQUENCE][i]!, 1);
    toward(k, a, () => {
      k.at(0.3, 0.73, desk - 0.18, Math.PI + 0.2 - i * 0.13, () => papers(k, 3, 20 + i));
      k.at(-0.3, 0.73, desk - 0.05, Math.PI, () => (i % 2 ? deskPhone(k) : clipboard(k, i + 3)));
      if (i > 1) k.at(-0.02, 0.73, desk - 0.05, Math.PI + 0.1, () => radio(k));
      k.at(0.05, 0.73, desk - 0.25, i, () => (i % 2 ? paperCup(k) : mug(k, "#6f8a4a")));
    });
  }
  for (const [a, draw, every] of [[RUNWAY_SIDE + 0.31, weather, 2], [RUNWAY_SIDE - 0.31, (c: CanvasRenderingContext2D, w: number, h: number, t: number) => {
    c.fillStyle = "#050505";
    c.fillRect(0, 0, w, h);
    text(c, clock(t), w / 2, h * 0.42, h * 0.42, { align: "center", colour: "#ff4a36", font: "Consolas, monospace" });
    text(c, "UTC", w / 2, h * 0.82, h * 0.16, { align: "center", colour: "#c9a29a" });
  }, 1]] as const) {
    toward(k, a, () => {
      k.box("plastic#17191b", 0.66, 0.3, 0.05, 0, 3.1, 4.95, { bevel: 0.006 });
      for (const s of [-0.2, 0.2]) k.cyl("steel#6f7375", 0.008, 0.2, s, 3.38, 4.95, { sides: 8 });
    });
    put(a, 0, 4.924, 0, 0.62, 0.26, 3.25, draw, every);
  }
  toward(k, RUNWAY_SIDE + 0.8, () => {
    k.pipe("rubber#141516", [[0, CAB.ceiling, 4.2], [0, 2.32, 4.2]], 0.004, { sides: 6 });
    k.cyl("paint#2f3a34", 0.085, 0.2, 0, 2.2, 4.25, { axis: "z", sides: 28 });
    k.cyl("glassDark", 0.076, 0.006, 0, 2.2, 4.354, { axis: "z", sides: 28 });
    k.box("plastic#17191b", 0.035, 0.13, 0.05, 0, 2, 4.2, { rx: 0.15, bevel: 0.008 });
    k.box("paint#2f3a34", 0.02, 0.04, 0.12, 0, 2.285, 4.25, { bevel: 0.004 });
  });
  for (const [a, turn] of [[RUNWAY_SIDE - 0.3, 0.4], [RUNWAY_SIDE + 0.95, -0.7]] as const) toward(k, a, () => k.at(0, CAB.sill, 5.03, turn, () => binoculars(k)));
}

/** The controllers' second screen: what is due to land and leave. */
const SEQUENCE = (c: CanvasRenderingContext2D, w: number, h: number, t: number) => {
  c.fillStyle = "#0b1016";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#1d3a57";
  c.fillRect(0, 0, w, h * 0.12);
  text(c, "RWY 27  SEQUENCE", w * 0.03, h * 0.062, h * 0.07);
  text(c, `${clock(t)}`, w * 0.97, h * 0.062, h * 0.07, { align: "right" });
  const rows = [["A", "NW412", "B738", "2.1 NM"], ["A", "KS2207", "A320", "7.4 NM"], ["D", "HV118", "B738", "LINE UP"], ["A", "CG55", "AT76", "13 NM"], ["D", "NW933", "B738", "TAXI B"], ["D", "KS340", "A333", "STAND 21"], ["A", "HV76", "B789", "24 NM"]];
  for (const [i, r] of rows.entries()) {
    const y = h * (0.2 + i * 0.113);
    if (i % 2) { c.fillStyle = "#121b25"; c.fillRect(0, y - h * 0.05, w, h * 0.11); }
    const colour = r[0] === "A" ? "#7fd4ff" : "#ffc861";
    for (const [n, x] of [0.04, 0.13, 0.42, 0.66].entries()) text(c, r[n]!, w * x, y, h * 0.075, { colour, weight: 500, font: "Consolas, monospace" });
  }
};

export function deskMicrophone(k: Kit) {
  k.cyl("plastic#1b1d20", 0.062, 0.03, 0, 0, 0, { sides: 28, bevel: 0.008 });
  k.box("plastic#a8322a", 0.03, 0.008, 0.018, 0, 0.029, 0.03, { bevel: 0.003 });
  k.pipe("rubber#1d1f21", [[0, 0.028, -0.02], [0, 0.2, -0.03], [0, 0.29, 0.06], [0, 0.27, 0.13]], 0.0045, { bend: 0.08, sides: 10 });
  k.with(new THREE.Matrix4().makeTranslation(0, 0.27, 0.13).multiply(new THREE.Matrix4().makeRotationX(0.25)), () => k.cyl("rubber#0e0f10", 0.013, 0.05, 0, 0, 0.02, { axis: "z", sides: 16, bevel: 0.006 }));
}

export function binoculars(k: Kit) {
  for (const s of [-1, 1]) {
    k.cyl("rubber#16181a", 0.033, 0.075, s * 0.045, 0.034, 0.05, { axis: "z", sides: 24, bevel: 0.004 });
    k.cyl("glassDark", 0.027, 0.002, s * 0.045, 0.034, 0.0875, { axis: "z", sides: 24 });
    k.cyl("rubber#1d2023", 0.027, 0.07, s * 0.036, 0.034, -0.02, { axis: "z", sides: 24, bevel: 0.008 });
    k.cyl("rubber#101112", 0.021, 0.035, s * 0.032, 0.034, -0.07, { axis: "z", sides: 20, bevel: 0.004 });
  }
  k.cyl("plastic#24272a", 0.012, 0.07, 0, 0.044, -0.01, { axis: "z", sides: 16 });
}

function headset(k: Kit, x: number, y: number, z: number) {
  k.geo("plastic#17191b", new THREE.TorusGeometry(0.075, 0.006, 8, 24, Math.PI).rotateX(-1.35), new THREE.Matrix4().setPosition(x, y + 0.018, z));
  for (const s of [-1, 1]) k.cyl("rubber#141516", 0.034, 0.024, x + s * 0.075, y, z + 0.01, { sides: 22, bevel: 0.008 });
  k.pipe("plastic#17191b", [[x - 0.075, y + 0.015, z + 0.03], [x - 0.06, y + 0.012, z + 0.11], [x - 0.02, y + 0.012, z + 0.14]], 0.003, { bend: 0.03, sides: 6 });
}

function middle(k: Kit) {
  k.at(-0.1, 0, 0, RUNWAY_SIDE, () => {
    k.box("plastic#a49a88", 2.2, 0.03, 0.8, 0, 0.74, 0, { bevel: 0.005 });
    k.box("paint#a3aaad", 2.1, 0.7, 0.03, 0, 0.03, 0.3, { bevel: 0.004 });
    for (const s of [-1, 1]) k.box("paint#a3aaad", 0.04, 0.74, 0.76, s * 1.06, 0, 0, { bevel: 0.004 });
    k.at(-0.45, 0.77, 0.12, Math.PI + 0.1, () => monitor(k, RADIO_LOG));
    k.at(-0.4, 0.77, -0.2, Math.PI, () => keyboard(k));
    k.at(0.75, 0.77, 0.1, Math.PI - 0.2, () => deskPhone(k));
    k.box("plastic#a81b1b", 0.2, 0.05, 0.2, 0.48, 0.77, 0.12, { bevel: 0.012, rx: 0.12 });
    k.box("plastic#8c1616", 0.055, 0.034, 0.2, 0.42, 0.82, 0.12, { bevel: 0.012, rx: 0.12 });
    k.at(0.2, 0.77, -0.16, Math.PI + 0.3, () => papers(k, 4, 9));
    k.at(0.95, 0.77, -0.24, 0, () => mug(k, "#28506e"));
    for (const [i, c] of ["#22364f", "#7b2320", "#25282b"].entries()) k.box(`plastic${c}`, 0.24, 0.045, 0.31, -0.95, 0.77 + i * 0.047, 0.1, { ry: i * 0.09 - 0.1, bevel: 0.004 });
  });
  k.at(0.95, 0, 0.1, RUNWAY_SIDE, () => taskChair(k, "#2a2f38"));
  k.box("rubber#0b0c0d", 1.1, 0.012, 2.6, 3.1, 0.001, 1.4, { bevel: 0 });
  for (let i = 0; i < 7; i++) k.box("tread#6f7375", 1.0, 0.03, 0.27, 3.1, 0.012 - i * 0.0004, 0.3 + i * 0.28, { bevel: 0.003 });
  for (const y of [0.5, 1.02]) k.pipe("steel#9a9ea1", [[2.55, y, 0.05], [2.55, y, 2.72], [3.65, y, 2.72], [3.65, y, 0.05]], y > 1 ? 0.021 : 0.012, { bend: 0.06, sides: 14 });
  for (const [x, z] of [[2.55, 0.05], [2.55, 1.4], [2.55, 2.72], [3.65, 2.72], [3.65, 1.4], [3.65, 0.05]] as const) k.cyl("steel#9a9ea1", 0.019, 1.02, x, 0, z, { sides: 16 });
  for (let i = 0; i < 4; i++) toward(k, Math.PI / 2 + 0.62 + i * 0.25, () => {
    k.box("laminate#8d959b", 1.02, 0.82, 0.46, 0, 0, 4.72, { bevel: 0.005 });
    k.box("plastic#a49a88", 1.06, 0.03, 0.5, 0, 0.82, 4.71, { bevel: 0.005 });
    for (const s of [-1, 1]) {
      k.box("laminate#9aa2a7", 0.49, 0.72, 0.016, s * 0.255, 0.06, 4.485, { bevel: 0.003 });
      k.box("steel", 0.1, 0.01, 0.014, s * 0.1, 0.7, 4.47, { bevel: 0.002 });
    }
    if (i === 1) {
      k.lathe("steel", [[0.07, 0], [0.078, 0.02], [0.07, 0.19], [0.05, 0.215], [0, 0.22]], 0.2, 0.85, 4.7, { sides: 30 });
      k.pipe("plastic#17191b", [[0.26, 0.88, 4.7], [0.31, 0.92, 4.7], [0.31, 1.03, 4.7], [0.25, 1.05, 4.7]], 0.009, { bend: 0.03, sides: 8 });
      for (const [n, x] of [-0.3, -0.19, -0.1].entries()) k.at(x, 0.85, 4.62 + n * 0.05, n, () => mug(k, ["#e6e3da", "#6f8a4a", "#d9a441"][n]));
    }
    if (i === 2) {
      k.box("gloss#1c1e20", 0.5, 0.28, 0.36, 0, 0.85, 4.7, { bevel: 0.012 });
      k.box("glassDark", 0.33, 0.2, 0.006, 0.06, 0.89, 4.518, { bevel: 0.002 });
      k.at(0.36, 0.85, 4.62, 1, () => paperCup(k));
    }
  });
  for (const [i, a] of [1.62, 1.87].entries()) toward(k, a, () => {
    k.at(0, 0, 4.72, Math.PI, () => filingCabinet(k, 3, "#8d9498"));
    if (i) k.at(-0.2, 1.02, 4.72, Math.PI, () => binders(k, 5, 4));
    else k.at(0.05, 1.02, 4.7, Math.PI, () => printer(k));
  });
  k.at(-2.2, 0, 2.9, 0.9, () => wasteBin(k));
  toward(k, Math.PI / 2 - 0.62, () => k.at(0, 0.15, CAB.foot - 0.12, Math.PI, () => fireExtinguisher(k)));
}

const RADIO_LOG = drawnKey("tower_log", { w: MONITOR.w, h: MONITOR.h, lit: 0.9, pxPerM: 1500, draw: (c, w, h) => {
  c.fillStyle = "#e9ecec";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#23364d";
  c.fillRect(0, 0, w, h * 0.09);
  text(c, "TOWER LOG   RUNWAY 27 IN USE", w * 0.02, h * 0.048, h * 0.05);
  const rows = ["1405  WATCH TAKEN OVER, ALL SYSTEMS NORMAL", "1412  RUNWAY INSPECTION COMPLETE, SURFACE DRY", "1418  BIRD PATROL ON TAXIWAY A", "1426  FIRE CATEGORY 7 CONFIRMED", "1433  EDGE LAMP 14 OUT, REPORTED", "1440  WIND 260 / 8 KT"];
  for (const [i, r] of rows.entries()) text(c, r, w * 0.03, h * (0.17 + i * 0.1), h * 0.045, { colour: "#1d2226", weight: 500, font: "Consolas, monospace" });
} });

function printer(k: Kit) {
  k.box("plastic#c9cac6", 0.44, 0.24, 0.36, 0, 0, 0, { bevel: 0.015 });
  k.box("plastic#3b3f43", 0.4, 0.02, 0.2, 0, 0.24, 0.02, { bevel: 0.006 });
  k.box("glow0.5#9fc4b4", 0.07, 0.03, 0.002, 0.14, 0.17, 0.181, { bevel: 0 });
  k.at(0, 0.262, 0.02, 0.05, () => papers(k, 2, 31));
}

function gallery(k: Kit) {
  k.cyl("concrete#b0ada5", 6.6, 0.3, 0, -0.62, 0, { sides: 24, bevel: 0.02 });
  for (let i = 0; i < 24; i++) toward(k, (i / 24) * Math.PI * 2, () => {
    k.cyl("steel#8d9190", 0.02, 1.05, 0, -0.32, 6.45, { sides: 10 });
    for (const y of [0.2, 0.72]) k.box("steel#8d9190", 1.7, 0.03, 0.03, 0, y, 6.45, { bevel: 0.01 });
  });
}
