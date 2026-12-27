import { fbm, mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { land, lightOf } from "../land";
import { ATMOSPHERE } from "../lighting";
import type { Extra } from "../people";
import { bays, fence, type Path, stations } from "../things/fence";
import { bunker, drum, flagpole, kpaPost, lightPole, stakeSign, utilityPole, wire, woodenTower } from "../things/posts";
import { cameraPole, cornGeometry, cropsAt, fenceAt, HOMES, north, northFenceAt, northHouse, northRoadAt, registerTumenPrints, riverAt, roadAt, shoreAt, TUMEN, tumenHeight, woodpile } from "../things/tumen";
import { river } from "../water";
import { meadow, type Mix, thicket, woods } from "../woods";

const smooth = THREE.MathUtils.smoothstep;

export const TUMEN_SPEC: AreaSpec = {
  name: "tumen",
  room: { min: [-200, -10, -190], max: [200, 60, 90] },
  eye: [0, 1.7, 26],
  near: 0.1,
  far: 9000,
  exposure: ATMOSPHERE.tumen.exposure,
  live: { centre: [0, 0, -35], radius: 135 },
  probes: { min: [-50, -4, -112], max: [50, 14, 40], spacing: [6, 3, 6] },
  outside: ATMOSPHERE.tumen.outside,
};

const FOCUS = [[0, 28], [-16, 20], [-2, 8], [8, -40], [0, -62], [-12, -96]] as const;

const line = (z: (x: number) => number, from: number, to: number, step = 8): Path => {
  const out: [number, number][] = [];
  for (let x = from; from < to ? x <= to : x >= to; x += from < to ? step : -step) out.push([x, z(x)]);
  return out;
};

const inlandAt = (x: number, z: number) => shoreAt(x, z) - 18;
const onRoad = (x: number, z: number) => Math.max(1 - smooth(Math.abs(z - roadAt(x)), 3.2, 5), north(x, z) ? 1 - smooth(Math.abs(z - northRoadAt(x)), 1.4, 2.6) : 0);
const home = (x: number, z: number, reach: number) => HOMES.some((h) => Math.abs(h.x - x) < reach && Math.abs(h.z - z) < reach * 0.8);

const slopesAt = (x: number, z: number) => fbm(x * 0.006 + 2, z * 0.006, 3, 78) + 0.16 * smooth(tumenHeight(x, z), 40, 170);

function treesAt(x: number, z: number) {
  const shore = shoreAt(x, z);
  if (shore < 3) return 0;
  const clump = fbm(x * 0.024, z * 0.024, 3, 71);
  if (!north(x, z)) {
    const forest = smooth(z, 58, 66) * (0.7 + 0.3 * smooth(clump, 0.35, 0.5));
    const bank = z < fenceAt(x) - 2 ? 0.3 * smooth(clump, 0.5, 0.62) : 0;
    return Math.max(forest, bank);
  }
  const inland = inlandAt(x, z);
  const fringe = inland < 1 ? 0.42 * smooth(clump, 0.46, 0.58) : 0;
  const crops = cropsAt(x, z)[0];
  const village = inland > 3 && inland < 140 && !home(x, z, 6.5) ? 0.09 : 0;
  const slopes = smooth(inland, 120, 200) * smooth(slopesAt(x, z), 0.42, 0.54);
  const brush = 0.42 * smooth(inland, 100, 170) * smooth(noise2(x * 0.021, z * 0.021, 79), 0.3, 0.6);
  return Math.max(fringe, village, slopes * 0.95, brush) * (1 - onRoad(x, z)) * (1 - crops);
}

const brushAt = (x: number, z: number) => (north(x, z) ? 0.9 * smooth(inlandAt(x, z), 90, 160) * smooth(fbm(x * 0.012 + 3, z * 0.012, 4, 81), 0.32, 0.46) * (1 - cropsAt(x, z)[0]) : 0);

function mixAt(x: number, z: number): Mix {
  if (north(x, z)) {
    const inland = inlandAt(x, z);
    if (inland < 1) return { thicket: 4, scrub: 3, alder: 1 };
    if (inland < 140) return { locust: 3, ash: 2, alder: 2, scrub: 1 };
    const larch = smooth(noise2(x / 170, z / 170, 41), 0.4, 0.6);
    const wooded = smooth(slopesAt(x, z), 0.4, 0.55);
    return { fir: 2.2 * larch * wooded, firYoung: 2.6 * larch * wooded, firThin: 2 * larch * wooded, ash: 1.6 * wooded * (1 - larch), locust: 1.2 * wooded, oak: 2.4 * wooded, scrub: 4 - 3 * wooded, thicket: 3 - 1.6 * wooded, alder: 0.6 };
  }
  if (z < 40) return { thicket: 3, scrub: 3, alder: 1.2, locust: 0.6 };
  const pines = smooth(noise2(x / 95, z / 95, 37), 0.5, 0.68);
  return { ash: 3 * (1 - pines), locust: 3 * (1 - pines), oak: 2.4, alder: 1.6, thicket: 1.2, zelkova: 0.3, pine: 2.5 * pines, firYoung: 2 * pines, pineTall: 1.6 * pines };
}

function soilAt(x: number, z: number) {
  const shore = shoreAt(x, z);
  const patch = fbm(x * 0.08, z * 0.08, 3, 19);
  const trees = treesAt(x, z);
  const beach = 1 - smooth(shore, 3.5, 8 + 3 * patch);
  const southRoad = 1 - smooth(Math.abs(z - roadAt(x)), 3, 4.6);
  const track = north(x, z) ? 1 - smooth(Math.abs(z - northRoadAt(x)), 1.3, 2.7) : 0;
  const crops = cropsAt(x, z)[0];
  const yards = home(x, z, 7) ? 1 : 0;
  const land = (1 - beach) * (1 - southRoad) * (1 - track);
  const scar = north(x, z) ? smooth(inlandAt(x, z), 90, 150) * smooth(noise2(x / 47 + 8, z / 80, 90), 0.66, 0.8) * (1 - trees) : 0;
  return {
    pebbles: beach * (0.6 + 1.6 * smooth(patch, 0.42, 0.58)),
    mud: beach * 0.7 * smooth(patch, 0.6, 0.42) + track * 0.6 + crops * 0.5,
    gravel: southRoad * 0.8 + track * 0.4,
    dirt: scar * 1.5 + southRoad * 0.6 + track * 1.4 + yards * 1.4 + crops * 1.2 + land * (north(x, z) ? 0.15 : 0.05),
    leafy: land * (1 - yards * 0.7) * (0.6 + 1.2 * smooth(patch, 0.4, 0.6)) * (1 - 0.6 * trees),
    withered: land * (1 - yards * 0.7) * (0.3 + 1.2 * smooth(patch, 0.55, 0.38)) * (1 - 0.6 * trees),
    forest: trees * land * 1.2,
    leaves: trees * land * 0.8,
  };
}

function southBank(stage: Stage) {
  const k = stage.kit;
  const on = (x: number, z: number, ry: number, draw: () => void, sink = 0) => k.stand(x, tumenHeight(x, z) - sink, z, ry, draw);
  fence(stage, "Chinese fence", "china", line(fenceAt, TUMEN.half, -TUMEN.half), tumenHeight, 6);
  const slabs = bays(line(roadAt, -TUMEN.half * 1.6, TUMEN.half * 1.6, 5), 5, () => 0);
  for (let v = 0; v < 4; v++)
    stage.repeat(`Road slab ${v + 1}`, (s) => {
      for (const side of [-1, 1]) s.box(["block#9c9484", "block#a29a89", "slab#958d7e", "block#979080"][v]!, 4.985, 0.34, 2.595, 2.5, -0.335 - 0.004 * v, side * 1.303, { bevel: 0.008 });
    }, slabs.filter((_, i) => (i * 7 + (i >> 2)) % 4 === v));

  const poles = stations(line((x) => roadAt(x) + 5.2, -200, 200, 40), 40, tumenHeight);
  for (const [i, p] of poles.entries()) on(p.x, p.z, p.ry + Math.PI / 2, () => utilityPole(k, 8.8, i + 3));
  for (let i = 0; i + 1 < poles.length; i++)
    for (const [s, y] of [[-0.84, 8.6], [0.84, 8.6], [0.66, 7.95]] as const) wire(k, [poles[i]!.x, poles[i]!.y + y, poles[i]!.z + s], [poles[i + 1]!.x, poles[i + 1]!.y + y, poles[i + 1]!.z + s], 0.9);
  for (const x of [-94, -38, 23, 78, 132]) on(x, fenceAt(x) + 1.3, Math.PI, () => cameraPole(k));
  for (const x of [-66, 5, 51, 105]) on(x, fenceAt(x) + 1.5, Math.PI, () => lightPole(k, 6.4, { heads: 1, mat: "paint#b9bab3" }));
  on(9.5, 25.3, 0.12, () => stakeSign(k, "print_drawn_tumen_warning", 1.2, 1.6, { top: 2.3, posts: 2, back: "paint#9b9c96" }));
  on(-29, 25.6, 0.5, () => stakeSign(k, "print_drawn_tumen_road", 2.4, 1.5, { top: 3, posts: 2, back: "paint#8f908a", seed: 3 }));
  for (const [i, x] of [-58, -12, 34, 88].entries()) k.at(x, tumenHeight(x, fenceAt(x)) + 1.9, fenceAt(x) + 0.09, 0.02, () => k.print(i % 2 ? "print_china_warning" : "print_drawn_tumen_warning", i % 2 ? 1 : 0.6, i % 2 ? 0.5 : 0.8, 0, 0, 0));
  corn(stage);
}

function corn(stage: Stage) {
  const random = mulberry32(8);
  const lists: [number, number, number, number][][] = [[], [], [], []];
  for (let z = 38.6; z < 57; z += 0.72)
    for (let x = -62; x < 62; x += 0.33) {
      if (random() > cropsAt(x, z)[0] * 0.94 || (z > 46 && random() < 0.5)) continue;
      const [px, pz] = [x + (random() - 0.5) * 0.14, z + (random() - 0.5) * 0.12];
      lists[Math.floor(random() * 4)]!.push([px, tumenHeight(px, pz) - 0.05, pz, random() * 6.3]);
    }
  const poor: [number, number, number, number][][] = [[], [], []];
  for (let i = 0; i < 90000; i++) {
    const [x, z] = [(random() - 0.5) * 150, -44 - random() * 62];
    const [grown, turn] = cropsAt(x, z);
    const row = (x * Math.cos(turn) + z * Math.sin(turn)) / 0.8;
    if (grown < 0.6 || Math.abs(row - Math.floor(row) - 0.25) > 0.09) continue;
    poor[i % 3]!.push([x, tumenHeight(x, z) - 0.05, z, random() * 6.3]);
  }
  for (const [v, list] of poor.entries()) stage.repeat(`Northern corn ${v + 1}`, (k) => k.geo(["leaf#7d8436", "leaf#8f8a45", "leaf#6d7a30"][v]!, cornGeometry([1.35, 1.1, 1.55][v]!, v + 9)), list);
  for (const [v, list] of lists.entries()) stage.repeat(`Corn ${v + 1}`, (k) => k.geo(["leaf#5f7a28", "leaf#6d8432", "leaf#567026", "leaf#80803c"][v]!, cornGeometry([2.2, 2.45, 1.95, 2.3][v]!, v + 3)), list);
}

function northBank(stage: Stage) {
  const k = stage.kit;
  const on = (x: number, z: number, ry: number, draw: () => void, sink = 0) => k.stand(x, tumenHeight(x, z) - sink, z, ry, draw);
  fence(stage, "Northern fence", "kpa", line(northFenceAt, -TUMEN.half, 2.5), tumenHeight, 7);
  fence(stage, "Northern fence east", "kpa", line(northFenceAt, 7, TUMEN.half), tumenHeight, 8);
  for (const x of [-52, 38, 104, -138]) on(x, northFenceAt(x) - 3.2, 0.1 * Math.sin(x), () => (x === 38 || x === -138 ? woodenTower(k, 6.2, Math.abs(x)) : bunker(k, { seed: Math.abs(x), wall: "aged#b9b19c" })), 0.25);
  on(-22, northFenceAt(-22) - 14.5, 0.05, () => k.heroRoom("KPA post", () => kpaPost(k, { floors: 1, seed: 12 })));
  const poles = stations(line((x) => northRoadAt(x) - 4, -200, 200, 34), 34, tumenHeight);
  for (const [i, p] of poles.entries()) on(p.x, p.z, p.ry + Math.PI / 2, () => utilityPole(k, 7.6, i + 21));
  for (let i = 0; i + 1 < poles.length; i++) for (const s of [-0.84, 0.84]) wire(k, [poles[i]!.x, poles[i]!.y + 7.4, poles[i]!.z + s], [poles[i + 1]!.x, poles[i + 1]!.y + 7.4, poles[i + 1]!.z + s], 0.9);
  for (let v = 0; v < 5; v++) stage.repeat(`Village house ${v + 1}`, (h) => northHouse(h, v), HOMES.filter((h) => h.kind === v).map((h) => [h.x, tumenHeight(h.x, h.z) + 0.12, h.z, h.ry]));
  on(26, northRoadAt(26) - 7, -0.05, () => {
    k.box("paint#8f1d18", 9.2, 1.6, 0.12, 0, 1.9, 0, { bevel: 0.01 });
    k.print("print_drawn_tumen_slogan", 9, 1.5, 0, 2.7, 0.07);
    for (const x of [-4, -1.4, 1.4, 4]) k.box("concrete#8d8779", 0.2, 3.9, 0.2, x, -0.4, -0.18, { bevel: 0.015 });
  });
  on(-8, northRoadAt(-8) - 12, 0, () => flagpole(k, 11, "print_kpa_flag"));
  for (const [x, dz, r, lying] of [[12, -3.4, 0.3, false], [13, -3.7, 1.4, false], [14.4, -3.2, 0.9, true]] as const) on(x, northRoadAt(x) + dz, 0, () => drum(k, 0, 0, 0, r, "rust#7a5c48", lying), 0.03);
  on(18, northRoadAt(18) - 3.6, 0.1, () => woodpile(k, 0, 0, 3, 6));
}

async function wilderness(stage: Stage, renderer: THREE.WebGLRenderer, opts: BuildOptions) {
  const outside = lightOf(ATMOSPHERE.tumen.outside, opts.daylight);
  const live = TUMEN_SPEC.live!;
  const shade = await land(stage, {
    heightAt: tumenHeight,
    soilAt,
    canopyAt: (x, z) => Math.max(treesAt(x, z), brushAt(x, z)),
    cropAt: cropsAt,
    wetAt: (x, z) => 1 - smooth(shoreAt(x, z), 0.3, 2.4),
    extent: [-2700, 2700, -3300, 1700],
    focus: { x: [[-46, 46]], z: [[-66, 34]] },
    fine: 0.42,
    live,
    outside,
    canopy: ["#1f2e16", "#48602c"],
  });
  river(stage, { heightAt: tumenHeight, level: TUMEN.water, extent: [-1500, 1500, -80, 50], focus: { x: [[-60, 60]], z: [[-40, 14]] }, flow: [1.7, 0.1], silt: "#6d6552", murk: 0.45 });
  await woods(stage, renderer, { heightAt: tumenHeight, shade, densityAt: treesAt, mixAt, extent: [-1500, 1500, -1700, 800], focus: FOCUS, near: 38, most: 200, gap: 4.1, reach: 1700, live, outside, tint: [1, 1, 0.95], seed: 23 });
  const open = (x: number, z: number) => smooth(shoreAt(x, z), 3, 8) * (1 - onRoad(x, z)) * (1 - cropsAt(x, z)[0]) * (home(x, z, 6) ? 0.15 : 1);
  const wire2 = (x: number, z: number) => (Math.abs(z - fenceAt(x) + 0.5) < 0.8 || Math.abs(z - northFenceAt(x) - 0.5) < 0.9 ? 1 : 0);
  await Promise.all([
    thicket(stage, { heightAt: tumenHeight, focus: FOCUS, reach: 40, gap: 1.3, densityAt: (x, z) => open(x, z) * 0.75 * smooth(noise2(x * 0.11, z * 0.11, 41), 0.42, 0.66), mix: { bush: 4, bramble: 4, creeper: 3, fern: 1, nettle: 2 }, seed: 31 }),
    thicket(stage, { heightAt: tumenHeight, focus: [[0, 23], [-28, 23], [28, 23], [6, -57]], reach: 30, gap: 0.55, densityAt: (x, z) => wire2(x, z) * 0.6, mix: { creeper: 4, weed: 3, bramble: 3, nettle: 2, tuft: 3 }, size: 0.95, seed: 32 }),
    thicket(stage, { heightAt: tumenHeight, focus: FOCUS, reach: 30, gap: 0.42, densityAt: (x, z) => 1.5 * open(x, z) * smooth(noise2(x * 0.4, z * 0.4, 47) * 0.6 + noise2(x * 1.6, z * 1.6, 48) * 0.4, 0.3, 0.52), mix: { tuft: 6, straw: 4, weed: 1, nettle: 0.6 }, seed: 33 }),
    thicket(stage, { heightAt: tumenHeight, focus: FOCUS, reach: 46, gap: 1.7, densityAt: (x, z) => (shoreAt(x, z) < 6 && shoreAt(x, z) > -14 && tumenHeight(x, z) > TUMEN.water - 0.5 ? 0.6 * smooth(noise2(x * 0.2, z * 0.2, 9), 0.4, 0.62) : 0.03), mix: { rock: 8, log: 0.6, branches: 2 }, size: 0.75, seed: 34 }),
  ]);
  const lush = (x: number, z: number) => open(x, z) * (1 - 0.6 * treesAt(x, z));
  meadow(stage, { heightAt: tumenHeight, focus: [[-6, 25], [20, 24], [-24, 34]], reach: 44, clumps: 60000, tall: 0.55, densityAt: lush, dry: 0.25, seed: 8 });
  meadow(stage, { heightAt: tumenHeight, focus: [[4, -46], [-6, -62]], reach: 62, clumps: 52000, tall: 0.6, densityAt: lush, dry: 0.45, seed: 9 });
}

export async function tumen(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  registerTumenPrints();
  const stage = new Stage();
  southBank(stage);
  northBank(stage);
  await wilderness(stage, renderer, opts);
  return stage.finish(renderer, TUMEN_SPEC, opts);
}

const at = (x: number, z: number): [number, number, number] => [x, tumenHeight(x, z), z];
const pace = (role: Extra["role"], seed: number, x: number, z: (x: number) => number, y?: number): Extra => ({
  role,
  seed,
  cues: [
    { t: 0, at: y === undefined ? at(x, z(x)) : [x, y, z(x)], yaw: Math.PI / 2, act: "walk" },
    { t: 9, at: y === undefined ? at(x + 8.2, z(x + 8.2)) : [x + 8.2, y, z(x + 8.2)], yaw: Math.PI / 2, act: "walk" },
    { t: 9.86, at: y === undefined ? at(x + 8.6, z(x + 8.6)) : [x + 8.6, y, z(x + 8.6)], yaw: Math.PI / 2, act: "stand" },
  ],
});
const sandbar = (x: number) => riverAt(x) - 19.5;

export const TUMEN_EXTRAS: readonly Extra[] = [
  pace("plaSoldier", 1, 2.4, (x) => roadAt(x) - 1.3, 0.002),
  pace("plaSoldierTwo", 2, 0.9, (x) => roadAt(x) - 0.5, 0.002),
  pace("kpaSoldier", 3, -14, (x) => northRoadAt(x) + 0.3),
  pace("kpaSoldierThree", 4, -15.6, (x) => northRoadAt(x) - 0.4),
  { role: "kpaGuardPost", at: at(-19.5, northFenceAt(-22) - 11), yaw: 0.2, act: "stand" },
  { role: "defector", at: at(5.4, sandbar(5.4) - 5), yaw: 0.2, act: "kneel" },
  { role: "defectorWoman", at: at(6.7, sandbar(6.7) - 5.6), yaw: -0.1, act: "kneel" },
  { role: "northVillager", at: at(-6, northRoadAt(-6) - 6), yaw: 0.6, act: "stand" },
  { role: "northVillagerWoman", at: at(-4.8, northRoadAt(-4.8) - 6.5), yaw: -0.6, act: "talk" },
  { role: "chineseFarmer", at: at(-13.4, 36.8), yaw: 2.6, act: "stand" },
];
