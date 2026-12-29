import * as THREE from "three";

import { type AreaSpec, type BuildOptions, Stage } from "../area";
import { AIRLINE, type Flight, flightTable } from "../flights";
import type { Kit } from "../kit";
import { scannedBag } from "../models";
import { plateKey } from "../prints";
import { panel, pictogram, screen, text } from "../signs";
import { wallAdvert } from "../things/adverts";
import { binStation, domeCamera, downlight, fireExtinguisher, glassScreen, linearLamp, serviceDoor, skirting, sprinkler } from "../things/building";
import { Loop, loopRing, plates, ridingBags } from "../things/conveyor";
import { bag, BAGS } from "../things/luggage";
import { exitSign } from "../things/overhead";
import { passage } from "../things/passage";
import { beltLine, taskChair } from "../things/security";
import { beamSeats, trolley } from "../things/terminal";

export const RECLAIM = { width: 34, depth: 28, height: 4.1, plateY: 0.46 } as const;

export const RECLAIM_SPEC: AreaSpec = {
  name: "reclaim",
  room: { min: [0, 0, 0], max: [RECLAIM.width, RECLAIM.height, RECLAIM.depth] },
  eye: [24.5, 1.8, 13.4],
  spacing: 2,
  air: 0.003,
  exposure: 2,
  outside: { day: { ambient: [0.05, 0.055, 0.06] } },
};

const { width: W, depth: D, height: H, plateY } = RECLAIM;
export const CAROUSELS = [new Loop(14.5, 7.4, 11, 2.1), new Loop(14.5, 18.4, 11, 2.1)] as const;

const arrival = (time: string, flight: string, to: string, gate: string, status: string, colour = "#d5dee6"): Flight => ({ time, flight, to, gate, desk: "", status, colour });
export const ARRIVALS: readonly Flight[] = [
  arrival("13:40", "SA 2184", "Dunmere", "2", "Last bags", "#f0b43c"),
  arrival("13:55", "NW 0409", "Kestrel Bay", "1", "Bags on belt", "#7fd08a"),
  arrival("14:10", "NW 1203", "Coral Heath", "2", "Bags on belt", "#7fd08a"),
  arrival("14:25", "KE 0547", "New Carrow", "2", "Landed"),
  arrival("14:30", "HV 0084", "Ashcombe", "1", "Expected 14:42"),
  arrival("14:55", "NW 0415", "Larmont", "1", "On time"),
];

export async function reclaim(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}) {
  const stage = new Stage();
  shell(stage.kit);
  for (const [i, loop] of CAROUSELS.entries()) await carousel(stage, loop, i + 1);
  await furnish(stage);
  return stage.finish(renderer, RECLAIM_SPEC, opts);
}

function shell(k: Kit) {
  k.floor("terrazzo#a29e96", -1, -1, W + 0.2, D + 0.2, 0);
  for (let z = 0; z <= D; z += 0.9) k.box("rubber#5b5955", W, 0.0012, 0.003, W / 2, -0.0004, z, { bevel: 0 });
  for (let x = 0; x <= W; x += 0.9) k.box("rubber#5b5955", 0.003, 0.0012, D, x, -0.0004, D / 2, { bevel: 0 });
  k.box("wall#d8d6cf", W, H + 0.8, 0.2, W / 2, 0, -0.1, { bevel: 0 });
  for (let x = 0; x < W; x += 1.7) k.box("laminate#27466b", 1.694, H - 0.14, 0.02, x + 0.85, 0.12, 0.012, { bevel: 0.002 });
  k.box("wall#d8d6cf", 0.2, H + 0.8, D, -0.1, 0, D / 2, { bevel: 0 });
  for (let z = 0; z < D; z += 1.4) k.box("laminate#dddbd3", 0.02, H - 0.14, 1.394, 0.012, 0.12, z + 0.7, { bevel: 0.002 });
  skirting(k, "steel", 0, 0.03, W, 0.03, 0.12);
  skirting(k, "steel", 0.03, 0, 0.03, D, 0.12);
  k.wall("wall#d8d6cf", W + 0.1, 0, W + 0.1, D, 0, H + 0.8, 0.2, [{ u0: 10, u1: 17, v0: 0, v1: 2.9 }]);
  for (let z = 0; z < D; z += 1.4) {
    const through = z > 8.7 && z < 17;
    k.box("laminate#dddbd3", 0.02, through ? 1.06 : H - 0.14, 1.394, W - 0.012, through ? 2.92 : 0.12, z + 0.7, { bevel: 0.002 });
  }
  k.wall("wall#d8d6cf", 0, D + 0.1, W, D + 0.1, 0, H + 0.8, 0.2, [{ u0: 14, u1: 17.4, v0: 0, v1: 2.7 }, { u0: 19, u1: 22.4, v0: 0, v1: 2.7 }]);
  k.at(W + 0.2, 0, 13.5, -Math.PI / 2, () => passage(k, 7, 2.9, { floor: "terrazzo#a29e96" }));
  k.at(18.2, 0, D + 0.2, Math.PI, () => passage(k, 8.4, 2.7, { run: 3.4, wings: [4, 4], floor: "terrazzo#a29e96" }));
  exitSign(k, 18.2, 2.9, D - 0.04, { ry: Math.PI });
  exitSign(k, 0.05, 2.34, 25.6, { ry: Math.PI / 2 });
  exitSign(k, 11, 3.2, 12.9, { ry: Math.PI / 2, ceiling: H });
  exitSign(k, W - 0.05, 3.1, 13.5, { ry: -Math.PI / 2 });

  k.floor("paint#25282b", 0, 0, W, D, H + 0.7, true);
  for (let z = 0.15; z < D; z += 0.3) {
    if (CAROUSELS.some((c) => Math.abs(z - c.cz) < 0.12)) continue;
    k.box("paint#e6e6e2", W - 0.05, 0.04, 0.27, W / 2, H, z, { bevel: 0.006 });
  }
  for (const c of CAROUSELS) for (const dz of [-3.6, 3.6]) for (let x = 2.4; x < W - 1; x += 3.4) linearLamp(k, 2.8, x, H - 0.02, c.cz + dz, "x", 26, 0.12);
  for (let x = 2; x < W; x += 3) for (const z of [13, 24.4, 26.4]) downlight(k, x, H - 0.004, z, 34);
  for (const [x, z] of [[5, 13], [26, 13], [15, 24.6]] as const) domeCamera(k, x, H - 0.002, z);
  for (let x = 4; x < W; x += 6) for (const z of [3, 13, 23]) sprinkler(k, x, H, z + 0.35);
  for (const [x, z] of [[27.6, 12.9], [6.6, 12.9], [17, 12.9], [27.6, 24], [6.6, 24]] as const) {
    k.cyl("paint#e4e3dd", 0.33, H, x, 0, z, { sides: 44, bevel: 0 });
    k.lathe("steel", [[0.36, 0], [0.36, 0.2], [0.345, 0.215], [0.33, 0.215]], x, 0, z, { sides: 44 });
  }
  serviceDoor(k, 0.06, 25.6, { ry: Math.PI / 2, colour: "#c9c8c2" });
  k.at(0.16, 0.14, 13, Math.PI / 2, () => fireExtinguisher(k));
}

export async function carousel(stage: Stage, loop: Loop, number: number) {
  const k = stage.kit;
  const y = plateY;
  loopRing(k, loop, "steel", 0.56, 0.66, 0.1, y - 0.17, 0.012);
  loopRing(k, loop, "rubber#17181a", 0.62, 0.69, y - 0.28, y - 0.2, 0.02);
  loopRing(k, loop, "rubber#1b1c1e", 0.5, 0.6, 0, 0.1, 0.004);
  loopRing(k, loop, "steel", -0.7, -0.56, 0.1, y + 0.3, 0.012);
  loopRing(k, loop, "paint#2f3438", -0.56, 0.5, 0, 0.12);
  await plates(stage, loop, { width: 1.22, y: y + 0.05, speed: 0.4, tilt: 0.34, name: `Carousel ${number} plates` });
  ridingBags(stage, `Carousel ${number} bag`, { count: number === 1 ? 26 : 16, length: loop.length, speed: 0.4, seed: 40 + number * 3, gapJitter: 0.8 }, (d) => ({ ...loop.at(d), y: y + 0.062, roll: 0.34 }));
  k.extrude("steel", loop.shape(-0.7), 0.05, { bevel: 0.006, curveSegments: 28, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(loop.cx, y + 0.3, loop.cz) });
  k.at(loop.cx - 2.2, 0, loop.cz, 0, () => {
    k.box("steel#a9aeb1", 3.4, 1.05, 1.7, -0.6, y + 0.32, -0.2, { bevel: 0.02 });
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
      k.box("steel#b7bcbf", 0.82, 0.92, 0.012, -1.86 + i * 0.84, y + 0.38, -0.2 + s * 0.854, { bevel: 0.003 });
      for (const dx of [-0.36, 0.36]) for (const dy of [0.06, 0.86]) k.cyl("steel#7d8285", 0.008, 0.006, -1.86 + i * 0.84 + dx, y + 0.38 + dy, -0.2 + s * 0.862, { axis: "z", sides: 10 });
    }
    k.box("rubber#1b1c1e", 3.44, 0.09, 1.74, -0.6, y + 0.32, -0.2, { bevel: 0.01 });
    k.box("steel#8f9497", 3.46, 0.05, 1.76, -0.6, y + 1.34, -0.2, { bevel: 0.012 });
    k.box("rubber#0d0e0f", 1.3, 0.72, 0.02, 0, y + 0.42, 0.655, { bevel: 0.004 });
    for (let i = 0; i < 11; i++) k.box("rubber#1a1b1d", 0.112, 0.7, 0.005, -0.57 + i * 0.114, y + 0.43, 0.672, { rx: ((i * 5) % 3) * 0.01, bevel: 0.001 });
    k.box("steel", 1.4, 0.03, 0.75, 0, y + 0.34, 0.98, { rx: 0.32, bevel: 0.004 });
    k.print("print_hazard", 1.4, 0.07, 0, y + 1.24, 0.652);
  });
  k.at(loop.cx + 3, 0, loop.cz, 0, () => {
    k.box("laminate#27466b", 1.5, 1.5, 0.34, 0, y + 0.32, 0, { bevel: 0.012 });
    k.box("steel", 1.56, 0.05, 0.4, 0, y + 0.32, 0);
    for (const s of [1, -1]) {
      k.print(plateKey(String(number), 0.9, 0.9, AIRLINE.gold, "#15202b"), 0.9, 0.9, -0.2, y + 1.16, s * 0.172, { ry: s > 0 ? 0 : Math.PI });
      k.print("print_warning", 0.22, 0.22, 0.52, y + 1.16, s * 0.172, { ry: s > 0 ? 0 : Math.PI });
    }
  });
  for (const s of [-1, 1]) {
    const x = loop.cx + s * (loop.straight / 2 + 1.1);
    k.box("plastic#141517", 0.16, 0.72, 1.26, x, 2.72, loop.cz, { bevel: 0.01 });
    for (const dz of [-0.4, 0.4]) k.cyl("steel", 0.014, H - 3.44, x, 3.44, loop.cz + dz, { sides: 10 });
    for (const f of [-1, 1]) {
      const flights = ARRIVALS.filter((a) => Number(a.gate) === number);
      const show = screen(1.2, 0.66, (c, w, h, t) => {
        c.fillStyle = "#0b1420";
        c.fillRect(0, 0, w, h);
        c.fillStyle = AIRLINE.gold;
        c.fillRect(0, 0, h * 0.42, h * 0.42);
        text(c, String(number), h * 0.21, h * 0.23, h * 0.36, { align: "center", colour: "#10151b", weight: 800 });
        const now = flights[Math.floor(t / 8) % flights.length]!;
        text(c, now.flight, h * 0.5, h * 0.14, h * 0.16, { weight: 700 });
        text(c, now.to, h * 0.5, h * 0.32, h * 0.15, { weight: 500, colour: "#ffd777", max: w - h * 0.55 });
        text(c, now.status, h * 0.06, h * 0.56, h * 0.12, { weight: 600, colour: now.colour });
        c.fillStyle = "#142436";
        c.fillRect(0, h * 0.68, w, h * 0.32);
        text(c, "Many bags look alike. Check the tag.", h * 0.06, h * 0.84, h * 0.095, { weight: 400, max: w * 0.92 });
      }, { x: x + f * 0.0815, y: 3.08, z: loop.cz, ry: (f * Math.PI) / 2 }, { pxPerM: 800, key: (t) => Math.floor(t / 8) % flights.length });
      stage.add(show.mesh, `Belt ${number} screen`);
      stage.tick(show.update);
    }
  }
}

async function furnish(stage: Stage) {
  const k = stage.kit;
  k.at(1.9, 0, 4.4, Math.PI / 2, () => {
    k.box("laminate#e7e7e2", 3.6, 1.06, 0.06, 0, 0.06, 0.3, { bevel: 0.004 });
    k.box("steel", 3.6, 0.07, 0.05, 0, 0, 0.29);
    k.box("wood#b39470", 3.7, 0.045, 0.5, 0, 1.12, 0.16, { bevel: 0.01 });
    k.box("laminate#cdcdc8", 3.5, 0.03, 0.7, 0, 0.73, -0.1);
    for (const s of [-1, 1]) k.box("laminate#e7e7e2", 0.04, 1.06, 0.8, s * 1.78, 0.06, -0.08);
    for (const x of [-0.9, 0.9]) {
      k.box("plastic#1b1c1e", 0.5, 0.31, 0.03, x, 0.92, -0.1, { bevel: 0.006 });
      k.box("plastic#1b1c1e", 0.05, 0.18, 0.05, x, 0.76, -0.1);
      k.at(x, 0, -0.85, 0.2, () => taskChair(k, "#23364d"));
    }
    k.print(plateKey(["BAGGAGE SERVICES", "Missing or damaged bags"], 2.6, 0.56, "#16304f", "#ffffff"), 2.6, 0.56, 0, 2.5, -1.85);
  });
  stage.piece("Trolley row", (t) => {
    for (let i = 0; i < 12; i++) t.at(W - 1.6 - i * 0.24, 0, 20.4, Math.PI / 2, () => trolley(t));
    t.at(23.2, 0, 11.2, 2.7, () => trolley(t));
  });
  stage.repeat("Seats", (s) => beamSeats(s, 5, "#27466b"), [[W - 0.75, 0, 5, -Math.PI / 2], [12, 0, 0.75, 0]]);
  for (const [x, z, ry] of [[23.4, 0.35, 0], [W - 0.35, 19, -Math.PI / 2], [11, D - 0.3, Math.PI]] as const) k.at(x, 0, z, ry, () => binStation(k));
  for (const [x, words, sub, colour] of [[15.7, "Nothing to declare", "Green channel", "#1f7a45"], [20.7, "Goods to declare", "Red channel", "#a8231f"]] as const) {
    k.box(`laminate${colour}`, 3.36, 0.62, 0.1, x, 2.74, D - 0.06, { bevel: 0.006 });
    stage.add(panel(3.3, 0.56, (c, w, h) => {
      c.fillStyle = colour;
      c.fillRect(0, 0, w, h);
      text(c, words, w * 0.05, h * 0.36, h * 0.42, { weight: 700, max: w * 0.75 });
      text(c, sub, w * 0.05, h * 0.76, h * 0.24, { weight: 400 });
      pictogram.arrow!(c, w * 0.91, h * 0.5, h * 0.66, "#ffffff");
    }, { x, y: 3.05, z: D - 0.113, ry: Math.PI }, { lit: 0.95, pxPerM: 300 }), `Sign: ${words}`);
    k.at(x, 0, D + 1.9, 0, () => glassScreen(k, 3.2, 1.9));
  }
  beltLine(k, [[13.8, 25.4], [13.8, 27.4]]);
  beltLine(k, [[18.2, 25.4], [18.2, 27.4]]);
  beltLine(k, [[22.8, 25.4], [22.8, 27.4]]);
  for (const [x, name] of [[4.6, "harbour"], [9.6, "beach"], [19.6, "meadow"]] as const) k.at(x, 1.05, 0.024, 0, () => wallAdvert(k, name, 3.2, 1.7));
  k.box("plastic#141517", 3.1, 1.76, 0.07, 26.6, 1.3, 0.05, { bevel: 0.008 });
  stage.add(panel(3, 1.66, flightTable(ARRIVALS, "Arrivals", { arrivals: true }), { x: 26.6, y: 2.18, z: 0.088 }, { lit: 1, pxPerM: 560 }), "Arrivals board");
  stage.put(await scannedBag("soft-cabin"), [15.55, 0, 10.75], 2.8, "Cabin case");
  stage.put(await scannedBag("hand"), [11.15, 0, 10.7], 0.3, "Tote");
  stage.piece("Bags of a family", (b) => {
    b.at(25.1, 0, 19.65, 0.5, () => bag(b, { ...BAGS[2]!, seed: 331 }));
    b.at(25.95, 0, 19.35, -0.3, () => bag(b, { ...BAGS[8]!, seed: 332 }));
    b.at(24.2, 0, 21.75, 2.4, () => bag(b, { ...BAGS[10]!, seed: 333 }));
  });
  stage.piece("Bag left by the seats", (b) => bag(b, { ...BAGS[5]!, seed: 311 }), [30.4, 0, 6.6], -0.7);
}
