import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  mat3,
  mod,
  modelViewMatrix,
  normalize,
  positionGeometry,
  positionWorld,
  screenCoordinate,
  screenUV,
  uniform,
  uniformTexture,
  uv,
  vec3,
  vec4,
  vertexStage,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { type HdriSun, loadSky } from "./assets";
import { createCanvas } from "./canvas";
import { addMaterialHook, type HookNodes, type MaterialHook, type NodeOf } from "./material-hooks";
import { mulberry32 } from "./random";
import { atmosphere, hash, noise } from "./shader-functions";
import {
  atFarPlane,
  nodeUniforms,
  pointCenter,
  pointClip,
  pointCoord,
  pointGeometry,
  WgslMaterial,
} from "./wgsl-material";

export type Vec3Tuple = readonly [number, number, number];
export type Vec2Tuple = readonly [number, number];

export type SkyPresetId =
  | "daylight"
  | "golden-hour"
  | "overcast"
  | "dusk"
  | "night"
  | "dawn"
  | "stormy"
  | "city-night"
  | "underwater"
  | "space"
  | "arctic"
  | "desert";

export interface SkyDomeSpec {
  zenith?: THREE.ColorRepresentation;
  horizon?: THREE.ColorRepresentation;
  ground?: THREE.ColorRepresentation;
  sunDir?: Vec3Tuple | THREE.Vector3;
  sunGlow?: number;
  sunColor?: THREE.ColorRepresentation;
  horizonPower?: number;
}

export interface SkyDomeOptions extends SkyDomeSpec {
  preset?: SkyPresetId;
  radius?: number;
  widthSegments?: number;
  heightSegments?: number;
}

export interface SkyDomeUniforms {
  zenith: { value: THREE.Color };
  horizon: { value: THREE.Color };
  ground: { value: THREE.Color };
  sunDir: { value: THREE.Vector3 };
  sunGlow: { value: number };
  sunColor: { value: THREE.Color };
  horizonPower: { value: number };
}

export interface SkyDomeHandle {
  mesh: THREE.Mesh<THREE.SphereGeometry, WgslMaterial>;
  material: WgslMaterial;
  uniforms: SkyDomeUniforms;
  set: (patch: SkyDomeSpec) => void;
  follow: (camera: THREE.Object3D | THREE.Vector3) => void;
  dispose: () => void;
}

export const SKY_PRESETS: Record<
  SkyPresetId,
  {
    zenith: string;
    horizon: string;
    ground: string;
    sunDir: Vec3Tuple;
    sunGlow: number;
    sunColor: string;
    horizonPower: number;
  }
> = {
  daylight: {
    zenith: "#3e78c4",
    horizon: "#d5e4f0",
    ground: "#6b6a5e",
    sunDir: [-0.45, 0.72, -0.52],
    sunGlow: 0.65,
    sunColor: "#fff4dc",
    horizonPower: 0.45,
  },
  "golden-hour": {
    zenith: "#3c5f94",
    horizon: "#eab888",
    ground: "#5c4534",
    sunDir: [-0.68, 0.22, -0.7],
    sunGlow: 1.15,
    sunColor: "#ffd291",
    horizonPower: 0.52,
  },
  overcast: {
    zenith: "#98a8b8",
    horizon: "#cfd8e0",
    ground: "#5b5f63",
    sunDir: [0.2, 0.9, 0.3],
    sunGlow: 0.15,
    sunColor: "#f0f4f8",
    horizonPower: 0.6,
  },
  dusk: {
    zenith: "#1c2848",
    horizon: "#c97b68",
    ground: "#2a222b",
    sunDir: [-0.72, 0.1, -0.68],
    sunGlow: 0.75,
    sunColor: "#ff9b6a",
    horizonPower: 0.42,
  },
  night: {
    zenith: "#070c18",
    horizon: "#19263d",
    ground: "#0c1018",
    sunDir: [0.4, 0.6, -0.68],
    sunGlow: 0.25,
    sunColor: "#9cc2ff",
    horizonPower: 0.55,
  },
  dawn: {
    zenith: "#334d82",
    horizon: "#f2b8a0",
    ground: "#4f3e44",
    sunDir: [0.72, 0.16, -0.67],
    sunGlow: 0.9,
    sunColor: "#ffcfa6",
    horizonPower: 0.48,
  },
  stormy: {
    zenith: "#2c3846",
    horizon: "#667584",
    ground: "#2a3138",
    sunDir: [-0.25, 0.75, 0.6],
    sunGlow: 0.1,
    sunColor: "#b8cadb",
    horizonPower: 0.58,
  },
  "city-night": {
    zenith: "#090e1f",
    horizon: "#2b2442",
    ground: "#12101c",
    sunDir: [0.3, 0.45, -0.84],
    sunGlow: 0.2,
    sunColor: "#a898ff",
    horizonPower: 0.38,
  },
  underwater: {
    zenith: "#4fd0e6",
    horizon: "#156d84",
    ground: "#062230",
    sunDir: [0.1, 0.98, 0.14],
    sunGlow: 0.7,
    sunColor: "#a6f6ff",
    horizonPower: 0.5,
  },
  space: {
    zenith: "#010205",
    horizon: "#03050c",
    ground: "#010204",
    sunDir: [-0.6, 0.4, -0.7],
    sunGlow: 0.35,
    sunColor: "#ffffff",
    horizonPower: 0.7,
  },
  arctic: {
    zenith: "#5a8ec9",
    horizon: "#dceaf4",
    ground: "#b2c6d9",
    sunDir: [-0.62, 0.32, -0.71],
    sunGlow: 0.55,
    sunColor: "#f0f7ff",
    horizonPower: 0.44,
  },
  desert: {
    zenith: "#2d6bb8",
    horizon: "#ecd4aa",
    ground: "#a87e4c",
    sunDir: [0.32, 0.85, 0.42],
    sunGlow: 0.85,
    sunColor: "#fff0c8",
    horizonPower: 0.4,
  },
};

export const SKY_PRESET_IDS = Object.keys(SKY_PRESETS) as SkyPresetId[];

const skyDomeShader = {
  name: "skyDome",
  body: `
  let d = normalize(vDir);
  let up = max(d.y, 0.0);
  var col = mix(horizon, zenith, pow(up, max(horizonPower, 0.01)));
  col = mix(col, ground, smoothstep(0.0, 0.08, -d.y));
  let s = max(dot(d, normalize(sunDir)), 0.0);
  col += sunColor * max(sunGlow, 0.0) * (0.35 * pow(s, 8.0) + 0.9 * pow(s, 64.0));
  return vec4f(col, 1.0);
`,
};

const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

function setNormalizedDir(target: THREE.Vector3, dir: Vec3Tuple | THREE.Vector3): void {
  const x = dir instanceof THREE.Vector3 ? dir.x : dir[0];
  const y = dir instanceof THREE.Vector3 ? dir.y : dir[1];
  const z = dir instanceof THREE.Vector3 ? dir.z : dir[2];
  if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
    target.set(x, y, z);
    if (target.lengthSq() > 1e-12) {
      target.normalize();
      return;
    }
  }
  target.set(0, 1, 0);
}

function readWorldPos(out: THREE.Vector3, camera: THREE.Object3D | THREE.Vector3): THREE.Vector3 {
  if (camera instanceof THREE.Vector3) return out.copy(camera);
  camera.updateWorldMatrix(true, false);
  return camera.getWorldPosition(out);
}

export function createSkyDome(opts: SkyDomeOptions = {}): SkyDomeHandle {
  let base = SKY_PRESETS.daylight;
  if (opts.preset !== undefined) {
    if (!Object.hasOwn(SKY_PRESETS, opts.preset)) {
      throw new Error(
        `Unknown sky preset ${JSON.stringify(opts.preset)}; expected ${SKY_PRESET_IDS.join(" | ")}`,
      );
    }
    base = SKY_PRESETS[opts.preset];
  }

  const uniforms: SkyDomeUniforms = nodeUniforms({
    zenith: { value: new THREE.Color(opts.zenith ?? base.zenith) },
    horizon: { value: new THREE.Color(opts.horizon ?? base.horizon) },
    ground: {
      value: new THREE.Color(
        opts.ground ??
          (opts.preset === undefined && opts.horizon !== undefined ? opts.horizon : base.ground),
      ),
    },
    sunDir: { value: new THREE.Vector3() },
    sunGlow: { value: Math.max(0, finiteOr(opts.sunGlow, base.sunGlow)) },
    sunColor: { value: new THREE.Color(opts.sunColor ?? base.sunColor) },
    horizonPower: { value: Math.max(0.05, finiteOr(opts.horizonPower, base.horizonPower)) },
  });
  setNormalizedDir(uniforms.sunDir.value, opts.sunDir ?? base.sunDir);

  const material = new WgslMaterial({
    ...skyDomeShader,
    uniforms,
    vertex: atFarPlane,
    inputs: () => ({ vDir: vertexStage(normalize(positionGeometry)) }),
    settings: {
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
    },
  });

  const geometry = new THREE.SphereGeometry(
    Math.max(1, finiteOr(opts.radius, 450)),
    Math.max(8, Math.round(finiteOr(opts.widthSegments, 48))),
    Math.max(6, Math.round(finiteOr(opts.heightSegments, 24))),
  );
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.name = "sky-dome";

  let disposed = false;

  return {
    mesh,
    material,
    uniforms,
    set(patch: SkyDomeSpec) {
      if (patch.zenith !== undefined) uniforms.zenith.value.set(patch.zenith);
      if (patch.horizon !== undefined) uniforms.horizon.value.set(patch.horizon);
      if (patch.ground !== undefined) uniforms.ground.value.set(patch.ground);
      if (patch.sunDir !== undefined) setNormalizedDir(uniforms.sunDir.value, patch.sunDir);
      if (patch.sunGlow !== undefined && Number.isFinite(patch.sunGlow)) {
        uniforms.sunGlow.value = Math.max(0, patch.sunGlow);
      }
      if (patch.sunColor !== undefined) uniforms.sunColor.value.set(patch.sunColor);
      if (patch.horizonPower !== undefined && Number.isFinite(patch.horizonPower)) {
        uniforms.horizonPower.value = Math.max(0.05, patch.horizonPower);
      }
    },
    follow(camera: THREE.Object3D | THREE.Vector3) {
      readWorldPos(mesh.position, camera);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

export type StudioBackdropPresetId =
  | "explainer-cyan"
  | "explainer-blue"
  | "studio-light"
  | "medical-clean"
  | "cutaway-slate"
  | "dark-dramatic"
  | "warm-studio"
  | "neon-violet";

export interface StudioBackdropSpec {
  edge?: THREE.ColorRepresentation;
  halo?: THREE.ColorRepresentation;
  centre?: Vec2Tuple | THREE.Vector2;
  radius?: number;
  aspect?: number;
  power?: number;
  stretch?: number;
}

export interface StudioBackdropOptions extends StudioBackdropSpec {
  preset?: StudioBackdropPresetId;
}

export const BACKDROP_PRESETS: Record<
  StudioBackdropPresetId,
  {
    edge: string;
    halo: string;
    centre: Vec2Tuple;
    radius: number;
    power: number;
    stretch: number;
  }
> = {
  "explainer-cyan": {
    edge: "#33aec4",
    halo: "#b5c1c8",
    centre: [0.5, 0.48],
    radius: 0.58,
    power: 1.55,
    stretch: 0.8,
  },
  "explainer-blue": {
    edge: "#2a69b8",
    halo: "#a4c8ec",
    centre: [0.5, 0.46],
    radius: 0.62,
    power: 1.6,
    stretch: 0.85,
  },
  "studio-light": {
    edge: "#b2bcc6",
    halo: "#eef2f6",
    centre: [0.5, 0.45],
    radius: 0.68,
    power: 1.5,
    stretch: 1.0,
  },
  "medical-clean": {
    edge: "#8eb8c7",
    halo: "#e8f4f8",
    centre: [0.5, 0.45],
    radius: 0.66,
    power: 1.5,
    stretch: 0.92,
  },
  "cutaway-slate": {
    edge: "#111a26",
    halo: "#2d4860",
    centre: [0.5, 0.48],
    radius: 0.62,
    power: 1.75,
    stretch: 0.9,
  },
  "dark-dramatic": {
    edge: "#080a10",
    halo: "#222938",
    centre: [0.5, 0.46],
    radius: 0.58,
    power: 1.8,
    stretch: 0.95,
  },
  "warm-studio": {
    edge: "#594335",
    halo: "#d9b998",
    centre: [0.5, 0.46],
    radius: 0.64,
    power: 1.65,
    stretch: 0.92,
  },
  "neon-violet": {
    edge: "#140b29",
    halo: "#522585",
    centre: [0.5, 0.48],
    radius: 0.6,
    power: 1.7,
    stretch: 0.88,
  },
};

export const BACKDROP_PRESET_IDS = Object.keys(BACKDROP_PRESETS) as StudioBackdropPresetId[];

export interface StudioBackdropUniforms {
  edge: { value: THREE.Color };
  halo: { value: THREE.Color };
  centre: { value: THREE.Vector2 };
  radius: { value: number };
  aspect: { value: number };
  power: { value: number };
  stretch: { value: number };
}

export interface StudioBackdropHandle {
  mesh: THREE.Mesh<THREE.PlaneGeometry, WgslMaterial>;
  material: WgslMaterial;
  uniforms: StudioBackdropUniforms;
  set: (patch: StudioBackdropSpec) => void;
  setAspect: (aspect: number) => void;
  dispose: () => void;
}

const backdropShader = {
  name: "studioBackdrop",
  body: `
  var p = vec2f(vUv.x, 1.0 - vUv.y) - centre;
  p.y *= stretch / max(aspect, 0.0001);
  var k = saturate(1.0 - length(p) / max(radius, 0.0001));
  let s = k * k * (3.0 - 2.0 * k);
  k = pow(s, max(power, 0.01));
  let col = mix(edge, halo, saturate(k));
  return vec4f(col, 1.0);
`,
};

export function createStudioBackdrop(opts: StudioBackdropOptions = {}): StudioBackdropHandle {
  let base = BACKDROP_PRESETS["explainer-cyan"];
  if (opts.preset !== undefined) {
    if (!Object.hasOwn(BACKDROP_PRESETS, opts.preset)) {
      throw new Error(
        `Unknown backdrop preset ${JSON.stringify(opts.preset)}; expected ${BACKDROP_PRESET_IDS.join(" | ")}`,
      );
    }
    base = BACKDROP_PRESETS[opts.preset];
  }

  const centre =
    opts.centre instanceof THREE.Vector2
      ? new THREE.Vector2(
          finiteOr(opts.centre.x, base.centre[0]),
          finiteOr(opts.centre.y, base.centre[1]),
        )
      : new THREE.Vector2(
          finiteOr(opts.centre?.[0], base.centre[0]),
          finiteOr(opts.centre?.[1], base.centre[1]),
        );

  const uniforms: StudioBackdropUniforms = nodeUniforms({
    edge: { value: new THREE.Color(opts.edge ?? base.edge) },
    halo: { value: new THREE.Color(opts.halo ?? base.halo) },
    centre: { value: centre },
    radius: { value: Math.max(1e-4, finiteOr(opts.radius, base.radius)) },
    aspect: { value: Math.max(1e-4, finiteOr(opts.aspect, 9 / 16)) },
    power: { value: Math.max(0.01, finiteOr(opts.power, base.power)) },
    stretch: { value: Math.max(0.01, finiteOr(opts.stretch, base.stretch)) },
  });

  const material = new WgslMaterial({
    ...backdropShader,
    uniforms,
    vertex: () => vec4(positionGeometry.xy, 0.9999, 1),
    inputs: () => ({ vUv: uv() }),
    settings: {
      depthWrite: false,
      depthTest: false,
    },
  });

  const geometry = new THREE.PlaneGeometry(2, 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.name = "studio-backdrop";

  let disposed = false;

  return {
    mesh,
    material,
    uniforms,
    set(patch: StudioBackdropSpec) {
      if (patch.edge !== undefined) uniforms.edge.value.set(patch.edge);
      if (patch.halo !== undefined) uniforms.halo.value.set(patch.halo);
      if (patch.centre !== undefined) {
        const cx = patch.centre instanceof THREE.Vector2 ? patch.centre.x : patch.centre[0];
        const cy = patch.centre instanceof THREE.Vector2 ? patch.centre.y : patch.centre[1];
        uniforms.centre.value.set(
          finiteOr(cx, uniforms.centre.value.x),
          finiteOr(cy, uniforms.centre.value.y),
        );
      }
      if (patch.radius !== undefined && Number.isFinite(patch.radius)) {
        uniforms.radius.value = Math.max(1e-4, patch.radius);
      }
      if (patch.aspect !== undefined && Number.isFinite(patch.aspect)) {
        uniforms.aspect.value = Math.max(1e-4, patch.aspect);
      }
      if (patch.power !== undefined && Number.isFinite(patch.power)) {
        uniforms.power.value = Math.max(0.01, patch.power);
      }
      if (patch.stretch !== undefined && Number.isFinite(patch.stretch)) {
        uniforms.stretch.value = Math.max(0.01, patch.stretch);
      }
    },
    setAspect(aspect: number) {
      if (Number.isFinite(aspect)) uniforms.aspect.value = Math.max(1e-4, aspect);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

export interface CloudLayerOptions {
  cell?: number;
  height?: number;
  gridSize?: number;
  altitude?: number;
  coverage?: number;
  seed?: number;
  opacity?: number;
  color?: THREE.ColorRepresentation;
  grid?: readonly (readonly (boolean | number)[])[];
  image?: { width: number; height: number; data: ArrayLike<number> };
  fade?: number;
  name?: string;
}

export interface CloudFollowOptions {
  y?: number;
  origin?: Vec2Tuple;
}

export interface CloudLayerHandle {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial[]>;
  material: THREE.MeshBasicMaterial;
  uniforms: {
    cloudShift: { value: THREE.Vector2 };
    cloudSpan: { value: THREE.Vector2 };
    cloudFade: { value: number };
  };
  span: number;
  follow: (camera: THREE.Object3D | THREE.Vector3, opts?: CloudFollowOptions) => void;
  update: (t: number, wind?: Vec2Tuple) => void;
  dispose: () => void;
}

function pcgUint(v: number): number {
  const state = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const shift = ((state >>> 28) + 4) >>> 0;
  const word = Math.imul(((state >>> shift) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

function hash2d(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const s = Math.round(seed) >>> 0;
  const h = pcgUint((x >>> 0) + pcgUint((y >>> 0) + pcgUint(s)));
  return (h >>> 8) / 16777216;
}

function periodicNoise(u: number, v: number, freq: number, seed: number): number {
  const fx = u * freq;
  const fy = v * freq;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash2d(ix, iy, freq, seed);
  const b = hash2d(ix + 1, iy, freq, seed);
  const c = hash2d(ix, iy + 1, freq, seed);
  const d = hash2d(ix + 1, iy + 1, freq, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

const CLOUD_FACES: ReadonlyArray<readonly [number, number, number, readonly Vec3Tuple[], number]> =
  [
    [
      1,
      0,
      0,
      [
        [1, 0, 0],
        [1, 1, 0],
        [1, 1, 1],
        [1, 0, 1],
      ],
      0.9,
    ],
    [
      -1,
      0,
      0,
      [
        [0, 0, 1],
        [0, 1, 1],
        [0, 1, 0],
        [0, 0, 0],
      ],
      0.9,
    ],
    [
      0,
      1,
      0,
      [
        [1, 0, 1],
        [1, 1, 1],
        [0, 1, 1],
        [0, 0, 1],
      ],
      0.8,
    ],
    [
      0,
      -1,
      0,
      [
        [0, 0, 0],
        [0, 1, 0],
        [1, 1, 0],
        [1, 0, 0],
      ],
      0.8,
    ],
    [
      0,
      0,
      1,
      [
        [0, 1, 0],
        [0, 1, 1],
        [1, 1, 1],
        [1, 1, 0],
      ],
      1.0,
    ],
    [
      0,
      0,
      -1,
      [
        [1, 0, 0],
        [1, 0, 1],
        [0, 0, 1],
        [0, 0, 0],
      ],
      0.7,
    ],
  ];

const _camPos = new THREE.Vector3();

export function createCloudLayer(opts: CloudLayerOptions = {}): CloudLayerHandle {
  const cell = Math.max(0.5, finiteOr(opts.cell, 12));
  const height = Math.max(0.25, finiteOr(opts.height, 4));
  const opacity = Math.min(1, Math.max(0, finiteOr(opts.opacity, 0.8)));

  let rows: number;
  let cols: number;
  let filled: (x: number, z: number) => boolean;
  if (opts.image) {
    const { width, height: h, data } = opts.image;
    cols = width;
    rows = h;
    filled = (x, z) => (data[(z * width + x) * 4 + 3] ?? 0) >= 128;
  } else if (opts.grid) {
    const grid = opts.grid;
    rows = grid.length;
    cols = rows > 0 ? Math.max(0, ...grid.map((r) => r.length)) : 0;
    filled = (x, z) => {
      const v = grid[z]?.[x];
      return typeof v === "boolean" ? v : (v ?? 0) > 0.5;
    };
  } else {
    const gridSize = Math.max(4, Math.round(finiteOr(opts.gridSize, 24)));
    rows = cols = gridSize;
    const coverage = Math.min(1, Math.max(0, finiteOr(opts.coverage, 0.35)));
    const seed = finiteOr(opts.seed, 1);
    const values: number[] = [];
    for (let z = 0; z < gridSize; z++)
      for (let x = 0; x < gridSize; x++) {
        const u = x / gridSize;
        const v = z / gridSize;
        values.push(
          0.6 * periodicNoise(u, v, 4, seed) +
            0.3 * periodicNoise(u, v, 8, seed + 17) +
            0.1 * periodicNoise(u, v, 16, seed + 53),
        );
      }
    const ranked = values.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v);
    const on = new Set(ranked.slice(0, Math.round(values.length * coverage)).map((r) => r.i));
    filled = (x, z) => on.has(z * gridSize + x);
  }
  const at = (x: number, z: number) =>
    cols > 0 && rows > 0 && filled(((x % cols) + cols) % cols, ((z % rows) + rows) % rows);

  const shadeColor = new THREE.Color();
  const position: number[] = [];
  const color: number[] = [];
  const cellOrigin: number[] = [];
  const index: number[] = [];
  const fade = Math.max(0, finiteOr(opts.fade, 0));
  const repeat = (n: number) =>
    fade > 0 && n > 0 ? Math.max(1, Math.ceil((2 * fade) / (n * cell))) : 1;
  const nx = cols * repeat(cols);
  const nz = rows * repeat(rows);
  for (let z = 0; z < nz; z++)
    for (let x = 0; x < nx; x++) {
      if (!at(x, z)) continue;
      const ox = (x - nx / 2 + 0.5) * cell;
      const oz = (z - nz / 2 + 0.5) * cell;
      for (const [dx, dz, dy, corners, shade] of CLOUD_FACES) {
        if (!dy && at(x + dx, z + dz)) continue;
        const n = position.length / 3;
        for (const [cx, cy, cz] of corners) {
          position.push((cx - 0.5) * cell, cy * height, (cz - 0.5) * cell);
          shadeColor.setRGB(shade, shade, shade, THREE.SRGBColorSpace);
          color.push(shadeColor.r, shadeColor.g, shadeColor.b);
          cellOrigin.push(ox, oz);
        }
        index.push(n, n + 1, n + 2, n, n + 2, n + 3);
      }
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  geometry.setAttribute("cloudCell", new THREE.Float32BufferAttribute(cellOrigin, 2));
  geometry.setIndex(index);
  geometry.addGroup(0, index.length, 0);
  geometry.addGroup(0, index.length, 1);

  const spanX = nx * cell;
  const spanZ = nz * cell;
  const uniforms = {
    cloudShift: { value: new THREE.Vector2() },
    cloudSpan: { value: new THREE.Vector2(spanX, spanZ) },
    cloudFade: { value: fade },
  };
  const material = new THREE.MeshBasicMaterial({
    color: opts.color ?? "#ffffff",
    vertexColors: true,
    transparent: true,
    opacity,
    depthWrite: true,
    depthFunc: THREE.LessEqualDepth,
  });
  const depthMaterial = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    transparent: true,
  });
  const wrapCells = {
    id: "cloud-layer",
    key: "cloud-layer",
    uniforms,
    nodes: (u) => {
      const near = positionWorld.distance(cameraPosition).div(u.cloudFade).clamp(0, 1).oneMinus();
      const fade = vertexStage(u.cloudFade.greaterThan(0).select(near, 1)) as NodeOf<"float">;
      const half = u.cloudSpan.mul(0.5);
      const cell = attribute("cloudCell", "vec2").add(u.cloudShift).add(half);
      return {
        position: (at) => {
          const moved = mod(cell, u.cloudSpan).sub(half);
          return vec3(at.x.add(moved.x), at.y, at.z.add(moved.y));
        },
        color: (c) => vec4(c.rgb, c.a.mul(fade)),
      };
    },
  } satisfies MaterialHook;
  for (const m of [depthMaterial, material]) addMaterialHook(m, wrapCells);

  const mesh = new THREE.Mesh(geometry, [depthMaterial, material]);
  mesh.frustumCulled = false;
  mesh.name = opts.name ?? "cloud-layer";
  mesh.position.y = finiteOr(opts.altitude, 120);

  let originX = 0;
  let originZ = 0;
  let driftX = 0;
  let driftZ = 0;
  let disposed = false;
  const sync = () =>
    uniforms.cloudShift.value.set(
      originX + driftX - mesh.position.x,
      originZ + driftZ - mesh.position.z,
    );

  return {
    mesh,
    material,
    uniforms,
    span: Math.max(spanX, spanZ),
    follow(camera: THREE.Object3D | THREE.Vector3, followOpts: CloudFollowOptions = {}) {
      readWorldPos(_camPos, camera);
      mesh.position.x = _camPos.x;
      mesh.position.z = _camPos.z;
      originX = finiteOr(followOpts.origin?.[0], 0);
      originZ = finiteOr(followOpts.origin?.[1], 0);
      if (followOpts.y !== undefined && Number.isFinite(followOpts.y))
        mesh.position.y = followOpts.y;
      sync();
    },
    update(t: number, wind: Vec2Tuple = [2, 0.5]) {
      const safeT = Number.isFinite(t) ? t : 0;
      driftX = safeT * finiteOr(wind[0], 2);
      driftZ = safeT * finiteOr(wind[1], 0.5);
      sync();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      depthMaterial.dispose();
    },
  };
}

export interface StarfieldOptions {
  count?: number;
  radius?: number;
  seed?: number;
  size?: number;
  brightness?: number;
  twinkleSpeed?: number;
  twinkleAmount?: number;
  minElevation?: number;
  pixelRatio?: number;
}

export interface StarfieldHandle {
  points: THREE.Mesh<THREE.InstancedBufferGeometry, WgslMaterial>;
  material: WgslMaterial;
  follow: (camera: THREE.Object3D | THREE.Vector3) => void;
  setPixelRatio: (pixelRatio: number) => void;
  update: (t: number) => void;
  dispose: () => void;
}

const STAR_PALETTE: readonly Vec3Tuple[] = [
  [0.68, 0.82, 1.0],
  [0.88, 0.94, 1.0],
  [1.0, 0.98, 0.94],
  [1.0, 0.9, 0.72],
  [1.0, 0.76, 0.56],
];

const starShader = {
  name: "starfield",
  body: `
  let d = pointCoord - vec2f(0.5);
  let r = length(d) * 2.0;
  if (r > 1.0) { discard; }
  let glow = pow(1.0 - r, 2.2);
  let a = saturate(glow * vTwinkle);
  if (a < 0.001) { discard; }
  return vec4f(vColor * uBrightness, a);
`,
};

const starTwinkle = (u: HookNodes) =>
  u.uTime
    .mul(u.uTwinkleSpeed)
    .add(attribute("aPhase", "float"))
    .sin()
    .mul(0.5)
    .add(0.5)
    .mul(u.uTwinkleAmount)
    .oneMinus();

const starClip = () => {
  const view = modelViewMatrix.mul(vec4(pointCenter(), 1)).toVar();
  const behindOrtho = (cameraProjectionMatrix as unknown as { element(column: number): THREE.Node<"vec4"> })
    .element(3)
    .w.equal(1).and(view.z.greaterThan(0));
  return behindOrtho.select(vec4(2, 2, 2, 1), cameraProjectionMatrix.mul(view).xyww);
};

export function createStarfield(opts: StarfieldOptions = {}): StarfieldHandle {
  const count = Math.max(1, Math.round(finiteOr(opts.count, 1200)));
  const radius = Math.max(1, finiteOr(opts.radius, 400));
  const minY = Math.max(-1, Math.min(0.95, finiteOr(opts.minElevation, -1)));
  const rand = mulberry32(finiteOr(opts.seed, 1));

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const u = rand();
    const y = minY + (1 - minY) * u;
    const phi = rand() * Math.PI * 2;
    const rHoriz = Math.sqrt(Math.max(0, 1 - y * y));
    positions[i * 3] = Math.cos(phi) * rHoriz * radius;
    positions[i * 3 + 1] = y * radius;
    positions[i * 3 + 2] = Math.sin(phi) * rHoriz * radius;

    const tint = STAR_PALETTE[Math.floor(rand() * STAR_PALETTE.length)];
    const mag = 0.45 + rand() ** 2 * 1.1;
    colors[i * 3] = tint[0] * mag;
    colors[i * 3 + 1] = tint[1] * mag;
    colors[i * 3 + 2] = tint[2] * mag;

    sizes[i] = 0.7 + rand() ** 2.4 * 2.3;
    phases[i] = rand() * Math.PI * 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));

  const defaultDpr =
    typeof window !== "undefined" && typeof window.devicePixelRatio === "number"
      ? Math.min(window.devicePixelRatio || 1, 2)
      : 1;
  const pixelRatio = Math.max(0.5, finiteOr(opts.pixelRatio, defaultDpr));

  const material = new WgslMaterial({
    ...starShader,
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: Math.max(0.5, finiteOr(opts.size, 2.2)) },
      uPixelRatio: { value: pixelRatio },
      uBrightness: { value: Math.max(0, finiteOr(opts.brightness, 1.4)) },
      uTwinkleSpeed: { value: Math.max(0, finiteOr(opts.twinkleSpeed, 1.8)) },
      uTwinkleAmount: { value: Math.min(1, Math.max(0, finiteOr(opts.twinkleAmount, 0.25))) },
    },
    vertex: (u) => {
      const size = attribute("aSize", "float").mul(u.uScale).mul(u.uPixelRatio);
      const twinkle = starTwinkle(u).mul(0.15).add(0.85);
      return pointClip(starClip(), size.mul(twinkle).max(1));
    },
    inputs: (u) => ({
      pointCoord: pointCoord(),
      vColor: vertexStage(attribute("aColor", "vec3")),
      vTwinkle: vertexStage(starTwinkle(u)),
    }),
    settings: {
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      blending: THREE.AdditiveBlending,
    },
  });

  const points = new THREE.Mesh(pointGeometry(geometry), material);
  points.frustumCulled = false;
  points.renderOrder = -998;
  points.name = "starfield";

  let disposed = false;

  return {
    points,
    material,
    follow(camera: THREE.Object3D | THREE.Vector3) {
      readWorldPos(points.position, camera);
    },
    setPixelRatio(dpr: number) {
      if (disposed || !Number.isFinite(dpr) || dpr <= 0) return;
      (material.uniforms.uPixelRatio as { value: number }).value = Math.max(0.5, dpr);
    },
    update(t: number) {
      (material.uniforms.uTime as { value: number }).value = Number.isFinite(t) ? t : 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      points.removeFromParent();
      points.geometry.dispose();
      material.dispose();
    },
  };
}

export interface ProceduralMoonTextureOptions {
  size?: number;
  seed?: number;
  mareContrast?: number;
  craterCount?: number;
  limbFeather?: boolean;
}

function drawFbmCanvas(
  w: number,
  h: number,
  seed: number,
  octaves: number,
  baseCells: number,
  contrast: number,
) {
  const out = createCanvas(w, h);
  const o = out.getContext("2d");
  if (!o) return out;
  o.fillStyle = "#808080";
  o.fillRect(0, 0, w, h);
  let cells = Math.max(2, Math.round(baseCells));
  let alpha = 1;
  for (let i = 0; i < octaves; i++) {
    const n = createCanvas(cells, cells);
    const nx = n.getContext("2d");
    if (!nx) break;
    const im = nx.createImageData(cells, cells);
    const d = im.data;
    const r = mulberry32(seed + i * 977);
    for (let k = 0; k < cells * cells; k++) {
      const v = Math.min(255, Math.max(0, 128 + (r() - 0.5) * 255 * contrast));
      d[k * 4] = v;
      d[k * 4 + 1] = v;
      d[k * 4 + 2] = v;
      d[k * 4 + 3] = 255;
    }
    nx.putImageData(im, 0, 0);
    o.globalAlpha = alpha;
    o.globalCompositeOperation = i === 0 ? "source-over" : "overlay";
    o.imageSmoothingEnabled = true;
    o.imageSmoothingQuality = "high";
    o.drawImage(n as unknown as CanvasImageSource, 0, 0, w, h);
    cells *= 2;
    alpha *= 0.62;
  }
  o.globalAlpha = 1;
  o.globalCompositeOperation = "source-over";
  return out;
}

export function createProceduralMoonTexture(
  opts: ProceduralMoonTextureOptions = {},
): THREE.CanvasTexture {
  const S = Math.max(64, Math.min(2048, Math.round(finiteOr(opts.size, 512))));
  const seed = Math.round(finiteOr(opts.seed, 91));
  const mareContrast = Math.max(0.2, Math.min(2.0, finiteOr(opts.mareContrast, 1.0)));
  const craterCount = Math.max(0, Math.min(1500, Math.round(finiteOr(opts.craterCount, 620))));
  const limbFeather = opts.limbFeather ?? true;

  const canvas = createCanvas(S, S);
  const x = canvas.getContext("2d");
  const TAU = Math.PI * 2;
  if (x) {
    const R = S / 2 - 1;
    const rnd = mulberry32(seed);
    const px = (u: number, v: number): [number, number] => [S / 2 + u * R, S / 2 + v * R];

    x.beginPath();
    x.arc(S / 2, S / 2, R, 0, TAU);
    x.closePath();
    x.save();
    x.clip();

    const g = x.createRadialGradient(S * 0.46, S * 0.44, S * 0.05, S / 2, S / 2, R);
    g.addColorStop(0, "rgb(150,150,150)");
    g.addColorStop(0.55, "rgb(158,158,158)");
    g.addColorStop(0.86, "rgb(178,178,178)");
    g.addColorStop(1, "rgb(196,196,196)");
    x.fillStyle = g;
    x.fillRect(0, 0, S, S);

    x.globalCompositeOperation = "overlay";
    x.globalAlpha = 0.5;
    x.drawImage(drawFbmCanvas(256, 256, seed + 426, 6, 4, 1.1) as unknown as CanvasImageSource, 0, 0, S, S);
    x.globalAlpha = 1;
    x.globalCompositeOperation = "source-over";

    const seas: readonly [number, number, number, number][] = [
      [-0.52, -0.06, 0.46, 0.8],
      [-0.26, -0.38, 0.31, 0.92],
      [0.13, -0.31, 0.2, 0.88],
      [0.3, -0.08, 0.23, 0.84],
      [0.45, 0.12, 0.15, 0.78],
      [0.27, 0.27, 0.12, 0.74],
      [0.57, -0.3, 0.12, 0.95],
      [-0.27, 0.3, 0.19, 0.7],
      [-0.47, 0.25, 0.13, 0.72],
    ];
    const sea = createCanvas(S, S);
    const sx = sea.getContext("2d");
    if (sx) {
      for (const [u, v, rad, dk] of seas) {
        for (let i = 0; i < 22; i++) {
          const a = rnd() * TAU;
          const off = rnd() * rad * 0.66;
          const [bx, by] = px(u + Math.cos(a) * off, v + Math.sin(a) * off * 0.8);
          const rr = rad * R * (0.3 + rnd() * 0.46);
          const bg = sx.createRadialGradient(bx, by, rr * 0.2, bx, by, rr);
          bg.addColorStop(0, `rgba(0,0,0,${(dk * 0.14 * mareContrast).toFixed(3)})`);
          bg.addColorStop(1, "rgba(0,0,0,0)");
          sx.fillStyle = bg;
          sx.beginPath();
          sx.arc(bx, by, rr, 0, TAU);
          sx.fill();
        }
      }
      x.save();
      x.filter = `blur(${(9 * (S / 512)).toFixed(1)}px)`;
      x.globalAlpha = 0.9;
      x.drawImage(sea as unknown as CanvasImageSource, 0, 0);
      x.restore();
    }

    x.globalCompositeOperation = "overlay";
    x.globalAlpha = 0.18;
    x.drawImage(drawFbmCanvas(256, 256, seed + 720, 4, 11, 1.2) as unknown as CanvasImageSource, 0, 0, S, S);
    x.globalAlpha = 1;
    x.globalCompositeOperation = "source-over";

    const ray = createCanvas(S, S);
    const rx2 = ray.getContext("2d");
    if (rx2) {
      const rayCenters: readonly [number, number, number, number][] = [
        [-0.1, 0.54, 150, 1],
        [-0.28, -0.07, 80, 0.6],
        [-0.46, -0.04, 60, 0.45],
      ];
      for (const [u, v, n, str] of rayCenters) {
        const [ox, oy] = px(u, v);
        for (let i = 0; i < n; i++) {
          const a = rnd() * TAU;
          const len = R * (0.3 + rnd() * rnd() * 1.3);
          const t0 = R * (0.08 + rnd() * 0.06);
          const p0x = ox + Math.cos(a) * t0;
          const p0y = oy + Math.sin(a) * t0;
          const p1x = ox + Math.cos(a) * len;
          const p1y = oy + Math.sin(a) * len;
          const rg = rx2.createLinearGradient(p0x, p0y, p1x, p1y);
          rg.addColorStop(0, `rgba(255,255,255,${(0.085 * str).toFixed(3)})`);
          rg.addColorStop(0.4, `rgba(255,255,255,${(0.055 * str).toFixed(3)})`);
          rg.addColorStop(1, "rgba(255,255,255,0)");
          rx2.strokeStyle = rg;
          rx2.lineWidth = (0.8 + rnd() * 2.4) * (S / 512);
          rx2.lineCap = "round";
          rx2.beginPath();
          rx2.moveTo(p0x, p0y);
          rx2.quadraticCurveTo(
            ox + Math.cos(a + 0.06) * len * 0.55,
            oy + Math.sin(a + 0.06) * len * 0.55,
            p1x,
            p1y,
          );
          rx2.stroke();
        }
      }
      x.save();
      x.filter = `blur(${(2.4 * (S / 512)).toFixed(2)}px)`;
      x.globalCompositeOperation = "lighter";
      x.globalAlpha = 0.62;
      x.drawImage(ray as unknown as CanvasImageSource, 0, 0);
      x.restore();
    }

    const inSea = (u: number, v: number) =>
      seas.some(([su, sv, rad]) => Math.hypot(u - su, (v - sv) * 1.15) < rad * 0.82);

    for (let i = 0; i < craterCount; i++) {
      const a = rnd() * TAU;
      const rr = Math.sqrt(rnd()) * 0.97;
      const u = Math.cos(a) * rr;
      const v = Math.sin(a) * rr;
      if (inSea(u, v) && rnd() > 0.12) continue;
      const [cx2, cy] = px(u, v);
      const big = rnd() > 0.975;
      const r = (1 + rnd() * rnd() * rnd() * (big ? 34 : 11)) * (S / 512);
      const fade = 0.55 + 0.45 * Math.sqrt(Math.max(0, 1 - rr * rr));
      const sq = Math.sqrt(Math.max(0, 1 - rr * rr)) * 0.72 + 0.28;
      x.save();
      x.translate(cx2, cy);
      x.rotate(Math.atan2(v, u));
      x.scale(sq, 1);
      x.rotate(-Math.atan2(v, u));
      const rimW = Math.max(0.8, r * 0.26);
      const lg = x.createLinearGradient(-r, -r, r, r);
      lg.addColorStop(0, `rgba(255,255,255,${(0.34 * fade).toFixed(3)})`);
      lg.addColorStop(0.5, "rgba(255,255,255,0)");
      lg.addColorStop(1, `rgba(0,0,0,${(0.38 * fade).toFixed(3)})`);
      x.strokeStyle = lg;
      x.lineWidth = rimW;
      x.beginPath();
      x.arc(0, 0, Math.max(0.6, r - rimW * 0.5), 0, TAU);
      x.stroke();
      if (r > 3) {
        const fg = x.createLinearGradient(-r, -r, r, r);
        fg.addColorStop(0, `rgba(0,0,0,${(0.21 * fade).toFixed(3)})`);
        fg.addColorStop(1, `rgba(255,255,255,${(0.07 * fade).toFixed(3)})`);
        x.fillStyle = fg;
        x.beginPath();
        x.arc(0, 0, Math.max(0.1, r - rimW), 0, TAU);
        x.fill();
      }
      if (r > 13) {
        x.fillStyle = `rgba(255,255,255,${(0.14 * fade).toFixed(3)})`;
        x.beginPath();
        x.arc(-r * 0.04, -r * 0.04, r * 0.11, 0, TAU);
        x.fill();
      }
      x.restore();
    }

    x.globalCompositeOperation = "overlay";
    x.globalAlpha = 0.13;
    x.drawImage(drawFbmCanvas(S, S, seed + 886, 2, 210, 1.3) as unknown as CanvasImageSource, 0, 0, S, S);
    x.globalAlpha = 1;
    x.globalCompositeOperation = "source-over";

    const sh = x.createRadialGradient(S * 0.4, S * 0.38, S * 0.18, S * 0.52, S * 0.56, S * 0.72);
    sh.addColorStop(0, "rgba(0,0,0,0)");
    sh.addColorStop(1, "rgba(0,0,0,0.30)");
    x.fillStyle = sh;
    x.fillRect(0, 0, S, S);
    x.restore();

    if (limbFeather) {
      const fe = x.createRadialGradient(S / 2, S / 2, Math.max(0, R - 2.5), S / 2, S / 2, R);
      fe.addColorStop(0, "rgba(0,0,0,1)");
      fe.addColorStop(1, "rgba(0,0,0,0)");
      x.globalCompositeOperation = "destination-in";
      x.fillStyle = fe;
      x.fillRect(0, 0, S, S);
      x.globalCompositeOperation = "source-over";
    }
  }

  const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export type CelestialKind = "sun" | "moon";
export type CelestialShape = "round" | "square";

export interface CelestialDiscSpec {
  dir?: Vec3Tuple | THREE.Vector3;
  distance?: number;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  halo?: number;
  shape?: CelestialShape;
  phaseDir?: Vec3Tuple | THREE.Vector3;
}

export interface CelestialDiscOptions extends CelestialDiscSpec {
  kind?: CelestialKind;
  size?: number;
  proceduralMoon?: boolean | ProceduralMoonTextureOptions;
}

export interface CelestialDiscHandle {
  mesh: THREE.Mesh<THREE.PlaneGeometry, WgslMaterial>;
  material: WgslMaterial;
  moonTexture?: THREE.CanvasTexture;
  set: (patch: CelestialDiscSpec) => void;
  follow: (camera: THREE.Object3D | THREE.Vector3) => void;
  dispose: () => void;
}

let fallbackWhiteTex: THREE.DataTexture | null = null;
function getFallbackWhiteTex(): THREE.DataTexture {
  if (!fallbackWhiteTex) {
    fallbackWhiteTex = new THREE.DataTexture(
      new Uint8Array([255, 255, 255, 255]),
      1,
      1,
      THREE.RGBAFormat,
    );
    fallbackWhiteTex.colorSpace = THREE.SRGBColorSpace;
    fallbackWhiteTex.userData = { ...fallbackWhiteTex.userData, shared: true };
    fallbackWhiteTex.needsUpdate = true;
  }
  return fallbackWhiteTex;
}

const discShader = {
  name: "celestialDisc",
  functions: `
@group(0) @binding(0) var uMoonMap: texture_2d<f32>;

fn lunarDiskLight(xy: vec2f, lightDirection: vec3f) -> f32 {
  let r2 = dot(xy, xy);
  if (r2 > 1.0) { return 0.0; }
  let normal = vec3f(xy, sqrt(max(1.0 - r2, 0.0)));
  return max(dot(normal, lightDirection), 0.0);
}
`,
  body: `
  let p = vUv * 2.0 - 1.0;
  let dist = mix(length(p), max(abs(p.x), abs(p.y)), uSquare);
  let core = 1.0 - smoothstep(0.36, 0.42, dist);
  let glow = pow(saturate(1.0 - dist), 3.0) * max(uHalo, 0.0);
  var phaseCore = 1.0;
  var phaseHalo = 1.0;
  if (uHasPhase > 0.5) {
    let lit = lunarDiskLight(p / 0.42, normalize(uPhaseDir));
    phaseCore = mix(0.035, 1.0, lit);
    phaseHalo = mix(0.12, 1.0, lit);
  }
  var discColor = uColor;
  if (uHasMoonMap > 0.5 && uSquare < 0.5) {
    let moonUv = clamp((p / 0.42) * 0.5 + 0.5, vec2f(0.0), vec2f(1.0));
    let moonSample = textureSample(uMoonMap, uMoonMapSampler, moonUv);
    discColor *= mix(vec3f(1.0), moonSample.rgb, core);
  }
  let a = saturate(core * phaseCore + glow * 0.55 * phaseHalo);
  if (a < 0.001) { discard; }
  return vec4f(discColor * max(uIntensity, 0.0), a);
`,
};

export function createCelestialDisc(opts: CelestialDiscOptions = {}): CelestialDiscHandle {
  const kind: CelestialKind = opts.kind ?? "sun";
  const shape: CelestialShape = opts.shape ?? "round";
  const dir = new THREE.Vector3();
  const anchor = new THREE.Vector3();
  const phaseDir = new THREE.Vector3(0, 0, 1);
  const hasPhase = opts.phaseDir !== undefined;
  if (opts.phaseDir !== undefined) setNormalizedDir(phaseDir, opts.phaseDir);
  setNormalizedDir(dir, opts.dir ?? (kind === "moon" ? [0.4, 0.6, -0.68] : [-0.45, 0.72, -0.52]));
  let distance = Math.max(1, finiteOr(opts.distance, 380));
  const size = Math.max(0.5, finiteOr(opts.size, kind === "moon" ? 26 : 38));
  const useMoonMap = kind === "moon" && Boolean(opts.proceduralMoon);
  const moonTexture = useMoonMap
    ? createProceduralMoonTexture(
        typeof opts.proceduralMoon === "object" ? opts.proceduralMoon : {},
      )
    : undefined;

  const material = new WgslMaterial({
    ...discShader,
    uniforms: {
      uColor: { value: new THREE.Color(opts.color ?? (kind === "moon" ? "#dbe9ff" : "#fff2d6")) },
      uIntensity: { value: Math.max(0, finiteOr(opts.intensity, kind === "moon" ? 1.8 : 4.5)) },
      uHalo: { value: Math.max(0, finiteOr(opts.halo, kind === "moon" ? 0.35 : 0.6)) },
      uSquare: { value: shape === "square" ? 1 : 0 },
      uPhaseDir: { value: phaseDir },
      uHasPhase: { value: hasPhase ? 1 : 0 },
      uMoonMap: { value: moonTexture ?? getFallbackWhiteTex() },
      uHasMoonMap: { value: moonTexture ? 1 : 0 },
    },
    vertex: atFarPlane,
    inputs: () => ({ vUv: uv() }),
    settings: {
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      blending: THREE.AdditiveBlending,
    },
  });

  const geometry = new THREE.PlaneGeometry(size, size);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -999;
  mesh.name = `celestial-${kind}`;

  const syncTransform = () => {
    mesh.position.copy(anchor).addScaledVector(dir, distance);
    mesh.lookAt(anchor);
  };
  syncTransform();

  let disposed = false;

  return {
    mesh,
    material,
    ...(moonTexture ? { moonTexture } : {}),
    set(patch: CelestialDiscSpec) {
      let moved = false;
      if (patch.dir !== undefined) {
        setNormalizedDir(dir, patch.dir);
        moved = true;
      }
      if (patch.distance !== undefined && Number.isFinite(patch.distance)) {
        distance = Math.max(1, patch.distance);
        moved = true;
      }
      if (moved) syncTransform();
      if (patch.color !== undefined) {
        (material.uniforms.uColor as { value: THREE.Color }).value.set(patch.color);
      }
      if (patch.intensity !== undefined && Number.isFinite(patch.intensity)) {
        (material.uniforms.uIntensity as { value: number }).value = Math.max(0, patch.intensity);
      }
      if (patch.halo !== undefined && Number.isFinite(patch.halo)) {
        (material.uniforms.uHalo as { value: number }).value = Math.max(0, patch.halo);
      }
      if (patch.shape !== undefined) {
        (material.uniforms.uSquare as { value: number }).value = patch.shape === "square" ? 1 : 0;
      }
      if (patch.phaseDir !== undefined) {
        setNormalizedDir(phaseDir, patch.phaseDir);
        (material.uniforms.uHasPhase as { value: number }).value = 1;
      }
    },
    follow(camera: THREE.Object3D | THREE.Vector3) {
      readWorldPos(anchor, camera);
      syncTransform();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      moonTexture?.dispose();
    },
  };
}

export type PhysicalSkyPresetId =
  | "daylight"
  | "golden-hour"
  | "dawn"
  | "dusk"
  | "overcast"
  | "high-altitude"
  | "hazy-sunset"
  | "night";

export interface PhysicalSkyPreset {
  readonly sunDir: Vec3Tuple;
  readonly sunColor: string;
  readonly sunIntensity: number;
  readonly sunAngularRadius: number;
  readonly sunDiskIntensity: number;
  readonly turbidity: number;
  readonly rayleigh: number;
  readonly mie: number;
  readonly mieG: number;
  readonly viewHeightKm: number;
  readonly exposure: number;
  readonly groundAlbedo: string;
  readonly ambientLift: string;
  readonly starIntensity: number;
  readonly overcast: number;
}

export const PHYSICAL_SKY_PRESETS: Readonly<Record<PhysicalSkyPresetId, PhysicalSkyPreset>> = {
  daylight: {
    sunDir: [-0.45, 0.65, -0.61],
    sunColor: "#ffffff",
    sunIntensity: 20,
    sunAngularRadius: 0.012,
    sunDiskIntensity: 16,
    turbidity: 1.0,
    rayleigh: 1.0,
    mie: 1.0,
    mieG: 0.8,
    viewHeightKm: 0.05,
    exposure: 0.55,
    groundAlbedo: "#6b665c",
    ambientLift: "#0a1220",
    starIntensity: 0,
    overcast: 0,
  },
  "golden-hour": {
    sunDir: [-0.68, 0.14, -0.72],
    sunColor: "#fff6e8",
    sunIntensity: 22,
    sunAngularRadius: 0.015,
    sunDiskIntensity: 14,
    turbidity: 1.6,
    rayleigh: 1.1,
    mie: 1.4,
    mieG: 0.82,
    viewHeightKm: 0.05,
    exposure: 0.65,
    groundAlbedo: "#5c4a3c",
    ambientLift: "#160e14",
    starIntensity: 0,
    overcast: 0,
  },
  dawn: {
    sunDir: [0.72, 0.08, -0.69],
    sunColor: "#fff0e2",
    sunIntensity: 19,
    sunAngularRadius: 0.014,
    sunDiskIntensity: 12,
    turbidity: 1.3,
    rayleigh: 1.15,
    mie: 1.1,
    mieG: 0.78,
    viewHeightKm: 0.05,
    exposure: 0.7,
    groundAlbedo: "#4e444a",
    ambientLift: "#141222",
    starIntensity: 0.15,
    overcast: 0,
  },
  dusk: {
    sunDir: [-0.74, -0.02, -0.67],
    sunColor: "#ffd8c2",
    sunIntensity: 18,
    sunAngularRadius: 0.014,
    sunDiskIntensity: 4,
    turbidity: 1.5,
    rayleigh: 1.2,
    mie: 1.2,
    mieG: 0.8,
    viewHeightKm: 0.05,
    exposure: 0.85,
    groundAlbedo: "#3e343a",
    ambientLift: "#121428",
    starIntensity: 0.4,
    overcast: 0,
  },
  overcast: {
    sunDir: [0.2, 0.85, 0.48],
    sunColor: "#f0f4f8",
    sunIntensity: 14,
    sunAngularRadius: 0.016,
    sunDiskIntensity: 0,
    turbidity: 3.4,
    rayleigh: 0.7,
    mie: 2.2,
    mieG: 0.55,
    viewHeightKm: 0.05,
    exposure: 0.55,
    groundAlbedo: "#585d63",
    ambientLift: "#262c34",
    starIntensity: 0,
    overcast: 0.82,
  },
  "high-altitude": {
    sunDir: [-0.42, 0.68, -0.6],
    sunColor: "#ffffff",
    sunIntensity: 22,
    sunAngularRadius: 0.01,
    sunDiskIntensity: 20,
    turbidity: 0.35,
    rayleigh: 1.0,
    mie: 0.35,
    mieG: 0.76,
    viewHeightKm: 8.5,
    exposure: 0.5,
    groundAlbedo: "#5e6268",
    ambientLift: "#04070e",
    starIntensity: 0.18,
    overcast: 0,
  },
  "hazy-sunset": {
    sunDir: [-0.71, 0.06, -0.7],
    sunColor: "#ffe4cc",
    sunIntensity: 22,
    sunAngularRadius: 0.016,
    sunDiskIntensity: 10,
    turbidity: 2.8,
    rayleigh: 1.05,
    mie: 2.1,
    mieG: 0.84,
    viewHeightKm: 0.05,
    exposure: 0.7,
    groundAlbedo: "#5a463a",
    ambientLift: "#1a1012",
    starIntensity: 0,
    overcast: 0.12,
  },
  night: {
    sunDir: [0.35, -0.45, -0.82],
    sunColor: "#c8dcff",
    sunIntensity: 14,
    sunAngularRadius: 0.012,
    sunDiskIntensity: 0,
    turbidity: 0.8,
    rayleigh: 1.0,
    mie: 0.6,
    mieG: 0.75,
    viewHeightKm: 0.05,
    exposure: 0.9,
    groundAlbedo: "#141822",
    ambientLift: "#02050d",
    starIntensity: 1.0,
    overcast: 0,
  },
};

export const PHYSICAL_SKY_PRESET_IDS = Object.keys(PHYSICAL_SKY_PRESETS) as PhysicalSkyPresetId[];

export interface PhysicalSkySpec {
  sunDir?: Vec3Tuple | THREE.Vector3;
  sunColor?: THREE.ColorRepresentation;
  sunIntensity?: number;
  sunAngularRadius?: number;
  sunDiskIntensity?: number;
  turbidity?: number;
  rayleigh?: number;
  mie?: number;
  mieG?: number;
  viewHeightKm?: number;
  exposure?: number;
  groundAlbedo?: THREE.ColorRepresentation;
  ambientLift?: THREE.ColorRepresentation;
  starIntensity?: number;
  overcast?: number;
}

export interface PhysicalSkyDomeOptions extends PhysicalSkySpec {
  preset?: PhysicalSkyPresetId;
  radius?: number;
  widthSegments?: number;
  heightSegments?: number;
}

export interface PhysicalSkyUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSunIntensity: { value: number };
  uSunAngularRadius: { value: number };
  uSunDiskIntensity: { value: number };
  uTurbidity: { value: number };
  uRayleigh: { value: number };
  uMie: { value: number };
  uMieG: { value: number };
  uViewHeightKm: { value: number };
  uExposure: { value: number };
  uGroundAlbedo: { value: THREE.Color };
  uAmbientLift: { value: THREE.Color };
  uStarIntensity: { value: number };
  uOvercast: { value: number };
}

export interface PhysicalSkyDomeHandle {
  mesh: THREE.Mesh<THREE.SphereGeometry, WgslMaterial>;
  material: WgslMaterial;
  uniforms: PhysicalSkyUniforms;
  set: (patch: PhysicalSkySpec) => void;
  syncWithSun: (sunDir: Vec3Tuple | THREE.Vector3, sunColor?: THREE.ColorRepresentation) => void;
  follow: (camera: THREE.Object3D | THREE.Vector3) => void;
  dispose: () => void;
}

const physicalSkyShader = {
  name: "physicalSky",
  uses: [atmosphere, hash],
  functions: `
const PI: f32 = 3.14159265359;
const ATMOSPHERE_GROUND_KM: f32 = 6360.0;
const ATMOSPHERE_TOP_KM: f32 = 6460.0;

fn phaseRayleigh(mu: f32) -> f32 {
  return 3.0 / (16.0 * PI) * (1.0 + mu * mu);
}

fn phaseCornetteShanks(mu: f32, g: f32) -> f32 {
  let g2 = g * g;
  return 3.0 / (8.0 * PI) * (1.0 - g2) * (1.0 + mu * mu)
       / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-6), 1.5));
}

fn atmosphereDensity(h: f32) -> vec3f {
  let alt = max(h, 0.0);
  return vec3f(exp(-alt / 8.0), exp(-alt / 1.2), max(0.0, 1.0 - abs(alt - 25.0) / 15.0));
}

fn atmosphereExtinction(density: vec3f, rayleighScale: f32, mieScale: f32) -> vec3f {
  const rayleigh = vec3f(5.802, 13.558, 33.1) * 1e-3;
  const mie: f32 = (3.996 + 4.40) * 1e-3;
  const ozone = vec3f(0.650, 1.881, 0.085) * 1e-3;
  return rayleigh * rayleighScale * density.x + mie * mieScale * density.y + ozone * density.z;
}

fn sunTransmittance(heightKm: f32, dir: vec3f, rayleighScale: f32, mieScale: f32) -> vec3f {
  let ro = vec3f(0.0, ATMOSPHERE_GROUND_KM + max(heightKm, 0.001), 0.0);
  if (fsRaySphere(ro, dir, vec3f(0.0), ATMOSPHERE_GROUND_KM).x > 0.0) { return vec3f(0.0); }
  let tl = fsRaySphere(ro, dir, vec3f(0.0), ATMOSPHERE_TOP_KM).y;
  if (tl <= 0.0) { return vec3f(0.0); }
  var depth = vec3f(0.0);
  let dl = tl / 10.0;
  for (var i = 0; i < 10; i++) {
    let q = ro + dir * ((f32(i) + 0.5) * dl);
    depth += atmosphereExtinction(atmosphereDensity(length(q) - ATMOSPHERE_GROUND_KM), rayleighScale, mieScale) * dl;
  }
  return exp(-depth);
}

fn atmosphereSky(rd: vec3f, sunDir: vec3f, viewHeightKm: f32, sunIntensity: f32, rayleighScale: f32, mieScale: f32, mieG: f32) -> vec3f {
  const rayleighScatter = vec3f(5.802, 13.558, 33.1) * 1e-3;
  const mieScatter: f32 = 3.996e-3;
  let ro = vec3f(0.0, ATMOSPHERE_GROUND_KM + max(viewHeightKm, 0.001), 0.0);
  let top = fsRaySphere(ro, rd, vec3f(0.0), ATMOSPHERE_TOP_KM);
  if (top.y <= 0.0) { return vec3f(0.0); }
  let ground = fsRaySphere(ro, rd, vec3f(0.0), ATMOSPHERE_GROUND_KM);
  let tStart = max(top.x, 0.0);
  let tEnd = select(top.y, ground.x, ground.x > 0.0);
  let mu = dot(rd, sunDir);
  let pR = phaseRayleigh(mu);
  let pM = phaseCornetteShanks(mu, mieG);
  const VIEW_STEPS: i32 = 16;
  const LIGHT_STEPS: i32 = 8;
  let dt = (tEnd - tStart) / f32(VIEW_STEPS);
  var radiance = vec3f(0.0);
  var transmittance = vec3f(1.0);
  for (var i = 0; i < VIEW_STEPS; i++) {
    let p = ro + rd * (tStart + (f32(i) + 0.5) * dt);
    let dens = atmosphereDensity(length(p) - ATMOSPHERE_GROUND_KM);
    var sunT = vec3f(0.0);
    if (fsRaySphere(p, sunDir, vec3f(0.0), ATMOSPHERE_GROUND_KM).x < 0.0) {
      let tl = fsRaySphere(p, sunDir, vec3f(0.0), ATMOSPHERE_TOP_KM).y;
      let dl = tl / f32(LIGHT_STEPS);
      var depth = vec3f(0.0);
      for (var j = 0; j < LIGHT_STEPS; j++) {
        let q = p + sunDir * ((f32(j) + 0.5) * dl);
        depth += atmosphereExtinction(atmosphereDensity(length(q) - ATMOSPHERE_GROUND_KM), rayleighScale, mieScale) * dl;
      }
      sunT = exp(-depth);
    }
    let scatter = sunT * (rayleighScatter * rayleighScale * dens.x * pR + mieScatter * mieScale * dens.y * pM) * sunIntensity;
    let tau = atmosphereExtinction(dens, rayleighScale, mieScale) * dt;
    radiance += transmittance * scatter * (dt * fsStepShare(tau));
    transmittance *= exp(-tau);
  }
  return radiance;
}

fn sunDisk(rd: vec3f, sunDir: vec3f, angularRadius: f32, pixelAngle: f32) -> vec3f {
  let ang = acos(clamp(dot(rd, sunDir), -1.0, 1.0));
  let edge = 1.0 - smoothstep(max(angularRadius - pixelAngle, 0.0), angularRadius + pixelAngle, ang);
  let r = saturate(ang / max(angularRadius, 1e-5));
  let muLimb = sqrt(max(1.0 - r * r, 0.0));
  let limb = pow(vec3f(max(muLimb, 1e-5)), vec3f(0.397, 0.503, 0.652));
  return edge * limb;
}

fn pcgStarfield(rd: vec3f, pixelAngle: f32) -> vec3f {
  let gridScale = 190.0;
  let p = rd * gridScale;
  let cell = floor(p);
  let f = fract(p);
  let h = fsHash33(cell);
  if (h.x < 0.992) { return vec3f(0.0); }
  let center = 0.2 + 0.6 * fsHash33(cell + vec3f(19.0, 7.0, 31.0));
  let dist = length(f - center);
  let radius = clamp(pixelAngle * gridScale * 0.85, 0.06, 0.28);
  let star = 1.0 - smoothstep(0.0, radius, dist);
  let mag = pow(max((h.x - 0.992) / 0.008, 1e-5), 2.2) * 3.5;
  let tint = mix(vec3f(0.74, 0.85, 1.0), vec3f(1.0, 0.86, 0.68), h.y);
  return tint * star * star * mag * smoothstep(0.02, 0.24, rd.y);
}
`,
  body: `
  let d = normalize(vDir);
  let pixelAngle = max(length(fwidth(d)), 1e-4);
  let sunDir = normalize(uSunDir);
  let mieScale = max(uMie * uTurbidity, 0.0);
  let rayleighScale = max(uRayleigh, 0.0);

  var sampleDir = vec3f(d.x, max(d.y, 0.002), d.z);
  sampleDir = normalize(sampleDir);

  var sky = atmosphereSky(sampleDir, sunDir, uViewHeightKm, uSunIntensity, rayleighScale, mieScale, uMieG) * uSunColor;
  let horizonGlow = pow(max(1.0 - saturate(sampleDir.y), 1e-5), 3.0);
  sky += uAmbientLift * (0.45 + 0.55 * horizonGlow);

  if (uOvercast > 0.001) {
    let lum = dot(sky, vec3f(0.2126, 0.7152, 0.0722));
    let overcastZenith = vec3f(0.42, 0.46, 0.51) * max(lum * 1.45, 0.35);
    let overcastHorizon = vec3f(0.62, 0.66, 0.70) * max(lum * 1.55, 0.48);
    let overcastCol = mix(overcastHorizon, overcastZenith, pow(max(sampleDir.y, 1e-5), 0.6));
    sky = mix(sky, overcastCol, saturate(uOvercast));
  }

  let sunT = sunTransmittance(uViewHeightKm, sunDir, rayleighScale, mieScale);
  let aboveHorizon = smoothstep(-0.015, 0.015, d.y);
  let disk = sunDisk(d, sunDir, uSunAngularRadius, pixelAngle) * sunT * uSunColor * uSunDiskIntensity * (1.0 - saturate(uOvercast));
  sky += disk * aboveHorizon;

  if (uStarIntensity > 0.001 && d.y > 0.0) {
    let dayMask = 1.0 - smoothstep(0.05, 0.35, dot(sky, vec3f(0.2126, 0.7152, 0.0722)));
    sky += pcgStarfield(d, pixelAngle) * uStarIntensity * dayMask * (1.0 - saturate(uOvercast));
  }

  if (d.y < 0.0) {
    let skyBounce = atmosphereSky(normalize(vec3f(d.x, 0.25, d.z)), sunDir, uViewHeightKm, uSunIntensity, rayleighScale, mieScale, uMieG) * uSunColor;
    let directSun = sunT * max(sunDir.y, 0.0) * uSunColor * (uSunIntensity * 0.14);
    var groundIrradiance = directSun + skyBounce * 0.65 + uAmbientLift * 1.4;
    if (uOvercast > 0.001) {
      let overcastBounce = vec3f(0.52, 0.56, 0.60) * max(dot(skyBounce, vec3f(0.2126, 0.7152, 0.0722)) * 1.4, 0.35);
      groundIrradiance = mix(groundIrradiance, overcastBounce + uAmbientLift * 1.2, saturate(uOvercast));
    }
    let groundLit = uGroundAlbedo * groundIrradiance;
    let groundMix = smoothstep(0.0, 0.06, -d.y);
    sky = mix(sky, groundLit, groundMix);
  }

  return vec4f(max(sky * uExposure, vec3f(0.0)), 1.0);
`,
};

export function createPhysicalSkyDome(opts: PhysicalSkyDomeOptions = {}): PhysicalSkyDomeHandle {
  let base = PHYSICAL_SKY_PRESETS.daylight;
  if (opts.preset !== undefined) {
    if (!Object.hasOwn(PHYSICAL_SKY_PRESETS, opts.preset)) {
      throw new Error(
        `Unknown physical sky preset ${JSON.stringify(opts.preset)}; expected ${PHYSICAL_SKY_PRESET_IDS.join(" | ")}`,
      );
    }
    base = PHYSICAL_SKY_PRESETS[opts.preset];
  }

  const uniforms: PhysicalSkyUniforms = nodeUniforms({
    uSunDir: { value: new THREE.Vector3() },
    uSunColor: { value: new THREE.Color(opts.sunColor ?? base.sunColor) },
    uSunIntensity: { value: Math.max(0, finiteOr(opts.sunIntensity, base.sunIntensity)) },
    uSunAngularRadius: {
      value: Math.max(0.001, Math.min(0.25, finiteOr(opts.sunAngularRadius, base.sunAngularRadius))),
    },
    uSunDiskIntensity: {
      value: Math.max(0, finiteOr(opts.sunDiskIntensity, base.sunDiskIntensity)),
    },
    uTurbidity: { value: Math.max(0, finiteOr(opts.turbidity, base.turbidity)) },
    uRayleigh: { value: Math.max(0, finiteOr(opts.rayleigh, base.rayleigh)) },
    uMie: { value: Math.max(0, finiteOr(opts.mie, base.mie)) },
    uMieG: { value: Math.max(-0.95, Math.min(0.98, finiteOr(opts.mieG, base.mieG))) },
    uViewHeightKm: { value: Math.max(0.001, finiteOr(opts.viewHeightKm, base.viewHeightKm)) },
    uExposure: { value: Math.max(0, finiteOr(opts.exposure, base.exposure)) },
    uGroundAlbedo: { value: new THREE.Color(opts.groundAlbedo ?? base.groundAlbedo) },
    uAmbientLift: { value: new THREE.Color(opts.ambientLift ?? base.ambientLift) },
    uStarIntensity: { value: Math.max(0, finiteOr(opts.starIntensity, base.starIntensity)) },
    uOvercast: { value: Math.max(0, Math.min(1, finiteOr(opts.overcast, base.overcast))) },
  });
  setNormalizedDir(uniforms.uSunDir.value, opts.sunDir ?? base.sunDir);

  const material = new WgslMaterial({
    ...physicalSkyShader,
    uniforms,
    vertex: atFarPlane,
    inputs: () => ({ vDir: vertexStage(normalize(positionGeometry)) }),
    settings: {
      name: `physical-sky-${opts.preset ?? "daylight"}`,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
    },
  });

  const geometry = new THREE.SphereGeometry(
    Math.max(1, finiteOr(opts.radius, 480)),
    Math.max(8, Math.round(finiteOr(opts.widthSegments, 48))),
    Math.max(6, Math.round(finiteOr(opts.heightSegments, 24))),
  );
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.name = "physical-sky-dome";

  let disposed = false;

  const set = (patch: PhysicalSkySpec): void => {
    if (patch.sunDir !== undefined) setNormalizedDir(uniforms.uSunDir.value, patch.sunDir);
    if (patch.sunColor !== undefined) uniforms.uSunColor.value.set(patch.sunColor);
    if (patch.sunIntensity !== undefined && Number.isFinite(patch.sunIntensity)) {
      uniforms.uSunIntensity.value = Math.max(0, patch.sunIntensity);
    }
    if (patch.sunAngularRadius !== undefined && Number.isFinite(patch.sunAngularRadius)) {
      uniforms.uSunAngularRadius.value = Math.max(0.001, Math.min(0.25, patch.sunAngularRadius));
    }
    if (patch.sunDiskIntensity !== undefined && Number.isFinite(patch.sunDiskIntensity)) {
      uniforms.uSunDiskIntensity.value = Math.max(0, patch.sunDiskIntensity);
    }
    if (patch.turbidity !== undefined && Number.isFinite(patch.turbidity)) {
      uniforms.uTurbidity.value = Math.max(0, patch.turbidity);
    }
    if (patch.rayleigh !== undefined && Number.isFinite(patch.rayleigh)) {
      uniforms.uRayleigh.value = Math.max(0, patch.rayleigh);
    }
    if (patch.mie !== undefined && Number.isFinite(patch.mie)) {
      uniforms.uMie.value = Math.max(0, patch.mie);
    }
    if (patch.mieG !== undefined && Number.isFinite(patch.mieG)) {
      uniforms.uMieG.value = Math.max(-0.95, Math.min(0.98, patch.mieG));
    }
    if (patch.viewHeightKm !== undefined && Number.isFinite(patch.viewHeightKm)) {
      uniforms.uViewHeightKm.value = Math.max(0.001, patch.viewHeightKm);
    }
    if (patch.exposure !== undefined && Number.isFinite(patch.exposure)) {
      uniforms.uExposure.value = Math.max(0, patch.exposure);
    }
    if (patch.groundAlbedo !== undefined) uniforms.uGroundAlbedo.value.set(patch.groundAlbedo);
    if (patch.ambientLift !== undefined) uniforms.uAmbientLift.value.set(patch.ambientLift);
    if (patch.starIntensity !== undefined && Number.isFinite(patch.starIntensity)) {
      uniforms.uStarIntensity.value = Math.max(0, patch.starIntensity);
    }
    if (patch.overcast !== undefined && Number.isFinite(patch.overcast)) {
      uniforms.uOvercast.value = Math.max(0, Math.min(1, patch.overcast));
    }
  };

  return {
    mesh,
    material,
    uniforms,
    set,
    syncWithSun(sunDir: Vec3Tuple | THREE.Vector3, sunColor?: THREE.ColorRepresentation) {
      setNormalizedDir(uniforms.uSunDir.value, sunDir);
      if (sunColor !== undefined) uniforms.uSunColor.value.set(sunColor);
    },
    follow(camera: THREE.Object3D | THREE.Vector3) {
      readWorldPos(mesh.position, camera);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

export type VolumetricCloudPresetId =
  | "cumulus"
  | "golden-cumulus"
  | "overcast-deck"
  | "storm-front"
  | "wispy-cirrus"
  | "sunset-scattered";

export type VolumetricCloudQuality = 1 | 2 | 3;

export interface VolumetricCloudPreset {
  readonly coverage: number;
  readonly density: number;
  readonly cloudBase: number;
  readonly cloudTop: number;
  readonly scale: number;
  readonly detail: number;
  readonly warp: number;
  readonly wind: Vec2Tuple;
  readonly sunDir: Vec3Tuple;
  readonly sunColor: string;
  readonly sunIntensity: number;
  readonly ambientColor: string;
  readonly shadowColor: string;
  readonly silverLining: number;
  readonly horizonFade: number;
  readonly opacity: number;
}

export const VOLUMETRIC_CLOUD_PRESETS: Readonly<
  Record<VolumetricCloudPresetId, VolumetricCloudPreset>
> = {
  cumulus: {
    coverage: 0.48,
    density: 16.0,
    cloudBase: 1.5,
    cloudTop: 3.4,
    scale: 0.42,
    detail: 0.32,
    warp: 0.25,
    wind: [0.06, 0.02],
    sunDir: [-0.45, 0.65, -0.61],
    sunColor: "#fff4de",
    sunIntensity: 1.65,
    ambientColor: "#5c7ca8",
    shadowColor: "#24344d",
    silverLining: 0.75,
    horizonFade: 1.0,
    opacity: 1.0,
  },
  "golden-cumulus": {
    coverage: 0.5,
    density: 18.0,
    cloudBase: 1.5,
    cloudTop: 3.3,
    scale: 0.45,
    detail: 0.35,
    warp: 0.28,
    wind: [0.055, 0.015],
    sunDir: [-0.68, 0.14, -0.72],
    sunColor: "#ff9e52",
    sunIntensity: 2.1,
    ambientColor: "#484e78",
    shadowColor: "#1d1b2e",
    silverLining: 0.95,
    horizonFade: 1.0,
    opacity: 1.0,
  },
  "overcast-deck": {
    coverage: 0.84,
    density: 14.0,
    cloudBase: 1.2,
    cloudTop: 2.6,
    scale: 0.34,
    detail: 0.22,
    warp: 0.2,
    wind: [0.04, 0.02],
    sunDir: [0.2, 0.85, 0.48],
    sunColor: "#d8e0e8",
    sunIntensity: 0.85,
    ambientColor: "#636d78",
    shadowColor: "#2a3038",
    silverLining: 0.25,
    horizonFade: 1.1,
    opacity: 0.95,
  },
  "storm-front": {
    coverage: 0.78,
    density: 24.0,
    cloudBase: 1.1,
    cloudTop: 4.2,
    scale: 0.32,
    detail: 0.42,
    warp: 0.45,
    wind: [0.12, 0.04],
    sunDir: [-0.35, 0.42, -0.84],
    sunColor: "#c2cedc",
    sunIntensity: 1.05,
    ambientColor: "#364254",
    shadowColor: "#101620",
    silverLining: 0.6,
    horizonFade: 0.95,
    opacity: 1.0,
  },
  "wispy-cirrus": {
    coverage: 0.34,
    density: 5.5,
    cloudBase: 6.0,
    cloudTop: 7.4,
    scale: 0.58,
    detail: 0.48,
    warp: 0.85,
    wind: [0.09, 0.03],
    sunDir: [-0.45, 0.65, -0.61],
    sunColor: "#fff6e6",
    sunIntensity: 1.5,
    ambientColor: "#7896bd",
    shadowColor: "#3c5270",
    silverLining: 0.65,
    horizonFade: 0.85,
    opacity: 0.75,
  },
  "sunset-scattered": {
    coverage: 0.44,
    density: 15.5,
    cloudBase: 1.7,
    cloudTop: 3.5,
    scale: 0.48,
    detail: 0.36,
    warp: 0.38,
    wind: [0.065, -0.02],
    sunDir: [-0.71, 0.06, -0.7],
    sunColor: "#ff6e3a",
    sunIntensity: 2.25,
    ambientColor: "#503b66",
    shadowColor: "#1b1429",
    silverLining: 1.0,
    horizonFade: 1.0,
    opacity: 1.0,
  },
};

export const VOLUMETRIC_CLOUD_PRESET_IDS = Object.keys(
  VOLUMETRIC_CLOUD_PRESETS,
) as VolumetricCloudPresetId[];

export interface VolumetricCloudSpec {
  coverage?: number;
  density?: number;
  cloudBase?: number;
  cloudTop?: number;
  scale?: number;
  detail?: number;
  warp?: number;
  wind?: Vec2Tuple | THREE.Vector2;
  sunDir?: Vec3Tuple | THREE.Vector3;
  sunColor?: THREE.ColorRepresentation;
  sunIntensity?: number;
  ambientColor?: THREE.ColorRepresentation;
  shadowColor?: THREE.ColorRepresentation;
  silverLining?: number;
  horizonFade?: number;
  opacity?: number;
  quality?: VolumetricCloudQuality;
}

export interface VolumetricCloudDomeOptions extends VolumetricCloudSpec {
  preset?: VolumetricCloudPresetId;
  radius?: number;
  widthSegments?: number;
  heightSegments?: number;
}

export interface VolumetricCloudUniforms {
  uTime: { value: number };
  uCoverage: { value: number };
  uDensity: { value: number };
  uCloudBase: { value: number };
  uCloudTop: { value: number };
  uScale: { value: number };
  uDetail: { value: number };
  uWarp: { value: number };
  uWind: { value: THREE.Vector2 };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSunIntensity: { value: number };
  uAmbientColor: { value: THREE.Color };
  uShadowColor: { value: THREE.Color };
  uSilverLining: { value: number };
  uHorizonFade: { value: number };
  uOpacity: { value: number };
  uSteps: { value: number };
  uLightSteps: { value: number };
  uOctaves: { value: number };
}

export interface VolumetricCloudDomeHandle {
  mesh: THREE.Mesh<THREE.SphereGeometry, WgslMaterial>;
  material: WgslMaterial;
  uniforms: VolumetricCloudUniforms;
  update: (t: number) => void;
  set: (patch: VolumetricCloudSpec) => void;
  syncWithSun: (sunDir: Vec3Tuple | THREE.Vector3, sunColor?: THREE.ColorRepresentation) => void;
  follow: (camera: THREE.Object3D | THREE.Vector3) => void;
  dispose: () => void;
}

const volumetricCloudShader = {
  name: "volumetricCloud",
  uses: [atmosphere, hash, noise],
  functions: `
const PI: f32 = 3.14159265359;
const R_EARTH: f32 = 6360.0;
const MAX_STEPS: i32 = 72;
const MAX_LIGHT_STEPS: i32 = 5;

fn cloudDensity(p: vec3f, octaves: i32, footprint: f32, heightFrac: ptr<function, f32>) -> f32 {
  let alt = length(p) - R_EARTH;
  let thickness = max(uCloudTop - uCloudBase, 0.05);
  *heightFrac = saturate((alt - uCloudBase) / thickness);
  let profile = smoothstep(0.0, 0.14, (*heightFrac)) * (1.0 - smoothstep(0.42, 1.0, (*heightFrac)));
  if (profile <= 1.0 - uCoverage) { return 0.0; }

  let windShift = vec3f(uWind.x, 0.0, uWind.y) * uTime;
  var q = vec3f(p.x, alt, p.z) * uScale + windShift;
  if (uWarp > 0.001) {
    let w = vec2f(
      fsGradientNoise3(q * 0.45 + vec3f(3.1, 0.0, 7.4)),
      fsGradientNoise3(q * 0.45 + vec3f(-6.7, 2.3, 4.9))
    );
    let lanes1 = q.xz + w * uWarp;
    q = vec3f(lanes1.x, q.y, lanes1.y);
  }

  let baseN = saturate(0.5 + 0.9 * fsFbmLod3(q, octaves, footprint * uScale));
  var shape = saturate((baseN * profile - (1.0 - uCoverage)) / max(uCoverage, 1e-4));
  if (shape <= 0.001) { return 0.0; }

  if (uDetail > 0.001) {
    let erode = 0.5 + 0.5 * fsFbmLod3(q * 2.6 - windShift * 0.6, max(octaves - 1, 1), footprint * uScale * 2.6);
    let edgeMask = 1.0 - shape;
    shape = saturate(shape - uDetail * edgeMask * (1.0 - erode) * 0.85);
  }
  return shape * uDensity;
}
`,
  body: `
  let rd = normalize(vDir);
  let pixelAngle = max(length(fwidth(rd)), 1e-4);

  if (rd.y <= 0.0 || uCoverage <= 0.001 || uDensity <= 0.001 || uOpacity <= 0.001) {
    discard;
  }

  let ro = vec3f(0.0, R_EARTH + 0.05, 0.0);
  let hitBase = fsRaySphere(ro, rd, vec3f(0.0), R_EARTH + uCloudBase);
  let hitTop = fsRaySphere(ro, rd, vec3f(0.0), R_EARTH + uCloudTop);
  if (hitBase.y <= 0.0 || hitTop.y <= hitBase.y) {
    discard;
  }

  let t0 = hitBase.y;
  let maxSpan = max((uCloudTop - uCloudBase) * 14.0, 16.0);
  let t1 = min(hitTop.y, t0 + maxSpan);
  if (t1 <= t0) {
    discard;
  }

  let steps = clamp(i32(uSteps), 8, MAX_STEPS);
  let lightSteps = clamp(i32(uLightSteps), 1, MAX_LIGHT_STEPS);
  let dt = (t1 - t0) / f32(steps);
  let jitter = mix(0.42, 0.58, fsHash12(floor(screenCoordinate)));
  var t = t0 + dt * jitter;

  let sunDir = normalize(uSunDir);
  let mu = dot(rd, sunDir);
  let phase = 4.0 * PI * fsDualLobePhase(mu, 0.68, -0.25, 0.66);
  let viewWidth = dt * mix(0.42, 0.72, rd.y);
  let thickness = max(uCloudTop - uCloudBase, 0.05);
  let lightDt = (thickness * 0.85) / f32(lightSteps);

  var radiance = vec3f(0.0);
  var transmittance = vec3f(1.0);

  for (var i = 0; i < MAX_STEPS; i++) {
    if (i >= steps) { break; }
    let p = ro + rd * t;
    var h: f32;
    let sigma = cloudDensity(p, i32(uOctaves), max(viewWidth, t * pixelAngle), &h);
    if (sigma > 0.001) {
      var opticalDepth = 0.0;
      for (var j = 0; j < MAX_LIGHT_STEPS; j++) {
        if (j >= lightSteps) { break; }
        let q = p + sunDir * ((f32(j) + 0.5) * lightDt);
        var qh: f32;
        opticalDepth += cloudDensity(q, 2, lightDt * 0.5, &qh) * lightDt;
      }
      let powderMix = (0.5 - 0.5 * mu) * saturate(uSilverLining);
      let directAtten = mix(exp(-opticalDepth), fsBeerPowder(opticalDepth), powderMix);
      let sunlight = uSunColor * uSunIntensity * phase * directAtten * smoothstep(-0.08, 0.12, sunDir.y);
      let ambient = mix(uShadowColor, uAmbientColor, 0.25 + 0.75 * h);
      let tau = vec3f(sigma * dt);
      radiance += transmittance * sigma * (sunlight + ambient) * (dt * fsStepShare(tau));
      transmittance *= exp(-tau);
    }
    if (transmittance.x < 0.01) { break; }
    t += dt;
  }

  let op = saturate(1.0 - transmittance.x);
  let horizonFade = smoothstep(0.0, 0.14, rd.y) * exp(-max(uHorizonFade, 0.0) * t0 * 0.028);
  let alpha = saturate(op * horizonFade * uOpacity);
  if (alpha < 0.001) {
    discard;
  }

  let unpremul = radiance / max(op, 1e-4);
  return vec4f(max(unpremul, vec3f(0.0)), alpha);
`,
};

function qualityBudgets(quality: VolumetricCloudQuality): {
  steps: number;
  lightSteps: number;
  octaves: number;
} {
  if (quality === 1) return { steps: 24, lightSteps: 2, octaves: 3 };
  if (quality === 3) return { steps: 72, lightSteps: 5, octaves: 5 };
  return { steps: 44, lightSteps: 3, octaves: 4 };
}

function clampQuality(v: number | undefined): VolumetricCloudQuality {
  if (v === 1) return 1;
  if (v === 3) return 3;
  return 2;
}

export function createVolumetricCloudDome(
  opts: VolumetricCloudDomeOptions = {},
): VolumetricCloudDomeHandle {
  let base = VOLUMETRIC_CLOUD_PRESETS.cumulus;
  if (opts.preset !== undefined) {
    if (!Object.hasOwn(VOLUMETRIC_CLOUD_PRESETS, opts.preset)) {
      throw new Error(
        `Unknown volumetric cloud preset ${JSON.stringify(opts.preset)}; expected ${VOLUMETRIC_CLOUD_PRESET_IDS.join(" | ")}`,
      );
    }
    base = VOLUMETRIC_CLOUD_PRESETS[opts.preset];
  }

  const cloudBase = Math.max(0.1, finiteOr(opts.cloudBase, base.cloudBase));
  const cloudTop = Math.max(cloudBase + 0.1, finiteOr(opts.cloudTop, base.cloudTop));
  const budget = qualityBudgets(clampQuality(opts.quality));

  const wind =
    opts.wind instanceof THREE.Vector2
      ? new THREE.Vector2(finiteOr(opts.wind.x, base.wind[0]), finiteOr(opts.wind.y, base.wind[1]))
      : new THREE.Vector2(
          finiteOr(opts.wind?.[0], base.wind[0]),
          finiteOr(opts.wind?.[1], base.wind[1]),
        );

  const uniforms: VolumetricCloudUniforms = nodeUniforms({
    uTime: { value: 0 },
    uCoverage: { value: Math.max(0, Math.min(1, finiteOr(opts.coverage, base.coverage))) },
    uDensity: { value: Math.max(0, finiteOr(opts.density, base.density)) },
    uCloudBase: { value: cloudBase },
    uCloudTop: { value: cloudTop },
    uScale: { value: Math.max(0.02, finiteOr(opts.scale, base.scale)) },
    uDetail: { value: Math.max(0, Math.min(1, finiteOr(opts.detail, base.detail))) },
    uWarp: { value: Math.max(0, Math.min(2, finiteOr(opts.warp, base.warp))) },
    uWind: { value: wind },
    uSunDir: { value: new THREE.Vector3() },
    uSunColor: { value: new THREE.Color(opts.sunColor ?? base.sunColor) },
    uSunIntensity: { value: Math.max(0, finiteOr(opts.sunIntensity, base.sunIntensity)) },
    uAmbientColor: { value: new THREE.Color(opts.ambientColor ?? base.ambientColor) },
    uShadowColor: { value: new THREE.Color(opts.shadowColor ?? base.shadowColor) },
    uSilverLining: {
      value: Math.max(0, Math.min(1, finiteOr(opts.silverLining, base.silverLining))),
    },
    uHorizonFade: { value: Math.max(0, finiteOr(opts.horizonFade, base.horizonFade)) },
    uOpacity: { value: Math.max(0, Math.min(1, finiteOr(opts.opacity, base.opacity))) },
    uSteps: { value: budget.steps },
    uLightSteps: { value: budget.lightSteps },
    uOctaves: { value: budget.octaves },
  });
  setNormalizedDir(uniforms.uSunDir.value, opts.sunDir ?? base.sunDir);

  const material = new WgslMaterial({
    ...volumetricCloudShader,
    uniforms,
    vertex: atFarPlane,
    inputs: () => ({ vDir: vertexStage(normalize(positionGeometry)), screenCoordinate }),
    settings: {
      name: `volumetric-cloud-${opts.preset ?? "cumulus"}`,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
    },
  });

  const geometry = new THREE.SphereGeometry(
    Math.max(1, finiteOr(opts.radius, 460)),
    Math.max(8, Math.round(finiteOr(opts.widthSegments, 48))),
    Math.max(6, Math.round(finiteOr(opts.heightSegments, 24))),
  );
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -995;
  mesh.name = "volumetric-cloud-dome";

  let disposed = false;

  const set = (patch: VolumetricCloudSpec): void => {
    if (patch.coverage !== undefined && Number.isFinite(patch.coverage)) {
      uniforms.uCoverage.value = Math.max(0, Math.min(1, patch.coverage));
    }
    if (patch.density !== undefined && Number.isFinite(patch.density)) {
      uniforms.uDensity.value = Math.max(0, patch.density);
    }
    if (patch.cloudBase !== undefined && Number.isFinite(patch.cloudBase)) {
      uniforms.uCloudBase.value = Math.max(0.1, patch.cloudBase);
      if (uniforms.uCloudTop.value <= uniforms.uCloudBase.value + 0.05) {
        uniforms.uCloudTop.value = uniforms.uCloudBase.value + 0.1;
      }
    }
    if (patch.cloudTop !== undefined && Number.isFinite(patch.cloudTop)) {
      uniforms.uCloudTop.value = Math.max(uniforms.uCloudBase.value + 0.1, patch.cloudTop);
    }
    if (patch.scale !== undefined && Number.isFinite(patch.scale)) {
      uniforms.uScale.value = Math.max(0.02, patch.scale);
    }
    if (patch.detail !== undefined && Number.isFinite(patch.detail)) {
      uniforms.uDetail.value = Math.max(0, Math.min(1, patch.detail));
    }
    if (patch.warp !== undefined && Number.isFinite(patch.warp)) {
      uniforms.uWarp.value = Math.max(0, Math.min(2, patch.warp));
    }
    if (patch.wind !== undefined) {
      const wx = patch.wind instanceof THREE.Vector2 ? patch.wind.x : patch.wind[0];
      const wy = patch.wind instanceof THREE.Vector2 ? patch.wind.y : patch.wind[1];
      uniforms.uWind.value.set(
        finiteOr(wx, uniforms.uWind.value.x),
        finiteOr(wy, uniforms.uWind.value.y),
      );
    }
    if (patch.sunDir !== undefined) setNormalizedDir(uniforms.uSunDir.value, patch.sunDir);
    if (patch.sunColor !== undefined) uniforms.uSunColor.value.set(patch.sunColor);
    if (patch.sunIntensity !== undefined && Number.isFinite(patch.sunIntensity)) {
      uniforms.uSunIntensity.value = Math.max(0, patch.sunIntensity);
    }
    if (patch.ambientColor !== undefined) uniforms.uAmbientColor.value.set(patch.ambientColor);
    if (patch.shadowColor !== undefined) uniforms.uShadowColor.value.set(patch.shadowColor);
    if (patch.silverLining !== undefined && Number.isFinite(patch.silverLining)) {
      uniforms.uSilverLining.value = Math.max(0, Math.min(1, patch.silverLining));
    }
    if (patch.horizonFade !== undefined && Number.isFinite(patch.horizonFade)) {
      uniforms.uHorizonFade.value = Math.max(0, patch.horizonFade);
    }
    if (patch.opacity !== undefined && Number.isFinite(patch.opacity)) {
      uniforms.uOpacity.value = Math.max(0, Math.min(1, patch.opacity));
    }
    if (patch.quality !== undefined) {
      const next = qualityBudgets(clampQuality(patch.quality));
      uniforms.uSteps.value = next.steps;
      uniforms.uLightSteps.value = next.lightSteps;
      uniforms.uOctaves.value = next.octaves;
    }
  };

  return {
    mesh,
    material,
    uniforms,
    update(t: number) {
      uniforms.uTime.value = Number.isFinite(t) ? (t === 0 ? 0 : t) : 0;
    },
    set,
    syncWithSun(sunDir: Vec3Tuple | THREE.Vector3, sunColor?: THREE.ColorRepresentation) {
      setNormalizedDir(uniforms.uSunDir.value, sunDir);
      if (sunColor !== undefined) uniforms.uSunColor.value.set(sunColor);
    },
    follow(camera: THREE.Object3D | THREE.Vector3) {
      readWorldPos(mesh.position, camera);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

export interface HorizonSkirtOptions {
  radius?: number;
  groundY?: number;
  groundColor?: THREE.ColorRepresentation;
  hazeColor?: THREE.ColorRepresentation;
  fadeLow?: number;
  fadeHigh?: number;
  segments?: number;
  name?: string;
}

export interface HorizonSkirtHandle {
  group: THREE.Group;
  ground: THREE.Mesh<THREE.CircleGeometry, THREE.MeshStandardMaterial>;
  dome: THREE.Mesh<THREE.SphereGeometry, WgslMaterial>;
  update: (
    camera: THREE.Object3D | THREE.Vector3,
    fog?: THREE.Fog | THREE.FogExp2 | null,
  ) => void;
  setColor: (color: THREE.ColorRepresentation) => void;
  dispose: () => void;
}

const horizonSkirtShader = {
  name: "horizonSkirt",
  body: `
  let d = normalize(vDir);
  return vec4f(uColor, 1.0 - smoothstep(uFadeLow, uFadeHigh, d.y));
`,
};

export function createHorizonSkirt(opts: HorizonSkirtOptions = {}): HorizonSkirtHandle {
  const radius = Math.max(10, finiteOr(opts.radius, 800));
  const segments = Math.max(16, Math.round(finiteOr(opts.segments, 48)));
  const fadeLow = finiteOr(opts.fadeLow, -0.02);
  const fadeHigh = Math.max(fadeLow + 1e-4, finiteOr(opts.fadeHigh, 0.14));

  const group = new THREE.Group();
  group.name = opts.name ?? "HorizonSkirt";

  const groundGeo = new THREE.CircleGeometry(radius, segments);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshStandardMaterial({
    name: "horizon-far-ground",
    color: opts.groundColor ?? 0x8e8f8a,
    roughness: 1,
    metalness: 0,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.y = finiteOr(opts.groundY, -3);
  ground.receiveShadow = false;
  ground.frustumCulled = false;

  const hazeMat = new WgslMaterial({
    ...horizonSkirtShader,
    uniforms: {
      uColor: { value: new THREE.Color(opts.hazeColor ?? 0xb8c6d0) },
      uFadeLow: { value: fadeLow },
      uFadeHigh: { value: fadeHigh },
    },
    inputs: () => ({ vDir: vertexStage(normalize(positionGeometry)) }),
    settings: {
      name: "horizon-haze-band",
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    },
  });
  const domeGeo = new THREE.SphereGeometry(radius * 0.98, segments, 24);
  const dome = new THREE.Mesh(domeGeo, hazeMat);
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  group.add(ground, dome);

  const camPos = new THREE.Vector3();
  let disposed = false;

  return {
    group,
    ground,
    dome,
    update(camera, fog) {
      readWorldPos(camPos, camera);
      ground.position.x = camPos.x;
      ground.position.z = camPos.z;
      dome.position.copy(camPos);
      if (fog) (hazeMat.uniforms.uColor as { value: THREE.Color }).value.copy(fog.color);
    },
    setColor(color) {
      (hazeMat.uniforms.uColor as { value: THREE.Color }).value.set(color);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      groundGeo.dispose();
      groundMat.dispose();
      domeGeo.dispose();
      hazeMat.dispose();
    },
  };
}

export interface DualHdriSkyEntry {
  url: string;
  sunOffsetDeg?: number;
  displayGain?: number;
  crisp?: number;
  tint?: THREE.ColorRepresentation;
  tintEnvironment?: boolean;
}

export const TROPICAL_SKY_FILES = {
  day: {
    url: "hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr",
    sunOffsetDeg: 56,
    displayGain: 1.14,
  },
  sunset: {
    url: "hdri/belfast_sunset_puresky_4k.hdr",
    sunOffsetDeg: 54,
    displayGain: 1,
  },
} as const satisfies Record<string, DualHdriSkyEntry>;

export interface DualHdriSkyOptions {
  skies: Record<string, DualHdriSkyEntry>;
  crispUrl?: string;
  crispStops?: number;
  crispZero?: number;
  groundBounce?: boolean | THREE.ColorRepresentation;
  tintEnvironment?: boolean;
}

export interface DualHdriSkyMix {
  from: string;
  to: string;
  mix: number;
  turnFrom: number;
  turnTo: number;
  gainFrom: number;
  gainTo: number;
  tintFrom?: THREE.ColorRepresentation;
  tintTo?: THREE.ColorRepresentation;
  disc?: {
    azimuth: number;
    elevation: number;
    size: number;
    color: THREE.ColorRepresentation;
    glow: number;
    veil?: number;
  };
  haze: THREE.ColorRepresentation;
  hazeAmount: number;
  cover?: number;
}

export interface DualHdriSkyHandle {
  dome: THREE.Mesh<THREE.SphereGeometry, WgslMaterial>;
  sun: HdriSun;
  light: THREE.Color;
  envTint: THREE.Color;
  skies: Record<
    string,
    { env: THREE.Texture; equirect: THREE.DataTexture; sun: HdriSun; average: THREE.Color }
  >;
  set: (scene: THREE.Scene, mix: DualHdriSkyMix, envIntensity: number) => void;
  dispose: () => void;
}

const dualSkyShader = {
  name: "dualSky",
  uses: [hash],
  functions: `
fn dualSkyHash(p: vec2f) -> f32 {
  let q = vec2i(floor(p));
  let h = fsPcg1d(u32(q.x) + fsPcg1d(u32(q.y) + 1013904223u));
  return f32(h >> 8u) * (1.0 / 16777216.0);
}
fn dualSkyValue(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dualSkyHash(i), dualSkyHash(i + vec2f(1.0, 0.0)), f.x),
    mix(dualSkyHash(i + vec2f(0.0, 1.0)), dualSkyHash(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}
fn dualSkyFbm(p_in: vec2f) -> f32 {
  var p = p_in;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i++) {
    s += a * dualSkyValue(p);
    p = mat2x2f(1.6, -1.2, 1.2, 1.6) * p + 7.7;
    a *= 0.5;
  }
  return s;
}

fn dualSkyPano(t: texture_2d<f32>, tSampler: sampler, d_in: vec3f, a: f32, crisp: f32) -> vec3f {
  var d = d_in;
  let c = cos(a);
  let s = sin(a);
  let lanes1 = vec2f(c * d.x - s * d.z, s * d.x + c * d.z);
  d = vec3f(lanes1.x, d.y, lanes1.y);
  let uv = vec2f(atan2(d.z, d.x) * 0.15915494309189535 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.3183098861837907 + 0.5);
  var sky = textureSampleLevel(t, tSampler, uv, 0.0).rgb;
  if (crisp > 0.0) {
    sky *= exp2((textureSampleLevel(tCrisp, tCrispSampler, vec2f(uv.x, uv.y * 2.0 - 1.0), 0.0).r - uCrispZero) / uCrispStops * crisp);
    let blue = smoothstep(0.08, 0.5, 1.0 - sky.r / max(sky.b, 1e-4));
    sky = mix(vec3f(dot(sky, vec3f(0.3, 0.55, 0.15))), sky, 1.0 + 0.35 * blue) * mix(vec3f(1.1), vec3f(0.6, 0.86, 1.22), blue);
  }
  return max(sky, vec3f(0.0));
}
`,
  body: `
  let d = normalize(vDir);
  var q = d;
  q.y = max(q.y, 0.002);
  let skyA = dualSkyPano(tA, tASampler, q, uTurnA, uCrisp.x);
  let skyB = dualSkyPano(tB, tBSampler, q, uTurnB, uCrisp.y);
  var c = mix(skyA * uGainA, skyB * uGainB, uMix);
  if (uCover > 0.0) {
    let at = q.xz / (q.y + 0.12);
    let lumps = dualSkyFbm(at * 1.3 + 4.0) * 0.65 + dualSkyFbm(at * 4.1) * 0.35;
    let grey = mix(vec3f(0.2, 0.22, 0.26), vec3f(0.78, 0.8, 0.84), smoothstep(0.24, 0.66, lumps));
    c = mix(c, grey, uCover * smoothstep(0.0, 0.1, q.y + 0.04));
  }
  c = mix(c, uHaze, uHazeAmount * exp(-max(d.y, 0.0) * 9.0));
  if (uDisc.w > 0.0) {
    let a = acos(clamp(dot(d, uDisc.xyz), -1.0, 1.0));
    let behind = mix(skyA, skyB, uMix);
    let cloud = smoothstep(0.62, 0.9, behind.r / max(behind.b, 1e-4)) * uVeil;
    let side = normalize(vec3f(uDisc.z, 0.0, -uDisc.x) + vec3f(1e-5, 0.0, 0.0));
    let face = vec2f(dot(d, side), d.y - uDisc.y) / uDisc.w;
    let seas = 1.0 - uVeil * (0.35 + 0.5 * smoothstep(0.35, 0.65, dualSkyFbm(face * 1.5 + 5.0)));
    c += uDiscColor * ((1.0 - smoothstep(uDisc.w * 0.86, uDisc.w, a)) * (1.0 - 0.8 * cloud) * seas + uGlow * exp(-a * 9.0) * 0.05 + uGlow * exp(-a * 40.0) * 0.12);
  }
  return vec4f(min(c, vec3f(60.0)), 1.0);
`,
};

function averageUpperSky(equirect: THREE.DataTexture): THREE.Color {
  const image = equirect.image as unknown as
    | {
        data?: Uint16Array | Float32Array | null;
        width?: number;
        height?: number;
      }
    | null
    | undefined;
  const data = image?.data;
  const width = image?.width ?? 0;
  const height = image?.height ?? 0;
  if (!data || !(width > 0) || !(height > 0)) {
    throw new Error(
      "averageUpperSky requires a live equirect texture with pixel data; pass { keepEquirect: true } to loadSky when using backdrop: 'none'",
    );
  }
  const isHalf = data instanceof Uint16Array;
  const read = (idx: number) => (isHalf ? THREE.DataUtils.fromHalfFloat(data[idx]!) : data[idx]!);
  const stepY = Math.max(1, Math.min(16, Math.floor(height / 16)));
  const stepX = Math.max(1, Math.min(16, Math.floor(width / 16)));
  let r = 0;
  let g = 0;
  let b = 0;
  let weight = 0;
  for (let row = 0; row < height / 2; row += stepY) {
    const el = (0.5 - (row + 0.5) / height) * Math.PI;
    const w = Math.max(0, Math.cos(el) * Math.sin(el));
    for (let col = 0; col < width; col += stepX) {
      const i = (row * width + col) * 4;
      r += Math.min(read(i), 6) * w;
      g += Math.min(read(i + 1), 6) * w;
      b += Math.min(read(i + 2), 6) * w;
      weight += w;
    }
  }
  if (!(weight > 1e-8)) return new THREE.Color(1, 1, 1);
  return new THREE.Color(r / weight, g / weight, b / weight);
}

export async function createDualHdriSky(
  renderer: THREE.WebGPURenderer,
  opts: DualHdriSkyOptions,
): Promise<DualHdriSkyHandle> {
  const names = Object.keys(opts.skies);
  if (!names.length) {
    throw new Error("createDualHdriSky: at least one sky entry is required");
  }
  const crispStops = Math.max(1e-4, finiteOr(opts.crispStops, 48 / 255));
  const crispZero = finiteOr(opts.crispZero, 128 / 255);

  const fallbackCrisp = new THREE.DataTexture(new Uint8Array([128]), 1, 1, THREE.RedFormat);
  fallbackCrisp.minFilter = THREE.LinearFilter;
  fallbackCrisp.magFilter = THREE.LinearFilter;
  fallbackCrisp.needsUpdate = true;

  const [crispSettled, ...skySettled] = await Promise.allSettled([
    opts.crispUrl ? new THREE.TextureLoader().loadAsync(opts.crispUrl) : Promise.resolve(null),
    ...names.map((n) =>
      loadSky(renderer, opts.skies[n]!.url, {
        backdrop: "none",
        sun: "key",
        groundBounce: opts.groundBounce,
        keepEquirect: true,
        keepLightEquirect: true,
        lightEquirectMaxWidth: 1024,
      }),
    ),
  ]);
  const failed =
    crispSettled.status === "rejected"
      ? crispSettled
      : skySettled.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) {
    fallbackCrisp.dispose();
    if (crispSettled.status === "fulfilled") crispSettled.value?.dispose();
    for (const r of skySettled) {
      if (r.status === "fulfilled") r.value.dispose();
    }
    throw failed.reason;
  }
  const crispLoaded = (crispSettled as PromiseFulfilledResult<THREE.Texture | null>).value;
  const loaded = skySettled.map(
    (r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof loadSky>>>).value,
  );

  let crispTex: THREE.Texture = fallbackCrisp;
  const loadedByName: Record<string, (typeof loaded)[number] & { average: THREE.Color }> = {};
  try {
    if (crispLoaded) {
      crispLoaded.format = THREE.RedFormat;
      crispLoaded.wrapS = THREE.RepeatWrapping;
      crispLoaded.generateMipmaps = false;
      crispLoaded.minFilter = THREE.LinearFilter;
      crispLoaded.needsUpdate = true;
      crispTex = crispLoaded;
    }

    names.forEach((n, i) => {
      const item = loaded[i]!;
      const t = item.equirect as THREE.DataTexture;
      t.minFilter = THREE.LinearFilter;
      t.wrapS = THREE.RepeatWrapping;
      t.needsUpdate = true;
      loadedByName[n] = { ...item, average: averageUpperSky(t) };
    });
  } catch (err) {
    fallbackCrisp.dispose();
    crispLoaded?.dispose();
    for (const item of loaded) item.dispose();
    throw err;
  }

  const first = loadedByName[names[0]!]!;
  const uniforms = nodeUniforms({
    tA: { value: first.equirect as THREE.Texture },
    tB: { value: first.equirect as THREE.Texture },
    tCrisp: { value: crispTex },
    uCrisp: { value: new THREE.Vector2(0, 0) },
    uTurnA: { value: 0 },
    uTurnB: { value: 0 },
    uGainA: { value: new THREE.Color(1, 1, 1) },
    uGainB: { value: new THREE.Color(1, 1, 1) },
    uMix: { value: 0 },
    uDisc: { value: new THREE.Vector4(0, 1, 0, 0) },
    uDiscColor: { value: new THREE.Color(0, 0, 0) },
    uGlow: { value: 0 },
    uVeil: { value: 0 },
    uHaze: { value: new THREE.Color() },
    uHazeAmount: { value: 0 },
    uCover: { value: 0 },
    uCrispZero: { value: crispZero },
    uCrispStops: { value: crispStops },
  });

  const domeGeo = new THREE.SphereGeometry(1, 48, 32);
  const domeMat = new WgslMaterial({
    ...dualSkyShader,
    uniforms,
    vertex: () =>
      cameraProjectionMatrix.mul(vec4(mat3(cameraViewMatrix).mul(positionGeometry), 1)).xyww,
    inputs: () => ({ vDir: vertexStage(positionGeometry) }),
    settings: {
      name: "dual-hdri-sky",
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
    },
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.name = "DualHdriSky";
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  dome.castShadow = false;

  const light = new THREE.Color();
  const envTint = new THREE.Color(1, 1, 1);
  const scratchA = new THREE.Color();
  const scratchB = new THREE.Color();
  const want = new THREE.Color();
  const entryTintScratch = new THREE.Color();
  const tintedPmremCache = new Map<string, THREE.RenderTarget>();
  let tint: {
    quad: THREE.QuadMesh;
    source: THREE.TextureNode;
    chroma: THREE.UniformNode<"color", THREE.Color>;
  } | null = null;
  let tintPmrem: THREE.PMREMGenerator | null = null;
  let tintPmremRenderer: THREE.WebGPURenderer | null = null;
  let disposed = false;

  const ensureTintedEnv = (
    mainKey: string,
    srcEquirect: THREE.Texture,
    srcEnv: THREE.Texture,
    chroma: THREE.Color,
  ): THREE.Texture => {
    if (disposed) return srcEnv;
    const img = srcEquirect.image as { width?: number; height?: number } | undefined;
    const w = img?.width ?? 0;
    const h = img?.height ?? 0;
    if (
      w <= 0 ||
      h <= 0 ||
      typeof renderer?.render !== "function" ||
      typeof renderer?.setRenderTarget !== "function"
    ) {
      return srcEnv;
    }
    const rtW = Math.min(w, 1024);
    const rtH = Math.max(1, Math.round((h * rtW) / w));
    const qR = Math.round(chroma.r * 24) / 24;
    const qG = Math.round(chroma.g * 24) / 24;
    const qB = Math.round(chroma.b * 24) / 24;
    if (qR === 1 && qG === 1 && qB === 1) return srcEnv;
    const key = `${mainKey}:${qR.toFixed(3)}:${qG.toFixed(3)}:${qB.toFixed(3)}:${rtW}x${rtH}`;
    const existing = tintedPmremCache.get(key);
    if (existing) {
      tintedPmremCache.delete(key);
      tintedPmremCache.set(key, existing);
      return existing.texture;
    }

    if (!tint) {
      const source = uniformTexture(srcEquirect);
      const chroma = uniform(new THREE.Color());
      const material = new THREE.NodeMaterial();
      material.name = "dual-hdri-env-tint";
      material.depthTest = false;
      material.depthWrite = false;
      material.blending = THREE.NoBlending;
      const texel = source.sample(screenUV);
      material.fragmentNode = vec4(texel.rgb.mul(chroma), texel.a);
      tint = { quad: new THREE.QuadMesh(material), source, chroma };
    }
    const tintedEquirectTarget = new THREE.RenderTarget(rtW, rtH, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false,
    });
    tintedEquirectTarget.texture.mapping = THREE.EquirectangularReflectionMapping;
    tintedEquirectTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;
    tint.source.value = srcEquirect;
    tint.chroma.value.setRGB(qR, qG, qB);
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    try {
      renderer.autoClear = true;
      renderer.setRenderTarget(tintedEquirectTarget);
      tint.quad.render(renderer);
      if (!tintPmrem || tintPmremRenderer !== renderer) {
        tintPmrem?.dispose();
        tintPmrem = new THREE.PMREMGenerator(renderer);
        tintPmremRenderer = renderer;
      }
      const pmremTarget = tintPmrem.fromEquirectangular(tintedEquirectTarget.texture);
      if (tintedPmremCache.size >= 8) {
        const oldestKey = tintedPmremCache.keys().next().value;
        if (oldestKey !== undefined) {
          tintedPmremCache.get(oldestKey)?.dispose();
          tintedPmremCache.delete(oldestKey);
        }
      }
      tintedPmremCache.set(key, pmremTarget);
      return pmremTarget.texture;
    } finally {
      tintedEquirectTarget.dispose();
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
    }
  };

  const skiesOut = Object.fromEntries(
    names.map((n) => {
      const s = loadedByName[n]!;
      return [n, { env: s.env, equirect: s.equirect as THREE.DataTexture, sun: s.sun, average: s.average }];
    }),
  );

  return {
    dome,
    sun: first.sun,
    light,
    envTint,
    skies: skiesOut,
    set(scene, m, envIntensity) {
      const fromKey = Object.hasOwn(loadedByName, m.from) ? m.from : names[0]!;
      const toKey = Object.hasOwn(loadedByName, m.to) ? m.to : names[0]!;
      const fromSky = loadedByName[fromKey]!;
      const toSky = loadedByName[toKey]!;
      const fromSpec = opts.skies[fromKey]!;
      const toSpec = opts.skies[toKey]!;

      uniforms.tA.value = fromSky.equirect;
      uniforms.tB.value = toSky.equirect;
      uniforms.uTurnA.value = THREE.MathUtils.degToRad(m.turnFrom - (fromSpec.sunOffsetDeg ?? 0));
      uniforms.uTurnB.value = THREE.MathUtils.degToRad(m.turnTo - (toSpec.sunOffsetDeg ?? 0));
      uniforms.uGainA.value
        .set(m.tintFrom ?? fromSpec.tint ?? 0xffffff)
        .multiplyScalar(Math.max(0, finiteOr(m.gainFrom, 1)));
      if (m.tintFrom !== undefined && fromSpec.tint !== undefined) {
        uniforms.uGainA.value.multiply(entryTintScratch.set(fromSpec.tint));
      }
      uniforms.uGainB.value
        .set(m.tintTo ?? toSpec.tint ?? 0xffffff)
        .multiplyScalar(Math.max(0, finiteOr(m.gainTo, 1)));
      if (m.tintTo !== undefined && toSpec.tint !== undefined) {
        uniforms.uGainB.value.multiply(entryTintScratch.set(toSpec.tint));
      }
      uniforms.uCrisp.value.set(
        crispLoaded ? (fromSpec.crisp ?? 0) : 0,
        crispLoaded ? (toSpec.crisp ?? 0) : 0,
      );
      const blend = Math.min(1, Math.max(0, finiteOr(m.mix, 0)));
      uniforms.uMix.value = blend;
      uniforms.uHaze.value.set(m.haze);
      uniforms.uHazeAmount.value = Math.max(0, finiteOr(m.hazeAmount, 0));
      uniforms.uCover.value = Math.min(1, Math.max(0, finiteOr(m.cover, 0)));

      if (m.disc && m.disc.size > 0) {
        const a = THREE.MathUtils.degToRad(m.disc.azimuth);
        const e = THREE.MathUtils.degToRad(m.disc.elevation);
        uniforms.uDisc.value.set(
          Math.cos(e) * Math.sin(a),
          Math.sin(e),
          Math.cos(e) * Math.cos(a),
          m.disc.size,
        );
        uniforms.uDiscColor.value.set(m.disc.color);
        uniforms.uGlow.value = Math.max(0, finiteOr(m.disc.glow, 0));
        uniforms.uVeil.value = Math.min(1, Math.max(0, finiteOr(m.disc.veil, 0)));
      } else {
        uniforms.uDisc.value.w = 0;
      }

      const mainKey = blend < 0.5 ? fromKey : toKey;
      const mainSky = loadedByName[mainKey]!;
      const mainSpec = opts.skies[mainKey]!;
      scratchA.copy(fromSky.average).multiply(uniforms.uGainA.value);
      scratchB.copy(toSky.average).multiply(uniforms.uGainB.value);
      want.copy(scratchA).lerp(scratchB, blend);
      const have = mainSky.average;
      const lum = (c: THREE.Color) => c.r * 0.3 + c.g * 0.55 + c.b * 0.15;
      const safeEnv = Math.max(0, finiteOr(envIntensity, 1));
      const lumWant = lum(want);
      const lumHave = Math.max(lum(have), 1e-5);
      const scaleRatio = lumWant / lumHave;
      const allowEnvTint = (mainSpec.tintEnvironment ?? opts.tintEnvironment) !== false;
      if (allowEnvTint && lumWant > 1e-6) {
        envTint.setRGB(
          (want.r / Math.max(have.r, 1e-5)) / scaleRatio,
          (want.g / Math.max(have.g, 1e-5)) / scaleRatio,
          (want.b / Math.max(have.b, 1e-5)) / scaleRatio,
        );
      } else {
        envTint.setRGB(1, 1, 1);
      }
      const needsChroma =
        allowEnvTint &&
        Math.max(
          Math.abs(envTint.r - 1),
          Math.abs(envTint.g - 1),
          Math.abs(envTint.b - 1),
        ) >= 0.015;
      scene.environment = needsChroma
        ? ensureTintedEnv(mainKey, mainSky.lightEquirect ?? mainSky.equirect, mainSky.env, envTint)
        : mainSky.env;
      scene.environmentRotation.set(
        0,
        THREE.MathUtils.degToRad((blend < 0.5 ? m.turnFrom : m.turnTo) - (mainSpec.sunOffsetDeg ?? 0)),
        0,
      );
      scene.environmentIntensity = safeEnv * scaleRatio;
      light.copy(want).multiplyScalar(safeEnv);

      uniforms.uGainA.value.multiplyScalar(fromSpec.displayGain ?? 1);
      uniforms.uGainB.value.multiplyScalar(toSpec.displayGain ?? 1);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      dome.removeFromParent();
      domeGeo.dispose();
      domeMat.dispose();
      fallbackCrisp.dispose();
      crispLoaded?.dispose();
      for (const rt of tintedPmremCache.values()) rt.dispose();
      tintedPmremCache.clear();
      tintPmrem?.dispose();
      tintPmrem = null;
      tintPmremRenderer = null;
      (tint?.quad.material as THREE.Material | undefined)?.dispose();
      tint = null;
      for (const item of loaded) item.dispose();
    },
  };
}

export interface DuskDomeOptions {
  radius?: number;
  lowColor?: THREE.ColorRepresentation;
  highColor?: THREE.ColorRepresentation;
  amount?: number;
  lowAlpha?: number;
  highAlpha?: number;
  exponent?: number;
  name?: string;
}

export interface DuskDomeHandle {
  mesh: THREE.Mesh<THREE.SphereGeometry, WgslMaterial>;
  material: WgslMaterial;
  uniforms: {
    amount: { value: number };
    low: { value: THREE.Color };
    high: { value: THREE.Color };
  };
  setAmount: (amount: number) => void;
  setColors: (lowColor: THREE.ColorRepresentation, highColor?: THREE.ColorRepresentation) => void;
  follow: (target: THREE.Object3D | THREE.Vector3 | Vec3Tuple) => void;
  dispose: () => void;
}

const duskShader = {
  name: "duskDome",
  body: `
  let h = clamp(vDir.y, 0.0, 1.0);
  return vec4f(mix(low, high, pow(h, exponent)), amount * mix(lowAlpha, highAlpha, h));
`,
};

export function createDuskDome(opts: DuskDomeOptions = {}): DuskDomeHandle {
  const radius = Math.max(10, finiteOr(opts.radius, 300));
  const uniforms = nodeUniforms({
    amount: { value: Math.min(1, Math.max(0, finiteOr(opts.amount, 0))) },
    low: { value: new THREE.Color(opts.lowColor ?? "#ffbe7c") },
    high: { value: new THREE.Color(opts.highColor ?? "#6c84b8") },
    exponent: { value: Math.max(0.1, finiteOr(opts.exponent, 0.6)) },
    lowAlpha: { value: Math.min(1, Math.max(0, finiteOr(opts.lowAlpha, 0.85))) },
    highAlpha: { value: Math.min(1, Math.max(0, finiteOr(opts.highAlpha, 0.8))) },
  });
  const geometry = new THREE.SphereGeometry(radius, 48, 24);
  const material = new WgslMaterial({
    ...duskShader,
    uniforms,
    inputs: () => ({ vDir: vertexStage(normalize(positionGeometry)) }),
    settings: {
      name: opts.name ?? "dusk-dome",
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? "DuskDome";
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  const posScratch = new THREE.Vector3();
  let disposed = false;

  return {
    mesh,
    material,
    uniforms,
    setAmount(amount) {
      if (disposed) return;
      uniforms.amount.value = Math.min(1, Math.max(0, finiteOr(amount, 0)));
    },
    setColors(lowColor, highColor) {
      if (disposed) return;
      uniforms.low.value.set(lowColor);
      if (highColor !== undefined) uniforms.high.value.set(highColor);
    },
    follow(target) {
      if (disposed) return;
      if (target instanceof THREE.Object3D) {
        target.updateWorldMatrix(true, false);
        target.getWorldPosition(posScratch);
        mesh.position.copy(posScratch);
      } else if (target instanceof THREE.Vector3) {
        mesh.position.copy(target);
      } else {
        mesh.position.set(target[0], target[1], target[2]);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
