import * as THREE from "three";
import { sampleSurfaceJolt, type SurfaceJoltSample } from "film-physics/analytical";
import { box } from "film-stage/set-kit";
import { clearGlass } from "film-stage/surfaces";

import { createDocumentSheet, createMoneyStack, createPoster } from "../documents";
import { createDeskPhone } from "../electronics";
import {
  createCoffeeTable,
  createHingedDoor,
  createPottedPlant,
  createWallClock,
  type WallClockHandle,
} from "../home";
import { pbrFabric, pbrMetal, pbrPaintedMetal, pbrWood } from "../materials";
import {
  createAreaMap,
  createBattenWall,
  createBookcase,
  createDeskLamp,
  createExecutiveChair,
  createExecutiveDesk,
  createFilingCabinet,
  createFloorLamp,
  createFolderStack,
  createLoungeArmchair,
  createLoungeSofa,
  createMug,
  createNameplate,
  createOfficeSafe,
  createPaperStack,
  createPenCup,
  createServiceBell,
  createShredder,
  createSkirtingBoard,
  createSmokeDetector,
  createSprinkler,
  createTissueBox,
  createTrophy,
  createVenetianBlinds,
  createWhiteboard,
  type DeskLampHandle,
} from "../office";
import {
  type AssetRecommendation,
  cloneBorrowedMaterial,
  disposeObject3D,
  mountOrFallback,
} from "../shared";
import type { SetAnchor, SetGiSpec, SetHandle, SetLightHint } from "./types";

export const EXECUTIVE_OFFICE_ASSETS: readonly AssetRecommendation[] = [
  { slot: "desk", id: "sketchfab:ebcd039522354f5fa5a9678e6a9f9e3f", license: "CC BY 4.0", note: "Executive Desk (yaw +Math.PI aligns boss side)" },
  { slot: "chair", id: "sketchfab:88e43eb5dc55498dace0bda014603b3d", license: "CC BY 4.0", note: "Executive Office Chair" },
  { slot: "sofa", id: "polyhaven:sofa_02", license: "CC0 1.0", note: "Lounge sofa (or sketchfab:c2ac7a44144e4b80ab51f21b59c827f8 CC BY 4.0 couch+armchair pack)" },
  { slot: "armchair", id: "sketchfab:c2ac7a44144e4b80ab51f21b59c827f8", license: "CC BY 4.0", note: "Leather armchair (extract Sofa/Puff nodes from leather-couch pack)" },
  { slot: "cabinets", id: "sketchfab:ac38bdc890714640a29657e5e1386208", license: "CC BY 4.0", note: "Metal filing cabinets (multi-cabinet pack; filter _JFG_ nodes)" },
  { slot: "deskLamp", id: "polyhaven:desk_lamp_arm_01", license: "CC0 1.0", note: "Desk arm lamp" },
  { slot: "teaSet", id: "polyhaven:tea_set_01", license: "CC0 1.0", note: "Tea set for lounge table" },
  { slot: "clock", id: "polyhaven:wall_clock", license: "CC0 1.0", note: "Wall clock" },
  { slot: "plant", id: "polyhaven:potted_plant_01", license: "CC0 1.0", note: "Corner potted plant" },
  { slot: "plantSecondary", id: "polyhaven:potted_plant_02", license: "CC0 1.0", note: "Secondary corner plant" },
  { slot: "phone", id: "sketchfab:4176a01b6d0b4d13ad165c0df278a6b5", license: "CC BY 4.0", note: "Executive desk phone" },
  { slot: "books", id: "polyhaven:book_encyclopedia_set_01", license: "CC0 1.0", note: "Hardcover volumes" },
  { slot: "cash", id: "sketchfab:87fa8f53ad404b1487ecf85fb1404eeb", license: "CC BY 4.0", note: "Cash stack prop" },
  { slot: "carpet", id: "ambientcg:Carpet016", license: "CC0 1.0", note: "Cut-pile office carpet" },
  { slot: "grasscloth", id: "ambientcg:Fabric026", license: "CC0 1.0", note: "Upper wall grasscloth" },
];

export type ExecutiveOfficeAnchor =
  | "bossSeat"
  | "visitorSeat"
  | "sofaSeat"
  | "doorway"
  | "windowView"
  | "deskTop";

export type ExecutiveOfficePart =
  | "shell"
  | "backWall"
  | "curtainWall"
  | "blinds"
  | "ceiling"
  | "door"
  | "desk"
  | "chair"
  | "deskProps"
  | "lounge"
  | "bookcases"
  | "cabinets"
  | "plants";

export interface ExecutiveOfficeModels {
  desk?: THREE.Object3D;
  chair?: THREE.Object3D;
  sofa?: THREE.Object3D;
  armchair?: THREE.Object3D;
  cabinets?: THREE.Object3D;
  deskLamp?: THREE.Object3D;
  floorLamp?: THREE.Object3D;
  lamp?: THREE.Object3D;
  teaSet?: THREE.Object3D;
  clock?: THREE.Object3D;
  plant?: THREE.Object3D;
  phone?: THREE.Object3D;
  books?: THREE.Object3D;
  cash?: THREE.Object3D;
}

export interface ExecutiveOfficeSurfaces {
  carpet?: THREE.Material;
  grasscloth?: THREE.Material;
  walnut?: THREE.Material;
  ceiling?: THREE.Material;
}

export interface ExecutiveOfficeLabels {
  nameplate?: string;
  boardTitle?: string;
  boardRows?: readonly string[];
  mapTitle?: string;
}

export interface ExecutiveOfficeSetOptions {
  width?: number;
  depth?: number;
  height?: number;
  seed?: number;
  hallStub?: boolean;
  includeCash?: boolean;
  casementOpenRad?: number;
  daylight?: number;
  models?: ExecutiveOfficeModels;
  surfaces?: ExecutiveOfficeSurfaces;
  labels?: ExecutiveOfficeLabels;
  palette?: {
    carpetColor?: THREE.ColorRepresentation;
    grassclothColor?: THREE.ColorRepresentation;
    walnutColor?: THREE.ColorRepresentation;
    ceilingColor?: THREE.ColorRepresentation;
  };
}

export interface ExecutiveOfficeSetHandle
  extends SetHandle<ExecutiveOfficeAnchor, ExecutiveOfficePart> {
  giSpec: SetGiSpec;
  recommendedLights: readonly SetLightHint[];
  ringBell: (elapsed: number) => void;
  setDoorOpen: (rad: number) => void;
  setFrontGlassOpacity: (opacity: number) => void;
}

interface RestTransform {
  pos: THREE.Vector3;
  rot: THREE.Euler;
}

export function createExecutiveOfficeSet(
  opts: ExecutiveOfficeSetOptions = {},
): ExecutiveOfficeSetHandle {
  const width = Math.max(5.5, opts.width ?? 8.6);
  const depth = Math.max(4.8, opts.depth ?? 6.6);
  const height = Math.max(2.5, opts.height ?? 2.8);
  const seed = opts.seed ?? 1;
  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  const hallStub = opts.hallStub ?? true;
  const includeCash = opts.includeCash ?? true;
  const casementOpenRad = opts.casementOpenRad ?? 1.02;

  const group = new THREE.Group();
  group.name = "ExecutiveOfficeRoom";
  const disposers: (() => void)[] = [];
  const skipMaterials: THREE.Material[] = [];
  for (const s of [opts.surfaces?.carpet, opts.surfaces?.grasscloth, opts.surfaces?.walnut, opts.surfaces?.ceiling]) {
    if (s) skipMaterials.push(s);
  }

  const carpetColor = opts.palette?.carpetColor ?? "#6d6054";
  const grassColor = opts.palette?.grassclothColor ?? "#c4b69a";
  const walnutColor = opts.palette?.walnutColor ?? "#543624";
  const ceilingColor = opts.palette?.ceilingColor ?? "#d4d1c9";

  const carpetMat =
    opts.surfaces?.carpet ?? pbrFabric({ color: carpetColor, roughness: 0.92, repeat: [6, 5], resolution: 128 });
  const grassMat =
    opts.surfaces?.grasscloth ?? pbrFabric({ color: grassColor, roughness: 0.88, repeat: [4, 2], resolution: 128 });
  const walnutMat =
    opts.surfaces?.walnut ?? pbrWood({ color: walnutColor, roughness: 0.46, repeat: [2, 2], resolution: 128 });
  const ceilingMat =
    opts.surfaces?.ceiling ?? pbrFabric({ color: ceilingColor, roughness: 0.92, repeat: [4, 4], resolution: 128 });
  const frameMat = pbrWood({ color: "#342218", roughness: 0.42, resolution: 64 });
  const mullionMat = pbrPaintedMetal({ color: "#2c3035", roughness: 0.38, metalness: 0.5, resolution: 64 });
  const glassMat = clearGlass({ name: "OfficeWindowGlass", color: "#8ba6b2", faceOpacity: 0.08, edgeOpacity: 0.45 });

  const shell = new THREE.Group();
  shell.name = "Shell";
  box(width, 0.02, depth, carpetMat, [-halfW, -0.02, -halfD], shell);

  const wallT = 0.12;
  const dadoH = 0.95;
  const doorW = 0.92;
  const doorH = 2.15;
  const doorZ0 = -halfD + 0.7;
  const doorZ1 = doorZ0 + doorW;

  const addSideSegment = (x: number, z0: number, z1: number, fromY = 0) => {
    const segLen = z1 - z0;
    if (segLen <= 0.01) return;
    if (fromY < dadoH) {
      box(wallT, dadoH - fromY, segLen, walnutMat, [x, fromY, z0], shell);
    }
    const upperStart = Math.max(fromY, dadoH);
    if (upperStart < height) {
      box(wallT, height - upperStart, segLen, grassMat, [x, upperStart, z0], shell);
    }
  };

  addSideSegment(-halfW - wallT, -halfD, halfD);
  addSideSegment(halfW, -halfD, doorZ0);
  addSideSegment(halfW, doorZ1, halfD);
  addSideSegment(halfW, doorZ0, doorZ1, doorH);

  const westSkirt = createSkirtingBoard({ length: depth, color: "#3b281c" });
  westSkirt.rotation.y = Math.PI * 0.5;
  westSkirt.position.set(-halfW, 0, halfD);
  shell.add(westSkirt);

  const eastSkirtA = createSkirtingBoard({ length: doorZ0 + halfD, color: "#3b281c" });
  eastSkirtA.rotation.y = -Math.PI * 0.5;
  eastSkirtA.position.set(halfW, 0, -halfD);
  shell.add(eastSkirtA);

  const eastSkirtB = createSkirtingBoard({ length: halfD - doorZ1, color: "#3b281c" });
  eastSkirtB.rotation.y = -Math.PI * 0.5;
  eastSkirtB.position.set(halfW, 0, doorZ1);
  shell.add(eastSkirtB);

  box(0.032, 0.042, depth, frameMat, [-halfW, dadoH - 0.021, -halfD], shell);
  box(0.032, 0.042, doorZ0 + halfD, frameMat, [halfW - 0.032, dadoH - 0.021, -halfD], shell);
  box(0.032, 0.042, halfD - doorZ1, frameMat, [halfW - 0.032, dadoH - 0.021, doorZ1], shell);

  const doorHandle = createHingedDoor({
    width: doorW,
    height: doorH,
    mode: "swing",
    leafColor: "#4f3422",
    frameColor: "#3b2619",
  });
  disposers.push(doorHandle.dispose);
  doorHandle.group.rotation.y = -Math.PI * 0.5;
  doorHandle.group.position.set(halfW + 0.01, 0, (doorZ0 + doorZ1) * 0.5);
  group.add(doorHandle.group);

  if (hallStub) {
    const hallMat = pbrFabric({ color: "#c9c2b4", roughness: 0.86, resolution: 64 });
    box(1.6, 0.02, doorW + 1.4, carpetMat, [halfW, -0.02, doorZ0 - 0.7], shell);
    box(wallT, height, doorW + 1.4, hallMat, [halfW + 1.6, 0, doorZ0 - 0.7], shell);
    box(1.6, 0.04, doorW + 1.4, hallMat, [halfW, height, doorZ0 - 0.7], shell);
    box(1.6, height, wallT, hallMat, [halfW, 0, doorZ0 - 0.8], shell);
    box(1.6, height, wallT, hallMat, [halfW, 0, doorZ1 + 0.7], shell);
  }
  group.add(shell);

  const backWall = new THREE.Group();
  backWall.name = "BackWall";
  const winW = Math.min(2.0, width * 0.28);
  const winX0 = -winW * 0.5;
  const winX1 = winW * 0.5;
  const winY0 = 0.85;
  const winY1 = Math.min(height - 0.28, 2.4);
  const winH = winY1 - winY0;
  const backZ = -halfD;

  const leftSpan = winX0 - -halfW;
  const rightSpan = halfW - winX1;
  const addBatten = (bw: number, bh: number, px: number, py: number) => {
    const batten = createBattenWall({ width: bw, height: bh, woodColor: walnutColor, plinthHeight: py === 0 ? 0.08 : 0, seed });
    disposers.push(batten.dispose);
    batten.group.position.set(px, py, backZ);
    backWall.add(batten.group);
  };
  addBatten(leftSpan, height, -halfW, 0);
  addBatten(rightSpan, height, winX1, 0);
  addBatten(winW, winY0, winX0, 0);
  addBatten(winW, height - winY1, winX0, winY1);

  box(winW + 0.12, 0.05, 0.22, frameMat, [winX0 - 0.06, winY0 - 0.05, backZ - 0.02], backWall);
  box(winW + 0.12, 0.05, 0.14, frameMat, [winX0 - 0.06, winY1, backZ - 0.02], backWall);
  box(0.05, winH, 0.14, frameMat, [winX0 - 0.05, winY0, backZ - 0.02], backWall);
  box(0.05, winH, 0.14, frameMat, [winX1, winY0, backZ - 0.02], backWall);

  const sashW = winW * 0.52;
  const splitX = winX1 - sashW;
  const fixedPane = new THREE.Mesh(new THREE.PlaneGeometry(splitX - winX0, winH), glassMat);
  fixedPane.position.set((winX0 + splitX) * 0.5, (winY0 + winY1) * 0.5, backZ + 0.03);
  backWall.add(fixedPane);
  box(0.045, winH, 0.1, frameMat, [splitX - 0.0225, winY0, backZ], backWall);

  const sash = new THREE.Group();
  sash.name = "BackWindowCasement";
  sash.position.set(winX1, winY0, backZ + 0.02);
  const rail = 0.045;
  box(sashW, rail, 0.045, frameMat, [-sashW, 0, -0.0225], sash);
  box(sashW, rail, 0.045, frameMat, [-sashW, winH - rail, -0.0225], sash);
  box(rail, winH, 0.045, frameMat, [-sashW, 0, -0.0225], sash);
  box(rail, winH, 0.045, frameMat, [-rail, 0, -0.0225], sash);
  const sashPane = new THREE.Mesh(new THREE.PlaneGeometry(sashW - rail * 2, winH - rail * 2), glassMat);
  sashPane.position.set(-sashW * 0.5, winH * 0.5, 0);
  sash.add(sashPane);
  const sashHandle = new THREE.Mesh(
    new THREE.BoxGeometry(0.018, 0.12, 0.028),
    pbrMetal({ color: "#b6bcc2", roughness: 0.24, metalness: 0.9, resolution: 64 }),
  );
  sashHandle.position.set(-sashW + 0.05, winH * 0.48, 0.028);
  sash.add(sashHandle);
  sash.rotation.y = -casementOpenRad;
  backWall.add(sash);
  group.add(backWall);

  const curtainWall = new THREE.Group();
  curtainWall.name = "CurtainWall";
  const curtainMat = new THREE.MeshPhysicalMaterial({
    color: "#98aebc",
    transparent: true,
    opacity: 0.12,
    roughness: 0.06,
    metalness: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const curtainPane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), curtainMat);
  curtainPane.position.set(0, height * 0.5, halfD);
  curtainWall.add(curtainPane);

  const bays = 5;
  const bayW = width / bays;
  for (let i = 0; i <= bays; i++) {
    box(0.055, height, 0.08, mullionMat, [-halfW + i * bayW - 0.0275, 0, halfD - 0.04], curtainWall);
  }
  box(width, 0.08, 0.09, mullionMat, [-halfW, 0, halfD - 0.045], curtainWall);
  box(width, 0.08, 0.09, mullionMat, [-halfW, height - 0.08, halfD - 0.045], curtainWall);
  group.add(curtainWall);

  const blinds = new THREE.Group();
  blinds.name = "Blinds";
  for (let i = 0; i < bays; i++) {
    const b = createVenetianBlinds(bayW - 0.07, Math.min(0.65, height * 0.24));
    b.position.set(-halfW + (i + 0.5) * bayW, height - 0.08, halfD - 0.08);
    blinds.add(b);
  }
  group.add(blinds);

  const ceiling = new THREE.Group();
  ceiling.name = "Ceiling";
  const slab = new THREE.Mesh(new THREE.PlaneGeometry(width, depth).rotateX(Math.PI * 0.5), ceilingMat);
  slab.position.set(0, height, 0);
  slab.receiveShadow = true;
  ceiling.add(slab);

  const bulbMat = new THREE.MeshStandardMaterial({
    color: "#d4cec2",
    emissive: "#ffe4bc",
    emissiveIntensity: 1.8,
    roughness: 0.3,
  });
  const trimMat = pbrPaintedMetal({ color: "#cfc9bd", roughness: 0.36, metalness: 0.35, resolution: 64 });
  const discGeo = new THREE.CircleGeometry(0.055, 20).rotateX(Math.PI * 0.5);
  const ringGeo = new THREE.RingGeometry(0.055, 0.08, 20).rotateX(Math.PI * 0.5);
  for (const lx of [-3.0, -1.5, 0, 1.5, 3.0]) {
    if (Math.abs(lx) > halfW - 0.4) continue;
    for (const lz of [-2.1, -0.7, 0.7, 2.1]) {
      if (Math.abs(lz) > halfD - 0.4) continue;
      const d = new THREE.Mesh(discGeo, bulbMat);
      d.position.set(lx, height - 0.003, lz);
      const r = new THREE.Mesh(ringGeo, trimMat);
      r.position.set(lx, height - 0.002, lz);
      ceiling.add(d, r);
    }
  }
  const detector = createSmokeDetector();
  detector.position.set(-1.1, height, 0.2);
  const sprinkler = createSprinkler();
  sprinkler.position.set(1.2, height, -0.4);
  ceiling.add(detector, sprinkler);
  group.add(ceiling);

  const deskZ = -0.8;
  let deskTopY = 0.76;
  const deskGroup = mountOrFallback(
    opts.models?.desk,
    { height: 0.76, position: [0, 0, deskZ], name: "ExecutiveDesk" },
    () => {
      const h = createExecutiveDesk({ width: 2.0, depth: 0.9, height: 0.76, woodColor: walnutColor, seed });
      disposers.push(h.dispose);
      deskTopY = h.topY;
      return h.group;
    },
  );
  group.add(deskGroup);

  let chairSeatY = 0.48;
  const chairGroup = mountOrFallback(
    opts.models?.chair,
    { height: 1.18, position: [0, 0, deskZ - 0.74], name: "ExecutiveChair" },
    () => {
      const h = createExecutiveChair({ height: 1.18, seatY: 0.48 });
      disposers.push(h.dispose);
      chairSeatY = h.seatY;
      return h.group;
    },
  );
  group.add(chairGroup);

  const deskProps = new THREE.Group();
  deskProps.name = "DeskProps";
  const joltItems: THREE.Object3D[] = [];
  const registerDeskItem = (obj: THREE.Object3D, x: number, z: number, yaw = 0) => {
    obj.position.set(x, deskTopY, z);
    obj.rotation.y = yaw;
    deskProps.add(obj);
    joltItems.push(obj);
    return obj;
  };

  const plate = createNameplate(opts.labels?.nameplate ?? "CHIEF EXECUTIVE");
  registerDeskItem(plate, -0.08, deskZ + 0.34, 0.04);

  const bell = createServiceBell({ radius: 0.048 });
  registerDeskItem(bell.group, 0.24, deskZ + 0.22);

  const phoneObj = mountOrFallback(
    opts.models?.phone,
    { height: 0.1, position: [0.52, deskTopY, deskZ + 0.16], yaw: -0.35, name: "DeskPhone" },
    () => {
      const h = createDeskPhone();
      disposers.push(h.dispose);
      return h.group;
    },
  );
  deskProps.add(phoneObj);
  joltItems.push(phoneObj);

  const stackA = createPaperStack({ layers: 4, seed: seed + 10, title: "BOARD BRIEF" });
  registerDeskItem(stackA, -0.82, deskZ + 0.18, 0.08);
  const stackB = createPaperStack({ layers: 3, seed: seed + 11, title: "QUARTERLY LEDGER" });
  registerDeskItem(stackB, -0.48, deskZ + 0.22, -0.06);

  const folders = createFolderStack({ count: 3, seed: seed + 12 });
  registerDeskItem(folders, -0.78, deskZ - 0.22, 0.08);

  const sheetA = createDocumentSheet({ header: "CONFIDENTIAL", title: "DIRECTIVE 04", seed: seed + 13 });
  sheetA.rotation.set(-Math.PI * 0.5, 0, 0.12);
  sheetA.position.set(0.04, deskTopY + 0.006, deskZ - 0.04);
  deskProps.add(sheetA);
  joltItems.push(sheetA);

  const penCup = createPenCup({ penCount: 5, seed: seed + 14 });
  registerDeskItem(penCup, 0.5, deskZ - 0.24);

  const deskMug = createMug({ color: "#c9c4b8" });
  registerDeskItem(deskMug, 0.34, deskZ - 0.22, 0.4);

  let deskLampHandle: DeskLampHandle | null = null;
  const deskLampObj = mountOrFallback(
    opts.models?.deskLamp ?? opts.models?.lamp,
    { height: 0.44, position: [0.84, deskTopY, deskZ + 0.22], yaw: -2.35, name: "DeskLamp" },
    () => {
      deskLampHandle = createDeskLamp({ height: 0.44, bulbEmissive: 1.6, on: true });
      disposers.push(deskLampHandle.dispose);
      return deskLampHandle.group;
    },
  );
  deskProps.add(deskLampObj);
  joltItems.push(deskLampObj);

  if (includeCash) {
    const cashObj = mountOrFallback(
      opts.models?.cash,
      { height: 0.06, position: [0.72, deskTopY, deskZ - 0.24], yaw: -0.3, name: "CashStacks" },
      () => createMoneyStack({ count: 120, denomination: "100", seed: seed + 15 }),
    );
    deskProps.add(cashObj);
    joltItems.push(cashObj);
  }
  group.add(deskProps);

  const lounge = new THREE.Group();
  lounge.name = "Lounge";
  let sofaSeatY = 0.43;
  const sofaObj = mountOrFallback(
    opts.models?.sofa,
    { height: 0.84, position: [halfW - 0.62, 0, 0.45], yaw: -Math.PI * 0.5, name: "LoungeSofa" },
    () => {
      const h = createLoungeSofa({ seats: 3, material: "leather", seed });
      disposers.push(h.dispose);
      sofaSeatY = h.seatY;
      return h.group;
    },
  );
  lounge.add(sofaObj);

  const includeArmchairs = width >= 7.0 && depth >= 5.6;
  const armchairSpots: readonly [number, number][] = includeArmchairs
    ? [
        [-0.55, 0],
        [1.45, Math.PI],
      ]
    : [];
  armchairSpots.forEach(([az, yaw], idx) => {
    const chairObj = mountOrFallback(
      opts.models?.armchair,
      { height: 0.82, position: [halfW - 1.65, 0, az], yaw, name: `LoungeArmchair${idx}` },
      () => {
        const h = createLoungeArmchair({ material: "leather", seed: seed + idx + 31 });
        disposers.push(h.dispose);
        return h.group;
      },
    );
    lounge.add(chairObj);
  });

  const loungeTableX = width < 7.0 ? halfW - 1.55 : halfW - 1.65;
  const coffeeHandle = createCoffeeTable({ width: 1.15, depth: 0.58, height: 0.42, woodColor: walnutColor, seed });
  disposers.push(coffeeHandle.dispose);
  coffeeHandle.group.rotation.y = Math.PI * 0.5;
  coffeeHandle.group.position.set(loungeTableX, 0, 0.45);
  lounge.add(coffeeHandle.group);

  const teaObj = mountOrFallback(
    opts.models?.teaSet,
    { height: 0.14, position: [loungeTableX, 0.42, 0.28], name: "TeaSet" },
    () => createMug({ color: "#d0ccc2" }),
  );
  lounge.add(teaObj);

  const tissues = createTissueBox();
  tissues.position.set(loungeTableX - 0.03, 0.42, 0.72);
  tissues.rotation.y = 0.25;
  lounge.add(tissues);

  const floorLampObj = mountOrFallback(
    opts.models?.floorLamp,
    { height: 1.55, position: [halfW - 0.42, 0, Math.min(2.1, halfD - 0.45)], name: "FloorLamp" },
    () => createFloorLamp({ height: 1.55, shadeEmissive: 1.4 }),
  );
  lounge.add(floorLampObj);
  group.add(lounge);

  const lampEmissives: THREE.MeshStandardMaterial[] = [];
  const clonedLampMats = new Map<THREE.Material, THREE.Material>();
  const lampRoots: readonly [THREE.Object3D, boolean][] = [
    [floorLampObj, Boolean(opts.models?.floorLamp)],
    [deskLampObj, Boolean(opts.models?.deskLamp ?? opts.models?.lamp)],
  ];
  for (const [lampRoot, isBorrowed] of lampRoots) {
    lampRoot.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const matList = Array.isArray(o.material) ? o.material : [o.material];
      let replaced = false;
      const nextMats = matList.map((mat) => {
        if (
          mat instanceof THREE.MeshStandardMaterial &&
          mat.emissive.getHex() > 0 &&
          mat.emissiveIntensity > 0
        ) {
          if (!isBorrowed) {
            lampEmissives.push(mat);
            return mat;
          }
          let targetMat = clonedLampMats.get(mat);
          if (!targetMat) {
            targetMat = cloneBorrowedMaterial(mat);
            clonedLampMats.set(mat, targetMat);
            lampEmissives.push(targetMat as THREE.MeshStandardMaterial);
          }
          replaced = true;
          return targetMat;
        }
        return mat;
      });
      if (replaced) {
        o.material = Array.isArray(o.material) ? nextMats : nextMats[0]!;
      }
    });
  }

  const bookcases = new THREE.Group();
  bookcases.name = "Bookcases";
  for (let i = 0; i < 3; i++) {
    const bz = -halfD + 0.9 + i * 1.08;
    if (bz > halfD - 0.8) break;
    const bc = createBookcase({
      width: 1.0,
      height: 2.2,
      depth: 0.4,
      woodColor: walnutColor,
      filled: true,
      seed: seed + i * 7,
    });
    bc.rotation.y = Math.PI * 0.5;
    bc.position.set(-halfW + 0.22, 0, bz);
    bookcases.add(bc);
  }
  if (opts.models?.books) {
    const extraBooks = mountOrFallback(
      opts.models.books,
      { height: 0.22, position: [-0.36, deskTopY, deskZ - 0.24], yaw: 0.15, name: "DeskBooks" },
      () => new THREE.Group(),
    );
    deskProps.add(extraBooks);
    joltItems.push(extraBooks);
  }
  group.add(bookcases);

  const wallFrontZ = backZ + 0.048;
  const charterX = -halfW + 0.72;
  const charterArt = createPoster({
    width: 0.48,
    height: 0.66,
    header: "CORPORATE CHARTER",
    headerColor: "#4f3422",
    title: "EXCELLENCE AWARD",
    subtitle: "EXECUTIVE BOARD",
    seed: seed + 19,
  });
  charterArt.position.set(charterX, 1.48, wallFrontZ + 0.01);
  backWall.add(charterArt);

  const wbSpan = Math.max(0.68, Math.min(1.1, leftSpan - 1.18));
  const wbX = (charterX + 0.34 + (winX0 - 0.14)) * 0.5;
  const wb = createWhiteboard(wbSpan, 0.78, {
    title: opts.labels?.boardTitle ?? "OPERATIONS BOARD",
    rows: opts.labels?.boardRows,
    seed,
  });
  wb.position.set(wbX, 1.18, wallFrontZ);
  backWall.add(wb);

  const safe = createOfficeSafe();
  safe.position.set(charterX + 0.1, 0, wallFrontZ + 0.28);
  backWall.add(safe);

  const shred = createShredder();
  shred.position.set(wbX, 0, wallFrontZ + 0.18);
  backWall.add(shred);

  let clockHandle: WallClockHandle | null = null;
  const clockCenterY = Math.max(2.21, Math.min(height - 0.24, 2.25));
  const clockBaseY = clockCenterY - (opts.models?.clock ? 0.17 : 0);
  const clockObj = mountOrFallback(
    opts.models?.clock,
    { height: 0.34, position: [wbX, clockBaseY, wallFrontZ + 0.02], name: "WallClock" },
    () => {
      clockHandle = createWallClock({ radius: 0.17, frameColor: walnutColor });
      return clockHandle.group;
    },
  );
  backWall.add(clockObj);

  const mapW = Math.min(1.35, Math.max(0.75, rightSpan - 0.55));
  const mapX = (winX1 + 0.15 + halfW - 0.15) * 0.5;
  const mapArt = createAreaMap({
    width: mapW,
    height: 0.92,
    title: opts.labels?.mapTitle ?? "REGIONAL OPERATIONS",
    seed: seed + 21,
  });
  mapArt.position.set(mapX, 1.24, wallFrontZ);
  backWall.add(mapArt);

  const cabinets = new THREE.Group();
  cabinets.name = "Cabinets";
  const cabCount = rightSpan >= 3.0 ? 3 : rightSpan >= 2.2 ? 2 : 1;
  const cabWidth = 0.74;
  const cabPitch = 0.78;
  const cabStartX = halfW - 0.44 - (cabCount - 1) * cabPitch;
  for (let i = 0; i < cabCount; i++) {
    const cx = cabStartX + i * cabPitch;
    let cabTopY = 1.02;
    const cab = mountOrFallback(
      opts.models?.cabinets,
      { height: 1.02, position: [cx, 0, wallFrontZ + 0.24], name: `FilingCabinet${i}` },
      () => {
        const h = createFilingCabinet({ width: cabWidth, height: 1.02, depth: 0.46, drawers: 3, seed: seed + i });
        disposers.push(h.dispose);
        cabTopY = h.topY;
        return h.group;
      },
    );
    cabinets.add(cab);

    const cup = createTrophy({ height: 0.26 + (i % 2) * 0.08, plaqueText: `AWARD ${i + 1}` });
    cup.position.set(cx + (i - 1) * 0.08, cabTopY, wallFrontZ + 0.24);
    cup.rotation.y = (i - 1) * 0.2;
    cabinets.add(cup);
  }
  group.add(cabinets);

  const plants = new THREE.Group();
  plants.name = "Plants";
  const cabLeftEdge = cabStartX - cabWidth * 0.5;
  const plantSpots: [number, number, number][] = [];
  if (cabLeftEdge - winX1 >= 0.8) {
    plantSpots.push([Math.min(winX1 + 0.42, cabLeftEdge - 0.42), wallFrontZ + 0.38, 0.35]);
  }
  plantSpots.push([-halfW + 0.45, halfD - 0.55, -0.7]);
  plantSpots.forEach(([px, pz, turn], idx) => {
    const plantObj = mountOrFallback(
      opts.models?.plant,
      { height: 1.38, position: [px, 0, pz], yaw: turn, name: `PottedPlant${idx}` },
      () => createPottedPlant({ height: 1.38, style: "ficus", seed: seed + idx * 13 }),
    );
    plants.add(plantObj);
  });
  group.add(plants);

  const restMap = new Map<THREE.Object3D, RestTransform>();
  for (const item of joltItems) {
    restMap.set(item, { pos: item.position.clone(), rot: item.rotation.clone() });
  }

  let customFrontOpacity = false;
  const setDaylight = (day01: number): void => {
    const day = Math.max(0, Math.min(1, Number.isFinite(day01) ? day01 : 0));
    if (!customFrontOpacity) {
      curtainMat.opacity = 0.08 + 0.1 * day;
      curtainPane.visible = curtainMat.opacity > 0.005;
    }
    bulbMat.emissiveIntensity = 1.8 * (1 - 0.65 * day);
    for (const mat of lampEmissives) {
      mat.emissiveIntensity = 1.4 * (1 - 0.7 * day);
    }
  };
  setDaylight(opts.daylight ?? 0.2);

  const setFrontGlassOpacity = (opacity: number): void => {
    const cl = Math.max(0, Math.min(1, Number.isFinite(opacity) ? opacity : 0));
    customFrontOpacity = true;
    curtainMat.opacity = cl;
    curtainPane.visible = cl > 0.005;
  };

  const setDoorOpen = (rad: number): void => {
    doorHandle.setOpen(rad);
  };

  const update = (t: number): void => {
    if (clockHandle) {
      clockHandle.setTime(10, 10, t);
    }
  };

  const joltSample: SurfaceJoltSample = {
    offset: [0, 0, 0],
    yawRad: 0,
    rockRad: 0,
    rollRad: 0,
    active: false,
  };

  const jolt = (elapsed: number): void => {
    for (let i = 0; i < joltItems.length; i++) {
      const item = joltItems[i]!;
      const rest = restMap.get(item)!;
      const s = sampleSurfaceJolt(
        { index: i, seed, duration: 1.3, hopHeight: 0.045, rattleAmp: 0.014, yawAmp: 0.08, rockAmp: 0.05 },
        elapsed,
        joltSample,
      );
      item.position.set(rest.pos.x + s.offset[0], rest.pos.y + s.offset[1], rest.pos.z + s.offset[2]);
      item.rotation.set(rest.rot.x + s.rockRad, rest.rot.y + s.yawRad, rest.rot.z + s.rollRad);
    }
  };

  const bounds = new THREE.Box3(
    new THREE.Vector3(-halfW, 0, -halfD),
    new THREE.Vector3(halfW, height, halfD),
  );

  const anchors: Record<ExecutiveOfficeAnchor, SetAnchor> = {
    bossSeat: { pos: new THREE.Vector3(0, 0, deskZ - 0.72), yaw: 0, seatY: chairSeatY },
    visitorSeat: { pos: new THREE.Vector3(0, 0, deskZ + 0.85), yaw: Math.PI, seatY: 0.45 },
    sofaSeat: { pos: new THREE.Vector3(halfW - 0.75, 0, 0.45), yaw: -Math.PI * 0.5, seatY: sofaSeatY },
    doorway: { pos: new THREE.Vector3(halfW - 0.12, 0, (doorZ0 + doorZ1) * 0.5), yaw: -Math.PI * 0.5 },
    windowView: { pos: new THREE.Vector3(0, 1.5, backZ + 0.38), yaw: Math.PI },
    deskTop: { pos: new THREE.Vector3(0, deskTopY, deskZ), yaw: 0 },
  };

  const giSpec: SetGiSpec = {
    bounds: bounds.clone(),
    floorY: 0,
    ceilingY: height,
    ceilingColor: "#dad7cf",
    floorColor: "#6d6054",
    probePos: new THREE.Vector3(0, 1.4, 0),
    spacing: 1.4,
  };

  const recommendedLights: readonly SetLightHint[] = [
    {
      name: "CeilingWarmKey",
      kind: "area",
      pos: new THREE.Vector3(0, height - 0.12, -0.3),
      target: new THREE.Vector3(0, 0, -0.3),
      color: "#fff1de",
      intensity: 2.2,
      nightIntensity: 2.8,
      size: [3.2, 2.4],
    },
    {
      name: "DeskTaskSpot",
      kind: "spot",
      pos: new THREE.Vector3(0.45, height - 0.15, deskZ + 0.1),
      target: new THREE.Vector3(0, deskTopY, deskZ),
      color: "#ffbf70",
      intensity: 1.6,
      nightIntensity: 2.4,
      angle: 0.65,
      castShadow: true,
    },
    {
      name: "NightWindowSpill",
      kind: "area",
      pos: new THREE.Vector3(0, 1.8, halfD - 0.25),
      target: new THREE.Vector3(0, 0.6, 0),
      color: "#8eb2ff",
      intensity: 0.6,
      nightIntensity: 1.35,
      size: [width * 0.7, 1.6],
    },
  ];

  const parts: Record<ExecutiveOfficePart, THREE.Object3D> = {
    shell,
    backWall,
    curtainWall,
    blinds,
    ceiling,
    door: doorHandle.group,
    desk: deskGroup,
    chair: chairGroup,
    deskProps,
    lounge,
    bookcases,
    cabinets,
    plants,
  };

  const dispose = (): void => {
    for (const fn of disposers) fn();
    disposeObject3D(group, { skipMaterials });
  };

  return {
    group,
    bounds,
    anchors,
    giSpec,
    recommendedLights,
    parts,
    update,
    jolt,
    ringBell: bell.ring,
    setDaylight,
    setDoorOpen,
    setFrontGlassOpacity,
    dispose,
  };
}
