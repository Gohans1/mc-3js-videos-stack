import * as THREE from "three";

import { addMaterialHook, shadowLike } from "./material-hooks";
import { mulberry32 } from "./random";

export * from "./gunfire";

export type ParticlePresetName =
  | "rain"
  | "snow"
  | "dust-motes"
  | "embers"
  | "bubbles"
  | "marine-snow"
  | "smoke-steam"
  | "sand-ash"
  | "leaves";

export type ParticleSpriteKind = "soft" | "puff" | "ring" | "streak" | "chunk" | "leaf";

export interface ParticlePreset {
  readonly color: string;
  readonly emissiveGain: number;
  readonly opacity: number;
  readonly count: number;
  readonly bounds: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  readonly sway: number;
  readonly swayFreq: number;
  readonly spin: number;
  readonly additive: boolean;
  readonly kind: ParticleSpriteKind;
}

export const PARTICLE_PRESETS: Readonly<Record<ParticlePresetName, ParticlePreset>> = {
  rain: {
    color: "#c8dff0",
    emissiveGain: 1.0,
    opacity: 0.45,
    count: 420,
    bounds: [22, 16, 22],
    velocity: [0.35, -14.0, 0.15],
    scale: [0.018, 0.58, 0.018],
    sway: 0.04,
    swayFreq: 1.2,
    spin: 0,
    additive: false,
    kind: "streak",
  },
  snow: {
    color: "#f4f8ff",
    emissiveGain: 1.0,
    opacity: 0.85,
    count: 320,
    bounds: [24, 16, 24],
    velocity: [0.35, -1.4, 0.2],
    scale: [0.065, 0.065, 0.065],
    sway: 0.65,
    swayFreq: 1.1,
    spin: 0.8,
    additive: false,
    kind: "soft",
  },
  "dust-motes": {
    color: "#ffe9c2",
    emissiveGain: 1.4,
    opacity: 0.55,
    count: 180,
    bounds: [14, 8, 14],
    velocity: [0.06, 0.04, -0.05],
    scale: [0.035, 0.035, 0.035],
    sway: 0.45,
    swayFreq: 0.55,
    spin: 0.3,
    additive: true,
    kind: "soft",
  },
  embers: {
    color: "#ff6b1a",
    emissiveGain: 3.0,
    opacity: 0.9,
    count: 160,
    bounds: [16, 12, 16],
    velocity: [0.25, 1.8, 0.15],
    scale: [0.045, 0.075, 0.045],
    sway: 0.7,
    swayFreq: 1.9,
    spin: 1.5,
    additive: true,
    kind: "soft",
  },
  bubbles: {
    color: "#bfefff",
    emissiveGain: 1.1,
    opacity: 0.52,
    count: 180,
    bounds: [16, 14, 16],
    velocity: [0.05, 1.35, 0.05],
    scale: [0.06, 0.06, 0.06],
    sway: 0.35,
    swayFreq: 1.6,
    spin: 0.4,
    additive: false,
    kind: "ring",
  },
  "marine-snow": {
    color: "#9ec9d4",
    emissiveGain: 1.0,
    opacity: 0.45,
    count: 260,
    bounds: [18, 14, 18],
    velocity: [0.03, -0.28, -0.02],
    scale: [0.032, 0.032, 0.032],
    sway: 0.25,
    swayFreq: 0.45,
    spin: 0.25,
    additive: false,
    kind: "soft",
  },
  "smoke-steam": {
    color: "#dfe4ea",
    emissiveGain: 1.0,
    opacity: 0.28,
    count: 72,
    bounds: [14, 10, 14],
    velocity: [0.18, 0.95, 0.1],
    scale: [0.65, 0.65, 0.65],
    sway: 0.4,
    swayFreq: 0.6,
    spin: 0.35,
    additive: false,
    kind: "puff",
  },
  "sand-ash": {
    color: "#c8b394",
    emissiveGain: 1.0,
    opacity: 0.6,
    count: 340,
    bounds: [22, 12, 22],
    velocity: [4.8, -0.65, 1.2],
    scale: [0.042, 0.03, 0.042],
    sway: 0.35,
    swayFreq: 1.7,
    spin: 2.0,
    additive: false,
    kind: "soft",
  },
  leaves: {
    color: "#a41a14",
    emissiveGain: 1.0,
    opacity: 1.0,
    count: 180,
    bounds: [24, 16, 24],
    velocity: [0.45, -0.85, 0.25],
    scale: [0.28, 0.28, 0.28],
    sway: 0.65,
    swayFreq: 1.4,
    spin: 1.8,
    additive: false,
    kind: "leaf",
  },
};

export interface ParticleFieldOptions {
  preset?: ParticlePresetName;
  count?: number;
  bounds?: readonly [number, number, number];
  origin?: readonly [number, number, number];
  velocity?: readonly [number, number, number];
  scale?: number | readonly [number, number, number];
  color?: THREE.ColorRepresentation;
  emissiveGain?: number;
  opacity?: number;
  sway?: number;
  nearHideRadius?: number;
  seed?: number;
  textureSize?: number;
  additive?: boolean;
}

export interface ParticleFieldHandle {
  mesh: THREE.InstancedMesh;
  material: THREE.MeshBasicMaterial;
  update: (t: number, camera?: THREE.Camera) => void;
  follow: (camera: THREE.Camera) => void;
  setIntensity: (v: number) => void;
  dispose: () => void;
}

const TAU = Math.PI * 2;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

const positiveOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

const wrapCentered = (v: number, span: number): number => {
  const w = (((v % span) + span * 1.5) % span) - span * 0.5;
  return w === 0 ? 0 : w;
};

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

function hash01(seed: number, a: number, b: number): number {
  let h = (seed ^ Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca77)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

interface SpriteTextureLease {
  texture: THREE.DataTexture;
  release: () => void;
}

const spriteTextureCache = new Map<string, { tex: THREE.DataTexture; refs: number }>();

function buildParticleSpriteTexture(
  kind: ParticleSpriteKind,
  size: number,
  seed: number,
): SpriteTextureLease {
  const key = kind === "puff" ? `${kind}:${size}:${seed}` : `${kind}:${size}`;
  let cached = spriteTextureCache.get(key);
  if (cached) {
    cached.refs++;
  } else {
    const data = new Uint8Array(size * size * 4);
    const octaves: { n: number; v: Float32Array }[] = [];
    if (kind === "puff") {
      const rand = mulberry32(seed + 101);
      for (let o = 0; o < 3; o++) {
        const n = 4 << o;
        const v = new Float32Array((n + 1) * (n + 1));
        for (let i = 0; i < v.length; i++) v[i] = rand();
        octaves.push({ n, v });
      }
    }

    const smoothLerp = (a: number, b: number, t: number): number =>
      a + (b - a) * (t * t * (3 - 2 * t));

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = ((x + 0.5) / size - 0.5) * 2;
        const v = ((y + 0.5) / size - 0.5) * 2;
        const r = Math.hypot(u, v);
        let alpha = 0;

        if (kind === "soft") {
          alpha = r >= 1 ? 0 : Math.pow(1 - r * r, 2.2);
        } else if (kind === "streak") {
          const ax = Math.max(0, 1 - Math.abs(u) * 1.45);
          const ay = Math.max(0, 1 - Math.abs(v));
          alpha = Math.pow(ax, 1.8) * Math.pow(ay, 1.3);
        } else if (kind === "chunk") {
          const ax = 1 - smoothstep(0.82, 0.96, Math.abs(u));
          const ay = 1 - smoothstep(0.82, 0.96, Math.abs(v));
          alpha = ax * ay;
        } else if (kind === "ring") {
          if (r < 1) {
            const rim = Math.exp(-Math.pow((r - 0.72) / 0.14, 2));
            const body = (1 - r * r) * 0.22;
            const glint = Math.exp(-Math.pow(Math.hypot(u + 0.28, v - 0.28) / 0.16, 2)) * 0.85;
            alpha = clamp(rim + body + glint, 0, 1) * (1 - r * r * 0.35);
          }
        } else if (kind === "leaf") {
          const py = -v * 0.92 + 0.15;
          const px = u;
          const lr = Math.hypot(px, py);
          const angle = Math.atan2(px, py);
          if (Math.abs(angle) < 1.12 && py > -0.1) {
            const lobePhase = ((angle / 1.12) * 2.0 + 2.0) * Math.PI;
            const lobeEnv = 0.56 + 0.34 * Math.pow(Math.abs(Math.cos(lobePhase)), 0.7);
            const serration = 1.0 + 0.06 * Math.sin(angle * 22.0);
            const maxR = lobeEnv * serration * (1.0 - 0.18 * Math.abs(angle));
            if (lr < maxR) {
              alpha = 1 - smoothstep(maxR - 0.08, maxR, lr);
            }
          } else if (py <= 0.02 && py > -0.45 && Math.abs(px) < 0.045) {
            alpha = 1.0;
          }
        } else {
          if (r < 1) {
            let f = 0;
            let amp = 0.5;
            for (let o = 0; o < octaves.length; o++) {
              const { n, v: grid } = octaves[o];
              const fx = (x / size) * n;
              const fy = (y / size) * n;
              const ix = Math.floor(fx);
              const iy = Math.floor(fy);
              const row0 = iy * (n + 1);
              const row1 = (iy + 1) * (n + 1);
              const top = smoothLerp(grid[row0 + ix], grid[row0 + ix + 1], fx - ix);
              const bot = smoothLerp(grid[row1 + ix], grid[row1 + ix + 1], fx - ix);
              f += amp * smoothLerp(top, bot, fy - iy);
              amp *= 0.5;
            }
            alpha = clamp((f - 0.25) * 1.8, 0, 1) * Math.pow(1 - r * r, 1.6);
          }
        }

        const idx = (y * size + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = Math.round(clamp(alpha, 0, 1) * 255);
      }
    }

    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.userData = { ...tex.userData, shared: true };
    tex.needsUpdate = true;
    cached = { tex, refs: 1 };
    spriteTextureCache.set(key, cached);
  }
  const entry = cached;
  let released = false;
  return {
    texture: entry.tex,
    release: () => {
      if (released) return;
      released = true;
      entry.refs = Math.max(0, entry.refs - 1);
      if (entry.refs === 0) {
        if (spriteTextureCache.get(key) === entry) spriteTextureCache.delete(key);
        entry.tex.dispose();
      }
    },
  };
}

export function createParticleField(opts: ParticleFieldOptions = {}): ParticleFieldHandle {
  const presetName = opts.preset ?? "dust-motes";
  if (!Object.hasOwn(PARTICLE_PRESETS, presetName)) {
    throw new Error(
      `Unknown particle preset ${JSON.stringify(presetName)}; expected ${Object.keys(PARTICLE_PRESETS).join(" | ")}`,
    );
  }
  const preset = PARTICLE_PRESETS[presetName];

  const maxCount = Math.max(1, Math.round(positiveOr(opts.count, preset.count)));
  const bx = positiveOr(opts.bounds?.[0], preset.bounds[0]);
  const by = positiveOr(opts.bounds?.[1], preset.bounds[1]);
  const bz = positiveOr(opts.bounds?.[2], preset.bounds[2]);
  const vx = finiteOr(opts.velocity?.[0], preset.velocity[0]);
  const vy = finiteOr(opts.velocity?.[1], preset.velocity[1]);
  const vz = finiteOr(opts.velocity?.[2], preset.velocity[2]);
  const sway = Math.max(0, finiteOr(opts.sway, preset.sway));
  const nearHideRadius = Math.max(0, finiteOr(opts.nearHideRadius, 0.35));
  const nearHideSq = nearHideRadius * nearHideRadius;
  const seed = Math.round(finiteOr(opts.seed, 11));
  const textureSize = Math.max(16, Math.round(positiveOr(opts.textureSize, 64)));
  const baseOpacity = clamp(finiteOr(opts.opacity, preset.opacity), 0, 1);
  const emissiveGain = Math.max(0, finiteOr(opts.emissiveGain, preset.emissiveGain));
  const additive = opts.additive ?? preset.additive;

  const [sx, sy, sz] =
    typeof opts.scale === "number"
      ? [
          positiveOr(opts.scale, preset.scale[0]),
          positiveOr(opts.scale, preset.scale[1]),
          positiveOr(opts.scale, preset.scale[2]),
        ]
      : opts.scale
        ? [
            positiveOr(opts.scale[0], preset.scale[0]),
            positiveOr(opts.scale[1], preset.scale[1]),
            positiveOr(opts.scale[2], preset.scale[2]),
          ]
        : preset.scale;

  const isLeaves = presetName === "leaves";
  const color = new THREE.Color(opts.color ?? preset.color).multiplyScalar(emissiveGain);
  const spriteLease = buildParticleSpriteTexture(preset.kind, textureSize, seed);
  let material: THREE.MeshBasicMaterial | null = null;
  let geometry: THREE.PlaneGeometry | null = null;
  let mesh: THREE.InstancedMesh;
  try {
    material = new THREE.MeshBasicMaterial({
      color,
      map: spriteLease.texture,
      transparent: !isLeaves,
      alphaTest: isLeaves ? 0.42 : 0,
      opacity: baseOpacity,
      depthWrite: isLeaves,
      side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    geometry = new THREE.PlaneGeometry(1, 1);
    mesh = new THREE.InstancedMesh(geometry, material, maxCount);
  } catch (err) {
    geometry?.dispose();
    material?.dispose();
    spriteLease.release();
    throw err;
  }
  mesh.name = `particles-${presetName}`;
  mesh.frustumCulled = false;

  const rand = mulberry32(seed);
  const baseX = new Float32Array(maxCount);
  const baseY = new Float32Array(maxCount);
  const baseZ = new Float32Array(maxCount);
  const speedMul = new Float32Array(maxCount);
  const sizeMul = new Float32Array(maxCount);
  const phase = new Float32Array(maxCount);
  const roll = new Float32Array(maxCount);
  const spinRate = new Float32Array(maxCount);

  for (let i = 0; i < maxCount; i++) {
    baseX[i] = (rand() - 0.5) * bx;
    baseY[i] = (rand() - 0.5) * by;
    baseZ[i] = (rand() - 0.5) * bz;
    speedMul[i] = 0.75 + rand() * 0.55;
    sizeMul[i] = 0.65 + rand() * 0.75;
    phase[i] = rand() * TAU;
    roll[i] = rand() * TAU;
    spinRate[i] = (0.7 + rand() * 1.4) * (rand() < 0.5 ? -1 : 1);
  }

  const center = new THREE.Vector3(
    finiteOr(opts.origin?.[0], 0),
    finiteOr(opts.origin?.[1], 0),
    finiteOr(opts.origin?.[2], 0),
  );
  const camPos = new THREE.Vector3();
  const camQuat = new THREE.Quaternion();
  const useOrigin = opts.origin !== undefined;
  let hasCamera = false;
  let lastTime = 0;

  const dummyMatrix = new THREE.Matrix4();
  const dummyPos = new THREE.Vector3();
  const dummyQuat = new THREE.Quaternion();
  const dummyEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const spinQuat = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const dummyScale = new THREE.Vector3();

  const captureCamera = (camera: THREE.Camera): void => {
    camera.updateWorldMatrix(true, false);
    camera.getWorldPosition(camPos);
    camera.getWorldQuaternion(camQuat);
    hasCamera = true;
    if (!useOrigin) {
      center.copy(camPos);
    }
  };

  const applyFrame = (t: number): void => {
    const time = Number.isFinite(t) ? t : 0;
    lastTime = time;
    const cx = center.x;
    const cy = center.y;
    const cz = center.z;
    const isStreak = preset.kind === "streak";

    for (let i = 0; i < maxCount; i++) {
      const sm = speedMul[i];
      const ph = phase[i];
      const omega = Math.max(0.25, Math.abs(preset.spin * spinRate[i])) * Math.sign(spinRate[i] || 1);
      const spinAngle = ph + omega * time;
      const slipOffset = isLeaves ? -(sway / omega) * Math.cos(spinAngle) : 0;
      const rawX =
        baseX[i] +
        vx * sm * time +
        (isLeaves ? slipOffset : Math.sin(time * preset.swayFreq + ph) * sway);
      const rawY = baseY[i] + vy * sm * time;
      const rawZ =
        baseZ[i] +
        vz * sm * time +
        (isLeaves ? Math.sin(spinAngle * 0.7 + roll[i]) * sway * 0.45 : Math.cos(time * preset.swayFreq * 0.87 + ph * 1.3) * sway);

      const wx = cx + wrapCentered(rawX - cx, bx);
      const wy = cy + wrapCentered(rawY - cy, by);
      const wz = cz + wrapCentered(rawZ - cz, bz);

      dummyPos.set(wx, wy, wz);

      if (hasCamera && nearHideSq > 0) {
        const dx = wx - camPos.x;
        const dy = wy - camPos.y;
        const dz = wz - camPos.z;
        if (dx * dx + dy * dy + dz * dz < nearHideSq) {
          dummyScale.set(0, 0, 0);
          dummyQuat.identity();
          dummyMatrix.compose(dummyPos, dummyQuat, dummyScale);
          mesh.setMatrixAt(i, dummyMatrix);
          continue;
        }
      }

      if (isStreak) {
        const yaw = hasCamera ? Math.atan2(camPos.x - wx, camPos.z - wz) : 0;
        dummyQuat.setFromAxisAngle(yAxis, yaw);
      } else if (isLeaves) {
        dummyEuler.set(roll[i] + 0.55 * sm * time, spinAngle, Math.sin(spinAngle) * 0.55, "YXZ");
        dummyQuat.setFromEuler(dummyEuler);
      } else {
        if (hasCamera) dummyQuat.copy(camQuat);
        else dummyQuat.identity();
        if (preset.spin !== 0) {
          spinQuat.setFromAxisAngle(zAxis, roll[i] + preset.spin * sm * time);
          dummyQuat.multiply(spinQuat);
        }
      }

      const sc = sizeMul[i];
      dummyScale.set(sx * sc, sy * sc, sz * sc);
      dummyMatrix.compose(dummyPos, dummyQuat, dummyScale);
      mesh.setMatrixAt(i, dummyMatrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  };

  applyFrame(0);

  const update = (t: number, camera?: THREE.Camera): void => {
    if (camera) captureCamera(camera);
    applyFrame(t);
  };

  const follow = (camera: THREE.Camera): void => {
    captureCamera(camera);
    applyFrame(lastTime);
  };

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    const clamped = Math.max(0, v);
    const active = Math.round(maxCount * clamp(clamped, 0, 1));
    mesh.count = active;
    mesh.visible = active > 0;
    material.opacity = clamp(baseOpacity * clamped, 0, 1);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
    material.dispose();
    spriteLease.release();
  };

  return { mesh, material, update, follow, setIntensity, dispose };
}

export type EmitterPresetName =
  "sparks" | "dust-puff" | "splash" | "stream" | "steam-jet" | "debris" | "confetti";

export type EmitterMode = "burst" | "stream";

export interface EmitterPreset {
  readonly mode: EmitterMode;
  readonly color: string;
  readonly emissiveGain: number;
  readonly opacity: number;
  readonly count: number;
  readonly direction: readonly [number, number, number];
  readonly spread: number;
  readonly speed: readonly [number, number];
  readonly gravity: number;
  readonly drag: number;
  readonly lifetime: number;
  readonly size: readonly [number, number, number];
  readonly grow: number;
  readonly spin: number;
  readonly velocityAligned: boolean;
  readonly streakScale: number;
  readonly additive: boolean;
  readonly multiColor: boolean;
  readonly kind: ParticleSpriteKind;
}

export const EMITTER_PRESETS: Readonly<Record<EmitterPresetName, EmitterPreset>> = {
  sparks: {
    mode: "burst",
    color: "#ff9b2e",
    emissiveGain: 3.5,
    opacity: 0.95,
    count: 72,
    direction: [0, 1, 0],
    spread: 1.1,
    speed: [3.5, 8.5],
    gravity: -9.8,
    drag: 1.2,
    lifetime: 0.65,
    size: [0.025, 0.14, 0.025],
    grow: -0.7,
    spin: 0,
    velocityAligned: true,
    streakScale: 0.25,
    additive: true,
    multiColor: false,
    kind: "streak",
  },
  "dust-puff": {
    mode: "burst",
    color: "#c8bca8",
    emissiveGain: 1.0,
    opacity: 0.45,
    count: 40,
    direction: [0, 0.4, 0],
    spread: 1.45,
    speed: [0.8, 2.6],
    gravity: -0.35,
    drag: 2.8,
    lifetime: 1.4,
    size: [0.38, 0.38, 0.38],
    grow: 1.6,
    spin: 0.6,
    velocityAligned: false,
    streakScale: 0,
    additive: false,
    multiColor: false,
    kind: "puff",
  },
  splash: {
    mode: "burst",
    color: "#cceeff",
    emissiveGain: 1.1,
    opacity: 0.72,
    count: 64,
    direction: [0, 1, 0],
    spread: 0.85,
    speed: [2.5, 6.0],
    gravity: -12.0,
    drag: 0.4,
    lifetime: 0.85,
    size: [0.035, 0.12, 0.035],
    grow: -0.5,
    spin: 0,
    velocityAligned: true,
    streakScale: 0.2,
    additive: false,
    multiColor: false,
    kind: "streak",
  },
  stream: {
    mode: "stream",
    color: "#bfe6ff",
    emissiveGain: 1.05,
    opacity: 0.68,
    count: 96,
    direction: [0, 0.25, 1],
    spread: 0.12,
    speed: [4.5, 6.2],
    gravity: -9.8,
    drag: 0.2,
    lifetime: 1.1,
    size: [0.04, 0.16, 0.04],
    grow: -0.25,
    spin: 0,
    velocityAligned: true,
    streakScale: 0.22,
    additive: false,
    multiColor: false,
    kind: "streak",
  },
  "steam-jet": {
    mode: "stream",
    color: "#e8eef2",
    emissiveGain: 1.0,
    opacity: 0.36,
    count: 48,
    direction: [0, 1, 0],
    spread: 0.28,
    speed: [1.8, 3.4],
    gravity: 0.4,
    drag: 1.4,
    lifetime: 1.6,
    size: [0.28, 0.28, 0.28],
    grow: 2.0,
    spin: 0.7,
    velocityAligned: false,
    streakScale: 0,
    additive: false,
    multiColor: false,
    kind: "puff",
  },
  debris: {
    mode: "burst",
    color: "#6b655e",
    emissiveGain: 1.0,
    opacity: 0.95,
    count: 48,
    direction: [0, 1, 0],
    spread: 1.15,
    speed: [2.5, 7.5],
    gravity: -11.5,
    drag: 0.35,
    lifetime: 1.3,
    size: [0.09, 0.09, 0.09],
    grow: -0.45,
    spin: 5.5,
    velocityAligned: false,
    streakScale: 0,
    additive: false,
    multiColor: false,
    kind: "chunk",
  },
  confetti: {
    mode: "burst",
    color: "#ffffff",
    emissiveGain: 1.1,
    opacity: 0.95,
    count: 90,
    direction: [0, 1, 0],
    spread: 0.9,
    speed: [3.0, 6.5],
    gravity: -2.2,
    drag: 2.4,
    lifetime: 2.8,
    size: [0.075, 0.11, 0.075],
    grow: -0.2,
    spin: 6.5,
    velocityAligned: false,
    streakScale: 0,
    additive: false,
    multiColor: true,
    kind: "chunk",
  },
};

export type Vec3Input = readonly [number, number, number] | THREE.Vector3;

export interface ParticleEmitterOptions {
  preset?: EmitterPresetName;
  mode?: EmitterMode;
  triggerAt?: number | readonly number[];
  origin?: readonly [number, number, number];
  direction?: readonly [number, number, number];
  spread?: number;
  speed?: number | readonly [number, number];
  gravity?: number;
  drag?: number;
  lifetime?: number;
  size?: number | readonly [number, number, number];
  count?: number;
  color?: THREE.ColorRepresentation;
  emissiveGain?: number;
  opacity?: number;
  seed?: number;
  textureSize?: number;
  prewarm?: boolean;
}

export interface ParticleEmitterHandle {
  mesh: THREE.InstancedMesh;
  material: THREE.MeshBasicMaterial;
  update: (t: number, camera?: THREE.Camera) => void;
  setOrigin: (at: Vec3Input) => void;
  setIntensity: (v: number) => void;
  dispose: () => void;
}

const CONFETTI_PALETTE: readonly number[] = [
  0xff4757, 0xffa502, 0x2ed573, 0x1e90ff, 0xe84393, 0xfeca57, 0x00d2d3,
];

function buildCrossedQuadGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0, 0, -0.5, -0.5, 0, -0.5, 0.5, 0, 0.5,
    0.5, 0, 0.5, -0.5,
  ]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function computeConeBasis(dir: THREE.Vector3): {
  forward: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
} {
  const forward = dir.lengthSq() > 1e-8 ? dir.clone().normalize() : new THREE.Vector3(0, 1, 0);
  const ref = Math.abs(forward.y) < 0.98 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const right = new THREE.Vector3().crossVectors(ref, forward).normalize();
  const up = new THREE.Vector3().crossVectors(forward, right).normalize();
  return { forward, right, up };
}

export function createParticleEmitter(opts: ParticleEmitterOptions = {}): ParticleEmitterHandle {
  const presetName = opts.preset ?? "sparks";
  if (!Object.hasOwn(EMITTER_PRESETS, presetName)) {
    throw new Error(
      `Unknown emitter preset ${JSON.stringify(presetName)}; expected ${Object.keys(EMITTER_PRESETS).join(" | ")}`,
    );
  }
  const preset = EMITTER_PRESETS[presetName];

  const mode = opts.mode ?? preset.mode;
  const maxCount = Math.max(1, Math.round(positiveOr(opts.count, preset.count)));
  const lifetime = positiveOr(opts.lifetime, preset.lifetime);
  const spread = Math.max(0, finiteOr(opts.spread, preset.spread));
  const gravity = finiteOr(opts.gravity, preset.gravity);
  const drag = Math.max(0, finiteOr(opts.drag, preset.drag));
  const seed = Math.round(finiteOr(opts.seed, 23));
  const textureSize = Math.max(16, Math.round(positiveOr(opts.textureSize, 64)));
  const baseOpacity = clamp(finiteOr(opts.opacity, preset.opacity), 0, 1);
  const emissiveGain = Math.max(0, finiteOr(opts.emissiveGain, preset.emissiveGain));
  const prewarm = opts.prewarm ?? (mode === "stream" && opts.triggerAt === undefined);

  const [speedMin, speedMax] =
    typeof opts.speed === "number"
      ? [positiveOr(opts.speed, preset.speed[0]), positiveOr(opts.speed, preset.speed[1])]
      : opts.speed
        ? [positiveOr(opts.speed[0], preset.speed[0]), positiveOr(opts.speed[1], preset.speed[1])]
        : preset.speed;
  const speedHi = Math.max(speedMin, speedMax);

  const [sx, sy, sz] =
    typeof opts.size === "number"
      ? [
          positiveOr(opts.size, preset.size[0]),
          positiveOr(opts.size, preset.size[1]),
          positiveOr(opts.size, preset.size[2]),
        ]
      : opts.size
        ? [
            positiveOr(opts.size[0], preset.size[0]),
            positiveOr(opts.size[1], preset.size[1]),
            positiveOr(opts.size[2], preset.size[2]),
          ]
        : preset.size;

  const rawTriggers =
    opts.triggerAt === undefined
      ? [0]
      : typeof opts.triggerAt === "number"
        ? [finiteOr(opts.triggerAt, 0)]
        : opts.triggerAt.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  const triggers = rawTriggers.length > 0 ? rawTriggers : [0];

  const dirVec = new THREE.Vector3(
    finiteOr(opts.direction?.[0], preset.direction[0]),
    finiteOr(opts.direction?.[1], preset.direction[1]),
    finiteOr(opts.direction?.[2], preset.direction[2]),
  );
  const { forward, right, up } = computeConeBasis(dirVec);

  const origin = new THREE.Vector3(
    finiteOr(opts.origin?.[0], 0),
    finiteOr(opts.origin?.[1], 0),
    finiteOr(opts.origin?.[2], 0),
  );

  const baseColor = new THREE.Color(opts.color ?? preset.color);
  const materialColor =
    preset.multiColor && opts.color === undefined
      ? new THREE.Color(0xffffff).multiplyScalar(emissiveGain)
      : baseColor.clone().multiplyScalar(emissiveGain);
  const spriteLease = buildParticleSpriteTexture(preset.kind, textureSize, seed);
  let material: THREE.MeshBasicMaterial | null = null;
  let geometry: THREE.BufferGeometry | null = null;
  let mesh: THREE.InstancedMesh;
  try {
    material = new THREE.MeshBasicMaterial({
      color: materialColor,
      map: spriteLease.texture,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: preset.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    geometry = preset.velocityAligned
      ? buildCrossedQuadGeometry()
      : new THREE.PlaneGeometry(1, 1);
    mesh = new THREE.InstancedMesh(geometry, material, maxCount);
  } catch (err) {
    geometry?.dispose();
    material?.dispose();
    spriteLease.release();
    throw err;
  }
  mesh.name = `emitter-${presetName}`;
  mesh.frustumCulled = false;

  const hasPerInstanceColor = preset.multiColor || preset.additive;
  if (hasPerInstanceColor) {
    mesh.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(maxCount * 3).fill(1),
      3,
    );
  }

  const rand = mulberry32(seed);
  const dirTheta = new Float32Array(maxCount);
  const dirPhi = new Float32Array(maxCount);
  const spdFrac = new Float32Array(maxCount);
  const lifeFrac = new Float32Array(maxCount);
  const spawnFrac = new Float32Array(maxCount);
  const sizeMul = new Float32Array(maxCount);
  const rotAxisX = new Float32Array(maxCount);
  const rotAxisY = new Float32Array(maxCount);
  const rotAxisZ = new Float32Array(maxCount);
  const rotStart = new Float32Array(maxCount);
  const paletteIdx = new Uint8Array(maxCount);

  for (let i = 0; i < maxCount; i++) {
    dirTheta[i] = rand() * TAU;
    dirPhi[i] = Math.sqrt(rand()) * spread;
    spdFrac[i] = rand();
    lifeFrac[i] = 0.65 + rand() * 0.35;
    spawnFrac[i] =
      mode === "stream" ? (i * 0.6180339887498949 + rand() * (0.5 / maxCount)) % 1 : rand() * 0.08;
    sizeMul[i] = 0.65 + rand() * 0.7;
    const ax = rand() * 2 - 1;
    const ay = rand() * 2 - 1;
    const az = rand() * 2 - 1;
    const inv = 1 / Math.max(1e-5, Math.hypot(ax, ay, az));
    rotAxisX[i] = ax * inv;
    rotAxisY[i] = ay * inv;
    rotAxisZ[i] = az * inv;
    rotStart[i] = rand() * TAU;
    paletteIdx[i] = Math.floor(rand() * CONFETTI_PALETTE.length);
  }

  const dummyMatrix = new THREE.Matrix4();
  const dummyPos = new THREE.Vector3();
  const dummyQuat = new THREE.Quaternion();
  const camQuat = new THREE.Quaternion();
  const spinQuat = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();
  const velDir = new THREE.Vector3();
  const spinAxis = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3(0, 0, 1);
  const tmpColor = new THREE.Color();

  const setZeroInstance = (i: number): void => {
    dummyScale.set(0, 0, 0);
    dummyQuat.identity();
    dummyMatrix.compose(origin, dummyQuat, dummyScale);
    mesh.setMatrixAt(i, dummyMatrix);
  };

  const evalFrame = (t: number, camera?: THREE.Camera): void => {
    const time = Number.isFinite(t) ? t : 0;
    const billboardPuff = Boolean(camera && !preset.velocityAligned && preset.kind === "puff");
    if (billboardPuff && camera) {
      camera.updateWorldMatrix(true, false);
      camera.getWorldQuaternion(camQuat);
    }

    let burstTrigger = Number.NaN;
    if (mode === "burst") {
      for (let k = triggers.length - 1; k >= 0; k--) {
        if (time >= triggers[k]) {
          burstTrigger = triggers[k];
          break;
        }
      }
    }

    const streamStart = triggers[0];

    for (let i = 0; i < maxCount; i++) {
      let age = -1;
      let cycle = 0;
      let pLife = lifetime;

      if (mode === "burst") {
        if (!Number.isFinite(burstTrigger)) {
          setZeroInstance(i);
          continue;
        }
        const delay = spawnFrac[i] * lifetime;
        pLife = Math.max(1e-4, Math.min(lifetime - delay, lifetime * lifeFrac[i]));
        age = time - burstTrigger - delay;
        if (age < 0 || age >= pLife) {
          setZeroInstance(i);
          continue;
        }
      } else {
        if (time < streamStart) {
          setZeroInstance(i);
          continue;
        }
        const phaseOffset = spawnFrac[i] * lifetime;
        const rel = prewarm ? time - streamStart + phaseOffset : time - streamStart - phaseOffset;
        if (rel < 0) {
          setZeroInstance(i);
          continue;
        }
        cycle = Math.floor(rel / lifetime);
        age = rel - cycle * lifetime;
        pLife = Math.max(1e-4, lifetime * lifeFrac[i]);
        if (age >= pLife) {
          setZeroInstance(i);
          continue;
        }
      }

      const theta = cycle === 0 ? dirTheta[i] : hash01(seed, i, cycle * 3) * TAU;
      const phi = cycle === 0 ? dirPhi[i] : Math.sqrt(hash01(seed, i, cycle * 3 + 1)) * spread;
      const spd =
        speedMin +
        (cycle === 0 ? spdFrac[i] : hash01(seed, i, cycle * 3 + 2)) * (speedHi - speedMin);

      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const v0x = (forward.x * cosPhi + (right.x * cosT + up.x * sinT) * sinPhi) * spd;
      const v0y = (forward.y * cosPhi + (right.y * cosT + up.y * sinT) * sinPhi) * spd;
      const v0z = (forward.z * cosPhi + (right.z * cosT + up.z * sinT) * sinPhi) * spd;

      let px: number;
      let py: number;
      let pz: number;
      let vxNow: number;
      let vyNow: number;
      let vzNow: number;

      if (drag > 1e-4) {
        const expTerm = Math.exp(-drag * age);
        const a = (1 - expTerm) / drag;
        const b = (age - a) / drag;
        px = origin.x + v0x * a;
        py = origin.y + v0y * a + gravity * b;
        pz = origin.z + v0z * a;
        vxNow = v0x * expTerm;
        vyNow = v0y * expTerm + gravity * a;
        vzNow = v0z * expTerm;
      } else {
        px = origin.x + v0x * age;
        py = origin.y + v0y * age + 0.5 * gravity * age * age;
        pz = origin.z + v0z * age;
        vxNow = v0x;
        vyNow = v0y + gravity * age;
        vzNow = v0z;
      }

      const u = clamp(age / pLife, 0, 1);
      const fadeIn = smoothstep(0, 0.08, u);
      const fadeOut = 1 - smoothstep(0.65, 1, u);
      const env = fadeIn * fadeOut;

      const growth = Math.max(0.05, 1 + preset.grow * u);
      const sc = sizeMul[i] * growth * (preset.grow < 0 ? fadeIn * (1 - u * 0.85) : env);

      dummyPos.set(px, py, pz);

      if (preset.velocityAligned) {
        const speedNow = Math.hypot(vxNow, vyNow, vzNow);
        if (speedNow > 1e-4) {
          velDir.set(vxNow / speedNow, vyNow / speedNow, vzNow / speedNow);
          dummyQuat.setFromUnitVectors(yAxis, velDir);
        } else {
          dummyQuat.identity();
        }
        const stretch = 1 + speedNow * preset.streakScale;
        dummyScale.set(sx * sc, sy * sc * stretch, sz * sc);
      } else if (billboardPuff) {
        dummyQuat.copy(camQuat);
        if (preset.spin !== 0) {
          spinQuat.setFromAxisAngle(zAxis, rotStart[i] + preset.spin * age);
          dummyQuat.multiply(spinQuat);
        }
        dummyScale.set(sx * sc, sy * sc, sz * sc);
      } else {
        if (preset.spin !== 0) {
          spinAxis.set(rotAxisX[i], rotAxisY[i], rotAxisZ[i]);
          dummyQuat.setFromAxisAngle(spinAxis, rotStart[i] + preset.spin * age);
        } else {
          dummyQuat.identity();
        }
        dummyScale.set(sx * sc, sy * sc, sz * sc);
      }

      dummyMatrix.compose(dummyPos, dummyQuat, dummyScale);
      mesh.setMatrixAt(i, dummyMatrix);

      if (hasPerInstanceColor) {
        if (preset.multiColor) {
          tmpColor.setHex(CONFETTI_PALETTE[paletteIdx[i]]);
        } else {
          tmpColor.setRGB(1, 1, 1).multiplyScalar(env);
        }
        mesh.setColorAt(i, tmpColor);
      }
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  evalFrame(0);

  const update = (t: number, camera?: THREE.Camera): void => {
    evalFrame(t, camera);
  };

  const setOrigin = (at: Vec3Input): void => {
    if (at instanceof THREE.Vector3) {
      origin.copy(at);
    } else {
      origin.set(finiteOr(at[0], 0), finiteOr(at[1], 0), finiteOr(at[2], 0));
    }
  };

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    const clamped = Math.max(0, v);
    const active = Math.round(maxCount * clamp(clamped, 0, 1));
    mesh.count = active;
    mesh.visible = active > 0;
    material.opacity = clamp(baseOpacity * clamped, 0, 1);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
    material.dispose();
    spriteLease.release();
  };

  return { mesh, material, update, setOrigin, setIntensity, dispose };
}

export interface CurlNoiseTexture3DOptions {
  seed?: number;
  frequency?: number;
  octaves?: number;
  type?: typeof THREE.HalfFloatType | typeof THREE.FloatType;
}

function pcgUint3(x: number, y: number, z: number, seed: number): number {
  let h = (Math.imul(x >>> 0, 747796405) + 2891336453) >>> 0;
  h = (Math.imul((h ^ (y >>> 0)) >>> 0, 277803737) + 1013904223) >>> 0;
  h = (Math.imul((h ^ (z >>> 0)) >>> 0, 1664525) + (seed >>> 0)) >>> 0;
  h = Math.imul((h >>> (((h >>> 28) + 4) >>> 0)) ^ h, 277803737) >>> 0;
  return ((h >>> 22) ^ h) >>> 0;
}

const GRAD3: readonly (readonly [number, number, number])[] = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
];

function periodicGradNoise3D(
  u: number,
  v: number,
  w: number,
  period: number,
  seed: number,
): number {
  const px = u * period;
  const py = v * period;
  const pz = w * period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;
  const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const sz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const x0 = ((ix % period) + period) % period;
  const y0 = ((iy % period) + period) % period;
  const z0 = ((iz % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const z1 = (z0 + 1) % period;

  const dotCorner = (cx: number, cy: number, cz: number, dx: number, dy: number, dz: number): number => {
    const g = GRAD3[pcgUint3(cx, cy, cz, seed) % GRAD3.length];
    return g[0] * dx + g[1] * dy + g[2] * dz;
  };

  const n000 = dotCorner(x0, y0, z0, fx, fy, fz);
  const n100 = dotCorner(x1, y0, z0, fx - 1, fy, fz);
  const n010 = dotCorner(x0, y1, z0, fx, fy - 1, fz);
  const n110 = dotCorner(x1, y1, z0, fx - 1, fy - 1, fz);
  const n001 = dotCorner(x0, y0, z1, fx, fy, fz - 1);
  const n101 = dotCorner(x1, y0, z1, fx - 1, fy, fz - 1);
  const n011 = dotCorner(x0, y1, z1, fx, fy - 1, fz - 1);
  const n111 = dotCorner(x1, y1, z1, fx - 1, fy - 1, fz - 1);

  const nx00 = n000 + (n100 - n000) * sx;
  const nx10 = n010 + (n110 - n010) * sx;
  const nx01 = n001 + (n101 - n001) * sx;
  const nx11 = n011 + (n111 - n011) * sx;
  const nxy0 = nx00 + (nx10 - nx00) * sy;
  const nxy1 = nx01 + (nx11 - nx01) * sy;
  return nxy0 + (nxy1 - nxy0) * sz;
}

function periodicFbm3D(
  u: number,
  v: number,
  w: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicGradNoise3D(u, v, w, period, seed + o * 313);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / Math.max(norm, 1e-5);
}

export function createCurlNoiseTexture3D(
  size = 32,
  opts: CurlNoiseTexture3DOptions = {},
): THREE.Data3DTexture {
  const dim = clamp(Math.round(positiveOr(size, 32)), 8, 64);
  const seed = Math.round(finiteOr(opts.seed, 137));
  const basePeriod = clamp(Math.round(positiveOr(opts.frequency, 4)), 2, 16);
  const octaves = clamp(Math.round(positiveOr(opts.octaves, 3)), 1, 5);
  const texType = opts.type ?? THREE.HalfFloatType;

  const total = dim * dim * dim;
  const psiX = new Float32Array(total);
  const psiY = new Float32Array(total);
  const psiZ = new Float32Array(total);

  for (let z = 0; z < dim; z++) {
    const w = z / dim;
    for (let y = 0; y < dim; y++) {
      const v = y / dim;
      for (let x = 0; x < dim; x++) {
        const u = x / dim;
        const idx = (z * dim + y) * dim + x;
        psiX[idx] = periodicFbm3D(u, v, w, basePeriod, octaves, seed);
        psiY[idx] = periodicFbm3D(u, v, w, basePeriod, octaves, seed + 1777);
        psiZ[idx] = periodicFbm3D(u, v, w, basePeriod, octaves, seed + 3559);
      }
    }
  }

  const inv2Step = dim * 0.5;
  const floatRgba = new Float32Array(total * 4);
  const indexAt = (x: number, y: number, z: number): number => (z * dim + y) * dim + x;

  for (let z = 0; z < dim; z++) {
    const zm = (z - 1 + dim) % dim;
    const zp = (z + 1) % dim;
    for (let y = 0; y < dim; y++) {
      const ym = (y - 1 + dim) % dim;
      const yp = (y + 1) % dim;
      for (let x = 0; x < dim; x++) {
        const xm = (x - 1 + dim) % dim;
        const xp = (x + 1) % dim;

        const dPsiZDy = (psiZ[indexAt(x, yp, z)] - psiZ[indexAt(x, ym, z)]) * inv2Step;
        const dPsiYDz = (psiY[indexAt(x, y, zp)] - psiY[indexAt(x, y, zm)]) * inv2Step;
        const dPsiXDz = (psiX[indexAt(x, y, zp)] - psiX[indexAt(x, y, zm)]) * inv2Step;
        const dPsiZDx = (psiZ[indexAt(xp, y, z)] - psiZ[indexAt(xm, y, z)]) * inv2Step;
        const dPsiYDx = (psiY[indexAt(xp, y, z)] - psiY[indexAt(xm, y, z)]) * inv2Step;
        const dPsiXDy = (psiX[indexAt(x, yp, z)] - psiX[indexAt(x, ym, z)]) * inv2Step;

        const cx = dPsiZDy - dPsiYDz;
        const cy = dPsiXDz - dPsiZDx;
        const cz = dPsiYDx - dPsiXDy;
        const mag = Math.hypot(cx, cy, cz);
        const off = indexAt(x, y, z) * 4;
        floatRgba[off] = cx;
        floatRgba[off + 1] = cy;
        floatRgba[off + 2] = cz;
        floatRgba[off + 3] = mag;
      }
    }
  }

  const data =
    texType === THREE.FloatType
      ? floatRgba
      : (() => {
          const half = new Uint16Array(floatRgba.length);
          for (let i = 0; i < floatRgba.length; i++) {
            half[i] = THREE.DataUtils.toHalfFloat(clamp(floatRgba[i], -65504, 65504));
          }
          return half;
        })();

  const tex = new THREE.Data3DTexture(data, dim, dim, dim);
  tex.format = THREE.RGBAFormat;
  tex.type = texType;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

export interface RainRoofBoxInput {
  min: Vec3Input;
  max: Vec3Input;
}

export interface RainHeadlightInput {
  position: Vec3Input;
  direction: Vec3Input;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  range?: number;
  angle?: number;
}

export interface RainSheetOptions {
  count?: number;
  bounds?: readonly [number, number, number];
  origin?: Vec3Input;
  velocity?: Vec3Input;
  streakWidth?: number;
  streakLength?: number;
  color?: THREE.ColorRepresentation;
  opacity?: number;
  ambientIntensity?: number;
  nearHideRadius?: number;
  roofBoxes?: readonly (THREE.Box3 | RainRoofBoxInput)[];
  headlights?: readonly RainHeadlightInput[];
  seed?: number;
}

export interface RainSheetHandle {
  mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  update: (t: number, camera?: THREE.Camera) => void;
  follow: (camera: THREE.Camera) => void;
  setRoofBoxes: (boxes: readonly (THREE.Box3 | RainRoofBoxInput)[]) => void;
  setHeadlights: (lights: readonly RainHeadlightInput[]) => void;
  setIntensity: (v: number) => void;
  dispose: () => void;
}

const MAX_RAIN_ROOFS = 8;
const MAX_RAIN_HEADLIGHTS = 4;

const RAIN_SHEET_VERTEX = `
precision highp float;
uniform float uTime;
uniform vec3 uCenter;
uniform vec3 uBounds;
uniform vec3 uVelocity;
uniform float uStreakWidth;
uniform float uStreakLength;
uniform float uNearHide;
uniform int uRoofCount;
uniform vec3 uRoofMin[${MAX_RAIN_ROOFS}];
uniform vec3 uRoofMax[${MAX_RAIN_ROOFS}];

in vec4 aDropSeed;
out vec2 vUv;
out vec3 vWorldPos;
out float vAlphaMul;

vec3 wrapAround(vec3 p, vec3 c, vec3 b) {
  return c + mod(p - c + b * 0.5, b) - b * 0.5;
}

void main() {
  vUv = uv;
  float speedMul = 0.78 + 0.44 * aDropSeed.w;
  vec3 rawPos = aDropSeed.xyz + uVelocity * (speedMul * uTime);
  vec3 dropCenter = wrapAround(rawPos, uCenter, uBounds);

  float culled = 0.0;
  for (int r = 0; r < ${MAX_RAIN_ROOFS}; r++) {
    if (r >= uRoofCount) break;
    vec3 rMin = uRoofMin[r];
    vec3 rMax = uRoofMax[r];
    if (dropCenter.x >= rMin.x && dropCenter.x <= rMax.x &&
        dropCenter.z >= rMin.z && dropCenter.z <= rMax.z &&
        dropCenter.y <= rMax.y) {
      culled = 1.0;
      break;
    }
  }

  vec3 toCam = cameraPosition - dropCenter;
  float camDist = length(toCam);
  if (culled > 0.5 || camDist < uNearHide) {
    vAlphaMul = 0.0;
    vWorldPos = dropCenter;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 fallAxis = length(uVelocity) > 1e-4 ? normalize(-uVelocity) : vec3(0.0, 1.0, 0.0);
  vec3 viewDir = toCam / max(camDist, 1e-4);
  vec3 side = cross(viewDir, fallAxis);
  float sideLen = length(side);
  side = sideLen > 1e-4 ? side / sideLen : vec3(1.0, 0.0, 0.0);

  float lenScale = uStreakLength * speedMul;
  float widScale = uStreakWidth * (0.8 + 0.4 * aDropSeed.w);
  vec3 worldPos = dropCenter + side * (position.x * widScale) + fallAxis * (position.y * lenScale);
  vWorldPos = worldPos;
  vAlphaMul = smoothstep(uNearHide, uNearHide + 1.2, camDist) * (0.55 + 0.45 * aDropSeed.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const RAIN_SHEET_FRAGMENT = `
precision highp float;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uAmbientIntensity;
uniform float uIntensity;
uniform int uLightCount;
uniform vec4 uLightPosRange[${MAX_RAIN_HEADLIGHTS}];
uniform vec4 uLightDirCos[${MAX_RAIN_HEADLIGHTS}];
uniform vec4 uLightColorInt[${MAX_RAIN_HEADLIGHTS}];

in vec2 vUv;
in vec3 vWorldPos;
in float vAlphaMul;
out vec4 fragColor;

void main() {
  if (vAlphaMul <= 0.001 || uIntensity <= 0.001) discard;
  vec2 c = vUv * 2.0 - 1.0;
  float ax = max(0.0, 1.0 - abs(c.x) * 1.4);
  float ay = max(0.0, 1.0 - abs(c.y));
  float streak = pow(ax, 1.8) * pow(ay, 1.25);

  vec3 lighting = uColor * uAmbientIntensity;
  for (int i = 0; i < ${MAX_RAIN_HEADLIGHTS}; i++) {
    if (i >= uLightCount) break;
    vec3 lPos = uLightPosRange[i].xyz;
    float lRange = max(uLightPosRange[i].w, 0.1);
    vec3 lDir = uLightDirCos[i].xyz;
    float lCosOuter = uLightDirCos[i].w;
    vec3 lCol = uLightColorInt[i].rgb;
    float lInt = uLightColorInt[i].w;

    vec3 toDrop = vWorldPos - lPos;
    float d = length(toDrop);
    if (d < lRange && d > 1e-4) {
      vec3 dir = toDrop / d;
      float cone = smoothstep(lCosOuter, min(1.0, lCosOuter + 0.18), dot(dir, lDir));
      float atten = pow(max(1.0 - d / lRange, 0.0), 2.0);
      lighting += lCol * lInt * cone * atten * 2.4;
    }
  }

  float a = clamp(streak * uOpacity * vAlphaMul * uIntensity, 0.0, 1.0);
  if (a < 0.003) discard;
  fragColor = vec4(max(lighting, vec3(0.0)), a);
}
`;

function toVec3FromInput(v: Vec3Input | undefined, fallback: readonly [number, number, number]): THREE.Vector3 {
  if (v instanceof THREE.Vector3) {
    return new THREE.Vector3(
      finiteOr(v.x, fallback[0]),
      finiteOr(v.y, fallback[1]),
      finiteOr(v.z, fallback[2]),
    );
  }
  if (v) {
    return new THREE.Vector3(
      finiteOr(v[0], fallback[0]),
      finiteOr(v[1], fallback[1]),
      finiteOr(v[2], fallback[2]),
    );
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

export function createRainSheet(opts: RainSheetOptions = {}): RainSheetHandle {
  const count = clamp(Math.round(positiveOr(opts.count, 2400)), 16, 40000);
  const bx = positiveOr(opts.bounds?.[0], 26);
  const by = positiveOr(opts.bounds?.[1], 18);
  const bz = positiveOr(opts.bounds?.[2], 26);
  const seed = Math.round(finiteOr(opts.seed, 53));
  const useOrigin = opts.origin !== undefined;
  const center = toVec3FromInput(opts.origin, [0, 0, 0]);
  const velocity = toVec3FromInput(opts.velocity, [0.45, -15.5, 0.2]);

  const roofMins = Array.from({ length: MAX_RAIN_ROOFS }, () => new THREE.Vector3(0, 0, 0));
  const roofMaxs = Array.from({ length: MAX_RAIN_ROOFS }, () => new THREE.Vector3(0, 0, 0));
  const lightPosRange = Array.from(
    { length: MAX_RAIN_HEADLIGHTS },
    () => new THREE.Vector4(0, 0, 0, 1),
  );
  const lightDirCos = Array.from(
    { length: MAX_RAIN_HEADLIGHTS },
    () => new THREE.Vector4(0, 0, -1, 0.8),
  );
  const lightColorInt = Array.from(
    { length: MAX_RAIN_HEADLIGHTS },
    () => new THREE.Vector4(1, 1, 1, 0),
  );

  const geometry = new THREE.PlaneGeometry(1, 1);
  const dropSeeds = new Float32Array(count * 4);
  const rand = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const off = i * 4;
    dropSeeds[off] = (rand() - 0.5) * bx;
    dropSeeds[off + 1] = (rand() - 0.5) * by;
    dropSeeds[off + 2] = (rand() - 0.5) * bz;
    dropSeeds[off + 3] = rand();
  }
  geometry.setAttribute("aDropSeed", new THREE.InstancedBufferAttribute(dropSeeds, 4));

  const material = new THREE.ShaderMaterial({
    name: "rain-sheet",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uTime: { value: 0 },
      uCenter: { value: center.clone() },
      uBounds: { value: new THREE.Vector3(bx, by, bz) },
      uVelocity: { value: velocity },
      uStreakWidth: { value: positiveOr(opts.streakWidth, 0.016) },
      uStreakLength: { value: positiveOr(opts.streakLength, 0.62) },
      uNearHide: { value: Math.max(0, finiteOr(opts.nearHideRadius, 0.5)) },
      uRoofCount: { value: 0 },
      uRoofMin: { value: roofMins },
      uRoofMax: { value: roofMaxs },
      uColor: { value: new THREE.Color(opts.color ?? "#c8dff2") },
      uOpacity: { value: clamp(finiteOr(opts.opacity, 0.42), 0, 1) },
      uAmbientIntensity: { value: Math.max(0, finiteOr(opts.ambientIntensity, 0.85)) },
      uIntensity: { value: 1 },
      uLightCount: { value: 0 },
      uLightPosRange: { value: lightPosRange },
      uLightDirCos: { value: lightDirCos },
      uLightColorInt: { value: lightColorInt },
    },
    vertexShader: RAIN_SHEET_VERTEX,
    fragmentShader: RAIN_SHEET_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = "rain-sheet";
  mesh.frustumCulled = false;

  const idMatrix = new THREE.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, idMatrix);
  mesh.instanceMatrix.needsUpdate = true;

  const setRoofBoxes = (boxes: readonly (THREE.Box3 | RainRoofBoxInput)[]): void => {
    const n = Math.min(boxes.length, MAX_RAIN_ROOFS);
    material.uniforms.uRoofCount.value = n;
    for (let i = 0; i < n; i++) {
      const b = boxes[i];
      if (b instanceof THREE.Box3) {
        roofMins[i].copy(b.min);
        roofMaxs[i].copy(b.max);
      } else {
        const mn = toVec3FromInput(b.min, [0, 0, 0]);
        const mx = toVec3FromInput(b.max, [0, 0, 0]);
        roofMins[i].set(Math.min(mn.x, mx.x), Math.min(mn.y, mx.y), Math.min(mn.z, mx.z));
        roofMaxs[i].set(Math.max(mn.x, mx.x), Math.max(mn.y, mx.y), Math.max(mn.z, mx.z));
      }
    }
  };

  const setHeadlights = (lights: readonly RainHeadlightInput[]): void => {
    const n = Math.min(lights.length, MAX_RAIN_HEADLIGHTS);
    material.uniforms.uLightCount.value = n;
    const tmpCol = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const l = lights[i];
      const p = toVec3FromInput(l.position, [0, 1, 0]);
      const d = toVec3FromInput(l.direction, [0, 0, -1]);
      if (d.lengthSq() > 1e-10) d.normalize();
      else d.set(0, 0, -1);
      const range = positiveOr(l.range, 24);
      const angle = clamp(finiteOr(l.angle, 0.45), 0.05, Math.PI * 0.5);
      tmpCol.set(l.color ?? "#fff4dc");
      const intensity = Math.max(0, finiteOr(l.intensity, 3.0));
      lightPosRange[i].set(p.x, p.y, p.z, range);
      lightDirCos[i].set(d.x, d.y, d.z, Math.cos(angle));
      lightColorInt[i].set(tmpCol.r, tmpCol.g, tmpCol.b, intensity);
    }
  };

  if (opts.roofBoxes) setRoofBoxes(opts.roofBoxes);
  if (opts.headlights) setHeadlights(opts.headlights);

  const camPos = new THREE.Vector3();
  const follow = (camera: THREE.Camera): void => {
    if (useOrigin) return;
    camera.updateWorldMatrix(true, false);
    camera.getWorldPosition(camPos);
    material.uniforms.uCenter.value.copy(camPos);
  };

  const update = (t: number, camera?: THREE.Camera): void => {
    if (camera) follow(camera);
    material.uniforms.uTime.value = Number.isFinite(t) ? t : 0;
  };

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    const clamped = Math.max(0, v);
    material.uniforms.uIntensity.value = clamped;
    mesh.count = Math.round(count * clamp(clamped, 0, 1));
    mesh.visible = mesh.count > 0 && clamped > 0;
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
    material.dispose();
  };

  return {
    mesh,
    material,
    update,
    follow,
    setRoofBoxes,
    setHeadlights,
    setIntensity,
    dispose,
  };
}

const BILLOW_NOISE_GLSL = `
float pnHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float pnNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(pnHash(i), pnHash(i + vec2(1.0, 0.0)), f.x),
    mix(pnHash(i + vec2(0.0, 1.0)), pnHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float pnFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * pnNoise(p);
    p = mat2(1.6, -1.2, 1.2, 1.6) * p + 7.7;
    a *= 0.5;
  }
  return s;
}
`;

export interface PuffParticle {
  x: number;
  y: number;
  z: number;
  size: number;
  opacity: number;
  seed: number;
  age: number;
  soot: number;
}

export interface PuffCloudOptions {
  readonly maxCount?: number;
  readonly haze?: THREE.ColorRepresentation;
  readonly thick?: number;
  readonly renderOrder?: number;
  readonly name?: string;
  readonly litColor?: THREE.ColorRepresentation;
  readonly shadeColor?: THREE.ColorRepresentation;
}

export interface PuffCloudHandle {
  readonly mesh: THREE.InstancedMesh;
  readonly material: THREE.ShaderMaterial;
  readonly light: (camera: THREE.Camera, sun: THREE.Vector3) => void;
  readonly set: (list: readonly PuffParticle[], eye: THREE.Vector3) => void;
  readonly dispose: () => void;
}

export function createPuffCloud(options: PuffCloudOptions = {}): PuffCloudHandle {
  const maxCount = Math.max(1, Math.floor(positiveOr(options.maxCount, 256)));
  const thick = Math.max(0, finiteOr(options.thick, 0.008));
  const hazeColor = new THREE.Color(options.haze ?? "#9aa8b4");
  const geometry = new THREE.PlaneGeometry(1, 1);
  const data = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 4), 4);
  const soot = new THREE.InstancedBufferAttribute(new Float32Array(maxCount), 1);
  geometry.setAttribute("aPuff", data);
  geometry.setAttribute("aSoot", soot);

  const sunUniform = { value: new THREE.Vector3(0, 1, 0) };
  const material = new THREE.ShaderMaterial({
    name: options.name ?? "Dust and smoke",
    vertexShader: `
attribute vec4 aPuff;
attribute float aSoot;
varying vec2 vDisc;
varying vec4 vPuff;
varying float vSoot;
varying float vHeight;
varying float vFar;
void main() {
  vDisc = position.xy * 2.0;
  vPuff = aPuff;
  vSoot = aSoot;
  vec4 mv = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
  mv.xy += position.xy * aPuff.x;
  vHeight = (inverse(viewMatrix) * mv).y;
  vFar = max(length(mv.xyz), 0.001);
  mv.xyz *= 1.0 - min(0.5 * aPuff.x, 1.6) / vFar;
  gl_Position = projectionMatrix * mv;
}
`,
    fragmentShader: `
uniform vec3 uSunView;
uniform vec3 uHaze;
uniform vec3 uLit;
uniform vec3 uShade;
uniform float uThick;
varying vec2 vDisc;
varying vec4 vPuff;
varying float vSoot;
varying float vHeight;
varying float vFar;
${BILLOW_NOISE_GLSL}
void main() {
  float l = length(vDisc);
  if (l > 1.0) discard;
  vec2 q = vDisc * 1.25 + vPuff.z * 23.0;
  vec2 warp = vec2(pnFbm(q * 1.3 + vPuff.w * 0.35), pnFbm(q * 1.3 + 5.2 - vPuff.w * 0.3)) - 0.47;
  float n = pnFbm(q * 1.8 + warp * 2.1 + vec2(0.0, -vPuff.w * 0.5));
  float body = 1.0 - smoothstep(0.12, 1.0, l + (0.5 - n) * 1.05);
  float a = body * (1.0 - smoothstep(0.72, 1.0, l)) * vPuff.y * smoothstep(0.02, 0.5, vHeight);
  if (a < 0.004) discard;
  vec3 N = normalize(vec3(vDisc * 1.05 + warp * 1.5, 0.55 + 0.5 * n));
  float sun = smoothstep(0.1, 0.95, 0.5 + 0.5 * dot(N, uSunView)) * (0.62 + 0.55 * n);
  vec3 dust = mix(uShade, uLit, sun);
  vec3 sootCol = mix(vec3(0.075, 0.078, 0.085), vec3(0.42, 0.38, 0.34), sun);
  vec3 c = mix(dust, sootCol, vSoot);
  float fog = 1.0 - exp(-uThick * uThick * vFar * vFar);
  gl_FragColor = vec4(mix(c, uHaze, fog), a);
}
`,
    uniforms: {
      uSunView: sunUniform,
      uHaze: { value: hazeColor },
      uLit: { value: new THREE.Color(options.litColor ?? new THREE.Color(1.12, 0.95, 0.74)) },
      uShade: { value: new THREE.Color(options.shadeColor ?? new THREE.Color(0.34, 0.32, 0.31)) },
      uThick: { value: thick },
    },
    transparent: true,
    depthWrite: false,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, maxCount);
  mesh.name = options.name ?? "Dust and smoke";
  mesh.frustumCulled = false;
  mesh.renderOrder = finiteOr(options.renderOrder, 6);
  mesh.count = 0;
  mesh.visible = false;

  const translation = new THREE.Matrix4();
  const sorted: PuffParticle[] = [];

  const light = (camera: THREE.Camera, sun: THREE.Vector3): void => {
    camera.updateMatrixWorld(false);
    sunUniform.value.copy(sun).transformDirection(camera.matrixWorldInverse);
  };

  const set = (list: readonly PuffParticle[], eye: THREE.Vector3): void => {
    if (list.length > maxCount) {
      throw new RangeError(`createPuffCloud: room for ${maxCount} puffs, got ${list.length}`);
    }
    sorted.length = list.length;
    for (let i = 0; i < list.length; i++) sorted[i] = list[i];
    sorted.sort((a, b) => {
      const da = (a.x - eye.x) ** 2 + (a.y - eye.y) ** 2 + (a.z - eye.z) ** 2;
      const db = (b.x - eye.x) ** 2 + (b.y - eye.y) ** 2 + (b.z - eye.z) ** 2;
      return db - da;
    });
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i];
      mesh.setMatrixAt(i, translation.makeTranslation(p.x, p.y, p.z));
      data.setXYZW(i, p.size, p.opacity, p.seed, p.age);
      soot.setX(i, p.soot);
    }
    mesh.count = sorted.length;
    mesh.visible = sorted.length > 0;
    mesh.instanceMatrix.needsUpdate = true;
    data.needsUpdate = true;
    soot.needsUpdate = true;
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
    material.dispose();
  };

  return { mesh, material, light, set, dispose };
}

export interface SplashHit {
  x: number;
  z: number;
  age: number;
  strength: number;
}

export interface WaterSplashesOptions {
  readonly maxSplashes?: number;
  readonly dropsPerSplash?: number;
  readonly seed?: number;
}

export interface WaterSplashesHandle {
  readonly group: THREE.Group;
  readonly dropsMesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshPhysicalMaterial>;
  readonly columnsMesh: THREE.InstancedMesh;
  readonly set: (list: readonly SplashHit[]) => void;
  readonly dispose: () => void;
}

function buildSplashColumnGeometry(): THREE.LatheGeometry {
  const outline = [
    [0.05, 0],
    [0.03, 0.04],
    [0.019, 0.12],
    [0.0135, 0.28],
    [0.0115, 0.5],
    [0.0095, 0.68],
    [0.008, 0.76],
    [0.0125, 0.84],
    [0.0155, 0.9],
    [0.0125, 0.965],
    [0.0045, 0.995],
    [0, 1],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(new THREE.SplineCurve(outline).getPoints(48), 20);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const turn = Math.atan2(p.getZ(i), p.getX(i));
    const lump = 1 + 0.16 * Math.sin(turn * 2 + y * 17) + 0.1 * Math.sin(turn * 3 - y * 31);
    p.setX(i, p.getX(i) * lump + 0.009 * y * Math.sin(y * 7));
    p.setZ(i, p.getZ(i) * lump + 0.007 * y * Math.sin(y * 9 + 1));
  }
  g.computeVertexNormals();
  return g;
}

export function createWaterSplashes(
  optionsOrMax: number | WaterSplashesOptions = {},
): WaterSplashesHandle {
  const opts = typeof optionsOrMax === "number" ? { maxSplashes: optionsOrMax } : optionsOrMax;
  const most = Math.max(1, Math.floor(positiveOr(opts.maxSplashes, 16)));
  const dropsPerSplash = Math.max(16, Math.floor(positiveOr(opts.dropsPerSplash, 300)));
  const jetSpeed = 2.8;
  const jetDelay = 0.06;

  const ball = new THREE.IcosahedronGeometry(1, 0);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", ball.getAttribute("position").clone());
  geometry.setAttribute("normal", ball.getAttribute("position").clone());
  ball.dispose();

  const total = dropsPerSplash * most;
  const launch = new Float32Array(total * 4);
  const shape = new Float32Array(total * 4);
  const next = mulberry32(finiteOr(opts.seed, 77));
  for (let i = 0; i < total; i++) {
    const jet = i % dropsPerSplash > dropsPerSplash * 0.94;
    const turn = next() * TAU;
    const finger = 0.75 + 0.25 * Math.cos(turn * 9 + Math.floor(i / dropsPerSplash) * 1.7);
    launch.set(
      jet
        ? [turn, 0.12 * next(), jetSpeed * (0.62 + 0.26 * next()), jetDelay]
        : [
            turn,
            (0.35 + 0.75 * next()) * finger,
            (0.88 + 1.69 * next() ** 0.7) * finger,
            0.035 * next(),
          ],
      i * 4,
    );
    shape.set(
      [
        0.0028 + 0.0062 * next() ** 2,
        jet ? 0.004 : 0.07,
        Math.floor(i / dropsPerSplash),
        next(),
      ],
      i * 4,
    );
  }
  geometry.setAttribute("aLaunch", new THREE.InstancedBufferAttribute(launch, 4));
  geometry.setAttribute("aShape", new THREE.InstancedBufferAttribute(shape, 4));
  geometry.instanceCount = total;

  const dropMaterial = new THREE.MeshPhysicalMaterial({
    name: "Splash drops",
    color: "#eef8f8",
    roughness: 0.08,
    transparent: true,
    opacity: 0.8,
    envMapIntensity: 1.2,
    emissive: "#c4e6e6",
    emissiveIntensity: 0.3,
  });

  const hitCap = most <= 32 ? 32 : 1 << Math.ceil(Math.log2(most));
  const hits = Array.from({ length: hitCap }, () => new THREE.Vector4(0, 0, -1, 0));
  const splashHookKey = hitCap === 32 ? "film-stage-water-splash" : `film-stage-water-splash-${hitCap}`;
  addMaterialHook(dropMaterial, {
    id: `film-stage-water-splash-${most}`,
    key: splashHookKey,
    uniforms: { uHits: { value: hits } },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
attribute vec4 aLaunch;
attribute vec4 aShape;
uniform vec4 uHits[${hitCap}];`,
        )
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal = normal;")
        .replace(
          "#include <begin_vertex>",
          `vec4 hit = uHits[int(aShape.z + 0.5)];
float age = hit.z - aLaunch.w;
float k = sqrt(max(hit.w, 0.0));
vec2 dir = vec2(cos(aLaunch.x), sin(aLaunch.x));
float drag = 1.6;
float gone = (1.0 - exp(-drag * max(age, 0.0))) / drag;
vec3 at = vec3(
  dir.x * (aShape.y + aLaunch.y * gone) * k,
  aLaunch.z * k * age - 4.9 * age * age,
  dir.y * (aShape.y + aLaunch.y * gone) * k
);
vec3 speed = vec3(dir.x * aLaunch.y * k, aLaunch.z * k - 9.8 * age, dir.y * aLaunch.y * k);
float on = step(0.0, age) * step(0.0, at.y) * step(0.001, hit.w);
float v = length(speed);
vec3 w = v > 0.01 ? speed / v : vec3(0.0, 1.0, 0.0);
vec3 s = abs(w.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : normalize(cross(w, vec3(0.0, 1.0, 0.0)));
vec3 u = cross(s, w);
float size = aShape.x * (0.75 + 0.95 * k) * on;
vec3 transformed = vec3(hit.x, 0.0, hit.y) + at + (s * position.x + u * position.z) * size + w * position.y * size * (1.0 + v * 0.7);`,
        );
    },
  });

  const dropsMesh = new THREE.Mesh(geometry, dropMaterial);
  dropsMesh.name = "Splash drops";
  dropsMesh.frustumCulled = false;
  dropsMesh.renderOrder = 5;

  const columnGeometry = buildSplashColumnGeometry();
  const columnMaterial = new THREE.MeshPhysicalMaterial({
    name: "Splash column",
    color: "#e9f6f5",
    roughness: 0.16,
    transparent: true,
    opacity: 0.86,
    envMapIntensity: 1.2,
    emissive: "#bfe4e4",
    emissiveIntensity: 0.22,
  });
  const columnsMesh = new THREE.InstancedMesh(columnGeometry, columnMaterial, most);
  columnsMesh.name = "Splash columns";
  columnsMesh.frustumCulled = false;
  columnsMesh.renderOrder = 5;

  const group = new THREE.Group();
  group.name = "Splashes";
  group.visible = false;
  group.add(dropsMesh, columnsMesh);

  const live: (SplashHit | undefined)[] = Array.from({ length: most }, () => undefined);
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);

  const set = (list: readonly SplashHit[]): void => {
    live.fill(undefined);
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      if (h.age < 0 || h.age >= 1.3) continue;
      const slot = i % most;
      if (live[slot]) {
        throw new RangeError(`createWaterSplashes: more than ${most} active splashes at once`);
      }
      live[slot] = h;
    }
    let anyLive = false;
    for (let i = 0; i < most; i++) {
      const h = live[i];
      if (h) anyLive = true;
      hits[i].set(h?.x ?? 0, h?.z ?? 0, h?.age ?? -1, h?.strength ?? 0);
      const k = h ? Math.sqrt(Math.max(0, h.strength)) : 0;
      const age = h ? h.age - jetDelay : 0;
      const height = h ? Math.max(0, jetSpeed * k * age - 4.9 * age * age) : 0;
      const girth = height > 0.004 ? k * (0.85 + 0.5 * age) * Math.min(1, height / 0.08) : 0;
      pos.set(h?.x ?? 0, -0.01, h?.z ?? 0);
      quat.setFromAxisAngle(yAxis, (h?.x ?? 0) * 7);
      scale.set(girth, girth > 0 ? height + 0.01 : 0, girth);
      matrix.compose(pos, quat, scale);
      columnsMesh.setMatrixAt(i, matrix);
    }
    columnsMesh.instanceMatrix.needsUpdate = true;
    group.visible = anyLive;
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    columnsMesh.dispose();
    geometry.dispose();
    dropMaterial.dispose();
    columnGeometry.dispose();
    columnMaterial.dispose();
  };

  return { group, dropsMesh, columnsMesh, set, dispose };
}

export interface SandHit {
  t: number;
  x: number;
  z: number;
  speed: number;
  bulk: number;
}

export interface SandBurstOptions {
  readonly hits: readonly SandHit[];
  readonly centre: { readonly x: number; readonly z: number };
  readonly heightAt: (x: number, z: number) => number;
  readonly landAt?: (x: number, z: number) => number;
  readonly seed?: number;
  readonly grainCount?: number;
  readonly clodCount?: number;
  readonly puffCount?: number;
  readonly litColor?: THREE.ColorRepresentation;
  readonly shadeColor?: THREE.ColorRepresentation;
}

export interface SandBurstHandle {
  readonly group: THREE.Group;
  readonly update: (t: number, lit?: THREE.ColorRepresentation, shade?: THREE.ColorRepresentation) => void;
  readonly set: (t: number, lit?: THREE.ColorRepresentation, shade?: THREE.ColorRepresentation) => void;
  readonly setLight: (lit: THREE.ColorRepresentation, shade: THREE.ColorRepresentation) => void;
  readonly dispose: () => void;
}

export function createSandBurst(options: SandBurstOptions): SandBurstHandle {
  const gravity = 9.81;
  const grainCount = Math.max(0, Math.floor(finiteOr(options.grainCount, 15000)));
  const clodCount = Math.max(0, Math.floor(finiteOr(options.clodCount, 520)));
  const puffCount = Math.max(0, Math.floor(finiteOr(options.puffCount, 190)));
  const landAt = options.landAt ?? options.heightAt;
  const next = mulberry32(finiteOr(options.seed, 29));
  const lerp = THREE.MathUtils.lerp;

  const group = new THREE.Group();
  group.name = "Sand burst";

  interface SandGrain {
    t: number;
    from: THREE.Vector3;
    speed: THREE.Vector3;
    size: number;
    lands: number;
    spin: THREE.Vector3;
  }

  const placeBallistic = (
    from: THREE.Vector3,
    speed: THREE.Vector3,
    age: number,
    drag: number,
    out: THREE.Vector3,
  ): THREE.Vector3 => {
    const k = (1 - Math.exp(-drag * age)) / drag;
    return out.set(
      from.x + speed.x * k,
      from.y + (speed.y + gravity / drag) * k - (gravity / drag) * age,
      from.z + speed.z * k,
    );
  };

  const weights = options.hits.map((h) => Math.max(0, h.bulk * h.speed));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const pickHit = (): SandHit | undefined => {
    if (options.hits.length === 0) return undefined;
    if (totalWeight <= 0) return options.hits[Math.floor(next() * options.hits.length)];
    let r = next() * totalWeight;
    const idx = weights.findIndex((w) => (r -= w) <= 0);
    return options.hits[Math.max(0, idx)];
  };

  const launch = (fast: number, low: number, high: number) => {
    const hit = pickHit();
    if (!hit) {
      return {
        t: 1e9,
        from: new THREE.Vector3(options.centre.x, options.heightAt(options.centre.x, options.centre.z), options.centre.z),
        speed: new THREE.Vector3(),
      };
    }
    const turn = Math.atan2(hit.z - options.centre.z, hit.x - options.centre.x) + (next() - 0.5) * 3.6;
    const reach = 0.12 + 0.42 * Math.sqrt(Math.max(0, hit.bulk)) * (0.6 + 0.6 * next());
    const x = hit.x + Math.cos(turn) * reach;
    const z = hit.z + Math.sin(turn) * reach;
    const rise = lerp(low, high, next());
    const v =
      fast *
      (0.25 + 0.75 * next() ** 1.6) *
      (0.35 + 0.65 * Math.min(1, Math.max(0, hit.bulk) * 4)) *
      Math.min(1.15, 0.45 + Math.max(0, hit.speed) / 16);
    return {
      t: hit.t + next() * 0.05,
      from: new THREE.Vector3(x, options.heightAt(x, z) - 0.01, z),
      speed: new THREE.Vector3(
        Math.cos(turn) * Math.cos(rise),
        Math.sin(rise),
        Math.sin(turn) * Math.cos(rise),
      ).multiplyScalar(v),
    };
  };

  const disposables: { dispose: () => void }[] = [];
  const grainLayers: { mesh: THREE.InstancedMesh; list: SandGrain[]; drag: number }[] = [];

  const createGrainLayer = (
    name: string,
    count: number,
    geometry: THREE.BufferGeometry,
    color: string,
    sizeFn: () => number,
    fast: number,
    drag: number,
  ): void => {
    if (count <= 0) {
      geometry.dispose();
      return;
    }
    const mat = new THREE.MeshStandardMaterial({ name, color, roughness: 1 });
    const mesh = new THREE.InstancedMesh(geometry, mat, count);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const scratchWhere = new THREE.Vector3();
    const list: SandGrain[] = [];
    for (let i = 0; i < count; i++) {
      const l = launch(fast, 0.35, 1.25);
      let lands = 0.02;
      while (
        lands < 2.5 &&
        placeBallistic(l.from, l.speed, lands, drag, scratchWhere).y >
          landAt(scratchWhere.x, scratchWhere.z) - 0.01
      ) {
        lands += 0.02;
      }
      list.push({
        ...l,
        size: sizeFn(),
        lands,
        spin: new THREE.Vector3(next() - 0.5, next() - 0.5, next() - 0.5).multiplyScalar(24),
      });
    }
    group.add(mesh);
    disposables.push(mesh, geometry, mat);
    grainLayers.push({ mesh, list, drag });
  };

  const lump = new THREE.IcosahedronGeometry(1, 1);
  const lumpPos = lump.getAttribute("position");
  const lumpVec = new THREE.Vector3();
  for (let i = 0; i < lumpPos.count; i++) {
    lumpVec.fromBufferAttribute(lumpPos, i);
    lumpVec.multiplyScalar(
      0.78 +
        0.34 *
          Math.abs(Math.sin(lumpVec.x * 5.1 + lumpVec.y * 3.7) * Math.cos(lumpVec.z * 4.3 - lumpVec.y * 2)),
    );
    lumpPos.setXYZ(i, lumpVec.x, lumpVec.y, lumpVec.z);
  }
  lump.computeVertexNormals();

  createGrainLayer(
    "Sand grains",
    grainCount,
    new THREE.IcosahedronGeometry(1, 0),
    "#bfa57b",
    () => lerp(0.0038, 0.011, next() ** 2.2),
    9,
    1.1,
  );
  createGrainLayer(
    "Sand clods",
    clodCount,
    lump,
    "#a98d62",
    () => lerp(0.007, 0.024, next() ** 3.2),
    6.2,
    0.35,
  );

  const quadBase = new THREE.PlaneGeometry(1, 1);
  const quad = new THREE.InstancedBufferGeometry();
  quad.index = quadBase.index ? quadBase.index.clone() : null;
  quad.setAttribute("position", quadBase.getAttribute("position").clone());
  quad.setAttribute("normal", quadBase.getAttribute("normal").clone());
  quad.setAttribute("uv", quadBase.getAttribute("uv").clone());
  quadBase.dispose();
  quad.instanceCount = puffCount;

  const fromBuf = new Float32Array(puffCount * 4);
  const speedBuf = new Float32Array(puffCount * 3);
  const lookBuf = new Float32Array(puffCount * 4);
  for (let i = 0; i < puffCount; i++) {
    const l = launch(12.5, 0.15, 1.0);
    fromBuf.set([l.from.x, l.from.y + 0.06, l.from.z, l.t], i * 4);
    speedBuf.set(l.speed.toArray(), i * 3);
    lookBuf.set(
      [lerp(0.1, 0.3, next()), lerp(0.6, 1.8, next()), next() * 40, lerp(0.1, 0.36, next())],
      i * 4,
    );
  }
  quad.setAttribute("aFrom", new THREE.InstancedBufferAttribute(fromBuf, 4));
  quad.setAttribute("aSpeed", new THREE.InstancedBufferAttribute(speedBuf, 3));
  quad.setAttribute("aLook", new THREE.InstancedBufferAttribute(lookBuf, 4));

  const floor = options.heightAt(options.centre.x, options.centre.z);
  const dustMat = new THREE.ShaderMaterial({
    name: "Sand dust",
    transparent: true,
    depthWrite: false,
    uniforms: {
      uT: { value: 0 },
      uFloor: { value: floor },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uLit: { value: new THREE.Color(options.litColor ?? "#e8d6b3") },
      uShade: { value: new THREE.Color(options.shadeColor ?? "#6c5d47") },
    },
    vertexShader: `
attribute vec4 aFrom;
attribute vec3 aSpeed;
attribute vec4 aLook;
uniform float uT;
varying vec2 vP;
varying float vAge;
varying vec3 vWorld;
varying float vSeed;
varying float vDense;
void main() {
  float age = uT - aFrom.w;
  float life = 0.8 + 0.9 * fract(aLook.z * 7.3);
  vAge = age / life;
  vP = position.xy * 2.0;
  vSeed = aLook.z;
  vDense = aLook.w;
  float drag = 4.2;
  vec3 c = aFrom.xyz + aSpeed * (1.0 - exp(-drag * max(age, 0.0))) / drag + vec3(-0.5, 0.16, 0.5) * max(age, 0.0);
  float size = mix(aLook.x, aLook.y, 1.0 - exp(-2.6 * max(age, 0.0)));
  float a = aLook.z + age * 0.35;
  vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy * size;
  vec4 view = viewMatrix * vec4(c, 1.0);
  view.xy += q;
  vWorld = (inverse(viewMatrix) * view).xyz;
  gl_Position = age < 0.0 || age > life ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
}
`,
    fragmentShader: `
uniform float uFloor;
uniform vec3 uLit;
uniform vec3 uShade;
varying vec2 vP;
varying float vAge;
varying vec3 vWorld;
varying float vSeed;
varying float vDense;
${BILLOW_NOISE_GLSL}
void main() {
  float r = length(vP);
  float body = pnFbm(vP * 1.9 + vSeed);
  float a = 1.0 - smoothstep(0.1, 1.0, r + (body - 0.5) * 1.1);
  a *= smoothstep(0.0, 0.03, vAge) * pow(max(1.0 - vAge, 0.0), 1.7) * vDense;
  a *= smoothstep(-0.02, 0.28, vWorld.y - uFloor);
  if (a < 0.003) discard;
  float top = clamp(0.5 + 0.45 * vP.y + (body - 0.5) * 0.9, 0.0, 1.0);
  gl_FragColor = vec4(mix(uShade, uLit, top), a);
}
`,
  });
  const dust = new THREE.Mesh(quad, dustMat);
  dust.name = "Sand dust";
  dust.frustumCulled = false;
  dust.renderOrder = 4;
  dust.visible = puffCount > 0 && options.hits.length > 0;
  group.add(dust);
  disposables.push(quad, dustMat);

  const matrix = new THREE.Matrix4();
  const gone = new THREE.Matrix4().makeScale(1e-4, 1e-4, 1e-4);
  const where = new THREE.Vector3();
  const scaleVec = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const spin = new THREE.Euler();

  const setLight = (lit: THREE.ColorRepresentation, shade: THREE.ColorRepresentation): void => {
    dustMat.uniforms.uLit.value.set(lit);
    dustMat.uniforms.uShade.value.set(shade);
  };

  const update = (
    t: number,
    lit?: THREE.ColorRepresentation,
    shade?: THREE.ColorRepresentation,
  ): void => {
    const time = Number.isFinite(t) ? t : 0;
    const hasHits = options.hits.length > 0;
    for (let l = 0; l < grainLayers.length; l++) {
      const { mesh, list, drag } = grainLayers[l];
      for (let i = 0; i < list.length; i++) {
        const g = list[i];
        const age = time - g.t;
        if (!hasHits || age <= 0) {
          mesh.setMatrixAt(i, gone);
          continue;
        }
        const flown = Math.min(age, g.lands);
        placeBallistic(g.from, g.speed, flown, drag, where);
        turn.setFromEuler(spin.set(g.spin.x * flown, g.spin.y * flown, g.spin.z * flown));
        const s =
          g.size *
          smoothstep(-0.01, 0.02, age) *
          (1 - 0.7 * smoothstep(0, 0.35, age - g.lands));
        scaleVec.setScalar(s);
        mesh.setMatrixAt(i, matrix.compose(where, turn, scaleVec));
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    dustMat.uniforms.uT.value = time;
    if (lit !== undefined) dustMat.uniforms.uLit.value.set(lit);
    if (shade !== undefined) dustMat.uniforms.uShade.value.set(shade);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    for (let i = 0; i < disposables.length; i++) {
      disposables[i].dispose();
    }
  };

  update(0);

  return { group, update, set: update, setLight, dispose };
}

export interface SprayBurst {
  x: number;
  z: number;
  age: number;
  strength: number;
  dirX: number;
  dirZ: number;
}

export interface WaterSprayOptions {
  readonly maxBursts?: number;
  readonly dropsPerBurst?: number;
  readonly puffsPerBurst?: number;
  readonly seed?: number;
}

export interface WaterSprayHandle {
  readonly group: THREE.Group;
  readonly mesh: THREE.Group;
  readonly beads: THREE.InstancedMesh;
  readonly mist: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly set: (list: readonly SprayBurst[]) => void;
  readonly dispose: () => void;
}

export function createWaterSpray(
  optionsOrMax: number | WaterSprayOptions = {},
): WaterSprayHandle {
  const opts = typeof optionsOrMax === "number" ? { maxBursts: optionsOrMax } : optionsOrMax;
  const bursts = Math.max(1, Math.floor(positiveOr(opts.maxBursts, 8)));
  const dropsPerBurst = Math.max(16, Math.floor(positiveOr(opts.dropsPerBurst, 1500)));
  const puffsPerBurst = Math.max(4, Math.floor(positiveOr(opts.puffsPerBurst, 60)));
  const baseSeed = finiteOr(opts.seed, 17);
  const gravity = 9.8;
  const lerp = THREE.MathUtils.lerp;

  const mistQuadBase = new THREE.PlaneGeometry(1, 1);
  const mistGeo = new THREE.InstancedBufferGeometry();
  mistGeo.index = mistQuadBase.index ? mistQuadBase.index.clone() : null;
  mistGeo.setAttribute("position", mistQuadBase.getAttribute("position").clone());
  mistGeo.setAttribute("normal", mistQuadBase.getAttribute("normal").clone());
  mistGeo.setAttribute("uv", mistQuadBase.getAttribute("uv").clone());
  mistQuadBase.dispose();

  const totalPuffs = puffsPerBurst * bursts;
  mistGeo.instanceCount = totalPuffs;
  const mistRand = mulberry32(baseSeed + 54);
  const jet = new Float32Array(totalPuffs * 4);
  const look = new Float32Array(totalPuffs * 4);
  for (let i = 0; i < totalPuffs; i++) {
    jet.set(
      [
        mistRand() * 6.283,
        lerp(0.2, 1.6, mistRand()),
        lerp(0.6, 3.6, mistRand() ** 1.3),
        lerp(-1.2, 0.7, mistRand()),
      ],
      i * 4,
    );
    look.set(
      [
        Math.floor(i / puffsPerBurst),
        mistRand() * 0.16,
        mistRand() * 40,
        lerp(0.55, 1.1, mistRand()),
      ],
      i * 4,
    );
  }
  mistGeo.setAttribute("aJet", new THREE.InstancedBufferAttribute(jet, 4));
  mistGeo.setAttribute("aLook", new THREE.InstancedBufferAttribute(look, 4));

  const uBurst = Array.from({ length: bursts }, () => new THREE.Vector4(0, 0, -1, 0));
  const uAhead = Array.from({ length: bursts }, () => new THREE.Vector2());
  const mistMat = new THREE.ShaderMaterial({
    name: "Spray mist",
    transparent: true,
    depthWrite: false,
    uniforms: {
      uBurst: { value: uBurst },
      uAhead: { value: uAhead },
    },
    vertexShader: `
attribute vec4 aJet;
attribute vec4 aLook;
uniform vec4 uBurst[${bursts}];
uniform vec2 uAhead[${bursts}];
varying vec2 vP;
varying float vAge;
varying float vSeed;
varying float vY;
varying float vThin;
void main() {
  int b = int(aLook.x + 0.5);
  vec4 burst = uBurst[b];
  float age = burst.z - aLook.y;
  float life = 0.5 + 0.5 * fract(aLook.z * 7.3);
  vAge = age / life;
  vP = position.xy * 2.0;
  vSeed = aLook.z;
  vThin = min(burst.w, 1.0) * (0.45 + 0.75 * fract(aLook.z * 5.1));
  float t = max(age, 0.0);
  vec2 out2 = vec2(cos(aJet.x), sin(aJet.x));
  vec3 speed = vec3(out2.x * aJet.y, aJet.z, out2.y * aJet.y) * burst.w + vec3(uAhead[b].x, 0.0, uAhead[b].y) * 0.5;
  vec3 c = vec3(burst.x, 0.02, burst.y) + vec3(uAhead[b].x, 0.0, uAhead[b].y) * aJet.w + vec3(out2.x, 0.0, out2.y) * 0.24 + speed * t - vec3(0.0, 4.4 * t * t, 0.0);
  vec3 fall = speed - vec3(0.0, 8.8 * t, 0.0);
  vec2 along = normalize((viewMatrix * vec4(fall, 0.0)).xy + vec2(1e-4, 0.0));
  float size = aLook.w * (0.26 + 1.1 * t);
  vec2 q = along * position.y * size * (0.85 + 0.6 * fract(aLook.z * 3.7)) + vec2(along.y, -along.x) * position.x * size;
  vec4 view = viewMatrix * vec4(c, 1.0);
  view.xy += q;
  vY = (inverse(viewMatrix) * view).y;
  gl_Position = age < 0.0 || vAge > 1.0 || burst.w <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
}
`,
    fragmentShader: `
varying vec2 vP;
varying float vAge;
varying float vSeed;
varying float vY;
varying float vThin;
${BILLOW_NOISE_GLSL}
void main() {
  float r = length(vP);
  float body = pnFbm(vP * vec2(2.6, 1.9) + vSeed);
  float fine = pnFbm(vP * vec2(9.0, 7.0) + vSeed * 2.0);
  float a = (1.0 - smoothstep(0.15, 1.0, r + (body - 0.5) * 1.3)) * smoothstep(0.28 + 0.3 * vAge, 0.75, fine * 0.65 + body * 0.5);
  a *= smoothstep(0.0, 0.06, vAge) * pow(max(1.0 - vAge, 0.0), 1.3) * 0.75 * vThin * smoothstep(-0.02, 0.1, vY);
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(vec3(0.62, 0.72, 0.74), vec3(1.55, 1.5, 1.4), clamp(body * 0.9 + 0.3 * vP.y, 0.0, 1.0)), a);
}
`,
  });
  const mist = new THREE.Mesh(mistGeo, mistMat);
  mist.name = "Spray mist";
  mist.frustumCulled = false;
  mist.renderOrder = 5;

  const beadGeo = new THREE.SphereGeometry(1, 6, 5);
  const beadMat = new THREE.MeshStandardMaterial({
    name: "Spray",
    color: "#e9f2f0",
    roughness: 0.12,
    transparent: true,
    opacity: 0.72,
    envMapIntensity: 1.4,
  });
  const beads = new THREE.InstancedMesh(beadGeo, beadMat, dropsPerBurst * bursts);
  beads.name = "Spray beads";
  beads.frustumCulled = false;

  const group = new THREE.Group();
  group.name = "Spray";
  group.visible = false;
  group.add(beads, mist);

  const dropRand = mulberry32(baseSeed);
  const drops = Array.from({ length: dropsPerBurst * bursts }, () => {
    const big = dropRand() ** 4;
    return {
      out: lerp(0.25, 1.9, dropRand()),
      turn: dropRand() * TAU,
      up: lerp(0.8, 3.9, dropRand() ** 1.5),
      size: lerp(0.0018, 0.0095, big),
      delay: dropRand() * 0.22,
      ahead: lerp(-1.1, 0.5, dropRand()),
    };
  });

  const matrix = new THREE.Matrix4();
  const gone = new THREE.Matrix4().makeScale(1e-4, 1e-4, 1e-4);
  const up = new THREE.Vector3(0, 1, 0);
  const speed = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const turn = new THREE.Quaternion();

  const set = (list: readonly SprayBurst[]): void => {
    let seen = false;
    for (let b = 0; b < bursts; b++) {
      const burst = list[b];
      for (let i = 0; i < dropsPerBurst; i++) {
        const at = b * dropsPerBurst + i;
        const d = drops[at];
        const t = burst ? burst.age - d.delay : -1;
        const lift = burst ? d.up * burst.strength : 0;
        const y = lift * t - (gravity * 0.5) * t * t;
        if (!burst || t <= 0 || y < -0.02 || burst.strength <= 0) {
          beads.setMatrixAt(at, gone);
          continue;
        }
        seen = true;
        const out = d.out * burst.strength;
        speed.set(
          Math.cos(d.turn) * out + burst.dirX * 0.5,
          lift - gravity * t,
          Math.sin(d.turn) * out + burst.dirZ * 0.5,
        );
        const x = burst.x + burst.dirX * d.ahead + Math.cos(d.turn) * 0.22 + speed.x * t;
        const z = burst.z + burst.dirZ * d.ahead + Math.sin(d.turn) * 0.22 + speed.z * t;
        const speedLen = speed.length();
        const stretch = 1 + speedLen * 1.1;
        if (speedLen > 1e-6) {
          turn.setFromUnitVectors(up, speed.multiplyScalar(1 / speedLen));
        } else {
          turn.identity();
        }
        const shrink = 1 - 0.55 * Math.min(1, t / 0.7);
        pos.set(x, y, z);
        scale.set(d.size * shrink, d.size * stretch * shrink, d.size * shrink);
        beads.setMatrixAt(at, matrix.compose(pos, turn, scale));
      }
      uBurst[b].set(burst?.x ?? 0, burst?.z ?? 0, burst?.age ?? -1, burst?.strength ?? 0);
      uAhead[b].set(burst?.dirX ?? 0, burst?.dirZ ?? 0);
      seen ||= Boolean(burst && burst.age > 0 && burst.age < 1.6 && burst.strength > 0);
    }
    group.visible = seen;
    beads.instanceMatrix.needsUpdate = true;
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    beads.dispose();
    beadGeo.dispose();
    beadMat.dispose();
    mistGeo.dispose();
    mistMat.dispose();
  };

  return { group, mesh: group, beads, mist, set, dispose };
}

export interface MuzzleFlashOptions {
  readonly color?: THREE.ColorRepresentation;
  readonly lightRange?: number;
  readonly lightDecay?: number;
}

export interface MuzzleFlashHandle {
  readonly sprite: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly light: THREE.PointLight;
  readonly set: (
    muzzle: THREE.Vector3,
    way: THREE.Vector3,
    power: number,
    seed?: number,
    size?: number,
    spill?: number,
  ) => void;
  readonly dispose: () => void;
}

export function createMuzzleFlash(options: MuzzleFlashOptions = {}): MuzzleFlashHandle {
  const material = new THREE.ShaderMaterial({
    name: "Muzzle flash",
    vertexShader: `
uniform float uSize;
varying vec2 vAt;
void main() {
  vAt = position.xy * 2.0;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec2 rawUp = (modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xy;
  float upLen = length(rawUp);
  vec2 up = upLen > 1e-5 ? rawUp / upLen : vec2(0.0, 1.0);
  mv.xy += (vec2(up.y, -up.x) * position.x + up * (position.y + 0.12)) * uSize;
  mv.z += 0.03;
  gl_Position = projectionMatrix * mv;
}
`,
    fragmentShader: `
uniform float uPower;
uniform float uSeed;
varying vec2 vAt;
float mfHash(float n) { return fract(sin(n * 91.7 + uSeed * 37.3) * 43758.5453); }
void main() {
  float l = length(vAt);
  float a = atan(vAt.x, vAt.y);
  float spikes = 0.0;
  for (int i = 0; i < 6; i++) {
    float f = float(i);
    float dir = i == 0 ? 0.0 : (mfHash(f) - 0.5) * 5.4;
    float reach = i == 0 ? 0.95 : 0.3 + 0.35 * mfHash(f + 9.0);
    float d = atan(sin(a - dir), cos(a - dir));
    spikes += exp(-d * d * (i == 0 ? 60.0 : 40.0)) * (1.0 - smoothstep(0.0, reach, l));
  }
  float core = exp(-l * l * 38.0);
  float halo = exp(-l * l * 7.0) * 0.16;
  float v = core * 2.4 + spikes * 1.1 + halo;
  vec3 c = mix(vec3(1.0, 0.42, 0.1), vec3(1.0, 0.93, 0.74), clamp(v, 0.0, 1.0));
  float alpha = v * uPower * (1.0 - smoothstep(0.8, 1.0, l));
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(c * alpha * 4.0, 1.0);
}
`,
    uniforms: { uPower: { value: 0 }, uSeed: { value: 0 }, uSize: { value: 0.6 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const geometry = new THREE.PlaneGeometry(1, 1);
  const sprite = new THREE.Mesh(geometry, material);
  sprite.name = "Muzzle flash";
  sprite.frustumCulled = false;
  sprite.renderOrder = 7;
  sprite.visible = false;

  const light = new THREE.PointLight(
    options.color ?? "#ffc46a",
    0,
    positiveOr(options.lightRange, 9),
    finiteOr(options.lightDecay, 1.3),
  );
  light.name = "Muzzle light";

  const yAxis = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const lightOffset = new THREE.Vector3(0, 0, 0.25);

  const set = (
    muzzle: THREE.Vector3,
    way: THREE.Vector3,
    power: number,
    seed = 1,
    size = 0.6,
    spill = 1,
  ): void => {
    const p = Math.max(0, finiteOr(power, 0));
    const s = Math.max(0.01, finiteOr(size, 0.6));
    const sp = Math.max(0, finiteOr(spill, 1));
    sprite.visible = p > 0.01;
    sprite.position.copy(muzzle);
    dir.copy(way);
    if (dir.lengthSq() > 1e-10) dir.normalize();
    else dir.copy(yAxis);
    sprite.quaternion.setFromUnitVectors(yAxis, dir);
    material.uniforms.uPower.value = p;
    material.uniforms.uSeed.value = finiteOr(seed, 1);
    material.uniforms.uSize.value = s;
    light.position.copy(muzzle).addScaledVector(dir, 0.1).add(lightOffset);
    light.intensity = p * sp * 100 * s * s;
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    sprite.removeFromParent();
    light.removeFromParent();
    geometry.dispose();
    material.dispose();
  };

  return { sprite, light, set, dispose };
}

export const AIR_CUSHION_GLOW = {
  yellow: new THREE.Color(2.2, 1.72, 0.14),
  red: new THREE.Color(1.7, 0.17, 0.12),
  bar: new THREE.Color(3.2, 2.35, 0.3),
  hoop: new THREE.Color(3.4, 0.8, 0.62),
  air: new THREE.Color(1.9, 2.05, 2.2),
} as const;

export interface GlowStreak {
  a: THREE.Vector3;
  b: THREE.Vector3;
  r: number;
}

export interface GlowingStreaksHandle {
  readonly mesh: THREE.InstancedMesh;
  readonly halo: THREE.InstancedMesh;
  readonly set: (list: readonly GlowStreak[]) => void;
  readonly tint: (color: THREE.ColorRepresentation) => void;
  readonly dispose: () => void;
}

function createHaloShaderMaterial(
  name: string,
  color: THREE.Color,
  vertexShader: string,
  distanceExpr: string,
  spill = 0.32,
  over = false,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: `${name} halo`,
    vertexShader,
    fragmentShader: `varying vec3 vAt;
uniform vec3 uColor;
void main() {
  float d = ${distanceExpr};
  gl_FragColor = vec4(uColor * ${spill.toFixed(3)} * pow(max(0.0, 1.0 - d), 2.2), 1.0);
}`,
    uniforms: { uColor: { value: color.clone() } },
    transparent: true,
    depthWrite: false,
    depthTest: !over,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createGlowingStreaks(
  name: string,
  color: THREE.ColorRepresentation = AIR_CUSHION_GLOW.air,
  maxCount = 64,
  spill = 0.32,
  over = false,
): GlowingStreaksHandle {
  const most = Math.max(1, Math.floor(positiveOr(maxCount, 64)));
  const col = new THREE.Color(color);
  const capsule = new THREE.CapsuleGeometry(1, 0.0001, 5, 10);
  const p = capsule.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    p.setY(i, p.getY(i) > 0 ? 1 : 0);
  }
  const coreMat = new THREE.MeshBasicMaterial({ name, color: col, fog: false });
  const mesh = new THREE.InstancedMesh(capsule, coreMat, most);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;

  const haloVert = `varying vec3 vAt;
void main() {
  const float REACH = 6.0;
  vec3 a = (modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 b = (modelViewMatrix * instanceMatrix * vec4(0.0, 1.0, 0.0, 1.0)).xyz;
  float r = length(instanceMatrix[0].xyz) * REACH;
  vec3 diff = b - a;
  float diffLen = max(length(diff), 1e-5);
  vec3 way = diff / diffLen;
  vec3 mid = a + b;
  vec3 midNorm = length(mid) > 1e-5 ? normalize(mid) : vec3(0.0, 0.0, -1.0);
  vec3 cr = cross(way, midNorm);
  vec3 side = length(cr) > 1e-5 ? normalize(cr) : vec3(1.0, 0.0, 0.0);
  float end = position.y * 2.0;
  float safeR = max(r, 1e-5);
  vAt = vec3(position.x * 2.0, end > 0.0 ? diffLen / safeR + 1.0 : -1.0, diffLen / safeR);
  gl_Position = projectionMatrix * vec4((end > 0.0 ? b : a) + way * r * end + side * r * position.x * 2.0, 1.0);
}`;
  const plane = new THREE.PlaneGeometry(1, 1);
  const haloMat = createHaloShaderMaterial(
    name,
    col,
    haloVert,
    "length(vec2(vAt.x, max(0.0, max(-vAt.y, vAt.y - vAt.z))))",
    spill,
    over,
  );
  const halo = new THREE.InstancedMesh(plane, haloMat, most);
  halo.instanceMatrix = mesh.instanceMatrix;
  halo.frustumCulled = false;
  halo.renderOrder = 9;
  halo.name = `${name} halo`;
  halo.count = 0;
  mesh.add(halo);

  const m = new THREE.Matrix4();
  const way = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const sVec = new THREE.Vector3();

  const set = (list: readonly GlowStreak[]): void => {
    if (list.length > most) {
      throw new RangeError(`${name} holds ${most} streaks, got ${list.length}`);
    }
    for (let i = 0; i < list.length; i++) {
      const { a, b, r } = list[i];
      way.subVectors(b, a);
      const len = Math.max(way.length(), 1e-5);
      q.setFromUnitVectors(up, way.multiplyScalar(1 / len));
      sVec.set(r, len, r);
      mesh.setMatrixAt(i, m.compose(a, q, sVec));
    }
    mesh.count = list.length;
    halo.count = list.length;
    mesh.visible = list.length > 0;
    mesh.instanceMatrix.needsUpdate = true;
  };

  const tint = (nextColor: THREE.ColorRepresentation): void => {
    coreMat.color.set(nextColor);
    haloMat.uniforms.uColor.value.set(nextColor);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    mesh.dispose();
    halo.dispose();
    capsule.dispose();
    plane.dispose();
    coreMat.dispose();
    haloMat.dispose();
  };

  return { mesh, halo, set, tint, dispose };
}

export interface GlowingHoopHandle {
  readonly mesh: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>;
  readonly halo: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly tint: (color: THREE.ColorRepresentation) => void;
  readonly set: (
    radius: number,
    tube: number,
    centre?: THREE.Vector3,
    normal?: THREE.Vector3,
  ) => void;
  readonly dispose: () => void;
}

export function createGlowingHoop(
  name = "Air cushion hoop",
  color: THREE.ColorRepresentation = AIR_CUSHION_GLOW.air,
): GlowingHoopHandle {
  const turns = 96;
  const sides = 10;
  const col = new THREE.Color(color);
  const g = new THREE.TorusGeometry(1, 0.1, sides, turns).rotateX(Math.PI / 2);
  const coreMat = new THREE.MeshBasicMaterial({ name, color: col, fog: false });
  const mesh = new THREE.Mesh(g, coreMat);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.visible = false;

  const haloVert = `varying vec3 vAt;
uniform vec2 uHoop;
void main() {
  vec2 p = position.xy * 2.0 * (uHoop.x + uHoop.y);
  vAt = vec3(p, 0.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p.x, 0.0, p.y, 1.0);
}`;
  const haloMat = createHaloShaderMaterial(
    name,
    col,
    haloVert,
    "abs(length(vAt.xy) - uHoop.x) / max(uHoop.y, 1e-5)",
  );
  haloMat.uniforms.uHoop = { value: new THREE.Vector2() };
  haloMat.fragmentShader = `uniform vec2 uHoop;\n${haloMat.fragmentShader}`;
  const haloGeo = new THREE.PlaneGeometry(1, 1);
  const halo = new THREE.Mesh(haloGeo, haloMat);
  halo.name = `${name} halo`;
  halo.frustumCulled = false;
  halo.renderOrder = 9;
  mesh.add(halo);

  const up = new THREE.Vector3(0, 1, 0);
  const norm = new THREE.Vector3();

  const tint = (nextColor: THREE.ColorRepresentation): void => {
    haloMat.uniforms.uColor.value.set(nextColor);
    coreMat.color.set(nextColor);
  };

  const set = (
    radius: number,
    tube: number,
    centre?: THREE.Vector3,
    normal?: THREE.Vector3,
  ): void => {
    mesh.visible = radius > 0.0005 && tube > 0;
    if (!mesh.visible) return;
    haloMat.uniforms.uHoop.value.set(radius, tube * 5);
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    let idx = 0;
    for (let j = 0; j <= sides; j++) {
      for (let k = 0; k <= turns; k++) {
        const u = (k / turns) * TAU;
        const v = (j / sides) * TAU;
        const r = radius + tube * Math.cos(v);
        p.setXYZ(idx++, r * Math.cos(u), tube * 0.5 * Math.sin(v), r * Math.sin(u));
      }
    }
    p.needsUpdate = true;
    if (centre) mesh.position.copy(centre);
    if (normal && normal.lengthSq() > 1e-10) {
      norm.copy(normal).normalize();
      mesh.quaternion.setFromUnitVectors(up, norm);
    }
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    g.dispose();
    haloGeo.dispose();
    coreMat.dispose();
    haloMat.dispose();
  };

  return { mesh, halo, tint, set, dispose };
}

export function popInEnvelope(t: number, from: number, len = 0.16): number {
  const safeLen = Math.max(1e-5, finiteOr(len, 0.16));
  const u = clamp((t - from) / safeLen, 0, 1);
  return u <= 0 ? 0 : 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2;
}

export interface AirCushionOptions {
  readonly name?: string;
  readonly color?: THREE.ColorRepresentation;
  readonly maxStreaks?: number;
  readonly spill?: number;
}

export interface AirCushionHandle {
  readonly group: THREE.Group;
  readonly hoop: GlowingHoopHandle;
  readonly streaks: GlowingStreaksHandle;
  readonly update: (
    t: number,
    centre: THREE.Vector3,
    normal?: THREE.Vector3,
    options?: {
      readonly radius?: number;
      readonly tube?: number;
      readonly streakCount?: number;
      readonly streakLength?: number;
      readonly streakRadius?: number;
      readonly startTime?: number;
      readonly duration?: number;
    },
  ) => void;
  readonly dispose: () => void;
}

export function createAirCushion(options: AirCushionOptions = {}): AirCushionHandle {
  const name = options.name ?? "Air cushion";
  const color = options.color ?? AIR_CUSHION_GLOW.air;
  const maxStreaks = Math.max(1, Math.floor(positiveOr(options.maxStreaks, 32)));
  const hoop = createGlowingHoop(`${name} hoop`, color);
  const streaks = createGlowingStreaks(
    `${name} streaks`,
    color,
    maxStreaks,
    finiteOr(options.spill, 0.32),
  );
  const group = new THREE.Group();
  group.name = name;
  group.add(hoop.mesh, streaks.mesh);

  const nAxis = new THREE.Vector3(0, 1, 0);
  const tangentU = new THREE.Vector3();
  const tangentV = new THREE.Vector3();
  const refVec = new THREE.Vector3();
  const streakPool: GlowStreak[] = Array.from({ length: maxStreaks }, () => ({
    a: new THREE.Vector3(),
    b: new THREE.Vector3(),
    r: 0.01,
  }));

  const update: AirCushionHandle["update"] = (t, centre, normal, opts = {}) => {
    const duration = Math.max(1e-4, finiteOr(opts.duration, 0.5));
    const startTime = finiteOr(opts.startTime, 0);
    const u = clamp((t - startTime) / duration, 0, 1);
    const pop = popInEnvelope(t, startTime, Math.min(0.16, duration * 0.4));
    const fade = u <= 0 ? 0 : Math.pow(1 - u, 1.4);
    const radius = Math.max(0.05, finiteOr(opts.radius, 1.2)) * (0.35 + 0.65 * pop);
    const tube = Math.max(0.002, finiteOr(opts.tube, 0.025)) * fade;
    if (normal && normal.lengthSq() > 1e-10) nAxis.copy(normal).normalize();
    else nAxis.set(0, 1, 0);
    hoop.set(radius, tube, centre, nAxis);

    const count = Math.min(maxStreaks, Math.max(0, Math.floor(finiteOr(opts.streakCount, 12))));
    if (count === 0 || fade <= 0.005) {
      streaks.set([]);
      return;
    }
    refVec.set(Math.abs(nAxis.x) > 0.9 ? 0 : 1, Math.abs(nAxis.x) > 0.9 ? 1 : 0, 0);
    tangentU.crossVectors(nAxis, refVec).normalize();
    tangentV.crossVectors(nAxis, tangentU).normalize();
    const len = Math.max(0.02, finiteOr(opts.streakLength, 0.45)) * (0.4 + 0.6 * u);
    const r = Math.max(0.001, finiteOr(opts.streakRadius, 0.008)) * fade;
    const active: GlowStreak[] = [];
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * TAU;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const item = streakPool[i];
      item.a
        .copy(centre)
        .addScaledVector(tangentU, ca * radius)
        .addScaledVector(tangentV, sa * radius);
      item.b
        .copy(item.a)
        .addScaledVector(tangentU, ca * len)
        .addScaledVector(tangentV, sa * len);
      item.r = r;
      active.push(item);
    }
    streaks.set(active);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    hoop.dispose();
    streaks.dispose();
  };

  return { group, hoop, streaks, update, dispose };
}

export interface DepthSnowOptions {
  count?: number;
  bounds?: readonly [number, number, number];
  depthRange?: readonly [number, number];
  focusDistance?: number;
  wind?: number;
  fallSpeed?: number;
  shutterSeconds?: number;
  radianceScale?: number;
  amount?: number;
  night?: number;
  zoom?: number;
  resolution?: readonly [number, number];
  seed?: number;
}

export interface DepthSnowHandle {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  uniforms: Record<string, THREE.IUniform>;
  update: (t: number, camera?: THREE.Camera) => void;
  setFocus: (meters: number) => void;
  setWind: (wind: number) => void;
  setIntensity: (amount: number) => void;
  setResolution: (width: number, height: number) => void;
  dispose: () => void;
}

const DEPTH_SNOW_VERT = `
uniform float uTime;
uniform float uTravel;
uniform float uWind;
uniform float uFallSpeed;
uniform float uShutter;
uniform float uScale;
uniform float uFocusDistance;
uniform vec2 uResolution;
uniform vec3 uBounds;
uniform vec2 uDepthRange;
uniform vec3 uCenter;
uniform int uUseWorldWrap;

in vec4 aSeed;
in vec4 aGrain;

out vec2 vCrystal;
out vec2 vTrail;
out float vCoc;
out vec4 vSurface;

vec3 wrapBox(vec3 p, vec3 center, vec3 bounds) {
  return center + (mod(p - center + bounds * 0.5, bounds) - bounds * 0.5);
}

void main() {
  float rate = 0.82 + aSeed.w * 1.87;
  float phase = aGrain.z + uTime * rate;
  float lift = phase * 1.63 + aSeed.y * 18.0;
  float eddy = 0.77 * uTime + aSeed.x * 12.0 + aSeed.z * 8.0;

  float depthSpan = max(uDepthRange.y - uDepthRange.x, 1.0);
  float depth = uDepthRange.y - depthSpan * aSeed.z + 0.16 * sin(0.48 * lift);
  float proximity = 1.0 - smoothstep(uDepthRange.x, uDepthRange.y, depth);

  float radius = max(0.78, uResolution.y * uScale * aGrain.x * mix(0.82, 1.42, proximity));
  float speed = (0.064 + 0.092 * aSeed.w) * (0.88 + 0.47 * proximity) * uFallSpeed;
  float drift = (0.064 + 0.082 * proximity + 0.033 * aSeed.w) * aGrain.w;
  float flutter = 0.018 + 0.032 * aSeed.z;

  vec2 unwrappedScreen = vec2(
    aSeed.x - uTravel * drift + flutter * sin(phase) + 0.035 * cos(eddy),
    aSeed.y - uTime * speed + 0.009 * cos(lift) + 0.013 * sin(eddy)
  );
  vec2 screenVelNorm = vec2(
    -uWind * drift + flutter * rate * cos(phase) - 0.035 * 0.77 * sin(eddy),
    -speed - 0.009 * 1.63 * rate * sin(lift) + 0.013 * 0.77 * cos(eddy)
  );

  vec4 projected;
  vec2 velocityPx;
  float viewDepth;

  if (uUseWorldWrap == 1) {
    vec3 worldBase = (aSeed.xyz - 0.5) * uBounds;
    vec3 worldUnwrapped = worldBase + vec3(
      -uTravel * drift * uBounds.x + (flutter * sin(phase) + 0.035 * cos(eddy)) * 3.2,
      -uTime * speed * uBounds.y + (0.009 * cos(lift) + 0.013 * sin(eddy)) * 2.0,
      0.28 * cos(eddy * 0.9 + aSeed.y * 6.28318)
    );
    vec3 worldPos = wrapBox(worldUnwrapped, uCenter, uBounds);
    vec3 worldVel = vec3(
      -uWind * drift * uBounds.x + (flutter * rate * cos(phase) - 0.035 * 0.77 * sin(eddy)) * 3.2,
      -speed * uBounds.y + (-0.009 * 1.63 * rate * sin(lift) + 0.013 * 0.77 * cos(eddy)) * 2.0,
      -0.28 * 0.9 * 0.77 * sin(eddy * 0.9 + aSeed.y * 6.28318)
    );
    vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
    viewDepth = -mvPos.z;
    if (viewDepth <= 0.2) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vCrystal = vec2(0.0);
      vTrail = vec2(0.0);
      vCoc = 0.0;
      vSurface = vec4(0.0);
      return;
    }
    projected = projectionMatrix * mvPos;
    vec4 mvNext = viewMatrix * vec4(worldPos + worldVel * max(uShutter, 1e-4), 1.0);
    mvNext.z = min(mvNext.z, -0.05);
    vec4 nextProj = projectionMatrix * mvNext;
    vec2 ndc0 = projected.xy / max(abs(projected.w), 1e-4);
    vec2 ndc1 = nextProj.xy / max(abs(nextProj.w), 1e-4);
    velocityPx = ((ndc1 - ndc0) * 0.5 * uResolution) / max(uShutter, 1e-4);
  } else {
    vec2 wrapped = fract(unwrappedScreen);
    viewDepth = depth;
    projected = projectionMatrix * vec4(0.0, 0.0, -depth, 1.0);
    projected.xy = ((wrapped * 2.0 - 1.0) * 1.08) * projected.w;
    velocityPx = screenVelNorm * uResolution * 1.08;
  }

  float velLen = length(velocityPx);
  vec2 direction = velLen > 1e-4 ? velocityPx / velLen : vec2(0.0, -1.0);
  vec2 side = vec2(direction.y, -direction.x);
  float exposure = min(velLen * uShutter, 6.3 * radius);
  float spin = aSeed.y * 31.0 + uTime * (0.5 + 1.24 * aSeed.x) * (aSeed.x < 0.5 ? -1.0 : 1.0) + 0.33 * sin(lift);
  mat2 tilt = mat2(cos(spin), -sin(spin), sin(spin), cos(spin));

  float distanceToFocus = uFocusDistance - viewDepth;
  float blur = uResolution.y * uScale * (
    0.0045 * smoothstep(0.45, 2.52, distanceToFocus)
    + 0.00112 * smoothstep(1.1, 5.7, -distanceToFocus)
  );
  vCoc = blur / radius;
  float extent = radius * 1.52 + blur + 0.8;
  vec2 offset = side * position.x * extent + direction * position.y * (extent + 0.5 * exposure);
  vCrystal = tilt * offset / radius;
  vTrail = tilt * direction * exposure / radius;

  gl_Position = vec4(projected.xy + (2.0 * offset / max(uResolution, vec2(1.0))) * projected.w, projected.zw);
  float opacity = aGrain.y * (0.67 + 0.33 * abs(sin(phase))) / sqrt(1.0 + 1.6 * vCoc * vCoc);
  vSurface = vec4(0.16 + 0.52 / radius, 0.42 + 0.43 * abs(cos(lift)), aSeed.x, opacity);
}
`;

const DEPTH_SNOW_FRAG = `
precision highp float;

uniform float uAmount;
uniform float uNight;
uniform float uRadianceScale;

in vec2 vCrystal;
in vec2 vTrail;
in float vCoc;
in vec4 vSurface;
out vec4 fragColor;

float hexPlate(vec2 p) {
  p = abs(p);
  return max(p.y, dot(p, vec2(0.866025, 0.5)));
}

float flakeSample(vec2 p) {
  float aperture = mix(length(p), hexPlate(p), 0.35) / (0.82 + vCoc);
  float bokeh = (1.0 - smoothstep(0.18, 1.04, aperture)) * 0.69;
  if (vCoc >= 1.55) return bokeh;
  p.y /= max(vSurface.y, 0.1);
  float a = hexPlate(p) - 0.77;
  float b = hexPlate(p.yx - vec2(0.29, 0.68)) - 0.27 - 0.27 * vSurface.z;
  float c = hexPlate(p - vec2(-0.54, -0.42)) - 0.42 + 0.21 * vSurface.z;
  float d = min(a, min(b, c));
  float edge = vSurface.x + 0.55 * vCoc;
  return mix(1.0 - smoothstep(-edge, edge, d), bokeh, smoothstep(0.42, 1.55, vCoc));
}

void main() {
  if (vSurface.w <= 0.001 || uAmount <= 0.001) discard;
  float coverage = 0.0;
  for (int i = 0; i < 9; i++) {
    float t = (float(i) - 4.0) * 0.125;
    coverage += flakeSample(vCrystal - t * vTrail) * (1.0 + 0.61 * t - 2.8 * t * t);
  }
  float alpha = (coverage / 6.375) * vSurface.w * uAmount;
  if (alpha < 0.002) discard;
  vec3 ice = mix(vec3(3.7, 4.1, 4.65), vec3(1.55, 2.34, 3.55), clamp(uNight, 0.0, 1.0)) * uRadianceScale;
  fragColor = vec4(ice, clamp(alpha, 0.0, 1.0));
}
`;

export function createDepthSnowField(opts: DepthSnowOptions = {}): DepthSnowHandle {
  const maxCount = clamp(Math.round(positiveOr(opts.count, 1450)), 16, 20000);
  const seedInit = Math.round(finiteOr(opts.seed, 57));
  const rand = mulberry32(seedInit);
  const depthMin = positiveOr(opts.depthRange?.[0], 4.0);
  const depthMax = Math.max(depthMin + 1, positiveOr(opts.depthRange?.[1], 12.4));
  const resW = positiveOr(opts.resolution?.[0], 1920);
  const resH = positiveOr(opts.resolution?.[1], 1080);

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
  );
  geo.setIndex([0, 1, 2, 0, 2, 3]);

  const seeds = new Float32Array(maxCount * 4);
  const grains = new Float32Array(maxCount * 4);
  for (let i = 0; i < maxCount; i++) {
    const o = i * 4;
    seeds[o] = rand();
    seeds[o + 1] = rand();
    seeds[o + 2] = rand();
    seeds[o + 3] = rand();

    grains[o] = 0.00061 + 0.00106 * Math.pow(rand(), 1.65);
    grains[o + 1] = 0.14 + 0.58 * Math.pow(rand(), 1.22);
    grains[o + 2] = rand() * TAU;
    grains[o + 3] = 0.55 + rand() * 0.9;
  }
  geo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 4));
  geo.setAttribute("aGrain", new THREE.InstancedBufferAttribute(grains, 4));

  const initialWind = finiteOr(opts.wind, 0.65);
  const initialAmount = clamp(finiteOr(opts.amount, 1), 0, 1);
  const computeCount = (w: number, h: number, windVal: number): number => {
    const areaFactor = clamp(Math.sqrt((w * h) / (2560 * 1440)), 0.5, 1.4);
    return Math.min(maxCount, Math.round(maxCount * 0.57 * areaFactor * (0.74 + 0.24 * Math.abs(windVal))));
  };
  geo.instanceCount = computeCount(resW, resH, initialWind);

  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uTravel: { value: 0 },
    uWind: { value: initialWind },
    uFallSpeed: { value: positiveOr(opts.fallSpeed, 1.0) },
    uShutter: { value: Math.max(0, finiteOr(opts.shutterSeconds, 0.036)) },
    uScale: { value: 1 - 0.4 * clamp(finiteOr(opts.zoom, 0), 0, 1) },
    uFocusDistance: { value: positiveOr(opts.focusDistance, 6.5) },
    uResolution: { value: new THREE.Vector2(resW, resH) },
    uBounds: {
      value: new THREE.Vector3(
        positiveOr(opts.bounds?.[0], 22),
        positiveOr(opts.bounds?.[1], 14),
        positiveOr(opts.bounds?.[2], 22),
      ),
    },
    uDepthRange: { value: new THREE.Vector2(depthMin, depthMax) },
    uCenter: { value: new THREE.Vector3(0, 0, 0) },
    uUseWorldWrap: { value: opts.bounds ? 1 : 0 },
    uAmount: { value: initialAmount },
    uNight: { value: clamp(finiteOr(opts.night, 0), 0, 1) },
    uRadianceScale: { value: Math.max(0, finiteOr(opts.radianceScale, 0.55)) },
  };

  const material = new THREE.ShaderMaterial({
    name: "depth-snow-field",
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: DEPTH_SNOW_VERT,
    fragmentShader: DEPTH_SNOW_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = "depth-snow-field";
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  mesh.visible = initialAmount > 0.001;

  const camForward = new THREE.Vector3();
  const camPos = new THREE.Vector3();

  const update = (t: number, camera?: THREE.Camera): void => {
    const time = Number.isFinite(t) ? t : 0;
    const windVal = uniforms.uWind.value as number;
    uniforms.uTime.value = time;
    uniforms.uTravel.value = windVal * time;
    if (camera) {
      camera.updateWorldMatrix(true, false);
      camera.getWorldPosition(camPos);
      camera.getWorldDirection(camForward);
      const ahead = (uniforms.uBounds.value as THREE.Vector3).z * 0.45;
      (uniforms.uCenter.value as THREE.Vector3)
        .copy(camPos)
        .addScaledVector(camForward, ahead);
      if (opts.bounds === undefined) {
        uniforms.uUseWorldWrap.value = (camera as THREE.PerspectiveCamera).isPerspectiveCamera ? 1 : 0;
      }
    }
  };

  const setFocus = (meters: number): void => {
    if (Number.isFinite(meters) && meters > 0.05) {
      uniforms.uFocusDistance.value = meters;
    }
  };

  const setWind = (wind: number): void => {
    if (!Number.isFinite(wind)) return;
    uniforms.uWind.value = wind;
    const res = uniforms.uResolution.value as THREE.Vector2;
    geo.instanceCount = computeCount(res.x, res.y, wind);
  };

  const setIntensity = (amount: number): void => {
    if (!Number.isFinite(amount)) return;
    const clamped = clamp(amount, 0, 1);
    uniforms.uAmount.value = clamped;
    mesh.visible = clamped > 0.001;
  };

  const setResolution = (width: number, height: number): void => {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    (uniforms.uResolution.value as THREE.Vector2).set(width, height);
    geo.instanceCount = computeCount(width, height, uniforms.uWind.value as number);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geo.dispose();
    material.dispose();
  };

  return { mesh, material, uniforms, update, setFocus, setWind, setIntensity, setResolution, dispose };
}

export interface FallingLeavesOptions {
  count?: number;
  spread?: number;
  ahead?: number;
  farWrap?: number;
  heightSpan?: number;
  leafSize?: number;
  wind?: readonly [number, number, number];
  palette?: readonly THREE.ColorRepresentation[];
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  resolution?: readonly [number, number];
  roofBoxes?: readonly (THREE.Box3 | RainRoofBoxInput)[];
  seed?: number;
}

export interface FallingLeavesHandle {
  mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  material: THREE.MeshStandardMaterial;
  readonly bandArea: number;
  readonly densityPerSqM: number;
  update: (t: number, camera?: THREE.Camera) => void;
  setIntensity: (v: number) => void;
  setResolution: (width: number, height: number) => void;
  setRoofBoxes: (boxes: readonly (THREE.Box3 | RainRoofBoxInput)[]) => void;
  dispose: () => void;
}

const DEFAULT_LEAF_PALETTE = [
  0xa41a14,
  0xc62c1a,
  0xb0221e,
  0xd44a1c,
  0x961618,
  0xc46022,
  0x82141a,
] as const;

export function guardAgxRedEmissive(color: THREE.ColorRepresentation): THREE.Color {
  const c = new THREE.Color(color);
  if (c.r > c.g * 1.4 && c.r > c.b * 1.4) {
    c.g = Math.min(c.g, 0.008);
    c.b = 0;
  }
  return c;
}

export function createFallingLeavesField(opts: FallingLeavesOptions = {}): FallingLeavesHandle {
  const authoredCount = clamp(Math.round(positiveOr(opts.count, 260)), 1, 20000);
  const spread = positiveOr(opts.spread, 12);
  const ahead = finiteOr(opts.ahead, 11);
  const farWrap = Math.max(spread * 1.5, positiveOr(opts.farWrap, 30));
  const heightSpan = positiveOr(opts.heightSpan, 26);
  const leafSize = positiveOr(opts.leafSize, 0.4);
  const windX = finiteOr(opts.wind?.[0], 0.35);
  const windY = finiteOr(opts.wind?.[1], 0);
  const windZ = finiteOr(opts.wind?.[2], 0.15);
  const seedInit = Math.round(finiteOr(opts.seed, 404));
  const resW = positiveOr(opts.resolution?.[0], 1920);
  const resH = positiveOr(opts.resolution?.[1], 1080);

  const areaFactor = (w: number, h: number): number =>
    clamp(Math.sqrt((w * h) / (1440 * 900)), 0.5, 1.3);
  const maxPool = Math.max(authoredCount, Math.round(authoredCount * 1.3));
  let intensityScale = 1;
  let curW = resW;
  let curH = resH;

  const palette = (opts.palette && opts.palette.length > 0 ? opts.palette : DEFAULT_LEAF_PALETTE).map(
    (c) => new THREE.Color(c),
  );
  const emissiveCol =
    opts.emissive !== undefined ? guardAgxRedEmissive(opts.emissive) : new THREE.Color(0x780200);
  const spriteLease = buildParticleSpriteTexture("leaf", 64, seedInit);
  let material: THREE.MeshStandardMaterial | null = null;
  let hookHandle: ReturnType<typeof addMaterialHook> | null = null;
  let geometry: THREE.PlaneGeometry | null = null;
  let mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  try {
    material = new THREE.MeshStandardMaterial({
      name: "falling-leaves-pbr",
      map: spriteLease.texture,
      alphaTest: 0.42,
      transparent: false,
      depthWrite: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0,
      emissive: emissiveCol,
      emissiveIntensity: Math.max(0, finiteOr(opts.emissiveIntensity, 0)),
    });

    hookHandle = addMaterialHook(material, {
      id: "falling-leaves-dual-face",
      key: "falling-leaves-dual-face",
      onBeforeCompile(shader) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <color_fragment>",
          `#include <color_fragment>
if (!gl_FrontFacing) {
  diffuseColor.rgb = diffuseColor.rgb * 0.82 + vec3(46.0 / 255.0);
}`,
        );
      },
    });

    geometry = new THREE.PlaneGeometry(leafSize, leafSize);
    mesh = new THREE.InstancedMesh(geometry, material, maxPool);
  } catch (err) {
    geometry?.dispose();
    hookHandle?.dispose();
    material?.dispose();
    spriteLease.release();
    throw err;
  }
  mesh.name = "falling-leaves";
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 5;

  const rand = mulberry32(seedInit);
  const baseX = new Float32Array(maxPool);
  const baseY = new Float32Array(maxPool);
  const baseZ = new Float32Array(maxPool);
  const fallSpeed = new Float32Array(maxPool);
  const spin0 = new Float32Array(maxPool);
  const spinSpeed = new Float32Array(maxPool);
  const roll0 = new Float32Array(maxPool);
  const rollSpeed = new Float32Array(maxPool);
  const slip = new Float32Array(maxPool);
  const drag = new Float32Array(maxPool);
  const scaleMul = new Float32Array(maxPool);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < maxPool; i++) {
    const a = rand() * TAU;
    const r = Math.sqrt(rand()) * spread;
    baseX[i] = Math.cos(a) * r;
    baseZ[i] = Math.sin(a) * r;
    baseY[i] = rand() * heightSpan;
    fallSpeed[i] = 0.5 + rand() * 0.9;
    spin0[i] = rand() * TAU;
    const spSign = rand() < 0.5 ? -1 : 1;
    spinSpeed[i] = (0.5 + rand() * 2.1) * spSign;
    roll0[i] = rand() * TAU;
    rollSpeed[i] = (rand() - 0.5) * 1.8;
    slip[i] = 0.35 + rand() * 0.95;
    drag[i] = 0.7 + rand() * 0.6;
    scaleMul[i] = 0.55 + rand() * 0.9;

    const basePal = palette[i % palette.length]!;
    tmpColor.copy(basePal).offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.12, (rand() - 0.5) * 0.06);
    mesh.setColorAt(i, tmpColor);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const roofs: THREE.Box3[] = [];
  const setRoofBoxes = (boxes: readonly (THREE.Box3 | RainRoofBoxInput)[]): void => {
    roofs.length = 0;
    for (const b of boxes) {
      if (b instanceof THREE.Box3) {
        roofs.push(b.clone());
      } else {
        roofs.push(
          new THREE.Box3(
            toVec3FromInput(b.min, [0, 0, 0]),
            toVec3FromInput(b.max, [0, 0, 0]),
          ),
        );
      }
    }
  };
  if (opts.roofBoxes) setRoofBoxes(opts.roofBoxes);

  const syncCount = (): void => {
    const target = Math.min(maxPool, Math.round(authoredCount * areaFactor(curW, curH) * intensityScale));
    mesh.count = Math.max(0, target);
    mesh.visible = mesh.count > 0;
  };
  syncCount();

  const camPos = new THREE.Vector3();
  const camFwd = new THREE.Vector3(0, 0, -1);
  const dummyPos = new THREE.Vector3();
  const dummyEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const dummyQuat = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();
  const dummyMatrix = new THREE.Matrix4();

  const update = (t: number, camera?: THREE.Camera): void => {
    const time = Number.isFinite(t) ? t : 0;
    let centerX = 0;
    let centerY = 0;
    let centerZ = ahead;
    if (camera) {
      camera.updateWorldMatrix(true, false);
      camera.getWorldPosition(camPos);
      camera.getWorldDirection(camFwd);
      camFwd.y = 0;
      if (camFwd.lengthSq() < 1e-6) camFwd.set(0, 0, -1);
      else camFwd.normalize();
      centerX = camPos.x + camFwd.x * ahead;
      centerY = camPos.y;
      centerZ = camPos.z + camFwd.z * ahead;
    }

    const active = mesh.count;
    for (let i = 0; i < active; i++) {
      const fall = fallSpeed[i]!;
      const om = spinSpeed[i]!;
      const spinAngle = spin0[i]! + om * time;
      const rollAngle = roll0[i]! + rollSpeed[i]! * time;

      const lateralSlip = -(slip[i]! / om) * Math.cos(spinAngle);
      const yUnwrapped = baseY[i]! - (fall - windY) * time;
      const relY = wrapCentered(yUnwrapped - (centerY + 3.0), heightSpan);
      const cycle = Math.floor((yUnwrapped - (centerY + 3.0) + heightSpan * 0.5) / heightSpan);
      const cycleShiftX = (hash01(seedInit, i, cycle) - 0.5) * spread * 0.4;
      const cycleShiftZ = (hash01(seedInit + 79, i, cycle) - 0.5) * spread * 0.4;

      const wy = centerY + 3.0 + relY;
      const rawX = baseX[i]! + cycleShiftX + windX * drag[i]! * time + lateralSlip;
      const rawZ = baseZ[i]! + cycleShiftZ + windZ * drag[i]! * time + Math.sin(spinAngle) * slip[i]! * 0.35;
      const wx = centerX + wrapCentered(rawX - centerX, farWrap * 2);
      const wz = centerZ + wrapCentered(rawZ - centerZ, farWrap * 2);

      let occluded = false;
      for (let r = 0; r < roofs.length; r++) {
        const box = roofs[r]!;
        if (
          wx >= box.min.x &&
          wx <= box.max.x &&
          wy >= box.min.y &&
          wy <= box.max.y &&
          wz >= box.min.z &&
          wz <= box.max.z
        ) {
          occluded = true;
          break;
        }
      }

      if (occluded) {
        dummyScale.set(0, 0, 0);
        dummyQuat.identity();
      } else {
        dummyEuler.set(rollAngle, spinAngle, Math.sin(spinAngle) * 0.55, "YXZ");
        dummyQuat.setFromEuler(dummyEuler);
        dummyScale.setScalar(scaleMul[i]!);
      }

      dummyPos.set(wx, wy, wz);
      dummyMatrix.compose(dummyPos, dummyQuat, dummyScale);
      mesh.setMatrixAt(i, dummyMatrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  update(0);

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    intensityScale = clamp(v, 0, 1);
    syncCount();
  };

  const setResolution = (width: number, height: number): void => {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    curW = width;
    curH = height;
    syncCount();
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
    hookHandle.dispose();
    material.dispose();
    spriteLease.release();
  };

  const bandArea = Math.PI * spread * spread;
  return {
    mesh,
    material,
    bandArea,
    get densityPerSqM() {
      return mesh.count / bandArea;
    },
    update,
    setIntensity,
    setResolution,
    setRoofBoxes,
    dispose,
  };
}

export interface SurfaceDissolveOptions {
  count?: number;
  brushPos?: Vec3Input;
  amount?: number;
  pointSize?: number;
  pixelRatio?: number;
  color?: THREE.ColorRepresentation;
  edgeColor?: THREE.ColorRepresentation;
  hotColor?: THREE.ColorRepresentation;
  attach?: boolean;
  seed?: number;
}

export interface SurfaceDissolveHandle {
  points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly sampleCount: number;
  readonly totalArea: number;
  update: (amount: number, brushPos?: Vec3Input, t?: number) => void;
  setPixelRatio: (dpr: number) => void;
  dispose: () => void;
}

const SURFACE_EROSION_GLSL = `
uniform vec3 uDissolveBrush;
uniform float uDissolveAmount;
float dissolveErosion(vec3 p) {
  float grain = 0.038 * sin(dot(p, vec3(19.0, 11.0, 9.0)))
              + 0.023 * cos(dot(p, vec3(-14.0, 29.0, 23.0)));
  return clamp(0.08 + distance(p, uDissolveBrush) * 0.69 + grain, 0.04, 1.5);
}
`;

let surfaceDissolveSeq = 0;

export function createSurfaceDissolve(
  mesh: THREE.Mesh,
  opts: SurfaceDissolveOptions = {},
): SurfaceDissolveHandle {
  const dissolveId = `surface-dissolve-${++surfaceDissolveSeq}`;
  const count = clamp(Math.round(positiveOr(opts.count, 16000)), 64, 100000);
  const seedInit = Math.round(finiteOr(opts.seed, 722));
  const rand = mulberry32(seedInit);

  const srcGeo = mesh.geometry;
  const posAttr = srcGeo.getAttribute("position");
  if (!posAttr) {
    throw new Error("createSurfaceDissolve: mesh.geometry must have a position attribute");
  }
  const normAttr = srcGeo.getAttribute("normal");
  const idxAttr = srcGeo.getIndex();

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const na = new THREE.Vector3();
  const nb = new THREE.Vector3();
  const nc = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const tri = new THREE.Triangle(a, b, c);

  const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
  if (triCount <= 0) {
    throw new Error("createSurfaceDissolve: mesh.geometry has no triangles");
  }

  const cumulativeAreas = new Float64Array(triCount);
  let totalArea = 0;
  for (let i = 0; i < triCount; i++) {
    const i0 = idxAttr ? idxAttr.getX(i * 3) : i * 3;
    const i1 = idxAttr ? idxAttr.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(i * 3 + 2) : i * 3 + 2;
    a.fromBufferAttribute(posAttr, i0);
    b.fromBufferAttribute(posAttr, i1);
    c.fromBufferAttribute(posAttr, i2);
    totalArea += tri.getArea();
    cumulativeAreas[i] = totalArea;
  }
  const safeTotalArea = Math.max(totalArea, 1e-8);

  const homes = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const seeds = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const pick = rand() * safeTotalArea;
    let lo = 0;
    let hi = triCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cumulativeAreas[mid]! < pick) lo = mid + 1;
      else hi = mid;
    }

    const i0 = idxAttr ? idxAttr.getX(lo * 3) : lo * 3;
    const i1 = idxAttr ? idxAttr.getX(lo * 3 + 1) : lo * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(lo * 3 + 2) : lo * 3 + 2;

    a.fromBufferAttribute(posAttr, i0);
    b.fromBufferAttribute(posAttr, i1);
    c.fromBufferAttribute(posAttr, i2);

    if (normAttr) {
      na.fromBufferAttribute(normAttr, i0);
      nb.fromBufferAttribute(normAttr, i1);
      nc.fromBufferAttribute(normAttr, i2);
    } else {
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      faceN.crossVectors(ab, ac).normalize();
      na.copy(faceN);
      nb.copy(faceN);
      nc.copy(faceN);
    }

    const u = Math.sqrt(rand());
    const v = rand();
    const w0 = 1 - u;
    const w1 = u * (1 - v);
    const w2 = u * v;

    const o = i * 3;
    homes[o] = a.x * w0 + b.x * w1 + c.x * w2;
    homes[o + 1] = a.y * w0 + b.y * w1 + c.y * w2;
    homes[o + 2] = a.z * w0 + b.z * w1 + c.z * w2;

    const nx = na.x * w0 + nb.x * w1 + nc.x * w2;
    const ny = na.y * w0 + nb.y * w1 + nc.y * w2;
    const nz = na.z * w0 + nb.z * w1 + nc.z * w2;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    normals[o] = nx / nLen;
    normals[o + 1] = ny / nLen;
    normals[o + 2] = nz / nLen;

    seeds[i] = rand();
  }

  const cloud = new THREE.BufferGeometry();
  cloud.setAttribute("position", new THREE.BufferAttribute(homes, 3));
  cloud.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  cloud.setAttribute("aDissolveSeed", new THREE.BufferAttribute(seeds, 1));

  const sharedUniforms = {
    uDissolveBrush: { value: toVec3FromInput(opts.brushPos, [0, 0, 0]) },
    uDissolveAmount: { value: clamp(finiteOr(opts.amount, 0), 0, 2) },
  };

  const dissolveHook = {
    id: dissolveId,
    key: "surface-dissolve-v1",
    uniforms: sharedUniforms,
    onBeforeCompile(shader: THREE.WebGLProgramParametersWithUniforms) {
      if (!shader.vertexShader.includes("vDissolveHome")) {
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vDissolveHome;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvDissolveHome = position;");
      }
      if (!shader.fragmentShader.includes("dissolveErosion")) {
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>\nvarying vec3 vDissolveHome;\n${SURFACE_EROSION_GLSL}`,
          )
          .replace(
            "#include <clipping_planes_fragment>",
            `#include <clipping_planes_fragment>\nif (dissolveErosion(vDissolveHome) < uDissolveAmount) discard;`,
          );
      }
    },
  };

  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const hookHandles = materials.filter(Boolean).map((m) => addMaterialHook(m, dissolveHook));
  const primaryMat = materials[0];
  const shadowSync = primaryMat ? shadowLike(primaryMat, dissolveHook, { target: mesh }) : null;

  const pointsMat = new THREE.ShaderMaterial({
    name: "surface-dissolve-points",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uDissolveBrush: sharedUniforms.uDissolveBrush,
      uDissolveAmount: sharedUniforms.uDissolveAmount,
      uDissolveTime: { value: 0 },
      uDissolvePixelRatio: { value: clamp(finiteOr(opts.pixelRatio, 1), 0.5, 3) },
      uDissolvePointScale: { value: positiveOr(opts.pointSize, 1) },
      uDissolveColor: { value: new THREE.Color(opts.color ?? "#63a1c7") },
      uDissolveEdgeColor: { value: new THREE.Color(opts.edgeColor ?? "#d6f0f5") },
      uDissolveHotColor: { value: new THREE.Color(opts.hotColor ?? "#fcb570") },
    },
    vertexShader: `
${SURFACE_EROSION_GLSL}
uniform float uDissolveTime;
uniform float uDissolvePixelRatio;
uniform float uDissolvePointScale;
in float aDissolveSeed;
out float vAlpha;
out float vTone;

void main() {
  float d = dissolveErosion(position);
  float freed = smoothstep(d - 0.045, d + 0.13, uDissolveAmount);
  vAlpha = freed * smoothstep(0.0, 0.06, uDissolveAmount);
  vTone = aDissolveSeed;
  float spread = aDissolveSeed < 0.65 ? 0.06 : (aDissolveSeed < 0.91 ? 0.28 : 0.77);
  vec3 flow = vec3(
    sin(position.y * 3.0 + uDissolveTime * 1.3 + aDissolveSeed * 4.0),
    cos(position.z * 4.0 + uDissolveTime + aDissolveSeed * 3.0),
    sin(position.x * 3.0 - uDissolveTime)
  );
  vec3 nDir = length(normal) > 1e-5 ? normalize(normal) : vec3(0.0, 1.0, 0.0);
  vec3 p = position + freed * spread * (nDir * 0.63 + flow * 0.5 + vec3(0.46, 0.26, 0.0));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uDissolvePixelRatio * uDissolvePointScale * (1.2 + 1.8 * aDissolveSeed);
}
`,
    fragmentShader: `
precision highp float;
uniform vec3 uDissolveColor;
uniform vec3 uDissolveEdgeColor;
uniform vec3 uDissolveHotColor;
in float vAlpha;
in float vTone;
out vec4 fragColor;

void main() {
  float r = length(gl_PointCoord - 0.5);
  if (r > 0.5 || vAlpha < 0.01) discard;
  vec3 c = mix(uDissolveColor, uDissolveEdgeColor, vTone);
  if (vTone > 0.95) c = uDissolveHotColor;
  fragColor = vec4(c, vAlpha * (1.0 - smoothstep(0.28, 0.5, r)));
}
`,
    transparent: true,
    depthWrite: false,
  });

  const points = new THREE.Points(cloud, pointsMat);
  points.name = `${mesh.name || "mesh"}-dissolve-points`;
  points.frustumCulled = false;
  points.visible = sharedUniforms.uDissolveAmount.value > 0;
  if (opts.attach !== false) {
    mesh.add(points);
  }

  const update = (amount: number, brushPos?: Vec3Input, t = 0): void => {
    const clampedAmount = clamp(finiteOr(amount, 0), 0, 2);
    sharedUniforms.uDissolveAmount.value = clampedAmount;
    if (brushPos !== undefined) {
      sharedUniforms.uDissolveBrush.value.copy(toVec3FromInput(brushPos, [0, 0, 0]));
    }
    for (const h of hookHandles) {
      if (!h.active) continue;
      const amt = h.uniforms.uDissolveAmount;
      if (amt && amt !== sharedUniforms.uDissolveAmount) amt.value = clampedAmount;
      const brush = h.uniforms.uDissolveBrush;
      if (brushPos !== undefined && brush && brush !== sharedUniforms.uDissolveBrush) {
        (brush.value as THREE.Vector3).copy(sharedUniforms.uDissolveBrush.value);
      }
    }
    pointsMat.uniforms.uDissolveTime.value = finiteOr(t, 0);
    points.visible = clampedAmount > 0;
  };

  const setPixelRatio = (dpr: number): void => {
    if (Number.isFinite(dpr) && dpr > 0) {
      pointsMat.uniforms.uDissolvePixelRatio.value = clamp(dpr, 0.5, 3);
    }
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    points.removeFromParent();
    cloud.dispose();
    pointsMat.dispose();
    shadowSync?.dispose();
    for (const h of hookHandles) h.dispose();
  };

  return {
    points,
    sampleCount: count,
    totalArea,
    update,
    setPixelRatio,
    dispose,
  };
}
