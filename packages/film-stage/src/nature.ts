import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { getSurfaceTextureLoader, loadModel, loadTexture, toFloatAttributes } from "./assets";
import { createCanvas } from "./canvas";
import { buildPreservedFoliageMips } from "./foliage-mips";
import { applySetLight, type LightingRig, type SetLightSpec } from "./lights";
import { addMaterialHook, type MaterialHookHandle } from "./material-hooks";
import { createParticleField } from "./particles";
import { mulberry32, smoothMin } from "./random";
import { markShadowPassFresh, peekFreshShadowPass } from "./shadow-frame";
import type { DualHdriSkyHandle, DualHdriSkyMix } from "./sky";

export const WATER_UNDERWATER_LAYER = 1;

export function markUnderwater<T extends THREE.Object3D>(obj: T): T {
  obj.traverse((c) => c.layers.enable(WATER_UNDERWATER_LAYER));
  return obj;
}

const NATURE_PCG_GLSL = `uint natPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float nHash(vec2 p) {
  ivec2 q = ivec2(floor(p));
  uint h = natPcg(uint(q.x) + natPcg(uint(q.y) + 1013904223u));
  return float(h >> 8u) * (1.0 / 16777216.0);
}
float nValue(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(nHash(i), nHash(i + vec2(1.0, 0.0)), f.x),
    mix(nHash(i + vec2(0.0, 1.0)), nHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float nFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * nValue(p);
    p = mat2(1.6, -1.2, 1.2, 1.6) * p + 7.7;
    a *= 0.5;
  }
  return s;
}`;

const FAR_SHADOW_GLSL = `uniform vec3 uShadowCentre;
uniform float uShadowReach;
float outsideShadowMap(vec3 p) {
  return smoothstep(uShadowReach * 0.75, uShadowReach * 1.05, length(p.xz - uShadowCentre.xz));
}`;

function swapChunk(source: string, from: string, to: string): string {
  if (!source.includes(from)) throw new Error(`nature shader missing chunk "${from}"`);
  return source.replace(from, to);
}

function patchShader(
  material: THREE.Material,
  key: string,
  edit: (shader: THREE.WebGLProgramParametersWithUniforms) => void,
): void {
  addMaterialHook(material, {
    id: key,
    key,
    onBeforeCompile: (shader) => {
      edit(shader);
    },
  });
}

export interface BleedLeavesOptions {
  backgroundThreshold?: number;
  bleedRatio?: number;
  materialPattern?: RegExp;
  preserveMips?: boolean;
  cutoff?: number;
  quadrants?: 1 | 4;
  retainCrown?: boolean;
}

const bledSources = new WeakSet<THREE.Texture["source"]>();
const bledSourceCache = new WeakMap<
  THREE.Texture["source"],
  Map<string, THREE.Texture["source"]>
>();

export function bleedRgbaPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  opts: Pick<BleedLeavesOptions, "backgroundThreshold" | "bleedRatio"> = {},
): void {
  const pixelCount = width * height;
  if (width <= 0 || height <= 0 || data.length < pixelCount * 4) return;
  const backgroundThreshold = opts.backgroundThreshold ?? 100;
  const bleedRatio = opts.bleedRatio ?? 0.022;
  if (!(bleedRatio > 0)) return;
  const maxSteps = Math.max(1, Math.ceil(bleedRatio * Math.max(width, height)));

  const filled = new Uint8Array(pixelCount);
  const seen = new Uint8Array(pixelCount);
  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    const a = data[i + 3]!;
    const isFringe =
      a < 12 ||
      (a < 200 && backgroundThreshold > 0 && data[i]! + data[i + 1]! + data[i + 2]! < backgroundThreshold);
    if (!isFringe) {
      filled[p] = 1;
      seen[p] = 1;
    }
  }

  let wave: number[] = [];
  for (let y = 0; y < height; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y + 1 < height ? y + 1 : height - 1;
    const rowBase = y * width;
    for (let x = 0; x < width; x++) {
      const p = rowBase + x;
      if (filled[p]) continue;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < width ? x + 1 : width - 1;
      let hasNeighbor = false;
      for (let ny = y0; ny <= y1 && !hasNeighbor; ny++) {
        const nRow = ny * width;
        for (let nx = x0; nx <= x1; nx++) {
          if (filled[nRow + nx]) {
            hasNeighbor = true;
            break;
          }
        }
      }
      if (hasNeighbor) {
        seen[p] = 1;
        wave.push(p);
      }
    }
  }

  for (let step = 0; step < maxSteps && wave.length > 0; step++) {
    for (let k = 0; k < wave.length; k++) {
      const p = wave[k]!;
      const x = p % width;
      const y = (p - x) / width;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < width ? x + 1 : width - 1;
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y + 1 < height ? y + 1 : height - 1;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;
      for (let ny = y0; ny <= y1; ny++) {
        const nRow = ny * width;
        for (let nx = x0; nx <= x1; nx++) {
          const n = nRow + nx;
          if (!filled[n]) continue;
          const ni = n * 4;
          sumR += data[ni]!;
          sumG += data[ni + 1]!;
          sumB += data[ni + 2]!;
          count++;
        }
      }
      if (count > 0) {
        const pi = p * 4;
        data[pi] = Math.round(sumR / count);
        data[pi + 1] = Math.round(sumG / count);
        data[pi + 2] = Math.round(sumB / count);
      }
    }

    const nextWave: number[] = [];
    const expand = step + 1 < maxSteps;
    for (let k = 0; k < wave.length; k++) {
      const p = wave[k]!;
      filled[p] = 1;
      if (!expand) continue;
      const x = p % width;
      const y = (p - x) / width;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < width ? x + 1 : width - 1;
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y + 1 < height ? y + 1 : height - 1;
      for (let ny = y0; ny <= y1; ny++) {
        const nRow = ny * width;
        for (let nx = x0; nx <= x1; nx++) {
          const n = nRow + nx;
          if (!seen[n]) {
            seen[n] = 1;
            nextWave.push(n);
          }
        }
      }
    }
    wave = nextWave;
  }
}

function hasDisposeListeners(texture: THREE.Texture): boolean {
  const listeners = (texture as unknown as { _listeners?: { dispose?: readonly unknown[] } })
    ._listeners?.dispose;
  return Boolean(listeners && listeners.length > 0);
}

function getOrCreateBledSource(
  texture: THREE.Texture,
  backgroundThreshold: number,
  bleedRatio: number,
): THREE.Texture["source"] | null {
  if (
    texture instanceof THREE.DataTexture ||
    texture instanceof THREE.CompressedTexture ||
    Boolean((texture as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture)
  ) {
    return null;
  }
  const { source } = texture;
  if (bledSources.has(source)) return null;
  const cacheKey = `${backgroundThreshold}:${bleedRatio}`;
  let byOpts = bledSourceCache.get(source);
  const cached = byOpts?.get(cacheKey);
  if (cached) return cached;
  const image = source.data as
    | (CanvasImageSource & { width?: number; height?: number })
    | null
    | undefined;
  const width = image?.width ?? 0;
  const height = image?.height ?? 0;
  if (!image || width <= 0 || height <= 0) return null;
  const leaves = createCanvas(width, height) as unknown as HTMLCanvasElement;
  const ctx = leaves.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, width, height);
  bleedRgbaPixels(pixels.data, width, height, { backgroundThreshold, bleedRatio });
  ctx.putImageData(pixels, 0, 0);
  const nextSource = new THREE.TextureSource(leaves);
  bledSources.add(nextSource);
  if (!byOpts) {
    byOpts = new Map();
    bledSourceCache.set(source, byOpts);
  }
  byOpts.set(cacheKey, nextSource);
  return nextSource;
}

function collectObjectTextures(root: THREE.Object3D): Set<THREE.Texture> {
  const textures = new Set<THREE.Texture>();
  root.traverse((o) => {
    const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
    if (!withMat.material) return;
    for (const mat of [withMat.material].flat()) {
      if (!mat) continue;
      for (const val of Object.values(mat)) {
        if (val instanceof THREE.Texture) textures.add(val);
      }
      if (mat instanceof THREE.ShaderMaterial) {
        for (const uniform of Object.values(mat.uniforms)) {
          const val = uniform?.value;
          if (val instanceof THREE.Texture) {
            textures.add(val);
          } else if (Array.isArray(val)) {
            for (const item of val) {
              if (item instanceof THREE.Texture) textures.add(item);
            }
          }
        }
      }
    }
  });
  return textures;
}

function extractRgbaPixels(
  texture: THREE.Texture,
  backgroundThreshold: number,
  bleedRatio: number,
): { data: Uint8ClampedArray; width: number; height: number } | null {
  if (
    texture instanceof THREE.CompressedTexture ||
    Boolean((texture as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture)
  ) {
    return null;
  }
  if (texture instanceof THREE.DataTexture) {
    const img = texture.image as { data?: unknown; width?: number; height?: number } | undefined;
    const width = img?.width ?? 0;
    const height = img?.height ?? 0;
    const raw = img?.data;
    if (
      width <= 0 ||
      height <= 0 ||
      !(raw instanceof Uint8Array || raw instanceof Uint8ClampedArray) ||
      raw.length !== width * height * 4
    ) {
      return null;
    }
    const copy = new Uint8ClampedArray(raw.length);
    copy.set(raw);
    bleedRgbaPixels(copy, width, height, { backgroundThreshold, bleedRatio });
    return { data: copy, width, height };
  }
  const image = texture.source.data as
    | (CanvasImageSource & { width?: number; height?: number })
    | null
    | undefined;
  const width = image?.width ?? 0;
  const height = image?.height ?? 0;
  if (!image || width <= 0 || height <= 0) return null;
  const canvas = createCanvas(width, height) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, width, height);
  if (!bledSources.has(texture.source)) {
    bleedRgbaPixels(pixels.data, width, height, { backgroundThreshold, bleedRatio });
  }
  return { data: pixels.data, width, height };
}

function copyTextureSamplingMetadata(from: THREE.Texture, to: THREE.Texture): void {
  to.name = from.name;
  to.channel = from.channel;
  to.wrapS = from.wrapS;
  to.wrapT = from.wrapT;
  to.anisotropy = from.anisotropy;
  to.repeat.copy(from.repeat);
  to.offset.copy(from.offset);
  to.center.copy(from.center);
  to.rotation = from.rotation;
  to.matrixAutoUpdate = from.matrixAutoUpdate;
  to.matrix.copy(from.matrix);
}

export function bleedLeaves<T extends THREE.Texture | THREE.Object3D>(
  textureOrRoot: T,
  opts: BleedLeavesOptions = {},
): T {
  const backgroundThreshold = opts.backgroundThreshold ?? 100;
  const bleedRatio = opts.bleedRatio ?? 0.022;
  const preserveMips = opts.preserveMips === true;
  if (textureOrRoot instanceof THREE.Texture) {
    const nextSource = getOrCreateBledSource(textureOrRoot, backgroundThreshold, bleedRatio);
    if (nextSource) {
      if (hasDisposeListeners(textureOrRoot)) textureOrRoot.dispose();
      textureOrRoot.source = nextSource;
      textureOrRoot.needsUpdate = true;
    }
    return textureOrRoot;
  }
  const clonedTextures = new Map<THREE.Texture, THREE.Texture>();
  const replacedMaps = new Set<THREE.Texture>();
  textureOrRoot.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat()) {
      if (!(m instanceof THREE.MeshStandardMaterial) || !m.map) continue;
      const matches = opts.materialPattern
        ? opts.materialPattern.test(m.name)
        : /_leaves$/i.test(m.name) || m.alphaTest > 0 || m.transparent;
      if (!matches) continue;
      const oldMap = m.map;
      if (preserveMips && oldMap.userData?.preservedMips) continue;
      let next = clonedTextures.get(oldMap);
      if (!next) {
        if (preserveMips) {
          const extracted = extractRgbaPixels(oldMap, backgroundThreshold, bleedRatio);
          if (
            extracted &&
            extracted.width === extracted.height &&
            extracted.width >= 8 &&
            (extracted.width & (extracted.width - 1)) === 0
          ) {
            next = buildPreservedFoliageMips(extracted.data, extracted.width, extracted.height, {
              cutoff: opts.cutoff,
              quadrants: opts.quadrants,
              retainCrown: opts.retainCrown,
              colorSpace: (oldMap.colorSpace || THREE.SRGBColorSpace) as THREE.ColorSpace,
              flipY: oldMap.flipY,
            });
            copyTextureSamplingMetadata(oldMap, next);
            clonedTextures.set(oldMap, next);
          }
        }
        if (!next) {
          const nextSource = getOrCreateBledSource(oldMap, backgroundThreshold, bleedRatio);
          if (!nextSource) {
            clonedTextures.set(oldMap, oldMap);
            continue;
          }
          next = oldMap.clone();
          const nextUserData = { ...next.userData };
          delete nextUserData.shared;
          delete nextUserData.cached;
          delete nextUserData.isPersistent;
          next.userData = nextUserData;
          next.source = nextSource;
          next.needsUpdate = true;
          clonedTextures.set(oldMap, next);
        }
      }
      if (next !== oldMap) {
        m.map = next;
        replacedMaps.add(oldMap);
      }
    }
  });
  if (replacedMaps.size > 0) {
    const surviving = collectObjectTextures(textureOrRoot);
    for (const oldMap of replacedMaps) {
      if (
        !surviving.has(oldMap) &&
        !oldMap.userData?.shared &&
        !oldMap.userData?.cached &&
        !oldMap.userData?.isPersistent
      ) {
        oldMap.dispose();
      }
    }
  }
  return textureOrRoot;
}

export interface FoliageLeafLook {
  tint?: THREE.ColorRepresentation;
  gain?: number;
  through?: THREE.ColorRepresentation;
  throughGain?: number;
  roughness?: number;
  varied?: number;
  evening?: number;
  transmission?: number;
  underside?: THREE.ColorRepresentation;
  undersideMix?: number;
}

export interface LeafLightingOptions {
  id?: string;
  transmission?: number;
  underside?: THREE.ColorRepresentation;
  undersideMix?: number;
}

export interface FoliageMaterialOptions {
  source?: THREE.MeshStandardMaterial;
  map?: THREE.Texture | null;
  alphaMap?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  name?: string;
  height?: number;
  leaf?: FoliageLeafLook | boolean;
  flutter?: number;
  roughness?: number;
  relief?: number;
  tint?: THREE.ColorRepresentation;
  gain?: number;
  shaded?: boolean;
  alphaTest?: number;
  wind?: number;
  mute?: number;
  exactAlpha?: boolean;
  night?: number;
  dusk?: number;
  evening?: number;
  grain?: number;
  tide?: { top: number; dark: number };
  under?: { canopy: number; floor: number };
  shadedFog?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  sharedUniforms?: {
    uTime: { value: number };
    uWind: { value: number };
    uShadowCentre: { value: THREE.Vector3 };
    uShadowReach: { value: number };
    uNight?: { value: number };
    uDusk?: { value: number };
  };
}

export interface FoliageMaterialHandle {
  material: THREE.MeshStandardMaterial;
  depth: THREE.MeshDepthMaterial;
  uniforms: {
    uTime: { value: number };
    uWind: { value: number };
    uShadowCentre: { value: THREE.Vector3 };
    uShadowReach: { value: number };
    uPlantHeight: { value: number };
    uFlutter: { value: number };
    uThrough: { value: THREE.Color };
    uVaried: { value: number };
    uNight: { value: number };
    uDusk: { value: number };
    uMute: { value: number };
    uEvening: { value: number };
    uGrain: { value: number };
    uTideTop: { value: number };
    uTideDark: { value: number };
    uUnder: { value: THREE.Vector2 };
    uShadedFog: { value: number };
  };
  update: (t: number, wind?: number) => void;
  setMood: (
    nightOrMood:
      | number
      | { night?: number; dusk?: number; mute?: number; evening?: number },
    dusk?: number,
    mute?: number,
    evening?: number,
  ) => void;
  setShadowBounds: (center: readonly [number, number, number] | THREE.Vector3, reach: number) => void;
  dispose: () => void;
}

const FOLIAGE_WIND_GLSL = `uniform float uTime;
uniform float uWind;
uniform float uPlantHeight;
uniform float uFlutter;
varying float vSeed;
varying vec3 vPlant;
varying float vRise;
varying float vLocalY;
uint folPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float folSeed(vec2 p) {
  ivec2 q = ivec2(floor(p));
  uint h = folPcg(uint(q.x) + folPcg(uint(q.y) + 1013904223u));
  return float(h >> 8u) * (1.0 / 16777216.0);
}
vec3 windBend(vec3 p) {
  vLocalY = p.y;
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = m * instanceMatrix;
  #endif
  vec3 root = m[3].xyz;
  vSeed = folSeed(root.xz * 10.0);
  float h = clamp(p.y / max(uPlantHeight, 0.01), 0.0, 1.2);
  float gust = 0.5 + 0.5 * sin(uTime * 0.55 - dot(root.xz, vec2(0.07, 0.045)) + 1.5 * sin(uTime * 0.21));
  float amp = uWind * uPlantHeight * h * h * 0.012;
  vec3 w = vec3(0.86, 0.0, 0.5) * amp * (0.5 + 1.1 * gust + 0.45 * sin(uTime * 1.25 + vSeed * 6.283));
  w += vec3(-0.5, 0.15, 0.86) * amp * 0.4 * sin(uTime * 0.9 + vSeed * 17.0);
  vec2 mX = m[0].xz;
  vec2 mZ = m[2].xz;
  float mX2 = dot(mX, mX);
  float mZ2 = dot(mZ, mZ);
  float det2 = mX.x * mZ.y - mX.y * mZ.x;
  vec2 localW = w.xz;
  if (mX2 > 1e-6 && mZ2 > 1e-6 && abs(det2) > 1e-6 * sqrt(mX2 * mZ2)) {
    localW = vec2(dot(w.xz, vec2(mZ.y, -mZ.x)), dot(w.xz, vec2(-mX.y, mX.x))) * sign(det2) / max(abs(det2), 1e-6);
  }
  float mY2 = max(dot(m[1].xyz, m[1].xyz), 1e-6);
  vec3 q = p + vec3(localW.x, dot(m[1].xyz, w) / mY2, localW.y);
  float limb = uWind * uPlantHeight * h * 0.0035;
  q += limb * (0.4 + gust) * vec3(
    sin(uTime * 1.9 + p.x * 1.1 + p.y * 0.7 + vSeed * 9.0),
    0.7 * sin(uTime * 2.3 + p.z * 1.3 + vSeed * 5.0),
    cos(uTime * 1.7 + p.z * 0.9 + vSeed * 3.0)
  );
  q += uWind * uFlutter * (0.35 + gust) * vec3(
    sin(uTime * 7.1 + dot(p, vec3(7.1, 3.3, 5.7))),
    sin(uTime * 8.3 + dot(p, vec3(4.1, 6.9, 8.3))),
    cos(uTime * 6.7 + dot(p, vec3(6.3, 5.1, 7.7)))
  );
  return q;
}`;

const makeSharpAlphaGlsl = (exactAlpha: boolean, preservedMips: boolean): string => `#ifdef USE_ALPHATEST
  {
    ${
      preservedMips
        ? ""
        : `#ifdef USE_MAP
      if (uPreservedMips < 0.5) {
        vec2 texels = vMapUv * vec2(textureSize(map, 0));
        float lod = max(0.0, 0.5 * log2(max(1e-8, max(dot(dFdx(texels), dFdx(texels)), dot(dFdy(texels), dFdy(texels))))));
        diffuseColor.a *= ${exactAlpha ? "1.0 + lod * 0.2" : "min(1.0 + lod * 0.28, 1.6)"};
      }
    #endif`
    }
    if (diffuseColor.a < alphaTest) discard;
  }
#endif
/*fs-after:alphatest_fragment*/`;

function patchLeafLightingFragment(
  frag: string,
  transmissionExpr: string,
): string {
  let out = frag;
  const undersideBlock = `if (!gl_FrontFacing && uLeafUndersideMix > 0.0) {
  float leafLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = mix(diffuseColor.rgb, uLeafUndersideColor * sqrt(max(0.0, leafLuma)), uLeafUndersideMix);
}`;
  if (out.includes("#include <map_fragment>")) {
    out = out.replace("#include <map_fragment>", `#include <map_fragment>\n${undersideBlock}`);
  } else if (out.includes("/*fs-after:map_fragment*/")) {
    out = out.replace("/*fs-after:map_fragment*/", `/*fs-after:map_fragment*/\n${undersideBlock}`);
  } else if (out.includes("#include <color_fragment>")) {
    out = out.replace("#include <color_fragment>", `${undersideBlock}\n#include <color_fragment>`);
  }

  const backlightBlock = `reflectedLight.directDiffuse += ${transmissionExpr} * directLight.color * mix(diffuseColor.rgb, sqrt(max(vec3(0.0), diffuseColor.rgb)), 0.33) * (0.098 * max(0.0, -dot(geometryNormal, directLight.direction)) + 0.024 * pow(max(0.0, -dot(geometryViewDir, directLight.direction)), 4.0));`;
  const dirLightRe = /(getDirectionalLightInfo\([\s\S]*?)(RE_Direct\()/;
  if (out.includes("#include <lights_fragment_begin>")) {
    const expandedLights = THREE.ShaderChunk.lights_fragment_begin.replace(
      dirLightRe,
      `$1\n${backlightBlock}\n$2`,
    );
    out = out.replace("#include <lights_fragment_begin>", expandedLights);
  } else if (dirLightRe.test(out)) {
    out = out.replace(dirLightRe, `$1\n${backlightBlock}\n$2`);
  }

  const specHorizon = `reflectedLight.directSpecular *= smoothstep(0.0, 0.5, dot(geometryNormal, geometryViewDir));`;
  if (out.includes("#include <lights_fragment_end>")) {
    out = out.replace("#include <lights_fragment_end>", `#include <lights_fragment_end>\n${specHorizon}`);
  } else if (out.includes("#include <aomap_fragment>")) {
    out = out.replace("#include <aomap_fragment>", `${specHorizon}\n#include <aomap_fragment>`);
  }
  return out;
}

export function applyLeafLighting(
  material: THREE.Material,
  opts: LeafLightingOptions = {},
): MaterialHookHandle {
  const uniforms = {
    uLeafTransmission: { value: Math.max(0, opts.transmission ?? 1) },
    uLeafUndersideMix: { value: THREE.MathUtils.clamp(opts.undersideMix ?? 0.22, 0, 1) },
    uLeafUndersideColor: { value: new THREE.Color(opts.underside ?? "#ffffff") },
  };
  return addMaterialHook(material, {
    id: opts.id ?? "film-stage-leaf-lighting",
    key: "film-stage-leaf-lighting-v1",
    priority: 10,
    uniforms,
    onBeforeCompile(shader) {
      let f = swapChunk(
        shader.fragmentShader,
        "#include <common>",
        "#include <common>\nuniform float uLeafTransmission, uLeafUndersideMix;\nuniform vec3 uLeafUndersideColor;",
      );
      f = patchLeafLightingFragment(f, "uLeafTransmission");
      shader.fragmentShader = f;
    },
  });
}

function bendFoliageVertices(source: string): string {
  return swapChunk(
    swapChunk(source, "#include <common>", `#include <common>\n${FOLIAGE_WIND_GLSL}`),
    "#include <begin_vertex>",
    `vec3 transformed = windBend(position);
{
  mat4 pm = modelMatrix;
  #ifdef USE_INSTANCING
    pm = pm * instanceMatrix;
  #endif
  vPlant = (pm * vec4(transformed, 1.0)).xyz;
  vRise = vPlant.y - pm[3].y;
}`,
  );
}

export function createFoliageMaterial(opts: FoliageMaterialOptions = {}): FoliageMaterialHandle {
  const from = opts.source;
  const leafObj: FoliageLeafLook | undefined =
    opts.leaf === true ? {} : opts.leaf === false ? undefined : opts.leaf;
  const leafy = leafObj !== undefined;
  const alphaTest = opts.alphaTest ?? (leafy ? 0.42 : 0);
  const shaded = opts.shaded ?? false;
  const exactAlpha = opts.exactAlpha ?? false;
  const relief = typeof opts.relief === "number" && Number.isFinite(opts.relief) ? opts.relief : 1;

  const material = new THREE.MeshStandardMaterial({
    name: opts.name ?? from?.name ?? (leafy ? "foliage-leaf" : "foliage-bark"),
    map: opts.map !== undefined ? opts.map : (from?.map ?? null),
    alphaMap: opts.alphaMap !== undefined ? opts.alphaMap : (from?.alphaMap ?? null),
    normalMap: opts.normalMap !== undefined ? opts.normalMap : (from?.normalMap ?? null),
    normalScale: new THREE.Vector2(1, leafy ? 1 : (from?.normalScale.y ?? 1)).multiplyScalar(relief),
    ...(from?.bumpMap ? { bumpMap: from.bumpMap, bumpScale: from.bumpScale * relief } : {}),
    roughnessMap: null,
    roughness: leafObj?.roughness ?? opts.roughness ?? (leafy ? 0.72 : 0.9),
    metalness: 0,
    side: leafy ? THREE.DoubleSide : THREE.FrontSide,
    alphaTest,
    vertexColors: shaded,
    color: new THREE.Color(leafObj?.tint ?? opts.tint ?? 0xffffff).multiplyScalar(
      leafObj?.gain ?? opts.gain ?? 1,
    ),
  });
  if (material.map) material.map.anisotropy = 8;

  const initCenter = new THREE.Vector3();
  if (opts.shadowCenter instanceof THREE.Vector3) initCenter.copy(opts.shadowCenter);
  else if (opts.shadowCenter) initCenter.set(...opts.shadowCenter);

  const shared = opts.sharedUniforms ?? {
    uTime: { value: 0 },
    uWind: { value: opts.wind ?? 1 },
    uShadowCentre: { value: initCenter },
    uShadowReach: { value: opts.shadowReach ?? 30 },
  };
  const uniforms = {
    uTime: shared.uTime,
    uWind: shared.uWind,
    uShadowCentre: shared.uShadowCentre,
    uShadowReach: shared.uShadowReach,
    uPlantHeight: { value: Math.max(0.1, opts.height ?? 6) },
    uFlutter: { value: leafy ? (opts.flutter ?? 0.008) : 0 },
    uThrough: {
      value: new THREE.Color(leafObj?.through ?? (leafy ? "#b3bf66" : 0x000000)).multiplyScalar(
        leafObj?.throughGain ?? (leafy ? 2.2 : 0),
      ),
    },
    uVaried: { value: leafObj?.varied ?? 0.5 },
    uNight: shared.uNight ?? { value: Math.min(1, Math.max(0, opts.night ?? 0)) },
    uDusk: shared.uDusk ?? { value: Math.min(1, Math.max(0, opts.dusk ?? 0)) },
    uMute: { value: Math.min(1, Math.max(0, opts.mute ?? (leafy ? 0.13 : 0))) },
    uEvening: { value: Math.min(1, Math.max(0, leafObj?.evening ?? opts.evening ?? 0)) },
    uGrain: { value: opts.grain ?? 1 },
    uTideTop: { value: opts.tide?.top ?? 0 },
    uTideDark: { value: opts.tide?.dark ?? 1 },
    uUnder: { value: new THREE.Vector2(opts.under?.canopy ?? 0, opts.under?.floor ?? 1) },
    uShadedFog: { value: opts.shadedFog ?? 1 },
  };

  const preservedMips = Boolean(material.map?.userData?.preservedMips);
  const sharpAlpha = makeSharpAlphaGlsl(exactAlpha, preservedMips);
  const aoLo = exactAlpha ? "0.12" : "0.18";
  const aoHi = exactAlpha ? "0.75" : "0.82";
  const skyMin = exactAlpha ? "0.16" : "0.2";
  const hasGrain = opts.grain !== undefined && opts.grain !== 1;
  const hasShadedFog = typeof opts.shadedFog === "number" && Number.isFinite(opts.shadedFog);
  const hasTide = opts.tide !== undefined;
  const leafTransmissionUniform = { value: Math.max(0, leafObj?.transmission ?? (leafy ? 1 : 0)) };
  const leafUndersideMixUniform = {
    value: THREE.MathUtils.clamp(leafObj?.undersideMix ?? (leafy ? 0.22 : 0), 0, 1),
  };
  const leafUndersideColorUniform = { value: new THREE.Color(leafObj?.underside ?? "#ffffff") };
  const preservedMipsUniform = {
    get value() {
      return material.map?.userData?.preservedMips ? 1 : 0;
    },
  };

  patchShader(
    material,
    `film-stage-foliage-${leafy}-${shaded}-${exactAlpha}-${preservedMips}-${hasGrain}-${hasShadedFog}-${hasTide}`,
    (shader) => {
      Object.assign(shader.uniforms, uniforms, {
        uPreservedMips: preservedMipsUniform,
        uLeafTransmission: leafTransmissionUniform,
        uLeafUndersideMix: leafUndersideMixUniform,
        uLeafUndersideColor: leafUndersideColorUniform,
      });
      shader.vertexShader = bendFoliageVertices(shader.vertexShader);
      let f = swapChunk(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>\nuniform vec3 uThrough, uLeafUndersideColor;\nuniform float uVaried, uGrain, uShadedFog, uPreservedMips, uLeafTransmission, uLeafUndersideMix;\n${hasTide ? "uniform float uTideTop, uTideDark;\n" : ""}uniform vec2 uUnder;\nuniform float uNight, uDusk, uMute, uEvening;\nvarying float vSeed;\nvarying vec3 vPlant;\nvarying float vRise;\nvarying float vLocalY;\n${FAR_SHADOW_GLSL}`,
      );
      f = swapChunk(
        f,
        "#include <color_fragment>",
        `float plantAo = 1.0;
float under = mix(uUnder.y, 1.0, smoothstep(-0.6, uUnder.x + 1.2, vLocalY));
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  plantAo = vColor.r;
#endif
#ifdef USE_INSTANCING
  diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.72, 0.86, 0.78), vec3(1.22, 1.1, 0.78), vSeed), uVaried);
#endif
diffuseColor.rgb = mix(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15)) * vec3(1.05, 1.0, 0.9), diffuseColor.rgb, max(0.0, 1.0 - uMute - ${leafy ? "0.45 * uNight" : "0.0"}));
diffuseColor.rgb *= mix(vec3(1.0), vec3(1.45, 1.0, 0.68), uDusk * uEvening);${
          hasTide
            ? `\nfloat tide = (1.0 - smoothstep(-0.2, 0.2, vRise - uTideTop - 0.18 * sin(vPlant.x * 2.3 + vPlant.z * 1.7 + vSeed * 6.0))) * step(1e-3, uTideTop);\ndiffuseColor.rgb *= mix(vec3(1.0), uTideDark * vec3(0.92, 0.86, 0.7), tide);`
            : ""
        }`,
      );
      if (hasGrain) {
        f = swapChunk(
          f,
          "#include <map_fragment>",
          `${THREE.ShaderChunk.map_fragment.replace(
            "diffuseColor *= sampledDiffuseColor;",
            "sampledDiffuseColor.rgb = mix(texture2D(map, vMapUv, 5.0).rgb, sampledDiffuseColor.rgb, uGrain);\ndiffuseColor *= sampledDiffuseColor;",
          )}\n/*fs-after:map_fragment*/`,
        );
      }
      f = swapChunk(f, "#include <alphatest_fragment>", sharpAlpha);
      if (hasShadedFog) {
        f = swapChunk(
          f,
          "#include <fog_fragment>",
          THREE.ShaderChunk.fog_fragment.replace(
            "mix( gl_FragColor.rgb, fogColor, fogFactor )",
            "mix( gl_FragColor.rgb, fogColor * mix(uShadedFog, 1.0, under), fogFactor )",
          ),
        );
      }
      if (leafy) {
        f = patchLeafLightingFragment(
          f,
          "uLeafTransmission * uThrough * (1.0 - 0.75 * uNight) * RECIPROCAL_PI",
        );
      }
      f = swapChunk(
        f,
        "#include <aomap_fragment>",
        `{
  float lit = mix(1.0, smoothstep(${aoLo}, ${aoHi}, plantAo) * under, outsideShadowMap(vPlant));
  reflectedLight.directDiffuse *= lit;
  reflectedLight.directSpecular *= lit * ${leafy ? "0.3" : "1.0"};
  float sky = mix(${skyMin}, 1.0, plantAo) * under;
  reflectedLight.indirectDiffuse *= sky;
  reflectedLight.indirectSpecular *= sky * sky * ${leafy ? "0.35" : "1.0"};
}`,
      );
      shader.fragmentShader = f;
    },
  );

  const depth = new THREE.MeshDepthMaterial({
    map: leafy ? material.map : null,
    alphaMap: leafy ? material.alphaMap : null,
    alphaTest,
    side: THREE.DoubleSide,
  });
  patchShader(depth, `film-stage-foliage-depth-${leafy}-${exactAlpha}-${preservedMips}`, (shader) => {
    Object.assign(shader.uniforms, uniforms, { uPreservedMips: preservedMipsUniform });
    shader.vertexShader = bendFoliageVertices(shader.vertexShader);
    if (leafy && !exactAlpha) {
      shader.fragmentShader = swapChunk(
        shader.fragmentShader,
        "#include <common>",
        "#include <common>\nuniform float uPreservedMips;",
      );
      shader.fragmentShader = swapChunk(
        shader.fragmentShader,
        "#include <alphatest_fragment>",
        sharpAlpha,
      );
    }
  });

  return {
    material,
    depth,
    uniforms,
    update(t, wind) {
      uniforms.uTime.value = Number.isFinite(t) ? t : 0;
      if (wind !== undefined && Number.isFinite(wind)) uniforms.uWind.value = Math.max(0, wind);
    },
    setMood(nightOrMood, dusk, mute, evening) {
      if (typeof nightOrMood === "object" && nightOrMood !== null) {
        if (Number.isFinite(nightOrMood.night)) {
          uniforms.uNight.value = Math.min(1, Math.max(0, nightOrMood.night!));
        }
        if (Number.isFinite(nightOrMood.dusk)) {
          uniforms.uDusk.value = Math.min(1, Math.max(0, nightOrMood.dusk!));
        }
        if (Number.isFinite(nightOrMood.mute)) {
          uniforms.uMute.value = Math.min(1, Math.max(0, nightOrMood.mute!));
        }
        if (Number.isFinite(nightOrMood.evening)) {
          uniforms.uEvening.value = Math.min(1, Math.max(0, nightOrMood.evening!));
        }
        return;
      }
      if (typeof nightOrMood === "number" && Number.isFinite(nightOrMood)) {
        uniforms.uNight.value = Math.min(1, Math.max(0, nightOrMood));
      }
      if (dusk !== undefined && Number.isFinite(dusk)) {
        uniforms.uDusk.value = Math.min(1, Math.max(0, dusk));
      }
      if (mute !== undefined && Number.isFinite(mute)) {
        uniforms.uMute.value = Math.min(1, Math.max(0, mute));
      }
      if (evening !== undefined && Number.isFinite(evening)) {
        uniforms.uEvening.value = Math.min(1, Math.max(0, evening));
      }
    },
    setShadowBounds(center, reach) {
      if (center instanceof THREE.Vector3) uniforms.uShadowCentre.value.copy(center);
      else uniforms.uShadowCentre.value.set(center[0], center[1], center[2]);
      if (Number.isFinite(reach) && reach > 0) uniforms.uShadowReach.value = reach;
    },
    dispose() {
      material.dispose();
      depth.dispose();
    },
  };
}

export async function cutOutAlpha(
  material: THREE.MeshStandardMaterial,
  maskUrlOrTexture: string | THREE.Texture,
  alphaTest = 0.42,
): Promise<THREE.MeshStandardMaterial> {
  const image =
    typeof maskUrlOrTexture === "string"
      ? await new THREE.TextureLoader().loadAsync(maskUrlOrTexture)
      : maskUrlOrTexture;
  const alphaMap = material.map ? material.map.clone() : image.clone();
  const nextUserData = { ...alphaMap.userData };
  delete nextUserData.shared;
  delete nextUserData.cached;
  alphaMap.userData = nextUserData;
  alphaMap.source = image.source;
  alphaMap.colorSpace = THREE.NoColorSpace;
  alphaMap.needsUpdate = true;
  material.alphaMap = alphaMap;
  material.alphaTest = Math.min(1, Math.max(0, Number.isFinite(alphaTest) ? alphaTest : 0.42));
  material.transparent = false;
  material.depthWrite = true;
  material.needsUpdate = true;
  return material;
}

function lcgRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function writeShadowBounds(
  centerTarget: THREE.Vector3,
  reachUniform: { value: number },
  centerOrCx: number | readonly [number, number, number] | THREE.Vector3,
  reachOrCz?: number,
  reachArg?: number,
): void {
  if (typeof centerOrCx === "number") {
    if (reachOrCz !== undefined && Number.isFinite(reachOrCz)) {
      centerTarget.set(centerOrCx, 0, reachOrCz);
    }
    if (reachArg !== undefined && Number.isFinite(reachArg) && reachArg > 0) {
      reachUniform.value = reachArg;
    }
    return;
  }
  if (centerOrCx instanceof THREE.Vector3) {
    centerTarget.copy(centerOrCx);
  } else {
    centerTarget.set(centerOrCx[0], centerOrCx[1], centerOrCx[2]);
  }
  if (reachOrCz !== undefined && Number.isFinite(reachOrCz) && reachOrCz > 0) {
    reachUniform.value = reachOrCz;
  }
}

const fract = (v: number) => v - Math.floor(v);
const hash2d = (x: number, y: number) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);

export function signedNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2d(ix, iy) * (1 - u) + hash2d(ix + 1, iy) * u;
  const b = hash2d(ix, iy + 1) * (1 - u) + hash2d(ix + 1, iy + 1) * u;
  return (a * (1 - v) + b * v) * 2 - 1;
}

const FBM_TILE = new Float64Array(16 * 16 * 8).fill(Number.NaN);

function noise2ForFbm(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const at = ((ix & 15) | ((iy & 15) << 4)) << 3;
  let c00: number;
  let c10: number;
  let c01: number;
  let c11: number;
  if (FBM_TILE[at] === ix && FBM_TILE[at + 1] === iy) {
    c00 = FBM_TILE[at + 2]!;
    c10 = FBM_TILE[at + 3]!;
    c01 = FBM_TILE[at + 4]!;
    c11 = FBM_TILE[at + 5]!;
  } else {
    FBM_TILE[at] = ix;
    FBM_TILE[at + 1] = iy;
    FBM_TILE[at + 2] = c00 = hash2d(ix, iy);
    FBM_TILE[at + 3] = c10 = hash2d(ix + 1, iy);
    FBM_TILE[at + 4] = c01 = hash2d(ix, iy + 1);
    FBM_TILE[at + 5] = c11 = hash2d(ix + 1, iy + 1);
  }
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = c00 * (1 - u) + c10 * u;
  const b = c01 * (1 - u) + c11 * u;
  return (a * (1 - v) + b * v) * 2 - 1;
}

export function signedFbm(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let px = x;
  let py = y;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2ForFbm(px, py);
    const nx = px * 1.62 + py * 1.18 + 17.3;
    const ny = -px * 1.18 + py * 1.62 - 9.1;
    px = nx;
    py = ny;
    amp *= 0.5;
  }
  return sum;
}

export { smoothMin };
export { signedFbm as fbm, signedNoise2 as noise2 };

export interface JitteredSpot {
  x: number;
  z: number;
  r: number;
}

export function jittered(
  area: { x: readonly [number, number]; z: readonly [number, number] },
  step: (x: number, z: number) => number,
  accept: (x: number, z: number) => boolean,
  seed: number,
  perSquare = 4 / 9,
): JitteredSpot[] {
  const next = lcgRandom(seed);
  const out: JitteredSpot[] = [];
  const x0 = area.x[0];
  const x1 = area.x[1];
  const z0 = area.z[0];
  const z1 = area.z[1];
  const dxSpan = x1 - x0;
  const dzSpan = z1 - z0;
  const midX = x0 + dxSpan * 0.5;
  const midZ = z0 + dzSpan * 0.5;
  const probe = step(midX, midZ);
  const maxCoord = Math.max(Math.abs(x0), Math.abs(x1), Math.abs(z0), Math.abs(z1), 1);
  const safeMinCell = maxCoord / 262144;
  const cell = Math.max(safeMinCell, Number.isFinite(probe) && probe > 0 ? Math.max(0.1, Math.min(32, probe)) : 4);
  const invCell = 1 / cell;
  const GRID_BIAS = 524288;
  const GRID_STRIDE = 1048576;
  const grid = new Map<number, JitteredSpot[]>();
  const tries = dxSpan * dzSpan * perSquare;
  for (let i = 0; i < tries; i++) {
    const x = x0 + dxSpan * next();
    const z = z0 + dzSpan * next();
    if (!accept(x, z)) continue;
    const r = step(x, z);
    const r2 = r * r;
    const reach = Math.ceil(r * invCell + 1e-9);
    const cx = Math.floor(x * invCell);
    const cz = Math.floor(z * invCell);
    let free = true;
    for (let a = -reach; free && a <= reach; a++) {
      const rowKey = (cx + a + GRID_BIAS) * GRID_STRIDE + GRID_BIAS;
      for (let b = -reach; free && b <= reach; b++) {
        const list = grid.get(rowKey + cz + b);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const o = list[k]!;
          const ox = o.x - x;
          const oz = o.z - z;
          if (ox * ox + oz * oz < r2) {
            free = false;
            break;
          }
        }
      }
    }
    if (!free) continue;
    const spot: JitteredSpot = { x, z, r };
    out.push(spot);
    const key = (cx + GRID_BIAS) * GRID_STRIDE + (cz + GRID_BIAS);
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(spot);
  }
  return out;
}

export interface Spot {
  x: number;
  y: number;
  z: number;
  turn: number;
  size: number;
  lod: number;
  kind?: number;
  lean?: number;
  stretch?: readonly [wide: number, tall: number];
}

export const limbToward = (dx: number, dz: number, turn: number): number =>
  Math.atan2(-dz, dx) + (turn - Math.PI) * 0.25;

export function rootedHeight(
  heightAt: (x: number, z: number) => number,
  opts: { reach?: number; sink?: number; samples?: number } = {},
): (x: number, z: number, size: number) => number {
  const reach = opts.reach ?? 1.5;
  const sink = opts.sink ?? 1.4;
  const samples = Math.max(4, Math.round(opts.samples ?? 8));
  return (x: number, z: number, size: number): number => {
    let minH = Infinity;
    for (let i = 0; i < samples; i++) {
      const a = (i / samples) * Math.PI * 2;
      const h = heightAt(x + Math.cos(a) * reach * size, z + Math.sin(a) * reach * size);
      if (h < minH) minH = h;
    }
    return -sink * size + minH;
  };
}

export interface Part {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  depth?: THREE.Material;
}

export type Species = Part[][];

export interface PlantSpeciesOptions {
  cast?: (lod: number) => boolean;
  chunkSize?: number;
}

export function plantSpecies(
  species: Species,
  spots: readonly Spot[],
  name: string,
  opts: PlantSpeciesOptions = {},
): THREE.Group {
  const chunkSize = Math.max(1, opts.chunkSize ?? 45);
  const group = new THREE.Group();
  group.name = name;
  if (species.length === 0 || spots.length === 0) return group;

  const buckets = new Map<string, Spot[]>();
  for (const s of spots) {
    const lod = Math.max(0, Math.round(s.lod));
    const key = `${lod}|${Math.floor(s.x / chunkSize)}|${Math.floor(s.z / chunkSize)}`;
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(s);
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();

  for (const [key, list] of buckets) {
    const lod = Number(key.split("|")[0]);
    const parts = species[Math.min(lod, species.length - 1)]!;
    for (const part of parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
      for (let i = 0; i < list.length; i++) {
        const s = list[i]!;
        const lean = s.lean ?? 0;
        q.setFromEuler(e.set(lean * Math.cos(s.turn * 3), s.turn, lean * Math.sin(s.turn * 3)));
        scale.set(s.stretch?.[0] ?? 1, s.stretch?.[1] ?? 1, s.stretch?.[0] ?? 1).multiplyScalar(s.size);
        mesh.setMatrixAt(i, m.compose(pos.set(s.x, s.y, s.z), q, scale));
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      if (mesh.boundingSphere) mesh.boundingSphere.radius += 1;
      if (part.depth) mesh.customDepthMaterial = part.depth;
      mesh.castShadow = opts.cast?.(lod) ?? lod < 3;
      mesh.receiveShadow = lod < 3;
      mesh.name = `${name} L${lod}`;
      group.add(mesh);
    }
  }
  return group;
}

export const plant = plantSpecies;

export interface LoadMangrovesOptions {
  url?: string;
  shadedFog?: number;
  sharedUniforms?: FoliageMaterialOptions["sharedUniforms"];
}

export interface MangrovesHandle {
  red: Species;
  tall: Species;
  handles: FoliageMaterialHandle[];
  update: (t: number, wind?: number) => void;
  setShadowBounds: (center: readonly [number, number, number] | THREE.Vector3, reach: number) => void;
  dispose: () => void;
}

const warmTideTint = (hex: string): THREE.Color =>
  new THREE.Color(hex).multiply(new THREE.Color(0.92, 0.86, 0.7));

const MANGROVE_LEAF: FoliageLeafLook = {
  tint: warmTideTint("#a9ad7c"),
  gain: 0.95,
  through: "#b1b976",
  throughGain: 2.6,
  roughness: 0.7,
  varied: 0.75,
};

function isSharedResource(
  resource: { userData?: Record<string, unknown> } | null | undefined,
): boolean {
  const ud = resource?.userData;
  return Boolean(ud?.shared || ud?.cached || ud?.isPersistent);
}

function disposeUnsharedModelTree(
  root: THREE.Object3D,
  opts?: {
    skipMaterials?: ReadonlySet<THREE.Material>;
  },
): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();
  const visitTexture = (tex: THREE.Texture) => {
    if (!isSharedResource(tex)) textures.add(tex);
  };
  root.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.skeleton) skeletons.add(o.skeleton);
    const withGeo = o as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (withGeo.geometry && !isSharedResource(withGeo.geometry)) geometries.add(withGeo.geometry);
    const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
    if (!withMat.material) return;
    for (const mat of Array.isArray(withMat.material) ? withMat.material : [withMat.material]) {
      if (!mat) continue;
      if (!isSharedResource(mat) && !opts?.skipMaterials?.has(mat)) materials.add(mat);
      for (const val of Object.values(mat)) {
        if (val instanceof THREE.Texture) visitTexture(val);
      }
      if (mat instanceof THREE.ShaderMaterial) {
        for (const uniform of Object.values(mat.uniforms)) {
          if (uniform?.value instanceof THREE.Texture) visitTexture(uniform.value);
        }
      }
    }
  });
  for (const skel of skeletons) skel.dispose();
  for (const geo of geometries) geo.dispose();
  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
}

export async function loadMangroves(
  assetsBase?: string,
  opts: LoadMangrovesOptions = {},
): Promise<MangrovesHandle> {
  const cleanBase = assetsBase?.replace(/\/+$/, "");
  const url =
    opts.url ?? (cleanBase ? `${cleanBase}/models/mangrove-lods.glb` : "models/mangrove-lods.glb");
  const root = await loadModel(url, { name: "Mangroves", sanitize: false });
  root.updateMatrixWorld(true);
  const made = new Map<string, FoliageMaterialHandle>();
  const sourceMaterials = new Set<THREE.Material>();
  const species: Record<"red" | "tall", Species> = { red: [], tall: [] };
  const shadedFog = opts.shadedFog ?? 0.35;

  try {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) sourceMaterials.add(m);
    });
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const owner =
        /^(red|tall)_L(\d)_(bark|leaf|pod)/.exec(o.name) ??
        /^(red|tall)_L(\d)_(bark|leaf|pod)/.exec(o.parent?.name ?? "");
      if (!owner) throw new Error(`unexpected mangrove part ${o.name}`);
      const [, id, level, kind] = owner as unknown as [string, "red" | "tall", string, string];
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      const source = mats[0] as THREE.MeshStandardMaterial | undefined;
      const key = `${id}${kind}${source?.name ?? ""}`;
      let handle = made.get(key);
      if (!handle) {
        handle = createFoliageMaterial({
          source,
          shaded: true,
          height: id === "red" ? 9 : 13.7,
          leaf:
            kind === "leaf"
              ? id === "red"
                ? MANGROVE_LEAF
                : { ...MANGROVE_LEAF, tint: warmTideTint("#b9c98a"), gain: 0.9 }
              : undefined,
          tint:
            kind === "bark"
              ? id === "red"
                ? "#b39a7c"
                : "#b8a58c"
              : warmTideTint("#8f8a4a"),
          gain: kind === "bark" ? 0.62 : 0.8,
          grain: kind === "bark" && id === "red" ? 0.5 : 1,
          tide: kind === "bark" ? { top: 1.6, dark: 0.5 } : undefined,
          under: kind === "bark" ? { canopy: id === "red" ? 2.5 : 1.5, floor: 0.25 } : undefined,
          shadedFog,
          sharedUniforms: opts.sharedUniforms,
        });
        made.set(key, handle);
      }
      const levelIdx = Number(level);
      (species[id][levelIdx] ??= []).push({
        geometry: o.geometry,
        material: handle.material,
        depth: handle.depth,
      });
    });
  } catch (err) {
    for (const h of made.values()) h.dispose();
    disposeUnsharedModelTree(root);
    throw err;
  }

  const disposedSourceMaterials = new Set<THREE.Material>();
  for (const m of sourceMaterials) {
    if (!isSharedResource(m)) {
      m.dispose();
      disposedSourceMaterials.add(m);
    }
  }

  const handles = [...made.values()];
  let disposed = false;
  return {
    red: species.red,
    tall: species.tall,
    handles,
    update(t, wind) {
      for (const h of handles) h.update(t, wind);
    },
    setShadowBounds(center, reach) {
      for (const h of handles) h.setShadowBounds(center, reach);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const h of handles) h.dispose();
      disposeUnsharedModelTree(root, { skipMaterials: disposedSourceMaterials });
    },
  };
}

export type SingleLeafUvRect = readonly [
  left: number,
  right: number,
  top: number,
  bottom: number,
  stalkLeft: boolean,
];

const DEFAULT_SINGLE_LEAF_RECTS: readonly SingleLeafUvRect[] = [
  [0.635, 0.822, 0.342, 0.474, true],
  [0.175, 0.415, 0.27, 0.385, false],
  [0.262, 0.465, 0.578, 0.7, false],
];

export interface SingleLeavesOptions {
  seed?: number;
  targetCount?: number;
  leafRects?: readonly SingleLeafUvRect[];
  sizeRange?: readonly [number, number];
}

export function createSingleLeaves(
  source: THREE.BufferGeometry,
  opts: SingleLeavesOptions = {},
): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source;
  const at = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const nor = g.getAttribute("normal");
  if (!at || !uv || !nor) {
    throw new Error("createSingleLeaves: source geometry requires position, normal, and uv attributes");
  }
  const rand = mulberry32(opts.seed ?? 300);
  const leafRects = opts.leafRects?.length ? opts.leafRects : DEFAULT_SINGLE_LEAF_RECTS;
  const minSize = opts.sizeRange?.[0] ?? 0.19;
  const maxSize = opts.sizeRange?.[1] ?? 0.32;
  const targetCount = Math.max(100, Math.round(opts.targetCount ?? 30000));

  const cards = new Map<string, { c: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3; n: THREE.Vector3 }>();
  const triPts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i + 2 < at.count; i += 3) {
    triPts[0]!.fromBufferAttribute(at, i);
    triPts[1]!.fromBufferAttribute(at, i + 1);
    triPts[2]!.fromBufferAttribute(at, i + 2);
    const u0 = uv.getX(i);
    const v0 = uv.getY(i);
    const du1 = uv.getX(i + 1) - u0;
    const dv1 = uv.getY(i + 1) - v0;
    const du2 = uv.getX(i + 2) - u0;
    const dv2 = uv.getY(i + 2) - v0;
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-6) continue;
    const e1 = triPts[1]!.clone().sub(triPts[0]!);
    const e2 = triPts[2]!.clone().sub(triPts[0]!);
    const u = e1.clone().multiplyScalar(dv2 / det).addScaledVector(e2, -dv1 / det);
    const v = e2.clone().multiplyScalar(du1 / det).addScaledVector(e1, -du2 / det);
    const c = triPts[0]!.clone().addScaledVector(u, 0.5 - u0).addScaledVector(v, 0.5 - v0);
    const key = `${Math.round(c.x * 50)}|${Math.round(c.y * 50)}|${Math.round(c.z * 50)}`;
    const n = new THREE.Vector3().fromBufferAttribute(nor, i);
    const old = cards.get(key);
    if (old) old.n.add(n);
    else cards.set(key, { c, u, v, n });
  }

  const totalArea = Math.max(
    1e-6,
    [...cards.values()].reduce((s, { u, v }) => s + u.length() * v.length(), 0),
  );
  const each = targetCount / totalArea;
  const pos: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const p = new THREE.Vector3();
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();
  const out = new THREE.Vector3();

  for (const { c, u, v, n } of cards.values()) {
    if (n.lengthSq() > 1e-8) n.normalize();
    else n.set(0, 1, 0);
    for (let k = u.length() * v.length() * each; k > rand(); k--) {
      const size = minSize + (maxSize - minSize) * rand();
      p.copy(c)
        .addScaledVector(u, (rand() - 0.5) * 0.8)
        .addScaledVector(v, (rand() - 0.5) * 0.9);
      along
        .set(rand() - 0.5, rand() - 0.5, rand() - 0.5)
        .normalize()
        .addScaledVector(n, 0.5);
      along.y -= 0.35;
      along.normalize();
      out.set(rand() - 0.5, rand() * 0.9, rand() - 0.5).add(n).normalize();
      across.crossVectors(out, along).normalize();
      const [left, right, top, bottom, stalkLeft] =
        leafRects[Math.floor(rand() * leafRects.length)]!;
      const wide = (size * (bottom - top)) / Math.max(1e-4, right - left);
      const from = pos.length / 3;
      for (const [a, b] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ] as const) {
        const q = p
          .clone()
          .addScaledVector(along, a * size)
          .addScaledVector(across, (b - 0.5) * wide);
        q.y -= 0.25 * size * a * a;
        pos.push(q.x, q.y, q.z);
        normals.push(out.x * 0.45 + n.x * 0.55, out.y * 0.45 + n.y * 0.55, out.z * 0.45 + n.z * 0.55);
        const x = stalkLeft ? a : 1 - a;
        uvs.push(left + (right - left) * x, top + (bottom - top) * b);
      }
      index.push(from, from + 1, from + 2, from, from + 2, from + 3);
    }
  }

  const made = new THREE.BufferGeometry();
  made.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  made.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  made.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  made.setIndex(index);
  made.computeBoundingSphere();
  return made;
}

const RIVER_RINGS = 32;
const RIVER_SLOTS = 40;
const RIVER_TILE_PX = 512;

interface RiverCascade {
  tile: number;
  from: number;
  to: number;
  turn: number;
}

const RIVER_CASCADES: readonly RiverCascade[] = [
  { tile: 2.7, from: 2, to: 26, turn: 0.4 },
  { tile: 13.1, from: 2, to: 22, turn: -0.7 },
  { tile: 61, from: 2, to: 18, turn: 0.15 },
];

const RIVER_FULLSCREEN_VERT = `varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function buildWaveCascade(c: RiverCascade, index: number) {
  const rand = mulberry32(11 + index * 97);
  const waves: THREE.Vector4[] = [];
  const speeds: number[] = [];
  let energy = 0;
  while (waves.length < RIVER_SLOTS) {
    const n = c.from * (c.to / c.from) ** ((waves.length + rand()) / RIVER_SLOTS);
    const a = (rand() + rand() + rand() - 1.5) * 2.1;
    const nx = Math.round(Math.cos(a) * n);
    const nz = Math.round(Math.sin(a) * n);
    const len = Math.hypot(nx, nz);
    if (len < 1) continue;
    const k = (2 * Math.PI * len) / c.tile;
    const slope = 1 / Math.sqrt(1 + (len / c.to) ** 2);
    energy += slope * slope * 0.5;
    waves.push(new THREE.Vector4(nx, nz, slope, rand() * Math.PI * 2));
    speeds.push(Math.sqrt(9.81 * k + 7.3e-5 * k ** 3));
  }
  const norm = Math.sqrt(Math.max(energy, 1e-8));
  for (const w of waves) w.z /= norm;
  return { waves, speeds };
}

export interface RiverWaterMedium {
  absorb: readonly [number, number, number];
  scatter: THREE.ColorRepresentation;
}

export interface RiverBedData {
  texture: THREE.DataTexture;
  min: THREE.Vector2;
  size: THREE.Vector2;
}

export interface RiverWaterWake {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  strength: number;
}

export interface RiverWaterRing {
  x: number;
  z: number;
  age: number;
  strength: number;
}

export interface RiverWaterOptions {
  name?: string;
  geometry: THREE.BufferGeometry;
  bed: RiverBedData;
  river?: RiverWaterMedium;
  sea?: RiverWaterMedium;
  chop?: readonly [number, number, number];
  surf?: number;
  reflectionScale?: number;
  reef?: number;
  murk?: number;
  flowRate?: number;
  y?: number;
  bedColor?: readonly [number, number, number];
  maxRings?: number;
  glitterStrength?: number;
  glitterSigma?: number;
  ringStyle?: "ripple" | "splash";
  glintStyle?: "point" | "classic";
}

export interface TropicalWaterPreset {
  river: RiverWaterMedium;
  sea: RiverWaterMedium;
  chop: readonly [number, number, number];
  surf: number;
  reef?: number;
  bedColor: readonly [number, number, number];
  ringStyle: "ripple" | "splash";
  glintStyle: "point" | "classic";
}

export const TROPICAL_WATER_PRESETS = {
  beach: {
    river: { absorb: [0.9, 0.9, 1.6], scatter: "#5c5f33" },
    sea: { absorb: [0.62, 0.085, 0.1], scatter: "#2f9c94" },
    chop: [0.075, 0.075, 0.05],
    surf: 1,
    reef: 0.05,
    bedColor: [0.2, 0.165, 0.1],
    ringStyle: "splash",
    glintStyle: "classic",
  },
  mangroveRiver: {
    river: { absorb: [1.15, 0.95, 1.75], scatter: "#4c5234" },
    sea: { absorb: [0.5, 0.11, 0.1], scatter: "#2a6f66" },
    chop: [0.075, 0.06, 0.035],
    surf: 0.1,
    bedColor: [0.06, 0.053, 0.036],
    ringStyle: "splash",
    glintStyle: "classic",
  },
} as const satisfies Record<string, TropicalWaterPreset>;

export interface RiverWaterHandle {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  wakes: RiverWaterWake[];
  rings: RiverWaterRing[];
  uniforms: Record<string, THREE.IUniform>;
  setSkyLight: (color: THREE.ColorRepresentation) => void;
  update: (t: number) => void;
  prepare: (renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) => void;
  dispose: () => void;
}

export function createBedTexture(
  area: { x: readonly [number, number]; z: readonly [number, number] },
  px: readonly [number, number],
  at: (x: number, z: number) => { bed: number; flowX: number; flowZ: number; river: number },
): RiverBedData {
  const w = Math.max(2, Math.round(px[0]));
  const h = Math.max(2, Math.round(px[1]));
  const data = new Float32Array(w * h * 4);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const s = at(
        THREE.MathUtils.lerp(area.x[0], area.x[1], (i + 0.5) / w),
        THREE.MathUtils.lerp(area.z[0], area.z[1], (j + 0.5) / h),
      );
      data.set([s.bed, s.flowX, s.flowZ, s.river], (j * w + i) * 4);
    }
  }
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]!);
  const texture = new THREE.DataTexture(half, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return {
    texture,
    min: new THREE.Vector2(area.x[0], area.z[0]),
    size: new THREE.Vector2(area.x[1] - area.x[0], area.z[1] - area.z[0]),
  };
}

const RIVER_WATER_VERT = `#include <common>
#include <shadowmap_pars_vertex>
uniform float uTime;
uniform float uSurf;
uniform sampler2D tBed;
uniform vec2 uBedMin, uBedSize;
varying vec3 vPos;
varying vec4 vClip;
float shoreWobble(vec2 p) {
  return 0.9 * sin(p.x * 0.53 + 0.8 * sin(p.x * 0.31)) + 0.55 * sin(p.x * 1.37 + 2.0) + 0.3 * sin(p.x * 2.9 + p.y * 0.7);
}
float swell(vec2 p, float t, float bed) {
  float calm = 0.006 * sin(p.x * 0.9 + t * 1.4) + 0.006 * sin(p.y * 1.1 - t * 1.2 + p.x * 0.4);
  float near = exp(-max(-bed - 0.1, 0.0) * 1.6);
  float phase = bed * 5.5 + t * 1.05 + 0.5 * sin(p.x * 0.17 + 1.0) + 0.35 * sin(p.y * 0.21) + shoreWobble(p);
  float roll = pow(0.5 + 0.5 * sin(phase), 3.0);
  return calm + uSurf * (roll * 0.085 - 0.02) * near;
}
#define HAS_NORMAL
void main() {
  vec3 p = position;
  vec3 worldBase = (modelMatrix * vec4(p, 1.0)).xyz;
  vec2 b = (worldBase.xz - uBedMin) / max(uBedSize, vec2(1e-4));
  float bed = texture2D(tBed, clamp(b, 0.001, 0.999)).r;
  p.y += swell(worldBase.xz, uTime, bed);
  vec4 worldPosition = modelMatrix * vec4(p, 1.0);
  vPos = worldPosition.xyz;
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  vClip = gl_Position;
  vec3 transformedNormal = normalMatrix * vec3(0.0, 1.0, 0.0);
  #include <shadowmap_vertex>
}`;

const RIVER_WATER_FRAG = `#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${THREE.ShaderChunk.fog_pars_fragment.replace("varying float vFogDepth;", "")}
varying vec3 vPos;
varying vec4 vClip;
uniform float uTime, uSurf, uFlowRate, uMurk, uReef, uGlitterStrength, uGlitterSigma;
uniform sampler2D tWave0, tWave1, tWave2, tReflect, tReflectDepth, tRefract, tRefractDepth, tBed;
uniform vec3 uTile, uTurn, uChop;
uniform vec2 uBedMin, uBedSize;
uniform mat4 uReflectMatrix, uReflectViewProjInverse, uViewProjInverse, uViewProj;
uniform vec3 uRiverAbsorb, uSeaAbsorb, uRiverScatter, uSeaScatter, uSkyLight, uBedColor;
uniform vec4 uWakes[4];
uniform vec4 uWakeDirs[4];
uniform vec4 uRings[RINGS];
uniform int uRingCount;
${NATURE_PCG_GLSL}

mat2 turn2(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

vec4 sampleCascade(sampler2D t, vec2 p, float tile, float a) {
  mat2 r = turn2(a);
  vec4 w = texture2D(t, r * p / tile);
  w.xy = transpose(r) * w.xy;
  return w;
}

void evalWaves(vec2 p, vec2 flow, vec3 chop, out vec2 slope, out float variance) {
  const float PERIOD = 2.6;
  float a = fract(uTime / PERIOD);
  float b = fract(uTime / PERIOD + 0.5);
  float wa = 1.0 - abs(2.0 * a - 1.0);
  float wb = 1.0 - wa;
  float keep = 1.0 / sqrt(wa * wa + wb * wb);
  vec2 pa = p - flow * (a - 0.5) * PERIOD;
  vec2 pb = p - flow * (b - 0.5) * PERIOD + 5.3;
  vec4 s0 = sampleCascade(tWave0, pa, uTile.x, uTurn.x) * wa + sampleCascade(tWave0, pb, uTile.x, uTurn.x) * wb;
  vec4 s1 = sampleCascade(tWave1, pa, uTile.y, uTurn.y) * wa + sampleCascade(tWave1, pb, uTile.y, uTurn.y) * wb;
  vec4 s2 = sampleCascade(tWave2, p, uTile.z, uTurn.z);
  s0.xy *= keep;
  s1.xy *= keep;
  slope = s0.xy * chop.x + s1.xy * chop.y + s2.xy * chop.z;
  variance = max(s0.z - dot(s0.xy, s0.xy), 0.0) * chop.x * chop.x
    + max(s1.z - dot(s1.xy, s1.xy), 0.0) * chop.y * chop.y
    + max(s2.z - dot(s2.xy, s2.xy), 0.0) * chop.z * chop.z;
}

float causticLight(vec2 p, float depth, vec3 chop) {
  float e = 0.035 + depth * 0.02;
  vec2 sx0 = sampleCascade(tWave0, p + vec2(e, 0.0), uTile.x * 1.15, uTurn.x).xy * chop.x + sampleCascade(tWave1, p + vec2(e, 0.0), uTile.y, uTurn.y).xy * chop.y;
  vec2 sx1 = sampleCascade(tWave0, p - vec2(e, 0.0), uTile.x * 1.15, uTurn.x).xy * chop.x + sampleCascade(tWave1, p - vec2(e, 0.0), uTile.y, uTurn.y).xy * chop.y;
  vec2 sz0 = sampleCascade(tWave0, p + vec2(0.0, e), uTile.x * 1.15, uTurn.x).xy * chop.x + sampleCascade(tWave1, p + vec2(0.0, e), uTile.y, uTurn.y).xy * chop.y;
  vec2 sz1 = sampleCascade(tWave0, p - vec2(0.0, e), uTile.x * 1.15, uTurn.x).xy * chop.x + sampleCascade(tWave1, p - vec2(0.0, e), uTile.y, uTurn.y).xy * chop.y;
  float k = min(depth, 1.4) * 0.5 + 0.12;
  float a = 1.0 + k * (sx0.x - sx1.x) / (2.0 * e);
  float d = 1.0 + k * (sz0.y - sz1.y) / (2.0 * e);
  float b = k * (sx0.y - sx1.y) / (2.0 * e);
  float c = k * (sz0.x - sz1.x) / (2.0 * e);
  return min(1.0 / (abs(a * d - b * c) + 0.16), 4.2) / 1.16;
}

float shoreWobble(vec2 p) {
  return 0.9 * sin(p.x * 0.53 + 0.8 * sin(p.x * 0.31)) + 0.55 * sin(p.x * 1.37 + 2.0) + 0.3 * sin(p.x * 2.9 + p.y * 0.7);
}

float foamLace(vec2 p) {
  float best = 1.0;
  float second = 1.0;
  vec2 i = floor(p);
  vec2 f = fract(p);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = vec2(nHash(i + g), nHash(i + g + vec2(31.0, 17.0)));
      float d = length(g + 0.5 + 0.42 * sin(uTime * 0.7 + 6.283 * o) - f);
      if (d < best) { second = best; best = d; }
      else second = min(second, d);
    }
  }
  return 1.0 - smoothstep(0.0, 0.22, second - best);
}

vec3 worldAt(vec2 uv, float depth) {
  vec4 w = uViewProjInverse * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
  return w.xyz / w.w;
}

vec3 reflWorldAt(vec2 uv, float depth) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 w = uReflectViewProjInverse * ndc;
  return w.xyz / max(abs(w.w), 1e-5);
}

void main() {
  float waterCellFw = max(length(fwidth(vPos.xz)), 1e-4);
  vec3 toEye = cameraPosition - vPos;
  float dist = max(length(toEye), 1e-4);
  vec3 V = toEye / dist;
  vec2 bedUv = clamp((vPos.xz - uBedMin) / max(uBedSize, vec2(1e-4)), 0.001, 0.999);
  vec4 bed = texture2D(tBed, bedUv);
  float depthHere = vPos.y - bed.r;
  float river = bed.a;
  vec2 flow = bed.gb;

  float gust = smoothstep(0.25, 0.8, nFbm(vPos.xz * 0.045 + uTime * vec2(0.05, 0.03)));
  float shallow = smoothstep(0.02, 0.5, depthHere);
  vec3 chop = uChop * mix(1.0, 0.62, river) * (0.45 + 0.9 * gust) * mix(0.35, 1.0, shallow);
  chop.x *= 1.0 + 1.3 * smoothstep(0.22, 0.45, V.y) * smoothstep(12.0, 34.0, dist);
  vec2 slope;
  float variance;
  evalWaves(vPos.xz, flow * uFlowRate, chop, slope, variance);

  float wakeFoam = 0.0;
  float swimmer = 1e3;
  for (int i = 0; i < 4; i++) {
    vec4 w = uWakes[i];
    if (w.w <= 0.0) continue;
    vec2 d = uWakeDirs[i].xy;
    vec2 r = vPos.xz - w.xy;
    float back = -dot(r, d);
    swimmer = min(swimmer, length(r + d * clamp(back, -0.8, 3.2)));
    float side = dot(r, vec2(-d.y, d.x));
    float lateral = abs(side);
    float arm = lateral - 0.36 * max(back, 0.0) - 0.22;
    float band = exp(-arm * arm / (0.05 + 0.03 * max(back, 0.0)));
    float fade = smoothstep(-0.3, 0.6, back) * exp(-max(back, 0.0) * 0.1);
    float k = 5.2 / (0.6 + w.z);
    float amp = min(w.w, 1.0) * 0.32 * band * fade * smoothstep(0.2, 0.6, nFbm(vPos.xz * 2.3 - d * uTime * 0.4));
    vec2 outDir = normalize(vec2(-d.y, d.x) * (side >= 0.0 ? 1.0 : -1.0) * 0.94 + d * 0.34);
    slope += outDir * amp * cos(arm * k * 3.8 + 4.0 * nFbm(vPos.xz * 1.1)) * (0.45 + 1.1 * nFbm(vPos.xz * 1.8 - uTime * 0.2));
    variance += amp * amp * 0.2;
    float churn = exp(-lateral * lateral / (0.05 + 0.02 * max(back, 0.0))) * smoothstep(1.4, 3.4, back) * exp(-max(back - 4.0, 0.0) * 0.28) * w.w;
    slope += (vec2(nValue(vPos.xz * 7.0 + uTime * 1.5), nValue(vPos.xz * 7.0 + 9.0 - uTime * 1.3)) - 0.5) * churn * 0.5;
    wakeFoam += churn * 0.36 + band * fade * w.w * 0.24 * (1.0 - smoothstep(0.0, 5.5, back)) * smoothstep(0.3, 0.62, nFbm(vPos.xz * 3.1 - d * uTime * 0.5));
  }
  for (int i = 0; i < RINGS; i++) {
    if (i >= uRingCount) break;
    vec4 q = uRings[i];
    if (q.w <= 0.0) continue;
    vec2 r = vPos.xz - q.xy;
    float l = length(r) + 1e-3;
    float front = l - q.z * 1.15;
    float amp = q.w * 0.42 * exp(-front * front / (0.05 + 0.1 * q.z)) * exp(-q.z * 0.75) / sqrt(0.4 + l);
    slope += (r / l) * amp * cos(front * 11.0);
    #ifdef WATER_RING_SPLASH
      float ringSpan = 0.7 + q.z * 1.5;
      wakeFoam += q.w * 0.95 * (1.0 - smoothstep(0.15, 1.0, l / ringSpan)) * mix(1.0, smoothstep(0.1, 0.75, l / ringSpan), smoothstep(0.08, 0.5, q.z)) * smoothstep(0.25, 0.6, nFbm(vPos.xz * 2.6 + q.xy)) * exp(-q.z * 1.1) * step(0.0, q.z);
    #else
      float crest = front / (0.022 + 0.03 * q.z);
      wakeFoam += q.w * 0.75 * exp(-crest * crest) * exp(-q.z * 1.5) * (0.55 + 0.6 * nFbm(vPos.xz * 9.0 + q.xy)) * smoothstep(0.0, 0.06, q.z);
      wakeFoam += q.w * 0.5 * (1.0 - smoothstep(0.1, 0.9, l / (0.5 + q.z * 0.9))) * smoothstep(0.35, 0.7, nFbm(vPos.xz * 2.6 + q.xy)) * exp(-q.z * 1.6);
    #endif
  }

  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  float sigma2 = variance + 0.00035;
  float NoV = clamp(dot(N, V), 0.02, 1.0);
  float sigma = sqrt(sigma2);
  float fresnel = min(0.03 + 1.12 * pow(max(1.0 - NoV, 0.0), 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5)), 1.0);

  vec3 R = reflect(-V, N);
  R.y = sqrt(R.y * R.y + 0.0009);
  vec3 mirror = vec3(0.0);
  {
    float swimmerReach = mix(0.14, 1.0, smoothstep(0.3, 2.4, swimmer));
    float maxReach = mix(4.0, 80.0, smoothstep(0.3, 2.4, swimmer));
    float hitDist = 6.0 * swimmerReach;
    for (int i = 0; i < 3; i++) {
      vec4 cHit = uReflectMatrix * vec4(vPos + R * hitDist, 1.0);
      if (cHit.w > 1e-4) {
        vec2 uvHit = clamp(cHit.xy / cHit.w, 0.002, 0.998);
        float dRefl = texture2D(tReflectDepth, uvHit).r;
        if (dRefl < 0.99999) {
          vec3 pRefl = reflWorldAt(uvHit, dRefl);
          hitDist = clamp(length(pRefl - vPos), 0.2, maxReach);
        }
      }
    }
    float sharpest = 0.5 / max(1e-3, hitDist / waterCellFw);
    float spread = sqrt(sigma2 + sharpest * sharpest);
    float wSum = 0.0;
    for (int i = 0; i < 12; i++) {
      float ang = float(i) * 2.3999632;
      float rad = spread * sqrt((float(i) + 0.5) / 12.0) * 1.4;
      vec3 tapN = normalize(vec3(-(slope.x + cos(ang) * rad), 1.0, -(slope.y + sin(ang) * rad)));
      vec3 tapR = reflect(-V, tapN);
      tapR.y = max(tapR.y, 0.004);
      vec4 cTap = uReflectMatrix * vec4(vPos + tapR * hitDist, 1.0);
      if (cTap.w > 1e-4) {
        vec2 uvTap = clamp(cTap.xy / cTap.w, 0.002, 0.998);
        mirror += min(textureLod(tReflect, uvTap, 0.0).rgb, vec3(14.0));
        wSum += 1.0;
      }
    }
    mirror = wSum > 0.0 ? mirror / wSum : uSkyLight;
  }

  vec2 screen = vClip.xy / max(vClip.w, 1e-4) * 0.5 + 0.5;
  float rawDepth = texture2D(tRefractDepth, screen).r;
  vec3 straight = worldAt(screen, rawDepth);
  float below = clamp(length(straight - vPos), 0.0, 6.0);
  vec2 bend = -slope * min(below, 1.6) * 0.55;
  vec4 bentClip = uViewProj * vec4(vPos + vec3(bend.x, -0.02, bend.y) - V * below * 0.3, 1.0);
  vec4 baseClip = uViewProj * vec4(vPos + vec3(0.0, -0.02, 0.0) - V * below * 0.3, 1.0);
  vec2 bent = clamp(screen + (bentClip.xy / max(bentClip.w, 1e-4) - baseClip.xy / max(baseClip.w, 1e-4)) * 0.5, 0.001, 0.999);
  float bentDepth = texture2D(tRefractDepth, bent).r;
  vec3 floorPos = worldAt(bent, bentDepth);
  if (floorPos.y > vPos.y + 0.01 || bentDepth >= 0.99999) { bent = screen; bentDepth = rawDepth; floorPos = straight; }
  bool deep = bentDepth >= 0.99999;
  vec3 floorColor = min(texture2D(tRefract, bent).rgb, vec3(8.0));
  float through = deep ? 60.0 : length(floorPos - vPos);
  float fall = deep ? 20.0 : max(vPos.y - floorPos.y, 0.0);

  float shadow = getShadowMask();
  vec3 sun = vec3(0.0);
  vec3 L = vec3(0.0, 1.0, 0.0);
  #if NUM_DIR_LIGHTS > 0
    sun = directionalLights[0].color;
    L = normalize((vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz);
  #endif
  float sunDown = max(L.y, 0.0);

  float sunk = 0.0;
  float bareFloor = 1.0;
  if (!deep) {
    float floorBed = texture2D(tBed, clamp((floorPos.xz - uBedMin) / max(uBedSize, vec2(1e-4)), 0.001, 0.999)).r;
    sunk = smoothstep(0.03, 0.3, floorPos.y - floorBed);
    bareFloor = 1.0 - smoothstep(0.015, 0.06, floorPos.y - floorBed);
  }

  if (!deep && fall > 0.004) {
    vec2 hit = floorPos.xz + L.xz / max(L.y, 0.25) * fall * 0.75;
    float light = causticLight(hit, fall, chop + vec3(0.03, 0.03, 0.0));
    float share = bareFloor * smoothstep(0.0, 0.18, fall) * exp(-fall * 0.55) * shadow * smoothstep(0.05, 0.35, sunDown) * (1.0 - smoothstep(9.0, 30.0, dist));
    floorColor *= mix(1.0, light, share * 0.6);
  }

  float murk = clamp(river + (nFbm(vPos.xz * 0.11 + vec2(0.0, -uTime * 0.05)) - 0.5) * 0.9 * river * (1.0 - river) * 4.0, 0.0, 1.0);
  vec3 scatter = mix(uSeaScatter, uRiverScatter, murk);
  vec3 clouded = vec3(0.82 + 0.36 * nFbm(vPos.xz * 0.06 - flow * uTime * 0.06 + 4.0));
  if (uReef > 0.0) {
    float bedPatch = nFbm(vPos.xz * uReef + 9.0) + 0.35 * (nFbm(vPos.xz * uReef * 4.3) - 0.5);
    clouded *= 1.0 - (1.0 - murk) * smoothstep(0.5, 0.64, bedPatch) * smoothstep(0.35, 1.2, depthHere) * vec3(0.6, 0.48, 0.34);
  }
  scatter *= clouded;
  vec3 lightIn = sun * sunDown * mix(0.5, 1.0, shadow) * RECIPROCAL_PI + uSkyLight;
  float path = through + fall * 0.6;
  vec3 keepSea = exp(-uSeaAbsorb * path);
  vec3 keepRiver = exp(-uRiverAbsorb * uMurk * path);
  vec3 keep = mix(keepSea, keepRiver, murk);
  vec3 body = floorColor * keep + lightIn * mix(uSeaScatter * (1.0 - keepSea), uRiverScatter * (1.0 - keepRiver), murk) * clouded;
  if (sunk > 0.0) {
    const vec3 luma = vec3(0.3, 0.55, 0.15);
    float openPath = max(depthHere, 0.0) * (1.0 / max(V.y, 0.5) + 0.6);
    vec3 openSea = exp(-uSeaAbsorb * openPath);
    vec3 openRiver = exp(-uRiverAbsorb * uMurk * openPath);
    vec3 open = lightIn * (uBedColor * mix(openSea, openRiver, murk) + mix(uSeaScatter * (1.0 - openSea), uRiverScatter * (1.0 - openRiver), murk) * clouded);
    vec3 dim = pow(keep, vec3(1.7));
    vec3 soft = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float turn = float(i) * 2.4;
      soft += min(texture2D(tRefract, bent + vec2(cos(turn), sin(turn) * 0.56) * 0.0045 * sqrt(float(i) + 0.5)).rgb, vec3(8.0));
    }
    float lit = dot(soft / 8.0, luma) / max(dot(open, luma), 1e-4);
    float shade = mix(0.58, 0.84, lit / (lit + 0.7));
    float tone = shade * dot(open, luma);
    vec3 hide = tone * mix(vec3(0.84, 1.0, 0.74), floorColor / max(dot(floorColor, luma), 1e-4), 0.25);
    vec3 shape = mix(open * mix(1.0, shade, smoothstep(0.02, 0.5, dim.g) * exp(-fall * mix(0.5, 2.0, murk))), hide * dim, 0.14);
    vec3 near = hide * keep + lightIn * mix(uSeaScatter * (1.0 - keepSea), uRiverScatter * (1.0 - keepRiver), murk) * clouded;
    body = mix(body, mix(shape, near, 0.6 * exp(-through * 3.0)), sunk);
  }
  float glow = pow(clamp(dot(-V, normalize(vec3(L.x, 0.1, L.z))), 0.0, 1.0), 3.0) * clamp(0.25 + length(slope) * 2.5, 0.0, 1.0);
  body += scatter * sun * glow * 0.12 * shadow * (1.0 - keep);

  float glitterRough2 = uGlitterStrength > 0.0 ? max(uGlitterSigma * uGlitterSigma, 0.0004) : 0.0;
  float alpha2 = clamp(max(sigma2 * 1.6 + 0.0004, glitterRough2), 0.0004, 0.25);
  vec3 H = normalize(L + V);
  float NoH = max(dot(N, H), 0.0);
  float denom = NoH * NoH * (alpha2 - 1.0) + 1.0;
  float D = alpha2 / (PI * denom * denom);
  float NoL = max(dot(N, L), 0.0);
  float visibility = 0.5 / (NoL * sqrt(NoV * NoV * (1.0 - alpha2) + alpha2) + NoV * sqrt(NoL * NoL * (1.0 - alpha2) + alpha2) + 1e-4);
  float F = 0.02 + 0.98 * pow(max(1.0 - clamp(dot(V, H), 0.0, 1.0), 0.0), 5.0);
  #ifdef WATER_GLINT_CLASSIC
    vec3 glint = sun * min(D * visibility * F * NoL, 60.0) * shadow;
  #else
    float pointHighlight = 0.5 * F + 0.03;
    float discAlpha2 = max(alpha2, 0.000084);
    float discDenom = NoH * NoH * (discAlpha2 - 1.0) + 1.0;
    float discD = discAlpha2 / (PI * discDenom * discDenom);
    float discVis = 0.5 / (NoL * sqrt(NoV * NoV * (1.0 - discAlpha2) + discAlpha2) + NoV * sqrt(NoL * NoL * (1.0 - discAlpha2) + discAlpha2) + 1e-4);
    vec3 glint = sun * min(discD * discVis * pointHighlight * NoL, 26.0) * shadow;
  #endif
  if (uGlitterStrength > 0.0 && sunDown > 0.0 && NoL > 0.0) {
    vec2 need = -H.xz / max(H.y, 0.05);
    float colSig = max(uGlitterSigma, 0.01) + 0.02 * smoothstep(2.0, 30.0, dist);
    vec2 dv = need - slope;
    float colEnv = exp(-dot(dv, dv) / (2.0 * colSig * colSig));
    if (colEnv > 0.002) {
      float cs = 0.014 + waterCellFw * 2.2;
      vec2 ci = floor(vPos.xz / cs);
      vec2 cf = fract(vPos.xz / cs) - 0.5;
      vec2 hs = vec2(nHash(ci + 17.0), nHash(ci + 51.0));
      vec2 micro = colSig * 1.3 * vec2(sin(uTime * (1.1 + 1.7 * hs.x) + hs.y * 6.28318), cos(uTime * (1.3 + hs.x) + hs.x * 6.28318)) * (0.4 + 0.9 * hs.y);
      vec2 dd = need - (slope + micro);
      float hit = exp(-dot(dd, dd) / (2.0 * 0.016 * 0.016)) * exp(-dot(cf, cf) / 0.05);
      float Fm = max(F, 0.045);
      float sunGate = smoothstep(0.0, 0.08, sunDown) * smoothstep(0.0, 0.04, NoL);
      glint += sun * (Fm * colEnv * (hit * mix(55.0, 18.0, smoothstep(6.0, 40.0, dist)) + colEnv * 0.25)) * uGlitterStrength * sunGate * shadow;
    }
  }

  float contact = smoothstep(0.0, 0.1, depthHere);
  float dull = 0.3 * (1.0 - shadow) * (1.0 - smoothstep(0.1, 0.5, depthHere));
  vec3 color = mix(body, mirror, fresnel * mix(0.35, 1.0, contact) * (1.0 - dull)) + glint * contact;

  vec2 fp = vPos.xz + slope * 1.2;
  fp += 0.55 * (vec2(nFbm(fp * 0.9 + uTime * 0.06), nFbm(fp * 0.9 + 13.7 - uTime * 0.05)) - 0.5);
  float lace = max(foamLace(fp * 1.5) * 0.9, foamLace(fp * 4.3 + 3.1) * 0.62);
  float froth = 0.4 * nFbm(fp * 3.4 + vec2(uTime * 0.12, 0.0)) + 0.6 * nFbm(fp * 11.0 - vec2(uTime * 0.2, 0.0));
  float phase = bed.r * 5.5 + uTime * 1.05 + 0.5 * sin(vPos.x * 0.17 + 1.0) + 0.35 * sin(vPos.z * 0.21) + shoreWobble(vPos.xz);
  float crest = pow(0.5 + 0.5 * sin(phase - 0.5), 5.0);
  float trail = pow(0.5 + 0.5 * sin(phase + 0.7), 2.0);
  float patchy = smoothstep(0.3, 0.7, nFbm(vPos.xz * 0.35 + uTime * 0.04));
  float edge = exp(-max(depthHere, 0.0) * 34.0);
  wakeFoam = min(wakeFoam, 0.64);
  float density = uSurf * (max(edge * 0.95, exp(-max(depthHere - 0.012, 0.0) * 22.0) * 0.8) * smoothstep(0.24, 0.5, nFbm(vPos.xz * 1.3 + uTime * 0.05)) * smoothstep(0.18, 0.62, nFbm(fp * 7.0) * 0.6 + nFbm(fp * 19.0) * 0.4) + (crest * 0.75 + trail * 0.3 * patchy) * exp(-max(depthHere - 0.03, 0.0) * 9.0)) + (1.0 - uSurf) * edge * 0.12 + wakeFoam;
  density = clamp(density, 0.0, 0.84);
  float foam = smoothstep(0.92 - density, 1.5 - density, lace * mix(0.3, 0.16, clamp(wakeFoam * 3.0, 0.0, 1.0)) + froth * 1.12) * smoothstep(0.02, 0.2, density) * 0.9;
  float lip = depthHere - 0.016 * nFbm(vPos.xz * 5.5 + uTime * 0.1) - 0.006;
  float bubbles = nFbm(fp * 46.0) * 0.6 + nFbm(fp * 95.0) * 0.4;
  foam *= smoothstep(0.0, 0.014, lip) * mix(1.0, smoothstep(0.25, 0.62, bubbles + foam * 0.35), max(0.8 * (1.0 - smoothstep(9.0, 24.0, dist)), 0.75 * clamp(wakeFoam * 3.0, 0.0, 1.0)));
  vec3 white = vec3(0.86, 0.88, 0.86) * (sun * max(dot(N, L), 0.0) * shadow * RECIPROCAL_PI + uSkyLight);
  color = mix(color, white, foam * (1.0 - smoothstep(60.0, 160.0, dist)));

  gl_FragColor = vec4(max(color, 0.0), 1.0);
  #ifdef USE_FOG
    float vFogDepth = dist;
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp(- fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
  #endif
}`;

export function createRiverWater(opts: RiverWaterOptions): RiverWaterHandle {
  const maxRings = Math.min(72, Math.max(1, Math.round(opts.maxRings ?? RIVER_RINGS)));
  const bedColor = opts.bedColor ?? [0.25, 0.24, 0.19];
  const uTime = { value: 0 };
  const waveTargets = RIVER_CASCADES.map(() => {
    const rt = new THREE.WebGLRenderTarget(RIVER_TILE_PX, RIVER_TILE_PX, {
      type: THREE.HalfFloatType,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
    });
    rt.texture.anisotropy = 8;
    return rt;
  });

  const wavePasses = RIVER_CASCADES.map((c, i) => {
    const { waves, speeds } = buildWaveCascade(c, i);
    return new THREE.ShaderMaterial({
      uniforms: { uWaves: { value: waves }, uSpeeds: { value: speeds }, uTime },
      vertexShader: RIVER_FULLSCREEN_VERT,
      fragmentShader: `varying vec2 vUv;
uniform vec4 uWaves[${RIVER_SLOTS}];
uniform float uSpeeds[${RIVER_SLOTS}];
uniform float uTime;
void main() {
  vec2 s = vec2(0.0);
  for (int i = 0; i < ${RIVER_SLOTS}; i++) {
    vec4 w = uWaves[i];
    float p = 6.28318530718 * dot(w.xy, vUv) - uSpeeds[i] * uTime + w.w;
    float c = cos(p);
    s += normalize(w.xy) * w.z * (c + 0.22 * cos(2.0 * p));
  }
  gl_FragColor = vec4(s, dot(s, s), 1.0);
}`,
      depthTest: false,
      depthWrite: false,
    });
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quad = new THREE.Mesh(quadGeo);
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadScene = new THREE.Scene();
  quadScene.add(quad);

  const riverMedium = opts.river ?? { absorb: [1.4, 0.9, 1.35], scatter: "#3b4832" };
  const seaMedium = opts.sea ?? { absorb: [0.42, 0.14, 0.11], scatter: "#154652" };
  const chop = opts.chop ?? [0.18, 0.16, 0.12];

  const uniforms: Record<string, THREE.IUniform> = {
    ...THREE.UniformsUtils.clone(
      THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]),
    ),
    uTime,
    uSurf: { value: opts.surf ?? 0.5 },
    uFlowRate: { value: opts.flowRate ?? 1 },
    uMurk: { value: opts.murk ?? 1 },
    uReef: { value: opts.reef ?? 0 },
    uGlitterStrength: {
      value:
        typeof opts.glitterStrength === "number" && Number.isFinite(opts.glitterStrength)
          ? Math.max(0, opts.glitterStrength)
          : 0,
    },
    uGlitterSigma: {
      value:
        typeof opts.glitterSigma === "number" && Number.isFinite(opts.glitterSigma)
          ? Math.max(0.01, opts.glitterSigma)
          : 0.04,
    },
    uBedColor: { value: new THREE.Vector3(bedColor[0], bedColor[1], bedColor[2]) },
    uTile: { value: new THREE.Vector3(...RIVER_CASCADES.map((c) => c.tile)) },
    uTurn: { value: new THREE.Vector3(...RIVER_CASCADES.map((c) => c.turn)) },
    uChop: { value: new THREE.Vector3(chop[0], chop[1], chop[2]) },
    uBedMin: { value: opts.bed.min.clone() },
    uBedSize: { value: opts.bed.size.clone() },
    uReflectMatrix: { value: new THREE.Matrix4() },
    uReflectViewProjInverse: { value: new THREE.Matrix4() },
    uViewProj: { value: new THREE.Matrix4() },
    uViewProjInverse: { value: new THREE.Matrix4() },
    uRiverAbsorb: { value: new THREE.Vector3(...riverMedium.absorb) },
    uSeaAbsorb: { value: new THREE.Vector3(...seaMedium.absorb) },
    uRiverScatter: { value: new THREE.Color(riverMedium.scatter) },
    uSeaScatter: { value: new THREE.Color(seaMedium.scatter) },
    uSkyLight: { value: new THREE.Color(0.4, 0.5, 0.65) },
    uWakes: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
    uWakeDirs: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
    uRings: { value: Array.from({ length: maxRings }, () => new THREE.Vector4()) },
    uRingCount: { value: 0 },
    tBed: { value: opts.bed.texture },
    tWave0: { value: waveTargets[0]!.texture },
    tWave1: { value: waveTargets[1]!.texture },
    tWave2: { value: waveTargets[2]!.texture },
    tReflect: { value: null },
    tReflectDepth: { value: null },
    tRefract: { value: null },
    tRefractDepth: { value: null },
  };

  const ringStyle = opts.ringStyle ?? "ripple";
  const glintStyle = opts.glintStyle ?? "point";
  const defines: Record<string, number> = { RINGS: maxRings };
  if (ringStyle === "splash") defines.WATER_RING_SPLASH = 1;
  if (glintStyle === "classic") defines.WATER_GLINT_CLASSIC = 1;

  const material = new THREE.ShaderMaterial({
    name: opts.name ?? "river-water",
    uniforms,
    vertexShader: RIVER_WATER_VERT,
    fragmentShader: RIVER_WATER_FRAG,
    defines,
    lights: true,
    fog: true,
  });

  const mesh = new THREE.Mesh(opts.geometry, material);
  mesh.name = opts.name ?? "river-water";
  mesh.position.y = opts.y ?? 0;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  const wakes: RiverWaterWake[] = [];
  const rings: RiverWaterRing[] = [];
  let reflection: THREE.WebGLRenderTarget | null = null;
  let refraction: THREE.WebGLRenderTarget | null = null;
  const mirror = new THREE.PerspectiveCamera();
  const below = new THREE.PerspectiveCamera();
  const bufSize = new THREE.Vector2();
  const reflectionScale = Math.min(1, Math.max(0.2, opts.reflectionScale ?? 0.6));
  let disposed = false;
  let lastWaveTime = Number.NaN;

  const ensureTargets = (renderer: THREE.WebGLRenderer) => {
    renderer.getDrawingBufferSize(bufSize);
    const w = Math.max(2, Math.round(bufSize.x));
    const h = Math.max(2, Math.round(bufSize.y));
    const rw = Math.max(2, Math.round(w * reflectionScale));
    const rh = Math.max(2, Math.round(h * reflectionScale));
    if (!reflection) {
      reflection = new THREE.WebGLRenderTarget(rw, rh, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: false,
      });
      reflection.depthTexture = new THREE.DepthTexture(rw, rh, THREE.FloatType);
      refraction = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
      refraction.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
    }
    if (reflection.width !== rw || reflection.height !== rh) {
      reflection.depthTexture?.dispose();
      reflection.depthTexture = new THREE.DepthTexture(rw, rh, THREE.FloatType);
      reflection.setSize(rw, rh);
    }
    if (refraction!.width !== w || refraction!.height !== h) {
      refraction!.depthTexture?.dispose();
      refraction!.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
      refraction!.setSize(w, h);
    }
    return { reflection, refraction: refraction! };
  };

  const syncDynamicWaterArrays = (): void => {
    const wakeArr = uniforms.uWakes!.value as THREE.Vector4[];
    const dirArr = uniforms.uWakeDirs!.value as THREE.Vector4[];
    for (let i = 0; i < 4; i++) {
      const w = wakes[i];
      wakeArr[i]!.set(w?.x ?? 0, w?.z ?? 0, w?.speed ?? 0, w?.strength ?? 0);
      dirArr[i]!.set(w?.dirX ?? 1, w?.dirZ ?? 0, 0, 0);
    }
    uniforms.uRingCount!.value = Math.min(maxRings, rings.length);
    const ringArr = uniforms.uRings!.value as THREE.Vector4[];
    for (let i = 0; i < maxRings; i++) {
      const r = rings[i];
      ringArr[i]!.set(
        r?.x ?? 0,
        r?.z ?? 0,
        r?.age ?? 0,
        r && r.age >= 0 ? r.strength : 0,
      );
    }
  };

  return {
    mesh,
    wakes,
    rings,
    uniforms,
    setSkyLight(color) {
      (uniforms.uSkyLight!.value as THREE.Color).set(color);
    },
    update(t) {
      uTime.value = Number.isFinite(t) ? t : 0;
      syncDynamicWaterArrays();
    },
    prepare(renderer, scene, camera) {
      if (disposed || !mesh.visible) return;
      const targets = ensureTargets(renderer);
      const keepTarget = renderer.getRenderTarget();
      const keepClear = renderer.autoClear;
      const shadowMap = renderer.shadowMap;
      const keepShadowAutoUpdate = shadowMap?.autoUpdate;
      const reusePriorShadow = peekFreshShadowPass(renderer, scene, 1);
      const keepBackground = scene.background;
      const wasVisible = mesh.visible;
      let shadowUpdatedHere = false;
      try {
        renderer.autoClear = true;
        syncDynamicWaterArrays();
        if (uTime.value !== lastWaveTime) {
          lastWaveTime = Number.NaN;
          for (let i = 0; i < RIVER_CASCADES.length; i++) {
            quad.material = wavePasses[i]!;
            renderer.setRenderTarget(waveTargets[i]!);
            renderer.render(quadScene, quadCamera);
          }
          lastWaveTime = uTime.value;
        }

        camera.updateMatrixWorld();
        const level = mesh.position.y;
        mesh.visible = false;
        mirror.copy(camera, false);
        mirror.layers.mask = 1;
        mirror.fov = THREE.MathUtils.radToDeg(
          2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * 1.16),
        );
        mirror.clearViewOffset();
        mirror.updateProjectionMatrix();
        const flip = new THREE.Matrix4().makeScale(1, -1, 1);
        flip.elements[13] = 2 * level;
        const handed = new THREE.Matrix4().makeScale(1, -1, 1);
        const world = flip.clone().multiply(camera.matrixWorld).multiply(handed);
        world.decompose(mirror.position, mirror.quaternion, mirror.scale);
        mirror.updateMatrixWorld(true);
        (uniforms.uReflectMatrix!.value as THREE.Matrix4)
          .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
          .multiply(mirror.projectionMatrix)
          .multiply(mirror.matrixWorldInverse);

        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -level + 0.02).applyMatrix4(
          mirror.matrixWorldInverse,
        );
        const clip = new THREE.Vector4(
          plane.normal.x,
          plane.normal.y,
          plane.normal.z,
          plane.constant,
        );
        const pe = mirror.projectionMatrix.elements;
        const q = new THREE.Vector4(
          (Math.sign(clip.x) + pe[8]!) / pe[0]!,
          (Math.sign(clip.y) + pe[9]!) / pe[5]!,
          -1,
          (1 + pe[10]!) / pe[14]!,
        );
        const denom = clip.dot(q);
        if (Math.abs(denom) > 1e-6) {
          clip.multiplyScalar(2 / denom);
          pe[2] = clip.x;
          pe[6] = clip.y;
          pe[10] = clip.z + 1;
          pe[14] = clip.w;
          mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
        }
        (uniforms.uReflectViewProjInverse!.value as THREE.Matrix4).multiplyMatrices(
          mirror.matrixWorld,
          mirror.projectionMatrixInverse,
        );

        if (shadowMap && reusePriorShadow) {
          shadowMap.autoUpdate = false;
        }
        renderer.setRenderTarget(targets.reflection);
        renderer.render(scene, mirror);
        if (shadowMap) {
          if (keepShadowAutoUpdate && shadowMap.enabled) {
            shadowUpdatedHere = true;
          }
          shadowMap.autoUpdate = false;
        }

        below.copy(camera, false);
        below.matrixWorldAutoUpdate = false;
        below.matrixWorld.copy(camera.matrixWorld);
        below.matrixWorldInverse.copy(camera.matrixWorldInverse);
        below.projectionMatrix.copy(camera.projectionMatrix);
        below.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
        below.layers.set(WATER_UNDERWATER_LAYER);
        scene.background = null;
        renderer.setRenderTarget(targets.refraction);
        renderer.render(scene, below);

        (uniforms.uViewProj!.value as THREE.Matrix4).multiplyMatrices(
          camera.projectionMatrix,
          camera.matrixWorldInverse,
        );
        (uniforms.uViewProjInverse!.value as THREE.Matrix4)
          .copy(uniforms.uViewProj!.value as THREE.Matrix4)
          .invert();
        uniforms.tReflect!.value = targets.reflection.texture;
        uniforms.tReflectDepth!.value = targets.reflection.depthTexture;
        uniforms.tRefract!.value = targets.refraction.texture;
        uniforms.tRefractDepth!.value = targets.refraction.depthTexture;
      } finally {
        scene.background = keepBackground;
        mesh.visible = wasVisible;
        if (shadowMap && keepShadowAutoUpdate !== undefined) {
          shadowMap.autoUpdate = keepShadowAutoUpdate;
        }
        renderer.setRenderTarget(keepTarget);
        renderer.autoClear = keepClear;
      }
      if (shadowUpdatedHere) {
        markShadowPassFresh(renderer, scene, mirror.layers.mask);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      material.dispose();
      quadGeo.dispose();
      for (const pass of wavePasses) pass.dispose();
      for (const rt of waveTargets) rt.dispose();
      reflection?.depthTexture?.dispose();
      reflection?.dispose();
      refraction?.depthTexture?.dispose();
      refraction?.dispose();
      reflection = null;
      refraction = null;
    },
  };
}

export function axisSteps(
  from: number,
  to: number,
  focus: readonly (readonly [number, number])[],
  fine: number,
  growth = 0.08,
): number[] {
  const safeFine = Math.max(1e-3, fine);
  const safeGrowth = Math.max(0, growth);
  const out = [from];
  const stepAt = (v: number) => {
    let far = Infinity;
    for (const [a, b] of focus) {
      far = Math.min(far, v < a ? a - v : v > b ? v - b : 0);
    }
    return safeFine + (Number.isFinite(far) ? far * safeGrowth : 0);
  };
  while (out[out.length - 1]! < to) {
    out.push(out[out.length - 1]! + stepAt(out[out.length - 1]!));
  }
  return out;
}

export function tensorGrid(
  xs: readonly number[],
  zs: readonly number[],
  heightAt?: (x: number, z: number) => number,
): THREE.BufferGeometry {
  const pos = new Float32Array(xs.length * zs.length * 3);
  let i = 0;
  for (const z of zs) {
    for (const x of xs) {
      pos[i++] = x;
      pos[i++] = heightAt?.(x, z) ?? 0;
      pos[i++] = z;
    }
  }
  const index = new Uint32Array(Math.max(0, (xs.length - 1) * (zs.length - 1) * 6));
  i = 0;
  for (let r = 0; r < zs.length - 1; r++) {
    for (let c = 0; c < xs.length - 1; c++) {
      const a = r * xs.length + c;
      const d = a + xs.length;
      index.set([a, d, a + 1, a + 1, d, d + 1], i);
      i += 6;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

export interface TerrainLayerSpec {
  tile: number;
  tint?: THREE.ColorRepresentation;
  gain?: number;
  normal?: number;
  folder?: string;
  textures?: {
    diffuse: THREE.Texture;
    normal: THREE.Texture;
    arm: THREE.Texture;
  };
}

export interface LayeredTerrainOptions {
  name?: string;
  xs: readonly number[];
  zs: readonly number[];
  heightAt: (x: number, z: number) => number;
  coverAt?: (x: number, z: number) => number;
  shadeAt?: (x: number, z: number) => number;
  layers: readonly [dry: TerrainLayerSpec, wet: TerrainLayerSpec, cover: TerrainLayerSpec];
  wetLine?: number;
  wetDark?: number;
  gloss?: number;
  mossy?: THREE.ColorRepresentation;
  waterLevel?: number;
  weedColor?: THREE.ColorRepresentation;
  weedAmount?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  texturePrefix?: string;
  minRoughness?: number;
  shadedFog?: number;
}

export const TROPICAL_GROUND_PRESETS = {
  beachSand: {
    layers: [
      { folder: "Ground080", tile: 1.9, tint: "#f6ead6", gain: 1.02, normal: 0.75 },
      { folder: "aerial_beach_01", tile: 4.5, tint: "#efe8c8", gain: 1.12, normal: 0.6 },
      { folder: "brown_mud_leaves_01", tile: 2.1, tint: "#76874a", gain: 0.72 },
    ] as readonly [TerrainLayerSpec, TerrainLayerSpec, TerrainLayerSpec],
    wetLine: 0.34,
    wetDark: 0.74,
    gloss: 1,
    minRoughness: 0.08,
    shadedFog: 0.35,
    mossy: "#5f8a3c",
  },
  mangroveMud: {
    layers: [
      { folder: "brown_mud_03", tile: 2.2, tint: "#c2c3a8", gain: 1.6 },
      { folder: "brown_mud_02", tile: 1.9, tint: "#bcbb9f", gain: 1.5 },
      { folder: "forest_leaves_02", tile: 2.4, tint: "#8e9a88", gain: 0.82 },
    ] as readonly [TerrainLayerSpec, TerrainLayerSpec, TerrainLayerSpec],
    wetLine: 0.3,
    wetDark: 0.74,
    gloss: 0.5,
    minRoughness: 0.08,
    shadedFog: 0.35,
  },
} as const;

export interface LayeredTerrainHandle {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  material: THREE.MeshStandardMaterial;
  uniforms: Record<string, THREE.IUniform>;
  setWaterLevel: (y: number) => void;
  setWeed: (amount: number, color?: THREE.ColorRepresentation) => void;
  setShadowBounds: (center: readonly [number, number, number] | THREE.Vector3, reach: number) => void;
  dispose: () => void;
}

const TERRAIN_IDS = ["Dry", "Wet", "Cover"] as const;

function hasTerrainKtx2Support(): boolean {
  if (getSurfaceTextureLoader()) return true;
  const g = (globalThis as { __gohansKtx2Loader?: unknown }).__gohansKtx2Loader;
  return Boolean(g);
}

async function loadTerrainMap(
  url: string,
  srgb: boolean,
  anisotropy = 8,
): Promise<THREE.Texture> {
  return loadTexture(url, { srgb, wrap: THREE.RepeatWrapping, anisotropy });
}

async function loadFirstTerrainMap(
  candidates: readonly string[],
  srgb: boolean,
  anisotropy = 8,
): Promise<THREE.Texture> {
  let lastErr: unknown;
  const allowKtx2 = hasTerrainKtx2Support();
  for (const url of candidates) {
    if (/\.ktx2(?:$|[?#])/i.test(url) && !allowKtx2) continue;
    try {
      return await loadTerrainMap(url, srgb, anisotropy);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error(`loadFirstTerrainMap: no candidate found (${candidates.join(", ")})`);
}

function canDrawTextureImage(tex: THREE.Texture): boolean {
  const img = tex.image as
    | { width?: number; height?: number; data?: Uint8Array | Uint8ClampedArray }
    | null
    | undefined;
  if (!img || (img.width ?? 0) <= 0 || (img.height ?? 0) <= 0) return false;
  if (img.data instanceof Uint8Array || img.data instanceof Uint8ClampedArray) return true;
  return typeof document !== "undefined" || typeof OffscreenCanvas !== "undefined";
}

function readTextureRgba(
  tex: THREE.Texture,
  w: number,
  h: number,
): Uint8ClampedArray | null {
  const img = tex.image as
    | (CanvasImageSource & { width?: number; height?: number; data?: Uint8Array | Uint8ClampedArray })
    | null
    | undefined;
  if (!img) return null;
  if (img.data instanceof Uint8Array || img.data instanceof Uint8ClampedArray) {
    const iw = img.width ?? w;
    const ih = img.height ?? h;
    if (iw === w && ih === h) return new Uint8ClampedArray(img.data);
  }
  const c = createCanvas(w, h) as unknown as HTMLCanvasElement;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
}

function packArmFromMaps(
  aoTex: THREE.Texture | null,
  roughTex: THREE.Texture | null,
  anisotropy: number,
): THREE.Texture {
  const primary = roughTex ?? aoTex;
  if (!primary) return solidDataTexture(255, 225, 0, false);
  const aoImg = aoTex?.image as { width?: number; height?: number } | null | undefined;
  const rImg = roughTex?.image as { width?: number; height?: number } | null | undefined;
  const w = rImg?.width ?? aoImg?.width ?? 0;
  const h = rImg?.height ?? aoImg?.height ?? 0;
  if (w <= 0 || h <= 0 || (aoTex && !canDrawTextureImage(aoTex)) || (roughTex && !canDrawTextureImage(roughTex))) {
    if (roughTex) {
      aoTex?.dispose();
      return roughTex;
    }
    if (aoTex) return aoTex;
    return solidDataTexture(255, 225, 0, false);
  }
  const aoData = aoTex ? readTextureRgba(aoTex, w, h) : null;
  const roughData = roughTex ? readTextureRgba(roughTex, w, h) : null;
  if ((aoTex && !aoData) || (roughTex && !roughData)) {
    if (roughTex) {
      aoTex?.dispose();
      return roughTex;
    }
    return aoTex!;
  }
  const canvas = createCanvas(w, h) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    if (roughTex) {
      aoTex?.dispose();
      return roughTex;
    }
    return aoTex!;
  }
  const targetFlipY = primary.flipY;
  const flipAo = Boolean(aoTex && aoTex.flipY !== targetFlipY);
  const flipRough = Boolean(roughTex && roughTex.flipY !== targetFlipY);
  const out = ctx.createImageData(w, h);
  const dst = out.data;
  for (let y = 0; y < h; y++) {
    const dstRow = y * w * 4;
    const aoRow = (flipAo ? h - 1 - y : y) * w * 4;
    const roughRow = (flipRough ? h - 1 - y : y) * w * 4;
    for (let x = 0; x < w; x++) {
      const p = dstRow + x * 4;
      dst[p] = aoData ? aoData[aoRow + x * 4]! : 255;
      dst[p + 1] = roughData ? roughData[roughRow + x * 4 + 1]! : 225;
      dst[p + 2] = 0;
      dst[p + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  aoTex?.dispose();
  roughTex?.dispose();
  const packed = new THREE.CanvasTexture(canvas);
  packed.flipY = targetFlipY;
  packed.wrapS = packed.wrapT = THREE.RepeatWrapping;
  packed.colorSpace = THREE.NoColorSpace;
  packed.anisotropy = anisotropy;
  packed.generateMipmaps = true;
  packed.minFilter = THREE.LinearMipmapLinearFilter;
  packed.magFilter = THREE.LinearFilter;
  packed.needsUpdate = true;
  return packed;
}

async function loadTerrainLayerFolder(
  folder: string,
  prefix: string,
  anisotropy = 8,
): Promise<[THREE.Texture, THREE.Texture, THREE.Texture]> {
  let dirUrl = folder.replace(/\/+$/, "");
  if (dirUrl.endsWith("/surface.json")) {
    dirUrl = dirUrl.slice(0, -"/surface.json".length);
  } else if (dirUrl === "surface.json") {
    dirUrl = "";
  } else if (!/^(?:https?:\/\/|\/)/i.test(dirUrl)) {
    const cleanPrefix = prefix.replace(/\/+$/, "");
    const cleanFolder = dirUrl.replace(/^\/+/, "");
    dirUrl = cleanPrefix ? `${cleanPrefix}/${cleanFolder}` : cleanFolder;
  }
  const baseDir = dirUrl ? `${dirUrl}/` : "";
  try {
    const res = await fetch(`${baseDir}surface.json`);
    if (res.ok) {
      const s = (await res.json()) as {
        map?: string;
        normalMap?: string;
        armMap?: string;
        roughnessMap?: string;
        aoMap?: string;
      };
      if (s.map) {
        const armFile =
          s.armMap ?? (s.aoMap && s.aoMap === s.roughnessMap ? s.aoMap : undefined);
        if (armFile) {
          return await loadTerrainTriple([
            loadTerrainMap(`${baseDir}${s.map}`, true, anisotropy),
            s.normalMap
              ? loadTerrainMap(`${baseDir}${s.normalMap}`, false, anisotropy)
              : Promise.resolve(solidDataTexture(128, 128, 255, false)),
            loadTerrainMap(`${baseDir}${armFile}`, false, anisotropy),
          ]);
        }
        const settled = await Promise.allSettled([
          loadTerrainMap(`${baseDir}${s.map}`, true, anisotropy),
          s.normalMap
            ? loadTerrainMap(`${baseDir}${s.normalMap}`, false, anisotropy)
            : Promise.resolve(solidDataTexture(128, 128, 255, false)),
          s.aoMap ? loadTerrainMap(`${baseDir}${s.aoMap}`, false, anisotropy) : Promise.resolve(null),
          s.roughnessMap
            ? loadTerrainMap(`${baseDir}${s.roughnessMap}`, false, anisotropy)
            : Promise.resolve(null),
        ]);
        const rejected = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
        if (rejected) {
          for (const r of settled) {
            if (r.status === "fulfilled" && r.value) r.value.dispose();
          }
          throw rejected.reason;
        }
        const diffTex = (settled[0] as PromiseFulfilledResult<THREE.Texture>).value;
        const normTex = (settled[1] as PromiseFulfilledResult<THREE.Texture>).value;
        const aoTex = (settled[2] as PromiseFulfilledResult<THREE.Texture | null>).value;
        const roughTex = (settled[3] as PromiseFulfilledResult<THREE.Texture | null>).value;
        const armTex =
          aoTex || roughTex
            ? packArmFromMaps(aoTex, roughTex, anisotropy)
            : solidDataTexture(255, 225, 0, false);
        return [diffTex, normTex, armTex];
      }
    }
  } catch {
    void 0;
  }
  const stem = dirUrl.split("/").filter(Boolean).pop() ?? folder;
  const stemPath = `${baseDir}${stem}`;
  return loadTerrainTriple([
    loadFirstTerrainMap(
      [
        `${stemPath}_diff.ktx2`,
        `${stemPath}_diff.webp`,
        `${stemPath}_diff.jpg`,
        `${stemPath}_diff_2k.jpg`,
      ],
      true,
      anisotropy,
    ),
    loadFirstTerrainMap(
      [
        `${stemPath}_nor_gl.ktx2`,
        `${stemPath}_nor_gl.webp`,
        `${stemPath}_nor_gl.jpg`,
        `${stemPath}_nor_gl_2k.jpg`,
      ],
      false,
      anisotropy,
    ),
    loadFirstTerrainMap(
      [
        `${stemPath}_arm.ktx2`,
        `${stemPath}_arm.webp`,
        `${stemPath}_arm.jpg`,
        `${stemPath}_arm_2k.jpg`,
      ],
      false,
      anisotropy,
    ),
  ]);
}

async function loadTerrainTriple(
  tasks: readonly [Promise<THREE.Texture>, Promise<THREE.Texture>, Promise<THREE.Texture>],
): Promise<[THREE.Texture, THREE.Texture, THREE.Texture]> {
  const settled = await Promise.allSettled(tasks);
  const rejected = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (rejected) {
    for (const r of settled) {
      if (r.status === "fulfilled") r.value.dispose();
    }
    throw rejected.reason;
  }
  return [
    (settled[0] as PromiseFulfilledResult<THREE.Texture>).value,
    (settled[1] as PromiseFulfilledResult<THREE.Texture>).value,
    (settled[2] as PromiseFulfilledResult<THREE.Texture>).value,
  ];
}

function solidDataTexture(r: number, g: number, b: number, srgb: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export async function createLayeredTerrain(
  opts: LayeredTerrainOptions,
): Promise<LayeredTerrainHandle> {
  const geometry = tensorGrid(opts.xs, opts.zs, opts.heightAt);
  const p = geometry.getAttribute("position") as THREE.BufferAttribute;
  const blend = new Float32Array(p.count * 2);
  const coverAt = opts.coverAt ?? (() => 0);
  const shadeAt = opts.shadeAt ?? (() => 0);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    blend[i * 2] = coverAt(x, z);
    blend[i * 2 + 1] = shadeAt(x, z);
  }
  geometry.setAttribute("aBlend", new THREE.BufferAttribute(blend, 2));
  geometry.computeVertexNormals();

  const shadowCentre = new THREE.Vector3();
  if (opts.shadowCenter instanceof THREE.Vector3) shadowCentre.copy(opts.shadowCenter);
  else if (opts.shadowCenter) shadowCentre.set(...opts.shadowCenter);

  const weedColor = new THREE.Color(opts.weedColor ?? "#4b5e2e");
  const weedAmount = Math.min(1, Math.max(0, Number.isFinite(opts.weedAmount) ? (opts.weedAmount ?? 0) : 0));
  const ownedTextures: THREE.Texture[] = [];
  const hasShadedFog = typeof opts.shadedFog === "number" && Number.isFinite(opts.shadedFog);
  const uniforms: Record<string, THREE.IUniform> = {
    uWetLine: { value: opts.wetLine ?? 0.35 },
    uWetDark: { value: opts.wetDark ?? 0.55 },
    uGloss: { value: opts.gloss ?? 1 },
    uMossy: { value: new THREE.Color(opts.mossy ?? 0xffffff) },
    uWaterLevel: { value: opts.waterLevel ?? 0 },
    uWeed: { value: new THREE.Vector4(weedColor.r, weedColor.g, weedColor.b, weedAmount) },
    uShadowCentre: { value: shadowCentre },
    uShadowReach: { value: opts.shadowReach ?? 30 },
    uMinRoughness: {
      value: Math.min(1, Math.max(0.08, Number.isFinite(opts.minRoughness) ? opts.minRoughness! : 0.55)),
    },
    uShadedFog: { value: hasShadedFog ? opts.shadedFog! : 1 },
  };

  const prefix = opts.texturePrefix ?? "textures";
  const layerSettled = await Promise.allSettled(
    opts.layers.map(async (layer, i) => {
      const id = TERRAIN_IDS[i]!;
      let d: THREE.Texture;
      let n: THREE.Texture;
      let a: THREE.Texture;
      if (layer.textures) {
        d = layer.textures.diffuse;
        n = layer.textures.normal;
        a = layer.textures.arm;
      } else if (layer.folder) {
        [d, n, a] = await loadTerrainLayerFolder(layer.folder, prefix);
        ownedTextures.push(d, n, a);
      } else {
        d = solidDataTexture(165, 152, 130, true);
        n = solidDataTexture(128, 128, 255, false);
        a = solidDataTexture(255, 225, 0, false);
        ownedTextures.push(d, n, a);
      }
      uniforms[`t${id}D`] = { value: d };
      uniforms[`t${id}N`] = { value: n };
      uniforms[`t${id}A`] = { value: a };
      uniforms[`u${id}`] = { value: new THREE.Vector3(1 / Math.max(layer.tile, 1e-3), layer.normal ?? 1, 0) };
      uniforms[`u${id}Tint`] = {
        value: new THREE.Color(layer.tint ?? 0xffffff).multiplyScalar(layer.gain ?? 1),
      };
    }),
  );
  const failedLayer = layerSettled.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failedLayer) {
    geometry.dispose();
    for (const t of ownedTextures) t.dispose();
    throw failedLayer.reason;
  }

  const material = new THREE.MeshStandardMaterial({
    name: `${opts.name ?? "terrain"} ground`,
    roughness: 1,
    metalness: 0,
  });

  patchShader(
    material,
    `film-stage-layered-terrain-${hasShadedFog}`,
    (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = swapChunk(
        swapChunk(
          shader.vertexShader,
          "#include <common>",
          "#include <common>\nattribute vec2 aBlend;\nvarying vec2 vBlend;\nvarying vec3 vGround;\nvarying vec3 vGroundN;",
        ),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvBlend = aBlend;\nvGround = (modelMatrix * vec4(position, 1.0)).xyz;\nvGroundN = normalize(mat3(modelMatrix) * objectNormal);",
      );
      let f = swapChunk(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>
varying vec2 vBlend;
varying vec3 vGround;
varying vec3 vGroundN;
uniform float uWetLine;
uniform float uWetDark;
uniform float uGloss;
uniform vec3 uMossy;
uniform float uWaterLevel;
uniform vec4 uWeed;
uniform float uMinRoughness;
${hasShadedFog ? "uniform float uShadedFog;\n" : ""}${TERRAIN_IDS.map((id) => `uniform sampler2D t${id}D, t${id}N, t${id}A;\nuniform vec3 u${id};\nuniform vec3 u${id}Tint;`).join("\n")}
${NATURE_PCG_GLSL}
${FAR_SHADOW_GLSL}
vec2 groundTwist(vec2 uv) { return mat2(0.783, 0.622, -0.622, 0.783) * uv * 0.87 + 0.37; }
struct Soil { vec3 c; vec3 n; vec3 arm; };
Soil sampleSoil(sampler2D d, sampler2D n, sampler2D a, vec2 uv, float k, float bump) {
  vec2 uv2 = groundTwist(uv);
  Soil s;
  vec3 c1 = texture2D(d, uv).rgb;
  vec3 c2 = texture2D(d, uv2).rgb;
  float h1 = dot(c1, vec3(0.333));
  float h2 = dot(c2, vec3(0.333));
  float w = smoothstep(0.3, 0.7, k + (h2 - h1) * 0.8);
  s.c = mix(c1, c2, w);
  vec3 n1 = texture2D(n, uv).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(n, uv2).xyz * 2.0 - 1.0;
  n2.xy = transpose(mat2(0.783, 0.622, -0.622, 0.783)) * n2.xy;
  s.n = mix(n1, n2, w);
  s.n.xy *= bump;
  s.arm = mix(texture2D(a, uv).rgb, texture2D(a, uv2).rgb, w);
  return s;
}
Soil blendSoil(Soil a, Soil b, float w) {
  float ha = dot(a.c, vec3(0.333)) + (1.0 - w);
  float hb = dot(b.c, vec3(0.333)) + w;
  float m = max(ha, hb) - 0.18;
  float wa = max(ha - m, 0.0);
  float wb = max(hb - m, 0.0);
  float k = wb / max(wa + wb, 1e-5);
  Soil s;
  s.c = mix(a.c, b.c, k);
  s.n = mix(a.n, b.n, k);
  s.arm = mix(a.arm, b.arm, k);
  return s;
}
Soil gSoil;
float gWet;`,
    );
    f = swapChunk(
      f,
      "#include <map_fragment>",
      `{
  vec2 xz = vGround.xz;
  float k = nFbm(xz * 0.35 + 3.0);
  Soil dry = sampleSoil(tDryD, tDryN, tDryA, xz * uDry.x, k, uDry.y);
  Soil wet = sampleSoil(tWetD, tWetN, tWetA, xz * uWet.x, 1.0 - k, uWet.y);
  Soil cover = sampleSoil(tCoverD, tCoverN, tCoverA, xz * uCover.x, k, uCover.y);
  dry.c *= uDryTint;
  wet.c *= uWetTint;
  cover.c *= uCoverTint;
  float broad = nFbm(xz * 0.09);
  dry.c *= mix(0.82, 1.14, smoothstep(0.25, 0.75, broad));
  float above = vGround.y - uWaterLevel;
  float edge = (nFbm(xz * 0.8) - 0.5) * 0.22 + (nFbm(xz * 4.0) - 0.5) * 0.05;
  gWet = uWetLine > 0.0 ? 1.0 - smoothstep(uWetLine * 0.35, uWetLine, above + edge * uWetLine * 2.2) : 0.0;
  gSoil = blendSoil(dry, wet, gWet);
  float sea = 1.0 - smoothstep(-0.9, -0.35, above);
  gSoil = blendSoil(gSoil, cover, (1.0 - sea) * clamp(vBlend.x + (nFbm(xz * 1.7) - 0.5) * 0.9 * step(0.01, vBlend.x), 0.0, 1.0));
  if (uWeed.a > 0.0 && sea > 0.0) {
    vec2 q = xz + 14.0 * (vec2(nFbm(xz * 0.02), nFbm(xz * 0.02 + 9.0)) - 0.5);
    float field = nFbm(q * 0.021 + 2.3) + 0.22 * (nFbm(xz * 0.13) - 0.5) + 0.1 * (nFbm(xz * 0.9) - 0.5) + vBlend.x * 0.5;
    float weed = smoothstep(0.54 - 0.1 * uWeed.a, 0.69 - 0.1 * uWeed.a, field + 0.12 * (nFbm(xz * 3.1) - 0.5)) * sea;
    float tufts = nFbm(xz * 2.3) * 0.7 + nFbm(xz * 9.0) * 0.5;
    gSoil.c = mix(gSoil.c, uWeed.rgb * (0.45 + 1.1 * tufts), weed * (0.82 + 0.18 * smoothstep(0.35, 0.6, tufts)));
  }
  float film = uWetLine > 0.0 ? 1.0 - smoothstep(0.0, uWetLine * 0.45, above + edge * 0.35) : 0.0;
  gSoil.c *= mix(vec3(1.0), uMossy, vBlend.y);
  gSoil.c *= mix(1.0, uWetDark, gWet);
  gSoil.c = mix(gSoil.c, gSoil.c * gSoil.c * 1.5, gWet * 0.35);
  gSoil.arm.g = mix(gSoil.arm.g, 0.34, gWet * 0.75 * uGloss);
  gSoil.arm.g = mix(gSoil.arm.g, 0.13, film * 0.85 * uGloss);
  gSoil.n.xy *= mix(1.0, 0.45, film);
  diffuseColor.rgb *= gSoil.c;
}`,
    );
    f = swapChunk(
      f,
      "#include <roughnessmap_fragment>",
      "float roughnessFactor = clamp(gSoil.arm.g * roughness, mix(uMinRoughness, 0.08, gWet), 1.0);",
    );
    f = swapChunk(
      f,
      "#include <normal_fragment_maps>",
      `{
  vec3 up = normalize(vGroundN);
  vec3 wn = normalize(vec3(up.x + gSoil.n.x, up.y * max(gSoil.n.z, 0.2), up.z - gSoil.n.y));
  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
}`,
    );
    f = swapChunk(
      f,
      "#include <aomap_fragment>",
      `{
  float ao = gSoil.arm.r;
  float under = mix(1.0, 0.22, vBlend.y);
  reflectedLight.indirectDiffuse *= ao * under * mix(vec3(1.0), vec3(1.5, 1.15, 0.55), vBlend.y);
  float dryMask = uWetLine > 0.0 ? smoothstep(-0.07, -0.01, vGround.y - uWaterLevel) : 0.3;
  reflectedLight.indirectSpecular *= ao * under * dryMask;
  reflectedLight.directDiffuse *= mix(1.0, mix(1.0, 0.12, vBlend.y), outsideShadowMap(vGround));
  reflectedLight.directSpecular *= dryMask * mix(1.0, mix(1.0, 0.12, vBlend.y), outsideShadowMap(vGround));
}`,
    );
    if (hasShadedFog) {
      f = swapChunk(
        f,
        "#include <fog_fragment>",
        THREE.ShaderChunk.fog_fragment.replace(
          "mix( gl_FragColor.rgb, fogColor, fogFactor )",
          "mix( gl_FragColor.rgb, fogColor * mix(1.0, uShadedFog, vBlend.y), fogFactor )",
        ),
      );
    }
    shader.fragmentShader = f;
  });

  const mesh = markUnderwater(new THREE.Mesh(geometry, material));
  mesh.name = `${opts.name ?? "terrain"} ground`;
  mesh.receiveShadow = true;

  let disposed = false;
  return {
    mesh,
    material,
    uniforms,
    setWaterLevel(y) {
      if (Number.isFinite(y)) uniforms.uWaterLevel!.value = y;
    },
    setWeed(amount, color) {
      const w = uniforms.uWeed!.value as THREE.Vector4;
      if (color !== undefined) {
        weedColor.set(color);
        w.set(weedColor.r, weedColor.g, weedColor.b, w.w);
      }
      if (Number.isFinite(amount)) w.w = Math.min(1, Math.max(0, amount));
    },
    setShadowBounds(center, reach) {
      if (center instanceof THREE.Vector3) shadowCentre.copy(center);
      else shadowCentre.set(center[0], center[1], center[2]);
      if (Number.isFinite(reach) && reach > 0) uniforms.uShadowReach!.value = reach;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      for (const tex of ownedTextures) tex.dispose();
    },
  };
}

export interface BiasedGroundOptions {
  name?: string;
  xs: readonly number[];
  zs: readonly number[];
  height?: (x: number, z: number) => number;
  heightAt?: (x: number, z: number) => number;
  coverAt?: (x: number, z: number) => number;
  wetAt?: (x: number, z: number) => number;
  distant?: { color: THREE.ColorRepresentation; from: number };
  base?: TerrainLayerSpec;
  soil?: TerrainLayerSpec;
  cover: TerrainLayerSpec;
  drought?: number;
  damp?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  texturePrefix?: string;
}

export interface BiasedGroundHandle {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  material: THREE.MeshStandardMaterial;
  uniforms: Record<string, THREE.IUniform>;
  setShadowBounds: (
    centerOrCx: number | readonly [number, number, number] | THREE.Vector3,
    reachOrCz?: number,
    reachArg?: number,
  ) => void;
  setDrought: (value: number) => void;
  setDamp: (value: number) => void;
  dispose: () => void;
}

const BIASED_GROUND_IDS = ["Soil", "Cover"] as const;

export async function createBiasedGround(opts: BiasedGroundOptions): Promise<BiasedGroundHandle> {
  const baseLayer = opts.base ?? opts.soil;
  if (!baseLayer) {
    throw new Error("createBiasedGround: base or soil layer is required");
  }
  const heightAt = opts.heightAt ?? opts.height ?? (() => 0);
  const coverAt = opts.coverAt ?? (() => 0);
  const geometry = tensorGrid(opts.xs, opts.zs, heightAt);
  const p = geometry.getAttribute("position") as THREE.BufferAttribute;
  const blend = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    blend[i * 2] = coverAt(x, z);
    blend[i * 2 + 1] = opts.wetAt?.(x, z) ?? 0;
  }
  geometry.setAttribute("aBlend", new THREE.BufferAttribute(blend, 2));
  geometry.computeVertexNormals();

  const shadowCentre = new THREE.Vector3();
  if (opts.shadowCenter instanceof THREE.Vector3) shadowCentre.copy(opts.shadowCenter);
  else if (opts.shadowCenter) shadowCentre.set(...opts.shadowCenter);

  const ownedTextures: THREE.Texture[] = [];
  const uniforms: Record<string, THREE.IUniform> = {
    uDamp: { value: Number.isFinite(opts.damp) ? Math.max(0, opts.damp!) : 0 },
    uDrought: { value: Number.isFinite(opts.drought) ? Math.min(1, Math.max(0, opts.drought!)) : 0 },
    uFar: { value: new THREE.Color(opts.distant?.color) },
    uFarFrom: { value: opts.distant?.from ?? 1e6 },
    uShadowCentre: { value: shadowCentre },
    uShadowReach: { value: opts.shadowReach ?? 30 },
  };

  const prefix = opts.texturePrefix ?? "textures";
  const groundSettled = await Promise.allSettled(
    [baseLayer, opts.cover].map(async (layer, i) => {
      const id = BIASED_GROUND_IDS[i]!;
      let d: THREE.Texture;
      let n: THREE.Texture;
      let a: THREE.Texture;
      if (layer.textures) {
        d = layer.textures.diffuse;
        n = layer.textures.normal;
        a = layer.textures.arm;
      } else if (layer.folder) {
        [d, n, a] = await loadTerrainLayerFolder(layer.folder, prefix, 16);
        ownedTextures.push(d, n, a);
      } else {
        d = solidDataTexture(165, 152, 130, true);
        n = solidDataTexture(128, 128, 255, false);
        a = solidDataTexture(255, 225, 0, false);
        d.anisotropy = n.anisotropy = a.anisotropy = 16;
        ownedTextures.push(d, n, a);
      }
      uniforms[`t${id}D`] = { value: d };
      uniforms[`t${id}N`] = { value: n };
      uniforms[`t${id}A`] = { value: a };
      uniforms[`u${id}`] = { value: new THREE.Vector2(1 / Math.max(layer.tile, 1e-3), layer.normal ?? 1) };
      uniforms[`u${id}Tint`] = {
        value: new THREE.Color(layer.tint ?? 0xffffff).multiplyScalar(layer.gain ?? 1),
      };
    }),
  );
  const failedGround = groundSettled.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failedGround) {
    geometry.dispose();
    for (const t of ownedTextures) t.dispose();
    throw failedGround.reason;
  }

  const material = new THREE.MeshStandardMaterial({
    name: `${opts.name ?? "biased"} ground`,
    roughness: 1,
    metalness: 0,
  });

  patchShader(material, "film-stage-biased-ground", (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = swapChunk(
      swapChunk(
        shader.vertexShader,
        "#include <common>",
        "#include <common>\nattribute vec2 aBlend;\nvarying vec2 vBlend;\nvarying vec3 vGround;\nvarying vec3 vGroundN;",
      ),
      "#include <begin_vertex>",
      "#include <begin_vertex>\nvBlend = aBlend;\nvGround = (modelMatrix * vec4(position, 1.0)).xyz;\nvGroundN = normalize(mat3(modelMatrix) * objectNormal);",
    );
    let f = swapChunk(
      shader.fragmentShader,
      "#include <common>",
      `#include <common>
varying vec2 vBlend;
varying vec3 vGround;
varying vec3 vGroundN;
uniform float uDamp, uDrought, uFarFrom;
uniform vec3 uFar;
${BIASED_GROUND_IDS.map((id) => `uniform sampler2D t${id}D, t${id}N, t${id}A;\nuniform vec2 u${id};\nuniform vec3 u${id}Tint;`).join("\n")}
${NATURE_PCG_GLSL}
${FAR_SHADOW_GLSL}
vec2 groundTwist(vec2 uv) { return mat2(0.783, 0.622, -0.622, 0.783) * uv * 0.61 + 0.37; }
struct Soil { vec3 c; vec3 n; vec3 arm; };
Soil soil(sampler2D d, sampler2D n, sampler2D a, vec2 uv, float k, float bump) {
  vec2 uv2 = groundTwist(uv);
  Soil s;
  vec3 c1 = texture2D(d, uv).rgb, c2 = texture2D(d, uv2).rgb;
  float w = smoothstep(0.3, 0.7, k + (dot(c2, vec3(0.33)) - dot(c1, vec3(0.33))) * 0.8);
  s.c = mix(c1, c2, w);
  vec3 n1 = texture2D(n, uv).xyz * 2.0 - 1.0, n2 = texture2D(n, uv2).xyz * 2.0 - 1.0;
  n2.xy = transpose(mat2(0.783, 0.622, -0.622, 0.783)) * n2.xy;
  s.n = mix(n1, n2, w);
  s.n.xy *= bump;
  s.arm = mix(texture2D(a, uv).rgb, texture2D(a, uv2).rgb, w);
  return s;
}
Soil gSoil;`,
    );
    f = swapChunk(
      f,
      "#include <map_fragment>",
      `{
  vec2 xz = vGround.xz;
  float k = nFbm(xz * 0.35 + 3.0);
  Soil bare = soil(tSoilD, tSoilN, tSoilA, xz * uSoil.x, k, uSoil.y);
  Soil cover = soil(tCoverD, tCoverN, tCoverA, xz * uCover.x, k, uCover.y);
  bare.c *= uSoilTint * mix(0.78, 1.16, smoothstep(0.25, 0.75, nFbm(xz * 0.21)));
  cover.c *= mix(vec3(1.0), vec3(1.35, 1.12, 0.95), uDrought) * uCoverTint * mix(0.8, 1.15, smoothstep(0.25, 0.75, nFbm(xz * 0.07 + 9.0)));
  float away = smoothstep(uFarFrom * 0.35, uFarFrom, length(xz));
  float scrub = smoothstep(0.42, 0.62, nFbm(xz * 0.045 + 4.0) * 0.6 + nFbm(xz * 0.16 + 21.0) * 0.4);
  cover.c = mix(cover.c, uFar * mix(1.12, 0.5, scrub) * mix(0.8, 1.2, nFbm(xz * 0.011)), away * 0.85);
  float w = clamp(vBlend.x + (nFbm(xz * 1.7) - 0.5) * 0.8 * step(0.01, vBlend.x), 0.0, 1.0);
  float ha = dot(bare.c, vec3(0.33)) + 1.0 - w, hb = dot(cover.c, vec3(0.33)) + w;
  float m = max(ha, hb) - 0.2, wa = max(ha - m, 0.0), wb = max(hb - m, 0.0), q = wb / max(wa + wb, 1e-5);
  gSoil.c = mix(bare.c, cover.c, q);
  gSoil.n = mix(bare.n, cover.n, q);
  gSoil.arm = mix(bare.arm, cover.arm, q);
  float wet = smoothstep(0.25, 0.7, vBlend.y * uDamp + (nFbm(xz * 3.1) - 0.5) * 0.35 * step(0.001, vBlend.y * uDamp));
  gSoil.c *= mix(1.0, 0.42, wet);
  gSoil.arm.g = mix(gSoil.arm.g, 0.16, wet * 0.85);
  gSoil.n.xy *= mix(1.0, 0.4, wet);
  diffuseColor.rgb *= gSoil.c;
}`,
    );
    f = swapChunk(f, "#include <roughnessmap_fragment>", "float roughnessFactor = clamp(gSoil.arm.g, 0.08, 1.0);");
    f = swapChunk(
      f,
      "#include <normal_fragment_maps>",
      `{
  vec3 up = normalize(vGroundN);
  vec3 wn = normalize(vec3(up.x + gSoil.n.x, up.y * max(gSoil.n.z, 0.2), up.z - gSoil.n.y));
  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
}`,
    );
    f = swapChunk(
      f,
      "#include <aomap_fragment>",
      "reflectedLight.indirectDiffuse *= gSoil.arm.r;\nreflectedLight.indirectSpecular *= gSoil.arm.r * 0.6;\nreflectedLight.directDiffuse *= mix(1.0, 0.82, outsideShadowMap(vGround) * vBlend.x);",
    );
    shader.fragmentShader = f;
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `${opts.name ?? "biased"} ground`;
  mesh.receiveShadow = true;

  return {
    mesh,
    material,
    uniforms,
    setShadowBounds(centerOrCx, reachOrCz, reachArg) {
      writeShadowBounds(
        shadowCentre,
        uniforms.uShadowReach as { value: number },
        centerOrCx,
        reachOrCz,
        reachArg,
      );
    },
    setDrought(value) {
      if (Number.isFinite(value)) uniforms.uDrought!.value = Math.min(1, Math.max(0, value));
    },
    setDamp(value) {
      if (Number.isFinite(value)) uniforms.uDamp!.value = Math.max(0, value);
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      for (const tex of ownedTextures) tex.dispose();
    },
  };
}

export interface ImpactDentMap {
  cell: number;
  side: number;
  x: number;
  z: number;
  depth: readonly number[];
}

export interface ImpactDentHandle {
  press: (k: number) => void;
  spotCount: number;
}

export function dentReader(map: ImpactDentMap): (x: number, z: number) => number {
  const at = (i: number, j: number) => map.depth[j * map.side + i] ?? 0;
  return (x, z) => {
    const u = (x - map.x) / map.cell;
    const v = (z - map.z) / map.cell;
    const i = Math.floor(u);
    const j = Math.floor(v);
    if (i < 0 || j < 0 || i >= map.side - 1 || j >= map.side - 1) return 0;
    const a = u - i;
    const b = v - j;
    return (
      (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) +
      (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
    );
  };
}

export function createImpactDent(
  ground: THREE.BufferGeometry,
  map: ImpactDentMap,
  heightAt: (x: number, z: number) => number,
): ImpactDentHandle {
  toFloatAttributes(ground, ["position", "normal"]);
  const pos = ground.getAttribute("position") as THREE.BufferAttribute;
  if (!ground.getAttribute("normal")) ground.computeVertexNormals();
  const normal = ground.getAttribute("normal") as THREE.BufferAttribute;
  const read = dentReader(map);
  const full = (x: number, z: number) => heightAt(x, z) + read(x, z);
  const far = map.cell * map.side;
  const spots: { i: number; y: number; by: number; n: THREE.Vector3; m: THREE.Vector3 }[] = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    if (x < map.x || z < map.z || x > map.x + far || z > map.z + far) continue;
    const e = 0.04;
    const m = new THREE.Vector3(
      full(x - e, z) - full(x + e, z),
      2 * e,
      full(x, z - e) - full(x, z + e),
    ).normalize();
    spots.push({
      i,
      y: pos.getY(i),
      by: read(x, z),
      n: new THREE.Vector3().fromBufferAttribute(normal, i),
      m,
    });
  }
  let shown = 0;
  const tmpN = new THREE.Vector3();
  return {
    spotCount: spots.length,
    press(k) {
      const clamped = Number.isFinite(k) ? k : 0;
      if (clamped === shown) return;
      shown = clamped;
      for (const s of spots) {
        pos.setY(s.i, s.y + s.by * clamped);
        tmpN.copy(s.n).lerp(s.m, clamped).normalize();
        normal.setXYZ(s.i, tmpN.x, tmpN.y, tmpN.z);
      }
      pos.needsUpdate = true;
      normal.needsUpdate = true;
    },
  };
}

export interface DaylightMood {
  sky: string;
  gain: number;
  tint: string;
  key: string;
  power: number;
  exposure: number;
  env: number;
  haze: string;
  hazeAmount: number;
  fog: number;
  disc: number;
  discColor: string;
  discGain: number;
  glow: number;
  saturation: number;
  cool: number;
  veil?: number;
  warm?: number;
}

export const DAYLIGHT_MOODS = {
  day: {
    sky: "day",
    gain: 1,
    tint: "#ffffff",
    key: "#fff1dc",
    power: 6.4,
    exposure: 2.05,
    env: 0.85,
    haze: "#b4c8d6",
    hazeAmount: 0.38,
    fog: 0.0019,
    disc: 0,
    discColor: "#fff4dc",
    discGain: 30,
    glow: 1,
    saturation: 0,
    cool: 0,
  },
  dayLowSun: {
    sky: "day",
    gain: 1,
    tint: "#fff4e6",
    key: "#ffe6c0",
    power: 6,
    exposure: 1.85,
    env: 0.85,
    haze: "#c8ccca",
    hazeAmount: 0.6,
    fog: 0.0026,
    disc: 0.017,
    discColor: "#fff0d0",
    discGain: 40,
    glow: 1,
    saturation: 0,
    cool: 0,
  },
  morning: {
    sky: "day",
    gain: 0.9,
    tint: "#ffffff",
    key: "#ffd9a6",
    power: 6.4,
    exposure: 1.75,
    env: 0.75,
    haze: "#c4c8c6",
    hazeAmount: 0.42,
    fog: 0.0019,
    disc: 0,
    discColor: "#fff4dc",
    discGain: 30,
    glow: 1,
    saturation: 0,
    cool: 0,
  },
  gold: {
    sky: "day",
    gain: 0.85,
    tint: "#fff6ea",
    key: "#ffdcae",
    power: 5.8,
    exposure: 1.7,
    env: 0.8,
    haze: "#cfc5b0",
    hazeAmount: 0.3,
    fog: 0.0016,
    disc: 0,
    discColor: "#fff0d0",
    discGain: 40,
    glow: 1,
    saturation: 0,
    cool: 0,
  },
  sunset: {
    sky: "sunset",
    gain: 0.3,
    tint: "#f2c490",
    key: "#ff8f42",
    power: 1.5,
    exposure: 1.4,
    env: 0.95,
    haze: "#6a4428",
    hazeAmount: 0.5,
    fog: 0.003,
    disc: 0.016,
    discColor: "#ffc078",
    discGain: 22,
    glow: 0.7,
    saturation: -0.05,
    cool: 0.1,
    warm: 1,
  },
  dusk: {
    sky: "sunset",
    gain: 0.3,
    tint: "#ffb98a",
    key: "#ff9a6a",
    power: 1.8,
    exposure: 1.95,
    env: 0.8,
    haze: "#7a4c40",
    hazeAmount: 0.45,
    fog: 0.003,
    disc: 0,
    discColor: "#ffd6a0",
    discGain: 10,
    glow: 0.4,
    saturation: -0.08,
    cool: 0.3,
    warm: 0.7,
  },
  night: {
    sky: "day",
    gain: 0.036,
    tint: "#8fa6cc",
    key: "#b8ccf4",
    power: 0.42,
    exposure: 1.5,
    env: 0.8,
    haze: "#0b1018",
    hazeAmount: 0.6,
    fog: 0.003,
    disc: 0.013,
    discColor: "#f2f0e6",
    discGain: 5,
    glow: 0.1,
    saturation: -0.42,
    cool: 1,
    veil: 1,
  },
  dawn: {
    sky: "sunset",
    gain: 0.36,
    tint: "#c6b2b0",
    key: "#ffb08a",
    power: 0.9,
    exposure: 1.5,
    env: 0.9,
    haze: "#6a5548",
    hazeAmount: 0.5,
    fog: 0.003,
    disc: 0,
    discColor: "#f2f0e6",
    discGain: 6,
    glow: 0.4,
    saturation: -0.12,
    cool: 0.35,
  },
} satisfies Record<string, DaylightMood>;

export type DaylightMoodName = keyof typeof DAYLIGHT_MOODS;

export interface DaylightKey {
  t: number;
  mood: DaylightMoodName | (string & {});
  az: number;
  el: number;
  power?: number;
  color?: string;
  gain?: number;
  env?: number;
  fog?: number;
  haze?: string;
  cool?: number;
  fill?: number;
  lift?: number;
  turn?: number;
  disc?: readonly [azimuth: number, elevation: number];
}

export interface DaylightSample {
  sky: DualHdriSkyMix;
  env: number;
  exposure: number;
  saturation: number;
  cool: number;
  warm: number;
  fill: number;
  key: {
    color: THREE.Color;
    power: number;
    azimuth: number;
    elevation: number;
  };
  fog: {
    color: THREE.Color;
    density: number;
  };
}

export interface DaylightTrackHandle {
  at: (t: number) => DaylightSample;
}

export function createDaylightTrack(
  keys: readonly DaylightKey[],
  customMoods: Record<string, DaylightMood> = {},
): DaylightTrackHandle {
  if (!keys.length) throw new Error("createDaylightTrack: at least one key is required");
  const moods: Record<string, DaylightMood> = { ...DAYLIGHT_MOODS, ...customMoods };
  const sorted = [...keys].sort((a, b) => a.t - b.t);
  const lerp = THREE.MathUtils.lerp;
  const smooth = THREE.MathUtils.smoothstep;
  const mixColor = (a: string, b: string, k: number) =>
    new THREE.Color(a).lerp(new THREE.Color(b), k);

  return {
    at(t) {
      const last = sorted.length - 1;
      let i = sorted.findIndex((k) => k.t > t) - 1;
      if (i < 0) i = t < sorted[0]!.t ? 0 : last;
      const a = sorted[i]!;
      const b = sorted[Math.min(last, i + 1)]!;
      const k = b === a || t <= a.t ? 0 : smooth(t, a.t, b.t);
      const A = moods[a.mood] ?? DAYLIGHT_MOODS.day;
      const B = moods[b.mood] ?? DAYLIGHT_MOODS.day;
      const mixed = (pick: (m: DaylightMood) => number) => lerp(pick(A), pick(B), k);
      const az = lerp(a.az, b.az, k);
      const turn = lerp(a.turn ?? a.az, b.turn ?? b.az, k);
      const el = lerp(a.el, b.el, k);
      const from = A.disc ? a : b;
      const to = B.disc ? b : a;
      const discA = from.disc ?? [from.az, from.el];
      const discB = to.disc ?? [to.az, to.el];
      const size = lerp(A.disc || B.disc, B.disc || A.disc, k);
      const hazeColor = mixColor(a.haze ?? A.haze, b.haze ?? B.haze, k);
      const sky: DualHdriSkyMix = {
        from: A.sky,
        to: B.sky,
        mix: k,
        turnFrom: A.sky === B.sky ? turn : (a.turn ?? a.az),
        turnTo: A.sky === B.sky ? turn : (b.turn ?? b.az),
        gainFrom: a.gain ?? A.gain,
        gainTo: b.gain ?? B.gain,
        tintFrom: new THREE.Color(A.tint),
        tintTo: new THREE.Color(B.tint),
        haze: hazeColor,
        hazeAmount: mixed((m) => m.hazeAmount),
        disc:
          size > 0.004
            ? {
                azimuth: lerp(discA[0], discB[0], k),
                elevation: lerp(discA[1], discB[1], k),
                size,
                color: mixColor(A.discColor, B.discColor, k).multiplyScalar(
                  lerp(A.disc ? A.discGain : 0, B.disc ? B.discGain : 0, B.disc ? k : Math.min(1, k * 2)),
                ),
                glow: mixed((m) => (m.disc ? m.glow : 0)),
                veil: mixed((m) => m.veil ?? 0),
              }
            : undefined,
      };
      return {
        sky,
        env: lerp(a.env ?? A.env, b.env ?? B.env, k),
        exposure: mixed((m) => m.exposure) * lerp(a.lift ?? 1, b.lift ?? 1, k),
        saturation: mixed((m) => m.saturation),
        cool: lerp(a.cool ?? A.cool, b.cool ?? B.cool, k),
        warm: mixed((m) => m.warm ?? 0),
        fill: lerp(a.fill ?? 1, b.fill ?? 1, k),
        key: {
          color: mixColor(a.color ?? A.key, b.color ?? B.key, k),
          power: lerp(a.power ?? A.power, b.power ?? B.power, k),
          azimuth: az,
          elevation: el,
        },
        fog: {
          color: hazeColor,
          density: lerp(a.fog ?? A.fog, b.fog ?? B.fog, k),
        },
      };
    },
  };
}

export const SAVANNA_SKY_FILES = {
  day: { url: "hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr", sunOffsetDeg: 56 },
  night: { url: "hdri/qwantani_night_puresky_4k.hdr", sunOffsetDeg: 54, tintEnvironment: false },
} as const;

export const SAVANNA_DAYLIGHT_MOODS = {
  morning: {
    sky: "day",
    gain: 1.05,
    tint: "#ffffff",
    key: "#ffd9a6",
    power: 6.4,
    exposure: 1.75,
    env: 0.75,
    haze: "#cbcbc2",
    hazeAmount: 0.34,
    fog: 0.0019,
    disc: 0,
    discColor: "#fff4dc",
    discGain: 30,
    glow: 1,
    saturation: 0,
    cool: 0,
  },
  noon: {
    sky: "day",
    gain: 1,
    tint: "#ffffff",
    key: "#fff1dc",
    power: 6.4,
    exposure: 2.05,
    env: 0.85,
    haze: "#b4c8d6",
    hazeAmount: 0.38,
    fog: 0.0019,
    disc: 0,
    discColor: "#fff4dc",
    discGain: 30,
    glow: 1,
    saturation: 0,
    cool: 0,
  },
  gold: {
    sky: "day",
    gain: 1,
    tint: "#fff6ea",
    key: "#ffdcae",
    power: 5.8,
    exposure: 1.7,
    env: 0.8,
    haze: "#cfc5b0",
    hazeAmount: 0.3,
    fog: 0.0016,
    disc: 0,
    discColor: "#fff0d0",
    discGain: 40,
    glow: 1,
    saturation: 0,
    cool: 0,
  },
  dusk: {
    sky: "sunset",
    gain: 0.3,
    tint: "#ffb98a",
    key: "#ff9a6a",
    power: 1.8,
    exposure: 1.95,
    env: 0.8,
    haze: "#7a4c40",
    hazeAmount: 0.45,
    fog: 0.003,
    disc: 0,
    discColor: "#ffd6a0",
    discGain: 10,
    glow: 0.4,
    saturation: -0.08,
    cool: 0.3,
    warm: 0.7,
  },
  night: {
    sky: "night",
    gain: 0.62,
    tint: "#5f8cf0",
    key: "#86a8f5",
    power: 0.9,
    exposure: 1.6,
    env: 1.4,
    haze: "#16264a",
    hazeAmount: 0.55,
    fog: 0.003,
    disc: 0.016,
    discColor: "#e6ecff",
    discGain: 9,
    glow: 0.9,
    saturation: -0.06,
    cool: 1,
  },
  dawn: {
    sky: "sunset",
    gain: 0.36,
    tint: "#c6b2b0",
    key: "#ffb08a",
    power: 0.9,
    exposure: 1.5,
    env: 0.9,
    haze: "#6a5548",
    hazeAmount: 0.5,
    fog: 0.003,
    disc: 0,
    discColor: "#f2f0e6",
    discGain: 6,
    glow: 0.4,
    saturation: -0.12,
    cool: 0.35,
  },
} satisfies Record<string, DaylightMood>;

export type SavannaDaylightMoodName = keyof typeof SAVANNA_DAYLIGHT_MOODS;

export const TROPICAL_DAYLIGHT_MOODS = {
  day: DAYLIGHT_MOODS.day,
  dayLowSun: {
    ...DAYLIGHT_MOODS.dayLowSun,
    power: 5,
    exposure: 1.7,
  },
  sunset: DAYLIGHT_MOODS.sunset,
  dusk: DAYLIGHT_MOODS.dusk,
  night: DAYLIGHT_MOODS.night,
  dawn: DAYLIGHT_MOODS.dawn,
} satisfies Record<string, DaylightMood>;

export type TropicalDaylightMoodName = keyof typeof TROPICAL_DAYLIGHT_MOODS;

export interface WorldLightingPreset {
  id: WorldLightingPresetId;
  key: DaylightKey;
  shadow: readonly [x: number, z: number, reach: number];
  moods?: "savanna" | "tropical";
  shadowRadius?: number;
  bounce?: number;
  exposureScale?: number;
  envScale?: number;
  fogScale?: number;
  fill?: { sky: string; ground: string; power?: number };
  moonFill?: { sky: string; ground: string; share: number };
  indoors?: boolean;
  roomEnvIntensity?: number;
  roomProbe?: {
    position: readonly [number, number, number];
    sigma: number;
    far: number;
    bounces: number;
  };
}

export type WorldLightingPresetId =
  | "enclosure"
  | "enclosureHarsh"
  | "savanna"
  | "savannaHunt"
  | "wolfClearing"
  | "prehistoricCamp"
  | "homeEvening"
  | "tropicalBeach"
  | "mangroveRiver"
  | "scienceLab";

export const WORLD_LIGHTING_PRESETS: Record<WorldLightingPresetId, WorldLightingPreset> = {
  enclosure: {
    id: "enclosure",
    key: { t: 0, mood: "morning", az: 318, el: 26 },
    shadow: [-3.3, 0, 9],
    bounce: 0.17,
  },
  enclosureHarsh: {
    id: "enclosureHarsh",
    key: { t: 0, mood: "morning", az: 20, el: 50, power: 7.6, env: 0.52 },
    shadow: [-3, 0, 9],
    bounce: 0.17,
  },
  savanna: {
    id: "savanna",
    key: { t: 0, mood: "gold", az: 322, el: 24, turn: 250 },
    shadow: [0, -0.6, 6],
    bounce: 0.1,
  },
  savannaHunt: {
    id: "savannaHunt",
    key: {
      t: 0,
      mood: "gold",
      az: 18,
      el: 19,
      power: 7,
      env: 0.95,
      color: "#ffc98a",
      turn: 285,
      haze: "#d8cbaa",
      fog: 0.0034,
    },
    shadow: [-8.2, 0, 10.5],
    fill: { sky: "#8d7f62", ground: "#c79d6c", power: 1.7 },
  },
  wolfClearing: {
    id: "wolfClearing",
    key: {
      t: 0,
      mood: "night",
      az: 102,
      el: 46,
      power: 7.6,
      env: 1.9,
      turn: 200,
      fog: 0.032,
      haze: "#22344f",
    },
    shadow: [0, 0.8, 6.5],
    bounce: 0,
    fill: { sky: "#6d8bd0", ground: "#34456e", power: 3.3 },
  },
  prehistoricCamp: {
    id: "prehistoricCamp",
    key: {
      t: 0,
      mood: "night",
      az: 128,
      el: 48,
      power: 0.8,
      env: 1,
      gain: 0.5,
      turn: 200,
      fog: 0.012,
    },
    shadow: [0, 0, 9],
    bounce: 0,
  },
  homeEvening: {
    id: "homeEvening",
    key: {
      t: 0,
      mood: "night",
      az: 268,
      el: 24,
      disc: [108.5, 37.5],
      power: 0.06,
    },
    shadow: [-0.6, 0.6, 5],
    bounce: 0,
    indoors: true,
    roomEnvIntensity: 0.5,
    roomProbe: { position: [0.1, 1.25, 1.3], sigma: 0.01, far: 30, bounces: 2 },
  },
  tropicalBeach: {
    id: "tropicalBeach",
    moods: "tropical",
    key: { t: 0, mood: "day", az: 158, el: 40, turn: 58 },
    shadow: [-3.5, -9.4, 14],
    shadowRadius: 1.3,
    bounce: 1.15 / 6.4,
    fill: { sky: "#1c2126", ground: "#e8c99a" },
    moonFill: { sky: "#466fd0", ground: "#46587e", share: 0.72 },
  },
  mangroveRiver: {
    id: "mangroveRiver",
    moods: "tropical",
    key: { t: 0, mood: "day", az: 214, el: 47, lift: 1.22 },
    shadow: [-11.3, -58, 13],
    shadowRadius: 1.3,
    bounce: 1.2 / 6.4,
    exposureScale: 1.16,
    envScale: 0.85,
    fill: { sky: "#d3e2f5", ground: "#7a5c3c" },
    moonFill: { sky: "#466fd0", ground: "#46587e", share: 0.72 },
  },
  scienceLab: {
    id: "scienceLab",
    moods: "tropical",
    key: { t: 0, mood: "day", az: 148, el: 22, lift: 1.1, turn: 84 },
    shadow: [6.5, 0, 13],
    shadowRadius: 1.3,
    fogScale: 0,
    envScale: 0.3,
    indoors: true,
    roomEnvIntensity: 0.2,
    fill: { sky: "#eef1f4", ground: "#d6d3cc", power: 0.45 },
    moonFill: { sky: "#466fd0", ground: "#46587e", share: 0.72 },
    roomProbe: { position: [6.5, 1.4, 0], sigma: 0.01, far: 30, bounces: 2 },
  },
};

export interface ApplyWorldLightingOptions {
  lightingRig?: LightingRig;
  renderer?: THREE.WebGLRenderer;
  scene?: THREE.Scene;
  post?: {
    config?: { saturation?: number };
    setExposure?: (exposure: number) => void;
    tone?: { saturation: number };
  };
  sky?: DualHdriSkyHandle | null;
  roomEnv?: THREE.Texture | null;
  baseSaturation?: number;
  cloud?: number;
  drought?: number;
  shadow?: readonly [x: number, z: number, reach: number];
  shadowRadius?: number;
  envScale?: number;
  exposureScale?: number;
  fogScale?: number;
  day?: DaylightSample;
  ground?: {
    setShadowBounds?: (center: readonly [number, number, number] | THREE.Vector3, reach: number) => void;
    setDrought?: (value: number) => void;
  } | null;
  grass?: {
    setShadowBounds?: (center: readonly [number, number, number] | THREE.Vector3, reach: number) => void;
    setDrought?: (value: number) => void;
  } | null;
  foliage?: {
    setShadowBounds?: (center: readonly [number, number, number] | THREE.Vector3, reach: number) => void;
  } | null;
}

export interface AppliedWorldLighting {
  preset: WorldLightingPreset;
  day: DaylightSample;
  spec: SetLightSpec;
  shadowCenter: [number, number, number];
  shadowReach: number;
}

const baseSaturationCache = new WeakMap<object, number>();
const worldLightMoonSky = new THREE.Color();
const worldLightMoonGround = new THREE.Color();

export function applyWorldLighting(
  presetOrId: WorldLightingPresetId | WorldLightingPreset,
  opts: ApplyWorldLightingOptions = {},
): AppliedWorldLighting {
  const preset =
    typeof presetOrId === "string" ? WORLD_LIGHTING_PRESETS[presetOrId] : presetOrId;
  const moodTable = preset.moods === "tropical" ? TROPICAL_DAYLIGHT_MOODS : SAVANNA_DAYLIGHT_MOODS;
  const day = opts.day ?? createDaylightTrack([preset.key], moodTable).at(preset.key.t);
  const cloud = Math.min(1, Math.max(0, opts.cloud ?? 0));
  const drought = Math.min(1, Math.max(0, opts.drought ?? 0));
  const [sx, sz, reach] = opts.shadow ?? preset.shadow;
  const sun = day.key.power * (1 - 0.55 * cloud);
  const shadowCenter: [number, number, number] = [sx, 0, sz];
  const fogScale = opts.fogScale ?? preset.fogScale ?? 1;
  const exposureScale = opts.exposureScale ?? preset.exposureScale ?? 1;
  const envScale = opts.envScale ?? preset.envScale ?? 1;

  const spec: SetLightSpec = {
    key: {
      color: `#${day.key.color.getHexString()}`,
      intensity: sun,
      azimuth: day.key.azimuth,
      elevation: day.key.elevation,
      castShadow: true,
      shadowExtent: reach,
      shadowRadius: opts.shadowRadius ?? preset.shadowRadius ?? 1.5,
    },
    fog: {
      mode: "exp2",
      color: `#${day.fog.color.getHexString()}`,
      density: day.fog.density * fogScale,
    },
  };

  if (opts.lightingRig) {
    applySetLight(opts.lightingRig, spec, shadowCenter);
    const { hemisphere, ambient } = opts.lightingRig;
    hemisphere.color.set(preset.fill?.sky ?? "#1c2126");
    hemisphere.groundColor.set(preset.fill?.ground ?? "#bd9478");
    if (preset.moonFill) {
      hemisphere.color.lerp(worldLightMoonSky.set(preset.moonFill.sky), day.cool);
      hemisphere.groundColor.lerp(worldLightMoonGround.set(preset.moonFill.ground), day.cool);
    }
    if (preset.fill?.power !== undefined) {
      const indoorCoolScale =
        preset.indoors && preset.moods === "tropical"
          ? THREE.MathUtils.lerp(1, 0.15, day.cool)
          : 1;
      hemisphere.intensity = preset.fill.power * indoorCoolScale;
    } else if (preset.moonFill) {
      hemisphere.intensity =
        sun *
        THREE.MathUtils.lerp(preset.bounce ?? 0, preset.moonFill.share, day.cool) *
        day.fill;
    } else {
      hemisphere.intensity = sun * (preset.bounce ?? 0);
    }
    ambient.intensity = 0;
  }

  if (opts.post) {
    let baseSat = opts.baseSaturation;
    if (baseSat === undefined) {
      if (!baseSaturationCache.has(opts.post) && opts.post.config?.saturation !== undefined) {
        baseSaturationCache.set(opts.post, opts.post.config.saturation);
      }
      baseSat = baseSaturationCache.get(opts.post);
    }
    if (baseSat !== undefined) {
      const nextSat = baseSat + day.saturation;
      if (opts.post.config) opts.post.config.saturation = nextSat;
      if (opts.post.tone) opts.post.tone.saturation = nextSat;
    }
    opts.post.setExposure?.(day.exposure * exposureScale);
  }

  if (opts.sky && opts.scene) {
    opts.sky.set(
      opts.scene,
      { ...day.sky, cover: cloud },
      day.env * envScale * (1 - 0.35 * cloud),
    );
  }

  if (preset.indoors && opts.roomEnv && opts.scene) {
    const indoorEnvCoolScale =
      preset.moods === "tropical" ? THREE.MathUtils.lerp(1, 0.15, day.cool) : 1;
    opts.scene.environment = opts.roomEnv;
    opts.scene.environmentIntensity = (preset.roomEnvIntensity ?? 0.5) * indoorEnvCoolScale;
    opts.scene.environmentRotation.set(0, 0, 0);
  }
  if (preset.indoors && opts.renderer?.shadowMap) {
    opts.renderer.shadowMap.needsUpdate = true;
  }

  opts.ground?.setShadowBounds?.(shadowCenter, reach);
  opts.ground?.setDrought?.(drought);
  opts.grass?.setShadowBounds?.(shadowCenter, reach);
  opts.grass?.setDrought?.(drought);
  opts.foliage?.setShadowBounds?.(shadowCenter, reach);

  return { preset, day, spec, shadowCenter, shadowReach: reach };
}

export interface UnderwaterRigOptions {
  focus: readonly [number, number, number];
  waterY?: number;
  center?: readonly [number, number];
  radii?: readonly [number, number];
  isInside?: (x: number, z: number) => boolean;
  murkColor?: THREE.ColorRepresentation;
  fogDensity?: number;
  undersideColor?: THREE.ColorRepresentation;
  shaftColor?: THREE.ColorRepresentation;
  shaftCount?: number;
  siltCount?: number;
  seed?: number;
}

export interface UnderwaterRigHandle {
  group: THREE.Group;
  fog: THREE.FogExp2;
  update: (
    t: number,
    camera: THREE.Camera,
    scene: THREE.Scene,
    aboveWater?: {
      background?: THREE.Color | THREE.Texture | null;
      fog?: THREE.Fog | THREE.FogExp2 | null;
    },
  ) => boolean;
  dispose: () => void;
}

function buildWorleyCausticTexture(size = 128, cells = 32, seed = 7): THREE.DataTexture {
  const rand = mulberry32(seed);
  const pts = Array.from({ length: cells }, () => [rand() * size, rand() * size] as const);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let d1 = 1e9;
      let d2 = 1e9;
      for (const [px, py] of pts) {
        for (const ox of [-size, 0, size]) {
          for (const oy of [-size, 0, size]) {
            const d = Math.hypot(x - px - ox, y - py - oy);
            if (d < d1) {
              d2 = d1;
              d1 = d;
            } else if (d < d2) {
              d2 = d;
            }
          }
        }
      }
      const edge = Math.exp(-(d2 - d1) * 0.25);
      const v = Math.round(255 * (0.9 + 0.1 * edge));
      const i = (y * size + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function buildShaftAlphaTexture(): THREE.DataTexture {
  const w = 32;
  const h = 128;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const down = 1 - y / (h - 1);
    for (let x = 0; x < w; x++) {
      const across = Math.sin((x / (w - 1)) * Math.PI) ** 2;
      const a = Math.round(255 * across * down);
      const i = (y * w + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = a;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createUnderwaterRig(opts: UnderwaterRigOptions): UnderwaterRigHandle {
  const waterY = opts.waterY ?? 0;
  const rx = opts.radii?.[0] ?? 18;
  const rz = opts.radii?.[1] ?? 18;
  const cx = opts.center?.[0] ?? opts.focus[0];
  const cz = opts.center?.[1] ?? opts.focus[2];
  const seed = opts.seed ?? 7;
  const murkColor = new THREE.Color(opts.murkColor ?? "#2b4638");
  const isInside =
    opts.isInside ??
    ((x: number, z: number) => ((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2 <= 1);

  const group = new THREE.Group();
  group.name = "UnderwaterRig";

  const ripples = buildWorleyCausticTexture(128, 32, seed);
  ripples.repeat.set(Math.max(4, rx * 0.7), Math.max(4, rz * 0.7));
  const undersideGeo = new THREE.PlaneGeometry(rx * 2.3, rz * 2.3);
  undersideGeo.rotateX(-Math.PI / 2);
  const undersideMat = new THREE.MeshBasicMaterial({
    map: ripples,
    color: opts.undersideColor ?? "#88ad95",
    side: THREE.BackSide,
  });
  const underside = new THREE.Mesh(undersideGeo, undersideMat);
  underside.name = "WaterUnderside";
  underside.position.set(cx, waterY - 0.004, cz);
  group.add(underside);

  const shaftTex = buildShaftAlphaTexture();
  const shafts = new THREE.Group();
  shafts.name = "SunShafts";
  const shaftCount = Math.max(0, Math.round(opts.shaftCount ?? 9));
  const shaftGeos: THREE.BufferGeometry[] = [];
  const shaftMats: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < shaftCount; i++) {
    const w = 0.25 + 0.35 * ((i * 0.618) % 1);
    const geo = new THREE.PlaneGeometry(w, 3.2);
    geo.translate(0, -1.6, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: opts.shaftColor ?? "#d6ecd0",
      map: shaftTex,
      transparent: true,
      opacity: 0.05,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const shaft = new THREE.Mesh(geo, mat);
    shaft.position.set(
      opts.focus[0] - 2.5 + ((i * 1.37) % 5),
      waterY,
      opts.focus[2] - 2 + ((i * 2.11) % 4),
    );
    shaft.rotation.set(0, i * 0.7, -0.35);
    shaftGeos.push(geo);
    shaftMats.push(mat);
    shafts.add(shaft);
  }
  group.add(shafts);

  const silt = createParticleField({
    preset: "marine-snow",
    count: Math.max(16, Math.round(opts.siltCount ?? 260)),
    bounds: [6, 3, 6],
    origin: [opts.focus[0], opts.focus[1], opts.focus[2]],
    opacity: 0.4,
    seed: seed + 4,
  });
  silt.mesh.name = "UnderwaterSilt";
  group.add(silt.mesh);

  const fog = new THREE.FogExp2(murkColor, Math.max(0.001, opts.fogDensity ?? 0.2));
  const camPos = new THREE.Vector3();
  let disposed = false;

  return {
    group,
    fog,
    update(t, camera, scene, aboveWater) {
      if (disposed) return false;
      camera.updateWorldMatrix(true, false);
      camera.getWorldPosition(camPos);
      const under = camPos.y < waterY && isInside(camPos.x, camPos.z);
      group.visible = under;
      if (!under) {
        if (aboveWater && "background" in aboveWater) scene.background = aboveWater.background ?? null;
        if (aboveWater && "fog" in aboveWater) scene.fog = aboveWater.fog ?? null;
        return false;
      }
      scene.background = murkColor;
      scene.fog = fog;
      const safeT = Number.isFinite(t) ? t : 0;
      ripples.offset.set(safeT * 0.03, safeT * 0.021);
      for (let i = 0; i < shaftMats.length; i++) {
        shaftMats[i]!.opacity = 0.018 + 0.012 * Math.sin(safeT * 0.9 + i * 1.7);
      }
      silt.update(safeT, camera);
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      undersideGeo.dispose();
      undersideMat.dispose();
      ripples.dispose();
      shaftTex.dispose();
      for (const g of shaftGeos) g.dispose();
      for (const m of shaftMats) m.dispose();
      silt.dispose();
    },
  };
}

export interface MacroCountrysideOptions {
  meadow?: { x0: number; x1: number; z0: number; z1: number; fade: number };
  rowHeight?: number;
  rows?: number;
  angleRad?: number;
  seed?: number;
  hedgeColor?: THREE.ColorRepresentation;
}

export interface MacroCountrysideHandle {
  uniforms: {
    uFarmShift: { value: number[] };
    uFarmWidth: { value: number[] };
  };
  glsl: string;
  apply: <T extends THREE.MeshStandardMaterial>(material: T) => T;
}

export function createMacroCountryside(
  opts: MacroCountrysideOptions = {},
): MacroCountrysideHandle {
  const meadow = opts.meadow ?? { x0: -45, x1: 135, z0: -35, z1: 32, fade: 25 };
  const rowHeight = Math.max(5, opts.rowHeight ?? 75);
  const halfRows = Math.max(2, Math.round(opts.rows ?? 12));
  const totalRows = halfRows * 2;
  const angle = opts.angleRad ?? 0.2423;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const rand = mulberry32(opts.seed ?? 19);
  const shifts: number[] = [];
  const widths: number[] = [];
  for (let i = 0; i < totalRows; i++) {
    shifts.push(50 * rand());
    widths.push(60 + 50 * rand());
  }
  const hedge = new THREE.Color(opts.hedgeColor ?? new THREE.Color(0.22, 0.32, 0.16));
  const uniforms = {
    uFarmShift: { value: shifts },
    uFarmWidth: { value: widths },
  };
  const glsl = `uniform float uFarmShift[${totalRows}];
uniform float uFarmWidth[${totalRows}];
uint farmPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float farmHash12(vec2 p) {
  ivec2 q = ivec2(floor(p));
  uint h = farmPcg(uint(q.x) + farmPcg(uint(q.y) + 1013904223u));
  return float(h >> 8u) * (1.0 / 16777216.0);
}
vec3 farmTint(vec2 p) {
  vec2 q = vec2(${cosA.toFixed(6)} * p.x + ${sinA.toFixed(6)} * p.y, -${sinA.toFixed(6)} * p.x + ${cosA.toFixed(6)} * p.y);
  float row = floor(q.y / ${rowHeight.toFixed(1)});
  int r = int(clamp(row + ${halfRows.toFixed(1)}, 0.0, ${(totalRows - 1).toFixed(1)}));
  vec2 size = vec2(uFarmWidth[r], ${rowHeight.toFixed(1)});
  q.x -= uFarmShift[r];
  vec2 cell = floor(q / size);
  vec2 f = q - cell * size;
  float edge = min(min(f.x, size.x - f.x), min(f.y, size.y - f.y));
  float h = farmHash12(cell + vec2(17.0, row * 7.0));
  vec3 tint = h < 0.35 ? vec3(0.8, 0.9, 0.55) : h < 0.6 ? vec3(0.52, 0.64, 0.36) : h < 0.82 ? vec3(1.05, 0.95, 0.58) : vec3(0.78, 0.64, 0.46);
  float along = farmHash12(cell + vec2(5.0, 5.0)) < 0.5 ? f.x : f.y;
  tint *= 0.92 + 0.08 * step(0.5, fract(along / 9.0));
  return mix(tint, vec3(${hedge.r.toFixed(4)}, ${hedge.g.toFixed(4)}, ${hedge.b.toFixed(4)}), 1.0 - smoothstep(1.2, 3.0, edge));
}
float farmWeight(vec2 p) {
  vec2 o = max(vec2(${meadow.x0.toFixed(1)}, ${meadow.z0.toFixed(1)}) - p, p - vec2(${meadow.x1.toFixed(1)}, ${meadow.z1.toFixed(1)}));
  return smoothstep(0.0, ${Math.max(0.1, meadow.fade).toFixed(1)}, max(o.x, o.y));
}`;

  const cacheKey = [
    "film-stage-macro-countryside",
    totalRows,
    rowHeight.toFixed(1),
    angle.toFixed(6),
    meadow.x0.toFixed(1),
    meadow.x1.toFixed(1),
    meadow.z0.toFixed(1),
    meadow.z1.toFixed(1),
    Math.max(0.1, meadow.fade).toFixed(1),
    hedge.r.toFixed(4),
    hedge.g.toFixed(4),
    hedge.b.toFixed(4),
  ].join(":");

  return {
    uniforms,
    glsl,
    apply<T extends THREE.MeshStandardMaterial>(material: T): T {
      patchShader(material, cacheKey, (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = swapChunk(
          swapChunk(
            shader.vertexShader,
            "#include <common>",
            "#include <common>\nvarying vec2 vFarmWorldXZ;",
          ),
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvFarmWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;",
        );
        shader.fragmentShader = swapChunk(
          swapChunk(
            shader.fragmentShader,
            "#include <common>",
            `#include <common>\nvarying vec2 vFarmWorldXZ;\n${glsl}`,
          ),
          "#include <map_fragment>",
          `#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(1.0), farmTint(vFarmWorldXZ), farmWeight(vFarmWorldXZ));`,
        );
      });
      return material;
    },
  };
}

export const roundTip =
  (from: number) =>
  (u: number): number =>
    u <= from ? 1 : Math.sqrt(Math.max(0, 1 - ((u - from) / Math.max(1e-6, 1 - from)) ** 2));

export function createTaperedTube(
  curve: THREE.Curve<THREE.Vector3>,
  rings: number,
  sides: number,
  radius: number,
  girth: (u: number) => number,
): THREE.TubeGeometry {
  const safeRings = Math.max(2, Math.round(rings));
  const safeSides = Math.max(3, Math.round(sides));
  const tube = new THREE.TubeGeometry(curve, safeRings, Math.max(1e-4, radius), safeSides);
  const at = tube.getAttribute("position") as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i <= safeRings; i++) {
    const u = i / safeRings;
    const middle = curve.getPointAt(u);
    const scale = Math.max(0, girth(u));
    for (let k = 0; k <= safeSides; k++) {
      const n = i * (safeSides + 1) + k;
      p.fromBufferAttribute(at, n).sub(middle).multiplyScalar(scale).add(middle);
      at.setXYZ(n, p.x, p.y, p.z);
    }
  }
  tube.computeVertexNormals();
  return tube;
}

function vegFbm(x: number, y: number, seed = 0, octaves = 3): number {
  const hash = (ix: number, iy: number) => {
    const s = Math.sin((ix + seed * 13.7) * 127.1 + (iy - seed * 7.3) * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  let sum = 0;
  let amp = 0.5;
  let px = x;
  let py = y;
  for (let o = 0; o < octaves; o++) {
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const fx = px - ix;
    const fy = py - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy);
    const b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1);
    const d = hash(ix + 1, iy + 1);
    sum += amp * ((a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy);
    px *= 2.02;
    py *= 2.02;
    amp *= 0.5;
  }
  return sum;
}

function makeVegCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  srgb = true,
): THREE.Texture {
  const canvas = createCanvas(width, height) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx) draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function makeLeafAtlasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.Texture {
  const canvas = makeVegCanvasTexture(size, size, draw);
  const pixels = extractRgbaPixels(canvas, 0, 1);
  if (!pixels) return canvas;
  const atlas = new THREE.DataTexture(new Uint8Array(pixels.data.buffer), size, size);
  copyTextureSamplingMetadata(canvas, atlas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.flipY = true;
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  canvas.dispose();
  return atlas;
}

interface VegTextureLease {
  texture: THREE.Texture;
  release: () => void;
}

const vegTextureCache = new Map<string, { tex: THREE.Texture; refs: number }>();

function acquireVegTexture(key: string, build: () => THREE.Texture): VegTextureLease {
  let cached = vegTextureCache.get(key);
  if (cached) {
    cached.refs++;
  } else {
    const tex = build();
    tex.userData = { ...tex.userData, shared: true };
    cached = { tex, refs: 1 };
    vegTextureCache.set(key, cached);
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
        if (vegTextureCache.get(key) === entry) vegTextureCache.delete(key);
        entry.tex.dispose();
      }
    },
  };
}

function buildDefaultBarkTexture(seed = 11): VegTextureLease {
  return acquireVegTexture(`bark:${seed}`, () => {
    const tex = makeVegCanvasTexture(
      128,
      128,
      (ctx, w, h) => {
        const rand = mulberry32(seed);
        ctx.fillStyle = "#6c5d4c";
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 420; i++) {
          const x = rand() * w;
          const y = rand() * h;
          const bw = 1 + rand() * 3;
          const bh = 8 + rand() * 24;
          const shade = Math.round(70 + rand() * 65);
          ctx.fillStyle = `rgb(${shade + 12},${shade},${shade - 12})`;
          ctx.fillRect(x, y, bw, bh);
        }
      },
      true,
    );
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  });
}

function buildAcaciaFrondTexture(crown: "umbrella" | "dome"): VegTextureLease {
  return acquireVegTexture(`acacia:${crown}`, () =>
    makeLeafAtlasTexture(
      512,
      (pen, size) => {
        pen.clearRect(0, 0, size, size);
        const next = mulberry32(crown === "dome" ? 17 : 91);
        const half = size / 2;
        for (let cell = 0; cell < 4; cell++) {
          pen.save();
          pen.beginPath();
          pen.rect((cell % 2) * half + 2, Math.floor(cell / 2) * half + 2, half - 4, half - 4);
          pen.clip();
          pen.translate((cell % 2) * half + half / 2, Math.floor(cell / 2) * half + half / 2);
          if (crown === "dome") {
            for (let i = 0; i < 58; i++) {
              const way = next() * Math.PI * 2;
              const out = Math.sqrt(next()) * half * 0.36;
              const long = half * (0.13 + 0.07 * next());
              const g = 88 + next() * 44;
              pen.save();
              pen.translate(Math.cos(way) * out, Math.sin(way) * out);
              pen.rotate(way + (next() - 0.5) * 1.7);
              pen.fillStyle = `rgb(${Math.round(g * 0.72)},${Math.round(g)},${Math.round(g * 0.42)})`;
              pen.beginPath();
              pen.moveTo(0, 0);
              pen.quadraticCurveTo(long * 0.4, -long * 0.42, long, 0);
              pen.quadraticCurveTo(long * 0.4, long * 0.42, 0, 0);
              pen.fill();
              pen.restore();
            }
          } else {
            for (let t = 0; t < 5; t++) {
              const way = (t / 5) * Math.PI * 2 + next();
              pen.strokeStyle = "#5d5032";
              pen.lineWidth = 2;
              pen.beginPath();
              pen.moveTo(0, 0);
              pen.lineTo(Math.cos(way) * half * 0.42, Math.sin(way) * half * 0.42);
              pen.stroke();
              for (let f = 0; f < 16; f++) {
                const s = (0.04 + 0.42 * next()) * half;
                const x = Math.cos(way) * s * 0.9;
                const y = Math.sin(way) * s * 0.9;
                const a = way + (next() < 0.5 ? 1 : -1) * (0.5 + next() * 0.9);
                const long = half * (0.06 + 0.045 * next());
                const g = 92 + next() * 46;
                pen.fillStyle = `rgb(${Math.round(g * 0.88)},${Math.round(g * 1.06)},${Math.round(g * 0.4)})`;
                for (let k = 0; k < 8; k++) {
                  const u = k / 7;
                  const px = x + Math.cos(a) * long * u;
                  const py = y + Math.sin(a) * long * u;
                  const l = 5 * (1 - 0.55 * Math.abs(u - 0.4));
                  pen.beginPath();
                  pen.ellipse(px, py, l, l * 0.35, a + 1.2, 0, Math.PI * 2);
                  pen.fill();
                }
              }
            }
          }
          pen.restore();
        }
      },
    ),
  );
}

function buildSpruceNeedleTexture(): VegTextureLease {
  return acquireVegTexture("spruce:needle", () =>
    makeLeafAtlasTexture(
      512,
      (pen, size) => {
        pen.clearRect(0, 0, size, size);
        const rand = mulberry32(43);
        for (let sheet = 0; sheet < 2; sheet++) {
          const y0 = sheet * 200 + 20;
          const y1 = sheet * 200 + 180;
          const yc = (y0 + y1) * 0.5;
          pen.strokeStyle = "#4d3c2b";
          pen.lineWidth = 4;
          pen.beginPath();
          pen.moveTo(10, yc);
          pen.lineTo(size - 20, yc);
          pen.stroke();
          for (let i = 0; i < 160; i++) {
            const u = i / 160;
            const x = 16 + u * (size - 40);
            const side = i % 2 === 0 ? 1 : -1;
            const len = (24 + rand() * 34) * (1 - 0.45 * u);
            const ang = side * (0.55 + rand() * 0.45);
            const g = Math.round(78 + rand() * 42);
            pen.strokeStyle = `rgb(${Math.round(g * 0.6)},${g},${Math.round(g * 0.52)})`;
            pen.lineWidth = 2.2;
            pen.beginPath();
            pen.moveTo(x, yc);
            pen.lineTo(x + Math.cos(ang) * len, yc + Math.sin(ang) * len);
            pen.stroke();
          }
        }
        for (let slot = 0; slot < 4; slot++) {
          const cx = slot * 128 + 64;
          for (let i = 0; i < 40; i++) {
            const g = Math.round(72 + rand() * 44);
            pen.strokeStyle = `rgb(${Math.round(g * 0.6)},${g},${Math.round(g * 0.52)})`;
            pen.lineWidth = 2;
            pen.beginPath();
            pen.moveTo(cx + (rand() - 0.5) * 18, 405);
            pen.lineTo(cx + (rand() - 0.5) * 44, 498);
            pen.stroke();
          }
        }
      },
    ),
  );
}

export interface AcaciaTreeOptions {
  height?: number;
  reach?: number;
  trunk?: number;
  seed?: number;
  crown?: "umbrella" | "dome";
  lod?: 0 | 1 | 2;
  barkMap?: THREE.Texture | null;
  barkNormalMap?: THREE.Texture | null;
  leafMap?: THREE.Texture | null;
  name?: string;
}

export interface ProceduralTreeHandle {
  group: THREE.Group;
  trunkGeometry: THREE.BufferGeometry;
  leafGeometry: THREE.BufferGeometry;
  wood: FoliageMaterialHandle;
  leaf: FoliageMaterialHandle;
  update: (t: number, wind?: number) => void;
  dispose: () => void;
}

export function createAcaciaTree(opts: AcaciaTreeOptions = {}): ProceduralTreeHandle {
  const height = Math.max(1.5, opts.height ?? 7.5);
  const reach = Math.max(0.8, opts.reach ?? 4.8);
  const trunkH = Math.min(height * 0.8, Math.max(0.5, opts.trunk ?? height * 0.48));
  const seed = opts.seed ?? 19;
  const crown = opts.crown ?? "umbrella";
  const lod = opts.lod ?? 0;

  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const next = mulberry32(seed);
  const goals: THREE.Vector3[] = [];
  while (goals.length < 700) {
    const a = next() * Math.PI * 2;
    const r = Math.sqrt(next());
    const lobe = 0.72 + 0.28 * vegFbm(Math.cos(a) * 1.6 + seed, Math.sin(a) * 1.6, seed, 2) * 2;
    const x = Math.cos(a) * r * reach * lobe;
    const z = Math.sin(a) * r * reach * lobe;
    if (crown === "dome") {
      const up = 1 - 2 * next();
      const ring = Math.sqrt(1 - up * up);
      const shell = 0.55 + 0.45 * Math.sqrt(next());
      goals.push(
        V(
          Math.cos(a) * ring * reach * lobe * shell,
          trunkH + (height - trunkH) * (0.5 + 0.5 * up * shell),
          Math.sin(a) * ring * reach * lobe * shell,
        ),
      );
      continue;
    }
    const tier = height * (1 - 0.17 * r * r) + vegFbm(x * 0.5 + seed, z * 0.5, seed, 2) * 1.3;
    if (r > 0.2 && vegFbm(x * 0.62 + seed * 3, z * 0.62 + 9, seed, 2) < 0.28) continue;
    goals.push(V(x, tier - next() * 0.5, z));
  }

  const STEP = 0.24;
  interface BranchNode {
    at: THREE.Vector3;
    parent: number;
    kids: number;
    load: number;
  }
  const nodes: BranchNode[] = [{ at: V(), parent: -1, kids: 0, load: 0 }];
  const lean = V((next() - 0.5) * 0.3, 1, (next() - 0.5) * 0.3).normalize();
  while (nodes[nodes.length - 1]!.at.y < trunkH) {
    const p = nodes[nodes.length - 1]!;
    nodes.push({
      at: p.at.clone().addScaledVector(lean, STEP).add(V((next() - 0.5) * 0.06, 0, (next() - 0.5) * 0.06)),
      parent: nodes.length - 1,
      kids: 0,
      load: 0,
    });
    p.kids = 1;
  }
  const top = nodes.length - 1;
  const leaders = 3 + Math.floor(next() * 2);
  const spin = next() * Math.PI * 2;
  for (let k = 0; k < leaders; k++) {
    const way = spin + ((k + (next() - 0.5) * 0.5) / leaders) * Math.PI * 2;
    const tilt = 0.45 + next() * 0.45;
    let from = Math.max(0, top - (k % 2 ? 1 + Math.floor(next() * 2) : 0));
    const rise = height * (0.5 + 0.14 * next());
    while (nodes[from]!.at.y < rise) {
      const p = nodes[from]!;
      const along = V(Math.cos(way) * Math.sin(tilt), Math.cos(tilt), Math.sin(way) * Math.sin(tilt))
        .add(V((next() - 0.5) * 0.5, 0, (next() - 0.5) * 0.5))
        .normalize();
      nodes.push({ at: p.at.clone().addScaledVector(along, STEP), parent: from, kids: 0, load: 0 });
      p.kids++;
      from = nodes.length - 1;
    }
  }
  let open = goals.slice();
  for (let round = 0; round < 110 && open.length; round++) {
    const pull = new Map<number, THREE.Vector3>();
    for (const g of open) {
      let best = -1;
      let near = Infinity;
      for (let i = Math.max(0, Math.floor(trunkH / STEP) - 1); i < nodes.length; i++) {
        const d = nodes[i]!.at.distanceToSquared(g);
        if (d < near) {
          near = d;
          best = i;
        }
      }
      if (best >= 0) {
        (pull.get(best) ?? pull.set(best, V()).get(best)!).add(g.clone().sub(nodes[best]!.at).normalize());
      }
    }
    if (pull.size === 0) break;
    for (const [i, way] of pull) {
      const from = nodes[i]!;
      if (from.kids > 2) continue;
      const along = from.parent >= 0 ? from.at.clone().sub(nodes[from.parent]!.at).normalize() : V(0, 1, 0);
      way
        .normalize()
        .addScaledVector(along, 0.55)
        .add(V((next() - 0.5) * 0.5, (next() - 0.35) * 0.4, (next() - 0.5) * 0.5))
        .normalize();
      nodes.push({ at: from.at.clone().addScaledVector(way, STEP), parent: i, kids: 0, load: 0 });
      from.kids++;
    }
    const added = nodes.slice(-pull.size);
    open = open.filter((g) => added.every((n) => n.at.distanceToSquared(g) > 0.2));
  }
  for (let i = nodes.length - 1; i > 0; i--) {
    const n = nodes[i]!;
    if (!n.kids) n.load = 1;
    nodes[n.parent]!.load += n.load;
  }

  const lodSpec = [
    { sides: 10, least: 0.007, share: 1, size: 1 },
    { sides: 6, least: 0.007, share: 0.8, size: 1.08 },
    { sides: 4, least: 0.015, share: 0.3, size: 1.75 },
  ][lod]!;

  const most = Math.max(1, nodes[0]!.load);
  const thick = 0.031 * height;
  const girth = (load: number) => Math.max(0.006, thick * Math.pow(Math.max(1, load) / most, 0.43));
  const children = nodes.map(() => [] as number[]);
  nodes.forEach((n, i) => {
    if (n.parent >= 0) children[n.parent]!.push(i);
  });
  const limbParts: THREE.BufferGeometry[] = [];
  const starts: [number, number][] = [[-1, 0]];
  while (starts.length) {
    const [from, first] = starts.pop()!;
    const chain = from >= 0 ? [from, first] : [first];
    let idx = first;
    while (children[idx]!.length) {
      const kids = children[idx]!.slice().sort((a, b) => nodes[b]!.load - nodes[a]!.load);
      for (const k of kids.slice(1)) starts.push([idx, k]);
      idx = kids[0]!;
      chain.push(idx);
    }
    const line = chain.filter((n) => girth(nodes[n]!.load) >= lodSpec.least);
    if (line.length < 2) continue;
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const indices: number[] = [];
    let side = V(1, 0, 0);
    let run = 0;
    line.forEach((n, k) => {
      const a = nodes[line[Math.max(0, k - 1)]!]!.at;
      const b = nodes[line[Math.min(line.length - 1, k + 1)]!]!.at;
      const t = b.clone().sub(a).normalize();
      side = side.clone().addScaledVector(t, -side.dot(t));
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
      else side.normalize();
      const up = t.clone().cross(side);
      let r = girth(nodes[k === 0 && from >= 0 ? line[1]! : n]!.load);
      if (line.length > 2) r *= Math.min(1, 0.12 + (0.88 * (line.length - 1 - k)) / 3);
      if (from >= 0 && k < 3) r *= [1.45, 1.22, 1.06][k]!;
      if (from < 0) r *= 1 + 0.75 * Math.exp(-nodes[n]!.at.y * 3.2);
      if (k) run += nodes[n]!.at.distanceTo(nodes[line[k - 1]!]!.at);
      for (let s = 0; s <= lodSpec.sides; s++) {
        const q = (s / lodSpec.sides) * Math.PI * 2;
        const flute = from < 0 ? 1 + 0.12 * Math.sin(q * 3 + 1) * Math.exp(-nodes[n]!.at.y * 0.7) : 1;
        const d = side.clone().multiplyScalar(Math.cos(q)).addScaledVector(up, Math.sin(q));
        const p = nodes[n]!.at.clone().addScaledVector(d, r * flute);
        if (crown === "umbrella") {
          p.y -= 0.24 * (1 - THREE.MathUtils.smoothstep(nodes[n]!.load / most, 0.004, 0.03));
        }
        pos.push(p.x, p.y, p.z);
        nor.push(d.x, d.y, d.z);
        uv.push((s / lodSpec.sides) * Math.max(1, Math.round(r * 6.28 * 1.4)), run * 0.8);
        const shade =
          THREE.MathUtils.lerp(0.5, 1, THREE.MathUtils.smoothstep(nodes[n]!.at.y, 0, 0.5)) *
          THREE.MathUtils.lerp(1, 0.55, THREE.MathUtils.smoothstep(nodes[n]!.at.y, nodes[0]!.at.y + 3.2, 5.5));
        col.push(shade, shade, shade);
      }
      if (k) {
        for (let s = 0; s < lodSpec.sides; s++) {
          const o = (k - 1) * (lodSpec.sides + 1) + s;
          const u = o + lodSpec.sides + 1;
          indices.push(o, u, o + 1, o + 1, u, u + 1);
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(indices);
    limbParts.push(g);
  }
  const trunkGeometry = mergeGeometries(limbParts) ?? new THREE.BufferGeometry();
  for (const p of limbParts) p.dispose();

  const leafPos: number[] = [];
  const leafNor: number[] = [];
  const leafUv: number[] = [];
  const leafCol: number[] = [];
  const leafIdx: number[] = [];
  const leafRand = mulberry32(seed + 5);
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const tips = nodes.filter((n) => n.load <= Math.max(2, most * 0.006) && n.at.y > trunkH + 0.5);
  for (const n of tips) {
    const here = (crown === "dome" ? 30 : 12) * lodSpec.share;
    const count = Math.floor(here) + (leafRand() < here % 1 ? 1 : 0);
    for (let c = 0; c < count; c++) {
      const at = n.at.clone().add(V((leafRand() - 0.5) * 0.7, (leafRand() - 0.25) * 0.34, (leafRand() - 0.5) * 0.7));
      const w = (0.24 + 0.2 * leafRand()) * lodSpec.size * (crown === "dome" ? 0.72 : 1);
      q.setFromEuler(e.set((leafRand() - 0.5) * 1.1, leafRand() * Math.PI * 2, (leafRand() - 0.5) * 1.1));
      const cell = Math.floor(leafRand() * 4);
      const flat = V(at.x / reach, 0, at.z / reach).multiplyScalar(0.55);
      const normal = V(0, 1, 0)
        .applyQuaternion(q)
        .multiplyScalar(0.35)
        .add(flat)
        .add(V(0, 0.75 + (at.y - n.at.y) * 1.4, 0))
        .normalize();
      const roof = height * (1 - 0.17 * (Math.hypot(at.x, at.z) / reach) ** 2);
      let openVal = THREE.MathUtils.clamp(0.45 + (at.y - roof + 0.55) * 0.75, 0.22, 1);
      if (crown === "dome") {
        const middle = V(
          at.x / reach,
          (2 * (at.y - trunkH)) / Math.max(0.5, height - trunkH) - 1,
          at.z / reach,
        );
        openVal = THREE.MathUtils.clamp(0.1 + middle.length() ** 2 * 0.9, 0.2, 1);
        normal.multiplyScalar(0.35).add(middle.normalize()).normalize();
      }
      const base = leafPos.length / 3;
      for (const [x, z] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        const p = V(x * w, -0.12 * w * (x * x + z * z - 1), z * w).applyQuaternion(q).add(at);
        leafPos.push(p.x, p.y, p.z);
        leafNor.push(normal.x, normal.y, normal.z);
        leafUv.push(((cell % 2) + (x + 1) / 2) / 2, (Math.floor(cell / 2) + (z + 1) / 2) / 2);
        leafCol.push(openVal, openVal, openVal);
      }
      leafIdx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  const leafGeometry = new THREE.BufferGeometry();
  leafGeometry.setAttribute("position", new THREE.Float32BufferAttribute(leafPos, 3));
  leafGeometry.setAttribute("normal", new THREE.Float32BufferAttribute(leafNor, 3));
  leafGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(leafUv, 2));
  leafGeometry.setAttribute("color", new THREE.Float32BufferAttribute(leafCol, 3));
  leafGeometry.setIndex(leafIdx);
  leafGeometry.computeBoundingSphere();

  let ownedBark: VegTextureLease | null = null;
  let ownedLeaf: VegTextureLease | null = null;
  let wood: FoliageMaterialHandle | null = null;
  let leaf: FoliageMaterialHandle | null = null;
  try {
    ownedBark = opts.barkMap ? null : buildDefaultBarkTexture(seed);
    ownedLeaf = opts.leafMap ? null : buildAcaciaFrondTexture(crown);
    wood = createFoliageMaterial({
      name: `${opts.name ?? "acacia"}-bark`,
      map: opts.barkMap ?? ownedBark?.texture ?? null,
      normalMap: opts.barkNormalMap ?? null,
      height: height * 3,
      tint: "#a89b88",
      gain: 1.6,
      roughness: 0.92,
      shaded: true,
    });
    leaf = createFoliageMaterial({
      name: `${opts.name ?? "acacia"}-leaf`,
      map: opts.leafMap ?? ownedLeaf?.texture ?? null,
      height: height * 2,
      flutter: 0.01,
      shaded: true,
      leaf: {
        tint: crown === "dome" ? "#93a083" : "#bccf8c",
        gain: crown === "dome" ? 0.72 : 0.95,
        through: crown === "dome" ? "#8c9a72" : "#c9c24a",
        throughGain: crown === "dome" ? 1 : 2.2,
        roughness: 0.6,
        varied: 0.35,
      },
    });
  } catch (err) {
    trunkGeometry.dispose();
    leafGeometry.dispose();
    wood?.dispose();
    leaf?.dispose();
    ownedBark?.release();
    ownedLeaf?.release();
    throw err;
  }

  const trunkMesh = new THREE.Mesh(trunkGeometry, wood.material);
  trunkMesh.name = `${opts.name ?? "acacia"}-trunk`;
  trunkMesh.customDepthMaterial = wood.depth;
  trunkMesh.castShadow = trunkMesh.receiveShadow = true;

  const leafMesh = new THREE.Mesh(leafGeometry, leaf.material);
  leafMesh.name = `${opts.name ?? "acacia"}-crown`;
  leafMesh.customDepthMaterial = leaf.depth;
  leafMesh.castShadow = leafMesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = opts.name ?? "AcaciaTree";
  group.add(trunkMesh, leafMesh);

  let disposed = false;
  return {
    group,
    trunkGeometry,
    leafGeometry,
    wood,
    leaf,
    update(t, wind) {
      wood.update(t, wind);
      leaf.update(t, wind);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      trunkGeometry.dispose();
      leafGeometry.dispose();
      wood.dispose();
      leaf.dispose();
      ownedBark?.release();
      ownedLeaf?.release();
    },
  };
}

export type BarkInput =
  | THREE.MeshStandardMaterial
  | { map?: THREE.Texture | null; normalMap?: THREE.Texture | null }
  | null
  | undefined;

export type SpeciesHandle = Species & {
  wood: FoliageMaterialHandle;
  leaf: FoliageMaterialHandle;
  update: (t: number, wind?: number) => void;
  dispose: () => void;
};

export interface AcaciaSpeciesOptions {
  height?: number;
  reach?: number;
  trunk?: number;
  seed?: number;
  crown?: "umbrella" | "dome";
  bark?: BarkInput;
  barkMap?: THREE.Texture | null;
  barkNormalMap?: THREE.Texture | null;
  leafMap?: THREE.Texture | null;
  mute?: number;
  exactAlpha?: boolean;
  sharedUniforms?: FoliageMaterialOptions["sharedUniforms"];
  name?: string;
}

export interface GardenTreeSpeciesOptions {
  leafGain?: number;
  height?: number;
  reach?: number;
  trunk?: number;
  seed?: number;
  bark?: BarkInput;
  barkMap?: THREE.Texture | null;
  barkNormalMap?: THREE.Texture | null;
  leafMap?: THREE.Texture | null;
  mute?: number;
  exactAlpha?: boolean;
  sharedUniforms?: FoliageMaterialOptions["sharedUniforms"];
  name?: string;
}

function resolveBarkMaps(
  bark: BarkInput,
  barkMap: THREE.Texture | null | undefined,
  barkNormalMap: THREE.Texture | null | undefined,
  fallbackSeed: number,
): { map: THREE.Texture; normalMap: THREE.Texture | null; ownedBark: VegTextureLease | null } {
  const fromMat = bark instanceof THREE.MeshStandardMaterial ? bark : null;
  const fromObj = !fromMat && bark && typeof bark === "object" ? bark : null;
  const map = fromMat?.map ?? fromObj?.map ?? barkMap ?? null;
  const normalMap = fromMat?.normalMap ?? fromObj?.normalMap ?? barkNormalMap ?? null;
  if (map) return { map, normalMap, ownedBark: null };
  const ownedBark = buildDefaultBarkTexture(fallbackSeed);
  return { map: ownedBark.texture, normalMap, ownedBark };
}

function buildAcaciaFrondTexture1024(crown: "umbrella" | "dome"): VegTextureLease {
  return acquireVegTexture(`acacia1024:${crown}`, () =>
    makeLeafAtlasTexture(
      1024,
      (pen, size) => {
        pen.clearRect(0, 0, size, size);
        const next = lcgRandom(crown === "dome" ? 17 : 91);
        const half = size / 2;
        const leaflet = (x: number, y: number, a: number, l: number, hue: string) => {
          pen.save();
          pen.translate(x, y);
          pen.rotate(a);
          pen.fillStyle = hue;
          pen.beginPath();
          pen.ellipse(l / 2, 0, l / 2, l * 0.2, 0, 0, Math.PI * 2);
          pen.fill();
          pen.restore();
        };
        for (let cell = 0; cell < 4; cell++) {
          pen.save();
          pen.beginPath();
          pen.rect((cell % 2) * half + 2, Math.floor(cell / 2) * half + 2, half - 4, half - 4);
          pen.clip();
          pen.translate((cell % 2) * half + half / 2, Math.floor(cell / 2) * half + half / 2);
          if (crown === "dome") {
            for (let i = 0; i < 58; i++) {
              const way = next() * Math.PI * 2;
              const out = Math.sqrt(next()) * half * 0.36;
              const long = half * (0.13 + 0.07 * next());
              const g = 88 + next() * 44;
              pen.save();
              pen.translate(Math.cos(way) * out, Math.sin(way) * out);
              pen.rotate(way + (next() - 0.5) * 1.7);
              pen.fillStyle = `rgb(${g * 0.72},${g},${g * 0.42})`;
              pen.beginPath();
              pen.moveTo(0, 0);
              pen.quadraticCurveTo(long * 0.4, -long * 0.42, long, 0);
              pen.quadraticCurveTo(long * 0.4, long * 0.42, 0, 0);
              pen.fill();
              pen.strokeStyle = `rgba(${g * 1.25},${g * 1.4},${g * 0.75},0.7)`;
              pen.lineWidth = 1.6;
              pen.beginPath();
              pen.moveTo(0, 0);
              pen.lineTo(long * 0.92, 0);
              pen.stroke();
              pen.restore();
            }
          } else {
            for (let t = 0; t < 5; t++) {
              const way = (t / 5) * Math.PI * 2 + next();
              pen.strokeStyle = "#5d5032";
              pen.lineWidth = 2.6;
              pen.beginPath();
              pen.moveTo(0, 0);
              pen.lineTo(Math.cos(way) * half * 0.42, Math.sin(way) * half * 0.42);
              pen.stroke();
              for (let f = 0; f < 21; f++) {
                const s = (0.04 + 0.42 * next()) * half;
                const x = Math.cos(way) * s * 0.9;
                const y = Math.sin(way) * s * 0.9;
                const a = way + (next() < 0.5 ? 1 : -1) * (0.5 + next() * 0.9);
                const long = half * (0.06 + 0.045 * next());
                const g = 92 + next() * 46;
                const hue = `rgb(${g * (0.78 + 0.22 * next())},${g * 1.06},${g * 0.4})`;
                for (let k = 0; k < 10; k++) {
                  const u = k / 9;
                  const px = x + Math.cos(a) * long * u;
                  const py = y + Math.sin(a) * long * u;
                  const l = 7.2 * (1 - 0.55 * Math.abs(u - 0.4));
                  leaflet(px, py, a + 1.2, l, hue);
                  leaflet(px, py, a - 1.2, l, hue);
                }
              }
            }
          }
          pen.restore();
        }
      },
    ),
  );
}

interface AcaciaNode {
  at: THREE.Vector3;
  parent: number;
  kids: number;
  load: number;
}

function growAcaciaNodes(shape: {
  height: number;
  reach: number;
  trunk: number;
  seed: number;
  crown: "umbrella" | "dome";
}): AcaciaNode[] {
  const { height, reach, trunk, seed, crown } = shape;
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const STEP = 0.24;
  const next = lcgRandom(seed);
  const goals: THREE.Vector3[] = [];
  while (goals.length < 900) {
    const a = next() * Math.PI * 2;
    const r = Math.sqrt(next());
    const lobe = 0.72 + 0.28 * signedFbm(Math.cos(a) * 1.6 + seed, Math.sin(a) * 1.6, 2) * 2;
    const x = Math.cos(a) * r * reach * lobe;
    const z = Math.sin(a) * r * reach * lobe;
    if (crown === "dome") {
      const up = 1 - 2 * next();
      const ring = Math.sqrt(1 - up * up);
      const shell = 0.55 + 0.45 * Math.sqrt(next());
      goals.push(
        V(
          Math.cos(a) * ring * reach * lobe * shell,
          trunk + (height - trunk) * (0.5 + 0.5 * up * shell),
          Math.sin(a) * ring * reach * lobe * shell,
        ),
      );
      continue;
    }
    const tier = height * (1 - 0.17 * r * r) + signedFbm(x * 0.5 + seed, z * 0.5, 2) * 1.3;
    if (r > 0.2 && signedFbm(x * 0.62 + seed * 3, z * 0.62 + 9, 2) < -0.17) continue;
    goals.push(V(x, tier - next() * 0.5, z));
  }

  const nodes: AcaciaNode[] = [{ at: V(), parent: -1, kids: 0, load: 0 }];
  const lean = V((next() - 0.5) * 0.3, 1, (next() - 0.5) * 0.3).normalize();
  while (nodes[nodes.length - 1]!.at.y < trunk) {
    const p = nodes[nodes.length - 1]!;
    nodes.push({
      at: p.at.clone().addScaledVector(lean, STEP).add(V((next() - 0.5) * 0.06, 0, (next() - 0.5) * 0.06)),
      parent: nodes.length - 1,
      kids: 0,
      load: 0,
    });
    p.kids = 1;
  }
  const top = nodes.length - 1;
  const leaders = 3 + Math.floor(next() * 2);
  const spin = next() * Math.PI * 2;
  for (let k = 0; k < leaders; k++) {
    const way = spin + ((k + (next() - 0.5) * 0.5) / leaders) * Math.PI * 2;
    const tilt = 0.45 + next() * 0.45;
    let from = Math.max(0, top - (k % 2 ? 1 + Math.floor(next() * 2) : 0));
    const rise = height * (0.5 + 0.14 * next());
    while (nodes[from]!.at.y < rise) {
      const p = nodes[from]!;
      const along = V(Math.cos(way) * Math.sin(tilt), Math.cos(tilt), Math.sin(way) * Math.sin(tilt))
        .add(V((next() - 0.5) * 0.5, 0, (next() - 0.5) * 0.5))
        .normalize();
      nodes.push({ at: p.at.clone().addScaledVector(along, STEP), parent: from, kids: 0, load: 0 });
      p.kids++;
      from = nodes.length - 1;
    }
  }
  let openCount = goals.length;
  const openX = new Float64Array(openCount);
  const openY = new Float64Array(openCount);
  const openZ = new Float64Array(openCount);
  for (let i = 0; i < openCount; i++) {
    const g = goals[i]!;
    openX[i] = g.x;
    openY[i] = g.y;
    openZ[i] = g.z;
  }

  let nodeCap = Math.max(256, nodes.length * 2);
  let nodeX = new Float64Array(nodeCap);
  let nodeY = new Float64Array(nodeCap);
  let nodeZ = new Float64Array(nodeCap);
  for (let i = 0; i < nodes.length; i++) {
    const at = nodes[i]!.at;
    nodeX[i] = at.x;
    nodeY[i] = at.y;
    nodeZ[i] = at.z;
  }
  const syncNodeCoord = (idx: number, at: THREE.Vector3): void => {
    if (idx >= nodeCap) {
      nodeCap *= 2;
      const nx = new Float64Array(nodeCap);
      const ny = new Float64Array(nodeCap);
      const nz = new Float64Array(nodeCap);
      nx.set(nodeX);
      ny.set(nodeY);
      nz.set(nodeZ);
      nodeX = nx;
      nodeY = ny;
      nodeZ = nz;
    }
    nodeX[idx] = at.x;
    nodeY[idx] = at.y;
    nodeZ[idx] = at.z;
  };

  const startIdx = Math.max(0, Math.floor(trunk / STEP) - 1);
  for (let round = 0; round < 130 && openCount > 0; round++) {
    const pull = new Map<number, THREE.Vector3>();
    const nodeLen = nodes.length;
    for (let gi = 0; gi < openCount; gi++) {
      const gx = openX[gi]!;
      const gy = openY[gi]!;
      const gz = openZ[gi]!;
      let best = -1;
      let near = Infinity;
      for (let i = startIdx; i < nodeLen; i++) {
        const dx = nodeX[i]! - gx;
        const dy = nodeY[i]! - gy;
        const dz = nodeZ[i]! - gz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < near) {
          near = d;
          best = i;
        }
      }
      if (best >= 0) {
        const dx = gx - nodeX[best]!;
        const dy = gy - nodeY[best]!;
        const dz = gz - nodeZ[best]!;
        const invLen = Math.hypot(dx, dy, dz);
        const ux = invLen > 0 ? dx / invLen : 0;
        const uy = invLen > 0 ? dy / invLen : 0;
        const uz = invLen > 0 ? dz / invLen : 0;
        let acc = pull.get(best);
        if (!acc) {
          acc = V(ux, uy, uz);
          pull.set(best, acc);
        } else {
          acc.x += ux;
          acc.y += uy;
          acc.z += uz;
        }
      }
    }
    if (pull.size === 0) break;
    for (const [i, way] of pull) {
      const from = nodes[i]!;
      if (from.kids > 2) continue;
      const along = from.parent >= 0 ? from.at.clone().sub(nodes[from.parent]!.at).normalize() : V(0, 1, 0);
      way
        .normalize()
        .addScaledVector(along, 0.55)
        .add(V((next() - 0.5) * 0.5, (next() - 0.35) * 0.4, (next() - 0.5) * 0.5))
        .normalize();
      const nextAt = from.at.clone().addScaledVector(way, STEP);
      const nextIdx = nodes.length;
      nodes.push({ at: nextAt, parent: i, kids: 0, load: 0 });
      syncNodeCoord(nextIdx, nextAt);
      from.kids++;
    }
    const addedEnd = nodes.length;
    const checkStart = Math.max(0, addedEnd - pull.size);
    let write = 0;
    for (let gi = 0; gi < openCount; gi++) {
      const gx = openX[gi]!;
      const gy = openY[gi]!;
      const gz = openZ[gi]!;
      let keep = true;
      for (let ni = checkStart; ni < addedEnd; ni++) {
        const dx = nodeX[ni]! - gx;
        const dy = nodeY[ni]! - gy;
        const dz = nodeZ[ni]! - gz;
        if (dx * dx + dy * dy + dz * dz <= 0.2) {
          keep = false;
          break;
        }
      }
      if (keep) {
        if (write !== gi) {
          openX[write] = gx;
          openY[write] = gy;
          openZ[write] = gz;
        }
        write++;
      }
    }
    openCount = write;
  }
  for (let i = nodes.length - 1; i > 0; i--) {
    const n = nodes[i]!;
    if (!n.kids) n.load = 1;
    nodes[n.parent]!.load += n.load;
  }
  return nodes;
}

function buildAcaciaLimbs(
  nodes: readonly AcaciaNode[],
  thick: number,
  sides: number,
  least: number,
  sunk = 0,
): THREE.BufferGeometry {
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const most = Math.max(1, nodes[0]!.load);
  const girth = (load: number) => Math.max(0.006, thick * Math.pow(Math.max(1, load) / most, 0.43));
  const children = nodes.map(() => [] as number[]);
  nodes.forEach((n, i) => {
    if (n.parent >= 0) children[n.parent]!.push(i);
  });
  const parts: THREE.BufferGeometry[] = [];
  const starts: [number, number][] = [[-1, 0]];
  while (starts.length) {
    const [from, first] = starts.pop()!;
    const chain = from >= 0 ? [from, first] : [first];
    let idx = first;
    while (children[idx]!.length) {
      const kids = children[idx]!.slice().sort((a, b) => nodes[b]!.load - nodes[a]!.load);
      for (const k of kids.slice(1)) starts.push([idx, k]);
      idx = kids[0]!;
      chain.push(idx);
    }
    const line = chain.filter((n) => girth(nodes[n]!.load) >= least);
    if (line.length < 2) continue;
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const indices: number[] = [];
    let side = V(1, 0, 0);
    let run = 0;
    line.forEach((n, k) => {
      const a = nodes[line[Math.max(0, k - 1)]!]!.at;
      const b = nodes[line[Math.min(line.length - 1, k + 1)]!]!.at;
      const t = b.clone().sub(a).normalize();
      side = side.clone().addScaledVector(t, -side.dot(t));
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
      else side.normalize();
      const up = t.clone().cross(side);
      let r = girth(nodes[k === 0 && from >= 0 ? line[1]! : n]!.load);
      if (line.length > 2) r *= Math.min(1, 0.12 + (0.88 * (line.length - 1 - k)) / 3);
      if (from >= 0 && k < 3) r *= [1.45, 1.22, 1.06][k]!;
      if (from < 0) r *= 1 + 0.75 * Math.exp(-nodes[n]!.at.y * 3.2);
      if (k) run += nodes[n]!.at.distanceTo(nodes[line[k - 1]!]!.at);
      for (let s = 0; s <= sides; s++) {
        const q = (s / sides) * Math.PI * 2;
        const flute = from < 0 ? 1 + 0.12 * Math.sin(q * 3 + 1) * Math.exp(-nodes[n]!.at.y * 0.7) : 1;
        const d = side.clone().multiplyScalar(Math.cos(q)).addScaledVector(up, Math.sin(q));
        const p = nodes[n]!.at.clone().addScaledVector(d, r * flute);
        p.y -= sunk * (1 - THREE.MathUtils.smoothstep(nodes[n]!.load / most, 0.004, 0.03));
        pos.push(p.x, p.y, p.z);
        nor.push(d.x, d.y, d.z);
        uv.push((s / sides) * Math.max(1, Math.round(r * 6.28 * 1.4)), run * 0.8);
        const shade =
          THREE.MathUtils.lerp(0.5, 1, THREE.MathUtils.smoothstep(nodes[n]!.at.y, 0, 0.5)) *
          THREE.MathUtils.lerp(1, 0.55, THREE.MathUtils.smoothstep(nodes[n]!.at.y, nodes[0]!.at.y + 3.2, 5.5));
        col.push(shade, shade, shade);
      }
      if (k) {
        for (let s = 0; s < sides; s++) {
          const o = (k - 1) * (sides + 1) + s;
          const u = o + sides + 1;
          indices.push(o, u, o + 1, o + 1, u, u + 1);
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(indices);
    parts.push(g);
  }
  const merged = mergeGeometries(parts) ?? new THREE.BufferGeometry();
  for (const p of parts) p.dispose();
  return merged;
}

function buildAcaciaLeaves(
  nodes: readonly AcaciaNode[],
  shape: { height: number; reach: number; trunk: number; crown: "umbrella" | "dome" },
  share: number,
  size: number,
  seed: number,
): THREE.BufferGeometry {
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const next = lcgRandom(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const most = Math.max(1, nodes[0]!.load);
  const tips = nodes.filter((n) => n.load <= Math.max(2, most * 0.006) && n.at.y > shape.trunk + 1);
  for (const n of tips) {
    const here = 15 * share;
    const count = Math.floor(here) + (next() < here % 1 ? 1 : 0);
    for (let c = 0; c < count; c++) {
      const at = n.at.clone().add(V((next() - 0.5) * 0.7, (next() - 0.25) * 0.34, (next() - 0.5) * 0.7));
      const w = (0.24 + 0.2 * next()) * size;
      q.setFromEuler(e.set((next() - 0.5) * 1.1, next() * Math.PI * 2, (next() - 0.5) * 1.1));
      const cell = Math.floor(next() * 4);
      const flat = V(at.x / shape.reach, 0, at.z / shape.reach).multiplyScalar(0.55);
      const normal = V(0, 1, 0)
        .applyQuaternion(q)
        .multiplyScalar(0.35)
        .add(flat)
        .add(V(0, 0.75 + (at.y - n.at.y) * 1.4, 0))
        .normalize();
      const roof = shape.height * (1 - 0.17 * (Math.hypot(at.x, at.z) / shape.reach) ** 2);
      let open = THREE.MathUtils.clamp(0.45 + (at.y - roof + 0.55) * 0.75, 0.22, 1);
      if (shape.crown === "dome") {
        const middle = V(
          at.x / shape.reach,
          (2 * (at.y - shape.trunk)) / Math.max(0.5, shape.height - shape.trunk) - 1,
          at.z / shape.reach,
        );
        open = THREE.MathUtils.clamp(0.1 + middle.length() ** 2 * 0.9, 0.2, 1);
        normal.multiplyScalar(0.35).add(middle.normalize()).normalize();
      }
      const base = pos.length / 3;
      for (const [x, z] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        const p = V(x * w, -0.12 * w * (x * x + z * z - 1), z * w).applyQuaternion(q).add(at);
        pos.push(p.x, p.y, p.z);
        nor.push(normal.x, normal.y, normal.z);
        uv.push(((cell % 2) + (x + 1) / 2) / 2, (Math.floor(cell / 2) + (z + 1) / 2) / 2);
        col.push(open, open, open);
      }
      index.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

function makeSpeciesHandle(
  levels: Part[][],
  wood: FoliageMaterialHandle,
  leaf: FoliageMaterialHandle,
  ownedTextures: (VegTextureLease | null)[],
): SpeciesHandle {
  let disposed = false;
  return Object.assign(levels, {
    wood,
    leaf,
    update(t: number, wind?: number) {
      wood.update(t, wind);
      leaf.update(t, wind);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const lod of levels) {
        for (const part of lod) part.geometry.dispose();
      }
      wood.dispose();
      leaf.dispose();
      for (const lease of ownedTextures) lease?.release();
    },
  });
}

export function growAcaciaSpecies(opts: AcaciaSpeciesOptions = {}): SpeciesHandle {
  const height = Math.max(1.5, opts.height ?? 7.5);
  const reach = Math.max(0.8, opts.reach ?? 4.8);
  const trunk = Math.min(height * 0.8, Math.max(0.5, opts.trunk ?? height * 0.48));
  const seed = opts.seed ?? 19;
  const crown = opts.crown ?? "umbrella";
  const shape = { height, reach, trunk, seed, crown };
  const nodes = growAcaciaNodes(shape);
  const exactAlpha = opts.exactAlpha ?? true;
  let ownedBark: VegTextureLease | null = null;
  let ownedLeaf: VegTextureLease | null = null;
  let wood: FoliageMaterialHandle | null = null;
  let leaf: FoliageMaterialHandle | null = null;
  const builtGeos: THREE.BufferGeometry[] = [];

  try {
    const resolved = resolveBarkMaps(opts.bark, opts.barkMap, opts.barkNormalMap, seed);
    ownedBark = resolved.ownedBark;
    ownedLeaf = opts.leafMap ? null : buildAcaciaFrondTexture1024(crown);

    wood = createFoliageMaterial({
      name: `${opts.name ?? "acacia"}-bark`,
      map: resolved.map,
      normalMap: resolved.normalMap,
      height: height * 3,
      tint: "#a89b88",
      gain: 2,
      relief: 1.5,
      roughness: 0.92,
      shaded: true,
      mute: opts.mute ?? 0,
      exactAlpha,
      sharedUniforms: opts.sharedUniforms,
    });
    leaf = createFoliageMaterial({
      name: `${opts.name ?? "acacia"}-leaf`,
      map: opts.leafMap ?? ownedLeaf?.texture ?? null,
      height: height * 2,
      flutter: 0.01,
      shaded: true,
      mute: opts.mute ?? 0,
      exactAlpha,
      sharedUniforms: opts.sharedUniforms,
      leaf: {
        tint: "#bccf8c",
        gain: 0.95,
        through: "#c9c24a",
        throughGain: 2.2,
        roughness: 0.6,
        varied: 0.35,
      },
    });

    const thick = 0.031 * height;
    const sunk = crown === "umbrella" ? 0.24 : 0;
    const level = (sides: number, least: number, share: number, size: number): Part[] => {
      const limbs = buildAcaciaLimbs(nodes, thick, sides, least, sunk);
      builtGeos.push(limbs);
      const leaves = buildAcaciaLeaves(nodes, shape, share, size, seed + 5);
      builtGeos.push(leaves);
      return [
        { geometry: limbs, material: wood!.material, depth: wood!.depth },
        { geometry: leaves, material: leaf!.material, depth: leaf!.depth },
      ];
    };
    return makeSpeciesHandle(
      [level(10, 0.007, 1, 1), level(6, 0.007, 0.8, 1.08), level(4, 0.015, 0.3, 1.75)],
      wood,
      leaf,
      [ownedBark, ownedLeaf],
    );
  } catch (err) {
    for (const g of builtGeos) g.dispose();
    wood?.dispose();
    leaf?.dispose();
    ownedBark?.release();
    ownedLeaf?.release();
    throw err;
  }
}

export function growGardenTreeSpecies(opts: GardenTreeSpeciesOptions = {}): SpeciesHandle {
  const height = Math.max(1.5, opts.height ?? 9);
  const reach = Math.max(0.8, opts.reach ?? 4.3);
  const trunk = Math.min(height * 0.8, Math.max(0.5, opts.trunk ?? 2.3));
  const seed = opts.seed ?? 5;
  const shape = { height, reach, trunk, seed, crown: "dome" as const };
  const nodes = growAcaciaNodes(shape);
  const exactAlpha = opts.exactAlpha ?? true;
  let ownedBark: VegTextureLease | null = null;
  let ownedLeaf: VegTextureLease | null = null;
  let wood: FoliageMaterialHandle | null = null;
  let leaf: FoliageMaterialHandle | null = null;
  const builtGeos: THREE.BufferGeometry[] = [];

  try {
    const resolved = resolveBarkMaps(opts.bark, opts.barkMap, opts.barkNormalMap, seed);
    ownedBark = resolved.ownedBark;
    ownedLeaf = opts.leafMap ? null : buildAcaciaFrondTexture1024("dome");

    wood = createFoliageMaterial({
      name: `${opts.name ?? "garden-tree"}-bark`,
      map: resolved.map,
      normalMap: resolved.normalMap,
      height: height * 3,
      tint: "#b8a48c",
      gain: 1.4,
      roughness: 0.92,
      shaded: true,
      mute: opts.mute ?? 0,
      exactAlpha,
      sharedUniforms: opts.sharedUniforms,
    });
    leaf = createFoliageMaterial({
      name: `${opts.name ?? "garden-tree"}-leaf`,
      map: opts.leafMap ?? ownedLeaf?.texture ?? null,
      height: height * 2,
      flutter: 0.012,
      shaded: true,
      mute: opts.mute ?? 0,
      exactAlpha,
      sharedUniforms: opts.sharedUniforms,
      leaf: {
        tint: "#93a083",
        gain: opts.leafGain ?? 0.72,
        through: "#8c9a72",
        throughGain: 1,
        roughness: 0.5,
        varied: 0.3,
      },
    });

    const thick = 0.035 * height;
    const level = (sides: number, least: number, share: number, size: number): Part[] => {
      const limbs = buildAcaciaLimbs(nodes, thick, sides, least, 0);
      builtGeos.push(limbs);
      const leaves = buildAcaciaLeaves(nodes, shape, share, size, seed + 5);
      builtGeos.push(leaves);
      return [
        { geometry: limbs, material: wood!.material, depth: wood!.depth },
        { geometry: leaves, material: leaf!.material, depth: leaf!.depth },
      ];
    };
    return makeSpeciesHandle(
      [level(8, 0.01, 2, 0.72), level(6, 0.01, 1.5, 0.78), level(4, 0.015, 0.7, 1.15)],
      wood,
      leaf,
      [ownedBark, ownedLeaf],
    );
  } catch (err) {
    for (const g of builtGeos) g.dispose();
    wood?.dispose();
    leaf?.dispose();
    ownedBark?.release();
    ownedLeaf?.release();
    throw err;
  }
}

export interface SpruceTreeOptions {
  height?: number;
  reach?: number;
  skirt?: number;
  seed?: number;
  lod?: 0 | 1 | 2;
  barkMap?: THREE.Texture | null;
  barkNormalMap?: THREE.Texture | null;
  needleMap?: THREE.Texture | null;
  needleNormalMap?: THREE.Texture | null;
  name?: string;
}

function buildSpruceSurface(
  pos: number[],
  nor: number[],
  uv: number[],
  col: number[],
  idx: number[],
): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function buildSpruceTrunkGeometry(
  shape: { height: number; reach: number; skirt: number; seed: number },
  sides: number,
  dead: boolean,
  randFactory: (seed: number) => () => number,
): THREE.BufferGeometry {
  const { height, reach, skirt, seed } = shape;
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const trunkRand = randFactory(seed + 1);
  const rows = 24;
  const tPos: number[] = [];
  const tNor: number[] = [];
  const tUv: number[] = [];
  const tCol: number[] = [];
  const tIdx: number[] = [];
  const thick = 0.015 * height;
  for (let i = 0; i <= rows; i++) {
    const u = (i / rows) ** 1.4;
    const r = thick * (1 - u) ** 0.85 * (1 + 0.5 * Math.exp(-u * height * 1.6)) + 0.006;
    const lean = V((trunkRand() - 0.5) * 0.03, 0, (trunkRand() - 0.5) * 0.03);
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const root = 1 + 0.2 * Math.sin(a * 5 + seed) * Math.exp(-u * height * 1.3);
      tPos.push(Math.cos(a) * r * root + lean.x, u * height - 0.1, Math.sin(a) * r * root + lean.z);
      tNor.push(Math.cos(a), 0.05, Math.sin(a));
      tUv.push((s / sides) * Math.max(1, Math.round(r * 6.28)), u * height * 0.5);
      const shade = THREE.MathUtils.lerp(0.95, 0.4, Math.min(1, u * 3));
      tCol.push(shade, shade, shade);
      if (i && s) {
        const o = (i - 1) * (sides + 1) + s - 1;
        tIdx.push(o, o + sides + 1, o + 1, o + 1, o + sides + 1, o + sides + 2);
      }
    }
  }
  const parts: THREE.BufferGeometry[] = [buildSpruceSurface(tPos, tNor, tUv, tCol, tIdx)];
  if (dead) {
    const snagRand = randFactory(seed + 9);
    for (let y = 0.9; y < skirt + 1; y += 0.16 + 0.2 * snagRand()) {
      const long = reach * (0.15 + 0.4 * snagRand()) * Math.min(1, y / 2);
      const g = new THREE.CylinderGeometry(
        0.004,
        0.0016 * height * 0.5 + 0.006,
        long,
        4,
        2,
        true,
      ).translate(0, long / 2, 0);
      g.rotateZ(Math.PI / 2 + 0.15 + 0.4 * snagRand())
        .rotateY(snagRand() * 6.28)
        .translate(0, y, 0);
      const count = g.getAttribute("position").count;
      g.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(count * 3).fill(0.6), 3));
      parts.push(g);
    }
  }
  const merged = mergeGeometries(parts) ?? parts[0]!;
  for (const p of parts) if (p !== merged) p.dispose();
  return merged;
}

function buildSpruceNeedlesGeometry(
  shape: { height: number; reach: number; skirt: number; seed: number },
  lodSpec: { gap: number; segments: number; wide: number; hanging: number },
  randFactory: (seed: number) => () => number,
): THREE.BufferGeometry {
  const { height, reach, skirt, seed } = shape;
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const needleRand = randFactory(seed);
  const nPos: number[] = [];
  const nNor: number[] = [];
  const nUv: number[] = [];
  const nCol: number[] = [];
  const nIdx: number[] = [];
  const addCard = (
    corners: THREE.Vector3[],
    n: THREE.Vector3,
    uvBox: readonly [number, number, number, number],
    shade: number,
  ) => {
    const base = nPos.length / 3;
    corners.forEach((c, i) => {
      nPos.push(c.x, c.y, c.z);
      nNor.push(n.x, n.y, n.z);
      nUv.push(i % 2 ? uvBox[2] : uvBox[0], i < 2 ? uvBox[1] : uvBox[3]);
      nCol.push(shade, shade, shade);
    });
    nIdx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  };
  const addFrond = (
    root: THREE.Vector3,
    way: number,
    long: number,
    rise: number,
    droop: number,
    roll: number,
  ) => {
    const out = V(Math.cos(way), 0, Math.sin(way));
    const across = V(-out.z, 0, out.x).applyAxisAngle(out, roll);
    const base = nPos.length / 3;
    const sheet = needleRand() < 0.5 ? 0 : 1;
    const top = 1 - (sheet * 800 + 30) / 2048;
    const low = 1 - (sheet * 800 + 770) / 2048;
    const along = (u: number) =>
      root
        .clone()
        .addScaledVector(out, long * u)
        .add(V(0, long * (rise * u - droop * u * u + 0.16 * u ** 5), 0));
    const openVal = (u: number) =>
      THREE.MathUtils.lerp(0.22, 1, u ** 0.8) * THREE.MathUtils.lerp(0.75, 1, root.y / height);
    const bow = (needleRand() - 0.5) * 0.24;
    for (let i = 0; i <= lodSpec.segments; i++) {
      const u = i / lodSpec.segments;
      const p = along(u).addScaledVector(across, bow * long * u * u);
      const half = long * 0.205 * lodSpec.wide;
      for (const side of [-1, 0, 1]) {
        const sag = -Math.abs(side) * half * (0.22 + 0.16 * Math.sin(u * 9 + way * 3));
        nPos.push(
          p.x + across.x * half * side,
          p.y + across.y * half * side + sag,
          p.z + across.z * half * side,
        );
        const n = V(0, 1, 0)
          .addScaledVector(out, 0.45 + 0.4 * u)
          .addScaledVector(across, side * 0.5)
          .normalize();
        nNor.push(n.x, n.y, n.z);
        nUv.push(u * 0.93, THREE.MathUtils.lerp(low, top, side * 0.5 + 0.5));
        const ov = openVal(u);
        nCol.push(ov, ov, ov);
      }
      if (i) {
        for (const k of [0, 1]) {
          const a = base + (i - 1) * 3 + k;
          nIdx.push(a, a + 1, a + 3, a + 3, a + 1, a + 4);
        }
      }
    }
    for (let i = 0; i < lodSpec.hanging; i++) {
      const u = 0.22 + 0.72 * ((i + needleRand() * 0.8) / lodSpec.hanging);
      const p = along(u).addScaledVector(
        across,
        bow * long * u * u + (needleRand() - 0.5) * long * 0.12,
      );
      const size = long * 0.2 * (0.7 + 0.5 * needleRand());
      const face = way + (needleRand() - 0.5) * 2.2;
      const wideWay = V(Math.cos(face), -0.1, Math.sin(face)).multiplyScalar(size * 0.36);
      const fall = V((needleRand() - 0.5) * 0.4, -1, (needleRand() - 0.5) * 0.4)
        .addScaledVector(out, 0.35)
        .normalize()
        .multiplyScalar(size);
      const n = V(-Math.sin(face), 0.5, Math.cos(face)).addScaledVector(out, 0.6).normalize();
      const slot = Math.floor(needleRand() * 4);
      addCard(
        [
          p.clone().sub(wideWay),
          p.clone().add(wideWay),
          p.clone().sub(wideWay).add(fall),
          p.clone().add(wideWay).add(fall),
        ],
        n,
        [(slot * 512 + 130) / 2048, 1 - 1604 / 2048, (slot * 512 + 382) / 2048, 1 - 2030 / 2048],
        openVal(u) * 0.8,
      );
    }
  };
  let turn = needleRand() * 6;
  for (
    let y = skirt;
    y < height * 0.985;
    y += lodSpec.gap * THREE.MathUtils.lerp(1, 0.55, y / height) * (0.8 + 0.4 * needleRand())
  ) {
    const u = (y - skirt) / Math.max(0.2, height - skirt);
    const long = reach * (1 - u) ** 0.82 * Math.min(1, 0.72 + u * 2.4) + 0.14;
    const count = Math.round(THREE.MathUtils.lerp(7, 4, u));
    turn += 2.4;
    for (let k = 0; k < count; k++) {
      const way = turn + ((k + (needleRand() - 0.5) * 0.6) / count) * Math.PI * 2;
      const size = long * (0.78 + 0.4 * needleRand());
      const root = V(0, y + (needleRand() - 0.5) * lodSpec.gap * 0.6, 0);
      addFrond(
        root,
        way,
        size,
        THREE.MathUtils.lerp(0.02, 0.5, u),
        THREE.MathUtils.lerp(0.52, 0.3, u),
        (needleRand() - 0.5) * 0.5,
      );
      if (u < 0.75) {
        addFrond(
          root.clone().add(V(0, -0.03, 0)),
          way + (needleRand() - 0.5) * 0.3,
          size * 0.8,
          THREE.MathUtils.lerp(-0.1, 0.3, u),
          0.5,
          0.9 * (needleRand() < 0.5 ? -1 : 1),
        );
      }
    }
  }
  return buildSpruceSurface(nPos, nNor, nUv, nCol, nIdx);
}

const SPRUCE_LODS = [
  { sides: 14, gap: 0.26, segments: 6, wide: 1, dead: true, hanging: 2 },
  { sides: 8, gap: 0.42, segments: 4, wide: 1.2, dead: true, hanging: 0 },
  { sides: 5, gap: 0.95, segments: 2, wide: 1.7, dead: false, hanging: 0 },
] as const;

export function createSpruceTree(opts: SpruceTreeOptions = {}): ProceduralTreeHandle {
  const height = Math.max(2, opts.height ?? 10);
  const reach = Math.max(0.6, opts.reach ?? 2.4);
  const skirt = Math.min(height * 0.7, Math.max(0.3, opts.skirt ?? 1.4));
  const seed = opts.seed ?? 31;
  const lod = opts.lod ?? 0;
  const lodSpec = SPRUCE_LODS[lod]!;
  const shape = { height, reach, skirt, seed };

  const trunkGeometry = buildSpruceTrunkGeometry(shape, lodSpec.sides, lodSpec.dead, mulberry32);
  const leafGeometry = buildSpruceNeedlesGeometry(shape, lodSpec, mulberry32);

  let ownedBark: VegTextureLease | null = null;
  let ownedNeedle: VegTextureLease | null = null;
  let wood: FoliageMaterialHandle | null = null;
  let leaf: FoliageMaterialHandle | null = null;
  try {
    ownedBark = opts.barkMap ? null : buildDefaultBarkTexture(seed + 3);
    ownedNeedle = opts.needleMap ? null : buildSpruceNeedleTexture();
    wood = createFoliageMaterial({
      name: `${opts.name ?? "spruce"}-bark`,
      map: opts.barkMap ?? ownedBark?.texture ?? null,
      normalMap: opts.barkNormalMap ?? null,
      height: height * 2.5,
      tint: "#cfc0ae",
      gain: 1.2,
      roughness: 0.95,
      shaded: true,
    });
    leaf = createFoliageMaterial({
      name: `${opts.name ?? "spruce"}-needles`,
      map: opts.needleMap ?? ownedNeedle?.texture ?? null,
      normalMap: opts.needleNormalMap ?? null,
      height: height * 1.6,
      flutter: 0.005,
      shaded: true,
      leaf: {
        tint: "#c3cdb8",
        gain: 2.3,
        through: "#8fb070",
        throughGain: 1.1,
        roughness: 0.62,
        varied: 0.35,
      },
    });
  } catch (err) {
    trunkGeometry.dispose();
    leafGeometry.dispose();
    wood?.dispose();
    leaf?.dispose();
    ownedBark?.release();
    ownedNeedle?.release();
    throw err;
  }

  const trunkMesh = new THREE.Mesh(trunkGeometry, wood.material);
  trunkMesh.name = `${opts.name ?? "spruce"}-trunk`;
  trunkMesh.customDepthMaterial = wood.depth;
  trunkMesh.castShadow = trunkMesh.receiveShadow = true;

  const leafMesh = new THREE.Mesh(leafGeometry, leaf.material);
  leafMesh.name = `${opts.name ?? "spruce"}-needles`;
  leafMesh.customDepthMaterial = leaf.depth;
  leafMesh.castShadow = leafMesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = opts.name ?? "SpruceTree";
  group.add(trunkMesh, leafMesh);

  let disposed = false;
  return {
    group,
    trunkGeometry,
    leafGeometry,
    wood,
    leaf,
    update(t, wind) {
      wood.update(t, wind);
      leaf.update(t, wind);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      trunkGeometry.dispose();
      leafGeometry.dispose();
      wood.dispose();
      leaf.dispose();
      ownedBark?.release();
      ownedNeedle?.release();
    },
  };
}

export interface SpruceSpeciesOptions {
  height?: number;
  reach?: number;
  skirt?: number;
  seed?: number;
  bark?: BarkInput;
  barkMap?: THREE.Texture | null;
  barkNormalMap?: THREE.Texture | null;
  branchColorMap?: THREE.Texture | null;
  branchNormalMap?: THREE.Texture | null;
  needleMap?: THREE.Texture | null;
  needleNormalMap?: THREE.Texture | null;
  mute?: number;
  exactAlpha?: boolean;
  sharedUniforms?: FoliageMaterialOptions["sharedUniforms"];
  name?: string;
}

export function growSpruceSpecies(opts: SpruceSpeciesOptions = {}): SpeciesHandle {
  const height = Math.max(2, opts.height ?? 10.5);
  const reach = Math.max(0.6, opts.reach ?? 2.5);
  const skirt = Math.min(height * 0.7, Math.max(0.3, opts.skirt ?? 1.4));
  const seed = opts.seed ?? 3;
  const shape = { height, reach, skirt, seed };
  const branchColorMap = opts.branchColorMap ?? opts.needleMap ?? null;
  const branchNormalMap = opts.branchNormalMap ?? opts.needleNormalMap ?? null;
  const exactAlpha = opts.exactAlpha ?? true;
  let ownedBark: VegTextureLease | null = null;
  let ownedNeedle: VegTextureLease | null = null;
  let wood: FoliageMaterialHandle | null = null;
  let leaf: FoliageMaterialHandle | null = null;
  const builtGeos: THREE.BufferGeometry[] = [];

  try {
    const resolved = resolveBarkMaps(opts.bark, opts.barkMap, opts.barkNormalMap, seed + 3);
    ownedBark = resolved.ownedBark;
    ownedNeedle = branchColorMap ? null : buildSpruceNeedleTexture();

    wood = createFoliageMaterial({
      name: `${opts.name ?? "spruce"}-bark`,
      map: resolved.map,
      normalMap: resolved.normalMap,
      height: height * 2.5,
      tint: "#cfc0ae",
      gain: 1.2,
      roughness: 0.95,
      shaded: true,
      mute: opts.mute ?? 0,
      exactAlpha,
      sharedUniforms: opts.sharedUniforms,
    });
    leaf = createFoliageMaterial({
      name: `${opts.name ?? "spruce"}-needles`,
      map: branchColorMap ?? ownedNeedle?.texture ?? null,
      normalMap: branchNormalMap,
      height: height * 1.6,
      flutter: 0.005,
      shaded: true,
      mute: opts.mute ?? 0,
      exactAlpha,
      sharedUniforms: opts.sharedUniforms,
      leaf: {
        tint: "#c3cdb8",
        gain: 2.3,
        through: "#8fb070",
        throughGain: 1.1,
        roughness: 0.62,
        varied: 0.35,
      },
    });

    const levels = SPRUCE_LODS.map((spec): Part[] => {
      const trunkGeo = buildSpruceTrunkGeometry(shape, spec.sides, spec.dead, lcgRandom);
      builtGeos.push(trunkGeo);
      const needleGeo = buildSpruceNeedlesGeometry(shape, spec, lcgRandom);
      builtGeos.push(needleGeo);
      return [
        { geometry: trunkGeo, material: wood!.material, depth: wood!.depth },
        { geometry: needleGeo, material: leaf!.material, depth: leaf!.depth },
      ];
    });

    return makeSpeciesHandle(levels, wood, leaf, [ownedBark, ownedNeedle]);
  } catch (err) {
    for (const g of builtGeos) g.dispose();
    wood?.dispose();
    leaf?.dispose();
    ownedBark?.release();
    ownedNeedle?.release();
    throw err;
  }
}

export interface TroddenGrassSpot {
  x: number;
  y: number;
  z: number;
  turn: number;
  size: number;
  lean?: number;
}

export interface TroddenGrassOptions {
  spots: readonly TroddenGrassSpot[];
  blades?: number;
  tall?: readonly [number, number];
  wide?: number;
  spread?: number;
  bend?: number;
  segments?: number;
  seeds?: number;
  seed?: number;
  baseColor?: THREE.ColorRepresentation;
  tipColor?: THREE.ColorRepresentation;
  strawColor?: THREE.ColorRepresentation;
  throughColor?: THREE.ColorRepresentation;
  dry?: number;
  drought?: number;
  wind?: number;
  name?: string;
}

export interface GrassFieldUniforms {
  uTime: { value: number };
  uWind: { value: number };
  uDrought: { value: number };
  uTrodden: { value: THREE.Vector4[] };
  uShadowCentre: { value: THREE.Vector3 };
  uShadowReach: { value: number };
}

export interface GrassFieldControls {
  material: THREE.MeshStandardMaterial;
  depthMaterial: THREE.MeshDepthMaterial;
  uniforms: GrassFieldUniforms;
  tread: (feet: readonly (readonly [x: number, z: number, press: number, reach: number])[]) => void;
  setWind: (wind: number) => void;
  setDrought: (drought: number) => void;
  setShadowBounds: (
    centerOrCx: number | readonly [number, number, number] | THREE.Vector3,
    reachOrCz?: number,
    reachArg?: number,
  ) => void;
  update: (t: number) => void;
  dispose: () => void;
}

export interface TroddenGrassHandle extends GrassFieldControls {
  mesh: THREE.InstancedMesh;
}

const TRODDEN_SLOTS = 6;

interface GrassTuftBuildSpec {
  blades: number;
  tall: readonly [number, number];
  wide: number;
  spread: number;
  bend: number;
  segments: number;
  seeds: number;
  seed: number;
}

function buildGrassTuftGeometry(
  spec: GrassTuftBuildSpec,
  randFactory: (seed: number) => () => number,
): THREE.BufferGeometry {
  const { blades, tall, wide, spread, bend, segments, seeds, seed } = spec;
  const rand = randFactory(seed);
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const indices: number[] = [];
  const strip = (
    root: THREE.Vector3,
    way: number,
    h: number,
    b: number,
    wBase: number,
    segs: number,
    hue: number,
    seedy: boolean,
  ) => {
    const out = V(Math.cos(way), 0, Math.sin(way));
    const side = V(-out.z, 0, out.x);
    const twist = (rand() - 0.5) * 1.6;
    const base = pos.length / 3;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const lean = b * u * u;
      const p = root.clone().addScaledVector(out, h * lean).add(V(0, h * u * (1 - 0.32 * lean * u), 0));
      const face = side.clone().applyAxisAngle(V(0, 1, 0), twist * u);
      const w = wBase * (i === segs ? 0.08 : 1 - 0.75 * u ** 2.2) * (0.6 + 0.4 * Math.min(1, u * 4));
      const n = face.clone().cross(V(0, 1, 0)).addScaledVector(V(0, 1, 0), 0.75).normalize();
      for (const k of [-1, 1]) {
        pos.push(p.x + face.x * w * k, p.y, p.z + face.z * w * k);
        const m = n.clone().addScaledVector(face, k * 0.35).normalize();
        nor.push(m.x, m.y, m.z);
        col.push(u, hue, seedy ? 1 : 0);
      }
      if (i) {
        indices.push(base + i * 2 - 2, base + i * 2 - 1, base + i * 2, base + i * 2, base + i * 2 - 1, base + i * 2 + 1);
      }
    }
    return root.clone().addScaledVector(out, h * b).add(V(0, h * (1 - 0.32 * b), 0));
  };
  for (let i = 0; i < blades; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * spread;
    const h = THREE.MathUtils.lerp(tall[0], tall[1], rand() ** 1.4);
    strip(
      V(Math.cos(a) * r, -0.02, Math.sin(a) * r),
      a + (rand() - 0.5) * 1.8,
      h,
      bend * (0.3 + 0.9 * rand()),
      wide * (0.7 + 0.6 * rand()),
      segments,
      rand(),
      false,
    );
  }
  for (let i = 0; i < seeds; i++) {
    const a = rand() * Math.PI * 2;
    const h = tall[1] * (1.12 + 0.35 * rand());
    const root = V(Math.cos(a) * spread * 0.4, -0.02, Math.sin(a) * spread * 0.4);
    const b = 0.12 + 0.2 * rand();
    const tip = strip(root, a, h, b, wide * 0.32, segments, rand(), true);
    const down = V(Math.cos(a) * b * 2, 1, Math.sin(a) * b * 2).normalize();
    for (let k = 0; k < 9; k++) {
      const at = tip.clone().addScaledVector(down, -k * 0.012 * (h / 0.8) - 0.005);
      strip(at, a + k * 2.4, 0.034 * (h / 0.8), 1.1, wide * 0.55, 1, rand(), true);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function createGrassShaderMaterials(opts: {
  name: string;
  height: number;
  baseColor: THREE.ColorRepresentation;
  tipColor: THREE.ColorRepresentation;
  strawColor: THREE.ColorRepresentation;
  throughColor: THREE.ColorRepresentation;
  dry: number;
  drought?: number;
  wind?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  sharedUniforms?: {
    uTime?: { value: number };
    uWind?: { value: number };
    uDrought?: { value: number };
    uShadowCentre?: { value: THREE.Vector3 };
    uShadowReach?: { value: number };
    uTrodden?: { value: THREE.Vector4[] };
  };
}) {
  const initCenter = new THREE.Vector3();
  if (opts.shadowCenter instanceof THREE.Vector3) initCenter.copy(opts.shadowCenter);
  else if (opts.shadowCenter) initCenter.set(...opts.shadowCenter);

  const troddenUniform = opts.sharedUniforms?.uTrodden ?? {
    value: Array.from({ length: TRODDEN_SLOTS }, () => new THREE.Vector4(0, 0, 0, 0)),
  };
  const shared = {
    uTime: opts.sharedUniforms?.uTime ?? { value: 0 },
    uWind: opts.sharedUniforms?.uWind ?? { value: Math.max(0, opts.wind ?? 1) },
    uDrought:
      opts.sharedUniforms?.uDrought ?? {
        value: Math.min(1, Math.max(0, opts.drought ?? 0)),
      },
    uShadowCentre: opts.sharedUniforms?.uShadowCentre ?? { value: initCenter },
    uShadowReach: opts.sharedUniforms?.uShadowReach ?? { value: opts.shadowReach ?? 30 },
    uTrodden: troddenUniform,
  };

  const uniforms = {
    ...shared,
    uPlantHeight: { value: Math.max(0.1, opts.height) },
    uFlutter: { value: 0.004 },
    uBase: { value: new THREE.Color(opts.baseColor) },
    uTip: { value: new THREE.Color(opts.tipColor) },
    uStraw: { value: new THREE.Color(opts.strawColor) },
    uDry: { value: Math.min(1, Math.max(0, opts.dry)) },
    uThrough: { value: new THREE.Color(opts.throughColor) },
  };

  const injectPressed = (source: string): string =>
    swapChunk(
      swapChunk(source, "#include <common>", `#include <common>\nuniform vec4 uTrodden[${TRODDEN_SLOTS}];`),
      "#include <project_vertex>",
      `#ifdef USE_INSTANCING
{
  vec3 at = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 push = vec3(0.0);
  float flatten = 1.0;
  for (int i = 0; i < ${TRODDEN_SLOTS}; i++) {
    vec4 foot = uTrodden[i];
    if (foot.w <= 0.0) continue;
    vec2 d = at.xz - foot.xy;
    float near = 1.0 - smoothstep(foot.w * 0.45, foot.w, length(d));
    push.xz += normalize(d + 1e-4) * near * foot.z * transformed.y * 0.7;
    flatten *= 1.0 - 0.86 * near * foot.z;
  }
  transformed.y *= flatten;
  transformed += transpose(mat3(instanceMatrix)) * push / max(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), 1e-4);
}
#endif
#include <project_vertex>`,
    );

  const material = new THREE.MeshStandardMaterial({
    name: opts.name,
    roughness: 0.62,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  addMaterialHook(material, {
    id: "trodden-grass",
    key: "film-stage-trodden-grass",
    uniforms,
    onBeforeCompile(shader) {
      shader.vertexShader = injectPressed(bendFoliageVertices(shader.vertexShader)).replace(
        "0.012;",
        "0.05;",
      );
      let f = swapChunk(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>\nuniform vec3 uBase, uTip, uStraw, uThrough;\nuniform float uDry, uDrought;\nvarying float vSeed;\nvarying vec3 vPlant;\n${FAR_SHADOW_GLSL}`,
      );
      f = swapChunk(
        f,
        "#include <color_fragment>",
        `float up = vColor.r;
float far = smoothstep(14.0, 60.0, length(vViewPosition));
vec3 blade = mix(uBase, uTip, smoothstep(0.1, 0.95, up) * 0.85 + far * 0.15);
float straw = clamp(step(1.0 - mix(uDry, 0.86, uDrought), fract(vColor.g * 3.7 + vSeed)) * 0.85 + vColor.b + smoothstep(0.75, 1.0, up) * 0.35 * vColor.g, 0.0, 1.0);
blade = mix(blade, uStraw * mix(0.7, 1.1, up), straw);
diffuseColor.rgb = blade * mix(0.72, 1.28, vColor.g) * mix(0.86, 1.14, vSeed);`,
      );
      f = swapChunk(
        f,
        "#include <normal_fragment_begin>",
        THREE.ShaderChunk.normal_fragment_begin.replace(
          /gl_FrontFacing\s*\?\s*1\.0\s*:\s*-\s*1\.0/,
          "1.0",
        ),
      );
      f = swapChunk(
        f,
        "#include <aomap_fragment>",
        `{
  float deep = mix(smoothstep(-0.05, 0.75, up), 0.75, far);
  float lit = mix(1.0, 0.75, outsideShadowMap(vPlant));
  reflectedLight.directDiffuse *= lit * mix(0.35, 1.0, deep);
  reflectedLight.directSpecular *= 0.35 * deep;
#if NUM_DIR_LIGHTS > 0
  float through = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    DirectionalLightShadow keyShadow = directionalLightShadows[0];
    through = getShadow(directionalShadowMap[0], keyShadow.shadowMapSize, keyShadow.shadowIntensity, keyShadow.shadowBias, keyShadow.shadowRadius, vDirectionalShadowCoord[0]);
  #endif
  vec3 L = directionalLights[0].direction;
  float glow = 0.22 + 1.5 * pow(clamp(dot(normalize(vViewPosition), -L), 0.0, 1.0), 4.0);
  reflectedLight.directDiffuse += directionalLights[0].color * uThrough * diffuseColor.rgb * glow * through * lit * deep * RECIPROCAL_PI;
#endif
  reflectedLight.indirectDiffuse *= mix(0.22, 1.0, deep);
  reflectedLight.indirectSpecular *= 0.25 * deep;
}`,
      );
      shader.fragmentShader = f;
    },
  });

  const depthMaterial = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  addMaterialHook(depthMaterial, {
    id: "trodden-grass-depth",
    key: "film-stage-trodden-grass-depth",
    uniforms,
    onBeforeCompile(shader) {
      shader.vertexShader = injectPressed(bendFoliageVertices(shader.vertexShader)).replace(
        "0.012;",
        "0.05;",
      );
    },
  });

  return { material, depthMaterial, uniforms: shared };
}

function makeGrassControls(
  material: THREE.MeshStandardMaterial,
  depthMaterial: THREE.MeshDepthMaterial,
  uniforms: GrassFieldUniforms,
  disposeExtra: () => void,
): GrassFieldControls {
  let disposed = false;
  return {
    material,
    depthMaterial,
    uniforms,
    tread(feet) {
      for (let i = 0; i < TRODDEN_SLOTS; i++) {
        const f = feet[i];
        if (f) uniforms.uTrodden.value[i]!.set(f[0], f[1], f[2], f[3]);
        else uniforms.uTrodden.value[i]!.set(0, 0, 0, 0);
      }
    },
    setWind(wind) {
      if (Number.isFinite(wind)) uniforms.uWind.value = Math.max(0, wind);
    },
    setDrought(drought) {
      if (Number.isFinite(drought)) uniforms.uDrought.value = Math.min(1, Math.max(0, drought));
    },
    setShadowBounds(centerOrCx, reachOrCz, reachArg) {
      writeShadowBounds(
        uniforms.uShadowCentre.value,
        uniforms.uShadowReach,
        centerOrCx,
        reachOrCz,
        reachArg,
      );
    },
    update(t) {
      uniforms.uTime.value = Number.isFinite(t) ? t : 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeExtra();
      material.dispose();
      depthMaterial.dispose();
    },
  };
}

export function createTroddenGrass(opts: TroddenGrassOptions): TroddenGrassHandle {
  const blades = Math.max(4, Math.round(opts.blades ?? 28));
  const tall: readonly [number, number] = opts.tall ?? [0.28, 0.65];
  const wide = Math.max(0.002, opts.wide ?? 0.012);
  const spread = Math.max(0.02, opts.spread ?? 0.22);
  const bend = opts.bend ?? 0.35;
  const segments = Math.max(2, Math.round(opts.segments ?? 5));
  const seeds = Math.max(0, Math.round(opts.seeds ?? 3));
  const seed = opts.seed ?? 41;

  const geometry = buildGrassTuftGeometry(
    { blades, tall, wide, spread, bend, segments, seeds, seed },
    mulberry32,
  );
  const { material, depthMaterial, uniforms } = createGrassShaderMaterials({
    name: opts.name ?? "trodden-grass",
    height: tall[1],
    baseColor: opts.baseColor ?? "#2c3d1e",
    tipColor: opts.tipColor ?? "#5f7a38",
    strawColor: opts.strawColor ?? "#b5a066",
    throughColor: opts.throughColor ?? "#86a844",
    dry: opts.dry ?? 0.2,
    drought: opts.drought,
    wind: opts.wind,
  });

  const count = Math.max(1, opts.spots.length);
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = opts.name ?? "TroddenGrass";
  mesh.customDepthMaterial = depthMaterial;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const mat4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const posV = new THREE.Vector3();
  const scaleV = new THREE.Vector3();
  if (opts.spots.length === 0) {
    mesh.count = 0;
  } else {
    opts.spots.forEach((s, i) => {
      const lean = s.lean ?? 0;
      quat.setFromEuler(euler.set(lean * Math.cos(s.turn * 3), s.turn, lean * Math.sin(s.turn * 3)));
      mesh.setMatrixAt(i, mat4.compose(posV.set(s.x, s.y, s.z), quat, scaleV.setScalar(s.size)));
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
  mesh.computeBoundingSphere();

  return {
    mesh,
    ...makeGrassControls(material, depthMaterial, uniforms, () => {
      mesh.removeFromParent();
      mesh.dispose();
      geometry.dispose();
    }),
  };
}

export interface GrassTuftShape {
  blades: number;
  tall: readonly [number, number];
  wide: number;
  spread: number;
  bend: number;
  seeds: number;
  seed: number;
}

export interface GrassFieldLook {
  base: THREE.ColorRepresentation;
  tip: THREE.ColorRepresentation;
  straw: THREE.ColorRepresentation;
  dry: number;
  through: THREE.ColorRepresentation;
}

export interface GrassFieldLODOptions {
  wind?: number;
  drought?: number;
  shadowCenter?: readonly [number, number, number] | THREE.Vector3;
  shadowReach?: number;
  name?: string;
  sharedUniforms?: {
    uTime?: { value: number };
    uWind?: { value: number };
    uDrought?: { value: number };
    uShadowCentre?: { value: THREE.Vector3 };
    uShadowReach?: { value: number };
    uTrodden?: { value: THREE.Vector4[] };
  };
}

export type GrassFieldLODSpecies = Species & GrassFieldControls;
export type SownGrassField = THREE.Group & GrassFieldControls;

export function createGrassFieldLOD(
  shape: GrassTuftShape,
  look: GrassFieldLook,
  opts?: GrassFieldLODOptions,
): GrassFieldLODSpecies;
export function createGrassFieldLOD(
  opts: GrassFieldLODOptions & { shape: GrassTuftShape; look: GrassFieldLook },
): GrassFieldLODSpecies;
export function createGrassFieldLOD(
  shapeOrOpts: GrassTuftShape | (GrassFieldLODOptions & { shape: GrassTuftShape; look: GrassFieldLook }),
  lookArg?: GrassFieldLook,
  optsArg: GrassFieldLODOptions = {},
): GrassFieldLODSpecies {
  const isBundled = "shape" in shapeOrOpts && "look" in shapeOrOpts;
  const shape = isBundled ? shapeOrOpts.shape : shapeOrOpts;
  const look = isBundled ? shapeOrOpts.look : lookArg!;
  const opts = isBundled ? shapeOrOpts : optsArg;

  const { material, depthMaterial, uniforms } = createGrassShaderMaterials({
    name: opts.name ?? "Grass",
    height: shape.tall[1],
    baseColor: look.base,
    tipColor: look.tip,
    strawColor: look.straw,
    throughColor: look.through,
    dry: look.dry,
    drought: opts.drought,
    wind: opts.wind,
    shadowCenter: opts.shadowCenter,
    shadowReach: opts.shadowReach,
    sharedUniforms: opts.sharedUniforms,
  });

  const level = (
    bladesScale: number,
    segments: number,
    wideScale: number,
    seedsScale: number,
    spreadScale = 1,
  ): Part[] => [
    {
      geometry: buildGrassTuftGeometry(
        {
          blades: Math.round(shape.blades * bladesScale),
          tall: shape.tall,
          wide: shape.wide * wideScale,
          spread: shape.spread * spreadScale,
          bend: shape.bend,
          segments,
          seeds: Math.round(shape.seeds * seedsScale),
          seed: shape.seed,
        },
        lcgRandom,
      ),
      material,
      depth: depthMaterial,
    },
  ];

  const levels: Part[][] = [
    level(1, 6, 1, 1, 1),
    level(0.4, 3, 1.7, 0.5, 1.3),
    level(0.2, 2, 4.2, 0, 2.6),
  ];

  const controls = makeGrassControls(material, depthMaterial, uniforms, () => {
    for (const lod of levels) {
      for (const part of lod) part.geometry.dispose();
    }
  });
  return Object.assign(levels, controls);
}

export interface SowGrassFieldOptions {
  chunkSize?: number;
  cast?: (lod: number) => boolean;
  disposeSpecies?: boolean;
}

export function sowGrassField(
  species: GrassFieldLODSpecies,
  spots: readonly Spot[],
  name = "Grass",
  opts: SowGrassFieldOptions = {},
): SownGrassField {
  const group = plantSpecies(species, spots, name, {
    chunkSize: opts.chunkSize ?? 45,
    cast: opts.cast ?? ((lod) => lod < 2),
  });
  return Object.assign(group, {
    material: species.material,
    depthMaterial: species.depthMaterial,
    uniforms: species.uniforms,
    tread: species.tread,
    setWind: species.setWind,
    setDrought: species.setDrought,
    setShadowBounds: species.setShadowBounds,
    update: species.update,
    dispose() {
      group.removeFromParent();
      group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) obj.dispose();
      });
      if (opts.disposeSpecies) species.dispose();
    },
  });
}
