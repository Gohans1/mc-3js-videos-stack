import * as THREE from "three";
import { sampleSurfaceJolt, type SurfaceJoltSample } from "film-physics/analytical";
import { createCanvasTexture } from "film-stage/canvas";
import { box } from "film-stage/set-kit";
import { clearGlass } from "film-stage/surfaces";

import { createMastFlag, type FlagMountHandle } from "../cloth";
import { createDocumentSheet, createPoster } from "../documents";
import { createDeskPhone, createKeyboardMouse, createMonitor, createWallTV } from "../electronics";
import { createPottedPlant, createWallCalendar, createWallClock, type WallClockHandle } from "../home";
import { pbrConcrete, pbrFabric, pbrMetal, pbrPaintedMetal, pbrPlastic } from "../materials";
import {
  createAcousticCeiling,
  createAedCabinet,
  createAreaMap,
  createBeamSeats,
  createBinderCabinet,
  createBinderRow,
  createCeilingCassette,
  createCeilingSpeaker,
  createCorkBoard,
  createDeskMic,
  createDomeCamera,
  createDoorMat,
  createExecutiveChair,
  createExitSign,
  createFolderStack,
  createFormTray,
  createGuideStand,
  createHandSanitizer,
  createLeafletRack,
  createLetterTray,
  createMug,
  createOpenCarton,
  createPenCup,
  createPenStand,
  createPressDesk,
  createReceptionCounter,
  createServiceBell,
  createSkirtingBoard,
  createSmokeDetector,
  createSprinkler,
  createTableSign,
  createTicketMachine,
  createUmbrellaStand,
  createWaterCooler,
  createWhiteboard,
  createWritingDesk,
  type GuideStandItem,
} from "../office";
import { createAFrameSign, createMonumentSign, createNoticeBoard } from "../street";
import {
  type AssetRecommendation,
  disposeObject3D,
  markOwnedTexture,
  mountOrFallback,
  shadowed,
} from "../shared";
import type { SetAnchor, SetGiSpec, SetHandle, SetLightHint } from "./types";

export const POLICE_STATION_ASSETS: readonly AssetRecommendation[] = [
  { slot: "officerDesk", id: "polyhaven:metal_office_desk", license: "CC0 1.0", note: "Steel officer workstation desk" },
  { slot: "officerChair", id: "sketchfab:41973aa1808d4a13b84c24497fc77c63", license: "CC BY 4.0", note: "Swivel office chair" },
  { slot: "desktopPc", id: "sketchfab:561abc2fc95941609fc7bc6f232895c2", license: "CC BY 4.0", note: "Desktop computer monitor and tower" },
  { slot: "beamSeats", id: "sketchfab:3bd109dcaaab463b92e747ad6f95f46f", license: "CC BY 4.0", note: "Waiting bench seating" },
  { slot: "planterBox", id: "polyhaven:planter_box_02", license: "CC0 1.0", note: "Exterior planter box" },
  { slot: "shrub", id: "polyhaven:shrub_02", license: "CC0 1.0", note: "Clipped exterior shrub" },
  { slot: "vendingMachine", id: "sketchfab:431394ee886141349e187fb8dcc2307a", license: "CC BY 4.0", note: "Sidewalk vending machine" },
  { slot: "bicycle", id: "sketchfab:25aa85eeba944baea33ce5cde985ca49", license: "CC BY 4.0", note: "Station patrol bicycle" },
  { slot: "streetTree", id: "sketchfab:aa842dffd9654d33b8b91170ce83c172", license: "CC BY 4.0", note: "Forecourt street tree" },
  { slot: "clock", id: "polyhaven:wall_clock", license: "CC0 1.0", note: "Precinct wall clock" },
  { slot: "plant", id: "polyhaven:potted_plant_01", license: "CC0 1.0", note: "Lobby potted plant" },
  { slot: "doorPlant", id: "polyhaven:potted_plant_02", license: "CC0 1.0", note: "Entrance potted plant" },
  { slot: "patrolCar", id: "sketchfab:07bc7b73bf4541d1bb4683af771bf2f2", license: "CC BY 4.0", note: "Japanese Police Car low poly (optional forecourt patrol vehicle)" },
  { slot: "phone", id: "sketchfab:4176a01b6d0b4d13ad165c0df278a6b5", license: "CC BY 4.0", note: "Desk telephone" },
  { slot: "lobbyFloor", id: "polyhaven:floor_tiles_06", license: "CC0 1.0", note: "Polished lobby floor tiles" },
  { slot: "granite", id: "polyhaven:granite_tile", license: "CC0 1.0", note: "Granite forecourt & columns" },
  { slot: "plaster", id: "polyhaven:painted_plaster_wall", license: "CC0 1.0", note: "Painted plaster interior walls" },
];

export type PoliceStationAnchor =
  | "guardSpot"
  | "entrance"
  | "counterWindow"
  | "waitingSeat"
  | "officerDesk0"
  | "lobbyCenter";

export type PoliceStationPart =
  | "shell"
  | "ceiling"
  | "ceilingServices"
  | "counter"
  | "counterClutter"
  | "desks"
  | "waitingZone"
  | "backWall"
  | "exterior";

export interface PoliceStationModels {
  officerDesk?: THREE.Object3D;
  officerChair?: THREE.Object3D;
  desktopPc?: THREE.Object3D;
  beamSeats?: THREE.Object3D;
  planterBox?: THREE.Object3D;
  shrub?: THREE.Object3D;
  vendingMachine?: THREE.Object3D;
  bicycle?: THREE.Object3D;
  streetTree?: THREE.Object3D;
  clock?: THREE.Object3D;
  plant?: THREE.Object3D;
  doorPlant?: THREE.Object3D;
  patrolCar?: THREE.Object3D;
  phone?: THREE.Object3D;
}

export interface PoliceStationSurfaces {
  lobbyFloor?: THREE.Material;
  granite?: THREE.Material;
  plaster?: THREE.Material;
  woodTop?: THREE.Material;
}

export interface PoliceStationLabels {
  title?: string;
  bays?: readonly string[];
  mapTitle?: string;
  boardTitle?: string;
  tvHeadline?: string;
  tvTicker?: string;
  directoryTitle?: string;
  directoryItems?: readonly GuideStandItem[];
  aFrameTitle?: string;
  aFrameSubtitle?: string;
}

export interface PoliceStationTextures {
  crest?: THREE.Texture;
  map?: THREE.Texture;
  posters?: readonly THREE.Texture[];
  recordScreen?: THREE.Texture;
}

export interface PoliceStationSetOptions {
  width?: number;
  depth?: number;
  height?: number;
  storeys?: number;
  deskRows?: number;
  deskCols?: number;
  exterior?: boolean;
  seed?: number;
  daylight?: number;
  models?: PoliceStationModels;
  surfaces?: PoliceStationSurfaces;
  labels?: PoliceStationLabels;
  textures?: PoliceStationTextures;
  palette?: {
    accentColor?: THREE.ColorRepresentation;
    floorColor?: THREE.ColorRepresentation;
    wallColor?: THREE.ColorRepresentation;
    graniteColor?: THREE.ColorRepresentation;
  };
}

export interface PoliceStationSetHandle
  extends SetHandle<PoliceStationAnchor, PoliceStationPart> {
  giSpec: SetGiSpec;
  recommendedLights: readonly SetLightHint[];
  deskSeats: readonly SetAnchor[];
}

function createFramedPosterBoard(
  name: string,
  entries: readonly (readonly [string, string, string, THREE.Texture | undefined])[],
  stationTitle: string,
  frameMat: THREE.Material,
  backingMat: THREE.Material,
  seed: number,
): THREE.Group {
  const board = new THREE.Group();
  board.name = name;
  const boardW = 1.68;
  const boardH = 0.72;
  const trim = 0.035;
  box(boardW, boardH, 0.02, backingMat, [-boardW * 0.5, -boardH * 0.5, 0], board);
  box(boardW + trim * 2, trim, 0.035, frameMat, [-boardW * 0.5 - trim, boardH * 0.5, 0], board);
  box(boardW + trim * 2, trim, 0.035, frameMat, [-boardW * 0.5 - trim, -boardH * 0.5 - trim, 0], board);
  box(trim, boardH, 0.035, frameMat, [-boardW * 0.5 - trim, -boardH * 0.5, 0], board);
  box(trim, boardH, 0.035, frameMat, [boardW * 0.5, -boardH * 0.5, 0], board);

  const pitch = entries.length > 1 ? 0.52 : 0;
  entries.forEach(([hdr, sub, col, photo], i) => {
    const p = createPoster({
      width: 0.36,
      height: 0.5,
      header: hdr,
      headerColor: col,
      title: sub,
      subtitle: stationTitle,
      photo,
      seed: seed + i,
    });
    p.position.set((i - (entries.length - 1) * 0.5) * pitch, 0, 0.025);
    board.add(p);
  });
  return shadowed(board);
}

function createProceduralCrestTexture(title: string, accentHex: string): THREE.CanvasTexture {
  const tex = createCanvasTexture(
    0.6,
    0.6,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w * 0.5;
      const cy = h * 0.5;
      ctx.fillStyle = "#c49c46";
      ctx.beginPath();
      ctx.moveTo(cx, h * 0.08);
      ctx.lineTo(w * 0.84, h * 0.24);
      ctx.lineTo(w * 0.76, h * 0.68);
      ctx.lineTo(cx, h * 0.92);
      ctx.lineTo(w * 0.24, h * 0.68);
      ctx.lineTo(w * 0.16, h * 0.24);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = accentHex;
      ctx.beginPath();
      ctx.moveTo(cx, h * 0.15);
      ctx.lineTo(w * 0.77, h * 0.28);
      ctx.lineTo(w * 0.7, h * 0.64);
      ctx.lineTo(cx, h * 0.84);
      ctx.lineTo(w * 0.3, h * 0.64);
      ctx.lineTo(w * 0.23, h * 0.28);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#d4b45c";
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 - Math.PI * 0.5;
        const r = i % 2 === 0 ? w * 0.17 : w * 0.075;
        const px = cx + Math.cos(a) * r;
        const py = cy - h * 0.04 + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#d4d2ca";
      ctx.font = `bold ${Math.round(h * 0.065)}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const badgeText = title.slice(0, 14).toUpperCase();
      ctx.fillText(badgeText, cx, h * 0.7);
    },
    { pxPerM: 400, maxPx: 256 },
  );
  return markOwnedTexture(tex);
}

export function createPoliceStationSet(
  opts: PoliceStationSetOptions = {},
): PoliceStationSetHandle {
  const width = Math.max(8.5, opts.width ?? 14.0);
  const depth = Math.max(8.0, opts.depth ?? 12.0);
  const height = Math.max(2.7, opts.height ?? 3.1);
  const storeys = Math.max(1, Math.min(8, Math.round(opts.storeys ?? 4)));
  const deskRows = Math.max(1, Math.min(4, Math.round(opts.deskRows ?? 2)));
  const deskCols = Math.max(1, Math.min(6, Math.round(opts.deskCols ?? 4)));
  const hasExterior = opts.exterior ?? true;
  const seed = opts.seed ?? 1;

  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  const stationTitle = opts.labels?.title ?? "POLICE STATION";
  const bayLabels = opts.labels?.bays ?? ["RECEPTION", "INQUIRIES", "REPORTS"];
  const accentColor = opts.palette?.accentColor ?? "#284478";
  const accentHex = new THREE.Color(accentColor).getStyle();

  const group = new THREE.Group();
  group.name = "PoliceStationSet";
  const disposers: (() => void)[] = [];
  const ownedTextures = new Set<THREE.Texture>();
  const skipMaterials: THREE.Material[] = [];
  for (const s of [
    opts.surfaces?.lobbyFloor,
    opts.surfaces?.plaster,
    opts.surfaces?.granite,
    opts.surfaces?.woodTop,
  ]) {
    if (s) skipMaterials.push(s);
  }

  const floorMat =
    opts.surfaces?.lobbyFloor ??
    pbrConcrete({ color: opts.palette?.floorColor ?? "#b6b4ac", roughness: 0.52, repeat: [6, 5], resolution: 128 });
  const plasterMat =
    opts.surfaces?.plaster ??
    pbrFabric({ color: opts.palette?.wallColor ?? "#cbc8bf", roughness: 0.88, repeat: [5, 2], resolution: 128 });
  const graniteMat = hasExterior
    ? (opts.surfaces?.granite ??
      pbrConcrete({ color: opts.palette?.graniteColor ?? "#86847e", roughness: 0.78, repeat: [4, 4], resolution: 128 }))
    : null;
  const frameMat = pbrMetal({ color: "#7f868e", roughness: 0.34, metalness: 0.82, resolution: 64 });
  const navyMat = pbrPaintedMetal({ color: accentColor, roughness: 0.44, metalness: 0.2, resolution: 64 });
  const glassMat = clearGlass({ name: "LobbyGlass", color: "#8ba6b2", faceOpacity: 0.08, edgeOpacity: 0.45 });

  const shell = new THREE.Group();
  shell.name = "LobbyShell";
  const wallT = 0.2;
  box(width, 0.04, depth, floorMat, [-halfW, -0.04, -halfD], shell);
  box(width + wallT * 2, height, wallT, plasterMat, [-halfW - wallT, 0, -halfD - wallT], shell);
  box(wallT, height, depth, plasterMat, [-halfW - wallT, 0, -halfD], shell);
  box(wallT, height, depth, plasterMat, [halfW, 0, -halfD], shell);

  const backSkirt = createSkirtingBoard({ length: width, color: "#4a4c50" });
  backSkirt.position.set(-halfW, 0, -halfD);
  shell.add(backSkirt);
  for (const [sx, turn, sz] of [
    [-halfW, Math.PI * 0.5, halfD],
    [halfW, -Math.PI * 0.5, -halfD],
  ] as const) {
    const sideSkirt = createSkirtingBoard({ length: depth, color: "#4a4c50" });
    sideSkirt.rotation.y = turn;
    sideSkirt.position.set(sx, 0, sz);
    shell.add(sideSkirt);
  }

  const doorW = Math.min(3.2, width * 0.28);
  const doorH = Math.min(2.55, height - 0.35);
  const doorX0 = -doorW * 0.5;
  const doorX1 = doorW * 0.5;

  for (const [x0, x1] of [
    [-halfW, doorX0],
    [doorX1, halfW],
  ] as const) {
    const span = x1 - x0;
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(span, height), glassMat);
    pane.position.set((x0 + x1) * 0.5, height * 0.5, halfD - 0.04);
    shell.add(pane);
    const segs = Math.max(2, Math.round(span / 1.5));
    for (let i = 0; i <= segs; i++) {
      box(0.06, height, 0.1, frameMat, [x0 + (i * span) / segs - 0.03, 0, halfD - 0.09], shell);
    }
  }
  box(width, 0.12, 0.12, frameMat, [-halfW, height - 0.12, halfD - 0.1], shell);
  box(doorW, 0.1, 0.12, frameMat, [doorX0, doorH, halfD - 0.1], shell);
  const transom = new THREE.Mesh(new THREE.PlaneGeometry(doorW, Math.max(0.08, height - doorH - 0.22)), glassMat);
  transom.position.set(0, (doorH + 0.1 + height - 0.12) * 0.5, halfD - 0.04);
  shell.add(transom);

  for (const s of [-1, 1] as const) {
    const leafW = doorW * 0.5;
    const leaf = new THREE.Group();
    const leafPane = new THREE.Mesh(new THREE.PlaneGeometry(leafW, doorH), glassMat);
    leafPane.position.y = doorH * 0.5;
    leaf.add(leafPane);
    box(0.05, doorH, 0.05, frameMat, [-leafW * 0.5, 0, -0.025], leaf);
    box(0.05, doorH, 0.05, frameMat, [leafW * 0.5 - 0.05, 0, -0.025], leaf);
    leaf.position.set(s * (doorX1 + leafW * 0.55), 0, halfD - 0.14);
    shell.add(leaf);
  }
  group.add(shell);

  const troffers: [number, number][] = [];
  for (const ix of [-0.36, -0.12, 0.12, 0.36]) {
    for (const iz of [-0.36, -0.12, 0.12, 0.36]) {
      troffers.push([width * ix, depth * iz]);
    }
  }
  const ceilingHandle = createAcousticCeiling({
    width,
    depth,
    tileSize: 0.6,
    trofferEmissive: 1.4,
    troffers,
  });
  disposers.push(ceilingHandle.dispose);
  ceilingHandle.group.position.set(0, height, 0);
  group.add(ceilingHandle.group);

  const ceilingServices = new THREE.Group();
  ceilingServices.name = "CeilingServices";
  const hang = (obj: THREE.Object3D, x: number, z: number, yaw = 0) => {
    obj.position.set(x, height, z);
    obj.rotation.y = yaw;
    ceilingServices.add(obj);
  };
  let cassetteTemplate: THREE.Group | null = null;
  for (const x of [-width * 0.28, width * 0.28]) {
    for (const z of [-depth * 0.22, depth * 0.22]) {
      const cas = cassetteTemplate ? cassetteTemplate.clone() : (cassetteTemplate = createCeilingCassette(0.9));
      hang(cas, x, z);
    }
  }
  for (const [x, z] of [
    [-width * 0.35, -depth * 0.35],
    [width * 0.35, -depth * 0.35],
    [-width * 0.35, depth * 0.35],
    [width * 0.35, depth * 0.35],
  ] as const) {
    hang(createSmokeDetector(), x, z);
    hang(createSprinkler(), x * 0.6, z * 0.6);
  }
  hang(createDomeCamera(), -halfW + 0.55, halfD - 0.55);
  hang(createDomeCamera(), halfW - 0.55, halfD - 0.55);
  hang(createCeilingSpeaker(), 0, depth * 0.15);
  hang(createExitSign({ drop: 0.28, label: "EXIT" }), 0, halfD - 0.45);
  group.add(ceilingServices);

  const counterZ = -0.35;
  const counterW = Math.min(8.4, width * 0.68);
  const counterHandle = createReceptionCounter({
    width: counterW,
    depth: 0.8,
    height: 1.02,
    bays: bayLabels.length,
    bayLabels,
    dividers: true,
    overheadSigns: true,
    ceilingHeight: height,
    signDrop: 0.42,
    topMaterial: opts.surfaces?.woodTop,
    accentColor,
    seed,
  });
  disposers.push(counterHandle.dispose);
  counterHandle.group.position.set(0, 0, counterZ);
  group.add(counterHandle.group);

  const counterClutter = new THREE.Group();
  counterClutter.name = "CounterClutter";
  const primaryBayIdx = Math.min(1, counterHandle.bays.length - 1);
  const joltItems: THREE.Object3D[] = [];
  const counterY = counterHandle.counterY;
  const bayWidth = counterW / Math.max(1, counterHandle.bays.length);
  const maxClutterDx = Math.max(0.18, bayWidth * 0.38);
  const noticeOffset = Math.min(0.28, Math.max(0.12, bayWidth * 0.28));

  const sanitizerTemplate = createHandSanitizer();
  const formTrayTemplate = createFormTray({ accentColor, title: "APPLICATION FORM", seed });

  counterHandle.bays.forEach((bay, idx) => {
    const placeOnCounter = (obj: THREE.Object3D, dx: number, dz: number, yaw = 0) => {
      const clampedDx = Math.max(-maxClutterDx, Math.min(maxClutterDx, dx));
      obj.position.set(bay.centerX + clampedDx, counterY, counterZ + dz);
      obj.rotation.y = yaw;
      counterClutter.add(obj);
      if (idx === primaryBayIdx) joltItems.push(obj);
    };

    const bell = createServiceBell({ radius: 0.04 });
    placeOnCounter(bell.group, 0.42, 0.24);
    placeOnCounter(createPenStand(), -0.22, 0.24);
    placeOnCounter(idx === 0 ? sanitizerTemplate : sanitizerTemplate.clone(), 0.65, 0.22);
    placeOnCounter(
      createTableSign({
        title: bay.label,
        subtitle: "How may we assist you?",
        accentColor,
      }),
      0.08,
      -0.12,
    );
    placeOnCounter(createFolderStack({ count: 2 + (idx % 2), seed: seed + (idx % 2) }), -0.45, -0.18, 0.2);
    placeOnCounter(idx === 0 ? formTrayTemplate : formTrayTemplate.clone(), -0.52, 0.2);
    if (idx === primaryBayIdx) {
      placeOnCounter(createDeskMic(), 0.28, -0.16);
    }

    const bayNotice = createPoster({
      width: 0.22,
      height: 0.3,
      header: "NOTICE",
      headerColor: accentHex,
      title: idx === primaryBayIdx ? "QUEUE TICKETS" : "SERVICE HOURS",
      subtitle: bay.label,
      seed: seed + (idx === primaryBayIdx ? 0 : 1),
    });
    for (const [ni, nx] of ([-noticeOffset, noticeOffset] as const).entries()) {
      const notice = ni === 0 ? bayNotice : bayNotice.clone();
      notice.position.set(bay.centerX + nx, 0.66, counterZ + counterHandle.frontFaceZ + 0.004);
      counterClutter.add(notice);
    }
  });
  group.add(counterClutter);

  const desks = new THREE.Group();
  desks.name = "OfficersDesks";
  const deskZoneZ0 = -halfD + 1.65;
  const deskZoneZ1 = counterZ - 1.35;
  const effectiveDeskRows = Math.min(
    deskRows,
    Math.max(1, Math.floor((deskZoneZ1 - deskZoneZ0) / 1.6) + 1),
  );
  const rowPitch = effectiveDeskRows > 1 ? (deskZoneZ1 - deskZoneZ0) / (effectiveDeskRows - 1) : 0;
  const usableDeskW = width - 2.2;
  const colPitch = deskCols > 1 ? usableDeskW / (deskCols - 1) : 0;
  const deskSeats: SetAnchor[] = [];
  const deskPitchX = colPitch > 0 ? colPitch : 1.8;
  const deskW = Math.min(1.38, deskPitchX * 0.72);
  const deskD = 0.74;
  const deskH = 0.76;

  const sheetCount = Math.min(2, effectiveDeskRows * deskCols);
  const sheetTemplates = Array.from({ length: sheetCount }, (_, variant) =>
    createDocumentSheet({
      header: "CASE FILE",
      title: `RECORD #${104 + variant}`,
      seed: seed + variant,
    }),
  );

  for (let r = 0; r < effectiveDeskRows; r++) {
    const dz = effectiveDeskRows === 1 ? (deskZoneZ0 + deskZoneZ1) * 0.5 : deskZoneZ0 + r * rowPitch;
    for (let c = 0; c < deskCols; c++) {
      const dx = deskCols === 1 ? 0 : -usableDeskW * 0.5 + c * colPitch;
      const idx = r * deskCols + c;

      const deskObj = mountOrFallback(
        opts.models?.officerDesk,
        { height: deskH, position: [dx, 0, dz], yaw: Math.PI, name: `OfficerDesk${idx}` },
        () => {
          const h = createPressDesk({ width: deskW, depth: deskD, height: deskH, woodColor: "#9c8e7a", seed: seed + (idx % 2) });
          disposers.push(h.dispose);
          return h.group;
        },
      );
      desks.add(deskObj);

      let seatY = 0.46;
      const chairZ = dz - deskD * 0.5 - 0.34;
      const chairObj = mountOrFallback(
        opts.models?.officerChair,
        { height: 1.02, position: [dx, 0, chairZ], yaw: 0, name: `OfficerChair${idx}` },
        () => {
          const h = createExecutiveChair({ height: 1.02, seatY: 0.46, leatherColor: "#2c2e32" });
          disposers.push(h.dispose);
          seatY = h.seatY;
          return h.group;
        },
      );
      desks.add(chairObj);
      deskSeats.push({ pos: new THREE.Vector3(dx, 0, chairZ), yaw: 0, seatY });

      const pcObj = mountOrFallback(
        opts.models?.desktopPc,
        { height: 0.44, position: [dx - deskW * 0.08, deskH, dz + 0.18], yaw: Math.PI, name: `OfficerPC${idx}` },
        () => {
          const h = createMonitor({
            width: 0.48,
            height: 0.29,
            screenMap: idx === 0 ? opts.textures?.recordScreen : undefined,
          });
          disposers.push(h.dispose);
          return h.group;
        },
      );
      desks.add(pcObj);

      const kb = createKeyboardMouse({ layout: "ansi" });
      disposers.push(kb.dispose);
      kb.group.position.set(dx - deskW * 0.09, deskH, dz - 0.1);
      kb.group.rotation.y = Math.PI;
      desks.add(kb.group);

      const tray = createLetterTray(2, { seed });
      tray.position.set(dx + deskW * 0.41, deskH, dz + 0.14);
      tray.rotation.y = Math.PI;
      desks.add(tray);

      const cup = createPenCup({ penCount: 4, seed: seed + (idx % 2) });
      cup.position.set(dx + deskW * 0.43, deskH, dz - 0.22);
      desks.add(cup);

      const mug = createMug({ color: "#d2cfc7" });
      mug.position.set(dx - deskW * 0.42, deskH, dz - 0.2);
      desks.add(mug);

      const phoneObj = mountOrFallback(
        opts.models?.phone,
        { height: 0.09, position: [dx + deskW * 0.2, deskH, dz + 0.18], yaw: Math.PI - 0.2, name: `OfficerPhone${idx}` },
        () => {
          const h = createDeskPhone();
          disposers.push(h.dispose);
          return h.group;
        },
      );
      desks.add(phoneObj);

      if (idx % 2 === 0) {
        const binders = createBinderRow({ count: 3 + (idx % 2), seed: seed + (idx % 2) });
        binders.position.set(dx - deskW * 0.4, deskH, dz + 0.18);
        binders.rotation.y = Math.PI;
        desks.add(binders);
      }

      const sheet = sheetTemplates[idx % 2]!.clone();
      sheet.rotation.set(-Math.PI * 0.5, 0, Math.PI + (idx % 3 - 1) * 0.05);
      sheet.position.set(dx + deskW * 0.26, deskH + 0.004, dz - 0.2);
      desks.add(sheet);
    }
  }
  group.add(desks);

  const backWall = new THREE.Group();
  backWall.name = "BackWall";
  const backZ = -halfD;

  let cabTemplate: THREE.Group | null = null;
  let cartonTemplate: THREE.Group | null = null;
  for (const cx of [-halfW + 0.65, -halfW + 1.65, halfW - 1.65, halfW - 0.65]) {
    if (Math.abs(cx) > halfW - 0.45) continue;
    if (cx + 0.48 > -2.8 && cx - 0.48 < 2.1) continue;
    const cab = cabTemplate ? cabTemplate.clone() : (cabTemplate = createBinderCabinet({ width: 0.88, height: 1.85, depth: 0.4, seed }));
    cab.position.set(cx, 0, backZ + 0.22);
    backWall.add(cab);
    if (!cartonTemplate) {
      const carton = createOpenCarton({ width: 0.36, height: 0.25, depth: 0.38, label: "ARCHIVES" });
      disposers.push(carton.dispose);
      cartonTemplate = carton.group;
    }
    const cartonGroup = cartonTemplate.parent ? cartonTemplate.clone() : cartonTemplate;
    cartonGroup.position.set(cx, 1.85, backZ + 0.22);
    backWall.add(cartonGroup);
  }

  const rosterBoard = createWhiteboard(1.5, 0.85, {
    title: opts.labels?.boardTitle ?? "SHIFT ROSTER",
    seed,
  });
  rosterBoard.position.set(-1.95, 0.96, backZ + 0.015);
  backWall.add(rosterBoard);

  const wallCalendar = createWallCalendar({
    width: 0.36,
    height: 0.48,
    title: "DUTY SCHEDULE",
    accentColor: accentHex,
    seed: seed + 17,
  });
  wallCalendar.position.set(-0.95, 1.62, backZ + 0.02);
  backWall.add(wallCalendar);

  let clockHandle: WallClockHandle | null = null;
  const clockBaseY = Math.min(height - 0.28, 2.42) - (opts.models?.clock ? 0.17 : 0);
  const clockObj = mountOrFallback(
    opts.models?.clock,
    { height: 0.34, position: [0, clockBaseY, backZ + 0.02], name: "StationClock" },
    () => {
      clockHandle = createWallClock({ radius: 0.17 });
      return clockHandle.group;
    },
  );
  backWall.add(clockObj);

  const cork = createCorkBoard(1.15, 0.85, { noteCount: 8, seed: seed + 5 });
  cork.position.set(-0.1, 0.96, backZ + 0.015);
  backWall.add(cork);

  const areaMap = createAreaMap({
    width: 1.25,
    height: 0.9,
    title: opts.labels?.mapTitle ?? `${stationTitle} — PRECINCT MAP`,
    map: opts.textures?.map,
    accentColor,
    seed: seed + 9,
  });
  areaMap.position.set(1.35, 0.96, backZ + 0.015);
  backWall.add(areaMap);

  const staffTv = createWallTV({
    width: 0.92,
    headline: "DISPATCH MONITOR",
    ticker: `${stationTitle} — UNIT STATUS ACTIVE`,
    emissiveIntensity: 0.85,
  });
  disposers.push(staffTv.dispose);
  staffTv.group.position.set(-1.95, Math.min(height - 0.34, 2.4), backZ + 0.03);
  backWall.add(staffTv.group);

  const crestTex = opts.textures?.crest ?? createProceduralCrestTexture(stationTitle, accentHex);
  if (!opts.textures?.crest) ownedTextures.add(crestTex);
  const crestPlaque = new THREE.Group();
  crestPlaque.name = "BackWallCrest";
  box(0.54, 0.54, 0.025, navyMat, [-0.27, -0.27, 0], crestPlaque);
  const crestFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.42, 0.42),
    new THREE.MeshStandardMaterial({ map: crestTex, transparent: true, alphaTest: 0.4, metalness: 0.55, roughness: 0.32 }),
  );
  crestFace.position.z = 0.028;
  crestPlaque.add(crestFace);
  crestPlaque.position.set(1.35, Math.min(height - 0.32, 2.4), backZ + 0.015);
  backWall.add(crestPlaque);
  group.add(backWall);

  const waitingZone = new THREE.Group();
  waitingZone.name = "WaitingZone";
  const waitZ = (counterZ + halfD) * 0.48;
  let waitingSeatY = 0.44;
  const hasCenterBench = depth >= 10.5 && width >= 11.0 && halfD - 1.1 - (waitZ + 1.1) >= 1.25;
  const benchPositions: [number, number, number][] = [
    [-halfW + 0.55, waitZ, Math.PI * 0.5],
    [halfW - 0.55, waitZ, -Math.PI * 0.5],
  ];
  if (hasCenterBench) {
    benchPositions.push([-2.4, waitZ + 1.1, Math.PI]);
  }
  benchPositions.forEach(([bx, bz, yaw], idx) => {
    const bench = mountOrFallback(
      opts.models?.beamSeats,
      { height: 0.82, position: [bx, 0, bz], yaw, name: `WaitingBench${idx}` },
      () => {
        const h = createBeamSeats({ seats: 3, seatY: 0.44 });
        disposers.push(h.dispose);
        waitingSeatY = h.seatY;
        return h.group;
      },
    );
    waitingZone.add(bench);
  });

  const cooler = createWaterCooler();
  cooler.position.set(halfW - 0.5, 0, halfD - 0.7);
  cooler.rotation.y = -Math.PI * 0.75;
  waitingZone.add(cooler);

  const aed = createAedCabinet({ label: "EMERGENCY AED" });
  aed.position.set(-halfW + 0.01, 1.05, counterZ + 0.25);
  aed.rotation.y = Math.PI * 0.5;
  waitingZone.add(aed);

  const umbrellas = createUmbrellaStand({ umbrellas: 3, seed });
  umbrellas.position.set(doorX1 + 0.65, 0, halfD - 0.45);
  waitingZone.add(umbrellas);

  const doorMat = createDoorMat({ width: 2.2, depth: 1.05 });
  doorMat.position.set(0, 0, halfD - 0.62);
  waitingZone.add(doorMat);

  const tactileMat = pbrPlastic({ color: "#caa024", roughness: 0.62, resolution: 64 });
  const primaryBayIdxForGuide = Math.min(1, counterHandle.bays.length - 1);
  const guideX = counterHandle.bays[primaryBayIdxForGuide]?.centerX ?? 0;
  const guideZ0 = counterZ + 0.85;
  const guideZ1 = halfD - 1.15;
  if (guideZ1 > guideZ0 + 0.1) {
    box(0.32, 0.004, guideZ1 - guideZ0, tactileMat, [guideX - 0.16, 0, guideZ0], waitingZone);
  }

  const writing = createWritingDesk({ title: "FORMS & APPLICATIONS", accentColor, seed });
  writing.position.set(-halfW + 1.9, 0, halfD - 0.95);
  writing.rotation.y = Math.PI;
  waitingZone.add(writing);

  const ticketKiosk = createTicketMachine({
    title: "QUEUE NUMBER",
    ticketNumber: "047",
    prompt: "SELECT SERVICE",
    footer: "PLEASE TAKE A NUMBER",
    accentColor,
  });
  ticketKiosk.position.set(counterW * 0.5 + 0.55, 0, counterZ + 0.35);
  waitingZone.add(ticketKiosk);

  const guide = createGuideStand({
    title: opts.labels?.directoryTitle ?? "DIRECTORY",
    items: opts.labels?.directoryItems ?? [
      { label: bayLabels[0] ?? "RECEPTION", badge: "1" },
      { label: bayLabels[1] ?? "INQUIRIES", badge: "2" },
      { label: bayLabels[2] ?? "REPORTS", badge: "3" },
      { label: "PUBLIC ASSISTANCE", badge: "4" },
    ],
    accentColor,
  });
  guide.position.set(1.6, 0, halfD - 1.55);
  guide.rotation.y = -0.35;
  waitingZone.add(guide);

  const rack = createLeafletRack({ tiers: 3, columns: 3, seed });
  if (waitZ - 0.95 - (counterZ + 0.55) >= 0.68) {
    rack.position.set(halfW - 0.48, 0, counterZ + 0.92);
    rack.rotation.y = -Math.PI * 0.5;
  } else {
    rack.position.set(Math.min(halfW - 1.38, Math.max(doorX1 + 1.35, halfW * 0.64)), 0, halfD - 0.42);
    rack.rotation.y = Math.PI;
  }
  waitingZone.add(rack);

  const tvHandle = createWallTV({
    width: 0.92,
    headline: opts.labels?.tvHeadline ?? "CIVIC BULLETIN",
    ticker: opts.labels?.tvTicker ?? `${stationTitle} — PUBLIC SERVICE COUNTERS OPEN`,
    emissiveIntensity: 0.9,
  });
  disposers.push(tvHandle.dispose);
  tvHandle.group.position.set(halfW - 0.02, Math.min(height - 0.36, 2.25), waitZ);
  tvHandle.group.rotation.y = -Math.PI * 0.5;
  waitingZone.add(tvHandle.group);

  const boardBackingMat = pbrFabric({ color: "#9c8364", roughness: 0.9, resolution: 64 });
  const westBoard = createFramedPosterBoard(
    "WestPosterBoard",
    [
      ["PUBLIC SAFETY", "COMMUNITY WATCH", "#284478", opts.textures?.posters?.[0]],
      ["TRAFFIC ALERT", "PEDESTRIAN PRIORITY", "#2f6c42", opts.textures?.posters?.[1]],
      ["CYBER NOTICE", "VERIFY BEFORE SENDING", "#9e2e28", opts.textures?.posters?.[2]],
    ],
    stationTitle,
    frameMat,
    boardBackingMat,
    seed + 30,
  );
  westBoard.rotation.y = Math.PI * 0.5;
  westBoard.position.set(-halfW + 0.02, 1.5, waitZ);
  waitingZone.add(westBoard);

  const eastBoard = createFramedPosterBoard(
    "EastPosterBoard",
    [
      ["LOST & FOUND", "PROPERTY DESK", "#284478", undefined],
      ["EMERGENCY", "REPORT IMMEDIATELY", "#9e2e28", undefined],
      ["RECORDS", "PERMIT & ID OFFICE", "#3a4c64", undefined],
    ],
    stationTitle,
    frameMat,
    boardBackingMat,
    seed + 36,
  );
  eastBoard.rotation.y = -Math.PI * 0.5;
  eastBoard.position.set(halfW - 0.02, 1.5, counterZ + 1.55);
  waitingZone.add(eastBoard);

  const plantLobby = mountOrFallback(
    opts.models?.plant,
    { height: 1.4, position: [-halfW + 0.55, 0, halfD - 0.55], name: "LobbyPlant" },
    () => createPottedPlant({ height: 1.4, style: "ficus", seed: seed + 41 }),
  );
  waitingZone.add(plantLobby);
  group.add(waitingZone);

  const exterior = new THREE.Group();
  exterior.name = "Exterior";
  const exteriorEmissives: THREE.MeshStandardMaterial[] = [];
  let flagHandle: FlagMountHandle | null = null;
  let buildingTopY = height;

  if (hasExterior) {
    const extGranite = graniteMat!;
    const courtDepth = 5.4;
    box(width + 2.0, 0.04, courtDepth, extGranite, [-halfW - 1.0, -0.04, halfD], exterior);

    box(0.32, 0.004, courtDepth - 0.6, tactileMat, [-0.16, 0, halfD + 0.3], exterior);

    box(0.42, height, 0.34, extGranite, [-halfW - 0.22, 0, halfD - 0.18], exterior);
    box(0.42, height, 0.34, extGranite, [halfW - 0.2, 0, halfD - 0.18], exterior);
    box(width + 0.84, 0.35, 0.38, extGranite, [-halfW - 0.42, height, halfD - 0.2], exterior);

    const upperBaseY = height + 0.35;
    buildingTopY = Math.max(height, 6.5);
    if (storeys > 1) {
      const upperGroup = new THREE.Group();
      upperGroup.name = "UpperStoreys";
      const facadeMat = pbrConcrete({ color: "#c8c4bc", roughness: 0.72, repeat: [6, 3], resolution: 128 });
      const winBandMat = pbrPaintedMetal({ color: "#323c48", roughness: 0.18, metalness: 0.45, resolution: 128 });
      const floorH = 3.1;
      const upperTotalH = (storeys - 1) * floorH;
      const winH = 1.45;
      const spandrelH = floorH - winH;
      const bW = width + 0.84;
      const bD = depth + 0.4;
      const bX0 = -halfW - 0.42;
      const bZ0 = -halfD - 0.22;

      for (let fl = 0; fl < storeys - 1; fl++) {
        const fy = upperBaseY + fl * floorH;
        box(bW, spandrelH, bD, facadeMat, [bX0, fy, bZ0], upperGroup);
        box(bW - 0.32, winH, bD - 0.28, winBandMat, [bX0 + 0.16, fy + spandrelH, bZ0 + 0.14], upperGroup);
      }

      const bayCols = Math.max(3, Math.round(bW / 2.6));
      for (let i = 0; i <= bayCols; i++) {
        const px = bX0 + (i * bW) / bayCols - 0.14;
        box(0.28, upperTotalH, 0.24, facadeMat, [px, upperBaseY, halfD + 0.04], upperGroup);
      }

      const roofY = upperBaseY + upperTotalH;
      box(bW, 0.35, bD, facadeMat, [bX0, roofY, bZ0], upperGroup);
      box(bW + 0.12, 0.16, bD + 0.12, extGranite, [bX0 - 0.06, roofY + 0.35, bZ0 - 0.06], upperGroup);

      const parapetTop = roofY + 0.51;
      box(2.2, 0.85, 1.6, frameMat, [-2.4, parapetTop, -1.6], upperGroup);
      box(1.4, 0.65, 1.2, frameMat, [1.2, parapetTop, -1.2], upperGroup);
      box(0.08, 2.4, 0.08, frameMat, [0.4, parapetTop, -0.5], upperGroup);
      box(1.1, 0.05, 0.05, frameMat, [-0.11, parapetTop + 2.0, -0.5], upperGroup);
      box(0.75, 0.04, 0.04, frameMat, [0.065, parapetTop + 1.55, -0.5], upperGroup);

      exterior.add(shadowed(upperGroup));
      buildingTopY = parapetTop + 2.45;
    }

    const canopyD = 4.2;
    const canopyW = Math.min(8.4, width * 0.65);
    const canopyH = 0.44;
    const canopyY = Math.max(doorH + 0.08, height - 0.12);
    box(canopyW, canopyH, canopyD, navyMat, [-canopyW * 0.5, canopyY, halfD], exterior);

    const canopyUnder = pbrPaintedMetal({ color: "#d2d0c8", roughness: 0.44, metalness: 0.22, resolution: 64 });
    box(canopyW - 0.1, 0.02, canopyD - 0.1, canopyUnder, [-(canopyW - 0.1) * 0.5, canopyY - 0.02, halfD + 0.05], exterior);

    const downMat = new THREE.MeshStandardMaterial({
      color: "#d4d2ca",
      emissive: "#fff2dc",
      emissiveIntensity: 1.8,
      roughness: 0.3,
    });
    exteriorEmissives.push(downMat);
    const discGeo = new THREE.CircleGeometry(0.085, 18).rotateX(Math.PI * 0.5);
    for (const dx of [-canopyW * 0.3, 0, canopyW * 0.3]) {
      for (const dz of [halfD + 1.2, halfD + 3.0]) {
        const d = new THREE.Mesh(discGeo, downMat);
        d.position.set(dx, canopyY - 0.024, dz);
        exterior.add(d);
      }
    }

    const emblemSize = Math.min(0.46, canopyH * 0.85);
    const emblem = new THREE.Mesh(
      new THREE.PlaneGeometry(emblemSize, emblemSize),
      new THREE.MeshStandardMaterial({ map: crestTex, transparent: true, alphaTest: 0.4, metalness: 0.6, roughness: 0.32 }),
    );
    emblem.position.set(-canopyW * 0.34, canopyY + canopyH * 0.5, halfD + canopyD + 0.01);
    exterior.add(emblem);

    const fasciaTex = markOwnedTexture(
      createCanvasTexture(
        canopyW * 0.65,
        canopyH * 0.72,
        (ctx, cw, ch) => {
          ctx.clearRect(0, 0, cw, ch);
          ctx.fillStyle = "#d4b054";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.font = `bold ${Math.round(Math.min(ch * 0.62, (cw * 0.9) / Math.max(1, stationTitle.length) * 1.4))}px sans-serif`;
          ctx.fillText(stationTitle, cw * 0.5, ch * 0.52);
        },
        { pxPerM: 220, maxPx: 512 },
      ),
    );
    ownedTextures.add(fasciaTex);
    const fascia = new THREE.Mesh(
      new THREE.PlaneGeometry(canopyW * 0.65, canopyH * 0.72),
      new THREE.MeshStandardMaterial({ map: fasciaTex, transparent: true, alphaTest: 0.25, metalness: 0.8, roughness: 0.28 }),
    );
    fascia.position.set(0.25, canopyY + canopyH * 0.5, halfD + canopyD + 0.012);
    exterior.add(fascia);

    const redLampMat = new THREE.MeshStandardMaterial({
      color: "#b8241e",
      emissive: "#ff2e1c",
      emissiveIntensity: 2.0,
      roughness: 0.3,
    });
    for (const sx of [-1, 1] as const) {
      const colX = sx * (canopyW * 0.5 - 0.5);
      const colZ = halfD + canopyD - 0.5;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, canopyY, 24), extGranite);
      col.position.set(colX, canopyY * 0.5, colZ);
      const globe = new THREE.Mesh(new THREE.SphereGeometry(0.14, 18, 12), redLampMat);
      globe.name = sx < 0 ? "PoliceRedGlobeL" : "PoliceRedGlobeR";
      globe.position.set(colX, Math.min(canopyY - 0.35, 2.75), colZ + 0.45);
      box(0.05, 0.05, 0.32, frameMat, [colX - 0.025, globe.position.y - 0.025, colZ + 0.14], exterior);
      exterior.add(col, globe);

      const planterX = sx * (canopyW * 0.5 + 1.1);
      const planterObj = mountOrFallback(
        opts.models?.planterBox,
        { height: 0.5, position: [planterX, 0, halfD + 0.75], name: `PlanterBox${sx > 0 ? "R" : "L"}` },
        () => box(1.4, 0.5, 0.65, extGranite, [-0.7, 0, -0.325]),
      );
      const shrubObj = mountOrFallback(
        opts.models?.shrub,
        { height: 0.75, position: [planterX, 0.45, halfD + 0.75], name: `Shrub${sx > 0 ? "R" : "L"}` },
        () => createPottedPlant({ height: 0.75, style: "compact", seed: seed + (sx > 0 ? 50 : 60) }),
      );
      exterior.add(planterObj, shrubObj);
    }

    const doorPlantXs = [doorX0 - 0.45, doorX1 + 0.45, doorX1 + 1.05];
    doorPlantXs.forEach((px, idx) => {
      const doorPlant = mountOrFallback(
        opts.models?.doorPlant,
        { height: 0.95, position: [px, 0, halfD + 0.42], yaw: idx * 0.9, name: `EntrancePlant${idx}` },
        () => createPottedPlant({ height: 0.95, style: "compact", seed: seed + 70 + (idx % 2) }),
      );
      exterior.add(doorPlant);
    });

    const noticeBoardHandle = createNoticeBoard({
      width: 1.35,
      height: 0.9,
      title: `${stationTitle} NOTICES`,
      rows: 1,
      cols: 2,
      frameColor: accentHex,
      seed: seed + 80,
    });
    disposers.push(noticeBoardHandle.dispose);
    noticeBoardHandle.group.name = "ExteriorNoticeBoard";
    noticeBoardHandle.group.position.set(Math.min(canopyW * 0.5 + 0.5, halfW - 1.2), 0, halfD + 2.4);
    noticeBoardHandle.group.rotation.y = -0.25;
    exterior.add(noticeBoardHandle.group);

    const namePillarHandle = createMonumentSign({
      style: "stone-pillar",
      title: stationTitle,
      width: 0.68,
      height: 1.75,
      seed: seed + 82,
    });
    disposers.push(namePillarHandle.dispose);
    namePillarHandle.group.name = "NamePillar";
    namePillarHandle.group.position.set(Math.min(canopyW * 0.5 + 0.4, halfW - 0.6), 0, halfD + 4.4);
    namePillarHandle.group.rotation.y = -0.18;
    exterior.add(namePillarHandle.group);

    flagHandle = createMastFlag(new THREE.Vector3(-canopyW * 0.5 - 1.2, 0, halfD + 3.2), {
      poleHeight: 6.5,
      width: 1.5,
      height: 1.0,
      draw: (ctx, cw, ch) => {
        ctx.fillStyle = accentHex;
        ctx.fillRect(0, 0, cw, ch);
        ctx.fillStyle = "#d4d2ca";
        ctx.fillRect(0, ch * 0.42, cw, ch * 0.16);
      },
    });
    disposers.push(flagHandle.dispose);
    exterior.add(flagHandle.group);

    const aFrame = createAFrameSign({
      title: opts.labels?.aFrameTitle ?? "PUBLIC NOTICE",
      subtitle: opts.labels?.aFrameSubtitle ?? "GENERAL INQUIRIES AT RECEPTION",
    });
    aFrame.position.set(Math.min(1.45, canopyW * 0.5 - 0.85), 0, halfD + 1.95);
    aFrame.rotation.y = -0.35;
    exterior.add(aFrame);

    if (opts.models?.vendingMachine) {
      exterior.add(
        mountOrFallback(opts.models.vendingMachine, { height: 1.83, position: [halfW - 0.8, 0, halfD + 0.55], name: "VendingMachine" }, () => new THREE.Group()),
      );
    }
    if (opts.models?.bicycle) {
      exterior.add(
        mountOrFallback(opts.models.bicycle, { height: 1.0, position: [-halfW + 0.8, 0, halfD + 0.8], yaw: 0.4, name: "PatrolBicycle" }, () => new THREE.Group()),
      );
    }
    if (opts.models?.patrolCar) {
      exterior.add(
        mountOrFallback(
          opts.models.patrolCar,
          { height: 1.55, position: [-canopyW * 0.5 - 1.4, 0, halfD + 4.6], yaw: 1.25, name: "PatrolCar" },
          () => new THREE.Group(),
        ),
      );
    }
    if (opts.models?.streetTree) {
      exterior.add(
        mountOrFallback(opts.models.streetTree, { height: 5.5, position: [halfW + 0.4, 0, halfD + 4.2], name: "StreetTree" }, () => new THREE.Group()),
      );
    }
  }
  group.add(exterior);

  const restMap = new Map<THREE.Object3D, { pos: THREE.Vector3; rot: THREE.Euler }>();
  for (const item of joltItems) {
    restMap.set(item, { pos: item.position.clone(), rot: item.rotation.clone() });
  }

  const ceilingTroffers: THREE.MeshStandardMaterial[] = [];
  ceilingHandle.group.traverse((o) => {
    if (
      o instanceof THREE.Mesh &&
      o.material instanceof THREE.MeshStandardMaterial &&
      o.material.emissive.getHex() > 0 &&
      o.material.emissiveIntensity > 0
    ) {
      ceilingTroffers.push(o.material);
    }
  });

  const setDaylight = (day01: number): void => {
    const day = Math.max(0, Math.min(1, Number.isFinite(day01) ? day01 : 0));
    glassMat.opacity = 0.08 + 0.1 * day;
    for (const m of ceilingTroffers) {
      m.emissiveIntensity = 1.4 * (1 - 0.45 * day);
    }
    for (const m of exteriorEmissives) {
      m.emissiveIntensity = 1.8 * (1 - 0.75 * day);
    }
  };
  setDaylight(opts.daylight ?? 0.5);

  const update = (t: number): void => {
    if (clockHandle) {
      clockHandle.setTime(14, 32, t);
    }
    if (flagHandle) {
      flagHandle.wave(t);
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
        { index: i, seed, duration: 1.1, hopHeight: 0.038, rattleAmp: 0.012, yawAmp: 0.065, rockAmp: 0.045 },
        elapsed,
        joltSample,
      );
      item.position.set(rest.pos.x + s.offset[0], rest.pos.y + s.offset[1], rest.pos.z + s.offset[2]);
      item.rotation.set(rest.rot.x + s.rockRad, rest.rot.y + s.yawRad, rest.rot.z + s.rollRad);
    }
  };

  const lobbyBounds = new THREE.Box3(
    new THREE.Vector3(-halfW, 0, -halfD),
    new THREE.Vector3(halfW, height, halfD),
  );
  const fullBounds = new THREE.Box3(
    new THREE.Vector3(-halfW - (hasExterior ? 1.0 : 0), 0, -halfD - (hasExterior && storeys > 1 ? 0.42 : 0)),
    new THREE.Vector3(halfW + (hasExterior ? 1.0 : 0), buildingTopY, halfD + (hasExterior ? 5.4 : 0)),
  );

  const primaryBay = counterHandle.bays[primaryBayIdx]!;
  const firstSeat = deskSeats[0] ?? { pos: new THREE.Vector3(0, 0, deskZoneZ0 - 0.7), yaw: 0, seatY: 0.46 };

  const anchors: Record<PoliceStationAnchor, SetAnchor> = {
    guardSpot: { pos: new THREE.Vector3(1.85, 0, halfD + (hasExterior ? 1.15 : -0.35)), yaw: 0 },
    entrance: { pos: new THREE.Vector3(0, 0, halfD + 0.05), yaw: Math.PI },
    counterWindow: { pos: new THREE.Vector3(primaryBay.centerX, 0, counterZ + primaryBay.visitorZ), yaw: Math.PI },
    waitingSeat: hasCenterBench
      ? { pos: new THREE.Vector3(-2.4, 0, waitZ + 1.1), yaw: Math.PI, seatY: waitingSeatY }
      : { pos: new THREE.Vector3(-halfW + 0.55, 0, waitZ), yaw: Math.PI * 0.5, seatY: waitingSeatY },
    officerDesk0: { pos: firstSeat.pos.clone(), yaw: firstSeat.yaw, seatY: firstSeat.seatY },
    lobbyCenter: { pos: new THREE.Vector3(0, 0, (counterZ + halfD) * 0.5), yaw: Math.PI },
  };

  const giSpec: SetGiSpec = {
    bounds: lobbyBounds,
    floorY: 0,
    ceilingY: height,
    ceilingColor: "#d0cdc5",
    floorColor: "#b6b4ac",
    probePos: new THREE.Vector3(0, 1.5, 0),
    spacing: 1.8,
  };

  const recommendedLights: readonly SetLightHint[] = [
    {
      name: "LobbyCeilingBankFront",
      kind: "area",
      pos: new THREE.Vector3(0, height - 0.12, (counterZ + halfD) * 0.5),
      target: new THREE.Vector3(0, 0, (counterZ + halfD) * 0.5),
      color: "#eef3ff",
      intensity: 2.4,
      nightIntensity: 2.8,
      size: [width * 0.55, depth * 0.35],
    },
    {
      name: "LobbyCeilingBankRear",
      kind: "area",
      pos: new THREE.Vector3(0, height - 0.12, (counterZ - halfD) * 0.5),
      target: new THREE.Vector3(0, 0, (counterZ - halfD) * 0.5),
      color: "#eef3ff",
      intensity: 2.2,
      nightIntensity: 2.6,
      size: [width * 0.6, depth * 0.35],
    },
    {
      name: "CounterKeySpot",
      kind: "spot",
      pos: new THREE.Vector3(0, height - 0.15, counterZ + 1.1),
      target: new THREE.Vector3(0, counterY, counterZ),
      color: "#f4f7ff",
      intensity: 2.0,
      nightIntensity: 2.5,
      angle: 0.72,
      castShadow: true,
    },
  ];

  const parts: Record<PoliceStationPart, THREE.Object3D> = {
    shell,
    ceiling: ceilingHandle.group,
    ceilingServices,
    counter: counterHandle.group,
    counterClutter,
    desks,
    waitingZone,
    backWall,
    exterior,
  };

  const dispose = (): void => {
    for (const fn of disposers) fn();
    disposeObject3D(group, { skipMaterials, ownedTextures });
  };

  return {
    group,
    bounds: fullBounds,
    anchors,
    giSpec,
    recommendedLights,
    parts,
    deskSeats,
    update,
    jolt,
    setDaylight,
    dispose,
  };
}
