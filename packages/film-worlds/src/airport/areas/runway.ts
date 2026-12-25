import { createGrassField } from "film-stage/grass";
import { fbm } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type Daylight, OUTSIDE, Stage } from "../area";
import type { Kit } from "../kit";
import { airliner } from "../things/aircraft";
import * as F from "../things/airfield";
import { controlTower } from "../things/ramp";
import { crashTender } from "../things/vehicles";
import { plant, type Spot, treeLine } from "../things/woods";
import { terminalFront } from "./apron";

/**
 * The runway from its threshold at the origin to -z, taxiway Alpha at x = 122 with the holding point at x = 76, the fire station and
 * terminal beyond it. Every 160 seconds one airliner lands, a second lines up behind it and takes off, and a third rolls up.
 */
export const RUNWAY_SPEC: AreaSpec = {
  name: "runway",
  room: { min: [-220, 0, -460], max: [260, 60, 60] },
  eye: [50, 2, -70],
  spacing: 60,
  near: 0.1,
  far: 6000,
  exposure: { day: 0.72, sunset: 1, night: 2.6 },
  live: { centre: [20, 0, -200], radius: 260 },
  outside: {
    day: { ...OUTSIDE.day, haze: { colour: "#b9c6d2", density: 0.00035 } },
    sunset: { ...OUTSIDE.sunset, haze: { colour: "#c98f6a", density: 0.0005 } },
    night: { ...OUTSIDE.night, haze: { colour: "#07090d", density: 0.0004 } },
  },
};

const { length: L, edge, taxiway: X, taxiwayHalf: W, hold: HOLD } = F.RUNWAY;

/** Lit by sun and sky alone and all of it seen in the open, so there is no light map to bake. */
export async function runway(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
  const stage = new Stage();
  airfield(stage, opts.daylight);
  await plant(stage, renderer, RUNWAY_TREES);
  stage.piece("", (k) => k.at(TOWER.x, 0, TOWER.z, 0, () => controlTower(k)));
  grass(stage, opts.daylight ?? "day");
  return stage.finish(renderer, RUNWAY_SPEC, { ...opts, baked: false });
}

/** Foot of the control tower. */
export const TOWER = { x: 372, z: -560 } as const;

/** The whole field with its traffic, as one group a stage can put anywhere: the control tower looks down on it. */
export function airfield(stage: Stage, daylight: Daylight = "day") {
  const site = new THREE.Group();
  const land = stage.piece("", (k) => {
    paving(k);
    F.runwayMarkings(k);
    F.lampFittings(k, [20, -100], 260);
    taxiways(k);
    signs(k);
    buildings(k);
    verge(k);
  });
  site.add(
    land,
    F.fieldLights([...F.runwayLights(), ...taxiLamps()], { day: 1.6, sunset: 5, night: 5 }[daylight]),
    F.flyer(stage, "Landing airliner", 30, F.arrival),
    F.flyer(stage, "Departing airliner", 5, (t) => F.departure(t % F.CYCLE)),
  );
  stage.add(site, "Airfield");
  return site;
}

function paving(k: Kit) {
  k.floor("grass#5c6142", -1500, -L - 1800, 1500, 1500, -0.05);
  k.floor("asphalt#4c4b48", -F.RUNWAY.half, -L, F.RUNWAY.half, 0, 0.006);
  k.floor("asphalt#5d5c57", -edge, -L - 60, edge, 60, 0);
  // Joints of the paving lanes and patches of newer asphalt.
  for (const x of [-15, -7.5, 7.5, 15]) k.box("rubber#2e2e2d", 0.03, 0.003, L, x, 0.005, -L / 2, { bevel: 0 });
  for (const [x, z, w, d] of [[-11, -216, 7.4, 34], [11.2, -88, 7.4, 21], [3.7, -545, 7.4, 60]] as const) k.floor("asphalt#403f3d", x - w / 2, z - d / 2, x + w / 2, z + d / 2, 0.0075);
}

/** Connectors from taxiway Alpha to the runway, by the z of their centre line. */
const LINKS = [["A1", -25], ["A3", -700], ["A6", -L + 25]] as const;

function taxiways(k: Kit) {
  k.floor("asphalt#5a5954", X - W - 7.5, -L - 20, X + W + 7.5, 20, 0.001);
  k.floor("asphalt#504f4b", X - W, -L - 15, X + W, 15, 0.004);
  F.taxiLine(k, [[X, 10], [X, -L - 10]], W);
  for (const [name, z] of LINKS) {
    const half = name === "A1" ? 17 : 11.5;
    k.floor("asphalt#5a5954", edge - 1, z - half - 6, X - W, z + half + 6, 0.002);
    k.floor("asphalt#504f4b", F.RUNWAY.half, z - half, X - W, z + half, 0.0045);
    // Lead-in from Alpha, lead-on to the runway centre line; the first link serves only take-offs to -z.
    const on = z < -L / 2 ? 1 : -1;
    F.taxiLine(k, [[X, z + on * 28], [X - 9, z + on * 6], [X - 25, z], [40, z], [14, z + on * 6], [2.4, z + on * 27], [0.5, z + on * 62]]);
    F.holdLine(k, HOLD, z - half, z + half);
    // Enhanced centre line and painted runway number before the line.
    for (let i = 0; i < 8; i++) for (const s of [-1, 1]) k.box("paint#d8a512", 2.7, 0.004, 0.16, HOLD + 4 + i * 3.7, 0.014, z + s * 0.45, { bevel: 0 });
  }
  // Fast exit after the touchdown zone.
  const exit: [number, number][] = [[0.5, -1400], [1.5, -1455], [9, -1505], [60, -1600], [108, -1690], [X, -1770]];
  for (const [w, mat, y] of [[34, "asphalt#5a5954", 0.0025], [23, "asphalt#504f4b", 0.0048]] as const) k.strap(mat, exit.slice(2).map(([x, z]) => [x, y, z] as const), w, [0, 1, 0], 0.001);
  F.taxiLine(k, exit);
  // To the terminal.
  for (const z of [-330, -1905]) {
    k.floor("asphalt#504f4b", X, z - 12, 330, z + 12, 0.0035);
    F.taxiLine(k, [[X + 0.5, z + 34], [X + 9, z + 9], [X + 32, z], [330, z]]);
  }
  k.floor("slab#9b9991", 236, -1500, 330, 60, 0.003);
}

function taxiLamps(): F.FieldLight[] {
  const list: F.FieldLight[] = [];
  for (let z = 0; z > -L; z -= 30) {
    list.push({ at: [X, 0.03, z], colour: "#2bff7a", power: 0.35 });
    for (const s of [-1, 1]) if (LINKS.every(([, c]) => s > 0 || Math.abs(z - c) > 24) && (s < 0 || Math.abs(z + 330) > 20)) list.push({ at: [X + s * (W + 9), 0.32, z], colour: "#3560ff", power: 0.6 });
  }
  for (const [, z] of LINKS) {
    for (let x = 34; x < X - 12; x += 12) for (const s of [-1, 1]) list.push({ at: [x, 0.32, z + s * 19.5], colour: "#3560ff", power: 0.6 });
    for (let x = 6; x < X; x += 7.5) list.push({ at: [x, 0.03, z], colour: "#2bff7a", power: 0.35 });
    // Runway guard lamps: a pair of flashing ambers either side of the line is drawn steady.
    for (const s of [-1, 1]) for (const d of [-0.25, 0.25]) list.push({ at: [HOLD + 0.3, 0.75, z + s * 21 + d], colour: "#ffa51e", to: [1, 0.1, 0], power: 1.2 });
  }
  return list;
}

function signs(k: Kit) {
  const taxi = Math.PI / 2; // read by a pilot rolling to -x
  for (const [name, z] of LINKS) {
    const side = name === "A1" ? 23 : 17;
    const runwayWords = name === "A1" ? "9-27" : name === "A6" ? "27-9" : "9-27";
    for (const s of [-1, 1]) k.at(HOLD, 0, z + s * side, taxi, () => F.taxiSign(k, [{ words: name, kind: "location" }, { words: runwayWords, kind: "mandatory" }], [{ words: name, kind: "location" }, { words: "A \u2197", kind: "direction" }]));
    k.at(X + 22, 0, z - 20, 0, () => F.taxiSign(k, [{ words: "A", kind: "location" }, { words: `\u2190 ${name}`, kind: "direction" }]));
  }
  k.at(X + 22, 0, -300, 0, () => F.taxiSign(k, [{ words: "RAMP \u2192", kind: "direction" }, { words: "A", kind: "location" }]));
  k.at(28 + 5, 0, -1380, 0, () => F.taxiSign(k, [{ words: "A4 \u2197", kind: "direction" }]));
  // Distance left, in thousands of feet.
  for (const [i, n] of [7, 6, 5, 4, 3, 2, 1].entries()) k.at(-(edge + 8), 0, -L + (n * 1000 * 0.3048), 0, () => F.taxiSign(k, [{ words: String(7 - i), kind: "location" }]));
}

function buildings(k: Kit) {
  // Fire station with its bays open to the taxiway, at a point it can reach both runway ends from.
  k.at(214, 0, -150, -Math.PI / 2, () => {
    const [w, d, h] = [34, 16, 6.6];
    const bays = [-10.5, -3.5, 3.5, 10.5];
    k.wall("block#b9b3a6", -w / 2, d / 2, w / 2, d / 2, 0, h, 0.3, bays.map((x) => ({ u0: x + w / 2 - 2.6, u1: x + w / 2 + 2.6, v0: 0, v1: 4.8 })));
    k.box("block#b9b3a6", w, h, 0.3, 0, 0, -d / 2, { bevel: 0 });
    for (const s of [-1, 1]) k.box("block#b9b3a6", 0.3, h, d, (s * w) / 2, 0, 0, { bevel: 0 });
    k.box("paint#e2e3de", w + 1, 0.5, d + 1.4, 0, h, 0, { bevel: 0.04 });
    k.box("paint#a81b1b", w + 0.1, 0.5, 0.1, 0, 5.3, d / 2 + 0.2, { bevel: 0.01 });
    k.floor("concrete", -w / 2, -d / 2, w / 2, d / 2, 0.01);
    k.floor("slab#9b9991", -w / 2, d / 2, w / 2, d / 2 + 50, 0.004);
    for (const [i, x] of bays.entries()) {
      k.box("paint#a81b1b", 5.2, 0.5, 0.08, x, i === 3 ? 0 : 4.75, d / 2, { bevel: 0.01 });
      if (i === 3) for (let y = 0.5; y < 4.8; y += 0.6) k.box("paint#a81b1b", 5.2, 0.59, 0.06, x, y, d / 2, { bevel: 0.01 });
      k.box("glow12#fff3df", 2.4, 0.05, 0.2, x, h - 0.2, 0, { bevel: 0 });
    }
    k.at(bays[0]!, 0, 1.5, 0, () => crashTender(k, 1));
    k.at(bays[1]!, 0, 1.5, 0, () => crashTender(k, 2));
    k.at(bays[2]!, 0, 12.5, 0, () => crashTender(k, 3));
    k.box("block#a9a497", 5, 12, 5, w / 2 + 2.6, 0, -4, { bevel: 0.02 });
    k.box("glassDark#5d7478", 5.1, 1.6, 5.1, w / 2 + 2.6, 9.4, -4, { bevel: 0.01 });
  });
  // Terminal and stands, seen across the taxiway.
  k.at(342, 0, -760, Math.PI / 2, () => {
    terminalFront(k, false);
    for (const x of [-36, 8, 52]) k.at(x, 0, -24, Math.PI, () => airliner(k));
  });
  k.at(342, 0, -900, Math.PI / 2, () => terminalFront(k, false));
  k.box("paint#c9cbc6", 16, 7, 40, 384, 0, -548, { bevel: 0.05 });
  for (const [x, z, w, h, d] of [[380, -1150, 50, 21, 80], [390, -1270, 56, 24, 90], [372, 20, 46, 17, 70]] as const) {
    k.box("corrugated#b5b9ba", w, h, d, x, 0, z, { bevel: 0.05 });
    k.box("paint#7d878d", 0.4, h * 0.78, d * 0.8, x - w / 2 - 0.2, 0, z);
    k.box("paint#8e979c", w + 1, 0.8, d + 1, x, h, z);
  }
  k.at(-68, 0, -330, 0, () => F.windsock(k));
  k.at(0, 0, -L - 260, 0, () => F.localizer(k));
  // Glide-slope mast and its hut.
  k.at(-120, 0, -300, 0, () => {
    for (const s of [-0.3, 0.3]) k.cyl("paint#d9571c", 0.05, 14, s, 0, 0, { sides: 12 });
    for (let y = 0.8; y < 14; y += 0.9) k.box(Math.round(y / 0.9) % 6 < 3 ? "paint#e6e6e1" : "paint#d9571c", 0.6, 0.05, 0.05, 0, y, 0, { bevel: 0.006 });
    for (const y of [4.4, 8.8, 13.2]) k.box("paint#e6e6e1", 1.5, 0.35, 0.3, 0, y, 0.3, { bevel: 0.02 });
    k.box("paint#e6e6e1", 2.6, 2.4, 2.2, -3.4, 0, -2, { bevel: 0.02 });
  });
}

/** The wood outside the fence along the whole field, and the one behind the far end. */
export const RUNWAY_TREES: readonly Spot[] = [...treeLine(-2100, 2100, 0, 700, 5).map(([x, y, z, h]) => [z - 250, y, -900 - x, h] as const), ...treeLine(-900, 900, -L - 420, 300, 8)];

function verge(k: Kit) {
  // Perimeter fence with its patrol track and a road outside.
  k.floor("gravel#8a8272", -186, -L - 300, -182, 900, -0.02);
  for (let z = 900; z > -L - 300; z -= 3) if (z > -760) k.cyl("steel#8d9190", 0.035, 2.5, -190, 0, z, { sides: 8 });
  k.sheet("mesh#8f979a", 1660, 2.4, -190, 1.25, 70, { ry: Math.PI / 2 });
  for (const y of [2.55, 2.68, 2.8]) k.box("steel#6f7375", 0.006, 0.006, 1660, -190.1, y, 70, { bevel: 0 });
  k.floor("asphalt#55554f", -212, -L - 300, -204, 1300, -0.02);
  for (let z = -900; z < 1200; z += 12) k.box("paint#d9d9d3", 0.12, 0.003, 3, -208, -0.018, z, { bevel: 0 });
  F.ridge(k, -L - 1300, 130, "#4c5a4b", 3, 5600);
  F.ridge(k, -L - 1700, 230, "#5d6d72", 9, 5600);
}

/** Mown grass between the runway and the holding point, where a camera at eye height sees single blades. */
function grass(stage: Stage, daylight: Daylight) {
  const field = createGrassField({
    center: [53, -76],
    nearCount: 120000,
    farCount: 90000,
    nearRadius: 16,
    farRadius: 46,
    bladeWidth: 0.011,
    bladeHeight: 0.13,
    heightVariance: 0.7,
    baseColor: "#6d7446",
    tipColor: "#b9b880",
    sunDir: RUNWAY_SPEC.outside[daylight]?.sun?.to ?? [0, 1, 0],
    windStrength: 0.4,
    maskAt: (x, z) => {
      if (z > -50 || x < edge + 1 || x > X - W - 9) return 0;
      if (Math.abs(z + 48) < 3 && Math.abs(x - HOLD) < 4) return 0;
      return Math.max(0, Math.min(1, 0.6 + 1.6 * (fbm(x * 0.24, z * 0.24, 2, 4) - 0.5)));
    },
    seed: 21,
  });
  stage.add(field.group);
  stage.tick((t) => field.update(t));
}
