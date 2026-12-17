import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { box } from "film-stage/set-kit";

import {
  createCementBagStack,
  createMaterialStack,
  createRebarBundle,
  createSiteOffice,
  createSiteSignBoard,
  createTimberFramingBay,
  rigExcavator,
} from "../construction";
import { pbrConcrete, pbrMetal, pbrPaintedMetal, pbrPlastic, pbrWood } from "../materials";
import {
  type AssetRecommendation,
  disposeObject3D,
  mountOrFallback,
  shadowed,
} from "../shared";
import {
  createBarricade,
  createScaffoldingBay,
  createTrafficCone,
  type ScaffoldingBayGroup,
} from "../street";
import type { SetAnchor, SetHandle } from "./types";

export const CONSTRUCTION_SITE_ASSETS: readonly AssetRecommendation[] = [
  {
    slot: "excavator",
    id: "sketchfab:3dde2c846cc54a4d9fabcc821c9b9caa",
    license: "CC BY 4.0",
    note: "Hitachi mini excavator; pass to rigExcavator for tracks/house/front articulation",
  },
  {
    slot: "cementBag",
    id: "polyhaven:cement_bag",
    license: "CC0 1.0",
  },
  {
    slot: "pallet",
    id: "fab:2f378c98-78f4-49cc-a45d-97b9b536efd6",
    license: "Fab Standard License (Personal tier)",
    note: "Quixel Megascans wooden pallet",
  },
  {
    slot: "generator",
    id: "polyhaven:portable_generator",
    license: "CC0 1.0",
  },
  {
    slot: "ladder",
    id: "polyhaven:wooden_ladder",
    license: "CC0 1.0",
  },
  {
    slot: "barrel",
    id: "polyhaven:barrel_03",
    license: "CC0 1.0",
  },
  {
    slot: "handTruck",
    id: "polyhaven:hand_truck",
    license: "CC0 1.0",
  },
  {
    slot: "yardDirt",
    id: "polyhaven:brown_mud_dry",
    license: "CC0 1.0",
  },
  {
    slot: "yardGravel",
    id: "polyhaven:gravel_road",
    license: "CC0 1.0",
  },
  {
    slot: "plywood",
    id: "polyhaven:plywood",
    license: "CC0 1.0",
  },
];

function buildProceduralExcavator(): THREE.Group {
  const group = new THREE.Group();
  group.name = "ProceduralExcavator";
  group.userData.rigAxis = "yUp";

  const trackMat = pbrPaintedMetal({ color: "#34373c", roughness: 0.72, metalness: 0.35, resolution: 128 });
  const bodyMat = pbrPaintedMetal({ color: "#c25224", roughness: 0.42, metalness: 0.2, resolution: 128 });
  const cabMat = pbrPaintedMetal({ color: "#2d3238", roughness: 0.32, metalness: 0.25, resolution: 128 });
  const steelMat = pbrMetal({ color: "#4e5358", roughness: 0.42, metalness: 0.8, resolution: 64 });

  for (const sx of [-0.62, 0.62]) {
    const shoe = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.42, 2.2, 2, 0.08), trackMat);
    shoe.position.set(sx, 0.21, 0);
    group.add(shoe);
  }
  const undercarriage = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.24, 1.4), steelMat);
  undercarriage.position.set(0, 0.34, 0);
  group.add(undercarriage);

  const upper = new THREE.Mesh(new RoundedBoxGeometry(1.45, 0.72, 1.75, 2, 0.06), bodyMat);
  upper.position.set(0, 1.05, -0.15);
  const cab = new THREE.Mesh(new RoundedBoxGeometry(0.8, 1.05, 1.05, 2, 0.05), cabMat);
  cab.position.set(-0.32, 1.65, 0.05);
  group.add(upper, cab);

  const boom = new THREE.Mesh(new RoundedBoxGeometry(0.22, 1.45, 0.24, 2, 0.03), bodyMat);
  boom.position.set(0.35, 1.75, 1.1);
  boom.rotation.x = 0.5;
  const stick = new THREE.Mesh(new RoundedBoxGeometry(0.18, 1.15, 0.2, 2, 0.025), bodyMat);
  stick.position.set(0.35, 1.65, 1.9);
  stick.rotation.x = -0.35;
  const bucket = new THREE.Mesh(new RoundedBoxGeometry(0.45, 0.35, 0.42, 2, 0.04), steelMat);
  bucket.position.set(0.35, 0.95, 2.15);
  group.add(boom, stick, bucket);

  return shadowed(group);
}

function buildProceduralGenerator(): THREE.Group {
  const group = new THREE.Group();
  group.name = "Generator";
  const frameMat = pbrMetal({ color: "#32353a", roughness: 0.45, metalness: 0.8, resolution: 64 });
  const tankMat = pbrPaintedMetal({ color: "#b83424", roughness: 0.42, metalness: 0.25, resolution: 64 });
  box(0.76, 0.54, 0.54, tankMat, [-0.38, 0.06, -0.27], group);
  box(0.82, 0.04, 0.58, frameMat, [-0.41, 0, -0.29], group);
  box(0.82, 0.04, 0.58, frameMat, [-0.41, 0.6, -0.29], group);
  return shadowed(group);
}

function buildProceduralLadder(): THREE.Group {
  const group = new THREE.Group();
  group.name = "WoodenLadder";
  const wood = pbrWood({ color: "#9c7c52", roughness: 0.72, resolution: 64 });
  for (const sx of [-0.22, 0.22]) {
    const front = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.38, 0.06), wood);
    front.position.set(sx, 0.67, 0.18);
    front.rotation.x = -0.18;
    const rear = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.38, 0.06), wood);
    rear.position.set(sx, 0.67, -0.18);
    rear.rotation.x = 0.18;
    group.add(front, rear);
  }
  for (let i = 0; i < 4; i++) {
    const y = 0.28 + i * 0.28;
    box(0.46, 0.03, 0.09, wood, [-0.23, y, 0.22 - i * 0.05], group);
  }
  return shadowed(group);
}

function buildProceduralBarrel(): THREE.Group {
  const group = new THREE.Group();
  group.name = "SiteDrum";
  const drumMat = pbrPaintedMetal({ color: "#2d5d8c", roughness: 0.44, metalness: 0.35, resolution: 128 });
  const rimMat = pbrMetal({ color: "#4e5358", roughness: 0.38, metalness: 0.8, resolution: 64 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.9, 20), drumMat);
  body.position.y = 0.45;
  group.add(body);
  for (const ry of [0.28, 0.62, 0.89]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.296, 0.012, 8, 20).rotateX(Math.PI * 0.5), rimMat);
    ring.position.y = ry;
    group.add(ring);
  }
  return shadowed(group);
}

function buildProceduralHandTruck(): THREE.Group {
  const group = new THREE.Group();
  group.name = "HandTruck";
  const frameMat = pbrPaintedMetal({ color: "#345c8a", roughness: 0.45, metalness: 0.35, resolution: 64 });
  const wheelMat = pbrPlastic({ color: "#2c2e32", roughness: 0.78, resolution: 64 });
  for (const sx of [-0.22, 0.22]) {
    box(0.03, 1.25, 0.03, frameMat, [sx - 0.015, 0.1, -0.015], group);
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 16).rotateZ(Math.PI * 0.5), wheelMat);
    wheel.position.set(sx * 1.15, 0.11, -0.08);
    group.add(wheel);
  }
  box(0.48, 0.02, 0.28, frameMat, [-0.24, 0.08, 0], group);
  return shadowed(group);
}

interface HouseShellBaySpec {
  z: number;
  width: number;
  height: number;
  depth: number;
}

function buildProceduralHouseShell(
  width: number,
  height: number,
  depth: number,
  seed: number,
  bay?: HouseShellBaySpec,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "ConstructionSiteShell";
  const plaster = pbrConcrete({ color: "#b6afa2", roughness: 0.85, resolution: 128, seed });
  const roofMat = pbrPaintedMetal({ color: "#4a4e54", roughness: 0.6, metalness: 0.25, resolution: 128 });
  const trimMat = pbrWood({ color: "#68503c", roughness: 0.76, resolution: 64, seed });

  const wallH = height * 0.78;
  const roofH = height * 0.22;
  const xMin = -depth * 0.5;
  const xMax = depth * 0.5;
  const zMin = -width * 0.5;
  const zMax = width * 0.5;

  if (bay) {
    const openX0 = Math.max(xMin + 0.35, xMax - (bay.depth + 0.14));
    const openY1 = Math.min(wallH - 0.35, bay.height + 0.08);
    const openZ0 = Math.max(zMin + 0.35, bay.z - bay.width * 0.5 - 0.14);
    const openZ1 = Math.min(zMax - 0.35, bay.z + bay.width * 0.5 + 0.14);
    box(openX0 - xMin, wallH, width, plaster, [xMin, 0, zMin], group);
    box(xMax - openX0, wallH, openZ0 - zMin, plaster, [openX0, 0, zMin], group);
    box(xMax - openX0, wallH, zMax - openZ1, plaster, [openX0, 0, openZ1], group);
    box(xMax - openX0, wallH - openY1, openZ1 - openZ0, plaster, [openX0, openY1, openZ0], group);
  } else {
    box(depth, wallH, width, plaster, [xMin, 0, zMin], group);
  }

  box(depth + 0.5, 0.2, width + 0.5, trimMat, [xMin - 0.25, wallH, zMin - 0.25], group);
  box(depth * 0.85, roofH, width * 0.92, roofMat, [-depth * 0.425, wallH + 0.2, -width * 0.46], group);
  return shadowed(group);
}

export type ConstructionSiteAnchor =
  | "gate"
  | "stack"
  | "drop"
  | "rebar"
  | "siteOfficeDoor"
  | "excavatorSpot";

export type ConstructionSitePart =
  | "yard"
  | "scaffolding"
  | "shell"
  | "siteOffice"
  | "excavator"
  | "rebar"
  | "plywoodStack"
  | "timberStack"
  | "barricades"
  | "strippedRoom"
  | "stackPallet"
  | "dropPallet"
  | "indoorPallet";

export interface ConstructionSiteLabels {
  permitTitle?: string;
  permitSubtitle?: string;
  cautionTitle?: string;
  cautionSubtitle?: string;
  bannerText?: string;
}

export interface ConstructionSiteModels {
  shell?: THREE.Object3D | null;
  excavator?: THREE.Object3D | null;
  cementBag?: THREE.Object3D | null;
  pallet?: THREE.Object3D | null;
  generator?: THREE.Object3D | null;
  ladder?: THREE.Object3D | null;
  barrel?: THREE.Object3D | null;
  handTruck?: THREE.Object3D | null;
}

export interface ConstructionSiteSetOptions {
  width?: number;
  depth?: number;
  scaffoldLifts?: number;
  scaffoldLiftHeight?: number;
  includeShell?: boolean;
  framingBay?: boolean;
  labels?: ConstructionSiteLabels;
  models?: ConstructionSiteModels;
  seed?: number;
}

export interface ConstructionSiteSetHandle extends SetHandle<ConstructionSiteAnchor, ConstructionSitePart> {
  deckY: number;
  carryOver: (count: number) => void;
  poseExcavator: (swingRad: number, boomRad: number) => void;
}

export function createConstructionSiteSet(opts: ConstructionSiteSetOptions = {}): ConstructionSiteSetHandle {
  const width = Math.max(16, opts.width ?? 18);
  const depth = Math.max(16, opts.depth ?? 18);
  const scaffoldLifts = Math.max(2, Math.round(opts.scaffoldLifts ?? 3));
  const scaffoldLiftHeight = Math.max(1.8, opts.scaffoldLiftHeight ?? 2.0);
  const includeShell = opts.includeShell ?? true;
  const framingBay = opts.framingBay ?? true;
  const seed = opts.seed ?? 1;
  const disposers: Array<() => void> = [];

  const labels = {
    permitTitle: opts.labels?.permitTitle ?? "BUILDING PERMIT",
    permitSubtitle: opts.labels?.permitSubtitle ?? "RENOVATION WORK IN PROGRESS",
    cautionTitle: opts.labels?.cautionTitle ?? "CONSTRUCTION",
    cautionSubtitle: opts.labels?.cautionSubtitle ?? "AUTHORIZED PERSONNEL ONLY",
    bannerText: opts.labels?.bannerText ?? "SAFETY FIRST",
  };

  const group = new THREE.Group();
  group.name = "ConstructionSiteSet";

  const x0 = -width * 0.5;
  const x1 = width * 0.5;
  const z0 = -depth * 0.5;
  const laneEdgeX = x1 - 0.6;
  const houseFrontX = x0 + Math.min(8.5, width * 0.45);
  const scaffoldGap = 0.35;
  const scaffoldDepth = 0.9;
  const yardStartX = houseFrontX + scaffoldGap + scaffoldDepth;

  const yard = new THREE.Group();
  yard.name = "ConstructionSiteYard";
  const dirtMat = pbrConcrete({ color: "#766552", roughness: 0.92, repeat: [4, 4], resolution: 128, seed });
  const gravelMat = pbrConcrete({ color: "#888680", roughness: 0.9, repeat: [2, 6], resolution: 128, seed: seed + 1 });
  box(width, 0.06, depth, dirtMat, [x0, 0, z0], yard);
  box(1.6, 0.015, depth, gravelMat, [laneEdgeX - 1.6, 0.06, z0], yard);
  group.add(yard);

  const shellW = Math.min(12.6, depth - 3.6);
  const shellDepth = Math.max(4.5, houseFrontX - x0 - 0.4);
  const bayW = 3.6;
  const bayH = 2.6;
  const bayD = Math.min(3.0, shellDepth * 0.65);

  const scWidth = Math.ceil((shellW + 1.2) / 1.8) * 1.8;
  const scBays = Math.max(3, Math.round(scWidth / 1.8));
  const openBayIdx = Math.min(scBays - 1, Math.max(1, Math.floor(scBays * 0.5)));
  const gateBays = scBays >= 4 ? [openBayIdx - 1, openBayIdx] : [openBayIdx];
  const scaffolding: ScaffoldingBayGroup = createScaffoldingBay({
    width: scWidth,
    depth: scaffoldDepth,
    lifts: scaffoldLifts,
    liftHeight: scaffoldLiftHeight,
    openBays: gateBays,
    pleatedSheet: true,
    rolledSheet: true,
    tarpBay: 0,
    bannerText: labels.bannerText,
    hazardPanel: true,
    seed,
  });
  scaffolding.rotation.y = Math.PI * 0.5;
  scaffolding.position.set(houseFrontX + scaffoldGap + scaffoldDepth * 0.5, 0, 0);

  const deckY = scaffolding.deckYs[0] ?? scaffoldLiftHeight;

  const gateCenterLocalX =
    -scWidth * 0.5 + (((gateBays[0]! + gateBays[gateBays.length - 1]! + 1) * 0.5) * scWidth) / scBays;
  const doorZ = -gateCenterLocalX;

  let shell: THREE.Group;
  if (includeShell) {
    shell = mountOrFallback(
      opts.models?.shell,
      {
        height: 7.4,
        position: [houseFrontX - shellDepth * 0.5, 0, 0],
        name: "ConstructionSiteShell",
      },
      () =>
        buildProceduralHouseShell(
          shellW,
          7.4,
          shellDepth,
          seed,
          framingBay ? { z: doorZ, width: bayW, height: bayH, depth: bayD } : undefined,
        ),
    );
    group.add(shell);
  } else {
    shell = new THREE.Group();
    shell.name = "ConstructionSiteShell";
    group.add(shell);
  }
  group.add(scaffolding);

  const strippedRoom = createTimberFramingBay({
    width: bayW,
    depth: bayD,
    height: bayH,
    seed,
  });
  strippedRoom.name = "StrippedGroundFloor";
  strippedRoom.position.set(houseFrontX, 0.06, doorZ);
  strippedRoom.visible = framingBay;
  group.add(strippedRoom);

  const siteOffice = createSiteOffice({ seed });
  const officePos = new THREE.Vector3(yardStartX + 1.55, 0.06, z0 + 3.0);
  siteOffice.group.position.copy(officePos);
  group.add(siteOffice.group);
  disposers.push(siteOffice.dispose);

  const excavatorPos = new THREE.Vector3(laneEdgeX - 2.7, 0.06, 0.5);
  const excavator = mountOrFallback(
    opts.models?.excavator,
    {
      height: 2.9,
      position: excavatorPos,
      yaw: 2.75,
      name: "Excavator",
    },
    () => buildProceduralExcavator(),
  );
  group.add(excavator);

  const riggedExcavator = rigExcavator(excavator, {
    axis: "yUp",
  });

  const stackPos = new THREE.Vector3(yardStartX + 1.2, 0.06, z0 + 7.9);
  const dropPos = new THREE.Vector3(laneEdgeX - 1.2, 0.06, depth * 0.5 - 2.6);
  const indoorPos = new THREE.Vector3(houseFrontX - 1.6, 0.08, doorZ - 0.5);

  const mountBagStack = (
    layers: number,
    at: THREE.Vector3,
    palletName: string,
    stackSeed: number,
  ) => {
    const stack = createCementBagStack({
      layers,
      palletModel: opts.models?.pallet,
      bagModel: opts.models?.cementBag,
      seed: stackSeed,
    });
    stack.group.name = palletName;
    stack.group.position.copy(at);
    group.add(stack.group);
    disposers.push(stack.dispose);
    return stack;
  };

  const stackPalletData = mountBagStack(2, stackPos, "StackPallet", seed);
  const dropPalletData = mountBagStack(4, dropPos, "DropPallet", seed + 20);
  const indoorPalletData = mountBagStack(4, indoorPos, "IndoorPallet", seed + 40);

  const carryOver = (count: number) => {
    const total = dropPalletData.bags.length;
    const moved = Math.max(0, Math.min(total, Math.round(count)));
    for (let i = 0; i < total; i++) {
      dropPalletData.bags[i]!.visible = i < total - moved;
    }
    for (let i = 0; i < indoorPalletData.bags.length; i++) {
      indoorPalletData.bags[i]!.visible = i < moved;
    }
  };
  carryOver(0);

  const rebarPos = new THREE.Vector3(laneEdgeX - 1.1, 0.06, z0 + 3.2);
  const rebar = createRebarBundle({ length: 3.6, count: 22, seed });
  rebar.position.copy(rebarPos);
  group.add(rebar);

  const plywoodStack = createMaterialStack({ kind: "plywood", layers: 6, seed });
  plywoodStack.position.set(yardStartX + 1.1, 0.06, depth * 0.5 - 3.0);
  group.add(plywoodStack);

  const timberStack = createMaterialStack({ kind: "timber", layers: 3, seed: seed + 1 });
  timberStack.position.set(yardStartX + 2.35, 0.06, depth * 0.5 - 3.2);
  group.add(timberStack);

  const generator = mountOrFallback(
    opts.models?.generator,
    { height: 0.64, position: [yardStartX + 1.15, 0.06, z0 + 6.5], yaw: 0.4, name: "Generator" },
    () => buildProceduralGenerator(),
  );
  const ladder = mountOrFallback(
    opts.models?.ladder,
    { height: 1.38, position: [yardStartX + 1.0, 0.06, z0 + 9.2], yaw: 1.3, name: "Ladder" },
    () => buildProceduralLadder(),
  );
  const barrel = mountOrFallback(
    opts.models?.barrel,
    { height: 0.9, position: [yardStartX + 1.0, 0.06, depth * 0.5 - 1.2], name: "Barrel" },
    () => buildProceduralBarrel(),
  );
  const handTruck = mountOrFallback(
    opts.models?.handTruck,
    { height: 1.35, position: [stackPos.x + 1.25, 0.06, stackPos.z], yaw: 2.3, name: "HandTruck" },
    () => buildProceduralHandTruck(),
  );
  group.add(generator, ladder, barrel, handTruck);

  const barricades = new THREE.Group();
  barricades.name = "LaneBarricades";
  for (const bz of [-6.0, -4.4, 3.8, 5.4]) {
    if (Math.abs(bz) > depth * 0.5 - 0.8) continue;
    const bar = createBarricade();
    bar.position.set(laneEdgeX - 0.1, 0.06, bz);
    bar.rotation.y = Math.PI * 0.5;
    barricades.add(bar);
  }
  for (const [dx, cz] of [
    [-0.35, -2.5],
    [-0.35, 2.1],
    [-0.25, 6.8],
  ] as const) {
    if (Math.abs(cz) > depth * 0.5 - 0.6) continue;
    const cone = createTrafficCone();
    cone.position.set(laneEdgeX + dx, 0.06, cz);
    barricades.add(cone);
  }
  group.add(barricades);

  const permitBoard = createSiteSignBoard({
    width: 0.9,
    height: 1.15,
    postHeight: 1.9,
    title: labels.permitTitle,
    subtitle: labels.permitSubtitle,
    bgColor: "#d4d4ce",
    headerColor: "#205c38",
  });
  permitBoard.group.name = "PermitSignBoard";
  permitBoard.group.rotation.y = Math.PI * 0.5;
  permitBoard.group.position.set(laneEdgeX - 0.18, 0.06, -0.9);
  group.add(permitBoard.group);
  disposers.push(permitBoard.dispose);

  const caution = createSiteSignBoard({
    width: 0.68,
    height: 0.86,
    postHeight: 1.55,
    title: labels.cautionTitle,
    subtitle: labels.cautionSubtitle,
    bgColor: "#cfa828",
    headerColor: "#9c2420",
  });
  caution.group.name = "CautionSignBoard";
  caution.group.rotation.y = Math.PI * 0.5;
  caution.group.position.set(laneEdgeX - 0.18, 0.06, 0.7);
  group.add(caution.group);
  disposers.push(caution.dispose);

  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group);

  const gateAnchorPos = new THREE.Vector3(yardStartX + 0.4, 0.06, doorZ);
  const officeDoorPos = siteOffice.doorAt.clone().add(officePos);

  const anchors: Record<ConstructionSiteAnchor, SetAnchor> = {
    gate: { pos: gateAnchorPos, yaw: -Math.PI * 0.5 },
    stack: { pos: stackPos.clone().add(new THREE.Vector3(0.8, 0, 0)), yaw: -Math.PI * 0.5 },
    drop: { pos: dropPos.clone().add(new THREE.Vector3(-0.9, 0, 0)), yaw: Math.PI * 0.5 },
    rebar: { pos: rebarPos.clone().add(new THREE.Vector3(-0.8, 0, 0)), yaw: Math.PI * 0.5 },
    siteOfficeDoor: { pos: officeDoorPos, yaw: Math.PI * 0.5 },
    excavatorSpot: { pos: excavatorPos.clone(), yaw: 2.75 },
  };

  const parts: Record<ConstructionSitePart, THREE.Object3D> = {
    yard,
    scaffolding,
    shell,
    siteOffice: siteOffice.group,
    excavator,
    rebar,
    plywoodStack,
    timberStack,
    barricades,
    strippedRoom,
    stackPallet: stackPalletData.group,
    dropPallet: dropPalletData.group,
    indoorPallet: indoorPalletData.group,
  };

  const poseExcavator = (swingRad: number, boomRad: number) => {
    riggedExcavator.setSwing(swingRad);
    riggedExcavator.setBoom(boomRad);
  };

  return {
    group,
    bounds,
    anchors,
    parts,
    deckY,
    carryOver,
    poseExcavator,
    update: (t: number) => {
      const phase = Number.isFinite(t) ? t : 0;
      riggedExcavator.setSwing(0.04 * Math.sin(phase * 0.4));
      riggedExcavator.setBoom(-0.03 * Math.sin(phase * 0.6));
    },
    dispose: () => {
      for (const fn of disposers) fn();
      disposeObject3D(group);
    },
  };
}
