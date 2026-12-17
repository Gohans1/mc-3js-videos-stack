import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { metreBox } from "film-stage/assets";
import { createCanvasTexture, createPaperSheet, drawPaperGrain, drawTextLines, type CanvasDraw } from "film-stage/canvas";
import { box } from "film-stage/set-kit";
import { clearGlass } from "film-stage/surfaces";

import {
  borrowPbrDetailMaps,
  pbrCardboard,
  pbrCeramic,
  pbrFabric,
  pbrLeather,
  pbrMetal,
  pbrPaintedMetal,
  pbrPaper,
  pbrPlaster,
  pbrPlastic,
  pbrRubber,
  pbrWood,
} from "./materials";
import {
  createRng,
  disposeObject3D,
  plainMaterial,
  markOwnedTexture,
  shadowed,
  sharedBoxGeometry,
} from "./shared";

function ownedCanvasTexture(...args: Parameters<typeof createCanvasTexture>): THREE.CanvasTexture {
  return markOwnedTexture(createCanvasTexture(...args));
}

function ownedPaperSheet(...args: Parameters<typeof createPaperSheet>): THREE.Mesh {
  const mesh = createPaperSheet(...args);
  const mat = mesh.material as THREE.MeshStandardMaterial;
  if (mat.map) markOwnedTexture(mat.map);
  if (mat.emissiveMap) markOwnedTexture(mat.emissiveMap);
  return mesh;
}

export interface VenetianBlindsOptions {
  color?: THREE.ColorRepresentation;
  tiltRad?: number;
  pitch?: number;
  slatDepth?: number;
  slatThickness?: number;
}

export interface VenetianBlindsBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  drop: number;
  slatCount: number;
  stackTopY: number;
  stackBottomY: number;
}

export interface VenetianBlindsGroup extends THREE.Group {
  slatDepth: number;
  slatThickness: number;
  slatPitch: number;
  tiltRad: number;
  windowBounds: VenetianBlindsBounds;
}

type Vec3Like = THREE.Vector3 | readonly [number, number, number];

function readVec3Like(v: Vec3Like): [number, number, number] {
  if (Array.isArray(v)) return [v[0], v[1], v[2]];
  const vec = v as THREE.Vector3;
  return [vec.x, vec.y, vec.z];
}

export function computeBlindHalfProjY(
  slatDepth: number,
  slatThickness: number,
  tiltRad: number,
  sunDir: Vec3Like,
  winNormal: Vec3Like,
  inwardNormal = false,
): number {
  const [rawSx, rawSy, rawSz] = readVec3Like(sunDir);
  const sLen = Math.hypot(rawSx, rawSy, rawSz) || 1;
  const sx = rawSx / sLen;
  const sy = rawSy / sLen;
  const sz = rawSz / sLen;

  const [rawNx, rawNy, rawNz] = readVec3Like(winNormal);
  const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;
  const nx = rawNx / nLen;
  const ny = rawNy / nLen;
  const nz = rawNz / nLen;

  const sunDotWin = sx * nx + sy * ny + sz * nz;
  const denom = (sunDotWin >= 0 ? 1 : -1) * Math.max(Math.abs(sunDotWin), 1e-3);
  const alpha = sy / denom;
  const tiltSign = inwardNormal ? 1 : -1;
  const s = Math.sin(tiltRad);
  const c = Math.cos(tiltRad);

  return (
    0.5 *
    (slatDepth * Math.abs(s - tiltSign * alpha * c) +
      slatThickness * Math.abs(c + tiltSign * alpha * s))
  );
}

export interface TiledCeilingOptions {
  tileSize?: number;
  lightEvery?: readonly [number, number];
  lightIntensity?: number;
  seed?: number;
}

export interface ExitSignOptions {
  drop?: number;
  label?: string;
  emissiveIntensity?: number;
}

export interface WhiteboardOptions {
  draw?: CanvasDraw;
  title?: string;
  rows?: readonly string[];
  seed?: number;
}

export interface CorkBoardOptions {
  noteCount?: number;
  seed?: number;
  colors?: readonly string[];
}

export interface NameplateOptions {
  font?: string;
  woodColor?: THREE.ColorRepresentation;
  plateColor?: THREE.ColorRepresentation;
}

export interface BinderCabinetOptions {
  width?: number;
  height?: number;
  depth?: number;
  seed?: number;
  color?: THREE.ColorRepresentation;
}

export interface BookcaseOptions {
  width?: number;
  height?: number;
  depth?: number;
  shelves?: number;
  filled?: boolean;
  seed?: number;
  woodColor?: THREE.ColorRepresentation;
}

export interface OfficeSafeOptions {
  width?: number;
  height?: number;
  depth?: number;
  color?: THREE.ColorRepresentation;
}

export interface FloorLampOptions {
  height?: number;
  shadeEmissive?: number;
  metalColor?: THREE.ColorRepresentation;
  shadeColor?: THREE.ColorRepresentation;
}

export interface PaperStackOptions {
  width?: number;
  depth?: number;
  height?: number;
  layers?: number;
  seed?: number;
  title?: string;
  topDraw?: CanvasDraw;
}

export interface PenStandOptions {
  color?: THREE.ColorRepresentation;
  penColor?: THREE.ColorRepresentation;
}

export interface LetterTrayOptions {
  seed?: number;
  color?: THREE.ColorRepresentation;
}

export interface MugOptions {
  color?: THREE.ColorRepresentation;
  liquidColor?: THREE.ColorRepresentation;
}

export interface TissueBoxOptions {
  color?: THREE.ColorRepresentation;
}

export interface WaterCoolerOptions {
  color?: THREE.ColorRepresentation;
  bottleColor?: THREE.ColorRepresentation;
}

export interface ShredderOptions {
  color?: THREE.ColorRepresentation;
}

export interface ServiceBellOptions {
  radius?: number;
  baseColor?: THREE.ColorRepresentation;
  domeColor?: THREE.ColorRepresentation;
}

export interface ServiceBellHandle {
  group: THREE.Group;
  ring: (elapsed: number) => void;
}

function drawCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  font = "sans-serif",
  weight = "bold",
): void {
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${weight} ${Math.round(size)}px ${font}`;
  ctx.fillText(text, x, y);
}

export function createVenetianBlinds(
  width: number,
  drop: number,
  opts: VenetianBlindsOptions = {},
): VenetianBlindsGroup {
  const group = new THREE.Group() as VenetianBlindsGroup;
  group.name = "VenetianBlinds";
  const pitch = opts.pitch ?? 0.022;
  const tiltRad = opts.tiltRad ?? 0.55;
  const slatDepth = opts.slatDepth ?? 0.025;
  const slatThickness = opts.slatThickness ?? 0.0008;
  const count = Math.max(1, Math.floor((drop - 0.04) / pitch));
  const slatMat = pbrPaintedMetal({
    color: opts.color ?? "#bab4a8",
    roughness: 0.42,
    metalness: 0.25,
    resolution: 64,
  });
  const slat = new THREE.InstancedMesh(
    new THREE.BoxGeometry(Math.max(0.04, width - 0.02), slatThickness, slatDepth),
    slatMat,
    count,
  );
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), tiltRad);
  const scale = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  const stackTopY = -0.05;
  for (let i = 0; i < count; i++) {
    pos.set(0, stackTopY - i * pitch, 0);
    matrix.compose(pos, quat, scale);
    slat.setMatrixAt(i, matrix);
  }
  slat.instanceMatrix.needsUpdate = true;
  slat.castShadow = true;
  slat.receiveShadow = true;
  group.add(slat);

  const rail = pbrPaintedMetal({ color: "#b2aca0", roughness: 0.38, metalness: 0.3, resolution: 64 });
  box(width, 0.035, 0.045, rail, [-width * 0.5, -0.035, -0.0225], group);
  box(Math.max(0.04, width - 0.02), 0.018, 0.03, rail, [-width * 0.5 + 0.01, -drop, -0.015], group);

  const cordMat = pbrFabric({ color: "#9c968a", roughness: 0.88, resolution: 64 });
  for (const x of [-width * 0.32, width * 0.32]) {
    box(0.0025, drop - 0.02, 0.0025, cordMat, [x, -drop, 0.008], group);
  }
  const wandMat = pbrPlastic({ color: "#c4c0b6", roughness: 0.32, resolution: 64 });
  const wand = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, Math.min(0.65, drop * 0.65), 8), wandMat);
  wand.position.set(width * 0.44, -Math.min(0.65, drop * 0.65) * 0.5 - 0.035, 0.022);
  group.add(wand);

  const windowBounds: VenetianBlindsBounds = {
    minX: -width * 0.5,
    maxX: width * 0.5,
    minY: -drop,
    maxY: 0,
    width,
    drop,
    slatCount: count,
    stackTopY,
    stackBottomY: stackTopY - (count - 1) * pitch,
  };
  group.slatDepth = slatDepth;
  group.slatThickness = slatThickness;
  group.slatPitch = pitch;
  group.tiltRad = tiltRad;
  group.windowBounds = windowBounds;
  group.userData.blinds = {
    slatDepth,
    slatThickness,
    slatPitch: pitch,
    tiltRad,
    windowBounds,
  };
  return group;
}

export function createTiledCeiling(
  width: number,
  depth: number,
  opts: TiledCeilingOptions = {},
): THREE.Group {
  const group = new THREE.Group();
  group.name = "TiledCeiling";
  const tileSize = opts.tileSize ?? 0.6;
  const rand = createRng(opts.seed ?? 1);
  const tile = ownedCanvasTexture(
    tileSize,
    tileSize,
    (ctx, w, h) => {
      ctx.fillStyle = "#cbc9c2";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 600; i++) {
        ctx.fillStyle = `rgba(82,80,72,${0.09 + rand() * 0.14})`;
        ctx.fillRect(rand() * w, rand() * h, 1 + rand() * 5, 1 + rand() * 2);
      }
      ctx.strokeStyle = "#adaaa2";
      ctx.lineWidth = 4;
      ctx.strokeRect(0, 0, w, h);
    },
    { pxPerM: 600, repeat: [width / tileSize, depth / tileSize] },
  );

  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({ map: tile, roughness: 0.92 }),
  );
  board.rotation.x = Math.PI * 0.5;
  board.receiveShadow = true;
  group.add(board);

  const [stepX, stepZ] = opts.lightEvery ?? [4, 4];
  const pitchX = Math.max(tileSize, stepX * tileSize);
  const pitchZ = Math.max(tileSize, stepZ * tileSize);
  const tubeMat = new THREE.MeshStandardMaterial({
    color: "#d4d4cf",
    emissive: "#fff4e2",
    emissiveIntensity: Math.min(1.8, opts.lightIntensity ?? 1.6),
    roughness: 0.35,
  });
  const frameMat = pbrPaintedMetal({ color: "#b6b5ae", roughness: 0.42, metalness: 0.25, resolution: 64 });

  const countX = Math.max(1, Math.floor(width / pitchX));
  const countZ = Math.max(1, Math.floor(depth / pitchZ));
  for (let iz = 0; iz < countZ; iz++) {
    const z = (iz - (countZ - 1) * 0.5) * pitchZ;
    for (let ix = 0; ix < countX; ix++) {
      const x = (ix - (countX - 1) * 0.5) * pitchX;
      box(1.2, 0.02, 0.34, frameMat, [x - 0.6, -0.02, z - 0.17], group);
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.14, 0.28), tubeMat);
      glow.rotation.x = Math.PI * 0.5;
      glow.position.set(x, -0.021, z);
      group.add(glow);
    }
  }
  return group;
}

export function createCeilingCassette(size = 0.95): THREE.Group {
  const group = new THREE.Group();
  group.name = "CeilingCassette";
  const bodyMat = pbrPaintedMetal({ color: "#d2d0c8", roughness: 0.44, resolution: 64 });
  box(size, 0.035, size, bodyMat, [-size * 0.5, -0.035, -size * 0.5], group);

  const intakeSize = size * 0.58;
  const grille = ownedCanvasTexture(
    intakeSize,
    intakeSize,
    (ctx, w, h) => {
      ctx.fillStyle = "#cbc9c2";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#8a8882";
      for (let i = 0; i < 24; i++) {
        ctx.fillRect(0, (i + 0.3) * (h / 24), w, h / 48);
      }
    },
    { pxPerM: 320, maxPx: 128 },
  );
  const intake = new THREE.Mesh(
    new THREE.PlaneGeometry(intakeSize, intakeSize),
    new THREE.MeshStandardMaterial({ map: grille, roughness: 0.78 }),
  );
  intake.rotation.x = Math.PI * 0.5;
  intake.position.y = -0.0365;
  group.add(intake);

  const slot = pbrPlastic({ color: "#2c2e32", roughness: 0.48, resolution: 64 });
  for (let k = 0; k < 4; k++) {
    const louvre = new THREE.Group();
    box(size * 0.65, 0.004, 0.08, slot, [-size * 0.325, -0.039, size * 0.5 - 0.14], louvre);
    box(size * 0.63, 0.006, 0.05, bodyMat, [-size * 0.315, -0.05, size * 0.5 - 0.13], louvre);
    louvre.rotation.y = (k * Math.PI) * 0.5;
    group.add(louvre);
  }
  return shadowed(group);
}

export function createSmokeDetector(): THREE.Group {
  const group = new THREE.Group();
  group.name = "SmokeDetector";
  const bodyMat = pbrPlastic({ color: "#d2d0c8", roughness: 0.48, resolution: 64 });
  const ventMat = pbrPlastic({ color: "#2c2e32", roughness: 0.58, resolution: 64 });
  const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.035, 24), bodyMat);
  puck.position.y = -0.0175;
  const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.045, 0.008, 24), ventMat);
  vent.position.y = -0.034;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.036, 0.006, 24), bodyMat);
  cap.position.y = -0.037;
  group.add(puck, vent, cap);

  const led = new THREE.Mesh(
    new THREE.SphereGeometry(0.0045, 8, 6),
    new THREE.MeshStandardMaterial({ color: "#b02828", emissive: "#ff2818", emissiveIntensity: 1.6 }),
  );
  led.position.set(0.044, -0.035, 0);
  group.add(led);
  return shadowed(group);
}

export function createSprinkler(): THREE.Group {
  const group = new THREE.Group();
  group.name = "Sprinkler";
  const chrome = pbrMetal({ color: "#b6bcc4", roughness: 0.22, metalness: 0.92, resolution: 64 });
  const escutcheon = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.012, 18), chrome);
  escutcheon.position.y = -0.006;
  const drop = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.014, 0.036, 12), chrome);
  drop.position.y = -0.024;
  const bulb = new THREE.Mesh(
    new THREE.CylinderGeometry(0.003, 0.003, 0.016, 8),
    plainMaterial("#a82828", 0.22),
  );
  bulb.position.y = -0.034;
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.003, 14), chrome);
  plate.position.y = -0.045;
  group.add(escutcheon, drop, bulb, plate);
  return shadowed(group);
}

export function createDomeCamera(): THREE.Group {
  const group = new THREE.Group();
  group.name = "DomeCamera";
  const ringMat = pbrPlastic({ color: "#d2d0c8", roughness: 0.48, resolution: 64 });
  const trimMat = pbrPlastic({ color: "#2c2e32", roughness: 0.44, resolution: 64 });
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.092, 0.024, 28), ringMat);
  ring.position.y = -0.012;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.076, 0.006, 28), trimMat);
  collar.position.y = -0.025;
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.07, 24, 12, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
    new THREE.MeshPhysicalMaterial({
      color: "#282a2e",
      roughness: 0.16,
      metalness: 0.15,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
    }),
  );
  dome.position.y = -0.026;
  group.add(ring, collar, dome);
  return shadowed(group);
}

export function createCeilingSpeaker(): THREE.Group {
  const group = new THREE.Group();
  group.name = "CeilingSpeaker";
  const bezel = new THREE.Mesh(
    new THREE.TorusGeometry(0.098, 0.005, 8, 28).rotateX(Math.PI * 0.5),
    pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 }),
  );
  bezel.position.y = -0.004;
  const face = ownedPaperSheet(
    0.2,
    0.2,
    (ctx, w, h) => {
      ctx.fillStyle = "#cbc9c2";
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, w * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#484a4e";
      for (let y = 0.15; y < 0.86; y += 0.055) {
        for (let x = 0.15; x < 0.86; x += 0.055) {
          if (Math.hypot(x - 0.5, y - 0.5) < 0.36) {
            ctx.beginPath();
            ctx.arc(x * w, y * h, w * 0.012, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    },
    { roughness: 0.72, pxPerM: 480, maxPx: 128 },
  );
  const mat = face.material as THREE.MeshStandardMaterial;
  mat.transparent = true;
  mat.alphaTest = 0.5;
  face.rotation.x = Math.PI * 0.5;
  face.position.y = -0.003;
  group.add(bezel, face);
  return group;
}

export function createExitSign(opts: ExitSignOptions = {}): THREE.Group {
  const drop = opts.drop ?? 0.25;
  const label = opts.label ?? "EXIT";
  const emissiveIntensity = Math.min(1.8, opts.emissiveIntensity ?? 1.4);
  const group = new THREE.Group();
  group.name = "ExitSign";

  const draw: CanvasDraw = (ctx, w, h) => {
    ctx.fillStyle = "#187a44";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#d4d8d4";
    ctx.fillRect(w * 0.04, h * 0.12, h * 0.76, h * 0.76);
    ctx.fillStyle = "#187a44";
    const u = h * 0.76;
    const x0 = w * 0.04;
    const y0 = h * 0.12;
    ctx.beginPath();
    ctx.arc(x0 + u * 0.62, y0 + u * 0.2, u * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = u * 0.11;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#187a44";
    ctx.beginPath();
    ctx.moveTo(x0 + u * 0.55, y0 + u * 0.35);
    ctx.lineTo(x0 + u * 0.42, y0 + u * 0.62);
    ctx.lineTo(x0 + u * 0.2, y0 + u * 0.85);
    ctx.moveTo(x0 + u * 0.42, y0 + u * 0.62);
    ctx.lineTo(x0 + u * 0.66, y0 + u * 0.88);
    ctx.moveTo(x0 + u * 0.3, y0 + u * 0.42);
    ctx.lineTo(x0 + u * 0.55, y0 + u * 0.35);
    ctx.lineTo(x0 + u * 0.78, y0 + u * 0.5);
    ctx.stroke();
    drawCenteredText(ctx, label, w * 0.63, h * 0.52, Math.min(h * 0.42, (w * 0.6) / Math.max(1, label.length)), "#d4d8d4");
  };

  const frontFace = ownedPaperSheet(0.42, 0.14, draw, {
    roughness: 0.38,
    emissiveIntensity,
    pxPerM: 600,
    maxPx: 256,
  });
  (frontFace.material as THREE.MeshStandardMaterial).side = THREE.FrontSide;
  const backFace = new THREE.Mesh(frontFace.geometry, frontFace.material);
  frontFace.position.set(0, -drop - 0.07, 0.016);
  backFace.rotation.y = Math.PI;
  backFace.position.set(0, -drop - 0.07, -0.016);
  group.add(frontFace, backFace);

  const housingMat = pbrPaintedMetal({ color: "#b6b8b2", roughness: 0.4, metalness: 0.3, resolution: 64 });
  box(0.44, 0.15, 0.03, housingMat, [-0.22, -drop - 0.145, -0.015], group);
  const chrome = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  for (const x of [-0.16, 0.16]) {
    box(0.008, drop, 0.008, chrome, [x - 0.004, -drop, -0.004], group);
    const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.008, 12), chrome);
    canopy.position.set(x, -0.004, 0);
    group.add(canopy);
  }
  return shadowed(group);
}

export function createWhiteboard(
  width: number,
  height: number,
  opts: WhiteboardOptions = {},
): THREE.Group {
  const group = new THREE.Group();
  group.name = "Whiteboard";
  const rand = createRng(opts.seed ?? 1);
  const title = opts.title ?? "OPERATIONS BOARD";
  const rows = opts.rows ?? [
    "01-14  NORTH SECTOR   DONE",
    "02-28  TRANSIT HUB    ACTIVE",
    "03-09  EAST DEPOT     PENDING",
    "04-17  HARBOR GATE    DONE",
    "05-22  CENTRAL BAY    ACTIVE",
    "06-31  WEST ANNEX     PENDING",
  ];

  const defaultDraw: CanvasDraw = (ctx, w, h) => {
    ctx.fillStyle = "#d4d5d1";
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 36; i++) {
      ctx.fillStyle = `rgba(120,130,148,${0.02 + rand() * 0.03})`;
      ctx.fillRect(rand() * w, rand() * h, w * (0.05 + rand() * 0.18), h * 0.014);
    }
    ctx.strokeStyle = "#2b2c30";
    ctx.lineWidth = Math.max(1, w * 0.003);
    const left = w * 0.05;
    const right = w * 0.72;
    const top = h * 0.18;
    const rowCount = Math.max(4, rows.length);
    const rowH = (h * 0.72) / rowCount;
    ctx.font = `bold ${Math.round(h * 0.065)}px sans-serif`;
    ctx.fillStyle = "#2b2c30";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(title, left, h * 0.1);

    for (let r = 0; r <= rowCount; r++) {
      ctx.beginPath();
      ctx.moveTo(left, top + r * rowH);
      ctx.lineTo(right, top + r * rowH);
      ctx.stroke();
    }
    for (const x of [left, right]) {
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + rowCount * rowH);
      ctx.stroke();
    }
    const inks = ["#283570", "#283570", "#9e2b2b", "#283570", "#2c2c2c"];
    ctx.font = `${Math.round(rowH * 0.48)}px sans-serif`;
    for (let r = 0; r < rows.length; r++) {
      ctx.fillStyle = inks[r % inks.length]!;
      ctx.fillText(rows[r]!, left + w * 0.02, top + (r + 0.55) * rowH);
    }

    ctx.fillStyle = "#d4d2c8";
    ctx.fillRect(w * 0.76, h * 0.2, w * 0.18, h * 0.32);
    drawTextLines(ctx, w * 0.78, h * 0.24, w * 0.14, 7, h * 0.032, {
      color: "#525252",
      seed: opts.seed ?? 1,
    });
    ctx.fillStyle = "#d4c36a";
    ctx.fillRect(w * 0.76, h * 0.58, w * 0.09, w * 0.09);
    ctx.fillStyle = "#d498a6";
    ctx.fillRect(w * 0.87, h * 0.62, w * 0.09, w * 0.09);
  };

  const yOff = 0.032;
  const face = ownedCanvasTexture(width, height, opts.draw ?? defaultDraw, {
    pxPerM: 520,
    maxPx: 512,
  });
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshPhysicalMaterial({ map: face, roughness: 0.18, clearcoat: 0.78, clearcoatRoughness: 0.1 }),
  );
  board.position.set(0, height * 0.5 + yOff, 0.012);
  group.add(board);

  const frame = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const cornerMat = pbrPlastic({ color: "#2c2e32", roughness: 0.46, resolution: 64 });
  box(width + 0.04, 0.02, 0.025, frame, [-width * 0.5 - 0.02, yOff - 0.02, 0], group);
  box(width + 0.04, 0.02, 0.025, frame, [-width * 0.5 - 0.02, yOff + height, 0], group);
  box(0.02, height, 0.025, frame, [-width * 0.5 - 0.02, yOff, 0], group);
  box(0.02, height, 0.025, frame, [width * 0.5, yOff, 0], group);
  box(width * 0.4, 0.012, 0.06, frame, [-width * 0.2, 0, 0], group);
  for (const [cx, cy] of [
    [-width * 0.5 - 0.02, yOff - 0.02],
    [width * 0.5, yOff - 0.02],
    [-width * 0.5 - 0.02, yOff + height],
    [width * 0.5, yOff + height],
  ] as const) {
    box(0.022, 0.022, 0.027, cornerMat, [cx, cy, -0.001], group);
  }

  const markerColors = ["#283570", "#9e2b2b", "#2b2c30"];
  markerColors.forEach((c, i) => {
    const pen = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.008, 0.13, 10).rotateZ(Math.PI * 0.5),
      plainMaterial(c, 0.36),
    );
    pen.position.set(-0.1 + i * 0.07, 0.02, 0.035);
    group.add(pen);
  });

  const magnets: readonly [number, number, string][] = [
    [0.38, 0.62, "#b82e36"],
    [0.42, 0.4, "#2e5fb8"],
    [0.18, 0.86, "#cfa42c"],
    [0.8, 0.72, "#2f8f4a"],
  ];
  for (const [fx, fy, c] of magnets) {
    const mag = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, 0.012, 16).rotateX(Math.PI * 0.5),
      plainMaterial(c, 0.32),
    );
    mag.position.set((fx - 0.5) * width, yOff + fy * height, 0.018);
    group.add(mag);
  }
  return shadowed(group);
}

export function createCorkBoard(
  width: number,
  height: number,
  opts: CorkBoardOptions = {},
): THREE.Group {
  const group = new THREE.Group();
  group.name = "CorkBoard";
  const rand = createRng(opts.seed ?? 1);
  const noteCount = opts.noteCount ?? 8;
  const palette = opts.colors ?? ["#d6d2c6", "#d4c36e", "#9ec0d6", "#d6a4b0", "#b0cf9e"];

  const border = 0.025;
  const corkMat = pbrPlaster({
    color: "#9a724a",
    roughness: 0.92,
    repeat: [Math.max(1, Math.round(width * 3)), Math.max(1, Math.round(height * 3))],
    resolution: 64,
  });
  box(width, height, 0.02, corkMat, [-width * 0.5, border, 0], group);
  const rim = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  box(width + border * 2, border, 0.03, rim, [-width * 0.5 - border, height + border, 0], group);
  box(width + border * 2, border, 0.03, rim, [-width * 0.5 - border, 0, 0], group);
  box(border, height, 0.03, rim, [-width * 0.5 - border, border, 0], group);
  box(border, height, 0.03, rim, [width * 0.5, border, 0], group);

  const cols = Math.max(1, Math.round(width / 0.34));
  const rows = Math.max(1, Math.round(height / 0.38));
  const maxNotes = Math.min(noteCount, cols * rows);
  const noteTemplates: THREE.Mesh[] = [];
  for (let i = 0; i < maxNotes; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const bg = palette[Math.floor(rand() * palette.length) % palette.length]!;
    const nw = Math.min(width / cols - 0.04, 0.2 + rand() * 0.06);
    const nh = Math.min(height / rows - 0.04, 0.24 + rand() * 0.08);
    const noteSeed = Math.floor(rand() * 100000) + 1;
    let note: THREE.Mesh;
    if (i < 3) {
      note = ownedPaperSheet(
        nw,
        nh,
        (ctx, w, h) => {
          drawPaperGrain(ctx, w, h, { base: bg, amplitude: 8, seed: noteSeed });
          drawTextLines(ctx, w * 0.12, h * 0.2, w * 0.76, 6, h * 0.11, {
            color: "#444850",
            seed: noteSeed,
          });
        },
        { roughness: 0.85, pxPerM: 480, maxPx: 256 },
      );
      noteTemplates.push(note);
    } else {
      const src = noteTemplates[i % noteTemplates.length]!;
      note = new THREE.Mesh(new THREE.PlaneGeometry(nw, nh), src.material);
    }
    const nx = -width * 0.5 + (c + 0.5) * (width / cols) + (rand() - 0.5) * 0.03;
    const ny = border + height - (r + 0.5) * (height / rows) + (rand() - 0.5) * 0.025;
    note.position.set(nx, ny, 0.022 + i * 0.0005);
    note.rotation.z = (rand() - 0.5) * 0.12;
    group.add(note);

    const pin = new THREE.Mesh(
      new THREE.SphereGeometry(0.008, 10, 8),
      plainMaterial(["#b8302c", "#2d64b8", "#358a48"][i % 3]!, 0.3),
    );
    pin.position.set(nx, ny + nh * 0.42, 0.028 + i * 0.0005);
    group.add(pin);
  }
  return shadowed(group);
}

export function createNameplate(title: string, opts: NameplateOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "Nameplate";
  const wood = pbrWood({ color: opts.woodColor ?? "#523520", roughness: 0.44, resolution: 128 });
  const baseMesh = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.025, 0.072, 2, 0.004), wood);
  baseMesh.position.set(0, 0.0125, 0);
  group.add(baseMesh);

  const plate = ownedCanvasTexture(
    0.28,
    0.075,
    (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, "#b89352");
      grad.addColorStop(0.5, "#d4bc7c");
      grad.addColorStop(1, "#9c7838");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#6e501e";
      ctx.lineWidth = h * 0.045;
      ctx.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12);
      drawCenteredText(ctx, title, w * 0.5, h * 0.54, h * 0.48, "#28221a", opts.font ?? "serif");
    },
    { pxPerM: 1200, maxPx: 384 },
  );

  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(0.28, 0.075),
    new THREE.MeshStandardMaterial({
      color: opts.plateColor ?? "#d8d4c8",
      map: plate,
      metalness: 0.88,
      roughness: 0.26,
    }),
  );
  const wedge = new THREE.Group();
  wedge.position.set(0, 0.025, 0.012);
  wedge.rotation.x = -0.35;
  face.position.set(0, 0.0375, 0.0045);
  box(0.29, 0.08, 0.008, wood, [-0.145, 0, -0.004], wedge);
  wedge.add(face);
  const screwMat = pbrMetal({ color: "#b89352", roughness: 0.22, metalness: 0.92, resolution: 64, shared: true });
  const screwGeo = new THREE.CylinderGeometry(0.003, 0.003, 0.002, 10).rotateX(Math.PI * 0.5);
  for (const sx of [-0.128, 0.128]) {
    const screw = new THREE.Mesh(screwGeo, screwMat);
    screw.position.set(sx, 0.0375, 0.005);
    wedge.add(screw);
  }
  group.add(wedge);
  return shadowed(group);
}

export function createBinderCabinet(opts: BinderCabinetOptions = {}): THREE.Group {
  const w = opts.width ?? 0.9;
  const h = opts.height ?? 1.85;
  const d = opts.depth ?? 0.4;
  const rand = createRng(opts.seed ?? 1);
  const group = new THREE.Group();
  group.name = "BinderCabinet";

  const steel = pbrPaintedMetal({
    color: opts.color ?? "#586068",
    roughness: 0.42,
    metalness: 0.25,
    repeat: [2, 3],
    resolution: 64,
  });
  const doorSteel = plainMaterial(opts.color ?? "#4d555e", 0.4);
  const chrome = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });

  box(w, 0.02, d, steel, [-w * 0.5, h - 0.02, -d * 0.5], group);
  box(w, 0.08, d, steel, [-w * 0.5, 0, -d * 0.5], group);
  box(0.02, h, d, steel, [-w * 0.5, 0, -d * 0.5], group);
  box(0.02, h, d, steel, [w * 0.5 - 0.02, 0, -d * 0.5], group);
  box(w, h, 0.01, steel, [-w * 0.5, 0, -d * 0.5], group);

  const lower = Math.min(0.8, h * 0.45);
  box(w - 0.04, lower - 0.08, 0.015, doorSteel, [-w * 0.5 + 0.02, 0.08, d * 0.5 - 0.015], group);
  box(0.004, lower - 0.09, 0.016, pbrPlastic({ color: "#2c2e32", roughness: 0.48, resolution: 64 }), [-0.002, 0.085, d * 0.5 - 0.014], group);
  for (const hx of [-0.045, 0.045]) {
    box(0.012, 0.11, 0.014, chrome, [hx - 0.006, lower * 0.52, d * 0.5], group);
  }
  for (const y of [lower, lower + (h - lower) * 0.5]) {
    box(w - 0.04, 0.015, d - 0.02, steel, [-w * 0.5 + 0.02, y, -d * 0.5 + 0.01], group);
  }

  const spine = ownedCanvasTexture(
    0.07,
    0.32,
    (ctx, cw, ch) => {
      ctx.fillStyle = "#c8c5bc";
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = "#d4d1c7";
      ctx.fillRect(cw * 0.12, ch * 0.1, cw * 0.76, ch * 0.45);
      drawTextLines(ctx, cw * 0.22, ch * 0.18, cw * 0.56, 4, ch * 0.08, {
        color: "#323438",
        seed: opts.seed ?? 1,
      });
      ctx.beginPath();
      ctx.arc(cw * 0.5, ch * 0.78, cw * 0.18, 0, Math.PI * 2);
      ctx.fillStyle = "#2c2e30";
      ctx.fill();
      ctx.strokeStyle = "#9da2aa";
      ctx.lineWidth = Math.max(1, cw * 0.04);
      ctx.stroke();
    },
    { pxPerM: 1200 },
  );

  const colours = ["#283b64", "#2b5c3c", "#4b5058", "#78282a", "#524a38"];
  const bodyMats = colours.map((c) => plainMaterial(c, 0.5, 0, { shared: true }));
  const binderGeo = sharedBoxGeometry(1, 1, 1);
  const labelMat = new THREE.MeshStandardMaterial({ map: spine, roughness: 0.58 });
  for (const y of [lower + 0.015, lower + (h - lower) * 0.5 + 0.015]) {
    let x = -w * 0.5 + 0.03;
    while (x < w * 0.5 - 0.1) {
      const bw = 0.055 + rand() * 0.018;
      const bh = Math.min(0.31, (h - lower) * 0.4);
      const bd = Math.max(0.12, d - 0.12);
      const bodyMat = bodyMats[Math.floor(rand() * bodyMats.length)]!;
      const binder = new THREE.Mesh(binderGeo, [bodyMat, bodyMat, bodyMat, bodyMat, labelMat, bodyMat]);
      binder.scale.set(bw, bh, bd);
      binder.position.set(x + bw * 0.5, y + bh * 0.5, d * 0.5 - 0.03 - bd * 0.5);
      group.add(binder);
      x += bw + 0.004;
    }
  }

  const glass = clearGlass({
    name: "CabinetGlass",
    color: "#6f8a88",
    faceOpacity: 0.025,
    edgeOpacity: 0.48,
  });
  const panes: THREE.Mesh[] = [];
  for (const [i, x] of [-w * 0.5 + 0.02, 0].entries()) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.5 - 0.02, Math.max(0.05, h - lower - 0.04)), glass);
    pane.position.set(x + (w * 0.5 - 0.02) * 0.5, lower + (h - lower) * 0.5, d * 0.5 - 0.01 - i * 0.012);
    panes.push(pane);
    group.add(pane);
  }
  const result = shadowed(group);
  for (const pane of panes) pane.castShadow = false;
  return result;
}

export function createBookcase(opts: BookcaseOptions = {}): THREE.Group {
  const w = opts.width ?? 1.0;
  const h = opts.height ?? 2.3;
  const d = opts.depth ?? 0.4;
  const shelves = Math.max(1, opts.shelves ?? 6);
  const rand = createRng(opts.seed ?? 1);
  const group = new THREE.Group();
  group.name = "Bookcase";

  const wood = pbrWood({ color: opts.woodColor ?? "#523520", roughness: 0.48, repeat: [2, 3], resolution: 128 });
  const t = 0.03;
  box(t, h, d, wood, [-w * 0.5, 0, -d * 0.5], group);
  box(t, h, d, wood, [w * 0.5 - t, 0, -d * 0.5], group);
  box(w, h, 0.015, wood, [-w * 0.5, 0, -d * 0.5], group);
  box(w, 0.08, d, wood, [-w * 0.5, 0, -d * 0.5], group);
  box(w, t, d, wood, [-w * 0.5, h - t, -d * 0.5], group);
  box(w + 0.024, 0.026, d + 0.02, wood, [-w * 0.5 - 0.012, h - 0.026, -d * 0.5 - 0.004], group);

  const pitch = (h - 0.08 - t) / shelves;
  for (let r = 1; r < shelves; r++) {
    box(w - 2 * t, 0.022, d - 0.02, wood, [-w * 0.5 + t, 0.08 + r * pitch - 0.011, -d * 0.5 + 0.01], group);
  }

  if (opts.filled === false) {
    return shadowed(group);
  }

  const spine = ownedCanvasTexture(
    0.04,
    0.26,
    (ctx, cw, ch) => {
      ctx.fillStyle = "#cfc9be";
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = "rgba(40,34,28,0.18)";
      ctx.fillRect(0, 0, cw * 0.14, ch);
      ctx.fillRect(cw * 0.86, 0, cw * 0.14, ch);
      ctx.fillStyle = "#c4a04a";
      for (const y of [0.07, 0.1, 0.86, 0.89]) {
        ctx.fillRect(0, ch * y, cw, ch * 0.018);
      }
      ctx.fillRect(cw * 0.18, ch * 0.24, cw * 0.64, ch * 0.11);
      ctx.fillStyle = "#524024";
      ctx.fillRect(cw * 0.24, ch * 0.28, cw * 0.52, ch * 0.025);
    },
    { pxPerM: 600 },
  );

  const leatherSample = pbrLeather({ color: "#523426", roughness: 0.56, resolution: 64 });
  const leather = ["#5c2a26", "#2c3d29", "#28334a", "#5c3e26", "#3d2b28", "#685532", "#4e262c"];
  const items: [THREE.Matrix4, THREE.Color][] = [];
  const scaleVec = new THREE.Vector3();
  const posVec = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  for (let r = 0; r < shelves; r++) {
    const floor = 0.08 + r * pitch + (r ? 0.011 : 0);
    let x = -w * 0.5 + t + 0.005;
    while (x < w * 0.5 - t - 0.04) {
      const bw = 0.024 + rand() * 0.03;
      const bh = Math.min(pitch - 0.035, 0.18 + rand() * 0.13);
      const bd = Math.max(0.1, d - 0.09 - rand() * 0.05);
      if (x + bw > w * 0.5 - t - 0.005) break;
      if (rand() < 0.05) {
        x += 0.065;
        continue;
      }
      posVec.set(x + bw * 0.5, floor + bh * 0.5, d * 0.5 - 0.012 - bd * 0.5);
      scaleVec.set(bw, bh, bd);
      items.push([
        new THREE.Matrix4().compose(posVec, quat, scaleVec),
        new THREE.Color(leather[Math.floor(rand() * leather.length)]!),
      ]);
      x += bw + 0.0015;
    }
  }

  const booksMat = new THREE.MeshStandardMaterial({
    map: spine,
    roughness: 0.56,
  });
  borrowPbrDetailMaps(booksMat, leatherSample, { bumpScale: 0.008 });
  const books = new THREE.InstancedMesh(
    sharedBoxGeometry(1, 1, 1),
    booksMat,
    Math.max(1, items.length),
  );
  leatherSample.dispose();
  books.count = items.length;
  items.forEach(([mat, col], i) => {
    books.setMatrixAt(i, mat);
    books.setColorAt(i, col);
  });
  books.instanceMatrix.needsUpdate = true;
  if (books.instanceColor) books.instanceColor.needsUpdate = true;
  books.castShadow = true;
  books.receiveShadow = true;
  group.add(books);
  return shadowed(group);
}

export function createOfficeSafe(opts: OfficeSafeOptions = {}): THREE.Group {
  const w = opts.width ?? 0.52;
  const h = opts.height ?? 0.95;
  const d = opts.depth ?? 0.5;
  const standH = h * 0.36;
  const bodyH = h - standH;
  const group = new THREE.Group();
  group.name = "OfficeSafe";

  const steel = pbrPaintedMetal({ color: opts.color ?? "#34383e", roughness: 0.46, metalness: 0.3, repeat: [2, 2], resolution: 64 });
  const doorMat = pbrPaintedMetal({ color: "#34383e", roughness: 0.46, metalness: 0.3, resolution: 64 });
  const standMat = pbrPaintedMetal({ color: "#34383e", roughness: 0.46, metalness: 0.3, resolution: 64 });
  const rubberFootMat = pbrRubber({ color: "#2c2e32", roughness: 0.8, resolution: 64 });
  const chrome = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });

  const footH = 0.022;
  const footGeo = new THREE.CylinderGeometry(0.024, 0.028, footH, 14);
  for (const fx of [-w * 0.38, w * 0.38]) {
    for (const fz of [-d * 0.38, d * 0.38]) {
      const foot = new THREE.Mesh(footGeo, rubberFootMat);
      foot.position.set(fx, footH * 0.5, fz);
      group.add(foot);
    }
  }
  box(w - 0.02, standH - footH, d - 0.02, standMat, [-(w - 0.02) * 0.5, footH, -(d - 0.02) * 0.5], group);

  const safeBody = new THREE.Mesh(new RoundedBoxGeometry(w, bodyH, d, 3, 0.012), steel);
  safeBody.position.set(0, standH + bodyH * 0.5, 0);
  const door = new THREE.Mesh(new RoundedBoxGeometry(w - 0.06, bodyH - 0.06, 0.016, 3, 0.008), doorMat);
  door.position.set(0, standH + bodyH * 0.5, d * 0.5 + 0.004);
  group.add(safeBody, door);

  const hingeGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.06, 14);
  for (const hy of [standH + bodyH * 0.22, standH + bodyH * 0.78]) {
    const hinge = new THREE.Mesh(hingeGeo, chrome);
    hinge.position.set(-w * 0.5 + 0.012, hy, d * 0.5 + 0.008);
    group.add(hinge);
  }

  const keypadBezel = new THREE.Mesh(
    new RoundedBoxGeometry(0.104, 0.136, 0.008, 2, 0.004),
    pbrPlastic({ color: "#2c2e32", roughness: 0.46, resolution: 64 }),
  );
  keypadBezel.position.set(-w * 0.15, standH + bodyH * 0.62, d * 0.5 + 0.012);
  group.add(keypadBezel);

  const padTex = ownedCanvasTexture(
    0.09,
    0.12,
    (ctx, cw, ch) => {
      ctx.fillStyle = "#24272b";
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = "#369458";
      ctx.fillRect(cw * 0.1, ch * 0.06, cw * 0.8, ch * 0.16);
      ctx.fillStyle = "#183822";
      ctx.font = `bold ${Math.round(ch * 0.09)}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("LOCKED", cw * 0.5, ch * 0.14);
      ctx.fillStyle = "#c9cccf";
      for (let r = 0; r < 4; r++) {
        for (let k = 0; k < 3; k++) {
          ctx.fillRect(cw * (0.14 + k * 0.26), ch * (0.3 + r * 0.17), cw * 0.2, ch * 0.12);
        }
      }
    },
    { pxPerM: 1400 },
  );
  const keypad = new THREE.Mesh(
    new THREE.PlaneGeometry(0.09, 0.12),
    new THREE.MeshStandardMaterial({
      map: padTex,
      roughness: 0.38,
      emissive: "#3d8f5a",
      emissiveIntensity: 0.16,
    }),
  );
  keypad.position.set(-w * 0.15, standH + bodyH * 0.62, d * 0.5 + 0.0165);
  group.add(keypad);

  const hubY = standH + bodyH * 0.48;
  const hubX = w * 0.15;
  const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.036, 0.018, 24).rotateX(Math.PI * 0.5), chrome);
  boss.position.set(hubX, hubY, d * 0.5 + 0.018);
  const wheelCenter = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 18).rotateX(Math.PI * 0.5), chrome);
  wheelCenter.position.set(hubX, hubY, d * 0.5 + 0.032);
  group.add(boss, wheelCenter);
  const spokeGeo = new THREE.CylinderGeometry(0.007, 0.008, 0.075, 12);
  for (let s = 0; s < 3; s++) {
    const spoke = new THREE.Mesh(spokeGeo, chrome);
    const a = (s / 3) * Math.PI * 2;
    spoke.rotation.z = a;
    spoke.position.set(hubX - Math.sin(a) * 0.037, hubY + Math.cos(a) * 0.037, d * 0.5 + 0.042);
    group.add(spoke);
  }
  return shadowed(group);
}

export function createFloorLamp(opts: FloorLampOptions = {}): THREE.Group {
  const height = opts.height ?? 1.55;
  const group = new THREE.Group();
  group.name = "FloorLamp";
  const brass = pbrMetal({ color: opts.metalColor ?? "#b89352", roughness: 0.28, metalness: 0.88, resolution: 64 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.18, 0.026, 32), brass);
  base.position.y = 0.013;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.045, 0.03, 20), brass);
  collar.position.y = 0.041;
  const stemH = Math.max(0.2, height - 0.3);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.013, stemH, 14), brass);
  stem.position.y = stemH * 0.5 + 0.03;

  const shadeMat = pbrFabric({
    color: opts.shadeColor ?? "#cfc2aa",
    roughness: 0.86,
    repeat: [4, 2],
    sheen: 0.9,
    side: THREE.DoubleSide,
    resolution: 64,
  });
  shadeMat.emissive = new THREE.Color("#ffd596");
  shadeMat.emissiveIntensity = Math.min(1.8, opts.shadeEmissive ?? 1.4);

  const shade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.17, 0.22, 0.3, 36, 1, true),
    shadeMat,
  );
  shade.position.y = height - 0.15;
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.032, 16, 12),
    new THREE.MeshStandardMaterial({
      color: "#d6cab0",
      emissive: "#ffe4b5",
      emissiveIntensity: 1.6,
      roughness: 0.3,
    }),
  );
  bulb.position.y = height - 0.16;

  base.castShadow = base.receiveShadow = true;
  collar.castShadow = collar.receiveShadow = true;
  stem.castShadow = stem.receiveShadow = true;
  group.add(base, collar, stem, bulb, shade);
  return group;
}

export function createPaperStack(opts: PaperStackOptions = {}): THREE.Group {
  const width = opts.width ?? 0.21;
  const depth = opts.depth ?? 0.297;
  const height = opts.height ?? 0.08;
  const layers = Math.max(1, opts.layers ?? 4);
  const rand = createRng(opts.seed ?? 1);
  const group = new THREE.Group();
  group.name = "PaperStack";

  const mat = pbrPaper({ color: "#d4d0c6", roughness: 0.88, resolution: 64 });
  const layerH = height / layers;
  for (let i = 0; i < layers; i++) {
    const thickness = Math.max(0.002, layerH - 0.001);
    const ream = new THREE.Mesh(new THREE.BoxGeometry(width, thickness, depth), mat);
    ream.position.set((rand() - 0.5) * 0.012, (i + 0.5) * layerH, (rand() - 0.5) * 0.012);
    ream.rotation.y = (rand() - 0.5) * 0.12;
    group.add(ream);
  }

  const topDraw: CanvasDraw =
    opts.topDraw ??
    ((ctx, w, h) => {
      const seed = opts.seed ?? 1;
      drawPaperGrain(ctx, w, h, { base: "#d6d2c8", seed });
      let cursorY = h * 0.11;
      if (opts.title) {
        ctx.fillStyle = "#2b2c30";
        ctx.font = `bold ${Math.round(h * 0.034)}px sans-serif`;
        ctx.fillText(opts.title, w * 0.1, cursorY);
        cursorY = h * 0.17;
      } else {
        ctx.fillStyle = "#2f353d";
        ctx.fillRect(w * 0.1, h * 0.085, w * 0.24, Math.max(1.5, h * 0.012));
        ctx.fillStyle = "#6c7179";
        ctx.fillRect(w * 0.1, h * 0.106, w * 0.16, Math.max(1, h * 0.006));
        ctx.fillRect(w * 0.72, h * 0.088, w * 0.18, Math.max(1, h * 0.006));
        ctx.fillStyle = "rgba(48, 52, 58, 0.22)";
        ctx.fillRect(w * 0.1, h * 0.132, w * 0.8, Math.max(1, h * 0.002));
        cursorY = h * 0.175;
      }
      const lineGap = h * 0.032;
      const lineHeight = Math.max(1.5, h * 0.007);
      drawTextLines(ctx, w * 0.1, cursorY, w * 0.8, 5, lineGap, {
        color: "#43464b",
        seed,
        lineHeight,
      });
      drawTextLines(ctx, w * 0.1, cursorY + lineGap * 6.2, w * 0.8, 6, lineGap, {
        color: "#43464b",
        seed: seed + 17,
        lineHeight,
      });
      drawTextLines(ctx, w * 0.1, cursorY + lineGap * 13.4, w * 0.72, 4, lineGap, {
        color: "#43464b",
        seed: seed + 31,
        lineHeight,
      });
    });

  const topSheet = ownedPaperSheet(width, depth, topDraw, { roughness: 0.88, pxPerM: 700, maxPx: 256 });
  topSheet.rotation.set(-Math.PI * 0.5, 0, (rand() - 0.5) * 0.14);
  topSheet.position.set(0, height + 0.0005, 0);
  group.add(topSheet);
  return shadowed(group);
}

export function createPenStand(opts: PenStandOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "PenStand";
  const bodyMat = pbrPlastic({ color: opts.color ?? "#2c2e32", roughness: 0.46, resolution: 64 });
  const cordMat = plainMaterial("#2c2e32", 0.78);
  const brass = plainMaterial("#b89352", 0.24);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.04, 0.02, 24), bodyMat);
  base.position.y = 0.01;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.014, 14), brass);
  collar.position.set(0, 0.024, 0.004);
  const pen = new THREE.Mesh(
    new THREE.CylinderGeometry(0.005, 0.004, 0.14, 10),
    plainMaterial(opts.penColor ?? "#284888", 0.34),
  );
  pen.position.set(0, 0.075, 0.01);
  pen.rotation.x = 0.35;
  const cord = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.0025, 6, 24, Math.PI * 1.2), cordMat);
  cord.rotation.x = -Math.PI * 0.5;
  cord.position.set(0.03, 0.004, 0.02);
  group.add(base, collar, pen, cord);
  return shadowed(group);
}

export function createLetterTray(tiers = 3, opts: LetterTrayOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "LetterTray";
  const count = Math.max(1, tiers);
  const rand = createRng(opts.seed ?? 1);
  const frameMat = pbrPlastic({ color: opts.color ?? "#2c2e32", roughness: 0.46, resolution: 64 });
  const postMat = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const paperMat = pbrPaper({ color: "#d4d0c6", roughness: 0.88, resolution: 64 });

  for (let i = 0; i < count; i++) {
    const y = i * 0.07;
    box(0.27, 0.006, 0.34, frameMat, [-0.135, y, -0.17], group);
    box(0.006, 0.045, 0.34, frameMat, [-0.135, y, -0.17], group);
    box(0.006, 0.045, 0.34, frameMat, [0.129, y, -0.17], group);
    box(0.27, 0.045, 0.006, frameMat, [-0.135, y, -0.17], group);
    const sheets = 1 + Math.floor(rand() * 3);
    box(0.21, 0.004 * sheets, 0.297, paperMat, [-0.105, y + 0.006, -0.15], group).name = `LetterTrayPaper${i}`;
  }
  const postH = Math.max(0.06, (count - 1) * 0.07 + 0.05);
  for (const x of [-0.13, 0.12]) {
    for (const z of [-0.16, 0.15]) {
      box(0.01, postH, 0.01, postMat, [x, 0, z], group);
    }
  }
  return shadowed(group);
}

export function createMug(opts: MugOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "Mug";
  const mat = pbrCeramic({
    color: opts.color ?? "#d2cfc7",
    roughness: 0.22,
    clearcoat: 0.88,
    side: THREE.DoubleSide,
    resolution: 64,
  });
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.036, 0.095, 24, 1, true), mat);
  cup.position.y = 0.0475;
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.036, 24).rotateX(-Math.PI * 0.5), mat);
  bottom.position.y = 0.002;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.0022, 8, 24).rotateX(Math.PI * 0.5), mat);
  rim.position.y = 0.095;
  const tea = new THREE.Mesh(
    new THREE.CircleGeometry(0.038, 24).rotateX(-Math.PI * 0.5),
    new THREE.MeshPhysicalMaterial({
      color: opts.liquidColor ?? "#4e301e",
      roughness: 0.16,
      clearcoat: 0.9,
    }),
  );
  tea.position.y = 0.075;
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.006, 8, 16, Math.PI), mat);
  handle.rotation.z = -Math.PI * 0.5;
  handle.position.set(0.04, 0.05, 0);
  group.add(cup, bottom, rim, tea, handle);
  return shadowed(group);
}

export function createTissueBox(opts: TissueBoxOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "TissueBox";
  const boxMat = pbrPaper({
    color: opts.color ?? "#3a4e66",
    accentColor: "#c8c2b4",
    roughness: 0.72,
    resolution: 64,
  });
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.085, 0.12, 2, 0.004), boxMat);
  mesh.position.y = 0.0425;
  const slot = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.002, 0.032),
    pbrPlastic({ color: "#2c2e32", roughness: 0.46, resolution: 64 }),
  );
  slot.position.y = 0.0855;
  const tissue = new THREE.Mesh(
    new THREE.ConeGeometry(0.04, 0.07, 6, 1, true),
    pbrPaper({ color: "#d4d0c6", roughness: 0.88, side: THREE.DoubleSide, resolution: 64 }),
  );
  tissue.position.y = 0.11;
  tissue.rotation.set(0.2, 0.4, 0.1);
  group.add(mesh, slot, tissue);
  return shadowed(group);
}

export function createWaterCooler(opts: WaterCoolerOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "WaterCooler";
  const bodyMat = pbrPlastic({ color: opts.color ?? "#d2d0c8", roughness: 0.48, repeat: [1, 2], resolution: 64 });
  const alcoveMat = pbrPlastic({ color: "#2c2e32", roughness: 0.46, resolution: 64 });
  const grateMat = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.32, 1.0, 0.32, 3, 0.012), bodyMat);
  body.position.y = 0.5;
  group.add(body);

  box(0.24, 0.2, 0.02, alcoveMat, [-0.12, 0.62, 0.15], group);
  box(0.2, 0.02, 0.07, grateMat, [-0.1, 0.62, 0.15], group);
  for (const [x, c] of [
    [-0.05, "#2a68c8"],
    [0.05, "#c43428"],
  ] as const) {
    box(0.025, 0.04, 0.035, plainMaterial(c, 0.34), [x - 0.0125, 0.77, 0.165], group);
  }
  const neckCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.058, 0.062, 0.028, 20),
    plainMaterial("#365c8c", 0.38),
  );
  neckCollar.position.y = 1.014;
  group.add(neckCollar);

  const bottleMat = new THREE.MeshPhysicalMaterial({
    color: opts.bottleColor ?? "#6aaae2",
    roughness: 0.08,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });
  const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.36, 24), bottleMat);
  bottle.position.y = 1.26;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.04, 0.08, 24), bottleMat);
  neck.position.y = 1.04;
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), bottleMat);
  cap.scale.y = 0.3;
  cap.position.y = 1.44;
  const waterFill = new THREE.Mesh(
    new THREE.CylinderGeometry(0.122, 0.122, 0.27, 20),
    new THREE.MeshPhysicalMaterial({
      color: "#5296d2",
      roughness: 0.12,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }),
  );
  waterFill.position.y = 1.21;
  group.add(bottle, neck, cap, waterFill);
  return shadowed(group);
}

export function createShredder(opts: ShredderOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "Shredder";
  const binMat = pbrPlastic({ color: opts.color ?? "#3a3d42", roughness: 0.46, resolution: 128 });
  const headMat = pbrPlastic({ color: "#2c2f34", roughness: 0.38, resolution: 128 });
  const slotMat = pbrMetal({ color: "#989ea6", roughness: 0.26, metalness: 0.88, resolution: 128 });

  const bin = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.55, 0.26, 2, 0.01), binMat);
  bin.position.y = 0.275;
  const head = new THREE.Mesh(new RoundedBoxGeometry(0.37, 0.06, 0.27, 2, 0.008), headMat);
  head.position.y = 0.58;
  group.add(bin, head);
  box(0.24, 0.004, 0.012, slotMat, [-0.12, 0.611, -0.006], group);
  const windowMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.024, 0.005),
    new THREE.MeshPhysicalMaterial({ color: "#2d3138", roughness: 0.18, clearcoat: 0.8 }),
  );
  windowMesh.position.set(0, 0.4, 0.13);
  const powerLed = new THREE.Mesh(
    new THREE.SphereGeometry(0.0035, 8, 6),
    new THREE.MeshStandardMaterial({ color: "#42a86a", emissive: "#4ce886", emissiveIntensity: 1.2 }),
  );
  powerLed.position.set(0.14, 0.58, 0.136);
  group.add(windowMesh, powerLed);
  return shadowed(group);
}

export function createServiceBell(opts: ServiceBellOptions = {}): ServiceBellHandle {
  const r = opts.radius ?? 0.05;
  const scale = r / 0.05;
  const group = new THREE.Group();
  group.name = "ServiceBell";

  const baseMat = pbrRubber({ color: opts.baseColor ?? "#2c2e32", roughness: 0.8, resolution: 64 });
  const brassMat = pbrMetal({
    color: opts.domeColor ?? "#c8a24e",
    metalness: 0.94,
    roughness: 0.2,
    resolution: 64,
  });

  const baseH = 0.016 * scale;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.058 * scale, 0.062 * scale, baseH, 32), baseMat);
  base.position.y = baseH * 0.5;

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(r, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.5),
    brassMat,
  );
  dome.position.y = baseH;

  const plunger = new THREE.Group();
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.004 * scale, 0.004 * scale, 0.02 * scale, 12), brassMat);
  stem.position.y = 0.01 * scale;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.009 * scale, 16, 10), brassMat);
  knob.position.y = 0.021 * scale;
  plunger.add(stem, knob);
  const topY = baseH + r * 0.92;
  plunger.position.y = topY;

  group.add(base, dome, plunger);
  shadowed(group);

  const ring = (elapsed: number): void => {
    if (elapsed <= 0) {
      plunger.position.y = topY;
      dome.scale.set(1, 1, 1);
      return;
    }
    const strikeDur = 0.12;
    const push = elapsed < strikeDur ? Math.sin((elapsed / strikeDur) * Math.PI) : 0;
    plunger.position.y = topY - 0.008 * scale * push;
    const shiver = elapsed > 0.02 ? 0.015 * Math.sin((elapsed - 0.02) * 90) * Math.exp(-(elapsed - 0.02) * 6) : 0;
    dome.scale.set(1 + shiver, 1 - shiver, 1 + shiver);
  };

  return { group, ring };
}


export interface AcousticCeilingOptions {
  width?: number;
  depth?: number;
  tileSize?: number;
  node?: readonly [number, number];
  troffers?: readonly (readonly [number, number])[];
  trofferEmissive?: number;
  tileColor?: THREE.ColorRepresentation;
  gridColor?: THREE.ColorRepresentation;
}

export interface AcousticCeilingHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createAcousticCeiling(opts: AcousticCeilingOptions = {}): AcousticCeilingHandle {
  const w = Math.max(0.6, opts.width ?? 4.8);
  const d = Math.max(0.6, opts.depth ?? 4.8);
  const tileSize = Math.max(0.3, opts.tileSize ?? 0.6);
  const node = opts.node ?? [0, 0];
  const x0 = -w * 0.5;
  const x1 = w * 0.5;
  const z0 = -d * 0.5;
  const z1 = d * 0.5;

  const group = new THREE.Group();
  group.name = "AcousticCeiling";

  const tileMat = pbrPlaster({
    color: opts.tileColor ?? "#d0cdc5",
    roughness: 0.88,
    repeat: [1 / (2 * tileSize), 1 / (2 * tileSize)],
    resolution: 64,
  });
  const trimMat = pbrPaintedMetal({
    color: opts.gridColor ?? "#d8d8d4",
    roughness: 0.56,
    metalness: 0.2,
    resolution: 64,
  });

  const planeGeo = new THREE.PlaneGeometry(w, d).rotateX(Math.PI * 0.5);
  const pos = planeGeo.getAttribute("position") as THREE.BufferAttribute;
  const uv = planeGeo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) - node[0], pos.getZ(i) - node[1]);
  }
  const tilesMesh = new THREE.Mesh(planeGeo, tileMat);
  tilesMesh.name = "SuspendedCeiling";
  tilesMesh.receiveShadow = true;
  group.add(tilesMesh);

  const bars: THREE.BufferGeometry[] = [];
  const first = (from: number, at: number) => at + Math.ceil((from + 0.05 - at) / tileSize) * tileSize;
  for (let x = first(x0, node[0]); x < x1 - 0.05; x += tileSize) {
    bars.push(new THREE.BoxGeometry(0.024, 0.007, d).translate(x, -0.0035, 0));
  }
  for (let z = first(z0, node[1]); z < z1 - 0.05; z += tileSize) {
    bars.push(new THREE.BoxGeometry(w, 0.007, 0.024).translate(0, -0.0035, z));
  }
  if (bars.length > 0) {
    const gridMesh = new THREE.Mesh(mergeGeometries(bars), trimMat);
    for (const b of bars) b.dispose();
    gridMesh.name = "CeilingGrid";
    gridMesh.receiveShadow = true;
    group.add(gridMesh);
  }
  for (const [bw, bd, px, pz] of [
    [w, 0.024, x0, z0],
    [w, 0.024, x0, z1 - 0.024],
    [0.024, d, x0, z0],
    [0.024, d, x1 - 0.024, z0],
  ] as const) {
    const edge = box(bw, 0.05, bd, trimMat, [px, -0.05, pz], group);
    edge.castShadow = false;
  }

  const trofferSpots = opts.troffers ?? [
    [node[0] - tileSize * 1.5, node[1] - tileSize * 0.5],
    [node[0] + tileSize * 0.5, node[1] - tileSize * 0.5],
  ];
  let lensMat: THREE.MeshStandardMaterial | null = null;
  for (const [cx, cz] of trofferSpots) {
    if (cx < x0 + tileSize * 0.5 || cx > x1 - tileSize * 0.5 || cz < z0 + tileSize * 0.5 || cz > z1 - tileSize * 0.5) {
      continue;
    }
    lensMat ??= new THREE.MeshStandardMaterial({
      name: "TrofferLens",
      color: "#e8ecef",
      emissive: "#fff4e4",
      emissiveIntensity: opts.trofferEmissive ?? 1.4,
      roughness: 0.28,
    });
    const frame = box(tileSize - 0.03, 0.014, tileSize - 0.03, trimMat, [cx - (tileSize - 0.03) * 0.5, -0.015, cz - (tileSize - 0.03) * 0.5], group);
    frame.castShadow = false;
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(tileSize - 0.07, tileSize - 0.07).rotateX(Math.PI * 0.5), lensMat);
    lens.position.set(cx, -0.016, cz);
    group.add(lens);
  }

  return {
    group,
    dispose: () => disposeObject3D(group),
  };
}

export interface BattenWallOptions {
  width?: number;
  height?: number;
  boardWidth?: number;
  gap?: number;
  depth?: number;
  plinthHeight?: number;
  woodColor?: THREE.ColorRepresentation;
  backingColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface BattenWallHandle {
  group: THREE.Group;
  frontZ: number;
  dispose: () => void;
}

export function createBattenWall(opts: BattenWallOptions = {}): BattenWallHandle {
  const width = Math.max(0.2, opts.width ?? 2.4);
  const height = Math.max(0.4, opts.height ?? 2.7);
  const board = Math.max(0.03, opts.boardWidth ?? 0.1);
  const gap = Math.max(0.004, opts.gap ?? 0.012);
  const depth = Math.max(0.01, opts.depth ?? 0.022);
  const plinth = Math.max(0, opts.plinthHeight ?? 0.08);
  const backOffset = 0.026;
  const frontZ = backOffset + depth;
  const seed = opts.seed ?? 1;
  const rand = createRng(seed);

  const n = Math.max(1, Math.round((width + gap) / (board + gap)));
  const w = (width - gap * (n - 1)) / n;

  const group = new THREE.Group();
  group.name = "BattenWall";

  const timber = pbrWood({
    color: opts.woodColor ?? "#8a6244",
    roughness: 0.52,
    resolution: 128,
  });
  timber.vertexColors = true;

  const boards = Array.from({ length: n }, (_, i) => {
    const thick = i === 0 || i === n - 1 ? frontZ : depth;
    const geo = metreBox(w, height, thick).translate(w / 2 + i * (w + gap), height / 2, frontZ - thick / 2);
    const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
    const tone = 0.86 + 0.2 * rand();
    const color = new Float32Array(uv.count * 3);
    for (let k = 0; k < color.length; k++) color[k] = tone;
    const uShift = rand() * 3;
    const vShift = rand() * 3;
    for (let v = 0; v < uv.count; v++) {
      uv.setXY(v, uv.getY(v) + uShift, uv.getX(v) + vShift);
    }
    geo.setAttribute("color", new THREE.BufferAttribute(color, 3));
    return geo;
  });

  const panel = new THREE.Mesh(mergeGeometries(boards), timber);
  for (const b of boards) b.dispose();
  panel.castShadow = panel.receiveShadow = true;

  const backMat = pbrFabric({
    color: opts.backingColor ?? "#28221e",
    roughness: 0.94,
    resolution: 128,
  });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(width, height).translate(width / 2, height / 2, backOffset), backMat);
  back.receiveShadow = true;
  group.add(panel, back);

  if (plinth > 0) {
    const foot = new THREE.Mesh(new THREE.BoxGeometry(width, plinth, 0.012).translate(width / 2, plinth / 2, frontZ), backMat);
    foot.receiveShadow = true;
    group.add(foot);
  }

  return {
    group,
    frontZ,
    dispose: () => disposeObject3D(group),
  };
}

export interface ClosedDoorOptions {
  width?: number;
  height?: number;
  leafColor?: THREE.ColorRepresentation;
  trimColor?: THREE.ColorRepresentation;
  steelColor?: THREE.ColorRepresentation;
}

export interface ClosedDoorHandle {
  group: THREE.Group;
  dispose: () => void;
}

function uprightGrainUv<T extends THREE.Mesh>(mesh: T): T {
  const uv = mesh.geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  return mesh;
}

function buildDoorBead(length: number, leafMat: THREE.Material): THREE.Mesh {
  const slope = new THREE.Shape([
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.02, 0),
    new THREE.Vector2(0, 0.0165),
  ]);
  const bar = new THREE.ExtrudeGeometry(slope, { depth: length, bevelEnabled: false });
  bar.applyMatrix4(
    new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(1, 0, 0),
    ),
  );
  bar.translate(-length / 2, 0, 0);
  const uv = bar.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  const m = new THREE.Mesh(bar, leafMat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

export function createClosedDoor(opts: ClosedDoorOptions = {}): ClosedDoorHandle {
  const w = Math.max(0.6, opts.width ?? 0.92);
  const h = Math.max(1.8, opts.height ?? 2.1);

  const g = new THREE.Group();
  g.name = "ClosedDoor";

  const leafMat = pbrWood({ color: opts.leafColor ?? "#566779", roughness: 0.48, resolution: 128 });
  const trimMat = pbrWood({ color: opts.trimColor ?? "#b6aea0", roughness: 0.52, resolution: 128 });
  const steelMat = pbrMetal({ color: opts.steelColor ?? "#b8bec4", roughness: 0.24, metalness: 0.92, resolution: 128 });
  const gapMat = new THREE.MeshStandardMaterial({ name: "DoorGap", color: "#1c1e22", roughness: 0.9 });

  box(w, h, 0.004, gapMat, [-w / 2, 0, 0], g);
  box(w - 0.008, h - 0.014, 0.021, leafMat, [-w / 2 + 0.004, 0.01, 0.002], g);
  const stile = 0.115;
  const panels: readonly [number, number][] = [
    [0.2, 0.74],
    [1.02, h - 1.02 - 0.12],
  ];
  const bar = (bw: number, bh: number, x: number, y: number, upright: boolean) => {
    const b = box(bw, bh, 0.037, leafMat, [x, y, 0.004], g);
    if (upright) uprightGrainUv(b);
  };
  const l = -w / 2 + 0.004;
  const r = w / 2 - 0.004;
  bar(stile, h - 0.014, l, 0.01, true);
  bar(stile, h - 0.014, r - stile, 0.01, true);
  const inner = Math.max(0.1, r - l - 2 * stile);
  bar(inner, 0.19, l + stile, 0.01, false);
  bar(inner, 0.08, l + stile, 0.94, false);
  bar(inner, 0.116, l + stile, h - 0.12, false);

  for (const [py, ph] of panels) {
    if (ph <= 0.05) continue;
    uprightGrainUv(box(inner, ph, 0.02, leafMat, [l + stile, py, 0.004], g));
    const cx = (l + r) / 2;
    const cy = py + ph / 2;
    for (const [length, away, turn] of [
      [inner, ph / 2, 0],
      [inner, ph / 2, Math.PI],
      [ph, inner / 2, Math.PI / 2],
      [ph, inner / 2, -Math.PI / 2],
    ] as const) {
      const b = buildDoorBead(length, leafMat);
      b.rotation.z = turn;
      b.position.set(cx + Math.sin(turn) * away, cy - Math.cos(turn) * away, 0.024);
      g.add(b);
    }
  }

  for (const [bw, bh, at] of [
    [0.08, h + 0.08, [-w / 2 - 0.08, 0, 0]],
    [0.08, h + 0.08, [w / 2, 0, 0]],
    [w, 0.08, [-w / 2, h, 0]],
  ] as const) {
    box(bw, bh, 0.045, trimMat, at, g);
  }

  const hx = w / 2 - 0.07;
  const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.01, 24).rotateX(Math.PI / 2), steelMat);
  rose.position.set(hx, 1.02, 0.046);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.05, 16).rotateX(Math.PI / 2), steelMat);
  neck.position.set(hx, 1.02, 0.069);
  const lever = new THREE.Mesh(new THREE.CapsuleGeometry(0.0095, 0.115, 6, 12).rotateZ(Math.PI / 2), steelMat);
  lever.position.set(hx - 0.055, 1.02, 0.094);
  lever.name = "DoorLever";
  for (const m of [rose, neck, lever]) m.castShadow = m.receiveShadow = true;
  g.add(rose, neck, lever);

  const hinge = pbrMetal({ color: "#85888b", roughness: 0.45, metalness: 0.78, resolution: 64 });
  for (const hy of [0.22, h - 0.28]) {
    box(0.008, 0.1, 0.043, hinge, [l - 0.006, hy, 0.002], g);
  }

  return {
    group: g,
    dispose: () => disposeObject3D(g),
  };
}

export interface SkirtingBoardOptions {
  length?: number;
  height?: number;
  depth?: number;
  color?: THREE.ColorRepresentation;
}

export function createSkirtingBoard(opts: SkirtingBoardOptions = {}): THREE.Group {
  const length = Math.max(0.1, opts.length ?? 3.0);
  const height = Math.max(0.04, opts.height ?? 0.09);
  const depth = Math.max(0.008, opts.depth ?? 0.016);
  const g = new THREE.Group();
  g.name = "SkirtingBoard";
  const trim = pbrWood({ color: opts.color ?? "#c4bdb0", roughness: 0.5, resolution: 128 });
  const bodyH = height * 0.86;
  const capH = height - bodyH;
  box(length, bodyH, depth, trim, [0, 0, 0], g);
  box(length, capH, depth * 0.625, trim, [0, bodyH, 0], g);
  return shadowed(g);
}

export interface OpenCartonOptions {
  width?: number;
  height?: number;
  depth?: number;
  label?: string;
  color?: THREE.ColorRepresentation;
}

export interface OpenCartonHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createOpenCarton(opts: OpenCartonOptions = {}): OpenCartonHandle {
  const w = Math.max(0.15, opts.width ?? 0.36);
  const h = Math.max(0.12, opts.height ?? 0.27);
  const d = Math.max(0.15, opts.depth ?? 0.46);
  const label = opts.label ?? "OFFICE MOVE";
  const t = 0.005;

  const group = new THREE.Group();
  group.name = "OpenCarton";
  const ownedTextures = new Set<THREE.Texture>();

  const board = pbrCardboard({ color: opts.color ?? "#a48058", roughness: 0.88, resolution: 64 });
  const edgeTex = ownedCanvasTexture(
    0.08,
    0.005,
    (c, cw, ch) => {
      c.fillStyle = "#3a2817";
      c.fillRect(0, 0, cw, ch);
      const wave = (u: number) =>
        ch * (0.5 + (0.31 + 0.05 * Math.sin(u * 3 + 1)) * Math.sin(u * 10 + 0.3 * Math.sin(u * 2)));
      c.strokeStyle = "#957349";
      for (let x = 0; x < cw; x += 4) {
        const u = (x / cw) * Math.PI * 2;
        c.lineWidth = Math.max(1, ch * (0.17 + 0.03 * Math.sin(u * 4)));
        c.beginPath();
        c.moveTo(x - 1, wave(((x - 1) / cw) * Math.PI * 2));
        c.lineTo(x + 5, wave(((x + 5) / cw) * Math.PI * 2));
        c.stroke();
      }
      c.fillStyle = "#93724b";
      for (const y of [0, ch * 0.86]) c.fillRect(0, y, cw, ch * 0.14);
    },
    { pxPerM: 6400, maxPx: 512 },
  );
  edgeTex.wrapS = THREE.RepeatWrapping;
  ownedTextures.add(edgeTex);
  const edgeMat = new THREE.MeshStandardMaterial({ name: "CorrugatedEdge", map: edgeTex, roughness: 0.95 });

  let cut = 0;
  const sheet = (bw: number, bh: number, bd: number, at: readonly [number, number, number], parent: THREE.Object3D = group) => {
    const thin = bw === t ? 0 : bh === t ? 1 : 2;
    const mesh = new THREE.Mesh(
      metreBox(bw, bh, bd),
      [0, 1, 2].flatMap((axis) => (axis === thin ? [board, board] : [edgeMat, edgeMat])),
    );
    const uv = mesh.geometry.getAttribute("uv") as THREE.BufferAttribute;
    const normal = mesh.geometry.getAttribute("normal") as THREE.BufferAttribute;
    const p = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const size = [bw, bh, bd] as const;
    cut += 1;
    for (let i = 0; i < uv.count; i++) {
      const axis = [normal.getX(i), normal.getY(i), normal.getZ(i)].findIndex((n) => Math.abs(n) > 0.5);
      if (axis === thin) {
        uv.setXY(i, uv.getX(i) + cut * 0.232, uv.getY(i) + cut * 0.372);
        continue;
      }
      const at3 = [p.getX(i), p.getY(i), p.getZ(i)] as const;
      const run = [0, 1, 2].find((a) => a !== axis && a !== thin)!;
      uv.setXY(i, (at3[run]! + size[run]! / 2) / 0.08, at3[thin]! / t + 0.5);
    }
    mesh.position.set(at[0], at[1], at[2]);
    parent.add(mesh);
    return mesh;
  };

  sheet(w, t, d, [0, t / 2, 0]);
  for (const s of [-1, 1] as const) {
    sheet(w, h, t, [0, h / 2, (s * (d - t)) / 2]);
    sheet(t, h, d - 2 * t, [(s * (w - t)) / 2, h / 2, 0]);
    for (const [along, across] of [
      [w - 0.006, "z"],
      [d - 0.006, "x"],
    ] as const) {
      const hinge = new THREE.Group();
      const flap = Math.min(h * 0.72, across === "z" ? w / 2 - 0.02 : w / 2 - 0.05);
      const out = 0.05 + (across === "x" ? 0.03 : 0) + (s > 0 ? 0.02 : 0);
      if (across === "z") {
        hinge.position.set(0, h, (s * d) / 2 + s * 0.004);
        hinge.rotation.x = -s * out;
        sheet(along, flap, t, [0, -flap / 2, 0], hinge);
      } else {
        hinge.position.set((s * w) / 2 + s * 0.004, h, 0);
        hinge.rotation.z = s * out;
        sheet(t, flap, along, [0, -flap / 2, 0], hinge);
      }
      group.add(hinge);
    }
  }

  const markTex = ownedCanvasTexture(
    0.3,
    0.1,
    (c, cw, ch) => {
      c.clearRect(0, 0, cw, ch);
      c.strokeStyle = c.fillStyle = "#4d3a28";
      c.lineWidth = Math.max(1, ch * 0.035);
      for (const x of [0.16, 0.32]) {
        c.beginPath();
        c.moveTo(ch * x * 2, ch * 0.72);
        c.lineTo(ch * x * 2, ch * 0.16);
        c.moveTo(ch * (x * 2 - 0.12), ch * 0.32);
        c.lineTo(ch * x * 2, ch * 0.14);
        c.lineTo(ch * (x * 2 + 0.12), ch * 0.32);
        c.stroke();
      }
      c.fillRect(ch * 0.16, ch * 0.82, ch * 0.64, ch * 0.05);
      c.font = `700 ${Math.round(ch * 0.24)}px sans-serif`;
      c.textBaseline = "middle";
      c.fillText(label, cw * 0.34, ch * 0.3);
      c.font = `400 ${Math.round(ch * 0.12)}px sans-serif`;
      c.fillText("DOUBLE WALL · MAX 20 KG", cw * 0.34, ch * 0.56);
      c.fillText("KEEP DRY · RECYCLABLE", cw * 0.34, ch * 0.76);
    },
    { pxPerM: 1000, maxPx: 384 },
  );
  ownedTextures.add(markTex);
  const markMat = new THREE.MeshStandardMaterial({
    name: "CartonPrint",
    map: markTex,
    transparent: true,
    depthWrite: false,
    roughness: 0.95,
    opacity: 0.82,
  });
  const tapeMat = new THREE.MeshPhysicalMaterial({
    name: "ParcelTape",
    color: "#b98d52",
    roughness: 0.22,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  for (const s of [-1, 1] as const) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.07), tapeMat);
    strip.position.set(0, 0.035, s * (d / 2 + 0.0006));
    strip.rotation.y = s > 0 ? 0 : Math.PI;
    group.add(strip);
    const mark = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(0.3, d * 0.75), 0.1), markMat);
    mark.position.set(s * (w / 2 + 0.0006), 0.055, 0);
    mark.rotation.y = (s * Math.PI) / 2;
    group.add(mark);
  }

  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, { ownedTextures }),
  };
}

export interface BookRowOptions {
  count?: number;
  seed?: number;
  maxHeight?: number;
  lying?: boolean;
}

export interface BookRowHandle {
  group: THREE.Group;
  dispose: () => void;
}

const BOOK_SPINES = [
  ["#7a2a24", "THE LONG QUARTER"],
  ["#1f3a52", "SYSTEMS AT SCALE"],
  ["#c9b98f", "FIELD NOTES"],
  ["#2d4a3a", "CORPORATE LAW IV"],
  ["#d2ccc0", "DESIGN OF THINGS"],
  ["#282c34", "POWER & PROFIT"],
  ["#a8642c", "MODERN OFFICES"],
  ["#46536a", "RISK"],
  ["#8c8574", "THE QUIET MERGER"],
  ["#5a2136", "NEGOTIATION"],
  ["#d4d0c5", "ANNUAL REVIEW"],
  ["#34607a", "NETWORKS"],
  ["#3b3226", "A HISTORY OF WORK"],
  ["#b8483a", "LEADING PEOPLE"],
  ["#6c7a5a", "GARDENS"],
  ["#283a54", "CAPITAL"],
] as const;

export function createBookRow(opts: BookRowOptions = {}): BookRowHandle {
  const count = Math.max(1, Math.round(opts.count ?? 8));
  const seed = opts.seed ?? 1;
  const maxHeight = Math.max(0.14, opts.maxHeight ?? 0.3);
  const lying = opts.lying ?? false;
  const r = createRng(seed);
  const ownedTextures = new Set<THREE.Texture>();

  const spineTex = ownedCanvasTexture(
    1.6,
    0.8,
    (c, w, h) => {
      const cell = w / BOOK_SPINES.length;
      BOOK_SPINES.forEach(([cover, title], i) => {
        const pale = new THREE.Color(cover).getHSL({ h: 0, s: 0, l: 0 }).l > 0.5;
        c.fillStyle = cover;
        c.fillRect(i * cell, 0, cell, h);
        const round = c.createLinearGradient(i * cell, 0, (i + 1) * cell, 0);
        round.addColorStop(0, "rgba(0,0,0,0.35)");
        round.addColorStop(0.2, "rgba(0,0,0,0)");
        round.addColorStop(0.45, "rgba(255,255,255,0.12)");
        round.addColorStop(0.85, "rgba(0,0,0,0)");
        round.addColorStop(1, "rgba(0,0,0,0.35)");
        c.fillStyle = round;
        c.fillRect(i * cell, h * 0.06, cell, h * 0.94);
        c.fillStyle = pale ? "#3a2f26" : i % 3 ? "#d4ccb8" : "#c9a45a";
        for (const y of [0.12, 0.135, 0.9]) c.fillRect((i + 0.12) * cell, h * y, cell * 0.76, h * 0.005);
        c.save();
        c.translate((i + 0.5) * cell, h * 0.5);
        c.rotate(Math.PI / 2);
        c.font = `700 ${Math.round(cell * 0.46)}px serif`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(title, 0, 0, h * 0.66);
        c.restore();
      });
    },
    { pxPerM: 320, maxPx: 384 },
  );
  ownedTextures.add(spineTex);

  const pageTex = ownedCanvasTexture(
    0.1,
    0.1,
    (c, w, h) => {
      const pr = createRng(5);
      for (let x = 0; x < w; x++) {
        const l = Math.round(178 + 38 * pr());
        c.fillStyle = `rgb(${l}, ${Math.round(l * 0.955)}, ${Math.round(l * 0.865)})`;
        c.fillRect(x, 0, 1, h);
      }
    },
    { pxPerM: 400, maxPx: 128 },
  );
  ownedTextures.add(pageTex);

  const spineMat = new THREE.MeshStandardMaterial({ name: "BookCovers", map: spineTex, roughness: 0.62 });
  const pageMat = new THREE.MeshStandardMaterial({ name: "PageBlocks", map: pageTex, roughness: 0.95 });

  const covers: THREE.BufferGeometry[] = [];
  const blocks: THREE.BufferGeometry[] = [];
  const skin = 0.0025;
  let along = 0;

  for (let i = 0; i < count; i++) {
    const w = 0.018 + r() * 0.026;
    const h = Math.min(maxHeight, 0.19 + r() * 0.1);
    const d = h * (0.68 + r() * 0.08);
    const cell = Math.floor(r() * BOOK_SPINES.length);
    const shift = (r() - 0.5) * 0.03;
    const settle = (g: THREE.BufferGeometry) =>
      lying
        ? g.translate(0, -h / 2, 0).rotateZ(Math.PI / 2).translate(shift, along + w / 2, 0)
        : g.translate(along + w / 2, 0, 0);
    const cover = (g: THREE.BufferGeometry) => {
      const uv = g.getAttribute("uv") as THREE.BufferAttribute;
      for (let v = 0; v < uv.count; v++) uv.setXY(v, (cell + 0.5) / BOOK_SPINES.length, 0.975);
      return g;
    };
    const spine = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0.0002);
    const uv = spine.getAttribute("uv") as THREE.BufferAttribute;
    for (let v = 0; v < uv.count; v++) uv.setX(v, (cell + uv.getX(v)) / BOOK_SPINES.length);
    const partGeos = [
      cover(new THREE.BoxGeometry(w, h, skin).translate(0, h / 2, -skin / 2)),
      ...[-1, 1].map((s) => cover(new THREE.BoxGeometry(skin, h, d).translate((s * (w - skin)) / 2, h / 2, -d / 2))),
      spine,
    ];
    covers.push(settle(mergeGeometries(partGeos)));
    for (const partGeo of partGeos) partGeo.dispose();
    blocks.push(settle(new THREE.BoxGeometry(w - 2 * skin, h - 0.008, d - 0.006).translate(0, h / 2, -d / 2 + 0.001)));
    along += w + 0.0012;
  }

  const g = new THREE.Group();
  g.name = lying ? "PileOfBooks" : "BookRow";
  g.add(new THREE.Mesh(mergeGeometries(covers), spineMat), new THREE.Mesh(mergeGeometries(blocks), pageMat));
  for (const covGeo of covers) covGeo.dispose();
  for (const blkGeo of blocks) blkGeo.dispose();
  shadowed(g);

  return {
    group: g,
    dispose: () => disposeObject3D(g, { ownedTextures }),
  };
}

export interface ShelfSprigsOptions {
  height?: number;
  seed?: number;
  stems?: number;
}

export interface ShelfSprigsHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createShelfSprigs(opts: ShelfSprigsOptions = {}): ShelfSprigsHandle {
  const height = Math.max(0.12, opts.height ?? 0.32);
  const seed = opts.seed ?? 1;
  const stems = Math.max(2, Math.round(opts.stems ?? 5));
  const r = createRng(seed);
  const ownedTextures = new Set<THREE.Texture>();

  const leafTex = ownedCanvasTexture(
    0.1,
    0.1,
    (c, w, h) => {
      const grad = c.createRadialGradient(w / 2, h * 0.2, 0, w / 2, h / 2, w * 0.55);
      grad.addColorStop(0, "#8fa68c");
      grad.addColorStop(0.75, "#6f8a72");
      grad.addColorStop(1, "#56705c");
      c.fillStyle = grad;
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "rgba(196,208,178,0.85)";
      const vein = (x0: number, y0: number, x1: number, y1: number, width: number) => {
        c.lineWidth = Math.max(1, width * w);
        c.beginPath();
        c.moveTo(x0 * w, y0 * h);
        c.lineTo(x1 * w, y1 * h);
        c.stroke();
      };
      vein(0.5, 1, 0.5, 0.04, 0.02);
      c.strokeStyle = "rgba(176,192,162,0.5)";
      for (const y of [0.82, 0.66, 0.5, 0.34]) {
        for (const s of [-1, 1]) vein(0.5, y, 0.5 + s * 0.4, y - 0.2, 0.009);
      }
    },
    { pxPerM: 1280, maxPx: 256 },
  );
  ownedTextures.add(leafTex);

  const leafMat = new THREE.MeshStandardMaterial({
    name: "EucalyptusLeaf",
    map: leafTex,
    roughness: 0.62,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  const stemMat = pbrWood({ color: "#5c4a34", roughness: 0.85, resolution: 128 });

  const leaves: THREE.BufferGeometry[] = [];
  const wood: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  for (let s = 0; s < stems; s++) {
    const a = (s / stems) * Math.PI * 2 + r();
    const reach = height * (0.22 + 0.3 * r());
    const h = height * (0.75 + 0.25 * r());
    const at = (u: number, out = reach) =>
      new THREE.Vector3(Math.cos(a) * out * u * u, h * u - 0.12 * reach * u * u, Math.sin(a) * out * u * u);
    const curve = new THREE.CatmullRomCurve3([0, 0.35, 0.7, 1].map((u) => at(u)));
    wood.push(new THREE.TubeGeometry(curve, 14, 0.0016, 5));
    const pairs = 9;
    for (let i = 0; i < pairs; i++) {
      const u = 0.36 + (0.64 * i) / (pairs - 1);
      const size = 0.017 + 0.014 * (1 - Math.abs(u - 0.55)) + 0.004 * r();
      for (const side of [0, Math.PI]) {
        const leaf = new THREE.CircleGeometry(size, 10).scale(0.82, 1, 1).translate(0, size * 1.05, 0);
        const p = leaf.getAttribute("position") as THREE.BufferAttribute;
        for (let v = 0; v < p.count; v++) p.setZ(v, -6 * p.getX(v) ** 2 - 3 * p.getY(v) ** 2);
        leaf.computeVertexNormals();
        const tint = 0.78 + 0.34 * r();
        const warm = 0.94 + 0.16 * r();
        leaf.setAttribute(
          "color",
          new THREE.Float32BufferAttribute(
            Array.from({ length: p.count }, () => [tint * warm, tint, tint * (2 - warm)]).flat(),
            3,
          ),
        );
        const turn = new THREE.Euler(0.9 + 0.5 * r(), i * 1.9 + side + a, 0.4 * (r() - 0.5), "YXZ");
        leaves.push(leaf.applyMatrix4(m.makeRotationFromEuler(turn).setPosition(curve.getPoint(u))));
      }
    }
  }

  const g = new THREE.Group();
  g.name = "ShelfSprigs";
  g.add(new THREE.Mesh(mergeGeometries(wood), stemMat), new THREE.Mesh(mergeGeometries(leaves), leafMat));
  for (const wg of wood) wg.dispose();
  for (const lg of leaves) lg.dispose();
  shadowed(g);

  return {
    group: g,
    dispose: () => disposeObject3D(g, { ownedTextures }),
  };
}

export type ShelfSlotItem =
  | { books: number; lying?: boolean }
  | { binders: number }
  | { vase: true; sprigs?: number }
  | { object: THREE.Object3D }
  | { space: number };

export interface FillBookShelfOptions {
  width?: number;
  depth?: number;
  clear?: number;
  seed?: number;
  items?: readonly ShelfSlotItem[];
}

export interface FillBookShelfHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function fillBookShelf(opts: FillBookShelfOptions = {}): FillBookShelfHandle {
  const width = Math.max(0.4, opts.width ?? 0.92);
  const depth = Math.max(0.18, opts.depth ?? 0.3);
  const clear = Math.max(0.18, opts.clear ?? 0.34);
  const seed = opts.seed ?? 1;
  const items: readonly ShelfSlotItem[] = opts.items ?? [
    { books: 7 },
    { vase: true, sprigs: 0.12 },
    { binders: 3 },
    { books: 4, lying: true },
  ];

  const group = new THREE.Group();
  group.name = "ShelfContents";
  const disposers: (() => void)[] = [];
  const skipObjects: THREE.Object3D[] = [];
  const binderColors = ["#2e4e7e", "#8e2c22", "#346046", "#b28430"] as const;

  const laid = items.map((item, idx) => {
    if ("space" in item) return { obj: null, width: Math.max(0, item.space), box: null };
    let obj: THREE.Object3D;
    if ("books" in item) {
      const row = createBookRow({ count: item.books, seed: seed * 13 + idx * 5, maxHeight: clear - 0.03, lying: item.lying });
      disposers.push(row.dispose);
      obj = row.group;
    } else if ("binders" in item) {
      const bg = new THREE.Group();
      for (let i = 0; i < item.binders; i++) {
        const bh = Math.min(0.31, clear - 0.02);
        const bw = 0.068;
        const bd = 0.24;
        const bMat = pbrPlastic({ color: binderColors[(seed + i) % binderColors.length]!, roughness: 0.48, resolution: 128 });
        const bMesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), bMat);
        bMesh.position.set(i * 0.074 + bw * 0.5, bh * 0.5, 0);
        const ring = new THREE.Mesh(
          new THREE.CylinderGeometry(0.011, 0.011, 0.004, 12).rotateX(Math.PI / 2),
          pbrMetal({ color: "#b6bcc2", roughness: 0.25, metalness: 0.9, resolution: 64 }),
        );
        ring.position.set(i * 0.074 + bw * 0.5, bh * 0.35, bd * 0.5 + 0.001);
        bg.add(bMesh, ring);
      }
      obj = bg;
    } else if ("vase" in item) {
      const vg = new THREE.Group();
      const vh = Math.min(0.22, clear - 0.04 - (item.sprigs ?? 0));
      const vaseMat = pbrCeramic({ color: "#c4beb2", roughness: 0.26, clearcoat: 0.85, resolution: 128 });
      const lathe = new THREE.Mesh(
        new THREE.LatheGeometry(
          [
            [0.001, 0],
            [0.042, 0],
            [0.056, vh * 0.35],
            [0.036, vh * 0.78],
            [0.044, vh],
            [0.038, vh],
            [0.03, vh * 0.78],
            [0.001, vh * 0.2],
          ].map(([r, y]) => new THREE.Vector2(r, y)),
          24,
        ),
        vaseMat,
      );
      vg.add(lathe);
      if (item.sprigs) {
        const sp = createShelfSprigs({ height: item.sprigs + vh * 0.4, seed: seed * 17 + idx });
        disposers.push(sp.dispose);
        sp.group.position.y = vh * 0.6;
        vg.add(sp.group);
      }
      obj = vg;
    } else {
      obj = item.object;
      skipObjects.push(obj);
    }
    obj.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(obj);
    return { obj, width: b.max.x - b.min.x, box: b };
  });

  const totalW = laid.reduce((sum, l) => sum + l.width, 0);
  const gap = Math.max(0.005, (width - 0.03 - totalW) / Math.max(1, laid.length));
  let x = 0.015 + gap * 0.5;
  for (const { obj, width: itemW, box: b } of laid) {
    if (obj && b) {
      obj.position.x += x - b.min.x;
      obj.position.z += Math.min(depth - 0.025 - b.max.z, (depth + 0.04) / 2 - (b.min.z + b.max.z) / 2);
      group.add(obj);
    }
    x += itemW + gap;
  }

  shadowed(group);

  return {
    group,
    dispose: () => {
      for (const fn of disposers) fn();
      disposeObject3D(group, { skipObjects });
    },
  };
}

export interface PressDeskOptions {
  width?: number;
  depth?: number;
  height?: number;
  woodColor?: THREE.ColorRepresentation;
  legColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface PressDeskHandle {
  group: THREE.Group;
  topY: number;
  dispose: () => void;
}

export function createPressDesk(opts: PressDeskOptions = {}): PressDeskHandle {
  const width = Math.max(0.8, opts.width ?? 1.5);
  const depth = Math.max(0.5, opts.depth ?? 0.82);
  const height = Math.max(0.55, opts.height ?? 0.76);

  const group = new THREE.Group();
  group.name = "PressDesk";

  const wood = pbrWood({
    color: opts.woodColor ?? "#5c4a3c",
    roughness: 0.42,
    clearcoat: 0.35,
    clearcoatRoughness: 0.24,
    resolution: 128,
  });
  const frameMat = pbrPaintedMetal({
    color: opts.legColor ?? "#34383e",
    roughness: 0.46,
    metalness: 0.3,
    resolution: 64,
  });

  const topThick = 0.036;
  const top = new THREE.Mesh(new RoundedBoxGeometry(width, topThick, depth, 3, 0.005), wood);
  top.position.y = height - topThick * 0.5;
  group.add(top);

  const blotter = new THREE.Mesh(
    new RoundedBoxGeometry(Math.min(width * 0.48, 0.72), 0.004, Math.min(depth * 0.62, 0.48), 2, 0.002),
    pbrLeather({ color: "#2c3438", roughness: 0.62, resolution: 64 }),
  );
  blotter.position.set(0, height + 0.002, depth * 0.08);
  group.add(blotter);

  const legH = height - topThick;
  const legInsetX = width * 0.5 - 0.055;
  const legInsetZ = depth * 0.5 - 0.055;
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      box(0.04, legH, 0.04, frameMat, [sx * legInsetX - 0.02, 0, sz * legInsetZ - 0.02], group);
    }
    box(0.032, 0.032, legInsetZ * 2, frameMat, [sx * legInsetX - 0.016, 0.14, -legInsetZ], group);
  }
  box(legInsetX * 2, 0.032, 0.032, frameMat, [-legInsetX, 0.14, -legInsetZ + 0.06], group);
  box(width - 0.12, 0.09, 0.024, wood, [-width * 0.5 + 0.06, height - topThick - 0.09, -depth * 0.5 + 0.05], group);

  shadowed(group);

  return {
    group,
    topY: height,
    dispose: () => disposeObject3D(group),
  };
}

export interface TrophyOptions {
  height?: number;
  cupColor?: THREE.ColorRepresentation;
  plinthColor?: THREE.ColorRepresentation;
  plaqueText?: string;
  font?: string;
}

export function createTrophy(opts: TrophyOptions = {}): THREE.Group {
  const h = Math.max(0.14, opts.height ?? 0.32);
  const group = new THREE.Group();
  group.name = "Trophy";

  const gold = pbrMetal({
    color: opts.cupColor ?? "#d4a640",
    metalness: 0.96,
    roughness: 0.2,
    resolution: 64,
  });
  const plinthMat = pbrWood({
    color: opts.plinthColor ?? "#2c2a2e",
    roughness: 0.38,
    clearcoat: 0.35,
    resolution: 64,
  });

  const plinthW = h * 0.44;
  const plinthH = h * 0.16;
  const plinth = new THREE.Mesh(
    new RoundedBoxGeometry(plinthW, plinthH, plinthW, 2, h * 0.012),
    plinthMat,
  );
  plinth.position.y = plinthH * 0.5;
  group.add(plinth);

  const step = new THREE.Mesh(
    new RoundedBoxGeometry(plinthW * 0.82, h * 0.03, plinthW * 0.82, 2, h * 0.006),
    plinthMat,
  );
  step.position.y = plinthH + h * 0.012;
  group.add(step);

  const plaqueTex = ownedCanvasTexture(
    plinthW * 0.72,
    plinthH * 0.58,
    (ctx, cw, ch) => {
      const grad = ctx.createLinearGradient(0, 0, cw, ch);
      grad.addColorStop(0, "#b89346");
      grad.addColorStop(0.5, "#d8bd78");
      grad.addColorStop(1, "#9a742e");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cw, ch);
      ctx.strokeStyle = "#62461a";
      ctx.lineWidth = Math.max(1, ch * 0.06);
      ctx.strokeRect(ch * 0.06, ch * 0.06, cw - ch * 0.12, ch - ch * 0.12);
      drawCenteredText(
        ctx,
        opts.plaqueText ?? "EXCELLENCE AWARD",
        cw * 0.5,
        ch * 0.52,
        Math.min(ch * 0.38, (cw * 0.82) / Math.max(1, (opts.plaqueText ?? "EXCELLENCE AWARD").length) * 1.4),
        "#261e12",
        opts.font ?? "serif",
      );
    },
    { pxPerM: 1200, maxPx: 256 },
  );
  const plaque = new THREE.Mesh(
    new THREE.PlaneGeometry(plinthW * 0.72, plinthH * 0.58),
    new THREE.MeshStandardMaterial({
      map: plaqueTex,
      metalness: 0.88,
      roughness: 0.28,
    }),
  );
  plaque.position.set(0, plinthH * 0.5, plinthW * 0.5 + 0.0008);
  group.add(plaque);

  const profile = [
    [0.0, 0.175],
    [0.135, 0.175],
    [0.115, 0.21],
    [0.036, 0.24],
    [0.03, 0.43],
    [0.065, 0.48],
    [0.2, 0.63],
    [0.22, 0.9],
    [0.205, 1.0],
    [0.188, 1.0],
    [0.18, 0.86],
    [0.04, 0.56],
    [0.0, 0.54],
  ].map(([r, y]) => new THREE.Vector2(r! * h, y! * h));
  const cup = new THREE.Mesh(new THREE.LatheGeometry(profile, 36), gold);
  group.add(cup);

  for (const s of [-1, 1] as const) {
    const handle = new THREE.Mesh(
      new THREE.TorusGeometry(h * 0.1, h * 0.016, 10, 24, Math.PI),
      gold,
    );
    handle.rotation.z = (-s * Math.PI) * 0.5;
    handle.position.set(s * h * 0.205, h * 0.78, 0);
    group.add(handle);
  }

  return shadowed(group);
}

export interface HangingSignOptions {
  title?: string;
  subtitle?: string;
  width?: number;
  height?: number;
  drop?: number;
  accentColor?: THREE.ColorRepresentation;
  bgColor?: THREE.ColorRepresentation;
  textColor?: THREE.ColorRepresentation;
  rodColor?: THREE.ColorRepresentation;
  draw?: CanvasDraw;
}

export function createHangingSign(opts: HangingSignOptions = {}): THREE.Group {
  const width = Math.max(0.35, opts.width ?? 1.0);
  const height = Math.max(0.16, opts.height ?? 0.34);
  const drop = Math.max(0.08, opts.drop ?? 0.35);
  const title = opts.title ?? "RECEPTION";
  const subtitle = opts.subtitle ?? "GENERAL INQUIRIES";
  const accent = new THREE.Color(opts.accentColor ?? "#284478").getStyle();
  const bg = new THREE.Color(opts.bgColor ?? "#d4d2ca").getStyle();
  const fg = new THREE.Color(opts.textColor ?? "#282c32").getStyle();

  const group = new THREE.Group();
  group.name = "HangingSign";

  const drawFace: CanvasDraw =
    opts.draw ??
    ((ctx, cw, ch) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, cw, ch * 0.08);
      ctx.fillRect(0, ch * 0.92, cw, ch * 0.08);
      drawCenteredText(
        ctx,
        title,
        cw * 0.5,
        subtitle ? ch * 0.44 : ch * 0.52,
        Math.min(ch * 0.34, (cw * 0.85) / Math.max(1, title.length) * 1.4),
        fg,
      );
      if (subtitle) {
        drawCenteredText(
          ctx,
          subtitle,
          cw * 0.5,
          ch * 0.76,
          Math.min(ch * 0.16, (cw * 0.85) / Math.max(1, subtitle.length) * 1.4),
          accent,
          "sans-serif",
          "600",
        );
      }
    });

  const bodyThick = 0.028;
  const frameMat = pbrPaintedMetal({ color: "#b6b8b2", roughness: 0.4, metalness: 0.3, resolution: 64 });
  box(width + 0.02, height + 0.02, bodyThick, frameMat, [-(width + 0.02) * 0.5, -drop - height - 0.01, -bodyThick * 0.5], group);

  const frontFace = ownedPaperSheet(width, height, drawFace, { roughness: 0.45, pxPerM: 520, maxPx: 512 });
  (frontFace.material as THREE.MeshStandardMaterial).side = THREE.FrontSide;
  const backFace = new THREE.Mesh(frontFace.geometry, frontFace.material);
  frontFace.position.set(0, -drop - height * 0.5, bodyThick * 0.5 + 0.001);
  backFace.rotation.y = Math.PI;
  backFace.position.set(0, -drop - height * 0.5, -(bodyThick * 0.5 + 0.001));
  group.add(frontFace, backFace);

  const rodMat = pbrMetal({ color: opts.rodColor ?? "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const rodOffset = Math.max(0.1, width * 0.38);
  for (const x of [-rodOffset, rodOffset]) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, drop, 10), rodMat);
    rod.position.set(x, -drop * 0.5, 0);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.008, 12), rodMat);
    cap.position.set(x, -0.004, 0);
    group.add(rod, cap);
  }

  return shadowed(group);
}

export interface ReceptionCounterBay {
  index: number;
  label: string;
  centerX: number;
  visitorZ: number;
  staffZ: number;
}

export interface ReceptionCounterOptions {
  width?: number;
  depth?: number;
  height?: number;
  bays?: number;
  bayLabels?: readonly (string | { title: string; subtitle?: string })[];
  dividers?: boolean;
  overheadSigns?: boolean;
  ceilingHeight?: number;
  signDrop?: number;
  bodyColor?: THREE.ColorRepresentation;
  topColor?: THREE.ColorRepresentation;
  topMaterial?: THREE.Material;
  kickColor?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface ReceptionCounterHandle {
  group: THREE.Group;
  counterY: number;
  frontFaceZ: number;
  bays: readonly ReceptionCounterBay[];
  dispose: () => void;
}

export function createReceptionCounter(opts: ReceptionCounterOptions = {}): ReceptionCounterHandle {
  const width = Math.max(1.2, opts.width ?? 4.8);
  const depth = Math.max(0.5, opts.depth ?? 0.8);
  const height = Math.max(0.75, opts.height ?? 1.02);
  const bayCount = Math.max(1, Math.round(opts.bays ?? 3));
  const dividers = opts.dividers ?? true;
  const overheadSigns = opts.overheadSigns ?? false;
  const ceilingHeight = Math.max(height + 0.6, opts.ceilingHeight ?? 2.8);
  const signDrop = Math.max(0.1, opts.signDrop ?? 0.45);

  const group = new THREE.Group();
  group.name = "ReceptionCounter";

  const bodyMat = pbrPaintedMetal({
    color: opts.bodyColor ?? "#c6c4bc",
    roughness: 0.48,
    metalness: 0.12,
    resolution: 128,
  });
  const kickMat = pbrPaintedMetal({
    color: opts.kickColor ?? "#34383e",
    roughness: 0.46,
    metalness: 0.3,
    resolution: 64,
  });
  const topMat =
    opts.topMaterial ??
    pbrWood({
      color: opts.topColor ?? "#9c7850",
      roughness: 0.42,
      clearcoat: 0.3,
      resolution: 128,
    });
  const accentMat = pbrPaintedMetal({
    color: opts.accentColor ?? "#284478",
    roughness: 0.44,
    metalness: 0.2,
    resolution: 64,
  });
  const bracketMat =
    bayCount > 1 && dividers
      ? pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 })
      : null;

  const kickH = 0.1;
  const topThick = 0.04;
  const bodyH = height - kickH - topThick;
  const bodyD = depth - 0.08;

  box(width - 0.04, kickH, bodyD - 0.06, kickMat, [-(width - 0.04) * 0.5, 0, -(bodyD - 0.06) * 0.5], group);
  box(width, bodyH, bodyD, bodyMat, [-width * 0.5, kickH, -bodyD * 0.5], group);
  box(width, 0.018, 0.008, accentMat, [-width * 0.5, height - topThick - 0.025, bodyD * 0.5], group);

  const topSlab = new THREE.Mesh(new RoundedBoxGeometry(width + 0.06, topThick, depth, 3, 0.006), topMat);
  topSlab.position.set(0, height - topThick * 0.5, 0);
  group.add(topSlab);

  box(width - 0.08, 0.022, Math.max(0.2, bodyD * 0.45), bodyMat, [-(width - 0.08) * 0.5, height - 0.28, -bodyD * 0.48], group);

  const bayWidth = width / bayCount;
  const defaultTitles = ["RECEPTION", "INQUIRIES", "SERVICES", "RECORDS", "PERMITS"];
  const bays: ReceptionCounterBay[] = [];

  for (let i = 0; i < bayCount; i++) {
    const centerX = -width * 0.5 + (i + 0.5) * bayWidth;
    const rawLabel = opts.bayLabels?.[i];
    const labelTitle = typeof rawLabel === "string" ? rawLabel : rawLabel?.title ?? defaultTitles[i % defaultTitles.length]!;
    const labelSub = typeof rawLabel === "object" && rawLabel ? rawLabel.subtitle : undefined;

    bays.push({
      index: i,
      label: labelTitle,
      centerX,
      visitorZ: depth * 0.5 + 0.42,
      staffZ: -depth * 0.5 - 0.42,
    });

    if (i > 0) {
      const seamX = -width * 0.5 + i * bayWidth;
      box(0.006, bodyH - 0.04, 0.008, kickMat, [seamX - 0.003, kickH + 0.01, bodyD * 0.5 - 0.002], group);
      if (dividers) {
        const divH = 0.58;
        const divD = depth - 0.06;
        const pane = new THREE.Mesh(
          new THREE.BoxGeometry(0.006, divH, divD),
          clearGlass({ name: "SneezeGuard", color: "#8ba6aa", faceOpacity: 0.06, edgeOpacity: 0.46 }),
        );
        pane.position.set(seamX, height + divH * 0.5 + 0.004, 0);
        group.add(pane);
        for (const bz of [-divD * 0.34, divD * 0.34]) {
          box(0.024, 0.028, 0.04, bracketMat!, [seamX - 0.012, height, bz - 0.02], group);
        }
      }
    }

    if (overheadSigns) {
      const sign = createHangingSign({
        title: labelTitle,
        subtitle: labelSub ?? `WINDOW ${i + 1}`,
        width: Math.min(1.1, bayWidth * 0.76),
        height: 0.32,
        drop: signDrop,
        accentColor: opts.accentColor,
      });
      sign.position.set(centerX, ceilingHeight, 0);
      group.add(sign);
    }
  }

  shadowed(group);

  return {
    group,
    counterY: height,
    frontFaceZ: bodyD * 0.5,
    bays,
    dispose: () => disposeObject3D(group, opts.topMaterial ? { skipMaterials: [opts.topMaterial] } : undefined),
  };
}

export interface AedCabinetOptions {
  width?: number;
  height?: number;
  depth?: number;
  label?: string;
  accentColor?: THREE.ColorRepresentation;
  bodyColor?: THREE.ColorRepresentation;
}

export function createAedCabinet(opts: AedCabinetOptions = {}): THREE.Group {
  const w = Math.max(0.24, opts.width ?? 0.4);
  const h = Math.max(0.3, opts.height ?? 0.5);
  const d = Math.max(0.1, opts.depth ?? 0.17);
  const label = opts.label ?? "AUTOMATED EXTERNAL DEFIBRILLATOR";
  const accent = new THREE.Color(opts.accentColor ?? "#c84a22").getStyle();

  const group = new THREE.Group();
  group.name = "AedCabinet";

  const bodyMat = pbrPaintedMetal({
    color: opts.bodyColor ?? "#d2d0c8",
    roughness: 0.44,
    metalness: 0.22,
    resolution: 64,
  });
  const innerMat = pbrPlastic({ color: "#2c2e32", roughness: 0.46, resolution: 64 });
  const aedMat = plainMaterial("#c85224", 0.38);
  const chrome = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });

  const wallT = 0.018;
  box(w, h, wallT, bodyMat, [-w * 0.5, 0, 0], group);
  box(w, wallT, d - 0.02, bodyMat, [-w * 0.5, 0, 0], group);
  box(w, wallT, d - 0.02, bodyMat, [-w * 0.5, h - wallT, 0], group);
  box(wallT, h, d - 0.02, bodyMat, [-w * 0.5, 0, 0], group);
  box(wallT, h, d - 0.02, bodyMat, [w * 0.5 - wallT, 0, 0], group);
  box(w - wallT * 2, h - wallT * 2, 0.008, innerMat, [-(w - wallT * 2) * 0.5, wallT, wallT], group);

  const unit = new THREE.Mesh(new RoundedBoxGeometry(w * 0.54, h * 0.4, 0.06, 2, 0.008), aedMat);
  unit.position.set(0, h * 0.42, wallT + 0.042);
  group.add(unit);

  const doorW = w - 0.04;
  const doorH = h - 0.04;
  const headerH = doorH * 0.28;
  const footerH = doorH * 0.14;
  const winH = doorH - headerH - footerH;

  const header = ownedPaperSheet(
    doorW,
    headerH,
    (ctx, cw, ch) => {
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, cw, ch);
      drawCenteredText(ctx, "AED", cw * 0.62, ch * 0.52, ch * 0.58, "#d6d6d2");

      ctx.fillStyle = "#d6d6d2";
      ctx.beginPath();
      ctx.moveTo(cw * 0.24, ch * 0.78);
      ctx.bezierCurveTo(cw * 0.08, ch * 0.56, cw * 0.14, ch * 0.24, cw * 0.24, ch * 0.42);
      ctx.bezierCurveTo(cw * 0.34, ch * 0.24, cw * 0.4, ch * 0.56, cw * 0.24, ch * 0.78);
      ctx.fill();

      ctx.strokeStyle = accent;
      ctx.lineWidth = Math.max(2, cw * 0.018);
      ctx.beginPath();
      ctx.moveTo(cw * 0.26, ch * 0.38);
      ctx.lineTo(cw * 0.21, ch * 0.52);
      ctx.lineTo(cw * 0.27, ch * 0.52);
      ctx.lineTo(cw * 0.23, ch * 0.66);
      ctx.stroke();
    },
    { roughness: 0.38, pxPerM: 480, maxPx: 256 },
  );
  header.position.set(0, h - 0.02 - headerH * 0.5, d - 0.008);
  group.add(header);

  const glassDoor = new THREE.Mesh(
    new THREE.PlaneGeometry(doorW, winH),
    clearGlass({ name: "AedDoorGlass", color: "#8ba6aa", faceOpacity: 0.14, edgeOpacity: 0.48 }),
  );
  glassDoor.position.set(0, 0.02 + footerH + winH * 0.5, d - 0.01);
  group.add(glassDoor);

  const footer = ownedPaperSheet(
    doorW,
    footerH,
    (ctx, cw, ch) => {
      ctx.fillStyle = "#d4d2ca";
      ctx.fillRect(0, 0, cw, ch);
      drawCenteredText(
        ctx,
        label,
        cw * 0.5,
        ch * 0.52,
        Math.min(ch * 0.36, (cw * 0.9) / Math.max(1, label.length) * 1.4),
        "#2e3238",
      );
    },
    { roughness: 0.42, pxPerM: 480, maxPx: 256 },
  );
  footer.position.set(0, 0.02 + footerH * 0.5, d - 0.008);
  group.add(footer);

  const frameThick = 0.02;
  box(w, frameThick, 0.02, bodyMat, [-w * 0.5, 0, d - 0.02], group);
  box(w, frameThick, 0.02, bodyMat, [-w * 0.5, h - frameThick, d - 0.02], group);
  box(frameThick, h, 0.02, bodyMat, [-w * 0.5, 0, d - 0.02], group);
  box(frameThick, h, 0.02, bodyMat, [w * 0.5 - frameThick, 0, d - 0.02], group);
  box(0.012, 0.075, 0.018, chrome, [w * 0.5 - 0.032, h * 0.46, d - 0.005], group);

  return shadowed(group);
}

export interface UmbrellaStandOptions {
  width?: number;
  depth?: number;
  height?: number;
  umbrellas?: number;
  seed?: number;
  frameColor?: THREE.ColorRepresentation;
}

export function createUmbrellaStand(opts: UmbrellaStandOptions = {}): THREE.Group {
  const w = Math.max(0.2, opts.width ?? 0.36);
  const d = Math.max(0.16, opts.depth ?? 0.24);
  const h = Math.max(0.38, opts.height ?? 0.52);
  const umbrellaCount = Math.max(0, Math.min(8, Math.round(opts.umbrellas ?? 3)));
  const rand = createRng(opts.seed ?? 1);

  const group = new THREE.Group();
  group.name = "UmbrellaStand";

  const metal = pbrMetal({ color: opts.frameColor ?? "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const trayMat = pbrPlastic({ color: "#2c2e32", roughness: 0.46, resolution: 64 });
  const post = 0.016;

  box(w - 0.02, 0.028, d - 0.02, trayMat, [-(w - 0.02) * 0.5, 0, -(d - 0.02) * 0.5], group);

  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      box(
        post,
        h,
        post,
        metal,
        [sx < 0 ? -w * 0.5 : w * 0.5 - post, 0, sz < 0 ? -d * 0.5 : d * 0.5 - post],
        group,
      );
    }
  }
  for (const y of [0.03, h * 0.54, h - 0.018]) {
    box(w, 0.015, 0.015, metal, [-w * 0.5, y, -d * 0.5], group);
    box(w, 0.015, 0.015, metal, [-w * 0.5, y, d * 0.5 - 0.015], group);
    box(0.015, 0.015, d, metal, [-w * 0.5, y, -d * 0.5], group);
    box(0.015, 0.015, d, metal, [w * 0.5 - 0.015, y, -d * 0.5], group);
  }
  box(0.012, 0.012, d - 0.02, metal, [-0.006, h - 0.016, -(d - 0.02) * 0.5], group);

  if (umbrellaCount > 0) {
    const canopyColors = ["#2c3b5e", "#363a42", "#7a2c2e", "#3e5c48", "#c4c2ba", "#524638"];
    const handleMat = pbrWood({ color: "#523522", roughness: 0.46, resolution: 64 });
    const shaftMat = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });

    for (let i = 0; i < umbrellaCount; i++) {
      const u = new THREE.Group();
      const cColor = canopyColors[Math.floor(rand() * canopyColors.length) % canopyColors.length]!;
      const isClear = cColor === "#c4c2ba" && i === 0;
      const canopyMat = isClear
        ? new THREE.MeshPhysicalMaterial({ color: "#c4d0d4", roughness: 0.16, transparent: true, opacity: 0.65 })
        : plainMaterial(cColor, 0.72);
      const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.011, 0.58, 12), canopyMat);
      canopy.position.y = 0.34;
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.004, 0.05, 8), shaftMat);
      tip.position.y = 0.025;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.13, 8), shaftMat);
      shaft.position.y = 0.68;
      const handle = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.0075, 8, 14, Math.PI), handleMat);
      handle.position.set(0.026, 0.74, 0);
      u.add(tip, canopy, shaft, handle);

      const slotFrac = umbrellaCount === 1 ? 0.5 : i / (umbrellaCount - 1);
      const ux = (slotFrac - 0.5) * (w - 0.12) + (rand() - 0.5) * 0.02;
      const uz = (rand() - 0.5) * (d - 0.1);
      u.position.set(ux, 0.028, uz);
      u.rotation.z = (rand() - 0.5) * 0.22;
      u.rotation.x = (rand() - 0.5) * 0.14;
      group.add(u);
    }
  }

  return shadowed(group);
}

export interface DoorMatOptions {
  width?: number;
  depth?: number;
  thickness?: number;
  color?: THREE.ColorRepresentation;
  borderColor?: THREE.ColorRepresentation;
}

export function createDoorMat(opts: DoorMatOptions = {}): THREE.Group {
  const w = Math.max(0.4, opts.width ?? 1.2);
  const d = Math.max(0.3, opts.depth ?? 0.8);
  const t = Math.max(0.006, opts.thickness ?? 0.014);
  const mainHex = new THREE.Color(opts.color ?? "#44484e").getStyle();
  const borderHex = new THREE.Color(opts.borderColor ?? "#2c2e32").getStyle();

  const group = new THREE.Group();
  group.name = "DoorMat";

  const borderMat = pbrRubber({ color: borderHex, roughness: 0.82, resolution: 64 });
  const base = new THREE.Mesh(new RoundedBoxGeometry(w, t * 0.7, d, 2, t * 0.25), borderMat);
  base.position.y = t * 0.35;
  group.add(base);

  const ribTex = ownedCanvasTexture(
    w - 0.08,
    d - 0.08,
    (ctx, cw, ch) => {
      ctx.fillStyle = mainHex;
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = "rgba(24,26,30,0.32)";
      const step = Math.max(4, Math.round(cw / 64));
      for (let x = 0; x < cw; x += step) {
        ctx.fillRect(x, 0, Math.max(1, step * 0.45), ch);
      }
      ctx.strokeStyle = "rgba(216,216,210,0.12)";
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, cw - 4, ch - 4);
    },
    { pxPerM: 320, maxPx: 384 },
  );
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(w - 0.08, t * 0.45, d - 0.08),
    new THREE.MeshStandardMaterial({ map: ribTex, roughness: 0.94 }),
  );
  pad.position.y = t * 0.7 + t * 0.225;
  group.add(pad);

  return shadowed(group);
}

export interface TableSignOptions {
  title?: string;
  subtitle?: string;
  width?: number;
  height?: number;
  style?: "l-stand" | "tent";
  accentColor?: THREE.ColorRepresentation;
  draw?: CanvasDraw;
}

export function createTableSign(opts: TableSignOptions = {}): THREE.Group {
  const w = Math.max(0.08, opts.width ?? 0.21);
  const h = Math.max(0.06, opts.height ?? 0.145);
  const style = opts.style ?? "l-stand";
  const title = opts.title ?? "RECEPTION";
  const subtitle = opts.subtitle ?? "Please ask for assistance";
  const accent = new THREE.Color(opts.accentColor ?? "#284478").getStyle();

  const group = new THREE.Group();
  group.name = "TableSign";

  const drawCard: CanvasDraw =
    opts.draw ??
    ((ctx, cw, ch) => {
      ctx.fillStyle = "#d4d2ca";
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, cw, ch * 0.14);
      drawCenteredText(
        ctx,
        title,
        cw * 0.5,
        subtitle ? ch * 0.48 : ch * 0.56,
        Math.min(ch * 0.22, (cw * 0.86) / Math.max(1, title.length) * 1.4),
        accent,
      );
      if (subtitle) {
        drawCenteredText(
          ctx,
          subtitle,
          cw * 0.5,
          ch * 0.76,
          Math.min(ch * 0.11, (cw * 0.88) / Math.max(1, subtitle.length) * 1.5),
          "#36393f",
          "sans-serif",
          "500",
        );
      }
    });

  if (style === "tent") {
    const splay = 0.22;
    const topY = Math.cos(splay) * h;
    const holder = new THREE.Mesh(
      new THREE.CylinderGeometry(0.003, 0.003, w + 0.008, 8).rotateZ(Math.PI * 0.5),
      pbrMetal({ color: "#b6bcc4", roughness: 0.25, metalness: 0.9, resolution: 64 }),
    );
    holder.position.y = topY;
    group.add(holder);

    const cardSrc = ownedPaperSheet(w, h, drawCard, { roughness: 0.48, pxPerM: 700, maxPx: 384 });
    (cardSrc.material as THREE.MeshStandardMaterial).side = THREE.FrontSide;
    const cardBackMat = pbrPaper({ color: "#d4d0c6", roughness: 0.88, resolution: 64 });
    for (const s of [1, -1] as const) {
      const leaf = new THREE.Group();
      leaf.position.y = topY;
      leaf.rotation.y = s > 0 ? 0 : Math.PI;
      leaf.rotateX(-splay);
      const card = s > 0 ? cardSrc : new THREE.Mesh(cardSrc.geometry, cardSrc.material);
      card.position.set(0, -h * 0.5, 0.0015);
      const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.004, h, 0.002), cardBackMat);
      back.position.set(0, -h * 0.5, 0);
      leaf.add(back, card);
      group.add(leaf);
    }
  } else {
    const acrylic = clearGlass({ name: "AcrylicStand", color: "#9eb4b8", faceOpacity: 0.12, edgeOpacity: 0.45 });
    const foot = new THREE.Mesh(new THREE.BoxGeometry(w + 0.01, 0.004, 0.068), acrylic);
    foot.position.set(0, 0.002, 0.006);
    const backplate = new THREE.Mesh(new THREE.BoxGeometry(w + 0.008, h + 0.008, 0.003), acrylic);
    backplate.position.set(0, h * 0.5 + 0.004, -0.02);
    backplate.rotation.x = -0.15;
    const card = ownedPaperSheet(w, h, drawCard, { roughness: 0.5, pxPerM: 700, maxPx: 384 });
    card.position.set(0, h * 0.5 + 0.004, -0.018);
    card.rotation.x = -0.15;
    group.add(foot, backplate, card);
  }

  return shadowed(group);
}

export interface HandSanitizerOptions {
  height?: number;
  bottleColor?: THREE.ColorRepresentation;
  labelColor?: THREE.ColorRepresentation;
  title?: string;
}

export function createHandSanitizer(opts: HandSanitizerOptions = {}): THREE.Group {
  const scale = Math.max(0.5, (opts.height ?? 0.2) / 0.2);
  const title = opts.title ?? "SANITIZER";
  const labelHex = new THREE.Color(opts.labelColor ?? "#2f74b0").getStyle();

  const group = new THREE.Group();
  group.name = "HandSanitizer";

  const bottleMat = new THREE.MeshPhysicalMaterial({
    color: opts.bottleColor ?? "#b8d0d6",
    roughness: 0.14,
    clearcoat: 0.8,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const gelMat = new THREE.MeshPhysicalMaterial({
    color: "#98c0cc",
    roughness: 0.18,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const pumpMat = pbrPlastic({ color: "#d2d0c8", roughness: 0.48, resolution: 64 });

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.034 * scale, 0.036 * scale, 0.135 * scale, 22), bottleMat);
  body.position.y = 0.0675 * scale;
  const shoulder = new THREE.Mesh(new THREE.CylinderGeometry(0.014 * scale, 0.034 * scale, 0.02 * scale, 22), bottleMat);
  shoulder.position.y = 0.145 * scale;
  const gel = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * scale, 0.032 * scale, 0.105 * scale, 18), gelMat);
  gel.position.y = 0.056 * scale;

  const labelTex = ownedCanvasTexture(
    0.2,
    0.075,
    (ctx, cw, ch) => {
      ctx.fillStyle = "#d4d2ca";
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = labelHex;
      ctx.fillRect(0, 0, cw, ch * 0.32);
      drawCenteredText(ctx, title, cw * 0.5, ch * 0.17, ch * 0.2, "#d6d6d2");
      ctx.fillStyle = "#3c424a";
      drawTextLines(ctx, cw * 0.22, ch * 0.44, cw * 0.56, 3, ch * 0.14, { color: "#444a52", seed: 3 });
    },
    { pxPerM: 700, maxPx: 256 },
  );
  const label = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0355 * scale, 0.0362 * scale, 0.072 * scale, 22, 1, true),
    new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.46 }),
  );
  label.position.y = 0.068 * scale;
  label.rotation.y = -Math.PI * 0.5;

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.015 * scale, 0.016 * scale, 0.02 * scale, 16), pumpMat);
  collar.position.y = 0.165 * scale;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005 * scale, 0.005 * scale, 0.024 * scale, 10), pumpMat);
  stem.position.y = 0.184 * scale;
  const head = new THREE.Mesh(new RoundedBoxGeometry(0.02 * scale, 0.014 * scale, 0.048 * scale, 2, 0.003 * scale), pumpMat);
  head.position.set(0, 0.194 * scale, 0.016 * scale);

  group.add(gel, body, shoulder, label, collar, stem, head);
  return shadowed(group);
}

export interface DeskMicOptions {
  height?: number;
  baseColor?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
}

export function createDeskMic(opts: DeskMicOptions = {}): THREE.Group {
  const scale = Math.max(0.6, (opts.height ?? 0.3) / 0.3);
  const group = new THREE.Group();
  group.name = "DeskMic";

  const baseMat = pbrPlastic({ color: opts.baseColor ?? "#2c2e32", roughness: 0.46, resolution: 64 });
  const neckMat = pbrMetal({ color: "#3a3d42", roughness: 0.34, metalness: 0.8, resolution: 64 });
  const grilleMat = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const base = new THREE.Mesh(new RoundedBoxGeometry(0.088 * scale, 0.022 * scale, 0.11 * scale, 2, 0.005 * scale), baseMat);
  base.position.y = 0.011 * scale;
  const button = new THREE.Mesh(
    new THREE.BoxGeometry(0.028 * scale, 0.005 * scale, 0.018 * scale),
    plainMaterial("#4a4e56", 0.36),
  );
  button.position.set(0, 0.024 * scale, 0.032 * scale);
  const led = new THREE.Mesh(
    new THREE.SphereGeometry(0.003 * scale, 8, 6),
    new THREE.MeshStandardMaterial({
      color: opts.accentColor ?? "#38b468",
      emissive: opts.accentColor ?? "#38b468",
      emissiveIntensity: 1.4,
    }),
  );
  led.position.set(0.024 * scale, 0.023 * scale, 0.032 * scale);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.02 * scale, -0.02 * scale),
    new THREE.Vector3(0, 0.15 * scale, -0.005 * scale),
    new THREE.Vector3(0, 0.25 * scale, 0.055 * scale),
    new THREE.Vector3(0, 0.28 * scale, 0.125 * scale),
  ]);
  const neck = new THREE.Mesh(new THREE.TubeGeometry(curve, 18, 0.0045 * scale, 8), neckMat);
  const capsule = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011 * scale, 0.009 * scale, 0.048 * scale, 14).rotateX(Math.PI * 0.5 - 0.32),
    baseMat,
  );
  capsule.position.set(0, 0.285 * scale, 0.145 * scale);
  const screenCap = new THREE.Mesh(new THREE.SphereGeometry(0.0115 * scale, 14, 10), grilleMat);
  screenCap.position.set(0, 0.292 * scale, 0.166 * scale);

  group.add(base, button, led, neck, capsule, screenCap);
  return shadowed(group);
}

export interface PenCupOptions {
  height?: number;
  radius?: number;
  color?: THREE.ColorRepresentation;
  penCount?: number;
  seed?: number;
}

export function createPenCup(opts: PenCupOptions = {}): THREE.Group {
  const h = Math.max(0.06, opts.height ?? 0.105);
  const r = Math.max(0.025, opts.radius ?? 0.038);
  const penCount = Math.max(1, Math.min(10, Math.round(opts.penCount ?? 5)));
  const rand = createRng(opts.seed ?? 1);

  const group = new THREE.Group();
  group.name = "PenCup";

  const cupMat = pbrPaintedMetal({
    color: opts.color ?? "#34383e",
    roughness: 0.46,
    metalness: 0.3,
    resolution: 64,
  });
  const wall = new THREE.Mesh(
    new THREE.LatheGeometry(
      [
        [0, 0],
        [r * 0.94, 0],
        [r, h],
        [r * 0.9, h],
        [r * 0.85, 0.006],
        [0, 0.006],
      ].map(([rx, ry]) => new THREE.Vector2(rx, ry)),
      24,
    ),
    cupMat,
  );
  group.add(wall);

  const penColors = ["#2c4a8a", "#9c2e2e", "#2e3034", "#2e6b46", "#c4962c", "#5c3c7a"];
  const tipMat = pbrMetal({ color: "#b6bcc4", roughness: 0.22, metalness: 0.92, resolution: 64 });

  for (let i = 0; i < penCount; i++) {
    const pen = new THREE.Group();
    const bodyLen = h * 1.18 + (rand() - 0.5) * 0.02;
    const rad = i % 3 === 0 ? 0.006 : 0.0046;
    const pMat = plainMaterial(
      penColors[(i + Math.floor(rand() * penColors.length)) % penColors.length]!,
      0.34,
      0,
      { shared: true },
    );
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad * 0.9, bodyLen, 10), pMat);
    barrel.position.y = bodyLen * 0.5;
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.002, bodyLen * 0.28, 0.004), tipMat);
    clip.position.set(rad + 0.001, bodyLen * 0.78, 0);
    pen.add(barrel, clip);

    const a = (i / penCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const dist = r * (0.28 + rand() * 0.24);
    pen.position.set(Math.cos(a) * dist, 0.008, Math.sin(a) * dist);
    pen.rotation.set(Math.sin(a) * (0.14 + rand() * 0.08), 0, -Math.cos(a) * (0.14 + rand() * 0.08));
    group.add(pen);
  }

  return shadowed(group);
}

export interface FolderStackOptions {
  count?: number;
  width?: number;
  depth?: number;
  colors?: readonly THREE.ColorRepresentation[];
  seed?: number;
}

export function createFolderStack(opts: FolderStackOptions = {}): THREE.Group {
  const count = Math.max(1, Math.round(opts.count ?? 4));
  const w = Math.max(0.16, opts.width ?? 0.235);
  const d = Math.max(0.2, opts.depth ?? 0.315);
  const palette = opts.colors ?? ["#cbb278", "#7fa3c4", "#c48a82", "#96b888", "#cfc8b8"];
  const rand = createRng(opts.seed ?? 1);

  const group = new THREE.Group();
  group.name = "FolderStack";

  const paperMat = pbrPaper({ color: "#d4d0c6", roughness: 0.88, resolution: 64 });
  const folderH = 0.011;
  let y = 0;

  for (let i = 0; i < count; i++) {
    const folder = new THREE.Group();
    const coverMat = plainMaterial(palette[i % palette.length]!, 0.76, 0, { shared: true });
    const cover = new THREE.Mesh(new THREE.BoxGeometry(w, folderH, d), coverMat);
    cover.position.y = folderH * 0.5;
    const sheetPeek = new THREE.Mesh(new THREE.BoxGeometry(w - 0.02, folderH * 0.55, d - 0.024), paperMat);
    sheetPeek.position.set(0.004, folderH * 0.5, 0.006);
    const tabW = 0.016;
    const tabD = 0.075;
    const tabZ = -d * 0.32 + (i % 3) * (d * 0.3);
    const tab = new THREE.Mesh(new THREE.BoxGeometry(tabW, 0.003, tabD), coverMat);
    tab.position.set(w * 0.5 + tabW * 0.45, 0.002, tabZ);
    folder.add(cover, sheetPeek, tab);

    folder.position.set((rand() - 0.5) * 0.014, y, (rand() - 0.5) * 0.014);
    folder.rotation.y = (rand() - 0.5) * 0.16;
    y += folderH + 0.0015;
    group.add(folder);
  }

  return shadowed(group);
}

export interface BinderRowOptions {
  count?: number;
  height?: number;
  depth?: number;
  colors?: readonly THREE.ColorRepresentation[];
  seed?: number;
  bookends?: boolean;
}

export function createBinderRow(opts: BinderRowOptions = {}): THREE.Group {
  const count = Math.max(1, Math.round(opts.count ?? 5));
  const h = Math.max(0.2, opts.height ?? 0.315);
  const d = Math.max(0.18, opts.depth ?? 0.27);
  const bookends = opts.bookends ?? true;
  const palette = opts.colors ?? ["#2c4884", "#c8c5bc", "#2e3034", "#32644a", "#7c2e2e"];
  const rand = createRng(opts.seed ?? 1);

  const group = new THREE.Group();
  group.name = "BinderRow";

  const labelMat = pbrPaper({ color: "#d4d0c6", roughness: 0.88, resolution: 64 });
  const ringMat = pbrMetal({ color: "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });

  const widths: number[] = [];
  for (let i = 0; i < count; i++) {
    widths.push(0.05 + Math.floor(rand() * 3) * 0.014);
  }
  const gap = 0.003;
  const totalW = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, count - 1);

  let x = -totalW * 0.5;
  for (let i = 0; i < count; i++) {
    const bw = widths[i]!;
    const bh = h - rand() * 0.012;
    const mat = plainMaterial(
      palette[(i + Math.floor(rand() * palette.length)) % palette.length]!,
      0.5,
      0,
      { shared: true },
    );
    const body = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, d), mat);
    body.position.set(x + bw * 0.5, bh * 0.5, 0);
    const label = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.62, bh * 0.34, 0.002), labelMat);
    label.position.set(x + bw * 0.5, bh * 0.6, d * 0.5 + 0.001);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.003, 14).rotateX(Math.PI * 0.5), ringMat);
    ring.position.set(x + bw * 0.5, bh * 0.26, d * 0.5 + 0.0015);
    group.add(body, label, ring);
    x += bw + gap;
  }

  if (bookends) {
    const endH = Math.min(0.18, h * 0.6);
    const endD = Math.min(0.15, d * 0.6);
    for (const s of [-1, 1] as const) {
      const ex = s * (totalW * 0.5 + 0.004);
      box(0.004, endH, endD, ringMat, [ex - (s > 0 ? 0 : 0.004), 0, -endD * 0.5], group);
      box(0.05, 0.004, endD, ringMat, [s > 0 ? ex - 0.05 : ex, 0, -endD * 0.5], group);
    }
  }

  return shadowed(group);
}

export interface WritingDeskOptions {
  width?: number;
  depth?: number;
  height?: number;
  title?: string;
  frameColor?: THREE.ColorRepresentation;
  topColor?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
  seed?: number;
}

export function createWritingDesk(opts: WritingDeskOptions = {}): THREE.Group {
  const w = Math.max(0.8, opts.width ?? 1.45);
  const d = Math.max(0.42, opts.depth ?? 0.58);
  const h = Math.max(0.82, opts.height ?? 0.98);
  const title = opts.title ?? "FORMS & APPLICATIONS";
  const accent = new THREE.Color(opts.accentColor ?? "#284478").getStyle();
  const seed = opts.seed ?? 1;

  const group = new THREE.Group();
  group.name = "WritingDesk";

  const frameMat = pbrMetal({ color: opts.frameColor ?? "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const topMat = pbrWood({ color: opts.topColor ?? "#c6beae", roughness: 0.44, resolution: 128 });
  const backMat = pbrPaintedMetal({ color: "#d2d0c8", roughness: 0.44, resolution: 64 });
  const pocketMat = pbrPaintedMetal({ color: "#b6b8b2", roughness: 0.4, metalness: 0.3, resolution: 64 });

  for (const sx of [-1, 1] as const) {
    const lx = sx * (w * 0.5 - 0.08);
    box(0.045, h - 0.02, 0.045, frameMat, [lx - 0.0225, 0, -0.0225], group);
    box(0.055, 0.02, d - 0.1, frameMat, [lx - 0.0275, 0, -(d - 0.1) * 0.5], group);
  }
  box(w - 0.16, 0.036, 0.03, frameMat, [-(w - 0.16) * 0.5, 0.24, -0.015], group);

  const slope = 0.07;
  const board = new THREE.Mesh(new RoundedBoxGeometry(w, 0.03, d, 2, 0.005), topMat);
  board.position.set(0, h, 0);
  board.rotation.x = slope;
  group.add(board);

  const surfaceY = (z: number) => h + 0.015 - z * Math.sin(slope);

  const backZ = -d * 0.5 + 0.02;
  box(w * 0.92, 0.22, 0.014, backMat, [-w * 0.46, h + 0.015, backZ - 0.007], group);

  const sign = ownedPaperSheet(
    w * 0.9,
    0.11,
    (ctx, cw, ch) => {
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, cw, ch);
      drawCenteredText(
        ctx,
        title,
        cw * 0.5,
        ch * 0.52,
        Math.min(ch * 0.5, (cw * 0.85) / Math.max(1, title.length) * 1.4),
        "#d6d6d2",
      );
    },
    { roughness: 0.46, pxPerM: 420, maxPx: 512 },
  );
  sign.position.set(0, h + 0.175, backZ + 0.008);
  group.add(sign);

  const slots = Math.max(2, Math.min(5, Math.floor(w / 0.34)));
  const slotPitch = (w * 0.86) / slots;
  let formTemplate: THREE.Mesh | null = null;
  for (let i = 0; i < slots; i++) {
    const sx = -w * 0.43 + (i + 0.5) * slotPitch;
    box(slotPitch * 0.82, 0.08, 0.03, pocketMat, [sx - slotPitch * 0.41, h + 0.025, backZ + 0.007], group);
    if (!formTemplate) {
      formTemplate = ownedPaperSheet(
        slotPitch * 0.72,
        0.1,
        (ctx, cw, ch) => {
          drawPaperGrain(ctx, cw, ch, { base: "#d6d2c8", seed });
          ctx.fillStyle = accent;
          ctx.fillRect(cw * 0.1, ch * 0.12, cw * 0.8, ch * 0.12);
          drawTextLines(ctx, cw * 0.12, ch * 0.34, cw * 0.76, 4, ch * 0.14, { color: "#444850", seed });
        },
        { roughness: 0.88, pxPerM: 320, maxPx: 256 },
      );
    }
    const form = i === 0 ? formTemplate : new THREE.Mesh(formTemplate.geometry, formTemplate.material);
    form.position.set(sx, h + 0.09, backZ + 0.022);
    group.add(form);
  }

  const penZ = -d * 0.5 + 0.14;
  for (const px of [-w * 0.3, w * 0.22]) {
    const pen = createPenStand({ color: "#2c2f34" });
    pen.position.set(px, surfaceY(penZ), penZ);
    pen.rotation.x = slope;
    group.add(pen);
  }

  const padForm = ownedPaperSheet(
    0.21,
    0.297,
    (ctx, cw, ch) => {
      drawPaperGrain(ctx, cw, ch, { base: "#d4d0c6", seed: seed + 19 });
      drawTextLines(ctx, cw * 0.12, ch * 0.16, cw * 0.76, 8, ch * 0.08, { color: "#444850", seed: seed + 19 });
    },
    { roughness: 0.9, pxPerM: 450, maxPx: 256 },
  );
  const padZ = 0.04;
  padForm.rotation.set(-Math.PI * 0.5 + slope, 0, 0.12);
  padForm.position.set(-w * 0.08, surfaceY(padZ) + 0.002, padZ);
  group.add(padForm);

  return shadowed(group);
}

export interface TicketMachineOptions {
  height?: number;
  title?: string;
  ticketNumber?: string;
  prompt?: string;
  footer?: string;
  shellColor?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
}

export function createTicketMachine(opts: TicketMachineOptions = {}): THREE.Group {
  const scale = Math.max(0.7, (opts.height ?? 1.28) / 1.28);
  const title = opts.title ?? "QUEUE TICKET";
  const ticketNumber = opts.ticketNumber ?? "047";
  const prompt = opts.prompt ?? "SELECT SERVICE";
  const footer = opts.footer ?? "PLEASE TAKE YOUR NUMBER";
  const accent = new THREE.Color(opts.accentColor ?? "#284478").getStyle();

  const group = new THREE.Group();
  group.name = "TicketMachine";

  const shellMat = pbrPaintedMetal({
    color: opts.shellColor ?? "#d2d0c8",
    roughness: 0.44,
    metalness: 0.22,
    resolution: 64,
  });
  const baseMat = pbrPaintedMetal({ color: "#34383e", roughness: 0.46, metalness: 0.3, resolution: 64 });
  const darkMat = pbrPlastic({ color: "#2c2e32", roughness: 0.46, resolution: 64 });

  const plinth = new THREE.Mesh(new RoundedBoxGeometry(0.46 * scale, 0.04 * scale, 0.4 * scale, 2, 0.005 * scale), baseMat);
  plinth.position.y = 0.02 * scale;
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.42 * scale, 1.06 * scale, 0.34 * scale, 3, 0.012 * scale), shellMat);
  body.position.y = 0.57 * scale;
  const head = new THREE.Mesh(new RoundedBoxGeometry(0.42 * scale, 0.3 * scale, 0.1 * scale, 3, 0.01 * scale), shellMat);
  head.position.set(0, 1.13 * scale, -0.02 * scale);
  head.rotation.x = -0.35;
  group.add(plinth, body, head);

  const screen = ownedPaperSheet(
    0.3 * scale,
    0.2 * scale,
    (ctx, cw, ch) => {
      ctx.fillStyle = "#182c48";
      ctx.fillRect(0, 0, cw, ch);
      drawCenteredText(ctx, title, cw * 0.5, ch * 0.22, ch * 0.13, "#9ec8f0");
      drawCenteredText(ctx, ticketNumber, cw * 0.5, ch * 0.54, ch * 0.32, "#d8d8d6");
      drawCenteredText(ctx, prompt, cw * 0.5, ch * 0.84, ch * 0.095, "#b8d6f0", "sans-serif", "normal");
    },
    { roughness: 0.22, emissiveIntensity: 0.85, pxPerM: 650, maxPx: 384 },
  );
  screen.position.set(0, 1.15 * scale, 0.032 * scale);
  screen.rotation.x = -0.35;
  group.add(screen);

  for (const [bx, col] of [
    [-0.09 * scale, "#2e74ba"],
    [0.09 * scale, "#3a9448"],
  ] as const) {
    const btn = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04 * scale, 0.042 * scale, 0.018 * scale, 22).rotateX(Math.PI * 0.5),
      plainMaterial(col, 0.32),
    );
    btn.position.set(bx, 0.86 * scale, 0.174 * scale);
    group.add(btn);
  }

  box(0.15 * scale, 0.014 * scale, 0.022 * scale, darkMat, [-0.075 * scale, 0.7 * scale, 0.165 * scale], group);
  const ticket = new THREE.Mesh(
    new THREE.PlaneGeometry(0.07 * scale, 0.045 * scale),
    new THREE.MeshStandardMaterial({ color: "#d4d0c6", roughness: 0.88, side: THREE.DoubleSide }),
  );
  ticket.rotation.x = -0.9;
  ticket.position.set(0, 0.692 * scale, 0.19 * scale);
  group.add(ticket);

  const label = ownedPaperSheet(
    0.34 * scale,
    0.08 * scale,
    (ctx, cw, ch) => {
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, cw, ch);
      drawCenteredText(
        ctx,
        footer,
        cw * 0.5,
        ch * 0.52,
        Math.min(ch * 0.4, (cw * 0.88) / Math.max(1, footer.length) * 1.4),
        "#d6d6d2",
      );
    },
    { roughness: 0.48, pxPerM: 600, maxPx: 256 },
  );
  label.position.set(0, 0.54 * scale, 0.172 * scale);
  group.add(label);

  return shadowed(group);
}

export interface GuideStandItem {
  label: string;
  badge?: string;
}

export interface GuideStandOptions {
  width?: number;
  height?: number;
  totalHeight?: number;
  title?: string;
  items?: readonly GuideStandItem[];
  accentColor?: THREE.ColorRepresentation;
  frameColor?: THREE.ColorRepresentation;
  draw?: CanvasDraw;
}

export function createGuideStand(opts: GuideStandOptions = {}): THREE.Group {
  const w = Math.max(0.28, opts.width ?? 0.44);
  const h = Math.max(0.36, opts.height ?? 0.62);
  const totalH = Math.max(h + 0.5, opts.totalHeight ?? 1.66);
  const title = opts.title ?? "DIRECTORY";
  const items: readonly GuideStandItem[] = opts.items ?? [
    { label: "RECEPTION DESK", badge: "1" },
    { label: "INQUIRIES & RECORDS", badge: "2" },
    { label: "PERMITS & LICENSES", badge: "3" },
    { label: "PUBLIC SERVICES", badge: "4" },
  ];
  const accent = new THREE.Color(opts.accentColor ?? "#284478").getStyle();

  const group = new THREE.Group();
  group.name = "GuideStand";

  const baseMat = pbrPaintedMetal({ color: "#34383e", roughness: 0.46, metalness: 0.3, resolution: 64 });
  const poleMat = pbrMetal({ color: opts.frameColor ?? "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });

  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.19, 0.032, 28), baseMat);
  foot.position.y = 0.016;
  const boardBottom = totalH - h;
  const poleH = Math.max(0.3, boardBottom);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, poleH, 14), poleMat);
  pole.position.y = poleH * 0.5;
  group.add(foot, pole);

  box(w + 0.036, h + 0.036, 0.022, poleMat, [-(w + 0.036) * 0.5, boardBottom - 0.018, -0.011], group);

  const drawDir: CanvasDraw =
    opts.draw ??
    ((ctx, cw, ch) => {
      ctx.fillStyle = "#d4d2ca";
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, cw, ch * 0.18);
      drawCenteredText(ctx, title, cw * 0.5, ch * 0.095, ch * 0.085, "#d6d6d2");

      const count = Math.max(1, items.length);
      const startY = ch * 0.27;
      const stepY = (ch * 0.66) / count;
      items.forEach((item, i) => {
        const cy = startY + i * stepY;
        const boxH = Math.min(stepY * 0.78, ch * 0.13);
        ctx.fillStyle = "#c4ccd4";
        ctx.fillRect(cw * 0.06, cy - boxH * 0.5, cw * 0.88, boxH);
        ctx.fillStyle = "#282c32";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.font = `bold ${Math.round(Math.min(boxH * 0.44, (cw * 0.62) / Math.max(1, item.label.length) * 1.5))}px sans-serif`;
        ctx.fillText(item.label, cw * 0.1, cy);
        if (item.badge) {
          ctx.fillStyle = "#a83238";
          ctx.beginPath();
          ctx.arc(cw * 0.84, cy, boxH * 0.36, 0, Math.PI * 2);
          ctx.fill();
          drawCenteredText(ctx, item.badge, cw * 0.84, cy, boxH * 0.42, "#d6d6d2");
        }
      });
    });

  const face = ownedPaperSheet(w, h, drawDir, { roughness: 0.46, pxPerM: 520, maxPx: 384 });
  face.position.set(0, boardBottom + h * 0.5, 0.012);
  group.add(face);

  return shadowed(group);
}

export interface AreaMapOptions {
  width?: number;
  height?: number;
  title?: string;
  map?: THREE.Texture;
  draw?: CanvasDraw;
  seed?: number;
  frameColor?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
}

export function createAreaMap(opts: AreaMapOptions = {}): THREE.Group {
  const w = Math.max(0.4, opts.width ?? 1.2);
  const h = Math.max(0.3, opts.height ?? 0.95);
  const title = opts.title ?? "DISTRICT MAP";
  const accent = new THREE.Color(opts.accentColor ?? "#284478").getStyle();
  const rand = createRng(opts.seed ?? 7);

  const group = new THREE.Group();
  group.name = "AreaMap";

  const frame = pbrMetal({ color: opts.frameColor ?? "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const border = 0.024;
  box(w + border * 2, h + border * 2, 0.02, frame, [-(w + border * 2) * 0.5, 0, 0], group);

  let mapPlane: THREE.Mesh;
  if (opts.map) {
    mapPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ map: opts.map, roughness: 0.68 }),
    );
  } else {
    const drawMap: CanvasDraw =
      opts.draw ??
      ((ctx, cw, ch) => {
        ctx.fillStyle = "#d4d0c2";
        ctx.fillRect(0, 0, cw, ch);
        const tints = ["#cfc0b4", "#c2ceb8", "#d2c8a8", "#bac6d4", "#c8bfd0"];
        for (let i = 0; i < 65; i++) {
          ctx.fillStyle = tints[i % tints.length]!;
          ctx.fillRect(
            rand() * cw,
            ch * 0.1 + rand() * ch * 0.86,
            cw * (0.05 + rand() * 0.1),
            ch * (0.04 + rand() * 0.08),
          );
        }

        ctx.strokeStyle = "#72a6cc";
        ctx.lineWidth = Math.max(2, ch * 0.032);
        ctx.beginPath();
        ctx.moveTo(0, ch * 0.74);
        ctx.bezierCurveTo(cw * 0.3, ch * 0.58, cw * 0.62, ch * 0.92, cw, ch * 0.68);
        ctx.stroke();

        ctx.strokeStyle = "#d6d4cc";
        ctx.lineWidth = Math.max(1.5, ch * 0.014);
        for (let i = 1; i < 6; i++) {
          ctx.beginPath();
          ctx.moveTo(cw * (i / 6 + (rand() - 0.5) * 0.04), ch * 0.1);
          ctx.lineTo(cw * (i / 6 + (rand() - 0.5) * 0.04), ch);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, ch * (0.1 + (i / 6) * 0.88));
          ctx.lineTo(cw, ch * (0.1 + (i / 6) * 0.88 + (rand() - 0.5) * 0.04));
          ctx.stroke();
        }

        ctx.strokeStyle = "#b43034";
        ctx.lineWidth = Math.max(1.5, ch * 0.008);
        if (typeof ctx.setLineDash === "function") ctx.setLineDash([cw * 0.02, cw * 0.012]);
        ctx.strokeRect(cw * 0.06, ch * 0.15, cw * 0.88, ch * 0.79);
        if (typeof ctx.setLineDash === "function") ctx.setLineDash([]);

        for (let i = 0; i < 6; i++) {
          ctx.fillStyle = accent;
          ctx.beginPath();
          ctx.arc(cw * (0.14 + rand() * 0.72), ch * (0.2 + rand() * 0.65), cw * 0.012, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = accent;
        ctx.fillRect(0, 0, cw, ch * 0.095);
        drawCenteredText(ctx, title, cw * 0.5, ch * 0.05, ch * 0.056, "#d6d6d2");
      });
    mapPlane = ownedPaperSheet(w, h, drawMap, { roughness: 0.68, pxPerM: 450, maxPx: 512 });
  }
  mapPlane.position.set(0, border + h * 0.5, 0.021);
  group.add(mapPlane);

  return shadowed(group);
}

export interface LeafletRackOptions {
  width?: number;
  height?: number;
  depth?: number;
  tiers?: number;
  columns?: number;
  frameColor?: THREE.ColorRepresentation;
  seed?: number;
}

export function createLeafletRack(opts: LeafletRackOptions = {}): THREE.Group {
  const w = Math.max(0.32, opts.width ?? 0.62);
  const h = Math.max(0.75, opts.height ?? 1.32);
  const d = Math.max(0.24, opts.depth ?? 0.34);
  const tiers = Math.max(1, Math.min(5, Math.round(opts.tiers ?? 3)));
  const columns = Math.max(1, Math.min(4, Math.round(opts.columns ?? 3)));
  const rand = createRng(opts.seed ?? 1);

  const group = new THREE.Group();
  group.name = "LeafletRack";

  const frameMat = pbrPaintedMetal({
    color: opts.frameColor ?? "#b6b8b2",
    roughness: 0.4,
    metalness: 0.3,
    resolution: 64,
  });
  const baseMat = pbrPaintedMetal({ color: "#34383e", roughness: 0.46, metalness: 0.3, resolution: 64 });
  const pocketGlass = clearGlass({ name: "RackAcrylic", color: "#98b0b4", faceOpacity: 0.14, edgeOpacity: 0.45 });

  box(w, 0.025, d, baseMat, [-w * 0.5, 0, -d * 0.5], group);
  for (const sx of [-1, 1] as const) {
    box(0.024, h, 0.032, frameMat, [sx * (w * 0.5 - 0.012) - 0.012, 0, -d * 0.15], group);
  }

  const backBoard = new THREE.Mesh(new THREE.BoxGeometry(w - 0.03, h * 0.72, 0.016), frameMat);
  backBoard.position.set(0, h * 0.62, -d * 0.08);
  backBoard.rotation.x = -0.14;
  group.add(backBoard);

  const accents = ["#284b88", "#b43832", "#2f7a4c", "#c08828", "#62407c"];
  const tierStart = h * 0.34;
  const tierSpan = (h * 0.58) / Math.max(1, tiers);
  const colW = (w - 0.08) / columns;

  const leafletTemplates: THREE.Mesh[] = [];
  for (let t = 0; t < tiers; t++) {
    const y = tierStart + t * tierSpan;
    const zOffset = -d * 0.04 + (tiers - 1 - t) * 0.025;
    box(w - 0.04, 0.012, 0.055, frameMat, [-(w - 0.04) * 0.5, y - 0.006, zOffset], group);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, 0.09, 0.004), pocketGlass);
    lip.position.set(0, y + 0.045, zOffset + 0.053);
    lip.rotation.x = -0.14;
    group.add(lip);

    for (let c = 0; c < columns; c++) {
      const cx = -((columns - 1) * 0.5) * colW + c * colW;
      const colAccent = accents[(t * columns + c + Math.floor(rand() * accents.length)) % accents.length]!;
      const leafW = Math.min(0.14, colW * 0.82);
      const leafH = 0.2;
      let leaflet: THREE.Mesh;
      if (t === 0) {
        leaflet = ownedPaperSheet(
          leafW,
          leafH,
          (ctx, cw, ch) => {
            ctx.fillStyle = "#d4d2ca";
            ctx.fillRect(0, 0, cw, ch);
            ctx.fillStyle = colAccent;
            ctx.fillRect(0, 0, cw, ch * 0.3);
            ctx.fillStyle = "#d6d6d2";
            ctx.fillRect(cw * 0.14, ch * 0.1, cw * 0.72, ch * 0.08);
            ctx.fillStyle = colAccent;
            ctx.beginPath();
            ctx.arc(cw * 0.5, ch * 0.54, cw * 0.18, 0, Math.PI * 2);
            ctx.fill();
            drawTextLines(ctx, cw * 0.14, ch * 0.78, cw * 0.72, 3, ch * 0.065, { color: "#444850", seed: t * 11 + c + 1 });
          },
          { roughness: 0.65, pxPerM: 400, maxPx: 256 },
        );
        leafletTemplates.push(leaflet);
      } else {
        const src = leafletTemplates[(c + t) % leafletTemplates.length]!;
        leaflet = new THREE.Mesh(src.geometry, src.material);
      }
      leaflet.position.set(cx, y + leafH * 0.5 + 0.006, zOffset + 0.026);
      leaflet.rotation.x = -0.14;
      group.add(leaflet);
    }
  }

  return shadowed(group);
}

export interface ExecutiveDeskOptions {
  width?: number;
  depth?: number;
  height?: number;
  woodColor?: THREE.ColorRepresentation;
  trimColor?: THREE.ColorRepresentation;
  blotterColor?: THREE.ColorRepresentation;
  hardwareColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface ExecutiveDeskHandle {
  group: THREE.Group;
  topY: number;
  kneeClearance: { width: number; height: number; depth: number };
  dispose: () => void;
}

export function createExecutiveDesk(opts: ExecutiveDeskOptions = {}): ExecutiveDeskHandle {
  const w = Math.max(1.4, opts.width ?? 2.0);
  const d = Math.max(0.7, opts.depth ?? 0.9);
  const h = Math.max(0.68, opts.height ?? 0.76);

  const group = new THREE.Group();
  group.name = "ExecutiveDesk";

  const wood = pbrWood({
    color: opts.woodColor ?? "#543222",
    roughness: 0.36,
    clearcoat: 0.42,
    clearcoatRoughness: 0.22,
    resolution: 128,
    seed: 1,
  });
  const trimWood = pbrWood({
    color: opts.trimColor ?? "#42261a",
    roughness: 0.42,
    clearcoat: 0.25,
    resolution: 64,
    seed: 3,
  });
  const brass = pbrMetal({
    color: opts.hardwareColor ?? "#c29d4c",
    roughness: 0.24,
    metalness: 0.92,
    resolution: 64,
  });
  const blotterMat = pbrLeather({
    color: opts.blotterColor ?? "#2c3438",
    roughness: 0.58,
    resolution: 64,
  });

  const topThick = 0.044;
  const plinthH = 0.055;
  const pedW = Math.min(0.44, w * 0.24);
  const pedH = h - topThick - plinthH;
  const pedD = d - 0.1;

  const top = new THREE.Mesh(new RoundedBoxGeometry(w, topThick, d, 3, 0.008), wood);
  top.position.set(0, h - topThick * 0.5, 0);
  group.add(top);

  const blotter = new THREE.Mesh(
    new RoundedBoxGeometry(Math.min(0.76, w * 0.42), 0.004, Math.min(0.48, d * 0.54), 2, 0.002),
    blotterMat,
  );
  blotter.position.set(0, h + 0.002, -d * 0.14);
  group.add(blotter);

  for (const sx of [-1, 1] as const) {
    const px = sx * (w * 0.5 - 0.04 - pedW * 0.5);
    box(pedW - 0.03, plinthH, pedD - 0.04, trimWood, [px - (pedW - 0.03) * 0.5, 0, -(pedD - 0.04) * 0.5], group);
    box(pedW, pedH, pedD, wood, [px - pedW * 0.5, plinthH, -pedD * 0.5], group);

    const drawerCount = 3;
    const dPitch = (pedH - 0.04) / drawerCount;
    for (let i = 0; i < drawerCount; i++) {
      const dy = plinthH + 0.02 + (i + 0.5) * dPitch;
      const front = new THREE.Mesh(new RoundedBoxGeometry(pedW - 0.03, dPitch - 0.016, 0.018, 2, 0.003), wood);
      front.position.set(px, dy, -pedD * 0.5 - 0.008);
      const pull = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.012, 0.016), brass);
      pull.position.set(px, dy, -pedD * 0.5 - 0.022);
      group.add(front, pull);
    }
  }

  const kneeW = w - 0.08 - pedW * 2;
  const kneeH = h - topThick - 0.06;
  const modestyZ = pedD * 0.5 - 0.03;
  box(kneeW + 0.02, kneeH, 0.028, trimWood, [-(kneeW + 0.02) * 0.5, plinthH + 0.04, modestyZ], group);
  const framePanel = new THREE.Mesh(new RoundedBoxGeometry(kneeW - 0.08, kneeH - 0.12, 0.012, 2, 0.003), wood);
  framePanel.position.set(0, plinthH + 0.04 + kneeH * 0.5, modestyZ + 0.026);
  group.add(framePanel);

  const centerDrawer = new THREE.Mesh(new RoundedBoxGeometry(Math.min(0.68, kneeW * 0.7), 0.056, pedD * 0.65, 2, 0.004), wood);
  centerDrawer.position.set(0, h - topThick - 0.028, -pedD * 0.14);
  group.add(centerDrawer);

  shadowed(group);

  return {
    group,
    topY: h,
    kneeClearance: {
      width: Math.max(0.4, kneeW),
      height: Math.max(0.45, h - topThick - 0.06),
      depth: pedD - 0.04,
    },
    dispose: () => disposeObject3D(group),
  };
}

export interface ExecutiveChairOptions {
  width?: number;
  depth?: number;
  height?: number;
  seatY?: number;
  leatherColor?: THREE.ColorRepresentation;
  frameColor?: THREE.ColorRepresentation;
}

export interface ExecutiveChairHandle {
  group: THREE.Group;
  seatY: number;
  dispose: () => void;
}

export function createExecutiveChair(opts: ExecutiveChairOptions = {}): ExecutiveChairHandle {
  const w = Math.max(0.52, opts.width ?? 0.66);
  const d = Math.max(0.5, opts.depth ?? 0.64);
  const seatY = Math.max(0.38, opts.seatY ?? 0.48);
  const totalH = Math.max(seatY + 0.45, opts.height ?? 1.18);

  const group = new THREE.Group();
  group.name = "ExecutiveChair";

  const leather = pbrLeather({ color: opts.leatherColor ?? "#2c2e32", roughness: 0.46, resolution: 64 });
  const metal = pbrMetal({ color: opts.frameColor ?? "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const casterMat = pbrRubber({ color: "#2c2e32", roughness: 0.8, resolution: 64 });

  const wheelR = 0.026;
  const hubY = wheelR * 2 + 0.03;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.045, 20), metal);
  hub.position.y = hubY;
  group.add(hub);

  const armReach = Math.min(w, d) * 0.48;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const arm = new THREE.Group();
    arm.rotation.y = a;
    const leg = new THREE.Mesh(new RoundedBoxGeometry(0.032, 0.026, armReach, 2, 0.005), metal);
    leg.position.set(0, hubY - 0.006, armReach * 0.5);
    leg.rotation.x = 0.06;
    const caster = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, 0.034, 16).rotateZ(Math.PI * 0.5), casterMat);
    caster.position.set(0, wheelR, armReach - 0.02);
    arm.add(leg, caster);
    group.add(arm);
  }

  const colH = Math.max(0.14, seatY - 0.09 - hubY);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, colH, 16), metal);
  column.position.y = hubY + colH * 0.5;
  group.add(column);

  const seatThick = 0.095;
  const seatW = w - 0.14;
  const seatD = d - 0.12;
  const seat = new THREE.Mesh(new RoundedBoxGeometry(seatW, seatThick, seatD, 4, 0.026), leather);
  seat.position.set(0, seatY - seatThick * 0.5, 0.02);
  group.add(seat);

  const backH = totalH - seatY + 0.04;
  const backGroup = new THREE.Group();
  backGroup.position.set(0, seatY - 0.02, -seatD * 0.44);
  backGroup.rotation.x = -0.11;

  const spine = new THREE.Mesh(new RoundedBoxGeometry(0.075, backH * 0.55, 0.03, 2, 0.006), metal);
  spine.position.set(0, backH * 0.25, -0.045);
  const backrest = new THREE.Mesh(new RoundedBoxGeometry(seatW * 0.94, backH, 0.095, 4, 0.028), leather);
  backrest.position.set(0, backH * 0.5, 0);
  const headrest = new THREE.Mesh(new RoundedBoxGeometry(seatW * 0.62, 0.14, 0.075, 3, 0.025), leather);
  headrest.position.set(0, backH - 0.08, 0.02);
  backGroup.add(spine, backrest, headrest);
  group.add(backGroup);

  const armY = seatY + 0.19;
  for (const sx of [-1, 1] as const) {
    const ax = sx * (seatW * 0.5 + 0.036);
    const stem = new THREE.Mesh(new RoundedBoxGeometry(0.022, 0.2, 0.032, 2, 0.004), metal);
    stem.position.set(ax, seatY + 0.08, 0.0);
    const pad = new THREE.Mesh(new RoundedBoxGeometry(0.068, 0.034, seatD * 0.68, 3, 0.012), leather);
    pad.position.set(ax, armY, 0.02);
    group.add(stem, pad);
  }

  shadowed(group);

  return {
    group,
    seatY,
    dispose: () => disposeObject3D(group),
  };
}

export interface LoungeSofaOptions {
  seats?: 2 | 3;
  width?: number;
  depth?: number;
  height?: number;
  seatY?: number;
  upholsteryColor?: THREE.ColorRepresentation;
  legColor?: THREE.ColorRepresentation;
  material?: "leather" | "fabric";
  seed?: number;
}

export interface LoungeSofaHandle {
  group: THREE.Group;
  seatY: number;
  dispose: () => void;
}

export interface LoungeArmchairOptions {
  width?: number;
  depth?: number;
  height?: number;
  seatY?: number;
  upholsteryColor?: THREE.ColorRepresentation;
  legColor?: THREE.ColorRepresentation;
  material?: "leather" | "fabric";
  seed?: number;
}

export type LoungeArmchairHandle = LoungeSofaHandle;

function buildLoungeSeating(
  name: string,
  seats: 1 | 2 | 3,
  defaultWidth: number,
  opts: Omit<LoungeSofaOptions, "seats"> = {},
): LoungeSofaHandle {
  const w = Math.max(seats === 1 ? 0.72 : 1.2, opts.width ?? defaultWidth);
  const d = Math.max(0.72, opts.depth ?? 0.86);
  const seatY = Math.max(0.35, opts.seatY ?? 0.43);
  const h = Math.max(seatY + 0.3, opts.height ?? 0.84);

  const group = new THREE.Group();
  group.name = name;

  const upholstery =
    opts.material === "fabric"
      ? pbrFabric({ color: opts.upholsteryColor ?? "#545d68", roughness: 0.86, sheen: 0.7, resolution: 64 })
      : pbrLeather({ color: opts.upholsteryColor ?? "#2c2e32", roughness: 0.44, resolution: 64 });
  const legMat = pbrWood({ color: opts.legColor ?? "#3a281d", roughness: 0.45, resolution: 64 });

  const legH = 0.14;
  const armW = seats === 1 ? 0.13 : 0.15;
  const deckH = Math.max(0.12, seatY - legH - 0.12);
  const innerW = w - armW * 2;

  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.016, legH, 12), legMat);
      leg.position.set(sx * (w * 0.5 - 0.08), legH * 0.5, sz * (d * 0.5 - 0.08));
      group.add(leg);
    }
    const arm = new THREE.Mesh(new RoundedBoxGeometry(armW, seatY + 0.18 - legH, d - 0.02, 4, 0.028), upholstery);
    arm.position.set(sx * (w * 0.5 - armW * 0.5), legH + (seatY + 0.18 - legH) * 0.5, 0);
    group.add(arm);
  }

  const deck = new THREE.Mesh(new RoundedBoxGeometry(innerW + 0.02, deckH, d - 0.04, 3, 0.018), upholstery);
  deck.position.set(0, legH + deckH * 0.5, 0);
  const backFrame = new THREE.Mesh(new RoundedBoxGeometry(innerW + 0.04, h - legH, 0.18, 4, 0.03), upholstery);
  backFrame.position.set(0, legH + (h - legH) * 0.5, -d * 0.5 + 0.09);
  group.add(deck, backFrame);

  const cushW = (innerW - (seats - 1) * 0.012) / seats;
  const cushH = seatY - (legH + deckH);
  const cushD = d - 0.2;
  for (let i = 0; i < seats; i++) {
    const cx = -innerW * 0.5 + cushW * 0.5 + i * (cushW + 0.012);
    const seatCush = new THREE.Mesh(new RoundedBoxGeometry(cushW, cushH, cushD, 4, 0.026), upholstery);
    seatCush.position.set(cx, seatY - cushH * 0.5, 0.07);
    const backCush = new THREE.Mesh(new RoundedBoxGeometry(cushW - 0.01, h - seatY + 0.03, 0.15, 4, 0.03), upholstery);
    backCush.position.set(cx, seatY + (h - seatY) * 0.5, -d * 0.5 + 0.24);
    backCush.rotation.x = -0.14;
    group.add(seatCush, backCush);
  }

  if (seats > 1) {
    for (const sx of [-1, 1] as const) {
      const bolster = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.28, 0.3, 3, 0.04), upholstery);
      bolster.position.set(sx * (innerW * 0.5 - 0.08), seatY + 0.13, 0.02);
      bolster.rotation.z = sx * 0.28;
      group.add(bolster);
    }
  }

  shadowed(group);

  return {
    group,
    seatY,
    dispose: () => disposeObject3D(group),
  };
}

export function createLoungeSofa(opts: LoungeSofaOptions = {}): LoungeSofaHandle {
  const seats = opts.seats === 2 ? 2 : 3;
  return buildLoungeSeating("LoungeSofa", seats, seats === 2 ? 1.56 : 2.16, opts);
}

export function createLoungeArmchair(opts: LoungeArmchairOptions = {}): LoungeArmchairHandle {
  return buildLoungeSeating("LoungeArmchair", 1, 0.88, opts);
}

export interface BeamSeatsOptions {
  seats?: number;
  width?: number;
  depth?: number;
  height?: number;
  seatY?: number;
  seatColor?: THREE.ColorRepresentation;
  frameColor?: THREE.ColorRepresentation;
  armrests?: boolean;
}

export interface BeamSeatsHandle {
  group: THREE.Group;
  seatY: number;
  dispose: () => void;
}

export function createBeamSeats(opts: BeamSeatsOptions = {}): BeamSeatsHandle {
  const seats = Math.max(1, Math.round(opts.seats ?? 3));
  const w = Math.max(0.55 * seats, opts.width ?? seats * 0.58 + 0.12);
  const d = Math.max(0.5, opts.depth ?? 0.62);
  const seatY = Math.max(0.36, opts.seatY ?? 0.44);
  const h = Math.max(seatY + 0.3, opts.height ?? 0.82);
  const armrests = opts.armrests ?? true;

  const group = new THREE.Group();
  group.name = "BeamSeats";

  const frameMat = pbrMetal({ color: opts.frameColor ?? "#b6bcc4", roughness: 0.24, metalness: 0.9, resolution: 64 });
  const beamMat = pbrPaintedMetal({ color: "#34383e", roughness: 0.46, metalness: 0.3, resolution: 64 });
  const seatMat = pbrPlastic({ color: opts.seatColor ?? "#38485c", roughness: 0.46, resolution: 64 });
  const footMat = pbrRubber({ color: "#2c2e32", roughness: 0.8, resolution: 64 });

  const beamY = seatY - 0.08;
  box(w - 0.12, 0.052, 0.065, beamMat, [-(w - 0.12) * 0.5, beamY, -0.0525], group);

  const legPositions = seats <= 3 ? [-w * 0.42, w * 0.42] : [-w * 0.44, 0, w * 0.44];
  for (const lx of legPositions) {
    const col = new THREE.Mesh(new RoundedBoxGeometry(0.044, beamY, 0.056, 2, 0.005), frameMat);
    col.position.set(lx, beamY * 0.5, -0.02);
    const footBar = new THREE.Mesh(new RoundedBoxGeometry(0.044, 0.03, d - 0.12, 2, 0.006), frameMat);
    footBar.position.set(lx, 0.032, 0);
    group.add(col, footBar);
    for (const fz of [-(d - 0.12) * 0.42, (d - 0.12) * 0.42]) {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.017, 12), footMat);
      pad.position.set(lx, 0.0085, fz);
      group.add(pad);
    }
  }

  const slotW = (w - 0.14) / seats;
  const shellW = Math.min(0.49, slotW - 0.05);
  for (let i = 0; i < seats; i++) {
    const sx = -((seats - 1) * 0.5) * slotW + i * slotW;
    const seatPan = new THREE.Mesh(new RoundedBoxGeometry(shellW, 0.038, d - 0.18, 3, 0.012), seatMat);
    seatPan.position.set(sx, seatY - 0.019, 0.04);
    const backH = h - seatY + 0.02;
    const backShell = new THREE.Mesh(new RoundedBoxGeometry(shellW, backH, 0.034, 3, 0.012), seatMat);
    backShell.position.set(sx, seatY + backH * 0.5 - 0.01, -d * 0.5 + 0.13);
    backShell.rotation.x = -0.14;
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.034, backH * 0.55, 0.018), beamMat);
    spine.position.set(sx, beamY + backH * 0.35, -d * 0.5 + 0.1);
    spine.rotation.x = -0.14;
    group.add(seatPan, backShell, spine);
  }

  if (armrests) {
    for (const sx of [-1, 1] as const) {
      const ax = sx * (w * 0.5 - 0.035);
      const loop = new THREE.Mesh(new RoundedBoxGeometry(0.026, 0.19, d * 0.52, 2, 0.008), frameMat);
      loop.position.set(ax, seatY + 0.085, 0.02);
      const topPad = new THREE.Mesh(new RoundedBoxGeometry(0.036, 0.018, d * 0.52, 2, 0.006), footMat);
      topPad.position.set(ax, seatY + 0.184, 0.02);
      group.add(loop, topPad);
    }
  }

  shadowed(group);

  return {
    group,
    seatY,
    dispose: () => disposeObject3D(group),
  };
}

export interface DeskLampOptions {
  height?: number;
  color?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
  bulbEmissive?: number;
  on?: boolean;
}

export interface DeskLampHandle {
  group: THREE.Group;
  setOn: (on: boolean) => void;
  dispose: () => void;
}

export function createDeskLamp(opts: DeskLampOptions = {}): DeskLampHandle {
  const scale = Math.max(0.6, (opts.height ?? 0.46) / 0.46);
  const maxEmissive = Math.max(0, Math.min(2.2, opts.bulbEmissive ?? 1.6));
  const group = new THREE.Group();
  group.name = "DeskLamp";

  const bodyMat = pbrPaintedMetal({
    color: opts.color ?? "#34383e",
    roughness: 0.46,
    metalness: 0.3,
    resolution: 64,
  });
  const jointMat = pbrMetal({
    color: opts.accentColor ?? "#b6bcc4",
    roughness: 0.24,
    metalness: 0.9,
    resolution: 64,
  });
  const linerMat = new THREE.MeshStandardMaterial({
    color: "#d4d2ca",
    emissive: "#ffe4b5",
    emissiveIntensity: opts.on === false ? 0 : maxEmissive * 0.4,
    roughness: 0.3,
    side: THREE.DoubleSide,
  });
  const bulbMat = new THREE.MeshStandardMaterial({
    name: "DeskLampBulb",
    color: "#d6d0c2",
    emissive: "#ffe2ae",
    emissiveIntensity: opts.on === false ? 0 : maxEmissive,
    roughness: 0.25,
  });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.085 * scale, 0.095 * scale, 0.022 * scale, 28), bodyMat);
  base.position.y = 0.011 * scale;
  const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.02 * scale, 0.024 * scale, 0.032 * scale, 16), jointMat);
  turret.position.set(0, 0.036 * scale, -0.02 * scale);
  group.add(base, turret);

  const elbowPos = new THREE.Vector3(0, 0.24 * scale, -0.095 * scale);
  const wristPos = new THREE.Vector3(0, 0.41 * scale, 0.075 * scale);

  const addStrutPair = (from: THREE.Vector3, to: THREE.Vector3) => {
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    for (const sx of [-1, 1] as const) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.004 * scale, 0.004 * scale, len, 8), bodyMat);
      rod.position.copy(mid);
      rod.position.x = sx * 0.011 * scale;
      rod.quaternion.copy(quat);
      group.add(rod);
    }
  };

  addStrutPair(new THREE.Vector3(0, 0.048 * scale, -0.02 * scale), elbowPos);
  addStrutPair(elbowPos, wristPos);

  for (const pt of [elbowPos, wristPos]) {
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.013 * scale, 0.013 * scale, 0.032 * scale, 14).rotateZ(Math.PI * 0.5), jointMat);
    pin.position.copy(pt);
    group.add(pin);
  }

  const head = new THREE.Group();
  head.position.set(0, 0.39 * scale, 0.115 * scale);
  head.rotation.x = 0.42;

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.026 * scale, 0.038 * scale, 0.048 * scale, 22), bodyMat);
  cap.position.y = 0.038 * scale;
  const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.038 * scale, 0.082 * scale, 0.11 * scale, 28, 1, true), bodyMat);
  shade.position.y = -0.038 * scale;
  const liner = new THREE.Mesh(new THREE.CylinderGeometry(0.036 * scale, 0.079 * scale, 0.106 * scale, 24, 1, true), linerMat);
  liner.position.y = -0.038 * scale;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.024 * scale, 16, 12), bulbMat);
  bulb.position.y = -0.024 * scale;
  head.add(cap, shade, liner, bulb);
  group.add(head);

  shadowed(group);

  const setOn = (on: boolean): void => {
    bulbMat.emissiveIntensity = on ? maxEmissive : 0;
    linerMat.emissiveIntensity = on ? maxEmissive * 0.4 : 0;
  };

  return {
    group,
    setOn,
    dispose: () => disposeObject3D(group),
  };
}

export interface FilingCabinetOptions {
  width?: number;
  depth?: number;
  height?: number;
  drawers?: 2 | 3 | 4;
  color?: THREE.ColorRepresentation;
  hardwareColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface FilingCabinetHandle {
  group: THREE.Group;
  topY: number;
  dispose: () => void;
}

export function createFilingCabinet(opts: FilingCabinetOptions = {}): FilingCabinetHandle {
  const drawers = opts.drawers === 2 ? 2 : opts.drawers === 4 ? 4 : 3;
  const w = Math.max(0.38, opts.width ?? 0.48);
  const d = Math.max(0.42, opts.depth ?? 0.6);
  const h = Math.max(0.55, opts.height ?? (drawers === 2 ? 0.72 : drawers === 4 ? 1.32 : 1.02));

  const group = new THREE.Group();
  group.name = "FilingCabinet";

  const steelMat = pbrPaintedMetal({
    color: opts.color ?? "#c4bfb4",
    roughness: 0.46,
    metalness: 0.22,
    resolution: 64,
  });
  const trimMat = pbrPaintedMetal({
    color: "#34383e",
    roughness: 0.46,
    metalness: 0.3,
    resolution: 64,
  });
  const chrome = pbrMetal({
    color: opts.hardwareColor ?? "#b6bcc4",
    roughness: 0.24,
    metalness: 0.9,
    resolution: 64,
  });

  const kickH = 0.045;
  const shellH = h - kickH;
  box(w - 0.02, kickH, d - 0.04, trimMat, [-(w - 0.02) * 0.5, 0, -(d - 0.04) * 0.5], group);
  box(w, shellH, d, steelMat, [-w * 0.5, kickH, -d * 0.5], group);

  const padTop = 0.024;
  const padBot = 0.02;
  const gap = 0.008;
  const usableH = shellH - padTop - padBot;
  const drawerH = (usableH - gap * (drawers - 1)) / drawers;
  const frontW = w - 0.036;

  for (let i = 0; i < drawers; i++) {
    const cy = kickH + padBot + drawerH * 0.5 + i * (drawerH + gap);
    const front = new THREE.Mesh(
      new RoundedBoxGeometry(frontW, drawerH, 0.02, 2, 0.004),
      steelMat,
    );
    front.position.set(0, cy, d * 0.5 + 0.006);

    const handle = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.016, 0.018, 2, 0.003), chrome);
    handle.position.set(0, cy + drawerH * 0.2, d * 0.5 + 0.022);

    const holder = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.038, 0.005), chrome);
    holder.position.set(0, cy - drawerH * 0.06, d * 0.5 + 0.017);
    const card = new THREE.Mesh(
      new THREE.BoxGeometry(0.074, 0.026, 0.002),
      pbrPaper({ color: "#d4d0c6", roughness: 0.88, resolution: 64 }),
    );
    card.position.set(0, cy - drawerH * 0.06, d * 0.5 + 0.02);

    group.add(front, handle, holder, card);
  }

  shadowed(group);

  return {
    group,
    topY: h,
    dispose: () => disposeObject3D(group),
  };
}

export interface FormTrayOptions {
  width?: number;
  depth?: number;
  slots?: number;
  color?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
  title?: string;
  seed?: number;
}

export function createFormTray(opts: FormTrayOptions = {}): THREE.Group {
  const w = Math.max(0.18, opts.width ?? 0.25);
  const d = Math.max(0.24, opts.depth ?? 0.33);
  const slots = Math.max(1, Math.min(4, Math.round(opts.slots ?? 1)));
  const seed = opts.seed ?? 1;
  const accent = new THREE.Color(opts.accentColor ?? "#284478").getStyle();
  const title = opts.title ?? "APPLICATION FORM";

  const group = new THREE.Group();
  group.name = "FormTray";

  const trayMat = pbrPlastic({ color: opts.color ?? "#cfc3aa", roughness: 0.48, resolution: 64 });
  const wallT = 0.006;

  if (slots === 1) {
    box(w, 0.008, d, trayMat, [-w * 0.5, 0, -d * 0.5], group);
    box(wallT, 0.038, d, trayMat, [-w * 0.5, 0, -d * 0.5], group);
    box(wallT, 0.038, d, trayMat, [w * 0.5 - wallT, 0, -d * 0.5], group);
    box(w, 0.038, wallT, trayMat, [-w * 0.5, 0, -d * 0.5], group);

    const sheetW = w - 0.04;
    const sheetD = d - 0.033;
    const stackMat = pbrPaper({ color: "#d4d0c6", roughness: 0.88, resolution: 64 });
    box(sheetW, 0.02, sheetD, stackMat, [-sheetW * 0.5, 0.008, -sheetD * 0.5 + 0.005], group);
    const topSheet = ownedPaperSheet(
      sheetW,
      sheetD,
      (ctx, cw, ch) => {
        drawPaperGrain(ctx, cw, ch, { base: "#d6d2c8", seed });
        ctx.fillStyle = accent;
        ctx.fillRect(cw * 0.1, ch * 0.08, cw * 0.8, ch * 0.08);
        drawCenteredText(ctx, title, cw * 0.5, ch * 0.12, Math.min(ch * 0.045, (cw * 0.72) / Math.max(1, title.length) * 1.4), "#d6d6d2");
        drawTextLines(ctx, cw * 0.1, ch * 0.24, cw * 0.8, 8, ch * 0.08, { color: "#444850", seed });
      },
      { roughness: 0.88, pxPerM: 600, maxPx: 256 },
    );
    topSheet.rotation.x = -Math.PI * 0.5;
    topSheet.position.set(0, 0.029, 0.005);
    group.add(topSheet);
  } else {
    const totalW = w * slots + 0.015 * (slots - 1);
    box(totalW, 0.014, d, trayMat, [-totalW * 0.5, 0, -d * 0.5], group);
    box(totalW, 0.14, 0.014, trayMat, [-totalW * 0.5, 0.014, -d * 0.5], group);
    for (let i = 0; i < slots; i++) {
      const sx = -totalW * 0.5 + w * 0.5 + i * (w + 0.015);
      box(w - 0.01, 0.045, 0.01, trayMat, [sx - (w - 0.01) * 0.5, 0.014, d * 0.25], group);
      const form = ownedPaperSheet(
        w - 0.03,
        0.22,
        (ctx, cw, ch) => {
          drawPaperGrain(ctx, cw, ch, { base: "#d6d2c8", seed: seed + i });
          ctx.fillStyle = accent;
          ctx.fillRect(cw * 0.1, ch * 0.08, cw * 0.8, ch * 0.09);
          drawTextLines(ctx, cw * 0.1, ch * 0.25, cw * 0.8, 6, ch * 0.1, { color: "#444850", seed: seed + i });
        },
        { roughness: 0.88, pxPerM: 450, maxPx: 256 },
      );
      form.position.set(sx, 0.125, -d * 0.08);
      form.rotation.x = -0.22;
      group.add(form);
    }
  }

  return shadowed(group);
}
