import { createDistantBirdFlock } from "film-stage/birds";
import { fbm, mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { land, lightOf } from "../land";
import { ATMOSPHERE } from "../lighting";
import type { Extra } from "../people";
import { sandbags } from "../things/build";
import { DMZ, dmzHeight, northAt, PADS, registerDmzPrints, streamAt } from "../things/dmz";
import { fence, type Path, stations } from "../things/fence";
import { bunker, crate, dragonTooth, drum, gopPost, hedgehog, kpaPost, lightPole, mdlMarker, mines, mineTriangle, stakeSign, utilityPole, wire, woodenTower } from "../things/posts";
import { meadow, type Mix, thicket, woods } from "../woods";

const smooth = THREE.MathUtils.smoothstep;

export const DMZ_SPEC: AreaSpec = {
  name: "dmz",
  room: { min: [-140, -10, -180], max: [140, 40, 80] },
  eye: [0, 1.7, 26],
  near: 0.1,
  far: 9000,
  exposure: ATMOSPHERE.dmz.exposure,
  live: { centre: [0, 0, -30], radius: 130 },
  probes: { min: [-60, -4, -90], max: [60, 14, 40], spacing: [6, 3, 6] },
  outside: ATMOSPHERE.dmz.outside,
};

const FOCUS = [[0, 24], [-20, 26], [-8, 2], [4, -26], [10, -54], [12, -78]] as const;
const EXTENT = [-2600, 2600, -3200, 1500] as const;

function cleared(x: number, z: number) {
  const south = smooth(z, 5.5, 8.5) * (1 - smooth(z, 29, 36 + 5 * noise2(x * 0.06, 3, 8)));
  const n = z - northAt(x);
  const north = smooth(n, -14, -10) * (1 - smooth(n, 5, 12));
  let pads = 0;
  for (const p of Object.values(PADS)) pads = Math.max(pads, 1 - smooth(Math.hypot(x - p.x, z - p.z), p.r + 1, p.r + 5));
  return Math.max(south, north, pads);
}

const sightline = (x: number, z: number) => (z < 8 && z > -100 ? 1 - smooth(Math.abs(x - 15 * smooth(-z, -20, 100)), 5, 17) : 0);

function treesAt(x: number, z: number) {
  const clump = fbm(x * 0.022 + 5, z * 0.022, 3, 61);
  const valley = z < 8 && z > northAt(x) - 8;
  const dense = valley ? 0.12 + 0.85 * smooth(clump, 0.4, 0.58) : 0.55 + 0.45 * smooth(clump, 0.32, 0.5);
  const scar = smooth(noise2(x / 130 + 4, z / 130, 77), 0.78, 0.86);
  return dense * (1 - cleared(x, z)) * (1 - 0.45 * sightline(x, z)) * (1 - scar * 0.9);
}

const random01 = (x: number, z: number) => noise2(x * 13.7, z * 17.1, 3);

function mixAt(x: number, z: number): Mix {
  const pines = smooth(noise2(x / 75, z / 75, 31), 0.45, 0.7);
  const high = smooth(dmzHeight(x, z), 25, 110);
  if (random01(x, z) < 0.85 * sightline(x, z)) return { scrub: 1 };
  return { alder: 2, oak: 2.6, ash: 2.4 * (1 - pines), locust: 2.6 * (1 - pines), thicket: 2.8 * (1 - high), zelkova: 0.35, pine: 0.6 + 2.2 * pines, pineBroad: 0.5 + 2 * pines, pineTall: 0.5 + 2.4 * pines, fir: 0.2 + 0.8 * high, firYoung: 0.2 + 0.6 * high };
}

function soilAt(x: number, z: number, y: number) {
  const bare = cleared(x, z);
  const patch = fbm(x * 0.09, z * 0.09, 3, 17);
  const strip = smooth(z, 10.6, 11.4) * (1 - smooth(z, 15.8, 16.6));
  const south = Math.exp(-(((z - DMZ.trackSouth) / 1.7) ** 2));
  const north = Math.exp(-(((z - northAt(x) + 5.5) / 1.7) ** 2));
  const road = Math.min(1, south + north);
  const stream = Math.exp(-(((z - streamAt(x)) / 2.2) ** 2));
  const woodsHere = treesAt(x, z);
  const scar = smooth(noise2(x / 130 + 4, z / 130, 77), 0.78, 0.86) * smooth(y, 6, 20);
  return {
    dirt: bare * 0.75 + strip * 1.6 + scar * 1.6 + road * 0.8,
    gravel: road * 1.1 + bare * smooth(patch, 0.5, 0.62) * 0.5,
    mud: road * smooth(patch, 0.42, 0.55) * 1.4 + stream * 2,
    pebbles: stream * 1.2,
    leafy: (1 - strip) * (1 - road) * (0.5 + 1.3 * smooth(patch, 0.4, 0.6)) * (1 - 0.55 * woodsHere),
    withered: (1 - road) * (1 - strip) * (0.35 + 1.5 * smooth(patch, 0.55, 0.38)) * (1 - 0.6 * woodsHere),
    forest: woodsHere * 1.3,
    leaves: woodsHere * 1.1,
  };
}

const line = (z: (x: number) => number, from: number, to: number, step = 12): Path => {
  const out: [number, number][] = [];
  for (let x = from; from < to ? x <= to : x >= to; x += from < to ? step : -step) out.push([x, z(x)]);
  return out;
};

function fences(stage: Stage) {
  const south = (z: number) => line((x) => z + 0.5 * Math.sin(x * 0.045) + 0.35 * Math.sin(x * 0.13), DMZ.half, -DMZ.half, 6);
  fence(stage, "Southern fence", "gop", south(DMZ.fenceSouth), dmzHeight, 1);
  fence(stage, "Outer fence", "gop", south(DMZ.fenceOuter), dmzHeight, 2);
  fence(stage, "Northern fence", "kpa", line(northAt, -DMZ.half, DMZ.half, 7), dmzHeight, 3);
  const field: Path = [[46, 5.2], [30, 3.6], [17, 4.9], [6, 3.9], [-7, 4.8], [-19, 3.4], [-33, 5], [-50, 3.8]];
  fence(stage, "Minefield wire", "picket", field, dmzHeight, 4);
  const upright = new THREE.Matrix4();
  stage.repeat("Mine triangle", mineTriangle, stations(field, 4.6, dmzHeight).filter((_, i) => i % 5 !== 3).map((s, i) => upright.clone().makeRotationFromEuler(new THREE.Euler(0.12 * Math.sin(i * 3), s.ry, 0.2 * Math.sin(i * 7), "YXZ")).setPosition(s.x, s.y + 0.78, s.z + 0.03)));
  const lamps = [-104, -72, -44, -16, 10, 38, 74, 106];
  stage.repeat("Fence light", (k) => lightPole(k, 7.2), lamps.map((x) => [x, dmzHeight(x, 18.6), 18.6, Math.PI]));
}

function build(stage: Stage) {
  const k = stage.kit;
  const on = (x: number, z: number, ry: number, draw: () => void, sink = 0) => k.stand(x, dmzHeight(x, z) - sink, z, ry, draw);
  on(PADS.gop.x, PADS.gop.z, Math.PI - 0.12, () => k.heroRoom("GOP post", () => gopPost(k, 1)));
  on(PADS.gopFar.x, PADS.gopFar.z, Math.PI + 0.15, () => gopPost(k, 5));
  on(PADS.kpa.x, PADS.kpa.z, -0.12, () => k.heroRoom("KPA post", () => kpaPost(k, { seed: 2 })));
  on(PADS.kpaFar.x, PADS.kpaFar.z, 0.2, () => kpaPost(k, { seed: 3, flag: false, floors: 1 }));
  on(-24, 8, Math.PI - 0.1, () => bunker(k, { seed: 4 }), 0.55);
  on(29, 7.4, Math.PI + 0.12, () => bunker(k, { seed: 6 }), 0.55);
  on(62, northAt(62) - 9, 0.1, () => woodenTower(k, 6.5, 2));
  on(-26, northAt(-26) - 9.5, -0.1, () => woodenTower(k, 6, 3));
  on(-12, northAt(-12) - 6, 0.2, () => bunker(k, { seed: 8, wall: "slab#a39a86" }), 0.4);
  for (const x of [-126, -96]) on(x, 26 + (x % 5), Math.PI, () => bunker(k, { seed: x, w: 4.4 }), 0.3);

  for (const [i, x] of [-88, -47, -9, 24, 61, 97].entries()) on(x, DMZ.mdl + 2 * Math.sin(x), 0.3 * Math.sin(i * 4), () => mdlMarker(k, "print_drawn_dmz_mdl_south", "print_drawn_dmz_mdl_north", i + 2));
  on(3.4, 1.2, 0.18, () => mdlMarker(k, "print_drawn_dmz_mdl_south", "print_drawn_dmz_mdl_north", 9));
  for (const [i, [x, print, w, h]] of ([[6.2, "print_drawn_dmz_mines_red", 0.8, 0.6], [-11, "print_dmz_warning", 0.95, 0.66], [22, "print_dmz_mines", 1, 0.67], [-41, "print_drawn_dmz_mines_red", 0.8, 0.6], [48, "print_dmz_warning", 0.95, 0.66]] as const).entries()) on(x, 18.15, 0.06 * Math.sin(i * 5), () => stakeSign(k, print, w, h, { seed: i + 1 }));
  on(-5.8, 23.6, 0.5, () => stakeSign(k, "print_drawn_dmz_zone", 2.2, 0.76, { top: 2.2, posts: 2, seed: 4 }));
  for (const [i, x] of [4, -22, 41, -58].entries()) on(x, northAt(x) + 2.4, 0.1 * i, () => stakeSign(k, "print_drawn_dmz_north_warning", 1.1, 0.78, { mat: "timber#66563f", seed: i + 7 }));
  on(34, northAt(34) - 12, 0.05, () => {
    k.box("paint#8f1d18", 9, 1.5, 0.1, 0, 2, 0, { bevel: 0.01 });
    k.print("print_propaganda", 8.8, 1.32, 0, 2.75, 0.06);
    for (const x of [-4, -1.4, 1.4, 4]) k.pipe("timber#5d4e3b", [[x, -0.3, -0.12], [x, 3.6, -0.12]], 0.07, { sides: 8 });
  });
  for (const [x, z, s] of [[-2.2, 7.4, 1], [2.9, 7.7, 2], [12, 6.6, 3], [-14.5, 6.9, 4], [7.4, 2.2, 5]] as const) on(x, z, s, () => mines(k, s), 0.02);
  for (let i = 0; i < 9; i++) on(-3 + i * 2.1 - 8, 13.4 + 0.25 * Math.sin(i * 2), i * 0.7, () => (i % 3 === 1 ? hedgehog(k) : dragonTooth(k, 0.85)), 0.1);
  on(10.5, 21.9 + 2.4, 0.1, () => sandbags(k, 3.4, 5, { seed: 21, deep: 2 }));
  on(12.7, 23.4, Math.PI / 2, () => sandbags(k, 2.2, 5, { seed: 22 }));
  for (const [x, z, r, lying] of [[9.5, 25.3, 0.4, false], [10.3, 25.6, 1.2, false], [8.5, 25.9, 2, true], [-28.4, 21.8, 0.4, false]] as const) on(x, z, 0, () => drum(k, 0, 0, 0, r, "rust#7a5c48", lying), 0.03);
  for (const [x, z, r] of [[11.6, 25.4, 0.2], [11.5, 26, 0.5]] as const) on(x, z, r, () => crate(k, 0, 0, 0, 0));

  const poles = [-120, -84, -48, -12, 25, 62, 98].map((x) => [x, 25.4 + 1.6 * Math.sin(x)] as const);
  for (const [i, [x, z]] of poles.entries()) on(x, z, Math.PI / 2, () => utilityPole(k, 8.4, i + 1));
  for (let i = 0; i + 1 < poles.length; i++) {
    const [[ax, az], [bx, bz]] = [poles[i]!, poles[i + 1]!];
    for (const [s, y] of [[-0.84, 8.2], [0.84, 8.2], [-0.66, 7.55], [0.66, 7.55]] as const) wire(k, [ax, dmzHeight(ax, az) + y, az + s], [bx, dmzHeight(bx, bz) + y, bz + s], 0.7);
  }
}

async function wilderness(stage: Stage, renderer: THREE.WebGLRenderer, opts: BuildOptions) {
  const outside = lightOf(ATMOSPHERE.dmz.outside, opts.daylight);
  const live = DMZ_SPEC.live!;
  const shade = await land(stage, {
    heightAt: dmzHeight,
    soilAt,
    canopyAt: (x, z) => treesAt(x, z),
    wetAt: (x, z) => Math.exp(-(((z - streamAt(x)) / 2.4) ** 2)) + 0.5 * Math.exp(-(((z - DMZ.trackSouth) / 1.3) ** 2)) * smooth(noise2(x * 0.23, z * 0.6, 5), 0.62, 0.72),
    extent: EXTENT,
    focus: { x: [[-38, 30]], z: [[-26, 32]] },
    fine: 0.38,
    live,
    outside,
  });
  await woods(stage, renderer, { heightAt: dmzHeight, shade, densityAt: treesAt, mixAt, extent: [-1300, 1300, -1500, 700], focus: FOCUS, near: 40, most: 260, gap: 3.7, reach: 1400, live, outside });
  const low = (x: number, z: number) => (1 - cleared(x, z)) * (0.35 + 0.65 * smooth(noise2(x * 0.12, z * 0.12, 41), 0.35, 0.6));
  const strip = (x: number, z: number) => (z > 23 || (z > 17.6 && z < 20) || (z > 6 && z < 9.6) ? 0.75 * smooth(noise2(x * 0.3, z * 0.3, 43), 0.36, 0.6) : 0);
  const random = mulberry32(2);
  const growth = (x: number, z: number) => {
    const road = Math.max(Math.exp(-(((Math.abs(z - DMZ.trackSouth) - 0.75) / 0.45) ** 2)), smooth(z, 10.7, 11.5) * (1 - smooth(z, 15.6, 16.6)) * 0.94);
    return Math.max(0, 1 - road) * (1 - 0.25 * cleared(x, z)) * (1 - 0.35 * treesAt(x, z));
  };
  await Promise.all([
    thicket(stage, { heightAt: dmzHeight, focus: FOCUS, reach: 38, gap: 1.15, densityAt: low, mix: { bush: 4, bramble: 3, creeper: 2, fern: 3 }, seed: 11 }),
    thicket(stage, { heightAt: dmzHeight, focus: FOCUS, reach: 26, gap: 1.1, densityAt: (x, z) => Math.max(strip(x, z), 0.3 * low(x, z)), mix: { weed: 5, nettle: 2, creeper: 1.4, bramble: 1.2, fern: 0.8 }, seed: 12 }),
    thicket(stage, { heightAt: dmzHeight, focus: FOCUS, reach: 30, gap: 0.37, densityAt: (x, z) => 1.6 * growth(x, z) * smooth(noise2(x * 0.45, z * 0.45, 47) * 0.6 + noise2(x * 1.6, z * 1.6, 48) * 0.4, 0.28, 0.5), mix: { tuft: 5, straw: 5, nettle: 0.2 }, seed: 15 }),
    thicket(stage, { heightAt: dmzHeight, focus: FOCUS, reach: 50, gap: 3.4, densityAt: (x, z) => 0.7 * low(x, z), mix: { rock: 3, log: 1, stump: 1, branches: 3 }, seed: 13 }),
    thicket(stage, { heightAt: dmzHeight, focus: [[0, 17], [-24, 17]], reach: 34, gap: 0.6, densityAt: (_x, z) => (Math.min(Math.abs(z - 16.3), Math.abs(z - 9.6)) < 0.5 && random() < 0.4 ? 1 : 0), mix: { creeper: 3, weed: 4, bramble: 2, fern: 1 }, size: 0.8, seed: 14 }),
  ]);
  meadow(stage, { heightAt: dmzHeight, focus: [[-4, 23], [-28, 24]], reach: 34, clumps: 90000, tall: 0.42, densityAt: (x, z) => (z > 9 ? Math.min(1, 1.9 * growth(x, z)) : 0), dry: 0.6, seed: 6 });
  meadow(stage, { heightAt: dmzHeight, focus: [[0, -4], [4, -50], [8, -86]], reach: 46, clumps: 60000, tall: 0.65, densityAt: (x, z) => growth(x, z) * (1 - smooth(z, 6, 9)), dry: 0.35, seed: 5 });
}

function air(stage: Stage) {
  for (const flock of [
    createDistantBirdFlock({ count: 9, seed: 14, origin: [-38, 24, -76], speed: [1.5, 0.05, 0.4], yaw: 1.3, color: "#2f3338" }),
    createDistantBirdFlock({ count: 6, seed: 31, origin: [22, 30, -112], speed: [-1.1, 0.02, 0.5], yaw: -1.1, color: "#34383d" }),
  ]) {
    stage.add(flock.group);
    stage.tick((t) => flock.update(t));
  }
}

export async function dmz(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  registerDmzPrints();
  const stage = new Stage();
  build(stage);
  fences(stage);
  await wilderness(stage, renderer, opts);
  air(stage);
  return stage.finish(renderer, DMZ_SPEC, opts);
}

const on = (x: number, z: number): [number, number, number] => [x, dmzHeight(x, z), z];
const patrol = (role: Extra["role"], seed: number, x: number, z: number, lag: number, turn: number, act: "talk" | "stand"): Extra => ({
  role,
  seed,
  cues: [
    { t: 0, at: on(x, z), yaw: Math.PI / 2, act: "walk" },
    { t: 8.4, at: on(x + 7.64, z), yaw: Math.PI / 2, act: "walk" },
    { t: 9, at: on(x + 8.1, z), yaw: Math.PI / 2, act: "stand" },
    { t: 12, at: on(x + 8.1, z), yaw: turn, act },
  ].map((cue) => ({ ...cue, t: cue.t && cue.t + lag })) as NonNullable<Extra["cues"]>,
});

const northTrack = (x: number) => northAt(x) - 5.5;
export const DMZ_EXTRAS: readonly Extra[] = [
  patrol("rokFieldSoldier", 3, -4.2, 21.1, 0, 0.3, "talk"),
  patrol("rokFieldSoldierTwo", 4, -5.9, 21.9, 0, 0.1, "stand"),
  { role: "rokFieldSoldierThree", at: [-33.4, dmzHeight(-34, 27) + 2.8, 24.9], yaw: Math.PI, act: "stand", seed: 9 },
  { role: "kpaSoldier", at: on(11, northTrack(11)), yaw: 0.18, act: "stand", seed: 5 },
  { role: "kpaGuardPost", at: on(12.6, northTrack(12.6)), yaw: -0.22, act: "stand", seed: 6 },
  patrol("kpaSoldierTwo", 7, -30, northTrack(-26), 0, 0.2, "stand"),
  patrol("kpaSoldierThree", 8, -31.6, northTrack(-26) - 0.7, 0, 0.1, "stand"),
];
