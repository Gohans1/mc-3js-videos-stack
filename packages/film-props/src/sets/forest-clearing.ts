import { loadModel, loadTexture, metreUv, standModel } from "film-stage/assets";
import {
  axisSteps,
  createBiasedGround,
  createGrassFieldLOD,
  signedFbm,
  growSpruceSpecies,
  jittered,
  plantSpecies,
  sowGrassField,
  type BiasedGroundHandle,
  type GrassFieldLODSpecies,
  type SownGrassField,
  type SpeciesHandle,
  type Spot,
  type TerrainLayerSpec,
} from "film-stage/nature";
import * as THREE from "three";

import { pbrConcrete, pbrLeather, pbrWood } from "../materials";
import {
  createCampfire,
  createDryingRack,
  createFelledLog,
  createFlyingSaucer,
  createHideHut,
  type CampfireHandle,
  type DryingRackHandle,
  type FelledLogHandle,
  type FlyingSaucerHandle,
  type HideHutHandle,
} from "../outdoor-kit";
import {
  type AssetRecommendation,
  cloneBorrowedMaterial,
  cloneBorrowedModel,
  createRng,
  disposeObject3D,
  mountOrFallback,
  shadowed,
  tryLoadOptionalSurface,
  yieldSetStage,
} from "../shared";
import type { SetAnchor, SetHandle, SetLightHint, SetProgressiveOptions } from "./types";

export const FOREST_CLEARING_ASSETS: readonly AssetRecommendation[] = [
  { slot: "soil", id: "polyhaven:forest_ground_04", license: "CC0 1.0", note: "2k pebbly forest clearing dirt" },
  { slot: "cover", id: "polyhaven:forest_leaves_02", license: "CC0 1.0", note: "2k forest needle/leaf litter" },
  { slot: "bark", id: "polyhaven:pine_bark", license: "CC0 1.0", note: "2k pine/spruce bark for trunks, huts & logs" },
  { slot: "leather", id: "polyhaven:brown_leather", license: "CC0 1.0", note: "2k tanned hide for huts & drying rack" },
  { slot: "spruceBranch", id: "derived:spruce-branch", license: "CC0 1.0", note: "Baked from Poly Haven fir_tree_01 via scripts/tools/bake-spruce.py" },
  { slot: "boulder", id: "polyhaven:namaqualand_boulder_04", license: "CC0 1.0", note: "1k --slim clearing rock" },
  { slot: "slab", id: "polyhaven:namaqualand_boulder_02", license: "CC0 1.0", note: "1k --slim flat clearing boulder" },
  { slot: "fallenLog", id: "local:fallen-wooden-log.glb", license: "CC0 1.0", note: "Mint.gg CC0 mossy fallen wooden log" },
  { slot: "sky", id: "polyhaven:qwantani_night_puresky", license: "CC0 1.0", note: "4k starry night clearing sky" },
];

export type ForestClearingAnchor = "wolves" | "campfire" | "caveman" | "gatherer" | "huts";
export type ForestClearingPart = "camp" | "ground" | "grass" | "spruces" | "boulders" | "logs";

export interface ForestClearingModels {
  boulder?: THREE.Object3D | null;
  slab?: THREE.Object3D | null;
  fallenLog?: THREE.Object3D | null;
}

export interface ForestClearingSurfaces {
  bark?: THREE.MeshStandardMaterial;
  leather?: THREE.MeshStandardMaterial;
}

export interface ForestClearingTextures {
  spruceBranchColor?: THREE.Texture | null;
  spruceBranchNormal?: THREE.Texture | null;
}

export interface ForestClearingGroundOptions {
  texturePrefix?: string;
  soil?: TerrainLayerSpec;
  cover?: TerrainLayerSpec;
}

export interface ForestClearingSetOptions {
  assetsBase?: string;
  camp?: boolean;
  ufo?: boolean;
  fallenLog?: boolean;
  models?: ForestClearingModels;
  surfaces?: ForestClearingSurfaces;
  textures?: ForestClearingTextures;
  ground?: ForestClearingGroundOptions;
  wind?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  seed?: number;
  progressive?: SetProgressiveOptions;
}

export interface ForestClearingSetHandle extends SetHandle<ForestClearingAnchor, ForestClearingPart> {
  recommendedLights: readonly SetLightHint[];
  update: (t: number) => void;
  ground: BiasedGroundHandle;
  fire: CampfireHandle | null;
  ufo: FlyingSaucerHandle | null;
  lightingPresetIds: readonly ["wolfClearing", "prehistoricCamp"];
  heightAt: (x: number, z: number) => number;
  setShadowBounds: (
    centerOrCx: number | readonly [number, number, number] | THREE.Vector3,
    reachOrCz?: number,
    reachArg?: number,
  ) => void;
  setCampVisible: (visible: boolean) => void;
}

const FOREST = { base: "#1f3016", tip: "#5f7a3c", straw: "#8d8456", dry: 0.16, through: "#8fb055" } as const;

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

export function clearingGroundHeight(x: number, z: number): number {
  const d = Math.hypot(x, z * 0.9);
  return (
    signedFbm(x * 0.5 + 2, z * 0.5, 3) * 0.05 * smooth(d, 0.8, 2.4) +
    signedFbm(x * 0.09, z * 0.09 + 5, 3) * 1.2 * smooth(d, 8, 22) +
    smooth(d, 11, 60) * 2.5
  );
}

function clearingEdge(x: number, z: number): number {
  return Math.hypot(x * 0.92, z * (z > 0 ? 0.72 : 1)) + signedFbm(x * 0.3 + 6, z * 0.3, 2) * 2.2;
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
    diff[p + 1] = Math.max(0, Math.min(255, Math.round(baseRgb[1] + n * 0.9)));
    diff[p + 2] = Math.max(0, Math.min(255, Math.round(baseRgb[2] + n * 0.8)));
    diff[p + 3] = 255;
    norm[p] = Math.round(128 + (rng() - 0.5) * 32);
    norm[p + 1] = Math.round(128 + (rng() - 0.5) * 32);
    norm[p + 2] = 246;
    norm[p + 3] = 255;
    arm[p] = Math.round(225 + (rng() - 0.5) * 40);
    arm[p + 1] = Math.round(218 + (rng() - 0.5) * 30);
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
    const n = 0.8 + 0.36 * (0.5 + 0.5 * signedFbm(vx * 2.1 + seed, vz * 2.1 - seed, 2));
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

function buildTwigsMesh(seed: number, count: number, reach: readonly [number, number], material: THREE.Material): THREE.InstancedMesh {
  const next = createLcg(seed);
  const g = new THREE.CylinderGeometry(0.0035, 0.0065, 1, 6, 5).translate(0, 0.5, 0);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    p.setX(i, p.getX(i) + 0.03 * Math.sin(p.getY(i) * 5));
    p.setZ(i, p.getZ(i) + 0.02 * Math.sin(p.getY(i) * 8 + 1));
  }
  g.computeVertexNormals();
  const mesh = new THREE.InstancedMesh(metreUv(g), material, count);
  mesh.name = "ForestTwigs";
  const e = new THREE.Euler();
  for (let i = 0; i < count; i++) {
    const a = next() * Math.PI * 2;
    const r = lerp(reach[0], reach[1], Math.sqrt(next()));
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const long = 0.12 + 0.5 * next() ** 2;
    mesh.setMatrixAt(
      i,
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, clearingGroundHeight(x, z) + 0.008, z),
        new THREE.Quaternion()
          .setFromEuler(e.set(Math.PI / 2 - 0.04 * next(), 0, next() * 6.28, "YXZ"))
          .premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, next() * 6.28, 0))),
        new THREE.Vector3(0.7 + 0.9 * next(), long, 0.7 + 0.9 * next()),
      ),
    );
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

async function tryLoadOptionalModel(base: string | undefined, rel: string, name: string): Promise<THREE.Object3D | null> {
  if (base === undefined) return null;
  try {
    return await loadModel(joinAssetUrl(base, rel), name);
  } catch {
    return null;
  }
}

async function tryLoadOptionalTexture(
  base: string | undefined,
  rel: string,
  srgb: boolean,
  anisotropy?: number,
): Promise<THREE.Texture | null> {
  if (base === undefined) return null;
  try {
    return await loadTexture(joinAssetUrl(base, rel), { srgb, ...(anisotropy ? { anisotropy } : {}) });
  } catch {
    return null;
  }
}

export async function createForestClearingSet(
  opts: ForestClearingSetOptions = {},
): Promise<ForestClearingSetHandle> {
  const seed = opts.seed ?? 90;
  const group = new THREE.Group();
  group.name = "ForestClearingSet";
  const bounds = new THREE.Box3(new THREE.Vector3(-18, -0.5, -18), new THREE.Vector3(18, 16, 18));
  group.userData.framingBounds = bounds;

  const ownedTextures: THREE.Texture[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const ownedModels: THREE.Object3D[] = [];
  const skipMaterials: THREE.Material[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  if (opts.surfaces?.bark) skipMaterials.push(opts.surfaces.bark);
  if (opts.surfaces?.leather) skipMaterials.push(opts.surfaces.leather);

  const shadowCenter = new THREE.Vector3(0, 0, 0.8);
  if (opts.shadowCenter instanceof THREE.Vector3) shadowCenter.copy(opts.shadowCenter);
  else if (opts.shadowCenter) shadowCenter.set(opts.shadowCenter[0], opts.shadowCenter[1], opts.shadowCenter[2]);
  const shadowReach = opts.shadowReach ?? 6.5;

  const sharedUniforms = {
    uTime: { value: 0 },
    uWind: { value: opts.wind ?? 1 },
    uDrought: { value: 0 },
    uShadowCentre: { value: shadowCenter.clone() },
    uShadowReach: { value: shadowReach },
  };

  const texturePrefix =
    opts.ground?.texturePrefix ??
    (opts.assetsBase !== undefined ? joinAssetUrl(opts.assetsBase, "textures") : undefined);
  const canLoadGroundFromDisk = Boolean(texturePrefix);

  const cleanup = () => {
    for (const d of disposables) d.dispose();
    for (const tex of ownedTextures) tex.dispose();
    for (const mat of ownedMaterials) mat.dispose();
    for (const model of ownedModels) disposeObject3D(model);
    disposeObject3D(group, { skipMaterials: skipMaterials.length ? skipMaterials : undefined });
  };

  try {
  const soilSpec: TerrainLayerSpec = opts.ground?.soil ?? {
    tile: 3.1,
    tint: "#b3aca2",
    gain: 0.95,
    normal: 1.3,
    ...(canLoadGroundFromDisk
      ? { folder: "forest_ground_04" }
      : { textures: makeProceduralLayerTextures([102, 88, 74], 34, seed + 101, ownedTextures) }),
  };

  const coverSpec: TerrainLayerSpec = opts.ground?.cover ?? {
    tile: 2.6,
    tint: "#a39d8c",
    gain: 0.8,
    normal: 1.3,
    ...(canLoadGroundFromDisk
      ? { folder: "forest_leaves_02" }
      : { textures: makeProceduralLayerTextures([84, 72, 54], 30, seed + 102, ownedTextures) }),
  };

  const includeFallenLog = opts.fallenLog === true || Boolean(opts.models?.fallenLog);
  const [
    barkLoaded,
    spruceBarkLoaded,
    leatherLoaded,
    branchColorLoaded,
    branchNormalLoaded,
    boulderLoaded,
    slabLoaded,
    fallenLogLoaded,
  ] = await Promise.all([
    opts.surfaces?.bark
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/pine_bark/", ownedTextures, { color: "#bda489", normalScale: 1.2 }),
    opts.surfaces?.bark
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/pine_bark/", ownedTextures, { color: "#bda489", normalScale: 1.2, repeat: [1, 1] }),
    opts.surfaces?.leather
      ? Promise.resolve(null)
      : tryLoadOptionalSurface(opts.assetsBase, "textures/brown_leather/", ownedTextures, { normalScale: 1.6 }),
    opts.textures?.spruceBranchColor !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalTexture(opts.assetsBase, "textures/spruce-branch/spruce_branch.png", true, 8),
    opts.textures?.spruceBranchNormal !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalTexture(opts.assetsBase, "textures/spruce-branch/spruce_branch_nor.jpg", false, 8),
    opts.models?.boulder !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(opts.assetsBase, "models/namaqualand_boulder_04/namaqualand_boulder_04_1k.gltf", "Boulder"),
    opts.models?.slab !== undefined
      ? Promise.resolve(null)
      : tryLoadOptionalModel(opts.assetsBase, "models/namaqualand_boulder_02/namaqualand_boulder_02_1k.gltf", "BoulderSlab"),
    includeFallenLog && opts.models?.fallenLog === undefined
      ? tryLoadOptionalModel(opts.assetsBase, "models/fallen-wooden-log.glb", "FallenWoodenLog")
      : Promise.resolve(null),
  ]);

  if (barkLoaded) ownedMaterials.push(barkLoaded);
  if (spruceBarkLoaded) ownedMaterials.push(spruceBarkLoaded);
  if (leatherLoaded) ownedMaterials.push(leatherLoaded);
  if (branchColorLoaded) ownedTextures.push(branchColorLoaded);
  if (branchNormalLoaded) ownedTextures.push(branchNormalLoaded);
  if (boulderLoaded) ownedModels.push(boulderLoaded);
  if (slabLoaded) ownedModels.push(slabLoaded);
  if (fallenLogLoaded) ownedModels.push(fallenLogLoaded);

  const barkMat =
    opts.surfaces?.bark ??
    barkLoaded ??
    pbrWood({ color: "#5e4634", roughness: 0.9, resolution: 256, seed: seed + 11 });
  const spruceBarkMat = opts.surfaces?.bark ?? spruceBarkLoaded ?? barkMat;
  const leatherMat =
    opts.surfaces?.leather ??
    leatherLoaded ??
    pbrLeather({ color: "#6b482e", roughness: 0.72, side: THREE.DoubleSide, resolution: 256, seed: seed + 12 });
  if (!opts.surfaces?.bark && !barkLoaded) ownedMaterials.push(barkMat);
  if (!opts.surfaces?.leather && !leatherLoaded) ownedMaterials.push(leatherMat);

  const ground = await createBiasedGround({
    name: "Clearing",
    xs: axisSteps(-60, 60, [[-5, 5]], 0.16, 0.08),
    zs: axisSteps(-70, 40, [[-5, 6]], 0.16, 0.08),
    heightAt: clearingGroundHeight,
    coverAt: (x, z) => smooth(clearingEdge(x, z), 5.2, 8.6) * 0.9 + 0.12 * smooth(clearingEdge(x, z), 1.5, 4),
    soil: soilSpec,
    cover: coverSpec,
    shadowCenter: sharedUniforms.uShadowCentre.value,
    shadowReach,
    texturePrefix,
  });
  disposables.push(ground);
  group.add(ground.mesh);

  await yieldSetStage(opts.progressive, group, "ground");

  const branchColorMap = opts.textures?.spruceBranchColor ?? branchColorLoaded ?? null;
  const branchNormalMap = opts.textures?.spruceBranchNormal ?? branchNormalLoaded ?? null;
  const spruceSpecies: SpeciesHandle[] = [];
  for (const cfg of [
    { height: 13, reach: 2.9, skirt: 1.5, seed: 3 },
    { height: 10.5, reach: 2.5, skirt: 0.5, seed: 14 },
    { height: 15.5, reach: 2.8, skirt: 3, seed: 27 },
  ]) {
    const sp = growSpruceSpecies({
      ...cfg,
      bark: spruceBarkMat,
      branchColorMap,
      branchNormalMap,
      sharedUniforms,
    });
    disposables.push(sp);
    spruceSpecies.push(sp);
    await yieldSetStage(opts.progressive, group, "spruces-species");
  }

  const next = createLcg(seed);
  const woods: Spot[][] = [[], [], []];
  for (const p of jittered(
    { x: [-46, 46], z: [-56, 34] },
    (x, z) => lerp(2.5, 3.2, smooth(clearingEdge(x, z), 10, 26)),
    (x, z) => clearingEdge(x, z) > 9.2 && !(Math.abs(x) < 9 && z > 2),
    15,
    0.6,
  )) {
    const d = clearingEdge(p.x, p.z);
    const lod = d < 13.5 ? 0 : d < 22 ? 1 : 2;
    woods[Math.floor(next() * 3)]!.push({
      x: p.x,
      y: clearingGroundHeight(p.x, p.z) - 0.05,
      z: p.z,
      turn: next() * 6.28,
      size: 0.72 + 0.5 * next(),
      lod,
      lean: 0.03,
    });
  }
  const spruces = new THREE.Group();
  spruces.name = "Spruces";
  woods.forEach((spots, i) => {
    if (spots.length > 0) {
      spruces.add(plantSpecies(spruceSpecies[i]!, spots, `Spruce ${i + 1}`, { cast: (lod) => lod < 2 }));
    }
  });
  group.add(spruces);

  await yieldSetStage(opts.progressive, group, "spruces");

  const grassSpecies: GrassFieldLODSpecies = createGrassFieldLOD(
    { blades: 46, tall: [0.1, 0.34], wide: 0.0036, spread: 0.11, bend: 0.85, seeds: 0, seed: 23 },
    FOREST,
    { name: "ClearingForestGrass", sharedUniforms },
  );
  disposables.push(grassSpecies);

  const herbs: Spot[] = [];
  for (const p of jittered(
    { x: [-18, 18], z: [-19, 14] },
    (x, z) => lerp(0.5, 0.16, smooth(clearingEdge(x, z), 5, 9)),
    (x, z) => next() < smooth(clearingEdge(x, z), 4.2, 8.2) * 0.85 + 0.01,
    6,
    9,
  )) {
    herbs.push({
      x: p.x,
      y: clearingGroundHeight(p.x, p.z),
      z: p.z,
      turn: next() * 6.28,
      size: 0.6 + 0.7 * next(),
      lod: clearingEdge(p.x, p.z) < 7.5 ? 0 : 1,
      lean: 0.15,
    });
  }
  const grass: SownGrassField = sowGrassField(grassSpecies, herbs, "Forest grass");
  disposables.push(grass);
  group.add(grass);

  await yieldSetStage(opts.progressive, group, "grass");

  const boulders = new THREE.Group();
  boulders.name = "Boulders";
  const boulderSrc = opts.models?.boulder ?? boulderLoaded ?? null;
  const slabSrc = opts.models?.slab ?? slabLoaded ?? null;

  const boulderSpots: readonly [boolean, number, number, number, number, number][] = [
    [true, 5.4, -10.6, 0.6, 1.5, 0.4],
    [false, 2.9, -11.9, 2.1, 1.9, 0.3],
    [true, 8.4, -9.2, 3.3, 1.2, 0.3],
    [true, -8.6, -8.4, 4.4, 0.8, 0.25],
    [false, -10.5, -3.6, 1.2, 0.8, 0.2],
  ];
  boulderSpots.forEach(([isBoulder, rx, rz, turn, size, sink], idx) => {
    const src = isBoulder ? boulderSrc : slabSrc;
    const rockObj = src
      ? cloneNativeModel(src, [rx, clearingGroundHeight(rx, rz) - sink, rz], turn, size, `ClearingRock${idx}`)
      : mountOrFallback(
          null,
          {
            height: (isBoulder ? 1.9 : 0.88) * size,
            position: [rx, clearingGroundHeight(rx, rz) - sink, rz],
            yaw: turn,
            name: `ClearingRock${idx}`,
          },
          () => makeProceduralBoulder(isBoulder ? 0.95 : 0.9, isBoulder ? 0.85 : 0.48, seed + 20 + idx, "#6d6860"),
        );
    boulders.add(rockObj);
  });

  let pebbleTemplate: THREE.Object3D;
  let pebbleMat: THREE.Material | undefined;
  if (boulderSrc) {
    const cloned = cloneBorrowedModel(boulderSrc);
    pebbleTemplate = standModel(cloned, 0.17);
    pebbleTemplate.name = "ClearingPebbleTemplate";
    pebbleTemplate.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (Array.isArray(o.material)) {
        o.material = o.material.map((m) => {
          const c = cloneBorrowedMaterial(m as THREE.MeshStandardMaterial);
          c.color.set("#77726b");
          ownedMaterials.push(c);
          pebbleMat ??= c;
          return c;
        });
      } else if (o.material) {
        const c = cloneBorrowedMaterial(o.material as THREE.MeshStandardMaterial);
        c.color.set("#77726b");
        ownedMaterials.push(c);
        pebbleMat ??= c;
        o.material = c;
      }
    });
    shadowed(pebbleTemplate);
  } else {
    pebbleTemplate = makeProceduralBoulder(0.14, 0.65, seed + 40, "#77726b");
    pebbleTemplate.name = "ClearingPebbleTemplate";
    ownedModels.push(pebbleTemplate);
    pebbleTemplate.traverse((o) => {
      if (o instanceof THREE.Mesh && !pebbleMat) {
        pebbleMat = Array.isArray(o.material) ? o.material[0] : o.material;
      }
    });
  }
  for (let i = 0; i < 46; i++) {
    const a = next() * 6.28;
    const r = 1.3 + 7 * Math.sqrt(next());
    const px = Math.cos(a) * r;
    const pz = Math.sin(a) * r;
    const size = 0.08 + 0.3 * next() ** 3;
    const s = pebbleTemplate.clone();
    s.scale.multiplyScalar(size);
    s.position.set(px, clearingGroundHeight(px, pz) - 0.006, pz);
    s.rotation.set(next(), next() * 6, 0);
    boulders.add(s);
  }
  boulders.add(buildTwigsMesh(6, 150, [1.2, 9], barkMat));
  group.add(boulders);

  const logsGroup = new THREE.Group();
  logsGroup.name = "FallenLogs";
  const fallenLogSrc = opts.models?.fallenLog ?? fallenLogLoaded ?? null;
  if (includeFallenLog) {
    const fallenLog = mountOrFallback(
      fallenLogSrc,
      {
        height: 0.48,
        position: [-4.2, clearingGroundHeight(-4.2, 2.8) - 0.04, 2.8],
        yaw: 0.95,
        name: "FallenWoodenLog",
      },
      () => {
        const h = createFelledLog({ length: 2.6, radius: 0.22, barkMaterial: barkMat, seed: seed + 50 });
        disposables.push(h);
        return h.group;
      },
    );
    logsGroup.add(fallenLog);
  }
  group.add(logsGroup);

  await yieldSetStage(opts.progressive, group, "boulders");

  const campGroup = new THREE.Group();
  campGroup.name = "Camp";
  let fireHandle: CampfireHandle | null = null;
  let ufoHandle: FlyingSaucerHandle | null = null;

  if (opts.camp !== false) {
    const campfireBark = cloneBorrowedMaterial(barkMat);
    campfireBark.color.set("#b09a84");
    campfireBark.normalScale.set(1, 1);
    ownedMaterials.push(campfireBark);

    fireHandle = createCampfire({
      style: "layered",
      lightPower: 13.5,
      castShadow: true,
      barkMaterial: campfireBark,
      stoneMaterial: pebbleMat,
      stoneObject: pebbleTemplate,
      seed: 14,
    });
    disposables.push(fireHandle);

    const hutA: HideHutHandle = createHideHut({
      detail: "high",
      barkMaterial: barkMat,
      leatherMaterial: leatherMat,
      seed: 41,
    });
    hutA.group.position.set(0.05, 0, -3.5);
    disposables.push(hutA);

    const hutB = hutA.group.clone();
    hutB.position.set(-5.2, 0, -4.6);
    hutB.rotation.y = 0.7;

    const seatA: FelledLogHandle = createFelledLog({
      length: 0.98,
      radius: 0.215,
      barkMaterial: barkMat,
      seed: 4,
    });
    seatA.group.name = "CavemanLogSeat";
    seatA.group.position.set(-0.33, clearingGroundHeight(-0.33, 1.34) - 0.03, 1.34);
    seatA.group.rotation.y = -0.2;
    disposables.push(seatA);

    const sharedEndGrain = Array.isArray(seatA.mesh.material) ? seatA.mesh.material[1] : undefined;
    const seatB: FelledLogHandle = createFelledLog({
      length: 0.98,
      radius: 0.215,
      barkMaterial: barkMat,
      endGrainMaterial: sharedEndGrain,
      seed: 12,
    });
    seatB.group.name = "GathererLogSeat";
    seatB.group.position.set(-1.1, clearingGroundHeight(-1.1, -0.54) - 0.03, -0.54);
    seatB.group.rotation.y = 1.15;
    disposables.push(seatB);

    const rackLeather = cloneBorrowedMaterial(leatherMat);
    rackLeather.side = THREE.DoubleSide;
    const rack: DryingRackHandle = createDryingRack({
      barkMaterial: barkMat,
      leatherMaterial: rackLeather,
      embed: 0.1,
      seed: 1,
    });
    rack.group.position.set(3.0, 0, -0.9);
    rack.group.rotation.y = -0.45;
    disposables.push(rack);
    ownedMaterials.push(rackLeather);

    campGroup.add(fireHandle.group, hutA.group, hutB, seatA.group, seatB.group, rack.group);

    if (opts.ufo !== false) {
      ufoHandle = createFlyingSaucer({ visible: false });
      ufoHandle.group.scale.setScalar(0.62);
      disposables.push(ufoHandle);
      campGroup.add(ufoHandle.group);
    }
  }
  group.add(campGroup);

  const anchors: Record<ForestClearingAnchor, SetAnchor> = {
    wolves: { pos: new THREE.Vector3(0.05, clearingGroundHeight(0.05, 0.35), 0.35), yaw: -0.95 },
    campfire: { pos: new THREE.Vector3(0, clearingGroundHeight(0, 0), 0), yaw: 0 },
    caveman: { pos: new THREE.Vector3(-0.28, clearingGroundHeight(-0.28, 1.28), 1.28), yaw: 2.35, seatY: 0.44 },
    gatherer: { pos: new THREE.Vector3(-1.06, clearingGroundHeight(-1.06, -0.5), -0.5), yaw: 1.16, seatY: 0.42 },
    huts: { pos: new THREE.Vector3(0.05, clearingGroundHeight(0.05, -3.5), -3.5), yaw: 0 },
  };

  const parts: Record<ForestClearingPart, THREE.Object3D> = {
    camp: campGroup,
    ground: ground.mesh,
    grass,
    spruces,
    boulders,
    logs: logsGroup,
  };

  const recommendedLights: readonly SetLightHint[] = [
    {
      name: "WolfClearingMoonKey",
      kind: "spot",
      pos: new THREE.Vector3(14.6, 15.6, -3.1),
      target: new THREE.Vector3(0, 0, 0.8),
      color: "#86a8f5",
      intensity: 7.6,
      nightIntensity: 7.6,
      angle: 0.9,
      castShadow: true,
    },
    {
      name: "WolfClearingSkyFill",
      kind: "area",
      pos: new THREE.Vector3(0, 12, 0),
      target: new THREE.Vector3(0, 0, 0),
      color: "#6d8bd0",
      intensity: 3.3,
      nightIntensity: 3.3,
      size: [16, 16],
    },
    {
      name: "PrehistoricCampMoonKey",
      kind: "spot",
      pos: new THREE.Vector3(10.5, 14.9, -8.2),
      target: new THREE.Vector3(0, 0.3, 0),
      color: "#86a8f5",
      intensity: 0.8,
      nightIntensity: 0.8,
      angle: 0.9,
      castShadow: true,
    },
    {
      name: "CampfirePracticalGlow",
      kind: "point",
      pos: new THREE.Vector3(0, 0.42, 0),
      color: "#ff8c3a",
      intensity: 13.5,
      nightIntensity: 13.5,
      castShadow: true,
    },
  ];

  const setShadowBounds: ForestClearingSetHandle["setShadowBounds"] = (centerOrCx, reachOrCz, reachArg) => {
    ground.setShadowBounds(centerOrCx, reachOrCz, reachArg);
    grassSpecies.setShadowBounds(centerOrCx, reachOrCz, reachArg);
  };

  return {
    group,
    bounds,
    anchors,
    parts,
    recommendedLights,
    lightingPresetIds: ["wolfClearing", "prehistoricCamp"],
    ground,
    fire: fireHandle,
    ufo: ufoHandle,
    heightAt: clearingGroundHeight,
    setShadowBounds,
    setCampVisible: (visible: boolean) => {
      campGroup.visible = visible;
    },
    update: (t: number) => {
      sharedUniforms.uTime.value = t;
      grassSpecies.update(t);
      for (const sp of spruceSpecies) sp.update(t, sharedUniforms.uWind.value);
      fireHandle?.update(t + 39, 13.5);
    },
    dispose: cleanup,
  };
  } catch (err) {
    group.removeFromParent();
    cleanup();
    throw err;
  }
}
