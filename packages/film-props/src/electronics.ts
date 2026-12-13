import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createCanvas, createCanvasTexture, type CanvasDraw } from "film-stage/canvas";

import { getBundledTexture, pbrMetal, pbrPlastic, pbrRubber } from "./materials";
import { shadowed } from "./shared";

export interface SmartphoneOptions {
  width?: number;
  height?: number;
  depth?: number;
  frameColor?: THREE.ColorRepresentation;
  backColor?: THREE.ColorRepresentation;
  screenMap?: THREE.Texture;
  screenDraw?: CanvasDraw;
  emissiveIntensity?: number;
}

export interface SmartphoneHandle {
  group: THREE.Group;
  screen: THREE.Mesh;
  setGlint: (k: number) => void;
  dispose: () => void;
}

export interface DeskPhoneOptions {
  color?: THREE.ColorRepresentation;
  screenColor?: THREE.ColorRepresentation;
  screenDraw?: CanvasDraw;
}

export interface DeskPhoneHandle {
  group: THREE.Group;
  base: THREE.Group;
  handset: THREE.Group;
  held: (worldMatrix?: THREE.Matrix4) => void;
  hungUp: () => void;
  dispose: () => void;
}

export interface MonitorOptions {
  width?: number;
  height?: number;
  screenMap?: THREE.Texture;
  screenDraw?: CanvasDraw;
  emissiveIntensity?: number;
  color?: THREE.ColorRepresentation;
}

export interface MonitorHandle {
  group: THREE.Group;
  screen: THREE.Mesh;
  dispose: () => void;
}

export interface KeyboardMouseOptions {
  layout?: "ansi" | "jis";
  color?: THREE.ColorRepresentation;
  padColor?: THREE.ColorRepresentation;
}

export interface KeyboardMouseHandle {
  group: THREE.Group;
  keyboard: THREE.Group;
  mouse: THREE.Group;
  pad: THREE.Mesh;
  dispose: () => void;
}

export interface WallTVOptions {
  width?: number;
  height?: number;
  screenMap?: THREE.Texture;
  screenDraw?: CanvasDraw;
  headline?: string;
  ticker?: string;
  emissiveIntensity?: number;
  color?: THREE.ColorRepresentation;
}

export interface WallTVHandle {
  group: THREE.Group;
  screen: THREE.Mesh;
  dispose: () => void;
}

export interface FlashlightOptions {
  length?: number;
  color?: THREE.ColorRepresentation;
  beamLength?: number;
  beamOpacity?: number;
}

export interface FlashlightHandle {
  group: THREE.Group;
  setBeam: (intensity: number) => void;
  dispose: () => void;
}

function disposeObjectTree(root: THREE.Object3D, ownedTextures: ReadonlySet<THREE.Texture>): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Sprite) {
      if (obj.geometry) geometries.add(obj.geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat) materials.add(mat);
      }
    }
  });

  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  for (const t of ownedTextures) t.dispose();
}

function roundedShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w * 0.5;
  const y = -h * 0.5;
  const rr = Math.min(r, w * 0.45, h * 0.45);
  s.moveTo(x + rr, y);
  s.lineTo(x + w - rr, y);
  s.quadraticCurveTo(x + w, y, x + w, y + rr);
  s.lineTo(x + w, y + h - rr);
  s.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  s.lineTo(x + rr, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - rr);
  s.lineTo(x, y + rr);
  s.quadraticCurveTo(x, y, x + rr, y);
  return s;
}

function roundedPanelGeometry(w: number, h: number, r: number): THREE.ShapeGeometry {
  const geo = new THREE.ShapeGeometry(roundedShape(w, h, r), 12);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  }
  return geo;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function createGlintTexture(): THREE.CanvasTexture {
  const canvas = createCanvas(256, 256);
  const g = canvas.getContext("2d");
  if (g) {
    const bloom = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    const stops: readonly [number, number][] = [
      [0, 1],
      [0.03, 0.88],
      [0.08, 0.45],
      [0.18, 0.16],
      [0.35, 0.05],
      [0.65, 0.015],
      [1, 0],
    ];
    for (const [r, a] of stops) {
      bloom.addColorStop(r, `rgba(255,248,236,${a})`);
    }
    g.fillStyle = bloom;
    g.fillRect(0, 0, 256, 256);
    const streak = g.createLinearGradient(56, 0, 200, 0);
    streak.addColorStop(0, "rgba(255,255,255,0)");
    streak.addColorStop(0.5, "rgba(255,255,255,0.22)");
    streak.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = streak;
    g.fillRect(56, 127, 144, 2);
  }
  const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const defaultPhoneScreenDraw: CanvasDraw = (ctx, w, h) => {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#0b1322");
  grad.addColorStop(0.45, "#15253c");
  grad.addColorStop(1, "#1e1a32");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(w * 0.5, h * 0.35, w * 0.05, w * 0.5, h * 0.35, w * 0.72);
  glow.addColorStop(0, "rgba(74, 142, 210, 0.28)");
  glow.addColorStop(1, "rgba(10, 16, 28, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = "rgba(232, 238, 245, 0.85)";
  for (let i = 0; i < 4; i++) {
    const bh = h * (0.01 + i * 0.005);
    ctx.fillRect(w * (0.72 + i * 0.018), h * 0.045 - bh, w * 0.011, bh);
  }
  ctx.strokeStyle = "rgba(232, 238, 245, 0.8)";
  ctx.lineWidth = Math.max(1, w * 0.006);
  drawRoundedRect(ctx, w * 0.82, h * 0.032, w * 0.09, h * 0.015, h * 0.004);
  ctx.stroke();
  ctx.fillStyle = "#52c47c";
  ctx.fillRect(w * 0.826, h * 0.035, w * 0.068, h * 0.009);

  ctx.fillStyle = "#cfd8e3";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `600 ${Math.round(h * 0.032)}px sans-serif`;
  ctx.fillText("TUESDAY, DEC 13", w * 0.5, h * 0.145);
  ctx.fillStyle = "#eef2f7";
  ctx.font = `bold ${Math.round(h * 0.145)}px sans-serif`;
  ctx.fillText("09:41", w * 0.5, h * 0.235);

  const cards = [
    { title: "DISPATCH LOG", body: "Unit 4 arrived at North Gate", accent: "#4ea8de", y: 0.42 },
    { title: "CALENDAR", body: "Briefing in Room B  •  10:00", accent: "#e09f3e", y: 0.56 },
    { title: "SECURITY", body: "Perimeter sensors nominal", accent: "#52b788", y: 0.7 },
  ];
  for (const card of cards) {
    ctx.fillStyle = "rgba(26, 36, 52, 0.78)";
    drawRoundedRect(ctx, w * 0.07, h * card.y, w * 0.86, h * 0.115, w * 0.06);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.lineWidth = Math.max(1, w * 0.004);
    ctx.stroke();

    ctx.fillStyle = card.accent;
    drawRoundedRect(ctx, w * 0.11, h * (card.y + 0.025), w * 0.024, h * 0.065, w * 0.012);
    ctx.fill();

    ctx.textAlign = "left";
    ctx.fillStyle = "#b8c7d9";
    ctx.font = `bold ${Math.round(h * 0.024)}px sans-serif`;
    ctx.fillText(card.title, w * 0.16, h * (card.y + 0.042));
    ctx.fillStyle = "#e4ebf3";
    ctx.font = `${Math.round(h * 0.026)}px sans-serif`;
    ctx.fillText(card.body, w * 0.16, h * (card.y + 0.08));
  }

  for (const cx of [0.18, 0.82]) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
    ctx.beginPath();
    ctx.arc(w * cx, h * 0.9, w * 0.075, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
  drawRoundedRect(ctx, w * 0.34, h * 0.96, w * 0.32, h * 0.008, h * 0.004);
  ctx.fill();
};

export function createSmartphone(opts: SmartphoneOptions = {}): SmartphoneHandle {
  const width = opts.width ?? 0.075;
  const height = opts.height ?? 0.155;
  const depth = opts.depth ?? 0.008;
  const cornerR = Math.min(width, height) * 0.14;
  const bevel = Math.min(0.0012, depth * 0.15);

  const group = new THREE.Group();
  group.name = "Smartphone";
  const ownedTextures = new Set<THREE.Texture>();

  const frameMat = pbrMetal({
    color: opts.frameColor ?? "#686e78",
    roughness: 0.28,
    metalness: 0.88,
    resolution: 128,
  });
  const bezelMat = new THREE.MeshPhysicalMaterial({
    color: "#282a2e",
    roughness: 0.15,
    metalness: 0,
    clearcoat: 0.92,
    clearcoatRoughness: 0.06,
  });
  const backMat = pbrPlastic({
    color: opts.backColor ?? "#363b44",
    roughness: 0.34,
    metalness: 0.08,
    resolution: 128,
  });

  const centerY = height * 0.5;
  const coreDepth = Math.max(0.001, depth - bevel * 2);
  const bodyGeo = new THREE.ExtrudeGeometry(
    roundedShape(width - bevel * 2, height - bevel * 2, cornerR - bevel),
    {
      depth: coreDepth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 3,
      curveSegments: 12,
    },
  );
  bodyGeo.translate(0, centerY, -coreDepth * 0.5);
  const body = new THREE.Mesh(bodyGeo, frameMat);
  group.add(body);

  const glassGeo = roundedPanelGeometry(width - 0.0025, height - 0.0025, cornerR - 0.0012);
  glassGeo.translate(0, centerY, depth * 0.5 + 0.00015);
  const glass = new THREE.Mesh(glassGeo, bezelMat);
  group.add(glass);

  const externalMap = opts.screenMap;
  let screenMap: THREE.Texture;
  if (externalMap) {
    screenMap = externalMap;
  } else {
    const tex = createCanvasTexture(width - 0.006, height - 0.006, opts.screenDraw ?? defaultPhoneScreenDraw, {
      pxPerM: 3200,
      maxPx: 1024,
    });
    ownedTextures.add(tex);
    screenMap = tex;
  }

  const screenMat = new THREE.MeshPhysicalMaterial({
    color: "#282828",
    emissive: "#ffffff",
    emissiveMap: screenMap,
    emissiveIntensity: opts.emissiveIntensity ?? 0.85,
    roughness: 0.1,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
  });
  const screenGeo = roundedPanelGeometry(width - 0.006, height - 0.006, cornerR - 0.003);
  screenGeo.translate(0, centerY, depth * 0.5 + 0.00035);
  const screen = new THREE.Mesh(screenGeo, screenMat);
  screen.name = "Smartphone screen";
  group.add(screen);

  const islandGeo = roundedPanelGeometry(width * 0.28, height * 0.036, height * 0.018);
  islandGeo.translate(0, height - 0.011, depth * 0.5 + 0.00055);
  const island = new THREE.Mesh(islandGeo, bezelMat);
  group.add(island);

  const backGeo = roundedPanelGeometry(width - 0.0025, height - 0.0025, cornerR - 0.0012);
  backGeo.rotateY(Math.PI);
  backGeo.translate(0, centerY, -depth * 0.5 - 0.00015);
  const back = new THREE.Mesh(backGeo, backMat);
  group.add(back);

  for (const [xSide, yOff, btnH] of [
    [-width * 0.5 - 0.0005, height * 0.65, height * 0.11],
    [-width * 0.5 - 0.0005, height * 0.49, height * 0.11],
    [width * 0.5 + 0.0005, height * 0.58, height * 0.14],
  ] as const) {
    const btn = new THREE.Mesh(new THREE.BoxGeometry(0.0016, btnH, depth * 0.38), frameMat);
    btn.position.set(xSide, yOff, 0);
    group.add(btn);
  }

  const bumpSize = width * 0.43;
  const bumpGeo = new THREE.ExtrudeGeometry(roundedShape(bumpSize, bumpSize, bumpSize * 0.22), {
    depth: 0.0016,
    bevelEnabled: true,
    bevelThickness: 0.0005,
    bevelSize: 0.0005,
    bevelSegments: 2,
  });
  bumpGeo.rotateY(Math.PI);
  const bump = new THREE.Mesh(bumpGeo, backMat);
  bump.position.set(-width * 0.23, height - bumpSize * 0.72, -depth * 0.5 - 0.0008);
  group.add(bump);

  const ringMat = pbrMetal({ color: "#8a919b", roughness: 0.2, metalness: 0.92, resolution: 128 });
  const lensMat = new THREE.MeshPhysicalMaterial({
    color: "#282b34",
    roughness: 0.06,
    metalness: 0.25,
    clearcoat: 1,
  });
  const lensOffsets: readonly [number, number][] = [
    [-width * 0.33, height - bumpSize * 0.52],
    [-width * 0.14, height - bumpSize * 0.52],
    [-width * 0.235, height - bumpSize * 0.9],
  ];
  const ringGeo = new THREE.CylinderGeometry(bumpSize * 0.19, bumpSize * 0.19, 0.0022, 24);
  ringGeo.rotateX(Math.PI * 0.5);
  const lensGeo = new THREE.CylinderGeometry(bumpSize * 0.145, bumpSize * 0.145, 0.0025, 20);
  lensGeo.rotateX(Math.PI * 0.5);
  for (const [lx, ly] of lensOffsets) {
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(lx, ly, -depth * 0.5 - 0.0021);
    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.position.set(lx, ly, -depth * 0.5 - 0.0023);
    group.add(ring, lens);
  }

  const flashMat = new THREE.MeshPhysicalMaterial({
    color: "#d4ccb6",
    roughness: 0.22,
    clearcoat: 0.8,
  });
  const flash = new THREE.Mesh(
    new THREE.CylinderGeometry(bumpSize * 0.085, bumpSize * 0.085, 0.001, 14).rotateX(Math.PI * 0.5),
    flashMat,
  );
  flash.position.set(-width * 0.14, height - bumpSize * 0.9, -depth * 0.5 - 0.0022);
  group.add(flash);

  const glintTex = createGlintTexture();
  ownedTextures.add(glintTex);
  const glint = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glintTex,
      color: "#fff6e6",
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
  );
  glint.material.color.multiplyScalar(4);
  glint.position.set(-width * 0.25, height - 0.015, depth * 0.5 + 0.0025);
  glint.scale.setScalar(0.02);
  glint.visible = false;
  group.add(glint);

  shadowed(group);

  const setGlint = (k: number): void => {
    const clamped = Math.max(0, k);
    glint.visible = clamped > 0.001;
    glint.material.opacity = Math.min(1, clamped);
    glint.scale.setScalar(0.02 + 0.09 * Math.min(1, clamped));
  };

  return {
    group,
    screen,
    setGlint,
    dispose: () => disposeObjectTree(group, ownedTextures),
  };
}

const defaultDeskPhoneScreenDraw: CanvasDraw = (ctx, w, h) => {
  ctx.fillStyle = "#1c3140";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(183, 216, 235, 0.3)";
  ctx.lineWidth = Math.max(1, h * 0.02);
  ctx.strokeRect(w * 0.03, h * 0.06, w * 0.94, h * 0.88);
  ctx.fillStyle = "#b7d8eb";
  ctx.font = `bold ${Math.round(h * 0.26)}px monospace`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("LINE 1  ACTIVE", w * 0.08, h * 0.34);
  ctx.fillStyle = "#8ab4cc";
  ctx.font = `${Math.round(h * 0.22)}px monospace`;
  ctx.fillText("10:24 AM  •  EXT 204", w * 0.08, h * 0.7);
};

export function createDeskPhone(opts: DeskPhoneOptions = {}): DeskPhoneHandle {
  const ownedTextures = new Set<THREE.Texture>();
  const plastic = pbrPlastic({
    color: opts.color ?? "#2c2f34",
    roughness: 0.44,
    metalness: 0.04,
    resolution: 256,
  });
  const cordRubber = pbrRubber({
    color: "#282a2e",
    roughness: 0.78,
    resolution: 128,
  });
  const bezelMat = pbrPlastic({ color: "#282a2e", roughness: 0.25, resolution: 128 });
  const group = new THREE.Group();
  group.name = "DeskPhone";

  const base = new THREE.Group();
  base.name = "DeskPhoneBase";

  const foot = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.012, 0.21), cordRubber);
  foot.position.y = 0.006;

  const body = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.055, 0.22, 3, 0.01), plastic);
  body.position.set(0, 0.042, 0);
  body.rotation.x = -0.12;

  const screenBezel = new THREE.Mesh(new RoundedBoxGeometry(0.098, 0.008, 0.048, 2, 0.003), bezelMat);
  screenBezel.position.set(0.036, 0.069, -0.04);
  screenBezel.rotation.x = -0.12;

  const screenMap = createCanvasTexture(0.09, 0.04, opts.screenDraw ?? defaultDeskPhoneScreenDraw, {
    pxPerM: 1800,
    maxPx: 512,
  });
  ownedTextures.add(screenMap);
  const screenMat = new THREE.MeshPhysicalMaterial({
    color: "#283036",
    emissive: opts.screenColor ?? "#6fa8c8",
    emissiveMap: screenMap,
    emissiveIntensity: 0.65,
    roughness: 0.18,
    clearcoat: 0.6,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.04), screenMat);
  screen.rotation.x = -Math.PI * 0.5 - 0.12;
  screen.position.set(0.036, 0.0735, -0.04);

  const keyGeo = new THREE.BoxGeometry(0.014, 0.005, 0.011);
  const keyMat = pbrPlastic({ color: "#8e949d", roughness: 0.42, resolution: 128 });
  const accentGreenMat = pbrPlastic({ color: "#327a4d", roughness: 0.4, resolution: 128 });
  const accentRedMat = pbrPlastic({ color: "#9e3430", roughness: 0.4, resolution: 128 });
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      const k = new THREE.Mesh(keyGeo, keyMat);
      k.position.set(0.014 + c * 0.02, 0.068 - r * 0.0028, 0.012 + r * 0.017);
      k.rotation.x = -0.12;
      base.add(k);
    }
  }
  const callKey = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.005, 0.01), accentGreenMat);
  callKey.position.set(0.074, 0.068, 0.012);
  callKey.rotation.x = -0.12;
  const endKey = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.005, 0.01), accentRedMat);
  endKey.position.set(0.074, 0.065, 0.03);
  endKey.rotation.x = -0.12;

  const cradleHook = new THREE.Mesh(new RoundedBoxGeometry(0.018, 0.009, 0.022, 2, 0.003), bezelMat);
  cradleHook.position.set(-0.055, 0.072, -0.055);
  cradleHook.rotation.x = -0.12;

  base.add(foot, body, screenBezel, screen, callKey, endKey, cradleHook);
  group.add(base);

  const handset = new THREE.Group();
  handset.name = "DeskPhoneHandset";
  handset.matrixAutoUpdate = false;
  const grip = new THREE.Mesh(new RoundedBoxGeometry(0.042, 0.19, 0.028, 3, 0.012), plastic);
  const cupGeo = new RoundedBoxGeometry(0.05, 0.055, 0.03, 3, 0.013);
  const grilleGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.003, 16).rotateX(Math.PI * 0.5);
  for (const y of [0.075, -0.075]) {
    const cup = new THREE.Mesh(cupGeo, plastic);
    cup.position.set(0, y, 0.018);
    const grille = new THREE.Mesh(grilleGeo, bezelMat);
    grille.position.set(0, y, 0.033);
    handset.add(cup, grille);
  }
  handset.add(grip);
  group.add(handset);

  const cord = new THREE.Mesh(new THREE.BufferGeometry(), cordRubber);
  cord.name = "DeskPhoneCord";
  group.add(cord);

  const coilTurns = 48;
  const coilRadius = 0.007;
  const wireRadius = 0.0024;
  const coilSamples = 220;
  const up = new THREE.Vector3(0, 1, 0);
  const altX = new THREE.Vector3(1, 0, 0);
  const plugLocal = new THREE.Vector3(0, -0.1, -0.004);
  const jackLocal = new THREE.Vector3(-0.1, 0.028, 0.06);
  const plug = new THREE.Vector3();
  const jack = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const axisA = new THREE.Vector3();
  const axisB = new THREE.Vector3();
  const point = new THREE.Vector3();

  const rebuildCord = (sag: number): void => {
    plug.copy(plugLocal).applyMatrix4(handset.matrix);
    base.updateMatrix();
    jack.copy(jackLocal).applyMatrix4(base.matrix);
    const span = Math.max(0.02, plug.distanceTo(jack));
    const p1 = plug.clone().lerp(jack, 0.3);
    p1.y = Math.max(0.008, p1.y - sag * span);
    const p2 = plug.clone().lerp(jack, 0.7);
    p2.y = Math.max(0.008, p2.y - sag * span * 0.8);
    const spine = new THREE.CatmullRomCurve3([plug.clone(), p1, p2, jack.clone()]);
    const coil: THREE.Vector3[] = [];
    for (let i = 0; i <= coilSamples; i++) {
      const u = i / coilSamples;
      spine.getTangentAt(u, tangent);
      axisA.crossVectors(tangent, Math.abs(tangent.y) > 0.95 ? altX : up).normalize();
      axisB.crossVectors(tangent, axisA);
      const ang = u * coilTurns * Math.PI * 2;
      const r = coilRadius * Math.min(1, u * 12, (1 - u) * 12);
      spine.getPointAt(u, point);
      coil.push(
        point
          .clone()
          .addScaledVector(axisA, Math.cos(ang) * r)
          .addScaledVector(axisB, Math.sin(ang) * r),
      );
    }
    cord.geometry.dispose();
    cord.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), coilSamples * 2, wireRadius, 5);
  };

  const rest = new THREE.Matrix4();
  const groupInv = new THREE.Matrix4();
  const held = (worldMatrix?: THREE.Matrix4): void => {
    group.updateMatrixWorld(true);
    if (worldMatrix) {
      groupInv.copy(group.matrixWorld).invert();
      handset.matrix.multiplyMatrices(groupInv, worldMatrix);
    }
    handset.updateMatrixWorld(true);
    rebuildCord(0.12);
  };

  const hungUp = (): void => {
    group.updateMatrixWorld(true);
    rest.makeRotationX(Math.PI * 0.5 - 0.12).setPosition(-0.055, 0.112, 0);
    handset.matrix.multiplyMatrices(base.matrix, rest);
    handset.updateMatrixWorld(true);
    rebuildCord(0.05);
  };

  hungUp();
  shadowed(group);

  return {
    group,
    base,
    handset,
    held,
    hungUp,
    dispose: () => disposeObjectTree(group, ownedTextures),
  };
}

const defaultMonitorDraw: CanvasDraw = (ctx, w, h) => {
  ctx.fillStyle = "#161d29";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#222c3d";
  ctx.fillRect(0, 0, w, h * 0.085);
  ctx.fillStyle = "#d2dae6";
  ctx.font = `bold ${Math.round(h * 0.04)}px sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("SYSTEM TERMINAL  —  MONITOR 01", w * 0.03, h * 0.042);

  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = i === 0 ? "#c85050" : i === 1 ? "#d4a64a" : "#4ea86a";
    ctx.beginPath();
    ctx.arc(w * (0.91 + i * 0.025), h * 0.042, h * 0.013, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = "#1c2636";
  ctx.fillRect(w * 0.035, h * 0.13, w * 0.6, h * 0.78);
  ctx.fillRect(w * 0.66, h * 0.13, w * 0.305, h * 0.78);

  const lineColors = ["#6eb892", "#78a6d2", "#c8a86a", "#88b4cc", "#6eb892"];
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = lineColors[i % lineColors.length]!;
    ctx.fillRect(
      w * (0.06 + (i % 3) * 0.02),
      h * (0.18 + i * 0.056),
      w * (0.22 + ((i * 7) % 5) * 0.06),
      h * 0.022,
    );
  }
  ctx.fillStyle = "#487aa6";
  for (let i = 0; i < 6; i++) {
    ctx.fillRect(w * 0.69, h * (0.19 + i * 0.1), w * 0.24, h * 0.048);
  }
  ctx.fillStyle = "#26364d";
  ctx.fillRect(0, h * 0.94, w, h * 0.06);
};

export function createMonitor(opts: MonitorOptions = {}): MonitorHandle {
  const width = opts.width ?? 0.54;
  const height = opts.height ?? 0.32;
  const ownedTextures = new Set<THREE.Texture>();

  const bezelMat = pbrPlastic({
    color: opts.color ?? "#2a2d32",
    roughness: 0.46,
    resolution: 256,
  });
  const standMat = pbrMetal({
    color: "#a8aeb5",
    roughness: 0.28,
    metalness: 0.88,
    repeat: [2, 2],
    resolution: 256,
  });

  const group = new THREE.Group();
  group.name = "Monitor";

  const baseThick = 0.011;
  const foot = new THREE.Mesh(new RoundedBoxGeometry(0.22, baseThick, 0.19, 2, 0.004), standMat);
  foot.position.set(0, baseThick * 0.5, -0.015);

  const panelY = 0.12 + height * 0.5;
  const stemH = panelY - baseThick;
  const stem = new THREE.Mesh(new RoundedBoxGeometry(0.046, stemH, 0.026, 2, 0.005), standMat);
  stem.position.set(0, baseThick + stemH * 0.5, -0.052);

  const vesa = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.11, 0.022, 2, 0.004), bezelMat);
  vesa.position.set(0, panelY, -0.034);

  const bezelSide = 0.009;
  const chinH = 0.018;
  const housingDepth = 0.024;
  const backPlate = new THREE.Mesh(
    new RoundedBoxGeometry(width + bezelSide * 2, height + bezelSide + chinH, housingDepth, 2, 0.004),
    bezelMat,
  );
  backPlate.position.set(0, panelY - (chinH - bezelSide) * 0.5, -0.015);

  const topLip = new THREE.Mesh(new THREE.BoxGeometry(width + bezelSide * 2, bezelSide, 0.005), bezelMat);
  topLip.position.set(0, panelY + height * 0.5 + bezelSide * 0.5, -0.001);
  const botLip = new THREE.Mesh(new THREE.BoxGeometry(width + bezelSide * 2, chinH, 0.005), bezelMat);
  botLip.position.set(0, panelY - height * 0.5 - chinH * 0.5, -0.001);
  const leftLip = new THREE.Mesh(new THREE.BoxGeometry(bezelSide, height, 0.005), bezelMat);
  leftLip.position.set(-width * 0.5 - bezelSide * 0.5, panelY, -0.001);
  const rightLip = new THREE.Mesh(new THREE.BoxGeometry(bezelSide, height, 0.005), bezelMat);
  rightLip.position.set(width * 0.5 + bezelSide * 0.5, panelY, -0.001);

  const led = new THREE.Mesh(
    new THREE.SphereGeometry(0.0022, 8, 6),
    new THREE.MeshStandardMaterial({
      color: "#48b878",
      emissive: "#52e88a",
      emissiveIntensity: 1.4,
      roughness: 0.25,
    }),
  );
  led.position.set(width * 0.45, panelY - height * 0.5 - chinH * 0.5, 0.0018);

  let screenMap: THREE.Texture;
  if (opts.screenMap) {
    screenMap = opts.screenMap;
  } else if (opts.screenDraw) {
    const tex = createCanvasTexture(width, height, opts.screenDraw, { pxPerM: 1800, maxPx: 1280 });
    ownedTextures.add(tex);
    screenMap = tex;
  } else {
    const bundled = getBundledTexture("monitor_ui");
    if (bundled) {
      screenMap = bundled;
    } else {
      const tex = createCanvasTexture(width, height, defaultMonitorDraw, { pxPerM: 1800, maxPx: 1280 });
      ownedTextures.add(tex);
      screenMap = tex;
    }
  }

  const screenMat = new THREE.MeshPhysicalMaterial({
    color: "#282828",
    emissive: "#ffffff",
    emissiveMap: screenMap,
    emissiveIntensity: opts.emissiveIntensity ?? 0.9,
    roughness: 0.16,
    clearcoat: 0.65,
    clearcoatRoughness: 0.1,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(width, height), screenMat);
  screen.name = "Monitor screen";
  screen.position.set(0, panelY, 0.001);

  group.add(foot, stem, vesa, backPlate, topLip, botLip, leftLip, rightLip, led, screen);
  shadowed(group);

  return {
    group,
    screen,
    dispose: () => disposeObjectTree(group, ownedTextures),
  };
}

function drawKeyTops(layout: "ansi" | "jis"): CanvasDraw {
  return (ctx, w, h) => {
    ctx.fillStyle = "#222428";
    ctx.fillRect(0, 0, w, h);
    const u = w / 20.5;
    const ones = (labels: string): [number, string][] => labels.split("").map((c) => [1, c]);
    const main: [number, string][][] = [
      Array.from({ length: 15 }, (_, i): [number, string] => [1, i === 0 ? "Esc" : i < 13 ? `F${i}` : ""]),
      layout === "jis" ? [...ones("1234567890-^¥"), [2, "BS"]] : [...ones("1234567890-="), [3, "BS"]],
      layout === "jis"
        ? [[1.5, "Tab"], ...ones("QWERTYUIOP@["), [1.5, ""]]
        : [[1.5, "Tab"], ...ones("QWERTYUIOP[]\\")],
      layout === "jis"
        ? [[1.75, "Caps"], ...ones("ASDFGHJKL;:]"), [1.25, "Ent"]]
        : [[1.75, "Caps"], ...ones("ASDFGHJKL;'"), [2.25, "Enter"]],
      layout === "jis"
        ? [[2.25, "Shift"], ...ones("ZXCVBNM,./\\"), [1.75, "Shift"]]
        : [[2.25, "Shift"], ...ones("ZXCVBNM,./"), [2.75, "Shift"]],
      layout === "jis"
        ? [[1.5, "Ctrl"], [1.25, ""], [1.25, "Alt"], [1.25, ""], [4.5, ""], [1.25, ""], [1.25, "Alt"], [1.25, ""], [1.5, "Ctrl"]]
        : [[1.5, "Ctrl"], [1, ""], [1.5, "Alt"], [7, ""], [1.5, "Alt"], [1, ""], [1.5, "Ctrl"]],
    ];
    const pad: [number, string][][] = [
      [],
      ones("789-"),
      ones("456+"),
      ones("123"),
      [
        [2, "0"],
        [1, "."],
      ],
    ];

    const paintKey = (x: number, y: number, kw: number, kh: number, label: string): void => {
      const m = 0.07 * u;
      const isEsc = label === "Esc";
      const isEnter = label === "Enter" || label === "Ent";
      const isMod = label.length > 1 && !label.startsWith("F");
      const baseFill = isEsc ? "#9a3b34" : isEnter ? "#345982" : isMod ? "#3d424b" : "#30343b";
      const topFill = isEsc ? "#ad4940" : isEnter ? "#3f6996" : isMod ? "#494f59" : "#3b4048";

      ctx.fillStyle = "#191b1e";
      drawRoundedRect(ctx, x + m * 0.5, y + m * 0.5, kw - m, kh - m, 0.1 * u);
      ctx.fill();

      ctx.fillStyle = baseFill;
      drawRoundedRect(ctx, x + m, y + m, kw - 2 * m, kh - 2 * m, 0.1 * u);
      ctx.fill();

      ctx.fillStyle = topFill;
      drawRoundedRect(ctx, x + 1.8 * m, y + 1.4 * m, kw - 3.6 * m, kh - 3.2 * m, 0.08 * u);
      ctx.fill();

      if (!label) return;
      ctx.fillStyle = "#d4d8de";
      ctx.font = `bold ${Math.round((label.length > 1 ? 0.22 : 0.34) * u)}px sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x + 0.2 * u, y + 0.45 * u);
    };

    const paintBlock = (rows: [number, string][][], x0: number): void => {
      rows.forEach((row, r) => {
        let x = x0;
        const kh = r === 0 ? 0.8 * u : u;
        for (const [kw, label] of row) {
          paintKey(x, 0.25 * u + r * u, kw * u, kh, label);
          x += kw * u;
        }
      });
    };

    paintBlock(main, 0.5 * u);
    paintBlock(pad, 16 * u);
  };
}

export function createKeyboardMouse(opts: KeyboardMouseOptions = {}): KeyboardMouseHandle {
  const layout = opts.layout ?? "ansi";
  const bodyColor = opts.color ?? "#2c2f34";
  const ownedTextures = new Set<THREE.Texture>();
  const group = new THREE.Group();
  group.name = "KeyboardMouse";

  const kbW = 0.43;
  const kbH = 0.018;
  const kbD = 0.14;

  const chassisMat = pbrPlastic({ color: bodyColor, roughness: 0.44, resolution: 256 });
  const rubberMat = pbrRubber({ color: opts.padColor ?? "#2c323b", roughness: 0.84, repeat: [2, 2], resolution: 256 });
  const mouseMat = pbrPlastic({ color: bodyColor, roughness: 0.36, resolution: 128 });
  const wheelMat = pbrMetal({ color: "#a8aeb5", roughness: 0.24, metalness: 0.9, resolution: 128 });

  const keyboard = new THREE.Group();
  keyboard.name = "Keyboard";
  const kbBody = new THREE.Mesh(new RoundedBoxGeometry(kbW, kbH, kbD, 2, 0.004), chassisMat);
  kbBody.position.set(0, kbH * 0.5, 0);

  const keyTex = createCanvasTexture(kbW, kbD, drawKeyTops(layout), { pxPerM: 2200, maxPx: 1024 });
  ownedTextures.add(keyTex);
  const keyTop = new THREE.Mesh(
    new THREE.PlaneGeometry(kbW - 0.008, kbD - 0.008),
    new THREE.MeshStandardMaterial({ map: keyTex, roughness: 0.52 }),
  );
  keyTop.rotation.x = -Math.PI * 0.5;
  keyTop.position.set(0, kbH + 0.0004, 0);

  keyboard.add(kbBody, keyTop);
  keyboard.position.set(-0.09, 0, 0);

  const padW = 0.22;
  const padH = 0.003;
  const padD = 0.2;
  const pad = new THREE.Mesh(new RoundedBoxGeometry(padW, padH, padD, 1, 0.0012), rubberMat);
  pad.name = "Mousepad";
  pad.position.set(0.24, padH * 0.5, 0);

  const mouse = new THREE.Group();
  mouse.name = "Mouse";
  const mouseShell = new THREE.Mesh(
    new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    mouseMat,
  );
  mouseShell.scale.set(0.031, 0.032, 0.054);
  const wheel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0075, 0.0075, 0.0055, 16).rotateZ(Math.PI * 0.5),
    wheelMat,
  );
  wheel.position.set(0, 0.0285, -0.022);
  mouse.add(mouseShell, wheel);
  mouse.position.set(0.24, padH, 0.01);

  group.add(keyboard, pad, mouse);
  shadowed(group);

  return {
    group,
    keyboard,
    mouse,
    pad,
    dispose: () => disposeObjectTree(group, ownedTextures),
  };
}

function drawNewsScreen(headline: string, ticker: string): CanvasDraw {
  return (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, "#1c3c78");
    bg.addColorStop(1, "#0b1a3a");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = "rgba(120,170,255,0.25)";
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(w * (0.55 + i * 0.07), h * 0.1, w * 0.04, h * 0.5);
    }

    ctx.fillStyle = "#2b303a";
    ctx.beginPath();
    ctx.moveTo(w * 0.18, h * 0.72);
    ctx.quadraticCurveTo(w * 0.32, h * 0.4, w * 0.46, h * 0.72);
    ctx.fill();

    ctx.fillStyle = "#d9b49a";
    ctx.beginPath();
    ctx.ellipse(w * 0.32, h * 0.36, w * 0.045, h * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#c8ccd4";
    ctx.fillRect(0, h * 0.66, w, h * 0.08);
    ctx.fillStyle = "#c4161c";
    ctx.fillRect(0, h * 0.76, w * 0.22, h * 0.13);
    ctx.fillStyle = "#f2f2f0";
    ctx.fillRect(w * 0.22, h * 0.76, w * 0.78, h * 0.13);

    ctx.fillStyle = "#f5f5f5";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold ${Math.round(h * 0.075)}px sans-serif`;
    ctx.fillText("LIVE", w * 0.11, h * 0.825);

    ctx.textAlign = "left";
    ctx.fillStyle = "#181a1f";
    ctx.font = `bold ${Math.round(h * 0.068)}px sans-serif`;
    ctx.fillText(headline, w * 0.25, h * 0.825);

    ctx.fillStyle = "#14161a";
    ctx.fillRect(0, h * 0.89, w, h * 0.11);
    ctx.fillStyle = "#e6e6e6";
    ctx.font = `${Math.round(h * 0.055)}px sans-serif`;
    ctx.fillText(ticker, w * 0.03, h * 0.945);
  };
}

export function createWallTV(opts: WallTVOptions = {}): WallTVHandle {
  const width = opts.width ?? 0.9;
  const height = opts.height ?? (width * 9) / 16;
  const ownedTextures = new Set<THREE.Texture>();

  const chassisMat = pbrPlastic({
    color: opts.color ?? "#282b30",
    roughness: 0.44,
    resolution: 256,
  });
  const frameMetalMat = pbrMetal({
    color: "#3a3f46",
    roughness: 0.3,
    metalness: 0.84,
    resolution: 256,
  });

  const group = new THREE.Group();
  group.name = "WallTV";

  const wallPlate = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.16, 0.012, 2, 0.003), frameMetalMat);
  wallPlate.position.set(0, 0, 0.006);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.092), frameMetalMat);
  arm.position.set(0, 0, 0.056);

  const bezelW = 0.014;
  const chinH = 0.022;
  const housing = new THREE.Mesh(
    new RoundedBoxGeometry(width + bezelW * 2, height + bezelW + chinH, 0.044, 2, 0.005),
    chassisMat,
  );
  housing.position.set(0, -(chinH - bezelW) * 0.5, 0.124);

  const topTrim = new THREE.Mesh(new THREE.BoxGeometry(width + bezelW * 2, bezelW, 0.006), frameMetalMat);
  topTrim.position.set(0, height * 0.5 + bezelW * 0.5, 0.148);
  const botTrim = new THREE.Mesh(new THREE.BoxGeometry(width + bezelW * 2, chinH, 0.006), frameMetalMat);
  botTrim.position.set(0, -height * 0.5 - chinH * 0.5, 0.148);
  const leftTrim = new THREE.Mesh(new THREE.BoxGeometry(bezelW, height, 0.006), frameMetalMat);
  leftTrim.position.set(-width * 0.5 - bezelW * 0.5, 0, 0.148);
  const rightTrim = new THREE.Mesh(new THREE.BoxGeometry(bezelW, height, 0.006), frameMetalMat);
  rightTrim.position.set(width * 0.5 + bezelW * 0.5, 0, 0.148);

  const led = new THREE.Mesh(
    new THREE.SphereGeometry(0.003, 8, 6),
    new THREE.MeshStandardMaterial({
      color: "#b83030",
      emissive: "#ff3838",
      emissiveIntensity: 1.4,
      roughness: 0.25,
    }),
  );
  led.position.set(width * 0.46, -height * 0.5 - chinH * 0.5, 0.1515);

  let screenMap: THREE.Texture;
  if (opts.screenMap) {
    screenMap = opts.screenMap;
  } else if (opts.screenDraw || opts.headline || opts.ticker) {
    const draw =
      opts.screenDraw ??
      drawNewsScreen(
        opts.headline ?? "CITY TRANSIT REPORT",
        opts.ticker ?? "LOCAL WEATHER 18C CLEAR  •  TRAFFIC FLOW NORMAL",
      );
    const tex = createCanvasTexture(width, height, draw, { pxPerM: 1000, maxPx: 1280 });
    ownedTextures.add(tex);
    screenMap = tex;
  } else {
    const bundled = getBundledTexture("tv_news");
    if (bundled) {
      screenMap = bundled;
    } else {
      const draw = drawNewsScreen(
        "CITY TRANSIT REPORT",
        "LOCAL WEATHER 18C CLEAR  •  TRAFFIC FLOW NORMAL",
      );
      const tex = createCanvasTexture(width, height, draw, { pxPerM: 1000, maxPx: 1280 });
      ownedTextures.add(tex);
      screenMap = tex;
    }
  }

  const screenMat = new THREE.MeshPhysicalMaterial({
    color: "#282828",
    emissive: "#ffffff",
    emissiveMap: screenMap,
    emissiveIntensity: opts.emissiveIntensity ?? 0.9,
    roughness: 0.14,
    clearcoat: 0.78,
    clearcoatRoughness: 0.08,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(width, height), screenMat);
  screen.name = "WallTV screen";
  screen.position.set(0, 0, 0.149);

  group.add(wallPlate, arm, housing, topTrim, botTrim, leftTrim, rightTrim, led, screen);
  shadowed(group);

  return {
    group,
    screen,
    dispose: () => disposeObjectTree(group, ownedTextures),
  };
}

export function createFlashlight(opts: FlashlightOptions = {}): FlashlightHandle {
  const length = opts.length ?? 0.22;
  const beamLength = opts.beamLength ?? 3.2;
  const baseOpacity = opts.beamOpacity ?? 0.18;
  const headRadius = 0.032;
  const shaftRadius = 0.02;

  const group = new THREE.Group();
  group.name = "Flashlight";

  const bodyMat = pbrMetal({
    color: opts.color ?? "#30343c",
    roughness: 0.34,
    metalness: 0.84,
    resolution: 256,
  });
  const gripMat = pbrRubber({
    color: "#282a2e",
    roughness: 0.84,
    repeat: [3, 2],
    resolution: 128,
  });
  const chromeMat = pbrMetal({
    color: "#c4cad2",
    roughness: 0.18,
    metalness: 0.94,
    resolution: 128,
  });

  const shaftLen = length * 0.72;
  const headLen = length * 0.28;

  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLen, 20).rotateX(Math.PI * 0.5),
    bodyMat,
  );
  shaft.position.set(0, headRadius, -headLen * 0.5);

  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(shaftRadius * 1.045, shaftRadius * 1.045, shaftLen * 0.62, 20).rotateX(Math.PI * 0.5),
    gripMat,
  );
  grip.position.set(0, headRadius, -headLen * 0.5 - shaftLen * 0.05);

  const tailCap = new THREE.Mesh(
    new THREE.CylinderGeometry(shaftRadius * 1.06, shaftRadius * 1.02, 0.014, 20).rotateX(Math.PI * 0.5),
    bodyMat,
  );
  tailCap.position.set(0, headRadius, -headLen * 0.5 - shaftLen * 0.5 + 0.005);

  const powerBtn = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0045, 0.005, 0.004, 12),
    gripMat,
  );
  powerBtn.position.set(0, headRadius + shaftRadius + 0.001, shaftLen * 0.5 - headLen * 0.72);

  const head = new THREE.Mesh(
    new THREE.CylinderGeometry(headRadius, shaftRadius * 1.15, headLen, 24).rotateX(Math.PI * 0.5),
    bodyMat,
  );
  head.position.set(0, headRadius, shaftLen * 0.5);

  const bezelRing = new THREE.Mesh(
    new THREE.TorusGeometry(headRadius * 0.96, 0.003, 10, 24),
    chromeMat,
  );
  bezelRing.position.set(0, headRadius, shaftLen * 0.5 + headLen * 0.5);

  const lensMat = new THREE.MeshStandardMaterial({
    color: "#d4d8dc",
    emissive: "#d8ecff",
    emissiveIntensity: 1.5,
    roughness: 0.15,
  });
  const lens = new THREE.Mesh(new THREE.CircleGeometry(headRadius * 0.86, 20), lensMat);
  lens.position.set(0, headRadius, shaftLen * 0.5 + headLen * 0.5 + 0.001);

  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color("#b8dcff") },
      uOpacity: { value: baseOpacity },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 2.2);
        float axial = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
        gl_FragColor = vec4(uColor, edge * axial * uOpacity);
      }
    `,
  });

  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(beamLength * 0.18, beamLength, 16, 1, true),
    beamMat,
  );
  cone.rotation.x = -Math.PI * 0.5;
  cone.position.set(0, headRadius, shaftLen * 0.5 + headLen * 0.5 + beamLength * 0.5);
  cone.visible = baseOpacity > 0.001;

  shadowed(shaft);
  shadowed(grip);
  shadowed(tailCap);
  shadowed(head);
  shadowed(bezelRing);
  group.add(shaft, grip, tailCap, powerBtn, head, bezelRing, lens, cone);

  const setBeam = (intensity: number): void => {
    const k = Math.max(0, intensity);
    cone.visible = k > 0.001;
    beamMat.uniforms.uOpacity!.value = baseOpacity * k;
    lensMat.emissiveIntensity = 1.5 * k;
  };

  return {
    group,
    setBeam,
    dispose: () => disposeObjectTree(group, new Set()),
  };
}
