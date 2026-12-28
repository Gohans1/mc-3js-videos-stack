import type { Tree as EzTree } from "@dgreenheck/ez-tree";
import {
  attribute,
  cameraViewMatrix,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  positionGeometry,
  positionViewDirection,
  uniformArray,
  uv,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import {
  buildOctahedralImpostorForest,
  type OctahedralImpostorForestHandle,
} from "./impostor-octahedral";
import { addMaterialHook, type HookNodes, type NodeOf } from "./material-hooks";
import { mulberry32 } from "./random";
import type { FilmRenderer } from "./renderer";
import { instancePlace, nodeUniforms, WgslShaderNode } from "./wgsl-material";

export type GrassVec3 = readonly [number, number, number] | THREE.Vector3;

export interface GrassTrampler {
  position: GrassVec3;
  radius?: number;
}

export interface GrassFieldOptions {
  nearCount?: number;
  farCount?: number;
  nearRadius?: number;
  farRadius?: number;
  bladeWidth?: number;
  bladeHeight?: number;
  heightVariance?: number;
  nearSegments?: number;
  farSegments?: number;
  baseColor?: THREE.ColorRepresentation;
  tipColor?: THREE.ColorRepresentation;
  translucencyColor?: THREE.ColorRepresentation;
  translucency?: number;
  windStrength?: number;
  windDirection?: number;
  windSpeed?: number;
  sunDir?: GrassVec3;
  sunColor?: THREE.ColorRepresentation;
  snowPack?: number;
  center?: readonly [number, number];
  heightAt?: (x: number, z: number) => number;
  maskAt?: (x: number, z: number) => number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  seed?: number;
}

export interface GrassFieldHandle {
  group: THREE.Group;
  nearMesh: THREE.InstancedMesh;
  farMesh: THREE.InstancedMesh;
  material: THREE.MeshStandardMaterial;
  uniforms: {
    uSnow: { value: number };
    uTime: { value: number };
    uWindStrength: { value: number };
  };
  update: (t: number, snowPack?: number) => void;
  setTramplers: (tramplers: readonly (GrassVec3 | GrassTrampler)[]) => void;
  setWind: (strength: number, dirRad?: number) => void;
  setSun: (dir: GrassVec3, color?: THREE.ColorRepresentation) => void;
  setSnowPack: (snowPack: number) => void;
  dispose: () => void;
}

export const SNOW_COVER_COLOR = 0xf2f6fa;
const SNOW_COVER_COLOR_OBJ = new THREE.Color(SNOW_COVER_COLOR);

export function syncTerrainSnowColor(
  target: THREE.Color | THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  baseColor: THREE.ColorRepresentation,
  snowPack: number,
  blendWeight = 0.8,
): THREE.Color {
  const out = target instanceof THREE.Color ? target : target.color;
  out.set(baseColor);
  const k = clamp(finiteOr(snowPack, 0), 0, 1) * clamp(finiteOr(blendWeight, 0.8), 0, 1);
  if (k > 0.002) {
    out.lerp(SNOW_COVER_COLOR_OBJ, k);
  }
  return out;
}

const TAU = Math.PI * 2;
const MAX_TRAMPLERS = 8;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const positiveOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

function toVec3(input: GrassVec3 | undefined, fallback: readonly [number, number, number]): THREE.Vector3 {
  if (input instanceof THREE.Vector3) {
    return new THREE.Vector3(
      finiteOr(input.x, fallback[0]),
      finiteOr(input.y, fallback[1]),
      finiteOr(input.z, fallback[2]),
    );
  }
  if (input) {
    return new THREE.Vector3(
      finiteOr(input[0], fallback[0]),
      finiteOr(input[1], fallback[1]),
      finiteOr(input[2], fallback[2]),
    );
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

export interface FoldedGrassBladeOptions {
  width?: number;
  height?: number;
  segments?: number;
  bend?: number;
  twist?: number;
  slant?: number;
  fold?: number;
  baseColor?: THREE.ColorRepresentation;
  tipColor?: THREE.ColorRepresentation;
}

export function createFoldedGrassBladeGeometry(
  opts: FoldedGrassBladeOptions = {},
): THREE.BufferGeometry {
  const width = positiveOr(opts.width, 0.048);
  const height = positiveOr(opts.height, 0.42);
  const rows = Math.max(2, Math.round(positiveOr(opts.segments, 4)) + 2);
  const bend = finiteOr(opts.bend, 0.36);
  const twist = finiteOr(opts.twist, 0);
  const slant = finiteOr(opts.slant, 0.06);
  const fold = clamp(finiteOr(opts.fold, 0.41), 0, 1);

  const stride = 3;
  const vertCount = stride * rows + 1;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const rootCol = new THREE.Color(opts.baseColor ?? "#3a6b28");
  const tipCol = new THREE.Color(opts.tipColor ?? "#79a848");
  const rowCol = new THREE.Color();

  let v = 0;
  for (let row = 0; row <= rows; row++) {
    const f = row / rows;
    const zAlong = height * f * (slant + bend * f * 0.74);
    const y = height * f * (1 - bend * bend * f * f * 0.33);
    const half = width * 0.5 * (1 - Math.pow(f, 1.62)) * (0.68 + 0.38 * Math.sin(Math.PI * f));
    const side = twist * f;
    const sx = Math.cos(side);
    const sz = Math.sin(side);
    const dyDf = Math.max(0.05, 1 - 0.99 * bend * bend * f * f);
    const dzDf = slant + 1.48 * bend * f;
    const tLen = Math.hypot(dyDf, dzDf);
    const ty = dyDf / tLen;
    const tz = dzDf / tLen;
    const wx = sx;
    const wy = tz * sz;
    const wz = -ty * sz;
    const fx = -sz;
    const fy = tz * sx;
    const fz = -ty * sx;

    rowCol
      .copy(rootCol)
      .lerp(tipCol, f * f * 0.9)
      .multiplyScalar(0.19 + 0.84 * Math.sqrt(f));

    const cols = row === rows ? 1 : stride;
    for (let col = 0; col < cols; col++) {
      const h = row === rows ? 0 : col - 1;
      const ridge = Math.abs(h) * fold * half;
      const q = v * 3;
      positions[q] = wx * half * h - fx * ridge;
      positions[q + 1] = row === 0 ? 0 : y + wy * half * h - fy * ridge;
      positions[q + 2] = zAlong + wz * half * h - fz * ridge;

      const nx = fx + wx * h * fold;
      const ny = fy + wy * h * fold;
      const nz = fz + wz * h * fold;
      const inv = 1 / Math.hypot(nx, ny, nz);
      normals[q] = nx * inv;
      normals[q + 1] = ny * inv;
      normals[q + 2] = nz * inv;

      const tint = h === 0 ? 1.19 : 0.94 + h * 0.085;
      colors[q] = rowCol.r * tint;
      colors[q + 1] = rowCol.g * tint;
      colors[q + 2] = rowCol.b * tint;

      uvs[v * 2] = 0.5 + 0.5 * h;
      uvs[v * 2 + 1] = f;
      v++;
    }

    if (row > 0) {
      for (let col = 0; col < stride - 1; col++) {
        const b = stride * (row - 1) + col;
        indices.push(b, row === rows ? v - 1 : b + stride, b + 1);
        if (row < rows) {
          indices.push(b + 1, b + stride, b + stride + 1);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function buildCurvedBladeGeometry(segments: number, width: number, height: number): THREE.BufferGeometry {
  const segs = Math.max(1, Math.round(segments));
  const vertCount = segs * 2 + 1;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    const halfW = width * 0.5 * (1 - t * 0.88);
    const y = t * height;
    const zCurve = t * t * height * 0.14;
    const base = i * 2;

    positions[base * 3] = -halfW;
    positions[base * 3 + 1] = y;
    positions[base * 3 + 2] = zCurve;

    positions[(base + 1) * 3] = halfW;
    positions[(base + 1) * 3 + 1] = y;
    positions[(base + 1) * 3 + 2] = zCurve;

    const tilt = t * 0.35;
    const nxL = -0.25;
    const nxR = 0.25;
    const ny = tilt;
    const nz = 1;
    const invL = 1 / Math.hypot(nxL, ny, nz);
    const invR = 1 / Math.hypot(nxR, ny, nz);

    normals[base * 3] = nxL * invL;
    normals[base * 3 + 1] = ny * invL;
    normals[base * 3 + 2] = nz * invL;

    normals[(base + 1) * 3] = nxR * invR;
    normals[(base + 1) * 3 + 1] = ny * invR;
    normals[(base + 1) * 3 + 2] = nz * invR;

    uvs[base * 2] = 0;
    uvs[base * 2 + 1] = t;
    uvs[(base + 1) * 2] = 1;
    uvs[(base + 1) * 2 + 1] = t;

    if (i < segs - 1) {
      const next = base + 2;
      indices.push(base, base + 1, next, base + 1, next + 1, next);
    }
  }

  const tipIdx = segs * 2;
  positions[tipIdx * 3] = 0;
  positions[tipIdx * 3 + 1] = height;
  positions[tipIdx * 3 + 2] = height * 0.16;
  normals[tipIdx * 3] = 0;
  normals[tipIdx * 3 + 1] = 0.42;
  normals[tipIdx * 3 + 2] = 0.907;
  uvs[tipIdx * 2] = 0.5;
  uvs[tipIdx * 2 + 1] = 1;

  const lastPair = (segs - 1) * 2;
  indices.push(lastPair, lastPair + 1, tipIdx);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

const grassPushShader = {
  name: "grassPush",
  result: "vec3f" as const,
  functions: `
fn wangHashGrass(seed_in: u32) -> u32 {
  var seed = seed_in;
  seed = (seed ^ 61u) ^ (seed >> 16u);
  seed *= 9u;
  seed = seed ^ (seed >> 4u);
  seed *= 0x27d4eb2du;
  seed = seed ^ (seed >> 15u);
  return seed;
}

fn wangNoise2(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let q00 = vec2u(vec2i(i));
  let q10 = vec2u(vec2i(i + vec2f(1.0, 0.0)));
  let q01 = vec2u(vec2i(i + vec2f(0.0, 1.0)));
  let q11 = vec2u(vec2i(i + vec2f(1.0, 1.0)));
  let h00 = f32(wangHashGrass(q00.x + wangHashGrass(q00.y)) >> 8u) * (1.0 / 16777216.0);
  let h10 = f32(wangHashGrass(q10.x + wangHashGrass(q10.y)) >> 8u) * (1.0 / 16777216.0);
  let h01 = f32(wangHashGrass(q01.x + wangHashGrass(q01.y)) >> 8u) * (1.0 / 16777216.0);
  let h11 = f32(wangHashGrass(q11.x + wangHashGrass(q11.y)) >> 8u) * (1.0 / 16777216.0);
  return mix(mix(h00, h10, u.x), mix(h01, h11, u.x), u.y);
}
`,
  body: `
  let bend = bladeT * bladeT;
  let gustUv = root * 0.14 - uWindDir * (uTime * uWindSpeed * 0.45);
  let gust = wangNoise2(gustUv) * 0.65 + wangNoise2(gustUv * 2.3 + vec2f(11.3, 7.1)) * 0.35;
  let flutter = sin(uTime * uWindSpeed * 2.6 + phase * 6.28318 + dot(root, uWindDir) * 0.6);
  let wind = (gust * 0.85 + 0.15 * flutter) * uWindStrength * bend;
  var push = uWindDir * wind;
  var drop = -abs(wind) * 0.28;
  for (var i = 0; i < i32(uTramplerCount); i++) {
    let tread = tramplers[i];
    let away = root - tread.xz;
    let far = length(away);
    let press = 1.0 - smoothstep(0.0, max(tread.w, 0.05), far);
    if (press > 0.001) {
      push += select(vec2f(1.0, 0.0), away / far, far > 1e-4) * press * 0.72 * bend;
      drop -= press * 0.55 * bend;
    }
  }
  return vec3f(push.x, drop, push.y);
`,
};

export function createGrassField(opts: GrassFieldOptions = {}): GrassFieldHandle {
  const nearCount = clamp(Math.round(positiveOr(opts.nearCount, 6000)), 16, 120000);
  const farCount = clamp(Math.round(positiveOr(opts.farCount, 8000)), 16, 120000);
  const nearRadius = positiveOr(opts.nearRadius, 12);
  const farRadius = Math.max(nearRadius + 2, positiveOr(opts.farRadius, 36));
  const bladeWidth = positiveOr(opts.bladeWidth, 0.048);
  const bladeHeight = positiveOr(opts.bladeHeight, 0.42);
  const heightVar = clamp(finiteOr(opts.heightVariance, 0.38), 0, 0.8);
  const nearSegs = clamp(Math.round(positiveOr(opts.nearSegments, 5)), 2, 8);
  const farSegs = clamp(Math.round(positiveOr(opts.farSegments, 2)), 1, 4);
  const seed = Math.round(finiteOr(opts.seed, 31));
  const cx = finiteOr(opts.center?.[0], 0);
  const cz = finiteOr(opts.center?.[1], 0);

  const windDirAngle = finiteOr(opts.windDirection, 0.45);
  const tramplerSlots = Array.from({ length: MAX_TRAMPLERS }, () => new THREE.Vector4());
  const sharedUniforms = nodeUniforms({
    uTime: { value: 0 },
    uWindStrength: { value: Math.max(0, finiteOr(opts.windStrength, 0.34)) },
    uWindSpeed: { value: positiveOr(opts.windSpeed, 1.5) },
    uWindDir: { value: new THREE.Vector2(Math.cos(windDirAngle), Math.sin(windDirAngle)) },
    uTramplerCount: { value: 0 },
    uBaseColor: { value: new THREE.Color(opts.baseColor ?? "#1f3d16") },
    uTipColor: { value: new THREE.Color(opts.tipColor ?? "#6ea138") },
    uTranslucencyColor: { value: new THREE.Color(opts.translucencyColor ?? "#9bd43d") },
    uTranslucency: { value: Math.max(0, finiteOr(opts.translucency, 0.55)) },
    uSunDir: { value: toVec3(opts.sunDir, [0.45, 0.72, 0.52]).normalize() },
    uSunColor: { value: new THREE.Color(opts.sunColor ?? "#fff2d4") },
    uSnow: { value: clamp(finiteOr(opts.snowPack, 0), 0, 1) },
  });

  const material = new THREE.MeshStandardMaterial({
    name: "grass-field-pbr",
    color: 0xffffff,
    roughness: 0.68,
    metalness: 0,
    side: THREE.DoubleSide,
  });

  const u: HookNodes = sharedUniforms;
  addMaterialHook(material, {
    id: "grass-blades",
    key: "film-stage-grass-pbr",
    nodes: () => {
      const blade = attribute("aBladeMeta", "vec4") as unknown as NodeOf<"vec4">;
      const bladeT = uv().y.clamp();
      const root = modelWorldMatrix.mul(instancePlace().mul(vec4(0, 0, 0, 1))).xz;
      const push = new WgslShaderNode(grassPushShader, {
        ...u,
        bladeT,
        root,
        phase: blade.z,
        tramplers: uniformArray(tramplerSlots) as unknown as THREE.Node,
      }) as unknown as NodeOf<"vec3">;
      const height = varying(bladeT);
      const hue = mix(0.82, 1.18, varying(blade.w));
      return {
        position: (p) => {
          const lean = blade.x.add(blade.y.mul(bladeT)).mul(bladeT.mul(bladeT));
          return vec3(p.x, p.y, p.z.add(lean));
        },
        positionPlaced: (p) => p.add(modelWorldMatrixInverse.mul(vec4(push, 0)).xyz),
        color: (c) => {
          const base = mix(u.uBaseColor.mul(hue), vec3(0.6, 0.65, 0.72), u.uSnow.mul(0.86));
          const tip = mix(u.uTipColor.mul(hue), vec3(0.9, 0.94, 1), u.uSnow);
          return vec4(c.rgb.mul(mix(base, tip, height.max(0).pow(0.85))), c.a);
        },
        emissive: (emissive) => {
          const sun = cameraViewMatrix.transformDirection(u.uSunDir);
          const behind = positionViewDirection.negate().dot(sun).max(0).pow(3).mul(height);
          const glow = behind.mul(u.uTranslucency).mul(u.uSnow.mul(-0.85).add(1));
          return emissive.add(u.uTranslucencyColor.mul(u.uSunColor).mul(glow));
        },
      };
    },
  });

  const populateRing = (
    name: string,
    segments: number,
    count: number,
    rMin: number,
    rMax: number,
    ringSeed: number,
  ): THREE.InstancedMesh => {
    const geo = buildCurvedBladeGeometry(segments, bladeWidth, bladeHeight);
    const meta = new Float32Array(count * 4);
    const mesh = new THREE.InstancedMesh(geo, material, count);
    mesh.name = name;
    mesh.castShadow = opts.castShadow ?? false;
    mesh.receiveShadow = opts.receiveShadow ?? true;

    const rand = mulberry32(ringSeed);
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const rMinSq = rMin * rMin;
    const rMaxSq = rMax * rMax;

    let placed = 0;
    const maxAttempts = count * 4;
    for (let attempt = 0; attempt < maxAttempts && placed < count; attempt++) {
      const r = Math.sqrt(rMinSq + rand() * (rMaxSq - rMinSq));
      const a = rand() * TAU;
      const wx = cx + Math.cos(a) * r;
      const wz = cz + Math.sin(a) * r;
      if (opts.maskAt && rand() > clamp(opts.maskAt(wx, wz), 0, 1)) {
        continue;
      }
      const wy = opts.heightAt ? finiteOr(opts.heightAt(wx, wz), 0) : 0;
      const hMul = Math.max(0.25, 1 + (rand() * 2 - 1) * heightVar);
      const wMul = 0.75 + rand() * 0.55;
      const yaw = rand() * TAU;

      pos.set(wx, wy, wz);
      quat.setFromAxisAngle(yAxis, yaw);
      scl.set(wMul, hMul, wMul);
      m.compose(pos, quat, scl);
      mesh.setMatrixAt(placed, m);

      const off = placed * 4;
      meta[off] = (rand() - 0.5) * 0.14;
      meta[off + 1] = 0.08 + rand() * 0.18;
      meta[off + 2] = rand();
      meta[off + 3] = rand();
      placed++;
    }

    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    geo.setAttribute("aBladeMeta", new THREE.InstancedBufferAttribute(meta, 4));
    mesh.computeBoundingSphere();
    return mesh;
  };

  const nearMesh = populateRing("grass-lod-near", nearSegs, nearCount, 0, nearRadius, seed);
  const farMesh = populateRing(
    "grass-lod-far",
    farSegs,
    farCount,
    nearRadius * 0.94,
    farRadius,
    seed + 7919,
  );

  const group = new THREE.Group();
  group.name = "grass-field";
  group.add(nearMesh, farMesh);

  const setSnowPack = (snowPack: number): void => {
    if (!Number.isFinite(snowPack)) return;
    sharedUniforms.uSnow.value = clamp(snowPack, 0, 1);
  };

  const update = (t: number, snowPack?: number): void => {
    sharedUniforms.uTime.value = Number.isFinite(t) ? t : 0;
    if (snowPack !== undefined) setSnowPack(snowPack);
  };

  const setTramplers = (tramplers: readonly (GrassVec3 | GrassTrampler)[]): void => {
    const arr = tramplerSlots;
    const n = Math.min(tramplers.length, MAX_TRAMPLERS);
    sharedUniforms.uTramplerCount.value = n;
    for (let i = 0; i < n; i++) {
      const item = tramplers[i];
      if (item instanceof THREE.Vector3) {
        arr[i].set(item.x, item.y, item.z, 0.75);
      } else if (Array.isArray(item)) {
        arr[i].set(finiteOr(item[0], 0), finiteOr(item[1], 0), finiteOr(item[2], 0), 0.75);
      } else {
        const tItem = item as GrassTrampler;
        const p = toVec3(tItem.position, [0, 0, 0]);
        arr[i].set(p.x, p.y, p.z, positiveOr(tItem.radius, 0.75));
      }
    }
    for (let i = n; i < MAX_TRAMPLERS; i++) {
      arr[i].set(0, 0, 0, 0);
    }
  };

  const setWind = (strength: number, dirRad?: number): void => {
    if (Number.isFinite(strength)) {
      sharedUniforms.uWindStrength.value = Math.max(0, strength);
    }
    if (dirRad !== undefined && Number.isFinite(dirRad)) {
      sharedUniforms.uWindDir.value.set(Math.cos(dirRad), Math.sin(dirRad));
    }
  };

  const setSun = (dir: GrassVec3, color?: THREE.ColorRepresentation): void => {
    const v = toVec3(dir, [0.45, 0.72, 0.52]);
    if (v.lengthSq() > 1e-10) sharedUniforms.uSunDir.value.copy(v).normalize();
    if (color !== undefined) sharedUniforms.uSunColor.value.set(color);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    nearMesh.dispose();
    farMesh.dispose();
    nearMesh.geometry.dispose();
    farMesh.geometry.dispose();
    material.dispose();
  };

  return {
    group,
    nearMesh,
    farMesh,
    material,
    uniforms: {
      uSnow: sharedUniforms.uSnow,
      uTime: sharedUniforms.uTime,
      uWindStrength: sharedUniforms.uWindStrength,
    },
    update,
    setTramplers,
    setWind,
    setSun,
    setSnowPack,
    dispose,
  };
}

export const FOREST_TREE_PRESETS = [
  "Ash Small",
  "Ash Medium",
  "Ash Large",
  "Aspen Small",
  "Aspen Medium",
  "Aspen Large",
  "Bush 1",
  "Bush 2",
  "Bush 3",
  "Oak Small",
  "Oak Medium",
  "Oak Large",
  "Pine Small",
  "Pine Medium",
  "Pine Large",
] as const;

export type ForestTreePresetName = (typeof FOREST_TREE_PRESETS)[number];

export interface ProceduralTreeOptions {
  preset?: ForestTreePresetName;
  seed?: number;
  barkColor?: THREE.ColorRepresentation;
  leafColor?: THREE.ColorRepresentation;
}

async function waitForTreeTextures(root: THREE.Object3D, timeoutMs = 2000): Promise<void> {
  const textures = new Set<THREE.Texture>();
  const keys = ["map", "normalMap", "aoMap", "roughnessMap", "alphaMap"] as const;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i] as unknown as Record<string, unknown>;
      for (let k = 0; k < keys.length; k++) {
        const tex = m[keys[k]];
        if (tex instanceof THREE.Texture) textures.add(tex);
      }
    }
  });
  if (textures.size === 0) return;

  const isLoaded = (tex: THREE.Texture): boolean => {
    const img = tex.image as unknown;
    if (!img) return false;
    if (typeof HTMLImageElement !== "undefined" && img instanceof HTMLImageElement) {
      return img.complete && img.naturalWidth > 0;
    }
    return true;
  };

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let allReady = true;
    for (const tex of textures) {
      if (!isLoaded(tex)) {
        allReady = false;
        break;
      }
    }
    if (allReady) break;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}

export async function createProceduralTree(opts: ProceduralTreeOptions = {}): Promise<THREE.Group> {
  const preset = opts.preset ?? "Oak Medium";
  if (!FOREST_TREE_PRESETS.includes(preset)) {
    throw new Error(
      `Unknown tree preset ${JSON.stringify(preset)}; expected ${FOREST_TREE_PRESETS.join(" | ")}`,
    );
  }
  if (typeof document === "undefined") {
    return buildFallbackTreeGroup(preset, opts.barkColor, opts.leafColor);
  }
  const mod = await import("@dgreenheck/ez-tree");
  const tree = new mod.Tree() as EzTree;
  tree.loadPreset(preset);
  if (opts.seed !== undefined && Number.isFinite(opts.seed)) {
    tree.options.seed = Math.round(opts.seed);
    tree.generate();
  }
  await waitForTreeTextures(tree);
  return tree;
}

function buildFallbackTreeGroup(
  preset: ForestTreePresetName,
  barkColor?: THREE.ColorRepresentation,
  leafColor?: THREE.ColorRepresentation,
): THREE.Group {
  const isPine = preset.startsWith("Pine");
  const isBush = preset.startsWith("Bush");
  const isLarge = preset.endsWith("Large");
  const isSmall = preset.endsWith("Small");
  const height = isBush ? 2.2 : isLarge ? 12 : isSmall ? 5.5 : 8.5;

  const trunkGeo = new THREE.CylinderGeometry(
    isBush ? 0.08 : 0.14,
    isBush ? 0.16 : 0.34,
    height * 0.65,
    8,
    3,
  );
  trunkGeo.translate(0, height * 0.325, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: barkColor ?? "#59402c",
    roughness: 0.9,
    metalness: 0,
  });
  const branchesMesh = new THREE.Mesh(trunkGeo, trunkMat);
  branchesMesh.name = "branches";

  const canopyGeo = isPine
    ? new THREE.ConeGeometry(height * 0.28, height * 0.72, 10, 3)
    : new THREE.IcosahedronGeometry(height * (isBush ? 0.45 : 0.34), 2);
  canopyGeo.translate(0, height * (isBush ? 0.55 : 0.72), 0);
  const canopyMat = new THREE.MeshStandardMaterial({
    color: leafColor ?? (isPine ? "#284d2c" : "#3b6e2e"),
    roughness: 0.72,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const leavesMesh = new THREE.Mesh(canopyGeo, canopyMat);
  leavesMesh.name = "leaves";

  const group = new THREE.Group();
  group.name = `tree-${preset}`;
  group.add(branchesMesh, leavesMesh);
  return group;
}

function extractTreeMeshes(tree: THREE.Object3D): {
  branchesMesh: THREE.Mesh;
  leavesMesh: THREE.Mesh;
} {
  const maybeEz = tree as Partial<EzTree>;
  if (maybeEz.branchesMesh instanceof THREE.Mesh && maybeEz.leavesMesh instanceof THREE.Mesh) {
    return { branchesMesh: maybeEz.branchesMesh, leavesMesh: maybeEz.leavesMesh };
  }
  const meshes: THREE.Mesh[] = [];
  tree.traverse((obj) => {
    if (obj instanceof THREE.Mesh) meshes.push(obj);
  });
  const branchesMesh = meshes.find((m) => m.name === "branches") ?? meshes[0];
  const leavesMesh = meshes.find((m) => m.name === "leaves") ?? meshes[1] ?? meshes[0];
  if (!branchesMesh || !leavesMesh) {
    throw new Error("createForest: custom tree Object3D contains no Mesh children");
  }
  return { branchesMesh, leavesMesh };
}

function upgradeToStandardMaterial(
  srcMat: THREE.Material | THREE.Material[],
  fallbackColor: THREE.ColorRepresentation,
  isLeaves: boolean,
): THREE.MeshStandardMaterial {
  const raw = Array.isArray(srcMat) ? srcMat[0] : srcMat;
  const phong = raw as THREE.MeshPhongMaterial;
  return new THREE.MeshStandardMaterial({
    color: phong.color ? phong.color.clone() : new THREE.Color(fallbackColor),
    map: phong.map ?? null,
    normalMap: phong.normalMap ?? null,
    aoMap: phong.aoMap ?? null,
    roughness: isLeaves ? 0.72 : 0.88,
    metalness: 0,
    alphaTest: isLeaves ? Math.max(0.35, phong.alphaTest || 0) : 0,
    side: isLeaves ? THREE.DoubleSide : THREE.FrontSide,
  });
}

export interface ForestOptions {
  preset?: ForestTreePresetName;
  renderer: FilmRenderer;
  tree?: THREE.Object3D;
  count?: number;
  radius?: number;
  innerClearRadius?: number;
  center?: readonly [number, number];
  scaleRange?: readonly [number, number];
  tintRange?: readonly [THREE.ColorRepresentation, THREE.ColorRepresentation];
  impostorDistance?: number;
  impostorGrid?: number;
  impostorTile?: number;
  heightAt?: (x: number, z: number) => number;
  maskAt?: (x: number, z: number) => number;
  windStrength?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  seed?: number;
}

export interface ForestHandle {
  group: THREE.Group;
  branches: THREE.InstancedMesh;
  leaves: THREE.InstancedMesh;
  impostors: OctahedralImpostorForestHandle;
  instanceCount: number;
  update: (t: number) => void;
  dispose: () => void;
}

function disposeTree(tree: THREE.Object3D): void {
  tree.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    for (const m of [child.material].flat() as THREE.Material[]) m.dispose();
  });
}

interface TreeTransform {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  tint: THREE.Color;
}

function swapByDistance(
  near: readonly THREE.InstancedMesh[],
  far: THREE.InstancedMesh,
  distance: number,
): void {
  const total = far.count;
  const meshes = [...near, far];
  const places = far.instanceMatrix.array.slice();
  const tints = meshes.map((mesh) => mesh.instanceColor?.array.slice());
  const root = new THREE.Vector3();
  const eye = new THREE.Vector3();
  let isNear: boolean[] = [];
  let shadow = false;

  const arrange = (camera: THREE.Camera) => {
    far.worldToLocal(eye.setFromMatrixPosition(camera.matrixWorld));
    const next = Array.from(
      { length: total },
      (_, i) => root.fromArray(places, i * 16 + 12).distanceTo(eye) < distance,
    );
    if (next.every((value, i) => value === isNear[i])) return;
    isNear = next;
    const nearFirst = [...isNear.keys()].sort((a, b) => Number(isNear[b]) - Number(isNear[a]));
    const nearCount = isNear.filter(Boolean).length;
    meshes.forEach((mesh, m) => {
      const order = mesh === far ? nearFirst.toReversed() : nearFirst;
      order.forEach((from, to) => {
        mesh.instanceMatrix.array.set(places.subarray(from * 16, from * 16 + 16), to * 16);
        mesh.instanceColor?.array.set(tints[m]!.subarray(from * 3, from * 3 + 3), to * 3);
      });
      mesh.count = mesh === far ? total - nearCount : nearCount;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
  };

  for (const mesh of meshes) {
    mesh.computeBoundingSphere();
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor?.setUsage(THREE.DynamicDrawUsage);
    let shown = mesh.count;
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      if (!shadow) arrange(camera);
    };
    mesh.onBeforeShadow = () => {
      shadow = true;
      shown = mesh.count;
      mesh.count = total;
    };
    mesh.onAfterShadow = () => {
      shadow = false;
      mesh.count = shown;
    };
  }
}

export async function createForest(opts: ForestOptions): Promise<ForestHandle> {
  const preset = opts.preset ?? "Oak Medium";
  if (!FOREST_TREE_PRESETS.includes(preset)) {
    throw new Error(
      `Unknown tree preset ${JSON.stringify(preset)}; expected ${FOREST_TREE_PRESETS.join(" | ")}`,
    );
  }

  const count = clamp(Math.round(positiveOr(opts.count, 160)), 1, 20000);
  const radius = positiveOr(opts.radius, 80);
  const innerClear = clamp(finiteOr(opts.innerClearRadius, 0), 0, radius * 0.9);
  const cx = finiteOr(opts.center?.[0], 0);
  const cz = finiteOr(opts.center?.[1], 0);
  const minScale = positiveOr(opts.scaleRange?.[0], 0.78);
  const maxScale = Math.max(minScale, positiveOr(opts.scaleRange?.[1], 1.28));
  const seed = Math.round(finiteOr(opts.seed, 91));
  const impostorDistance = positiveOr(opts.impostorDistance, 55);
  const tintA = new THREE.Color(opts.tintRange?.[0] ?? "#d8e6c8");
  const tintB = new THREE.Color(opts.tintRange?.[1] ?? "#ffffff");

  const rand = mulberry32(seed);
  const transforms: TreeTransform[] = [];
  const innerSq = innerClear * innerClear;
  const outerSq = radius * radius;
  const maxAttempts = count * 5;
  for (let a = 0; a < maxAttempts && transforms.length < count; a++) {
    const r = Math.sqrt(innerSq + rand() * (outerSq - innerSq));
    const theta = rand() * TAU;
    const x = cx + Math.cos(theta) * r;
    const z = cz + Math.sin(theta) * r;
    if (opts.maskAt && rand() > clamp(opts.maskAt(x, z), 0, 1)) continue;
    const y = opts.heightAt ? finiteOr(opts.heightAt(x, z), 0) : 0;
    const scale = minScale + rand() * (maxScale - minScale);
    const tint = tintA.clone().lerp(tintB, rand());
    transforms.push({ x, y, z, yaw: rand() * TAU, scale, tint });
  }

  const windUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: Math.max(0, finiteOr(opts.windStrength, 0.14)) },
  };

  const attachLeafWind = (mat: THREE.MeshStandardMaterial): void => {
    addMaterialHook(mat, {
      id: "film-stage-forest-leaves",
      key: "film-stage-forest-leaves-v1",
      uniforms: windUniforms,
      nodes: (u) => ({
        position: (p) => {
          const { x, y, z } = positionGeometry;
          const sway = y.mul(0.15).clamp(0, 1.5).mul(u.uWindStrength);
          const along = u.uTime.mul(1.7).add(z.mul(0.9)).add(y.mul(0.4)).sin().mul(sway);
          const across = u.uTime.mul(1.4).add(x.mul(0.8)).add(y.mul(0.3)).cos().mul(sway);
          return p.add(vec3(along, 0, across.mul(0.7)));
        },
      }),
    });
  };

  const group = new THREE.Group();
  group.name = "forest";

  const tree = opts.tree ?? (await createProceduralTree({ preset, seed }));
  const { branchesMesh, leavesMesh } = extractTreeMeshes(tree);
  const branchMat = upgradeToStandardMaterial(branchesMesh.material, "#59402c", false);
  const leafMat = upgradeToStandardMaterial(leavesMesh.material, "#3b6e2e", true);
  attachLeafWind(leafMat);

  const place = new THREE.Matrix4();
  const spin = new THREE.Quaternion();
  const plant = (name: string, source: THREE.Mesh, material: THREE.Material) => {
    const mesh = new THREE.InstancedMesh(source.geometry.clone(), material, transforms.length);
    mesh.name = name;
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    transforms.forEach(({ x, y, z, yaw, scale }, i) => {
      spin.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
      place.compose(new THREE.Vector3(x, y, z), spin, new THREE.Vector3().setScalar(scale));
      mesh.setMatrixAt(i, place);
    });
    return mesh;
  };
  const branches = plant("forest-branches", branchesMesh, branchMat);
  const leaves = plant("forest-leaves", leavesMesh, leafMat);
  transforms.forEach(({ tint }, i) => leaves.setColorAt(i, tint));

  const dispose = (): void => {
    group.removeFromParent();
    for (const mesh of [branches, leaves]) {
      mesh.dispose();
      mesh.geometry.dispose();
    }
    branchMat.dispose();
    leafMat.dispose();
    if (!opts.tree) disposeTree(tree);
  };

  let impostors: OctahedralImpostorForestHandle;
  try {
    impostors = await buildOctahedralImpostorForest(
      opts.renderer,
      {
        parts: [
          { geometry: branches.geometry, material: branchMat },
          { geometry: leaves.geometry, material: leafMat },
        ],
      },
      transforms.map(({ x, y, z, yaw, scale, tint }) => ({ x, y, z, turn: yaw, scale, color: tint })),
      {
        name: "forest-impostors",
        grid: opts.impostorGrid,
        tile: opts.impostorTile,
        leafMask: true,
        windStrength: 0,
        castShadow: false,
        receiveShadow: opts.receiveShadow,
      },
    );
  } catch (err) {
    dispose();
    throw err;
  }
  swapByDistance([branches, leaves], impostors.mesh, impostorDistance);
  group.add(branches, leaves, impostors.mesh);

  let disposed = false;
  return {
    group,
    branches,
    leaves,
    impostors,
    instanceCount: transforms.length,
    update(t) {
      windUniforms.uTime.value = Number.isFinite(t) ? t : 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      impostors.dispose();
      dispose();
    },
  };
}
