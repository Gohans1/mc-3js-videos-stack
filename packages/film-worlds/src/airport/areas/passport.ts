import type * as THREE from "three";

import { type AreaSpec, type Daylight, Stage } from "../area";
import { AIRLINE } from "../flights";
import type { Kit } from "../kit";
import { panel, pictogram, text } from "../signs";
import { BOOTH, EGATE, eGate, eGateCabinet, passportBooth } from "../things/border";
import { domeCamera, downlight, fireExtinguisher, linearLamp, serviceDoor, skirting, sprinkler } from "../things/building";
import { gelStand, notice, signPost, wasteBin, wornFloor } from "../things/clutter";
import { beltLine } from "../things/security";
import { terminalPrints } from "../things/terminal";

/**
 * Border control on the way from an international flight to reclaim. 26 x 24 m, 3.7 m high. Travellers come in at z = 24,
 * queue, pass a booth (left) or an automatic gate (right) at z = 9.5 and leave at z = 0 for baggage reclaim.
 */
export const PASSPORT = { width: 26, depth: 24, ceiling: 3.7, line: 9.5, booths: 6, firstBooth: 2.3, gates: 6, firstGate: 19.4 } as const;

export const PASSPORT_SPEC: AreaSpec = {
  name: "passport",
  room: { min: [0, 0, 0], max: [PASSPORT.width, PASSPORT.ceiling, PASSPORT.depth] },
  eye: [13, 1.7, 13],
  spacing: 1.9,
  exposure: 1.6,
  outside: { day: { ambient: [0.05, 0.055, 0.06] } },
};

const { width: W, depth: D, ceiling: H, line: Z } = PASSPORT;
export const boothX = (i: number) => PASSPORT.firstBooth + i * BOOTH.pitch;
export const gateX = (i: number) => PASSPORT.firstGate + i * EGATE.pitch;

export async function passportControl(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}) {
  terminalPrints();
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  for (let i = 0; i < PASSPORT.booths; i++) k.at(boothX(i), 0, Z, 0, () => passportBooth(k, i + 1, i !== 0 && i !== 4));
  k.at(gateX(0) - EGATE.pitch, 0, Z, 0, () => eGateCabinet(k, EGATE.pitch / 2));
  for (let i = 0; i < PASSPORT.gates; i++) k.at(gateX(i), 0, Z, 0, () => eGate(k, i + 1, i !== 3));
  k.box("glass#d6e8e4", gateX(0) - EGATE.pitch / 2 - boothX(5) - BOOTH.w / 2 - 1, 2.2, 0.016, (gateX(0) - EGATE.pitch / 2 + boothX(5) + BOOTH.w / 2 + 1) / 2, 0.02, Z - 0.4, { bevel: 0 });
  queue(k);
  signs(stage);
  inUse(k);
  return stage.finish(renderer, PASSPORT_SPEC, opts);
}

function shell(k: Kit) {
  k.floor("terrazzo#c6c5c0", -0.1, -4, W + 0.1, D + 5, 0);
  for (let z = -4; z <= D + 5; z += 0.9) k.box("rubber#807e78", W, 0.0012, 0.004, W / 2, -0.0004, z, { bevel: 0 });
  for (let x = 0; x <= W; x += 0.9) k.box("rubber#807e78", 0.004, 0.0012, D + 9, x, -0.0004, D / 2 + 0.5, { bevel: 0 });
  for (const s of [0, 1]) {
    const x = s ? W : 0;
    const f = s ? -1 : 1;
    k.box("wall#d6d5cf", 0.2, H + 0.7, D + 9, x - f * 0.1, 0, D / 2 + 0.5, { bevel: 0 });
    for (let z = -4; z < D + 5; z += 1.5) k.box(z > 6 && z < 11 ? "laminate#22344a" : "laminate#dcdad3", 0.02, H - 0.16, 1.49, x + f * 0.011, 0.13, z + 0.75, { bevel: 0.002 });
    skirting(k, "steel", x + f * 0.025, -4, x + f * 0.025, D + 5, 0.12);
  }
  // Way in from the pier, way out to reclaim, and the lit corridors beyond them.
  k.wall("wall#d6d5cf", 0, D, W, D, 0, H + 0.7, 0.24, [{ u0: 8, u1: 17, v0: 0, v1: 2.7 }]);
  k.wall("wall#d6d5cf", 0, 0, W, 0, 0, H + 0.7, 0.24, [{ u0: 4, u1: 22, v0: 0, v1: 2.7 }]);
  for (const [z, f, a, b] of [[D, -1, 8, 17], [0, 1, 4, 22]] as const) {
    for (const [x0, x1] of [[0, a], [b, W]] as const) for (let x = x0; x < x1 - 0.05; x += 1.5) k.box("laminate#dcdad3", Math.min(1.49, x1 - x - 0.01), H - 0.16, 0.02, x + Math.min(1.5, x1 - x) / 2, 0.13, z + f * 0.131, { bevel: 0.002 });
    k.box("laminate#22344a", b - a + 0.3, 0.14, 0.3, (a + b) / 2, 2.62, z, { bevel: 0.006 });
    for (const x of [a, b]) k.box("steel", 0.03, 2.7, 0.3, x, 0, z, { bevel: 0.002 });
  }
  for (const [z, f] of [[-4, 1], [D + 5, -1]] as const) {
    k.box("wood#a98f6c", W, 3, 0.1, W / 2, 0, z - f * 0.05);
    k.floor("paint#e0dfda", 0, Math.min(z, z + f * 5), W, Math.max(z, z + f * 5), 2.95, true);
    for (let x = 3; x < W; x += 5) linearLamp(k, 3, x, 2.9, z + f * 2, "x", 15);
  }
  // Ceiling: 60 cm metal tiles, lines of light across the queue, a lowered navy raft over the control line.
  k.floor("paint#dfdfda", 0, 0, W, D, H, true);
  for (let x = 0.6; x < W; x += 0.6) k.box("rubber#9b9b96", 0.004, 0.002, D, x, H - 0.001, D / 2, { bevel: 0 });
  for (let z = 0.6; z < D; z += 0.6) k.box("rubber#9b9b96", W, 0.002, 0.004, W / 2, H - 0.001, z, { bevel: 0 });
  for (const z of [2.7, 5.7, 12.9, 16.5, 20.1]) for (let x = 2.1; x < W - 1; x += 3.6) linearLamp(k, 3, x, H - 0.05, z, "x", 24, 0.12);
  k.box("laminate#22344a", W - 1, 0.22, 3.2, W / 2, H - 0.62, Z - 0.9, { bevel: 0.01 });
  for (let x = 1.4; x < W - 1; x += 1.3) for (const z of [Z - 2.1, Z - 0.2]) downlight(k, x, H - 0.615, z, 70);
  for (const [x, z] of [[3.6, 7.2], [13, 7.2], [22.2, 7.2], [8, 14.7], [18, 14.7], [13, 21.6]] as const) domeCamera(k, x, H - 0.002, z);
  for (let x = 3.3; x < W; x += 5.4) for (const z of [4.2, 14.7, 21.6]) sprinkler(k, x, H, z);
  for (const [x, z] of [[8.4, 13.3], [17.6, 13.3], [8.4, 20.6], [17.6, 20.6]] as const) {
    k.cyl("paint#e2e1db", 0.3, H, x, 0, z, { sides: 44, bevel: 0 });
    k.lathe("steel", [[0.33, 0], [0.33, 0.2], [0.315, 0.215], [0.3, 0.215]], x, 0, z, { sides: 44 });
  }
  serviceDoor(k, 0.06, 4, { ry: Math.PI / 2, colour: "#22344a", vision: true });
  serviceDoor(k, W - 0.06, 3, { ry: -Math.PI / 2, colour: "#c9c8c2" });
  k.at(W - 0.16, 0.14, 13, -Math.PI / 2, () => fireExtinguisher(k));
}

/** Two switchback queues: all passports to the booths, chipped passports to the gates. */
function queue(k: Kit) {
  const rows = [12.2, 13.8, 15.4, 17, 18.6];
  for (const [x0, x1] of [[1.6, 16.6], [18.6, 25]] as const) {
    for (const [i, z] of rows.entries()) beltLine(k, i % 2 ? [[x0 + 1.5, z], [x1, z]] : [[x0, z], [x1 - 1.5, z]]);
    beltLine(k, [[x0, rows[0]!], [x0, rows[4]!]]);
    beltLine(k, [[x1, rows[1]!], [x1, rows[4]!]]);
  }
  // Wait-here lines: a yellow bar two steps before each counter.
  for (let i = 0; i < PASSPORT.booths; i++) k.box("paint#e8a81c", 1.3, 0.0016, 0.09, boothX(i), 0, Z + 1.75, { bevel: 0 });
  k.box("paint#e8a81c", EGATE.pitch * PASSPORT.gates, 0.0016, 0.09, gateX(2.5), 0, Z + 1.25, { bevel: 0 });
}

function signs(stage: Stage) {
  const k = stage.kit;
  const hang = (x: number, z: number, w: number, icon: string, words: string, sub: string, y = 2.66) => {
    k.box("paint#15293d", w + 0.08, 0.6, 0.14, x, y, z, { bevel: 0.01 });
    for (const s of [-1, 1]) k.cyl("alu", 0.01, H - y - 0.6, x + s * w * 0.4, y + 0.6, z, { sides: 8 });
    stage.add(panel(w, 0.54, (c, pw, ph) => {
      c.fillStyle = "#15293d";
      c.fillRect(0, 0, pw, ph);
      c.fillStyle = AIRLINE.gold;
      c.fillRect(0, 0, ph, ph);
      pictogram[icon]!(c, ph / 2, ph / 2, ph * 0.72, "#15293d");
      text(c, words, ph * 1.25, ph * 0.36, ph * 0.4, { weight: 700, max: pw - ph * 2.2 });
      text(c, sub, ph * 1.25, ph * 0.75, ph * 0.22, { weight: 400, colour: "#c5d2de", max: pw - ph * 2.2 });
      pictogram.arrow!(c, pw - ph * 0.5, ph / 2, ph * 0.66, "#ffffff");
    }, { x, y: y + 0.3, z: z + 0.072 }, { lit: 0.95, pxPerM: 300 }), `Sign: ${words}`);
  };
  hang(8.6, 19.2, 4.6, "person", "Passport control", "All passports", 2.6);
  hang(21.6, 19.2, 4.4, "person", "Automatic gates", "Chipped passports, age 12 and over", 2.6);
  hang(13, 0.6, 3.6, "bag", "Baggage reclaim", "Belts 1 to 4", 2.72);
  stage.add(panel(5.6, 0.5, (c, w, h) => {
    c.fillStyle = "#22344a";
    c.fillRect(0, 0, w, h);
    text(c, "BORDER CONTROL", w / 2, h * 0.54, h * 0.6, { align: "center", weight: 700 });
  }, { x: 8.6, y: H - 0.51 + 0.1, z: Z + 0.712 }, { lit: 0.7, pxPerM: 260 }), "Border control sign");
}

/** Signs of use: worn lanes, notices, forms, sanitiser, bins. */
function inUse(k: Kit) {
  wornFloor(k, 1.6, 11, 25, 19.5, 31, 0.8);
  wornFloor(k, 4, 0.5, 22, 7, 32, 0.6);
  k.at(17.6, 0, 11.4, 0.2, () => signPost(k, ["Have your passport", "open at the photo page"]));
  k.at(1, 0, 11.4, 0.3, () => signPost(k, ["No photography", "No phone calls"]));
  k.at(17.5, 0, 20.9, 0, () => gelStand(k));
  k.at(7.1, 0, 20.7, 0, () => wasteBin(k));
  k.at(24.9, 0, 11, 0, () => wasteBin(k));
  for (const z of [16, 17.2]) notice(k, "face", 0.034, 1.55, z, { ry: Math.PI / 2 });
}
