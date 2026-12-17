import * as THREE from "three";
import { createCanvasTexture, createPaperSheet, type CanvasDraw } from "film-stage/canvas";
import { box, wall, type WallHole } from "film-stage/set-kit";

import { createCurtains, type CurtainsHandle } from "../cloth";
import { createCrtTv } from "../electronics";
import { createCupNoodle } from "../food";
import {
  createDoNotDisturbSign,
  createFireExtinguisher,
  createFuton,
  createSlidingDoor,
  createWallCalendar,
  type SlidingDoorHandle,
} from "../home";
import {
  pbrConcrete,
  pbrLeather,
  pbrMetal,
  pbrPaper,
  pbrPlaster,
  pbrRubber,
  pbrWood,
} from "../materials";
import {
  type AssetRecommendation,
  createRng,
  disposeObject3D,
  markOwnedTexture,
  mountOrFallback,
  shadowed,
} from "../shared";
import type { SetAnchor, SetGiSpec, SetHandle, SetLightHint } from "./types";

export const TENEMENT_CORRIDOR_ASSETS: readonly AssetRecommendation[] = [
  { slot: "tatami", id: "ambientcg:Tatami001", license: "CC0 1.0" },
  { slot: "roomWall", id: "ambientcg:Wallpaper002A", license: "CC0 1.0" },
  { slot: "corridorWall", id: "polyhaven:painted_plaster_wall", license: "CC0 1.0" },
  { slot: "corridorFloor", id: "polyhaven:wood_floor_worn", license: "CC0 1.0" },
  { slot: "lowTable", id: "polyhaven:small_wooden_table_01", license: "CC0 1.0" },
  { slot: "crtTv", id: "polyhaven:television_02", license: "CC0 1.0" },
  { slot: "fireExtinguisher", id: "polyhaven:korean_fire_extinguisher_01", license: "CC0 1.0" },
  { slot: "shoes", id: "sketchfab:689c29ec3a8a4f44b32f616bcb97cfaa", license: "CC BY 4.0", note: "Sneakers pair" },
  { slot: "shoesSlippers", id: "sketchfab:ac25fc96e7ff4c138d8503b1072b7ea3", license: "CC BY 4.0", note: "House slippers pair" },
  { slot: "shoesLeather", id: "sketchfab:8a4123227346490daaa87444665a58d8", license: "CC BY 4.0", note: "Leather shoe pair" },
];

export type TenementCorridorAnchor =
  | "corridorStart"
  | "corridorMid"
  | "corridorEnd"
  | `room${number}`;

export type TenementCorridorPart =
  | "corridorFloor"
  | "ceiling"
  | "walls"
  | "windows"
  | "doors"
  | "curtains"
  | "furniture"
  | "extinguisher"
  | "corridorProps"
  | "lights";

export interface TenementCorridorSetOptions {
  roomsPerSide?: number;
  style?: "tatami" | "wood";
  doorwayStyle?: "curtain" | "sliding" | "mixed";
  endWindowFrosted?: boolean;
  seed?: number;
  roomWidth?: number;
  roomDepth?: number;
  hallHalfWidth?: number;
  ceilingHeight?: number;
  doorOpenStates?: readonly number[] | Record<number, number>;
  dndRooms?: readonly number[];
  tvRooms?: readonly number[];
  foldedRooms?: readonly number[];
  labels?: {
    dndText?: string;
    roomPrefix?: string;
    startRoomNumber?: number;
    calendarTitle?: string;
  };
  surfaces?: {
    corridorFloor?: THREE.Material;
    roomFloor?: THREE.Material;
    corridorWall?: THREE.Material;
    roomWall?: THREE.Material;
    ceiling?: THREE.Material;
  };
  models?: {
    crtTv?: THREE.Object3D | null;
    fireExtinguisher?: THREE.Object3D | null;
    shoes?: THREE.Object3D | readonly THREE.Object3D[] | null;
  };
  textures?: {
    screenMap?: THREE.Texture;
  };
  screenDraw?: CanvasDraw;
  toggles?: {
    curtains?: boolean;
    shoes?: boolean;
    extinguisher?: boolean;
    ceilingLights?: boolean;
  };
  palette?: {
    wood?: THREE.ColorRepresentation;
    wall?: THREE.ColorRepresentation;
    tatami?: THREE.ColorRepresentation;
    trim?: THREE.ColorRepresentation;
    door?: THREE.ColorRepresentation;
  };
  dressRoom?: (roomIndex: number, roomGroup: THREE.Group, roomBounds: THREE.Box3) => void;
}

export interface TenementRoomEntry {
  index: number;
  roomNumber: number;
  anchor: SetAnchor;
  bounds: THREE.Box3;
  group: THREE.Group;
  door: SlidingDoorHandle | null;
}

export interface TenementCorridorSetHandle
  extends SetHandle<TenementCorridorAnchor, TenementCorridorPart> {
  roomCenters: THREE.Vector3[];
  room: (index: number) => TenementRoomEntry;
}

function buildShoePairFallback(seed: number): THREE.Group {
  const g = new THREE.Group();
  g.name = "ShoePair";
  const rng = createRng(seed);
  const colors = ["#383e48", "#5a4232", "#4e564a", "#6e685e"];
  const upperMat = pbrLeather({
    color: colors[Math.floor(rng() * colors.length)]!,
    roughness: 0.62,
    resolution: 64,
  });
  const soleMat = pbrRubber({ color: "#c4bfb4", roughness: 0.82, resolution: 64 });

  for (const sx of [-0.055, 0.055]) {
    const shoe = new THREE.Group();
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.018, 0.24), soleMat);
    sole.position.y = 0.009;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.13, 4, 10).rotateX(Math.PI * 0.5), upperMat);
    body.scale.set(1.05, 0.72, 1);
    body.position.set(0, 0.036, 0);
    shoe.add(sole, body);
    shoe.position.set(sx, 0, (rng() - 0.5) * 0.02);
    shoe.rotation.y = (rng() - 0.5) * 0.14;
    g.add(shoe);
  }
  return shadowed(g);
}

function buildLowTableFallback(woodMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.name = "LowTable";
  box(0.68, 0.026, 0.42, woodMat, [-0.34, 0.33, -0.21], g);
  for (const lx of [-0.29, 0.29]) {
    for (const lz of [-0.16, 0.16]) {
      box(0.034, 0.33, 0.034, woodMat, [lx - 0.017, 0, lz - 0.017], g);
    }
  }
  return shadowed(g);
}

function createNumberPlate(label: string): THREE.Mesh {
  const mesh = createPaperSheet(
    0.12,
    0.075,
    (ctx, w, h) => {
      ctx.fillStyle = "#cfc8b8";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#3a3632";
      ctx.lineWidth = Math.max(2, h * 0.04);
      ctx.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12);
      ctx.fillStyle = "#2b2d30";
      ctx.font = `bold ${Math.round(h * 0.48)}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, w * 0.5, h * 0.52, w * 0.84);
    },
    { roughness: 0.78, pxPerM: 900, maxPx: 256 },
  );
  const mat = mesh.material as THREE.MeshStandardMaterial;
  if (mat.map) markOwnedTexture(mat.map);
  return mesh;
}

function createTatamiMaterial(color: THREE.ColorRepresentation): THREE.MeshStandardMaterial {
  const base = new THREE.Color(color).getStyle();
  const tex = createCanvasTexture(
    0.9,
    0.9,
    (ctx, w, h) => {
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 3) {
        ctx.fillStyle = y % 6 === 0 ? "rgba(40,42,28,0.08)" : "rgba(216,210,180,0.06)";
        ctx.fillRect(0, y, w, 1);
      }
      ctx.fillStyle = "#344434";
      ctx.fillRect(0, 0, w, Math.max(4, h * 0.03));
      ctx.fillRect(0, h - Math.max(4, h * 0.03), w, Math.max(4, h * 0.03));
    },
    { pxPerM: 320, maxPx: 512, repeat: [2, 2] },
  );
  markOwnedTexture(tex);
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88 });
}

export function createTenementCorridorSet(
  opts: TenementCorridorSetOptions = {},
): TenementCorridorSetHandle {
  const roomsPerSide = Math.max(1, Math.min(10, Math.round(opts.roomsPerSide ?? 5)));
  const style = opts.style ?? "tatami";
  const doorwayStyle = opts.doorwayStyle ?? "mixed";
  const endWindowFrosted = opts.endWindowFrosted ?? false;
  const seed = opts.seed ?? 1;
  const rng = createRng(seed);
  const roomW = Math.max(1.8, opts.roomWidth ?? 1.85);
  const roomD = Math.max(2.2, opts.roomDepth ?? 2.2);
  const hallHalf = Math.max(0.5, opts.hallHalfWidth ?? 0.65);
  const ceilingH = Math.max(2.1, opts.ceilingHeight ?? 2.35);
  const wallT = 0.09;
  const doorW = Math.min(roomW - 0.35, 1.38);
  const doorH = Math.min(ceilingH - 0.25, 1.98);
  const hallStart = 0.45;
  const hallLength = hallStart + roomsPerSide * roomW + 0.35;
  const totalHalfX = hallHalf + wallT + roomD + wallT;

  const group = new THREE.Group();
  group.name = "TenementCorridorSetHandle";

  const disposers: (() => void)[] = [];
  const curtainsList: { handle: CurtainsHandle; open: number }[] = [];

  const skipMaterials: THREE.Material[] = Object.values(opts.surfaces ?? {}).filter(
    (m): m is THREE.Material => Boolean(m),
  );
  const corridorFloorMat =
    opts.surfaces?.corridorFloor ??
    pbrWood({
      color: opts.palette?.wood ?? "#664c38",
      roughness: 0.66,
      repeat: [2, Math.max(2, roomsPerSide * 2)],
      resolution: 256,
      seed,
    });
  const roomFloorMat =
    opts.surfaces?.roomFloor ??
    (style === "tatami"
      ? createTatamiMaterial(opts.palette?.tatami ?? "#9c9468")
      : pbrWood({
          color: opts.palette?.wood ?? "#78583e",
          roughness: 0.56,
          repeat: [2, 2],
          resolution: 256,
          seed: seed + 1,
        }));
  const corridorWallMat =
    opts.surfaces?.corridorWall ??
    pbrPlaster({
      color: opts.palette?.wall ?? "#bcb6aa",
      roughness: 0.84,
      repeat: [4, 2],
      resolution: 256,
      seed,
    });
  const roomWallMat =
    opts.surfaces?.roomWall ??
    pbrPaper({
      color: opts.palette?.wall ?? "#c8c2b6",
      roughness: 0.88,
      repeat: [3, 2],
      resolution: 256,
      seed: seed + 2,
    });
  const ceilingMat =
    opts.surfaces?.ceiling ??
    pbrWood({
      color: opts.palette?.trim ?? "#5c4634",
      roughness: 0.68,
      repeat: [3, Math.max(2, roomsPerSide)],
      resolution: 256,
      seed: seed + 3,
    });
  const trimMat = pbrWood({ color: opts.palette?.trim ?? "#4a3626", roughness: 0.56, resolution: 128 });
  const aluMat = pbrMetal({ color: "#a4aab0", roughness: 0.34, metalness: 0.85, resolution: 128 });
  const frostedMat = new THREE.MeshPhysicalMaterial({
    name: "FrostedWindowGlass",
    color: "#c8d2da",
    emissive: "#d2dce4",
    emissiveIntensity: 0.3,
    roughness: 0.65,
    transparent: true,
    opacity: 0.72,
  });
  const clearEndGlassMat = endWindowFrosted
    ? null
    : new THREE.MeshPhysicalMaterial({
        name: "ClearCorridorEndGlass",
        color: "#cad6e0",
        emissive: "#d4e0ea",
        emissiveIntensity: 0.25,
        roughness: 0.08,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      });
  const sharedLampMat =
    (opts.toggles?.ceilingLights ?? true)
      ? new THREE.MeshStandardMaterial({
          name: "CorridorCeilingTube",
          color: "#d4d0c8",
          emissive: "#ffe4b8",
          emissiveIntensity: 0.9,
          roughness: 0.45,
        })
      : null;
  const subfloorMat = pbrConcrete({ color: "#767470", roughness: 0.9, repeat: [4, 4], resolution: 128 });

  const floorGroup = new THREE.Group();
  floorGroup.name = "CorridorFloor";
  box(totalHalfX * 2, 0.08, hallLength, subfloorMat, [-totalHalfX, -0.08, 0], floorGroup);
  box(hallHalf * 2, 0.004, hallLength, corridorFloorMat, [-hallHalf, 0, 0], floorGroup);

  const ceilingGroup = new THREE.Group();
  ceilingGroup.name = "CorridorCeiling";
  box(totalHalfX * 2, 0.08, hallLength, ceilingMat, [-totalHalfX, ceilingH, 0], ceilingGroup);

  const wallsGroup = new THREE.Group();
  wallsGroup.name = "CorridorWalls";
  const windowsGroup = new THREE.Group();
  windowsGroup.name = "CorridorWindows";
  const doorsGroup = new THREE.Group();
  doorsGroup.name = "CorridorDoors";
  const curtainsGroup = new THREE.Group();
  curtainsGroup.name = "CorridorCurtains";
  const furnitureGroup = new THREE.Group();
  furnitureGroup.name = "CorridorFurniture";
  const corridorPropsGroup = new THREE.Group();
  corridorPropsGroup.name = "CorridorProps";
  const lightsGroup = new THREE.Group();
  lightsGroup.name = "CorridorLights";

  const endWinW = Math.max(0.7, hallHalf * 1.4);
  const endWinV0 = 0.95;
  const endWinV1 = Math.min(ceilingH - 0.25, 2.0);
  const northEnd = wall(totalHalfX * 2, ceilingH, wallT, corridorWallMat, [
    { u0: totalHalfX - endWinW * 0.5, u1: totalHalfX + endWinW * 0.5, v0: endWinV0, v1: endWinV1 },
  ]);
  northEnd.position.set(-totalHalfX, 0, -wallT);
  wallsGroup.add(northEnd);

  const endWinH = endWinV1 - endWinV0;
  const endPane = new THREE.Mesh(
    new THREE.PlaneGeometry(endWinW, endWinH),
    clearEndGlassMat ?? frostedMat,
  );
  endPane.position.set(0, endWinV0 + endWinH * 0.5, -wallT * 0.5);
  endPane.castShadow = false;
  windowsGroup.add(endPane);
  box(endWinW, 0.035, 0.06, aluMat, [-endWinW * 0.5, endWinV0, -wallT * 0.5 - 0.03], windowsGroup);
  box(endWinW, 0.035, 0.06, aluMat, [-endWinW * 0.5, endWinV1 - 0.035, -wallT * 0.5 - 0.03], windowsGroup);
  for (const mx of [-endWinW * 0.5, 0, endWinW * 0.5 - 0.028]) {
    box(0.028, endWinH, 0.05, aluMat, [mx, endWinV0, -wallT * 0.5 - 0.025], windowsGroup);
  }

  const farEnd = wall(totalHalfX * 2, ceilingH, wallT, corridorWallMat);
  farEnd.position.set(-totalHalfX, 0, hallLength);
  wallsGroup.add(farEnd);

  const roomCenters: THREE.Vector3[] = [];
  const roomEntries: TenementRoomEntry[] = [];
  const anchorsRecord: Record<string, SetAnchor> = {
    corridorStart: { pos: new THREE.Vector3(0, 0, 0.4), yaw: 0 },
    corridorMid: { pos: new THREE.Vector3(0, 0, hallLength * 0.5), yaw: 0 },
    corridorEnd: { pos: new THREE.Vector3(0, 0, Math.max(0.45, hallLength - 0.4)), yaw: Math.PI },
  };

  const totalRooms = roomsPerSide * 2;
  const defaultDnd = totalRooms > 2 ? [2] : [];
  const dndSet = new Set(opts.dndRooms ?? defaultDnd);
  const tvSet = new Set(
    opts.tvRooms ?? Array.from({ length: totalRooms }, (_, i) => i).filter((i) => i % 3 === 0),
  );
  const foldedSet = new Set(
    opts.foldedRooms ?? Array.from({ length: totalRooms }, (_, i) => i).filter((i) => i % 5 === 4),
  );
  const startNumber = opts.labels?.startRoomNumber ?? 201;
  const prefix = opts.labels?.roomPrefix ?? "";
  const dndText = opts.labels?.dndText ?? "DO NOT DISTURB";
  const calendarTitle = opts.labels?.calendarTitle ?? "MONTH";
  let lowTableWood: THREE.MeshStandardMaterial | null = null;

  for (const s of [-1, 1] as const) {
    const xHall = s * hallHalf;
    const xOuter = s * (hallHalf + wallT + roomD);
    const doorHoles: WallHole[] = [];
    const winHoles: WallHole[] = [];

    for (let k = 0; k < roomsPerSide; k++) {
      const cz = hallStart + roomW * (k + 0.5);
      const u = s < 0 ? hallLength - cz : cz;
      doorHoles.push({ u0: u - doorW * 0.5, u1: u + doorW * 0.5, v0: 0, v1: doorH });
      winHoles.push({ u0: u - 0.34, u1: u + 0.34, v0: 1.05, v1: Math.min(ceilingH - 0.35, 1.8) });
    }

    const hallWall = wall(hallLength, ceilingH, wallT, {
      outer: corridorWallMat,
      inner: roomWallMat,
      jamb: trimMat,
    }, doorHoles);
    hallWall.rotation.y = s < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    hallWall.position.set(s < 0 ? xHall - wallT : xHall + wallT, 0, s < 0 ? hallLength : 0);
    wallsGroup.add(hallWall);

    const outerWall = wall(hallLength, ceilingH, wallT, roomWallMat, winHoles);
    outerWall.rotation.y = s < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    outerWall.position.set(s < 0 ? xOuter - wallT : xOuter + wallT, 0, s < 0 ? hallLength : 0);
    wallsGroup.add(outerWall);

    for (let k = 0; k <= roomsPerSide; k++) {
      const pz = hallStart + roomW * k;
      const partX = s < 0 ? xOuter : xHall + wallT;
      box(roomD, ceilingH, 0.055, roomWallMat, [partX, 0, pz - 0.0275], wallsGroup);
    }
  }

  for (let k = 0; k < roomsPerSide; k++) {
    for (const s of [-1, 1] as const) {
      const roomIndex = k * 2 + (s > 0 ? 1 : 0);
      const roomNumber = startNumber + roomIndex;
      const cx = s * (hallHalf + wallT + roomD * 0.5);
      const cz = hallStart + roomW * (k + 0.5);
      const xHall = s * hallHalf;
      const xOuter = s * (hallHalf + wallT + roomD);
      const isDnd = dndSet.has(roomIndex) || dndSet.has(roomNumber);

      const roomGroup = new THREE.Group();
      roomGroup.name = `TenementRoom_${roomNumber}`;

      const pad = box(
        roomD - 0.06,
        0.02,
        roomW - 0.06,
        roomFloorMat,
        [cx - (roomD - 0.06) * 0.5, 0, cz - (roomW - 0.06) * 0.5],
        roomGroup,
      );
      pad.name = "RoomFloorPad";

      const winV0 = 1.05;
      const winV1 = Math.min(ceilingH - 0.35, 1.8);
      const winH = winV1 - winV0;
      const winX = s < 0 ? xOuter - wallT * 0.5 : xOuter + wallT * 0.5;
      for (const dz of [-0.34, 0, 0.34]) {
        box(0.03, winH, 0.024, aluMat, [winX - 0.015, winV0, cz + dz - 0.012], windowsGroup);
      }
      for (const dy of [0, winH * 0.5, winH - 0.024]) {
        box(0.03, 0.024, 0.68, aluMat, [winX - 0.015, winV0 + dy, cz - 0.34], windowsGroup);
      }
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.68, winH), frostedMat);
      pane.rotation.y = (-s * Math.PI) * 0.5;
      pane.position.set(winX, winV0 + winH * 0.5, cz);
      windowsGroup.add(pane);

      const frameFaceX = Math.min(xHall, xHall + s * wallT) - 0.016;
      for (const dz of [-1, 1]) {
        box(wallT + 0.032, doorH, 0.045, trimMat, [frameFaceX, 0, cz + dz * (doorW * 0.5 + 0.02) - 0.0225], wallsGroup);
      }
      box(wallT + 0.032, 0.055, doorW + 0.09, trimMat, [frameFaceX, doorH - 0.005, cz - doorW * 0.5 - 0.045], wallsGroup);

      const useSlidingDoor = doorwayStyle === "sliding" || (doorwayStyle === "mixed" && isDnd);
      let door: SlidingDoorHandle | null = null;
      if (useSlidingDoor) {
        const doorOpen = Array.isArray(opts.doorOpenStates)
          ? opts.doorOpenStates[roomIndex]
          : (opts.doorOpenStates as Record<number, number> | undefined)?.[roomIndex];
        const resolvedOpen = doorOpen ?? (isDnd ? 0 : 0.45);
        door = createSlidingDoor({
          width: doorW,
          height: doorH,
          style: style === "tatami" ? "fusuma" : "wood",
          panels: 2,
          open: resolvedOpen,
          panelColor: opts.palette?.door,
          seed: seed + roomIndex + 10,
        });
        disposers.push(door.dispose);
        door.group.rotation.y = (-s * Math.PI) * 0.5;
        door.group.position.set(xHall + s * (wallT * 0.5), 0, cz);
        doorsGroup.add(door.group);
      }

      if (isDnd) {
        const dnd = createDoNotDisturbSign({
          text: dndText,
          cord: true,
          width: 0.28,
          height: 0.36,
        });
        disposers.push(dnd.dispose);
        if (door) {
          dnd.group.position.set(0, 1.56, 0.026);
          dnd.group.rotation.z = 0.03;
          door.activeLeaf.add(dnd.group);
        } else {
          dnd.group.rotation.y = (-s * Math.PI) * 0.5;
          dnd.group.position.set(xHall + s * (wallT * 0.5), 1.56, cz);
          doorsGroup.add(dnd.group);
        }
      }

      const plate = createNumberPlate(`${prefix}${roomNumber}`);
      plate.rotation.y = s < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      plate.position.set(xHall - s * 0.004, 1.62, cz + doorW * 0.5 + 0.12);
      wallsGroup.add(plate);

      if ((opts.toggles?.curtains ?? true) && !useSlidingDoor) {
        const openRatio = 0.78;
        const curtain = createCurtains(doorW - 0.08, doorH - 0.06, {
          pleats: 5,
          color: ["#5b6b64", "#6e5c52", "#525e6e", "#6e6856"][roomIndex % 4],
        });
        curtain.group.rotation.y = (-s * Math.PI) * 0.5;
        curtain.group.position.set(xHall + s * (wallT + 0.048), 0.03, cz);
        curtain.draw(0, openRatio);
        curtainsList.push({ handle: curtain, open: openRatio });
        curtainsGroup.add(curtain.group);
      }

      const isFolded = foldedSet.has(roomIndex);
      const hasSleeper = !isFolded && roomIndex % 4 === 1;
      const hasTv = tvSet.has(roomIndex);
      const tableZ = cz - roomW * 0.5 + 0.28;
      const tableMaxZ = tableZ + 0.21;

      const futon = createFuton({
        folded: isFolded,
        sleeperBump: hasSleeper,
        baseColor: ["#425870", "#685240", "#465c4a", "#604e58"][roomIndex % 4],
      });
      disposers.push(futon.dispose);
      if (isFolded) {
        const foldXOff = Math.min(roomD * 0.28, Math.max(0, roomD * 0.5 - 0.36));
        futon.group.position.set(cx + s * foldXOff, 0.02, cz + 0.32);
      } else {
        const unscaledLen = 1.95;
        const unscaledW = hasSleeper ? 1.5 : 0.95;
        const availZ = hasTv ? cz + roomW * 0.5 - 0.04 - (tableMaxZ + 0.05) : roomW - 0.12;
        const maxScaleX = (roomD - 0.16) / unscaledLen;
        const maxScaleZ = Math.max(0.45, (availZ - 0.02) / unscaledW);
        const futonScale = Math.min(0.88, maxScaleX, maxScaleZ);
        const halfLenX = unscaledLen * futonScale * 0.5;
        const halfWidthZ = unscaledW * futonScale * 0.5;
        const maxOffX = Math.max(0, roomD * 0.5 - halfLenX - 0.06);
        const xOff = Math.min(0.14, maxOffX);
        const minZ = (hasTv ? tableMaxZ + 0.05 : cz - roomW * 0.5 + 0.05) + halfWidthZ;
        const maxZ = cz + roomW * 0.5 - 0.04 - halfWidthZ;
        const nomZ = (hasTv ? cz + 0.22 : cz) + ((roomIndex % 3) - 1) * 0.08;
        const futonZ = THREE.MathUtils.clamp(nomZ, minZ, Math.max(minZ, maxZ));
        futon.group.rotation.y = -s * Math.PI * 0.5;
        futon.group.scale.setScalar(futonScale);
        futon.group.position.set(cx + s * xOff, 0.02, futonZ);
      }
      roomGroup.add(futon.group);

      if (hasTv) {
        lowTableWood ??= pbrWood({ color: opts.palette?.wood ?? "#563b28", roughness: 0.5, resolution: 128 });
        const table = buildLowTableFallback(lowTableWood);
        const tableX = cx - s * 0.18;
        table.position.set(tableX, 0.02, tableZ);
        roomGroup.add(table);

        const tvX = tableX - 0.08;
        if (opts.models?.crtTv) {
          const mountedTv = mountOrFallback(
            opts.models.crtTv,
            { height: 0.38, position: [tvX, 0.376, tableZ], yaw: 0 },
            () => new THREE.Group(),
          );
          roomGroup.add(mountedTv);
        } else {
          const tv = createCrtTv({
            width: 0.42,
            height: 0.34,
            depth: 0.32,
            screenMap: opts.textures?.screenMap,
            screenDraw: opts.screenDraw,
          });
          disposers.push(tv.dispose);
          tv.group.position.set(tvX, 0.376, tableZ);
          roomGroup.add(tv.group);
        }

        const noodle = createCupNoodle({ lidOpen: roomIndex % 2 === 0 });
        disposers.push(noodle.dispose);
        noodle.group.position.set(tableX + 0.23, 0.376, tableZ + 0.08);
        roomGroup.add(noodle.group);
      }

      const cal = createWallCalendar({
        width: 0.28,
        height: 0.42,
        title: calendarTitle,
        seed: seed + roomIndex,
      });
      cal.rotation.y = s < 0 ? 0 : Math.PI;
      cal.position.set(cx + s * 0.35, 1.69, cz + s * (roomW * 0.5 - 0.036));
      roomGroup.add(cal);

      if (sharedLampMat) {
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.035, 0.06), sharedLampMat);
        lamp.position.set(cx, ceilingH - 0.02, cz);
        lightsGroup.add(lamp);
      }

      if (opts.toggles?.shoes ?? true) {
        const shoeSrc = Array.isArray(opts.models?.shoes)
          ? opts.models.shoes[roomIndex % opts.models.shoes.length]
          : opts.models?.shoes ?? null;
        const pair = mountOrFallback(
          shoeSrc,
          {
            height: 0.11,
            position: [xHall - s * 0.17, 0, cz + (rng() - 0.5) * 0.35],
            yaw: (s < 0 ? Math.PI * 0.5 : -Math.PI * 0.5) + (rng() - 0.5) * 0.25,
          },
          () => buildShoePairFallback(seed * 31 + roomIndex),
        );
        corridorPropsGroup.add(pair);
      }

      const roomBounds = new THREE.Box3(
        new THREE.Vector3(Math.min(xHall, xOuter), 0, cz - roomW * 0.5),
        new THREE.Vector3(Math.max(xHall, xOuter), ceilingH, cz + roomW * 0.5),
      );

      opts.dressRoom?.(roomIndex, roomGroup, roomBounds);

      furnitureGroup.add(roomGroup);
      const center = new THREE.Vector3(cx, 0, cz);
      roomCenters.push(center);
      const anchor: SetAnchor = { pos: center.clone(), yaw: s < 0 ? Math.PI * 0.5 : -Math.PI * 0.5 };
      anchorsRecord[`room${roomIndex}`] = anchor;
      roomEntries.push({ index: roomIndex, roomNumber, anchor, bounds: roomBounds, group: roomGroup, door });
    }
  }

  if (sharedLampMat) {
    const hallLampCount = Math.max(2, roomsPerSide);
    for (let i = 0; i < hallLampCount; i++) {
      const tube = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.035, 0.9), sharedLampMat);
      tube.position.set(0, ceilingH - 0.02, hallStart + ((i + 0.5) / hallLampCount) * (roomsPerSide * roomW));
      lightsGroup.add(tube);
    }
  }

  const extinguisher = (opts.toggles?.extinguisher ?? true)
    ? mountOrFallback(
        opts.models?.fireExtinguisher,
        {
          height: 0.52,
          position: [hallHalf - 0.16, 0, 0.24],
          yaw: -Math.PI * 0.5,
          name: "FireExtinguisher",
        },
        () => createFireExtinguisher({ height: 0.52 }),
      )
    : new THREE.Group();
  if (opts.toggles?.extinguisher ?? true) {
    corridorPropsGroup.add(extinguisher);
  }

  group.add(
    floorGroup,
    ceilingGroup,
    wallsGroup,
    windowsGroup,
    doorsGroup,
    curtainsGroup,
    furnitureGroup,
    corridorPropsGroup,
    lightsGroup,
  );
  shadowed(group);

  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group);
  const giSpec: SetGiSpec = {
    bounds: new THREE.Box3(
      new THREE.Vector3(-totalHalfX, 0, 0),
      new THREE.Vector3(totalHalfX, ceilingH, hallLength),
    ),
    floorY: 0,
    ceilingY: ceilingH,
    ceilingColor: "#6e5642",
    floorColor: style === "tatami" ? "#8c845e" : "#6b503c",
    probePos: new THREE.Vector3(0, Math.min(ceilingH - 0.4, 1.35), hallLength * 0.5),
    spacing: 1.2,
  };

  const recommendedLights: SetLightHint[] = [
    {
      name: "CorridorEndPortal",
      kind: "area",
      pos: new THREE.Vector3(0, 1.45, 0.08),
      target: new THREE.Vector3(0, 1.1, hallLength * 0.5),
      color: "#dce8ff",
      intensity: 4.5,
      nightIntensity: 0.6,
      size: [1.1, 1.0],
    },
    {
      name: "CorridorFluorescentMid",
      kind: "area",
      pos: new THREE.Vector3(0, ceilingH - 0.08, hallLength * 0.5),
      target: new THREE.Vector3(0, 0, hallLength * 0.5),
      color: "#ffecd2",
      intensity: 3.0,
      nightIntensity: 5.0,
      size: [0.3, Math.min(4, hallLength * 0.5)],
    },
  ];

  const update = (t: number): void => {
    for (let i = 0; i < curtainsList.length; i++) {
      const entry = curtainsList[i]!;
      entry.handle.draw(t + i * 0.35, entry.open);
    }
  };

  const setDaylight = (day01: number): void => {
    const d = THREE.MathUtils.clamp(Number.isFinite(day01) ? day01 : 0.5, 0, 1);
    if (sharedLampMat) {
      sharedLampMat.emissiveIntensity = THREE.MathUtils.lerp(1.3, 0.1, d);
    }
    frostedMat.emissiveIntensity = THREE.MathUtils.lerp(0.08, 0.75, d);
    if (clearEndGlassMat) {
      clearEndGlassMat.emissiveIntensity = THREE.MathUtils.lerp(0.05, 0.45, d);
    }
  };

  const dispose = (): void => {
    for (const fn of disposers) fn();
    disposeObject3D(group, { skipMaterials });
  };

  return {
    group,
    bounds,
    anchors: anchorsRecord as Record<TenementCorridorAnchor, SetAnchor>,
    giSpec,
    recommendedLights,
    parts: {
      corridorFloor: floorGroup,
      ceiling: ceilingGroup,
      walls: wallsGroup,
      windows: windowsGroup,
      doors: doorsGroup,
      curtains: curtainsGroup,
      furniture: furnitureGroup,
      extinguisher,
      corridorProps: corridorPropsGroup,
      lights: lightsGroup,
    },
    roomCenters,
    room: (index: number) => {
      const entry = roomEntries[index];
      if (!entry) {
        throw new RangeError(`TenementCorridorSetHandle.room: index ${index} out of range (0..${roomEntries.length - 1})`);
      }
      return entry;
    },
    update,
    setDaylight,
    dispose,
  };
}
