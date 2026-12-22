import {
  axisSteps,
  createBiasedGround,
  createGrassFieldLOD,
  signedFbm,
  growAcaciaSpecies,
  jittered,
  plantSpecies,
  sowGrassField,
  type BiasedGroundHandle,
  type GrassFieldLODSpecies,
  type SownGrassField,
  type Species,
  type SpeciesHandle,
  type Spot,
  type TerrainLayerSpec,
} from "film-stage/nature";
import * as THREE from "three";

import { createKickedDust, type DustKick, type KickedDustHandle } from "../outdoor-kit";
import {
  type AssetRecommendation,
  createRng,
  disposeObject3D,
  tryLoadOptionalSurface,
  yieldSetStage,
} from "../shared";
import type { SetAnchor, SetHandle, SetLightHint, SetProgressiveOptions } from "./types";

export const SAVANNA_PLAINS_ASSETS: readonly AssetRecommendation[] = [
  { slot: "soil", id: "polyhaven:red_laterite_soil_stones", license: "CC0 1.0", note: "2k stony red laterite bare patches" },
  { slot: "cover", id: "polyhaven:withered_grass", license: "CC0 1.0", note: "2k dry savanna turf cover" },
  { slot: "bark", id: "polyhaven:bark_willow", license: "CC0 1.0", note: "2k acacia trunk bark" },
  { slot: "sky", id: "polyhaven:kloofendal_48d_partly_cloudy_puresky", license: "CC0 1.0", note: "4k savanna golden sky" },
];

export type SavannaPlainsAnchor =
  | "rivalsCenter"
  | "lionFight"
  | "rivalFight"
  | "huntStart"
  | "herdSpot"
  | "woodlandEdge";

export type SavannaPlainsPart = "ground" | "grass" | "trees" | "hunt" | "dust";

export interface SavannaPlainsSurfaces {
  bark?: THREE.MeshStandardMaterial | { map?: THREE.Texture | null; normalMap?: THREE.Texture | null };
}

export interface SavannaPlainsGroundOptions {
  texturePrefix?: string;
  soil?: TerrainLayerSpec;
  cover?: TerrainLayerSpec;
}

export interface SavannaPlainsSetOptions {
  assetsBase?: string;
  surfaces?: SavannaPlainsSurfaces;
  ground?: SavannaPlainsGroundOptions;
  acacias?: readonly Species[];
  hunt?: boolean;
  dust?: boolean | readonly DustKick[];
  drought?: number;
  wind?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  seed?: number;
  progressive?: SetProgressiveOptions;
}

export interface SavannaPlainsSetHandle extends SetHandle<SavannaPlainsAnchor, SavannaPlainsPart> {
  recommendedLights: readonly SetLightHint[];
  update: (t: number) => void;
  ground: BiasedGroundHandle;
  dust: KickedDustHandle | null;
  lightingPresetIds: readonly ["savanna", "savannaHunt"];
  heightAt: (x: number, z: number) => number;
  setDrought: (value: number) => void;
  setWind: (value: number) => void;
  tread: (feet: readonly (readonly [x: number, z: number, press: number, reach: number])[]) => void;
  setShadowBounds: (
    centerOrCx: number | readonly [number, number, number] | THREE.Vector3,
    reachOrCz?: number,
    reachArg?: number,
  ) => void;
}

const GOLD = { base: "#4c4a1c", tip: "#a09448", straw: "#cbb67e", dry: 0.36, through: "#dfc766" } as const;

const smooth = (x: number, from: number, to: number): number => {
  const k = THREE.MathUtils.clamp((x - from) / (to - from), 0, 1);
  return k * k * (3 - 2 * k);
};

const lerp = THREE.MathUtils.lerp;

function createLcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function markPlantedSpeciesBorrowed(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.userData.borrowedGeometry = true;
      obj.userData.borrowedMaterial = true;
    }
  });
}

const farFromOrigin = (x: number, z: number): number => Math.hypot(x, z);

export function savannaGroundHeight(x: number, z: number): number {
  const d = farFromOrigin(x, z);
  const hills = smooth(d, 330, 620) * (14 + 30 * Math.max(0, 0.4 + signedFbm(x * 0.0045 + 3, z * 0.0045, 3)));
  return (
    signedFbm(x * 0.35, z * 0.35, 3) * 0.06 +
    signedFbm(x * 0.025 + 8, z * 0.025, 3) * 1.1 * smooth(d, 16, 90) +
    hills
  );
}

function bareAt(x: number, z: number): number {
  return (
    smooth(
      signedFbm(x * 0.085 + 41, z * 0.16 + 7, 3) + 0.22 * Math.exp(-(((x - 4.5) / 3) ** 2) - ((z + 11) / 1.7) ** 2),
      0.17,
      0.3,
    ) * smooth(farFromOrigin(x, z), 5, 8)
  );
}

function joinAssetUrl(base: string, rel: string): string {
  const cleanBase = base.replace(/\/+$/, "");
  const cleanRel = rel.replace(/^\/+/, "");
  return cleanBase ? `${cleanBase}/${cleanRel}` : cleanRel;
}

function makeProceduralLayerTextures(
  baseRgb: readonly [number, number, number],
  grain: number,
  seed: number,
  owned: THREE.Texture[],
): NonNullable<TerrainLayerSpec["textures"]> {
  const size = 64;
  const rng = createRng(seed);
  const diff = new Uint8Array(size * size * 4);
  const norm = new Uint8Array(size * size * 4);
  const arm = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const n = (rng() - 0.5) * grain;
    const p = i * 4;
    diff[p] = Math.max(0, Math.min(255, Math.round(baseRgb[0] + n)));
    diff[p + 1] = Math.max(0, Math.min(255, Math.round(baseRgb[1] + n * 0.88)));
    diff[p + 2] = Math.max(0, Math.min(255, Math.round(baseRgb[2] + n * 0.72)));
    diff[p + 3] = 255;
    norm[p] = Math.round(128 + (rng() - 0.5) * 24);
    norm[p + 1] = Math.round(128 + (rng() - 0.5) * 24);
    norm[p + 2] = 248;
    norm[p + 3] = 255;
    arm[p] = Math.round(230 + (rng() - 0.5) * 32);
    arm[p + 1] = Math.round(220 + (rng() - 0.5) * 28);
    arm[p + 2] = 0;
    arm[p + 3] = 255;
  }
  const wrap = (data: Uint8Array, srgb: boolean): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    owned.push(tex);
    return tex;
  };
  return { diffuse: wrap(diff, true), normal: wrap(norm, false), arm: wrap(arm, false) };
}

export async function createSavannaPlainsSet(
  opts: SavannaPlainsSetOptions = {},
): Promise<SavannaPlainsSetHandle> {
  const seed = opts.seed ?? 57;
  const group = new THREE.Group();
  group.name = "SavannaPlainsSet";
  const bounds = new THREE.Box3(new THREE.Vector3(-42, -0.5, -42), new THREE.Vector3(42, 14, 42));
  group.userData.framingBounds = bounds;

  const ownedTextures: THREE.Texture[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const shadowCenter = new THREE.Vector3(0, 0, -0.6);
  if (opts.shadowCenter instanceof THREE.Vector3) shadowCenter.copy(opts.shadowCenter);
  else if (opts.shadowCenter) shadowCenter.set(opts.shadowCenter[0], opts.shadowCenter[1], opts.shadowCenter[2]);
  const shadowReach = opts.shadowReach ?? 6;

  const sharedUniforms = {
    uTime: { value: 0 },
    uWind: { value: opts.wind ?? 1 },
    uDrought: { value: opts.drought ?? 0 },
    uShadowCentre: { value: shadowCenter.clone() },
    uShadowReach: { value: shadowReach },
    uTrodden: { value: Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, 0, 0)) },
  };

  const texturePrefix =
    opts.ground?.texturePrefix ??
    (opts.assetsBase !== undefined ? joinAssetUrl(opts.assetsBase, "textures") : undefined);
  const canLoadGroundFromDisk = Boolean(texturePrefix);

  const cleanup = () => {
    for (const d of disposables) d.dispose();
    for (const tex of ownedTextures) tex.dispose();
    for (const mat of ownedMaterials) mat.dispose();
    disposeObject3D(group);
  };

  try {
  const soilSpec: TerrainLayerSpec = opts.ground?.soil ?? {
    tile: 2.4,
    tint: "#a8b183",
    gain: 1.15,
    normal: 1.1,
    ...(canLoadGroundFromDisk
      ? { folder: "red_laterite_soil_stones" }
      : { textures: makeProceduralLayerTextures([148, 108, 76], 30, seed + 101, ownedTextures) }),
  };

  const coverSpec: TerrainLayerSpec = opts.ground?.cover ?? {
    tile: 2.2,
    tint: "#b9aa70",
    gain: 0.85,
    ...(canLoadGroundFromDisk
      ? { folder: "withered_grass" }
      : { textures: makeProceduralLayerTextures([156, 144, 88], 28, seed + 102, ownedTextures) }),
  };

  const barkLoaded = opts.surfaces?.bark
    ? null
    : await tryLoadOptionalSurface(opts.assetsBase, "textures/bark_willow/", ownedTextures);
  if (barkLoaded) ownedMaterials.push(barkLoaded);

  const ground = await createBiasedGround({
    name: "Savanna",
    xs: axisSteps(-640, 640, [[-5, 5]], 0.24, 0.085),
    zs: axisSteps(-700, 60, [[-8, 6]], 0.24, 0.085),
    heightAt: savannaGroundHeight,
    coverAt: (x, z) => (1 - bareAt(x, z)) * 0.92,
    soil: soilSpec,
    cover: coverSpec,
    distant: { color: "#8a7a3c", from: 150 },
    drought: opts.drought ?? 0,
    shadowCenter: sharedUniforms.uShadowCentre.value,
    shadowReach,
    texturePrefix,
  });
  disposables.push(ground);
  group.add(ground.mesh);

  await yieldSetStage(opts.progressive, group, "ground");

  const next = createLcg(seed);
  const tallSpecies: GrassFieldLODSpecies = createGrassFieldLOD(
    { blades: 50, tall: [0.26, 0.72], wide: 0.0034, spread: 0.1, bend: 0.8, seeds: 6, seed: 13 },
    GOLD,
    { name: "SavannaGoldenGrass", sharedUniforms },
  );
  const lowSpecies: GrassFieldLODSpecies = createGrassFieldLOD(
    { blades: 44, tall: [0.07, 0.24], wide: 0.003, spread: 0.13, bend: 0.9, seeds: 0, seed: 18 },
    { ...GOLD, dry: 0.5 },
    { name: "SavannaShortGrass", sharedUniforms },
  );
  disposables.push(tallSpecies, lowSpecies);

  const tallSpots: Spot[] = [];
  const lowSpots: Spot[] = [];
  const placeGrass = (
    area: { x: [number, number]; z: [number, number] },
    gap: number,
    lod: number,
    per: number,
    patchSeed: number,
    keep: (d: number) => boolean,
  ) => {
    for (const p of jittered(
      area,
      () => gap,
      (x, z) =>
        keep(farFromOrigin(x, z) + 40 * next() * smooth(farFromOrigin(x, z), 90, 150)) &&
        bareAt(x, z) < 0.2 + 0.6 * next(),
      patchSeed,
      per,
    )) {
      const clump = signedFbm(p.x * 0.5 + 12, p.z * 0.5, 3);
      const size = 0.65 + 0.6 * next() + clump * 0.5;
      const trampled = smooth(Math.hypot(p.x * 0.5, p.z - 0.5), 2.6, 1.4);
      const short = next() < 0.42 - clump * 0.8 + trampled && lod < 2;
      (short ? lowSpots : tallSpots).push({
        x: p.x,
        y: savannaGroundHeight(p.x, p.z),
        z: p.z,
        turn: next() * 6.283,
        size: short ? size + 0.2 : size,
        lod,
        lean: 0.14,
      });
    }
  };
  placeGrass({ x: [-9, 9], z: [-11, 7] }, 0.15, 0, 28, 5, (d) => d < 10);
  await yieldSetStage(opts.progressive, group, "grass-near");
  placeGrass({ x: [-34, 34], z: [-42, 10] }, 0.3, 1, 8, 6, (d) => d >= 9.5 && d < 36);
  await yieldSetStage(opts.progressive, group, "grass-mid");
  placeGrass({ x: [-130, 130], z: [-190, 10] }, 0.75, 2, 1.5, 7, (d) => d >= 34 && d < 185);

  const grass = new THREE.Group();
  grass.name = "Grass";
  const tallField: SownGrassField = sowGrassField(tallSpecies, tallSpots, "Golden grass");
  const lowField: SownGrassField = sowGrassField(lowSpecies, lowSpots, "Short golden grass");
  disposables.push(tallField, lowField);
  grass.add(tallField, lowField);
  group.add(grass);

  await yieldSetStage(opts.progressive, group, "grass");

  const barkInput = opts.surfaces?.bark ?? barkLoaded ?? undefined;
  const ownedSpecies: SpeciesHandle[] = [];
  let acacias: readonly Species[];
  if (opts.acacias?.length) {
    acacias = opts.acacias;
  } else {
    const configs = [
      { height: 6.4, reach: 5.6, trunk: 1.5, seed: 21 },
      { height: 5.2, reach: 4.6, trunk: 0.7, seed: 48 },
      { height: 7.4, reach: 6.0, trunk: 1.6, seed: 77 },
      { height: 8.2, reach: 4.4, trunk: 2.3, seed: 132 },
      { height: 4.4, reach: 4.9, trunk: 0.5, seed: 205 },
    ];
    const built: Species[] = [];
    for (const cfg of configs) {
      const sp = growAcaciaSpecies({ ...cfg, bark: barkInput, sharedUniforms });
      ownedSpecies.push(sp);
      disposables.push(sp);
      built.push(sp);
      await yieldSetStage(opts.progressive, group, "trees-species");
    }
    acacias = built;
  }

  const groves: Spot[][] = acacias.map(() => []);
  for (const p of jittered(
    { x: [-420, 420], z: [-520, -70] },
    (_, z) => lerp(8, 30, smooth(-z, 420, 120)),
    (x, z) => signedFbm(x * 0.011 + 2, z * 0.02, 2) > lerp(-0.05, 0.16, smooth(-z, 300, 90)),
    77,
    0.02,
  )) {
    groves[Math.floor(next() * acacias.length)]!.push({
      x: p.x,
      y: savannaGroundHeight(p.x, p.z) - 0.1,
      z: p.z,
      turn: next() * 6.28,
      size: 0.8 + 0.6 * next(),
      lod: 2,
    });
  }
  groves[Math.min(1, acacias.length - 1)]!.push({
    x: -26,
    y: savannaGroundHeight(-26, -58),
    z: -58,
    turn: 1,
    size: 1.1,
    lod: 1,
  });
  for (const p of jittered(
    { x: [-470, -95], z: [-170, 190] },
    (x) => lerp(11, 24, smooth(-x, 95, 420)),
    (x, z) => signedFbm(x * 0.014 + 8, z * 0.02, 2) > lerp(-0.25, 0.02, smooth(-x, 95, 380)),
    63,
    0.03,
  )) {
    groves[Math.floor(next() * acacias.length)]!.push({
      x: p.x,
      y: savannaGroundHeight(p.x, p.z) - 0.1,
      z: p.z,
      turn: next() * 6.28,
      size: 0.7 + 0.6 * next(),
      lod: 2,
    });
  }

  const trees = new THREE.Group();
  trees.name = "Trees";
  groves.forEach((g, i) => {
    if (g.length > 0) trees.add(plantSpecies(acacias[i]!, g, `Savanna acacia ${i + 1}`));
  });
  if (opts.acacias?.length) markPlantedSpeciesBorrowed(trees);
  group.add(trees);

  await yieldSetStage(opts.progressive, group, "trees");

  const hunt = new THREE.Group();
  hunt.name = "HuntingGround";
  hunt.visible = opts.hunt !== false;
  const edge: Spot[][] = acacias.map(() => []);
  const bush: Spot[][] = acacias.map(() => []);
  for (const p of jittered(
    { x: [-78, -27], z: [-34, 30] },
    (x) => lerp(4.4, 6.5, smooth(x, -40, -27)),
    (x, z) => signedFbm(x * 0.05 + 9, z * 0.05, 2) > lerp(-0.3, 0.1, smooth(x, -44, -27)),
    91,
    0.12,
  )) {
    edge[Math.floor(next() * acacias.length)]!.push({
      x: p.x,
      y: savannaGroundHeight(p.x, p.z) - 0.1,
      z: p.z,
      turn: next() * 6.28,
      size: 0.42 + 0.78 * next() ** 1.3,
      lod: p.x > -45 ? 0 : 1,
    });
  }
  for (const p of jittered(
    { x: [-70, -21], z: [-26, 22] },
    () => 2.6,
    (x, z) => signedFbm(x * 0.09 + 3, z * 0.09 + 5, 2) > lerp(-0.12, 0.16, smooth(x, -42, -22)),
    17,
    0.2,
  )) {
    const size = 0.17 + 0.2 * next();
    bush[Math.floor(next() * acacias.length)]!.push({
      x: p.x,
      y: savannaGroundHeight(p.x, p.z) - size * lerp(2.2, 3.6, next()),
      z: p.z,
      turn: next() * 6.28,
      size,
      lod: p.x > -36 ? 0 : 1,
      lean: 0.25,
    });
  }
  edge.forEach((g, i) => {
    if (g.length > 0) hunt.add(plantSpecies(acacias[i]!, g, `Woodland ${i + 1}`));
  });
  bush.forEach((g, i) => {
    if (g.length > 0) hunt.add(plantSpecies(acacias[i]!, g, `Bushes ${i + 1}`));
  });
  if (opts.acacias?.length) markPlantedSpeciesBorrowed(hunt);
  group.add(hunt);

  let dustHandle: KickedDustHandle | null = null;
  const dustGroup = new THREE.Group();
  dustGroup.name = "DustSlot";
  if (opts.dust) {
    const kicks: readonly DustKick[] = Array.isArray(opts.dust)
      ? opts.dust
      : [
          { at: [0, savannaGroundHeight(0, 0), 0], born: 0.1, way: [-1, 0, 0] },
          { at: [-1.8, savannaGroundHeight(-1.8, 0.2), 0.2], born: 0.25, way: [-1, 0, 0] },
          { at: [-3.5, savannaGroundHeight(-3.5, -0.1), -0.1], born: 0.4, way: [-1, 0, 0] },
        ];
    dustHandle = createKickedDust({ kicks, color: "#c9a878" });
    disposables.push(dustHandle);
    dustGroup.add(dustHandle.group);
  }
  group.add(dustGroup);

  const anchors: Record<SavannaPlainsAnchor, SetAnchor> = {
    rivalsCenter: { pos: new THREE.Vector3(0, savannaGroundHeight(0, 0), 0), yaw: 0 },
    lionFight: { pos: new THREE.Vector3(1.29, savannaGroundHeight(1.29, 0), 0), yaw: -Math.PI / 2 },
    rivalFight: { pos: new THREE.Vector3(-1.29, savannaGroundHeight(-1.29, 0), 0), yaw: Math.PI / 2 },
    huntStart: { pos: new THREE.Vector3(0.2, savannaGroundHeight(0.2, 0), 0), yaw: -Math.PI / 2 },
    herdSpot: { pos: new THREE.Vector3(-15, savannaGroundHeight(-15, 0), 0), yaw: 0.2 },
    woodlandEdge: { pos: new THREE.Vector3(-32, savannaGroundHeight(-32, 0), 0), yaw: Math.PI / 2 },
  };

  const parts: Record<SavannaPlainsPart, THREE.Object3D> = {
    ground: ground.mesh,
    grass,
    trees,
    hunt,
    dust: dustGroup,
  };

  const recommendedLights: readonly SetLightHint[] = [
    {
      name: "SavannaGoldKey",
      kind: "spot",
      pos: new THREE.Vector3(-11.3, 8.2, 14.5),
      target: new THREE.Vector3(0, 0, -0.6),
      color: "#ffdcae",
      intensity: 5.8,
      angle: 0.9,
      castShadow: true,
    },
    {
      name: "SavannaHuntLowSun",
      kind: "spot",
      pos: new THREE.Vector3(5.8, 6.5, 17.9),
      target: new THREE.Vector3(-8.2, 0.4, 0),
      color: "#ffc98a",
      intensity: 7.0,
      angle: 0.95,
      castShadow: true,
    },
    {
      name: "SavannaHuntBounce",
      kind: "area",
      pos: new THREE.Vector3(-8.2, 0.5, 0),
      target: new THREE.Vector3(-8.2, 4.0, 0),
      color: "#c79d6c",
      intensity: 1.7,
      size: [14, 14],
    },
  ];

  const setShadowBounds: SavannaPlainsSetHandle["setShadowBounds"] = (centerOrCx, reachOrCz, reachArg) => {
    ground.setShadowBounds(centerOrCx, reachOrCz, reachArg);
    tallSpecies.setShadowBounds(centerOrCx, reachOrCz, reachArg);
    lowSpecies.setShadowBounds(centerOrCx, reachOrCz, reachArg);
  };

  return {
    group,
    bounds,
    anchors,
    parts,
    recommendedLights,
    lightingPresetIds: ["savanna", "savannaHunt"],
    ground,
    dust: dustHandle,
    heightAt: savannaGroundHeight,
    setDrought: (value: number) => {
      const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
      sharedUniforms.uDrought.value = clamped;
      ground.setDrought(clamped);
      tallSpecies.setDrought(clamped);
      lowSpecies.setDrought(clamped);
    },
    setWind: (value: number) => {
      const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
      sharedUniforms.uWind.value = safe;
      tallSpecies.setWind(safe);
      lowSpecies.setWind(safe);
    },
    tread: (feet) => {
      tallSpecies.tread(feet);
      lowSpecies.tread(feet);
    },
    setShadowBounds,
    update: (t: number) => {
      sharedUniforms.uTime.value = t;
      tallSpecies.update(t);
      lowSpecies.update(t);
      for (const sp of ownedSpecies) sp.update(t, sharedUniforms.uWind.value);
      dustHandle?.update(t);
    },
    dispose: cleanup,
  };
  } catch (err) {
    group.removeFromParent();
    cleanup();
    throw err;
  }
}
