import { createGrassField, type GrassFieldHandle } from "film-stage/grass";
import { createLayeredTerrain, type LayeredTerrainHandle, type TerrainLayerSpec } from "film-stage/nature";
import * as THREE from "three";

import { pbrConcrete } from "../materials";
import {
  type AssetRecommendation,
  cloneBorrowedMaterial,
  createRng,
  disposeObject3D,
  yieldSetStage,
} from "../shared";
import { createGambrelBarn, type GambrelBarnHandle, type GambrelBarnOptions } from "../farm/barn";
import { createCropRows, type CropRowsHandle } from "../farm/crops";
import { createHayFeeder, createWaterBucket, type HayFeederHandle } from "../farm/feeder";
import { createPaddockFence, type FencePoint, type PaddockFenceHandle } from "../farm/fence";
import { applyPastureMottle, type FarmSurfaces, type PastureMottleOptions } from "../farm/materials";
import { createSheepFlock, insidePolygon, scatterFlock, type SheepFlockHandle, type SheepFlockOptions, type SheepSpot } from "../farm/sheep";
import { createTreeBelt, growTreeVariants, type TreeBeltHandle, type TreeSpot, treeSpotsIn } from "../farm/trees";
import type { SetAnchor, SetHandle, SetProgressiveOptions } from "./types";

export const FARM_ASSETS: readonly AssetRecommendation[] = [
  { slot: "sheep", id: "sketchfab:11d84b8881dd4e5fae326ace6b1515ef", license: "CC BY 4.0", note: "Realistic Woolly Sheep by 3Dima; get with --slim" },
  { slot: "trees", id: "sketchfab:fe67c886eebf4bcb988d7c45e69995ad", license: "CC BY 4.0", note: "EZ-Tree broadleaf collection; without it the set grows EZ-Tree variants in the browser" },
  { slot: "siding", id: "polyhaven:distressed_painted_planks", license: "CC0 1.0", note: "Vertical painted boards; the set tints them barn red" },
  { slot: "trim", id: "polyhaven:distressed_painted_planks", license: "CC0 1.0", note: "Same boards tinted white for trim, doors and fence" },
  { slot: "roof", id: "polyhaven:corrugated_iron", license: "CC0 1.0" },
  { slot: "foundation", id: "polyhaven:concrete_wall_003", license: "CC0 1.0", note: "Any light concrete scan" },
  { slot: "hay", id: "polyhaven:thatch_roof_angled", license: "CC0 1.0" },
  { slot: "rack", id: "polyhaven:weathered_plank_siding", license: "CC0 1.0" },
  { slot: "road", id: "polyhaven:asphalt_02", license: "CC0 1.0" },
  { slot: "groundCover", id: "ambientcg:Grass004", license: "CC0 1.0", note: "Green pasture; real-asset pack-surface it, then pass its maps as ground.cover.textures" },
  { slot: "groundDirt", id: "polyhaven:park_dirt", license: "CC0 1.0" },
  { slot: "sky", id: "polyhaven:kloofendal_48d_partly_cloudy_puresky", license: "CC0 1.0" },
];

export type FarmAnchor = "barnDoor" | "barnBackDoor" | "feeder" | "paddockCentre" | "gate" | "roadNear" | "droneHero";
export type FarmPart = "ground" | "barn" | "fence" | "flock" | "feeder" | "buckets" | "trees" | "crops" | "road" | "grass";

export interface FarmModels {
  sheep?: THREE.Object3D | null;
  sheepFacing?: "+z" | "-z" | "+x" | "-x";
  trees?: readonly THREE.Object3D[];
}

export interface FarmGround {
  texturePrefix?: string;
  cover?: TerrainLayerSpec;
  dirt?: TerrainLayerSpec;
  mottle?: PastureMottleOptions | false;
}

export interface FarmSetOptions {
  models?: FarmModels;
  surfaces?: FarmSurfaces & { road?: THREE.MeshStandardMaterial };
  ground?: FarmGround;
  barn?: Omit<GambrelBarnOptions, "surfaces">;
  sheepCount?: number;
  sheep?: Pick<SheepFlockOptions, "tint" | "gain" | "height">;
  grass?: boolean | { nearCount?: number; farCount?: number; nearRadius?: number; farRadius?: number };
  crops?: boolean;
  road?: boolean;
  treeDensity?: number;
  shadowCenter?: readonly [number, number, number];
  shadowReach?: number;
  seed?: number;
  progressive?: SetProgressiveOptions;
}

export interface FarmSetHandle extends SetHandle<FarmAnchor, FarmPart> {
  barn: GambrelBarnHandle;
  fence: PaddockFenceHandle;
  flock: SheepFlockHandle;
  feeder: HayFeederHandle;
  trees: TreeBeltHandle;
  terrain: LayeredTerrainHandle;
  paddock: readonly FencePoint[];
  sheepSpots: readonly SheepSpot[];
  treeSpots: readonly TreeSpot[];
  heightAt: (x: number, z: number) => number;
  coverAt: (x: number, z: number) => number;
}

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number): number {
  return valueNoise(x, z) * 0.55 + valueNoise(x * 2.1 + 5.2, z * 2.1 + 1.3) * 0.3 + valueNoise(x * 4.3 + 9.1, z * 4.3 + 7.7) * 0.15;
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function roadRibbon(curve: THREE.Curve<THREE.Vector3>, width: number, steps: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const length = curve.getLength();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const side = new THREE.Vector3(tan.z, 0, -tan.x).normalize();
    for (const s of [-1, 1]) {
      pos.push(p.x + side.x * s * (width / 2), 0.015, p.z + side.z * s * (width / 2));
      uv.push((s * width) / 2, t * length);
    }
    if (i > 0) {
      const k = i * 2;
      idx.push(k - 2, k, k - 1, k - 1, k, k + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function createCurveDistanceQuery(
  pts: readonly THREE.Vector3[],
  cellSize: number,
  maxDist: number,
): (x: number, z: number) => number {
  const segCount = Math.max(0, pts.length - 1);
  const ax = new Float32Array(segCount);
  const az = new Float32Array(segCount);
  const dx = new Float32Array(segCount);
  const dz = new Float32Array(segCount);
  const invLen2 = new Float32Array(segCount);
  const invCell = 1 / cellSize;
  const BIAS = 32768;
  const STRIDE = 65536;
  const grid = new Map<number, number[]>();

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < segCount; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const sdx = b.x - a.x;
    const sdz = b.z - a.z;
    ax[i] = a.x;
    az[i] = a.z;
    dx[i] = sdx;
    dz[i] = sdz;
    const l2 = sdx * sdx + sdz * sdz;
    invLen2[i] = l2 > 0 ? 1 / l2 : 0;

    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    const z0 = Math.min(a.z, b.z);
    const z1 = Math.max(a.z, b.z);
    if (x0 < minX) minX = x0;
    if (x1 > maxX) maxX = x1;
    if (z0 < minZ) minZ = z0;
    if (z1 > maxZ) maxZ = z1;

    const cx0 = Math.floor(x0 * invCell);
    const cx1 = Math.floor(x1 * invCell);
    const cz0 = Math.floor(z0 * invCell);
    const cz1 = Math.floor(z1 * invCell);
    for (let cx = cx0; cx <= cx1; cx++) {
      const row = (cx + BIAS) * STRIDE + BIAS;
      for (let cz = cz0; cz <= cz1; cz++) {
        const key = row + cz;
        let list = grid.get(key);
        if (!list) {
          list = [];
          grid.set(key, list);
        }
        list.push(i);
      }
    }
  }

  const maxDist2 = maxDist * maxDist;
  const reach = Math.ceil(maxDist * invCell);
  const bbMinX = minX - maxDist;
  const bbMaxX = maxX + maxDist;
  const bbMinZ = minZ - maxDist;
  const bbMaxZ = maxZ + maxDist;

  return (x: number, z: number): number => {
    if (x < bbMinX || x > bbMaxX || z < bbMinZ || z > bbMaxZ) return maxDist + 1;
    const cx = Math.floor(x * invCell);
    const cz = Math.floor(z * invCell);
    let best2 = maxDist2;
    for (let ox = -reach; ox <= reach; ox++) {
      const row = (cx + ox + BIAS) * STRIDE + BIAS;
      for (let oz = -reach; oz <= reach; oz++) {
        const list = grid.get(row + cz + oz);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const i = list[k]!;
          const sdx = dx[i]!;
          const sdz = dz[i]!;
          const rx = x - ax[i]!;
          const rz = z - az[i]!;
          let t = (rx * sdx + rz * sdz) * invLen2[i]!;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const ex = rx - sdx * t;
          const ez = rz - sdz * t;
          const d2 = ex * ex + ez * ez;
          if (d2 < best2) best2 = d2;
        }
      }
    }
    return best2 < maxDist2 ? Math.sqrt(best2) : maxDist + 1;
  };
}

export async function createFarmSet(opts: FarmSetOptions = {}): Promise<FarmSetHandle> {
  const seed = opts.seed ?? 11;
  const rng = createRng(seed);
  const group = new THREE.Group();
  group.name = "FarmSet";
  const bounds = new THREE.Box3(new THREE.Vector3(-26, 0, -26), new THREE.Vector3(26, 14, 26));
  group.userData.framingBounds = bounds;
  const heightAt = () => 0;

  let feeder: HayFeederHandle | null = null;
  let terrain: LayeredTerrainHandle | null = null;
  let grass: GrassFieldHandle | null = null;
  let flock: SheepFlockHandle | null = null;
  let trees: TreeBeltHandle | null = null;
  let crops: CropRowsHandle | null = null;
  let grownVariants: THREE.Object3D[] | null = null;
  const ownedTreeTextures = new Set<THREE.Texture>();

  const disposePrototypeVariants = (
    prototypes: THREE.Object3D[],
    liveTextures?: ReadonlySet<THREE.Texture>,
  ): void => {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const unusedOwnedTextures = new Set<THREE.Texture>();
    for (const root of prototypes) {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) geos.add(mesh.geometry);
        if (mesh.material) {
          const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of list) {
            if (!mat) continue;
            mats.add(mat);
            const rec = mat as unknown as Record<string, unknown>;
            for (const key of Object.keys(rec)) {
              const val = rec[key];
              if (val instanceof THREE.Texture && val.userData?.owned === true) {
                if (liveTextures?.has(val)) ownedTreeTextures.add(val);
                else unusedOwnedTextures.add(val);
              }
            }
          }
        }
      });
    }
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    for (const t of unusedOwnedTextures) t.dispose();
  };

  const cleanup = () => {
    flock?.dispose();
    trees?.dispose();
    crops?.dispose();
    grass?.dispose();
    feeder?.dispose();
    terrain?.dispose();
    if (grownVariants) {
      disposePrototypeVariants(grownVariants);
      grownVariants = null;
    }
    for (const tex of ownedTreeTextures) tex.dispose();
    ownedTreeTextures.clear();
    disposeObject3D(group);
  };

  try {
  const barnPos = new THREE.Vector3(-12.5, 0, -10.5);
  const barnYaw = -0.45;
  const barn = createGambrelBarn({ ...opts.barn, surfaces: opts.surfaces, seed: seed + 1 });
  barn.group.position.copy(barnPos);
  barn.group.rotation.y = barnYaw;
  group.add(barn.group);
  barn.group.updateMatrixWorld(true);
  const toBarn = new THREE.Matrix4().copy(barn.group.matrixWorld).invert();
  const fp = barn.footprint;
  const local = new THREE.Vector3();
  const inBarn = (x: number, z: number, pad = 0) => {
    local.set(x, 0, z).applyMatrix4(toBarn);
    return local.x > fp.minX - pad && local.x < fp.maxX + pad && local.z > fp.minZ - pad && local.z < fp.maxZ + pad;
  };
  const barnDoor = barn.doorFront.clone().applyMatrix4(barn.group.matrixWorld);
  const barnBack = barn.doorBack?.clone().applyMatrix4(barn.group.matrixWorld) ?? null;
  const doorOut = new THREE.Vector3(Math.sin(barnYaw), 0, Math.cos(barnYaw));

  const barnCorner = (lx: number, lz: number): FencePoint => {
    const p = new THREE.Vector3(lx, 0, lz).applyMatrix4(barn.group.matrixWorld);
    return [p.x, p.z];
  };
  const paddock: FencePoint[] = [
    barnCorner(fp.maxX + 0.15, fp.minZ + 0.6),
    [4, -17.5],
    [12, -17],
    [19.5, -6],
    [19, 8],
    [11, 17.5],
    [-2, 19],
    [-12.5, 14],
    [-21, 8],
    [-22.5, -1],
    barnCorner(fp.minX - 0.15, fp.maxZ - 0.6),
  ];
  const gateAt: FencePoint = [19.4, 1.5];
  const fence = createPaddockFence({
    path: paddock,
    closed: false,
    gates: [{ at: gateAt }],
    skipInside: (x, z) => inBarn(x, z, 0.35),
    surfaces: opts.surfaces,
    seed: seed + 2,
  });
  group.add(fence.group);
  const fenceLine: THREE.Vector3[] = [];
  for (let i = 0; i <= 240; i++) fenceLine.push(fence.pointAt((i / 240) * fence.length));

  const feederAt = new THREE.Vector3(1.5, 0, 9.5);
  feeder = createHayFeeder({ surfaces: opts.surfaces, seed: seed + 3 });
  feeder.group.position.copy(feederAt);
  feeder.group.rotation.y = 0.35;
  group.add(feeder.group);

  const buckets = new THREE.Group();
  buckets.name = "Buckets";
  const bucketSpots: Array<[number, number, number]> = [
    [feederAt.x + 1.55, feederAt.z - 0.6, 0.6],
    [barnDoor.x + doorOut.x * 1.6 + 2.6, barnDoor.z + doorOut.z * 1.6 + 1.2, 0.3],
  ];
  for (const [x, z, fill] of bucketSpots) {
    const b = createWaterBucket({ fill });
    b.position.set(x, 0, z);
    b.rotation.y = rng() * Math.PI * 2;
    buckets.add(b);
  }
  group.add(buckets);

  const roadPts = [
    new THREE.Vector3(25.5, 0, -70),
    new THREE.Vector3(24.5, 0, -30),
    new THREE.Vector3(25.5, 0, 0),
    new THREE.Vector3(27, 0, 30),
    new THREE.Vector3(26, 0, 70),
  ];
  const roadCurve = new THREE.CatmullRomCurve3(roadPts, false, "centripetal");
  const roadLine = roadCurve.getSpacedPoints(160);
  const roadW = 4.2;
  const road = new THREE.Group();
  road.name = "Road";
  if (opts.road !== false) {
    const mat = opts.surfaces?.road ? cloneBorrowedMaterial(opts.surfaces.road) : pbrConcrete({ color: "#5b5b58", roughness: 0.9, repeat: [1, 1], seed });
    const mesh = new THREE.Mesh(roadRibbon(roadCurve, roadW, 240), mat);
    mesh.receiveShadow = true;
    road.add(mesh);
  }
  group.add(road);

  await yieldSetStage(opts.progressive, group, "structures");

  const fenceDist = createCurveDistanceQuery(fenceLine, 4, 2.0);
  const roadDist = createCurveDistanceQuery(roadLine, 6, 5.2);

  const cropBox = { x0: -70, x1: 19, z0: -80, z1: -40 };
  const insideCrop = (x: number, z: number) => x > cropBox.x0 && x < cropBox.x1 && z > cropBox.z0 && z < cropBox.z1;

  const coverAt = (x: number, z: number) => {
    let c = 1;
    const n = fbm(x * 0.35, z * 0.35);
    const fine = fbm(x * 1.3 + 40, z * 1.3);
    const toDoor = Math.hypot(x - (barnDoor.x + doorOut.x * 1.5), z - (barnDoor.z + doorOut.z * 1.5));
    c = Math.min(c, smooth(2.6, 6.2 + n * 1.5, toDoor + (fine - 0.5) * 1.2));
    if (barnBack) {
      const toBack = Math.hypot(x - barnBack.x, z - barnBack.z);
      c = Math.min(c, smooth(1.8, 4.2, toBack + (fine - 0.5)));
    }
    if (inBarn(x, z, 0.6)) c = Math.min(c, 0.15);
    const toFeeder = Math.hypot(x - feederAt.x, z - feederAt.z);
    c = Math.min(c, smooth(1.6, 3.3 + n * 0.8, toFeeder + (fine - 0.5) * 0.9));
    const toGate = Math.hypot(x - gateAt[0], z - gateAt[1]);
    c = Math.min(c, smooth(1.5, 4.5, toGate + (fine - 0.5) * 1.2));
    if (insidePolygon(x, z, paddock)) {
      const edge = fenceDist(x, z);
      c = Math.min(c, 0.4 + 0.6 * smooth(0.3, 1.3, edge + (fine - 0.5) * 0.8));
      c = Math.min(c, 1 - 0.55 * (1 - smooth(0.16, 0.26, n)));
    }
    if (opts.road !== false) {
      const toRoad = roadDist(x, z);
      c = Math.min(c, smooth(roadW / 2 + 0.2, roadW / 2 + 1.6 + n, toRoad));
    }
    if (insideCrop(x, z)) c = Math.min(c, 0.12 + fine * 0.15);
    return Math.max(0, Math.min(1, c));
  };

  const treeDensity = opts.treeDensity ?? 1;
  const belts: Array<{ area: Array<[number, number]>; spacing: number; height: [number, number] }> = [
    { area: [[-60, -36], [24, -36], [22, -24], [6, -22], [-10, -23], [-22, -20], [-60, -22]], spacing: 6.5, height: [9, 15] },
    { area: [[-60, -22], [-22, -20], [-25, 4], [-21, 26], [-60, 30]], spacing: 6.5, height: [9, 16] },
    { area: [[30, -60], [60, -60], [60, 60], [31, 60], [32.5, 0]], spacing: 6, height: [10, 16] },
    { area: [[-60, 30], [-21, 26], [-8, 27], [10, 26], [20, 23], [22.5, 60], [-60, 60]], spacing: 7, height: [8, 14] },
  ];
  const treeSpots: TreeSpot[] = belts.flatMap((b, i) =>
    treeSpotsIn({
      area: b.area,
      spacing: b.spacing / Math.sqrt(Math.max(0.05, treeDensity)),
      height: b.height,
      avoid: [
        [barnPos.x, barnPos.z, 11],
        [gateAt[0] + 4, gateAt[1], 4],
      ],
      seed: seed * 31 + i,
    }).filter((s) => roadDist(s.x, s.z) > roadW / 2 + 2.2 && !insidePolygon(s.x, s.z, paddock)),
  );
  treeSpots.push(
    { x: 17.5, z: -21.5, height: 12.5, yaw: 1.1, kind: 1 },
    { x: 23.5, z: 14, height: 11, yaw: 2.6, kind: 2 },
    { x: -26, z: -12, height: 13.5, yaw: 0.4, kind: 0 },
  );
  const TREE_CELL = 6;
  const TREE_INV = 1 / TREE_CELL;
  const TREE_BIAS = 32768;
  const TREE_STRIDE = 65536;
  const treeGrid = new Map<number, TreeSpot[]>();
  let maxTreeR = 0;
  for (const t of treeSpots) {
    const r = t.height * 0.36;
    if (r > maxTreeR) maxTreeR = r;
    const key = (Math.floor(t.x * TREE_INV) + TREE_BIAS) * TREE_STRIDE + (Math.floor(t.z * TREE_INV) + TREE_BIAS);
    let bucket = treeGrid.get(key);
    if (!bucket) {
      bucket = [];
      treeGrid.set(key, bucket);
    }
    bucket.push(t);
  }
  const treeReach = Math.max(1, Math.ceil(maxTreeR * TREE_INV));
  const shadeAt = (x: number, z: number) => {
    let s = 0;
    const cx = Math.floor(x * TREE_INV);
    const cz = Math.floor(z * TREE_INV);
    for (let ox = -treeReach; ox <= treeReach; ox++) {
      const row = (cx + ox + TREE_BIAS) * TREE_STRIDE + TREE_BIAS;
      for (let oz = -treeReach; oz <= treeReach; oz++) {
        const list = treeGrid.get(row + cz + oz);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const t = list[k]!;
          const r = t.height * 0.36;
          const dx = x - t.x;
          const dz = z - t.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < r * r) {
            const val = 1 - smooth(r * 0.45, r, Math.sqrt(d2));
            if (val > s) s = val;
          }
        }
      }
    }
    return s * 0.7;
  };

  const prefix = opts.ground?.texturePrefix;
  const fallbackCover: TerrainLayerSpec = { tile: 2, tint: "#5c7a3a" };
  const fallbackDirt: TerrainLayerSpec = { tile: 3, tint: "#7d6a52" };
  const step = (from: number, to: number, fine: number, coarse: number, a: number, b: number) => {
    const out: number[] = [];
    let v = from;
    while (v < to) {
      out.push(v);
      v += v > a && v < b ? fine : coarse;
    }
    out.push(to);
    return out;
  };
  terrain = await createLayeredTerrain({
    name: "farm",
    xs: step(-160, 160, 0.5, 3, -24, 30),
    zs: step(-160, 160, 0.5, 3, -26, 26),
    heightAt,
    coverAt,
    shadeAt,
    layers: [opts.ground?.dirt ?? fallbackDirt, opts.ground?.dirt ?? fallbackDirt, opts.ground?.cover ?? fallbackCover],
    wetLine: 0,
    gloss: 0.6,
    mossy: "#9aa070",
    shadowCenter: opts.shadowCenter,
    shadowReach: opts.shadowReach,
    texturePrefix: prefix,
  });
  if (opts.ground?.mottle !== false) applyPastureMottle(terrain.material, opts.ground?.mottle);
  group.add(terrain.mesh);

  if (opts.grass) {
    const g = typeof opts.grass === "object" ? opts.grass : {};
    grass = createGrassField({
      center: [0, 2],
      nearRadius: g.nearRadius ?? 16,
      farRadius: g.farRadius ?? 30,
      nearCount: g.nearCount ?? 60000,
      farCount: g.farCount ?? 50000,
      bladeHeight: 0.13,
      bladeWidth: 0.03,
      heightVariance: 0.5,
      baseColor: "#2d4a1c",
      tipColor: "#7d9a45",
      translucencyColor: "#a7c75a",
      windStrength: 0.18,
      maskAt: (x, z) => smooth(0.35, 0.85, coverAt(x, z)),
      heightAt,
      seed: seed + 9,
    });
    group.add(grass.group);
  }

  await yieldSetStage(opts.progressive, group, "ground");

  const sheepSpots = scatterFlock({
    area: paddock,
    count: opts.sheepCount ?? 22,
    avoid: [
      [feederAt.x, feederAt.z, 1.7],
      [barnPos.x, barnPos.z, 9.5],
    ],
    seed: seed + 4,
  }).filter((s) => !inBarn(s.x, s.z, 1.2));
  flock = createSheepFlock({
    model: opts.models?.sheep ?? null,
    facing: opts.models?.sheepFacing,
    spots: sheepSpots,
    heightAt,
    ...opts.sheep,
    seed: seed + 5,
  });
  group.add(flock.group);

  await yieldSetStage(opts.progressive, group, "flock");

  const ownTreeVariants = !(opts.models?.trees?.length);
  const variants = ownTreeVariants ? await growTreeVariants(undefined, seed + 6) : [...opts.models!.trees!];
  if (ownTreeVariants) grownVariants = variants;
  trees = createTreeBelt({
    variants,
    spots: treeSpots,
    heightAt,
    shadowCenter: opts.shadowCenter,
    shadowReach: opts.shadowReach,
  });
  if (ownTreeVariants && grownVariants) {
    const liveFoliageTextures = new Set<THREE.Texture>();
    for (const f of trees.foliage) {
      for (const tex of [
        f.material.map,
        f.material.normalMap,
        f.material.alphaMap,
        f.material.bumpMap,
        f.depth.map,
        f.depth.alphaMap,
      ]) {
        if (tex) liveFoliageTextures.add(tex);
      }
    }
    disposePrototypeVariants(grownVariants, liveFoliageTextures);
    grownVariants = null;
  }
  group.add(trees.group);

  await yieldSetStage(opts.progressive, group, "trees");

  if (opts.crops !== false) {
    crops = createCropRows({ ...cropBox, angle: 0.04, plantSpacing: 0.45, rowSpacing: 0.8, heightAt, seed: seed + 7 });
    crops.mesh.castShadow = false;
    group.add(crops.mesh);
  }

  group.updateMatrixWorld(true);
  const centre = new THREE.Vector3(1, 0, 1);
  const anchors: Record<FarmAnchor, SetAnchor> = {
    barnDoor: { pos: barnDoor.clone().addScaledVector(doorOut, 1.2), yaw: barnYaw },
    barnBackDoor: { pos: (barnBack ?? barnDoor).clone().addScaledVector(doorOut, -1.2), yaw: barnYaw + Math.PI },
    feeder: { pos: feederAt.clone(), yaw: 0.35 },
    paddockCentre: { pos: centre, yaw: 0 },
    gate: { pos: new THREE.Vector3(gateAt[0], 0, gateAt[1]), yaw: Math.PI / 2 },
    roadNear: { pos: roadCurve.getPointAt(0.5), yaw: 0 },
    droneHero: { pos: new THREE.Vector3(14, 30, 34), yaw: Math.atan2(14 - centre.x, 34 - centre.z) },
  };
  const parts: Record<FarmPart, THREE.Object3D> = {
    ground: terrain.mesh,
    barn: barn.group,
    fence: fence.group,
    flock: flock.group,
    feeder: feeder.group,
    buckets,
    trees: trees.group,
    crops: crops?.mesh ?? new THREE.Group(),
    road,
    grass: grass?.group ?? new THREE.Group(),
  };

  const liveFlock = flock;
  const liveTrees = trees;
  const liveCrops = crops;
  const liveGrass = grass;
  const liveTerrain = terrain;
  return {
    group,
    bounds,
    anchors,
    parts,
    barn,
    fence,
    flock: liveFlock,
    feeder,
    trees: liveTrees,
    terrain: liveTerrain,
    paddock,
    sheepSpots,
    treeSpots,
    heightAt,
    coverAt,
    update: (t: number) => {
      liveFlock.update(t);
      liveTrees.update(t);
      liveCrops?.update(t);
      liveGrass?.update(t);
    },
    dispose: cleanup,
  };
  } catch (err) {
    group.removeFromParent();
    cleanup();
    throw err;
  }
}
