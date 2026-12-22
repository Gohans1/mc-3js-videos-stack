import { loadModel } from "film-stage/assets";
import {
  createStandingCrows,
  type StandingCrowEntry,
  type StandingCrowsHandle,
} from "film-stage/birds";
import {
  axisSteps,
  createBedTexture,
  createFoliageMaterial,
  createImpactDent,
  createLayeredTerrain,
  createRiverWater,
  signedFbm,
  jittered,
  limbToward,
  loadMangroves,
  plantSpecies,
  rootedHeight,
  tensorGrid,
  TROPICAL_GROUND_PRESETS,
  TROPICAL_WATER_PRESETS,
  type FoliageMaterialHandle,
  type ImpactDentHandle,
  type ImpactDentMap,
  type RiverWaterHandle,
  type Species,
  type Spot,
  type TerrainLayerSpec,
} from "film-stage/nature";
import * as THREE from "three";

import {
  createProceduralMangroveSpecies,
  createProceduralPalmSpecies,
  createShoreFinds,
  createVoyageSetpieces,
  createWrackLine,
  loadCoconutPalmSpecies,
  makeCoastalProceduralLayerTextures,
  voyageAlongAt,
  voyageLaneAt,
  VOYAGE_LANE,
  VOYAGE_PASS,
  type ShoreFindsHandle,
  type VoyageSetpiecesHandle,
  type VoyageStage,
  type WrackLineHandle,
} from "../coastal-kit";
import { createFelledLog } from "../outdoor-kit";
import {
  type AssetRecommendation,
  disposeObject3D,
  shadowed,
  yieldSetStage,
} from "../shared";
import type { SetAnchor, SetHandle, SetLightHint, SetProgressiveOptions } from "./types";

export const TROPICAL_BEACH_ASSETS: readonly AssetRecommendation[] = [
  { slot: "sandDry", id: "ambientcg:Ground080", license: "CC0 1.0", note: "2k dry beach sand" },
  { slot: "sandWet", id: "polyhaven:aerial_beach_01", license: "CC0 1.0", note: "2k wet shoreline sand" },
  { slot: "cover", id: "polyhaven:brown_mud_leaves_01", license: "CC0 1.0", note: "2k inland humus/leaf cover" },
  { slot: "palm", id: "sketchfab:26e787f2ff2e4c0fb004c3b0210805a3", license: "CC BY 4.0", note: "Coconut palm (coconut-palm.glb)" },
  { slot: "undergrowth", id: "sketchfab:2f093afb792742438f0f7ba7eaab90f0", license: "CC BY 4.0", note: "Tropical plants pack (Banana/Monstera/Fern)" },
  { slot: "mangroves", id: "pack:mangrove-trees", license: "CC BY 4.0", note: "4-LOD red & tall mangroves (mangrove-lods.glb)" },
  { slot: "driftwood", id: "polyhaven:dead_tree_trunk_02", license: "CC0 1.0", note: "1k fallen driftwood trunk" },
  { slot: "trawler", id: "sketchfab:2f894eb760ca49eca14c38c2d49058a1", license: "CC BY 4.0", note: "Rusty shipwreck trawler (--slim)" },
  { slot: "raft", id: "sketchfab:48fb10caf0941328a6619a9a948b565", license: "CC BY 4.0", note: "Open-sea drift raft (--slim)" },
  { slot: "flotsam", id: "polyhaven:plastic_bottle_gallon", license: "CC0 1.0", note: "1k floating ocean litter (5 models)" },
  { slot: "crows", id: "sketchfab:45a169ef98804f06a9b7a4af1a04d6f9", license: "CC BY 4.0", note: "Optional shore crow (crow.glb)" },
  { slot: "sky", id: "polyhaven:kloofendal_48d_partly_cloudy_puresky", license: "CC0 1.0", note: "4k day sky + belfast_sunset_puresky 4k" },
];

export type TropicalBeachAnchor =
  | "dropSpot"
  | "baskShore"
  | "surfEntry"
  | "islet"
  | "shipwreck"
  | "raft"
  | "crowPerch";

export type TropicalBeachPart =
  | "ground"
  | "water"
  | "palms"
  | "undergrowth"
  | "trees"
  | "brush"
  | "wrack"
  | "shoreFinds"
  | "driftwood"
  | "voyage"
  | "crows";

export interface TropicalBeachSetOptions {
  assetsBase?: string;
  texturePrefix?: string;
  views?: readonly (THREE.Vector3 | readonly [number, number, number])[];
  palms?: Species;
  mangroves?: { red: Species; tall: Species };
  voyage?: boolean;
  voyageStage?: VoyageStage;
  crows?: boolean | number;
  dent?: ImpactDentMap | null;
  waterLevel?: number;
  wind?: number;
  daylight?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  shadedFog?: number;
  seed?: number;
  progressive?: SetProgressiveOptions;
}

export interface TropicalBeachSetHandle extends SetHandle<TropicalBeachAnchor, TropicalBeachPart> {
  recommendedLights: readonly SetLightHint[];
  lightingPresetIds: readonly ["tropicalBeach"];
  ground: Awaited<ReturnType<typeof createLayeredTerrain>>;
  water: RiverWaterHandle;
  voyage: VoyageSetpiecesHandle | null;
  dent: ImpactDentHandle | null;
  crows: readonly StandingCrowEntry[];
  heightAt: (x: number, z: number) => number;
  shoreZAt: (x: number) => number;
  inlandAt: (x: number, z: number) => number;
  update: (t: number) => void;
  setSkyLight: (color: THREE.ColorRepresentation) => void;
  setWind: (value: number) => void;
  setDaylight: (day01: number) => void;
  setWaterLevel: (y: number) => void;
  setShadowBounds: (
    centerOrCx: number | readonly [number, number, number] | THREE.Vector3,
    reachOrCz?: number,
    reachArg?: number,
  ) => void;
  setVoyageTime: (t: number) => void;
  showVoyageStage: (stage: VoyageStage) => void;
  pressDent: (k: number) => void;
  counts: {
    red: number;
    tall: number;
    palms: number;
    bushes: number;
  };
}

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

async function tryLoadOptionalModel(
  base: string | undefined,
  rel: string,
  name: string,
): Promise<THREE.Object3D | null> {
  if (base === undefined) return null;
  try {
    return await loadModel(joinAssetUrl(base, rel), name);
  } catch {
    return null;
  }
}

export const tropicalBeachShoreZ = (x: number): number =>
  2.2 * Math.sin(x * 0.035 + 0.6) +
  signedFbm(x * 0.06, 2.5, 3) * 2.4 +
  6 * smooth(-x, 36, 58) -
  46 * smooth(-x, 66, 120) -
  1.3 * Math.exp(-((x / 13) ** 2)) +
  0.0016 * Math.max(0, x) ** 1.8;

const cusps = (x: number): number =>
  signedFbm(x * 0.62, 7.3, 3) * 1.5 + 0.16 * Math.sin(x * 3.1 + 1.3 * Math.sin(x * 0.9));

export const tropicalBeachInland = (x: number, z: number): number => {
  const d = tropicalBeachShoreZ(x) - z;
  return Math.abs(d) < 7 ? d + cusps(x) * Math.exp(-((d / 2.3) ** 2)) : d;
};

const headland = (x: number): number => smooth(-x, 30, 48);

const humps = (x: number, z: number): number =>
  signedFbm(x * 0.22, z * 0.22, 4) * 0.22 + signedFbm(x * 1.3, z * 1.3, 3) * 0.05;

export function tropicalBeachHeight(x: number, z: number): number {
  const d = tropicalBeachInland(x, z);
  if (d >= 0) {
    const sand =
      0.11 * Math.min(d, 9) +
      0.03 * Math.max(0, Math.min(d, 20) - 9) +
      0.12 * smooth(d, 12, 18);
    const ridge =
      8 +
      22 * (0.5 + signedFbm(x * 0.011 + 3, 1.2, 4)) +
      22 * Math.exp(-(((x + 34) / 26) ** 2));
    const hills =
      smooth(d, 34, 190) * ridge + smooth(d, 34, 90) * signedFbm(x * 0.03, z * 0.03, 4) * 9;
    const broken =
      humps(x, z) * smooth(d, 0.6, 5) * lerp(0.55, 1, smooth(d, 12, 20));
    return sand + hills + broken;
  }
  const out = -d;
  return (
    Math.max(-(0.15 * out + 0.0019 * out * out), -9) +
    humps(x, z) * 0.5 * smooth(out, 1, 6) * (1 - smooth(out, 20, 40) * 0.6)
  );
}

type SharedFoliageUniforms = {
  uTime: { value: number };
  uWind: { value: number };
  uShadowCentre: { value: THREE.Vector3 };
  uShadowReach: { value: number };
  uNight: { value: number };
  uDusk: { value: number };
};

async function loadUndergrowthSpecies(
  assetsBase: string,
  sharedUniforms: SharedFoliageUniforms,
  ownedDisposables: Array<{ dispose: () => void }>,
): Promise<Species[]> {
  const root = await loadModel(
    joinAssetUrl(assetsBase, "models/tropical-plants-pack-m02p.glb"),
    "Undergrowth",
  );
  const made = new Map<THREE.Material, FoliageMaterialHandle>();
  const groups = new Map<string, Species[number]>();
  const geometries: THREE.BufferGeometry[] = [];

  try {
    try {
      root.updateMatrixWorld(true);
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const id = /(Banana_B09\d|Monstera_B07\d|Fern_B05\d|Palm_B08\d)/.exec(
          o.name + (o.parent?.name ?? ""),
        )?.[1];
        if (!id) return;
        const from = o.material as THREE.MeshStandardMaterial;
        const leafy = from.alphaTest > 0 || /a_?\d?$|Fern/.test(from.name) || !from.name.endsWith("b");
        let matHandle = made.get(from);
        if (!matHandle) {
          matHandle = createFoliageMaterial({
            source: from,
            height: 2.2,
            shaded: false,
            flutter: 0.012,
            leaf: leafy
              ? {
                  tint: "#ffe3a6",
                  gain: 0.8,
                  through: "#d6cf6a",
                  throughGain: 0.45,
                  roughness: 0.75,
                  varied: 0.4,
                  evening: 1,
                }
              : undefined,
            tint: "#a39a6c",
            gain: 1.5,
            sharedUniforms,
          });
          made.set(from, matHandle);
        }
        const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
        geometries.push(geometry);
        const list = groups.get(id) ?? groups.set(id, []).get(id)!;
        list.push({ geometry, material: matHandle.material, depth: matHandle.depth });
      });
    } finally {
      disposeObject3D(root);
    }

    const out: Species[] = [];
    for (const [id, parts] of groups) {
      if (/Palm/.test(id)) continue;
      const box = new THREE.Box3();
      for (const p of parts) {
        p.geometry.computeBoundingBox();
        box.union(p.geometry.boundingBox!);
      }
      const c = box.getCenter(new THREE.Vector3());
      for (const p of parts) p.geometry.translate(-c.x, -box.min.y, -c.z);
      out.push([parts]);
    }

    ownedDisposables.push(...made.values(), {
      dispose: () => {
        for (const g of geometries) g.dispose();
      },
    });
    return out;
  } catch (err) {
    for (const g of geometries) g.dispose();
    for (const m of made.values()) m.dispose();
    throw err;
  }
}

function createProceduralUndergrowthSpecies(
  ownedDisposables: Array<{ dispose: () => void }>,
): Species[] {
  const mat = new THREE.MeshStandardMaterial({
    name: "ProceduralFern",
    color: "#6b8836",
    roughness: 0.78,
    side: THREE.DoubleSide,
  });
  const blade = new THREE.ConeGeometry(0.45, 0.9, 6, 1, true);
  blade.scale(1, 0.45, 1);
  blade.translate(0, 0.35, 0);
  ownedDisposables.push(mat, blade);
  return [[[{ geometry: blade, material: mat }]]];
}

const FRONT_ROW = 30;
const DRIFTWOOD_SPOTS: readonly [x: number, d: number, turn: number, size: number][] = [
  [-7.5, 9.2, 0.25, 0.55],
  [6.5, 10.8, -0.2, 0.7],
  [-19, 8.4, 0.5, 0.62],
  [21, 9.5, 0.1, 0.8],
];

const DEFAULT_CROW_SPOTS: readonly [number, number, number][] = [
  [1.51, -0.62, 0.95 + Math.PI * 0.8],
  [-0.2, -1.1, -0.8],
  [0.55, -1.2, 1.4],
];

const DEFAULT_VIEWS: readonly THREE.Vector3[] = [
  new THREE.Vector3(0, 2, 4),
  new THREE.Vector3(-12, 3, 12),
  new THREE.Vector3(3.7, 1.9, -11.3),
];

function markPlantedBorrowed(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.userData.borrowedGeometry = true;
      obj.userData.borrowedMaterial = true;
    }
  });
}

export async function createTropicalBeachSet(
  opts: TropicalBeachSetOptions = {},
): Promise<TropicalBeachSetHandle> {
  const group = new THREE.Group();
  group.name = "TropicalBeachSet";
  const bounds = new THREE.Box3(
    new THREE.Vector3(-28, -2, -26),
    new THREE.Vector3(28, 12, 18),
  );
  group.userData.framingBounds = bounds;

  const ownedTextures: THREE.Texture[] = [];
  const ownedDisposables: Array<{ dispose: () => void }> = [];

  const shadowCenter = new THREE.Vector3(-0.3, 0, -2.4);
  if (opts.shadowCenter instanceof THREE.Vector3) shadowCenter.copy(opts.shadowCenter);
  else if (opts.shadowCenter) shadowCenter.set(opts.shadowCenter[0], opts.shadowCenter[1], opts.shadowCenter[2]);
  const shadowReach = opts.shadowReach ?? 30;

  const sharedUniforms: SharedFoliageUniforms = {
    uTime: { value: 0 },
    uWind: { value: opts.wind ?? 1 },
    uShadowCentre: { value: shadowCenter.clone() },
    uShadowReach: { value: shadowReach },
    uNight: { value: 0 },
    uDusk: { value: 0 },
  };
  const applyDaylightState = (day01: number) => {
    const k = THREE.MathUtils.clamp(Number.isFinite(day01) ? day01 : 1, 0, 1);
    sharedUniforms.uNight.value = smooth(1 - k, 0.35, 0.95);
    sharedUniforms.uDusk.value = Math.sin(Math.PI * k) ** 2;
  };
  if (opts.daylight !== undefined) applyDaylightState(opts.daylight);

  const viewVecs = (opts.views ?? DEFAULT_VIEWS).map((v) =>
    v instanceof THREE.Vector3 ? v : new THREE.Vector3(v[0], v[1], v[2]),
  );
  const near = (x: number, z: number) =>
    viewVecs.length > 0
      ? Math.min(...viewVecs.map((v) => Math.hypot(v.x - x, v.z - z)))
      : Infinity;

  const texturePrefix =
    opts.texturePrefix ??
    (opts.assetsBase !== undefined ? joinAssetUrl(opts.assetsBase, "textures") : undefined);

  const groundLayers: readonly [TerrainLayerSpec, TerrainLayerSpec, TerrainLayerSpec] = texturePrefix
    ? TROPICAL_GROUND_PRESETS.beachSand.layers
    : [
        {
          tile: 1.9,
          tint: "#f6ead6",
          gain: 1.02,
          textures: makeCoastalProceduralLayerTextures([218, 194, 152], 24, 401, ownedTextures),
        },
        {
          tile: 4.5,
          tint: "#efe8c8",
          gain: 1.12,
          textures: makeCoastalProceduralLayerTextures([186, 162, 122], 22, 402, ownedTextures),
        },
        {
          tile: 2.1,
          tint: "#76874a",
          gain: 0.72,
          textures: makeCoastalProceduralLayerTextures([102, 124, 62], 26, 403, ownedTextures),
        },
      ];

  let disposed = false;
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    for (const d of ownedDisposables) d.dispose();
    for (const tex of ownedTextures) tex.dispose();
    disposeObject3D(group);
  };

  try {
    const ground = await createLayeredTerrain({
      name: "Beach",
      xs: axisSteps(-360, 360, [[-22, 18]], 0.22, 0.055),
      zs: axisSteps(-420, 60, [[-18, 8]], 0.2, 0.05),
      heightAt: tropicalBeachHeight,
      coverAt: (x, z) =>
        Math.max(
          smooth(tropicalBeachInland(x, z), 12.5, 17) * 0.95,
          headland(x) * 0.6 * smooth(tropicalBeachInland(x, z), 3, 6),
        ),
      shadeAt: (x, z) =>
        smooth(tropicalBeachInland(x, z), 17, 30) * 0.85 +
        headland(x) * smooth(tropicalBeachInland(x, z), 4, 9) * 0.5,
      layers: groundLayers,
      wetLine: TROPICAL_GROUND_PRESETS.beachSand.wetLine,
      wetDark: TROPICAL_GROUND_PRESETS.beachSand.wetDark,
      gloss: TROPICAL_GROUND_PRESETS.beachSand.gloss,
      minRoughness: TROPICAL_GROUND_PRESETS.beachSand.minRoughness,
      mossy: TROPICAL_GROUND_PRESETS.beachSand.mossy,
      waterLevel: opts.waterLevel ?? 0,
      shadowCenter: sharedUniforms.uShadowCentre.value,
      shadowReach,
      shadedFog: opts.shadedFog ?? 0.35,
      texturePrefix,
    });
    ownedDisposables.push(ground);
    group.add(ground.mesh);

    const dentHandle = opts.dent
      ? createImpactDent(ground.mesh.geometry, opts.dent, tropicalBeachHeight)
      : null;

    await yieldSetStage(opts.progressive, group, "ground");

    const palmBorrowed = Boolean(opts.palms);
    const palmPromise = (async (): Promise<Species> => {
      if (opts.palms) return opts.palms;
      if (opts.assetsBase !== undefined) {
        try {
          const handle = await loadCoconutPalmSpecies(opts.assetsBase, sharedUniforms);
          ownedDisposables.push(handle);
          return handle.species;
        } catch {
          return createProceduralPalmSpecies(ownedDisposables);
        }
      }
      return createProceduralPalmSpecies(ownedDisposables);
    })();

    const underPromise = (async (): Promise<Species[]> => {
      if (opts.assetsBase !== undefined) {
        try {
          const list = await loadUndergrowthSpecies(
            opts.assetsBase,
            sharedUniforms,
            ownedDisposables,
          );
          if (list.length > 0) return list;
        } catch {
          void 0;
        }
      }
      return createProceduralUndergrowthSpecies(ownedDisposables);
    })();

    const mangroveBorrowed = Boolean(opts.mangroves);
    const mangrovePromise = (async (): Promise<{ red: Species; tall: Species }> => {
      if (opts.mangroves) return opts.mangroves;
      if (opts.assetsBase !== undefined) {
        try {
          const m = await loadMangroves(opts.assetsBase, { sharedUniforms });
          ownedDisposables.push(m);
          return m;
        } catch {
          void 0;
        }
      }
      const proc = createProceduralMangroveSpecies(ownedDisposables);
      return { red: proc, tall: proc };
    })();

    const driftwoodPromise = tryLoadOptionalModel(
      opts.assetsBase,
      "models/dead_tree_trunk_02/dead_tree_trunk_02_1k.gltf",
      "Driftwood",
    );

    const [palm, under, trees, logModel] = await Promise.all([
      palmPromise,
      underPromise,
      mangrovePromise,
      driftwoodPromise,
    ]);
    if (logModel) ownedDisposables.push({ dispose: () => disposeObject3D(logModel) });

    const next = createLcg(opts.seed ?? 91);
    const rootedAt = rootedHeight(tropicalBeachHeight);

    const palmSpots: Spot[] = jittered(
      { x: [-90, 120], z: [-60, 5] },
      () => 7.5,
      (x, z) =>
        tropicalBeachInland(x, z) > 15.5 &&
        tropicalBeachInland(x, z) < 40 &&
        x > tropicalBeachShoreZ(0) - 34,
      41,
    ).map((s) => ({
      x: s.x,
      z: s.z,
      y: tropicalBeachHeight(s.x, s.z) - 0.1,
      turn: next() * 6.28,
      size: lerp(0.85, 2, next()),
      lod: 0,
      lean: next() * 0.24,
    }));
    const palmsGroup = plantSpecies(palm, palmSpots, "Coconut palms", { cast: () => true });
    if (palmBorrowed) markPlantedBorrowed(palmsGroup);
    group.add(palmsGroup);

    const red: Spot[] = [];
    const bushes = jittered(
      { x: [-70, 80], z: [-50, 12] },
      (x, z) => lerp(1.15, 2.4, smooth(tropicalBeachInland(x, z), 16, 34)),
      (x, z) => {
        const d = tropicalBeachInland(x, z) + signedFbm(x * 0.4, z * 0.4, 2) * 2.5;
        return d > 14 && d < 40;
      },
      52,
    );
    const fernSpots: Spot[][] = under.map(() => []);
    for (const b of bushes) {
      const d = tropicalBeachInland(b.x, b.z);
      const y = tropicalBeachHeight(b.x, b.z);
      if (next() < 0.45) {
        const pick = Math.floor(next() * under.length);
        fernSpots[pick]!.push({
          x: b.x,
          z: b.z,
          y: y - 0.04,
          turn: next() * 6.28,
          size: lerp(0.5, 0.95, next()),
          lod: 0,
        });
      } else {
        const size = lerp(0.24, 0.38, next()) * (1 + smooth(d, 16, 28) * 0.9);
        red.push({
          x: b.x,
          z: b.z,
          y: y - size * 3.42,
          turn: next() * 6.28,
          size,
          lod: near(b.x, b.z) < 28 ? 1 : 2,
          lean: next() * 0.3,
        });
      }
    }

    for (const b of jittered(
      { x: [-40, 50], z: [-30, 6] },
      (x, z) => lerp(0.55, 1.1, smooth(tropicalBeachInland(x, z), 13, 19)),
      (x, z) => {
        const d = tropicalBeachInland(x, z) + signedFbm(x * 0.5 + 7, z * 0.5, 3) * 5;
        return d > 12.2 && d < 20;
      },
      77,
    )) {
      const y = tropicalBeachHeight(b.x, b.z);
      if (next() < 0.55) {
        fernSpots[Math.floor(next() * under.length)]!.push({
          x: b.x,
          z: b.z,
          y: y - 0.03,
          turn: next() * 6.28,
          size: lerp(0.14, 0.4, next() ** 1.6),
          lod: 0,
          lean: next() * 0.4,
        });
      } else {
        const size = lerp(0.07, 0.2, next() ** 1.5);
        red.push({
          x: b.x,
          z: b.z,
          y: y - size * lerp(3.5, 4.1, next()),
          turn: next() * 6.28,
          size,
          lod: 2,
          lean: next() * 0.5,
        });
      }
    }

    const undergrowthGroup = new THREE.Group();
    undergrowthGroup.name = "Undergrowth";
    under.forEach((u, i) =>
      undergrowthGroup.add(plantSpecies(u, fernSpots[i]!, `Undergrowth ${i}`, { cast: () => true })),
    );

    const tall: Spot[] = [];
    const bushy: Spot[] = [];
    const build = createLcg(88);
    for (const s of jittered(
      { x: [-330, 330], z: [-330, 60] },
      (x, z) =>
        headland(x) > 0.3 && tropicalBeachInland(x, z) < 26
          ? 3.6
          : near(x, z) < 75
            ? 3.9
            : 3.7,
      (x, z) => {
        const d = tropicalBeachInland(x, z);
        return d > lerp(27, 4.5, headland(x)) && d < 300;
      },
      63,
    )) {
      const n = near(s.x, s.z);
      const lod = n < (headland(s.x) > 0 ? 62 : 48) ? 1 : n < 80 ? 2 : 3;
      const grown = next();
      const size =
        n > 45
          ? lerp(0.62, 1.4, grown * grown) + (build() < 0.07 ? 0.45 : 0)
          : lerp(0.75, 1.15, grown);
      const isTall = next() < 0.45 && tropicalBeachInland(s.x, s.z) > FRONT_ROW;
      const turn = next() * 6.28;
      (isTall ? tall : red).push({
        x: s.x,
        z: s.z,
        y: rootedAt(s.x, s.z, size) - lerp(0.7, 0, headland(s.x)),
        turn: isTall && tropicalBeachInland(s.x, s.z) < 13 ? limbToward(0, -1, turn) : turn,
        size,
        lod,
        lean: next() * 0.08,
        stretch: [lerp(0.88, 1.2, build()), lerp(0.85, 1.22, build())],
      });
    }

    const skirts = under.map(() => [] as Spot[]);
    for (const s of [...red, ...tall]) {
      if (headland(s.x) < 0.1 || tropicalBeachInland(s.x, s.z) > 13 || s.size < 0.6) continue;
      for (let i = 0; i < 7; i++) {
        const a = build() * Math.PI * 2;
        const r = lerp(1.3, 2.7, build()) * s.size;
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        if (tropicalBeachInland(x, z) < 3.4) continue;
        const y = tropicalBeachHeight(x, z);
        if (build() < 0.6) {
          skirts[Math.floor(build() * under.length)]!.push({
            x,
            z,
            y: y - 0.03,
            turn: build() * 6.28,
            size: lerp(0.3, 0.75, build()),
            lod: 0,
            lean: build() * 0.3,
          });
        } else {
          const size = lerp(0.16, 0.3, build());
          bushy.push({
            x,
            z,
            y: y - size * 3.5,
            turn: build() * 6.28,
            size,
            lod: 2,
            lean: build() * 0.4,
          });
        }
      }
    }
    under.forEach((u, i) =>
      undergrowthGroup.add(plantSpecies(u, skirts[i]!, `Root skirt ${i}`, { cast: () => true })),
    );
    group.add(undergrowthGroup);

    const treesGroup = new THREE.Group();
    treesGroup.name = "Trees";
    treesGroup.add(
      plantSpecies(trees.red, bushy, "Root bushes"),
      plantSpecies(trees.red, red, "Hill trees"),
      plantSpecies(trees.tall, tall, "Tall hill trees"),
    );
    if (mangroveBorrowed) markPlantedBorrowed(treesGroup);
    group.add(treesGroup);

    const brushSpots = jittered(
      { x: [-170, 150], z: [-240, -30] },
      () => 4.4,
      (x, z) => tropicalBeachInland(x, z) > 38 && tropicalBeachInland(x, z) < 210,
      109,
    ).map((s) => {
      const size = lerp(0.45, 0.8, build());
      return {
        x: s.x,
        z: s.z,
        y: tropicalBeachHeight(s.x, s.z) - size * 2.6,
        turn: build() * 6.28,
        size,
        lod: 3,
      };
    });
    const brushGroup = plantSpecies(trees.red, brushSpots, "Hill brush");
    if (mangroveBorrowed) markPlantedBorrowed(brushGroup);
    group.add(brushGroup);

    await yieldSetStage(opts.progressive, group, "foliage");

    const wrackAt = (x: number) => 5.6 + signedFbm(x * 0.22, 8.1, 3) * 1.5;
    const wrackHandle: WrackLineHandle = createWrackLine({
      seed: opts.seed ?? 91,
      count: 1700,
      xRange: [-34, 60],
      standalone: false,
      heightAt: tropicalBeachHeight,
      shoreZAt: tropicalBeachShoreZ,
      wrackAt,
    });
    ownedDisposables.push(wrackHandle);
    group.add(wrackHandle.group);

    const shoreFindsHandle: ShoreFindsHandle = createShoreFinds({
      seed: opts.seed ?? 91,
      standalone: false,
      heightAt: tropicalBeachHeight,
      shoreZAt: tropicalBeachShoreZ,
      avoidNear: near,
    });
    ownedDisposables.push(shoreFindsHandle);
    group.add(shoreFindsHandle.group);

    const driftwoodGroup = new THREE.Group();
    driftwoodGroup.name = "Driftwood";
    for (const [x, d, turn, size] of DRIFTWOOD_SPOTS) {
      const z = tropicalBeachShoreZ(x) - d;
      const y = tropicalBeachHeight(x, z) - 0.06;
      if (logModel) {
        const piece = logModel.clone();
        piece.position.set(x, y, z);
        piece.rotation.y = turn;
        piece.scale.setScalar(size);
        shadowed(piece);
        driftwoodGroup.add(piece);
      } else {
        const logFallback = createFelledLog({
          length: 2.2 * size,
          radius: 0.24 * size,
          barkColor: "#786652",
          seed: Math.round(Math.abs(x * 13 + d)),
        });
        ownedDisposables.push(logFallback);
        logFallback.group.position.set(x, y + 0.1 * size, z);
        logFallback.group.rotation.y = turn;
        driftwoodGroup.add(logFallback.group);
      }
    }
    group.add(driftwoodGroup);

    let voyageHandle: VoyageSetpiecesHandle | null = null;
    const voyageGroup = new THREE.Group();
    voyageGroup.name = "VoyageSlot";
    if (opts.voyage !== false) {
      voyageHandle = await createVoyageSetpieces({
        assetsBase: opts.assetsBase,
        texturePrefix,
        palmSpecies: palm,
        mangroveSpecies: trees.red,
        initialStage: opts.voyageStage,
        waterLevel: opts.waterLevel ?? 0,
        shadowCenter: sharedUniforms.uShadowCentre.value,
        shadowReach,
        shadedFog: opts.shadedFog ?? 0.35,
      });
      ownedDisposables.push(voyageHandle);
      voyageGroup.add(voyageHandle.group);
    }
    group.add(voyageGroup);

    await yieldSetStage(opts.progressive, group, "props");

    const crowsGroup = new THREE.Group();
    crowsGroup.name = "CrowsSlot";
    let crowEntries: StandingCrowEntry[] = [];
    const crowCount = typeof opts.crows === "number" ? opts.crows : opts.crows ? 2 : 0;
    if (crowCount > 0 && opts.assetsBase !== undefined) {
      try {
        const crowsHandle: StandingCrowsHandle = await createStandingCrows({
          assetsBase: opts.assetsBase,
          count: crowCount,
        });
        ownedDisposables.push(crowsHandle);
        crowEntries = crowsHandle.crows;
        crowEntries.forEach((c, idx) => {
          const [cx, cz, cyaw] = DEFAULT_CROW_SPOTS[idx % DEFAULT_CROW_SPOTS.length]!;
          c.pose(cx, tropicalBeachHeight(cx, cz), cz, cyaw, 0, 1);
        });
        crowsGroup.add(crowsHandle.group);
      } catch {
        crowEntries = [];
      }
    }
    group.add(crowsGroup);

    const bed = createBedTexture(
      { x: [-130, 130], z: [-40, 130] },
      [1024, 768],
      (x, z) => ({ bed: tropicalBeachHeight(x, z), flowX: -0.12, flowZ: 0, river: 0 }),
    );
    ownedTextures.push(bed.texture);

    const waterGeo = tensorGrid(
      axisSteps(-1500, 1500, [[-24, 20]], 0.28, 0.09),
      axisSteps(-1500, 1800, [[-6, 14]], 0.2, 0.09),
    );
    ownedDisposables.push(waterGeo);
    const water = createRiverWater({
      name: "Beach water",
      geometry: waterGeo,
      bed,
      ...TROPICAL_WATER_PRESETS.beach,
      ringStyle: "splash",
      glintStyle: "classic",
      y: opts.waterLevel ?? 0,
    });
    ownedDisposables.push(water);
    group.add(water.mesh);

    await yieldSetStage(opts.progressive, group, "water");

    const isletAnchorPos = voyageLaneAt(voyageAlongAt(VOYAGE_PASS.islet) + 12, 11);
    const wreckAnchorPos = voyageLaneAt(voyageAlongAt(VOYAGE_PASS.wreck), -8);
    const raftAnchorPos = voyageLaneAt(voyageAlongAt(VOYAGE_PASS.raft), 3.5);
    const laneHeading = Math.atan2(VOYAGE_LANE.heading.x, VOYAGE_LANE.heading.y);

    const anchors: Record<TropicalBeachAnchor, SetAnchor> = {
      dropSpot: {
        pos: new THREE.Vector3(-3.5, tropicalBeachHeight(-3.5, -9.4), -9.4),
        yaw: 1.3,
      },
      baskShore: {
        pos: new THREE.Vector3(-0.4, tropicalBeachHeight(-0.4, -2.0), -2.0),
        yaw: 0.95,
      },
      surfEntry: {
        pos: new THREE.Vector3(0, 0, 2.7),
        yaw: 0.45,
      },
      islet: voyageHandle?.anchors.islet ?? {
        pos: new THREE.Vector3(isletAnchorPos.x, 0, isletAnchorPos.y),
        yaw: laneHeading,
      },
      shipwreck: voyageHandle?.anchors.shipwreck ?? {
        pos: new THREE.Vector3(wreckAnchorPos.x, -2.6, wreckAnchorPos.y),
        yaw: laneHeading + 2.2,
      },
      raft: voyageHandle?.anchors.raft ?? {
        pos: new THREE.Vector3(raftAnchorPos.x, -0.32, raftAnchorPos.y),
        yaw: laneHeading + 0.7,
      },
      crowPerch: {
        pos: new THREE.Vector3(1.51, tropicalBeachHeight(1.51, -0.62), -0.62),
        yaw: 0.95 + Math.PI * 0.8,
      },
    };

    const parts: Record<TropicalBeachPart, THREE.Object3D> = {
      ground: ground.mesh,
      water: water.mesh,
      palms: palmsGroup,
      undergrowth: undergrowthGroup,
      trees: treesGroup,
      brush: brushGroup,
      wrack: wrackHandle.group,
      shoreFinds: shoreFindsHandle.group,
      driftwood: driftwoodGroup,
      voyage: voyageGroup,
      crows: crowsGroup,
    };

    const recommendedLights: readonly SetLightHint[] = [
      {
        name: "TropicalBeachDaySun",
        kind: "spot",
        pos: new THREE.Vector3(24, 52, -58),
        target: new THREE.Vector3(-0.3, 0, -2.4),
        color: "#fff1dc",
        intensity: 6.4,
        angle: 1.1,
        castShadow: true,
      },
      {
        name: "TropicalBeachSandBounce",
        kind: "area",
        pos: new THREE.Vector3(-0.3, 0.5, -2.4),
        target: new THREE.Vector3(-0.3, 4.0, -2.4),
        color: "#e8c99a",
        intensity: 1.15,
        size: [14, 14],
      },
    ];

    const setShadowBounds: TropicalBeachSetHandle["setShadowBounds"] = (
      centerOrCx,
      reachOrCz,
      reachArg,
    ) => {
      if (disposed) return;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let reach = shadowReach;
      if (typeof centerOrCx === "number") {
        cx = centerOrCx;
        cz = reachOrCz ?? 0;
        reach = reachArg ?? shadowReach;
      } else if (centerOrCx instanceof THREE.Vector3) {
        cx = centerOrCx.x;
        cy = centerOrCx.y;
        cz = centerOrCx.z;
        reach = reachOrCz ?? shadowReach;
      } else {
        cx = centerOrCx[0];
        cy = centerOrCx[1];
        cz = centerOrCx[2];
        reach = reachOrCz ?? shadowReach;
      }
      sharedUniforms.uShadowCentre.value.set(cx, cy, cz);
      sharedUniforms.uShadowReach.value = reach;
      ground.setShadowBounds([cx, cy, cz], reach);
      voyageHandle?.setShadowBounds([cx, cy, cz], reach);
    };

    return {
      group,
      bounds,
      anchors,
      parts,
      recommendedLights,
      lightingPresetIds: ["tropicalBeach"],
      ground,
      water,
      voyage: voyageHandle,
      dent: dentHandle,
      crows: crowEntries,
      heightAt: tropicalBeachHeight,
      shoreZAt: tropicalBeachShoreZ,
      inlandAt: tropicalBeachInland,
      update: (t: number) => {
        if (disposed) return;
        sharedUniforms.uTime.value = t;
        water.update(t);
        if (crowEntries.length > 0) {
          crowEntries.forEach((c, i) => {
            const [cx, cz, cyaw] = DEFAULT_CROW_SPOTS[i % DEFAULT_CROW_SPOTS.length]!;
            c.pose(cx, tropicalBeachHeight(cx, cz), cz, cyaw, t * 1.6, 1);
          });
        }
      },
      setSkyLight: (color) => {
        if (disposed) return;
        water.setSkyLight(color);
      },
      setWind: (value: number) => {
        if (disposed) return;
        sharedUniforms.uWind.value = Number.isFinite(value) ? Math.max(0, value) : 0;
      },
      setDaylight: (day01: number) => {
        if (disposed) return;
        applyDaylightState(day01);
      },
      setWaterLevel: (y: number) => {
        if (disposed) return;
        ground.setWaterLevel(y);
        voyageHandle?.setWaterLevel(y);
        water.mesh.position.y = y;
      },
      setShadowBounds,
      setVoyageTime: (t: number) => {
        if (disposed) return;
        voyageHandle?.setVoyageTime(t);
      },
      showVoyageStage: (stage: VoyageStage) => {
        if (disposed) return;
        voyageHandle?.showVoyageStage(stage);
      },
      pressDent: (k: number) => {
        if (disposed) return;
        dentHandle?.press(k);
      },
      counts: {
        red: red.length,
        tall: tall.length,
        palms: palmSpots.length,
        bushes: bushes.length,
      },
      dispose: cleanup,
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}
