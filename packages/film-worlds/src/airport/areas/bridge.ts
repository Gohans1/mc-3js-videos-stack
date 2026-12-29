import * as THREE from "three";

import { type AreaSpec, type BuildOptions, OUTSIDE, Stage } from "../area";
import { airlineMark } from "../flights";
import type { Kit } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { airliner, DOORS } from "../things/aircraft";
import { fireExtinguisher, serviceDoor } from "../things/building";
import { baggageCart } from "../things/carts";
import { notice } from "../things/clutter";
import { entrySeen } from "../things/entry";
import { groundPower, HOOD, pushbackTug } from "../things/ramp";
import { APRON_SPEC, far, ground, LOUNGE, neighbours, STAND, terminalFront } from "./apron";

export const BRIDGE = { gate: 1.2, rotunda: -4.2, a: [-5.9, -13.6], b: [-13.6, -22.1], cab: -24, door: -1.98 } as const;

export const BRIDGE_SPEC: AreaSpec = {
  name: "bridge",
  room: { min: [-2, 0, -25.8], max: [2, 3.4, 0] },
  eye: [0, 1.65, -23.6],
  spacing: 1.2,
  far: 2000,
  exposure: 1.7,
  live: { centre: [0, 0, -14], radius: 24 },
  outside: { ...APRON_SPEC.outside, night: { ...OUTSIDE.night, haze: { colour: "#07090d", density: 0.0014 } } },
};

const GROUND = -DOORS.l1.y0;
const GATE_AT = 27;
const PANEL = "laminate#d9d8d1";
const STEEL = "paint#8d9498";

export async function jetway(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}) {
  const stage = new Stage();
  const k = stage.kit;
  gate(k);
  rotunda(k);
  const drop = BRIDGE.gate / (BRIDGE.a[0] - BRIDGE.b[1]);
  const slope = Math.atan(drop);
  const along = (z0: number, z1: number, draw: (length: number) => void) =>
    k.with(new THREE.Matrix4().makeRotationX(-slope).setPosition(0, (z0 - BRIDGE.b[1]) * drop, z0), () => draw((z0 - z1) / Math.cos(slope)));
  along(BRIDGE.a[0], BRIDGE.a[1], (l) => tunnel(k, l, 1.72, 2.2, false));
  along(BRIDGE.b[0], BRIDGE.b[1], (l) => tunnel(k, l, 2, 2.4, true));
  cab(k);
  outside(k);
  return stage.finish(renderer, BRIDGE_SPEC, opts);
}

function tunnel(k: Kit, l: number, w: number, h: number, outer: boolean) {
  k.box("mat#33373b", w + 0.06, 0.05, l, 0, -0.05, -l / 2, { bevel: 0 });
  for (let z = 0.25; z < l; z += 0.5) k.box("rubber#24272a", w - 0.1, 0.004, 0.02, 0, 0, -z, { bevel: 0.001 });
  k.box("paint#dcdcd6", w + 0.08, 0.04, l, 0, h, -l / 2, { bevel: 0 });
  for (let z = 0.6; z < l; z += 1.2) k.box("alu#a9adaf", w, 0.012, 0.03, 0, h - 0.012, -z, { bevel: 0.002 });
  for (let z = 1.5; z < l - 0.6; z += 2.4) {
    k.box("paint#eceae4", 0.34, 0.07, 1.3, 0, h - 0.075, -z, { bevel: 0.01 });
    k.box("glow13#f6f8ff", 0.28, 0.006, 1.24, 0, h - 0.081, -z, { bevel: 0 });
  }
  const step = l / Math.round(l / 1.2);
  for (const s of [-1, 1]) {
    const x = s * (w / 2);
    const end = outer && s > 0 ? l - step : l;
    if (end < l) staffDoor(k, x, l - step / 2, step, h);
    for (let z = step / 2; z < end; z += step) {
      k.box(PANEL, 0.025, 0.86, step - 0.012, x, 0.1, -z, { bevel: 0.003 });
      k.box(PANEL, 0.025, h - 1.91, step - 0.012, x, 1.92, -z, { bevel: 0.003 });
      k.box("glass#cfdfdb", 0.012, 0.92, step - 0.05, x + s * 0.02, 0.98, -z, { bevel: 0 });
      k.box(STEEL, 0.05, 0.96, 0.05, x + s * 0.01, 0.96, -z + step / 2, { bevel: 0.004 });
    }
    for (const y of [0.955, 1.9]) k.box("alu#a9adaf", 0.05, 0.03, end, x, y, -end / 2, { bevel: 0.004 });
    k.box("steel", 0.02, 0.1, end, x - s * 0.018, 0, -end / 2, { bevel: 0.003 });
    k.pipe("steel", [[x - s * 0.02, 0.92, -0.25], [x - s * 0.075, 0.92, -0.25], [x - s * 0.075, 0.92, -end + 0.1], [x - s * 0.02, 0.92, -end + 0.1]], 0.02, { sides: 16, bend: 0.03 });
    for (let z = 0.5; z < end - 0.2; z += 1.2) k.box("steel", 0.07, 0.014, 0.03, x - s * 0.04, 0.9, -z, { bevel: 0.003 });
  }
  if (!outer) return;
  k.box("tread", w, 0.02, 0.5, 0, 0, -0.1, { rx: 0.02, bevel: 0.003 });
  k.print("print_hazard", w - 0.1, 0.06, 0, 0.0115, 0.17, { rx: -Math.PI / 2, repeat: 2 });
  for (const s of [-1, 1]) {
    k.box(STEEL, 0.16, h, 0.06, s * (w / 2 - 0.07), 0, 0, { bevel: 0.006 });
    k.print("print_hazard", 1.9, 0.05, s * (w / 2 - 0.152), 1.1, 0, { ry: -s * (Math.PI / 2), rz: Math.PI / 2, repeat: 3 });
  }
  k.box(STEEL, w, h - 2.18, 0.06, 0, 2.18, 0, { bevel: 0.006 });
}

function staffDoor(k: Kit, x: number, z: number, bay: number, h: number) {
  const w = 0.75;
  const side = (bay - w - 0.1) / 2;
  for (const s of [-1, 1]) k.box(PANEL, 0.03, h, side, x, 0, -z + (s * (bay - side)) / 2, { bevel: 0.003 });
  k.box(PANEL, 0.03, h - 2.05, w + 0.1, x, 2.05, -z, { bevel: 0.003 });
  serviceDoor(k, x, -z, { ry: -Math.PI / 2, w, h: 2, colour: "#8d9498", vision: true });
  k.print(plateKey("AIRSIDE - STAFF ONLY", 0.5, 0.1, "#b3241c", "#ffffff"), 0.5, 0.1, x - 0.018, 2.2, -z, { ry: -Math.PI / 2 });
}

function gate(k: Kit) {
  k.at(0, BRIDGE.gate, 0, 0, () => {
    k.wall("wall#d6d3ca", -6, 0.1, 6, 0.1, 0, 3.4, 0.2, [{ u0: 5.05, u1: 6.95, v0: 0, v1: 2.25 }]);
    for (const s of [-1, 1]) {
      k.box("alu", 0.06, 2.25, 0.24, s * 0.95, 0, 0.1, { bevel: 0.006 });
      k.at(s * 0.93, 0, 0.02, s * 1.45, () => {
        k.box("glass#d6e8e4", 0.86, 2.1, 0.012, -s * 0.45, 0.06, 0, { bevel: 0.001 });
        for (const y of [0.02, 2.12]) k.box("alu", 0.9, 0.09, 0.045, -s * 0.45, y, 0, { bevel: 0.004 });
        k.pipe("steel", [[-s * 0.8, 0.85, 0.02], [-s * 0.8, 0.88, 0.07], [-s * 0.8, 1.3, 0.07], [-s * 0.8, 1.33, 0.02]], 0.012, { bend: 0.02 });
      });
    }
    k.box("alu", 1.9, 0.1, 0.24, 0, 2.2, 0.1, { bevel: 0.006 });
    const l = -BRIDGE.rotunda - 1.45;
    k.box("carpet#3b4650", 1.9, 0.04, l + 3.4, 0, -0.04, -l / 2 + 1.7, { bevel: 0 });
    k.box("paint#dcdcd6", 1.9, 0.04, l, 0, 2.3, -l / 2, { bevel: 0 });
    for (const s of [-1, 1]) {
      k.box("wood#a98f6c", 0.03, 2.2, l, s * 0.95, 0.1, -l / 2, { bevel: 0.003 });
      k.box("steel", 0.02, 0.1, l, s * 0.935, 0, -l / 2, { bevel: 0.003 });
    }
    for (const z of [-0.7, -1.9]) k.box("glow13#f6f8ff", 0.9, 0.006, 0.18, 0, 2.292, z, { bevel: 0 });
    k.print(drawnKey("bridge_flight", { w: 0.9, h: 0.5, pxPerM: 900, draw: (c, w, h) => {
      airlineMark("", "#16304f")(c, w, h * 0.4);
      c.fillStyle = "#f3f5f6";
      c.fillRect(0, h * 0.4, w, h * 0.6);
      text(c, "Have your boarding pass", w / 2, h * 0.58, h * 0.13, { align: "center", colour: "#1b242c", weight: 700, max: w * 0.92 });
      text(c, "ready at the aircraft door", w / 2, h * 0.76, h * 0.13, { align: "center", colour: "#1b242c", weight: 700, max: w * 0.92 });
    } }), 0.9, 0.5, 0.934, 1.55, -1.3, { ry: -Math.PI / 2 });
    k.box("wood#b39470", 6, 3.2, 0.1, 0, 0, 6.2);
    k.floor("carpet#4a5560", -3, 0.2, 3, 6.2, 0.002);
    k.floor("paint#dcdcd6", -3, 0.2, 3, 6.2, 3.1, true);
    for (const x of [-3, 3]) k.box("wall#d6d3ca", 0.1, 3.2, 6, x, 0, 3.2);
    for (const z of [1.5, 3.5, 5.2]) k.box("glow12#fff2de", 1.6, 0.01, 0.3, 0, 3.09, z, { bevel: 0 });
  });
}

function rotunda(k: Kit) {
  const r = 1.62;
  k.at(0, BRIDGE.gate, BRIDGE.rotunda, 0, () => {
    k.cyl("mat#33373b", r, 0.05, 0, -0.05, 0, { sides: 56, bevel: 0 });
    k.cyl("paint#dcdcd6", r, 0.05, 0, 2.36, 0, { sides: 56, bevel: 0 });
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      if (Math.abs(Math.cos(a)) > 0.8) continue;
      k.box(PANEL, 0.03, 2.28, (2 * Math.PI * r) / 48 - 0.012, Math.sin(a) * r, 0.08, Math.cos(a) * r, { ry: a - Math.PI / 2, bevel: 0.006 });
    }
    for (const f of [-1, 1]) for (const s of [-1, 1]) k.box(STEEL, 0.14, 2.36, 0.1, s * 0.97, 0, f * 1.34, { ry: -s * f * 0.6, bevel: 0.01 });
    k.lathe("glow8#f6f8ff", [[0.42, 2.345], [0.5, 2.345]], 0, 0, 0, { sides: 48 });
    k.lathe("paint#eceae4", [[0.4, 2.36], [0.4, 2.33], [0.42, 2.33], [0.42, 2.345], [0.5, 2.345], [0.5, 2.33], [0.52, 2.33], [0.52, 2.36]], 0, 0, 0, { sides: 48 });
    k.box("tread", 1.7, 0.012, 0.3, 0, 0, -r + 0.05, { bevel: 0.003 });
  });
}

function cab(k: Kit) {
  const [w, h] = [3.3, 2.75];
  k.at(0, 0, BRIDGE.cab, 0, () => {
    k.box("tread#6d7174", 3.72, 0.05, w + 0.06, -0.06, -0.05, 0, { bevel: 0.004 });
    k.box("tread#6d7174", 2, 0.05, 0.5, 0, -0.052, w / 2 + 0.2, { bevel: 0.004 });
    k.box("mat#33373b", 1.3, 0.012, 2.1, -1.1, 0, 0.2, { bevel: 0.004 });
    k.box("paint#d5d6d1", 3.7, 0.05, w, -0.05, h, 0, { bevel: 0 });
    k.box("paint#9da1a3", 0.02, h, w, 1.746, 0, 0, { bevel: 0 });
    k.box("paint#9da1a3", 2.76, 0.88, 0.02, 0.35, 0, -w / 2 - 0.026, { bevel: 0 });
    for (let i = 0; i < 24; i++) k.box("paint#b3b7b8", 0.03, h / 24 - 0.006, w, 1.72, (i * h) / 24, 0, { bevel: 0.008 });
    for (let i = 0; i < 8; i++) k.box("paint#b3b7b8", 2.7, 0.1, 0.03, 0.35, i * 0.108, -w / 2, { bevel: 0.008 });
    k.box("paint#b3b7b8", 2.7, 0.9, 0.04, 0.35, 1.86, -w / 2, { bevel: 0.004 });
    k.box("glass#cfdfdb", 2.66, 0.98, 0.014, 0.35, 0.87, -w / 2, { bevel: 0 });
    for (const x of [-0.98, 0.35, 1.68]) k.box(STEEL, 0.06, 1, 0.06, x, 0.86, -w / 2, { bevel: 0.006 });
    for (const s of [-1, 1]) k.box("paint#b3b7b8", 0.62, h, 0.05, s * 1.35, 0, w / 2, { bevel: 0.004 });
    k.box("paint#b3b7b8", 2.1, h - 2.42, 0.05, 0, 2.42, w / 2, { bevel: 0.004 });
    for (const z of [-0.6, 0.7]) {
      k.box("paint#eceae4", 1.3, 0.07, 0.3, 0.2, h - 0.07, z, { bevel: 0.01 });
      k.box("glow15#f6f8ff", 1.24, 0.006, 0.24, 0.2, h - 0.076, z, { bevel: 0 });
    }
    k.at(0.75, 0, -w / 2 + 0.42, 0, () => consoleDesk(k));
    k.at(1.45, 0.2, w / 2 - 0.25, -Math.PI / 2, () => fireExtinguisher(k));
    notice(k, "hands", 1.7, 1.45, 0.4, { ry: -Math.PI / 2, scale: 0.9 });
    k.pipe("paint#d8a512", [[0.1, 0.95, -w / 2 + 0.05], [0.1, 0.72, -w / 2 + 0.6], [0.1, 0.95, -w / 2 + 1.1]], 0.008, { bend: 0.3 });
    k.cyl("steel", 0.02, 1, 0.1, 0, -w / 2 + 1.1, { sides: 14 });
    k.box("paint#b3b7b8", 0.46, h, 0.05, -1.22, 0, -w / 2, { bevel: 0.004 });
    for (const s of [-1, 1]) k.box("paint#b3b7b8", 0.05, h, 0.3, -1.42, 0, s * (w / 2 - 0.13), { bevel: 0.004 });
    k.box("paint#b3b7b8", 0.05, h - 2.4, w, -1.42, 2.4, 0, { bevel: 0.004 });
    k.box(STEEL, 0.36, 0.34, 2.9, -1.35, h - 0.36, 0, { bevel: 0.015 });
    for (const s of [-1, 1]) k.box(STEEL, 0.14, h - 0.3, 0.12, -1.35, 0, s * 1.42, { bevel: 0.01 });
    k.print("print_hazard", 2.7, 0.08, -1.7, 0.0125, 0, { rx: -Math.PI / 2, ry: Math.PI / 2, repeat: 3 });
    k.box("rubber#17181a", 0.16, 0.16, 2.8, BRIDGE.door + 0.12, -0.15, 0, { bevel: 0.05 });
    for (let i = 0; i < 7; i++) {
      const g = 1 - i * 0.02;
      const hoop = new THREE.Shape();
      hoop.moveTo(-1.42 * g, 0);
      hoop.lineTo(-1.42 * g, 2.1 * g);
      hoop.quadraticCurveTo(-1.36 * g, 2.5 * g, -0.95 * g, 2.52 * g);
      hoop.lineTo(0.95 * g, 2.52 * g);
      hoop.quadraticCurveTo(1.36 * g, 2.5 * g, 1.42 * g, 2.1 * g);
      for (const [x, y] of [[1.42, 0], [1.2, 0], [1.2, 2.24], [-1.2, 2.24], [-1.2, 0]] as const) hoop.lineTo(x * g, y * g);
      hoop.closePath();
      k.extrude("fabric#1d1f22", hoop, 0.08, { bevel: 0.03, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(-1.45 - i * 0.075, -0.08, 0) });
    }
  });
}

function consoleDesk(k: Kit) {
  k.box("paint#5c666c", 0.95, 0.95, 0.5, 0, 0, 0, { bevel: 0.015 });
  k.with(new THREE.Matrix4().makeRotationX(0.45).setPosition(0, 0.98, 0.02), () => {
    k.box("steel#8d9396", 0.95, 0.05, 0.56, 0, 0, 0, { bevel: 0.01 });
    k.box("glow0.9#5fa8d8", 0.28, 0.003, 0.2, -0.25, 0.05, -0.05, { bevel: 0 });
    for (let i = 0; i < 12; i++) k.cyl(["paint#2f8f4a", "paint#d8d8d2", "paint#d8a512", "paint#2a2d30"][i % 4]!, 0.014, 0.016, 0.02 + (i % 4) * 0.07, 0.05, -0.16 + Math.floor(i / 4) * 0.08, { sides: 18 });
    k.cyl("rubber", 0.03, 0.03, 0.34, 0.05, 0.1, { sides: 20 });
    k.cyl("plastic#15171a", 0.012, 0.1, 0.34, 0.07, 0.1, { sides: 14 });
    k.geo("plastic#15171a", new THREE.SphereGeometry(0.022, 16, 12), new THREE.Matrix4().setPosition(0.34, 0.18, 0.1));
    k.cyl("paint#e8c21a", 0.045, 0.012, -0.38, 0.05, 0.17, { sides: 28 });
    k.cyl("gloss#b3221c", 0.03, 0.035, -0.38, 0.06, 0.17, { sides: 28 });
  });
  k.box("plastic#17191b", 0.4, 0.27, 0.05, -0.2, 1.38, -0.2, { bevel: 0.01 });
  k.print(drawnKey("bridge_cam", { w: 0.37, h: 0.24, lit: 0.8, pxPerM: 900, draw: (c, w, h) => {
    c.fillStyle = "#6f7a80";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#d9dcdb";
    c.beginPath();
    c.ellipse(w * 0.3, h * 0.5, w * 0.5, h * 0.36, 0.1, 0, 7);
    c.fill();
    c.strokeStyle = "#ffcf2e";
    c.lineWidth = 2;
    c.strokeRect(w * 0.42, h * 0.3, w * 0.16, h * 0.42);
  } }), 0.37, 0.24, -0.2, 1.515, -0.1745);
}

function outside(k: Kit) {
  const l1 = DOORS.l1;
  const plane = [BRIDGE.door - 1.72, BRIDGE.cab - HOOD + (l1.s0 + l1.s1) / 2] as const;
  k.at(plane[0], GROUND, plane[1], Math.PI, () => {
    airliner(k, { open: ["l1"] });
    entrySeen(k, 3);
  });
  k.at(plane[0] - STAND.x, GROUND, plane[1] - STAND.noseZ, 0, () => {
    ground(k);
    far(k);
    neighbours(k, -4.4);
    k.at(STAND.x, 0, -20.9, Math.PI, () => pushbackTug(k));
    k.at(STAND.x - 4.4, 0, -26.4, -0.5, () => groundPower(k));
    for (let i = 0; i < 3; i++) k.at(-3.4, 0, -29 - i * 3.7, Math.PI / 2, () => baggageCart(k, { covered: i > 0, number: 371 + i }));
  });
  k.at(-GATE_AT, BRIDGE.gate - LOUNGE.floor - 0.025, 0.35 - STAND.front, 0, () => terminalFront(k, false, GATE_AT));
  k.box("wall#d6d3ca", 12, 2.1, 0.2, 0, BRIDGE.gate + 3.4, 0.1, { bevel: 0 });
}
