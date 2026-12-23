import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createCanvas, createCanvasTexture } from "film-stage/canvas";
import { metreBox, metreUv } from "film-stage/assets";
import { axisSteps, createAcaciaTree, createTroddenGrass, signedFbm, tensorGrid } from "film-stage/nature";
import { box } from "film-stage/set-kit";
import { clearGlass } from "film-stage/surfaces";

import {
  borrowPbrDetailMaps,
  cancelPendingTextureUpgrade,
  pbrCardboard,
  pbrCeramic,
  pbrConcrete,
  pbrFabric,
  pbrLeather,
  pbrMetal,
  pbrPaintedMetal,
  pbrPaper,
  pbrPlaster,
  pbrPlastic,
  pbrRubber,
  pbrWood,
  registerFallbackTextureUser,
} from "./materials";
import {
  cachedCanvasTexture,
  cloneBorrowedMaterial,
  createRng,
  disposeObject3D,
  markOwnedTexture,
  shadowed,
} from "./shared";

export interface WallClockOptions {
  radius?: number;
  hour?: number;
  minute?: number;
  second?: number;
  frameColor?: THREE.ColorRepresentation;
}

export interface WallClockHandle {
  group: THREE.Group;
  setTime: (hour: number, minute: number, second?: number) => void;
}

export interface PictureFrameOptions {
  frameWidth?: number;
  frameDepth?: number;
  frameColor?: THREE.ColorRepresentation;
  glass?: boolean;
}

export interface CardboardBoxOptions {
  width?: number;
  height?: number;
  depth?: number;
  color?: THREE.ColorRepresentation;
  material?: THREE.Material;
}

export interface CardboardBoxHandle {
  group: THREE.Group;
  setFlaps: (angles: readonly [number, number, number, number] | number) => void;
  dispose: () => void;
}

export interface StringLightsOptions {
  step?: number;
  sag?: number;
  bulbColor?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
}

export interface BuntingOptions {
  step?: number;
  sag?: number;
  colors?: readonly string[];
  flagSize?: number;
}

export interface TrashPileOptions {
  count?: number;
  seed?: number;
  crowNet?: boolean;
  bagColors?: readonly string[];
}

export interface GlassCupOptions {
  radius?: number;
  height?: number;
  fill?: number;
  liquidColor?: THREE.ColorRepresentation;
}

export interface NotebookPenOptions {
  width?: number;
  height?: number;
  coverColor?: THREE.ColorRepresentation;
  seed?: number;
}

export function createWallClock(opts: WallClockOptions = {}): WallClockHandle {
  const r = opts.radius ?? 0.22;
  const group = new THREE.Group();
  group.name = "WallClock";

  const depth = 0.045;
  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, depth, 40).rotateX(Math.PI * 0.5),
    pbrWood({ color: opts.frameColor ?? "#523520", roughness: 0.44, resolution: 64 }),
  );
  rim.position.z = depth * 0.5;
  group.add(rim);

  const brassTrim = new THREE.Mesh(
    new THREE.TorusGeometry(r * 0.88, r * 0.02, 8, 40),
    pbrMetal({ color: "#b89352", roughness: 0.24, metalness: 0.9, resolution: 64 }),
  );
  brassTrim.position.z = depth + 0.002;
  group.add(brassTrim);

  const dialTex = cachedCanvasTexture(`home:clock-dial:${r}`, () =>
    createCanvasTexture(
      r * 2,
      r * 2,
      (ctx, w) => {
        const c = w * 0.5;
        ctx.fillStyle = "#d4d0c5";
        ctx.beginPath();
        ctx.arc(c, c, c * 0.98, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#282a2e";
        ctx.font = `bold ${Math.round(c * 0.2)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (let i = 1; i <= 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          ctx.fillText(String(i), c + Math.sin(a) * c * 0.72, c - Math.cos(a) * c * 0.72);
        }
        ctx.strokeStyle = "#2b2d30";
        for (let i = 0; i < 60; i++) {
          const a = (i / 60) * Math.PI * 2;
          const inner = i % 5 ? 0.91 : 0.85;
          ctx.lineWidth = i % 5 ? Math.max(1, c * 0.01) : Math.max(2, c * 0.024);
          ctx.beginPath();
          ctx.moveTo(c + Math.sin(a) * c * inner, c - Math.cos(a) * c * inner);
          ctx.lineTo(c + Math.sin(a) * c * 0.96, c - Math.cos(a) * c * 0.96);
          ctx.stroke();
        }
      },
      { pxPerM: 1200, maxPx: 512 },
    ),
  );

  const dial = new THREE.Mesh(
    new THREE.CircleGeometry(r * 0.88, 40),
    new THREE.MeshStandardMaterial({ map: dialTex, roughness: 0.48 }),
  );
  dial.position.z = depth + 0.001;
  group.add(dial);

  const handMat = pbrMetal({ color: "#2c2f34", roughness: 0.3, metalness: 0.85, resolution: 64 });
  const hourPivot = new THREE.Group();
  hourPivot.position.z = depth + 0.004;
  const hourHand = new THREE.Mesh(new THREE.BoxGeometry(r * 0.06, r * 0.48, 0.003), handMat);
  hourHand.position.y = r * 0.2;
  hourPivot.add(hourHand);

  const minutePivot = new THREE.Group();
  minutePivot.position.z = depth + 0.007;
  const minuteHand = new THREE.Mesh(new THREE.BoxGeometry(r * 0.04, r * 0.72, 0.003), handMat);
  minuteHand.position.y = r * 0.31;
  minutePivot.add(minuteHand);

  const secondPivot = new THREE.Group();
  secondPivot.position.z = depth + 0.01;
  const secondHand = new THREE.Mesh(
    new THREE.BoxGeometry(r * 0.018, r * 0.78, 0.002),
    pbrPaintedMetal({ color: "#a82c2c", roughness: 0.35, resolution: 64 }),
  );
  secondHand.position.y = r * 0.3;
  secondPivot.add(secondHand);

  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.05, r * 0.05, 0.008, 16).rotateX(Math.PI * 0.5),
    pbrMetal({ color: "#b89352", roughness: 0.24, metalness: 0.9, resolution: 64 }),
  );
  cap.position.z = depth + 0.011;

  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(r * 0.88, 40),
    new THREE.MeshPhysicalMaterial({
      color: "#d4dce0",
      roughness: 0.05,
      transparent: true,
      opacity: 0.14,
      clearcoat: 1,
      depthWrite: false,
    }),
  );
  lens.position.z = depth + 0.013;

  group.add(hourPivot, minutePivot, secondPivot, cap, lens);
  shadowed(group);

  const setTime = (hour: number, minute: number, second = 0): void => {
    const totalSec = hour * 3600 + minute * 60 + second;
    const sec = ((totalSec % 60) + 60) % 60;
    const min = (((totalSec / 60) % 60) + 60) % 60;
    const hr = (((totalSec / 3600) % 12) + 12) % 12;
    secondPivot.rotation.z = -(sec / 60) * Math.PI * 2;
    minutePivot.rotation.z = -(min / 60) * Math.PI * 2;
    hourPivot.rotation.z = -(hr / 12) * Math.PI * 2;
  };

  setTime(opts.hour ?? 10, opts.minute ?? 10, opts.second ?? 0);
  return { group, setTime };
}

export function createPictureFrame(
  map: THREE.Texture,
  width: number,
  height: number,
  opts: PictureFrameOptions = {},
): THREE.Group {
  const fw = opts.frameWidth ?? 0.045;
  const fd = opts.frameDepth ?? 0.035;
  const group = new THREE.Group();
  group.name = "PictureFrame";

  const frameMat = pbrWood({ color: opts.frameColor ?? "#523520", roughness: 0.46, resolution: 256 });
  const backing = new THREE.Mesh(
    new THREE.BoxGeometry(width + fw, height + fw, 0.006),
    pbrCardboard({ color: "#685540", roughness: 0.88, resolution: 256 }),
  );
  backing.position.z = 0.003;
  group.add(backing);

  const pic = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshStandardMaterial({ map, roughness: 0.72 }),
  );
  pic.position.z = 0.008;
  group.add(pic);

  if (opts.glass) {
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      clearGlass({ name: "FrameGlass", faceOpacity: 0.02, edgeOpacity: 0.35 }),
    );
    glass.position.z = fd - 0.004;
    group.add(glass);
  }

  const bars: readonly [number, number, number, number][] = [
    [width + 2 * fw, fw, 0, (height + fw) * 0.5],
    [width + 2 * fw, fw, 0, -(height + fw) * 0.5],
    [fw, height, (width + fw) * 0.5, 0],
    [fw, height, -(width + fw) * 0.5, 0],
  ];
  for (const [bw, bh, x, y] of bars) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, fd), frameMat);
    bar.position.set(x, y, fd * 0.5);
    group.add(bar);
  }
  return shadowed(group);
}

export function mountOnWall<T extends THREE.Object3D>(
  obj: T,
  position: readonly [number, number, number],
  inwardNormal: readonly [number, number, number],
  offset = 0,
): T {
  const len = Math.hypot(inwardNormal[0], inwardNormal[1], inwardNormal[2]);
  const nx = len > 1e-6 ? inwardNormal[0] / len : 0;
  const ny = len > 1e-6 ? inwardNormal[1] / len : 0;
  const nz = len > 1e-6 ? inwardNormal[2] / len : 1;
  obj.position.set(
    position[0] + nx * offset,
    position[1] + ny * offset,
    position[2] + nz * offset,
  );
  obj.rotation.y = Math.atan2(nx, nz);
  return obj;
}

export function createCardboardBox(opts: CardboardBoxOptions = {}): CardboardBoxHandle {
  const w = opts.width ?? 0.42;
  const h = opts.height ?? 0.3;
  const d = opts.depth ?? 0.34;
  const t = 0.005;
  const group = new THREE.Group();
  group.name = "CardboardBox";
  const mat =
    opts.material ??
    pbrCardboard({
      color: opts.color ?? "#94704a",
      roughness: 0.88,
      repeat: [2, 2],
      resolution: 256,
    });
  const innerMat = pbrCardboard({
    color: "#604832",
    roughness: 0.92,
    repeat: [2, 2],
    resolution: 256,
  });

  const borrowedMat = Boolean(opts.material);
  const outerBox = (
    bw: number,
    bh: number,
    bd: number,
    minCorner: readonly [number, number, number],
    parent: THREE.Object3D,
  ): void => {
    const mesh = box(bw, bh, bd, mat, minCorner, parent);
    if (borrowedMat) mesh.userData.borrowedMaterial = true;
  };

  outerBox(w, t, d, [-w * 0.5, 0, -d * 0.5], group);
  outerBox(w, h, t, [-w * 0.5, 0, d * 0.5 - t], group);
  outerBox(w, h, t, [-w * 0.5, 0, -d * 0.5], group);
  outerBox(t, h, d - t * 2, [-w * 0.5, 0, -d * 0.5 + t], group);
  outerBox(t, h, d - t * 2, [w * 0.5 - t, 0, -d * 0.5 + t], group);
  box(w - t * 2.4, 0.002, d - t * 2.4, innerMat, [-(w - t * 2.4) * 0.5, t, -(d - t * 2.4) * 0.5], group);

  const labelTex = cachedCanvasTexture("home:parcel-label", () =>
    createCanvasTexture(
      0.11,
      0.075,
      (ctx, cw, ch) => {
        ctx.fillStyle = "#d4cfc4";
        ctx.fillRect(0, 0, cw, ch);
        ctx.strokeStyle = "#323438";
        ctx.lineWidth = Math.max(1, ch * 0.03);
        ctx.strokeRect(cw * 0.04, ch * 0.06, cw * 0.92, ch * 0.88);
        ctx.fillStyle = "#282a2e";
        ctx.font = `bold ${Math.round(ch * 0.16)}px sans-serif`;
        ctx.fillText("PRIORITY PARCEL", cw * 0.1, ch * 0.25);
        for (let i = 0; i < 18; i++) {
          const bw = (i % 3 === 0 ? 0.03 : 0.015) * cw;
          ctx.fillRect(cw * (0.1 + i * 0.044), ch * 0.42, bw, ch * 0.34);
        }
      },
      { pxPerM: 1200, maxPx: 256 },
    ),
  );
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.min(w * 0.36, 0.11), Math.min(h * 0.32, 0.075)),
    new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.78 }),
  );
  label.position.set(w * 0.22, h * 0.58, d * 0.5 + 0.001);
  group.add(label);

  const tapeMat = new THREE.MeshPhysicalMaterial({
    color: "#8c693e",
    roughness: 0.16,
    clearcoat: 0.9,
    transparent: true,
    opacity: 0.72,
  });
  const tape = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.0015), tapeMat);
  tape.position.set(0, h - 0.04, d * 0.5 + 0.0008);
  group.add(tape);

  const frontPivot = new THREE.Group();
  frontPivot.position.set(0, h, d * 0.5);
  outerBox(w - t * 2, t, d * 0.5, [-(w - t * 2) * 0.5, -t * 0.5, -d * 0.5], frontPivot);

  const backPivot = new THREE.Group();
  backPivot.position.set(0, h, -d * 0.5);
  outerBox(w - t * 2, t, d * 0.5, [-(w - t * 2) * 0.5, -t * 0.5, 0], backPivot);

  const leftPivot = new THREE.Group();
  leftPivot.position.set(-w * 0.5, h, 0);
  outerBox(w * 0.5, t, d - t * 2, [0, -t * 0.5, -(d - t * 2) * 0.5], leftPivot);

  const rightPivot = new THREE.Group();
  rightPivot.position.set(w * 0.5, h, 0);
  outerBox(w * 0.5, t, d - t * 2, [-w * 0.5, -t * 0.5, -(d - t * 2) * 0.5], rightPivot);

  group.add(frontPivot, backPivot, leftPivot, rightPivot);
  shadowed(group);

  const setFlaps = (angles: readonly [number, number, number, number] | number): void => {
    const [front, back, left, right] =
      typeof angles === "number" ? [angles, angles, angles, angles] : angles;
    frontPivot.rotation.x = front;
    backPivot.rotation.x = -back;
    leftPivot.rotation.z = left;
    rightPivot.rotation.z = -right;
  };

  setFlaps(0.45);
  return {
    group,
    setFlaps,
    dispose: () => disposeObject3D(group, opts.material ? { skipMaterials: [opts.material] } : undefined),
  };
}

export function createStringLights(
  runs: readonly (readonly [THREE.Vector3, THREE.Vector3])[],
  opts: StringLightsOptions = {},
): THREE.Group {
  const step = opts.step ?? 0.55;
  const sag = opts.sag ?? 0.35;
  const group = new THREE.Group();
  group.name = "StringLights";

  let wireMat: THREE.MeshStandardMaterial | null = null;
  let capMat: THREE.MeshStandardMaterial | null = null;
  let bulbMat: THREE.MeshPhysicalMaterial | null = null;
  let segGeo: THREE.BoxGeometry | null = null;
  let capGeo: THREE.CylinderGeometry | null = null;
  let bulbGeo: THREE.SphereGeometry | null = null;

  for (const [a, b] of runs) {
    const span = a.distanceTo(b);
    if (span < 1e-4) continue;
    const at = (u: number): THREE.Vector3 =>
      a
        .clone()
        .lerp(b, u)
        .add(new THREE.Vector3(0, -sag * 4 * u * (1 - u), 0));

    const segs = Math.max(2, Math.round(span / 0.25));
    for (let i = 0; i < segs; i++) {
      wireMat ??= pbrRubber({ color: "#282a2e", roughness: 0.78, resolution: 128 });
      segGeo ??= new THREE.BoxGeometry(0.01, 0.01, 1);
      const p = at(i / segs);
      const q = at((i + 1) / segs);
      const seg = new THREE.Mesh(segGeo, wireMat);
      seg.position.copy(p).add(q).multiplyScalar(0.5);
      seg.lookAt(q);
      seg.scale.z = p.distanceTo(q);
      group.add(seg);
    }

    const bulbs = Math.max(1, Math.round(span / step));
    for (let i = 1; i < bulbs; i++) {
      capMat ??= pbrPlastic({ color: "#2c2f34", roughness: 0.48, resolution: 128 });
      bulbMat ??= new THREE.MeshPhysicalMaterial({
        color: opts.bulbColor ?? "#d6cab0",
        emissive: "#ffd9a0",
        emissiveIntensity: Math.min(1.8, opts.emissiveIntensity ?? 1.6),
        roughness: 0.28,
        clearcoat: 0.8,
      });
      capGeo ??= new THREE.CylinderGeometry(0.016, 0.018, 0.028, 10);
      bulbGeo ??= new THREE.SphereGeometry(0.032, 12, 10);
      const p = at(i / bulbs);
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.set(p.x, p.y - 0.02, p.z);
      const bulb = new THREE.Mesh(bulbGeo, bulbMat);
      bulb.position.set(p.x, p.y - 0.06, p.z);
      group.add(cap, bulb);
    }
  }
  return group;
}

export function createBunting(
  points: readonly THREE.Vector3[],
  opts: BuntingOptions = {},
): THREE.Group {
  const step = opts.step ?? 0.35;
  const sag = opts.sag ?? 0.3;
  const flagSize = opts.flagSize ?? 0.22;
  const colors = opts.colors ?? ["#283a5c", "#7c2a2c", "#b88f32", "#465842"];
  const group = new THREE.Group();
  group.name = "Bunting";

  let flagGeo: THREE.BufferGeometry | null = null;
  const getFlagGeo = (): THREE.BufferGeometry => {
    if (!flagGeo) {
      flagGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-flagSize * 0.45, 0, 0),
        new THREE.Vector3(flagSize * 0.45, 0, 0),
        new THREE.Vector3(0, -flagSize, 0),
      ]);
      flagGeo.computeVertexNormals();
      const uvs = new Float32Array([0, 1, 1, 1, 0.5, 0]);
      flagGeo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    }
    return flagGeo;
  };

  const mats: (THREE.MeshStandardMaterial | undefined)[] = [];
  const getMat = (idx: number): THREE.MeshStandardMaterial =>
    (mats[idx] ??= pbrFabric({
      color: colors[idx]!,
      roughness: 0.86,
      sheen: 0.9,
      side: THREE.DoubleSide,
      resolution: 128,
    }));
  let cordMat: THREE.LineBasicMaterial | null = null;

  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const span = a.distanceTo(b);
    if (span < 1e-4) continue;
    const at = (u: number): THREE.Vector3 =>
      a
        .clone()
        .lerp(b, u)
        .add(new THREE.Vector3(0, -sag * Math.sin(Math.PI * u), 0));

    const cordPts = Array.from({ length: 13 }, (_, k) => at(k / 12));
    cordMat ??= new THREE.LineBasicMaterial({ color: "#3a2e28" });
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(cordPts), cordMat));

    if (colors.length === 0) continue;
    const flags = Math.max(1, Math.floor(span / step));
    const yaw = Math.atan2(b.x - a.x, b.z - a.z) + Math.PI * 0.5;
    for (let k = 1; k <= flags; k++) {
      const f = new THREE.Mesh(getFlagGeo(), getMat((i + k) % colors.length));
      f.position.copy(at(k / (flags + 1)));
      f.rotation.y = yaw;
      group.add(f);
    }
  }
  return shadowed(group);
}

export function createTrashPile(opts: TrashPileOptions = {}): THREE.Group {
  const count = Math.max(1, opts.count ?? 7);
  const rand = createRng(opts.seed ?? 1);
  const crowNet = opts.crowNet ?? true;
  const palette = opts.bagColors ?? ["#2e3338", "#3e463a", "#c4bfb0"];
  const group = new THREE.Group();
  group.name = "TrashPile";

  const bagMats = palette.slice(0, Math.max(0, Math.min(count, palette.length))).map((color) => {
    const mat = pbrPlastic({ color, roughness: 0.32, repeat: [2, 2], resolution: 256 });
    mat.transparent = true;
    mat.opacity = 0.94;
    return mat;
  });

  for (let i = 0; i < count; i++) {
    const radius = 0.21;
    const geo = new THREE.SphereGeometry(radius, 20, 14);
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const phase = rand() * 10;
    let minY = Infinity;
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v);
      const y = pos.getY(v);
      const z = pos.getZ(v);
      const k =
        1 +
        0.1 * Math.sin(x * 23 + phase) * Math.sin(z * 19 - phase) +
        0.07 * Math.sin(y * 31 + phase * 2) -
        (y < -0.11 ? (0.24 * (-0.11 - y)) / 0.1 : 0);
      const ny = y * k;
      pos.setXYZ(v, x * k, ny, z * k);
      if (ny < minY) minY = ny;
    }
    geo.translate(0, -minY, 0);
    geo.computeVertexNormals();

    const sy = 0.78 + rand() * 0.25;
    const sx = 0.92 + rand() * 0.28;
    const sz = 0.88 + rand() * 0.22;
    const mat = bagMats[i % bagMats.length]!;
    const bag = new THREE.Mesh(geo, mat);
    bag.scale.set(sx, sy, sz);

    const tier = i >= Math.ceil(count * 0.58) ? 1 : 0;
    const col = i % 4;
    const bx = (col - 1.5) * 0.34 + (rand() - 0.5) * 0.08;
    const by = tier * 0.19;
    const bz = tier ? 0.02 : (i % 2) * 0.16 - 0.08;
    bag.position.set(bx, by, bz);
    bag.rotation.y = rand() * Math.PI * 2;
    group.add(bag);

    const knot = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.085, 6), mat);
    knot.position.set(bx, by + (radius * 2 * 0.92) * sy, bz);
    group.add(knot);
  }

  if (crowNet) {
    const netTex = cachedCanvasTexture("home:trash-net", () =>
      createCanvasTexture(
        1,
        1,
        (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.strokeStyle = "#266832";
          ctx.lineWidth = Math.max(1.5, w / 95);
          for (let k = -20; k <= 20; k++) {
            ctx.beginPath();
            ctx.moveTo((k * w) / 10, 0);
            ctx.lineTo((k * w) / 10 + h, h);
            ctx.moveTo((k * w) / 10, 0);
            ctx.lineTo((k * w) / 10 - h, h);
            ctx.stroke();
          }
        },
        { pxPerM: 256, maxPx: 256, repeat: [7, 3] },
      ),
    );
    const net = new THREE.Mesh(
      new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
      new THREE.MeshStandardMaterial({
        map: netTex,
        alphaTest: 0.3,
        roughness: 0.84,
        side: THREE.DoubleSide,
      }),
    );
    net.scale.set(1.02, 0.62, 0.48);
    group.add(net);
  }

  return shadowed(group);
}

export function createGlassCup(opts: GlassCupOptions = {}): THREE.Group {
  const radius = opts.radius ?? 0.038;
  const height = opts.height ?? 0.095;
  const fill = Math.max(0, Math.min(1, opts.fill ?? 0.55));
  const group = new THREE.Group();
  group.name = "GlassCup";

  const glassMat = clearGlass({ name: "GlassCup" });

  const bottomR = radius * 0.86;
  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, bottomR, height, 24, 1, true),
    glassMat,
  );
  wall.position.y = height * 0.5;
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(bottomR, bottomR, 0.006, 24),
    glassMat,
  );
  base.position.y = 0.003;
  group.add(wall, base);

  if (fill > 0.01) {
    const liqH = Math.max(0.004, (height - 0.012) * fill);
    const topR = bottomR + (radius - bottomR) * fill;
    const liquid = new THREE.Mesh(
      new THREE.CylinderGeometry(topR * 0.92, bottomR * 0.92, liqH, 24),
      new THREE.MeshPhysicalMaterial({
        color: opts.liquidColor ?? "#a86222",
        roughness: 0.08,
        clearcoat: 0.9,
        transparent: true,
        opacity: 0.88,
      }),
    );
    liquid.position.y = 0.006 + liqH * 0.5;
    group.add(liquid);
  }

  return group;
}

export function createNotebookPen(opts: NotebookPenOptions = {}): THREE.Group {
  const w = opts.width ?? 0.15;
  const h = opts.height ?? 0.21;
  const thick = 0.014;
  const rand = createRng(opts.seed ?? 1);
  const group = new THREE.Group();
  group.name = "NotebookPen";

  const coverMat = pbrLeather({ color: opts.coverColor ?? "#2c3c56", roughness: 0.52, resolution: 256 });
  const paperMat = pbrPaper({ color: "#d2cdc2", roughness: 0.88, resolution: 256 });
  box(w, 0.002, h, coverMat, [-w * 0.5, 0, -h * 0.5], group);
  box(w - 0.006, thick - 0.004, h - 0.006, paperMat, [-(w - 0.006) * 0.5, 0.002, -(h - 0.006) * 0.5], group);

  const pageTex = createCanvasTexture(
    w,
    h,
    (ctx, cw, ch) => {
      ctx.fillStyle = "#d4d0c4";
      ctx.fillRect(0, 0, cw, ch);
      ctx.strokeStyle = "#8ea6c2";
      ctx.lineWidth = 1;
      for (let y = ch * 0.14; y < ch * 0.92; y += ch * 0.055) {
        ctx.beginPath();
        ctx.moveTo(cw * 0.08, y);
        ctx.lineTo(cw * 0.92, y);
        ctx.stroke();
      }
      ctx.strokeStyle = "#b85c5c";
      ctx.beginPath();
      ctx.moveTo(cw * 0.16, 0);
      ctx.lineTo(cw * 0.16, ch);
      ctx.stroke();
      ctx.strokeStyle = "#2e3442";
      ctx.lineWidth = Math.max(1.2, cw * 0.007);
      for (let r = 0; r < 6; r++) {
        const y = ch * (0.18 + r * 0.055);
        const len = cw * (0.35 + rand() * 0.35);
        ctx.beginPath();
        ctx.moveTo(cw * 0.2, y);
        ctx.lineTo(cw * 0.2 + len, y + (rand() - 0.5) * 2);
        ctx.stroke();
      }
    },
    { pxPerM: 1200 },
  );
  pageTex.userData.owned = true;
  const topPage = new THREE.Mesh(
    new THREE.PlaneGeometry(w - 0.008, h - 0.008),
    new THREE.MeshStandardMaterial({ map: pageTex, roughness: 0.88 }),
  );
  topPage.rotation.x = -Math.PI * 0.5;
  topPage.position.y = thick - 0.0015;
  group.add(topPage);

  const wireMat = pbrMetal({ color: "#a4aab2", roughness: 0.24, metalness: 0.92, resolution: 128 });
  const rings = 10;
  for (let i = 0; i < rings; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.008, 0.0014, 6, 12), wireMat);
    ring.rotation.y = Math.PI * 0.5;
    ring.position.set(-w * 0.5, thick * 0.5, -h * 0.42 + (i / (rings - 1)) * h * 0.84);
    group.add(ring);
  }

  const pen = new THREE.Group();
  const penLen = 0.14;
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0045, 0.004, penLen, 12).rotateX(Math.PI * 0.5),
    pbrMetal({ color: "#2e333c", roughness: 0.28, metalness: 0.85, resolution: 128 }),
  );
  const brass = pbrMetal({ color: "#b89352", roughness: 0.22, metalness: 0.92, resolution: 128 });
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.004, 0.016, 12).rotateX(Math.PI * 0.5), brass);
  tip.position.z = penLen * 0.5 + 0.008;
  const clip = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.002, 0.036), brass);
  clip.position.set(0, 0.0055, -penLen * 0.25);
  pen.add(barrel, tip, clip);
  pen.position.set(w * 0.22, thick + 0.004, 0.01);
  pen.rotation.y = 0.24;
  group.add(pen);

  return shadowed(group);
}


export interface KotatsuOptions {
  width?: number;
  height?: number;
  quiltColor?: THREE.ColorRepresentation;
  sheenColor?: THREE.ColorRepresentation;
  topColor?: THREE.ColorRepresentation;
}

export interface KotatsuHandle {
  group: THREE.Group;
  hang: (amount01: number) => void;
  dispose: () => void;
}

export function createKotatsu(opts: KotatsuOptions = {}): KotatsuHandle {
  const size = Math.max(0.5, opts.width ?? 0.75);
  const kotatsuH = Math.max(0.28, opts.height ?? 0.42);
  const half = size * 0.473;
  const drop = kotatsuH - 0.035;
  const span = size * 2.8;

  const g = new THREE.Group();
  g.name = "Kotatsu";

  const geo = new THREE.PlaneGeometry(span, span, 72, 72).rotateX(-Math.PI / 2);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const hanging = geo.clone();
  const hangPos = hanging.getAttribute("position") as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const ex = Math.max(0, Math.abs(x) - half);
    const ez = Math.max(0, Math.abs(z) - half);
    const past = Math.hypot(ex, ez);
    const cx = Math.sign(x) * Math.min(Math.abs(x), half);
    const cz = Math.sign(z) * Math.min(Math.abs(z), half);
    if (past === 0) {
      pos.setXYZ(i, x, drop, z);
      hangPos.setXYZ(i, x, drop, z);
      continue;
    }
    const dx = (Math.sign(x) * ex) / past;
    const dz = (Math.sign(z) * ez) / past;
    const hangLen = Math.min(past, drop);
    const lying = Math.max(0, past - drop);
    const folds = 0.022 * Math.sin(Math.atan2(z, x) * 15 + past * 4) * Math.min(1, past / 0.15);
    const out = 0.05 * Math.sin((Math.PI / 2) * (hangLen / drop)) + lying * 0.85 + folds;
    const lift = lying > 0 ? 0.012 + 0.02 * Math.max(0, Math.sin(lying * 9 + x * 3)) * Math.exp(-lying * 3) : 0;
    pos.setXYZ(i, cx + dx * out, Math.max(0.002, drop - hangLen + lift), cz + dz * out);
    const sway = 0.04 * Math.min(1, past / 0.12) + 0.6 * folds;
    hangPos.setXYZ(i, cx + dx * sway, drop - past, cz + dz * sway);
  }
  geo.computeVertexNormals();
  hanging.computeVertexNormals();
  geo.morphAttributes.position = [hangPos];
  geo.morphAttributes.normal = [hanging.getAttribute("normal")!];
  hanging.dispose();

  const quilt = new THREE.Mesh(
    geo,
    pbrFabric({
      color: opts.quiltColor ?? "#6e2420",
      roughness: 0.94,
      sheen: 1,
      sheenColor: opts.sheenColor ?? "#c46a5a",
      sheenRoughness: 0.6,
      side: THREE.DoubleSide,
      repeat: [3, 3],
      resolution: 256,
    }),
  );
  quilt.name = "KotatsuQuilt";

  const topMat = pbrWood({ color: opts.topColor ?? "#7d583a", roughness: 0.48, resolution: 256 });
  const board = new THREE.Mesh(new RoundedBoxGeometry(size, 0.035, size, 2, 0.006), topMat);
  board.position.y = kotatsuH - 0.0175;
  board.name = "KotatsuTop";
  g.add(quilt, board);

  const frameWood = pbrWood({ color: "#4a3a2c", roughness: 0.62, resolution: 128 });
  const legOff = half * 0.9;
  for (const lx of [-1, 1] as const) {
    for (const lz of [-1, 1] as const) {
      box(0.045, drop, 0.045, frameWood, [lx * legOff - 0.0225, 0, lz * legOff - 0.0225], g);
    }
  }
  const heaterMat = pbrPaintedMetal({ color: "#3b3b3b", roughness: 0.45, metalness: 0.5, resolution: 128 });
  box(size * 0.4, 0.08, size * 0.4, heaterMat, [-size * 0.2, drop - 0.12, -size * 0.2], g);

  shadowed(g);

  return {
    group: g,
    hang: (amount01: number) => {
      quilt.morphTargetInfluences![0] = THREE.MathUtils.clamp(amount01, 0, 1);
    },
    dispose: () => disposeObject3D(g),
  };
}

export interface KamidanaOptions {
  woodColor?: THREE.ColorRepresentation;
  roofColor?: THREE.ColorRepresentation;
  sakaki?: boolean;
}

export interface KamidanaHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createKamidana(opts: KamidanaOptions = {}): KamidanaHandle {
  const kamidana = new THREE.Group();
  kamidana.name = "Kamidana";
  const ownedTextures = new Set<THREE.Texture>();

  const hinoki = pbrWood({ color: opts.woodColor ?? "#c9b084", roughness: 0.55, resolution: 256 });
  const bark = pbrWood({ color: opts.roofColor ?? "#5c4130", roughness: 0.85, resolution: 128 });
  const china = pbrCeramic({ color: "#d2d0c8", roughness: 0.25, clearcoat: 0.85, resolution: 128 });

  box(0.8, 0.03, 0.32, hinoki, [-0.4, -0.03, 0], kamidana);
  for (const bx of [-0.3, 0.3]) box(0.03, 0.16, 0.24, hinoki, [bx - 0.015, -0.19, 0], kamidana);

  const shrine = new THREE.Group();
  shrine.name = "MiniatureShrine";
  box(0.44, 0.035, 0.2, hinoki, [-0.22, 0, 0.03], shrine);
  box(0.3, 0.19, 0.14, hinoki, [-0.15, 0.035, 0.05], shrine);
  box(0.36, 0.012, 0.04, hinoki, [-0.18, 0.035, 0.19], shrine);
  for (const px of [-0.14, 0.14]) box(0.018, 0.19, 0.018, hinoki, [px - 0.009, 0.035, 0.19], shrine);

  const ofudaTex = cachedCanvasTexture("home:kamidana-ofuda", () =>
    createCanvasTexture(
      0.05,
      0.13,
      (g, w, hh) => {
        g.fillStyle = "#d8d3c8";
        g.fillRect(0, 0, w, hh);
        g.fillStyle = "#2b2824";
        g.font = `${Math.round(w * 0.62)}px serif`;
        g.textAlign = "center";
        g.textBaseline = "middle";
        ["天", "照", "皇", "大", "神", "宮"].forEach((ch, i) => g.fillText(ch, w / 2, hh * (0.12 + i * 0.152)));
        g.fillStyle = "#b8231d";
        g.fillRect(w * 0.3, hh * 0.88, w * 0.4, w * 0.4);
      },
      { pxPerM: 2000, maxPx: 512 },
    ),
  );
  const ofuda = new THREE.Mesh(
    new THREE.PlaneGeometry(0.05, 0.13),
    new THREE.MeshStandardMaterial({ map: ofudaTex, roughness: 0.85, side: THREE.DoubleSide }),
  );
  ofuda.position.set(0, 0.135, 0.193);
  shrine.add(ofuda);

  for (const side of [-1, 1] as const) box(0.075, 0.15, 0.006, hinoki, [side * 0.09 - 0.0375, 0.045, 0.187], shrine);
  box(0.3, 0.035, 0.12, hinoki, [-0.15, 0.225, 0.06], shrine);
  for (const side of [-1, 1] as const) {
    const slope = box(0.46, 0.018, 0.17, bark, [-0.23, -0.009, -0.085], shrine);
    slope.rotation.x = side * 0.55;
    slope.position.set(0, 0.29 - 0.085 * Math.sin(0.55), 0.12 + side * 0.085 * Math.cos(0.55));
  }
  const logMat = pbrWood({ color: "#b69868", roughness: 0.5, resolution: 128 });
  for (const kx of [-0.1, 0, 0.1]) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.07, 10).rotateX(Math.PI / 2), logMat);
    log.position.set(kx, 0.305, 0.12);
    shrine.add(log);
  }
  for (const ex of [-0.22, 0.22]) {
    for (const side of [-1, 1] as const) {
      const chigi = box(0.012, 0.09, 0.012, hinoki, [-0.006, 0, -0.006], shrine);
      chigi.position.set(ex, 0.315, 0.12);
      chigi.rotation.x = side * 0.6;
    }
  }
  shrine.position.z = 0.02;
  kamidana.add(shrine);

  const vaseGeo = new THREE.LatheGeometry(
    [
      [0.012, 0],
      [0.024, 0.01],
      [0.026, 0.05],
      [0.017, 0.085],
      [0.02, 0.095],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    18,
  );
  const hasSakaki = opts.sakaki ?? true;
  const sakakiMat = hasSakaki
    ? new THREE.MeshStandardMaterial({ name: "SakakiLeaf", color: "#2b5232", roughness: 0.42 })
    : null;
  const leafGeo = hasSakaki ? new THREE.SphereGeometry(0.03, 8, 5) : null;
  for (const side of [-1, 1] as const) {
    const v = new THREE.Mesh(vaseGeo, china);
    v.position.set(side * 0.31, 0, 0.17);
    kamidana.add(v);
    if (sakakiMat && leafGeo) {
      const sprig = new THREE.Group();
      sprig.position.set(side * 0.31, 0.09, 0.17);
      for (let i = 0; i < 14; i++) {
        const leaf = new THREE.Mesh(leafGeo, sakakiMat);
        leaf.scale.set(0.42, 0.13, 1);
        const up = 0.02 + i * 0.012;
        const turn = i * 2.4;
        leaf.position.set(Math.cos(turn) * 0.025, up, Math.sin(turn) * 0.025);
        leaf.rotation.set(0.5 - 0.02 * i, -turn, 0.35);
        sprig.add(leaf);
      }
      kamidana.add(sprig);
    }
  }

  box(0.26, 0.03, 0.08, hinoki, [-0.13, 0, 0.215], kamidana);
  for (const [ox, moundColor] of [
    [-0.06, "#cfcbc0"],
    [0.06, "#d6d4ce"],
  ] as const) {
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.02, 0.008, 16), china);
    dish.position.set(ox, 0.034, 0.255);
    const heap = new THREE.Mesh(
      new THREE.ConeGeometry(0.02, 0.022, 12),
      pbrPaper({ color: moundColor, roughness: 0.9, resolution: 64 }),
    );
    heap.position.set(ox, 0.049, 0.255);
    kamidana.add(dish, heap);
  }
  const mizu = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 8), china);
  mizu.scale.y = 1.2;
  mizu.position.set(0, 0.05, 0.255);
  kamidana.add(mizu);

  const heishiShape = new THREE.LatheGeometry(
    [
      [0.001, 0],
      [0.018, 0.004],
      [0.021, 0.04],
      [0.008, 0.075],
      [0.006, 0.09],
      [0.009, 0.095],
      [0.001, 0.096],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    16,
  );
  for (const hx of [-0.17, 0.17]) {
    const b = new THREE.Mesh(heishiShape, china);
    b.position.set(hx, 0, 0.27);
    kamidana.add(b);
  }

  const ropeCurve = new THREE.CatmullRomCurve3(
    [-0.4, -0.2, 0, 0.2, 0.4].map((rx) => new THREE.Vector3(rx, -0.012 - 0.05 * (1 - (rx / 0.4) ** 2), 0.33)),
  );
  const strawMat = pbrFabric({ color: "#b69c5e", roughness: 0.9, resolution: 128 });
  kamidana.add(new THREE.Mesh(new THREE.TubeGeometry(ropeCurve, 40, 0.016, 8), strawMat));
  const twist = new THREE.CatmullRomCurve3(
    Array.from({ length: 81 }, (_, i) => {
      const u = i / 80;
      const at = ropeCurve.getPointAt(u);
      const a = u * Math.PI * 22;
      return at.add(new THREE.Vector3(0, Math.cos(a) * 0.015, Math.sin(a) * 0.015));
    }),
  );
  kamidana.add(new THREE.Mesh(new THREE.TubeGeometry(twist, 120, 0.008, 6), strawMat));

  const paperWhite = pbrPaper({ color: "#d6d4ce", roughness: 0.9, side: THREE.DoubleSide, resolution: 64 });
  const shideGeo = new THREE.PlaneGeometry(0.02, 0.042);
  for (const sx of [-0.24, -0.08, 0.08, 0.24]) {
    const pivot = new THREE.Group();
    pivot.position.copy(ropeCurve.getPointAt(0.5 + sx / 0.8)).add(new THREE.Vector3(0, -0.012, 0.012));
    for (let k = 0; k < 4; k++) {
      const fold = new THREE.Mesh(shideGeo, paperWhite);
      fold.position.set(k % 2 ? 0.009 : -0.002, -0.02 - k * 0.034, k % 2 ? 0.002 : 0);
      fold.rotation.z = k % 2 ? -0.3 : 0.3;
      pivot.add(fold);
    }
    kamidana.add(pivot);
  }

  shadowed(kamidana);

  return {
    group: kamidana,
    dispose: () => disposeObject3D(kamidana, ownedTextures),
  };
}

export interface FutonOptions {
  folded?: boolean;
  sleeperBump?: boolean;
  baseColor?: THREE.ColorRepresentation;
  checkColor?: THREE.ColorRepresentation;
  pillowColor?: THREE.ColorRepresentation;
}

export interface FutonHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createFuton(opts: FutonOptions = {}): FutonHandle {
  const g = new THREE.Group();
  g.name = opts.folded ? "FoldedFuton" : "Futon";
  const ownedTextures = new Set<THREE.Texture>();

  const baseCss = new THREE.Color(opts.baseColor ?? "#425870").getStyle();
  const checkCss = new THREE.Color(opts.checkColor ?? "#869ab0").getStyle();
  const coverTex = cachedCanvasTexture(`home:futon:${baseCss}:${checkCss}`, () =>
    createCanvasTexture(
      0.5,
      0.5,
      (cg, w, h) => {
        cg.fillStyle = baseCss;
        cg.fillRect(0, 0, w, h);
        cg.fillStyle = checkCss;
        cg.globalAlpha = 0.3;
        for (let i = 0; i < 4; i++) {
          cg.fillRect((i * w) / 4, 0, w / 10, h);
          cg.fillRect(0, (i * h) / 4, w, h / 10);
        }
        cg.globalAlpha = 0.45;
        for (let i = 0; i < 4; i++) {
          cg.fillRect((i * w) / 4 + w / 7, 0, Math.max(1, w / 120), h);
          cg.fillRect(0, (i * h) / 4 + h / 7, w, Math.max(1, h / 120));
        }
        cg.globalAlpha = 0.07;
        for (let y = 0; y < h; y += 2) {
          cg.fillStyle = y % 4 === 0 ? "#000000" : "#ffffff";
          cg.fillRect(0, y, w, 1);
        }
        cg.globalAlpha = 1;
      },
      { pxPerM: 1024, maxPx: 512, repeat: [2, 2] },
    ),
  );

  const fabricMat = new THREE.MeshPhysicalMaterial({
    name: "FutonCover",
    map: coverTex,
    roughness: 0.9,
    sheen: 0.9,
    sheenColor: "#c8d0dc",
    sheenRoughness: 0.62,
    side: THREE.DoubleSide,
  });
  const pillowMat = pbrFabric({ color: opts.pillowColor ?? "#cfc9bd", roughness: 0.88, resolution: 128 });

  if (opts.folded) {
    for (let i = 0; i < 3; i++) {
      const fold = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.12, 0.92, 4, 0.055), fabricMat);
      fold.position.set(0.012 * Math.sin(i * 2.1), 0.06 + i * 0.112, 0.01 * Math.cos(i * 1.7));
      fold.rotation.y = 0.02 * Math.sin(i * 3.1);
      g.add(fold);
    }
    const p = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.28, 6, 12).rotateX(Math.PI / 2), pillowMat);
    p.scale.set(0.8, 0.55, 1);
    p.position.y = 0.41;
    g.add(p);
    shadowed(g);
    return {
      group: g,
      dispose: () => disposeObject3D(g, ownedTextures),
    };
  }

  const mattress = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.07, 1.95, 8, 1, 16), fabricMat);
  mattress.position.y = 0.035;
  const pillow = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.28, 6, 12).rotateZ(Math.PI / 2), pillowMat);
  pillow.scale.set(1, 0.55, 0.8);
  pillow.position.set(0, 0.1, -0.78);
  g.add(mattress, pillow);

  if (opts.sleeperBump) {
    const geo = new THREE.PlaneGeometry(1.5, 1.4, 36, 32).rotateX(-Math.PI / 2);
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const along = (z + 0.7) / 1.4;
      const over = 1 - THREE.MathUtils.smoothstep(Math.abs(x), 0.44, 0.7);
      const body = 0.4 * (1 - 0.15 * along) * over * (0.88 + 0.12 * Math.cos(x * 4));
      const folds = 0.018 * Math.sin(x * 14 + z * 5) * Math.cos(z * 9);
      const hang = Math.max(0, Math.abs(x) - 0.64) * 1.2;
      pos.setY(i, Math.max(0.01, 0.075 + body + folds - hang));
    }
    geo.computeVertexNormals();
    const quilt = new THREE.Mesh(geo, fabricMat);
    quilt.name = "SleeperQuilt";
    quilt.position.z = 0.25;
    g.add(quilt);
  } else {
    const quilt = new THREE.BoxGeometry(0.98, 0.09, 1.4, 16, 2, 24);
    const qp = quilt.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < qp.count; i++) {
      const x = qp.getX(i);
      const z = qp.getZ(i);
      const y = qp.getY(i);
      if (y > 0) qp.setY(i, y + 0.025 * Math.sin(x * 9 + z * 3) * Math.cos(z * 7));
      if (Math.abs(x) > 0.45) qp.setY(i, qp.getY(i) - 0.05);
    }
    quilt.computeVertexNormals();
    const cover = new THREE.Mesh(quilt, fabricMat);
    cover.position.set(0, 0.1, 0.25);
    g.add(cover);
  }

  shadowed(g);

  return {
    group: g,
    dispose: () => disposeObject3D(g, ownedTextures),
  };
}

export interface DiamondRugOptions {
  width?: number;
  depth?: number;
  seed?: number;
  baseColor?: string;
  accentColor?: string;
  resolution?: number;
  anisotropy?: number;
  fringeSpacing?: number;
  fringeColor?: THREE.ColorRepresentation;
  weaveNormalMap?: THREE.Texture | null;
}

export interface DiamondRugHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createDiamondRug(opts: DiamondRugOptions = {}): DiamondRugHandle {
  const w = Math.max(0.5, opts.width ?? 2.4);
  const d = Math.max(0.5, opts.depth ?? 1.6);
  const seed = opts.seed ?? 8;
  const next = createRng(seed);
  const ownedTextures = new Set<THREE.Texture>();

  const size = Math.max(128, Math.round(opts.resolution ?? 1024));
  const hPx = Math.max(64, Math.round((size * d) / w));
  const c = createCanvas(size, hPx);
  const pen = c.getContext("2d");
  if (pen) {
    const m = size / w;
    pen.fillStyle = opts.baseColor ?? "#cbbba2";
    pen.fillRect(0, 0, c.width, c.height);
    const gap = 0.31 * m;
    pen.lineCap = "round";
    for (const tilt of [-1, 1] as const) {
      for (let k = -20; k < 30; k++) {
        pen.strokeStyle = "#3b322c";
        pen.lineWidth = Math.max(1, 0.011 * m);
        pen.beginPath();
        for (let s = 0; s <= 60; s++) {
          const y = (s / 60) * c.height;
          const x = k * gap * 1.25 + tilt * y * 0.78 + (next() - 0.5) * 1.6;
          if (s) pen.lineTo(x, y);
          else pen.moveTo(x, y);
        }
        pen.stroke();
      }
    }
    pen.fillStyle = opts.accentColor ?? "#b98a3e";
    for (let k = -20; k < 40; k++) {
      for (let j = 0; j < 40; j++) {
        const y = ((j + 0.5) * (gap * 1.25)) / (2 * 0.78);
        const x = k * gap * 1.25 + (j % 2 ? 0 : gap * 0.625);
        pen.save();
        pen.translate(x, y);
        pen.rotate(Math.PI / 4);
        pen.fillRect(-0.011 * m, -0.011 * m, 0.022 * m, 0.022 * m);
        pen.restore();
      }
    }
    const edge = [
      ["#8a5648", 0, 0.05],
      ["#d9cbb4", 0.05, 0.02],
      ["#3b322c", 0.07, 0.008],
      ["#a8705c", 0.095, 0.025],
    ] as const;
    for (const [color, from, wide] of edge) {
      pen.strokeStyle = color;
      pen.lineWidth = Math.max(1, wide * m);
      const o = (from + wide / 2) * m;
      pen.strokeRect(o, o, c.width - 2 * o, c.height - 2 * o);
    }
  }

  const map = new THREE.CanvasTexture(c as unknown as HTMLCanvasElement);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = opts.anisotropy ?? 16;
  map.needsUpdate = true;
  map.userData.owned = true;
  ownedTextures.add(map);

  let material: THREE.MeshStandardMaterial;
  if (opts.weaveNormalMap) {
    const normalMap = opts.weaveNormalMap.clone();
    const ud: Record<string, unknown> = { ...normalMap.userData };
    delete ud.shared;
    delete ud.cached;
    delete ud.isPersistent;
    normalMap.userData = ud;
    normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
    normalMap.repeat.set(w * 2.6, d * 2.6);
    normalMap.needsUpdate = true;
    markOwnedTexture(normalMap);
    ownedTextures.add(normalMap);
    material = new THREE.MeshStandardMaterial({
      name: "WoolRug",
      map,
      normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughness: 1,
    });
  } else {
    const weaveRef = pbrFabric({ color: "#b6aa94", repeat: [w * 2.6, d * 2.6], resolution: 128 });
    material = new THREE.MeshStandardMaterial({
      name: "WoolRug",
      map,
      roughness: 1,
    });
    borrowPbrDetailMaps(material, weaveRef, { bumpScale: 0.012 });
    weaveRef.dispose();
  }

  const rug = new THREE.Mesh(new RoundedBoxGeometry(w, 0.014, d, 2, 0.006), material);
  const p = rug.geometry.getAttribute("position") as THREE.BufferAttribute;
  const uv = rug.geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, 0.5 - p.getZ(i) / d);
  rug.position.y = 0.007;

  const fringeSpacing = Math.max(0.004, opts.fringeSpacing ?? 0.009);
  const fringe: THREE.Vector3[] = [];
  for (const side of [-1, 1] as const) {
    for (let z = -d / 2; z < d / 2; z += fringeSpacing) {
      const x = (side * w) / 2;
      fringe.push(
        new THREE.Vector3(x, 0.005, z),
        new THREE.Vector3(x + side * (0.035 + 0.02 * next()), 0.002, z + (next() - 0.5) * 0.014),
      );
    }
  }
  const thread = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.0014, 0.0011, 1, 5).translate(0, 0.5, 0),
    pbrFabric({ color: opts.fringeColor ?? "#d6c8ae", roughness: 0.96, resolution: 64 }),
    Math.max(1, fringe.length / 2),
  );
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const mat = new THREE.Matrix4();
  const dir = new THREE.Vector3();
  const scl = new THREE.Vector3();
  for (let i = 0; i < fringe.length; i += 2) {
    dir.subVectors(fringe[i + 1]!, fringe[i]!);
    const len = Math.max(1e-4, dir.length());
    q.setFromUnitVectors(up, dir.divideScalar(len));
    scl.set(1, len, 1);
    thread.setMatrixAt(i / 2, mat.compose(fringe[i]!, q, scl));
  }
  thread.instanceMatrix.needsUpdate = true;

  const group = new THREE.Group();
  group.name = "DiamondRug";
  group.add(rug, thread);
  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface LampShadeOptions {
  bottomRadius?: number;
  topRadius?: number;
  height?: number;
  segments?: number;
  color?: THREE.ColorRepresentation;
  emissiveColor?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  weaveNormalMap?: THREE.Texture | null;
}

export interface LampShadeHandle {
  group: THREE.Group;
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createLampShade(opts: LampShadeOptions = {}): LampShadeHandle {
  const bottom = Math.max(0.06, opts.bottomRadius ?? 0.22);
  const top = Math.max(0.04, opts.topRadius ?? 0.14);
  const h = Math.max(0.08, opts.height ?? 0.24);
  const segments = Math.max(16, Math.round(opts.segments ?? 56));
  const ownedTextures = new Set<THREE.Texture>();

  const glowCanvas = createCanvas(8, 128);
  const pen = glowCanvas.getContext("2d");
  if (pen) {
    const fade = pen.createLinearGradient(0, 0, 0, 128);
    fade.addColorStop(0, "#d89c5c");
    fade.addColorStop(0.4, "#ffe2b4");
    fade.addColorStop(0.66, "#fff1d4");
    fade.addColorStop(1, "#e8b478");
    pen.fillStyle = fade;
    pen.fillRect(0, 0, 8, 128);
  }
  const glowTex = new THREE.CanvasTexture(glowCanvas as unknown as HTMLCanvasElement);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  glowTex.needsUpdate = true;
  glowTex.userData.owned = true;
  ownedTextures.add(glowTex);

  let material: THREE.MeshStandardMaterial;
  if (opts.weaveNormalMap) {
    material = new THREE.MeshStandardMaterial({
      name: "LampShade",
      color: opts.color ?? "#d4c8b2",
      roughness: 0.95,
      side: THREE.DoubleSide,
      emissiveMap: glowTex,
      emissive: opts.emissiveColor ?? "#ffcf8e",
      emissiveIntensity: opts.emissiveIntensity ?? 0.85,
      normalMap: opts.weaveNormalMap,
    });
  } else {
    const weave = pbrFabric({ color: opts.color ?? "#d4c8b2", roughness: 0.92, resolution: 128 });
    material = new THREE.MeshStandardMaterial({
      name: "LampShade",
      color: opts.color ?? "#d4c8b2",
      roughness: 0.92,
      side: THREE.DoubleSide,
      emissiveMap: glowTex,
      emissive: opts.emissiveColor ?? "#ffcf8e",
      emissiveIntensity: opts.emissiveIntensity ?? 0.85,
    });
    borrowPbrDetailMaps(material, weave, { bumpScale: 0.006 });
    weave.dispose();
  }

  const group = new THREE.Group();
  group.name = "LampShade";
  const points = Array.from({ length: 9 }, (_, i) => new THREE.Vector2(bottom + ((top - bottom) * i) / 8, (h * i) / 8));
  const shade = new THREE.Mesh(new THREE.LatheGeometry(points, segments), material);
  shade.receiveShadow = true;
  group.add(shade);

  const brimMat = pbrFabric({ color: "#cbbba0", roughness: 0.88, resolution: 64 });
  for (const [r, y] of [
    [bottom, 0],
    [top, h],
  ] as const) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.0035, 8, Math.max(48, segments)).rotateX(Math.PI / 2), brimMat);
    ring.position.y = y;
    group.add(ring);
  }

  return {
    group,
    material,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

function applyMetreBoxUv(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const n = g.getAttribute("normal") as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    uv[i * 2] = y >= x && y >= z ? p.getZ(i) : p.getY(i);
    uv[i * 2 + 1] = y >= x && y >= z ? p.getX(i) : z >= x ? p.getX(i) : p.getZ(i);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

export interface CoffeeTableOptions {
  width?: number;
  depth?: number;
  height?: number;
  woodColor?: THREE.ColorRepresentation;
  steelColor?: THREE.ColorRepresentation;
  woodMaterial?: THREE.Material;
  steelMaterial?: THREE.Material;
  books?: boolean;
  seed?: number;
}

export interface CoffeeTableHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createCoffeeTable(opts: CoffeeTableOptions = {}): CoffeeTableHandle {
  const w = Math.max(0.6, opts.width ?? 1.25);
  const d = Math.max(0.35, opts.depth ?? 0.62);
  const h = Math.max(0.28, opts.height ?? 0.42);
  const seed = opts.seed ?? 4;
  const next = createRng(seed);

  const group = new THREE.Group();
  group.name = "CoffeeTable";
  const wood = opts.woodMaterial ?? pbrWood({ color: opts.woodColor ?? "#704d34", roughness: 0.46, resolution: 256, seed });
  const steel =
    opts.steelMaterial ?? pbrMetal({ color: opts.steelColor ?? "#363a40", roughness: 0.34, metalness: 0.85, resolution: 128 });

  const skipMaterials: THREE.Material[] = [];
  if (opts.woodMaterial) skipMaterials.push(opts.woodMaterial);
  if (opts.steelMaterial) skipMaterials.push(opts.steelMaterial);

  const topThick = 0.034;
  const top = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(w, topThick, d, 3, 0.005)), wood);
  top.position.y = h - topThick * 0.5;
  const shelf = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(w - 0.08, 0.02, d - 0.08, 2, 0.003)), wood);
  shelf.position.y = 0.15;
  group.add(top, shelf);

  const legH = h - topThick * 0.5;
  const lx = w * 0.5 - 0.045;
  const lz = d * 0.5 - 0.045;
  for (const x of [-lx, lx]) {
    for (const z of [-lz, lz]) {
      const leg = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(0.028, legH, 0.028, 2, 0.003)), steel);
      leg.position.set(x, legH * 0.5, z);
      group.add(leg);
    }
  }
  for (const z of [-lz, lz]) {
    const rail = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(lx * 2 - 0.03, 0.022, 0.018, 2, 0.002)), steel);
    rail.position.set(0, h - 0.028, z);
    group.add(rail);
  }

  if (opts.books ?? true) {
    const covers = ["#7c2320", "#1f3a52", "#c9a24b", "#cfc8b8"];
    const pageMat = pbrPaper({ color: "#cfc6b0", roughness: 0.94, resolution: 64 });
    let y = 0.161;
    for (const [i, c] of covers.entries()) {
      const thick = 0.018 + 0.016 * next();
      const book = new THREE.Group();
      const coverMat = pbrFabric({ color: c, roughness: 0.62, resolution: 64 });
      const pages = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(0.21, thick - 0.006, 0.145, 1, 0.001)), pageMat);
      pages.position.set(0.003, thick * 0.5, 0);
      const botC = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(0.22, 0.003, 0.152, 1, 0.001)), coverMat);
      botC.position.set(0, 0.0015, 0);
      const topC = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(0.22, 0.003, 0.152, 1, 0.001)), coverMat);
      topC.position.set(0, thick - 0.0015, 0);
      const spine = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(0.004, thick, 0.152, 1, 0.001)), coverMat);
      spine.position.set(-0.11, thick * 0.5, 0);
      book.add(pages, botC, topC, spine);
      book.position.set(0.06 + 0.012 * next(), y, 0.02);
      book.rotation.y = -0.15 + i * 0.12 + 0.1 * next();
      y += thick;
      group.add(book);
    }
  }

  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, skipMaterials.length ? { skipMaterials } : undefined),
  };
}

export interface DiningBoothOptions {
  width?: number;
  height?: number;
  leatherColor?: THREE.ColorRepresentation;
  woodColor?: THREE.ColorRepresentation;
  plinthColor?: THREE.ColorRepresentation;
}

export interface DiningBoothHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createDiningBooth(opts: DiningBoothOptions = {}): DiningBoothHandle {
  const w = Math.max(0.6, opts.width ?? 1.5);
  const h = Math.max(0.8, opts.height ?? 1.08);
  const g = new THREE.Group();
  g.name = "DiningBooth";

  const walnut = pbrWood({ color: opts.woodColor ?? "#4e3424", roughness: 0.44, resolution: 256 });
  const plinth = pbrPaintedMetal({ color: opts.plinthColor ?? "#282a2e", roughness: 0.68, metalness: 0.15, resolution: 128 });
  const leather = pbrLeather({ color: opts.leatherColor ?? "#365642", roughness: 0.46, resolution: 256 });

  const addSlab = (bw: number, bh: number, bd: number, mat: THREE.Material, at: readonly [number, number, number], radius: number) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(bw, bh, bd, 3, radius), mat);
    m.position.set(at[0], at[1] + bh * 0.5, at[2]);
    g.add(m);
    return m;
  };

  addSlab(w, 0.3, 0.56, walnut, [0, 0.04, 0], 0.006);
  addSlab(w - 0.04, 0.04, 0.46, plinth, [0, 0, -0.02], 0.004);
  addSlab(w - 0.01, 0.15, 0.56, leather, [0, 0.33, 0.01], 0.05);
  addSlab(w, h - 0.32, 0.06, walnut, [0, 0.32, -0.31], 0.01);

  const n = Math.max(3, Math.round(w / 0.145));
  const pitch = w / n;
  const channelGeo = new THREE.CapsuleGeometry(pitch * 0.53, Math.max(0.12, h - 0.62), 5, 12);
  for (let i = 0; i < n; i++) {
    const back = new THREE.Mesh(channelGeo, leather);
    back.position.set(-w / 2 + (i + 0.5) * pitch, 0.47 + (h - 0.5) / 2, -0.245);
    back.scale.z = 0.75;
    back.rotation.x = -0.07;
    g.add(back);
  }
  addSlab(w + 0.02, 0.03, 0.12, walnut, [0, h, -0.3], 0.008);

  shadowed(g);

  return {
    group: g,
    dispose: () => disposeObject3D(g),
  };
}

export interface PendantLampOptions {
  drop?: number;
  shadeColor?: THREE.ColorRepresentation;
  cordColor?: THREE.ColorRepresentation;
  bulbEmissiveIntensity?: number;
}

export interface PendantLampHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createPendantLamp(opts: PendantLampOptions = {}): PendantLampHandle {
  const drop = Math.max(0.3, opts.drop ?? 1.65);
  const g = new THREE.Group();
  g.name = "PendantLamp";

  const cordMat = pbrPaintedMetal({ color: opts.cordColor ?? "#282a2e", roughness: 0.65, metalness: 0.2, resolution: 64 });
  const brassMat = pbrMetal({ color: "#c49c4e", roughness: 0.24, metalness: 0.94, resolution: 128 });
  const bulbMat = new THREE.MeshStandardMaterial({
    name: "PendantBulb",
    color: "#f2e4c8",
    emissive: "#ffd9a2",
    emissiveIntensity: opts.bulbEmissiveIntensity ?? 6,
    roughness: 0.18,
  });

  const shadeMat =
    opts.shadeColor !== undefined
      ? pbrMetal({ color: opts.shadeColor, roughness: 0.24, metalness: 0.92, resolution: 128 })
      : brassMat;

  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, drop, 8), cordMat);
  cord.position.y = -drop * 0.5;
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 20), shadeMat);
  canopy.position.y = -0.015;

  const shadeProfile = [
    [0.001, 0.15],
    [0.046, 0.13],
    [0.122, 0.062],
    [0.155, 0],
    [0.16, 0],
    [0.13, 0.07],
    [0.055, 0.14],
    [0.045, 0.19],
    [0.03, 0.2],
    [0.001, 0.202],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const shade = new THREE.Mesh(new THREE.LatheGeometry(shadeProfile, 36), shadeMat);
  shade.position.y = -(drop + 0.2);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 20, 14), bulbMat);
  bulb.position.y = -(drop + 0.15);

  g.add(cord, canopy, shade, bulb);
  shadowed(g);
  bulb.castShadow = false;

  return {
    group: g,
    dispose: () => disposeObject3D(g),
  };
}

export interface CeilingLightFixtureOptions {
  radius?: number;
  height?: number;
  pullCord?: boolean;
  cordLength?: number;
  on?: boolean;
  emissiveIntensity?: number;
  emissiveColor?: THREE.ColorRepresentation;
  diffuserColor?: THREE.ColorRepresentation;
  trimColor?: THREE.ColorRepresentation;
  baseColor?: THREE.ColorRepresentation;
  cordColor?: THREE.ColorRepresentation;
}

export interface CeilingLightFixtureHandle {
  group: THREE.Group;
  diffuserMaterial: THREE.MeshStandardMaterial;
  pullPivot: THREE.Group | null;
  setOn: (on: boolean, intensity?: number) => void;
  dispose: () => void;
}

export function createCeilingLightFixture(opts: CeilingLightFixtureOptions = {}): CeilingLightFixtureHandle {
  const radius = Math.max(0.12, opts.radius ?? 0.3);
  const height = Math.max(0.05, opts.height ?? 0.085);
  const on = opts.on ?? true;
  const defaultIntensity = opts.emissiveIntensity ?? 0.9;

  const group = new THREE.Group();
  group.name = "CeilingLightFixture";

  const stemH = 0.045;
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.17, radius * 0.24, stemH, 24),
    pbrPlastic({ color: opts.baseColor ?? "#d2cec4", roughness: 0.5, resolution: 128 }),
  );
  stem.position.y = -stemH * 0.5;
  group.add(stem);

  const diffuserMat = new THREE.MeshStandardMaterial({
    name: "CeilingDiffuser",
    color: opts.diffuserColor ?? "#d4d0c6",
    emissive: opts.emissiveColor ?? "#ffd9a4",
    emissiveIntensity: on ? defaultIntensity : 0,
    roughness: 0.55,
  });
  const diffuser = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius * 0.9, height, 40),
    diffuserMat,
  );
  diffuser.position.y = -stemH * 0.6 - height * 0.5;
  group.add(diffuser);

  const rimRing = new THREE.Mesh(
    new THREE.TorusGeometry(radius, 0.012, 10, 48).rotateX(Math.PI * 0.5),
    pbrWood({ color: opts.trimColor ?? "#b89668", roughness: 0.48, resolution: 128 }),
  );
  rimRing.position.y = -stemH * 0.6 - 0.012;
  group.add(rimRing);

  let pullPivot: THREE.Group | null = null;
  if (opts.pullCord ?? true) {
    const cordLen = Math.max(0.15, opts.cordLength ?? 0.42);
    pullPivot = new THREE.Group();
    pullPivot.name = "CeilingPullCord";
    pullPivot.position.set(radius * 0.2, -stemH * 0.6 - height, 0);

    const cord = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0025, 0.0025, cordLen, 8),
      pbrFabric({ color: opts.cordColor ?? "#7d7667", roughness: 0.85, resolution: 64 }),
    );
    cord.position.y = -cordLen * 0.5;
    const bob = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 12, 8),
      pbrWood({ color: "#c8b698", roughness: 0.55, resolution: 64 }),
    );
    bob.position.y = -cordLen - 0.01;
    pullPivot.add(cord, bob);
    group.add(pullPivot);
  }

  shadowed(group);
  diffuser.castShadow = false;

  return {
    group,
    diffuserMaterial: diffuserMat,
    pullPivot,
    setOn: (nextOn: boolean, intensity?: number) => {
      diffuserMat.emissiveIntensity = nextOn ? (intensity ?? defaultIntensity) : 0;
    },
    dispose: () => disposeObject3D(group),
  };
}

export interface SlidingDoorOptions {
  width?: number;
  height?: number;
  style?: "fusuma" | "wood";
  panels?: 1 | 2;
  open?: number;
  direction?: -1 | 1;
  frameColor?: THREE.ColorRepresentation;
  panelColor?: THREE.ColorRepresentation;
  stileColor?: THREE.ColorRepresentation;
  pullColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface SlidingDoorHandle {
  group: THREE.Group;
  activeLeaf: THREE.Group;
  setOpen: (t: number) => void;
  getOpen: () => number;
  dispose: () => void;
}

export function createSlidingDoor(opts: SlidingDoorOptions = {}): SlidingDoorHandle {
  const width = Math.max(0.6, opts.width ?? 1.6);
  const height = Math.max(1.2, opts.height ?? 2.05);
  const style = opts.style ?? "wood";
  const panels = opts.panels ?? 2;
  const direction = opts.direction ?? 1;
  const rand = createRng(opts.seed ?? 1);
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "SlidingDoor";

  const frameMat = pbrWood({ color: opts.frameColor ?? "#6b4b32", roughness: 0.52, resolution: 256 });
  const stileMat = pbrWood({ color: opts.stileColor ?? "#3c2b1e", roughness: 0.46, resolution: 128 });
  const pullMat = pbrMetal({ color: opts.pullColor ?? "#2c2f34", roughness: 0.38, metalness: 0.65, resolution: 128 });
  const trackMat = pbrWood({ color: "#4e3826", roughness: 0.62, resolution: 128 });

  const jambW = 0.045;
  const jambD = 0.09;
  const trackH = 0.024;
  const headH = 0.05;

  box(width + jambW * 2, trackH, jambD, trackMat, [-width * 0.5 - jambW, 0, -jambD * 0.5], group);
  box(width + jambW * 2, headH, jambD, frameMat, [-width * 0.5 - jambW, height - headH, -jambD * 0.5], group);
  box(jambW, height, jambD, frameMat, [-width * 0.5 - jambW, 0, -jambD * 0.5], group);
  box(jambW, height, jambD, frameMat, [width * 0.5, 0, -jambD * 0.5], group);
  for (const rz of [-0.016, 0.016]) {
    box(width, 0.005, 0.006, stileMat, [-width * 0.5, trackH, rz - 0.003], group);
  }

  const leafH = Math.max(0.4, height - headH - trackH - 0.004);
  const overlap = panels === 2 ? 0.03 : 0;
  const leafW = panels === 2 ? width * 0.5 + overlap : width;

  const makePanelMat = (leafSeed: number): THREE.Material => {
    if (style === "wood") {
      return pbrWood({
        color: opts.panelColor ?? "#7d583a",
        roughness: 0.48,
        resolution: 256,
        seed: (opts.seed ?? 1) + leafSeed,
      });
    }
    const baseColor = new THREE.Color(opts.panelColor ?? "#d2cbb8").getStyle();
    const tex = createCanvasTexture(
      leafW,
      leafH,
      (ctx, pw, ph) => {
        ctx.fillStyle = baseColor;
        ctx.fillRect(0, 0, pw, ph);
        const r = createRng(leafSeed * 97 + 13);
        for (let i = 0; i < 80; i++) {
          ctx.fillStyle = `rgba(140,130,104,${0.04 + r() * 0.05})`;
          ctx.fillRect(r() * pw, r() * ph, 2 + r() * 6, 1 + r() * 3);
        }
        ctx.strokeStyle = "rgba(110,135,120,0.34)";
        ctx.lineWidth = Math.max(1, pw * 0.006);
        for (let k = 0; k < 4; k++) {
          const cy = ph * (0.55 + 0.1 * k);
          const cx = pw * (0.18 + 0.19 * k);
          ctx.beginPath();
          for (let a = 0; a < 3; a++) {
            ctx.arc(cx + a * pw * 0.09, cy, pw * 0.045, Math.PI, 0);
          }
          ctx.stroke();
        }
      },
      { pxPerM: 320, maxPx: 512 },
    );
    tex.userData.owned = true;
    ownedTextures.add(tex);
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
  };

  const buildLeaf = (leafSeed: number, pullSide: -1 | 1): THREE.Group => {
    const leaf = new THREE.Group();
    const coreMat = makePanelMat(leafSeed);
    box(leafW, leafH, 0.02, coreMat, [-leafW * 0.5, 0, -0.01], leaf);

    const railH = style === "wood" ? 0.05 : 0.026;
    const stileW = style === "wood" ? 0.042 : 0.024;
    box(leafW, railH, 0.032, stileMat, [-leafW * 0.5, 0, -0.016], leaf);
    box(leafW, railH, 0.032, stileMat, [-leafW * 0.5, leafH - railH, -0.016], leaf);
    if (style === "wood") {
      box(leafW, railH, 0.032, stileMat, [-leafW * 0.5, leafH * 0.42, -0.016], leaf);
    }
    box(stileW, leafH, 0.032, stileMat, [-leafW * 0.5, 0, -0.016], leaf);
    box(stileW, leafH, 0.032, stileMat, [leafW * 0.5 - stileW, 0, -0.016], leaf);

    const pullGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.006, 20).rotateX(Math.PI * 0.5);
    const pullX = pullSide * (leafW * 0.5 - 0.075);
    const pullY = Math.min(leafH * 0.5, 0.9);
    for (const pz of [-0.014, 0.014]) {
      const pull = new THREE.Mesh(pullGeo, pullMat);
      pull.name = "SlidingDoorPull";
      pull.scale.y = 1.6;
      pull.position.set(pullX, pullY, pz);
      leaf.add(pull);
    }
    return leaf;
  };

  const baseZ = 0.016;
  const closedX = panels === 2 ? -direction * (width * 0.5 - leafW * 0.5) : 0;
  const slideSpan = panels === 2 ? width - leafW : width * 0.92;

  const activeLeaf = buildLeaf(Math.trunc(rand() * 1000) + 1, direction > 0 ? -1 : 1);
  activeLeaf.name = "SlidingDoorActiveLeaf";
  activeLeaf.position.set(closedX, trackH + 0.002, baseZ);
  group.add(activeLeaf);

  if (panels === 2) {
    const fixedLeaf = buildLeaf(Math.trunc(rand() * 1000) + 2, direction > 0 ? 1 : -1);
    fixedLeaf.name = "SlidingDoorFixedLeaf";
    fixedLeaf.position.set(direction * (width * 0.5 - leafW * 0.5), trackH + 0.002, -baseZ);
    group.add(fixedLeaf);
  }

  let currentOpen = 0;
  const setOpen = (t: number): void => {
    currentOpen = THREE.MathUtils.clamp(Number.isFinite(t) ? t : 0, 0, 1);
    activeLeaf.position.x = closedX + direction * slideSpan * currentOpen;
  };

  setOpen(opts.open ?? 0);
  shadowed(group);

  return {
    group,
    activeLeaf,
    setOpen,
    getOpen: () => currentOpen,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface DoNotDisturbSignOptions {
  text?: string;
  subtitle?: string;
  color?: THREE.ColorRepresentation;
  textColor?: THREE.ColorRepresentation;
  borderColor?: THREE.ColorRepresentation;
  width?: number;
  height?: number;
  cord?: boolean;
  hookRadius?: number;
  cordColor?: THREE.ColorRepresentation;
}

export interface DoNotDisturbSignHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createDoNotDisturbSign(opts: DoNotDisturbSignOptions = {}): DoNotDisturbSignHandle {
  const width = Math.max(0.06, opts.width ?? (opts.cord ? 0.36 : 0.095));
  const height = Math.max(0.12, opts.height ?? (opts.cord ? 0.45 : 0.23));
  const text = opts.text ?? "DO NOT DISTURB";
  const subtitle = opts.subtitle ?? "";
  const bgStyle = new THREE.Color(opts.color ?? "#9c2428").getStyle();
  const fgStyle = new THREE.Color(opts.textColor ?? "#d6d0c4").getStyle();
  const borderStyle = new THREE.Color(opts.borderColor ?? opts.textColor ?? "#d6d0c4").getStyle();
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "DoNotDisturbSign";

  const tex = createCanvasTexture(
    width,
    height,
    (ctx, pw, ph) => {
      ctx.fillStyle = bgStyle;
      ctx.fillRect(0, 0, pw, ph);
      ctx.strokeStyle = borderStyle;
      ctx.lineWidth = Math.max(2, pw * 0.025);
      const inset = pw * 0.07;
      const topStart = opts.cord ? inset : ph * 0.28;
      ctx.strokeRect(inset, topStart, pw - inset * 2, ph - topStart - inset);

      const words = text.trim().split(/\s+/).filter(Boolean);
      const lines =
        words.length > 1 && text.length > 9
          ? [words.slice(0, Math.ceil(words.length / 2)).join(" "), words.slice(Math.ceil(words.length / 2)).join(" ")]
          : [text];
      ctx.fillStyle = fgStyle;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const areaTop = opts.cord ? ph * 0.2 : ph * 0.38;
      const areaH = ph - areaTop - inset * 2;
      const fontSize = Math.round(Math.min(ph * 0.14, pw * 0.28));
      ctx.font = `900 ${fontSize}px sans-serif`;
      const stepY = fontSize * 1.15;
      const centerY = areaTop + areaH * (subtitle ? 0.38 : 0.5);
      lines.forEach((line, idx) => {
        const y = centerY + (idx - (lines.length - 1) * 0.5) * stepY;
        ctx.fillText(line, pw * 0.5, y, pw * 0.78);
      });
      if (subtitle) {
        ctx.font = `bold ${Math.round(fontSize * 0.52)}px sans-serif`;
        ctx.fillText(subtitle, pw * 0.5, areaTop + areaH * 0.78, pw * 0.78);
      }
    },
    { pxPerM: 1200, maxPx: 512 },
  );
  tex.userData.owned = true;
  ownedTextures.add(tex);

  const labelMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62 });
  const bodyMat = pbrPlastic({ color: opts.color ?? "#9c2428", roughness: 0.55, resolution: 128 });
  const thick = 0.0025;

  if (opts.cord) {
    const cordDrop = Math.max(0.08, height * 0.28);
    const boardY = -cordDrop - height * 0.5;
    const board = new THREE.Mesh(new THREE.BoxGeometry(width, height, thick), bodyMat);
    board.position.set(0, boardY, 0);
    group.add(board);

    for (const side of [-1, 1] as const) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.98, height * 0.98), labelMat);
      face.position.set(0, boardY, side * (thick * 0.5 + 0.0005));
      if (side < 0) face.rotation.y = Math.PI;
      group.add(face);
    }

    const cordMat = pbrFabric({ color: opts.cordColor ?? "#cfc6b0", roughness: 0.88, resolution: 64 });
    const hookPt = new THREE.Vector3(0, 0, 0);
    const up = new THREE.Vector3(0, 1, 0);
    for (const sx of [-width * 0.38, width * 0.38]) {
      const from = new THREE.Vector3(sx, -cordDrop, 0);
      const len = from.distanceTo(hookPt);
      const strand = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, len, 6), cordMat);
      strand.position.lerpVectors(from, hookPt, 0.5);
      strand.quaternion.setFromUnitVectors(up, hookPt.clone().sub(from).normalize());
      group.add(strand);
    }
    const nail = new THREE.Mesh(
      new THREE.SphereGeometry(0.005, 10, 8),
      pbrMetal({ color: "#b6babf", roughness: 0.28, metalness: 0.9, resolution: 64 }),
    );
    group.add(nail);
  } else {
    const hookRadius = Math.max(0.012, Math.min(width * 0.35, opts.hookRadius ?? 0.022));
    const topMargin = 0.014;
    const topY = hookRadius + topMargin;
    const bottomY = topY - height;
    const hw = width * 0.5;
    const rCorner = Math.min(0.012, hw * 0.25);

    const cardShape = new THREE.Shape();
    cardShape.moveTo(-hw + rCorner, bottomY);
    cardShape.lineTo(hw - rCorner, bottomY);
    cardShape.quadraticCurveTo(hw, bottomY, hw, bottomY + rCorner);
    cardShape.lineTo(hw, 0);
    cardShape.absarc(0, 0, hw, 0, Math.PI, false);
    cardShape.lineTo(-hw, bottomY + rCorner);
    cardShape.quadraticCurveTo(-hw, bottomY, -hw + rCorner, bottomY);

    const holePath = new THREE.Path();
    holePath.absarc(0, 0, hookRadius, 0, Math.PI * 2, true);
    cardShape.holes.push(holePath);

    const cardGeo = new THREE.ExtrudeGeometry(cardShape, { depth: thick, bevelEnabled: false });
    cardGeo.translate(0, 0, -thick * 0.5);
    const card = new THREE.Mesh(cardGeo, bodyMat);
    group.add(card);

    const labelH = Math.max(0.04, height - topY - hookRadius - 0.018);
    const labelCenterY = bottomY + labelH * 0.5 + 0.008;
    for (const side of [-1, 1] as const) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.88, labelH), labelMat);
      face.position.set(0, labelCenterY, side * (thick * 0.5 + 0.0005));
      if (side < 0) face.rotation.y = Math.PI;
      group.add(face);
    }
  }

  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, ownedTextures),
  };
}

export interface WasteBinOptions {
  topRadius?: number;
  bottomRadius?: number;
  height?: number;
  color?: THREE.ColorRepresentation;
  paperCount?: number;
  paperColor?: THREE.ColorRepresentation;
  seed?: number;
}

export interface WasteBinHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createWasteBin(opts: WasteBinOptions = {}): WasteBinHandle {
  const topR = Math.max(0.06, opts.topRadius ?? 0.13);
  const botR = Math.max(0.05, opts.bottomRadius ?? topR * 0.82);
  const height = Math.max(0.15, opts.height ?? 0.3);
  const paperCount = Math.max(0, Math.trunc(opts.paperCount ?? 5));
  const rand = createRng(opts.seed ?? 1);

  const group = new THREE.Group();
  group.name = "WasteBin";

  const bodyMat = pbrPlastic({
    color: opts.color ?? "#7c868e",
    roughness: 0.46,
    side: THREE.DoubleSide,
    resolution: 256,
  });
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(topR, botR, height, 28, 1, true), bodyMat);
  wall.position.y = height * 0.5;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(botR, 28).rotateX(-Math.PI * 0.5), bodyMat);
  floor.position.y = 0.003;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(topR, 0.006, 8, 28).rotateX(Math.PI * 0.5), bodyMat);
  rim.position.y = height;
  group.add(wall, floor, rim);

  if (paperCount > 0) {
    const paperMat = pbrPaper({ color: opts.paperColor ?? "#d2cec4", roughness: 0.92, resolution: 128 });
    for (let i = 0; i < paperCount; i++) {
      const r = 0.036 + rand() * 0.014;
      const geo = new THREE.IcosahedronGeometry(r, 1);
      const pos = geo.getAttribute("position") as THREE.BufferAttribute;
      const phase = rand() * 10;
      for (let v = 0; v < pos.count; v++) {
        const vx = pos.getX(v);
        const vy = pos.getY(v);
        const vz = pos.getZ(v);
        const crinkle = 0.78 + 0.32 * Math.sin(vx * 75 + phase) * Math.cos(vz * 65 - phase);
        pos.setXYZ(v, vx * crinkle, vy * crinkle, vz * crinkle);
      }
      geo.computeVertexNormals();
      const ball = new THREE.Mesh(geo, paperMat);
      const angle = rand() * Math.PI * 2;
      const radial = rand() * (botR * 0.55);
      const y = 0.04 + (i / Math.max(1, paperCount)) * (height * 0.72) + rand() * 0.03;
      ball.position.set(Math.cos(angle) * radial, Math.min(height - 0.02, y), Math.sin(angle) * radial);
      ball.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      group.add(ball);
    }
  }

  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group),
  };
}

export interface FloorCushionOptions {
  width?: number;
  depth?: number;
  thickness?: number;
  puff?: number;
  color?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
  pattern?: "plain" | "plaid" | "herringbone" | "stripe";
  tufted?: boolean;
  seed?: number;
}

export interface FloorCushionHandle {
  group: THREE.Group;
  seatY: number;
  dispose: () => void;
}

export function createFloorCushion(opts: FloorCushionOptions = {}): FloorCushionHandle {
  const width = Math.max(0.3, opts.width ?? 0.58);
  const depth = Math.max(0.3, opts.depth ?? 0.58);
  const thickness = Math.max(0.03, opts.thickness ?? 0.075);
  const puff = Math.max(0, opts.puff ?? 0.024);
  const tufted = opts.tufted ?? true;

  const group = new THREE.Group();
  group.name = "FloorCushion";

  const clothMat = pbrFabric({
    color: opts.color ?? "#6e323c",
    accentColor: opts.accentColor,
    pattern: opts.pattern ?? "plain",
    roughness: 0.9,
    sheen: 0.9,
    repeat: [2, 2],
    seed: opts.seed ?? 1,
    resolution: 256,
  });

  const geo = new THREE.BoxGeometry(width, thickness, depth, 14, 4, 14);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const hh = thickness * 0.5;
  let minY = Infinity;
  let maxCenterY = 0;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = x / hw;
    const nz = z / hd;
    const edgeRound = Math.max(0, Math.cos(nx * Math.PI * 0.5) * Math.cos(nz * Math.PI * 0.5));
    const r2 = nx * nx + nz * nz;
    const tuftDip = tufted ? 0.012 * Math.exp(-r2 * 14) : 0;

    const seamPull = 1 - 0.035 * Math.pow(Math.abs(y) / hh, 2);
    let ny = y;
    if (y > 0) {
      ny = y + puff * edgeRound - tuftDip;
    } else if (y < 0) {
      ny = y - puff * 0.25 * edgeRound + tuftDip * 0.3;
    }
    const nxPos = x * seamPull;
    const nzPos = z * seamPull;
    pos.setXYZ(i, nxPos, ny, nzPos);
    if (ny < minY) minY = ny;
    if (r2 < 0.02 && ny > maxCenterY) maxCenterY = ny;
  }
  geo.translate(0, -minY, 0);
  geo.computeVertexNormals();

  const cushion = new THREE.Mesh(geo, clothMat);
  group.add(cushion);

  if (tufted) {
    const button = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 10, 8),
      pbrFabric({ color: opts.accentColor ?? "#4e222a", roughness: 0.88, resolution: 64 }),
    );
    button.scale.set(1, 0.45, 1);
    button.position.y = maxCenterY - minY + 0.002;
    group.add(button);
  }

  shadowed(group);

  return {
    group,
    seatY: maxCenterY - minY,
    dispose: () => disposeObject3D(group),
  };
}

export interface HingedDoorOptions {
  width?: number;
  height?: number;
  leafColor?: THREE.ColorRepresentation;
  frameColor?: THREE.ColorRepresentation;
  handleColor?: THREE.ColorRepresentation;
  hingeSide?: -1 | 1;
  openRad?: number;
  mode?: "swing" | "fall";
}

export interface HingedDoorHandle {
  group: THREE.Group;
  frame: THREE.Group;
  leafPivot: THREE.Group;
  outer: { width: number; height: number };
  setOpen: (rad: number) => void;
  dispose: () => void;
}

export function createHingedDoor(opts: HingedDoorOptions = {}): HingedDoorHandle {
  const width = Math.max(0.6, opts.width ?? 0.92);
  const height = Math.max(1.8, opts.height ?? 2.1);
  const hingeSide = opts.hingeSide ?? -1;
  const mode = opts.mode ?? "swing";

  const group = new THREE.Group();
  group.name = "HingedDoor";

  const frame = new THREE.Group();
  frame.name = "HingedDoorFrame";

  const frameMat = pbrWood({ color: opts.frameColor ?? "#b2aa9c", roughness: 0.52, resolution: 256 });
  const leafMat = pbrWood({ color: opts.leafColor ?? "#6b4c34", roughness: 0.46, resolution: 256 });
  const steelMat = pbrMetal({ color: opts.handleColor ?? "#b6bcc2", roughness: 0.24, metalness: 0.9, resolution: 128 });

  const trimW = 0.075;
  const frameD = 0.055;
  box(trimW, height + trimW, frameD, frameMat, [-width * 0.5 - trimW, 0, -frameD * 0.5], frame);
  box(trimW, height + trimW, frameD, frameMat, [width * 0.5, 0, -frameD * 0.5], frame);
  box(width, trimW, frameD, frameMat, [-width * 0.5, height, -frameD * 0.5], frame);
  group.add(frame);

  const leafW = width - 0.008;
  const leafH = height - 0.012;
  const leafThick = 0.036;
  const leafPivot = new THREE.Group();
  leafPivot.name = "HingedDoorLeafPivot";

  const leafLocal = new THREE.Group();
  if (mode === "fall") {
    leafPivot.position.set(0, 0, 0);
    box(leafW, leafH, leafThick, leafMat, [-leafW * 0.5, 0.008, -leafThick * 0.5], leafLocal);
  } else {
    const pivotX = hingeSide * (leafW * 0.5);
    leafPivot.position.set(pivotX, 0, 0);
    const xStart = hingeSide < 0 ? 0 : -leafW;
    box(leafW, leafH, leafThick, leafMat, [xStart, 0.008, -leafThick * 0.5], leafLocal);
  }

  const stileW = 0.095;
  const panelBaseX = mode === "fall" ? -leafW * 0.5 : hingeSide < 0 ? 0 : -leafW;
  box(stileW, leafH, leafThick + 0.006, leafMat, [panelBaseX, 0.008, -(leafThick + 0.006) * 0.5], leafLocal);
  box(stileW, leafH, leafThick + 0.006, leafMat, [panelBaseX + leafW - stileW, 0.008, -(leafThick + 0.006) * 0.5], leafLocal);
  box(leafW, 0.14, leafThick + 0.006, leafMat, [panelBaseX, 0.008, -(leafThick + 0.006) * 0.5], leafLocal);
  box(leafW, 0.09, leafThick + 0.006, leafMat, [panelBaseX, 0.96, -(leafThick + 0.006) * 0.5], leafLocal);
  box(leafW, 0.1, leafThick + 0.006, leafMat, [panelBaseX, leafH - 0.092, -(leafThick + 0.006) * 0.5], leafLocal);

  const handleX =
    mode === "fall"
      ? leafW * 0.5 - 0.075
      : hingeSide < 0
        ? leafW - 0.075
        : -leafW + 0.075;
  const leverDir = mode === "fall" || hingeSide < 0 ? -1 : 1;
  for (const side of [-1, 1] as const) {
    const rose = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.008, 20).rotateX(Math.PI * 0.5),
      steelMat,
    );
    rose.position.set(handleX, 1.02, side * (leafThick * 0.5 + 0.004));
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.008, 0.036, 12).rotateX(Math.PI * 0.5),
      steelMat,
    );
    neck.position.set(handleX, 1.02, side * (leafThick * 0.5 + 0.022));
    const lever = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.0085, 0.1, 4, 10).rotateZ(Math.PI * 0.5),
      steelMat,
    );
    lever.position.set(handleX + leverDir * 0.048, 1.02, side * (leafThick * 0.5 + 0.04));
    leafLocal.add(rose, neck, lever);
  }

  leafPivot.add(leafLocal);
  group.add(leafPivot);

  const fallFloorLift = leafThick * 0.5 + 0.04 + 0.009;
  const setOpen = (rad: number): void => {
    const safeRad = Number.isFinite(rad) ? rad : 0;
    if (mode === "fall") {
      leafPivot.rotation.x = safeRad;
      leafPivot.position.y = Math.abs(Math.sin(safeRad)) * fallFloorLift;
    } else {
      leafPivot.rotation.y = safeRad;
    }
  };
  setOpen(opts.openRad ?? 0);
  shadowed(group);

  return {
    group,
    frame,
    leafPivot,
    outer: { width: width + trimW * 2, height: height + trimW },
    setOpen,
    dispose: () => disposeObject3D(group),
  };
}

export interface PottedPlantOptions {
  height?: number;
  style?: "ficus" | "monstera" | "compact";
  potColor?: THREE.ColorRepresentation;
  leafColor?: THREE.ColorRepresentation;
  seed?: number;
}

export function createPottedPlant(opts: PottedPlantOptions = {}): THREE.Group {
  const height = Math.max(0.25, opts.height ?? 0.65);
  const style = opts.style ?? "compact";
  const rand = createRng(opts.seed ?? 1);
  const group = new THREE.Group();
  group.name = "PottedPlant";

  const potH = style === "ficus" ? height * 0.28 : height * 0.34;
  const potTopR = Math.max(0.08, potH * 0.54);
  const potBotR = potTopR * 0.74;
  const potMat = pbrPlaster({ color: opts.potColor ?? "#8e6248", roughness: 0.72, resolution: 128 });
  const soilMat = pbrConcrete({ color: "#362e28", roughness: 0.94, resolution: 64 });
  const stemMat =
    style === "ficus" || style === "monstera"
      ? pbrWood({ color: "#4e3c2c", roughness: 0.78, resolution: 64 })
      : null;
  const leafMat = pbrFabric({ color: opts.leafColor ?? "#3a5e38", roughness: 0.54, resolution: 128 });

  const pot = new THREE.Mesh(new THREE.CylinderGeometry(potTopR, potBotR, potH, 20), potMat);
  pot.position.y = potH * 0.5;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(potTopR * 1.07, potTopR * 1.04, potH * 0.14, 20), potMat);
  rim.position.y = potH - potH * 0.06;
  const soil = new THREE.Mesh(new THREE.CircleGeometry(potTopR * 0.94, 18).rotateX(-Math.PI * 0.5), soilMat);
  soil.position.y = potH - 0.01;
  group.add(pot, rim, soil);

  if (style === "ficus") {
    const trunkH = height * 0.52;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.022, trunkH, 10), stemMat!);
    trunk.position.y = potH + trunkH * 0.45;
    group.add(trunk);
    const leafCount = 18;
    for (let i = 0; i < leafCount; i++) {
      const a = i * 2.39996 + rand() * 0.4;
      const tier = i / leafCount;
      const r = potTopR * (0.4 + 0.9 * Math.sin(tier * Math.PI));
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(height * 0.075, 8, 6), leafMat);
      leaf.scale.set(0.55, 0.16, 1.35);
      leaf.position.set(Math.cos(a) * r, potH + trunkH * 0.45 + tier * height * 0.36, Math.sin(a) * r);
      leaf.rotation.set(0.35 + rand() * 0.3, -a, (rand() - 0.5) * 0.3);
      group.add(leaf);
    }
  } else if (style === "monstera") {
    const leafCount = 9;
    for (let i = 0; i < leafCount; i++) {
      const a = (i / leafCount) * Math.PI * 2 + rand() * 0.35;
      const span = height * (0.45 + rand() * 0.25);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.008, span, 6), stemMat!);
      stem.position.set(Math.cos(a) * span * 0.28, potH + span * 0.42, Math.sin(a) * span * 0.28);
      stem.rotation.set(0.45, -a, 0);
      const blade = new THREE.Mesh(new THREE.SphereGeometry(height * 0.14, 10, 6), leafMat);
      blade.scale.set(0.85, 0.1, 1.2);
      blade.position.set(Math.cos(a) * span * 0.58, potH + span * 0.78, Math.sin(a) * span * 0.58);
      blade.rotation.set(0.55, -a, 0);
      group.add(stem, blade);
    }
  } else {
    const leafCount = 10;
    for (let i = 0; i < leafCount; i++) {
      const a = (i / leafCount) * Math.PI * 2 + rand() * 0.3;
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(height * 0.11, 10, 6), leafMat);
      leaf.scale.set(0.45, 0.16, 1.45);
      leaf.position.set(Math.cos(a) * potTopR * 0.85, potH + height * (0.14 + (i % 3) * 0.11), Math.sin(a) * potTopR * 0.85);
      leaf.rotation.set(0.45, -a, 0);
      group.add(leaf);
    }
  }

  return shadowed(group);
}

export interface FireExtinguisherOptions {
  height?: number;
  bodyColor?: THREE.ColorRepresentation;
}

export function createFireExtinguisher(opts: FireExtinguisherOptions = {}): THREE.Group {
  const height = Math.max(0.32, opts.height ?? 0.52);
  const scale = height / 0.52;
  const group = new THREE.Group();
  group.name = "FireExtinguisher";

  const bodyMat = pbrPaintedMetal({ color: opts.bodyColor ?? "#9e2624", roughness: 0.34, metalness: 0.28, resolution: 128 });
  const metalMat = pbrMetal({ color: "#b6bac2", roughness: 0.26, metalness: 0.9, resolution: 64 });
  const hoseMat = pbrRubber({ color: "#2b2d30", roughness: 0.82, resolution: 64 });
  const labelMat = pbrPaper({ color: "#d0ccc2", roughness: 0.78, resolution: 64 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.068 * scale, 0.068 * scale, 0.02 * scale, 20), hoseMat);
  base.position.y = 0.01 * scale;
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.065 * scale, 0.065 * scale, 0.34 * scale, 24), bodyMat);
  tank.position.y = 0.19 * scale;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.065 * scale, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), bodyMat);
  dome.position.y = 0.36 * scale;
  const label = new THREE.Mesh(
    new THREE.CylinderGeometry(0.066 * scale, 0.066 * scale, 0.14 * scale, 20, 1, true, -0.7, 1.4),
    labelMat,
  );
  label.position.y = 0.2 * scale;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.018 * scale, 0.022 * scale, 0.04 * scale, 14), metalMat);
  neck.position.y = 0.44 * scale;
  const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.014 * scale, 0.014 * scale, 0.012 * scale, 12).rotateX(Math.PI * 0.5), labelMat);
  gauge.position.set(0, 0.45 * scale, 0.022 * scale);
  const lever = new THREE.Mesh(new THREE.BoxGeometry(0.08 * scale, 0.014 * scale, 0.022 * scale), metalMat);
  lever.position.set(0.025 * scale, 0.468 * scale, 0);
  const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.008 * scale, 0.008 * scale, 0.22 * scale, 8), hoseMat);
  hose.position.set(-0.045 * scale, 0.34 * scale, 0.032 * scale);
  hose.rotation.x = 0.22;
  const horn = new THREE.Mesh(new THREE.ConeGeometry(0.022 * scale, 0.09 * scale, 14), hoseMat);
  horn.rotation.x = Math.PI * 0.85;
  horn.position.set(-0.045 * scale, 0.23 * scale, 0.052 * scale);

  group.add(base, tank, dome, label, neck, gauge, lever, hose, horn);
  return shadowed(group);
}

export interface WallCalendarOptions {
  width?: number;
  height?: number;
  title?: string;
  accentColor?: string;
  seed?: number;
}

export function createWallCalendar(opts: WallCalendarOptions = {}): THREE.Group {
  const width = Math.max(0.16, opts.width ?? 0.3);
  const height = Math.max(0.22, opts.height ?? 0.44);
  const seed = opts.seed ?? 1;
  const title = opts.title ?? "DECEMBER";
  const palette = ["#4f7a9a", "#7a9a5a", "#a46448", "#686a8a"];
  const accent = opts.accentColor ?? palette[Math.abs(Math.trunc(seed)) % palette.length]!;
  const ownedTextures = new Set<THREE.Texture>();

  const group = new THREE.Group();
  group.name = "WallCalendar";

  const tex = createCanvasTexture(
    width,
    height,
    (ctx, pw, ph) => {
      ctx.fillStyle = "#d4d0c6";
      ctx.fillRect(0, 0, pw, ph);
      ctx.fillStyle = accent;
      ctx.fillRect(pw * 0.06, ph * 0.04, pw * 0.88, ph * 0.42);
      ctx.fillStyle = "#2b2c30";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `bold ${Math.round(ph * 0.072)}px sans-serif`;
      ctx.fillText(title, pw * 0.5, ph * 0.54, pw * 0.84);
      ctx.font = `${Math.round(ph * 0.036)}px sans-serif`;
      for (let d = 0; d < 31; d++) {
        const col = d % 7;
        const row = Math.floor(d / 7);
        ctx.fillStyle = col === 0 ? "#9e2e2e" : "#34363a";
        ctx.fillText(String(d + 1), pw * (0.14 + col * 0.12), ph * (0.63 + row * 0.07));
      }
    },
    { pxPerM: 800, maxPx: 512 },
  );
  tex.userData.owned = true;
  ownedTextures.add(tex);
  group.userData.ownedTextures = ownedTextures;

  const page = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide }),
  );
  page.position.set(0, -height * 0.5, 0.003);

  const spine = box(width, 0.012, 0.008, pbrMetal({ color: "#3a3c40", roughness: 0.45, metalness: 0.7, resolution: 64 }), [-width * 0.5, -0.012, 0], group);
  spine.name = "CalendarSpine";
  group.add(page);
  return shadowed(group);
}

export interface StudyDeskOptions {
  width?: number;
  depth?: number;
  height?: number;
  woodColor?: THREE.ColorRepresentation;
  frameColor?: THREE.ColorRepresentation;
  lampOn?: boolean;
  seed?: number;
}

export interface StudyDeskHandle {
  group: THREE.Group;
  topY: number;
  setLampOn: (on: boolean, intensity?: number) => void;
  dispose: () => void;
}

export function createStudyDesk(opts: StudyDeskOptions = {}): StudyDeskHandle {
  const width = Math.max(0.85, opts.width ?? 1.15);
  const depth = Math.max(0.45, opts.depth ?? 0.6);
  const topY = Math.max(0.6, opts.height ?? 0.72);
  const seed = opts.seed ?? 1;

  const group = new THREE.Group();
  group.name = "StudyDesk";

  const oak = pbrWood({ color: opts.woodColor ?? "#866242", roughness: 0.48, resolution: 256, seed });
  const bodyWood = pbrWood({ color: opts.frameColor ?? "#b8a07e", roughness: 0.54, resolution: 256, seed: seed + 1 });
  const matGreen = pbrPlastic({ color: "#325c46", roughness: 0.82, resolution: 128 });
  const steel = pbrMetal({ color: "#aeb4bc", roughness: 0.3, metalness: 0.88, resolution: 64 });

  const topT = 0.032;
  const hw = width * 0.5;
  const hd = depth * 0.5;
  box(width + 0.02, topT, depth + 0.02, oak, [-hw - 0.01, topY - topT, -hd - 0.01], group);
  box(0.03, topY - topT, depth, bodyWood, [-hw, 0, -hd], group);
  const pedW = Math.min(0.4, width * 0.34);
  box(pedW, topY - topT, depth, bodyWood, [hw - pedW, 0, -hd], group);
  box(width - pedW, 0.38, 0.016, bodyWood, [-hw, 0.28, -hd + 0.02], group);

  for (let k = 0; k < 3; k++) {
    const dy = 0.035 + k * ((topY - topT - 0.06) / 3);
    box(pedW - 0.02, 0.19, 0.016, oak, [hw - pedW + 0.01, dy, hd], group);
    box(0.08, 0.014, 0.018, steel, [hw - pedW * 0.5 - 0.04, dy + 0.09, hd + 0.012], group);
  }
  box(width - pedW - 0.04, 0.075, 0.016, oak, [-hw + 0.02, topY - topT - 0.08, hd], group);

  const deskMat = box(Math.min(0.55, width - pedW - 0.1), 0.004, Math.min(0.38, depth * 0.65), matGreen, [-hw + 0.07, topY, -hd + 0.16], group);
  deskMat.name = "DeskMat";

  const hutchH = 0.58;
  const hutchD = Math.min(0.26, depth * 0.45);
  box(0.022, hutchH, hutchD, bodyWood, [-hw, topY, -hd], group);
  box(0.022, hutchH, hutchD, bodyWood, [hw - 0.022, topY, -hd], group);
  box(width, 0.02, hutchD, bodyWood, [-hw, topY + hutchH * 0.52, -hd], group);
  box(width, 0.024, hutchD + 0.02, bodyWood, [-hw, topY + hutchH, -hd], group);
  box(width, hutchH, 0.012, bodyWood, [-hw, topY, -hd], group);

  const defaultLampIntensity = 1.2;
  const tubeMat = new THREE.MeshStandardMaterial({
    name: "StudyDeskLampTube",
    color: "#d4d2ca",
    emissive: "#ffe8c2",
    emissiveIntensity: opts.lampOn === false ? 0 : defaultLampIntensity,
    roughness: 0.4,
  });
  const lampTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, Math.max(0.3, width - 0.24), 12).rotateZ(Math.PI * 0.5),
    tubeMat,
  );
  lampTube.position.set(0, topY + hutchH * 0.52 - 0.02, -hd + hutchD - 0.04);
  group.add(lampTube);

  shadowed(group);
  lampTube.castShadow = false;

  return {
    group,
    topY,
    setLampOn: (on: boolean, intensity?: number) => {
      tubeMat.emissiveIntensity = on ? (intensity ?? defaultLampIntensity) : 0;
    },
    dispose: () => disposeObject3D(group),
  };
}

export interface RoundTableOptions {
  radius?: number;
  height?: number;
  woodColor?: THREE.ColorRepresentation;
  woodMaterial?: THREE.Material;
  seed?: number;
}

export interface RoundTableHandle {
  group: THREE.Group;
  dispose: () => void;
}

function createTurnedMesh(
  profile: readonly (readonly [r: number, y: number])[],
  material: THREE.Material,
  sides = 48,
): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(
    profile.map(([r, y]) => new THREE.Vector3(r, y, 0)),
    false,
    "centripetal",
  );
  const minY = Math.min(...profile.map(([, y]) => y));
  const pts = curve
    .getPoints(profile.length * 8)
    .map((p) => new THREE.Vector2(Math.max(p.x, 1e-4), Math.max(minY, p.y)));
  const mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, sides), material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export function createRoundTable(opts: RoundTableOptions = {}): RoundTableHandle {
  const r = Math.max(0.2, opts.radius ?? 0.6);
  const h = Math.max(0.3, opts.height ?? 0.74);
  const seed = opts.seed ?? 1;
  const k = h / 0.74;
  const thick = 0.028 * k;

  const group = new THREE.Group();
  group.name = "RoundTable";
  const wood = opts.woodMaterial ?? pbrWood({ color: opts.woodColor ?? "#7d583a", roughness: 0.48, resolution: 256, seed });

  const line = new THREE.Shape().absarc(0, 0, r, 0, Math.PI * 2, false);
  const topGeo = metreUv(
    new THREE.ExtrudeGeometry(line, {
      depth: thick,
      bevelEnabled: true,
      bevelSize: 0.006,
      bevelThickness: 0.006,
      bevelSegments: 3,
      curveSegments: 48,
    }).rotateX(-Math.PI / 2),
    "xz",
  );
  const top = new THREE.Mesh(topGeo, wood);
  top.position.y = h - thick - 0.006;

  const pedestal = createTurnedMesh(
    [
      [0.001, 0],
      [0.24 * k, 0],
      [0.25 * k, 0.02],
      [0.2 * k, 0.045],
      [0.07 * k, 0.07],
      [0.05 * k, 0.16],
      [0.062 * k, 0.3 * h],
      [0.045 * k, 0.6 * h],
      [0.06 * k, 0.88 * h],
      [0.1 * k, h - 0.036 * k],
    ],
    wood,
  );

  group.add(top, pedestal);
  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, opts.woodMaterial ? { skipMaterials: [opts.woodMaterial] } : undefined),
  };
}

export interface TableLampOptions {
  glazeColor?: THREE.ColorRepresentation;
  brassColor?: THREE.ColorRepresentation;
  shadeColor?: THREE.ColorRepresentation;
  weaveNormalMap?: THREE.Texture | null;
  on?: boolean;
  emissiveIntensity?: number;
  withLight?: boolean;
  lightPower?: number;
  castShadow?: boolean;
}

export interface TableLampHandle {
  group: THREE.Group;
  shadeMaterial: THREE.MeshStandardMaterial;
  light: THREE.PointLight | null;
  setOn: (on: boolean, intensity?: number) => void;
  dispose: () => void;
}

export function createTableLamp(opts: TableLampOptions = {}): TableLampHandle {
  const defaultIntensity = opts.emissiveIntensity ?? 1.7;
  const defaultPower = opts.lightPower ?? 3;
  const isOn = opts.on ?? true;

  const group = new THREE.Group();
  group.name = "TableLamp";

  const glaze = new THREE.MeshPhysicalMaterial({
    name: "TealGlaze",
    color: opts.glazeColor ?? "#0c5f58",
    roughness: 0.22,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
  });
  const brass = pbrMetal({
    color: opts.brassColor ?? "#a9803f",
    roughness: 0.34,
    metalness: 0.94,
    resolution: 128,
  });

  const vase = createTurnedMesh(
    [
      [0.001, 0],
      [0.056, 0.002],
      [0.06, 0.012],
      [0.072, 0.06],
      [0.088, 0.12],
      [0.082, 0.175],
      [0.05, 0.215],
      [0.026, 0.235],
      [0.024, 0.25],
    ],
    glaze,
  );
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.1, 12), brass);
  neck.position.y = 0.29;
  const shade = createLampShade({
    bottomRadius: 0.155,
    topRadius: 0.11,
    height: 0.2,
    color: opts.shadeColor,
    emissiveIntensity: isOn ? defaultIntensity : 0,
    weaveNormalMap: opts.weaveNormalMap,
  });
  shade.group.position.y = 0.275;

  group.add(vase, neck, shade.group);
  shadowed(vase);
  shadowed(neck);

  let light: THREE.PointLight | null = null;
  if (opts.withLight) {
    light = new THREE.PointLight("#ffdcb2", isOn ? defaultPower : 0, 9, 2);
    light.position.y = 0.37;
    light.castShadow = opts.castShadow ?? false;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.radius = 3;
    light.shadow.bias = -0.0015;
    light.shadow.normalBias = 0.012;
    light.shadow.camera.near = 0.17;
    group.add(light);
  }

  return {
    group,
    shadeMaterial: shade.material,
    light,
    setOn: (on: boolean, intensity?: number) => {
      shade.material.emissiveIntensity = on ? (intensity ?? defaultIntensity) : 0;
      if (light) {
        light.intensity = on
          ? intensity !== undefined
            ? defaultPower * (intensity / Math.max(1e-4, defaultIntensity))
            : defaultPower
          : 0;
      }
    },
    dispose: () => {
      shade.dispose();
      disposeObject3D(group);
    },
  };
}

export interface FloorLampOptions {
  brassColor?: THREE.ColorRepresentation;
  shadeColor?: THREE.ColorRepresentation;
  weaveNormalMap?: THREE.Texture | null;
  on?: boolean;
  emissiveIntensity?: number;
  withLight?: boolean;
  lightPower?: number;
  castShadow?: boolean;
}

export interface FloorLampHandle {
  group: THREE.Group;
  shadeMaterial: THREE.MeshStandardMaterial;
  light: THREE.PointLight | null;
  setOn: (on: boolean, intensity?: number) => void;
  dispose: () => void;
}

export function createFloorLamp(opts: FloorLampOptions = {}): FloorLampHandle {
  const defaultIntensity = opts.emissiveIntensity ?? 1.7;
  const defaultPower = opts.lightPower ?? 3;
  const isOn = opts.on ?? true;

  const group = new THREE.Group();
  group.name = "FloorLamp";

  const brass = pbrMetal({
    color: opts.brassColor ?? "#a9803f",
    roughness: 0.34,
    metalness: 0.94,
    resolution: 128,
  });

  const stand = createTurnedMesh(
    [
      [0.001, 0],
      [0.13, 0],
      [0.135, 0.012],
      [0.11, 0.024],
      [0.02, 0.034],
      [0.011, 0.06],
      [0.0095, 0.4],
      [0.0095, 1.3],
      [0.0095, 1.42],
    ],
    brass,
  );
  const drum = createLampShade({
    bottomRadius: 0.2,
    topRadius: 0.165,
    height: 0.26,
    color: opts.shadeColor,
    emissiveIntensity: isOn ? defaultIntensity : 0,
    weaveNormalMap: opts.weaveNormalMap,
  });
  drum.group.position.y = 1.34;

  group.add(stand, drum.group);
  shadowed(stand);

  let light: THREE.PointLight | null = null;
  if (opts.withLight) {
    light = new THREE.PointLight("#ffddb6", isOn ? defaultPower : 0, 9, 2);
    light.position.y = 1.45;
    light.castShadow = opts.castShadow ?? false;
    light.shadow.mapSize.set(512, 512);
    light.shadow.radius = 3;
    light.shadow.bias = -0.0015;
    light.shadow.normalBias = 0.012;
    light.shadow.camera.near = 0.22;
    group.add(light);
  }

  return {
    group,
    shadeMaterial: drum.material,
    light,
    setOn: (on: boolean, intensity?: number) => {
      drum.material.emissiveIntensity = on ? (intensity ?? defaultIntensity) : 0;
      if (light) {
        light.intensity = on
          ? intensity !== undefined
            ? defaultPower * (intensity / Math.max(1e-4, defaultIntensity))
            : defaultPower
          : 0;
      }
    },
    dispose: () => {
      drum.dispose();
      disposeObject3D(group);
    },
  };
}

export interface TerracottaJarOptions {
  height?: number;
  color?: THREE.ColorRepresentation;
  material?: THREE.Material;
}

export interface TerracottaJarHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createTerracottaJar(opts: TerracottaJarOptions = {}): TerracottaJarHandle {
  const height = Math.max(0.1, opts.height ?? 0.3);
  const scale = height / 0.3;
  const group = new THREE.Group();
  group.name = "TerracottaJar";

  const clay =
    opts.material ??
    pbrCeramic({ color: opts.color ?? "#a85f3c", roughness: 0.85, resolution: 128 });
  const jar = createTurnedMesh(
    [
      [0.001, 0],
      [0.05 * scale, 0],
      [0.075 * scale, 0.05 * scale],
      [0.09 * scale, 0.13 * scale],
      [0.07 * scale, 0.2 * scale],
      [0.035 * scale, 0.25 * scale],
      [0.036 * scale, 0.29 * scale],
      [0.045 * scale, 0.3 * scale],
    ],
    clay,
  );
  group.add(jar);

  return {
    group,
    dispose: () => disposeObject3D(group, opts.material ? { skipMaterials: [opts.material] } : undefined),
  };
}

export interface RollerBlindsOptions {
  panes?: readonly number[];
  dropHeight?: number;
  openPane?: number;
  openDrop?: number;
  fabricTexture?: THREE.Texture | null;
  fabricMaterial?: THREE.MeshStandardMaterial;
  color?: THREE.ColorRepresentation;
  railColor?: THREE.ColorRepresentation;
  chainColor?: THREE.ColorRepresentation;
  resolution?: number;
  seed?: number;
}

export interface RollerBlindsHandle {
  group: THREE.Group;
  material: THREE.MeshStandardMaterial;
  setOpen: (paneIndex: number, open01: number) => void;
  dispose: () => void;
}

function createLinenClothTexture(
  weave: THREE.Texture | null | undefined,
  resolution: number,
  seed: number,
): THREE.CanvasTexture {
  const size = Math.max(128, Math.round(resolution));
  const canvas = createCanvas(size, size);
  const pen = canvas.getContext("2d");
  if (pen) {
    const img = weave?.image as CanvasImageSource | undefined;
    if (img) {
      const tile = size / 3;
      for (let x = 0; x < 3; x++) {
        for (let y = 0; y < 3; y++) pen.drawImage(img, x * tile, y * tile, tile, tile);
      }
    } else {
      pen.fillStyle = "#e6dfd4";
      pen.fillRect(0, 0, size, size);
      const step = Math.max(2, Math.round(size / 96));
      for (let y = 0; y < size; y += step) {
        for (let x = 0; x < size; x += step) {
          pen.fillStyle = (x / step + y / step) % 2 === 0 ? "rgba(255,252,244,0.16)" : "rgba(155,142,124,0.12)";
          pen.fillRect(x, y, step, step);
        }
      }
    }
    const next = createRng(seed);
    for (let i = 0; i < 1400; i++) {
      const y = next() * size;
      const x = next() * size;
      const long = (0.03 + 0.3 * next() ** 2) * size;
      const light = next() < 0.45;
      pen.strokeStyle = light
        ? `rgba(255,252,244,${0.05 + 0.1 * next()})`
        : `rgba(120,108,92,${0.04 + 0.08 * next()})`;
      pen.lineWidth = Math.max(1, (1 + 3 * next() ** 3) * (size / 2048));
      pen.beginPath();
      pen.moveTo(x, y);
      pen.lineTo(x + long, y + (next() - 0.5) * 3);
      pen.stroke();
      if (x + long > size) {
        pen.beginPath();
        pen.moveTo(x - size, y);
        pen.lineTo(x + long - size, y);
        pen.stroke();
      }
    }
  }
  const map = markOwnedTexture(new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement));
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

function buildRollerFabricGeometry(wide: number, down: number, seed: number): THREE.BufferGeometry {
  const safeDown = Math.max(0.05, down);
  const g = metreUv(
    new THREE.PlaneGeometry(wide, safeDown, 24, Math.max(2, Math.round(safeDown * 30))).rotateY(Math.PI / 2),
    "zy",
  );
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const across = p.getZ(i) / wide;
    const fromFoot = p.getY(i) + safeDown / 2;
    const curl = 0.014 * (2 * Math.abs(across)) ** 4;
    const ripple = 0.0025 * Math.sin(fromFoot * 7.3 + seed * 1.7) * Math.cos(across * 2.4 + seed);
    const hem = 0.006 * Math.exp(-(((fromFoot - 0.025) / 0.014) ** 2));
    p.setX(i, curl + ripple * Math.min(1, fromFoot / 0.2) + hem);
  }
  g.computeVertexNormals();
  return g;
}

export function createRollerBlinds(opts: RollerBlindsOptions = {}): RollerBlindsHandle {
  const panes = opts.panes ?? [-1.875, -1.125, -0.375, 0.375, 1.125, 1.875];
  if (panes.length < 2) throw new Error("createRollerBlinds requires at least 2 pane edges");
  const fullDrop = Math.max(0.2, opts.dropHeight ?? 1.34);
  const openPane = opts.openPane ?? (panes.length > 3 ? 2 : -1);
  const openDrop = Math.max(0.05, opts.openDrop ?? 0.1);
  const seed = opts.seed ?? 404;

  const group = new THREE.Group();
  group.name = "RollerBlinds";

  const texRes = opts.resolution ?? (opts.fabricTexture || opts.fabricMaterial?.map ? 2048 : 512);
  const slubMap = createLinenClothTexture(
    opts.fabricTexture ?? opts.fabricMaterial?.map ?? null,
    texRes,
    seed,
  );

  let clothMat: THREE.MeshStandardMaterial;
  if (opts.fabricMaterial) {
    clothMat = cloneBorrowedMaterial(opts.fabricMaterial);
    const existingOwned = group.userData.ownedTextures;
    const ownedSet = existingOwned instanceof Set ? existingOwned : new Set<THREE.Texture>();
    ownedSet.add(slubMap);
    group.userData.ownedTextures = ownedSet;
  } else {
    clothMat = pbrFabric({
      color: opts.color ?? "#d8d2c6",
      roughness: 0.9,
      repeat: [3, 3],
      side: THREE.DoubleSide,
      resolution: 256,
    });
  }
  clothMat.name = "RollerBlindCloth";
  clothMat.side = THREE.DoubleSide;
  clothMat.map = clothMat.emissiveMap = slubMap;
  if (opts.fabricMaterial) {
    registerFallbackTextureUser(clothMat);
  } else {
    cancelPendingTextureUpgrade(clothMat);
  }
  clothMat.emissive.set("#9fb0cc");
  clothMat.emissiveIntensity = 0.05;
  clothMat.needsUpdate = true;

  const railMat = pbrMetal({ color: opts.railColor ?? "#d0cec9", roughness: 0.38, metalness: 0.6, resolution: 64 });
  const chainMat = pbrPlastic({ color: opts.chainColor ?? "#d6d2ca", roughness: 0.45, resolution: 64 });

  interface PaneState {
    wide: number;
    mid: number;
    cloth: THREE.Mesh;
    rail: THREE.Mesh;
    seed: number;
  }
  const paneStates: PaneState[] = [];

  for (let i = 0; i < panes.length - 1; i++) {
    const z = panes[i]!;
    const zNext = panes[i + 1]!;
    const wide = Math.max(0.1, zNext - z - 0.004);
    const down = i === openPane ? openDrop : fullDrop;
    const mid = (z + zNext) * 0.5;

    const cloth = new THREE.Mesh(buildRollerFabricGeometry(wide, down, i), clothMat);
    cloth.position.set(0, -down * 0.5, mid);
    cloth.castShadow = cloth.receiveShadow = true;

    const roll = new THREE.Mesh(
      metreUv(new THREE.CylinderGeometry(0.024, 0.024, wide - 0.01, 24).rotateX(Math.PI / 2), "xy"),
      clothMat,
    );
    roll.position.set(0.01, 0, mid);
    roll.castShadow = roll.receiveShadow = true;

    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.95, 6), chainMat);
    chain.position.set(0.038, -0.475, mid + wide * 0.5 - 0.015);

    const rail = new THREE.Mesh(
      applyMetreBoxUv(new RoundedBoxGeometry(0.012, 0.024, wide - 0.012, 2, 0.005)),
      railMat,
    );
    rail.position.set(0.002, -down + 0.006, mid);
    rail.castShadow = rail.receiveShadow = true;

    group.add(cloth, roll, chain, rail);
    paneStates.push({ wide, mid, cloth, rail, seed: i });
  }

  const setOpen = (paneIndex: number, open01: number): void => {
    const st = paneStates[paneIndex];
    if (!st) return;
    const clamped = THREE.MathUtils.clamp(Number.isFinite(open01) ? open01 : 0, 0, 1);
    const down = THREE.MathUtils.lerp(fullDrop, openDrop, clamped);
    st.cloth.geometry.dispose();
    st.cloth.geometry = buildRollerFabricGeometry(st.wide, down, st.seed);
    st.cloth.position.y = -down * 0.5;
    st.rail.position.y = -down + 0.006;
  };

  return {
    group,
    material: clothMat,
    setOpen,
    dispose: () => disposeObject3D(group),
  };
}

export interface FramedPaintingOptions {
  width?: number;
  height?: number;
  frameColor?: THREE.ColorRepresentation;
  woodMaterial?: THREE.Material;
  seed?: number;
}

export interface FramedPaintingHandle {
  group: THREE.Group;
  dispose: () => void;
}

export function createFramedPainting(opts: FramedPaintingOptions = {}): FramedPaintingHandle {
  const w = Math.max(0.15, opts.width ?? 0.62);
  const h = Math.max(0.15, opts.height ?? 0.46);
  const seed = opts.seed ?? 19;
  const wood = opts.woodMaterial ?? pbrWood({ color: opts.frameColor ?? "#6e5c48", roughness: 0.52, resolution: 256, seed });

  const cw = 512;
  const ch = Math.max(64, Math.round((cw * h) / w));
  const canvas = createCanvas(cw, ch);
  const pen = canvas.getContext("2d");
  if (pen) {
    const next = createRng(seed);
    const tones = ["#6d8794", "#9fa9a0", "#c9b48a", "#7c8a5e", "#4f5f45", "#3b4736"] as const;
    for (let i = 0; i < 5200; i++) {
      const y = next();
      const x = next();
      const hill = y + 0.07 * Math.sin(x * 7) + 0.03 * Math.sin(x * 17);
      pen.fillStyle = tones[Math.min(5, Math.max(0, Math.floor(hill * 6 + (next() - 0.5) * 0.9)))]!;
      pen.globalAlpha = 0.55;
      pen.save();
      pen.translate(x * cw, y * ch);
      pen.rotate((next() - 0.5) * 0.7);
      pen.fillRect(-14, -3, 28, 6);
      pen.restore();
    }
  }
  const map = markOwnedTexture(new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement));
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const group = new THREE.Group();
  group.name = "FramedPainting";
  const art = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ name: "FramedPaintingArt", map, roughness: 0.55 }),
  );
  art.position.z = 0.008;
  const f = 0.03;
  const addBar = (bw: number, bh: number, x: number, y: number) => {
    const bar = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(bw, bh, 0.026, 2, 0.004)), wood);
    bar.position.set(x, y, 0.012);
    group.add(bar);
  };
  addBar(w + 2 * f, f, 0, h / 2 + f / 2);
  addBar(w + 2 * f, f, 0, -h / 2 - f / 2);
  addBar(f, h, -w / 2 - f / 2, 0);
  addBar(f, h, w / 2 + f / 2, 0);
  group.add(art);
  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, opts.woodMaterial ? { skipMaterials: [opts.woodMaterial] } : undefined),
  };
}

export interface FramedPhotoOptions {
  width?: number;
  height?: number;
  texture?: THREE.Texture | null;
  frameColor?: THREE.ColorRepresentation;
  woodMaterial?: THREE.Material;
  seed?: number;
}

export interface FramedPhotoHandle {
  group: THREE.Group;
  dispose: () => void;
}

function createSavannaFallbackPhotoTexture(w: number, h: number, seed: number): THREE.CanvasTexture {
  const cw = 512;
  const ch = Math.max(64, Math.round((cw * h) / w));
  const canvas = createCanvas(cw, ch);
  const pen = canvas.getContext("2d");
  if (pen) {
    const sky = pen.createLinearGradient(0, 0, 0, ch * 0.62);
    sky.addColorStop(0, "#4c7292");
    sky.addColorStop(0.6, "#b99c74");
    sky.addColorStop(1, "#dfc286");
    pen.fillStyle = sky;
    pen.fillRect(0, 0, cw, ch);

    pen.fillStyle = "#ffe5a8";
    pen.beginPath();
    pen.arc(cw * 0.68, ch * 0.44, ch * 0.07, 0, Math.PI * 2);
    pen.fill();

    pen.fillStyle = "#8a7042";
    pen.fillRect(0, ch * 0.58, cw, ch * 0.42);
    const next = createRng(seed);
    for (let i = 0; i < 650; i++) {
      pen.fillStyle = next() < 0.5 ? "rgba(182,148,84,0.38)" : "rgba(72,56,30,0.28)";
      pen.fillRect(next() * cw, ch * (0.58 + next() * 0.42), 3 + next() * 14, 1.5);
    }

    pen.fillStyle = "#2b281c";
    pen.fillRect(cw * 0.34, ch * 0.44, cw * 0.015, ch * 0.16);
    pen.beginPath();
    pen.ellipse(cw * 0.35, ch * 0.43, cw * 0.11, ch * 0.038, 0, 0, Math.PI * 2);
    pen.fill();
  }
  const tex = markOwnedTexture(new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createFramedPhoto(opts: FramedPhotoOptions = {}): FramedPhotoHandle {
  const w = Math.max(0.15, opts.width ?? 0.96);
  const h = Math.max(0.15, opts.height ?? 0.75);
  const seed = opts.seed ?? 29;
  const wood = opts.woodMaterial ?? pbrWood({ color: opts.frameColor ?? "#6e5c48", roughness: 0.52, resolution: 256, seed });

  const map = opts.texture ?? createSavannaFallbackPhotoTexture(w, h, seed);
  map.colorSpace = THREE.SRGBColorSpace;

  const group = new THREE.Group();
  group.name = "FramedPhoto";
  const art = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ name: "FramedPhotoPrint", map, roughness: 0.55 }),
  );
  art.position.z = 0.008;
  const f = 0.03;
  const addBar = (bw: number, bh: number, x: number, y: number) => {
    const bar = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(bw, bh, 0.026, 2, 0.004)), wood);
    bar.position.set(x, y, 0.012);
    group.add(bar);
  };
  addBar(w + 2 * f, f, 0, h / 2 + f / 2);
  addBar(w + 2 * f, f, 0, -h / 2 - f / 2);
  addBar(f, h, -w / 2 - f / 2, 0);
  addBar(f, h, w / 2 + f / 2, 0);
  group.add(art);
  shadowed(group);

  return {
    group,
    dispose: () => disposeObject3D(group, opts.woodMaterial ? { skipMaterials: [opts.woodMaterial] } : undefined),
  };
}

export interface WindowBookcaseOptions {
  width?: number;
  depth?: number;
  height?: number;
  bays?: number;
  thickness?: number;
  woodColor?: THREE.ColorRepresentation;
  woodMaterial?: THREE.Material;
  seed?: number;
}

export interface WindowBookcaseHandle {
  group: THREE.Group;
  shelvesY: readonly [number, number];
  topY: number;
  bayWidth: number;
  bayCentersZ: readonly number[];
  dispose: () => void;
}

export function createWindowBookcase(opts: WindowBookcaseOptions = {}): WindowBookcaseHandle {
  const width = Math.max(0.8, opts.width ?? 2.64);
  const deep = Math.max(0.24, opts.depth ?? 0.45);
  const high = Math.max(0.35, opts.height ?? 0.66);
  const bays = Math.max(1, Math.round(opts.bays ?? 4));
  const thick = Math.max(0.012, opts.thickness ?? 0.024);
  const seed = opts.seed ?? 11;

  const wood = opts.woodMaterial ?? pbrWood({ color: opts.woodColor ?? "#c6a67d", roughness: 0.72, resolution: 256, seed });
  const group = new THREE.Group();
  group.name = "WindowBookcase";

  const from = -width * 0.5;
  const wide = (width - thick) / bays;
  const shelvesY: [number, number] = [0.05, (0.05 + high) * 0.5];

  const addSlab = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(applyMetreBoxUv(new RoundedBoxGeometry(w, h, d, 3, 0.004)), wood);
    m.position.set(x, y, z);
    group.add(m);
  };

  for (const y of [...shelvesY, high - thick * 0.5]) {
    addSlab(deep, thick, width, 0, y, 0);
  }
  for (let i = 0; i <= bays; i++) {
    addSlab(deep - 0.01, high, thick, 0, high * 0.5, from + thick * 0.5 + i * wide);
  }
  addSlab(0.01, high, width, -deep * 0.5 + 0.005, high * 0.5, 0);
  shadowed(group);

  const bayCentersZ = Array.from({ length: bays }, (_, i) => from + thick * 0.5 + (i + 0.5) * wide);

  return {
    group,
    shelvesY,
    topY: high,
    bayWidth: wide,
    bayCentersZ,
    dispose: () => disposeObject3D(group, opts.woodMaterial ? { skipMaterials: [opts.woodMaterial] } : undefined),
  };
}

export interface FloatingHeartsOptions {
  born?: readonly number[];
  color?: THREE.ColorRepresentation;
  emissiveColor?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  riseSpeed?: number;
}

export interface FloatingHeartsHandle {
  group: THREE.Group;
  set: (t: number, from: THREE.Vector3 | readonly [number, number, number], yaw?: number) => void;
  update: (t: number, from: THREE.Vector3 | readonly [number, number, number], yaw?: number) => void;
  dispose: () => void;
}

export function createFloatingHearts(opts: FloatingHeartsOptions = {}): FloatingHeartsHandle {
  const born = opts.born && opts.born.length > 0 ? [...opts.born] : [0, 0.22, 0.34, 0.56, 0.78];
  const rise = opts.riseSpeed ?? 0.5;

  const line = new THREE.Shape();
  line.moveTo(0, -0.5);
  line.bezierCurveTo(-0.28, -0.24, -0.56, 0.02, -0.5, 0.28);
  line.bezierCurveTo(-0.44, 0.54, -0.12, 0.56, 0, 0.28);
  line.bezierCurveTo(0.12, 0.56, 0.44, 0.54, 0.5, 0.28);
  line.bezierCurveTo(0.56, 0.02, 0.28, -0.24, 0, -0.5);
  const geometry = new THREE.ExtrudeGeometry(line, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.13,
    bevelSize: 0.07,
    bevelSegments: 6,
    curveSegments: 22,
  });
  geometry.translate(0, 0, -0.06);

  const material = new THREE.MeshPhysicalMaterial({
    name: "FloatingHeart",
    color: opts.color ?? "#e0123c",
    emissive: opts.emissiveColor ?? "#d4103a",
    emissiveIntensity: opts.emissiveIntensity ?? 0.55,
    roughness: 0.28,
    clearcoat: 0.8,
    clearcoatRoughness: 0.15,
  });

  const group = new THREE.Group();
  group.name = "FloatingHearts";
  group.visible = false;
  const hearts = born.map(() => new THREE.Mesh(geometry, material));
  group.add(...hearts);

  const firstBorn = born[0]!;
  const lastBorn = born[born.length - 1]!;
  const fromVec = new THREE.Vector3();

  const set: FloatingHeartsHandle["set"] = (t, from, yaw = 0) => {
    if (from instanceof THREE.Vector3) fromVec.copy(from);
    else fromVec.set(from[0], from[1], from[2]);

    group.visible = t > firstBorn && t < lastBorn + 2.4;
    for (let i = 0; i < hearts.length; i++) {
      const h = hearts[i]!;
      const age = t - born[i]!;
      h.visible = age > 0;
      if (!h.visible) continue;
      const size =
        0.052 *
        (1 + 0.25 * Math.sin(i * 5)) *
        THREE.MathUtils.smoothstep(age, 0, 0.22) *
        (1 + 0.06 * Math.sin(t * 9 + i));
      h.scale.setScalar(Math.max(size, 1e-4));
      h.position.set(
        fromVec.x + 0.03 * Math.sin(age * 4 + i * 2.1) + (i % 2 ? 0.018 : -0.018),
        fromVec.y + rise * age,
        fromVec.z,
      );
      h.rotation.set(0, yaw + 0.25 * Math.sin(age * 3 + i), 0.12 * Math.sin(age * 4 + i));
    }
  };

  return {
    group,
    set,
    update: set,
    dispose: () => disposeObject3D(group),
  };
}

export interface TealVelvetOptions {
  color?: THREE.ColorRepresentation;
  sheenColor?: THREE.ColorRepresentation;
  sheen?: number;
  sheenRoughness?: number;
  roughness?: number;
  normalMap?: THREE.Texture | null;
}

export function applyTealVelvet(
  sofa: THREE.Object3D,
  opts: TealVelvetOptions = {},
): THREE.MeshPhysicalMaterial[] {
  const created: THREE.MeshPhysicalMaterial[] = [];
  const replacedOwned = new Set<THREE.Material>();
  const isSharedMat = (mat: THREE.Material): boolean => {
    const ud = mat.userData;
    return Boolean(ud && (ud.shared === true || ud.cached === true || ud.isPersistent === true || ud.borrowed === true));
  };
  const visit = (obj: THREE.Object3D, insideBorrowed: boolean): void => {
    const borrowed = insideBorrowed || obj.userData?.borrowedResources === true;
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const src = mats[0];
      if (src instanceof THREE.MeshStandardMaterial) {
        const cover = src.clone();
        cover.name = "TealVelvet";
        cover.color.set(opts.color ?? (cover.map ? "#12a9b4" : "#2e6e72"));
        cover.metalness = 0;
        cover.metalnessMap = null;
        cover.roughness = opts.roughness ?? 0.9;
        cover.roughnessMap = null;
        if (opts.normalMap && !cover.normalMap) {
          cover.normalMap = opts.normalMap;
        }
        const velvet = new THREE.MeshPhysicalMaterial();
        THREE.MeshStandardMaterial.prototype.copy.call(velvet, cover);
        cover.dispose();
        velvet.sheen = opts.sheen ?? 0.55;
        velvet.sheenColor.set(opts.sheenColor ?? "#3cc4c4");
        velvet.sheenRoughness = opts.sheenRoughness ?? 0.45;
        velvet.userData = { ...velvet.userData, clonedFromBorrowed: true };
        delete velvet.userData.shared;
        delete velvet.userData.cached;
        delete velvet.userData.isPersistent;
        delete velvet.userData.borrowed;
        registerFallbackTextureUser(velvet);
        if (!borrowed && obj.userData?.borrowedMaterial !== true) {
          for (const oldMat of mats) {
            if (oldMat && !isSharedMat(oldMat)) replacedOwned.add(oldMat);
          }
        }
        obj.material = velvet;
        created.push(velvet);
      }
    }
    for (const child of obj.children) visit(child, borrowed);
  };
  visit(sofa, false);
  if (replacedOwned.size > 0) {
    const stillUsed = new Set<THREE.Material>();
    sofa.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) if (m) stillUsed.add(m);
    });
    for (const oldMat of replacedOwned) {
      if (!stillUsed.has(oldMat)) oldMat.dispose();
    }
  }
  return created;
}

export interface HouseExteriorOptions {
  roofMaterial?: THREE.Material;
  sidingMaterial?: THREE.Material;
  trimColor?: THREE.ColorRepresentation;
  ground?: THREE.Object3D | null;
  grass?: THREE.Object3D | null;
  trees?: THREE.Object3D | null;
  includeGround?: boolean;
  includeGrass?: boolean;
  includeTrees?: boolean;
  includeNeighbour?: boolean;
  neighbourWindowOn?: boolean;
  seed?: number;
}

export interface HouseExteriorHandle {
  group: THREE.Group;
  roof: THREE.Group;
  neighbour: THREE.Group | null;
  neighbourWindowMaterial: THREE.MeshStandardMaterial | null;
  setNeighbourWindow: (on: boolean, intensity?: number) => void;
  dispose: () => void;
}

function createBrickMaterial(seed = 33): THREE.MeshStandardMaterial {
  const canvas = createCanvas(512, 512);
  const pen = canvas.getContext("2d");
  if (pen) {
    const next = createRng(seed);
    pen.fillStyle = "#6d645a";
    pen.fillRect(0, 0, 512, 512);
    for (let row = 0; row < 14; row++) {
      for (let k = -1; k < 5; k++) {
        const g = 0.75 + 0.45 * next();
        pen.fillStyle = `rgb(${Math.round(132 * g)},${Math.round(58 * g)},${Math.round(44 * g)})`;
        pen.fillRect(k * 116 + (row % 2) * 58 + 4, row * 36.6 + 3, 108, 30);
      }
    }
  }
  const t = markOwnedTexture(new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement));
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 1);
  t.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ name: "ChimneyBrick", map: t, roughness: 0.95 });
}

function createSlateRoofFallbackMaterial(seed = 17): THREE.MeshStandardMaterial {
  const canvas = createCanvas(256, 256);
  const pen = canvas.getContext("2d");
  if (pen) {
    const next = createRng(seed);
    pen.fillStyle = "#606a78";
    pen.fillRect(0, 0, 256, 256);
    const rows = 8;
    const cols = 4;
    const rh = 256 / rows;
    const cw = 256 / cols;
    for (let r = 0; r < rows; r++) {
      for (let c = -1; c <= cols; c++) {
        const v = 0.85 + 0.25 * next();
        pen.fillStyle = `rgb(${Math.round(98 * v)},${Math.round(108 * v)},${Math.round(122 * v)})`;
        const x = c * cw + (r % 2 ? cw * 0.5 : 0);
        pen.fillRect(x + 2, r * rh + 2, cw - 4, rh - 4);
      }
    }
  }
  const map = markOwnedTexture(new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement));
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ name: "RoofTiles", map, roughness: 0.88, metalness: 0 });
}

function createLappedSiding(
  width: number,
  height: number,
  material: THREE.Material,
  seed: number,
): THREE.InstancedMesh {
  const next = createRng(seed);
  const rise = 0.145;
  const n = Math.max(1, Math.ceil(height / rise));
  const board = new THREE.InstancedMesh(metreBox(width, rise * 1.18, 0.018), material, n);
  const e = new THREE.Euler();
  const color = new THREE.Color();
  for (let i = 0; i < n; i++) {
    board.setMatrixAt(
      i,
      new THREE.Matrix4()
        .makeRotationFromEuler(e.set(-0.085, 0, (next() - 0.5) * 0.001))
        .setPosition(0, (i + 0.5) * rise, 0.012),
    );
    board.setColorAt(i, color.setScalar(0.9 + 0.16 * next()));
  }
  board.instanceMatrix.needsUpdate = true;
  if (board.instanceColor) board.instanceColor.needsUpdate = true;
  board.castShadow = board.receiveShadow = true;
  return board;
}

export function exteriorLawnHeight(x: number, z: number): number {
  const d = Math.hypot(x + 1, z - 1);
  return signedFbm(x * 0.12 + 3, z * 0.12, 2) * 0.12 * THREE.MathUtils.smoothstep(d, 6, 14) - 0.14;
}

export function createHouseExterior(opts: HouseExteriorOptions = {}): HouseExteriorHandle {
  const WEST = -3.6;
  const SILL = 0.7;
  const HEAD = 2.1;
  const PANES = [-1.2, -0.45, 0.3, 1.05, 1.8, 2.55] as const;
  const EAVE = { x: -4.1, y: 2.42 };
  const RIDGE = { x: 1.2, y: 5.7 };
  const span = { from: -5.5, to: 7.2 };
  const seed = opts.seed ?? 5;

  const group = new THREE.Group();
  group.name = "HouseExterior";

  const skipMaterials: THREE.Material[] = [];
  const skipObjects: THREE.Object3D[] = [];
  const disposableHandles: Array<{ dispose: () => void }> = [];

  const tiles = opts.roofMaterial ?? createSlateRoofFallbackMaterial(seed);
  if (opts.roofMaterial) skipMaterials.push(opts.roofMaterial);
  const planks =
    opts.sidingMaterial ??
    pbrWood({ color: "#7f9cc0", roughness: 0.78, resolution: 256, seed: seed + 1 });
  if (opts.sidingMaterial) skipMaterials.push(opts.sidingMaterial);
  const trimMat = new THREE.MeshStandardMaterial({
    name: "OutsideTrim",
    color: opts.trimColor ?? "#a9bbdc",
    roughness: 0.45,
  });

  if (opts.ground !== undefined && opts.ground !== null) {
    skipObjects.push(opts.ground);
    group.add(opts.ground);
  } else if (opts.includeGround ?? true) {
    const xs = axisSteps(-70, 60, [[-9, -3]], 0.4, 0.09);
    const zs = axisSteps(-60, 60, [[-3, 8]], 0.4, 0.09);
    const lawnGeo = tensorGrid(xs, zs, exteriorLawnHeight);
    lawnGeo.computeVertexNormals();
    const lawnMesh = new THREE.Mesh(
      lawnGeo,
      pbrConcrete({ color: "#6f8850", roughness: 0.92, repeat: [20, 20], resolution: 128 }),
    );
    lawnMesh.name = "ExteriorLawn";
    lawnMesh.receiveShadow = true;
    group.add(lawnMesh);
  }

  const long = span.to - span.from;
  const middle = (span.from + span.to) / 2;
  const slope = Math.hypot(RIDGE.x - EAVE.x, RIDGE.y - EAVE.y);
  const pitch = Math.atan2(RIDGE.y - EAVE.y, RIDGE.x - EAVE.x);

  const roofGroup = new THREE.Group();
  roofGroup.name = "HouseRoof";
  group.add(roofGroup);

  for (const side of [1, -1] as const) {
    const roof = new THREE.Mesh(applyMetreBoxUv(new THREE.BoxGeometry(slope, 0.09, long)), tiles);
    roof.position.set(
      side > 0 ? (EAVE.x + RIDGE.x) / 2 : RIDGE.x + (RIDGE.x - EAVE.x) / 2,
      (EAVE.y + RIDGE.y) / 2 + 0.05,
      middle,
    );
    roof.rotation.z = side * pitch;
    roof.castShadow = roof.receiveShadow = true;
    roofGroup.add(roof);
  }

  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.11, long, 12, 1, true, Math.PI / 2, Math.PI)
      .rotateX(Math.PI / 2)
      .rotateZ(Math.PI / 2),
    tiles,
  );
  cap.position.set(RIDGE.x, RIDGE.y + 0.06, middle);
  cap.castShadow = cap.receiveShadow = true;
  roofGroup.add(cap);

  const addTrimSlab = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, round = 0.004) => {
    const g = round ? applyMetreBoxUv(new RoundedBoxGeometry(w, h, d, 3, round)) : metreBox(w, h, d);
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    roofGroup.add(m);
    return m;
  };

  addTrimSlab(0.03, 0.2, long, EAVE.x + 0.02, EAVE.y - 0.07, middle, trimMat);
  addTrimSlab(0.5, 0.02, long, EAVE.x + 0.28, EAVE.y - 0.15, middle, trimMat);

  const gutterMat = new THREE.MeshStandardMaterial({
    name: "Gutter",
    color: "#d7dce2",
    roughness: 0.42,
    side: THREE.DoubleSide,
  });
  const gutter = new THREE.Mesh(
    new THREE.CylinderGeometry(0.062, 0.062, long, 20, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2),
    gutterMat,
  );
  gutter.position.set(EAVE.x - 0.045, EAVE.y - 0.015, middle);
  gutter.castShadow = gutter.receiveShadow = true;
  roofGroup.add(gutter);

  for (const z of [span.from + 0.2, 4.4]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 2.35, 14), gutterMat);
    pipe.position.set(WEST - 0.14, 1.05, z);
    pipe.castShadow = pipe.receiveShadow = true;
    group.add(pipe);
  }

  const brickMat = createBrickMaterial(33);
  addTrimSlab(0.5, 1.1, 0.75, RIDGE.x - 0.3, RIDGE.y, 0.55, brickMat, 0);
  addTrimSlab(0.6, 0.07, 0.85, RIDGE.x - 0.3, RIDGE.y + 0.57, 0.55, trimMat, 0.01);

  const face = new THREE.Group();
  face.name = "HouseSiding";
  face.position.x = WEST - 0.09;
  const addStrip = (from: number, to: number, low: number, high: number, stripSeed: number) => {
    const boards = createLappedSiding(to - from, high - low, planks, stripSeed);
    boards.rotation.y = -Math.PI / 2;
    boards.position.set(0, low, (from + to) / 2);
    face.add(boards);
  };
  const a = PANES[0] - 0.1;
  const b = PANES[PANES.length - 1]! + 0.1;
  addStrip(span.from + 0.3, a, -0.1, 2.36, 2);
  addStrip(b, span.to - 0.3, -0.1, 2.36, 3);
  addStrip(a, b, -0.1, SILL - 0.08, 4);
  addStrip(a, b, HEAD + 0.1, 2.36, 5);
  group.add(face);

  const next = createRng(71);
  if (opts.grass !== undefined && opts.grass !== null) {
    skipObjects.push(opts.grass);
    group.add(opts.grass);
  } else if (opts.includeGrass ?? true) {
    const grassSpots = [];
    for (let x = -22; x < WEST - 0.25; x += 0.38) {
      for (let z = -8; z < 11; z += 0.38) {
        const sx = x + (next() - 0.5) * 0.28;
        const sz = z + (next() - 0.5) * 0.28;
        grassSpots.push({
          x: sx,
          y: exteriorLawnHeight(sx, sz),
          z: sz,
          turn: next() * Math.PI * 2,
          size: 0.75 + 0.45 * next(),
        });
      }
    }
    const lawnGrass = createTroddenGrass({
      name: "ExteriorLawnGrass",
      spots: grassSpots,
      blades: 32,
      tall: [0.03, 0.1],
      wide: 0.003,
      spread: 0.14,
      bend: 0.65,
      segments: 3,
      seeds: 0,
      seed: 11,
      baseColor: "#22381a",
      tipColor: "#5d7d38",
      strawColor: "#9c9a62",
      throughColor: "#a9c65a",
      dry: 0.05,
    });
    disposableHandles.push(lawnGrass);
    group.add(lawnGrass.mesh);
  }

  if (opts.trees !== undefined && opts.trees !== null) {
    skipObjects.push(opts.trees);
    group.add(opts.trees);
  } else if (opts.includeTrees ?? true) {
    const proto = createAcaciaTree({ crown: "dome", height: 9, reach: 4.3, trunk: 2.3, seed });
    disposableHandles.push(proto);
    const treePlacements: readonly [number, number, number, number, number][] = [
      [8.7, -0.2, -2.8, 1.2, 1.45],
      [11, -0.2, 5.5, 3.1, 0.95],
      [10.5, -0.2, -8, 4.4, 1.05],
      [-5.4, -0.2, 8.2, 2.2, 0.92],
      [-28, -0.4, -4, 0.7, 0.75],
      [-31, -0.4, 10, 2.8, 0.8],
    ];
    for (const [tx, ty, tz, turn, scl] of treePlacements) {
      const cloneTree = proto.group.clone();
      cloneTree.position.set(tx, ty, tz);
      cloneTree.rotation.y = turn;
      cloneTree.scale.setScalar(scl);
      group.add(cloneTree);
    }
  }

  let neighbour: THREE.Group | null = null;
  let neighbourWindowMaterial: THREE.MeshStandardMaterial | null = null;
  const defaultWindowIntensity = 1.6;
  if (opts.includeNeighbour ?? true) {
    neighbour = new THREE.Group();
    neighbour.name = "Neighbour";
    const wallMat = new THREE.MeshStandardMaterial({
      name: "NeighbourWall",
      color: "#5a6270",
      roughness: 0.9,
    });
    neighbourWindowMaterial = new THREE.MeshStandardMaterial({
      name: "NeighbourWindow",
      color: "#000000",
      emissive: "#ffc98a",
      emissiveIntensity: opts.neighbourWindowOn === false ? 0 : defaultWindowIntensity,
    });
    const addN = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(metreBox(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      neighbour!.add(m);
      return m;
    };
    addN(6, 2.8, 8, 0, 1.3, 0, wallMat);
    const winMesh = addN(0.04, 1.0, 1.1, 3.02, 1.75, 1.2, neighbourWindowMaterial);
    winMesh.castShadow = false;
    addN(0.06, 1.0, 0.05, 3.04, 1.75, 1.2, trimMat);
    addN(0.06, 0.05, 1.1, 3.04, 1.8, 1.2, trimMat);
    for (const s of [1, -1] as const) {
      const half = addN(3.7, 0.12, 8.8, s * 1.65, 3.35, 0, tiles);
      half.rotation.z = -s * 0.5;
    }
    neighbour.position.set(-23, -0.1, 3.4);
    group.add(neighbour);
  }

  return {
    group,
    roof: roofGroup,
    neighbour,
    neighbourWindowMaterial,
    setNeighbourWindow: (on: boolean, intensity?: number) => {
      if (neighbourWindowMaterial) {
        neighbourWindowMaterial.emissiveIntensity = on ? (intensity ?? defaultWindowIntensity) : 0;
      }
    },
    dispose: () => {
      for (const h of disposableHandles) h.dispose();
      disposeObject3D(group, {
        skipMaterials: skipMaterials.length ? skipMaterials : undefined,
        skipObjects: skipObjects.length ? skipObjects : undefined,
      });
    },
  };
}
