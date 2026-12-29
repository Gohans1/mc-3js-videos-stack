import { fbm, noise2 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { land, lightOf } from "../land";
import { ATMOSPHERE } from "../lighting";
import { car } from "../models";
import type { Extra } from "../people";
import { registerDmzPrints } from "../things/dmz";
import { clipped, lowWall, parkLamp, pavilion, plinth } from "../things/garden";
import { bluePost, conferenceHut, flagTower, freedomHouse, greyHut, hutYard, JSA, jsaHeight, lineSlab, panmungak, plazaAt, registerJsaPrints, roadAt, yardAt } from "../things/jsa";
import { flagpole, lightPole, mdlMarker, stakeSign } from "../things/posts";
import { cameraPole } from "../things/tumen";
import { jeep } from "../things/vehicles";
import { meadow, type Mix, thicket, woods } from "../woods";

const smooth = THREE.MathUtils.smoothstep;

export const JSA_SPEC: AreaSpec = {
  name: "jsa",
  room: { min: [-80, 0, -80], max: [80, 30, 80] },
  eye: [0, 1.7, 18],
  near: 0.1,
  far: 9000,
  exposure: ATMOSPHERE.jsa.exposure,
  live: { centre: [0, 0, 0], radius: 72 },
  probes: { min: [-32, 0, -34], max: [32, 10, 34], spacing: [5, 2.5, 5] },
  outside: ATMOSPHERE.jsa.outside,
};

const FOCUS = [[0, 14], [0, -14], [-36, 0], [36, 0], [30, 34], [-30, -34]] as const;
const HOUSES = [[0, 36, 25, 15], [0, -42, 26, 12], [54, 34, 12, 9], [31, 42, 6, 6]] as const;
const built = (x: number, z: number, room = 0) => HOUSES.some(([cx, cz, w, d]) => Math.abs(x - cx) < w + room && Math.abs(z - cz) < d + room);
const pavedAt = (x: number, z: number) => Math.max(roadAt(x, z), yardAt(x, z), plazaAt(x, z));

function treesAt(x: number, z: number) {
  if (built(x, z, 5) || pavedAt(x, z) > 0 || (Math.abs(x) > 35 && Math.abs(x) < 47 && Math.abs(z) < 78) || (Math.abs(z) < 24 && Math.abs(x) < 35)) return 0;
  const clump = fbm(x * 0.024 + 4, z * 0.024, 3, 271);
  const out = Math.max(Math.abs(x) - 47, Math.abs(z) - 52);
  return out < 0 ? 0.32 * smooth(clump, 0.46, 0.6) : smooth(out, 0, 12) * (0.35 + 0.6 * smooth(clump, 0.32, 0.5));
}

function mixAt(x: number, z: number): Mix {
  const pines = smooth(noise2(x / 60, z / 60, 237), 0.36, 0.6);
  return { oak: 3 * (1 - pines), ash: 2 * (1 - pines), locust: 2, zelkova: 1.6, pine: 3 * pines, pineTall: 2.4 * pines, pineBroad: 1.4 * pines, firYoung: pines, thicket: 0.8 };
}

function soilAt(x: number, z: number) {
  const patch = fbm(x * 0.08, z * 0.08, 3, 219);
  const trees = treesAt(x, z);
  const paved = Math.max(roadAt(x, z), plazaAt(x, z));
  const yard = yardAt(x, z);
  const open = (1 - paved) * (1 - yard);
  return {
    gravel: yard + paved * 0.6,
    pebbles: yard * 0.5 * smooth(patch, 0.45, 0.6),
    dirt: paved * 0.7 + open * 0.1,
    leafy: open * (0.7 + 1.1 * smooth(patch, 0.42, 0.6)) * (1 - 0.6 * trees),
    withered: open * (0.2 + 0.8 * smooth(patch, 0.55, 0.4)) * (1 - 0.9 * trees),
    forest: trees * open * 2,
    leaves: trees * open,
  };
}

function ground(stage: Stage) {
  const k = stage.kit;
  const [near, far] = JSA.road;
  for (const s of [-1, 1]) {
    k.floor("asphalt#6d675d", -47, s > 0 ? near : -far, 47, s > 0 ? far : -near, 0);
    for (const x of [-40.5, 40.5]) k.floor("asphalt#6a655c", x - 3.6, s > 0 ? far : -75, x + 3.6, s > 0 ? 75 : -far, 0.002);
    for (const z of [near + 0.35, far - 0.35]) for (let x = -45; x < 45; x += 4.5) k.box("paint#c9c5b6", 4.42, 0.003, 0.11, x + 2.25, 0.002, s * z, { bevel: 0 });
    for (let x = -36.4; x < 36.5; x += 1) k.box("concrete#b1a995", 0.985, 0.19, 0.16, x, -0.06, s * (far + 0.08), { bevel: 0.02 });
    for (const [i, [x, z, w, ry]] of ([[-31, 15, 11, 0.3], [-17, 14.6, 10, 2.1], [-5, 16, 10.5, 4], [9, 15, 11, 1.2], [21, 15.6, 10, 5.2], [34, 15, 11, 2.8]] as const).entries()) k.stain("stain_crack#1c1916", w, w, x, s * z, 0.006 + i * 0.0005, ry + s);
    for (const [i, [x, z, w, ry]] of ([[-24, 15, 9, 0.2], [2, 14, 12, 1.6], [16, 17, 9, 1.4], [38, 14, 8, 0.4]] as const).entries()) k.stain("stain_tyre#2b2722", w * 0.5, w, x, s * z, 0.01 + i * 0.0005, ry);
    for (const [i, [x, z, w]] of ([[-12, 13, 5], [7, 18, 6], [25, 13, 4], [-28, 18, 5]] as const).entries()) k.stain("stain_grime#2a251f", w, w, x, s * z, 0.013 + i * 0.0005, i);
    k.box("concrete#ada592", 55, 0.2, 0.3, 0, -0.12, s * 10.25, { bevel: 0.02 });
  }
  for (const x of [-15.6, -5, 5, 15.3]) k.at(x, 0, 0, 0, () => hutYard(k));
  for (const [a, b] of [[-27, -25.4], [-17.6, -12.95], [-7.05, -2.95], [2.95, 7.05], [12.95, 17.1], [24.9, 27]] as const) k.at((a + b) / 2, 0, 0, 0, () => lineSlab(k, b - a));

  const tile = 1.2;
  const lists: [number, number, number, number][][] = [[], [], []];
  let i = 0;
  for (let z = -31.4; z < -20.8; z += tile) for (let x = -8.4; x < 9; x += tile) lists[(i = (i * 7 + 3) % 11) % 3]!.push([x, 0.004 * Math.sin(i * 5 + x), z, (i % 4) * (Math.PI / 2)]);
  for (const [v, list] of lists.entries()) stage.repeat(`Plaza tile ${v + 1}`, (t) => void t.box(["block#d8cfbd", "block#cfc6b3", "block#dfd7c6"][v]!, tile - 0.02, 0.1, tile - 0.02, 0, -0.08, 0, { bevel: 0.008 }), list);
  for (const s of [-1, 1]) {
    k.at(s * 9.4, 0, -26, Math.PI / 2, () => lowWall(k, 9));
    k.at(s * 9.6, 0, -21.7, 0, () => plinth(k));
    k.box("steel#4a4a46", 1.8, 0.02, 0.5, s * 4.5, 0.012, -20.9, { bevel: 0.004 });
  }
}

function buildings(stage: Stage) {
  const k = stage.kit;
  for (const [i, x] of JSA.huts.entries()) k.at(x, 0, 0, Math.PI / 2, () => (i === 1 ? k.heroRoom("MAC hut", () => conferenceHut(k, { open: true })) : conferenceHut(k)));
  for (const x of JSA.greys) k.at(x, 0, 0, Math.PI / 2, () => greyHut(k));
  k.at(0, 0, 36, Math.PI, () => freedomHouse(k));
  k.at(0, 0, -42, 0, () => panmungak(k));
  const on = (x: number, z: number, ry: number, sink: number, draw: () => void) => k.stand(x, jsaHeight(x, z) - sink, z, ry, draw);
  on(54, 34, Math.PI + 0.25, 0.1, () => bluePost(k));
  on(31, 42, 0.3, 0.1, () => pavilion(k));
  on(-1350, -560, 0.4, 4, () => flagTower(k, 130, "print_drawn_jsa_dprk_flag", 0.5));
  on(-640, 900, 0.7, 4, () => flagTower(k, 88, "print_rok_flag", 0.667));
}

type Spot = [number, number, number, number];

function dressing(stage: Stage) {
  const k = stage.kit;
  const on = (x: number, z: number, ry: number, draw: () => void) => k.stand(x, jsaHeight(x, z), z, ry, draw);
  const lay = (list: readonly (readonly [number, number])[]) => list.map(([x, z], i): Spot => [x, jsaHeight(x, z) - 0.05, z, i * 1.7]);
  const row = (from: number, count: number, z: number) => [-1, 1].flatMap((s) => Array.from({ length: count }, (_, i): Spot => [s * (from + i * 2.55), jsaHeight(s * (from + i * 2.55), z) - 0.06, z, i % 2 ? Math.PI : 0]));
  stage.repeat("Clipped bush", (b) => clipped(b, "ball", 1.5, 1.15, 1.5, 3), lay([[-12, -23.6], [-15.4, -24.4], [-19, -23.8], [12, -23.6], [15.6, -24.2], [19.4, -23.8], [-12.4, -27.4], [12.6, -27.6], [27.6, 24.4], [31, 23.6], [-27.6, 24.2], [-31.6, 23.8]]));
  stage.repeat("Small bush", (b) => clipped(b, "ball", 0.95, 0.72, 1.0, 4), lay([[-13.8, -25.6], [-17.2, -26], [14, -25.8], [17.6, -26.2], [-21.6, -25.4], [21.4, -25], [29.4, 26], [-29.6, 26], [33.4, 25.4], [30.6, 5.4], [31.8, 8.2], [30.4, -4.2], [-31, 5.8], [-32, -6.2]]));
  stage.repeat("Clipped cypress", (b) => clipped(b, "cone", 1.9, 4.6, 1.9, 5), lay([[33, 28.6], [30.2, 9.4], [-33, 28.4], [49, 12], [51.5, 15.5], [-50, 14], [25.8, -28.5], [-25.8, -28.5]]));
  stage.repeat("Hedge", (b) => clipped(b, "box", 2.6, 0.72, 0.85, 6), row(12.4, 8, -21.8));
  stage.repeat("South hedge", (b) => clipped(b, "box", 2.6, 0.6, 0.8, 7), row(26.2, 4, 21.8));
  stage.repeat("Yard lamp", parkLamp, [[-15.8, 0, 9.6, 0], [-5, 0, 9.6, 0], [5, 0, 9.6, 0], [15.4, 0, 9.6, 0], [-15.8, 0, -9.6, 0], [15.4, 0, -9.6, 0], [-11, 0, -21, 0], [11, 0, -21, 0]]);
  for (const [x, z, ry] of [[-35, 9, 0.8], [35.4, 9, -0.8], [-35, -9, 2.3], [35.4, -9, -2.3]] as const) on(x, z, ry, () => cameraPole(k));
  for (const [x, z, ry] of [[36, 22.6, -2.6], [-36, 22.6, 2.6], [36, -22.6, -0.6], [-36, -22.6, 0.6]] as const) on(x, z, ry, () => lightPole(k, 10, { heads: 3, mat: "paint#a8aaa2" }));
  for (const [i, x] of [-33, -30, 30, 33].entries()) on(x, 0, 0.1 * Math.sin(i * 3), () => mdlMarker(k, "print_drawn_dmz_mdl_south", "print_drawn_dmz_mdl_north", i + 21));
  on(-26.4, 22.4, 0.06, () => stakeSign(k, "print_dmz_warning", 0.95, 0.66, { seed: 31 }));
  for (const [x, flag] of [[-25, "print_un_flag"], [-22.6, "print_rok_flag"]] as const) k.at(x, 0, 23.6, 0, () => flagpole(k, 11, flag, 2.4, 0.667));
  k.at(24.6, 0, -23.8, 0, () => flagpole(k, 12, "print_drawn_jsa_dprk_flag", 2.7, 0.5));
}

async function traffic(stage: Stage) {
  stage.piece("Patrol jeep", (k) => jeep(k, { seed: 9 }), [-32, 0, 17.6], Math.PI / 2 + 0.05);
  const [sedan, suv, bus] = await Promise.all([car("sedan", "#17191c", 0.35), car("suv", "#d9dad5", 0.3), car("bus", "#e4e2da", 0.4)]);
  stage.put(sedan, [31.5, 0, -17.8], -Math.PI / 2, "Northern staff car");
  stage.put(suv, [40, 0, 31], 0.03, "Commission car");
  stage.put(bus, [-40.6, 0, 33], Math.PI, "Tour coach");
}

async function wilderness(stage: Stage, renderer: THREE.WebGLRenderer, opts: BuildOptions) {
  const outside = lightOf(ATMOSPHERE.jsa.outside, opts.daylight);
  const live = JSA_SPEC.live!;
  const heightAt = jsaHeight;
  const shade = await land(stage, { heightAt, soilAt, canopyAt: treesAt, extent: [-2700, 2700, -2700, 2700], focus: { x: [[-50, 50]], z: [[-50, 50]] }, fine: 0.55, live, outside });
  await woods(stage, renderer, { heightAt, shade, densityAt: treesAt, mixAt, extent: [-1500, 1500, -1500, 1500], focus: FOCUS, near: 46, most: 190, gap: 4.2, reach: 1600, live, outside, tint: [1, 1, 0.95], seed: 223 });
  const lawn = (x: number, z: number) => (pavedAt(x, z) > 0.02 || built(x, z) ? 0 : 1);
  const wild = (x: number, z: number) => lawn(x, z) * smooth(Math.max(Math.abs(x) - 45, Math.abs(z) - 50), 0, 8);
  const crevice = (x: number, z: number) => yardAt(x, z) * (Math.abs(Math.abs(z) - 10.2) < 0.25 || JSA.huts.some((h) => Math.abs(Math.abs(x - h) - 3.05) < 0.16 && Math.abs(z) < 7.6) ? 0.45 * smooth(noise2(x * 0.4, z * 0.4, 241), 0.4, 0.6) : 0);
  await Promise.all([
    thicket(stage, { heightAt, focus: FOCUS, reach: 46, gap: 1.4, densityAt: (x, z) => wild(x, z) * 0.85, mix: { bush: 5, bramble: 4, creeper: 3, fern: 4 }, seed: 231 }),
    thicket(stage, { heightAt: () => 0, focus: [[0, 0]], reach: 34, gap: 0.5, densityAt: crevice, mix: { tuft: 5, weed: 4, straw: 2 }, size: 0.42, seed: 232 }),
  ]);
  meadow(stage, { heightAt, focus: [[-58, 0], [58, 0], [-54, 40], [58, -40], [-54, -44]], reach: 40, clumps: 60000, tall: 0.5, densityAt: wild, dry: 0.4, seed: 239 });
  meadow(stage, { heightAt, focus: [[-22, -29], [22, -29], [-32, 0], [32, 0], [-30, 30], [30, 30]], reach: 24, clumps: 110000, tall: 0.1, densityAt: lawn, dry: 0.75, seed: 238 });
}

export async function jsa(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  registerJsaPrints();
  registerDmzPrints();
  const stage = new Stage();
  ground(stage);
  buildings(stage);
  dressing(stage);
  await Promise.all([traffic(stage), wilderness(stage, renderer, opts)]);
  return stage.finish(renderer, JSA_SPEC, opts);
}

const [NORTH, SOUTH] = [Math.PI, 0];
const stood = (role: Extra["role"], x: number, z: number, yaw: number, act: Extra["act"] = "stand"): Extra => ({ role, at: [x, 0, z], yaw, act });

export const JSA_EXTRAS: readonly Extra[] = [
  stood("rokSoldier", -6.6, 1.5, NORTH),
  stood("rokSoldierTwo", 3.4, 1.5, NORTH),
  stood("rokSoldier", 6.6, 6.4, NORTH),
  stood("rokSoldierTwo", 13.4, 1.5, NORTH),
  stood("rokSoldier", -13.4, 6.6, NORTH),
  stood("rokOfficer", 2.4, 12.6, NORTH + 0.3, "talk"),
  stood("kpaSoldier", -5.6, -1.3, Math.PI / 2),
  stood("kpaSoldierTwo", -4.1, -1.3, -Math.PI / 2),
  stood("kpaSoldierThree", 5.2, -4.8, SOUTH),
  stood("kpaSoldier", 14.6, -1.6, SOUTH),
  stood("kpaSoldierTwo", -14.8, -7.8, SOUTH),
  stood("kpaOfficer", 3.2, -12.4, SOUTH + 0.4, "arms"),
  stood("kpaSoldierThree", -3.6, -22.6, SOUTH),
  stood("kpaSoldier", 3.6, -22.6, SOUTH),
  stood("touristGuide", 0.9, 13.4, -0.5, "talk"),
  stood("chineseTouristTwo", -1.2, 15.2, NORTH + 0.25, "phone"),
  stood("chineseTouristThree", 0.3, 15.8, NORTH - 0.2),
  stood("chineseTouristFour", 1.7, 15.4, NORTH + 0.2),
  stood("chineseTouristFive", -2.5, 16.6, NORTH - 0.3, "phone"),
  stood("chineseTourist", 3.1, 16.8, NORTH + 0.4, "talk"),
];
