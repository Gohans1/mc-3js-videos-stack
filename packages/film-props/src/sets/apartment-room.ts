import * as THREE from "three";
import { bakePaperBurst, type BakedPaperBurst, type PaperFlutterSample } from "film-physics/analytical";
import { createCanvasTexture } from "film-stage/canvas";
import { box, wall } from "film-stage/set-kit";

import { createCurtains, type CurtainsHandle } from "../cloth";
import { createDocumentSheet } from "../documents";
import {
  createCeilingLightFixture,
  createCoffeeTable,
  createFloorCushion,
  createHingedDoor,
  createKotatsu,
  createPictureFrame,
  createPottedPlant,
  createSlidingDoor,
  createStudyDesk,
  createWallClock,
  createWasteBin,
  mountOnWall,
  type StudyDeskHandle,
} from "../home";
import {
  pbrConcrete,
  pbrFabric,
  pbrMetal,
  pbrPlaster,
  pbrWood,
} from "../materials";
import { createBookcase } from "../office";
import {
  type AssetRecommendation,
  createRng,
  disposeObject3D,
  markOwnedTexture,
  mountOrFallback,
  shadowed,
} from "../shared";
import type { SetAnchor, SetGiSpec, SetHandle, SetLightHint } from "./types";

export const APARTMENT_ROOM_ASSETS: readonly AssetRecommendation[] = [
  { slot: "tatami", id: "ambientcg:Tatami001", license: "CC0 1.0" },
  { slot: "woodFloor", id: "polyhaven:wood_floor_worn", license: "CC0 1.0" },
  { slot: "walls", id: "polyhaven:beige_wall_001", license: "CC0 1.0" },
  { slot: "wood", id: "polyhaven:oak_veneer_01", license: "CC0 1.0" },
  { slot: "chair", id: "polyhaven:painted_wooden_chair_01", license: "CC0 1.0" },
  { slot: "books", id: "polyhaven:book_encyclopedia_set_01", license: "CC0 1.0" },
  { slot: "plant", id: "polyhaven:potted_plant_01", license: "CC0 1.0" },
];

export type ApartmentRoomAnchor =
  | "doorway"
  | "center"
  | "tableSeat"
  | "windowSide";

export type ApartmentRoomPart =
  | "floor"
  | "ceiling"
  | "walls"
  | "doorPivot"
  | "door"
  | "hallStub"
  | "windowCurtains"
  | "ceilingLight"
  | "table"
  | "seat"
  | "bookcase"
  | "studyDesk"
  | "wallClock"
  | "pictureFrame"
  | "wasteBin"
  | "closet"
  | "plant";

export interface PaperBurstConfig {
  count?: number;
  seed?: number;
  start?: number;
  origin?: THREE.Vector3;
  direction?: readonly [number, number];
  distanceRange?: readonly [number, number];
  floorY?: number;
}

export interface ApartmentRoomSetOptions {
  style?: "tatami" | "modern";
  width?: number;
  depth?: number;
  height?: number;
  seed?: number;
  doorStyle?: "closed" | "sliding";
  closet?: boolean;
  hallStub?: boolean;
  studyDesk?: boolean;
  clockTime?: { hour: number; minute: number; second?: number };
  paperBurst?: boolean | PaperBurstConfig;
  surfaces?: {
    floor?: THREE.Material;
    walls?: THREE.Material;
    ceiling?: THREE.Material;
  };
  models?: {
    chair?: THREE.Object3D | null;
    books?: THREE.Object3D | null;
    plant?: THREE.Object3D | null;
  };
  textures?: {
    pictureMap?: THREE.Texture;
  };
  toggles?: {
    curtains?: boolean;
    clock?: boolean;
    wasteBin?: boolean;
    bookcase?: boolean;
    cushions?: boolean;
  };
  palette?: {
    floor?: THREE.ColorRepresentation;
    wall?: THREE.ColorRepresentation;
    wood?: THREE.ColorRepresentation;
    accent?: THREE.ColorRepresentation;
  };
}

export interface ApartmentRoomSetHandle extends SetHandle<ApartmentRoomAnchor, ApartmentRoomPart> {
  papers: THREE.Mesh[];
}

function buildChairFallback(woodColor: THREE.ColorRepresentation): { group: THREE.Group; seatY: number } {
  const g = new THREE.Group();
  g.name = "ApartmentChair";
  const wood = pbrWood({ color: woodColor, roughness: 0.48, resolution: 128 });
  const pad = pbrFabric({ color: "#4e5660", roughness: 0.86, resolution: 128 });
  const seatY = 0.45;
  box(0.42, 0.032, 0.42, wood, [-0.21, seatY - 0.032, -0.21], g);
  box(0.38, 0.024, 0.38, pad, [-0.19, seatY, -0.19], g);
  for (const lx of [-0.18, 0.18]) {
    for (const lz of [-0.18, 0.18]) {
      box(0.032, seatY - 0.03, 0.032, wood, [lx - 0.016, 0, lz - 0.016], g);
    }
  }
  for (const bx of [-0.18, 0.18]) {
    box(0.032, 0.46, 0.032, wood, [bx - 0.016, seatY, -0.2], g);
  }
  box(0.4, 0.18, 0.025, wood, [-0.2, seatY + 0.24, -0.19], g);
  return { group: shadowed(g), seatY: seatY + 0.024 };
}

function createArtTexture(seed: number): THREE.Texture {
  const tex = createCanvasTexture(
    0.48,
    0.34,
    (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#7c94aa");
      grad.addColorStop(0.55, "#b8b0a0");
      grad.addColorStop(1, "#4e6258");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = "#3c4a58";
      ctx.beginPath();
      ctx.moveTo(0, h * 0.72);
      ctx.lineTo(w * 0.35, h * (0.34 + (seed % 3) * 0.04));
      ctx.lineTo(w * 0.7, h * 0.64);
      ctx.lineTo(w, h * 0.44);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#d4c8a6";
      ctx.beginPath();
      ctx.arc(w * 0.76, h * 0.26, h * 0.08, 0, Math.PI * 2);
      ctx.fill();
    },
    { pxPerM: 600, maxPx: 512 },
  );
  return markOwnedTexture(tex);
}

function createTatamiSurface(color: THREE.ColorRepresentation): THREE.MeshStandardMaterial {
  const base = new THREE.Color(color).getStyle();
  const tex = createCanvasTexture(
    1,
    1,
    (ctx, w, h) => {
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 3) {
        ctx.fillStyle = y % 6 === 0 ? "rgba(40,42,28,0.08)" : "rgba(216,210,180,0.06)";
        ctx.fillRect(0, y, w, 1);
      }
      ctx.fillStyle = "#364636";
      ctx.fillRect(0, 0, w, Math.max(4, h * 0.025));
      ctx.fillRect(0, h - Math.max(4, h * 0.025), w, Math.max(4, h * 0.025));
    },
    { pxPerM: 320, maxPx: 512, repeat: [3, 3] },
  );
  markOwnedTexture(tex);
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88 });
}

export function createApartmentRoomSet(
  opts: ApartmentRoomSetOptions = {},
): ApartmentRoomSetHandle {
  const style = opts.style ?? "modern";
  const width = Math.max(2.6, opts.width ?? 3.6);
  const depth = Math.max(2.6, opts.depth ?? 3.2);
  const height = Math.max(2.1, opts.height ?? 2.45);
  const seed = opts.seed ?? 1;
  const wallT = 0.1;
  const hw = width * 0.5;
  const hd = depth * 0.5;

  const group = new THREE.Group();
  group.name = "ApartmentRoomSetHandle";
  const disposers: (() => void)[] = [];

  const skipMaterials: THREE.Material[] = Object.values(opts.surfaces ?? {}).filter(
    (m): m is THREE.Material => Boolean(m),
  );
  const floorMat =
    opts.surfaces?.floor ??
    (style === "tatami"
      ? createTatamiSurface(opts.palette?.floor ?? "#9a9266")
      : pbrWood({
          color: opts.palette?.floor ?? "#78583e",
          roughness: 0.52,
          repeat: [3, 3],
          resolution: 128,
          seed: 1,
        }));
  const wallMat =
    opts.surfaces?.walls ??
    pbrPlaster({
      color: opts.palette?.wall ?? "#c8c2b6",
      roughness: 0.84,
      repeat: [4, 2],
      resolution: 128,
      seed: 2,
    });
  const ceilingMat =
    opts.surfaces?.ceiling ??
    (style === "tatami"
      ? pbrWood({
          color: opts.palette?.wood ?? "#6d4e36",
          roughness: 0.62,
          repeat: [3, 3],
          resolution: 128,
          seed: 3,
        })
      : pbrPlaster({
          color: "#d0ccc2",
          roughness: 0.86,
          repeat: [3, 3],
          resolution: 128,
          seed: 3,
        }));
  const woodMat = pbrWood({ color: opts.palette?.wood ?? "#5a3e28", roughness: 0.52, resolution: 128 });
  const subfloorMat = pbrConcrete({ color: "#72706c", roughness: 0.9, repeat: [3, 3], resolution: 128 });

  const floorTopY = 0.006;
  const floorGroup = new THREE.Group();
  floorGroup.name = "ApartmentFloor";
  box(width + wallT * 2, 0.12, depth + wallT * 2, subfloorMat, [-hw - wallT, -0.12, -hd - wallT], floorGroup);
  box(width, floorTopY, depth, floorMat, [-hw, 0, -hd], floorGroup);

  const ceilingGroup = new THREE.Group();
  ceilingGroup.name = "ApartmentCeiling";
  box(width + wallT * 2, 0.1, depth + wallT * 2, ceilingMat, [-hw - wallT, height, -hd - wallT], ceilingGroup);
  if (style === "tatami") {
    for (let bx = -hw + 0.45; bx < hw - 0.1; bx += 0.45) {
      box(0.03, 0.022, depth, woodMat, [bx, height - 0.022, -hd], ceilingGroup);
    }
    box(width, 0.045, 0.028, woodMat, [-hw, height - 0.045, -hd], ceilingGroup);
    box(width, 0.045, 0.028, woodMat, [-hw, height - 0.045, hd - 0.028], ceilingGroup);
    box(0.028, 0.045, depth, woodMat, [-hw, height - 0.045, -hd], ceilingGroup);
    box(0.028, 0.045, depth, woodMat, [hw - 0.028, height - 0.045, -hd], ceilingGroup);
  }

  const doorW = Math.min(0.92, width * 0.35);
  const doorH = Math.min(2.05, height - 0.25);
  const doorCenterX = Math.max(-hw + doorW * 0.65, -hw + 0.85);
  const doorU0 = doorCenterX + hw - doorW * 0.5;
  const doorU1 = doorU0 + doorW;

  const winW = Math.min(1.4, depth * 0.52);
  const winV0 = 0.88;
  const winV1 = Math.min(height - 0.32, 2.02);
  const winU0 = (depth - winW) * 0.5;
  const winU1 = winU0 + winW;

  const closetEnabled = opts.closet ?? true;
  const closetW = Math.min(1.5, width * 0.48);
  const closetH = Math.min(2.0, height - 0.28);
  const closetCenterX = Math.min(hw - closetW * 0.5 - 0.2, 0.35);
  const closetU0 = closetCenterX + hw - closetW * 0.5;
  const closetU1 = closetU0 + closetW;

  const wallsGroup = new THREE.Group();
  wallsGroup.name = "ApartmentWalls";

  const northWall = wall(width, height, wallT, wallMat, [
    { u0: doorU0, u1: doorU1, v0: 0, v1: doorH },
  ]);
  northWall.position.set(-hw, 0, -hd - wallT);

  const southWall = wall(
    width,
    height,
    wallT,
    wallMat,
    closetEnabled ? [{ u0: closetU0, u1: closetU1, v0: 0, v1: closetH }] : [],
  );
  southWall.position.set(-hw, 0, hd);

  const eastWall = wall(depth, height, wallT, wallMat, [
    { u0: winU0, u1: winU1, v0: winV0, v1: winV1 },
  ]);
  eastWall.rotation.y = Math.PI * 0.5;
  eastWall.position.set(hw, 0, hd);

  const westWall = wall(depth, height, wallT, wallMat);
  westWall.rotation.y = -Math.PI * 0.5;
  westWall.position.set(-hw, 0, -hd);

  wallsGroup.add(northWall, southWall, eastWall, westWall);
  if (closetEnabled) {
    if (closetU0 > 0.01) {
      box(closetU0, 0.06, 0.014, woodMat, [-hw, 0, hd - 0.014], wallsGroup);
    }
    if (width - closetU1 > 0.01) {
      box(width - closetU1, 0.06, 0.014, woodMat, [-hw + closetU1, 0, hd - 0.014], wallsGroup);
    }
  } else {
    box(width, 0.06, 0.014, woodMat, [-hw, 0, hd - 0.014], wallsGroup);
  }
  box(0.014, 0.06, depth, woodMat, [-hw, 0, -hd], wallsGroup);

  if (style === "tatami") {
    const nageshiY = Math.min(height - 0.14, Math.max(doorH, winV1, closetH) + 0.02);
    const nageshiH = 0.07;
    const nageshiD = 0.022;
    box(width, nageshiH, nageshiD, woodMat, [-hw, nageshiY, -hd], wallsGroup);
    box(width, nageshiH, nageshiD, woodMat, [-hw, nageshiY, hd - nageshiD], wallsGroup);
    box(nageshiD, nageshiH, depth, woodMat, [-hw, nageshiY, -hd], wallsGroup);
    box(nageshiD, nageshiH, depth, woodMat, [hw - nageshiD, nageshiY, -hd], wallsGroup);
  }

  const aluMat = pbrMetal({ color: "#a4aab0", roughness: 0.32, metalness: 0.85, resolution: 128 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    name: "ApartmentWindowGlass",
    color: "#c8d4dc",
    emissive: "#d0dce4",
    emissiveIntensity: 0.18,
    roughness: 0.08,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const winH = winV1 - winV0;
  box(0.05, winH, 0.04, aluMat, [hw + 0.01, winV0, -winW * 0.5], wallsGroup);
  box(0.05, winH, 0.04, aluMat, [hw + 0.01, winV0, winW * 0.5 - 0.04], wallsGroup);
  box(0.05, 0.04, winW, aluMat, [hw + 0.01, winV0, -winW * 0.5], wallsGroup);
  box(0.05, 0.04, winW, aluMat, [hw + 0.01, winV1 - 0.04, -winW * 0.5], wallsGroup);
  box(0.04, winH, 0.035, aluMat, [hw + 0.015, winV0, -0.0175], wallsGroup);
  const winPane = new THREE.Mesh(new THREE.PlaneGeometry(winW - 0.06, winH - 0.06), glassMat);
  winPane.rotation.y = -Math.PI * 0.5;
  winPane.position.set(hw + 0.035, winV0 + winH * 0.5, 0);
  wallsGroup.add(winPane);

  let doorPivot: THREE.Group;
  let doorObj: THREE.Group;
  if (opts.doorStyle === "sliding") {
    const sliding = createSlidingDoor({
      width: doorW,
      height: doorH,
      style: style === "tatami" ? "fusuma" : "wood",
      panels: 2,
      open: 0,
      seed,
    });
    disposers.push(sliding.dispose);
    doorPivot = new THREE.Group();
    doorPivot.name = "DoorPivot";
    doorPivot.position.set(doorCenterX, 0, -hd);
    doorPivot.add(sliding.group);
    doorObj = sliding.group;
  } else {
    const hinged = createHingedDoor({
      width: doorW,
      height: doorH,
      leafColor: opts.palette?.wood ?? "#5a402c",
      mode: "fall",
    });
    hinged.frame.position.set(doorCenterX, 0, -hd);
    wallsGroup.add(hinged.frame);
    doorPivot = hinged.leafPivot;
    doorPivot.position.set(doorCenterX, 0, -hd);
    doorObj = hinged.leafPivot;
  }

  const hallStubGroup = new THREE.Group();
  hallStubGroup.name = "HallStub";
  if (opts.hallStub ?? true) {
    const hallW = Math.min(width + 0.4, doorW + 1.4);
    const hallD = 1.25;
    const hallX0 = Math.max(-hw, doorCenterX - hallW * 0.5);
    const zBack = -hd - wallT - hallD;
    box(hallW, 0.06, hallD, subfloorMat, [hallX0, -0.06, zBack], hallStubGroup);
    box(hallW, height, 0.08, wallMat, [hallX0, 0, zBack - 0.08], hallStubGroup);
    box(0.08, height, hallD + 0.08, wallMat, [hallX0 - 0.08, 0, zBack - 0.08], hallStubGroup);
    box(0.08, height, hallD + 0.08, wallMat, [hallX0 + hallW, 0, zBack - 0.08], hallStubGroup);
    box(hallW + 0.16, 0.08, hallD + 0.08, ceilingMat, [hallX0 - 0.08, height, zBack - 0.08], hallStubGroup);
  }

  const closetGroup = new THREE.Group();
  closetGroup.name = "Closet";
  if (closetEnabled) {
    const closetD = 0.65;
    box(closetW, 0.02, closetD, woodMat, [closetCenterX - closetW * 0.5, 0, hd], closetGroup);
    box(closetW, closetH, 0.06, wallMat, [closetCenterX - closetW * 0.5, 0, hd + closetD], closetGroup);
    box(0.05, closetH, closetD, wallMat, [closetCenterX - closetW * 0.5 - 0.05, 0, hd], closetGroup);
    box(0.05, closetH, closetD, wallMat, [closetCenterX + closetW * 0.5, 0, hd], closetGroup);
    box(closetW + 0.1, 0.06, closetD + 0.06, wallMat, [closetCenterX - closetW * 0.5 - 0.05, closetH, hd], closetGroup);

    const closetDoor = createSlidingDoor({
      width: closetW,
      height: closetH,
      style: style === "tatami" ? "fusuma" : "wood",
      panels: 2,
      open: 0.1,
      seed: seed + 5,
    });
    disposers.push(closetDoor.dispose);
    closetDoor.group.position.set(closetCenterX, 0, hd + 0.04);
    closetGroup.add(closetDoor.group);
  }

  let curtainsHandle: CurtainsHandle | null = null;
  const curtainsRoot = new THREE.Group();
  curtainsRoot.name = "WindowCurtains";
  if (opts.toggles?.curtains ?? true) {
    curtainsHandle = createCurtains(winW + 0.16, winH + 0.35, {
      color: opts.palette?.accent ?? "#5e6e64",
      pleats: 7,
    });
    curtainsHandle.group.rotation.y = -Math.PI * 0.5;
    curtainsHandle.group.position.set(hw - 0.06, winV0 - 0.2, 0);
    curtainsHandle.draw(0, 0.65);
    curtainsRoot.add(curtainsHandle.group);
  }

  const ceilingLight = createCeilingLightFixture({
    radius: 0.28,
    pullCord: true,
    on: true,
  });
  disposers.push(ceilingLight.dispose);
  ceilingLight.group.position.set(0, height, 0);

  const studyDeskEnabled = opts.studyDesk ?? false;
  const tableOffsetZ =
    style === "tatami" && studyDeskEnabled ? Math.max(0, -hd + 0.62 + 0.9) : 0;

  let tableObj: THREE.Group;
  let tableTopY = 0.42;
  if (style === "tatami") {
    const kotatsu = createKotatsu({
      width: 0.8,
      height: 0.42,
      quiltColor: opts.palette?.accent ?? "#6e2420",
    });
    disposers.push(kotatsu.dispose);
    kotatsu.group.position.z = tableOffsetZ;
    tableObj = kotatsu.group;
    tableTopY = 0.42;
  } else {
    const coffee = createCoffeeTable({
      width: 1.15,
      depth: 0.6,
      height: 0.42,
      woodColor: opts.palette?.wood ?? "#6d4c34",
      seed,
    });
    disposers.push(coffee.dispose);
    tableObj = coffee.group;
    tableTopY = 0.42;
  }

  let seatObj: THREE.Group;
  let seatY = 0.09;
  const seatZ = 0.72 + tableOffsetZ * 0.5;
  if (style === "tatami" || (opts.toggles?.cushions ?? false)) {
    const cushion = createFloorCushion({
      width: 0.58,
      depth: 0.58,
      color: opts.palette?.accent ?? "#6e323c",
      seed,
    });
    disposers.push(cushion.dispose);
    seatObj = cushion.group;
    seatObj.position.set(0, 0, seatZ);
    seatObj.rotation.y = Math.PI;
    seatY = cushion.seatY;
  } else {
    seatY = opts.models?.chair ? 0.46 : 0.474;
    seatObj = mountOrFallback(
      opts.models?.chair,
      { height: 0.92, position: [0, 0, seatZ + 0.02], yaw: Math.PI, name: "ApartmentSeat" },
      () => buildChairFallback(opts.palette?.wood ?? "#664832").group,
    );
  }

  const bookcaseGroup = new THREE.Group();
  bookcaseGroup.name = "ApartmentBookcase";
  if (opts.toggles?.bookcase ?? true) {
    const bc = createBookcase({
      width: 0.88,
      height: Math.min(1.85, height - 0.35),
      depth: 0.34,
      shelves: 5,
      filled: !opts.models?.books,
      woodColor: opts.palette?.wood ?? "#543824",
      seed,
    });
    bc.rotation.y = Math.PI * 0.5;
    bc.position.set(-hw + 0.18, 0, -hd + 0.68);
    bookcaseGroup.add(bc);

    if (opts.models?.books) {
      const mountedBooks = mountOrFallback(
        opts.models.books,
        { height: 0.24, position: [-hw + 0.18, 1.12, -hd + 0.68], yaw: Math.PI * 0.5 },
        () => new THREE.Group(),
      );
      bookcaseGroup.add(mountedBooks);
    }
  }

  const studyDeskGroup = new THREE.Group();
  studyDeskGroup.name = "ApartmentStudyDesk";
  let studyDeskHandle: StudyDeskHandle | null = null;
  if (opts.studyDesk ?? false) {
    studyDeskHandle = createStudyDesk({
      width: Math.min(1.12, Math.max(0.85, hw - 0.2)),
      depth: 0.56,
      woodColor: opts.palette?.wood ?? "#866242",
      seed,
    });
    disposers.push(studyDeskHandle.dispose);
    studyDeskHandle.group.position.set(hw - 0.66, 0, -hd + 0.31);
    studyDeskGroup.add(studyDeskHandle.group);
  }

  const initialHour = opts.clockTime?.hour ?? 10;
  const initialMin = opts.clockTime?.minute ?? 10;
  const initialSec = opts.clockTime?.second ?? 0;
  const clockHandle = createWallClock({
    radius: 0.18,
    hour: initialHour,
    minute: initialMin,
    second: initialSec,
    frameColor: opts.palette?.wood ?? "#4e3422",
  });
  if (opts.toggles?.clock ?? true) {
    mountOnWall(
      clockHandle.group,
      [Math.min(hw - 0.35, doorCenterX + doorW * 0.5 + 0.55), Math.min(height - 0.45, 1.88), -hd],
      [0, 0, 1],
      0.005,
    );
  } else {
    clockHandle.group.visible = false;
  }

  const artTex = opts.textures?.pictureMap ?? createArtTexture(seed);
  const frameObj = createPictureFrame(artTex, 0.48, 0.34, {
    frameColor: opts.palette?.wood ?? "#4a3220",
    glass: false,
  });
  mountOnWall(frameObj, [-hw, 1.5, 0.55], [1, 0, 0], 0.005);

  const wasteBin = createWasteBin({
    paperCount: 5,
    seed: seed + 7,
  });
  disposers.push(wasteBin.dispose);
  if (opts.toggles?.wasteBin ?? true) {
    wasteBin.group.position.set(-hw + 0.28, 0, hd - 0.28);
  } else {
    wasteBin.group.visible = false;
  }

  const plantObj = mountOrFallback(
    opts.models?.plant,
    { height: 0.55, position: [hw - 0.28, 0, hd - 0.28], name: "ApartmentPlant" },
    () => createPottedPlant({ height: 0.55, style: "compact", seed }),
  );

  const burstPapers: THREE.Mesh[] = [];
  const baseRots: THREE.Euler[] = [];
  let paperBurstBake: BakedPaperBurst | null = null;
  let burstSamples: PaperFlutterSample[] = [];
  if (opts.paperBurst) {
    const cfg = typeof opts.paperBurst === "boolean" ? {} : opts.paperBurst;
    const count = Math.max(1, cfg.count ?? 6);
    const burstSeed = cfg.seed ?? seed + 19;
    const pRng = createRng(burstSeed);
    const origin = cfg.origin ?? new THREE.Vector3(0.05, tableTopY + 0.006, 0.04);

    for (let i = 0; i < count; i++) {
      const sheet = createDocumentSheet({
        header: i % 2 === 0 ? "NOTICE" : "STATEMENT",
        title: i % 2 === 0 ? "RECORD SUMMARY" : "MONTHLY LEDGER",
        curl: 0.005,
        seed: burstSeed + i,
      });
      const mat = sheet.material as THREE.MeshStandardMaterial;
      if (mat.map) markOwnedTexture(mat.map);

      const ox = origin.x + (pRng() - 0.5) * 0.14;
      const oy = origin.y + i * 0.002;
      const oz = origin.z + (pRng() - 0.5) * 0.12;
      const baseRot = new THREE.Euler(-Math.PI * 0.5, 0, (pRng() - 0.5) * 0.8);
      sheet.position.set(ox, oy, oz);
      sheet.rotation.copy(baseRot);
      group.add(sheet);
      burstPapers.push(sheet);
      baseRots.push(baseRot);
    }

    paperBurstBake = bakePaperBurst({
      count,
      seed: burstSeed,
      start: cfg.start ?? 0,
      origin: [origin.x, origin.y, origin.z],
      direction: cfg.direction ?? [0.35, 1],
      distanceRange: cfg.distanceRange ?? [0.45, 0.9],
      floorY: cfg.floorY ?? floorTopY,
      items: burstPapers.map((s) => ({
        origin: [s.position.x, s.position.y, s.position.z] as const,
      })),
    });
    burstSamples = [];
  }

  group.add(
    floorGroup,
    ceilingGroup,
    wallsGroup,
    hallStubGroup,
    doorPivot,
    closetGroup,
    curtainsRoot,
    ceilingLight.group,
    tableObj,
    seatObj,
    bookcaseGroup,
    clockHandle.group,
    frameObj,
    wasteBin.group,
    plantObj,
  );
  if (studyDeskHandle) group.add(studyDeskGroup);
  shadowed(group);

  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group);
  bounds.min.y = Math.max(bounds.min.y, 0);
  const giSpec: SetGiSpec = {
    bounds: new THREE.Box3(new THREE.Vector3(-hw, 0, -hd), new THREE.Vector3(hw, height, hd)),
    floorY: 0,
    ceilingY: height,
    ceilingColor: style === "tatami" ? "#6d4e36" : "#d0ccc2",
    floorColor: style === "tatami" ? "#9a9266" : "#78583e",
    probePos: new THREE.Vector3(0, Math.min(height - 0.4, 1.35), 0),
    spacing: 1.2,
  };

  const recommendedLights: SetLightHint[] = [
    {
      name: "CeilingLampPractical",
      kind: "point",
      pos: new THREE.Vector3(0, height - 0.16, 0),
      color: "#ffd9a4",
      intensity: 1.6,
      nightIntensity: 4.2,
    },
    {
      name: "WindowDaylightBounce",
      kind: "area",
      pos: new THREE.Vector3(hw - 0.08, (winV0 + winV1) * 0.5, 0),
      target: new THREE.Vector3(-0.3, 0.7, 0),
      color: "#d8e6f8",
      intensity: 4.0,
      nightIntensity: 0.45,
      size: [winW, winH],
    },
  ];
  if (studyDeskHandle) {
    recommendedLights.push({
      name: "StudyDeskLamp",
      kind: "spot",
      pos: new THREE.Vector3(hw - 0.66, 1.0, -hd + 0.34),
      target: new THREE.Vector3(hw - 0.66, 0.72, -hd + 0.34),
      color: "#ffe4b8",
      intensity: 0.6,
      nightIntensity: 2.2,
      angle: 0.75,
    });
  }

  const anchors: Record<ApartmentRoomAnchor, SetAnchor> = {
    doorway: { pos: new THREE.Vector3(doorCenterX, 0, -hd + 0.45), yaw: 0 },
    center: { pos: new THREE.Vector3(0, 0, 0), yaw: 0 },
    tableSeat: { pos: new THREE.Vector3(0, 0, seatZ), yaw: Math.PI, seatY },
    windowSide: { pos: new THREE.Vector3(hw - 0.55, 0, 0), yaw: -Math.PI * 0.5 },
  };

  const update = (t: number): void => {
    const safeT = Number.isFinite(t) ? t : 0;
    clockHandle.setTime(initialHour, initialMin, initialSec + safeT);
    curtainsHandle?.draw(safeT, 0.65);
    if (paperBurstBake) {
      burstSamples = paperBurstBake.sampleAll(safeT, burstSamples);
      for (let i = 0; i < burstPapers.length; i++) {
        const sample = burstSamples[i]!;
        const mesh = burstPapers[i]!;
        const base = baseRots[i]!;
        mesh.position.set(sample.position[0], sample.position[1], sample.position[2]);
        mesh.rotation.set(
          base.x + sample.rotationOffset[0],
          base.y + sample.rotationOffset[1],
          base.z + sample.rotationOffset[2],
        );
      }
    }
  };

  const setDaylight = (day01: number): void => {
    const d = THREE.MathUtils.clamp(Number.isFinite(day01) ? day01 : 0.5, 0, 1);
    const lampLevel = THREE.MathUtils.lerp(1.1, 0.15, d);
    ceilingLight.setOn(lampLevel > 0.05, lampLevel);
    studyDeskHandle?.setLampOn(d < 0.75, THREE.MathUtils.lerp(1.3, 0.25, d));
    glassMat.emissiveIntensity = THREE.MathUtils.lerp(0.05, 0.55, d);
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
    parts: {
      floor: floorGroup,
      ceiling: ceilingGroup,
      walls: wallsGroup,
      doorPivot,
      door: doorObj,
      hallStub: hallStubGroup,
      windowCurtains: curtainsRoot,
      ceilingLight: ceilingLight.group,
      table: tableObj,
      seat: seatObj,
      bookcase: bookcaseGroup,
      studyDesk: studyDeskGroup,
      wallClock: clockHandle.group,
      pictureFrame: frameObj,
      wasteBin: wasteBin.group,
      closet: closetGroup,
      plant: plantObj,
    },
    papers: burstPapers,
    update,
    setDaylight,
    dispose,
  };
}
