import * as THREE from "three";

import { mulberry32 } from "./random";

export type Vec3Like = readonly [number, number, number] | THREE.Vector3;

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const positiveOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

function toVec3(input: Vec3Like | undefined, fallback: readonly [number, number, number]): THREE.Vector3 {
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

function pcgUint(v: number): number {
  const state = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul((state >>> (((state >>> 28) + 4) >>> 0)) ^ state, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

function pcgUnit2(x: number, y: number, seed: number): number {
  const h = pcgUint((x >>> 0) + pcgUint((y >>> 0) + pcgUint(seed >>> 0)));
  return (h >>> 8) / 16777216;
}

function periodicGradNoise2D(
  u: number,
  v: number,
  period: number,
  seed: number,
): number {
  const px = u * period;
  const py = v * period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

  const x0 = ((ix % period) + period) % period;
  const y0 = ((iy % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;

  const grad = (cx: number, cy: number, dx: number, dy: number): number => {
    const a = pcgUnit2(cx, cy, seed) * TAU;
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };

  const n00 = grad(x0, y0, fx, fy);
  const n10 = grad(x1, y0, fx - 1, fy);
  const n01 = grad(x0, y1, fx, fy - 1);
  const n11 = grad(x1, y1, fx - 1, fy - 1);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function periodicFbm2D(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicGradNoise2D(u, v, period, seed + o * 131);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return clamp(0.5 + (0.75 * sum) / Math.max(norm, 1e-5), 0, 1);
}

export const DEPTH_FADE_GLSL = `
float linearizeDepth(float depthSample, float camNear, float camFar) {
  float zNdc = depthSample * 2.0 - 1.0;
  return (2.0 * camNear * camFar) / max(camFar + camNear - zNdc * (camFar - camNear), 1e-5);
}

float softDepthFade(sampler2D depthTex, vec2 screenUv, float fragLinearDepth, float camNear, float camFar, float softness) {
  float sceneSample = texture(depthTex, clamp(screenUv, vec2(0.001), vec2(0.999))).r;
  float sceneLinear = linearizeDepth(sceneSample, camNear, camFar);
  float delta = sceneLinear - fragLinearDepth;
  return clamp(smoothstep(0.0, max(softness, 1e-4), delta), 0.0, 1.0);
}
`;

export const FLOWMAP_ADVECTION_GLSL = `
vec4 sampleFlowmap2Phase(sampler2D detailTex, sampler2D flowTex, vec2 uv, float time, float flowStrength, float cycleSpeed) {
  vec2 flow = texture(flowTex, uv).rg * 2.0 - 1.0;
  float phase0 = fract(time * cycleSpeed);
  float phase1 = fract(time * cycleSpeed + 0.5);
  float blend = abs(1.0 - 2.0 * phase0);
  vec4 s0 = texture(detailTex, uv - flow * (phase0 * flowStrength));
  vec4 s1 = texture(detailTex, uv - flow * (phase1 * flowStrength));
  return mix(s0, s1, blend);
}
`;

export interface ProceduralVfxTexturesOptions {
  size?: number;
  seed?: number;
  basePeriod?: number;
  octaves?: number;
}

export interface ProceduralVfxTexturesHandle {
  noiseTexture: THREE.DataTexture;
  flowmapTexture: THREE.DataTexture;
  dispose: () => void;
}

export function createProceduralVfxTextures(
  opts: ProceduralVfxTexturesOptions = {},
): ProceduralVfxTexturesHandle {
  const size = clamp(Math.round(positiveOr(opts.size, 128)), 16, 512);
  const seed = Math.round(finiteOr(opts.seed, 41));
  const basePeriod = clamp(Math.round(positiveOr(opts.basePeriod, 6)), 2, 32);
  const octaves = clamp(Math.round(positiveOr(opts.octaves, 4)), 1, 6);

  const noiseData = new Uint8Array(size * size * 4);
  const potential = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n0 = periodicFbm2D(u, v, basePeriod, octaves, seed);
      const n1 = periodicFbm2D(u, v, basePeriod * 2, Math.max(1, octaves - 1), seed + 997);
      const n2 = periodicFbm2D(u, v, basePeriod, 2, seed + 2029);
      const idx = (y * size + x) * 4;
      noiseData[idx] = Math.round(n0 * 255);
      noiseData[idx + 1] = Math.round(n1 * 255);
      noiseData[idx + 2] = Math.round(n2 * 255);
      noiseData[idx + 3] = Math.round(clamp(n0 * 0.65 + n1 * 0.35, 0, 1) * 255);
      potential[y * size + x] = periodicFbm2D(u, v, Math.max(2, Math.floor(basePeriod * 0.75)), 3, seed + 4099);
    }
  }

  const flowData = new Uint8Array(size * size * 4);
  const inv2Eps = size * 0.5;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dPsiDy = (potential[yp * size + x] - potential[ym * size + x]) * inv2Eps;
      const dPsiDx = (potential[y * size + xp] - potential[y * size + xm]) * inv2Eps;
      const vx = dPsiDy;
      const vy = -dPsiDx;
      const mag = Math.hypot(vx, vy);
      const scale = mag > 1e-5 ? Math.min(1, mag * 0.22) / mag : 0;
      const nx = vx * scale;
      const ny = vy * scale;
      const idx = (y * size + x) * 4;
      flowData[idx] = Math.round(clamp(nx * 0.5 + 0.5, 0, 1) * 255);
      flowData[idx + 1] = Math.round(clamp(ny * 0.5 + 0.5, 0, 1) * 255);
      flowData[idx + 2] = Math.round(clamp(mag * 0.22, 0, 1) * 255);
      flowData[idx + 3] = noiseData[idx];
    }
  }

  const configureTex = (data: Uint8Array): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.NoColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };

  const noiseTexture = configureTex(noiseData);
  const flowmapTexture = configureTex(flowData);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    noiseTexture.dispose();
    flowmapTexture.dispose();
  };

  return { noiseTexture, flowmapTexture, dispose };
}

const PCG_3D_NOISE_GLSL = `
uint pcgHash(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float hash13(vec3 p) {
  uvec3 q = uvec3(ivec3(floor(p)));
  return float(pcgHash(q.x + pcgHash(q.y + pcgHash(q.z))) >> 8u) * (1.0 / 16777216.0);
}

float noise3d(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

float fbm3d(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * noise3d(p);
    p = p * 2.04 + vec3(13.1, 29.7, 7.3);
    amp *= 0.5;
  }
  return sum;
}

vec3 blackbodyLinear(float kelvin) {
  float T = clamp(kelvin, 1000.0, 6500.0);
  float u = (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T)
          / (1.0 + 8.42420235e-4 * T + 7.08145163e-7 * T * T);
  float v = (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T)
          / (1.0 - 2.89741816e-5 * T + 1.61456053e-7 * T * T);
  float denom = max(2.0 * u - 8.0 * v + 4.0, 1e-5);
  float x = 3.0 * u / denom;
  float y = max(2.0 * v / denom, 1e-5);
  vec3 xyz = vec3(x / y, 1.0, (1.0 - x - y) / y);
  vec3 rgb = xyz * mat3(
    3.2406, -1.5372, -0.4986,
    -0.9689, 1.8758, 0.0415,
    0.0557, -0.2040, 1.0570
  );
  rgb = max(rgb, vec3(0.0));
  return rgb / max(max(rgb.r, rgb.g), max(rgb.b, 1e-6));
}

vec2 intersectUnitBox(vec3 ro, vec3 rd) {
  vec3 invRd = 1.0 / (rd + vec3(equal(rd, vec3(0.0))) * 1e-7);
  vec3 t0 = (-0.5 - ro) * invRd;
  vec3 t1 = (0.5 - ro) * invRd;
  vec3 tMin = min(t0, t1);
  vec3 tMax = max(t0, t1);
  float tNear = max(max(tMin.x, tMin.y), tMin.z);
  float tFar = min(min(tMax.x, tMax.y), tMax.z);
  return vec2(max(tNear, 0.0), tFar);
}
`;

export interface VolumetricFireOptions {
  width?: number;
  height?: number;
  depth?: number;
  intensity?: number;
  speed?: number;
  turbulence?: number;
  sootExtinction?: number;
  minTempK?: number;
  maxTempK?: number;
  buoyancyScale?: number;
  blueRoot?: number;
  noiseTexture3d?: THREE.Data3DTexture | null;
  steps?: number;
  seed?: number;
  depthTexture?: THREE.DepthTexture | null;
  depthSoftness?: number;
  cameraNear?: number;
  cameraFar?: number;
}

export function createVolumetricNoise3DTarget(size = 96): THREE.WebGL3DRenderTarget {
  const dim = clamp(Math.round(positiveOr(size, 96)), 16, 128);
  const rt = new THREE.WebGL3DRenderTarget(dim, dim, dim, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  Object.assign(rt.texture, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  rt.texture.wrapS = THREE.RepeatWrapping;
  rt.texture.wrapT = THREE.RepeatWrapping;
  rt.texture.wrapR = THREE.RepeatWrapping;
  return rt;
}

export interface VolumetricFireHandle {
  mesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  update: (t: number) => void;
  setIntensity: (v: number) => void;
  setDepthTexture: (tex: THREE.DepthTexture | null, near?: number, far?: number) => void;
  dispose: () => void;
}

const VOL_BOX_VERTEX = `
out vec3 vLocalPos;
out vec3 vLocalCam;
out vec4 vClipPos;
out float vLinearDepth;

void main() {
  vLocalPos = position;
  vLocalCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vLinearDepth = -mv.z;
  vClipPos = projectionMatrix * mv;
  gl_Position = vClipPos;
}
`;

const VOL_FIRE_FRAGMENT = `
precision highp float;
${PCG_3D_NOISE_GLSL}
${DEPTH_FADE_GLSL}

uniform float uTime;
uniform float uSpeed;
uniform float uIntensity;
uniform float uTurbulence;
uniform float uSootExtinction;
uniform float uMinTempK;
uniform float uMaxTempK;
uniform float uBuoyancyY0;
uniform float uBlueRoot;
uniform float uSeed;
uniform int uSteps;
uniform vec3 uBoxScale;
uniform sampler3D uNoise3d;
uniform float uHasNoise3d;
uniform sampler2D uDepthTex;
uniform float uHasDepth;
uniform float uDepthSoftness;
uniform float uCamNear;
uniform float uCamFar;

in vec3 vLocalPos;
in vec3 vLocalCam;
in vec4 vClipPos;
in float vLinearDepth;
out vec4 fragColor;

float fireIgn(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float fireNoiseSample(vec3 p) {
  if (uHasNoise3d > 0.5) {
    return textureLod(uNoise3d, p * 0.16, 0.0).r;
  }
  return noise3d(p);
}

float fbm3dBandLimited(vec3 p, float ppc) {
  float n0 = fireNoiseSample(p);
  float w1 = smoothstep(4.0, 9.0, ppc / 2.07);
  float w2 = smoothstep(5.0, 11.0, ppc / 3.4);
  float w3 = smoothstep(6.0, 13.0, ppc / 6.8);
  vec3 p1 = p * 2.07 + vec3(13.1, 29.7, 7.3);
  vec3 p2 = p1 * 1.64 + vec3(9.1, 17.3, 5.1);
  vec3 p3 = p2 * 2.0 + vec3(5.2, 11.4, 19.7);
  float sum = 0.5 * n0;
  float norm = 0.5;
  if (w1 > 0.001) {
    sum += 0.25 * w1 * fireNoiseSample(p1);
    norm += 0.25 * w1;
  }
  if (w2 > 0.001) {
    sum += 0.125 * w2 * fireNoiseSample(p2);
    norm += 0.125 * w2;
  }
  if (w3 > 0.001) {
    sum += 0.0625 * w3 * fireNoiseSample(p3);
    norm += 0.0625 * w3;
  }
  return mix(0.5, sum / max(norm, 1e-4), clamp(norm * 1.07, 0.0, 1.0));
}

float fireDensityAt(vec3 p, float timeFlow, float ppc, out float outH, out float outN) {
  float h = clamp(p.y + 0.5, 0.0, 1.0);
  float yAdv = uBuoyancyY0 * log(1.0 + max(h, 0.0) / max(uBuoyancyY0, 0.05)) - timeFlow;
  vec3 q = vec3(p.x * 3.4 + uSeed, yAdv * 3.2, p.z * 3.4 - uSeed * 0.7);
  float warp = fbm3dBandLimited(q * 1.15, ppc);
  float warpZ = fbm3dBandLimited(q + 5.2, ppc);
  vec3 warped = vec3(p.x + (warp - 0.5) * uTurbulence * h, yAdv * 2.6, p.z + (warpZ - 0.5) * uTurbulence * h);
  float n = fbm3dBandLimited(warped * 2.2, ppc * 0.55);

  float taper = mix(0.42, 0.06, pow(max(h, 0.0), 1.15));
  float radial = length(p.xz + vec2(warp - 0.5, n - 0.5) * 0.16 * h);
  float coreShape = (1.0 - smoothstep(0.0, max(taper, 1e-4), radial)) * smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.48, 1.0, h));
  outH = h;
  outN = n;
  return coreShape * (0.45 + 1.15 * n) - 0.14;
}

void main() {
  vec3 ro = vLocalCam;
  vec3 rawRd = vLocalPos - vLocalCam;
  float rdLen = length(rawRd);
  vec3 rd = rdLen > 1e-6 ? rawRd / rdLen : vec3(0.0, 0.0, -1.0);
  float pixelAngle = max(length(fwidth(rd)), 1e-5);
  if (rdLen < 1e-6) discard;
  vec2 hit = intersectUnitBox(ro, rd);
  if (hit.y <= hit.x) discard;

  int steps = clamp(uSteps, 12, 64);
  float rayLen = hit.y - hit.x;
  float ds = rayLen / float(steps);
  float jitter = fireIgn(gl_FragCoord.xy + vec2(uSeed * 13.7));
  float t = hit.x + jitter * ds;
  float tPrev = hit.x;
  bool inside = false;
  float worldPerLocal = max(length(rd * uBoxScale), 1e-4);

  vec3 accum = vec3(0.0);
  float transmittance = 1.0;
  float blueWeight = 0.0;
  float coverage = 0.0;
  float timeFlow = uTime * uSpeed;

  for (int i = 0; i < 64; i++) {
    if (i >= steps || transmittance < 0.02) break;
    vec3 p = ro + rd * t;
    float ppc = 1.0 / max(t * pixelAngle * 3.4, 1e-5);
    float h = 0.0;
    float n = 0.0;
    float signedD = fireDensityAt(p, timeFlow, ppc, h, n);

    if (signedD <= 0.0) {
      inside = false;
      tPrev = t;
      t += ds;
      continue;
    }

    if (!inside) {
      float ta = tPrev;
      float tb = t;
      for (int k = 0; k < 4; k++) {
        float tm = 0.5 * (ta + tb);
        float bh = 0.0;
        float bn = 0.0;
        if (fireDensityAt(ro + rd * tm, timeFlow, ppc, bh, bn) > 0.0) tb = tm;
        else ta = tm;
      }
      t = tb + ds * 0.15;
      p = ro + rd * t;
      signedD = fireDensityAt(p, timeFlow, ppc, h, n);
      inside = true;
      if (signedD <= 0.0) {
        tPrev = t;
        t += ds;
        continue;
      }
    }

    vec3 edgeDist = vec3(0.5) - abs(p);
    float boxEdgeFade = smoothstep(0.0, 0.08, min(edgeDist.x, min(edgeDist.y, edgeDist.z)));
    float lensFade = smoothstep(0.15, 0.65, t * worldPerLocal);
    float marchEdgeFade = smoothstep(hit.x, hit.x + ds, t) * (1.0 - smoothstep(hit.y - ds, hit.y, t));
    float density = max(0.0, signedD) * boxEdgeFade * lensFade * mix(0.45, 1.0, marchEdgeFade);

    if (density > 0.002) {
      float tempNorm = clamp(density * (1.25 - 0.85 * h), 0.0, 1.0);
      float kelvin = mix(uMinTempK, uMaxTempK, pow(max(tempNorm, 0.0), 0.75));
      float emissionPower = pow(max(tempNorm, 0.0), 1.7) * uIntensity * 4.5;
      vec3 emit = blackbodyLinear(kelvin) * emissionPower;

      float soot = smoothstep(0.32, 0.92, h) * density * uSootExtinction;
      float sigmaT = density * 2.4 + soot * 5.0;
      float stepTrans = exp(-sigmaT * ds);
      float stepAlpha = 1.0 - stepTrans;
      float weight = transmittance * stepAlpha / max(sigmaT, 1e-4) * density * 3.0;
      accum += emit * weight;
      coverage += transmittance * stepAlpha;
      float skin = clamp(1.0 - density * 1.4, 0.0, 1.0);
      blueWeight += uBlueRoot * (1.0 - smoothstep(0.0, 0.14, h)) * skin * skin * stepAlpha * transmittance;
      transmittance *= stepTrans;
    }
    tPrev = t;
    t += ds;
  }

  float blueRatio = blueWeight / max(coverage, 1e-4);
  float bw = smoothstep(0.18, 0.45, blueRatio * 2.4) * 0.9;
  accum = mix(accum, vec3(0.05, 0.26, 1.2) * coverage * uIntensity, bw);

  float alpha = clamp(1.0 - transmittance, 0.0, 1.0);
  if (uHasDepth > 0.5) {
    vec2 screenUv = (vClipPos.xy / max(vClipPos.w, 1e-5)) * 0.5 + 0.5;
    float soft = softDepthFade(uDepthTex, screenUv, vLinearDepth, uCamNear, uCamFar, uDepthSoftness);
    accum *= soft;
    alpha *= soft;
  }
  if (alpha < 0.002 && length(accum) < 0.002) discard;
  fragColor = vec4(max(accum, vec3(0.0)), alpha);
}
`;

export function createVolumetricFire(opts: VolumetricFireOptions = {}): VolumetricFireHandle {
  const width = positiveOr(opts.width, 1.2);
  const height = positiveOr(opts.height, 2.2);
  const depth = positiveOr(opts.depth, width);
  const fallbackDepth = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  fallbackDepth.needsUpdate = true;
  const fallbackNoise3d = new THREE.Data3DTexture(new Uint16Array([0, 0, 0, 0]), 1, 1, 1);
  fallbackNoise3d.format = THREE.RGBAFormat;
  fallbackNoise3d.type = THREE.HalfFloatType;
  fallbackNoise3d.minFilter = THREE.LinearFilter;
  fallbackNoise3d.magFilter = THREE.LinearFilter;
  fallbackNoise3d.generateMipmaps = false;
  fallbackNoise3d.needsUpdate = true;

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const boxScale = new THREE.Vector3(width, height, depth);
  const material = new THREE.ShaderMaterial({
    name: "volumetric-fire",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uTime: { value: 0 },
      uSpeed: { value: positiveOr(opts.speed, 1.8) },
      uIntensity: { value: Math.max(0, finiteOr(opts.intensity, 2.6)) },
      uTurbulence: { value: clamp(finiteOr(opts.turbulence, 0.42), 0, 1.5) },
      uSootExtinction: { value: Math.max(0, finiteOr(opts.sootExtinction, 1.4)) },
      uMinTempK: { value: clamp(finiteOr(opts.minTempK, 1100), 1000, 4000) },
      uMaxTempK: { value: clamp(finiteOr(opts.maxTempK, 5600), 2000, 6500) },
      uBuoyancyY0: { value: positiveOr(opts.buoyancyScale, 0.35) },
      uBlueRoot: { value: clamp(finiteOr(opts.blueRoot, 0.55), 0, 2) },
      uSeed: { value: finiteOr(opts.seed, 3.17) },
      uSteps: { value: clamp(Math.round(positiveOr(opts.steps, 36)), 12, 64) },
      uBoxScale: { value: boxScale },
      uNoise3d: { value: opts.noiseTexture3d ?? fallbackNoise3d },
      uHasNoise3d: { value: opts.noiseTexture3d ? 1 : 0 },
      uDepthTex: { value: opts.depthTexture ?? fallbackDepth },
      uHasDepth: { value: opts.depthTexture ? 1 : 0 },
      uDepthSoftness: { value: positiveOr(opts.depthSoftness, 0.45) },
      uCamNear: { value: positiveOr(opts.cameraNear, 0.1) },
      uCamFar: { value: positiveOr(opts.cameraFar, 500) },
    },
    vertexShader: VOL_BOX_VERTEX,
    fragmentShader: VOL_FIRE_FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.NormalBlending,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "volumetric-fire";
  mesh.userData.cannotReceiveAO = true;
  mesh.scale.copy(boxScale);
  mesh.position.y = height * 0.5;

  const update = (t: number): void => {
    material.uniforms.uTime.value = Number.isFinite(t) ? t : 0;
    mesh.updateWorldMatrix(true, false);
    mesh.getWorldScale(boxScale);
  };

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uIntensity.value = Math.max(0, v);
  };

  const setDepthTexture = (tex: THREE.DepthTexture | null, near?: number, far?: number): void => {
    material.uniforms.uDepthTex.value = tex ?? fallbackDepth;
    material.uniforms.uHasDepth.value = tex ? 1 : 0;
    if (near !== undefined && Number.isFinite(near) && near > 0) {
      material.uniforms.uCamNear.value = near;
    }
    if (far !== undefined && Number.isFinite(far) && far > 0) {
      material.uniforms.uCamFar.value = far;
    }
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
    fallbackDepth.dispose();
    fallbackNoise3d.dispose();
  };

  return { mesh, material, update, setIntensity, setDepthTexture, dispose };
}

export interface VolumetricExplosionOptions {
  origin?: Vec3Like;
  triggerAt?: number;
  duration?: number;
  radius?: number;
  intensity?: number;
  smokeDensity?: number;
  shockwaveRadius?: number;
  emberCount?: number;
  steps?: number;
  seed?: number;
  sunDir?: Vec3Like;
}

export interface VolumetricExplosionHandle {
  group: THREE.Group;
  fireballMesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  shockwaveMesh: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;
  embersMesh: THREE.InstancedMesh;
  at: (t: number) => void;
  update: (t: number) => void;
  setOrigin: (pos: Vec3Like) => void;
  dispose: () => void;
}

const EXPLOSION_FRAGMENT = `
precision highp float;
${PCG_3D_NOISE_GLSL}

uniform float uAge;
uniform float uDuration;
uniform float uIntensity;
uniform float uSmokeDensity;
uniform float uSeed;
uniform vec3 uSunDir;
uniform int uSteps;

in vec3 vLocalPos;
in vec3 vLocalCam;
out vec4 fragColor;

void main() {
  float u = clamp(uAge / max(uDuration, 0.05), 0.0, 1.0);
  if (uAge < 0.0 || u >= 1.0) discard;

  vec3 ro = vLocalCam;
  vec3 rawRd = vLocalPos - vLocalCam;
  float rdLen = length(rawRd);
  if (rdLen < 1e-6) discard;
  vec3 rd = rawRd / rdLen;
  vec2 hit = intersectUnitBox(ro, rd);
  if (hit.y <= hit.x) discard;

  int steps = clamp(uSteps, 12, 56);
  float ds = (hit.y - hit.x) / float(steps);
  float jitter = hash13(vec3(gl_FragCoord.xy, uSeed + floor(uAge * 24.0)));
  float t = hit.x + jitter * ds;

  float blastR = mix(0.06, 0.46, pow(max(u, 1e-4), 0.38));
  float riseY = u * 0.24;
  float fireCool = exp(-u * 3.6);
  float fadeOut = 1.0 - smoothstep(0.68, 1.0, u);
  vec3 sunDir = normalize(uSunDir);

  vec3 accum = vec3(0.0);
  float trans = 1.0;

  for (int i = 0; i < 56; i++) {
    if (i >= steps || trans < 0.02) break;
    vec3 p = ro + rd * t;
    vec3 rel = p - vec3(0.0, riseY - 0.1, 0.0);
    float dist = length(rel);
    float billow = fbm3d(rel * 4.8 - vec3(0.0, u * 2.2, 0.0) + uSeed);
    float shell = blastR + (billow - 0.45) * 0.18 * (0.4 + 0.6 * u);
    float inside = 1.0 - smoothstep(max(shell * 0.2, 0.0), max(shell, 1e-4), dist);
    float density = inside * (0.55 + 0.9 * billow) * fadeOut;

    if (density > 0.004) {
      float coreMask = 1.0 - smoothstep(0.0, max(shell * 0.85, 1e-4), dist);
      float tempNorm = clamp(fireCool * (0.45 + 0.85 * coreMask) * (0.6 + 0.6 * billow), 0.0, 1.0);
      float kelvin = mix(1050.0, 5800.0, tempNorm);
      vec3 emit = blackbodyLinear(kelvin) * pow(max(tempNorm, 0.0), 2.1) * uIntensity * 6.0;

      float lightSample = fbm3d((rel + sunDir * 0.14) * 4.8 - vec3(0.0, u * 2.2, 0.0) + uSeed);
      float selfShadow = exp(-max(lightSample, 0.0) * uSmokeDensity * 1.4);
      vec3 smokeLit = vec3(0.11, 0.1, 0.095) * (0.28 + 0.72 * selfShadow);

      float sigmaT = density * (2.5 + uSmokeDensity * 4.5);
      float stepTrans = exp(-sigmaT * ds);
      vec3 source = emit + smokeLit * density * uSmokeDensity * 2.2;
      accum += trans * source * (1.0 - stepTrans) / max(sigmaT, 1e-4) * 2.2;
      trans *= stepTrans;
    }
    t += ds;
  }

  float alpha = clamp(1.0 - trans, 0.0, 1.0);
  if (alpha < 0.002 && length(accum) < 0.002) discard;
  fragColor = vec4(max(accum, vec3(0.0)), alpha);
}
`;

const SHOCKWAVE_VERTEX = `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SHOCKWAVE_FRAGMENT = `
precision highp float;
uniform float uProgress;
uniform float uIntensity;
in vec2 vUv;
out vec4 fragColor;

void main() {
  if (uProgress <= 0.0 || uProgress >= 1.0) discard;
  float r = length(vUv - 0.5) * 2.0;
  float ring = exp(-pow(max(abs(r - 0.86) * 8.5, 0.0), 2.0));
  float env = (1.0 - smoothstep(0.05, 1.0, uProgress)) * smoothstep(0.0, 0.06, uProgress);
  float a = clamp(ring * env * 0.8, 0.0, 1.0);
  if (a < 0.002) discard;
  vec3 col = mix(vec3(1.0, 0.78, 0.5), vec3(0.72, 0.68, 0.64), uProgress) * uIntensity;
  fragColor = vec4(col, a);
}
`;

export function createVolumetricExplosion(
  opts: VolumetricExplosionOptions = {},
): VolumetricExplosionHandle {
  const triggerAt = finiteOr(opts.triggerAt, 0);
  const duration = positiveOr(opts.duration, 3.5);
  const radius = positiveOr(opts.radius, 5.5);
  const shockRadius = positiveOr(opts.shockwaveRadius, radius * 2.4);
  const intensity = Math.max(0, finiteOr(opts.intensity, 3.2));
  const emberCount = clamp(Math.round(positiveOr(opts.emberCount, 140)), 8, 600);
  const seed = Math.round(finiteOr(opts.seed, 73));
  const sunDir = toVec3(opts.sunDir, [0.4, 0.85, 0.35]).normalize();

  const group = new THREE.Group();
  group.name = "volumetric-explosion";
  group.userData.cannotReceiveAO = true;
  group.position.copy(toVec3(opts.origin, [0, 0, 0]));

  const fireballGeo = new THREE.BoxGeometry(1, 1, 1);
  const fireballMat = new THREE.ShaderMaterial({
    name: "volumetric-explosion-fireball",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uAge: { value: -1 },
      uDuration: { value: duration },
      uIntensity: { value: intensity },
      uSmokeDensity: { value: positiveOr(opts.smokeDensity, 1.5) },
      uSeed: { value: seed * 0.137 },
      uSunDir: { value: sunDir },
      uSteps: { value: clamp(Math.round(positiveOr(opts.steps, 32)), 12, 56) },
    },
    vertexShader: VOL_BOX_VERTEX,
    fragmentShader: EXPLOSION_FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.BackSide,
  });
  const fireballMesh = new THREE.Mesh(fireballGeo, fireballMat);
  fireballMesh.name = "explosion-fireball";
  fireballMesh.scale.setScalar(radius * 2);
  fireballMesh.position.y = radius * 0.55;
  group.add(fireballMesh);

  const shockGeo = new THREE.RingGeometry(0.15, 0.5, 48);
  shockGeo.rotateX(-Math.PI / 2);
  const shockMat = new THREE.ShaderMaterial({
    name: "volumetric-explosion-shockwave",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uProgress: { value: 0 },
      uIntensity: { value: intensity * 0.65 },
    },
    vertexShader: SHOCKWAVE_VERTEX,
    fragmentShader: SHOCKWAVE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const shockwaveMesh = new THREE.Mesh(shockGeo, shockMat);
  shockwaveMesh.name = "explosion-shockwave";
  shockwaveMesh.position.y = 0.08;
  group.add(shockwaveMesh);

  const emberGeo = new THREE.PlaneGeometry(0.05, 0.24);
  const emberMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffffff).multiplyScalar(3.2),
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const embersMesh = new THREE.InstancedMesh(emberGeo, emberMat, emberCount);
  embersMesh.name = "explosion-embers";
  embersMesh.frustumCulled = false;
  embersMesh.instanceColor = new THREE.InstancedBufferAttribute(
    new Float32Array(emberCount * 3).fill(1),
    3,
  );
  group.add(embersMesh);

  const rand = mulberry32(seed);
  const velX = new Float32Array(emberCount);
  const velY = new Float32Array(emberCount);
  const velZ = new Float32Array(emberCount);
  const lifeArr = new Float32Array(emberCount);
  const delayArr = new Float32Array(emberCount);
  const sizeArr = new Float32Array(emberCount);

  for (let i = 0; i < emberCount; i++) {
    const theta = rand() * TAU;
    const elev = Math.acos(1 - rand() * 0.92);
    const spd = radius * (1.2 + rand() * 2.8);
    velX[i] = Math.sin(elev) * Math.cos(theta) * spd;
    velY[i] = Math.max(0.25, Math.cos(elev)) * spd * 1.15;
    velZ[i] = Math.sin(elev) * Math.sin(theta) * spd;
    lifeArr[i] = duration * (0.35 + rand() * 0.6);
    delayArr[i] = rand() * 0.08;
    sizeArr[i] = 0.55 + rand() * 0.95;
  }

  const dummyMat = new THREE.Matrix4();
  const dummyPos = new THREE.Vector3();
  const dummyQuat = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();
  const velDir = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const emberColor = new THREE.Color();
  const drag = 1.35;
  const gravity = -9.81;

  const at = (t: number): void => {
    const time = Number.isFinite(t) ? t : 0;
    const age = time - triggerAt;
    const active = age >= 0 && age <= duration;

    fireballMat.uniforms.uAge.value = age;
    fireballMesh.visible = active;

    const shockProgress = clamp(age / Math.max(duration * 0.32, 0.1), 0, 1);
    shockMat.uniforms.uProgress.value = age >= 0 && shockProgress < 1 ? shockProgress : 0;
    const sScale = Math.max(0.01, shockRadius * 2 * Math.pow(Math.max(shockProgress, 1e-4), 0.55));
    shockwaveMesh.scale.set(sScale, 1, sScale);
    shockwaveMesh.visible = age >= 0 && shockProgress < 1;

    embersMesh.visible = active;
    if (active) {
      for (let i = 0; i < emberCount; i++) {
        const eAge = age - delayArr[i];
        const eLife = lifeArr[i];
        if (eAge < 0 || eAge >= eLife) {
          dummyScale.set(0, 0, 0);
          dummyPos.set(0, 0, 0);
          dummyQuat.identity();
          dummyMat.compose(dummyPos, dummyQuat, dummyScale);
          embersMesh.setMatrixAt(i, dummyMat);
          continue;
        }
        const expD = Math.exp(-drag * eAge);
        const a = (1 - expD) / drag;
        const b = (eAge - a) / drag;
        const px = velX[i] * a;
        const py = Math.max(0.02, velY[i] * a + gravity * b);
        const pz = velZ[i] * a;
        const vxNow = velX[i] * expD;
        const vyNow = velY[i] * expD + gravity * a;
        const vzNow = velZ[i] * expD;
        const spdNow = Math.hypot(vxNow, vyNow, vzNow);

        dummyPos.set(px, py, pz);
        if (spdNow > 1e-4) {
          velDir.set(vxNow / spdNow, vyNow / spdNow, vzNow / spdNow);
          dummyQuat.setFromUnitVectors(yAxis, velDir);
        } else {
          dummyQuat.identity();
        }
        const u = clamp(eAge / eLife, 0, 1);
        const fade = 1 - u * u;
        const sc = sizeArr[i] * fade;
        dummyScale.set(sc, sc * (1 + spdNow * 0.18), sc);
        dummyMat.compose(dummyPos, dummyQuat, dummyScale);
        embersMesh.setMatrixAt(i, dummyMat);

        emberColor.setRGB(1.0 * fade, Math.max(0.08, 0.72 * (1 - u)) * fade, Math.max(0.02, 0.25 * (1 - u) * (1 - u)) * fade);
        embersMesh.setColorAt(i, emberColor);
      }
      embersMesh.instanceMatrix.needsUpdate = true;
      if (embersMesh.instanceColor) embersMesh.instanceColor.needsUpdate = true;
    }
  };

  at(triggerAt);

  const setOrigin = (pos: Vec3Like): void => {
    group.position.copy(toVec3(pos, [0, 0, 0]));
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    fireballGeo.dispose();
    fireballMat.dispose();
    shockGeo.dispose();
    shockMat.dispose();
    embersMesh.dispose();
    emberGeo.dispose();
    emberMat.dispose();
  };

  return {
    group,
    fireballMesh,
    shockwaveMesh,
    embersMesh,
    at,
    update: at,
    setOrigin,
    dispose,
  };
}

export interface ElectricalArcOptions {
  start?: Vec3Like;
  end?: Vec3Like;
  segments?: number;
  branches?: number;
  branchSegments?: number;
  width?: number;
  jitter?: number;
  flickerHz?: number;
  coreColor?: THREE.ColorRepresentation;
  glowColor?: THREE.ColorRepresentation;
  intensity?: number;
  seed?: number;
}

export interface ElectricalArcHandle {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  update: (t: number) => void;
  setEndpoints: (start: Vec3Like, end: Vec3Like) => void;
  setIntensity: (v: number) => void;
  dispose: () => void;
}

const ARC_VERTEX = `
in float aAcross;
in float aAlong;
in float aBranch;
out float vAcross;
out float vAlong;
out float vBranch;

void main() {
  vAcross = aAcross;
  vAlong = aAlong;
  vBranch = aBranch;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const ARC_FRAGMENT = `
precision highp float;
uniform vec3 uCoreColor;
uniform vec3 uGlowColor;
uniform float uIntensity;
in float vAcross;
in float vAlong;
in float vBranch;
out vec4 fragColor;

void main() {
  float d = abs(vAcross);
  float core = exp(-pow(max(d * 4.8, 0.0), 2.0));
  float halo = exp(-pow(max(d * 1.85, 0.0), 1.6));
  float tipFade = smoothstep(0.0, 0.05, vAlong) * (1.0 - smoothstep(0.92, 1.0, vAlong));
  float branchScale = mix(1.0, 0.62, vBranch);
  vec3 col = (uCoreColor * core * 1.8 + uGlowColor * halo) * uIntensity * branchScale * tipFade;
  float alpha = clamp((core + halo * 0.7) * tipFade, 0.0, 1.0);
  if (alpha < 0.002) discard;
  fragColor = vec4(max(col, vec3(0.0)), alpha);
}
`;

export function createElectricalArc(opts: ElectricalArcOptions = {}): ElectricalArcHandle {
  const mainSegments = clamp(Math.round(positiveOr(opts.segments, 24)), 4, 96);
  const branchCount = clamp(Math.round(finiteOr(opts.branches, 4)), 0, 16);
  const branchSegments = clamp(Math.round(positiveOr(opts.branchSegments, 8)), 2, 32);
  const baseWidth = positiveOr(opts.width, 0.14);
  const jitter = Math.max(0, finiteOr(opts.jitter, 0.45));
  const flickerHz = positiveOr(opts.flickerHz, 18);
  const seed = Math.round(finiteOr(opts.seed, 109));

  const startPos = toVec3(opts.start, [0, 0, 0]);
  const endPos = toVec3(opts.end, [0, 4, 0]);

  const totalQuads = (mainSegments + branchCount * branchSegments) * 2;
  const maxVerts = totalQuads * 4;
  const positions = new Float32Array(maxVerts * 3);
  const across = new Float32Array(maxVerts);
  const along = new Float32Array(maxVerts);
  const branchAttr = new Float32Array(maxVerts);
  const indices: number[] = [];

  for (let q = 0; q < totalQuads; q++) {
    const v = q * 4;
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", posAttr);
  geometry.setAttribute("aAcross", new THREE.BufferAttribute(across, 1));
  geometry.setAttribute("aAlong", new THREE.BufferAttribute(along, 1));
  geometry.setAttribute("aBranch", new THREE.BufferAttribute(branchAttr, 1));
  geometry.setIndex(indices);

  const material = new THREE.ShaderMaterial({
    name: "electrical-arc",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uCoreColor: { value: new THREE.Color(opts.coreColor ?? "#eef8ff") },
      uGlowColor: { value: new THREE.Color(opts.glowColor ?? "#42a8ff") },
      uIntensity: { value: Math.max(0, finiteOr(opts.intensity, 3.6)) },
    },
    vertexShader: ARC_VERTEX,
    fragmentShader: ARC_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.MaxEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneFactor,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "electrical-arc";
  mesh.frustumCulled = false;

  const tmpDir = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const tmpUp = new THREE.Vector3();
  const refUp = new THREE.Vector3(0, 1, 0);
  const refX = new THREE.Vector3(1, 0, 0);

  const writeRibbonSegment = (
    quadIdx: number,
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    sideVec: THREE.Vector3,
    w0: number,
    w1: number,
    a0: number,
    a1: number,
    isBranch: number,
  ): void => {
    const vBase = quadIdx * 4;
    const pOff = vBase * 3;
    positions[pOff] = p0.x - sideVec.x * w0;
    positions[pOff + 1] = p0.y - sideVec.y * w0;
    positions[pOff + 2] = p0.z - sideVec.z * w0;

    positions[pOff + 3] = p0.x + sideVec.x * w0;
    positions[pOff + 4] = p0.y + sideVec.y * w0;
    positions[pOff + 5] = p0.z + sideVec.z * w0;

    positions[pOff + 6] = p1.x + sideVec.x * w1;
    positions[pOff + 7] = p1.y + sideVec.y * w1;
    positions[pOff + 8] = p1.z + sideVec.z * w1;

    positions[pOff + 9] = p1.x - sideVec.x * w1;
    positions[pOff + 10] = p1.y - sideVec.y * w1;
    positions[pOff + 11] = p1.z - sideVec.z * w1;

    across[vBase] = -1;
    across[vBase + 1] = 1;
    across[vBase + 2] = 1;
    across[vBase + 3] = -1;

    along[vBase] = a0;
    along[vBase + 1] = a0;
    along[vBase + 2] = a1;
    along[vBase + 3] = a1;

    branchAttr[vBase] = isBranch;
    branchAttr[vBase + 1] = isBranch;
    branchAttr[vBase + 2] = isBranch;
    branchAttr[vBase + 3] = isBranch;
  };

  let lastBucket = Number.NaN;
  let endpointsDirty = true;

  const rebuild = (bucket: number): void => {
    tmpDir.subVectors(endPos, startPos);
    const span = Math.max(tmpDir.length(), 1e-4);
    tmpDir.divideScalar(span);
    tmpRight
      .crossVectors(Math.abs(tmpDir.y) < 0.96 ? refUp : refX, tmpDir)
      .normalize();
    tmpUp.crossVectors(tmpDir, tmpRight).normalize();

    const frameSeed = pcgUint((seed >>> 0) ^ pcgUint((bucket + 0x9e3779b9) >>> 0));
    const rand = mulberry32(frameSeed);

    const mainPts: THREE.Vector3[] = [];
    for (let i = 0; i <= mainSegments; i++) {
      const f = i / mainSegments;
      const env = Math.sin(f * Math.PI);
      const dispR = (rand() * 2 - 1) * jitter * env;
      const dispU = (rand() * 2 - 1) * jitter * env;
      mainPts.push(
        new THREE.Vector3()
          .lerpVectors(startPos, endPos, f)
          .addScaledVector(tmpRight, dispR)
          .addScaledVector(tmpUp, dispU),
      );
    }

    let qCursor = 0;
    for (let i = 0; i < mainSegments; i++) {
      const a0 = i / mainSegments;
      const a1 = (i + 1) / mainSegments;
      const w0 = baseWidth * (0.6 + 0.4 * Math.sin(a0 * Math.PI));
      const w1 = baseWidth * (0.6 + 0.4 * Math.sin(a1 * Math.PI));
      writeRibbonSegment(qCursor++, mainPts[i], mainPts[i + 1], tmpRight, w0, w1, a0, a1, 0);
      writeRibbonSegment(qCursor++, mainPts[i], mainPts[i + 1], tmpUp, w0, w1, a0, a1, 0);
    }

    for (let b = 0; b < branchCount; b++) {
      const attachIdx = clamp(
        Math.floor((0.18 + ((b + 0.5) / Math.max(branchCount, 1)) * 0.64) * mainSegments),
        1,
        mainSegments - 1,
      );
      const origin = mainPts[attachIdx];
      const angle = rand() * TAU;
      const branchLen = span * (0.16 + rand() * 0.24);
      const bDir = tmpDir
        .clone()
        .multiplyScalar(0.55)
        .addScaledVector(tmpRight, Math.cos(angle) * 0.72)
        .addScaledVector(tmpUp, Math.sin(angle) * 0.72)
        .normalize();

      const bPts: THREE.Vector3[] = [origin.clone()];
      for (let s = 1; s <= branchSegments; s++) {
        const f = s / branchSegments;
        const p = origin
          .clone()
          .addScaledVector(bDir, f * branchLen)
          .addScaledVector(tmpRight, (rand() * 2 - 1) * jitter * 0.45 * f)
          .addScaledVector(tmpUp, (rand() * 2 - 1) * jitter * 0.45 * f);
        bPts.push(p);
      }

      for (let s = 0; s < branchSegments; s++) {
        const a0 = s / branchSegments;
        const a1 = (s + 1) / branchSegments;
        const w0 = baseWidth * 0.52 * (1 - a0 * 0.75);
        const w1 = baseWidth * 0.52 * (1 - a1 * 0.75);
        writeRibbonSegment(qCursor++, bPts[s], bPts[s + 1], tmpRight, w0, w1, a0, a1, 1);
        writeRibbonSegment(qCursor++, bPts[s], bPts[s + 1], tmpUp, w0, w1, a0, a1, 1);
      }
    }

    posAttr.needsUpdate = true;
    (geometry.getAttribute("aAcross") as THREE.BufferAttribute).needsUpdate = true;
    (geometry.getAttribute("aAlong") as THREE.BufferAttribute).needsUpdate = true;
    (geometry.getAttribute("aBranch") as THREE.BufferAttribute).needsUpdate = true;
    geometry.computeBoundingSphere();
  };

  const update = (t: number): void => {
    const time = Number.isFinite(t) ? t : 0;
    const bucket = Math.floor(time * flickerHz);
    if (bucket !== lastBucket || endpointsDirty) {
      lastBucket = bucket;
      endpointsDirty = false;
      rebuild(bucket);
    }
  };

  update(0);

  const setEndpoints = (start: Vec3Like, end: Vec3Like): void => {
    startPos.copy(toVec3(start, [0, 0, 0]));
    endPos.copy(toVec3(end, [0, 4, 0]));
    endpointsDirty = true;
    rebuild(Number.isFinite(lastBucket) ? lastBucket : 0);
  };

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uIntensity.value = Math.max(0, v);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
  };

  return { mesh, material, update, setEndpoints, setIntensity, dispose };
}

export interface UnderwaterGodRaysOptions {
  width?: number;
  height?: number;
  depth?: number;
  waterSurfaceY?: number;
  sunDir?: Vec3Like;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  speed?: number;
  causticScale?: number;
  shaftFloor?: number;
  extinction?: Vec3Like;
  henyeyG?: number;
  seed?: number;
}

export interface UnderwaterGodRaysHandle {
  mesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  update: (t: number) => void;
  setSun: (dir: Vec3Like, color?: THREE.ColorRepresentation, intensity?: number) => void;
  setIntensity: (v: number) => void;
  dispose: () => void;
}

const UNDERWATER_RAYS_VERTEX = `
out vec3 vWorldPos;
out vec3 vLocalPos;
out vec3 vLocalCam;

void main() {
  vLocalPos = position;
  vLocalCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const UNDERWATER_RAYS_FRAGMENT = `
precision highp float;
${PCG_3D_NOISE_GLSL}

uniform float uTime;
uniform float uSpeed;
uniform float uIntensity;
uniform float uWaterSurfaceY;
uniform float uCausticScale;
uniform float uShaftFloor;
uniform float uHenyeyG;
uniform float uSeed;
uniform vec3 uSunDir;
uniform vec3 uColor;
uniform vec3 uExtinction;
uniform vec3 uBoxScale;
uniform vec3 uBoxCenter;

in vec3 vWorldPos;
in vec3 vLocalPos;
in vec3 vLocalCam;
out vec4 fragColor;

const float PI = 3.14159265359;

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float swell(vec2 p, float t) {
  p += 0.62 * vec2(sin(p.y * 0.57 + t * 0.21), sin(p.x * 0.49 - t * 0.17));
  return (sin(dot(p, vec2(0.86, 0.51)) + t * 0.29)
        + sin(dot(p, vec2(-0.42, 0.91)) * 1.23 - t * 0.24)
        + sin(dot(p, vec2(0.13, -0.99)) * 0.87 + t * 0.19)
        + sin(dot(p, vec2(-0.97, -0.24)) * 1.41 - t * 0.15)) * 0.25;
}

vec2 acrossSun(vec3 p, vec3 sunDir) {
  vec3 upRef = abs(sunDir.y) > 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 ex = normalize(cross(sunDir, upRef));
  vec3 ey = cross(ex, sunDir);
  return vec2(dot(p, ex), dot(p, ey)) * uCausticScale;
}

float shaftFocus(vec3 p, vec3 sunDir, float t) {
  float depth = max((uWaterSurfaceY - p.y) / max(abs(sunDir.y), 0.2), 0.0);
  float s = swell(acrossSun(p, sunDir), t);
  float focus = smoothstep(uShaftFloor, 1.0, s);
  return focus * focus * exp(-depth * 0.012);
}

float shaftWeb(vec3 p, vec3 sunDir, float t) {
  return pow(max(1.0 - abs(swell(acrossSun(p, sunDir) * 2.6 + vec2(3.1, 7.7), t * 1.35)), 0.0), 5.0);
}

float shaftLight(vec3 p, vec3 sunDir, float t) {
  return shaftFocus(p, sunDir, t) * (0.45 + 0.9 * shaftWeb(p, sunDir, t));
}

float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
}

void main() {
  vec3 ro = vLocalCam;
  vec3 rawRd = vLocalPos - vLocalCam;
  float rdLen = length(rawRd);
  if (rdLen < 1e-6) discard;
  vec3 rd = rawRd / rdLen;
  vec2 hit = intersectUnitBox(ro, rd);
  if (hit.y <= hit.x) discard;

  const float NEAR = 4.0;
  float worldPerLocal = max(length(rd * uBoxScale), 1e-4);
  float tStart = max(hit.x * worldPerLocal, NEAR);
  float tEnd = hit.y * worldPerLocal;
  if (tEnd <= tStart) discard;

  vec3 sunDir = normalize(uSunDir);
  vec3 rawVw = vWorldPos - cameraPosition;
  float vwLen = length(rawVw);
  vec3 viewWorld = vwLen > 1e-6 ? rawVw / vwLen : vec3(0.0, 0.0, -1.0);
  float cosTheta = dot(viewWorld, sunDir);
  float gPrimary = clamp(uHenyeyG, 0.0, 0.92);
  float gSecondary = clamp(uHenyeyG * 0.55, 0.0, 0.85);
  float dualPhase = 0.55 * hgPhase(cosTheta, gSecondary) + 0.45 * hgPhase(cosTheta, gPrimary);
  float phase = 0.65 + min(dualPhase, 2.5);
  float below = mix(0.45, 1.0, smoothstep(-0.45, 0.35, viewWorld.y));

  const int STEPS = 26;
  float jitter = ign(gl_FragCoord.xy + vec2(uSeed * 7.3));
  float timeAnim = uTime * uSpeed;

  vec3 scatter = vec3(0.0);
  float weightSum = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float f = (float(i) + jitter) / float(STEPS);
    float worldT = tStart + (tEnd - tStart) * f * f;
    float localT = worldT / worldPerLocal;
    vec3 localP = ro + rd * localT;
    vec3 worldP = localP * uBoxScale + uBoxCenter;
    float subDepth = max(uWaterSurfaceY - worldP.y, 0.0);
    float light = shaftLight(worldP, sunDir, timeAnim);
    vec3 depthT = exp(-max(uExtinction, vec3(0.0)) * (subDepth / max(abs(sunDir.y), 0.25)));
    float edgeMask = (1.0 - smoothstep(0.32, 0.5, abs(localP.x)))
      * (1.0 - smoothstep(0.32, 0.5, abs(localP.z)))
      * smoothstep(-0.5, -0.25, localP.y);
    float w = exp(-worldT * 0.06) * (0.08 + f);
    scatter += uColor * depthT * light * edgeMask * w;
    weightSum += w;
  }

  scatter /= max(weightSum, 1e-4);
  float mu = max(cosTheta, 0.0);
  float coreDepth = max(uWaterSurfaceY - (ro.y * uBoxScale.y + uBoxCenter.y), 0.0);
  vec3 sunCore = uColor * exp(-max(uExtinction, vec3(0.0)) * (coreDepth / max(abs(sunDir.y), 0.25))) * 0.16;
  scatter = mix(scatter, sunCore, pow(mu, 28.0));

  vec3 outCol = scatter * phase * below * uIntensity * 1.4;
  if (max(outCol.r, max(outCol.g, outCol.b)) < 0.001) discard;
  fragColor = vec4(max(outCol, vec3(0.0)), 1.0);
}
`;

export function createUnderwaterGodRays(
  opts: UnderwaterGodRaysOptions = {},
): UnderwaterGodRaysHandle {
  const width = positiveOr(opts.width, 18);
  const height = positiveOr(opts.height, 14);
  const depth = positiveOr(opts.depth, 18);
  const waterSurfaceY = finiteOr(opts.waterSurfaceY, 0);
  const sunDir = toVec3(opts.sunDir, [0.28, 0.9, -0.32]).normalize();
  const extinction = toVec3(opts.extinction, [0.35, 0.09, 0.045]);

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const boxScale = new THREE.Vector3(width, height, depth);
  const boxCenter = new THREE.Vector3(0, waterSurfaceY - height * 0.5, 0);

  const material = new THREE.ShaderMaterial({
    name: "underwater-god-rays",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uTime: { value: 0 },
      uSpeed: { value: positiveOr(opts.speed, 1.1) },
      uIntensity: { value: Math.max(0, finiteOr(opts.intensity, 1.6)) },
      uWaterSurfaceY: { value: waterSurfaceY },
      uCausticScale: { value: positiveOr(opts.causticScale, 0.35) },
      uShaftFloor: { value: clamp(finiteOr(opts.shaftFloor, -0.05), -0.9, 0.95) },
      uHenyeyG: { value: clamp(finiteOr(opts.henyeyG, 0.82), 0, 0.92) },
      uSeed: { value: finiteOr(opts.seed, 19.3) },
      uSunDir: { value: sunDir },
      uColor: { value: new THREE.Color(opts.color ?? "#7ceeff") },
      uExtinction: { value: extinction },
      uBoxScale: { value: boxScale },
      uBoxCenter: { value: boxCenter },
    },
    vertexShader: UNDERWATER_RAYS_VERTEX,
    fragmentShader: UNDERWATER_RAYS_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    side: THREE.BackSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "underwater-god-rays";
  mesh.scale.copy(boxScale);
  mesh.position.copy(boxCenter);

  const update = (t: number): void => {
    material.uniforms.uTime.value = Number.isFinite(t) ? t : 0;
    mesh.updateWorldMatrix(true, false);
    mesh.getWorldPosition(boxCenter);
    mesh.getWorldScale(boxScale);
  };

  const setSun = (
    dir: Vec3Like,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ): void => {
    const v = toVec3(dir, [0.28, 0.9, -0.32]);
    if (v.lengthSq() > 1e-10) {
      material.uniforms.uSunDir.value.copy(v).normalize();
    }
    if (color !== undefined) material.uniforms.uColor.value.set(color);
    if (intensity !== undefined && Number.isFinite(intensity)) {
      material.uniforms.uIntensity.value = Math.max(0, intensity);
    }
  };

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uIntensity.value = Math.max(0, v);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
  };

  return { mesh, material, update, setSun, setIntensity, dispose };
}
