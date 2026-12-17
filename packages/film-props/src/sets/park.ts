import * as THREE from "three";
import { createGrassField, type GrassFieldHandle } from "film-stage/grass";
import { box } from "film-stage/set-kit";

import { pbrConcrete, pbrFabric, pbrWood } from "../materials";
import {
  type AssetRecommendation,
  cloneBorrowedMaterial,
  createRng,
  disposeObject3D,
  mountOrFallback,
  shadowed,
} from "../shared";
import { createSlattedParkBench, createStreetLamp } from "../street";
import { createPhotoFacadeBuilding, type PhotoFacadeBuildingHandle } from "../urban";
import type { SetAnchor, SetHandle } from "./types";

export const PARK_ASSETS: readonly AssetRecommendation[] = [
  {
    slot: "treeA",
    id: "sketchfab:798c6310c7d44e04904dd675543f6453",
    license: "CC BY 4.0",
    note: "Keyaki (zelkova) park shade tree",
  },
  {
    slot: "treeB",
    id: "sketchfab:2aa9348064c243f8b1f67ba73707c45e",
    license: "CC BY 4.0",
    note: "Ginkgo tree",
  },
  {
    slot: "streetTree",
    id: "sketchfab:aa842dffd9654d33b8b91170ce83c172",
    license: "CC BY 4.0",
    note: "Birch street tree",
  },
  {
    slot: "shrub",
    id: "polyhaven:shrub_02",
    license: "CC0 1.0",
  },
  {
    slot: "lamp",
    id: "polyhaven:street_lamp_01",
    license: "CC0 1.0",
  },
  {
    slot: "apartmentFacade",
    id: "polyhaven:modular_urban_apartments_facade",
    license: "CC0 1.0",
  },
  {
    slot: "grass",
    id: "ambientcg:Grass004",
    license: "CC0 1.0",
  },
  {
    slot: "pathDirt",
    id: "polyhaven:park_dirt",
    license: "CC0 1.0",
  },
  {
    slot: "cat",
    id: "sketchfab:aec25699660043a29595f9572149d1e8",
    license: "CC BY 4.0",
  },
  {
    slot: "dog",
    id: "sketchfab:21b7336c58a442578ab88fc47233ef11",
    license: "CC BY 4.0",
  },
  {
    slot: "pigeon",
    id: "sketchfab:ddd5ef4a94eb4159937a9de25c45697c",
    license: "CC BY 4.0",
  },
];

export interface FixLeafCutoutOptions {
  cloneMaterials?: boolean;
}

export function fixLeafCutout(
  root: THREE.Object3D,
  opts: FixLeafCutoutOptions = {},
): THREE.Object3D {
  const cloneMaterials = opts.cloneMaterials ?? false;
  const clonedCache = new Map<THREE.Material, THREE.Material>();

  const applyFix = (mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    const target = cloneMaterials
      ? ((clonedCache.get(mat) as THREE.MeshStandardMaterial | undefined) ??
        (() => {
          const c = cloneBorrowedMaterial(mat);
          clonedCache.set(mat, c);
          return c;
        })())
      : mat;
    target.transparent = false;
    target.alphaTest = 0.5;
    target.depthWrite = true;
    target.side = THREE.DoubleSide;
    target.roughness = 0.9;
    target.roughnessMap = null;
    if (target instanceof THREE.MeshPhysicalMaterial) {
      target.specularIntensity = 0.3;
    }
    target.needsUpdate = true;
    return target;
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (Array.isArray(obj.material)) {
      let changed = false;
      const next = obj.material.map((m) => {
        if (!(m instanceof THREE.MeshStandardMaterial) || (!m.transparent && m.alphaTest === 0)) {
          return m;
        }
        changed = true;
        return applyFix(m);
      });
      if (changed) obj.material = next;
    } else if (
      obj.material instanceof THREE.MeshStandardMaterial &&
      (obj.material.transparent || obj.material.alphaTest > 0)
    ) {
      obj.material = applyFix(obj.material);
    }
  });
  return root;
}

function buildProceduralParkTree(
  height: number,
  seed: number,
  variant: "deciduous" | "autumn",
): THREE.Group {
  const rng = createRng(seed);
  const group = new THREE.Group();
  group.name = variant === "autumn" ? "ProceduralGinkgoTree" : "ProceduralShadeTree";

  const barkMat = pbrWood({
    color: "#544438",
    roughness: 0.9,
    repeat: [1, 3],
    resolution: 64,
    seed,
  });
  const leafColor = variant === "autumn" ? "#a68c3e" : "#445d36";
  const crownMat = new THREE.MeshStandardMaterial({
    color: leafColor,
    roughness: 0.85,
    metalness: 0,
  });

  const trunkH = height * 0.48;
  const trunkRBot = height * 0.032;
  const trunkRTop = height * 0.018;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(trunkRTop, trunkRBot, trunkH, 10),
    barkMat,
  );
  trunk.position.y = trunkH * 0.5;
  group.add(trunk);

  const canopyBaseY = trunkH * 0.88;
  const puffCount = 5;
  for (let i = 0; i < puffCount; i++) {
    const angle = (i / (puffCount - 1)) * Math.PI * 2 + rng() * 0.5;
    const isTop = i === 0;
    const rad = height * (isTop ? 0.24 : 0.16 + rng() * 0.05);
    const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(rad, 1), crownMat);
    const spread = isTop ? 0 : height * (0.11 + rng() * 0.06);
    puff.position.set(
      Math.cos(angle) * spread,
      canopyBaseY + (isTop ? height * 0.28 : height * (0.12 + rng() * 0.14)),
      Math.sin(angle) * spread,
    );
    puff.scale.set(1.0 + rng() * 0.2, 0.78 + rng() * 0.15, 1.0 + rng() * 0.2);
    group.add(puff);
  }

  return shadowed(group);
}

function buildProceduralShrub(seed: number): THREE.Group {
  const rng = createRng(seed);
  const group = new THREE.Group();
  group.name = "ProceduralShrub";

  const leafMat = new THREE.MeshStandardMaterial({
    color: "#3a522e",
    roughness: 0.88,
    metalness: 0,
  });
  for (let i = 0; i < 4; i++) {
    const r = 0.36 + rng() * 0.16;
    const mound = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leafMat);
    const ang = (i / 4) * Math.PI * 2 + rng() * 0.4;
    const dist = i === 0 ? 0 : 0.26;
    mound.scale.set(1.1, 0.75, 1.05);
    mound.position.set(Math.cos(ang) * dist, r * 0.75, Math.sin(ang) * dist);
    group.add(mound);
  }
  return shadowed(group);
}

export type ParkAnchor =
  | "heroBench"
  | "heroTree"
  | "pathEntry"
  | "pathCenter"
  | "pathExit"
  | "lawnCenter";

export type ParkPart =
  | "lawn"
  | "mainPath"
  | "backPath"
  | "grove"
  | "heroBench"
  | "heroTree"
  | "shrubs"
  | "lamps"
  | "perimeter";

export interface ParkModels {
  treeA?: THREE.Object3D | null;
  treeB?: THREE.Object3D | null;
  shrub?: THREE.Object3D | null;
  lamp?: THREE.Object3D | null;
  apartmentFacade?: THREE.Object3D | null;
  cat?: THREE.Object3D | null;
  dog?: THREE.Object3D | null;
  pigeon?: THREE.Object3D | null;
}

export interface ParkSetOptions {
  width?: number;
  depth?: number;
  treeCount?: number;
  benchCount?: number;
  lampCount?: number;
  perimeterBuildings?: boolean;
  grassField?: boolean;
  models?: ParkModels;
  seed?: number;
}

export interface ParkSetHandle extends SetHandle<ParkAnchor, ParkPart> {
  treePositions: readonly THREE.Vector3[];
  pathBounds: { main: [number, number]; back: [number, number] | null };
}

export function createParkSet(opts: ParkSetOptions = {}): ParkSetHandle {
  const width = Math.max(24, opts.width ?? 80);
  const depth = Math.max(24, opts.depth ?? 80);
  const targetTrees = Math.max(4, Math.round(opts.treeCount ?? 28));
  const benchCount = Math.max(1, Math.round(opts.benchCount ?? 4));
  const lampCount = Math.max(2, Math.round(opts.lampCount ?? 4));
  const perimeterBuildings = opts.perimeterBuildings ?? true;
  const seed = opts.seed ?? 7;
  const rng = createRng(seed * 7919 + 11);

  const group = new THREE.Group();
  group.name = "ParkSet";

  const x0 = -width * 0.5;
  const z0 = -depth * 0.5;
  const mainZ0 = 1.1;
  const mainZ1 = 4.1;
  const hasBackPath = depth >= 42;
  const backZ0 = -16.0;
  const backZ1 = -13.6;

  const lawnMat = pbrFabric({
    color: "#3f5830",
    roughness: 0.92,
    sheen: 0.2,
    repeat: [8, 8],
    resolution: 128,
    seed,
  });
  const dirtMat = pbrConcrete({
    color: "#7b6c5a",
    roughness: 0.92,
    repeat: [12, 2],
    resolution: 128,
    seed: seed + 2,
  });
  const kerbMat = pbrConcrete({
    color: "#a8a59e",
    roughness: 0.8,
    repeat: [16, 1],
    resolution: 64,
    seed: seed + 4,
  });

  const lawn = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI * 0.5),
    lawnMat,
  );
  lawn.name = "ParkLawn";
  lawn.position.set(0, 0, 0);
  lawn.receiveShadow = true;
  group.add(lawn);

  let grassHandle: GrassFieldHandle | null = null;
  if (opts.grassField) {
    grassHandle = createGrassField({
      nearRadius: Math.min(12, width * 0.25),
      farRadius: Math.min(32, width * 0.45),
      nearCount: 2400,
      farCount: 3000,
      seed,
    });
    group.add(grassHandle.group);
  }

  const mainPath = new THREE.Group();
  mainPath.name = "ParkMainPath";
  const mainTrack = new THREE.Mesh(
    new THREE.PlaneGeometry(width, mainZ1 - mainZ0).rotateX(-Math.PI * 0.5),
    dirtMat,
  );
  mainTrack.position.set(0, 0.012, (mainZ0 + mainZ1) * 0.5);
  mainTrack.receiveShadow = true;
  mainPath.add(mainTrack);
  for (const kz of [mainZ0, mainZ1]) {
    box(width, 0.07, 0.12, kerbMat, [x0, 0, kz - 0.06], mainPath);
  }
  group.add(mainPath);

  const backPath = new THREE.Group();
  backPath.name = "ParkBackPath";
  if (hasBackPath) {
    const backTrack = new THREE.Mesh(
      new THREE.PlaneGeometry(width, backZ1 - backZ0).rotateX(-Math.PI * 0.5),
      dirtMat,
    );
    backTrack.position.set(0, 0.012, (backZ0 + backZ1) * 0.5);
    backTrack.receiveShadow = true;
    backPath.add(backTrack);
    for (const kz of [backZ0, backZ1]) {
      box(width, 0.07, 0.12, kerbMat, [x0, 0, kz - 0.06], backPath);
    }
  }
  group.add(backPath);

  const heroBenchHandle = createSlattedParkBench({
    width: 2.1,
    depth: 0.46,
    seatHeight: 0.44,
    seed,
  });
  heroBenchHandle.group.position.set(0, 0, 0);
  group.add(heroBenchHandle.group);

  const mainBenchXs = [-12.5, 14.5];
  const backBenchXs = [-9, 5, 19];
  let placedBenches = 1;
  for (const bx of mainBenchXs) {
    if (placedBenches >= benchCount || Math.abs(bx) > width * 0.42) continue;
    const b = createSlattedParkBench({ seed: seed + placedBenches });
    b.group.position.set(bx, 0, 0);
    group.add(b.group);
    placedBenches++;
  }
  if (hasBackPath) {
    for (const bx of backBenchXs) {
      if (placedBenches >= benchCount || Math.abs(bx) > width * 0.42) continue;
      const b = createSlattedParkBench({ seed: seed + placedBenches });
      b.group.position.set(bx, 0, backZ0 - 0.35);
      group.add(b.group);
      placedBenches++;
    }
  }

  const coverPos = new THREE.Vector3(2.1, 0, -10.4);
  const heroTree = mountOrFallback(
    opts.models?.treeA,
    { height: 14.5, position: coverPos, yaw: 4.78, name: "HeroCoverTree" },
    () => buildProceduralParkTree(14.5, seed + 101, "deciduous"),
  );
  if (opts.models?.treeA) fixLeafCutout(heroTree, { cloneMaterials: true });
  group.add(heroTree);

  const grove = new THREE.Group();
  grove.name = "ParkGrove";
  const treePositions: THREE.Vector3[] = [coverPos.clone()];
  const clearZones: Array<[number, number]> = [[-3.2, 6.5]];
  if (hasBackPath) {
    clearZones.push([backZ0 - 2.2, backZ1 + 2.2]);
  }

  const groveHalfX = width * 0.44;
  const groveHalfZ = depth * 0.42;
  const minTreeGap = 4.8;
  let attempts = 0;

  while (treePositions.length - 1 < targetTrees && attempts < targetTrees * 80) {
    attempts++;
    const tx = (rng() * 2 - 1) * groveHalfX;
    const tz = (rng() * 2 - 1) * groveHalfZ;

    if (clearZones.some(([a, b]) => tz > a && tz < b)) continue;
    if (treePositions.some((p) => Math.hypot(p.x - tx, p.z - tz) < minTreeGap)) continue;

    const isVariantB = treePositions.length % 7 === 0;
    const h = isVariantB ? 8.5 + rng() * 2.5 : 11.5 + rng() * 4.5;
    const slotModel = isVariantB ? opts.models?.treeB : opts.models?.treeA;
    const tree = mountOrFallback(
      slotModel,
      {
        height: h,
        position: [tx, 0, tz],
        yaw: rng() * Math.PI * 2,
      },
      () => buildProceduralParkTree(h, seed + treePositions.length * 13, isVariantB ? "autumn" : "deciduous"),
    );
    if (slotModel) fixLeafCutout(tree, { cloneMaterials: true });
    grove.add(tree);
    treePositions.push(new THREE.Vector3(tx, 0, tz));
  }
  group.add(grove);

  const shrubs = new THREE.Group();
  shrubs.name = "ParkShrubs";
  const shrubSpots: Array<[number, number]> = [
    [-3.4, -2.9],
    [-1.9, -3.4],
    [2.6, -3.1],
    [4.4, -2.8],
    [-11.2, -3.0],
    [13.4, -3.0],
  ];
  for (let i = 0; i < shrubSpots.length; i++) {
    const [sx, sz] = shrubSpots[i]!;
    if (Math.abs(sx) > width * 0.44 || Math.abs(sz) > depth * 0.44) continue;
    const shrub = mountOrFallback(
      opts.models?.shrub,
      { height: 1.0, position: [sx, 0, sz], yaw: i * 1.3 },
      () => buildProceduralShrub(seed + 400 + i),
    );
    if (opts.models?.shrub) fixLeafCutout(shrub, { cloneMaterials: true });
    shrubs.add(shrub);
  }
  group.add(shrubs);

  const lamps = new THREE.Group();
  lamps.name = "ParkLamps";
  const lampMaterials: THREE.MeshStandardMaterial[] = [];
  const mainLampSpan = Math.min(width * 0.72, 36);
  for (let i = 0; i < lampCount; i++) {
    const frac = lampCount === 1 ? 0.5 : i / (lampCount - 1);
    const lx = -mainLampSpan * 0.5 + frac * mainLampSpan;
    const onBack = hasBackPath && i % 2 === 1 && lampCount >= 4;
    const lz = onBack ? backZ0 - 0.6 : mainZ0 - 0.45;
    const lamp = mountOrFallback(
      opts.models?.lamp,
      { height: 4.2, position: [lx, 0, lz] },
      () => createStreetLamp({ height: 4.2, armLength: 0.85, emissiveIntensity: 1.2 }),
    );
    const borrowedLamp = Boolean(opts.models?.lamp);
    const clonedLampMats = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    lamp.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const trackOrClone = (m: THREE.Material): THREE.Material => {
        if (!(m instanceof THREE.MeshStandardMaterial) || m.emissiveIntensity <= 0) return m;
        if (!borrowedLamp) {
          lampMaterials.push(m);
          return m;
        }
        let cloned = clonedLampMats.get(m);
        if (!cloned) {
          cloned = cloneBorrowedMaterial(m);
          clonedLampMats.set(m, cloned);
          lampMaterials.push(cloned);
        }
        return cloned;
      };
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(trackOrClone);
      } else if (obj.material) {
        obj.material = trackOrClone(obj.material);
      }
    });
    lamps.add(lamp);
  }
  group.add(lamps);

  const perimeter = new THREE.Group();
  perimeter.name = "ParkPerimeter";
  const perimeterHandles: PhotoFacadeBuildingHandle[] = [];
  if (perimeterBuildings) {
    const backdropSpots: Array<{ x: number; z: number; yaw: number; style: "concrete-condo" | "beige-office" }> = [
      { x: -width * 0.25, z: z0 - 6, yaw: 0, style: "concrete-condo" },
      { x: width * 0.22, z: z0 - 7, yaw: 0.08, style: "beige-office" },
      { x: 0, z: depth * 0.5 + 6, yaw: Math.PI, style: "concrete-condo" },
    ];
    for (let i = 0; i < backdropSpots.length; i++) {
      const spot = backdropSpots[i]!;
      if (opts.models?.apartmentFacade) {
        const block = mountOrFallback(
          opts.models.apartmentFacade,
          { height: 17, position: [spot.x, 0, spot.z], yaw: spot.yaw },
          () => new THREE.Group(),
        );
        perimeter.add(block);
      } else {
        const b = createPhotoFacadeBuilding({
          style: spot.style,
          width: 24,
          depth: 11,
          floors: 5,
          cropGroundSignage: true,
          seed: seed + 700 + i,
        });
        b.group.position.set(spot.x, 0, spot.z);
        b.group.rotation.y = spot.yaw;
        perimeter.add(b.group);
        perimeterHandles.push(b);
      }
    }
  }
  group.add(perimeter);

  const mixers: Array<{
    mixer: THREE.AnimationMixer;
    actor: THREE.Group;
    offset: number;
    duration: number;
  }> = [];
  const mountAnimatedAnimal = (
    model: THREE.Object3D | null | undefined,
    height: number,
    pos: [number, number, number],
    yaw: number,
    offset: number,
  ) => {
    if (!model) return;
    const actor = mountOrFallback(model, { height, position: pos, yaw }, () => new THREE.Group());
    group.add(actor);
    if (model.animations.length > 0) {
      const mixer = new THREE.AnimationMixer(actor);
      const clip = model.animations[0]!;
      mixer.clipAction(clip).play();
      mixers.push({ mixer, actor, offset, duration: Math.max(0.01, clip.duration) });
    }
  };

  mountAnimatedAnimal(opts.models?.cat, 0.3, [1.45, 0, -0.35], -0.6, 1.3);
  mountAnimatedAnimal(opts.models?.dog, 0.55, [-3.0, 0.012, (mainZ0 + mainZ1) * 0.5], 0.1, 0);
  mountAnimatedAnimal(opts.models?.pigeon, 0.27, [0.45, 0.012, mainZ0 + 0.55], -1.1, 0.7);

  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group);

  const anchors: Record<ParkAnchor, SetAnchor> = {
    heroBench: { pos: new THREE.Vector3(0, 0, 0), yaw: 0, seatY: heroBenchHandle.seatY },
    heroTree: { pos: coverPos.clone(), yaw: 4.78 },
    pathEntry: { pos: new THREE.Vector3(-width * 0.35, 0.012, (mainZ0 + mainZ1) * 0.5), yaw: Math.PI * 0.5 },
    pathCenter: { pos: new THREE.Vector3(0, 0.012, (mainZ0 + mainZ1) * 0.5), yaw: 0 },
    pathExit: { pos: new THREE.Vector3(width * 0.35, 0.012, (mainZ0 + mainZ1) * 0.5), yaw: Math.PI * 0.5 },
    lawnCenter: { pos: new THREE.Vector3(-4, 0, -6), yaw: 0 },
  };

  const parts: Record<ParkPart, THREE.Object3D> = {
    lawn,
    mainPath,
    backPath,
    grove,
    heroBench: heroBenchHandle.group,
    heroTree,
    shrubs,
    lamps,
    perimeter,
  };

  const setDaylight = (day01: number) => {
    const d = Math.max(0, Math.min(1, Number.isFinite(day01) ? day01 : 0.5));
    const intensity = (1 - d) * 1.8;
    for (const mat of lampMaterials) {
      mat.emissiveIntensity = intensity;
    }
  };

  return {
    group,
    bounds,
    anchors,
    parts,
    treePositions,
    pathBounds: {
      main: [mainZ0, mainZ1],
      back: hasBackPath ? [backZ0, backZ1] : null,
    },
    setDaylight,
    update: (t: number) => {
      const elapsed = Number.isFinite(t) ? t : 0;
      if (grassHandle) grassHandle.update(elapsed);
      for (const m of mixers) {
        m.mixer.setTime(((elapsed + m.offset) % m.duration + m.duration) % m.duration);
      }
    },
    dispose: () => {
      for (const m of mixers) {
        m.mixer.stopAllAction();
        m.mixer.uncacheRoot(m.actor);
      }
      for (const h of perimeterHandles) h.dispose();
      if (grassHandle) grassHandle.dispose();
      disposeObject3D(group);
    },
  };
}
