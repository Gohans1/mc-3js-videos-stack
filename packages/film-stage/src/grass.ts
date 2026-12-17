import type { Tree as EzTree } from "@dgreenheck/ez-tree";
import { InstancedMesh2 } from "@three.ez/instanced-mesh";
import * as THREE from "three";

import { bakeToStaticTexture } from "./canvas";
import { addMaterialHook } from "./material-hooks";
import { mulberry32 } from "./random";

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
  depthMaterial: THREE.MeshDepthMaterial;
  uniforms: {
    uSnow: THREE.IUniform<number>;
    uTime: THREE.IUniform<number>;
    uWindStrength: THREE.IUniform<number>;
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

const GRASS_VERTEX_PARS = `
uniform float uTime;
uniform float uWindStrength;
uniform float uWindSpeed;
uniform vec2 uWindDir;
uniform vec4 uTramplers[${MAX_TRAMPLERS}];
uniform int uTramplerCount;
attribute vec4 aBladeMeta;
varying float vBladeT;
varying float vBladeHue;

uint wangHashGrass(uint seed) {
  seed = (seed ^ 61u) ^ (seed >> 16u);
  seed *= 9u;
  seed = seed ^ (seed >> 4u);
  seed *= 0x27d4eb2du;
  seed = seed ^ (seed >> 15u);
  return seed;
}

float wangNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  uvec2 q00 = uvec2(ivec2(i));
  uvec2 q10 = uvec2(ivec2(i + vec2(1.0, 0.0)));
  uvec2 q01 = uvec2(ivec2(i + vec2(0.0, 1.0)));
  uvec2 q11 = uvec2(ivec2(i + vec2(1.0, 1.0)));
  float h00 = float(wangHashGrass(q00.x + wangHashGrass(q00.y)) >> 8u) * (1.0 / 16777216.0);
  float h10 = float(wangHashGrass(q10.x + wangHashGrass(q10.y)) >> 8u) * (1.0 / 16777216.0);
  float h01 = float(wangHashGrass(q01.x + wangHashGrass(q01.y)) >> 8u) * (1.0 / 16777216.0);
  float h11 = float(wangHashGrass(q11.x + wangHashGrass(q11.y)) >> 8u) * (1.0 / 16777216.0);
  return mix(mix(h00, h10, u.x), mix(h01, h11, u.x), u.y);
}
`;

const GRASS_VERTEX_DISPLACE = `
float bladeT = clamp(uv.y, 0.0, 1.0);
float bendWeight = bladeT * bladeT;
float lean = aBladeMeta.x;
float curve = aBladeMeta.y;
float phaseSeed = aBladeMeta.z;

vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
vec3 worldBase = (modelMatrix * vec4(instOrigin, 1.0)).xyz;
vec2 gustUv = worldBase.xz * 0.14 - uWindDir * (uTime * uWindSpeed * 0.45);
float gust = wangNoise2(gustUv) * 0.65 + wangNoise2(gustUv * 2.3 + vec2(11.3, 7.1)) * 0.35;
float flutter = sin(uTime * uWindSpeed * 2.6 + phaseSeed * 6.28318 + dot(worldBase.xz, uWindDir) * 0.6);
float windPush = (gust * 0.85 + 0.15 * flutter) * uWindStrength * bendWeight;

transformed.z += (lean + curve * bladeT) * bendWeight;
vec2 worldOffsetXZ = uWindDir * windPush;
float worldOffsetY = -abs(windPush) * 0.28;

for (int ti = 0; ti < ${MAX_TRAMPLERS}; ti++) {
  if (ti >= uTramplerCount) break;
  vec4 tr = uTramplers[ti];
  vec2 delta = worldBase.xz - tr.xz;
  float dist = length(delta);
  float rad = max(tr.w, 0.05);
  float press = 1.0 - smoothstep(0.0, rad, dist);
  if (press > 0.001) {
    vec2 pushDir = dist > 1e-4 ? delta / dist : vec2(1.0, 0.0);
    worldOffsetXZ += pushDir * press * 0.72 * bendWeight;
    worldOffsetY -= press * 0.55 * bendWeight;
  }
}

vec3 localDelta = (inverse(modelMatrix * instanceMatrix) * vec4(worldOffsetXZ.x, worldOffsetY, worldOffsetXZ.y, 0.0)).xyz;
transformed += localDelta;
`;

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
  const sharedUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: Math.max(0, finiteOr(opts.windStrength, 0.34)) },
    uWindSpeed: { value: positiveOr(opts.windSpeed, 1.5) },
    uWindDir: { value: new THREE.Vector2(Math.cos(windDirAngle), Math.sin(windDirAngle)) },
    uTramplers: {
      value: Array.from({ length: MAX_TRAMPLERS }, () => new THREE.Vector4(0, 0, 0, 0)),
    },
    uTramplerCount: { value: 0 },
    uBaseColor: { value: new THREE.Color(opts.baseColor ?? "#1f3d16") },
    uTipColor: { value: new THREE.Color(opts.tipColor ?? "#6ea138") },
    uTranslucencyColor: { value: new THREE.Color(opts.translucencyColor ?? "#9bd43d") },
    uTranslucency: { value: Math.max(0, finiteOr(opts.translucency, 0.55)) },
    uSunDir: { value: toVec3(opts.sunDir, [0.45, 0.72, 0.52]).normalize() },
    uSunColor: { value: new THREE.Color(opts.sunColor ?? "#fff2d4") },
    uSnow: { value: clamp(finiteOr(opts.snowPack, 0), 0, 1) },
  };

  const material = new THREE.MeshStandardMaterial({
    name: "grass-field-pbr",
    color: 0xffffff,
    roughness: 0.68,
    metalness: 0,
    side: THREE.DoubleSide,
  });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${GRASS_VERTEX_PARS}`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>\nvBladeT = clamp(uv.y, 0.0, 1.0);\nvBladeHue = aBladeMeta.w;\n${GRASS_VERTEX_DISPLACE}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform vec3 uBaseColor;
uniform vec3 uTipColor;
uniform vec3 uTranslucencyColor;
uniform float uTranslucency;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSnow;
varying float vBladeT;
varying float vBladeHue;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
float snowK = clamp(uSnow, 0.0, 1.0);
vec3 gBase = mix(uBaseColor * mix(0.82, 1.18, vBladeHue), vec3(0.60, 0.65, 0.72), snowK * 0.86);
vec3 gTip = mix(uTipColor * mix(0.82, 1.18, vBladeHue), vec3(0.90, 0.94, 1.00), snowK);
vec3 grassCol = mix(gBase, gTip, pow(max(vBladeT, 0.0), 0.85));
diffuseColor.rgb *= grassCol;`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
vec3 gViewDir = normalize(vViewPosition);
vec3 gSunView = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
float backScatter = pow(max(dot(-gViewDir, gSunView), 0.0), 3.0) * vBladeT;
totalEmissiveRadiance += uTranslucencyColor * uSunColor * backScatter * uTranslucency * (1.0 - clamp(uSnow, 0.0, 1.0) * 0.85);`,
      );
  };
  material.customProgramCacheKey = () => "film-stage-grass-pbr-v2";

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });
  depthMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${GRASS_VERTEX_PARS}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${GRASS_VERTEX_DISPLACE}`);
  };
  depthMaterial.customProgramCacheKey = () => "film-stage-grass-depth-v1";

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
    mesh.customDepthMaterial = depthMaterial;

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
    const arr = sharedUniforms.uTramplers.value;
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
    depthMaterial.dispose();
  };

  return {
    group,
    nearMesh,
    farMesh,
    material,
    depthMaterial,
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

export interface TreeImpostorAtlasOptions {
  renderer?: THREE.WebGLRenderer | null;
  gridSize?: number;
  atlasSize?: number;
  foliageColor?: THREE.ColorRepresentation;
  trunkColor?: THREE.ColorRepresentation;
  alphaTest?: number;
  seed?: number;
}

export interface TreeImpostorAtlasHandle {
  texture: THREE.Texture;
  geometry: THREE.PlaneGeometry;
  material: THREE.ShaderMaterial;
  gridSize: number;
  boundingSphere: THREE.Sphere;
  dispose: () => void;
}

function hemiOctaGridToDir(gx: number, gy: number): THREE.Vector3 {
  const ox = gx * 2 - 1;
  const oz = gy * 2 - 1;
  const x = 0.5 * (ox + oz);
  const z = 0.5 * (oz - ox);
  const y = Math.max(0, 1 - Math.abs(x) - Math.abs(z));
  return new THREE.Vector3(x, y, z).normalize();
}

function bakeProceduralTreeAtlas(
  atlasSize: number,
  gridSize: number,
  foliageColor: THREE.Color,
  trunkColor: THREE.Color,
  seed: number,
): THREE.DataTexture {
  const data = new Uint8Array(atlasSize * atlasSize * 4);
  const cell = atlasSize / gridSize;
  const rand = mulberry32(seed);
  const fR = Math.round(clamp(foliageColor.r, 0, 1) * 255);
  const fG = Math.round(clamp(foliageColor.g, 0, 1) * 255);
  const fB = Math.round(clamp(foliageColor.b, 0, 1) * 255);
  const tR = Math.round(clamp(trunkColor.r, 0, 1) * 255);
  const tG = Math.round(clamp(trunkColor.g, 0, 1) * 255);
  const tB = Math.round(clamp(trunkColor.b, 0, 1) * 255);

  const blobs: { ox: number; oy: number; r: number; shade: number }[] = [];
  for (let i = 0; i < 14; i++) {
    blobs.push({
      ox: (rand() - 0.5) * 0.44,
      oy: 0.1 + (rand() - 0.5) * 0.36,
      r: 0.16 + rand() * 0.14,
      shade: 0.72 + rand() * 0.45,
    });
  }

  for (let gy = 0; gy < gridSize; gy++) {
    for (let gx = 0; gx < gridSize; gx++) {
      const dir = hemiOctaGridToDir(
        gridSize > 1 ? gx / (gridSize - 1) : 0.5,
        gridSize > 1 ? gy / (gridSize - 1) : 0.5,
      );
      const topFactor = clamp(dir.y, 0, 1);
      const xStart = Math.floor(gx * cell);
      const yStart = Math.floor(gy * cell);
      const xEnd = Math.floor((gx + 1) * cell);
      const yEnd = Math.floor((gy + 1) * cell);

      for (let py = yStart; py < yEnd; py++) {
        const v = (py - yStart + 0.5) / Math.max(1, yEnd - yStart) * 2 - 1;
        for (let px = xStart; px < xEnd; px++) {
          const u = (px - xStart + 0.5) / Math.max(1, xEnd - xStart) * 2 - 1;
          let hitFoliage = false;
          let shade = 1;

          for (let b = 0; b < blobs.length; b++) {
            const bl = blobs[b];
            const bx = bl.ox * (1 - 0.25 * topFactor);
            const by = bl.oy * (1 - 0.65 * topFactor);
            const d = Math.hypot(u - bx, v - by);
            if (d < bl.r) {
              hitFoliage = true;
              shade = bl.shade * (0.78 + 0.32 * clamp((v - by) / bl.r + 0.5, 0, 1));
              break;
            }
          }

          const hitTrunk = !hitFoliage && topFactor < 0.78 && Math.abs(u) < 0.08 && v < 0.05 && v > -0.82;
          const idx = (py * atlasSize + px) * 4;
          if (hitFoliage) {
            data[idx] = clamp(Math.round(fR * shade), 0, 255);
            data[idx + 1] = clamp(Math.round(fG * shade), 0, 255);
            data[idx + 2] = clamp(Math.round(fB * shade), 0, 255);
            data[idx + 3] = 255;
          } else if (hitTrunk) {
            const trShade = 0.75 + 0.25 * (1 - Math.abs(u) / 0.08);
            data[idx] = clamp(Math.round(tR * trShade), 0, 255);
            data[idx + 1] = clamp(Math.round(tG * trShade), 0, 255);
            data[idx + 2] = clamp(Math.round(tB * trShade), 0, 255);
            data[idx + 3] = 255;
          }
        }
      }
    }
  }

  const tex = new THREE.DataTexture(data, atlasSize, atlasSize, THREE.RGBAFormat);
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const IMPOSTOR_VERTEX = `
precision highp float;
uniform float uScale;
uniform float uCenterY;
uniform float uGridSize;

#ifdef USE_INSTANCING_INDIRECT
  in uint instanceIndex;
  uniform highp sampler2D matricesTexture;
  mat4 getImpostorInstancedMatrix() {
    int size = textureSize(matricesTexture, 0).x;
    int j = int(instanceIndex) * 4;
    int x = j % size;
    int y = j / size;
    vec4 v1 = texelFetch(matricesTexture, ivec2(x, y), 0);
    vec4 v2 = texelFetch(matricesTexture, ivec2(x + 1, y), 0);
    vec4 v3 = texelFetch(matricesTexture, ivec2(x + 2, y), 0);
    vec4 v4 = texelFetch(matricesTexture, ivec2(x + 3, y), 0);
    return mat4(v1, v2, v3, v4);
  }
#endif
#ifdef USE_INSTANCING_COLOR_INDIRECT
  uniform highp sampler2D colorsTexture;
  vec4 getImpostorColorTexture() {
    int size = textureSize(colorsTexture, 0).x;
    int j = int(instanceIndex);
    int x = j % size;
    int y = j / size;
    return texelFetch(colorsTexture, ivec2(x, y), 0);
  }
#endif

out vec2 vLocalUv;
flat out vec2 vCellIdx;
out vec3 vInstTint;

vec2 dirToHemiOcta(vec3 dir) {
  vec3 d = normalize(vec3(dir.x, max(dir.y, 0.0), dir.z));
  float denom = max(abs(d.x) + abs(d.y) + abs(d.z), 1e-5);
  vec2 oct = vec2(d.x - d.z, d.x + d.z) / denom;
  return oct * 0.5 + 0.5;
}

void main() {
  mat4 instMat = mat4(1.0);
  #ifdef USE_INSTANCING_INDIRECT
    instMat = getImpostorInstancedMatrix();
  #elif defined(USE_INSTANCING)
    instMat = instanceMatrix;
  #endif

  vec3 tint = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR_INDIRECT
    tint = getImpostorColorTexture().rgb;
  #elif defined(USE_INSTANCING_COLOR)
    tint = instanceColor;
  #endif
  vInstTint = tint;

  vec3 origin = (modelMatrix * instMat * vec4(0.0, uCenterY, 0.0, 1.0)).xyz;
  float sx = length(vec3(instMat[0][0], instMat[0][1], instMat[0][2]));
  float sy = length(vec3(instMat[1][0], instMat[1][1], instMat[1][2]));
  float instScale = max(0.5 * (sx + sy), 0.01);

  vec3 rawToCam = cameraPosition - origin;
  float toCamLen = length(rawToCam);
  vec3 toCam = toCamLen > 1e-5 ? rawToCam / toCamLen : vec3(0.0, 0.0, 1.0);
  vec3 refUp = abs(toCam.y) > 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(refUp, toCam));
  vec3 up = cross(toCam, right);

  vec3 worldPos = origin + (right * position.x + up * position.y) * (uScale * instScale);
  vLocalUv = uv;
  vec3 c0 = vec3(instMat[0][0], instMat[0][1], instMat[0][2]);
  vec3 c1 = vec3(instMat[1][0], instMat[1][1], instMat[1][2]);
  vec3 c2 = vec3(instMat[2][0], instMat[2][1], instMat[2][2]);
  mat3 instRot = mat3(
    length(c0) > 1e-6 ? c0 / length(c0) : vec3(1.0, 0.0, 0.0),
    length(c1) > 1e-6 ? c1 / length(c1) : vec3(0.0, 1.0, 0.0),
    length(c2) > 1e-6 ? c2 / length(c2) : vec3(0.0, 0.0, 1.0)
  );
  vec3 localToCam = transpose(instRot) * toCam;
  vec2 octUv = clamp(dirToHemiOcta(localToCam), vec2(0.0), vec2(0.999));
  vCellIdx = floor(octUv * uGridSize);

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const IMPOSTOR_FRAGMENT = `
precision highp float;
uniform sampler2D uAtlas;
uniform float uGridSize;
uniform float uAlphaTest;

in vec2 vLocalUv;
flat in vec2 vCellIdx;
in vec3 vInstTint;
out vec4 fragColor;

void main() {
  vec2 cellUv = (vCellIdx + clamp(vLocalUv, vec2(0.01), vec2(0.99))) / max(uGridSize, 1.0);
  vec4 sampleCol = texture(uAtlas, cellUv);
  if (sampleCol.a < uAlphaTest) discard;
  fragColor = vec4(sampleCol.rgb * vInstTint, 1.0);
}
`;

export function createTreeImpostorAtlas(
  tree: THREE.Object3D,
  opts: TreeImpostorAtlasOptions = {},
): TreeImpostorAtlasHandle {
  const gridSize = clamp(Math.round(positiveOr(opts.gridSize, 8)), 2, 16);
  const atlasSize = clamp(Math.round(positiveOr(opts.atlasSize, 512)), 128, 2048);

  const sphere = new THREE.Sphere();
  let radius = 3;

  let ownedBaked: { texture: THREE.Texture; dispose: () => void } | null = null;
  let ownedDataTex: THREE.DataTexture | null = null;
  let texture: THREE.Texture;

  if (opts.renderer) {
    const bakeScene = new THREE.Scene();
    const amb = new THREE.AmbientLight(0xffffff, 1.1);
    const dirLight = new THREE.DirectionalLight(0xfff4df, 1.8);
    dirLight.position.set(1, 2, 1);
    bakeScene.add(amb, dirLight);

    const prevParent = tree.parent;
    const prevPos = tree.position.clone();
    const prevQuat = tree.quaternion.clone();
    const prevScale = tree.scale.clone();

    const prevClearAlpha = opts.renderer.getClearAlpha();
    const prevClearColor = new THREE.Color();
    opts.renderer.getClearColor(prevClearColor);
    const prevAutoClear = opts.renderer.autoClear;

    try {
      ownedBaked = bakeToStaticTexture(
        opts.renderer,
        atlasSize,
        atlasSize,
        (bakeRt) => {
          bakeScene.add(tree);
          tree.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(tree);
          if (box.isEmpty()) {
            sphere.set(new THREE.Vector3(0, 3, 0), 3);
          } else {
            box.getBoundingSphere(sphere);
          }
          radius = Math.max(sphere.radius, 0.5);

          const cam = new THREE.OrthographicCamera(
            -radius,
            radius,
            radius,
            -radius,
            0.05,
            radius * 6,
          );
          opts.renderer!.autoClear = false;
          opts.renderer!.setRenderTarget(bakeRt);
          opts.renderer!.setClearColor(0x000000, 0);
          opts.renderer!.clear(true, true, true);

          const cellPx = atlasSize / gridSize;
          for (let gy = 0; gy < gridSize; gy++) {
            for (let gx = 0; gx < gridSize; gx++) {
              const d = hemiOctaGridToDir(
                gridSize > 1 ? gx / (gridSize - 1) : 0.5,
                gridSize > 1 ? gy / (gridSize - 1) : 0.5,
              );
              cam.position.copy(sphere.center).addScaledVector(d, radius * 2.5);
              if (Math.abs(d.y) > 0.99) cam.up.set(0, 0, 1);
              else cam.up.set(0, 1, 0);
              cam.lookAt(sphere.center);
              cam.updateMatrixWorld(true);
              const vx = Math.floor(gx * cellPx);
              const vy = Math.floor(gy * cellPx);
              const vw = Math.floor((gx + 1) * cellPx) - vx;
              const vh = Math.floor((gy + 1) * cellPx) - vy;
              opts.renderer!.setViewport(vx, vy, vw, vh);
              opts.renderer!.setScissor(vx, vy, vw, vh);
              opts.renderer!.setScissorTest(true);
              opts.renderer!.render(bakeScene, cam);
            }
          }
        },
        {
          samples: 4,
          format: THREE.RGBAFormat,
          type: THREE.HalfFloatType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: false,
          colorSpace: THREE.LinearSRGBColorSpace,
        },
      );
    } finally {
      opts.renderer.setClearColor(prevClearColor, prevClearAlpha);
      opts.renderer.autoClear = prevAutoClear;

      bakeScene.remove(tree);
      amb.dispose();
      dirLight.dispose();
      tree.position.copy(prevPos);
      tree.quaternion.copy(prevQuat);
      tree.scale.copy(prevScale);
      if (prevParent) prevParent.add(tree);
    }
    texture = ownedBaked.texture;
  } else {
    tree.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(tree);
    if (box.isEmpty()) {
      sphere.set(new THREE.Vector3(0, 3, 0), 3);
    } else {
      box.getBoundingSphere(sphere);
    }
    radius = Math.max(sphere.radius, 0.5);
    ownedDataTex = bakeProceduralTreeAtlas(
      atlasSize,
      gridSize,
      new THREE.Color(opts.foliageColor ?? "#3a6b30"),
      new THREE.Color(opts.trunkColor ?? "#5c422c"),
      Math.round(finiteOr(opts.seed, 57)),
    );
    texture = ownedDataTex;
  }

  const geometry = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.ShaderMaterial({
    name: "tree-octahedral-impostor",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uAtlas: { value: texture },
      uGridSize: { value: gridSize },
      uScale: { value: radius * 2 },
      uCenterY: { value: sphere.center.y },
      uAlphaTest: { value: clamp(finiteOr(opts.alphaTest, 0.35), 0.01, 0.99) },
    },
    vertexShader: IMPOSTOR_VERTEX,
    fragmentShader: IMPOSTOR_FRAGMENT,
    side: THREE.DoubleSide,
  });

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    geometry.dispose();
    material.dispose();
    ownedBaked?.dispose();
    ownedDataTex?.dispose();
  };

  return {
    texture,
    geometry,
    material,
    gridSize,
    boundingSphere: sphere,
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
  tree?: THREE.Object3D;
  renderer?: THREE.WebGLRenderer | null;
  count?: number;
  radius?: number;
  innerClearRadius?: number;
  center?: readonly [number, number];
  scaleRange?: readonly [number, number];
  tintRange?: readonly [THREE.ColorRepresentation, THREE.ColorRepresentation];
  impostorDistance?: number;
  impostorGridSize?: number;
  impostorAtlasSize?: number;
  heightAt?: (x: number, z: number) => number;
  maskAt?: (x: number, z: number) => number;
  windStrength?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  seed?: number;
}

export interface ForestHandle {
  group: THREE.Group;
  branches: InstancedMesh2;
  leaves: InstancedMesh2;
  impostorAtlas: TreeImpostorAtlasHandle;
  instanceCount: number;
  ready: () => Promise<ForestHandle>;
  update: (t: number) => void;
  dispose: () => void;
}

interface TreeTransform {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  tint: THREE.Color;
}

export function createForest(opts: ForestOptions = {}): ForestHandle {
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
      uniforms: {
        uTime: windUniforms.uTime,
        uWindStrength: windUniforms.uWindStrength,
      },
      onBeforeCompile(shader) {
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            "#include <common>\nuniform float uTime;\nuniform float uWindStrength;",
          )
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
float swayH = clamp(position.y * 0.15, 0.0, 1.5);
transformed.x += sin(uTime * 1.7 + position.z * 0.9 + position.y * 0.4) * uWindStrength * swayH;
transformed.z += cos(uTime * 1.4 + position.x * 0.8 + position.y * 0.3) * uWindStrength * swayH * 0.7;`,
          );
      },
    });
  };

  const group = new THREE.Group();
  group.name = "forest";

  let ownedProtoTree: THREE.Object3D | null = opts.tree ? null : buildFallbackTreeGroup(preset);
  const initialTree: THREE.Object3D = opts.tree ?? ownedProtoTree!;

  interface ForestLayer {
    branches: InstancedMesh2;
    leaves: InstancedMesh2;
    impostorAtlas: TreeImpostorAtlasHandle;
    geos: THREE.BufferGeometry[];
    mats: THREE.Material[];
  }

  const disposeInstancedMesh2 = (
    mesh: InstancedMesh2,
    renderer?: THREE.WebGLRenderer | null,
  ): void => {
    const objects = new Set<InstancedMesh2>([mesh, ...(mesh.LODinfo?.objects ?? [])]);
    const deletedBuffers = new Set<WebGLBuffer>();
    for (const obj of objects) {
      const attr = (obj.instanceIndex ?? obj.geometry?.getAttribute("instanceIndex")) as unknown as
        | { buffer?: WebGLBuffer | null }
        | null
        | undefined;
      if (obj.geometry?.getAttribute("instanceIndex")) {
        obj.geometry.deleteAttribute("instanceIndex");
      }
      (obj as unknown as { instanceIndex: unknown }).instanceIndex = null;
      const buf = attr?.buffer ?? null;
      if (buf && !deletedBuffers.has(buf)) {
        const activeRenderer =
          renderer ?? (obj as unknown as { _renderer?: THREE.WebGLRenderer | null })._renderer;
        const gl =
          activeRenderer && typeof activeRenderer.getContext === "function"
            ? activeRenderer.getContext()
            : null;
        if (
          gl &&
          typeof gl.deleteBuffer === "function" &&
          (typeof gl.isContextLost !== "function" || !gl.isContextLost())
        ) {
          deletedBuffers.add(buf);
          gl.deleteBuffer(buf);
        }
      }
    }
    mesh.dispose();
  };

  const disposeLayer = (target: ForestLayer): void => {
    disposeInstancedMesh2(target.branches, opts.renderer);
    disposeInstancedMesh2(target.leaves, opts.renderer);
    target.impostorAtlas.dispose();
    for (let i = 0; i < target.geos.length; i++) target.geos[i].dispose();
    for (let i = 0; i < target.mats.length; i++) target.mats[i].dispose();
    target.geos.length = 0;
    target.mats.length = 0;
  };

  const buildLayer = (protoTree: THREE.Object3D): ForestLayer => {
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    let impostorAtlas: TreeImpostorAtlasHandle | null = null;
    let branches: InstancedMesh2 | null = null;
    let leaves: InstancedMesh2 | null = null;
    try {
      const { branchesMesh, leavesMesh } = extractTreeMeshes(protoTree);
      const branchGeo = branchesMesh.geometry.clone();
      geos.push(branchGeo);
      const leafGeo = leavesMesh.geometry.clone();
      geos.push(leafGeo);
      const branchMat = upgradeToStandardMaterial(branchesMesh.material, "#59402c", false);
      mats.push(branchMat);
      const leafMat = upgradeToStandardMaterial(leavesMesh.material, "#3b6e2e", true);
      mats.push(leafMat);
      attachLeafWind(leafMat);

      impostorAtlas = createTreeImpostorAtlas(protoTree, {
        renderer: opts.renderer ?? null,
        gridSize: opts.impostorGridSize ?? 8,
        atlasSize: opts.impostorAtlasSize ?? 512,
        seed: seed + 13,
      });

      const capacity = Math.max(1, transforms.length);
      branches = new InstancedMesh2(branchGeo, branchMat, {
        capacity,
        renderer: opts.renderer ?? undefined,
      });
      branches.name = "forest-branches";
      branches.castShadow = opts.castShadow ?? true;
      branches.receiveShadow = opts.receiveShadow ?? true;

      leaves = new InstancedMesh2(leafGeo, leafMat, {
        capacity,
        renderer: opts.renderer ?? undefined,
      });
      leaves.name = "forest-leaves";
      leaves.castShadow = opts.castShadow ?? true;
      leaves.receiveShadow = opts.receiveShadow ?? true;

      branches.addInstances(transforms.length, (obj, i) => {
        const tr = transforms[i];
        obj.position.set(tr.x, tr.y, tr.z);
        obj.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), tr.yaw);
        obj.scale.setScalar(tr.scale);
        obj.color = new THREE.Color(0xffffff);
      });
      leaves.addInstances(transforms.length, (obj, i) => {
        const tr = transforms[i];
        obj.position.set(tr.x, tr.y, tr.z);
        obj.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), tr.yaw);
        obj.scale.setScalar(tr.scale);
        obj.color = tr.tint;
      });

      const emptyBranchGeo = new THREE.BufferGeometry();
      emptyBranchGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(0), 3));
      geos.push(emptyBranchGeo);
      branches.addLOD(emptyBranchGeo, branchMat, impostorDistance, 0.15);
      leaves.addLOD(impostorAtlas.geometry, impostorAtlas.material, impostorDistance, 0.15);
      branches.computeBVH();
      leaves.computeBVH();

      return { branches, leaves, impostorAtlas, geos, mats };
    } catch (err) {
      if (branches) disposeInstancedMesh2(branches, opts.renderer);
      if (leaves) disposeInstancedMesh2(leaves, opts.renderer);
      impostorAtlas?.dispose();
      for (let i = 0; i < geos.length; i++) geos[i].dispose();
      for (let i = 0; i < mats.length; i++) mats[i].dispose();
      throw err;
    }
  };

  const disposeTreeObj = (obj: THREE.Object3D | null): void => {
    if (!obj) return;
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          for (let i = 0; i < child.material.length; i++) child.material[i].dispose();
        } else {
          child.material.dispose();
        }
      }
    });
  };

  let layer: ForestLayer;
  try {
    layer = buildLayer(initialTree);
  } catch (err) {
    disposeTreeObj(ownedProtoTree);
    ownedProtoTree = null;
    throw err;
  }
  group.add(layer.branches, layer.leaves);

  let disposed = false;

  const handle: ForestHandle = {
    group,
    get branches() {
      return layer.branches;
    },
    get leaves() {
      return layer.leaves;
    },
    get impostorAtlas() {
      return layer.impostorAtlas;
    },
    instanceCount: transforms.length,
    ready: () => readyPromise,
    update: (t: number) => {
      windUniforms.uTime.value = Number.isFinite(t) ? t : 0;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      disposeLayer(layer);
      disposeTreeObj(ownedProtoTree);
      ownedProtoTree = null;
    },
  };

  const readyPromise: Promise<ForestHandle> =
    opts.tree || typeof document === "undefined"
      ? Promise.resolve(handle)
      : createProceduralTree({ preset, seed })
          .then((ezTree) => {
            if (disposed) {
              disposeTreeObj(ezTree);
              return handle;
            }
            let nextLayer: ForestLayer;
            try {
              nextLayer = buildLayer(ezTree);
            } catch (err) {
              disposeTreeObj(ezTree);
              throw err;
            }
            group.remove(layer.branches, layer.leaves);
            disposeLayer(layer);
            disposeTreeObj(ownedProtoTree);
            ownedProtoTree = ezTree;
            layer = nextLayer;
            group.add(layer.branches, layer.leaves);
            return handle;
          })
          .catch(() => handle);

  return handle;
}
