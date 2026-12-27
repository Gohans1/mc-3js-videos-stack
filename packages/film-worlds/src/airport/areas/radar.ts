import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import type { Kit } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { screen, text } from "../signs";
import { fireExtinguisher, linearLamp, serviceDoor, sprinkler } from "../things/building";
import { clipboard, heapedCoat, paperCup, wasteBin } from "../things/clutter";
import { clock, figures } from "../things/feeds";
import { binders, deskPhone, keyboard, MONITOR, monitor, mug, papers, workDesk } from "../things/office";
import { radarPicture, SECTORS, stripBay, voicePanel } from "../things/radar";
import { taskChair } from "../things/security";

/** Approach radar room: five consoles along the back wall, the supervisor on a step behind them, lamps kept low. */
export const RADAR = { width: 12, depth: 8.6, height: 3.2, pitch: 1.9, line: 0.62, step: 0.18, chair: 1.62 } as const;
const { width: W, depth: D, height: H } = RADAR;
export const consoleX = (i: number) => (i - (SECTORS.length - 1) / 2) * RADAR.pitch;

export const RADAR_SPEC: AreaSpec = {
  name: "radar",
  room: { min: [-W / 2, 0, 0], max: [W / 2, H, D] },
  eye: [0, 1.4, 3.4],
  spacing: 1.1,
  near: 0.05,
  exposure: 3.4,
  outside: {
    day: {
      ambient: [0.05, 0.057, 0.068],
      spots: SECTORS.map((_, i) => ({ at: [consoleX(i), 1.35, 0.55], to: [consoleX(i), 1.15, 2.2], candela: 3.4, colour: [0.55, 0.85, 0.95], angle: 0.95, shadow: false, soft: 0.2 })),
    },
  },
};

export async function radarRoom(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  for (let i = 0; i < SECTORS.length; i++) position(stage, i);
  overhead(stage);
  supervisor(k);
  edges(k);
  return stage.finish(renderer, RADAR_SPEC, { ...opts, daylight: "day" });
}

function shell(k: Kit) {
  k.floor("carpetTile#3a4149", -W / 2, 0, W / 2, D, 0);
  k.box("carpetTile#3a4149", 5.6, RADAR.step, 2.6, 0, 0, 5.2, { bevel: 0.006 });
  k.box("alu#8d9194", 5.62, 0.006, 0.04, 0, RADAR.step - 0.003, 3.92, { bevel: 0.001 });
  k.floor("paint#3a3f43", -W / 2, 0, W / 2, D, H + 0.5, true);
  k.box("wall#5d666d", W + 0.4, H + 0.6, 0.15, 0, 0, -0.075, { bevel: 0 });
  k.box("wall#77807f", W + 0.4, H + 0.6, 0.15, 0, 0, D + 0.075, { bevel: 0 });
  for (const s of [-1, 1]) {
    k.box("wall#77807f", 0.15, H + 0.6, D, s * (W / 2 + 0.075), 0, D / 2, { bevel: 0 });
    for (let z = 0.65; z < D - 0.4; z += 1.21) if (s > 0 || z < 5.2 || z > 6.8) for (const [y, h] of [[0.14, 1.18], [1.34, 1.18]] as const) k.box(z % 2.42 < 1.2 ? "fabric#56636c" : "fabric#4a565f", 0.05, h, 1.19, s * (W / 2 - 0.025), y, z, { bevel: 0.008 });
  }
  for (let x = -W / 2 + 0.6; x < W / 2; x += 1.2) for (const z of [2.6, 5.4, 7.6]) k.box("fabric#7a8184", 1.14, 0.05, 1.9, x, H, z, { bevel: 0.01 });
  /** Lamps throw their light up on the baffles and down on the step only. */
  for (const z of [2.5, 6.9]) for (const x of [-3.6, 0, 3.6]) linearLamp(k, 2, x, H - 0.24, z, "x", 9, 0.05);
  for (const x of [-3, 0, 3]) k.cyl("glow260#ffe0b4", 0.03, 0.006, x, H - 0.012, 5.2, { sides: 20, bevel: 0 });
  for (const x of [-4, 0, 4]) sprinkler(k, x, H, 3.4);
  serviceDoor(k, -W / 2 + 0.02, 6, { ry: Math.PI / 2, colour: "#4d5860", vision: true });
  k.print("print_exit", 0.45, 0.15, -W / 2 + 0.03, 2.35, 6, { ry: Math.PI / 2 });
  k.at(-W / 2 + 0.06, 0.15, 7.1, Math.PI / 2, () => fireExtinguisher(k));
}

function position(stage: Stage, i: number) {
  const k = stage.kit;
  const x = consoleX(i);
  k.at(x, 0, 0, 0, () => {
    k.box("paint#7d868b", 1.88, 2.32, 0.34, 0, 0, 0.2, { bevel: 0.01 });
    for (const s of [-1, 1]) k.box("paint#596268", 0.05, 2.36, 0.62, s * 0.93, 0, 0.33, { bevel: 0.012 });
    k.box("laminate#8b9294", 1.84, 0.04, 0.92, 0, 0.7, 0.82, { bevel: 0.012 });
    k.box("rubber#1a1c1e", 1.84, 0.05, 0.03, 0, 0.695, 1.285, { bevel: 0.012 });
    k.box("paint#596268", 1.76, 0.62, 0.03, 0, 0.06, 0.5, { bevel: 0.004 });
    for (let j = 0; j < 7; j++) k.box("rubber#0d0e10", 0.5, 0.01, 0.004, 0, 0.18 + j * 0.03, 0.517, { bevel: 0 });
    k.box("plastic#131517", 0.76, 0.76, 0.06, -0.16, 0.86, 0.41, { bevel: 0.014, rx: -0.08 });
    k.box("plastic#131517", 0.4, 0.52, 0.05, 0.62, 0.93, 0.4, { bevel: 0.01, rx: -0.08 });
    k.print(drawnKey(`voice_${i}`, { w: 0.34, h: 0.24, lit: 0.75, pxPerM: 1700, draw: (c, w, h) => voicePanel(c, w, h, i + 5) }), 0.34, 0.24, 0.62, 1.29, 0.4065, { rx: -0.08 });
    k.print(drawnKey(`strips_small_${i}`, { w: 0.34, h: 0.2, lit: 0.8, pxPerM: 1500, draw: figures }), 0.34, 0.2, 0.62, 1.05, 0.4255, { rx: -0.08 });
    k.box("paint#596268", 1.8, 0.03, 0.34, 0, 1.68, 0.5, { bevel: 0.006 });
    k.print(drawnKey(`strips_${i}`, { w: 0.62, h: 0.5, pxPerM: 1300, roughness: 0.5, draw: (c, w, h) => stripBay(c, w, h, i + 12) }), 0.62, 0.5, -0.5, 1.98, 0.42, { rx: -0.2 });
    k.box("plastic#17191b", 0.66, 0.54, 0.02, -0.5, 1.71, 0.405, { bevel: 0.004, rx: -0.2 });
    k.box("plastic#17191b", 0.76, 0.46, 0.04, 0.4, 1.76, 0.4, { bevel: 0.008, rx: -0.16 });
    k.box("glow55#ffe2b8", 0.3, 0.01, 0.02, 0.2, 1.665, 0.62, { bevel: 0 });
    k.print(plateKey(SECTORS[i]!.name, 0.62, 0.055, "#20262a", "#d6dde0"), 0.62, 0.055, 0, 2.27, 0.3725);
    k.at(-0.28, 0.74, 1.0, 0, () => keyboard(k, "#33383c"));
    k.cyl("gloss#8f2a20", 0.034, 0.03, 0.24, 0.735, 1.02, { sides: 28, bevel: 0.012 });
    k.box("plastic#1a1c1e", 0.12, 0.016, 0.14, 0.24, 0.738, 1.02, { bevel: 0.006 });
    k.at(0.62, 0.74, 0.98, -0.2, () => deskPhone(k));
    if (i % 2) k.at(-0.74, 0.74, 0.9, 0.4, () => mug(k, i === 1 ? "#e6e3da" : "#28506e"));
    else k.at(-0.72, 0.74, 0.84, 0, () => paperCup(k));
    k.at(0.36, 0.742, 1.14, -0.15, () => (i % 2 ? clipboard(k, i + 3) : papers(k, 3, i + 9)));
    k.pipe("plastic#151719", [[-0.86, 1.5, 0.5], [-0.86, 1.5, 0.6], [-0.86, 1.44, 0.62]], 0.006, { bend: 0.02, sides: 8 });
    k.at([0.08, -0.1, 0.05, 0.12, -0.05][i]! - 0.12, 0, RADAR.chair, Math.PI + [0.1, -0.08, 0.16, -0.12, 0.3][i]!, () => {
      taskChair(k, "#20252a");
      if (i === 4) k.at(0, 0.545, 0, 0.4, () => heapedCoat(k, "#3a3f45", 3));
    });
  });
  const face = screen(0.68, 0.68, (c, w, h, t) => radarPicture(c, w, h, t, SECTORS[i]!), { x: x - 0.16, y: 1.2425, z: 0.4445, rx: -0.08 }, { lit: 0.85, pxPerM: 1900, key: (t) => Math.floor(t / 4) });
  stage.add(face.mesh, `Radar screen ${i + 1}`);
  stage.tick(face.update);
}

function overhead(stage: Stage) {
  const k = stage.kit;
  k.box("paint#20252a", W - 0.6, 0.72, 0.2, 0, 2.42, 0.12, { bevel: 0.01 });
  const put = (x: number, w: number, draw: Parameters<typeof screen>[2], key: (t: number) => number) => {
    k.box("plastic#0f1113", w + 0.05, 0.6, 0.05, x, 2.48, 0.235, { bevel: 0.006 });
    const s = screen(w, 0.55, draw, { x, y: 2.78, z: 0.2625 }, { lit: 0.7, pxPerM: 900, key });
    stage.add(s.mesh);
    stage.tick(s.update);
  };
  put(-3.7, 1.9, (c, w, h, t) => weather(c, w, h, t), (t) => Math.floor(t / 10));
  put(-1.35, 1.5, (c, w, h, t) => sequence(c, w, h, t), (t) => Math.floor(t / 20));
  put(0.75, 1.2, (c, w, h, t) => {
    c.fillStyle = "#07090b";
    c.fillRect(0, 0, w, h);
    text(c, clock(t), w / 2, h * 0.36, h * 0.42, { align: "center", colour: "#ff6a4a", font: "Consolas, monospace" });
    text(c, "UTC", w * 0.06, h * 0.12, h * 0.1, { colour: "#d8a08c" });
    text(c, "270 / 09 KT   VIS 10 KM   13 °C   QNH 1013", w / 2, h * 0.76, h * 0.1, { align: "center", colour: "#e8edf0", weight: 500, max: w * 0.92 });
  }, Math.floor);
  put(3.2, 2.4, (c, w, h, t) => radarPicture(c, w, h, t, { name: "AREA PICTURE", at: [0, 0], miles: 74, seed: 2 }), (t) => Math.floor(t / 4));
}

type Pen = CanvasRenderingContext2D;
function weather(c: Pen, w: number, h: number, t: number) {
  c.fillStyle = "#0a131b";
  c.fillRect(0, 0, w, h);
  const drift = Math.floor(t / 10) * w * 0.004;
  for (let i = 0; i < 90; i++) {
    const [a, b] = [Math.sin(i * 12.9) * 43758.5, Math.sin(i * 78.2) * 12543.1].map((v) => v - Math.floor(v)) as [number, number];
    const [x, y] = [w * (0.15 + a * 0.55) + drift, h * (0.1 + b * 0.75)];
    const r = h * (0.03 + ((i * 7) % 10) * 0.008);
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    const tone = i % 11 === 0 ? "200,60,40" : i % 5 === 0 ? "220,190,60" : i % 2 ? "50,150,80" : "40,90,170";
    g.addColorStop(0, `rgba(${tone},0.55)`);
    g.addColorStop(1, `rgba(${tone},0)`);
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  }
  c.strokeStyle = "rgba(180,200,210,0.5)";
  c.lineWidth = h * 0.004;
  for (const r of [0.18, 0.36, 0.54]) {
    c.beginPath();
    c.arc(w / 2, h / 2, r * h, 0, 7);
    c.stroke();
  }
  text(c, "WEATHER RADAR   HALVEN", w * 0.02, h * 0.07, h * 0.065, { colour: "#e8edf0" });
}

function sequence(c: Pen, w: number, h: number, t: number) {
  c.fillStyle = "#0a1016";
  c.fillRect(0, 0, w, h);
  text(c, "ARRIVAL SEQUENCE  RWY 27", w * 0.03, h * 0.08, h * 0.075, { colour: "#f0b93a" });
  const shift = Math.floor(t / 20);
  for (const [i, [id, type]] of ([["NW412", "B738"], ["SA207", "A320"], ["KE552", "B77W"], ["HV091", "AT76"], ["NW118", "B738"], ["TC30", "E190"]] as const).entries()) {
    const y = h * (0.22 + i * 0.13);
    c.fillStyle = i % 2 ? "#101b25" : "#14222e";
    c.fillRect(0, y - h * 0.06, w, h * 0.122);
    text(c, id, w * 0.04, y, h * 0.08, { font: "Consolas, monospace" });
    text(c, type, w * 0.36, y, h * 0.07, { font: "Consolas, monospace", weight: 400, colour: "#a9bcc8" });
    text(c, `${String(14 + Math.floor((14 + i * 3) / 60)).padStart(2, "0")}:${String((14 + i * 3) % 60).padStart(2, "0")}`, w * 0.62, y, h * 0.08, { font: "Consolas, monospace" });
    text(c, `${(4.1 + i * 5.3 - shift * 0.4).toFixed(1)}`, w * 0.95, y, h * 0.08, { align: "right", font: "Consolas, monospace", colour: "#6dff8b" });
  }
}

const SUPERVISOR_LIST = () => drawnKey("radar_roster", { w: MONITOR.w, h: MONITOR.h, lit: 0.7, pxPerM: 1500, draw: (c, w, h) => sequence(c, w, h, 0) });
const SUPERVISOR_MAP = () => drawnKey("radar_area", { w: MONITOR.w, h: MONITOR.h, lit: 0.75, pxPerM: 1900, draw: (c, w, h) => radarPicture(c, w, h, 0, { name: "SUPERVISOR", at: [0, 0], miles: 80, seed: 9 }) });

function supervisor(k: Kit) {
  k.at(0, RADAR.step, 4.55, 0, () => {
    workDesk(k, 3.2, 0.85, "#6b6358");
    for (const [x, ry, picture] of [[-0.62, 0.22, SUPERVISOR_MAP()], [0.05, 0, SUPERVISOR_LIST()], [0.72, -0.22, SUPERVISOR_MAP()]] as const) k.at(x, 0.74, -0.2, ry, () => monitor(k, picture));
    k.at(0, 0.74, 0.18, 0.04, () => keyboard(k));
    k.at(1.18, 0.74, 0.05, -0.3, () => deskPhone(k));
    k.at(-1.15, 0.74, 0.1, 0.2, () => papers(k, 9, 6));
    k.at(-1.4, 0.74, -0.15, 0, () => mug(k, "#8c2f2a"));
    k.at(1.38, 0.74, -0.2, 0.2, () => binders(k, 1, 2));
    k.at(0.05, 0, 0.85, Math.PI - 0.15, () => taskChair(k, "#20252a"));
  });
}

function edges(k: Kit) {
  k.at(3.9, 0, D - 0.32, Math.PI, () => {
    k.box("laminate#7d8488", 2.4, 0.86, 0.5, 0, 0, 0, { bevel: 0.006 });
    k.box("laminate#4a4038", 2.44, 0.03, 0.54, 0, 0.86, 0, { bevel: 0.006 });
    for (let i = 0; i < 4; i++) k.box("laminate#889094", 0.585, 0.78, 0.016, -0.9 + i * 0.6, 0.04, 0.256, { bevel: 0.004 });
    k.at(-1.1, 0.89, 0, 0, () => binders(k, 13, 8));
    k.box("plastic#1c1e20", 0.22, 0.34, 0.28, 0.75, 0.89, 0, { bevel: 0.02 });
    k.at(0.45, 0.89, 0.1, 0.4, () => mug(k));
    k.at(0.34, 0.89, -0.05, 0, () => paperCup(k));
  });
  k.at(-0.6, 1.1, D - 0.01, Math.PI, () => {
    k.box("alu", 2.1, 1.3, 0.02, 0, 0, 0.01, { bevel: 0.004 });
    k.print(drawnKey("airspace_chart", { w: 2.02, h: 1.22, pxPerM: 700, roughness: 0.6, draw: chart }), 2.02, 1.22, 0, 0.65, 0.0215);
  });
  k.at(W / 2 - 0.4, 0, 7.5, 0, () => wasteBin(k));
}

function chart(c: Pen, w: number, h: number) {
  c.fillStyle = "#dfe6dc";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#c5dbe6";
  c.beginPath();
  c.moveTo(0, h);
  for (const [x, y] of [[0, 0.62], [0.16, 0.55], [0.27, 0.66], [0.4, 0.6], [0.5, 0.7], [0.66, 0.68], [0.74, 0.8], [1, 0.84], [1, 1]] as const) c.lineTo(x * w, y * h);
  c.fill();
  for (let i = 0; i < 22; i++) {
    c.strokeStyle = i % 3 ? "rgba(90,70,140,0.5)" : "rgba(30,90,160,0.7)";
    c.lineWidth = i % 3 ? 2 : 4;
    c.beginPath();
    c.moveTo(((i * 37) % 100) * 0.01 * w, ((i * 61) % 100) * 0.01 * h);
    c.lineTo(((i * 53 + 30) % 100) * 0.01 * w, ((i * 29 + 40) % 100) * 0.01 * h);
    c.stroke();
    text(c, ["KELSO", "ORMAN", "TIDEN", "BRAEK", "LOSTI", "NORVI"][i % 6]!, ((i * 37) % 100) * 0.01 * w, ((i * 61) % 100) * 0.01 * h, h * 0.02, { colour: "#33305a" });
  }
  for (const r of [0.1, 0.2, 0.32]) {
    c.strokeStyle = "rgba(160,40,90,0.6)";
    c.lineWidth = 5;
    c.beginPath();
    c.arc(w * 0.5, h * 0.52, r * h, 0, 7);
    c.stroke();
  }
  c.fillStyle = "#22364f";
  c.fillRect(0, 0, w, h * 0.07);
  text(c, "HALVEN TERMINAL CONTROL AREA   AIRSPACE CHART 1 : 250 000", w * 0.02, h * 0.037, h * 0.036);
}
