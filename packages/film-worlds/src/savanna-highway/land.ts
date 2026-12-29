import {
  axisSteps,
  bleedLeaves,
  createBiasedGround,
  createGrassFieldLOD,
  fbm,
  growGardenTreeSpecies,
  jittered,
  plantSpecies,
  sowGrassField,
  type GardenTreeSpeciesOptions,
  type GrassFieldLODOptions,
  type GrassFieldLODSpecies,
  type Part,
  type Species,
  type SpeciesHandle,
  type Spot,
} from "film-stage/nature";
import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

import { DECK_SPOTS } from "./builder";
import { asset } from "./assets";
import { createFollowGrass, mulberry, tuft } from "./grass";
import LENS from "./lens.json";
import { roofShade, type Tube } from "./roof";
import { AGOURA, BRIDGE, CULVERT, CULVERT_MOUTH, CULVERT_WINGS, SHOULDER, TUNNEL_Z, WIDE, agouraDistance, bareAt, DECK_SOIL, DIG_BOX, fillLift, groundAt, groundY, lerp, natural, nearFence, patchesAt, smooth } from "./layout";

export const HOT: { x: number; z: number; r: number }[] = [
  { x: 34, z: 160, r: 22 },
  { x: 40, z: 100, r: 14 },
  { x: -36, z: 98, r: 8 },
  { x: 42, z: TUNNEL_Z, r: 20 },
  { x: 96, z: BRIDGE.z, r: 14 },
];

const STRAW = { base: "#5a5426", tip: "#b8a362", straw: "#d9c48e", dry: 0.62, through: "#e8d28c" };

const onFill = (x: number, z: number) => fillLift(x, z) > 0.05;

const offRoad = (x: number, z: number) => {
  if (onFill(x, z)) return false;
  const ax = Math.abs(x);
  if (ax < SHOULDER + 1.4) return false;
  if (x > 30 && agouraDistance(x, z) < AGOURA.half + 0.6) return false;
  const onBridge = Math.abs(z - BRIDGE.z) < BRIDGE.half && x > BRIDGE.abutW - 0.5 && x < BRIDGE.abutE + 0.5;
  if (onBridge) return false;
  return !dugAway(x, z);
};

const dugAway = (x: number, z: number) => Math.abs(z - TUNNEL_Z) < DIG_BOX.z && Math.abs(x) < DIG_BOX.x && groundAt(x, z, 0) - groundY(x, z) > 0.02;

const nearness = (spots: typeof HOT) => (x: number, z: number) => {
  let best = Infinity;
  for (const h of spots) best = Math.min(best, Math.hypot(x - h.x, z - h.z) / h.r);
  return best;
};

export interface LandOptions {
  road?: boolean;
  focus?: typeof HOT;
  lens?: number[][];
  grass?: "film" | "follow";
  solidLeaves?: boolean;
}

export async function createValleyGround(o: {
  xs: number[];
  zs: number[];
  road: boolean;
  near: (x: number, z: number) => number;
  shadowCenter?: THREE.Vector3;
}) {
  return createBiasedGround({
    name: "Valley",
    xs: o.xs,
    zs: o.zs,
    heightAt: o.road ? groundY : natural,
    coverAt: (x, z) => (1 - (o.road ? bareAt(x, z, smooth(o.near(x, z), 2.5, 5)) : 0.85 * patchesAt(x, z, smooth(o.near(x, z), 2.5, 5)))) * 0.94,
    soil: { folder: "pale_sand", tile: 2.5, gain: 1.0, normal: 1.0 },
    cover: { folder: "withered_grass", tile: 2.3, tint: "#d3bf86", gain: 0.95 },
    shadowCenter: o.shadowCenter,
    shadowReach: 30,
    texturePrefix: asset("textures"),
  });
}

export function createGrasses(sharedUniforms: GrassFieldLODOptions["sharedUniforms"], widen = 1) {
  const tall = createGrassFieldLOD({ blades: 46, tall: [0.3, 0.78], wide: 0.0032 * widen, spread: 0.11, bend: 0.85, seeds: 7, seed: 13 }, STRAW, { name: "Wild oats", sharedUniforms });
  const low = createGrassFieldLOD({ blades: 40, tall: [0.08, 0.26], wide: 0.003 * widen, spread: 0.14, bend: 0.9, seeds: 0, seed: 18 }, { ...STRAW, dry: 0.75 }, { name: "Short dry grass", sharedUniforms });
  return { tall, low };
}

export async function loadBark() {
  const barkLoader = new THREE.TextureLoader();
  const [barkMap, barkNormal] = await Promise.all([
    barkLoader.loadAsync(asset("textures/bark_willow/bark_willow_diff_2k.jpg")),
    barkLoader.loadAsync(asset("textures/bark_willow/bark_willow_nor_gl_2k.jpg")),
  ]);
  barkMap.colorSpace = THREE.SRGBColorSpace;
  for (const t of [barkMap, barkNormal]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return { barkMap, barkNormal };
}

export const CROWN_SHAPES = [
  { height: 7.5, reach: 6.2, trunk: 1.6, seed: 21 },
  { height: 6.2, reach: 5.4, trunk: 1.2, seed: 48 },
  { height: 9.0, reach: 7.4, trunk: 2.1, seed: 77 },
  { height: 5.2, reach: 4.8, trunk: 0.9, seed: 132 },
];
export const TOYON = [1, 3];

type Bark = Awaited<ReturnType<typeof loadBark>>;
type Shared = NonNullable<GardenTreeSpeciesOptions["sharedUniforms"]>;

export function growValleyOak(i: number, { barkMap, barkNormal }: Bark, sharedUniforms: Shared) {
  const sp = growGardenTreeSpecies({ ...CROWN_SHAPES[i]!, barkMap, barkNormalMap: barkNormal, mute: 0.15, sharedUniforms, name: `Valley oak ${i + 1}` });
  sp.leaf.material.color.set("#a6b07a").multiplyScalar(1.3);
  return sp;
}

export function growChaparral(i: number, { barkMap, barkNormal }: Bark, sharedUniforms: Shared) {
  const sp = growGardenTreeSpecies({ ...CROWN_SHAPES[i]!, barkMap, barkNormalMap: barkNormal, mute: 0.4, sharedUniforms, name: `Chaparral ${i + 1}` });
  sp.leaf.material.color.set("#b9b58f").multiplyScalar(1.2);
  return sp;
}

export function growToyon(i: number, { barkMap, barkNormal }: Bark, sharedUniforms: Shared) {
  const k = TOYON[i]!;
  const sp = growGardenTreeSpecies({ ...CROWN_SHAPES[k]!, seed: CROWN_SHAPES[k]!.seed + 5, barkMap, barkNormalMap: barkNormal, mute: 0.25, sharedUniforms, name: `Toyon ${k + 1}` });
  sp.leaf.material.color.set("#8f9a62").multiplyScalar(1.15);
  return sp;
}

export async function buildLand(tube: Tube, o: LandOptions = {}) {
  const { road = true, focus = HOT, lens = LENS, grass: sowing = "film", solidLeaves = sowing === "follow" } = o;
  const near = nearness(focus);
  const heightAt = road ? groundY : natural;
  const filledAt = (x: number, z: number) => road && onFill(x, z);
  const openGround = road ? offRoad : () => true;
  const group = new THREE.Group();
  group.name = "Land";
  const shared = {
    uTime: { value: 0 },
    uWind: { value: 0.8 },
    uDrought: { value: 0 },
    uShadowCentre: { value: new THREE.Vector3(34, 0, 160) },
    uShadowReach: { value: 30 },
  };
  const focusX: [number, number][] = [[-40, 110]];
  const wingX = [CULVERT_MOUTH - 0.6, CULVERT_MOUTH + CULVERT_WINGS.run + 1.5] as const;
  const wingZ = CULVERT_WINGS.start + CULVERT_WINGS.flare * CULVERT_WINGS.run + 1.5;
  const focusZ: [number, number][] = focus.map((h) => [h.z - h.r * 4, h.z + h.r * 4] as [number, number]);
  const ground = await createValleyGround({
    xs: road ? refine(refine(axisSteps(-1700, 1800, focusX, 0.5, 0.05), -wingX[1], -wingX[0]), wingX[0], wingX[1]) : axisSteps(-1700, 1800, focusX, 0.5, 0.05),
    zs: road ? refine(axisSteps(-2700, 2100, focusZ, 0.5, 0.045), CULVERT.z - wingZ, CULVERT.z + wingZ) : axisSteps(-2700, 2100, focusZ, 0.5, 0.045),
    road,
    near,
    shadowCenter: shared.uShadowCentre.value,
  });
  ground.mesh.receiveShadow = true;
  roofShade(ground.material, "ground", tube);
  const dug = freshEarth(ground.material);
  if (road) {
    groundStages(ground.mesh.geometry);
    ground.mesh.updateMorphTargets();
  }
  group.add(ground.mesh);

  const { tall, low } = createGrasses(shared);
  const tallSpots: Spot[] = [];
  const lowSpots: Spot[] = [];
  const deckTall: Spot[] = [];
  const deckLow: Spot[] = [];
  let seed = 3;
  type Area = { x: [number, number]; z: [number, number] };
  const grows = (x: number, z: number, lod: number, next: () => number) =>
    openGround(x, z) && (road ? bareAt(x, z, lod >= 2 ? 1 : 0) : 0.85 * patchesAt(x, z, lod >= 2 ? 1 : 0)) < 0.25 + 0.6 * next();
  const sow = (area: Area, gap: number, lod: number, per: number, keep: (x: number, z: number) => boolean, deck = false) => {
    const next = mulberry(seed++);
    const accept = (x: number, z: number) => (deck || grows(x, z, lod, next)) && keep(x, z);
    for (const p of jittered(area, () => gap, accept, seed * 7, per)) {
      const { short, spot } = tuft(p.x, deck ? DECK_SOIL - 0.02 : heightAt(p.x, p.z), p.z, lod, next);
      (short ? (deck ? deckLow : lowSpots) : deck ? deckTall : tallSpots).push(spot);
    }
  };
  for (const h of sowing === "film" ? focus : []) {
    const box = (k: number) => ({ x: [h.x - h.r * k, h.x + h.r * k] as [number, number], z: [h.z - h.r * k, h.z + h.r * k] as [number, number] });
    sow(box(1), 0.16, 0, 24, (x, z) => near(x, z) < 1);
    sow(box(3.2), 0.34, 1, 7, (x, z) => near(x, z) >= 1 && near(x, z) < 3.2);
    sow(box(11), 0.85, 2, 1.4, (x, z) => near(x, z) >= 3.2 && near(x, z) < 11);
  }
  if (road) sow({ x: [BRIDGE.west + 1, BRIDGE.east - 1], z: [BRIDGE.z - BRIDGE.half + 1.4, BRIDGE.z + BRIDGE.half - 1.4] }, 0.42, 1, 6, () => true, true);
  const cutTall: Spot[] = [];
  const cutLow: Spot[] = [];
  {
    const next = mulberry(404);
    const reach = WIDE.wide / 2 + 3;
    for (const side of road ? [1, -1] : []) {
      const x0 = side * (CULVERT_MOUTH + 0.6);
      const x1 = side * (CULVERT_MOUTH + WIDE.ramp + 8);
      const area = { x: [Math.min(x0, x1), Math.max(x0, x1)] as [number, number], z: [TUNNEL_Z - reach, TUNNEL_Z + reach] as [number, number] };
      const keep = (x: number, z: number) => dugAway(x, z) && Math.abs(x) > CULVERT_MOUTH + 0.6 + 0.8 * fbm(x * 0.6, z * 0.6, 2);
      for (const p of jittered(area, () => (side > 0 ? 0.2 : 0.34), keep, side > 0 ? 405 : 406, side > 0 ? 16 : 6)) {
        const short = next() < 0.4;
        const spot = { x: p.x, y: groundY(p.x, p.z), z: p.z, turn: next() * 6.283, size: 0.75 + 0.5 * next(), lod: side > 0 ? 0 : 1, lean: 0.12 };
        (short ? cutLow : cutTall).push(spot);
      }
    }
  }
  const fillTall: Spot[] = [];
  const fillLow: Spot[] = [];
  const onLanding = (x: number, z: number) =>
    onFill(x, z) && !(Math.abs(z - BRIDGE.z) < BRIDGE.half + 0.6 && x > BRIDGE.abutW - 1 && x < BRIDGE.abutE + 1) && agouraDistance(x, z) > AGOURA.half + 0.6;
  {
    const next = mulberry(808);
    const landings: Area[] = road ? [{ x: [-140, -26], z: [BRIDGE.z - 70, BRIDGE.z + 70] }, { x: [70, 190], z: [BRIDGE.z - 70, BRIDGE.z + 70] }] : [];
    for (const [i, area] of landings.entries()) {
      for (const p of jittered(area, () => 0.55, (x, z) => onLanding(x, z) && bareAt(x, z, 1) < 0.25 + 0.6 * next(), 809 + i, 3)) {
        const clump = fbm(p.x * 0.45 + 12, p.z * 0.45, 3);
        const size = 0.7 + 0.55 * next() + clump * 0.55;
        const short = next() < 0.38 - clump * 0.7;
        (short ? fillLow : fillTall).push({ x: p.x, y: groundY(p.x, p.z), z: p.z, turn: next() * 6.283, size: short ? size + 0.2 : size, lod: 1, lean: 0.12 });
      }
    }
  }
  const fillPlanting = new THREE.Group();
  fillPlanting.name = "Landing planting";
  const fillFields = [sowGrassField(tall, fillTall, "Landing oats"), sowGrassField(low, fillLow, "Landing grass")];
  fillPlanting.add(...fillFields);
  const cutGrass = new THREE.Group();
  cutGrass.name = "Cut grass";
  const cutFields = [sowGrassField(tall, cutTall, "Cut oats"), sowGrassField(low, cutLow, "Cut grass")];
  cutGrass.add(...cutFields);
  const grass = new THREE.Group();
  grass.name = "Grass";
  const tallField = sowGrassField(tall, tallSpots, "Wild oats");
  const lowField = sowGrassField(low, lowSpots, "Short dry grass");
  grass.add(tallField, lowField, cutGrass);
  const follow = sowing === "follow" ? createFollowGrass({ species: (widen) => createGrasses(shared, widen), grows, heightAt }) : undefined;
  if (follow) grass.add(follow.group);
  group.add(grass);
  const deck = new THREE.Group();
  deck.name = "Crossing planting";
  deck.add(sowGrassField(tall, deckTall, "Deck oats"), sowGrassField(low, deckLow, "Deck grass"));

  const bark = await loadBark();
  const { barkMap, barkNormal } = bark;
  const shapes = CROWN_SHAPES;
  const oaks: SpeciesHandle[] = shapes.map((_, i) => growValleyOak(i, bark, shared));
  const shrubs: SpeciesHandle[] = shapes.map((_, i) => growChaparral(i, bark, shared));
  const toyon: SpeciesHandle[] = TOYON.map((_, i) => growToyon(i, bark, shared));
  const groves: Spot[][] = oaks.map(() => []);
  const bushes: Spot[][] = oaks.map(() => []);
  const next = mulberry(91);
  const hill = (x: number) => (x < 0 ? smooth(-x, 34, 80) : smooth(x, 120, 220));
  const [oakWoods, rocks] = await Promise.all([loadOakWoods(solidLeaves), road ? placeUnderpassRocks(tube) : null]);
  if (rocks) group.add(rocks.group);
  const woods: Spot[][] = oakWoods.species.map(() => []);
  const clearOfLens = (x: number, z: number, top: number, reach: number, room = 4) =>
    lens.every((p) => Math.abs(p[0]! - x) > reach + room || Math.abs(p[2]! - z) > reach + room || p[1]! > top + room + 1 || Math.hypot(p[0]! - x, p[2]! - z) > reach + room);
  const clearOfFence = (x: number, z: number, reach: number) => !road || !nearFence(x, z, reach + 1);
  const plant = (into: Spot[][], k: number, s: Spot) => {
    const { height, reach } = oakWoods.sizes[k]!;
    if (clearOfLens(s.x, s.z, s.y + height * s.size, reach * s.size) && clearOfFence(s.x, s.z, reach * s.size)) into[k]!.push(s);
  };
  const seen = (x: number, z: number) => ((x > -560 && x < -30) || (x > 110 && x < 600)) && z > -620 && z < 640;
  const wood = (x: number, z: number) => fbm(x * 0.011 + 6, z * 0.008 - 3, 3) + 0.35 * fbm(x * 0.05 - 1, z * 0.05 + 4, 2);
  const face = (x: number, z: number) => smooth(-x, 36, 60) * (1 - smooth(-x, 200, 260)) * smooth(z, 20, 60) * (1 - smooth(z, 290, 340));
  const wooded = (x: number, z: number) => hill(x) > 0.15 && wood(x, z) > lerp(lerp(0.16, 0.02, hill(x)), lerp(0.02, -0.18, hill(x)), face(x, z));
  for (const area of [{ x: [-560, -30], z: [-620, 640] }, { x: [110, 600], z: [-620, 640] }] as const) {
    for (const p of jittered(area, () => 7.5, wooded, area.x[0] < 0 ? 79 : 81, 0.011)) {
      const size = 0.75 + 0.5 * next() + 0.25 * smooth(wood(p.x, p.z), 0.1, 0.4);
      if (!filledAt(p.x, p.z)) plant(woods, Math.floor(next() * HILL_KINDS), { x: p.x, y: heightAt(p.x, p.z) - 0.3, z: p.z, turn: next() * 6.28, size, lod: 0 });
    }
  }
  for (const p of jittered({ x: [-260, -36], z: [20, 340] }, () => 6, (x, z) => face(x, z) > 0.5 && wooded(x, z), 83, 0.02)) {
    plant(woods, Math.floor(next() * HILL_KINDS), { x: p.x, y: heightAt(p.x, p.z) - 0.3, z: p.z, turn: next() * 6.28, size: 0.7 + 0.5 * next(), lod: 0 });
  }
  for (const p of jittered({ x: [-1500, 1600], z: [-2500, 1900] }, () => 26, (x, z) => !seen(x, z) && !filledAt(x, z) && hill(x) > 0.2 && fbm(x * 0.006 + 2, z * 0.006, 3) > lerp(0.05, -0.12, hill(x)) && fbm(x * 0.04, z * 0.04, 2) > -0.1, 77, 0.004)) {
    const [k, turn, size] = [Math.floor(next() * oaks.length), next() * 6.28, 0.75 + 0.55 * next()];
    if (clearOfFence(p.x, p.z, shapes[k]!.reach * size)) groves[k]!.push({ x: p.x, y: heightAt(p.x, p.z) - 0.25, z: p.z, turn, size, lod: 2 });
  }
  const thicket = (x: number, z: number) => fbm(x * 0.03 + 8, z * 0.022 + 1, 3) + 0.25 * fbm(x * 0.11, z * 0.11, 2);
  for (const p of jittered({ x: [-700, 900], z: [-1600, 1400] }, () => 6, (x, z) => hill(x) > 0.1 && thicket(x, z) > 0.1 && !filledAt(x, z), 63, 0.02)) {
    const size = 0.14 + 0.4 * smooth(thicket(p.x, p.z), 0.1, 0.36) * (0.55 + 0.45 * next());
    const [k, turn] = [Math.floor(next() * oaks.length), next() * 6.28];
    if (clearOfFence(p.x, p.z, shapes[k]!.reach * size)) bushes[k]!.push({ x: p.x, y: heightAt(p.x, p.z) - size * 2.8, z: p.z, turn, size, lod: 2, lean: 0.2 });
  }
  for (const p of jittered({ x: [70, 420], z: [-900, 900] }, () => 16, (x, z) => openGround(x, z) && near(x, z) > 2.5 && fbm(x * 0.01 + 4, z * 0.01, 2) > 0.05, 33, 0.0024)) {
    plant(woods, Math.floor(next() * HILL_KINDS), { x: p.x, y: heightAt(p.x, p.z) - 0.2, z: p.z, turn: next() * 6.28, size: 0.9 + 0.45 * next(), lod: 0 });
  }
  const sight = new THREE.Line3(new THREE.Vector3(0, 0, BRIDGE.z + 7.6), new THREE.Vector3(24, 0, BRIDGE.z + 0.3));
  const probe = new THREE.Vector3();
  const closest = new THREE.Vector3();
  const inSight = (x: number, z: number) => sight.closestPointToPoint(probe.set(x, 0, z), true, closest).distanceTo(probe) < 4.5;
  const deckTrail = (x: number, z: number) => (x > 8 && x < 48 && Math.abs(z - BRIDGE.z + 3.5) < 6.5) || inSight(x, z);
  const trees = new THREE.Group();
  trees.name = "Oaks";
  const deckOaks: Spot[][] = oaks.map(() => []);
  const deckBushes: Spot[][] = shrubs.map(() => []);
  const deckToyon: Spot[][] = toyon.map(() => []);
  const deckWoods: Spot[][] = oakWoods.species.map(() => []);
  const BZ = BRIDGE.z;
  const woodland = (x: number, z: number) => Math.max(smooth(Math.abs(z - BZ), 10.5, 13) * (z < BZ ? smooth(x, 2, 8) : 1), smooth(x, 54, 63), smooth(z - BZ, 6, 9.5) * smooth(-x, 4, 10));
  const sown = DECK_SPOTS.map((s) => new THREE.Vector2(...s));
  const offSpots = (x: number, z: number, r: number) => sown.every((s) => Math.hypot(x - s.x, z - s.y) > r);
  const onDeckArea = { x: [BRIDGE.west + 3, BRIDGE.east - 3] as [number, number], z: [BZ - BRIDGE.half + 2.6, BZ + BRIDGE.half - 2.6] as [number, number] };
  const scrub = (x: number, z: number) => fbm(x * 0.09 + 3, z * 0.12 - 5, 2) + 0.3 * woodland(x, z);
  for (const p of jittered(onDeckArea, () => 2.1, (x, z) => road && !deckTrail(x, z) && offSpots(x, z, 2.4) && scrub(x, z) > -0.18, 17, 0.34)) {
    const fringe = woodland(p.x, p.z);
    const young = fringe > 0.25 && next() < 0.4;
    const size = young ? 0.32 + 0.4 * next() : 0.1 + 0.32 * smooth(scrub(p.x, p.z), -0.18, 0.35) * (0.55 + 0.45 * next());
    const lists = young ? deckOaks : next() < 0.45 ? deckToyon : deckBushes;
    const i = Math.floor(next() * lists.length);
    const spot = { x: p.x, y: DECK_SOIL - 0.04 - (young ? 0.2 : size * 2.4), z: p.z, turn: next() * 6.28, size, lod: 1, lean: young ? 0 : 0.2 };
    const shape = shapes[lists === deckToyon ? TOYON[i]! : i]!;
    if (clearOfLens(p.x, p.z, spot.y + shape.height * size, shape.reach * size, young ? 4 : 1)) lists[i]!.push(spot);
  }
  const GROVES: [x: number, z: number, r: number][] = [[-17, BZ - 6, 7], [-8, BZ + 11, 5.5], [29, BZ + 11, 6], [51, BZ - 8, 6.5]];
  const inGrove = (x: number, z: number) => GROVES.some(([gx, gz, r]) => Math.hypot(x - gx, z - gz) < r * (0.8 + 0.4 * fbm(x * 0.3, z * 0.3, 2)));
  const tallShrub = deckWoods.length - 1;
  for (const p of jittered(onDeckArea, (x, z) => (woodland(x, z) > 0.9 ? 6.8 : 5.2), (x, z) => road && (woodland(x, z) > 0.9 || (inGrove(x, z) && !deckTrail(x, z))) && offSpots(x, z, 6), 19, 0.05)) {
    const k = next() < 0.3 ? tallShrub : Math.floor(next() * tallShrub);
    const size = k === tallShrub ? 0.7 + 0.5 * next() : woodland(p.x, p.z) > 0.9 ? 0.55 + 0.45 * next() : 0.4 + 0.4 * next();
    plant(deckWoods, k, { x: p.x, y: DECK_SOIL - 0.25, z: p.z, turn: next() * 6.28, size, lod: 0 });
  }
  const shade = canopyShade(
    [
      ...shapes.flatMap((sp, i) => groves[i]!.map((s) => ({ ...s, height: sp.height * s.size, reach: sp.reach * s.size }))),
      ...oakWoods.sizes.flatMap(({ height, reach }, i) => woods[i]!.map((s) => ({ ...s, height: height * s.size, reach: reach * s.size }))),
    ],
    shared,
    heightAt,
  );
  group.add(shade.mesh);
  const deckShade = canopyShade(
    [
      ...shapes.flatMap((sp, i) => [...deckOaks[i]!, ...deckBushes[i]!].map((s) => ({ ...s, height: Math.max(0.4, sp.height * s.size - (DECK_SOIL - s.y)), reach: sp.reach * s.size }))),
      ...TOYON.flatMap((k, i) => deckToyon[i]!.map((s) => ({ ...s, height: Math.max(0.4, shapes[k]!.height * s.size - (DECK_SOIL - s.y)), reach: shapes[k]!.reach * s.size }))),
      ...oakWoods.sizes.flatMap(({ height, reach }, i) => deckWoods[i]!.map((s) => ({ ...s, height: height * s.size, reach: reach * s.size }))),
    ],
    shared,
    () => DECK_SOIL,
  );
  deck.add(deckShade.mesh);
  oaks.forEach((sp, i) => {
    trees.add(plantSpecies(sp, groves[i]!, `Oaks ${i + 1}`, { cast: (lod) => lod < 2 }));
    trees.add(plantSpecies(shrubs[i]!, bushes[i]!, `Chaparral ${i + 1}`, { cast: () => false }));
    deck.add(plantSpecies(sp, deckOaks[i]!, `Deck oaks ${i + 1}`), plantSpecies(shrubs[i]!, deckBushes[i]!, `Deck scrub ${i + 1}`));
  });
  toyon.forEach((sp, i) => deck.add(plantSpecies(sp, deckToyon[i]!, `Deck toyon ${i + 1}`)));
  oakWoods.species.forEach((sp, i) => {
    trees.add(plantSpecies(sp, woods[i]!, `Oak woods ${i + 1}`, { cast: () => true, chunkSize: 60 }));
    deck.add(plantSpecies(sp, deckWoods[i]!, `Deck oak woods ${i + 1}`, { cast: () => true }));
  });
  const fillBushes: Spot[][] = shrubs.map(() => []);
  for (const p of jittered({ x: [-140, 190], z: [BRIDGE.z - 70, BRIDGE.z + 70] }, () => 3, (x, z) => road && onLanding(x, z) && thicket(x, z) > 0.05, 811, 0.05)) {
    const size = 0.14 + 0.34 * smooth(thicket(p.x, p.z), 0.05, 0.3) * (0.55 + 0.45 * next());
    const i = Math.floor(next() * shrubs.length);
    const spot = { x: p.x, y: heightAt(p.x, p.z) - size * 2.6, z: p.z, turn: next() * 6.28, size, lod: 1, lean: 0.2 };
    if (clearOfLens(p.x, p.z, spot.y + shapes[i]!.height * size, shapes[i]!.reach * size, 2) && clearOfFence(p.x, p.z, shapes[i]!.reach * size)) fillBushes[i]!.push(spot);
  }
  shrubs.forEach((sp, i) => fillPlanting.add(plantSpecies(sp, fillBushes[i]!, `Landing scrub ${i + 1}`, { cast: () => false })));
  fillPlanting.visible = false;
  group.add(trees, deck, fillPlanting);
  bleedLeaves(group, { preserveMips: true, materialPattern: /-leaf$/ });

  const fields: GrassFieldLODSpecies[] = [tall, low];
  return {
    group,
    ground,
    deck,
    oaks,
    tall,
    low,
    shared,
    cutGrass(k: number) {
      cutGrass.visible = k > 0;
      cutGrass.position.y = -1.1 * (1 - k);
    },
    fillPlants(k: number) {
      fillPlanting.visible = k > 0;
      fillPlanting.position.y = -1.3 * (1 - k);
    },
    fill(k: number) {
      if (road) ground.mesh.morphTargetInfluences![2] = 1 - k;
    },
    dig(k: number) {
      if (!road) return;
      const w = ground.mesh.morphTargetInfluences!;
      w[0] = Math.max(0, 1 - k);
      w[1] = k <= 1 ? k : Math.max(0, 2 - k);
      dug.value = k;
    },
    scatterRocks(k: number) {
      rocks?.rise(k);
    },
    setSun(azimuth: number, elevation: number, strength = 1) {
      shade.setSun(azimuth, elevation, strength);
      deckShade.setSun(azimuth, elevation, strength);
    },
    see(camera: THREE.Camera) {
      follow?.around(camera);
    },
    focus(x: number, z: number, reach: number) {
      shared.uShadowCentre.value.set(x, 0, z);
      shared.uShadowReach.value = reach;
      ground.setShadowBounds(x, z, reach);
      for (const f of fields) f.setShadowBounds(x, z, reach);
    },
    update(t: number) {
      shared.uTime.value = t;
      for (const f of fields) f.update(t);
      for (const o of [...oaks, ...shrubs]) o.update(t, 0.6);
    },
    dispose() {
      ground.dispose();
      follow?.dispose();
      tallField.dispose();
      lowField.dispose();
      for (const f of [...cutFields, ...fillFields]) f.dispose();
      for (const f of fields) f.dispose();
      for (const o of [...oaks, ...shrubs, ...toyon]) o.dispose();
      oakWoods.dispose();
      rocks?.dispose();
      barkMap.dispose();
      barkNormal.dispose();
      shade.dispose();
      deckShade.dispose();
    },
  };
}
export type Land = Awaited<ReturnType<typeof buildLand>>;

export function canopyShade(
  trees: { x: number; y: number; z: number; height: number; reach: number }[],
  shared: { uShadowCentre: { value: THREE.Vector3 }; uShadowReach: { value: number } },
  heightAt: (x: number, z: number) => number,
) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.6, "rgba(255,255,255,0.7)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const alpha = new THREE.CanvasTexture(canvas);
  const material = new THREE.MeshBasicMaterial({ name: "Canopy shade", color: "#000000", alphaMap: alpha, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uShadowCentre = shared.uShadowCentre;
    shader.uniforms.uShadowReach = shared.uShadowReach;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vShadeAt;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvShadeAt = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vShadeAt;\nuniform vec3 uShadowCentre;\nuniform float uShadowReach;")
      .replace("#include <alphamap_fragment>", "#include <alphamap_fragment>\ndiffuseColor.a *= smoothstep(0.8, 1.3, distance(vShadeAt.xz, uShadowCentre.xz) / uShadowReach);");
  };
  material.customProgramCacheKey = () => "canopy-shade";
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geometry, material, trees.length);
  mesh.name = "Canopy shade";
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const tilt = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const at = new THREE.Vector3();
  const size = new THREE.Vector3();
  let laid = [NaN, NaN];
  return {
    mesh,
    setSun(azimuth: number, elevation: number, strength = 1) {
      material.opacity = 0.5 * Math.max(0, Math.min(1, strength)) ** 0.7;
      if (azimuth === laid[0] && elevation === laid[1]) return;
      laid = [azimuth, elevation];
      const az = THREE.MathUtils.degToRad(azimuth);
      const el = THREE.MathUtils.degToRad(Math.max(12, elevation));
      const away = new THREE.Vector3(-Math.sin(az), 0, -Math.cos(az));
      const stretch = Math.min(2.4, 1 / Math.sin(el));
      trees.forEach((t, i) => {
        const throwOut = (t.height * 0.55) / Math.tan(el);
        at.set(t.x + away.x * throwOut, 0, t.z + away.z * throwOut);
        at.y = heightAt(at.x, at.z) + 0.05;
        const e = 1.5;
        normal.set(heightAt(at.x - e, at.z) - heightAt(at.x + e, at.z), 2 * e, heightAt(at.x, at.z - e) - heightAt(at.x, at.z + e)).normalize();
        q.setFromAxisAngle(up, az);
        tilt.setFromUnitVectors(up, normal);
        size.set(t.reach * 1.1, 1, t.reach * 1.1 * stretch);
        mesh.setMatrixAt(i, m.compose(at, tilt.multiply(q), size));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      alpha.dispose();
      mesh.dispose();
    },
  };
}

export const OAK_KINDS: [name: string, height: number, leaf?: string][] = [
  ["Tree_EZTree0Large", 10],
  ["Tree_EZTree1Large009", 11],
  ["Tree_EZTree0Medium010", 8],
  ["Tree_EZTree0Medium011", 7],
  ["Tree_EZTree1Medium002", 7.5],
  ["Tree_EZTree1Large001", 9.5, "#8c9466"],
  ["Tree_EZTree1Bush006", 3.6, "#aaa97c"],
];
const HILL_KINDS = 5;

export const ROCKS = ["boulder_01", "namaqualand_boulder_02", "dead_tree_trunk_02", "tree_stump_01"];
export const loadRock = (kind: number) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(asset(`models/${ROCKS[kind]}/${ROCKS[kind]}_1k.gltf`));
export function dressRock(material: THREE.Material, tube: Tube) {
  roofShade(material as THREE.MeshStandardMaterial, `rock-${material.uuid}`, tube);
  weatherGrey(material);
}

export async function placeUnderpassRocks(tube: Tube) {
  const kinds = await Promise.all(ROCKS.map((_, kind) => loadRock(kind)));
  const group = new THREE.Group();
  group.name = "Underpass rocks";
  const half = WIDE.wide / 2;
  const SPOTS: [number, number, number, number, number][] = [
    [-14, half - 1.4, 1.4, 0.3, 0], [-6.5, half - 1.0, 1.0, 2.1, 1], [3, half - 1.6, 1.7, 4.0, 0], [12, half - 1.2, 1.1, 1.2, 1], [19.5, half - 2.4, 1.3, 5.1, 0],
    [-10, -(half - 1.3), 1.5, 3.3, 1], [0, -(half - 1.0), 1.1, 0.8, 0], [9, -(half - 1.5), 1.3, 2.6, 1], [17, -(half - 1.2), 0.9, 4.6, 0], [-19.5, -(half - 2.6), 1.2, 1.9, 1],
    [6.5, -11.6, 4.0, 0.31, 2], [-3, half - 2.2, 3.6, 3.0, 2], [-15, -(half - 3.4), 3.8, -0.25, 2], [0.5, -7.4, 1.4, 1.1, 3], [8, half - 3.2, 1.3, 2.4, 3],
    [1.5, -12.4, 1.3, 0.7, 0], [-6, -5.5, 1.1, 2.2, 1],
  ];
  const materials = new Set<THREE.Material>();
  const rocks = SPOTS.map(([x, dz, size, turn, kind]) => {
    const rock = kinds[kind]!.scene.clone(true);
    const box = new THREE.Box3().setFromObject(rock);
    const scale = size / Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
    rock.scale.setScalar(scale);
    rock.rotation.y = turn;
    rock.position.set(x, groundY(x, TUNNEL_Z + dz) - (box.min.y + (kind === 2 ? 0.35 : 0.15) * (box.max.y - box.min.y)) * scale, TUNNEL_Z + dz);
    rock.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.castShadow = o.receiveShadow = true;
      materials.add(o.material as THREE.Material);
    });
    group.add(rock);
    return { rock, y: rock.position.y, sink: (box.max.y - box.min.y) * scale + 0.1 };
  });
  const stones = new THREE.Group();
  stones.name = "Underpass stones";
  const next = mulberry(517);
  const reach = CULVERT_MOUTH - 0.8;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const stoneGeometries: THREE.BufferGeometry[] = [];
  for (const kind of kinds.slice(0, 2)) {
    kind.scene.updateMatrixWorld(true);
    let source: THREE.Mesh | undefined;
    kind.scene.traverse((o) => {
      if (!source && o instanceof THREE.Mesh) source = o;
    });
    const geometry = source!.geometry.clone().applyMatrix4(source!.matrixWorld);
    geometry.computeBoundingBox();
    const b = geometry.boundingBox!;
    geometry.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    geometry.scale(1 / (b.max.x - b.min.x), 1 / (b.max.x - b.min.x), 1 / (b.max.x - b.min.x));
    stoneGeometries.push(geometry);
    const count = 90;
    const batch = new THREE.InstancedMesh(geometry, source!.material as THREE.Material, count);
    batch.name = "Underpass stones";
    batch.castShadow = batch.receiveShadow = true;
    for (let i = 0; i < count; i++) {
      const x = (next() * 2 - 1) * reach;
      const z = TUNNEL_Z + (next() < 0.5 ? -1 : 1) * (half - 0.35 - 11 * next() ** 2.2);
      const size = 0.1 + 0.38 * next() ** 2;
      q.setFromEuler(e.set((next() - 0.5) * 0.5, next() * 6.28, (next() - 0.5) * 0.5));
      batch.setMatrixAt(i, m.compose(v.set(x, groundY(x, z) - 0.25 * size * (b.max.y - b.min.y) / (b.max.x - b.min.x), z), q, sc.setScalar(size)));
    }
    stones.add(batch);
  }
  group.add(stones);
  for (const m of materials) dressRock(m, tube);
  return {
    group,
    rise(k: number) {
      group.visible = k > 0;
      for (const r of rocks) r.rock.position.y = r.y - r.sink * (1 - k);
      stones.position.y = -0.6 * (1 - k);
    },
    dispose() {
      for (const g of stoneGeometries) g.dispose();
      for (const k of kinds)
        k.scene.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.dispose();
            for (const v of Object.values(o.material as THREE.MeshStandardMaterial)) if (v instanceof THREE.Texture) v.dispose();
            (o.material as THREE.Material).dispose();
          }
        });
    },
  };
}

export function freshEarth(material: THREE.MeshStandardMaterial) {
  const uDug = { value: 0 };
  const f = (n: number) => n.toFixed(3);
  addMaterialHook(material, {
    id: "fresh-earth",
    key: "fresh-earth",
    priority: 25,
    uniforms: { uDug },
    onBeforeCompile(shader) {
      if (!shader.fragmentShader.includes("#include <emissivemap_fragment>")) throw new Error("fresh-earth: no emissivemap_fragment");
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vEarthW;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvEarthW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
varying vec3 vEarthW;
uniform float uDug;
float earthHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float earthNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(earthHash(i), earthHash(i + vec2(1.0, 0.0)), u.x), mix(earthHash(i + vec2(0.0, 1.0)), earthHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`).replace(
        "#include <emissivemap_fragment>",
        `{
  float zc = abs(vEarthW.z - ${f(TUNNEL_Z)});
  float ax = abs(vEarthW.x);
  float culvert = (1.0 - smoothstep(5.0, 9.0, zc)) * (1.0 - smoothstep(${f(SHOULDER + 3)}, ${f(SHOULDER + 30)}, ax));
  float wide = (1.0 - smoothstep(${f(WIDE.wide / 2 + 2)}, ${f(WIDE.wide / 2 + 9)}, zc)) * (1.0 - smoothstep(${f(SHOULDER + WIDE.ramp)}, ${f(SHOULDER + WIDE.ramp + 8)}, ax));
  float earth = max(culvert * smoothstep(0.0, 0.6, uDug), wide * clamp(uDug - 1.0, 0.0, 1.0));
  // Trodden, unevenly damp: darker patches a few metres across and hoof-scuffed blotches within them.
  vec2 q = vEarthW.xz;
  float patches = 0.65 * earthNoise(q * 0.28) + 0.35 * earthNoise(q * 1.7 + 13.0);
  vec3 dirt = mix(vec3(0.66, 0.54, 0.42), vec3(0.34, 0.29, 0.24), smoothstep(0.42, 0.62, patches));
  diffuseColor.rgb *= mix(vec3(1.0), dirt, earth);
}
#include <emissivemap_fragment>`,
      );
    },
  });
  return uDug;
}

export function weatherGrey(material: THREE.Material) {
  addMaterialHook(material, {
    id: "weather-grey",
    key: "weather-grey",
    onBeforeCompile(shader) {
      if (!shader.fragmentShader.includes("#include <color_fragment>")) throw new Error("weather-grey: no color_fragment");
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <color_fragment>",
        "#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, 0.4) * vec3(0.95, 0.98, 1.04);",
      );
    },
  });
}

export function keepLeavesAtDistance(material: THREE.MeshStandardMaterial) {
  addMaterialHook(material, {
    id: "leaf-mip-alpha",
    key: "leaf-mip-alpha",
    priority: 10,
    onBeforeCompile(shader) {
      if (!shader.fragmentShader.includes("#include <alphatest_fragment>")) throw new Error("leaf-mip-alpha: no alphatest_fragment");
      if (!shader.fragmentShader.includes("#include <map_fragment>")) throw new Error("leaf-mip-alpha: no map_fragment");
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
{
  vec4 leaf = texture2D(map, vMapUv);
  diffuseColor *= vec4(min(leaf.rgb / max(leaf.a, 0.004), vec3(1.0)), leaf.a);
}
#endif`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <alphatest_fragment>",
        `#ifdef USE_MAP
{
  vec2 texel = vMapUv * vec2(textureSize(map, 0));
  vec2 dx = dFdx(texel);
  vec2 dy = dFdy(texel);
  diffuseColor.a *= 1.0 + max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)))) * 0.25;
}
#endif
#include <alphatest_fragment>`,
      );
    },
  });
}

export async function loadOakWoods(solidLeaves = true) {
  const { scene } = await new GLTFLoader().loadAsync(asset("nature/trees_collection.glb"));
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const centre = new THREE.Vector3();
  const geometries: THREE.BufferGeometry[] = [];
  const materials = new Set<THREE.MeshStandardMaterial>();
  const sizes: { height: number; reach: number }[] = [];
  const species: Species[] = OAK_KINDS.map(([name, height, leaf]) => {
    const node = scene.getObjectByName(name);
    if (!node) throw new Error(`trees_collection.glb has no ${name}`);
    box.setFromObject(node);
    const s = height / (box.max.y - box.min.y);
    box.getCenter(centre);
    sizes.push({ height, reach: (0.5 * s * Math.max(box.max.x - box.min.x, box.max.z - box.min.z)) });
    const stand = new THREE.Matrix4().makeTranslation(-centre.x * s, -box.min.y * s, -centre.z * s).multiply(new THREE.Matrix4().makeScale(s, s, s));
    const parts: Part[] = [];
    node.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      let material = o.material as THREE.MeshStandardMaterial;
      const geometry = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(stand.clone().multiply(o.matrixWorld));
      geometries.push(geometry);
      if (material.alphaMap || material.transparent || material.alphaTest > 0) {
        if (leaf) material = material.clone();
        material.transparent = false;
        material.alphaTest = 0.5;
        if (solidLeaves) material.depthWrite = true;
        material.side = THREE.DoubleSide;
        material.color.set(leaf ?? "#9c9a6e");
        keepLeavesAtDistance(material);
      }
      materials.add(material);
      parts.push({ geometry, material });
    });
    return [parts];
  });
  return {
    species,
    sizes,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) {
        for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
        m.dispose();
      }
    },
  };
}

function groundStages(g: THREE.BufferGeometry) {
  const base = g.getAttribute("position") as THREE.BufferAttribute;
  const normal = g.getAttribute("normal") as THREE.BufferAttribute;
  const dugTo = (dug: 0 | 1) => (x: number, z: number, y: number) => (Math.abs(z - TUNNEL_Z) < DIG_BOX.z && Math.abs(x) < DIG_BOX.x ? groundAt(x, z, dug) : y);
  const unfilled = (x: number, z: number, y: number) => y - fillLift(x, z);
  const stages = [dugTo(0), dugTo(1), unfilled].map((heightAt) => {
    const pos = (base.array as Float32Array).slice();
    for (let i = 0; i < base.count; i++) pos[3 * i + 1] = heightAt(pos[3 * i]!, pos[3 * i + 2]!, pos[3 * i + 1]!);
    const alt = new THREE.BufferGeometry();
    alt.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    alt.setIndex(g.getIndex());
    alt.computeVertexNormals();
    const turned = alt.getAttribute("normal").array as Float32Array;
    for (let i = 0; i < pos.length; i++) {
      pos[i] -= base.array[i]!;
      turned[i] -= normal.array[i]!;
    }
    alt.dispose();
    return { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(turned, 3) };
  });
  g.morphAttributes.position = stages.map((s) => s.position);
  g.morphAttributes.normal = stages.map((s) => s.normal);
  g.morphTargetsRelative = true;
}

function refine(steps: number[], from: number, to: number, fine = 0.15) {
  const out = steps.filter((v) => v < from || v > to);
  for (let v = from; v <= to; v += fine) out.push(v);
  return out.sort((a, b) => a - b);
}

