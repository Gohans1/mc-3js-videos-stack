import { fbm, mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { land, lightOf } from "../land";
import { ATMOSPHERE } from "../lighting";
import { car, type CarKind } from "../models";
import type { Extra } from "../people";
import { block, cone } from "../things/checkpoint";
import { fence, type Path } from "../things/fence";
import { parkLamp } from "../things/garden";
import { bunker, flagpole, kpaPost, lightPole, utilityPole, wire } from "../things/posts";
import { cameraPole } from "../things/tumen";
import { approachBay, balustrade, barge, borderBoard, bridgeHead, bridgePier, brokenSpan, chimney, floatingRestaurant, freighter, friendshipPanel, friendshipTower, highrise, lorry, millShed, north, northBankAt, registerYaluPrints, riverPost, shoreAt, shoreCrane, sinuijuDisc, souvenirs, tornEnd, tornSpan, tourBoat, type TowerBlock, trussFlag, viewer, YALU, yaluHeight } from "../things/yalu";
import { river } from "../water";
import { meadow, type Mix, thicket, woods } from "../woods";

const smooth = THREE.MathUtils.smoothstep;

export const YALU_SPEC: AreaSpec = {
  name: "yalu",
  room: { min: [-300, -8, -1000], max: [300, 115, 150] },
  eye: [0, 1.7, 8],
  near: 0.1,
  far: 9000,
  exposure: ATMOSPHERE.yalu.exposure,
  live: { centre: [0, 0, -20], radius: 105 },
  probes: { min: [-60, -3, -30], max: [60, 9, 34], spacing: [6, 3, 6] },
  outside: ATMOSPHERE.yalu.outside,
};

const FOCUS = [[0, 12], [-60, 14], [60, 14], [-20, -915], [40, -915]] as const;
const [KERB, ROAD, FAR_KERB] = [18.4, 19, 33];
const [LEFT, RIGHT] = [-320, 320];
const underBridge = (x: number) => Math.abs(x - YALU.friendship) < 8 || Math.abs(x - YALU.broken) < 9;
const inCity = (x: number, z: number) => z > 18 && z < 520 && Math.abs(x) < 620;
const inSinuiju = (x: number, z: number) => north(z) && shoreAt(x, z) > 60 && shoreAt(x, z) < 1100;

function treesAt(x: number, z: number) {
  if (underBridge(x) && z > -940) return 0;
  const clump = fbm(x * 0.024 + 4, z * 0.024, 3, 371);
  if (!north(z)) {
    if (z < 14) return 0;
    if (z < 17.6) return 0.95;
    if (z < 35.5) return 0;
    if (z < 40) return 0.6;
    return inCity(x, z) ? 0.14 * smooth(clump, 0.42, 0.6) : 0.9 * smooth(clump, 0.3, 0.5);
  }
  const shore = shoreAt(x, z);
  if (shore < 14 || (shore > 21 && shore < 30)) return 0;
  if (shore < 70) return 0.85 * smooth(clump, 0.46, 0.58);
  return inSinuiju(x, z) ? 0.3 * smooth(clump, 0.42, 0.6) : 0.8 * smooth(shore, 1500, 3000) * smooth(clump, 0.35, 0.5) + 0.1;
}

function mixAt(x: number, z: number): Mix {
  if (!north(z)) return z < 40 ? { zelkova: 3, locust: 2, pineBroad: 0.7 } : { zelkova: 2, locust: 2, ash: 2, pine: 0.6 };
  return shoreAt(x, z) < 26 ? { thicket: 3, scrub: 2, alder: 2 } : { ash: 4, locust: 3, zelkova: 2, oak: 1, thicket: 0.6 };
}

function soilAt(x: number, z: number) {
  const patch = fbm(x * 0.08, z * 0.08, 3, 319);
  const trees = treesAt(x, z);
  if (!north(z)) {
    const town = inCity(x, z) ? 1 : 0;
    return { gravel: town * 1.1, dirt: town * (0.7 + 0.8 * smooth(patch, 0.4, 0.6)), leafy: (1 - town * 0.8) * 0.9 + (z < 18 ? 1.5 : 0), leaves: trees * 0.6, forest: trees * 0.6 };
  }
  const shore = shoreAt(x, z);
  const beach = 1 - smooth(shore, 4, 9 + 4 * patch);
  const path = smooth(shore, 21.5, 23) * (1 - smooth(shore, 27.5, 29));
  const open = (1 - beach) * (1 - path);
  return {
    pebbles: beach * 0.8 * smooth(patch, 0.42, 0.58),
    mud: beach * (0.5 + smooth(patch, 0.6, 0.42)),
    dirt: path * 1.6 + open * (inSinuiju(x, z) ? 0.7 : 0.15),
    gravel: path * 0.4 + open * (inSinuiju(x, z) ? 0.3 : 0),
    leafy: open * (0.6 + 1.2 * smooth(patch, 0.42, 0.6)),
    withered: open * (0.3 + 1.1 * smooth(patch, 0.55, 0.38)),
    forest: trees * open * 1.2,
    leaves: trees * open * 0.8,
  };
}

function promenade(stage: Stage) {
  const k = stage.kit;
  const random = mulberry32(53);
  const wall = Array.from({ length: Math.round((RIGHT - LEFT) / 2.7) }, (_, i): [number, number, number, number] => [LEFT + i * 2.7, 0, 0.55, 0]);
  stage.repeat("River balustrade", balustrade, wall);
  const slabs: [number, number, number, number][][] = [[], [], [], []];
  for (let x = -96; x < 96; x += 1.2) for (let z = 1.05; z < 13.4; z += 0.8) slabs[Math.abs(z - 7.4) < 0.5 ? 3 : Math.floor(random() * 3)]!.push([x + 0.6, (random() - 0.5) * 0.008, z + 0.4, random() < 0.5 ? 0 : Math.PI]);
  for (const [v, list] of slabs.entries()) stage.repeat(`Promenade slab ${v + 1}`, (b) => b.box(["block#b9b0a0", "block#aea594", "block#c2b9a8", "block#8f7f72"][v]!, 1.185, 0.1, 0.785, 0, -0.1, 0, { bevel: 0.006 }), list);
  for (const [a, b] of [[LEFT, -96], [96, RIGHT]] as const) k.floor("block#b3aa99", a, 0.7, b, 13.6, -0.004);
  for (const [z, w] of [[13.75, 0.3], [KERB + 0.15, 0.34], [FAR_KERB + 0.15, 0.34]] as const) for (let x = LEFT; x < RIGHT; x += 4) k.box("block#bdb4a2", 3.98, 0.3, w, x + 2, z === 13.75 ? -0.14 : -0.17, z, { bevel: 0.02 });
  for (const s of [-1, 1]) for (let x = 6; x < 100; x += 12) k.floor("block#a89f8e", s * x - 1.4, 13.9, s * x + 1.4, KERB, 0.012);

  k.floor("asphalt#5b5b5a", LEFT - 200, ROAD, RIGHT + 200, FAR_KERB, -0.05);
  for (let x = LEFT; x < RIGHT; x += 9) for (const z of [22.5, 29.5]) k.box("paint#cfccc0", 4, 0.003, 0.13, x, -0.048, z, { bevel: 0 });
  for (const z of [25.85, 26.15]) k.box("paint#c9a03a", RIGHT - LEFT, 0.003, 0.12, 0, -0.048, z, { bevel: 0 });
  for (let z = ROAD + 0.6; z < FAR_KERB - 0.3; z += 0.95) k.box("paint#d4d1c5", 4, 0.004, 0.46, 8, -0.047, z, { bevel: 0 });
  k.floor("block#aaa190", LEFT, FAR_KERB + 0.3, RIGHT, 45, 0.004);
  for (const [i, [x, z, w, ry]] of ([[-22, 24, 11, 0.3], [-6, 28, 10, 2.1], [16, 23, 10.5, 4], [44, 28, 11, 1.2]] as const).entries()) k.stain("stain_crack#1c1916", w, w, x, z, -0.044 + i * 0.0005, ry);
  for (const [i, [x, z]] of ([[-30, 22], [-12, 30], [4, 23.6], [25, 29.4], [50, 22.6]] as const).entries()) k.stain("stain_tyre#25221e", 2.6, 11, x, z, -0.041 + i * 0.0005, Math.PI / 2);
  for (const [i, [x, z, w]] of ([[-9, 4, 3], [5, 9.5, 4], [17, 3.6, 3.4], [-24, 7, 5], [30, 10, 4.5]] as const).entries()) k.stain("stain_grime#2a251f", w, w, x, z, 0.008 + i * 0.0005, i);

  stage.repeat("Promenade lamp", parkLamp, Array.from({ length: 17 }, (_, i): [number, number, number, number] => [-96 + i * 12, 0, 12.4, 0]).filter(([x]) => !underBridge(x)));
  for (let x = -114; x <= 114; x += 38) k.at(x, 0, KERB - 0.6, Math.PI / 2, () => lightPole(k, 10, { heads: 2, mat: "paint#a8aaa2" }));
  k.at(-4.05, 0, 0.35, Math.PI, () => borderBoard(k));
  k.at(-4.05, 0, 1.2, 0, () => borderBoard(k));
  for (const [x, ry] of [[3.4, 0.1], [6.2, -0.2], [-13, 0.15], [19, 0]] as const) k.at(x, 0.14, 1.5, ry, () => (k.cyl("block#b3a994", 0.5, 0.14, 0, -0.14, 0, { sides: 24, bevel: 0.02 }), viewer(k)));
  for (const [x, z, ry] of [[-9.5, 11.6, Math.PI], [12.6, 11.4, Math.PI + 0.1], [15.6, 11.7, Math.PI]] as const) k.at(x, 0, z, ry, () => souvenirs(k));
  for (const x of [-18, 1.4, 21]) k.at(x, 0, 12, Math.PI, () => {
    for (let i = 0; i < 5; i++) k.box("timber#7d6046", 1.9, 0.05, 0.085, 0, 0.42, -0.2 + i * 0.1, { bevel: 0.01 });
    for (let i = 0; i < 3; i++) k.box("timber#7d6046", 1.9, 0.09, 0.04, 0, 0.58 + i * 0.13, -0.27 - i * 0.03, { bevel: 0.01 });
    for (const s of [-1, 1]) k.pipe("steel#3c4243", [[s * 0.75, 0, 0.22], [s * 0.75, 0.42, 0.2], [s * 0.75, 0.4, -0.25], [s * 0.75, 0.95, -0.36]], 0.025, { sides: 8 });
  });
  k.at(14.5, 0, 3.2, 0, () => cameraPole(k));
  k.at(-20, 0, 3.4, 0, () => flagpole(k, 13, "print_china_flag", 3, 0.667));
}

const LORRIES = [["enamel#8f3029", "enamel#96362e"], ["enamel#2f5683", "enamel#c9c8be"], ["enamel#b9b6aa", "enamel#34587f"], ["enamel#40694f", "enamel#4a7f5c"]] as const;

function crossing(stage: Stage) {
  const k = stage.kit;
  const { friendship, broken, first, span, spans } = YALU;
  const panels = (span * spans) / 120;
  const middle = (i: number) => first - (i + 0.5) * span;
  stage.repeat("Friendship Bridge panel", friendshipPanel, Array.from({ length: 120 }, (_, i) => [friendship, 0, first - (i + 0.5) * panels, 0]));
  stage.repeat("Friendship Bridge tower", friendshipTower, [1, 2, 4, 5].map((i) => [friendship, 0, first - i * span, 0]));
  const tall = new Set([1, 2, 4, 5]);
  stage.repeat("Friendship Bridge tower pier", (b) => bridgePier(b, { long: 8.2, thick: 3.9 }), [...tall].map((i) => [friendship, 0, first - i * span, 0]));
  stage.repeat("Friendship Bridge pier", (b) => bridgePier(b), Array.from({ length: spans + 1 }, (_, i) => i).filter((i) => !tall.has(i)).map((i) => [friendship, 0, first - i * span, 0]));
  stage.repeat("Friendship Bridge approach", approachBay, [...Array.from({ length: 13 }, (_, i): [number, number, number, number] => [friendship, 0, first + 6.5 + i * 13, 0]), ...Array.from({ length: 9 }, (_, i): [number, number, number, number] => [friendship, 0, first - span * spans - 6.5 - i * 13, Math.PI])]);

  stage.repeat("Broken Bridge span", brokenSpan, [0, 1, 2].map((i) => [broken, 0, middle(i), 0]));
  k.at(broken, 0, middle(3), 0, () => tornSpan(k));
  stage.repeat("Broken Bridge pier", (b) => bridgePier(b, { long: 7.6, thick: 3.3, stone: "block#9d927c" }), [0, 1, 2, 3].map((i) => [broken, 0, first - i * span, 0]));
  stage.repeat("Bombed pier", (b) => bridgePier(b, { long: 7.4, thick: 3.1, height: 5.6, stone: "block#8c826e" }), [4, 5, 6, 7, 8, 9, 10, 11].map((i) => [broken, 0, first - i * span, 0]));
  stage.repeat("Broken Bridge flag", trussFlag, Array.from({ length: 36 }, (_, i) => [broken - 5.4, YALU.deck, first - 3.9 - i * 7.86, 0.08 * Math.sin(i * 5)]));
  k.at(broken, 0, first - 1, 0, () => bridgeHead(k));

  const queue: [number, number, number, number][][] = [[], [], [], []];
  for (let i = 0; i < 24; i++) queue[(i * 5 + (i >> 2)) % 4]!.push([friendship - 2.35, YALU.deck + 0.08, 4 - i * (15.5 + 2.5 * Math.sin(i * 7)) - (i > 9 ? 40 : 0), 0]);
  for (const [v, [box, cab]] of LORRIES.entries()) stage.repeat(`Queued lorry ${v + 1}`, (b) => lorry(b, box, cab), queue[v]!);
}

const TOWERS: readonly TowerBlock[] = [
  { w: 27, d: 15, floors: 26, wall: "render#cfc9ba", accent: "render#a8775c", crown: "curve", seed: 11 },
  { w: 23, d: 15, floors: 30, wall: "render#d9d6cb", accent: "render#b9b3a4", crown: "flat", seed: 12 },
  { w: 31, d: 14, floors: 18, wall: "render#cbab92", accent: "render#d8d1c0", crown: "house", seed: 13 },
  { w: 25, d: 16, floors: 22, wall: "render#c2c6c3", accent: "render#8696a0", crown: "flat", seed: 14 },
];
const DANDONG: readonly (readonly [number, number, number, number])[] = [
  [-205, 78, 0, 0], [-168, 82, 0, 0], [-131, 80, 0, 0], [-250, 96, 0, 0], [-292, 90, 0, 0],
  [112, 84, 0, 1], [152, 92, 0, 1], [196, 86, 0, 1], [240, 96, 0, 0], [282, 92, 0, 0], [324, 100, 0, 0],
  [-96, 128, 0, 1], [-8, 150, 0, 3], [30, 146, 0, 3], [74, 138, 0, 1], [-60, 190, 0, 2], [-20, 214, 0, 2], [34, 206, 0, 2], [96, 196, 0, 2],
  [-150, 170, 0, 3], [-206, 160, 0, 3], [160, 176, 0, 3], [222, 180, 0, 2], [-300, 190, 0, 2], [310, 190, 0, 3], [-390, 130, 0, 1], [-440, 170, 0, 0], [420, 120, 0, 0], [470, 150, 0, 0], [-350, 100, 0, 1], [370, 96, 0, 1],
];

function dandong(stage: Stage) {
  const k = stage.kit;
  for (const [v, tower] of TOWERS.entries()) stage.repeat(`Dandong tower ${v + 1}`, (b) => highrise(b, tower), DANDONG.filter((q) => q[3] === v).map(([x, z, ry]) => [x, -0.1, z, Math.PI + ry]));
  const glass = { w: 1.9, h: 1.7, sill: 0.8, panes: [2, 1] as const };
  const south = Math.PI;
  for (const [x, z, w, floors, wall, seed] of [[-78, 56, 34, 7, "tiles#cfc6b2", 610], [-9, 56, 36, 6, "render#d6c3a4", 611], [68, 57, 32, 8, "tiles#c3c7c2", 612], [-124, 55, 30, 5, "render#cdb39a", 613]] as const)
    block(k, x, z, south, { w, d: 13, floors, storey: 3.2, bay: 3.2, wall, ground: "tiles#8f877a", trim: "paint#cfd0ca", window: glass, coolers: 0.35, lit: 0.25, seed, doors: [-9.6, 0, 9.6].map((at) => ({ side: "s" as const, x: at, w: 2.2, h: 2.5, glazed: true })), roof: floors < 7 ? "roofTile#8a5a48" : undefined });
  k.at(-14, 5, 49.36, south, () => k.print("print_dandong_city", 6.4, 1.7, 0, 0, 0));
  k.at(-150, 0, -24, 0, () => floatingRestaurant(k));
  k.at(-150, 0.2, -6, 0, () => {
    k.box("concrete#8c8678", 5, 0.4, 13, 0, 0, 0, { bevel: 0.04 });
    for (const s of [-1, 1]) for (const y of [0.9, 1.4]) k.cyl("paint#8f2f22", 0.05, 13, s * 2.4, y, 0, { axis: "z", sides: 8 });
  });
  for (const [x, z] of [[11, 19.6], [5, 32.4], [4.6, 19.6]] as const) stage.repeat(`Crossing cone ${x}`, cone, [[x, -0.04, z, 0.4]]);
}

function sinuiju(stage: Stage) {
  const k = stage.kit;
  const on = (x: number, back: number, ry: number, draw: () => void, sink = 0) => {
    const z = northBankAt(x) - back;
    k.stand(x, yaluHeight(x, z) - sink, z, ry, () => k.farOff(draw));
  };
  on(-150, 46, 0.03, () => millShed(k, 52, 22, 701, "aged#b1aa93", "sheeting#6f8a92"), 0.2);
  on(-92, 60, 0, () => millShed(k, 40, 20, 702, "render#5fa095", "sheeting#8a8f8c"), 0.2);
  on(-222, 58, 0.05, () => millShed(k, 58, 24, 703, "brick#9a6b58", "tin#8c8278"), 0.2);
  on(120, 62, -0.04, () => millShed(k, 46, 20, 704, "aged#aaa38c", "tin#8a7f70"), 0.2);
  for (const [x, back, h, r] of [[-172, 92, 56, 2.6], [-120, 100, 38, 1.9], [-244, 104, 44, 2.1], [150, 110, 40, 2]] as const) on(x, back, 0, () => chimney(k, h, r));
  const small = { w: 1.4, h: 1.4, sill: 0.95, panes: [2, 2] as const };
  for (const [x, back, w, floors, wall, roof, seed] of [
    [6, 74, 42, 3, "render#d2cdbb", "roofTile#8a5e4c", 711], [62, 82, 30, 4, "render#8fb7a6", undefined, 712], [190, 80, 40, 5, "render#c9b08f", undefined, 713], [250, 90, 36, 4, "render#c6c3b4", "roofTile#6d7a80", 714],
    [-24, 128, 46, 6, "render#b9c2b8", undefined, 715], [40, 140, 40, 7, "render#d0b9a2", undefined, 716], [104, 136, 38, 6, "render#a9bfc6", undefined, 717], [-300, 100, 44, 5, "render#cfc7b0", undefined, 718],
  ] as const) on(x, back, 0.02 * Math.sin(seed), () => block(k, 0, 0, 0, { w, d: 11, floors, storey: 3, bay: 3, wall, trim: "paint#c2c4bb", window: small, seed, balconies: floors > 4 ? 0.35 : 0, roof }), 0.2);
  on(330, 190, 0.12, () => sinuijuDisc(k));
  const city: readonly TowerBlock[] = [
    { w: 30, d: 14, floors: 17, wall: "render#a9c2c0", accent: "render#d8d6ca", seed: 31, crown: "flat", ground: "tiles#8c8a80" },
    { w: 25, d: 15, floors: 22, wall: "render#d6b9a6", accent: "render#c9857a", seed: 32, crown: "house", ground: "tiles#8c8a80" },
    { w: 34, d: 13, floors: 12, wall: "render#cfccbe", accent: "render#7fa08f", seed: 33, crown: "flat", ground: "tiles#8c8a80" },
  ];
  const random = mulberry32(88);
  const spots: [number, number, number, number][][] = [[], [], []];
  for (let row = 0; row < 5; row++) for (let i = -9; i <= 9; i++) {
    const [x, back] = [i * 74 + (random() - 0.5) * 40 + 120, 260 + row * 120 + random() * 50];
    if (Math.abs(x - YALU.friendship) < 40 || random() < 0.45) continue;
    const z = northBankAt(x) - back;
    spots[Math.floor(random() ** 1.3 * 3)]!.push([x, yaluHeight(x, z) - 0.3, z, (random() - 0.5) * 0.2]);
  }
  for (const [v, tower] of city.entries()) stage.repeat(`Sinuiju tower ${v + 1}`, (b) => highrise(b, tower), spots[v]!);

  on(-66, 17, 0.05, () => kpaPost(k, { floors: 2, seed: 41 }));
  on(4, 18, 0, () => riverPost(k));
  on(96, 18, -0.05, () => riverPost(k));
  on(30, 17, 0.1, () => bunker(k, { seed: 43, wall: "aged#b9b19c" }), 0.2);
  for (const [x, ry] of [[-118, -0.5], [-196, 0.4]] as const) on(x, 12, ry + Math.PI / 2, () => shoreCrane(k), 0.1);
  on(-14, 30, 0, () => flagpole(k, 14, "print_kpa_flag", 3.2));
  const path = (from: number, to: number): Path => Array.from({ length: Math.ceil((to - from) / 6) + 1 }, (_, i) => [Math.min(to, from + i * 6), northBankAt(Math.min(to, from + i * 6)) - 20.4] as const);
  fence(stage, "Northern river fence west", "kpa", path(-180, YALU.friendship - 8), yaluHeight, 91);
  fence(stage, "Northern river fence east", "kpa", path(YALU.friendship + 8, 180), yaluHeight, 92);
  const poles = [-150, -108, -66, -10, 32, 74, 116, 158];
  for (const [i, x] of poles.entries()) on(x, 31, Math.PI / 2, () => utilityPole(k, 8.5, 93 + i));
  const post = (x: number, s: number) => [x, yaluHeight(x, northBankAt(x) - 31) + 8.2, northBankAt(x) - 31 + s] as const;
  for (let i = 0; i + 1 < poles.length; i++) for (const s of [-0.84, 0.84]) wire(k, post(poles[i]!, s), post(poles[i + 1]!, s), 0.8);
}

const PARKED: readonly (readonly [CarKind, string, number, number, number])[] = [
  ["sedan", "#c9cbcd", -19, 20.5, Math.PI / 2],
  ["suv", "#e6e4de", -11.5, 20.5, Math.PI / 2],
  ["sedan", "#23272b", 20, 20.5, Math.PI / 2],
  ["pickup", "#2f4f7a", 47, 20.5, Math.PI / 2],
  ["minivan", "#8a2a24", -52, 31.6, -Math.PI / 2],
  ["suv", "#3a3e42", 24, 31.6, -Math.PI / 2],
];

async function traffic(stage: Stage) {
  for (const [kind, colour, x, z, ry] of PARKED) stage.put(await car(kind, colour, 0.4), [x, -0.05, z], ry);
  stage.put(await car("bus", "#3f7a58", 0.35), [-32, -0.05, 24.3], Math.PI / 2, "City bus");
  const afloat = (name: string, draw: Parameters<Stage["piece"]>[1], x: number, z: number, ry: number, seed: number, move?: (t: number, group: THREE.Group) => void) => {
    const group = stage.piece(name, draw, [x, YALU.water, z], ry);
    stage.tick((t) => {
      group.position.y = YALU.water + 0.05 * Math.sin(t * 0.7 + seed);
      group.rotation.z = 0.007 * Math.sin(t * 0.55 + seed * 2);
      move?.(t, group);
    });
  };
  afloat("Moored tour boat", (k) => tourBoat(k), -66, -6.2, 0, 1);
  afloat("Second moored tour boat", (k) => tourBoat(k, { stripe: "paint#a8382c" }), 82, -6.4, Math.PI, 2);
  afloat("Tour boat", (k) => tourBoat(k), 6, -74, 0.12, 3, (t, g) => void (g.position.x = 6 + t * 1.6));
  afloat("Sand barge", (k) => barge(k, 5), -86, -872, 0.03, 4);
  afloat("Second sand barge", (k) => barge(k, 6), -128, -868, -0.05, 5);
  afloat("Korean freighter", freighter, 112, -866, Math.PI + 0.02, 6);
}

async function wilderness(stage: Stage, renderer: THREE.WebGLRenderer, opts: BuildOptions) {
  const outside = lightOf(ATMOSPHERE.yalu.outside, opts.daylight);
  const live = YALU_SPEC.live!;
  const heightAt = yaluHeight;
  const shade = await land(stage, { heightAt, soilAt, canopyAt: (x, z) => (inCity(x, z) || inSinuiju(x, z) ? 0 : treesAt(x, z)), wetAt: (x, z) => (north(z) ? 1 - smooth(shoreAt(x, z), 0.3, 3) : 0), extent: [-5200, 5200, -6200, 3000], focus: { x: [[-70, 70]], z: [[-932, -896], [0, 20]] }, fine: 0.62, growth: 0.034, live, outside, clouds: 0.35 });
  river(stage, { heightAt, level: YALU.water, extent: [-4200, 4200, -960, 0.6], focus: { x: [[-60, 60]], z: [[-912, -890], [-30, 0]] }, flow: [1.1, 0.06], silt: "#3d4a45", murk: 0.6, chop: 1.1, mirror: true });
  await woods(stage, renderer, { heightAt, shade, densityAt: treesAt, mixAt, extent: [-1500, 1500, -2300, 1500], focus: FOCUS, near: 58, most: 150, gap: 4.6, reach: 1500, live, outside, tint: [1, 1, 0.95], seed: 323 });
  const bank = (x: number, z: number) => {
    const shore = shoreAt(x, z);
    return north(z) ? smooth(shore, 5, 9) * (1 - smooth(shore, 20.8, 22)) + smooth(shore, 29, 30) : 0;
  };
  const strip = (x: number, z: number) => (z > 14 && z < 18 && !(Math.abs((Math.abs(x) % 12) - 6) < 1.5) ? 1 : 0);
  await Promise.all([
    thicket(stage, { heightAt, focus: [[-20, -922], [40, -922]], reach: 46, gap: 1.5, densityAt: (x, z) => bank(x, z) * 0.6 * smooth(noise2(x * 0.11, z * 0.11, 342), 0.42, 0.66), mix: { bush: 4, bramble: 4, creeper: 3, nettle: 2 }, seed: 331 }),
    thicket(stage, { heightAt, focus: [[-10, -908], [40, -908]], reach: 40, gap: 1.7, densityAt: (x, z) => (north(z) && Math.abs(shoreAt(x, z)) < 5 ? 0.45 : 0), mix: { rock: 8, branches: 2, log: 0.5 }, size: 0.7, seed: 332 }),
    thicket(stage, { heightAt: () => -0.06, focus: [[-40, 16], [0, 16], [40, 16]], reach: 34, gap: 0.9, densityAt: (x, z) => strip(x, z) * 0.55, mix: { bush: 3, creeper: 5, fern: 2 }, size: 0.6, seed: 333 }),
  ]);
  meadow(stage, { heightAt, focus: [[-30, -921], [20, -921], [60, -921]], reach: 40, clumps: 70000, tall: 0.55, densityAt: bank, dry: 0.4, seed: 338 });
  meadow(stage, { heightAt: () => -0.08, focus: [[-36, 16], [0, 16], [36, 16]], reach: 30, clumps: 26000, tall: 0.16, densityAt: strip, dry: 0.25, seed: 339 });
}

export async function yalu(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  registerYaluPrints();
  const stage = new Stage();
  promenade(stage);
  crossing(stage);
  dandong(stage);
  sinuiju(stage);
  await Promise.all([traffic(stage), wilderness(stage, renderer, opts)]);
  return stage.finish(renderer, YALU_SPEC, opts);
}

const [NORTH, SOUTH] = [Math.PI, 0];
const stood = (role: Extra["role"], x: number, z: number, yaw: number, act: Extra["act"] = "stand", y = 0): Extra => ({ role, at: [x, y, z], yaw, act });
const ashore = (role: Extra["role"], x: number, back: number, yaw: number, act: Extra["act"] = "stand"): Extra => stood(role, x, northBankAt(x) - back, yaw, act, yaluHeight(x, northBankAt(x) - back));
const END = YALU.first - 3.5 * YALU.span + tornEnd + 1.2;

export const YALU_EXTRAS: readonly Extra[] = [
  stood("touristGuide", -2.4, 3.4, NORTH + 0.4, "talk"),
  stood("chineseTourist", -0.9, 1.5, NORTH + 0.1, "phone"),
  stood("chineseTouristTwo", -5.6, 1.6, NORTH - 0.1),
  stood("chineseTouristThree", 0.6, 2.2, NORTH + 0.3, "talk"),
  stood("chineseTouristFour", 6.2, 2.1, NORTH, "stand"),
  stood("chineseTouristFive", 9.4, 1.5, NORTH - 0.2, "phone"),
  stood("child", 0.1, 1.5, NORTH),
  stood("chineseTouristTwo", 12.2, 9.8, SOUTH + 0.2, "reach"),
  stood("touristGuide", 13.2, 12.9, NORTH + 0.1),
  stood("checkpointOfficer", 25.4, 14.2, NORTH + 0.5),
  stood("plaSoldier", 28.2, 15.6, NORTH + 0.2),
  { role: "chineseTouristFour", seed: 3, cues: [{ t: 0, at: [-16, 0, 6.4], yaw: Math.PI / 2, act: "walk" }, { t: 18, at: [3.8, 0, 6.4], yaw: Math.PI / 2, act: "stand" }] },
  stood("chineseTourist", YALU.broken - 1.4, END + 0.6, NORTH + 0.2, "phone", YALU.deck),
  stood("chineseTouristThree", YALU.broken + 1.8, END + 0.7, NORTH - 0.2, "stand", YALU.deck),
  ashore("kpaSoldier", 6.6, 15.4, SOUTH + 0.1),
  ashore("kpaSoldierTwo", 28, 24.6, SOUTH - 0.3),
  ashore("northVillager", 18, 25.2, Math.PI / 2, "stand"),
];
