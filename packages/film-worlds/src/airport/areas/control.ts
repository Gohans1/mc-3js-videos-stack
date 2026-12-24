import type * as THREE from "three";

import { type Area, type AreaSpec, type Daylight, Stage } from "../area";
import type { Kit } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { screen, text } from "../signs";
import { fireExtinguisher, linearLamp, serviceDoor, sprinkler } from "../things/building";
import { airMap, clock, document, type Feed, feedGrid, feedPicture, figures, loadFeeds, watchList } from "../things/feeds";
import { binders, deskLamp, deskPhone, filingCabinet, keyboard, MONITOR, monitor, mug, papers } from "../things/office";
import { taskChair } from "../things/security";

/** Agents' control room, 15 x 12 m. Everyone faces the wall of screens at z = 0; the row at the back stands on a step. */
export const CONTROL = { width: 15, depth: 12, height: 3.9, wall: { w: 8.4, h: 2.36, y: 1.15 }, rows: [3.7, 6.3, 9.4], seats: [-4.1, 0, 4.1], step: 0.3 } as const;

export const CONTROL_SPEC: AreaSpec = {
  name: "control",
  room: { min: [-7.5, 0, 0], max: [7.5, CONTROL.height, CONTROL.depth] },
  eye: [0, 1.6, 5.2],
  spacing: 1.2,
  exposure: 2,
  outside: { day: {} },
};

const { width: W, depth: D, height: H, wall: WALL } = CONTROL;

export async function control(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  const feeds = await loadFeeds([["baggage", "CAM 03 HALL 2"], ["makeup", "CAM 05 MAKE-UP"], ["hold", "CAM 07 HOLD"], ["reclaim", "CAM 11 RECLAIM"], ["security", "CAM 14 LANE 4"], ["cargo", "CAM 21 CARGO"], ["apron", "CAM 26 STAND 12"], ["checkin", "CAM 30 CHECK-IN"]]);
  shell(k);
  videoWall(stage, feeds);
  for (const [r, z] of CONTROL.rows.entries()) for (const [i, x] of CONTROL.seats.entries()) position(stage, x, r === 2 ? CONTROL.step : 0, z, r * 3 + i);
  edges(k);
  return stage.finish(renderer, CONTROL_SPEC, { ...opts, daylight: "day" });
}

function shell(k: Kit) {
  k.floor("carpet#30363c", -W / 2, 0, W / 2, D, 0);
  k.box("carpet#30363c", W - 0.02, CONTROL.step, 3.8, 0, 0, D - 1.9, { bevel: 0.006 });
  k.box("alu#9a9ea1", W - 0.02, 0.004, 0.045, 0, CONTROL.step, D - 3.775, { bevel: 0.001 });
  k.box("glow3#cfe0ff", W - 0.6, 0.012, 0.004, 0, CONTROL.step - 0.05, D - 3.803, { bevel: 0 });
  // Walls: fabric acoustic panels on a dark wall, timber low down at the back.
  for (const s of [-1, 1]) {
    const x = (s * W) / 2;
    k.box("wall#3c4147", 0.15, H + 0.6, D + 0.3, x + s * 0.075, 0, D / 2, { bevel: 0 });
    const door = s < 0 ? 5.2 : -9;
    for (let z = 0.06; z < D - 0.3; z += 1.194) {
      if (z + 1.19 > door - 0.62 && z < door + 0.62) continue;
      for (const [y, h] of [[0.12, 1.2], [1.33, 1.2], [2.54, 1.2]] as const) k.box(`fabric${(y > 1 && z % 2.388 < 1.2) ? "#46525f" : "#3b444e"}`, 0.04, h, 1.182, x - s * 0.02, y, z + 0.597, { bevel: 0.006 });
    }
    k.box("alu#6f7376", 0.05, 0.1, D, x - s * 0.025, 0, D / 2, { bevel: 0.004 });
  }
  serviceDoor(k, -W / 2 + 0.03, 5.2, { ry: Math.PI / 2, colour: "#565d64", vision: true });
  k.print("print_exit", 0.45, 0.15, -W / 2 + 0.03, 2.35, 5.2, { ry: Math.PI / 2 });
  k.at(-W / 2 + 0.06, 0.15, 6.6, Math.PI / 2, () => fireExtinguisher(k));
  k.box("wall#2a2e33", W, H + 0.6, 0.15, 0, 0, -0.075, { bevel: 0 });
  k.box("wall#3c4147", W, H + 0.6, 0.15, 0, 0, D + 0.075, { bevel: 0 });
  // Back wall: oak panels with a run of shelves.
  for (let x = -W / 2 + 0.06; x < W / 2 - 0.3; x += 1.24) k.box("wood#8a6a47", 1.232, 3.3, 0.03, x + 0.616, 0.36, D - 0.016, { bevel: 0.002 });
  k.box("wood#6f5336", W - 0.1, 0.05, 0.05, 0, 3.68, D - 0.025, { bevel: 0.004 });

  // Ceiling: dark void, acoustic rafts with a line of light round each, spots on the wall.
  k.floor("paint#17191b", -W / 2, 0, W / 2, D, H + 0.55, true);
  for (const x of [-4.8, 0, 4.8])
    for (const z of [3.3, 6.9, 10.3]) {
      k.box("fabric#565d64", 4.1, 0.05, 2.6, x, H - 0.02, z, { bevel: 0.01 });
      linearLamp(k, 3.4, x, H - 0.1, z, "x", 15, 0.06);
      for (const s of [-1, 1]) k.cyl("steel", 0.003, 0.5, x + s * 1.8, H + 0.03, z, { sides: 6 });
    }
  for (const z of [1.7, 5.1, 8.7]) k.pipe("alu#5b5f62", [[-W / 2, H + 0.32, z], [W / 2, H + 0.32, z]], 0.14, { sides: 20 });
  for (let x = -6; x <= 6; x += 3) sprinkler(k, x, H - 0.03, 5.1);
}

/** Eight 55-inch class panels in a thin-frame wall, with a ledge, sign, clocks and speakers. */
function videoWall(stage: Stage, feeds: Feed[]) {
  const k = stage.kit;
  const { w, h, y } = WALL;
  k.box("paint#1b1e21", w + 0.5, h + 0.4, 0.22, 0, y - 0.2, 0.11, { bevel: 0.01 });
  k.box("wood#6f5336", W - 0.4, 0.05, 0.5, 0, 0.72, 0.25, { bevel: 0.006 });
  k.box("paint#24282c", W - 0.5, 0.7, 0.42, 0, 0.02, 0.21, { bevel: 0.008 });
  for (let x = -W / 2 + 0.9; x < W / 2 - 0.5; x += 1.2) {
    k.box("paint#2b3035", 1.19, 0.6, 0.02, x + 0.3, 0.08, 0.43, { bevel: 0.003 });
    for (let i = 0; i < 9; i++) k.box("rubber#0e0f10", 0.5, 0.008, 0.003, x + 0.3, 0.2 + i * 0.022, 0.441, { bevel: 0 });
  }
  const tile = { w: w / 4, h: h / 2 };
  const put = (cx: number, cy: number, tw: number, th: number, draw: (c: CanvasRenderingContext2D, pw: number, ph: number, t: number) => void) => {
    const s = screen(tw, th, draw, { x: cx, y: cy, z: 0.234 }, { lit: 1.5, pxPerM: 480, key: (t) => Math.floor(t * 4) });
    stage.add(s.mesh);
    stage.tick(s.update);
  };
  put(0, y + h / 2, tile.w * 2, tile.h * 2, (c, pw, ph, t) => airMap(c, pw, ph, t));
  put(-tile.w * 1.5, y + tile.h * 1.5, tile.w, tile.h, (c, pw, ph, t) => feedPicture(c, feeds[2]!, 0, 0, pw, ph, t));
  put(-tile.w * 1.5, y + tile.h * 0.5, tile.w, tile.h, (c, pw, ph, t) => feedGrid(c, pw, ph, [feeds[0]!, feeds[1]!, feeds[3]!, feeds[5]!], 2, t));
  put(tile.w * 1.5, y + tile.h * 1.5, tile.w, tile.h, (c, pw, ph) => watchList(c, pw, ph));
  put(tile.w * 1.5, y + tile.h * 0.5, tile.w, tile.h, (c, pw, ph, t) => feedPicture(c, feeds[6]!, 0, 0, pw, ph, t));
  // Panel joints: 1.8 mm glass edges.
  for (let i = 0; i <= 4; i++) k.box("rubber#050506", i % 4 ? 0.004 : 0.02, h + 0.04, 0.02, -w / 2 + i * tile.w, y - 0.02, 0.228, { bevel: 0 });
  for (let i = 0; i <= 2; i++) k.box("rubber#050506", w + 0.02, i % 2 ? 0.004 : 0.02, 0.02, 0, y + i * tile.h - 0.002 - (i === 0 ? 0.018 : 0), 0.228, { bevel: 0 });
  // The light the wall throws into the room.
  k.sheet("glow0.45#7fa6c4", w, 0.02, 0, y - 0.21, 0.23);
  k.print(plateKey("NATIONAL AIR SECURITY  OPERATIONS CENTRE", 5.6, 0.2, "#2a2e33", "#c9d2d8"), 4.2, 0.15, 0, H - 0.13, 0.003);
  for (const [i, [name, hours]] of ([["HALVEN", 0], ["KESTREL BAY", 2], ["CALDER", -3], ["UTC", -1]] as const).entries()) {
    const x = (i < 2 ? -1 : 1) * (5.05 + (i % 2) * 1.25);
    k.box("plastic#15171a", 1.05, 0.34, 0.05, x, 2.75, 0.025, { bevel: 0.006 });
    const s = screen(0.98, 0.27, (c, pw, ph, t) => {
      c.fillStyle = "#0a0405";
      c.fillRect(0, 0, pw, ph);
      text(c, clock(t, (14 + hours) * 3600 + 720), pw / 2, ph * 0.42, ph * 0.62, { align: "center", colour: "#ff4a36", font: "Consolas, monospace" });
      text(c, name, pw / 2, ph * 0.87, ph * 0.18, { align: "center", colour: "#c9a29a", weight: 500 });
    }, { x, y: 2.92, z: 0.0515 }, { lit: 1.6, pxPerM: 600, key: Math.floor });
    stage.add(s.mesh);
    stage.tick(s.update);
  }
  for (const s of [-1, 1]) {
    k.box("plastic#1b1d20", 0.24, 0.42, 0.24, s * 4.75, 1.4, 0.14, { bevel: 0.012 });
    k.cyl("rubber#0b0c0d", 0.085, 0.01, s * 4.75, 1.53, 0.262, { axis: "z", sides: 28 });
    k.cyl("rubber#0b0c0d", 0.035, 0.01, s * 4.75, 1.7, 0.262, { axis: "z", sides: 24 });
  }
}

const SCREENS = {
  map: drawnKey("ctl_map", { w: MONITOR.w, h: MONITOR.h, lit: 1.3, pxPerM: 1500, draw: (c, w, h) => airMap(c, w, h, 20, true) }),
  list: drawnKey("ctl_list", { w: MONITOR.w, h: MONITOR.h, lit: 1.3, pxPerM: 1500, draw: watchList }),
  figures: drawnKey("ctl_figures", { w: MONITOR.w, h: MONITOR.h, lit: 1.3, pxPerM: 1500, draw: figures }),
  document: drawnKey("ctl_document", { w: MONITOR.w, h: MONITOR.h, lit: 0.9, pxPerM: 1500, draw: document }),
} as const;

/** One operator's place: console, three monitors on arms, chair and what gathers on a desk. The operator sits at z + 0.75. */
function position(stage: Stage, x: number, y: number, z: number, n: number) {
  const k = stage.kit;
  k.at(x, y, z, 0, () => {
    // Console body: dark metal carcass, linoleum top, slatted back rail.
    k.box("laminate#3f464c", 3.0, 0.032, 0.92, 0, 0.71, 0, { bevel: 0.006 });
    k.box("wood#8a6a47", 3.0, 0.03, 0.03, 0, 0.711, 0.455, { bevel: 0.01 });
    k.box("paint#2c3136", 2.96, 0.34, 0.06, 0, 0.74, -0.44, { bevel: 0.006 });
    k.box("alu#8f9497", 2.96, 0.02, 0.09, 0, 1.08, -0.44, { bevel: 0.004 });
    for (const s of [-1, 1]) k.box("paint#2c3136", 0.05, 0.71, 0.86, s * 1.45, 0, -0.02, { bevel: 0.006 });
    k.box("paint#24292d", 2.86, 0.6, 0.02, 0, 0.08, -0.4, { bevel: 0.002 });
    for (let i = 0; i < 4; i++) k.box("paint#30363b", 0.7, 0.54, 0.012, -1.06 + i * 0.71, 0.1, -0.415, { bevel: 0.003 });
    k.box("paint#2a2f34", 0.42, 0.56, 0.56, 1.18, 0.13, 0.08, { bevel: 0.006 });
    for (let j = 0; j < 3; j++) k.box("steel", 0.14, 0.012, 0.02, 1.18, 0.26 + j * 0.18, 0.37, { bevel: 0.003 });
    const order = [SCREENS.document, SCREENS.map, SCREENS.list, SCREENS.figures];
    for (const [i, [mx, ry]] of ([[-0.62, 0.33], [0, 0], [0.62, -0.33]] as const).entries())
      k.at(mx, 0.742, -0.2 + Math.abs(mx) * 0.14, ry, () => monitor(k, order[(n + i * (1 + (n % 2))) % 4]));
    k.at(-0.05, 0.742, 0.22, (n % 3 - 1) * 0.04, () => keyboard(k));
    k.at(1.12, 0.742, -0.02, -0.25, () => deskPhone(k));
    if (n % 2) k.at(-0.93, 0.742, 0.24, 0.3, () => mug(k, ["#e6e3da", "#28506e", "#8c2f2a"][n % 3]));
    k.at(-1.1, 0.742, 0.05, 0.25, () => papers(k, 3 + (n % 4), n + 3));
    if (n % 4 === 2) k.at(-1.3, 0.742, -0.2, -0.5, () => deskLamp(k, 40));
    // Headset on its stand, a radio, a pen.
    k.pipe("plastic#151719", [[0.85, 0.75, 0.1], [0.85, 0.97, 0.1]], 0.006, { sides: 8 });
    k.pipe("plastic#151719", [[0.77, 0.88, 0.1], [0.79, 0.98, 0.1], [0.91, 0.98, 0.1], [0.93, 0.88, 0.1]], 0.007, { bend: 0.05, sides: 8 });
    for (const s of [-1, 1]) k.cyl("rubber#121314", 0.032, 0.022, 0.85 + s * 0.078, 0.87, 0.1, { axis: "x", sides: 20, bevel: 0.008 });
    k.box("plastic#2b5fa3", 0.007, 0.007, 0.14, -0.62, 0.742, 0.26, { ry: 0.7, bevel: 0.003 });
    k.at([0.1, -0.12, 0.05][n % 3]!, 0, 0.98 + (n % 4) * 0.05, -Math.PI / 2 + ((n * 7) % 5 - 2) * 0.12, () => taskChair(k, "#23272c"));
  });
}

/** Side of the room: printer, files, plan table, coat rack. */
function edges(k: Kit) {
  for (let i = 0; i < 4; i++) k.at(W / 2 - 0.37, 0, 1.6 + i * 0.47, -Math.PI / 2, () => filingCabinet(k, 3, "#4a5157"));
  k.at(W / 2 - 0.36, 1.02, 1.42, -Math.PI / 2, () => binders(k, 11, 4));
  k.box("plastic#c9cac6", 0.62, 0.95, 0.66, W / 2 - 0.42, 0, 4.4, { bevel: 0.02 });
  k.box("plastic#3b3f43", 0.6, 0.12, 0.62, W / 2 - 0.42, 0.95, 4.4, { bevel: 0.02 });
  k.box("glow0.9#5f8fb4", 0.002, 0.07, 0.14, W / 2 - 0.735, 0.85, 4.25, { bevel: 0 });
  for (let j = 0; j < 3; j++) k.box("plastic#8e918f", 0.012, 0.006, 0.56, W / 2 - 0.735, 0.2 + j * 0.2, 4.4, { bevel: 0.001 });
  k.at(-W / 2 + 0.36, CONTROL.step, D - 0.9, Math.PI / 2, () => filingCabinet(k, 4, "#4a5157"));
  k.at(-W / 2 + 0.36, CONTROL.step, D - 1.4, Math.PI / 2, () => filingCabinet(k, 4, "#4a5157"));
  for (const x of [-1.6, -0.55, 0.5, 1.55]) k.box("wood#6f5336", 1.0, 0.03, 0.3, x, 2.1, D - 0.18, { bevel: 0.004 });
  k.at(-2.0, 2.13, D - 0.18, Math.PI, () => k.at(-1.4, 0, 0, 0, () => binders(k, 12, 9)));
  k.at(1.4, 2.13, D - 0.18, Math.PI, () => k.at(-0.4, 0, 0, 0, () => binders(k, 9, 12)));
}
