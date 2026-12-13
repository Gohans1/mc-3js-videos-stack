import * as THREE from "three";
import { createCanvasTexture } from "film-stage/canvas";
import { box } from "film-stage/set-kit";

import {
  pbrCardboard,
  pbrFabric,
  pbrLeather,
  pbrMetal,
  pbrPaintedMetal,
  pbrPaper,
  pbrPlastic,
  pbrRubber,
  pbrWood,
} from "./materials";
import { createRng, shadowed } from "./shared";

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
    pbrWood({ color: opts.frameColor ?? "#523520", roughness: 0.44, resolution: 256 }),
  );
  rim.position.z = depth * 0.5;
  group.add(rim);

  const brassTrim = new THREE.Mesh(
    new THREE.TorusGeometry(r * 0.88, r * 0.02, 8, 40),
    pbrMetal({ color: "#b89352", roughness: 0.24, metalness: 0.9, resolution: 128 }),
  );
  brassTrim.position.z = depth + 0.002;
  group.add(brassTrim);

  const dialTex = createCanvasTexture(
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
  );

  const dial = new THREE.Mesh(
    new THREE.CircleGeometry(r * 0.88, 40),
    new THREE.MeshStandardMaterial({ map: dialTex, roughness: 0.48 }),
  );
  dial.position.z = depth + 0.001;
  group.add(dial);

  const handMat = pbrMetal({ color: "#2c2f34", roughness: 0.3, metalness: 0.85, resolution: 128 });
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
    pbrPaintedMetal({ color: "#a82c2c", roughness: 0.35, resolution: 128 }),
  );
  secondHand.position.y = r * 0.3;
  secondPivot.add(secondHand);

  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.05, r * 0.05, 0.008, 16).rotateX(Math.PI * 0.5),
    pbrMetal({ color: "#b89352", roughness: 0.24, metalness: 0.9, resolution: 128 }),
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
    const sec = ((second % 60) + 60) % 60;
    const min = (((minute + sec / 60) % 60) + 60) % 60;
    const hr = (((hour + min / 60) % 12) + 12) % 12;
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
      new THREE.MeshPhysicalMaterial({
        color: "#d4dce0",
        roughness: 0.05,
        metalness: 0,
        transparent: true,
        opacity: 0.16,
        clearcoat: 1,
        depthWrite: false,
      }),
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

  box(w, t, d, mat, [-w * 0.5, 0, -d * 0.5], group);
  box(w, h, t, mat, [-w * 0.5, 0, d * 0.5 - t], group);
  box(w, h, t, mat, [-w * 0.5, 0, -d * 0.5], group);
  box(t, h, d - t * 2, mat, [-w * 0.5, 0, -d * 0.5 + t], group);
  box(t, h, d - t * 2, mat, [w * 0.5 - t, 0, -d * 0.5 + t], group);
  box(w - t * 2.4, 0.002, d - t * 2.4, innerMat, [-(w - t * 2.4) * 0.5, t, -(d - t * 2.4) * 0.5], group);

  const labelTex = createCanvasTexture(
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
    { pxPerM: 1200 },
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
  box(w - t * 2, t, d * 0.5, mat, [-(w - t * 2) * 0.5, -t * 0.5, -d * 0.5], frontPivot);

  const backPivot = new THREE.Group();
  backPivot.position.set(0, h, -d * 0.5);
  box(w - t * 2, t, d * 0.5, mat, [-(w - t * 2) * 0.5, -t * 0.5, 0], backPivot);

  const leftPivot = new THREE.Group();
  leftPivot.position.set(-w * 0.5, h, 0);
  box(w * 0.5, t, d - t * 2, mat, [0, -t * 0.5, -(d - t * 2) * 0.5], leftPivot);

  const rightPivot = new THREE.Group();
  rightPivot.position.set(w * 0.5, h, 0);
  box(w * 0.5, t, d - t * 2, mat, [-w * 0.5, -t * 0.5, -(d - t * 2) * 0.5], rightPivot);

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
  return { group, setFlaps };
}

export function createStringLights(
  runs: readonly (readonly [THREE.Vector3, THREE.Vector3])[],
  opts: StringLightsOptions = {},
): THREE.Group {
  const step = opts.step ?? 0.55;
  const sag = opts.sag ?? 0.35;
  const group = new THREE.Group();
  group.name = "StringLights";

  const wireMat = pbrRubber({ color: "#282a2e", roughness: 0.78, resolution: 128 });
  const capMat = pbrPlastic({ color: "#2c2f34", roughness: 0.48, resolution: 128 });
  const bulbMat = new THREE.MeshPhysicalMaterial({
    color: opts.bulbColor ?? "#d6cab0",
    emissive: "#ffd9a0",
    emissiveIntensity: Math.min(1.8, opts.emissiveIntensity ?? 1.6),
    roughness: 0.28,
    clearcoat: 0.8,
  });

  const segGeo = new THREE.BoxGeometry(0.01, 0.01, 1);
  const capGeo = new THREE.CylinderGeometry(0.016, 0.018, 0.028, 10);
  const bulbGeo = new THREE.SphereGeometry(0.032, 12, 10);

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

  const flagGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-flagSize * 0.45, 0, 0),
    new THREE.Vector3(flagSize * 0.45, 0, 0),
    new THREE.Vector3(0, -flagSize, 0),
  ]);
  flagGeo.computeVertexNormals();
  const uvs = new Float32Array([0, 1, 1, 1, 0.5, 0]);
  flagGeo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));

  const mats = colors.map((c) =>
    pbrFabric({
      color: c,
      roughness: 0.86,
      sheen: 0.9,
      side: THREE.DoubleSide,
      resolution: 128,
    }),
  );
  const cordMat = new THREE.LineBasicMaterial({ color: "#3a2e28" });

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
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(cordPts), cordMat));

    const flags = Math.max(1, Math.floor(span / step));
    const yaw = Math.atan2(b.x - a.x, b.z - a.z) + Math.PI * 0.5;
    for (let k = 1; k <= flags; k++) {
      const f = new THREE.Mesh(flagGeo, mats[(i + k) % mats.length]!);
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

  const bagMats = palette.map((color) => {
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
    const netTex = createCanvasTexture(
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
      { pxPerM: 256, repeat: [7, 3] },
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

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: "#d4dce0",
    transparent: true,
    opacity: 0.36,
    roughness: 0.05,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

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
