import * as THREE from "three";

import { type AreaSpec, type Daylight, OUTSIDE, Stage } from "../area";
import { AIRLINE, flightTable } from "../flights";
import type { Kit } from "../kit";
import { model, scannedBag } from "../models";
import { drawnKey, plateKey } from "../prints";
import { panel, pictogram, text } from "../signs";
import { customsBench, customsChannel } from "../things/border";
import { binStation, domeCamera, downlight, fireExtinguisher, glassScreen, linearLamp, serviceDoor, skirting, sprinkler } from "../things/building";
import { clipboard, gloveBox, laptop, notice, paperCup, signPost, sprayBottle, standMat, wasteBin, wornFloor } from "../things/clutter";
import { BAGS, bag } from "../things/luggage";
import { mug, papers } from "../things/office";
import { taskChair, xray } from "../things/security";
import { beamSeats, curtainWall, lightBox, planter, slidingDoors, terminalPrints, trolley } from "../things/terminal";
import { ARRIVALS } from "./reclaim";

/**
 * Customs and the public arrivals hall. Travellers leave reclaim at z = 0, walk one of two customs channels to the one-way
 * doors at z = 12, come out between barriers where people wait, and leave by the street doors at z = 34. 30 m wide.
 */
export const ARRIVE = { width: 30, depth: 34, doors: 12, low: 3.2, high: 5.4, green: 19.5, red: 9 } as const;

export const ARRIVALS_SPEC: AreaSpec = {
  name: "arrivals",
  room: { min: [0, 0, 0], max: [ARRIVE.width, ARRIVE.high, ARRIVE.depth] },
  eye: [15, 1.7, 23],
  spacing: 2.1,
  exposure: 2.1,
  outside: OUTSIDE,
};

const { width: W, depth: D, doors: M, low: L, high: H, green: GX, red: RX } = ARRIVE;

export async function arrivalsHall(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}) {
  terminalPrints();
  const stage = new Stage();
  customs(stage);
  hall(stage);
  desks(stage);
  street(stage.kit);
  await furnish(stage);
  return stage.finish(renderer, ARRIVALS_SPEC, opts);
}

/** z 0 to 12: red channel on the left with search benches and an X-ray, green channel on the right. */
function customs(stage: Stage) {
  const k = stage.kit;
  k.floor("terrazzo#c9c7c1", 0, -4, W, M, 0);
  for (let z = -4; z <= M; z += 0.9) k.box("rubber#807e78", W, 0.0012, 0.004, W / 2, -0.0004, z, { bevel: 0 });
  for (let x = 0; x <= W; x += 0.9) k.box("rubber#807e78", 0.004, 0.0012, M + 4, x, -0.0004, M / 2 - 2, { bevel: 0 });
  k.wall("wall#d8d6cf", 0, 0, W, 0, 0, L + 0.6, 0.24, [{ u0: 4, u1: 26, v0: 0, v1: 2.7 }]);
  k.box("wood#a98f6c", W, 3, 0.1, W / 2, 0, -4.05);
  k.floor("paint#e0dfda", 0, -4, W, 0, 2.95, true);
  for (let x = 3; x < W; x += 5) linearLamp(k, 3, x, 2.9, -2, "x", 15);
  for (const s of [0, 1]) {
    const x = s ? W : 0;
    const f = s ? -1 : 1;
    k.box("wall#d8d6cf", 0.2, L + 0.6, M + 4, x - f * 0.1, 0, M / 2 - 2, { bevel: 0 });
    for (let z = -4; z < M - 0.1; z += 1.5) k.box("laminate#dcdad2", 0.02, L - 0.16, 1.49, x + f * 0.011, 0.13, z + 0.75, { bevel: 0.002 });
    skirting(k, "steel", x + f * 0.025, -4, x + f * 0.025, M, 0.12);
  }
  k.floor("paint#dfdfda", 0, 0, W, M, L, true);
  for (let x = 0.6; x < W; x += 0.6) k.box("rubber#9b9b96", 0.004, 0.002, M, x, L - 0.001, M / 2, { bevel: 0 });
  for (let z = 0.6; z < M; z += 0.6) k.box("rubber#9b9b96", W, 0.002, 0.004, W / 2, L - 0.001, z, { bevel: 0 });
  for (const z of [2.7, 5.7, 8.7]) for (let x = 2.7; x < W; x += 3.6) linearLamp(k, 2.4, x, L - 0.05, z, "x", 24, 0.12);
  for (const [x, z] of [[6, 4.2], [15, 7.2], [24, 4.2]] as const) domeCamera(k, x, L - 0.002, z);
  k.at(RX, 0, 1.2, Math.PI, () => customsChannel(k, true, 4.6));
  k.at(GX, 0, 1.2, Math.PI, () => customsChannel(k, false, 4.6));
  // Channel strips on the floor, running from the gantries to the doors.
  for (const [x, colour] of [[RX, "#b3241c"], [GX, "#1f7a45"]] as const) for (const s of [-1, 1]) k.box(`gloss${colour}`, 0.14, 0.002, M - 2, x + s * 2.3, 0.0004, M / 2 + 0.6, { bevel: 0 });
  k.at(14.4, 0, 6.4, Math.PI / 2, () => glassScreen(k, 9.6, 2.2, 1.6, 0.1));
  k.at(22.6, 0, 6.4, Math.PI / 2, () => glassScreen(k, 9.6, 2.2, 1.6, 0.1));
  // Search area along the red channel: X-ray, three benches, officers' desk.
  k.at(3.1, 0, 3.1, Math.PI / 2, () => xray(k, 6));
  for (const [i, z] of [5.6, 7.7, 9.8].entries()) k.at(3.3, 0, z, 0, () => {
    customsBench(k);
    k.at(-0.85, 0.862, -0.22, 0.1 * i, () => gloveBox(k));
    if (i === 1) {
      k.at(0.4, 0.862, -0.25, 0, () => sprayBottle(k));
      k.at(0.72, 0.862, 0.05, -0.3, () => clipboard(k, 5));
    }
  });
  k.at(3.3, 0, 6.65, 0, () => standMat(k, 2.2, 0.7));
  k.at(1.3, 0, 8.6, 0, () => wasteBin(k));
  notice(k, "animals", 0.034, 1.6, 6.9, { ry: Math.PI / 2, scale: 1.4 });
  notice(k, "lift", 0.034, 1.6, 8.5, { ry: Math.PI / 2 });
  k.at(26.4, 0, 6.2, -Math.PI / 2, () => {
    k.box("laminate#22344a", 2.4, 1.02, 0.7, 0, 0.02, 0, { bevel: 0.008 });
    k.box("laminate#c8b08a", 2.5, 0.04, 0.8, 0, 1.04, 0, { bevel: 0.008 });
    k.at(0.4, 1.08, 0, 0.2, () => laptop(k));
    k.at(-0.5, 1.08, 0.1, 0.1, () => papers(k, 6, 4));
  });
  k.at(27.6, 0, 6.2, -Math.PI / 2 + 0.3, () => taskChair(k));
  serviceDoor(k, W - 0.06, 9.8, { ry: -Math.PI / 2, colour: "#22344a", vision: true });
  // The blind wall to the hall with its two sets of one-way doors.
  k.wall("wall#d8d6cf", 0, M, W, M, 0, H + 0.9, 0.3, [RX, GX].map((x) => ({ u0: x - 1.5, u1: x + 1.5, v0: 0, v1: 2.6 })));
  for (const x of [RX, GX]) {
    k.at(x, 0, M, 0, () => slidingDoors(k, 3, 2.6, 0.9, "gloss#c3cdcd"));
    for (const f of [1, -1]) k.print(plateKey(f > 0 ? "NO ENTRY" : "NO RETURN ONCE THROUGH", f > 0 ? 1.3 : 2.4, 0.26, f > 0 ? "#b3241c" : "#15293d", "#ffffff"), f > 0 ? 1.3 : 2.4, 0.26, x, 2.86, M + f * 0.185, { ry: f > 0 ? 0 : Math.PI });
  }
  wornFloor(k, 6, 1, 23, M - 0.5, 41, 0.8);
}

/** The public side: high ceiling, rail that keeps the way clear, seats, columns, board. */
function hall(stage: Stage) {
  const k = stage.kit;
  k.floor("terrazzo#cfcdc6", 0, M, W, D, 0);
  for (let z = M + 0.6; z <= D; z += 1.2) k.box("rubber#8a877f", W, 0.0012, 0.004, W / 2, -0.0004, z, { bevel: 0 });
  for (let x = 0; x <= W; x += 1.2) k.box("rubber#8a877f", 0.004, 0.0012, D - M, x, -0.0004, (M + D) / 2, { bevel: 0 });
  for (const s of [0, 1]) {
    const x = s ? W : 0;
    const f = s ? -1 : 1;
    k.box("wall#dcdbd6", 0.24, H + 0.9, D - M, x - f * 0.12, 0, (M + D) / 2, { bevel: 0 });
    for (let z = M; z < D - 0.1; z += 1.5) {
      k.box("laminate#d6d4cd", 0.03, 2.9, 1.488, x + f * 0.015, 0.12, z + 0.75, { bevel: 0.002 });
      k.box("wood#b39470", 0.03, 2.2, 1.488, x + f * 0.015, 3.06, z + 0.75, { bevel: 0.002 });
    }
    skirting(k, "steel", x + f * 0.035, M, x + f * 0.035, D, 0.12);
  }
  for (let x = 0; x < W; x += 1.5) k.box("wood#b39470", 1.488, 2.3, 0.03, x + 0.75, 3.06, M + 0.166, { bevel: 0.002 });
  for (const [a, b] of [[0, RX - 1.55], [RX + 1.55, GX - 1.55], [GX + 1.55, W]] as const) k.box("laminate#d6d4cd", b - a - 0.01, 2.9, 0.03, (a + b) / 2, 0.12, M + 0.166, { bevel: 0.002 });
  // Ceiling: white blades with a dark void above, lamps between them.
  k.floor("paint#24272a", 0, M, W, D, H + 0.8, true);
  for (let z = M + 0.2; z < D; z += 0.4) k.box("paint#e4e4df", W, 0.24, 0.03, W / 2, H, z, { bevel: 0.004 });
  for (let z = M + 2; z < D; z += 3.2) for (let x = 2.4; x < W; x += 4.2) {
    k.cyl("paint#e4e4df", 0.13, 0.2, x, H - 0.04, z, { sides: 32, bevel: 0.01 });
    k.cyl("glow75#fff1dd", 0.108, 0.004, x, H - 0.045, z, { sides: 28 });
  }
  for (const [x, z] of [[4, 17.2], [26, 17.2], [15, 28.4]] as const) domeCamera(k, x, H, z);
  for (let x = 4.5; x < W; x += 7) for (const z of [18, 26]) sprinkler(k, x, H, z);
  for (const x of [5.4, 24.6]) for (const z of [19.6, 28.6]) {
    k.cyl("paint#e6e6e2", 0.34, H + 0.5, x, 0, z, { sides: 44, bevel: 0 });
    k.lathe("steel", [[0.38, 0], [0.38, 0.18], [0.36, 0.195], [0.34, 0.195]], x, 0, z, { sides: 44 });
  }
  // Rail that spreads the arriving people to both sides, with the waiting crowd behind it.
  for (const x of [RX, GX]) for (const s of [-1, 1]) {
    const px = [x + s * 2.1, x + s * 2.1, x + s * 3.6] as const;
    const pz = [M + 0.6, M + 4.4, M + 5.6] as const;
    for (const y of [0.55, 1.02]) k.pipe("steel", [[px[0], y, pz[0]], [px[1], y, pz[1]], [px[2], y, pz[2]]], y > 1 ? 0.024 : 0.015, { bend: 0.4, sides: 16 });
    for (const [a, b] of [[px[0], pz[0]], [px[0], (pz[0] + pz[1]) / 2], [px[1], pz[1] - 0.2], [px[2], pz[2]]] as const) {
      k.cyl("steel", 0.02, 1.02, a, 0, b, { sides: 16 });
      k.cyl("steel", 0.06, 0.012, a, 0, b, { sides: 24 });
    }
  }
  stage.repeat("Seats", (s) => beamSeats(s, 4), [[13.2, 0, 26.6, 0], [13.2, 0, 28.1, Math.PI], [17.4, 0, 26.6, 0], [17.4, 0, 28.1, Math.PI]]);
  k.at(W - 0.16, 0.14, 31.5, -Math.PI / 2, () => fireExtinguisher(k));
  serviceDoor(k, 0.075, 31.6, { ry: Math.PI / 2, colour: "#c9c8c2" });
  // Arrivals board on the wall between the doors.
  k.box("paint#22282e", 5, 2.1, 0.16, (RX + GX) / 2, 2.98, M + 0.25, { bevel: 0.012 });
  stage.add(panel(4.84, 1.96, flightTable(ARRIVALS, "Arrivals", { arrivals: true }), { x: (RX + GX) / 2, y: 4.03, z: M + 0.335 }, { lit: 1, pxPerM: 380 }), "Arrivals board");
  for (const [x, words, icon] of [[7, "Taxis and buses", "person"], [23, "Car hire   Trains", "bag"]] as const) {
    k.box("paint#15293d", 4.2, 0.62, 0.14, x, 3.5, 24, { bevel: 0.01 });
    for (const s of [-1.7, 1.7]) k.cyl("alu", 0.01, H - 4.12, x + s, 4.12, 24, { sides: 8 });
    for (const s of [1, -1]) stage.add(panel(4.12, 0.56, (c, w, h) => {
      c.fillStyle = "#15293d";
      c.fillRect(0, 0, w, h);
      c.fillStyle = AIRLINE.gold;
      c.fillRect(0, 0, h, h);
      pictogram[icon]!(c, h / 2, h / 2, h * 0.7, "#15293d");
      text(c, words, h * 1.3, h * 0.53, h * 0.44, { max: w - h * 2.4 });
      pictogram.arrow!(c, w - h * 0.6, h / 2, h * 0.7, "#ffffff");
    }, { x, y: 3.81, z: 24 + s * 0.072, ry: s > 0 ? 0 : Math.PI }, { lit: 0.95, pxPerM: 260 }), `Sign: ${words}`);
  }
}

const FIRMS = [
  { name: "Swift Lane", sub: "Car hire", colour: "#1c6b52", z: 18.6 },
  { name: "HOLT", sub: "Rent a car", colour: "#c28b12", z: 22.4 },
  { name: "Bluegate", sub: "Cars and vans", colour: "#1f4f8c", z: 26.2 },
] as const;

/** Car hire along the right wall, the information desk in the middle, a currency window on the left. */
function desks(stage: Stage) {
  const k = stage.kit;
  for (const f of FIRMS) k.at(W - 2.6, 0, f.z, -Math.PI / 2, () => {
    k.box("steel", 3.1, 0.1, 0.5, 0, 0, 0);
    k.box("laminate#e6e5df", 3.2, 0.94, 0.6, 0, 0.1, 0, { bevel: 0.01 });
    k.box(`laminate${f.colour}`, 3.21, 0.36, 0.61, 0, 0.42, 0.003, { bevel: 0.006 });
    k.box("laminate#d8d2c4", 3.3, 0.05, 0.78, 0, 1.04, 0.02, { bevel: 0.012 });
    const mark = drawnKey(`hire_${f.name.replace(" ", "")}`, { w: 3, h: 0.7, lit: 1, pxPerM: 330, draw: (c, w, h) => {
      c.fillStyle = f.colour;
      c.fillRect(0, 0, w, h);
      text(c, f.name, w / 2, h * 0.42, h * 0.46, { align: "center", weight: 800 });
      text(c, f.sub, w / 2, h * 0.79, h * 0.2, { align: "center", weight: 500 });
    } });
    k.box(`laminate${f.colour}`, 3.2, 2.7, 0.08, 0, 0, -2.3, { bevel: 0.006 });
    k.print(mark, 3, 0.7, 0, 2.18, -2.255);
    for (const x of [-0.75, 0.75]) {
      k.box("plastic#17191b", 0.5, 0.31, 0.03, x, 1.2, -0.12, { rx: -0.1, bevel: 0.006 });
      k.box("plastic#17191b", 0.05, 0.12, 0.04, x, 1.09, -0.12);
      k.print("print_drawn_agent_screen", 0.47, 0.28, x, 1.357, -0.138, { ry: Math.PI, rx: 0.1 });
      k.at(x, 0, -1, Math.PI, () => taskChair(k, "#2a2e35"));
    }
    k.at(0.05, 1.09, 0.12, 0.3, () => papers(k, 8, f.name.length));
    k.at(1.3, 1.09, 0.1, 0, () => mug(k, f.colour));
    // Leaflets in a rack.
    for (let i = 0; i < 5; i++) k.box(["paint#d8503c", "paint#e9e4d8", "paint#3c7fb8", "paint#e2b13c", "paint#4f8f58"][i]!, 0.09, 0.2, 0.012, -1.45 + i * 0.1, 1.09, 0.22, { rx: -0.25, bevel: 0.001 });
  });
  k.at(15, 0, 21.6, 0, () => {
    k.lathe("laminate#e6e5df", [[1.5, 0.1], [1.5, 1.02]], 0, 0, 0, { sides: 56 });
    k.lathe("laminate#e6e5df", [[1.46, 1.02], [1.46, 0]], 0, 0, 0, { sides: 56 });
    k.lathe("steel", [[1.47, 0], [1.47, 0.1]], 0, 0, 0, { sides: 56 });
    k.lathe("laminate#1d3a5c", [[1.505, 0.42], [1.505, 0.74]], 0, 0, 0, { sides: 56 });
    k.lathe("laminate#d8d2c4", [[1.0, 1.02], [1.62, 1.02], [1.64, 1.045], [1.62, 1.07], [1.0, 1.07], [1.0, 1.02]], 0, 0, 0, { sides: 56 });
    k.cyl("steel", 0.05, 3.4, 0, 0, 0, { sides: 24 });
    k.lathe("paint#e8a81c", [[1.1, 2.9], [1.1, 3.45], [1.06, 3.47], [0, 3.47]], 0, 0, 0, { sides: 56 });
    for (let i = 0; i < 4; i++) k.at(0, 0, 0, (i * Math.PI) / 2, () => k.print(drawnKey("info_i", { w: 0.9, h: 0.46, lit: 0.9, pxPerM: 500, draw: (c, w, h) => {
      c.fillStyle = "#e8a81c";
      c.fillRect(0, 0, w, h);
      text(c, "i", w * 0.14, h * 0.52, h * 0.9, { align: "center", colour: "#15202b", weight: 800, font: "Georgia, serif" });
      text(c, "Information", w * 0.6, h * 0.55, h * 0.36, { align: "center", colour: "#15202b", weight: 700, max: w * 0.72 });
    } }), 0.9, 0.46, 0, 3.18, 1.115));
    k.at(0.9, 1.07, 0.95, 0.7, () => laptop(k));
    k.at(-1.1, 1.07, 0.75, 0, () => paperCup(k));
    k.at(0.2, 0, -0.3, 0.5, () => taskChair(k, "#1d3a5c"));
  });
  // Currency exchange set into the left wall.
  k.at(0.3, 0, 21.5, Math.PI / 2, () => {
    k.box("laminate#7a1f2c", 4.2, 3, 0.5, 0, 0, 0, { bevel: 0.01 });
    k.box("glassDark#3b444a", 3.2, 1.1, 0.02, 0, 1.15, 0.255, { bevel: 0.004 });
    k.box("steel", 3.4, 0.06, 0.4, 0, 1.06, 0.36, { bevel: 0.008 });
    k.print(drawnKey("exchange", { w: 3.6, h: 0.4, lit: 1.1, pxPerM: 300, draw: (c, w, h) => {
      c.fillStyle = "#7a1f2c";
      c.fillRect(0, 0, w, h);
      text(c, "Currency exchange", w / 2, h * 0.54, h * 0.6, { align: "center", weight: 700, colour: "#fbe6b0" });
    } }), 3.6, 0.4, 0, 2.62, 0.2515);
    k.print(drawnKey("rates", { w: 0.8, h: 0.5, lit: 1.2, pxPerM: 700, draw: (c, w, h) => {
      c.fillStyle = "#0a0c0d";
      c.fillRect(0, 0, w, h);
      for (const [i, [a, b, s]] of ([["AVD", "1.0000", "1.0000"], ["KSC", "0.8412", "0.9120"], ["TSF", "6.3050", "6.9900"], ["ORK", "118.40", "129.75"]] as const).entries()) {
        const y = h * (0.16 + i * 0.23);
        text(c, a, w * 0.05, y, h * 0.16, { colour: "#ffb03a", font: "Courier New, monospace" });
        text(c, b, w * 0.36, y, h * 0.16, { colour: "#ff5a3a", font: "Courier New, monospace" });
        text(c, s, w * 0.68, y, h * 0.16, { colour: "#ff5a3a", font: "Courier New, monospace" });
      }
    } }), 0.8, 0.5, 1.1, 1.85, 0.27);
    for (let x = -1.5; x <= 1.5; x += 1) k.cyl("glow30#fff1dd", 0.05, 0.004, x, 2.35, 0.4, { sides: 18 });
    k.box("laminate#7a1f2c", 4.2, 0.08, 0.5, 0, 2.36, 0.4, { bevel: 0.006 });
  });
}

/** Glass front, pavement and road outside; the kerb area has the full street. */
function street(k: Kit) {
  k.at(W / 2, 0, D, Math.PI, () => curtainWall(k, W, H + 0.4, { module: 1.5, transoms: [3], openings: [[-7.5, -4.5, 3], [4.5, 7.5, 3]], tie: true }));
  for (const x of [9, 21]) k.at(x, 0, D, Math.PI, () => {
    k.at(0, 0, 0, 0, () => slidingDoors(k, 3, 3, 1.3));
    k.box("mat", 3, 0.008, 1.8, 0, 0, 1.4, { bevel: 0.003 });
  });
  k.box("paint#e2e3de", W + 6, 0.5, 8, W / 2, H + 0.7, D + 3.6, { bevel: 0.04 });
  for (let x = 1; x < W; x += 4) k.cyl("glow40#fff1dd", 0.1, 0.01, x, H + 0.69, D + 3, { sides: 20 });
  k.floor("slab#a3a099", -20, D, W + 20, D + 6, -0.02);
  for (let x = -20; x < W + 20; x += 1) k.box("rubber#6c6a65", 0.008, 0.002, 6, x, -0.021, D + 3, { bevel: 0 });
  k.box("concrete#b0aea7", W + 40, 0.16, 0.16, W / 2, -0.18, D + 6.08, { bevel: 0.02 });
  k.floor("asphalt", -40, D + 6, W + 40, D + 18, -0.16);
  k.floor("slab#9d9a93", -40, D + 18, W + 40, D + 40, -0.05);
  for (let x = 1.5; x < W; x += 1.8) k.cyl("steel", 0.055, 0.95, x, -0.02, D + 5.4, { sides: 20, bevel: 0.01 });
  // Car park across the road.
  for (let level = 0; level < 4; level++) {
    k.box("concrete#a9a7a0", W + 60, 0.35, 14, W / 2, level * 2.9 - 0.4, D + 28, { bevel: 0.02 });
    k.box("concrete#bab8b1", W + 60, 1, 0.16, W / 2, level * 2.9 - 0.05, D + 21, { bevel: 0.01 });
    for (let x = -26; x < W + 30; x += 4) k.box("glow3#fff2d8", 1.2, 0.05, 0.12, x, level * 2.9 + 2.4, D + 26, { bevel: 0 });
  }
  for (let x = -28; x < W + 30; x += 8) k.box("concrete#a9a7a0", 0.5, 11.6, 0.5, x, -0.2, D + 21.4, { bevel: 0.02 });
  k.box("concrete#8f8d87", W + 60, 11, 0.3, W / 2, 0, D + 35);
}

async function furnish(stage: Stage) {
  const k = stage.kit;
  for (const [x, z] of [[11.4, 32.6], [18.6, 32.6]] as const) k.at(x, 0, z, Math.PI, () => binStation(k));
  for (const [x, z, w] of [[3.4, 32.9, 2.4], [26.6, 32.9, 2.4]] as const) k.at(x, 0, z, 0, () => planter(k, w, 0.7, 0.52));
  for (const [i, [x, h, name]] of ([[2.8, 1.35, "potted-plant-01"], [4, 0.95, "potted-plant-02"], [26, 0.95, "potted-plant-02"], [27.1, 1.4, "potted-plant-01"]] as const).entries()) {
    const plant = await model(name, h);
    plant.position.set(x, 0.12, 32.9);
    plant.rotation.y = i * 1.9;
    stage.add(plant, `Plant ${i + 1}`);
  }
  k.at(26.8, 0, 15, -Math.PI / 2, () => lightBox(k, drawnKey("ad_arrive", { w: 1.2, h: 1.8, lit: 1.3, pxPerM: 420, draw: (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#8fc4dd");
    g.addColorStop(0.55, "#e8dcc0");
    g.addColorStop(0.56, "#1f5f73");
    g.addColorStop(1, "#0f3a4a");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    text(c, "Welcome to Halven", w * 0.08, h * 0.12, h * 0.066, { weight: 700, max: w * 0.84 });
    text(c, "The harbour is 20 minutes away", w * 0.08, h * 0.185, h * 0.03, { weight: 400, max: w * 0.84 });
  } })));
  k.at(12.9, 0, M + 2.4, Math.PI, () => signPost(k, ["Please keep the", "exit clear"]));
  stage.piece("Trolley row", (t) => {
    for (let i = 0; i < 7; i++) t.at(0, 0, -i * 0.24, Math.PI, () => trolley(t));
  }, [1.2, 0, 17.6], 0);
  stage.piece("Loose trolley", (t) => {
    trolley(t);
    t.at(0, 0.21, 0.04, 0, () => bag(t, { ...BAGS[4]!, seed: 71 }));
  }, [20.8, 0, 24.6], 2.1);
  stage.put(await scannedBag("hard"), [16.95, 0, 19.75], 0.4, "Hard case");
  stage.put(await scannedBag("soft-small"), [22.05, 0, 19.95], -0.5, "Small bag");
  stage.piece("Bags by the seats", (b) => {
    b.at(12.2, 0, 25.9, 0.4, () => bag(b, { ...BAGS[3]!, seed: 72, handle: 0.35 }));
    b.at(18.9, 0, 28.7, -0.5, () => bag(b, { ...BAGS[8]!, seed: 73 }));
  });
  wornFloor(k, 2, M + 1, W - 2, D - 1, 43, 0.8);
}
