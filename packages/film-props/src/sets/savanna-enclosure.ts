import { loadModel } from "film-stage/assets";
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

import { pbrConcrete, pbrMetal } from "../materials";
import {
  createChainFence,
  createEnclosureBin,
  createFelledLog,
  createGardenHose,
  createRawSteak,
  createWaterJet,
  type ChainFenceHandle,
  type EnclosureBinHandle,
  type GardenHoseHandle,
  type RawSteakHandle,
  type WaterJetHandle,
} from "../outdoor-kit";
import {
  type AssetRecommendation,
  cloneBorrowedModel,
  createRng,
  disposeObject3D,
  mountOrFallback,
  shadowed,
  tryLoadOptionalSurface,
  yieldSetStage,
} from "../shared";
import type { SetAnchor, SetHandle, SetLightHint, SetProgressiveOptions } from "./types";

export const SAVANNA_ENCLOSURE_ASSETS: readonly AssetRecommendation[] = [
  { slot: "soil", id: "polyhaven:red_laterite_soil_stones", license: "CC0 1.0", note: "2k stony red laterite enclosure soil" },
  { slot: "cover", id: "polyhaven:withered_grass", license: "CC0 1.0", note: "2k enclosure ground grass cover" },
  { slot: "bark", id: "polyhaven:bark_willow", license: "CC0 1.0", note: "2k acacia trunk bark" },
  { slot: "concrete", id: "polyhaven:concrete_floor_02", license: "CC0 1.0", note: "1k/2k fence curb concrete" },
  { slot: "boulder", id: "polyhaven:namaqualand_boulder_04", license: "CC0 1.0", note: "1k --slim enclosure boulder" },
  { slot: "slab", id: "polyhaven:namaqualand_boulder_02", license: "CC0 1.0", note: "1k --slim flat boulder slab" },
  { slot: "trunk", id: "polyhaven:dead_tree_trunk_02", license: "CC0 1.0", note: "1k --slim fallen dead trunk" },
  { slot: "bucket", id: "sketchfab:d9e6ece6e7e84597bef214ce3b289acd", license: "CC BY 4.0", note: "Galvanized steel bucket (--slim)" },
  { slot: "steak", id: "sketchfab:7239ceff0bbf4510afe08656553978e0", license: "CC BY 4.0", note: "Raw steak slab (--slim)" },
  { slot: "sky", id: "polyhaven:kloofendal_48d_partly_cloudy_puresky", license: "CC0 1.0", note: "4k partly cloudy day sky" },
];

export type SavannaEnclosureAnchor =
  | "lionRest"
  | "keeperGate"
  | "bucket"
  | "steak"
  | "hoseNozzle"
  | "boulders";

export type SavannaEnclosurePart =
  | "ground"
  | "fence"
  | "grass"
  | "trees"
  | "boulders"
  | "bucket"
  | "bin"
  | "hose"
  | "waterJet"
  | "steak";

export interface SavannaEnclosureModels {
  boulder?: THREE.Object3D | null;
  slab?: THREE.Object3D | null;
  trunk?: THREE.Object3D | null;
  bucket?: THREE.Object3D | null;
  steak?: THREE.Object3D | null;
}

export interface SavannaEnclosureSurfaces {
  concrete?: THREE.Material;
  bark?: THREE.MeshStandardMaterial | { map?: THREE.Texture | null; normalMap?: THREE.Texture | null };
}

export interface SavannaEnclosureGroundOptions {
  texturePrefix?: string;
  soil?: TerrainLayerSpec;
  cover?: TerrainLayerSpec;
}

export interface SavannaEnclosureSetOptions {
  assetsBase?: string;
  models?: SavannaEnclosureModels;
  surfaces?: SavannaEnclosureSurfaces;
  ground?: SavannaEnclosureGroundOptions;
  acacias?: readonly Species[];
  hose?: boolean;
  waterJet?: boolean;
  steak?: boolean;
  damp?: number;
  drought?: number;
  wind?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  seed?: number;
  progressive?: SetProgressiveOptions;
}

export interface SavannaEnclosureSetHandle extends SetHandle<SavannaEnclosureAnchor, SavannaEnclosurePart> {
  recommendedLights: readonly SetLightHint[];
  update: (t: number) => void;
  ground: BiasedGroundHandle;
  fence: ChainFenceHandle;
  bin: EnclosureBinHandle;
  hose: GardenHoseHandle | null;
  waterJet: WaterJetHandle | null;
  steakHandle: RawSteakHandle | null;
  lightingPresetIds: readonly ["enclosure", "enclosureHarsh"];
  heightAt: (x: number, z: number) => number;
  grassAt: (x: number, z: number) => number;
  setShadowBounds: (
    centerOrCx: number | readonly [number, number, number] | THREE.Vector3,
    reachOrCz?: number,
    reachArg?: number,
  ) => void;
  setDamp: (value: number) => void;
  setDrought: (value: number) => void;
  setWind: (value: number) => void;
  setGateOpen: (rad: number) => void;
  tread: (feet: readonly (readonly [x: number, z: number, press: number, reach: number])[]) => void;
}

const GATE = { z: 0.35, width: 1.2, height: 2.25 } as const;
const PATH = { in: -3.3, out: -0.1 } as const;
const TREE = { x: -9.6, z: -7.2 } as const;
const GREEN = { base: "#324a1a", tip: "#7c9440", straw: "#c3a867", dry: 0.1, through: "#c6d452" } as const;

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

function cloneNativeModel(
  src: THREE.Object3D,
  at: readonly [number, number, number],
  turn: number,
  size: number,
  name: string,
): THREE.Object3D {
  const obj = cloneBorrowedModel(src);
  obj.name = name;
  obj.position.set(at[0], at[1], at[2]);
  obj.rotation.y = turn;
  obj.scale.multiplyScalar(size);
  return shadowed(obj);
}

function markPlantedSpeciesBorrowed(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.userData.borrowedGeometry = true;
      obj.userData.borrowedMaterial = true;
    }
  });
}

const farFromYard = (x: number, z: number): number => Math.hypot(x + 4, z);

export function enclosureGroundHeight(x: number, z: number): number {
  const d = farFromYard(x, z);
  const path = smooth(x, PATH.in - 0.6, PATH.in + 0.3);
  return (
    signedFbm(x * 0.35, z * 0.35, 3) * 0.05 * (1 - path * 0.8) +
    signedFbm(x * 0.03 + 4, z * 0.03, 3) * 1.6 * smooth(d, 22, 90) +
    smooth(d, 120, 420) * (signedFbm(x * 0.006, z * 0.006, 3) * 24 + 4)
  );
}

export function enclosureGrassAt(x: number, z: number): number {
  const ragged = signedFbm(x * 0.9, z * 0.9, 3) * 0.7;
  const inner = smooth(x + ragged, PATH.in + 0.25, PATH.in - 0.75);
  const outer = smooth(x + ragged, 3.1, 4.1);
  const bare = smooth(signedFbm(x * 0.12 + 20, z * 0.12 + 3, 3), 0.22, 0.42) * smooth(farFromYard(x, z), 5, 9);
  const trunk = smooth(Math.hypot(x - TREE.x, z - TREE.z), 1.1, 2.6);
  const overgrown = smooth(farFromYard(x, z) + ragged * 14, 42, 74);
  return Math.max(inner, outer, overgrown) * (1 - bare * 0.85) * trunk;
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
    diff[p + 1] = Math.max(0, Math.min(255, Math.round(baseRgb[1] + n * 0.85)));
    diff[p + 2] = Math.max(0, Math.min(255, Math.round(baseRgb[2] + n * 0.7)));
    diff[p + 3] = 255;
    norm[p] = Math.round(128 + (rng() - 0.5) * 28);
    norm[p + 1] = Math.round(128 + (rng() - 0.5) * 28);
    norm[p + 2] = 248;
    norm[p + 3] = 255;
    arm[p] = Math.round(230 + (rng() - 0.5) * 35);
    arm[p + 1] = Math.round(215 + (rng() - 0.5) * 30);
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

function makeProceduralBoulder(radius: number, flatY: number, seed: number, color: string): THREE.Group {
  const rng = createRng(seed);
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const n = 0.82 + 0.34 * (0.5 + 0.5 * signedFbm(vx * 1.9 + seed, vz * 1.9 - seed, 2));
    pos.setXYZ(i, vx * n, vy * flatY * (0.85 + 0.25 * rng()), vz * n);
  }
  geo.computeVertexNormals();
  const mat = pbrConcrete({ color, roughness: 0.92, resolution: 128, seed });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = radius * flatY * 0.45;
  const g = new THREE.Group();
  g.add(mesh);
  return shadowed(g);
}

function makeProceduralBucket(): THREE.Group {
  const g = new THREE.Group();
  g.name = "GalvanizedBucket";
  const steel = pbrMetal({ color: "#9da4aa", metalness: 0.8, roughness: 0.38, resolution: 128 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.34, 20, 1, true), steel);
  body.material.side = THREE.DoubleSide;
  body.position.y = 0.17;
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.13, 20).rotateX(-Math.PI / 2), steel);
  bottom.position.y = 0.01;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.008, 8, 24).rotateX(Math.PI / 2), steel);
  rim.position.y = 0.34;
  const bail = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.004, 6, 20, Math.PI), steel);
  bail.position.y = 0.33;
  bail.rotation.x = 0.35;
  g.add(body, bottom, rim, bail);
  return shadowed(g);
}

async function tryLoadOptionalModel(base: string | undefined, rel: string, name: string): Promise<THREE.Object3D | null> {
  if (base === undefined) return null;
  try {
    return await loadModel(joinAssetUrl(base, rel), name);
  } catch {
    return null;
  }
}

export async function createSavannaEnclosureSet(
  opts: SavannaEnclosureSetOptions = {},
): Promise<SavannaEnclosureSetHandle> {
  const seed = opts.seed ?? 12;
  const group = new THREE.Group();
  group.name = "SavannaEnclosureSet";
  const bounds = new THREE.Box3(new THREE.Vector3(-24, -0.5, -24), new THREE.Vector3(24, 14, 24));
  group.userData.framingBounds = bounds;

  const ownedTextures: THREE.Texture[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const ownedModels: THREE.Object3D[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const shadowCenter = new THREE.Vector3(-3.3, 0, 0);
  if (opts.shadowCenter instanceof THREE.Vector3) shadowCenter.copy(opts.shadowCenter);
  else if (opts.shadowCenter) shadowCenter.set(opts.shadowCenter[0], opts.shadowCenter[1], opts.shadowCenter[2]);
  const shadowReach = opts.shadowReach ?? 9;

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

  let fence: ChainFenceHandle | null = null;
  const cleanup = () => {
    fence?.dispose();
    for (const d of disposables) d.dispose();
    for (const tex of ownedTextures) tex.dispose();
    for (const mat of ownedMaterials) mat.dispose();
    for (const model of ownedModels) disposeObject3D(model);
    disposeObject3D(group, {
      skipMaterials: [opts.surfaces?.concrete].filter((m): m is THREE.Material => Boolean(m)),
    });
  };

  try {
  const soilSpec: TerrainLayerSpec = opts.ground?.soil ?? {
    tile: 2.4,
    tint: "#d2c3b0",
    gain: 1.12,
    normal: 1.1,
    ...(canLoadGroundFromDisk
      ? { folder: "red_laterite_soil_stones" }
      : { textures: makeProceduralLayerTextures([162, 108, 82], 32, seed + 101, ownedTextures) }),
  };

  const coverSpec: TerrainLayerSpec = opts.ground?.cover ?? {
    tile: 2.2,
    tint: "#a9a262",
    gain: 0.9,
    ...(canLoadGroundFromDisk
      ? { folder: "withered_grass" }
      : { textures: makeProceduralLayerTextures([118, 128, 68], 26, seed + 102, ownedTextures) }),
  };

  const [concreteLoaded, barkLoaded, boulderLoaded, slabLoaded, trunkLoaded, bucketLoaded, steakLoaded] =
    await Promise.all([
      opts.surfaces?.concrete ? Promise.resolve(null) : tryLoadOptionalSurface(opts.assetsBase, "textures/concrete_floor_02/", ownedTextures),
      opts.surfaces?.bark ? Promise.resolve(null) : tryLoadOptionalSurface(opts.assetsBase, "textures/bark_willow/", ownedTextures),
      opts.models?.boulder !== undefined
        ? Promise.resolve(null)
        : tryLoadOptionalModel(opts.assetsBase, "models/namaqualand_boulder_04/namaqualand_boulder_04_1k.gltf", "Boulder"),
      opts.models?.slab !== undefined
        ? Promise.resolve(null)
        : tryLoadOptionalModel(opts.assetsBase, "models/namaqualand_boulder_02/namaqualand_boulder_02_1k.gltf", "BoulderSlab"),
      opts.models?.trunk !== undefined
        ? Promise.resolve(null)
        : tryLoadOptionalModel(opts.assetsBase, "models/dead_tree_trunk_02/dead_tree_trunk_02_1k.gltf", "DeadTrunk"),
      opts.models?.bucket !== undefined
        ? Promise.resolve(null)
        : tryLoadOptionalModel(opts.assetsBase, "models/bucket.glb", "Bucket"),
      opts.models?.steak !== undefined
        ? Promise.resolve(null)
        : tryLoadOptionalModel(opts.assetsBase, "models/steak.glb", "Steak"),
    ]);

  if (concreteLoaded) ownedMaterials.push(concreteLoaded);
  if (barkLoaded) ownedMaterials.push(barkLoaded);
  if (boulderLoaded) ownedModels.push(boulderLoaded);
  if (slabLoaded) ownedModels.push(slabLoaded);
  if (trunkLoaded) ownedModels.push(trunkLoaded);
  if (bucketLoaded) ownedModels.push(bucketLoaded);
  if (steakLoaded) ownedModels.push(steakLoaded);

  const ground = await createBiasedGround({
    name: "Enclosure",
    xs: axisSteps(-420, 320, [[-10, 2]], 0.22, 0.075),
    zs: axisSteps(-420, 160, [[-8, 8]], 0.22, 0.075),
    heightAt: enclosureGroundHeight,
    coverAt: (x, z) => enclosureGrassAt(x, z) * 0.9,
    wetAt: (x, z) => smooth(Math.hypot((x + 2.6) * 0.8, z + 0.1), 2.5, 0.9),
    soil: soilSpec,
    cover: coverSpec,
    distant: { color: "#6f7638", from: 130 },
    damp: opts.damp ?? 0,
    drought: opts.drought ?? 0,
    shadowCenter: sharedUniforms.uShadowCentre.value,
    shadowReach,
    texturePrefix,
  });
  disposables.push(ground);
  group.add(ground.mesh);

  await yieldSetStage(opts.progressive, group, "ground");

  const concreteMat = opts.surfaces?.concrete ?? concreteLoaded ?? undefined;
  const liveFence = createChainFence({
    from: -96,
    to: 42,
    height: 3.1,
    postSpacing: 3,
    gate: GATE,
    barbedWire: true,
    barbedDistanceThickening: true,
    curb: true,
    curbBottomY: -0.07,
    embed: 0.1,
    concreteMaterial: concreteMat,
  });
  fence = liveFence;
  group.add(liveFence.group);

  await yieldSetStage(opts.progressive, group, "fence");

  const next = createLcg(seed);
  const tallSpecies: GrassFieldLODSpecies = createGrassFieldLOD(
    { blades: 54, tall: [0.28, 0.78], wide: 0.0034, spread: 0.1, bend: 0.75, seeds: 4, seed: 3 },
    GREEN,
    { name: "EnclosureTallGrass", sharedUniforms },
  );
  const lowSpecies: GrassFieldLODSpecies = createGrassFieldLOD(
    { blades: 46, tall: [0.1, 0.34], wide: 0.003, spread: 0.13, bend: 0.9, seeds: 0, seed: 8 },
    { ...GREEN, dry: 0.2 },
    { name: "EnclosureShortGrass", sharedUniforms },
  );
  disposables.push(tallSpecies, lowSpecies);

  const tallSpots: Spot[] = [];
  const lowSpots: Spot[] = [];
  const makeSpot = (x: number, z: number, lod: number, size: number, lean = 0.1): Spot => ({
    x,
    y: enclosureGroundHeight(x, z),
    z,
    turn: next() * 6.283,
    size,
    lod,
    lean,
  });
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
      (x, z) => keep(farFromYard(x, z)) && Math.abs(x) > 0.2 && enclosureGrassAt(x, z) > 0.25 + 0.5 * next(),
      patchSeed,
      per,
    )) {
      const clump = signedFbm(p.x * 0.6 + 2, p.z * 0.6, 3);
      const big = 0.62 + 0.62 * next() + clump * 0.5;
      const grazed = smooth(Math.hypot((p.x + 6) * 0.62, p.z + 0.4), 3.4, 2);
      if (next() < 0.36 - clump * 0.9 + grazed && lod < 2) {
        lowSpots.push(makeSpot(p.x, p.z, lod, big + 0.2));
      } else {
        tallSpots.push(makeSpot(p.x, p.z, lod, big * lerp(0.75, 1.05, enclosureGrassAt(p.x, p.z)), 0.16));
      }
    }
  };
  placeGrass({ x: [-16, 10], z: [-12, 11] }, 0.15, 0, 30, 5, (d) => d < 11);
  await yieldSetStage(opts.progressive, group, "grass-near");
  placeGrass({ x: [-44, 38], z: [-46, 34] }, 0.3, 1, 8, 6, (d) => d >= 10.5 && d < 36);
  await yieldSetStage(opts.progressive, group, "grass-mid");
  placeGrass({ x: [-160, 110], z: [-170, 70] }, 0.72, 2, 1.6, 7, (d) => d >= 34 && d < 165);

  const grass = new THREE.Group();
  grass.name = "Grass";
  const tallField: SownGrassField = sowGrassField(tallSpecies, tallSpots, "Tall grass");
  const lowField: SownGrassField = sowGrassField(lowSpecies, lowSpots, "Short grass");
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

  const treeSpots: [number, number, number, number, number, number][] = [
    [0, TREE.x, TREE.z, 0.6, 1, 0],
    [1, 9.5, -2.2, 2.1, 1, 0],
    [2, 12.5, 4.6, 0.4, 1.02, 0],
    [1, 10.5, -10, 4.2, 1.05, 0],
    [1, 15, 11, 1.4, 1, 1],
    [0, 14, -19, 3.1, 1, 1],
    [2, -21, -15, 3.3, 0.9, 1],
    [1, -17, 2, 1.3, 0.9, 1],
    [1, 24, -6, 5, 1.1, 1],
    [0, 26, 6, 2, 1, 1],
  ];
  const groveCount = Math.max(1, Math.min(3, acacias.length));
  const groves: Spot[][] = Array.from({ length: groveCount }, () => []);
  for (const [kind, x, z, turn, size, lod] of treeSpots) {
    groves[kind % groveCount]!.push({ x, y: enclosureGroundHeight(x, z) - 0.06, z, turn, size, lod });
  }
  for (const p of jittered(
    { x: [-330, 260], z: [-360, 120] },
    (x, z) => lerp(16, 9, smooth(farFromYard(x, z), 60, 300)),
    (x, z) => farFromYard(x, z) > 40 && Math.abs(x) > 7 && signedFbm(x * 0.012 + 5, z * 0.012, 2) > -0.12,
    31,
    0.012,
  )) {
    groves[Math.floor(next() * groveCount)]!.push({
      x: p.x,
      y: enclosureGroundHeight(p.x, p.z) - 0.1,
      z: p.z,
      turn: next() * 6.28,
      size: 0.7 + 0.5 * next(),
      lod: farFromYard(p.x, p.z) < 60 ? 1 : 2,
    });
  }
  const trees = new THREE.Group();
  trees.name = "Trees";
  groves.forEach((g, i) => {
    if (g.length > 0) trees.add(plantSpecies(acacias[i]!, g, `Acacia ${i + 1}`));
  });
  if (opts.acacias?.length) markPlantedSpeciesBorrowed(trees);
  group.add(trees);

  await yieldSetStage(opts.progressive, group, "trees");

  const boulders = new THREE.Group();
  boulders.name = "Boulders";
  const boulderSrc = opts.models?.boulder ?? boulderLoaded ?? null;
  const slabSrc = opts.models?.slab ?? slabLoaded ?? null;
  const trunkSrc = opts.models?.trunk ?? trunkLoaded ?? null;

  const boulderA = boulderSrc
    ? cloneNativeModel(boulderSrc, [-6.9, enclosureGroundHeight(-6.9, -8.6) - 0.12, -8.6], 0.7, 0.62, "BoulderA")
    : mountOrFallback(
        null,
        { height: 1.178, position: [-6.9, enclosureGroundHeight(-6.9, -8.6) - 0.12, -8.6], yaw: 0.7, name: "BoulderA" },
        () => makeProceduralBoulder(0.76, 0.78, seed + 1, "#7b6c5c"),
      );
  const boulderB = boulderSrc
    ? cloneNativeModel(boulderSrc, [-15, enclosureGroundHeight(-15, -12) - 0.2, -12], 3, 0.8, "BoulderB")
    : mountOrFallback(
        null,
        { height: 1.52, position: [-15, enclosureGroundHeight(-15, -12) - 0.2, -12], yaw: 3, name: "BoulderB" },
        () => makeProceduralBoulder(0.92, 0.82, seed + 2, "#746555"),
      );
  const slabObj = slabSrc
    ? cloneNativeModel(slabSrc, [-11.8, enclosureGroundHeight(-11.8, -5.2) - 0.1, -5.2], 2.2, 0.8, "BoulderSlab")
    : mountOrFallback(
        null,
        { height: 0.704, position: [-11.8, enclosureGroundHeight(-11.8, -5.2) - 0.1, -5.2], yaw: 2.2, name: "BoulderSlab" },
        () => makeProceduralBoulder(0.84, 0.42, seed + 3, "#817263"),
      );
  const deadTrunk = trunkSrc
    ? cloneNativeModel(trunkSrc, [-7.3, enclosureGroundHeight(-7.3, -1.75) - 0.05, -1.75], 1.45, 0.5, "DeadTrunk")
    : mountOrFallback(
        null,
        { height: 0.53, position: [-7.3, enclosureGroundHeight(-7.3, -1.75) - 0.05, -1.75], yaw: 1.45, name: "DeadTrunk" },
        () => {
          const h = createFelledLog({ length: 2.03, radius: 0.265, barkColor: "#635345", seed: seed + 4 });
          disposables.push(h);
          return h.group;
        },
      );
  boulders.add(boulderA, boulderB, slabObj, deadTrunk);
  group.add(boulders);

  const bucketSrc = opts.models?.bucket ?? bucketLoaded ?? null;
  const bucket = mountOrFallback(
    bucketSrc,
    { height: 0.36, position: [0.75, enclosureGroundHeight(0.75, 1.75) - 0.005, 1.75], yaw: 0.8, name: "Bucket" },
    makeProceduralBucket,
  );
  group.add(bucket);

  const bin = createEnclosureBin({ embed: 0.02 });
  bin.group.position.set(1.1, enclosureGroundHeight(1.1, -3.4), -3.4);
  disposables.push(bin);
  group.add(bin.group);

  const hoseAim = new THREE.Vector3(-4.2, 0.9, 0.0);
  let hoseHandle: GardenHoseHandle | null = null;
  const hoseGroup = new THREE.Group();
  hoseGroup.name = "HoseSlot";
  if (opts.hose !== false) {
    hoseHandle = createGardenHose({
      bumpScale: 0.6,
      spots: [
        [3.4, enclosureGroundHeight(3.4, 2.8) + 0.04, 2.8],
        [1.7, enclosureGroundHeight(1.7, 1.9) + 0.04, 1.9],
        [0.1, enclosureGroundHeight(0.1, 0.9) + 0.04, 0.9],
        [-0.9, enclosureGroundHeight(-0.9, -0.5) + 0.85, -0.5],
      ],
      aim: hoseAim,
    });
    disposables.push(hoseHandle);
    hoseGroup.add(hoseHandle.group);
  }
  group.add(hoseGroup);

  let waterJetHandle: WaterJetHandle | null = null;
  const waterJetGroup = new THREE.Group();
  waterJetGroup.name = "WaterJetSlot";
  if (opts.waterJet) {
    waterJetHandle = createWaterJet({
      from: hoseHandle ? hoseHandle.tip : new THREE.Vector3(-0.9, 0.9, -0.5),
      to: hoseAim,
    });
    waterJetHandle.update(0.5, hoseHandle ? { from: hoseHandle.tip, to: hoseAim } : undefined);
    disposables.push(waterJetHandle);
    waterJetGroup.add(waterJetHandle.group);
  }
  group.add(waterJetGroup);

  let steakHandle: RawSteakHandle | null = null;
  const steakGroup = new THREE.Group();
  steakGroup.name = "SteakSlot";
  if (opts.steak !== false) {
    steakHandle = createRawSteak({ count: 1, model: opts.models?.steak ?? steakLoaded ?? null });
    const s = steakHandle.each[0]!;
    s.position.set(-3.42, enclosureGroundHeight(-3.42, 0.42) + 0.035, 0.42);
    s.rotation.y = 0.36;
    disposables.push(steakHandle);
    steakGroup.add(steakHandle.group);
  }
  group.add(steakGroup);

  const anchors: Record<SavannaEnclosureAnchor, SetAnchor> = {
    lionRest: { pos: new THREE.Vector3(-4.68, enclosureGroundHeight(-4.68, 0.04), 0.04), yaw: Math.PI / 2 },
    keeperGate: { pos: new THREE.Vector3(0, enclosureGroundHeight(0, GATE.z), GATE.z), yaw: -Math.PI / 2 },
    bucket: { pos: new THREE.Vector3(0.75, enclosureGroundHeight(0.75, 1.75), 1.75), yaw: 0.8 },
    steak: { pos: new THREE.Vector3(-3.42, enclosureGroundHeight(-3.42, 0.42) + 0.035, 0.42), yaw: 0.36 },
    hoseNozzle: {
      pos: hoseHandle
        ? hoseHandle.tip.clone()
        : new THREE.Vector3(-0.9, enclosureGroundHeight(-0.9, -0.5) + 0.85, -0.5),
      yaw: -Math.PI / 2,
    },
    boulders: { pos: new THREE.Vector3(-6.9, enclosureGroundHeight(-6.9, -8.6), -8.6), yaw: 0.7 },
  };

  const parts: Record<SavannaEnclosurePart, THREE.Object3D> = {
    ground: ground.mesh,
    fence: fence.group,
    grass,
    trees,
    boulders,
    bucket,
    bin: bin.group,
    hose: hoseGroup,
    waterJet: waterJetGroup,
    steak: steakGroup,
  };

  const recommendedLights: readonly SetLightHint[] = [
    {
      name: "EnclosureMorningSun",
      kind: "spot",
      pos: new THREE.Vector3(-12.5, 10.5, 13.8),
      target: new THREE.Vector3(-3.3, 0, 0),
      color: "#ffd9a6",
      intensity: 6.4,
      angle: 0.9,
      castShadow: true,
    },
    {
      name: "EnclosureHarshRake",
      kind: "spot",
      pos: new THREE.Vector3(5.2, 16.5, 14.3),
      target: new THREE.Vector3(-3.0, 0.6, 0),
      color: "#ffd9a6",
      intensity: 7.6,
      angle: 0.85,
      castShadow: true,
    },
    {
      name: "EnclosureGroundBounce",
      kind: "area",
      pos: new THREE.Vector3(-3.3, 0.4, 0),
      target: new THREE.Vector3(-3.3, 3.0, 0),
      color: "#bd9478",
      intensity: 1.09,
      size: [10, 10],
    },
  ];

  const setShadowBounds: SavannaEnclosureSetHandle["setShadowBounds"] = (centerOrCx, reachOrCz, reachArg) => {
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
    lightingPresetIds: ["enclosure", "enclosureHarsh"],
    ground,
    fence: liveFence,
    bin,
    hose: hoseHandle,
    waterJet: waterJetHandle,
    steakHandle,
    heightAt: enclosureGroundHeight,
    grassAt: enclosureGrassAt,
    setShadowBounds,
    setDamp: (value: number) => ground.setDamp(value),
    setDrought: (value: number) => {
      ground.setDrought(value);
      tallSpecies.setDrought(value);
      lowSpecies.setDrought(value);
    },
    setWind: (value: number) => {
      const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
      sharedUniforms.uWind.value = safe;
      tallSpecies.setWind(safe);
      lowSpecies.setWind(safe);
    },
    setGateOpen: (rad: number) => liveFence.swing(rad),
    tread: (feet) => {
      tallSpecies.tread(feet);
      lowSpecies.tread(feet);
    },
    update: (t: number) => {
      sharedUniforms.uTime.value = t;
      tallSpecies.update(t);
      lowSpecies.update(t);
      for (const sp of ownedSpecies) sp.update(t, sharedUniforms.uWind.value);
      if (waterJetHandle) {
        waterJetHandle.update(t, hoseHandle ? { from: hoseHandle.tip, to: hoseAim } : undefined);
      }
    },
    dispose: cleanup,
  };
  } catch (err) {
    group.removeFromParent();
    cleanup();
    throw err;
  }
}
