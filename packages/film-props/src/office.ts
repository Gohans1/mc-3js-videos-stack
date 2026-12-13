import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createCanvasTexture, createPaperSheet, drawPaperGrain, drawTextLines, type CanvasDraw } from "film-stage/canvas";
import { box } from "film-stage/set-kit";

import {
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
import { createRng, shadowed } from "./shared";

export interface VenetianBlindsOptions {
  color?: THREE.ColorRepresentation;
  tiltRad?: number;
  pitch?: number;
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
): THREE.Group {
  const group = new THREE.Group();
  group.name = "VenetianBlinds";
  const pitch = opts.pitch ?? 0.022;
  const tiltRad = opts.tiltRad ?? 0.55;
  const count = Math.max(1, Math.floor((drop - 0.04) / pitch));
  const slatMat = pbrPaintedMetal({
    color: opts.color ?? "#bab4a8",
    roughness: 0.42,
    metalness: 0.25,
    resolution: 256,
  });
  const slat = new THREE.InstancedMesh(
    new THREE.BoxGeometry(Math.max(0.04, width - 0.02), 0.0008, 0.025),
    slatMat,
    count,
  );
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), tiltRad);
  const scale = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    pos.set(0, -0.05 - i * pitch, 0);
    matrix.compose(pos, quat, scale);
    slat.setMatrixAt(i, matrix);
  }
  slat.instanceMatrix.needsUpdate = true;
  slat.castShadow = true;
  slat.receiveShadow = true;
  group.add(slat);

  const rail = pbrPaintedMetal({ color: "#b2aca0", roughness: 0.38, metalness: 0.3, resolution: 256 });
  box(width, 0.035, 0.045, rail, [-width * 0.5, -0.035, -0.0225], group);
  box(Math.max(0.04, width - 0.02), 0.018, 0.03, rail, [-width * 0.5 + 0.01, -drop, -0.015], group);

  const cordMat = pbrFabric({ color: "#9c968a", roughness: 0.88, resolution: 128 });
  for (const x of [-width * 0.32, width * 0.32]) {
    box(0.0025, drop - 0.02, 0.0025, cordMat, [x, -drop, 0.008], group);
  }
  const wandMat = pbrPlastic({ color: "#c4c0b6", roughness: 0.32, resolution: 128 });
  const wand = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, Math.min(0.65, drop * 0.65), 8), wandMat);
  wand.position.set(width * 0.44, -Math.min(0.65, drop * 0.65) * 0.5 - 0.035, 0.022);
  group.add(wand);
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
  const tile = createCanvasTexture(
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
  const frameMat = pbrPaintedMetal({ color: "#b6b5ae", roughness: 0.42, metalness: 0.25, resolution: 256 });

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
  const bodyMat = pbrPaintedMetal({ color: "#c9c7c0", roughness: 0.44, resolution: 256 });
  box(size, 0.035, size, bodyMat, [-size * 0.5, -0.035, -size * 0.5], group);

  const intakeSize = size * 0.58;
  const grille = createCanvasTexture(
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
    { pxPerM: 400 },
  );
  const intake = new THREE.Mesh(
    new THREE.PlaneGeometry(intakeSize, intakeSize),
    new THREE.MeshStandardMaterial({ map: grille, roughness: 0.78 }),
  );
  intake.rotation.x = Math.PI * 0.5;
  intake.position.y = -0.0365;
  group.add(intake);

  const slot = pbrPlastic({ color: "#2d2f33", roughness: 0.58, resolution: 128 });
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
  const bodyMat = pbrPlastic({ color: "#cbc9c2", roughness: 0.5, resolution: 256 });
  const ventMat = pbrPlastic({ color: "#303236", roughness: 0.66, resolution: 128 });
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
  const chrome = pbrMetal({ color: "#c4c8ce", roughness: 0.2, metalness: 0.94, resolution: 128 });
  const escutcheon = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.012, 18), chrome);
  escutcheon.position.y = -0.006;
  const drop = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.014, 0.036, 12), chrome);
  drop.position.y = -0.024;
  const bulb = new THREE.Mesh(
    new THREE.CylinderGeometry(0.003, 0.003, 0.016, 8),
    pbrPlastic({ color: "#a82828", roughness: 0.22, resolution: 128 }),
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
  const ringMat = pbrPlastic({ color: "#c9c7c0", roughness: 0.48, resolution: 128 });
  const trimMat = pbrPlastic({ color: "#2d3035", roughness: 0.36, resolution: 128 });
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
    pbrMetal({ color: "#b6babf", roughness: 0.32, metalness: 0.85, resolution: 128 }),
  );
  bezel.position.y = -0.004;
  const face = createPaperSheet(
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
    { roughness: 0.72, pxPerM: 800 },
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

  for (const turn of [0, Math.PI]) {
    const face = createPaperSheet(0.42, 0.14, draw, {
      roughness: 0.38,
      emissiveIntensity,
      pxPerM: 900,
    });
    (face.material as THREE.MeshStandardMaterial).side = THREE.FrontSide;
    face.rotation.y = turn;
    face.position.set(0, -drop - 0.07, turn ? -0.016 : 0.016);
    group.add(face);
  }

  const housingMat = pbrPaintedMetal({ color: "#b2b4ae", roughness: 0.38, metalness: 0.35, resolution: 256 });
  box(0.44, 0.15, 0.03, housingMat, [-0.22, -drop - 0.145, -0.015], group);
  const chrome = pbrMetal({ color: "#c2c6cc", roughness: 0.22, metalness: 0.92, resolution: 128 });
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
  const face = createCanvasTexture(width, height, opts.draw ?? defaultDraw, {
    pxPerM: 1200,
    maxPx: 1400,
  });
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshPhysicalMaterial({ map: face, roughness: 0.18, clearcoat: 0.78, clearcoatRoughness: 0.1 }),
  );
  board.position.set(0, height * 0.5 + yOff, 0.012);
  group.add(board);

  const frame = pbrMetal({ color: "#a8aeb5", roughness: 0.3, metalness: 0.86, resolution: 256 });
  const cornerMat = pbrPlastic({ color: "#2d3035", roughness: 0.45, resolution: 128 });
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
      pbrPlastic({ color: c, roughness: 0.36, resolution: 128 }),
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
      pbrPlastic({ color: c, roughness: 0.32, resolution: 128 }),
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
    resolution: 256,
  });
  box(width, height, 0.02, corkMat, [-width * 0.5, border, 0], group);
  const rim = pbrMetal({ color: "#a8aeb5", roughness: 0.32, metalness: 0.85, resolution: 256 });
  box(width + border * 2, border, 0.03, rim, [-width * 0.5 - border, height + border, 0], group);
  box(width + border * 2, border, 0.03, rim, [-width * 0.5 - border, 0, 0], group);
  box(border, height, 0.03, rim, [-width * 0.5 - border, border, 0], group);
  box(border, height, 0.03, rim, [width * 0.5, border, 0], group);

  const cols = Math.max(1, Math.round(width / 0.34));
  const rows = Math.max(1, Math.round(height / 0.38));
  const maxNotes = Math.min(noteCount, cols * rows);
  for (let i = 0; i < maxNotes; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const bg = palette[Math.floor(rand() * palette.length) % palette.length]!;
    const nw = Math.min(width / cols - 0.04, 0.2 + rand() * 0.06);
    const nh = Math.min(height / rows - 0.04, 0.24 + rand() * 0.08);
    const noteSeed = Math.floor(rand() * 100000) + 1;
    const note = createPaperSheet(
      nw,
      nh,
      (ctx, w, h) => {
        drawPaperGrain(ctx, w, h, { base: bg, amplitude: 8, seed: noteSeed });
        drawTextLines(ctx, w * 0.12, h * 0.2, w * 0.76, 6, h * 0.11, {
          color: "#444850",
          seed: noteSeed,
        });
      },
      { roughness: 0.85, pxPerM: 600 },
    );
    const nx = -width * 0.5 + (c + 0.5) * (width / cols) + (rand() - 0.5) * 0.03;
    const ny = border + height - (r + 0.5) * (height / rows) + (rand() - 0.5) * 0.025;
    note.position.set(nx, ny, 0.022 + i * 0.0005);
    note.rotation.z = (rand() - 0.5) * 0.12;
    group.add(note);

    const pin = new THREE.Mesh(
      new THREE.SphereGeometry(0.008, 10, 8),
      pbrPlastic({ color: ["#b8302c", "#2d64b8", "#358a48"][i % 3]!, roughness: 0.3, resolution: 128 }),
    );
    pin.position.set(nx, ny + nh * 0.42, 0.028 + i * 0.0005);
    group.add(pin);
  }
  return shadowed(group);
}

export function createNameplate(title: string, opts: NameplateOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "Nameplate";
  const wood = pbrWood({ color: opts.woodColor ?? "#523520", roughness: 0.44, resolution: 256 });
  const baseMesh = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.025, 0.072, 2, 0.004), wood);
  baseMesh.position.set(0, 0.0125, 0);
  group.add(baseMesh);

  const plate = createCanvasTexture(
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
    { pxPerM: 2200, maxPx: 1024 },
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
  const screwMat = pbrMetal({ color: "#b89352", roughness: 0.22, metalness: 0.92, resolution: 128 });
  for (const sx of [-0.128, 0.128]) {
    const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.002, 10).rotateX(Math.PI * 0.5), screwMat);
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
    resolution: 256,
  });
  const doorSteel = pbrPaintedMetal({
    color: opts.color ?? "#4d555e",
    roughness: 0.4,
    metalness: 0.25,
    repeat: [2, 2],
    resolution: 256,
  });
  const chrome = pbrMetal({ color: "#b4bac2", roughness: 0.24, metalness: 0.92, resolution: 128 });

  box(w, 0.02, d, steel, [-w * 0.5, h - 0.02, -d * 0.5], group);
  box(w, 0.08, d, steel, [-w * 0.5, 0, -d * 0.5], group);
  box(0.02, h, d, steel, [-w * 0.5, 0, -d * 0.5], group);
  box(0.02, h, d, steel, [w * 0.5 - 0.02, 0, -d * 0.5], group);
  box(w, h, 0.01, steel, [-w * 0.5, 0, -d * 0.5], group);

  const lower = Math.min(0.8, h * 0.45);
  box(w - 0.04, lower - 0.08, 0.015, doorSteel, [-w * 0.5 + 0.02, 0.08, d * 0.5 - 0.015], group);
  box(0.004, lower - 0.09, 0.016, pbrPlastic({ color: "#282a2e", roughness: 0.5, resolution: 128 }), [-0.002, 0.085, d * 0.5 - 0.014], group);
  for (const hx of [-0.045, 0.045]) {
    box(0.012, 0.11, 0.014, chrome, [hx - 0.006, lower * 0.52, d * 0.5], group);
  }
  for (const y of [lower, lower + (h - lower) * 0.5]) {
    box(w - 0.04, 0.015, d - 0.02, steel, [-w * 0.5 + 0.02, y, -d * 0.5 + 0.01], group);
  }

  const spine = createCanvasTexture(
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
  const bodyMats = colours.map((c) => pbrPlastic({ color: c, roughness: 0.5, resolution: 128 }));
  const binderGeo = new THREE.BoxGeometry(1, 1, 1);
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

  const glass = new THREE.MeshPhysicalMaterial({
    color: "#b8c4c8",
    transparent: true,
    opacity: 0.18,
    roughness: 0.06,
    metalness: 0.1,
    clearcoat: 1,
    depthWrite: false,
  });
  for (const [i, x] of [-w * 0.5 + 0.02, 0].entries()) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.5 - 0.02, Math.max(0.05, h - lower - 0.04)), glass);
    pane.position.set(x + (w * 0.5 - 0.02) * 0.5, lower + (h - lower) * 0.5, d * 0.5 - 0.01 - i * 0.012);
    group.add(pane);
  }
  return shadowed(group);
}

export function createBookcase(opts: BookcaseOptions = {}): THREE.Group {
  const w = opts.width ?? 1.0;
  const h = opts.height ?? 2.3;
  const d = opts.depth ?? 0.4;
  const shelves = Math.max(1, opts.shelves ?? 6);
  const rand = createRng(opts.seed ?? 1);
  const group = new THREE.Group();
  group.name = "Bookcase";

  const wood = pbrWood({ color: opts.woodColor ?? "#523520", roughness: 0.48, repeat: [2, 3], resolution: 256 });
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

  const spine = createCanvasTexture(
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

  const leatherSample = pbrLeather({ color: "#523426", roughness: 0.56, resolution: 128 });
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

  const books = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({
      map: spine,
      bumpMap: leatherSample.bumpMap,
      bumpScale: 0.008,
      roughness: 0.56,
    }),
    Math.max(1, items.length),
  );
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

  const steel = pbrPaintedMetal({ color: opts.color ?? "#30343a", roughness: 0.42, metalness: 0.3, repeat: [2, 2], resolution: 256 });
  const doorMat = pbrPaintedMetal({ color: "#3a3f46", roughness: 0.38, metalness: 0.35, resolution: 256 });
  const standMat = pbrPaintedMetal({ color: "#2b2e33", roughness: 0.54, metalness: 0.25, resolution: 256 });
  const rubberFootMat = pbrRubber({ color: "#282a2e", roughness: 0.82, resolution: 128 });
  const chrome = pbrMetal({ color: "#c2c7ce", roughness: 0.2, metalness: 0.94, resolution: 128 });

  const footH = 0.022;
  for (const fx of [-w * 0.38, w * 0.38]) {
    for (const fz of [-d * 0.38, d * 0.38]) {
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, footH, 14), rubberFootMat);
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

  for (const hy of [standH + bodyH * 0.22, standH + bodyH * 0.78]) {
    const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.06, 14), chrome);
    hinge.position.set(-w * 0.5 + 0.012, hy, d * 0.5 + 0.008);
    group.add(hinge);
  }

  const keypadBezel = new THREE.Mesh(
    new RoundedBoxGeometry(0.104, 0.136, 0.008, 2, 0.004),
    pbrPlastic({ color: "#282a2e", roughness: 0.4, resolution: 128 }),
  );
  keypadBezel.position.set(-w * 0.15, standH + bodyH * 0.62, d * 0.5 + 0.012);
  group.add(keypadBezel);

  const padTex = createCanvasTexture(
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
  for (let s = 0; s < 3; s++) {
    const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.075, 12), chrome);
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
  const brass = pbrMetal({ color: opts.metalColor ?? "#b89352", roughness: 0.28, metalness: 0.88, resolution: 256 });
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
    resolution: 256,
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

  const mat = pbrPaper({ color: "#d4cfc4", roughness: 0.88, resolution: 256 });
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
      drawPaperGrain(ctx, w, h, { base: "#d6d2c8", seed: opts.seed ?? 1 });
      ctx.fillStyle = "#2b2c30";
      ctx.font = `bold ${Math.round(h * 0.04)}px sans-serif`;
      ctx.fillText("MEMORANDUM", w * 0.1, h * 0.1);
      drawTextLines(ctx, w * 0.1, h * 0.18, w * 0.8, 12, h * 0.05, {
        color: "#44464a",
        seed: opts.seed ?? 1,
      });
    });

  const topSheet = createPaperSheet(width, depth, topDraw, { roughness: 0.88, pxPerM: 1200 });
  topSheet.rotation.set(-Math.PI * 0.5, 0, (rand() - 0.5) * 0.14);
  topSheet.position.set(0, height + 0.0005, 0);
  group.add(topSheet);
  return shadowed(group);
}

export function createPenStand(opts: PenStandOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "PenStand";
  const bodyMat = pbrPlastic({ color: opts.color ?? "#2c2f34", roughness: 0.42, resolution: 128 });
  const cordMat = pbrRubber({ color: "#282a2e", roughness: 0.78, resolution: 128 });
  const brass = pbrMetal({ color: "#b89352", roughness: 0.24, metalness: 0.9, resolution: 128 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.04, 0.02, 24), bodyMat);
  base.position.y = 0.01;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.014, 14), brass);
  collar.position.set(0, 0.024, 0.004);
  const pen = new THREE.Mesh(
    new THREE.CylinderGeometry(0.005, 0.004, 0.14, 10),
    pbrPlastic({ color: opts.penColor ?? "#284888", roughness: 0.34, resolution: 128 }),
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
  const frameMat = pbrPlastic({ color: opts.color ?? "#2c2f34", roughness: 0.44, resolution: 256 });
  const postMat = pbrMetal({ color: "#9ba0a8", roughness: 0.28, metalness: 0.88, resolution: 128 });
  const paperMat = pbrPaper({ color: "#d2cdc2", roughness: 0.88, resolution: 256 });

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
    resolution: 256,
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
    resolution: 256,
  });
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.085, 0.12, 2, 0.004), boxMat);
  mesh.position.y = 0.0425;
  const slot = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.002, 0.032),
    pbrPlastic({ color: "#2a2c30", roughness: 0.55, resolution: 128 }),
  );
  slot.position.y = 0.0855;
  const tissue = new THREE.Mesh(
    new THREE.ConeGeometry(0.04, 0.07, 6, 1, true),
    pbrPaper({ color: "#d4d2cc", roughness: 0.94, side: THREE.DoubleSide, resolution: 128 }),
  );
  tissue.position.y = 0.11;
  tissue.rotation.set(0.2, 0.4, 0.1);
  group.add(mesh, slot, tissue);
  return shadowed(group);
}

export function createWaterCooler(opts: WaterCoolerOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = "WaterCooler";
  const bodyMat = pbrPlastic({ color: opts.color ?? "#d2cfc6", roughness: 0.42, repeat: [1, 2], resolution: 256 });
  const alcoveMat = pbrPlastic({ color: "#282a2e", roughness: 0.58, resolution: 128 });
  const grateMat = pbrMetal({ color: "#a4aab2", roughness: 0.28, metalness: 0.88, resolution: 128 });
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.32, 1.0, 0.32, 3, 0.012), bodyMat);
  body.position.y = 0.5;
  group.add(body);

  box(0.24, 0.2, 0.02, alcoveMat, [-0.12, 0.62, 0.15], group);
  box(0.2, 0.02, 0.07, grateMat, [-0.1, 0.62, 0.15], group);
  for (const [x, c] of [
    [-0.05, "#2a68c8"],
    [0.05, "#c43428"],
  ] as const) {
    box(0.025, 0.04, 0.035, pbrPlastic({ color: c, roughness: 0.34, resolution: 128 }), [x - 0.0125, 0.77, 0.165], group);
  }
  const neckCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.058, 0.062, 0.028, 20),
    pbrPlastic({ color: "#365c8c", roughness: 0.38, resolution: 128 }),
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
  const binMat = pbrPlastic({ color: opts.color ?? "#3a3d42", roughness: 0.46, resolution: 256 });
  const headMat = pbrPlastic({ color: "#2c2f34", roughness: 0.38, resolution: 256 });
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

  const baseMat = pbrRubber({ color: opts.baseColor ?? "#282a2e", roughness: 0.76, resolution: 128 });
  const brassMat = pbrMetal({
    color: opts.domeColor ?? "#c8a24e",
    metalness: 0.94,
    roughness: 0.2,
    resolution: 128,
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
