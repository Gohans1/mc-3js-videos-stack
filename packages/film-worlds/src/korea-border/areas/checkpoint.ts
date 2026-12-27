import { fbm, mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { land, lightOf } from "../land";
import { ATMOSPHERE } from "../lighting";
import { car } from "../models";
import type { Extra } from "../people";
import { sandbags } from "../things/build";
import { approachAt, barracks, BAY, boomGate, borderGate, bridgeLamp, bridgePier, checkpointHeight, chinaTown, cone, crowdBarrier, customsHall, guardBooth, laneRoof, namyang, newBridgeBay, north, oldBridgeBay, PORT, portGate, registerCheckpointPrints, shoreAt, SPANS, spikes, yardAt } from "../things/checkpoint";
import { coil, fence, type Path } from "../things/fence";
import { bunker, drum, flagpole, hedgehog, jersey, kpaPost, lightPole, stakeSign, utilityPole, wire } from "../things/posts";
import { cameraPole } from "../things/tumen";
import { armyTruck, jeep } from "../things/vehicles";
import { lorry } from "../things/yalu";
import { river } from "../water";
import { meadow, type Mix, thicket, woods } from "../woods";

const smooth = THREE.MathUtils.smoothstep;

export const CHECKPOINT_SPEC: AreaSpec = {
  name: "checkpoint",
  room: { min: [-110, -8, -230], max: [110, 40, 120] },
  eye: [0, 1.7, 24],
  near: 0.1,
  far: 9000,
  exposure: ATMOSPHERE.checkpoint.exposure,
  live: { centre: [0, 0, -12], radius: 118 },
  probes: { min: [-30, 0, -50], max: [30, 10, 40], spacing: [5, 2.5, 5] },
  outside: ATMOSPHERE.checkpoint.outside,
};

const FOCUS = [[0, 24], [0, -6], [-14, -32], [14, -32], [0, -138]] as const;
const inCity = (x: number, z: number) => z < -146 && z > -222 && Math.abs(x) < 96;
const inTown = (x: number, z: number) => z > 40 && z < 128 && Math.abs(x) < 76;

function treesAt(x: number, z: number) {
  const shore = shoreAt(x, z);
  if (shore < 4 || yardAt(x, z) > 0 || Math.abs(x) < 9 || Math.abs(x - PORT.newBridge) < 9) return 0;
  const clump = fbm(x * 0.024 + 4, z * 0.024, 3, 171);
  if (north(x, z)) {
    if (shore < 15) return 0.3 * smooth(clump, 0.5, 0.62);
    if (inCity(x, z)) return 0.05;
    const slopes = smooth(shore, 100, 190) * smooth(fbm(x * 0.007 + 1, z * 0.007, 3, 178), 0.42, 0.55);
    return Math.max(slopes * 0.95, 0.7 * smooth(shore, 80, 140) * smooth(noise2(x * 0.02, z * 0.02, 179), 0.25, 0.55));
  }
  if (z < PORT.south + 3) return 0.25 * smooth(clump, 0.48, 0.62);
  if (inTown(x, z)) return 0.05;
  if (Math.abs(x) < PORT.yard + 14 && z < 46) return 0.55 * smooth(clump, 0.38, 0.52);
  return 0.35 + 0.6 * smooth(clump, 0.36, 0.52);
}

const brushAt = (x: number, z: number) => (north(x, z) ? 0.92 * smooth(shoreAt(x, z), 95, 150) * smooth(fbm(x * 0.012 + 3, z * 0.012, 4, 181), 0.27, 0.42) : 0);

function mixAt(x: number, z: number): Mix {
  if (north(x, z)) return shoreAt(x, z) < 15 ? { thicket: 4, scrub: 3, alder: 1 } : shoreAt(x, z) < 90 ? { locust: 2, ash: 2, fir: 0.6 } : { oak: 2.4, ash: 1.4, locust: 1.4, fir: 0.5, firYoung: 0.8, scrub: 5, thicket: 4 };
  if (z < PORT.south + 3) return { thicket: 3, scrub: 3, alder: 1 };
  const pines = smooth(noise2(x / 80, z / 80, 137), 0.48, 0.66);
  return { ash: 3 * (1 - pines), locust: 3 * (1 - pines), oak: 2, zelkova: 0.6, thicket: 1, pine: 2 * pines, pineTall: 2 * pines, firYoung: 1.6 * pines };
}

function soilAt(x: number, z: number) {
  const shore = shoreAt(x, z);
  const patch = fbm(x * 0.08, z * 0.08, 3, 119);
  const trees = treesAt(x, z);
  const beach = 1 - smooth(shore, 4, 9 + 3 * patch);
  const paved = Math.max(yardAt(x, z), approachAt(x, z));
  const town = inCity(x, z) || inTown(x, z) ? 1 : 0;
  const open = (1 - beach) * (1 - paved);
  return {
    pebbles: beach * (0.7 + 1.4 * smooth(patch, 0.42, 0.58)),
    mud: beach * 0.8 * smooth(patch, 0.6, 0.42) + town * open * 0.3 * smooth(patch, 0.5, 0.65),
    gravel: paved * 0.9 + town * open * 0.9 * smooth(patch, 0.42, 0.6),
    dirt: paved + town * open * 1.1 + open * 0.12,
    leafy: open * (north(x, z) && shore > 80 ? 2.4 : 1) * (1 - 0.3 * town) * (0.6 + 1.2 * smooth(patch, 0.4, 0.6)) * (1 - 0.6 * trees),
    withered: open * (0.3 + 1.1 * smooth(patch, 0.55, 0.38)) * (1 - 0.6 * trees),
    forest: trees * open * 1.2,
    leaves: trees * open * 0.8,
  };
}

const [SLAB_W, SLAB_D] = [4.5, 5] as const;

function paving(stage: Stage) {
  const random = mulberry32(31);
  const lists: [number, number, number, number][][] = [[], [], [], []];
  for (let z = -31.5 + SLAB_D / 2; z < 220; z += SLAB_D)
    for (let i = -6; i < 6; i++) {
      const x = (i + 0.5) * SLAB_W;
      if (z > 32 && Math.abs(x) > 5) continue;
      lists[Math.floor(random() * 4)]!.push([x, (random() - 0.5) * 0.012, z, random() < 0.5 ? 0 : Math.PI]);
    }
  for (let z = PORT.north - 1 - SLAB_D / 2; z > -172; z -= SLAB_D) for (const s of [-1, 1]) lists[2]!.push([s * 2.25, (random() - 0.5) * 0.02, z, 0]);
  for (const [v, list] of lists.entries()) stage.repeat(`Yard slab ${v + 1}`, (k) => k.box(["slab#a69e8c", "block#a39c8c", "slab#9a9281", "slab#aca491"][v]!, SLAB_W - 0.025, 0.3, SLAB_D - 0.025, 0, -0.3, 0, { bevel: 0.01 }), list);
}

function port(stage: Stage) {
  const k = stage.kit;
  k.at(0, 0, PORT.gate, 0, () => portGate(k));
  k.at(-20.6, 0, 6, Math.PI / 2, () => customsHall(k));
  k.at(22, 0, -13, -Math.PI / 2, () => barracks(k));
  k.at(0, 0, PORT.booth, 0, () => laneRoof(k, 15.4, 9.4));
  k.at(0, 0, PORT.booth, 0, () => k.heroRoom("Guard booth", () => guardBooth(k, { stop: true })));
  for (const s of [-1, 1]) k.at(s * 6.3, 0, PORT.booth + 0.4, 0, () => guardBooth(k));
  k.at(1.4, 0.1, PORT.booth - 3.4, 0, () => boomGate(k, 3.2, { stop: true }));
  k.at(-1.4, 0.1, PORT.booth + 3.4, Math.PI, () => boomGate(k, 3.2, { raised: 0.05, stop: true }));
  k.at(3.1, 0, PORT.booth + 6.8, 0, () => spikes(k, 3.4));
  for (const [x, z, ry] of [[0, 12, Math.PI / 2], [0, 14.6, Math.PI / 2], [0, 17.2, Math.PI / 2], [4.6, 20, 0.08], [-4.7, 15, -0.1], [2.1, -8.6, 0.05], [-2.4, -11.4, -0.06]] as const) k.at(x, 0, z, ry, () => jersey(k, Math.abs(ry) < 1));
  for (const [i, x] of [-6.4, -5.1, 5.2, 6.5].entries()) k.at(x, 0, -9.2 + (i % 2) * 0.5, i, () => hedgehog(k, 1.1));
  k.at(8.9, 0, 11, -0.35, () => sandbags(k, 3.6, 6, { seed: 5, deep: 2 }));
  k.at(10.5, 0, 9.8, Math.PI / 2 - 0.3, () => sandbags(k, 2.6, 6, { seed: 6 }));
  k.at(-8.8, 0, -3.4, 0.2, () => sandbags(k, 3.2, 5, { seed: 7, deep: 2 }));
  stage.repeat("Traffic cone", cone, [[4.9, 0.01, 9, 0.4], [4.95, 0.01, 11, 1], [4.8, 0.01, 13, 2], [-0.9, 0.01, 19.6, 0.1], [0.9, 0.01, 19.8, 0.6], [-4.9, 0.01, -2.2, 2], [-4.8, 0.01, 9.6, 0.2]]);
  const rail: [number, number, number, number][] = [];
  for (let i = 0; i < 9; i++) rail.push([-8.9 + 0.05 * Math.sin(i * 4), 0.01, 9.8 + i * 2.2, Math.PI / 2 + 0.03 * Math.sin(i * 7)]);
  for (let i = 0; i < 5; i++) rail.push([8.8 + 0.06 * Math.sin(i * 3), 0.01, 16 + i * 2.2, Math.PI / 2 + 0.04 * Math.sin(i * 5)]);
  for (let i = 0; i < 4; i++) rail.push([i < 2 ? -7.9 + i * 2.2 : 3.5 + (i - 1) * 2.2, 0.01, -7.1, 0.03 * Math.sin(i * 9)]);
  stage.repeat("Crowd barrier", crowdBarrier, rail);
  for (const [x, z, ry] of [[-12.6, 22, 0.4], [12.4, 20, -0.4], [-12.4, -9, 0.6], [12, -26, 2.6]] as const) k.at(x, 0, z, ry, () => lightPole(k, 9.5, { heads: 3, mat: "paint#a8aaa2" }));
  for (const [x, z, ry] of [[-10.4, 27, 0], [10.6, 1, 0], [6, -28, Math.PI], [-6, -28, Math.PI]] as const) k.at(x, 0, z, ry, () => cameraPole(k));
  for (const [x, z, print, w, h] of [[8.7, 28.8, "print_drawn_ck_gate", 1.8, 0.9], [-8.7, 28.4, "print_china_border", 2.2, 0.7], [6.6, 23.6, "print_drawn_ck_speed", 0.62, 0.62], [-6.3, 21, "print_drawn_ck_inspect", 1.3, 0.9], [7.7, -29.6, "print_china_warning", 1.8, 0.9]] as const) k.at(x, 0, z, 0.04 * Math.sin(x), () => stakeSign(k, print, w, h, { top: 2.5, posts: w > 1 ? 2 : 1, back: "paint#8f908a", mat: "steel#77746a", seed: Math.round(z) }));
  k.at(-10.6, 0, -24, 0, () => flagpole(k, 13, "print_china_flag", 2.7, 0.667));
  for (const [x, z, r, lying] of [[24.8, 1, 0.2, false], [25.4, 0.4, 1, false], [24.6, -0.2, 2, false], [25, 2.4, 0.5, true]] as const) drum(k, x, 0, z, r, "rust#5c6a72", lying);
  for (const [i, [x, z, w, d, ry]] of ([[3, 6, 2.6, 9, 0], [-3, 14, 2.6, 10, 0], [3.2, 21, 2.8, 11, 0.04], [-3, -6, 2.6, 9, 0], [2.6, -20, 2.6, 12, 0], [14, 9, 6, 9, 0.2], [-15, 22, 5, 7, 0.7]] as const).entries()) k.stain("stain_tyre#25211d", w, d, x, z, 0.014 + i * 0.0004, ry);
  for (const [i, [x, z, w]] of ([[2.8, 9, 1.5], [-3.2, 2, 1.2], [12.6, 5.6, 2.2], [16.2, 6.8, 1.7], [-13, 19, 1.4], [15, 17, 2.4], [3.4, 1.4, 1], [-2.4, -20, 1.6], [7.4, 19, 1.2]] as const).entries()) k.stain("stain_oil#191613", w, w * 1.3, x, z, 0.017 + i * 0.0004, i);
  const fences: [string, Path][] = [
    ["River fence west", [[-108, -33], [-72, -32], [-40, -33], [-PORT.yard - 0.5, -31.8], [-5.2, -31.8]]],
    ["River fence east", [[5.2, -31.8], [36, -32.4]]],
    ["River fence far east", [[52, -32.6], [108, -33.6]]],
    ["Yard fence west", [[-PORT.yard, 33], [-PORT.yard, -31]]],
    ["Yard fence east", [[PORT.yard, -31], [PORT.yard, 33]]],
  ];
  for (const [i, [name, path]] of fences.entries()) fence(stage, name, "china", path, checkpointHeight, 61 + i);
  const poles = [44, 76, 108, 140, 172];
  for (const [i, z] of poles.entries()) k.at(8.2, checkpointHeight(8.2, z), z, 0, () => utilityPole(k, 9, 71 + i));
  for (let i = 0; i + 1 < poles.length; i++) for (const s of [-0.84, 0.84]) wire(k, [8.2 + s, 8.7, poles[i]!], [8.2 + s, 8.7, poles[i + 1]!], 0.8);
  k.farOff(() => chinaTown(k));
}

const FIRST = PORT.south + 2 - BAY / 2;
const MIDDLE = -81;

function crossing(stage: Stage) {
  const k = stage.kit;
  const spans = Array.from({ length: SPANS }, (_, i) => FIRST - i * BAY);
  for (let v = 0; v < 3; v++) stage.repeat(`Old bridge span ${v + 1}`, (s) => oldBridgeBay(s, v), spans.filter((_, i) => i % 3 === v).map((z) => [0, 0, z, 0]));
  stage.repeat("Old bridge pier", bridgePier, spans.slice(1).map((z) => [0, 0, z + BAY / 2, 0]));
  for (const z of [FIRST + BAY / 2 - 0.6, FIRST - (SPANS - 0.5) * BAY + 0.6]) k.box("concrete#8a8372", 9, 9, 2.4, 0, -9.35, z, { bevel: 0.08 });
  k.at(0, 0.004, MIDDLE + 3.2, 0, () => k.print("print_drawn_ck_line", 6.4, 1.1, 0, 0, 0, { rx: -Math.PI / 2 }));
  k.at(0, 0, MIDDLE, 0, () => borderGate(k));
  k.at(-3.7, 0, MIDDLE, 0, () => {
    coil(k, 7.4, 3.2, 0, 0.42, { seed: 12, mat: "paint#2b2a27", wire: 0.009 });
    coil(k, 7.4, 2.95, 0.3, 0.36, { seed: 13, mat: "paint#3a3833", wire: 0.009 });
  });
  stage.repeat("Bridge lamp", bridgeLamp, [-33.4, MIDDLE + 0.3, -127].flatMap((z) => [[-3.9, 0, z, 0], [3.9, 0, z, 0]] as [number, number, number, number][]));
  stage.repeat("New bridge span", newBridgeBay, [0, 1, 2, 3, 4, 5, 6].map((i) => [PORT.newBridge, 0.9, 8 - i * 24, 0]));
}

const bankAt = (x: number) => -131.5 + 1.2 * Math.sin(x * 0.05) - (7 * Math.max(0, Math.abs(x) - 60)) / 60;

function farBank(stage: Stage) {
  const k = stage.kit;
  k.farOff(() => namyang(k));
  const on = (x: number, z: number, ry: number, draw: () => void, sink = 0) => k.stand(x, checkpointHeight(x, z) - sink, z, ry, draw);
  on(-9.5, -136, 0.06, () => kpaPost(k, { floors: 1, seed: 31 }));
  on(9, -134, -0.1, () => bunker(k, { seed: 33, wall: "aged#b9b19c" }), 0.2);
  k.at(4.6, 0.05, -132.5, Math.PI, () => boomGate(k, 9));
  for (const x of [-2.4, 2.6]) k.at(x, 0, -139.5, 0.1 * x, () => jersey(k, true));
  on(12, -146, 0, () => flagpole(k, 14, "print_kpa_flag", 3.2));
  const run = (from: number, to: number): Path => Array.from({ length: Math.ceil((to - from) / 6) + 1 }, (_, i) => [Math.min(to, from + i * 6), bankAt(Math.min(to, from + i * 6))] as const);
  fence(stage, "Northern bank fence west", "kpa", run(-110, -5.4), checkpointHeight, 66);
  fence(stage, "Northern bank fence east", "kpa", run(5.4, 36), checkpointHeight, 67);
  const poles = [-88, -54, -20, 22, 58, 92];
  for (const [i, x] of poles.entries()) on(x, -147, Math.PI / 2, () => utilityPole(k, 8, 81 + i));
  for (let i = 0; i + 1 < poles.length; i++) for (const s of [-0.84, 0.84]) wire(k, [poles[i]!, 7.7, -147 + s], [poles[i + 1]!, 7.7, -147 + s], 0.8);
}

async function traffic(stage: Stage) {
  stage.piece("Army truck", (k) => armyTruck(k, { seed: 3 }), [12.6, 0, 3.5], Math.PI + 0.05);
  stage.piece("Army truck two", (k) => armyTruck(k, { seed: 4, body: "paint#4d5a46" }), [16.4, 0, 4.4], Math.PI - 0.03);
  stage.piece("Patrol jeep", (k) => jeep(k, { seed: 5 }), [-6.6, 0, -13.2], 0.5);
  stage.piece("Northern truck", (k) => armyTruck(k, { seed: 6, body: "paint#5a6a5c", load: "sacks", canvas: false }), [-2.4, 0, -147], 0);
  stage.piece("Northern jeep", (k) => jeep(k, { seed: 7, body: "paint#5d6148" }), [6.2, 0, -147.5], -0.6);
  const [suv, sedan, bus] = await Promise.all([car("suv", "#c9c9c0"), car("sedan", "#22262b", 0.6), car("bus", "#d8d6cc", 0.55)]);
  stage.put(suv, [-12.6, 0, 18.4], 0.35, "Police SUV");
  stage.put(sedan, [2.9, 0, 11.4], Math.PI, "Waiting car");
  stage.piece("Waiting lorry", (k) => lorry(k, "enamel#46617a", "enamel#c4beb0"), [-3, 0, -23], 0.02);
  stage.put(bus, [15.8, 0, 21], Math.PI / 2 + 0.05, "Coach");
}

const cycle = (v: number) => Math.abs((((v % 1) + 1) % 1) - 0.5);

async function wilderness(stage: Stage, renderer: THREE.WebGLRenderer, opts: BuildOptions) {
  const outside = lightOf(ATMOSPHERE.checkpoint.outside, opts.daylight);
  const live = CHECKPOINT_SPEC.live!;
  const heightAt = checkpointHeight;
  const shade = await land(stage, { heightAt, soilAt, canopyAt: (x, z) => Math.max(treesAt(x, z), brushAt(x, z)), wetAt: (x, z) => 1 - smooth(shoreAt(x, z), 0.3, 2.6), extent: [-2700, 2700, -3400, 2000], focus: { x: [[-50, 50]], z: [[-146, 40]] }, fine: 0.55, live, outside, canopy: ["#1f2e16", "#48602c"] });
  river(stage, { heightAt, level: PORT.water, extent: [-1500, 1500, -160, 0], focus: { x: [[-70, 70]], z: [[-120, -42]] }, flow: [1.5, 0.05], silt: "#6b6250", murk: 0.45 });
  await woods(stage, renderer, { heightAt, shade, densityAt: treesAt, mixAt, extent: [-1500, 1500, -1700, 900], focus: FOCUS, near: 44, most: 170, gap: 4.3, reach: 1700, live, outside, tint: [1, 1, 0.95], seed: 123 });
  const open = (x: number, z: number) => smooth(shoreAt(x, z), 3, 8) * (1 - smooth(yardAt(x, z), 0, 0.5)) * (1 - approachAt(x, z)) * (inCity(x, z) || inTown(x, z) ? 0.35 : 1);
  const joint = (x: number, z: number) => yardAt(x, z) * Math.max(smooth(cycle(x / SLAB_W), 0.482, 0.495), smooth(cycle((z + 31.5) / SLAB_D), 0.484, 0.495)) * smooth(noise2(x * 0.16, z * 0.16, 141), 0.36, 0.6) * smooth(Math.abs(x), 4, 9);
  const deck = (x: number, z: number) => (Math.abs(x) < 3.6 && z < -36 && z > -126 ? 0.7 * smooth(cycle((z + 32) / BAY), 0.488, 0.497) + (Math.abs(x) < 0.1 || Math.abs(x) > 3.35 ? 0.25 : 0) : 0);
  await Promise.all([
    thicket(stage, { heightAt, focus: FOCUS, reach: 44, gap: 1.3, densityAt: (x, z) => open(x, z) * 0.7 * smooth(noise2(x * 0.11, z * 0.11, 142), 0.42, 0.66), mix: { bush: 4, bramble: 4, creeper: 3, fern: 1, nettle: 2 }, seed: 131 }),
    thicket(stage, { heightAt, focus: [[0, -32], [-27, 0], [27, 0], [-27, 24], [27, 24]], reach: 32, gap: 0.6, densityAt: (x, z) => (Math.abs(Math.abs(x) - PORT.yard - 0.6) < 0.7 || Math.abs(z + 32.4) < 0.8 ? 0.6 * smooth(shoreAt(x, z), 2, 5) : 0), mix: { creeper: 4, weed: 3, bramble: 3, nettle: 2, tuft: 3 }, size: 0.95, seed: 132 }),
    thicket(stage, { heightAt: () => 0, focus: [[0, 14], [0, -14]], reach: 34, gap: 0.16, densityAt: (x, z) => joint(x, z) * 0.5, mix: { tuft: 6, straw: 3, weed: 1 }, size: 0.42, seed: 133 }),
    thicket(stage, { heightAt: () => 0.01, focus: [[0, -46], [0, -72], [0, -98], [0, -118]], reach: 17, gap: 0.2, densityAt: deck, mix: { tuft: 4, straw: 6, weed: 3 }, size: 0.85, seed: 134 }),
    thicket(stage, { heightAt, focus: [[-14, -40], [14, -40], [0, -128]], reach: 40, gap: 1.6, densityAt: (x, z) => (shoreAt(x, z) < 6 && shoreAt(x, z) > -14 && heightAt(x, z) > PORT.water - 0.4 ? 0.5 * smooth(noise2(x * 0.2, z * 0.2, 143), 0.4, 0.62) : 0.02), mix: { rock: 8, log: 0.6, branches: 2 }, size: 0.75, seed: 135 }),
  ]);
  const lush = (x: number, z: number) => open(x, z) * (1 - 0.6 * treesAt(x, z));
  meadow(stage, { heightAt, focus: [[-24, -34], [24, -34], [-32, 12], [32, 12]], reach: 38, clumps: 70000, tall: 0.5, densityAt: lush, dry: 0.35, seed: 138 });
  meadow(stage, { heightAt, focus: [[-14, -134], [16, -134]], reach: 48, clumps: 42000, tall: 0.6, densityAt: lush, dry: 0.6, seed: 139 });
}

export async function checkpoint(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  registerCheckpointPrints();
  const stage = new Stage();
  paving(stage);
  port(stage);
  crossing(stage);
  farBank(stage);
  await Promise.all([traffic(stage), wilderness(stage, renderer, opts)]);
  return stage.finish(renderer, CHECKPOINT_SPEC, opts);
}

const stood = (role: Extra["role"], x: number, z: number, yaw: number, act: Extra["act"] = "stand"): Extra => ({ role, at: [x, 0.002, z], yaw, act });

export const CHECKPOINT_EXTRAS: readonly Extra[] = [
  stood("plaSoldier", 4.9, 0.4, 0.1),
  stood("plaSoldierTwo", -4.8, 6.6, 0.2),
  stood("plaSoldierThree", 9, 9.9, -0.35),
  stood("checkpointOfficer", 4.3, 10.6, -1.7, "talk"),
  stood("checkpointOfficerTwo", -1.9, 8.4, 0.5),
  stood("chineseDriver", 5.1, 11.4, 2.2, "talk"),
  stood("plaOfficer", -9.8, 14.4, 0.8),
  stood("plaFemaleSoldier", -11, 15.4, 1.9, "talk"),
  stood("chineseTouristThree", 0.5, -79.2, Math.PI, "phone"),
  stood("chineseTouristFour", 1.5, -78.7, 2.9),
  stood("chineseTouristSix", 2.6, -77.6, -2.6, "phone"),
  stood("kpaSoldier", -3.2, -130.5, 0.1),
  stood("kpaSoldierTwo", 3.4, -130.2, -0.1),
  stood("kpaOfficer", 5.4, -137, 0.3, "arms"),
  {
    role: "plaSoldier",
    seed: 7,
    cues: [
      { t: 0, at: [-1.6, 0.002, -36], yaw: Math.PI, act: "walk" },
      { t: 9, at: [-1.6, 0.002, -44.2], yaw: Math.PI, act: "walk" },
      { t: 9.88, at: [-1.6, 0.002, -44.6], yaw: Math.PI, act: "stand" },
    ],
  },
];
