import { loadModel, standModel } from "film-stage/assets";
import {
  createDistantBirdFlock,
  createEgrets,
  type DistantBirdFlockHandle,
  type EgretSpot,
  type EgretsHandle,
} from "film-stage/birds";
import {
  applySoakedBark,
  createDriftingLeaves,
  createMudLitter,
  type DriftingLeavesHandle,
  type MudLitterArea,
  type MudLitterHandle,
  type SoakedBarkHandle,
} from "film-stage/coastal-fx";
import {
  axisSteps,
  createBedTexture,
  createFoliageMaterial,
  createLayeredTerrain,
  createRiverWater,
  signedFbm,
  jittered,
  limbToward,
  loadMangroves,
  markUnderwater,
  plantSpecies,
  rootedHeight,
  smoothMin,
  tensorGrid,
  TROPICAL_GROUND_PRESETS,
  TROPICAL_WATER_PRESETS,
  type FoliageMaterialHandle,
  type LayeredTerrainHandle,
  type MangrovesHandle,
  type RiverBedData,
  type RiverWaterHandle,
  type Species,
  type Spot,
  type TerrainLayerSpec,
} from "film-stage/nature";
import * as THREE from "three";

import { createFelledLog, type FelledLogHandle } from "../outdoor-kit";
import {
  type AssetRecommendation,
  cloneBorrowedModel,
  createRng,
  disposeObject3D,
  shadowed,
  yieldSetStage,
} from "../shared";
import type { SetAnchor, SetHandle, SetLightHint, SetProgressiveOptions } from "./types";

export const MANGROVE_RIVER_ASSETS: readonly AssetRecommendation[] = [
  { slot: "mudDry", id: "polyhaven:brown_mud_03", license: "CC0 1.0", note: "2k dry riverbank mud" },
  { slot: "mudWet", id: "polyhaven:brown_mud_02", license: "CC0 1.0", note: "2k wet tidal mud" },
  { slot: "leafCover", id: "polyhaven:forest_leaves_02", license: "CC0 1.0", note: "2k under-canopy leaf litter" },
  {
    slot: "mangroves",
    id: "derived:mangrove-lods",
    license: "CC BY 4.0",
    note: "4-LOD bake of SAVIA_Colombia red-mangrove-tree + Cleo3D mangrove-tree",
  },
  {
    slot: "egret",
    id: "sketchfab:90724aa379644f95bc1542b565232fa1",
    license: "CC BY 4.0",
    note: "Great egret by Fayer Wildlife 3D",
  },
  { slot: "deadTrunk", id: "polyhaven:dead_tree_trunk_02", license: "CC0 1.0", note: "1k optional soaked driftwood trunk" },
  { slot: "skyDay", id: "polyhaven:kloofendal_48d_partly_cloudy_puresky", license: "CC0 1.0", note: "4k tropical day sky" },
  { slot: "skySunset", id: "polyhaven:belfast_sunset_puresky", license: "CC0 1.0", note: "4k sunset/dawn sky" },
];

export type MangroveRiverAnchor =
  | "captureSpot"
  | "baskHero"
  | "baskMother"
  | "baskBaby"
  | "eastBank"
  | "westBank"
  | "reunionCam";

export type MangroveRiverPart =
  | "ground"
  | "water"
  | "trees"
  | "mudLitter"
  | "driftingLeaves"
  | "egrets"
  | "birdFlock"
  | "deadTrunk";

export interface MangroveRiverModels {
  mangroveLodsUrl?: string;
  egretUrl?: string;
  deadTrunk?: THREE.Object3D | null;
}

export interface MangroveRiverGroundOptions {
  texturePrefix?: string;
  layers?: readonly [TerrainLayerSpec, TerrainLayerSpec, TerrainLayerSpec];
  wetLine?: number;
  wetDark?: number;
  gloss?: number;
  minRoughness?: number;
  shadedFog?: number;
}

export interface MangroveRiverSetOptions {
  assetsBase?: string;
  views?: readonly (THREE.Vector3 | readonly [number, number, number])[];
  models?: MangroveRiverModels;
  ground?: MangroveRiverGroundOptions;
  mangroves?: { red: Species; tall: Species };
  deadTrunk?: boolean;
  egrets?: boolean | readonly EgretSpot[];
  birdFlock?: boolean;
  mudLitter?: boolean;
  driftingLeaves?: boolean;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  wind?: number;
  seed?: number;
  progressive?: SetProgressiveOptions;
}

export interface MangroveRiverCounts {
  red: number;
  tall: number;
}

export interface MangroveRiverSetHandle extends SetHandle<MangroveRiverAnchor, MangroveRiverPart> {
  recommendedLights: readonly SetLightHint[];
  lightingPresetId: "mangroveRiver";
  update: (t: number) => void;
  setDaylight: (day01: number) => void;
  ground: LayeredTerrainHandle;
  water: RiverWaterHandle;
  bed: RiverBedData;
  counts: MangroveRiverCounts;
  heightAt: (x: number, z: number) => number;
  shoreDistanceAt: (x: number, z: number) => number;
  forestDepthAt: (x: number, z: number) => number;
  setWind: (value: number) => void;
  setSkyLight: (color: THREE.ColorRepresentation) => void;
  setShadowBounds: (
    centerOrCx: number | readonly [number, number, number] | THREE.Vector3,
    reachOrCz?: number,
    reachArg?: number,
  ) => void;
}

const HALF_WIDTH = 11;
const FRONT_ROW = 30;
const TREE_AREA = { x: [-250, 250] as const, z: [-420, 60] as const };

export const MANGROVE_OPEN_BANKS: readonly (readonly [number, number, number])[] = [
  [16, 1, 12],
  [-13, 1, 6],
  [-11.4, -58, 5.6],
];

const HERO_MANGROVES: readonly (readonly [number, number, number])[] = [
  [13.3, -7, 0.84],
  [16.1, -7.6, 0.96],
  [18.9, -6.1, 0.82],
  [13.9, -10, 0.92],
  [21.3, -8.6, 1.06],
];

const DEFAULT_EGRET_SPOTS: readonly EgretSpot[] = [
  { x: 11.75, z: -6.2, yaw: -1.9, tall: 0.92 },
  { x: -11.35, z: -6.6, yaw: 1.2, tall: 0.95 },
  { x: -11.1, z: -8.6, yaw: 2.6, tall: 0.84 },
];

const DEFAULT_LITTER_AREAS: readonly MudLitterArea[] = [
  { x: [-30, -7], z: [-72, -44] },
  { x: [10, 27], z: [-16, 6] },
  { x: [-28, -9], z: [-14, 6] },
];

const DEFAULT_VIEWS: readonly (readonly [number, number, number])[] = [
  [-11, 2, -58],
  [-14, 2, -54],
  [12, 2, 4],
  [-12, 2, 4],
  [6, 3, 12],
];

const smooth = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;

function createLcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function joinAssetUrl(base: string, rel: string): string {
  const cleanBase = base.replace(/\/+$/, "");
  const cleanRel = rel.replace(/^\/+/, "");
  return cleanBase ? `${cleanBase}/${cleanRel}` : cleanRel;
}

export function mangroveRiverX(z: number): number {
  return 16 * Math.sin((-z - 25) / 62) * smooth(-z, 20, 110);
}

function coastZ(x: number): number {
  return (
    5 +
    signedFbm(x * 0.035, 4.2, 3) * 10 * smooth(Math.abs(x), 25, 70) +
    26 * smooth(-x, 70, 130) -
    4 * smooth(x, 40, 120)
  );
}

export function mangroveShoreDistance(x: number, z: number): number {
  const wobble = signedFbm(x * 0.12, z * 0.12, 3) * 1.6;
  const side = Math.abs(x - mangroveRiverX(z)) - HALF_WIDTH - smooth(z, -6, 14) * 3;
  return smoothMin(side, coastZ(x) - z, 7) + wobble;
}

export function mangroveRiverShare(x: number, z: number): number {
  const across = x - mangroveRiverX(Math.min(z, 0));
  const tongue = 2.5 * Math.exp(-((across / 9) ** 2)) - 0.03 * Math.abs(across);
  const swirlX = x + signedFbm(x * 0.11, z * 0.11, 3) * 9;
  const swirlZ = z + signedFbm(x * 0.1 + 31, z * 0.1, 4) * 13 + signedFbm(x * 0.4, z * 0.4 + 9, 3) * 3;
  return 1 - smooth(swirlZ - tongue + 0.1 * Math.sin(swirlX * 0.5), -2.6, 1.4);
}

function mangrovePlume(x: number, z: number): number {
  const across = x - mangroveRiverX(Math.min(z, 0));
  const tongue =
    4.5 * Math.exp(-((across / 8) ** 2)) +
    signedFbm(x * 0.2 + 31, z * 0.045, 4) * 15 +
    signedFbm(x * 0.55, z * 0.13 + 9, 3) * 4;
  return 1 - smooth(z - tongue, -12, 6);
}

function mudHumps(x: number, z: number): number {
  return signedFbm(x * 0.22, z * 0.22, 4) * 0.22 + signedFbm(x * 1.3, z * 1.3, 3) * 0.05;
}

export function mangroveRiverHeight(x: number, z: number): number {
  const d = mangroveShoreDistance(x, z);
  if (d >= 0) {
    const beach = 0.62 * (1 - Math.exp(-d * 0.16)) + 0.018 * Math.max(0, d - 6);
    return beach + mudHumps(x, z) * smooth(d, 0.2, 4);
  }
  const out = -d;
  const river = mangroveRiverShare(x, z);
  const riverBed = -1.9 * (1 - Math.exp(-out * 0.13));
  const seaBed = -(0.11 * out + 0.0016 * out * out);
  return Math.max(lerp(seaBed, riverBed, river), -9) + mudHumps(x, z) * 0.35 * smooth(out, 0.3, 3);
}

export function mangroveForestDepth(x: number, z: number): number {
  let d = mangroveShoreDistance(x, z) - 2.6 - signedFbm(x * 0.2, z * 0.2, 2) * 2;
  for (const [cx, cz, r] of MANGROVE_OPEN_BANKS) {
    d = Math.min(d, Math.hypot(x - cx, z - cz) - r);
  }
  return d;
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
    diff[p + 1] = Math.max(0, Math.min(255, Math.round(baseRgb[1] + n * 0.9)));
    diff[p + 2] = Math.max(0, Math.min(255, Math.round(baseRgb[2] + n * 0.78)));
    diff[p + 3] = 255;
    norm[p] = Math.round(128 + (rng() - 0.5) * 30);
    norm[p + 1] = Math.round(128 + (rng() - 0.5) * 30);
    norm[p + 2] = 246;
    norm[p + 3] = 255;
    arm[p] = Math.round(225 + (rng() - 0.5) * 35);
    arm[p + 1] = Math.round(212 + (rng() - 0.5) * 34);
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

function markPlantedSpeciesBorrowed(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.userData.borrowedGeometry = true;
      obj.userData.borrowedMaterial = true;
    }
  });
}

function buildProceduralMangroveSpecies(
  kind: "red" | "tall",
  sharedUniforms: {
    uTime: { value: number };
    uWind: { value: number };
    uShadowCentre: { value: THREE.Vector3 };
    uShadowReach: { value: number };
    uNight?: { value: number };
    uDusk?: { value: number };
  },
  ownedGeos: THREE.BufferGeometry[],
  handles: FoliageMaterialHandle[],
): Species {
  const height = kind === "red" ? 9 : 13.7;
  const bark = createFoliageMaterial({
    name: `Procedural-${kind}-bark`,
    height,
    shaded: true,
    tint: kind === "red" ? "#7e6b54" : "#887660",
    roughness: 0.9,
    tide: { top: 1.6, dark: 0.5 },
    under: { canopy: kind === "red" ? 2.5 : 1.5, floor: 0.25 },
    shadedFog: 0.35,
    sharedUniforms,
  });
  const leaf = createFoliageMaterial({
    name: `Procedural-${kind}-leaf`,
    height,
    shaded: true,
    leaf: {
      tint: kind === "red" ? "#5d7330" : "#6b8238",
      gain: 0.95,
      through: "#a5b268",
      throughGain: 2.0,
      roughness: 0.7,
      varied: 0.75,
    },
    shadedFog: 0.35,
    sharedUniforms,
  });
  handles.push(bark, leaf);

  const bakeTreeLod = (lod: number) => {
    const radial = lod === 0 ? 7 : lod === 1 ? 5 : 4;
    const crownDetail = lod === 0 ? 1 : 0;
    const trunk = new THREE.CylinderGeometry(
      kind === "red" ? 0.14 : 0.2,
      kind === "red" ? 0.24 : 0.3,
      height * 0.62,
      radial,
      2,
    );
    trunk.translate(0, height * 0.45, 0);

    const rootCount = lod >= 2 ? 4 : 7;
    const rootGeos: THREE.BufferGeometry[] = [trunk.toNonIndexed()];
    trunk.dispose();
    for (let i = 0; i < rootCount; i++) {
      const a = (i / rootCount) * Math.PI * 2 + (kind === "tall" ? 0.4 : 0);
      const rSpan = kind === "red" ? 1.45 : 1.25;
      const arch = new THREE.CylinderGeometry(0.05, 0.08, 2.5, radial, 1);
      arch.translate(0, 1.05, 0);
      arch.rotateZ(0.46);
      arch.rotateY(a);
      arch.translate(Math.cos(a) * rSpan * 0.35, 0, Math.sin(a) * rSpan * 0.35);
      rootGeos.push(arch.toNonIndexed());
      arch.dispose();
    }
    const barkPos = rootGeos.map((g) => {
      const p = g.getAttribute("position") as THREE.BufferAttribute;
      const col = new Float32Array(p.count * 3).fill(0.75);
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      return g;
    });
    const mergedBark = mergeBuffered(barkPos);
    for (const g of rootGeos) g.dispose();

    const blobs = lod >= 2 ? 3 : 6;
    const leafGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < blobs; i++) {
      const a = (i / Math.max(1, blobs - 1)) * Math.PI * 2;
      const spread = i === 0 ? 0 : kind === "red" ? 1.65 : 2.1;
      const rad = i === 0 ? (kind === "red" ? 2.2 : 2.8) : kind === "red" ? 1.55 : 1.9;
      const g = new THREE.IcosahedronGeometry(rad, crownDetail);
      g.scale(1.15, 0.68, 1.15);
      g.translate(
        Math.cos(a) * spread,
        height * (i === 0 ? 0.86 : 0.72 + (i % 2) * 0.1),
        Math.sin(a) * spread,
      );
      const ni = g.index ? g.toNonIndexed() : g;
      if (ni !== g) g.dispose();
      const p = ni.getAttribute("position") as THREE.BufferAttribute;
      const col = new Float32Array(p.count * 3);
      for (let k = 0; k < p.count; k++) {
        const shade = THREE.MathUtils.clamp((p.getY(k) - height * 0.55) / (height * 0.45), 0.35, 1);
        col[k * 3] = shade;
        col[k * 3 + 1] = shade;
        col[k * 3 + 2] = shade;
      }
      ni.setAttribute("color", new THREE.BufferAttribute(col, 3));
      leafGeos.push(ni);
    }
    const mergedLeaf = mergeBuffered(leafGeos);
    for (const g of leafGeos) g.dispose();

    ownedGeos.push(mergedBark, mergedLeaf);
    return [
      { geometry: mergedBark, material: bark.material, depth: bark.depth },
      { geometry: mergedLeaf, material: leaf.material, depth: leaf.depth },
    ];
  };

  return [0, 1, 2, 3].map(bakeTreeLod);
}

function mergeBuffered(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  for (const p of parts) totalVerts += p.getAttribute("position").count;
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const part of parts) {
    const p = part.getAttribute("position") as THREE.BufferAttribute;
    const n = part.getAttribute("normal") as THREE.BufferAttribute;
    const c = part.getAttribute("color") as THREE.BufferAttribute | undefined;
    for (let i = 0; i < p.count; i++) {
      const idx = (offset + i) * 3;
      pos[idx] = p.getX(i);
      pos[idx + 1] = p.getY(i);
      pos[idx + 2] = p.getZ(i);
      norm[idx] = n.getX(i);
      norm[idx + 1] = n.getY(i);
      norm[idx + 2] = n.getZ(i);
      col[idx] = c ? c.getX(i) : 1;
      col[idx + 1] = c ? c.getY(i) : 1;
      col[idx + 2] = c ? c.getZ(i) : 1;
    }
    offset += p.count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return merged;
}

export const ANIMALS = { buildProceduralEgrets: "Egrets (procedural)" };

export function buildProceduralEgrets(spots: readonly EgretSpot[]): {
  group: THREE.Group;
  dispose: () => void;
} {
  const group = new THREE.Group();
  group.name = "ProceduralEgrets";
  const whiteMat = new THREE.MeshStandardMaterial({ color: "#f3f4ef", roughness: 0.65 });
  const beakMat = new THREE.MeshStandardMaterial({ color: "#d6942a", roughness: 0.45 });
  const legMat = new THREE.MeshStandardMaterial({ color: "#2b2b27", roughness: 0.7 });
  const bodyGeo = new THREE.SphereGeometry(0.11, 10, 8).scale(0.85, 0.9, 1.55);
  const neckGeo = new THREE.CylinderGeometry(0.022, 0.032, 0.34, 8);
  const headGeo = new THREE.SphereGeometry(0.042, 8, 6);
  const beakGeo = new THREE.ConeGeometry(0.015, 0.12, 6).rotateX(Math.PI / 2);
  const legGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.36, 6);

  for (const s of spots) {
    const bird = new THREE.Group();
    const scale = s.tall / 0.85;
    const body = new THREE.Mesh(bodyGeo, whiteMat);
    body.position.set(0, 0.42, 0);
    const neck = new THREE.Mesh(neckGeo, whiteMat);
    neck.position.set(0, 0.62, 0.13);
    neck.rotation.x = 0.25;
    const head = new THREE.Mesh(headGeo, whiteMat);
    head.position.set(0, 0.78, 0.19);
    const beak = new THREE.Mesh(beakGeo, beakMat);
    beak.position.set(0, 0.77, 0.27);
    const leftLeg = new THREE.Mesh(legGeo, legMat);
    leftLeg.position.set(-0.04, 0.18, 0);
    const rightLeg = new THREE.Mesh(legGeo, legMat);
    rightLeg.position.set(0.04, 0.18, 0);
    bird.add(body, neck, head, beak, leftLeg, rightLeg);
    bird.scale.setScalar(scale);
    bird.position.set(s.x, mangroveRiverHeight(s.x, s.z) - 0.01, s.z);
    bird.rotation.y = s.yaw;
    shadowed(bird);
    group.add(bird);
  }
  markUnderwater(group);

  return {
    group,
    dispose() {
      group.removeFromParent();
      bodyGeo.dispose();
      neckGeo.dispose();
      headGeo.dispose();
      beakGeo.dispose();
      legGeo.dispose();
      whiteMat.dispose();
      beakMat.dispose();
      legMat.dispose();
    },
  };
}

function writeShadowBounds(
  centerTarget: THREE.Vector3,
  reachUniform: { value: number },
  centerOrCx: number | readonly [number, number, number] | THREE.Vector3,
  reachOrCz?: number,
  reachArg?: number,
): void {
  if (typeof centerOrCx === "number") {
    if (reachOrCz !== undefined && Number.isFinite(reachOrCz)) {
      centerTarget.set(centerOrCx, 0, reachOrCz);
    }
    if (reachArg !== undefined && Number.isFinite(reachArg) && reachArg > 0) {
      reachUniform.value = reachArg;
    }
    return;
  }
  if (centerOrCx instanceof THREE.Vector3) {
    centerTarget.copy(centerOrCx);
  } else {
    centerTarget.set(centerOrCx[0], centerOrCx[1], centerOrCx[2]);
  }
  if (reachOrCz !== undefined && Number.isFinite(reachOrCz) && reachOrCz > 0) {
    reachUniform.value = reachOrCz;
  }
}

export async function createMangroveRiverSet(
  opts: MangroveRiverSetOptions = {},
): Promise<MangroveRiverSetHandle> {
  const seed = opts.seed ?? 5;
  const group = new THREE.Group();
  group.name = "MangroveRiverSet";
  const bounds = new THREE.Box3(
    new THREE.Vector3(-42, -2.5, -80),
    new THREE.Vector3(42, 18, 36),
  );
  group.userData.framingBounds = bounds;

  const ownedTextures: THREE.Texture[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const foliageHandles: FoliageMaterialHandle[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const shadowCenter = new THREE.Vector3(-11.3, 0, -58);
  if (opts.shadowCenter instanceof THREE.Vector3) shadowCenter.copy(opts.shadowCenter);
  else if (opts.shadowCenter) shadowCenter.set(opts.shadowCenter[0], opts.shadowCenter[1], opts.shadowCenter[2]);
  const shadowReach = opts.shadowReach ?? 13;

  const sharedUniforms = {
    uTime: { value: 0 },
    uWind: { value: opts.wind ?? 1 },
    uShadowCentre: { value: shadowCenter.clone() },
    uShadowReach: { value: shadowReach },
    uNight: { value: 0 },
    uDusk: { value: 0 },
  };

  let mangrovesHandle: MangrovesHandle | null = null;
  let mudLitterHandle: MudLitterHandle | null = null;
  let leavesHandle: DriftingLeavesHandle | null = null;
  let egretsHandle: EgretsHandle | { group: THREE.Group; dispose: () => void } | null = null;
  let birdFlockHandle: DistantBirdFlockHandle | null = null;
  let deadTrunkFelled: FelledLogHandle | null = null;
  let deadTrunkSoaked: SoakedBarkHandle | null = null;
  let disposed = false;

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    birdFlockHandle?.dispose();
    egretsHandle?.dispose();
    leavesHandle?.dispose();
    mudLitterHandle?.dispose();
    deadTrunkSoaked?.dispose();
    deadTrunkFelled?.dispose();
    mangrovesHandle?.dispose();
    for (const fh of foliageHandles) fh.dispose();
    for (const d of disposables) d.dispose();
    for (const g of ownedGeometries) g.dispose();
    for (const t of ownedTextures) t.dispose();
    disposeObject3D(group);
    group.removeFromParent();
  };

  try {
    const viewVectors = (opts.views?.length ? opts.views : DEFAULT_VIEWS).map((v) =>
      v instanceof THREE.Vector3 ? v : new THREE.Vector3(v[0], v[1], v[2]),
    );
    const texturePrefix =
      opts.ground?.texturePrefix ??
      (opts.assetsBase !== undefined ? joinAssetUrl(opts.assetsBase, "textures") : undefined);
    const canLoadGroundFromDisk = texturePrefix !== undefined;

    const presetGround = TROPICAL_GROUND_PRESETS.mangroveMud;
    const baseLayers = opts.ground?.layers ?? presetGround.layers;
    const offlineColors: readonly [number, number, number][] = [
      [134, 114, 88],
      [118, 100, 78],
      [102, 106, 76],
    ];
    const resolvedLayers: [TerrainLayerSpec, TerrainLayerSpec, TerrainLayerSpec] = [0, 1, 2].map(
      (idx) => {
        const spec = baseLayers[idx]!;
        if (spec.textures || (canLoadGroundFromDisk && spec.folder)) {
          return spec;
        }
        const { folder: _omit, ...rest } = spec;
        return {
          ...rest,
          textures: makeProceduralLayerTextures(offlineColors[idx]!, 28, seed + 101 + idx, ownedTextures),
        };
      },
    ) as [TerrainLayerSpec, TerrainLayerSpec, TerrainLayerSpec];

    const xs = axisSteps(-420, 420, [[-26, 26]], 0.22, 0.07);
    const zs = axisSteps(-620, 110, [[-70, -48], [-14, 10]], 0.22, 0.07);

    const shouldLoadMangroves =
      !opts.mangroves &&
      (opts.assetsBase !== undefined || opts.models?.mangroveLodsUrl !== undefined);

    const [groundResult, mangrovesResult] = await Promise.allSettled([
      createLayeredTerrain({
        name: "MangroveRiver",
        xs,
        zs,
        heightAt: mangroveRiverHeight,
        coverAt: (x, z) => smooth(mangroveForestDepth(x, z), -1.2, 1.6) * 0.9,
        shadeAt: (x, z) => smooth(mangroveForestDepth(x, z), -0.5, 5),
        layers: resolvedLayers,
        wetLine: opts.ground?.wetLine ?? presetGround.wetLine,
        wetDark: opts.ground?.wetDark ?? presetGround.wetDark,
        gloss: opts.ground?.gloss ?? presetGround.gloss,
        minRoughness: opts.ground?.minRoughness ?? presetGround.minRoughness,
        shadedFog: opts.ground?.shadedFog ?? presetGround.shadedFog,
        shadowCenter: sharedUniforms.uShadowCentre.value,
        shadowReach,
        texturePrefix,
      }),
      shouldLoadMangroves
        ? loadMangroves(opts.assetsBase, {
            url: opts.models?.mangroveLodsUrl,
            sharedUniforms,
            shadedFog: opts.ground?.shadedFog ?? presetGround.shadedFog,
          })
        : Promise.resolve(null),
    ]);
    if (groundResult.status === "fulfilled") {
      disposables.push(groundResult.value);
    }
    if (mangrovesResult.status === "fulfilled" && mangrovesResult.value) {
      mangrovesHandle = mangrovesResult.value;
    }
    if (groundResult.status === "rejected") throw groundResult.reason;
    if (mangrovesResult.status === "rejected") throw mangrovesResult.reason;

    const ground = groundResult.value;
    group.add(ground.mesh);
    await yieldSetStage(opts.progressive, group, "ground");

    let redSpecies: Species;
    let tallSpecies: Species;
    if (opts.mangroves) {
      redSpecies = opts.mangroves.red;
      tallSpecies = opts.mangroves.tall;
    } else if (mangrovesHandle) {
      redSpecies = mangrovesHandle.red;
      tallSpecies = mangrovesHandle.tall;
    } else {
      redSpecies = buildProceduralMangroveSpecies("red", sharedUniforms, ownedGeometries, foliageHandles);
      tallSpecies = buildProceduralMangroveSpecies("tall", sharedUniforms, ownedGeometries, foliageHandles);
    }

    const lodAt = (x: number, z: number) => {
      let near = Infinity;
      for (const v of viewVectors) near = Math.min(near, Math.hypot(v.x - x, v.z - z));
      return near < 13 ? 0 : near < 34 ? 1 : near < 85 ? 2 : 3;
    };

    const next = createLcg(seed);
    const build = createLcg(88);
    const rootedAt = rootedHeight(mangroveRiverHeight);
    const spots = jittered(
      TREE_AREA,
      (x, z) => {
        const d = mangroveForestDepth(x, z);
        const l = lodAt(x, z);
        return l >= 3 ? 7.2 : d < 6 ? 3.1 : d < 18 ? 3.9 : 5.6;
      },
      (x, z) => {
        const d = mangroveForestDepth(x, z);
        return d > 0.4 && d < 150;
      },
      21,
    );
    const brush = jittered(
      TREE_AREA,
      (x, z) => (mangroveForestDepth(x, z) < 14 ? 1.9 : 3),
      (x, z) => {
        const d = mangroveForestDepth(x, z);
        return d > 4 && d < 26 && lodAt(x, z) < 3;
      },
      77,
    );

    const redSpots: Spot[] = [];
    const tallSpots: Spot[] = [];
    for (const s of brush) {
      redSpots.push({
        x: s.x,
        z: s.z,
        y: mangroveRiverHeight(s.x, s.z) - lerp(0, 0.45, next()),
        turn: next() * Math.PI * 2,
        size: lerp(0.3, 0.5, next()),
        lod: Math.max(2, lodAt(s.x, s.z)),
        lean: next() * 0.2,
      });
    }
    for (const [x, z, size] of HERO_MANGROVES) {
      redSpots.push({
        x,
        z,
        y: rootedAt(x, z, size),
        turn: next() * Math.PI * 2,
        size,
        lod: 0,
        lean: 0.04,
      });
    }
    for (const s of spots) {
      const d = mangroveForestDepth(s.x, s.z);
      const lod = lodAt(s.x, s.z);
      const isTall = next() < 0.42 && d > FRONT_ROW;
      const size =
        (isTall ? lerp(0.62, 0.86, next()) : lerp(0.72, 1.12, next())) *
        (d < 3 ? 0.86 : 1) *
        (lod >= 3 ? 1.12 : 1);
      (isTall ? tallSpots : redSpots).push({
        x: s.x,
        z: s.z,
        y: rootedAt(s.x, s.z, size),
        turn:
          isTall && d < 6
            ? limbToward(
                mangroveForestDepth(s.x + 1, s.z) - d,
                mangroveForestDepth(s.x, s.z + 1) - d,
                next() * Math.PI * 2,
              )
            : next() * Math.PI * 2,
        size,
        lod,
        lean: next() * 0.07,
        stretch: [lerp(0.88, 1.2, build()), lerp(0.82, 1.22, build())],
      });
    }

    const trees = new THREE.Group();
    trees.name = "MangroveTrees";
    trees.add(
      plantSpecies(redSpecies, redSpots, "Red mangroves"),
      plantSpecies(tallSpecies, tallSpots, "Tall mangroves"),
    );
    if (opts.mangroves) markPlantedSpeciesBorrowed(trees);
    group.add(trees);
    await yieldSetStage(opts.progressive, group, "trees");

    const bed = createBedTexture({ x: [-160, 160], z: [-260, 60] }, [1024, 1024], (x, z) => {
      const river = mangrovePlume(x, z);
      const mid = 1 - smooth(Math.abs(x - mangroveRiverX(z)), 4, HALF_WIDTH + 2);
      const dx = mangroveRiverX(z + 1) - mangroveRiverX(z);
      const speed = 0.75 * mid * lerp(0.35, 1, river);
      return { bed: mangroveRiverHeight(x, z), flowX: dx * speed, flowZ: speed, river };
    });
    ownedTextures.push(bed.texture);

    const waterGeo = tensorGrid(
      axisSteps(-1500, 1500, [[-18, 22]], 0.3, 0.09),
      axisSteps(-700, 1800, [[-66, -50], [-8, 12]], 0.3, 0.09),
    );
    ownedGeometries.push(waterGeo);
    const waterPreset = TROPICAL_WATER_PRESETS.mangroveRiver;
    const water = createRiverWater({
      name: "MangroveRiverWater",
      geometry: waterGeo,
      bed,
      river: waterPreset.river,
      sea: waterPreset.sea,
      chop: waterPreset.chop,
      surf: waterPreset.surf,
      bedColor: waterPreset.bedColor,
      ringStyle: waterPreset.ringStyle,
      glintStyle: waterPreset.glintStyle,
    });
    disposables.push(water);
    group.add(water.mesh);
    await yieldSetStage(opts.progressive, group, "water");

    const mudLitterGroup = new THREE.Group();
    mudLitterGroup.name = "MudLitterSlot";
    if (opts.mudLitter !== false) {
      mudLitterHandle = createMudLitter({
        areas: DEFAULT_LITTER_AREAS,
        heightAt: mangroveRiverHeight,
        forestDepthAt: mangroveForestDepth,
        seed: 404,
      });
      mudLitterGroup.add(mudLitterHandle.group);
    }
    group.add(mudLitterGroup);

    const driftingLeavesGroup = new THREE.Group();
    driftingLeavesGroup.name = "DriftingLeavesSlot";
    if (opts.driftingLeaves !== false) {
      leavesHandle = createDriftingLeaves({
        count: 70,
        area: { x: [-10, 12], z: [-14, 34] },
        drift: [0.1, 0.42],
        seed: 8,
      });
      driftingLeavesGroup.add(leavesHandle.mesh);
    }
    group.add(driftingLeavesGroup);

    const egretsGroup = new THREE.Group();
    egretsGroup.name = "EgretsSlot";
    const egretSpots = Array.isArray(opts.egrets) ? opts.egrets : DEFAULT_EGRET_SPOTS;
    const canLoadEgrets = opts.assetsBase !== undefined || opts.models?.egretUrl !== undefined;
    const wantEgrets = opts.egrets === undefined ? canLoadEgrets : Boolean(opts.egrets);
    if (wantEgrets && egretSpots.length > 0) {
      if (canLoadEgrets) {
        try {
          egretsHandle = await createEgrets({
            spots: egretSpots,
            groundAt: mangroveRiverHeight,
            assetsBase: opts.assetsBase,
            url: opts.models?.egretUrl,
          });
        } catch {
          egretsHandle = buildProceduralEgrets(egretSpots);
        }
      } else {
        egretsHandle = buildProceduralEgrets(egretSpots);
      }
      egretsGroup.add(egretsHandle.group);
    }
    group.add(egretsGroup);

    const birdFlockGroup = new THREE.Group();
    birdFlockGroup.name = "BirdFlockSlot";
    if (opts.birdFlock !== false) {
      birdFlockHandle = createDistantBirdFlock({
        count: 6,
        seed: 52,
        origin: [-46, 21, -62],
        speed: [1.2, 0, 0.4],
        yaw: 1.25,
      });
      birdFlockGroup.add(birdFlockHandle.group);
    }
    group.add(birdFlockGroup);

    const deadTrunkGroup = new THREE.Group();
    deadTrunkGroup.name = "DeadTrunkSlot";
    group.add(deadTrunkGroup);
    if (opts.deadTrunk) {
      let trunkObj: THREE.Object3D;
      let borrowedTrunk = false;
      if (opts.models?.deadTrunk) {
        trunkObj = cloneBorrowedModel(opts.models.deadTrunk);
        trunkObj = standModel(trunkObj, 0.9);
        shadowed(trunkObj);
        borrowedTrunk = true;
      } else if (opts.assetsBase !== undefined) {
        try {
          const loadedTrunk = await loadModel(
            joinAssetUrl(opts.assetsBase, "models/dead_tree_trunk_02/dead_tree_trunk_02_1k.gltf"),
            "MangroveDeadTrunk",
          );
          trunkObj = standModel(loadedTrunk, 0.9);
          shadowed(trunkObj);
        } catch {
          deadTrunkFelled = createFelledLog({ length: 2.6, radius: 0.24, barkColor: "#544536", seed: seed + 19 });
          trunkObj = deadTrunkFelled.group;
        }
      } else {
        deadTrunkFelled = createFelledLog({ length: 2.6, radius: 0.24, barkColor: "#544536", seed: seed + 19 });
        trunkObj = deadTrunkFelled.group;
      }
      deadTrunkGroup.add(trunkObj);
      const tx = 14.2;
      const tz = 2.6;
      trunkObj.position.set(tx, mangroveRiverHeight(tx, tz) - 0.14, tz);
      trunkObj.rotation.set(0.03, 0.45, 0.05);
      markUnderwater(trunkObj);
      deadTrunkSoaked = applySoakedBark(trunkObj, {
        waterLevel: 0,
        cloneMaterials: borrowedTrunk,
      });
    }

    const anchors: Record<MangroveRiverAnchor, SetAnchor> = {
      captureSpot: {
        pos: new THREE.Vector3(-11.3, mangroveRiverHeight(-11.3, -58.0), -58.0),
        yaw: 1.2,
      },
      baskHero: {
        pos: new THREE.Vector3(-9.25, mangroveRiverHeight(-9.25, -58.0), -58.0),
        yaw: -1.57,
      },
      baskMother: {
        pos: new THREE.Vector3(-12.75, mangroveRiverHeight(-12.75, -56.15), -56.15),
        yaw: 1.3,
      },
      baskBaby: {
        pos: new THREE.Vector3(-12.55, mangroveRiverHeight(-12.55, -58.0), -58.0),
        yaw: 1.0,
      },
      eastBank: {
        pos: new THREE.Vector3(16, mangroveRiverHeight(16, 1), 1),
        yaw: -Math.PI / 2,
      },
      westBank: {
        pos: new THREE.Vector3(-13, mangroveRiverHeight(-13, 1), 1),
        yaw: Math.PI / 2,
      },
      reunionCam: {
        pos: new THREE.Vector3(-1.8, 2.3, -52.0),
        yaw: 1.04,
      },
    };

    const parts: Record<MangroveRiverPart, THREE.Object3D> = {
      ground: ground.mesh,
      water: water.mesh,
      trees,
      mudLitter: mudLitterGroup,
      driftingLeaves: driftingLeavesGroup,
      egrets: egretsGroup,
      birdFlock: birdFlockGroup,
      deadTrunk: deadTrunkGroup,
    };

    const recommendedLights: readonly SetLightHint[] = [
      {
        name: "MangroveCaptureSun",
        kind: "spot",
        pos: new THREE.Vector3(-25.8, 27.6, -79.4),
        target: new THREE.Vector3(-11.3, 0, -58.0),
        color: "#fff1dc",
        intensity: 6.4,
        angle: 0.9,
        castShadow: true,
      },
      {
        name: "MangroveCanopyFill",
        kind: "area",
        pos: new THREE.Vector3(-11.3, 5.0, -58.0),
        target: new THREE.Vector3(-11.3, 0, -58.0),
        color: "#d3e2f5",
        intensity: 1.2,
        nightIntensity: 0.3,
        size: [14, 14],
      },
      {
        name: "MangroveDawnSun",
        kind: "spot",
        pos: new THREE.Vector3(-36.9, 6.4, -43.0),
        target: new THREE.Vector3(-11.3, 0, -58.0),
        color: "#ffb08a",
        intensity: 0.9,
        angle: 0.95,
        castShadow: true,
      },
    ];

    const setShadowBounds: MangroveRiverSetHandle["setShadowBounds"] = (
      centerOrCx,
      reachOrCz,
      reachArg,
    ) => {
      if (disposed) return;
      writeShadowBounds(sharedUniforms.uShadowCentre.value, sharedUniforms.uShadowReach, centerOrCx, reachOrCz, reachArg);
      ground.setShadowBounds(sharedUniforms.uShadowCentre.value, sharedUniforms.uShadowReach.value);
      mangrovesHandle?.setShadowBounds(sharedUniforms.uShadowCentre.value, sharedUniforms.uShadowReach.value);
      for (const fh of foliageHandles) {
        fh.setShadowBounds(sharedUniforms.uShadowCentre.value, sharedUniforms.uShadowReach.value);
      }
    };

    const counts: MangroveRiverCounts = {
      red: redSpots.length,
      tall: tallSpots.length,
    };

    return {
      group,
      bounds,
      anchors,
      parts,
      recommendedLights,
      lightingPresetId: "mangroveRiver",
      ground,
      water,
      bed,
      counts,
      heightAt: mangroveRiverHeight,
      shoreDistanceAt: mangroveShoreDistance,
      forestDepthAt: mangroveForestDepth,
      setWind: (value: number) => {
        if (disposed) return;
        const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
        sharedUniforms.uWind.value = safe;
        mangrovesHandle?.update(sharedUniforms.uTime.value, safe);
        for (const fh of foliageHandles) fh.update(sharedUniforms.uTime.value, safe);
      },
      setDaylight: (day01: number) => {
        if (disposed) return;
        const clamped = THREE.MathUtils.clamp(Number.isFinite(day01) ? day01 : 1, 0, 1);
        const night = 1 - clamped;
        const dusk = Math.max(0, 1 - Math.abs(clamped - 0.35) * 3.5);
        sharedUniforms.uNight.value = night;
        sharedUniforms.uDusk.value = dusk;
        for (const fh of foliageHandles) fh.setMood(night, dusk);
      },
      setSkyLight: (color) => {
        if (disposed) return;
        water.setSkyLight(color);
      },
      setShadowBounds,
      update: (t: number) => {
        if (disposed) return;
        const safeT = Number.isFinite(t) ? t : 0;
        sharedUniforms.uTime.value = safeT;
        mangrovesHandle?.update(safeT, sharedUniforms.uWind.value);
        for (const fh of foliageHandles) fh.update(safeT, sharedUniforms.uWind.value);
        water.update(safeT);
        leavesHandle?.update(safeT);
        birdFlockHandle?.update(safeT);
      },
      dispose: cleanup,
    };
  } catch (err) {
    group.removeFromParent();
    cleanup();
    throw err;
  }
}
