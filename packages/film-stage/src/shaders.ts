import * as THREE from "three";

import {
  addMaterialHook,
  getMaterialHookUniforms,
  hasMaterialHook,
  type MaterialHook,
  shadowLike,
  type ShadowLikeResult,
} from "./material-hooks";

const WEATHERING_TIME_UNIFORMS = new WeakMap<THREE.Material, THREE.IUniform<number>>();
const WIND_HANDLES = new WeakMap<THREE.Material, FoliageWindHandle>();
const CAUSTICS_TIME_UNIFORMS = new WeakMap<THREE.Material, THREE.IUniform<number>>();
const REALISM_DEFAULTS_HOOKED = new WeakSet<THREE.Material>();

const WORLD_POS_EXPR = (varName: string) => `
vec4 ${varName} = vec4(transformed, 1.0);
#ifdef USE_BATCHING
  ${varName} = batchingMatrix * ${varName};
#endif
#ifdef USE_INSTANCING
  ${varName} = instanceMatrix * ${varName};
#endif
${varName} = modelMatrix * ${varName};
`;

const injectAfterChunk = (source: string, chunk: string, code: string): string => {
  const includeTag = `#include <${chunk}>`;
  if (source.includes(includeTag)) {
    return source.replace(includeTag, `${includeTag}\n${code}`);
  }
  const marker = `/*fs-after:${chunk}*/`;
  if (source.includes(marker)) {
    return source.replace(marker, `${marker}\n${code}`);
  }
  return source;
};

const COMMON_CHUNK = `#ifndef FS_CHUNK_COMMON
#define FS_CHUNK_COMMON
float fsSaturate(float x) { return clamp(x, 0.0, 1.0); }
vec3 fsSaturate(vec3 x) { return clamp(x, 0.0, 1.0); }

mat2 fsRot2(float a) {
  vec2 cs = normalize(vec2(cos(a), sin(a)));
  return mat2(cs.x, cs.y, -cs.y, cs.x);
}

float fsRemap(float x, float a, float b, float c, float d) {
  return c + (d - c) * (x - a) / (b - a);
}

float fsLinearstep(float a, float b, float x) {
  return clamp((x - a) / (b - a), 0.0, 1.0);
}

float fsCubicPulse(float c, float w, float x) {
  x = abs(x - c);
  if (x > w) return 0.0;
  x /= w;
  return 1.0 - x * x * (3.0 - 2.0 * x);
}

float fsExpImpulse(float x, float k) {
  float h = k * x;
  return h * exp(1.0 - h);
}

float fsGain(float x, float k) {
  float cx = clamp(x, 1e-5, 1.0 - 1e-5);
  float a = 0.5 * pow(2.0 * ((cx < 0.5) ? cx : 1.0 - cx), k);
  return (cx < 0.5) ? a : 1.0 - a;
}

float fsParabola(float x, float k) {
  return pow(max(4.0 * x * (1.0 - x), 1e-5), k);
}
#endif`;

const PCG_HASH_CHUNK = `#ifndef FS_CHUNK_PCG_HASH
#define FS_CHUNK_PCG_HASH
uint fsPcg1d(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

uvec2 fsPcg2d(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v;
}

uvec3 fsPcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

float fsHash12(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  return float(fsPcg1d(q.x + fsPcg1d(q.y)) >> 8u) * (1.0 / 16777216.0);
}

float fsHash13(vec3 p) {
  uvec3 q = uvec3(ivec3(floor(p)));
  return float(fsPcg1d(q.x + fsPcg1d(q.y + fsPcg1d(q.z))) >> 8u) * (1.0 / 16777216.0);
}

vec2 fsHash22(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  return vec2(fsPcg3d(uvec3(q, 0x2545u)).xy >> 8u) * (1.0 / 16777216.0);
}

vec3 fsHash32(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  return vec3(fsPcg3d(uvec3(q, 0x9E37u)) >> 8u) * (1.0 / 16777216.0);
}

vec3 fsHash33(vec3 p) {
  uvec3 q = uvec3(ivec3(floor(p)));
  return vec3(fsPcg3d(q) >> 8u) * (1.0 / 16777216.0);
}
#endif`;

const NOISE_CHUNK = `#ifndef FS_CHUNK_NOISE
#define FS_CHUNK_NOISE
vec2 fsQuinticFade(vec2 f) { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }
vec3 fsQuinticFade(vec3 f) { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }
vec2 fsQuinticFadeDeriv(vec2 f) { return 30.0 * f * f * (f * (f - 2.0) + 1.0); }
vec3 fsQuinticFadeDeriv(vec3 f) { return 30.0 * f * f * (f * (f - 2.0) + 1.0); }

vec3 fsValueNoiseD(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = fsQuinticFade(f), du = fsQuinticFadeDeriv(f);
  float a = fsHash12(i);
  float b = fsHash12(i + vec2(1.0, 0.0));
  float c = fsHash12(i + vec2(0.0, 1.0));
  float d = fsHash12(i + vec2(1.0, 1.0));
  float k1 = b - a, k2 = c - a, k3 = a - b - c + d;
  return vec3(
    a + k1 * u.x + k2 * u.y + k3 * u.x * u.y,
    du * vec2(k1 + k3 * u.y, k2 + k3 * u.x)
  );
}

float fsValueNoise(vec2 p) { return fsValueNoiseD(p).x; }

float fsValueNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = fsQuinticFade(f);
  return mix(
    mix(
      mix(fsHash13(i + vec3(0.0, 0.0, 0.0)), fsHash13(i + vec3(1.0, 0.0, 0.0)), u.x),
      mix(fsHash13(i + vec3(0.0, 1.0, 0.0)), fsHash13(i + vec3(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(fsHash13(i + vec3(0.0, 0.0, 1.0)), fsHash13(i + vec3(1.0, 0.0, 1.0)), u.x),
      mix(fsHash13(i + vec3(0.0, 1.0, 1.0)), fsHash13(i + vec3(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

vec2 fsLatticeGradient(vec2 cell) {
  float a = 6.283185307179586 * fsHash12(cell);
  return vec2(cos(a), sin(a));
}

vec3 fsGradientNoiseD(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = fsQuinticFade(f), du = fsQuinticFadeDeriv(f);
  vec2 ga = fsLatticeGradient(i);
  vec2 gb = fsLatticeGradient(i + vec2(1.0, 0.0));
  vec2 gc = fsLatticeGradient(i + vec2(0.0, 1.0));
  vec2 gd = fsLatticeGradient(i + vec2(1.0, 1.0));
  float va = dot(ga, f);
  float vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0));
  float vd = dot(gd, f - vec2(1.0, 1.0));
  float k = va - vb - vc + vd;
  float value = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
  vec2 deriv = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
    + du * (vec2(vb - va, vc - va) + u.yx * k);
  return vec3(value, deriv);
}

float fsGradientNoise(vec2 p) { return fsGradientNoiseD(p).x; }

vec4 fsGradientNoiseD(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = fsQuinticFade(f), du = fsQuinticFadeDeriv(f);
  vec3 g000 = fsHash33(i) * 2.0 - 1.0;
  vec3 g100 = fsHash33(i + vec3(1.0, 0.0, 0.0)) * 2.0 - 1.0;
  vec3 g010 = fsHash33(i + vec3(0.0, 1.0, 0.0)) * 2.0 - 1.0;
  vec3 g110 = fsHash33(i + vec3(1.0, 1.0, 0.0)) * 2.0 - 1.0;
  vec3 g001 = fsHash33(i + vec3(0.0, 0.0, 1.0)) * 2.0 - 1.0;
  vec3 g101 = fsHash33(i + vec3(1.0, 0.0, 1.0)) * 2.0 - 1.0;
  vec3 g011 = fsHash33(i + vec3(0.0, 1.0, 1.0)) * 2.0 - 1.0;
  vec3 g111 = fsHash33(i + vec3(1.0, 1.0, 1.0)) * 2.0 - 1.0;
  float v000 = dot(g000, f);
  float v100 = dot(g100, f - vec3(1.0, 0.0, 0.0));
  float v010 = dot(g010, f - vec3(0.0, 1.0, 0.0));
  float v110 = dot(g110, f - vec3(1.0, 1.0, 0.0));
  float v001 = dot(g001, f - vec3(0.0, 0.0, 1.0));
  float v101 = dot(g101, f - vec3(1.0, 0.0, 1.0));
  float v011 = dot(g011, f - vec3(0.0, 1.0, 1.0));
  float v111 = dot(g111, f - vec3(1.0, 1.0, 1.0));
  float kx = v100 - v000, ky = v010 - v000, kz = v001 - v000;
  float kxy = v000 - v100 - v010 + v110;
  float kyz = v000 - v010 - v001 + v011;
  float kzx = v000 - v100 - v001 + v101;
  float kxyz = -v000 + v100 + v010 - v110 + v001 - v101 - v011 + v111;
  float value = v000 + kx * u.x + ky * u.y + kz * u.z
    + kxy * u.x * u.y + kyz * u.y * u.z + kzx * u.z * u.x + kxyz * u.x * u.y * u.z;
  vec3 grad = g000 + (g100 - g000) * u.x + (g010 - g000) * u.y + (g001 - g000) * u.z
    + (g000 - g100 - g010 + g110) * u.x * u.y
    + (g000 - g010 - g001 + g011) * u.y * u.z
    + (g000 - g100 - g001 + g101) * u.z * u.x
    + (-g000 + g100 + g010 - g110 + g001 - g101 - g011 + g111) * u.x * u.y * u.z
    + du * vec3(
      kx + kxy * u.y + kzx * u.z + kxyz * u.y * u.z,
      ky + kxy * u.x + kyz * u.z + kxyz * u.x * u.z,
      kz + kyz * u.y + kzx * u.x + kxyz * u.x * u.y
    );
  return vec4(value, grad);
}

float fsGradientNoise(vec3 p) { return fsGradientNoiseD(p).x; }

const int FS_FBM_MAX_OCTAVES = 12;

float fsFbm(vec2 p, int octaves, float lacunarity, float persistence) {
  const mat2 octaveRotation = mat2(0.8, 0.6, -0.6, 0.8);
  float sum = 0.0, amp = 1.0, norm = 0.0;
  for (int i = 0; i < FS_FBM_MAX_OCTAVES; i++) {
    if (i >= octaves) break;
    sum += amp * fsGradientNoise(p);
    norm += amp;
    amp *= persistence;
    p = lacunarity * (octaveRotation * p) + vec2(17.13, -3.71);
  }
  return 1.4 * sum / max(norm, 1e-8);
}

float fsFbm(vec2 p, int octaves) { return fsFbm(p, octaves, 2.01, 0.5); }

float fsFbmLod(vec2 p, int octaves, float footprint) {
  int count = clamp(octaves, 0, FS_FBM_MAX_OCTAVES);
  if (count == 0) return 0.0;
  float width = max(footprint, 0.0);
  float sum = 0.0, amplitude = 1.0;
  const mat2 rotation = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < FS_FBM_MAX_OCTAVES; i++) {
    if (i >= count || width >= 0.5) break;
    float keep = 1.0 - smoothstep(0.25, 0.5, width);
    sum += amplitude * keep * fsGradientNoise(p);
    p = 2.01 * (rotation * p) + vec2(17.13, -3.71);
    amplitude *= 0.5;
    width *= 2.01;
  }
  return 1.4 * sum / (2.0 * (1.0 - exp2(-float(count))));
}

float fsFbm(vec3 p, int octaves, float lacunarity, float persistence) {
  const mat3 octaveRotation = mat3(
    0.00, 0.80, 0.60,
    -0.80, 0.36, -0.48,
    -0.60, -0.48, 0.64
  );
  float sum = 0.0, amp = 1.0, norm = 0.0;
  for (int i = 0; i < FS_FBM_MAX_OCTAVES; i++) {
    if (i >= octaves) break;
    sum += amp * fsGradientNoise(p);
    norm += amp;
    amp *= persistence;
    p = lacunarity * (octaveRotation * p) + vec3(17.13, -3.71, 5.29);
  }
  return sum / max(norm, 1e-8);
}

float fsFbm(vec3 p, int octaves) { return fsFbm(p, octaves, 2.02, 0.5); }

float fsRidgedFbm(vec2 p, int octaves) {
  const mat2 octaveRotation = mat2(0.8, 0.6, -0.6, 0.8);
  float sum = 0.0, amp = 0.5, weight = 1.0, norm = 0.0;
  for (int i = 0; i < FS_FBM_MAX_OCTAVES; i++) {
    if (i >= octaves) break;
    float n = 1.0 - abs(fsGradientNoise(p) * 1.4);
    n *= n;
    sum += amp * n * weight;
    norm += amp;
    weight = clamp(n * 2.0, 0.0, 1.0);
    amp *= 0.5;
    p = 2.01 * (octaveRotation * p) + vec2(17.13, -3.71);
  }
  return sum / max(norm, 1e-8);
}

float fsWarpedFbm(vec2 p, float strength, int octaves, out vec2 q, out vec2 r) {
  q = vec2(fsFbm(p, octaves), fsFbm(p + vec2(3.1, 7.4), octaves));
  r = vec2(
    fsFbm(p + strength * q + vec2(9.7, 2.6), octaves),
    fsFbm(p + strength * q + vec2(6.3, 1.9), octaves)
  );
  return fsFbm(p + strength * r, octaves);
}

vec3 fsVoronoiBorder(vec2 p, float jitter) {
  vec2 ip = floor(p), fp = fract(p);
  vec2 mg = vec2(0.0), mr = vec2(0.0);
  float md = 8.0;
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 r = g + jitter * fsHash22(ip + g) - fp;
    float d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = g; }
  }
  md = 8.0;
  for (int j = -2; j <= 2; j++)
  for (int i = -2; i <= 2; i++) {
    vec2 g = mg + vec2(float(i), float(j));
    vec2 r = g + jitter * fsHash22(ip + g) - fp;
    vec2 diff = mr - r;
    if (dot(diff, diff) > 1e-5) {
      md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
    }
  }
  return vec3(md, mr);
}

vec2 fsCurlNoise(vec2 p) {
  vec3 n = fsGradientNoiseD(p);
  return vec2(n.z, -n.y);
}

vec3 fsCurlNoise(vec3 p) {
  vec3 a = fsGradientNoiseD(p).yzw;
  vec3 b = fsGradientNoiseD(p + vec3(31.416, -47.853, 12.793)).yzw;
  vec3 c = fsGradientNoiseD(p + vec3(-23.719, 18.274, -56.183)).yzw;
  return vec3(c.y - b.z, a.z - c.x, b.x - a.y);
}
#endif`;

const WATER_CHUNK = `#ifndef FS_CHUNK_WATER
#define FS_CHUNK_WATER
float fsWaterDispersion(float k, float depth, float gravity) {
  k = max(k, 0.0);
  float e = exp(-2.0 * k * max(depth, 0.0));
  return sqrt(max(gravity, 0.0) * k * (1.0 - e) / (1.0 + e));
}

vec4 fsWaterWaveD(
  vec2 xz,
  float time,
  vec2 direction,
  float wavelength,
  float amplitude,
  float depth,
  float footprint
) {
  float dl = length(direction);
  vec2 dir = dl > 0.000001 ? direction / dl : vec2(1.0, 0.0);
  float lengthM = max(wavelength, 0.0001);
  float k = 6.283185307179586 / lengthM;
  float keep = smoothstep(2.0, 6.0, lengthM / max(footprint, 0.000001));
  float phase = k * dot(dir, xz) - fsWaterDispersion(k, depth, 9.81) * time;
  float h = amplitude * keep * sin(phase);
  return vec4(h, amplitude * keep * k * cos(phase) * dir, -k * k * h);
}

float fsFresnelDielectric(float cosIncident, float etaIncident, float etaTransmitted) {
  float ci = clamp(abs(cosIncident), 0.0, 1.0);
  float ei = max(etaIncident, 0.000001), et = max(etaTransmitted, 0.000001);
  if (abs(ei - et) < 0.0000001) return 0.0;
  float sinT2 = (ei * ei) / (et * et) * max(0.0, 1.0 - ci * ci);
  if (sinT2 >= 1.0) return 1.0;
  float ct = sqrt(max(0.0, 1.0 - sinT2));
  float rs = (ei * ci - et * ct) / max(ei * ci + et * ct, 0.000001);
  float rp = (et * ci - ei * ct) / max(et * ci + ei * ct, 0.000001);
  return clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
}

vec3 fsBeerTransmittance(vec3 extinction, float pathLength) {
  return exp(-max(extinction, vec3(0.0)) * max(pathLength, 0.0));
}

float fsCurrentBend(float heightFraction, float amplitude, float phase) {
  float h = clamp(heightFraction, 0.0, 1.0);
  return amplitude * h * h * (0.72 * sin(phase - 2.4 * h) + 0.28 * sin(1.7 * phase + 3.1 * h));
}

float fsCausticLace(vec2 p, float time, float footprint) {
  vec2 q = p + 0.22 * vec2(sin(1.7 * p.y + time), cos(1.3 * p.x - 0.7 * time));
  float f = sin(2.9 * q.x + q.y) + 0.80 * sin(2.6 * q.y - 1.2 * q.x);
  float width = clamp(2.0 * footprint, 0.015, 0.30);
  float line = 1.0 - smoothstep(0.055, 0.055 + width, abs(f));
  return mix(line, 0.085, smoothstep(0.08, 0.32, footprint));
}

struct FsWaterWaveDeriv {
  vec2 slope;
  vec3 bend;
};

FsWaterWaveDeriv fsWaterLensAt(vec2 p, float time, float depth, float footprint, float rippleStrength) {
  vec2 q = p + 0.35 * sin(p.yx * vec2(0.9, 1.1) + 1.3 * sin(p * 0.5));
  vec2 slope = vec2(0.0);
  vec3 bend = vec3(0.0);
  float pxPerM = 1.0 / max(footprint, 1e-4);
  float slopeAmp = rippleStrength * sqrt(2.0 / 8.0) * smoothstep(0.0, 0.25, depth);
  for (int i = 0; i < 8; i++) {
    float wl = 0.14 * pow(18.0, (float(i) + 0.5) / 8.0);
    float k = 6.28318530718 / wl;
    float turn = (fract(float(i) * 0.6180339887) - 0.5) * 2.8;
    vec2 d = vec2(cos(turn) * 0.8 - sin(turn) * 0.6, sin(turn) * 0.8 + cos(turn) * 0.6);
    float phase = k * dot(d, q) - sqrt(9.81 * k + 7.3e-5 * k * k * k) * time + float(i) * 2.4;
    float seen = smoothstep(3.0, 9.0, wl * pxPerM);
    slope += d * (slopeAmp * cos(phase) * seen);
    bend -= vec3(d * d, d.x * d.y) * (slopeAmp * k * sin(phase) * seen);
  }
  return FsWaterWaveDeriv(slope, bend);
}

float fsAnalyticCaustic(vec2 bedXZ, float depth, vec3 sunDir, float time, float footprint, float rippleStrength) {
  vec2 across = sunDir.xz / 1.333;
  vec2 above = bedXZ + across * inversesqrt(max(1.0 - dot(across, across), 0.05)) * depth;
  float reach = min(depth, 1.5) * 0.25;
  FsWaterWaveDeriv w0 = fsWaterLensAt(above, time, depth, footprint, rippleStrength);
  FsWaterWaveDeriv w1 = fsWaterLensAt(above - w0.slope * reach, time, depth, footprint, rippleStrength);
  vec2 squeeze = vec2(1.0) + w1.bend.xy * reach;
  float crossT = w1.bend.z * reach;
  return min(1.0 / max(abs(squeeze.x * squeeze.y - crossT * crossT), 0.1), 6.0);
}
#endif`;

const SDF_CHUNK = `#ifndef FS_CHUNK_SDF
#define FS_CHUNK_SDF
float fsSmin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / max(k, 1e-6), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float fsSmax(float a, float b, float k) {
  return -fsSmin(-a, -b, k);
}

float fsSdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

float fsSdRoundBox(vec3 p, vec3 b, float r) {
  vec3 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

float fsSdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
#endif`;

const ATMOSPHERE_CHUNK = `#ifndef FS_CHUNK_ATMOSPHERE
#define FS_CHUNK_ATMOSPHERE
float fsHgPhase(float mu, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.566370614359172 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-6), 1.5));
}

float fsDualLobePhase(float mu, float gF, float gB, float w) {
  return mix(fsHgPhase(mu, gB), fsHgPhase(mu, gF), w);
}

float fsBeerPowder(float d) {
  return 2.0 * exp(-d) * (1.0 - exp(-2.0 * d));
}

float fsHeightFogOpticalDepth(
  vec3 ro,
  vec3 rd,
  float t,
  float baseY,
  float density,
  float heightFalloff
) {
  if (density <= 0.0 || t <= 0.0) return 0.0;
  float k = max(heightFalloff, 0.0);
  float y0 = ro.y - baseY;
  float rise = k * t * rd.y;
  float x = abs(rise);
  float mean = x < 1e-4 ? 1.0 - x * (0.5 - x * (1.0 / 6.0)) : (1.0 - exp(-x)) / x;
  float peak = density * exp(-clamp(k * y0 + min(rise, 0.0), -60.0, 60.0));
  return peak * t * mean;
}
#endif`;

const COLOR_CHUNK = `#ifndef FS_CHUNK_COLOR
#define FS_CHUNK_COLOR
float fsLuminance(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 fsSaturation(vec3 c, float s) {
  return mix(vec3(fsLuminance(c)), c, s);
}

vec3 fsLinearSrgbToOklab(vec3 c) {
  vec3 lms = c * mat3(
    0.4122214708, 0.5363325363, 0.0514459929,
    0.2119034982, 0.6806995451, 0.1073969566,
    0.0883024619, 0.2817188376, 0.6299787005
  );
  lms = sign(lms) * pow(abs(lms), vec3(1.0 / 3.0));
  return lms * mat3(
    0.2104542553, 0.7936177850, -0.0040720468,
    1.9779984951, -2.4285922050, 0.4505937099,
    0.0259040371, 0.7827717662, -0.8086757660
  );
}

vec3 fsOklabToLinearSrgb(vec3 lab) {
  vec3 lms = lab * mat3(
    1.0, 0.3963377774, 0.2158037573,
    1.0, -0.1055613458, -0.0638541728,
    1.0, -0.0894841775, -1.2914855480
  );
  lms = lms * lms * lms;
  return lms * mat3(
    4.0767416621, -3.3077115913, 0.2309699292,
    -1.2684380046, 2.6097574011, -0.3413193965,
    -0.0041960863, -0.7034186147, 1.7076147010
  );
}

vec3 fsMixOklab(vec3 a, vec3 b, float t) {
  return fsOklabToLinearSrgb(mix(fsLinearSrgbToOklab(a), fsLinearSrgbToOklab(b), t));
}

vec3 fsOklchToLinearSrgb(vec3 lch) {
  return fsOklabToLinearSrgb(vec3(lch.x, lch.y * cos(lch.z), lch.y * sin(lch.z)));
}

vec3 fsBlackbody(float kelvin) {
  float T = clamp(kelvin, 1000.0, 15000.0);
  float u = (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T)
    / (1.0 + 8.42420235e-4 * T + 7.08145163e-7 * T * T);
  float v = (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T)
    / (1.0 - 2.89741816e-5 * T + 1.61456053e-7 * T * T);
  float x = 3.0 * u / (2.0 * u - 8.0 * v + 4.0);
  float y = 2.0 * v / (2.0 * u - 8.0 * v + 4.0);
  vec3 xyz = vec3(x / y, 1.0, (1.0 - x - y) / y);
  vec3 rgb = xyz * mat3(
    3.2406, -1.5372, -0.4986,
    -0.9689, 1.8758, 0.0415,
    0.0557, -0.2040, 1.0570
  );
  rgb = max(rgb, vec3(0.0));
  return rgb / max(max(rgb.r, rgb.g), max(rgb.b, 1e-6));
}
#endif`;

const SHADING_CHUNK = `#ifndef FS_CHUNK_SHADING
#define FS_CHUNK_SHADING
vec3 fsFresnelSchlick(float u, vec3 f0) {
  float m = clamp(1.0 - u, 0.0, 1.0);
  float m2 = m * m;
  return f0 + (1.0 - f0) * (m2 * m2 * m);
}

float fsWrapDiffuse(vec3 n, vec3 l, float w) {
  return max((dot(n, l) + w) / ((1.0 + w) * (1.0 + w)), 0.0);
}

float fsTranslucency(vec3 n, vec3 v, vec3 l, float distortion, float power, float thickness) {
  vec3 hv = l + n * distortion;
  float hl = length(hv);
  vec3 h = hl > 1e-5 ? hv / hl : l;
  return pow(max(clamp(dot(v, -h), 0.0, 1.0), 1e-5), power) * (1.0 - clamp(thickness, 0.0, 1.0));
}

vec3 fsLeafBeerTransmittance(vec3 baseTrans, vec3 absorbRate, float thicknessMask) {
  float m = max(thicknessMask, 0.0);
  return max(baseTrans, vec3(0.0)) * exp(-m * max(absorbRate, vec3(0.0)));
}

float fsRimLight(vec3 n, vec3 v, float power) {
  return pow(clamp(1.0 - dot(n, v), 0.0, 1.0), power);
}
#endif`;

const PATTERN_CHUNK = `#ifndef FS_CHUNK_PATTERN
#define FS_CHUNK_PATTERN
vec2 fsTriangleWave(vec2 x) {
  return 1.0 - 2.0 * abs(fract(x * 0.5) - 0.5);
}

float fsFilteredChecker(vec2 p, vec2 w) {
  w = max(w, vec2(1e-4));
  vec2 i = (fsTriangleWave(p + 0.5 * w) - fsTriangleWave(p - 0.5 * w)) / w;
  return 0.5 - 0.5 * i.x * i.y;
}

float fsFilteredGrid(vec2 p, vec2 w, float n) {
  w = max(w, vec2(1e-4));
  vec2 a = p + 0.5 * w;
  vec2 b = p - 0.5 * w;
  vec2 i = (floor(a) + min(fract(a) * n, 1.0) - floor(b) - min(fract(b) * n, 1.0)) / (n * w);
  return 1.0 - (1.0 - i.x) * (1.0 - i.y);
}

float fsFilteredStripes(float x, float w) {
  w = max(w, 1e-4);
  float a = x + 0.5 * w, b = x - 0.5 * w;
  float ia = floor(a) * 0.5 + max(fract(a) - 0.5, 0.0);
  float ib = floor(b) * 0.5 + max(fract(b) - 0.5, 0.0);
  return (ia - ib) / w;
}

float fsFacadeWindowMask(vec2 uv, vec2 fill, vec2 footprint) {
  fill = clamp(fill, vec2(0.0), vec2(1.0));
  vec2 w = max(footprint, vec2(0.0001));
  vec2 a = uv + 0.5 * fill + 0.5 * w;
  vec2 b = uv + 0.5 * fill - 0.5 * w;
  vec2 ia = floor(a) * fill + min(fract(a), fill);
  vec2 ib = floor(b) * fill + min(fract(b), fill);
  vec2 coverage = clamp((ia - ib) / w, vec2(0.0), vec2(1.0));
  return coverage.x * coverage.y;
}

float fsFillAA(float d) {
  float w = length(vec2(dFdx(d), dFdy(d)));
  return clamp(0.5 - d / max(w, 1e-6), 0.0, 1.0);
}

float fsFillAA(float d, float px) {
  return clamp(0.5 - d / max(px, 1e-6), 0.0, 1.0);
}

float fsStrokeAA(float d, float hw, float px) {
  return fsFillAA(abs(d) - hw, px);
}
#endif`;

const DEBUG_CHUNK = `#ifndef FS_CHUNK_DEBUG
#define FS_CHUNK_DEBUG
vec3 fsDebugNormal(vec3 n) {
  return 0.5 + 0.5 * n;
}

vec3 fsDebugIdColor(float id) {
  return 0.55 + 0.45 * cos(6.283185307179586 * (0.618034 * id + vec3(0.0, 0.33, 0.67)));
}

vec3 fsDebugHeat(float t) {
  t = clamp(t, 0.0, 1.0);
  return clamp(vec3(1.5 * t, 1.6 * t * t * t - 0.1, 0.9 * sin(3.141592653589793 * t) + 0.2 * t * t), 0.0, 1.0);
}
#endif`;

const PSRDNOISE_CHUNK = `#ifndef FS_CHUNK_PSRDNOISE
#define FS_CHUNK_PSRDNOISE
vec4 fsPsrdPermute4(vec4 i) {
  vec4 im = mod(i, 289.0);
  return mod(((im * 34.0) + 10.0) * im, 289.0);
}

float fsPsrdnoise2(vec2 x, vec2 period, float alpha, out vec2 gradient) {
  vec2 uv = vec2(x.x + x.y * 0.5, x.y);
  vec2 i0 = floor(uv), f0 = fract(uv);
  float cmp = step(f0.y, f0.x);
  vec2 o1 = vec2(cmp, 1.0 - cmp);
  vec2 i1 = i0 + o1, i2 = i0 + 1.0;
  vec2 v0 = vec2(i0.x - i0.y * 0.5, i0.y);
  vec2 v1 = vec2(v0.x + o1.x - o1.y * 0.5, v0.y + o1.y);
  vec2 v2 = vec2(v0.x + 0.5, v0.y + 1.0);
  vec2 x0 = x - v0, x1 = x - v1, x2 = x - v2;
  vec3 iu, iv, xw, yw;
  if (any(greaterThan(period, vec2(0.0)))) {
    xw = vec3(v0.x, v1.x, v2.x);
    yw = vec3(v0.y, v1.y, v2.y);
    if (period.x > 0.0) xw = mod(xw, period.x);
    if (period.y > 0.0) yw = mod(yw, period.y);
    iu = floor(xw + 0.5 * yw + 0.5);
    iv = floor(yw + 0.5);
  } else {
    iu = vec3(i0.x, i1.x, i2.x);
    iv = vec3(i0.y, i1.y, i2.y);
  }
  vec3 hash = mod(iu, 289.0);
  hash = mod((hash * 51.0 + 2.0) * hash + iv, 289.0);
  hash = mod((hash * 34.0 + 10.0) * hash, 289.0);
  vec3 psi = hash * 0.07482 + alpha;
  vec3 gx = cos(psi), gy = sin(psi);
  vec2 g0 = vec2(gx.x, gy.x), g1 = vec2(gx.y, gy.y), g2 = vec2(gx.z, gy.z);
  vec3 w = 0.8 - vec3(dot(x0, x0), dot(x1, x1), dot(x2, x2));
  w = max(w, 0.0);
  vec3 w2 = w * w, w4 = w2 * w2;
  vec3 gdotx = vec3(dot(g0, x0), dot(g1, x1), dot(g2, x2));
  float n = dot(w4, gdotx);
  vec3 w3 = w2 * w;
  vec3 dw = -8.0 * w3 * gdotx;
  vec2 dn0 = w4.x * g0 + dw.x * x0;
  vec2 dn1 = w4.y * g1 + dw.y * x1;
  vec2 dn2 = w4.z * g2 + dw.z * x2;
  gradient = 10.9 * (dn0 + dn1 + dn2);
  return 10.9 * n;
}

float fsPsrdnoise3(vec3 x, vec3 period, float alpha, out vec3 gradient) {
  const mat3 M = mat3(
    0.0, 1.0, 1.0,
    1.0, 0.0, 1.0,
    1.0, 1.0, 0.0
  );
  const mat3 Mi = mat3(
    -0.5, 0.5, 0.5,
    0.5, -0.5, 0.5,
    0.5, 0.5, -0.5
  );
  vec3 uvw = M * x;
  vec3 i0 = floor(uvw), f0 = fract(uvw);
  vec3 g_ = step(f0.xyx, f0.yzz), l_ = 1.0 - g_;
  vec3 g = vec3(l_.z, g_.xy), l = vec3(l_.xy, g_.z);
  vec3 o1 = min(g, l), o2 = max(g, l);
  vec3 i1 = i0 + o1, i2 = i0 + o2, i3 = i0 + vec3(1.0);
  vec3 v0 = Mi * i0, v1 = Mi * i1, v2 = Mi * i2, v3 = Mi * i3;
  vec3 x0 = x - v0, x1 = x - v1, x2 = x - v2, x3 = x - v3;
  if (any(greaterThan(period, vec3(0.0)))) {
    vec4 vx = vec4(v0.x, v1.x, v2.x, v3.x);
    vec4 vy = vec4(v0.y, v1.y, v2.y, v3.y);
    vec4 vz = vec4(v0.z, v1.z, v2.z, v3.z);
    if (period.x > 0.0) vx = mod(vx, period.x);
    if (period.y > 0.0) vy = mod(vy, period.y);
    if (period.z > 0.0) vz = mod(vz, period.z);
    i0 = floor(M * vec3(vx.x, vy.x, vz.x) + 0.5);
    i1 = floor(M * vec3(vx.y, vy.y, vz.y) + 0.5);
    i2 = floor(M * vec3(vx.z, vy.z, vz.z) + 0.5);
    i3 = floor(M * vec3(vx.w, vy.w, vz.w) + 0.5);
  }
  vec4 hash = fsPsrdPermute4(
    fsPsrdPermute4(
      fsPsrdPermute4(vec4(i0.z, i1.z, i2.z, i3.z)) + vec4(i0.y, i1.y, i2.y, i3.y)
    ) + vec4(i0.x, i1.x, i2.x, i3.x)
  );
  vec4 theta = hash * 3.883222077;
  vec4 sz = hash * -0.006920415 + 0.996539792;
  vec4 psi = hash * 0.108705628;
  vec4 Ct = cos(theta), St = sin(theta);
  vec4 sz_prime = sqrt(max(1.0 - sz * sz, 0.0));
  vec4 gx, gy, gz;
  if (alpha != 0.0) {
    vec4 px = Ct * sz_prime, py = St * sz_prime, pz = sz;
    vec4 Sp = sin(psi), Cp = cos(psi), Ctp = St * Sp - Ct * Cp;
    vec4 qx = mix(Ctp * St, Sp, sz), qy = mix(-Ctp * Ct, Cp, sz);
    vec4 qz = -(py * Cp + px * Sp);
    vec4 Sa = vec4(sin(alpha)), Ca = vec4(cos(alpha));
    gx = Ca * px + Sa * qx;
    gy = Ca * py + Sa * qy;
    gz = Ca * pz + Sa * qz;
  } else {
    gx = Ct * sz_prime;
    gy = St * sz_prime;
    gz = sz;
  }
  vec3 g0 = vec3(gx.x, gy.x, gz.x), g1 = vec3(gx.y, gy.y, gz.y);
  vec3 g2 = vec3(gx.z, gy.z, gz.z), g3 = vec3(gx.w, gy.w, gz.w);
  vec4 w = 0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3));
  w = max(w, 0.0);
  vec4 w2 = w * w, w3 = w2 * w;
  vec4 gdotx = vec4(dot(g0, x0), dot(g1, x1), dot(g2, x2), dot(g3, x3));
  float n = dot(w3, gdotx);
  vec4 dw = -6.0 * w2 * gdotx;
  vec3 dn0 = w3.x * g0 + dw.x * x0;
  vec3 dn1 = w3.y * g1 + dw.y * x1;
  vec3 dn2 = w3.z * g2 + dw.z * x2;
  vec3 dn3 = w3.w * g3 + dw.w * x3;
  gradient = 39.5 * (dn0 + dn1 + dn2 + dn3);
  return 39.5 * n;
}

float psrdnoise(vec2 x, vec2 period, float alpha, out vec2 gradient) {
  return fsPsrdnoise2(x, period, alpha, gradient);
}

float psrdnoise(vec3 x, vec3 period, float alpha, out vec3 gradient) {
  return fsPsrdnoise3(x, period, alpha, gradient);
}
#endif`;

const PERIODIC_NOISE_CHUNK = `#ifndef FS_CHUNK_PERIODIC_NOISE
#define FS_CHUNK_PERIODIC_NOISE
vec3 fsStGrad3(ivec3 cell, int period) {
  int p = max(period, 1);
  int wz = ((cell.z % p) + p) % p;
  uvec3 q = uvec3(uint(cell.x), uint(cell.y), uint(wz));
  vec3 h = vec3(fsPcg3d(q) >> 8u) * (1.0 / 16777216.0);
  vec3 g = h * 2.0 - 1.0;
  float len = length(g);
  return len > 1e-5 ? g / len : vec3(0.0, 1.0, 0.0);
}

float st_noise(vec3 p, int period) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(fsStGrad3(i + ivec3(0, 0, 0), period), f - vec3(0.0, 0.0, 0.0));
  float n100 = dot(fsStGrad3(i + ivec3(1, 0, 0), period), f - vec3(1.0, 0.0, 0.0));
  float n010 = dot(fsStGrad3(i + ivec3(0, 1, 0), period), f - vec3(0.0, 1.0, 0.0));
  float n110 = dot(fsStGrad3(i + ivec3(1, 1, 0), period), f - vec3(1.0, 1.0, 0.0));
  float n001 = dot(fsStGrad3(i + ivec3(0, 0, 1), period), f - vec3(0.0, 0.0, 1.0));
  float n101 = dot(fsStGrad3(i + ivec3(1, 0, 1), period), f - vec3(1.0, 0.0, 1.0));
  float n011 = dot(fsStGrad3(i + ivec3(0, 1, 1), period), f - vec3(0.0, 1.0, 1.0));
  float n111 = dot(fsStGrad3(i + ivec3(1, 1, 1), period), f - vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

float st_fbm(vec3 p, int period, int octaves) {
  float sum = 0.0, amp = 0.5, norm = 0.0;
  int curPeriod = max(period, 1);
  vec3 curP = p;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    sum += amp * st_noise(curP, curPeriod);
    norm += amp;
    curP *= 2.0;
    curPeriod *= 2;
    amp *= 0.5;
  }
  return sum / max(norm, 1e-6);
}

float fsPeriodicNoise(vec3 p, int period) { return st_noise(p, period); }
float fsPeriodicFbm(vec3 p, int period, int octaves) { return st_fbm(p, period, octaves); }
#endif`;

const WANG_HASH_WIND_CHUNK = `#ifndef FS_CHUNK_WANG_HASH_WIND
#define FS_CHUNK_WANG_HASH_WIND
uint fsWangHash(uint seed) {
  seed = (seed ^ 61u) ^ (seed >> 16u);
  seed *= 9u;
  seed = seed ^ (seed >> 4u);
  seed *= 0x27d4eb2du;
  seed = seed ^ (seed >> 15u);
  return seed;
}

float fsWangHashFloat(uint seed) {
  return float(fsWangHash(seed) >> 8u) * (1.0 / 16777216.0);
}

float fsWangHash3(ivec3 c) {
  uint h = fsWangHash(uint(c.x) ^ fsWangHash(uint(c.y) ^ fsWangHash(uint(c.z))));
  return float(h >> 8u) * (1.0 / 16777216.0);
}

float fsWangValueNoise3(vec3 p) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(fsWangHash3(i + ivec3(0, 0, 0)), fsWangHash3(i + ivec3(1, 0, 0)), u.x),
      mix(fsWangHash3(i + ivec3(0, 1, 0)), fsWangHash3(i + ivec3(1, 1, 0)), u.x),
      u.y
    ),
    mix(
      mix(fsWangHash3(i + ivec3(0, 0, 1)), fsWangHash3(i + ivec3(1, 0, 1)), u.x),
      mix(fsWangHash3(i + ivec3(0, 1, 1)), fsWangHash3(i + ivec3(1, 1, 1)), u.x),
      u.y
    ),
    u.z
  );
}

vec3 fsWangWindTurbulence(vec3 worldPos, float time, vec2 windDir, float gustScale) {
  float dl = length(windDir);
  vec2 dir = dl > 1e-5 ? windDir / dl : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  vec3 advect = vec3(dir.x, 0.15, dir.y) * time;
  float macro = fsWangValueNoise3(worldPos * gustScale - advect * 0.75) * 2.0 - 1.0;
  float eddy = fsWangValueNoise3(worldPos * (gustScale * 2.7) - advect * 1.9 + vec3(13.7, -5.2, 9.1)) * 2.0 - 1.0;
  float flutter = fsWangValueNoise3(worldPos * (gustScale * 6.4) - advect * 4.2 + vec3(-7.3, 11.4, -3.8)) * 2.0 - 1.0;
  float along = 0.55 * macro + 0.30 * eddy + 0.15 * flutter;
  float crossAmt = 0.35 * eddy + 0.25 * flutter;
  float lift = 0.20 * (macro * eddy) + 0.12 * flutter;
  vec2 horiz = dir * along + perp * crossAmt;
  return vec3(horiz.x, lift, horiz.y);
}
#endif`;

const MIKKELSEN_BUMP_CHUNK = `#ifndef FS_CHUNK_MIKKELSEN_BUMP
#define FS_CHUNK_MIKKELSEN_BUMP
vec3 fsMikkelsenPerturbNormalGrad(vec3 surfPos, vec3 surfNorm, vec2 dHdxy, float faceDirection) {
  vec3 vSigmaX = dFdx(surfPos);
  vec3 vSigmaY = dFdy(surfPos);
  vec3 vN = normalize(surfNorm);
  vec3 r1 = cross(vSigmaY, vN);
  vec3 r2 = cross(vN, vSigmaX);
  float fDet = dot(vSigmaX, r1) * faceDirection;
  float absDet = abs(fDet);
  if (absDet < 1e-7) return vN;
  vec3 vGrad = sign(fDet) * (dHdxy.x * r1 + dHdxy.y * r2);
  float maxGrad = absDet * 0.38;
  vGrad *= min(1.0, maxGrad / max(length(vGrad), 1e-20));
  return normalize(absDet * vN - vGrad);
}

vec3 fsMikkelsenPerturbNormal(vec3 surfPos, vec3 surfNorm, float height, float bumpScale, float faceDirection) {
  vec2 dHdxy = vec2(dFdx(height), dFdy(height)) * bumpScale;
  return fsMikkelsenPerturbNormalGrad(surfPos, surfNorm, dHdxy, faceDirection);
}
#endif`;

const ASTRA_NORMAL_TRANSFORM_CHUNK = `#ifndef FS_CHUNK_ASTRA_NORMAL_TRANSFORM
#define FS_CHUNK_ASTRA_NORMAL_TRANSFORM
mat3 fsCofactorMat3(mat3 m) {
  return mat3(
    cross(m[1], m[2]),
    cross(m[2], m[0]),
    cross(m[0], m[1])
  );
}

vec3 fsAstraTransformNormal(mat3 m, vec3 n) {
  vec3 transformed = fsCofactorMat3(m) * n;
  float len = length(transformed);
  if (len <= 1e-7) {
    float nLen = length(n);
    return nLen > 1e-7 ? n / nLen : vec3(0.0, 1.0, 0.0);
  }
  float signDet = determinant(m) < 0.0 ? -1.0 : 1.0;
  return (transformed / len) * signDet;
}
#endif`;

export const GLSL_CHUNK_IDS = [
  "common",
  "pcgHash",
  "noise",
  "water",
  "sdf",
  "atmosphere",
  "color",
  "shading",
  "pattern",
  "debug",
] as const;

export const EXTENDED_GLSL_CHUNK_IDS = [
  "psrdnoise",
  "periodicNoise",
  "wangHashWind",
  "mikkelsenBump",
  "astraNormalTransform",
] as const;

export const ALL_GLSL_CHUNK_IDS = [
  ...GLSL_CHUNK_IDS,
  ...EXTENDED_GLSL_CHUNK_IDS,
] as const;

export type GlslChunkId = (typeof GLSL_CHUNK_IDS)[number];
export type ExtendedGlslChunkId = (typeof EXTENDED_GLSL_CHUNK_IDS)[number];
export type AnyGlslChunkId = GlslChunkId | ExtendedGlslChunkId;

export const GLSL_CHUNKS: Readonly<Record<AnyGlslChunkId, string>> = Object.freeze({
  common: COMMON_CHUNK,
  pcgHash: PCG_HASH_CHUNK,
  noise: NOISE_CHUNK,
  water: WATER_CHUNK,
  sdf: SDF_CHUNK,
  atmosphere: ATMOSPHERE_CHUNK,
  color: COLOR_CHUNK,
  shading: SHADING_CHUNK,
  pattern: PATTERN_CHUNK,
  debug: DEBUG_CHUNK,
  psrdnoise: PSRDNOISE_CHUNK,
  periodicNoise: PERIODIC_NOISE_CHUNK,
  wangHashWind: WANG_HASH_WIND_CHUNK,
  mikkelsenBump: MIKKELSEN_BUMP_CHUNK,
  astraNormalTransform: ASTRA_NORMAL_TRANSFORM_CHUNK,
});

const CHUNK_DEPS: Readonly<Record<AnyGlslChunkId, readonly AnyGlslChunkId[]>> = {
  common: [],
  pcgHash: [],
  noise: ["pcgHash"],
  water: [],
  sdf: [],
  atmosphere: [],
  color: [],
  shading: [],
  pattern: [],
  debug: [],
  psrdnoise: [],
  periodicNoise: ["pcgHash"],
  wangHashWind: [],
  mikkelsenBump: [],
  astraNormalTransform: [],
};

const CHUNK_GUARDS: Readonly<Record<AnyGlslChunkId, string>> = {
  common: "FS_CHUNK_COMMON",
  pcgHash: "FS_CHUNK_PCG_HASH",
  noise: "FS_CHUNK_NOISE",
  water: "FS_CHUNK_WATER",
  sdf: "FS_CHUNK_SDF",
  atmosphere: "FS_CHUNK_ATMOSPHERE",
  color: "FS_CHUNK_COLOR",
  shading: "FS_CHUNK_SHADING",
  pattern: "FS_CHUNK_PATTERN",
  debug: "FS_CHUNK_DEBUG",
  psrdnoise: "FS_CHUNK_PSRDNOISE",
  periodicNoise: "FS_CHUNK_PERIODIC_NOISE",
  wangHashWind: "FS_CHUNK_WANG_HASH_WIND",
  mikkelsenBump: "FS_CHUNK_MIKKELSEN_BUMP",
  astraNormalTransform: "FS_CHUNK_ASTRA_NORMAL_TRANSFORM",
};

function resolveChunks(ids: readonly AnyGlslChunkId[]): AnyGlslChunkId[] {
  const ordered: AnyGlslChunkId[] = [];
  const seen = new Set<AnyGlslChunkId>();
  const visit = (id: AnyGlslChunkId) => {
    if (!Object.hasOwn(GLSL_CHUNKS, id)) {
      throw new Error(
        `Unknown GLSL chunk "${String(id)}". Available chunks: ${ALL_GLSL_CHUNK_IDS.join(", ")}`,
      );
    }
    if (seen.has(id)) return;
    for (const dep of CHUNK_DEPS[id]) visit(dep);
    seen.add(id);
    ordered.push(id);
  };
  for (const id of ids) visit(id);
  return ordered;
}

const CHUNKS_END_MARKER = "/*fs-chunks-end*/";

function injectChunksAndBlock(
  source: string,
  ids: readonly AnyGlslChunkId[],
  block: string,
): string {
  const needed = resolveChunks(ids)
    .filter((id) => !source.includes(CHUNK_GUARDS[id]))
    .map((id) => GLSL_CHUNKS[id]);
  const chunkCode = needed.join("\n");

  if (source.includes(CHUNKS_END_MARKER)) {
    const inserted = chunkCode
      ? `${chunkCode}\n${CHUNKS_END_MARKER}\n${block}`
      : `${CHUNKS_END_MARKER}\n${block}`;
    return source.replace(CHUNKS_END_MARKER, inserted);
  }

  const header = chunkCode
    ? `#include <common>\n${chunkCode}\n${CHUNKS_END_MARKER}\n${block}`
    : `#include <common>\n${CHUNKS_END_MARKER}\n${block}`;
  return source.replace("#include <common>", header);
}

export interface WaterAbsorptionOptions {
  surfaceY?: number;
  absorptionRgb?: readonly [number, number, number];
  deepColor?: THREE.ColorRepresentation;
  fogDensity?: number;
}

export function applyWaterAbsorption<T extends THREE.Material>(
  material: T,
  opts: WaterAbsorptionOptions = {},
): T {
  if (hasMaterialHook(material, "water-absorption")) return material;

  const surfaceY = opts.surfaceY ?? 0;
  const rgb = opts.absorptionRgb ?? [0.06, 0.03, 0.019];
  const deepColor = new THREE.Color(opts.deepColor ?? "#0b3352");
  const fogDensity = opts.fogDensity ?? 0.092;

  addMaterialHook(material, {
    id: "water-absorption",
    key: "water-absorption",
    uniforms: {
      uWaterSurfaceY: { value: surfaceY },
      uWaterAbsorption: { value: new THREE.Vector3(rgb[0], rgb[1], rgb[2]) },
      uWaterDeepColor: { value: deepColor },
      uWaterFogDensity: { value: fogDensity },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWaterWorldPos;")
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stageWaterWorld")}
vWaterWorldPos = stageWaterWorld.xyz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform float uWaterSurfaceY;
uniform vec3 uWaterAbsorption;
uniform vec3 uWaterDeepColor;
uniform float uWaterFogDensity;
varying vec3 vWaterWorldPos;`,
        )
        .replace(
          "#include <opaque_fragment>",
          `float waterCamBelow = min(cameraPosition.y, uWaterSurfaceY);
float waterPtBelow = min(vWaterWorldPos.y, uWaterSurfaceY);
float waterSubmerged = waterCamBelow - waterPtBelow;
float waterFrac = (cameraPosition.y < uWaterSurfaceY && vWaterWorldPos.y < uWaterSurfaceY)
  ? 1.0
  : (vWaterWorldPos.y < uWaterSurfaceY || cameraPosition.y < uWaterSurfaceY)
    ? clamp(abs(waterSubmerged) / max(abs(cameraPosition.y - vWaterWorldPos.y), 0.0001), 0.0, 1.0)
    : 0.0;
float waterDist = distance(cameraPosition, vWaterWorldPos) * waterFrac;
float waterFogWeight = 1.0 - exp(-waterDist * uWaterFogDensity);
vec3 waterDepthFog = mix(uWaterDeepColor, uWaterDeepColor * 0.25, clamp((uWaterSurfaceY - vWaterWorldPos.y) / 12.0, 0.0, 1.0));
outgoingLight = mix(outgoingLight * exp(-waterDist * uWaterAbsorption), waterDepthFog, waterFogWeight);
#include <opaque_fragment>`,
        );
    },
  });
  return material;
}

export interface UnderFurnitureOverhang {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  strength?: number;
}

const UNDER_FURNITURE_GLSL = `
uniform vec4 uUnderFurnBounds;
uniform vec2 uUnderFurnHeightStrength;
varying vec3 vUnderFurnWorld;

float underFurnEdgeVis(float depth, float h) {
  return 0.5 * (1.0 - depth / sqrt(depth * depth + h * h));
}

float underFurnitureSkyView(vec3 p) {
  float h = uUnderFurnHeightStrength.x - p.y;
  if (h <= 0.0) return 1.0;
  float v0 = underFurnEdgeVis(p.x - uUnderFurnBounds.x, h);
  float v1 = underFurnEdgeVis(uUnderFurnBounds.y - p.x, h);
  float v2 = underFurnEdgeVis(p.z - uUnderFurnBounds.z, h);
  float v3 = underFurnEdgeVis(uUnderFurnBounds.w - p.z, h);
  float vis = clamp(max(max(v0, v1), max(v2, v3)), 0.0, 1.0);
  return mix(1.0, vis, clamp(uUnderFurnHeightStrength.y, 0.0, 1.0));
}
`;

export function applyUnderFurnitureAO<T extends THREE.Material>(
  material: T,
  overhang: UnderFurnitureOverhang,
): T {
  if (hasMaterialHook(material, "under-furniture-ao")) return material;

  const minX = Math.min(overhang.minX, overhang.maxX);
  const maxX = Math.max(overhang.minX, overhang.maxX);
  const minZ = Math.min(overhang.minZ, overhang.maxZ);
  const maxZ = Math.max(overhang.minZ, overhang.maxZ);
  const strength = overhang.strength ?? 1.0;

  addMaterialHook(material, {
    id: "under-furniture-ao",
    key: "under-furniture-ao",
    uniforms: {
      uUnderFurnBounds: { value: new THREE.Vector4(minX, maxX, minZ, maxZ) },
      uUnderFurnHeightStrength: { value: new THREE.Vector2(overhang.height, strength) },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vUnderFurnWorld;")
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stageUnderFurnWorld")}
vUnderFurnWorld = stageUnderFurnWorld.xyz;`,
        );

      shader.fragmentShader = injectAfterChunk(
        shader.fragmentShader.replace("#include <common>", `#include <common>\n${UNDER_FURNITURE_GLSL}`),
        "aomap_fragment",
        `reflectedLight.indirectDiffuse *= underFurnitureSkyView(vUnderFurnWorld);`,
      );
    },
  });
  return material;
}

export interface PatchyAntiTilingOptions {
  scale?: number;
  tintStrength?: number;
  roughnessSpread?: number;
  normalDampen?: number;
}

const PATCHY_GLSL = `
uniform float uPatchScale;
uniform float uPatchTintStrength;
uniform float uPatchRoughnessSpread;
uniform float uPatchNormalDampen;
varying vec2 vPatchWorldXZ;

uint stagePatchPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float stagePatchHash(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  return float(stagePatchPcg(q.x + stagePatchPcg(q.y)) >> 8u) * (1.0 / 16777216.0);
}

float stagePatchNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(stagePatchHash(i), stagePatchHash(i + vec2(1.0, 0.0)), f.x),
    mix(stagePatchHash(i + vec2(0.0, 1.0)), stagePatchHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
`;

export function applyPatchyAntiTiling<T extends THREE.Material>(
  material: T,
  opts: PatchyAntiTilingOptions = {},
): T {
  if (hasMaterialHook(material, "patchy-anti-tiling")) return material;

  const scale = opts.scale ?? 0.08;
  const tintStrength = opts.tintStrength ?? 0.25;
  const roughnessSpread = opts.roughnessSpread ?? 0.12;
  const normalDampen = opts.normalDampen ?? 0;

  addMaterialHook(material, {
    id: "patchy-anti-tiling",
    key: "patchy-anti-tiling",
    uniforms: {
      uPatchScale: { value: scale },
      uPatchTintStrength: { value: tintStrength },
      uPatchRoughnessSpread: { value: roughnessSpread },
      uPatchNormalDampen: { value: normalDampen },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vPatchWorldXZ;")
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stagePatchWorld")}
vPatchWorldXZ = stagePatchWorld.xz;`,
        );

      let frag = shader.fragmentShader.replace("#include <common>", `#include <common>\n${PATCHY_GLSL}`);
      frag = injectAfterChunk(
        frag,
        "map_fragment",
        `float stagePatchMacro = stagePatchNoise(vPatchWorldXZ * uPatchScale) * 0.65 + stagePatchNoise(vPatchWorldXZ * (uPatchScale * 3.1)) * 0.35;
float stagePatchDry = smoothstep(0.52, 0.86, stagePatchNoise(vPatchWorldXZ * (uPatchScale * 1.7) + vec2(17.0, 9.0)));
vec3 stagePatchLushTint = mix(vec3(1.0 - uPatchTintStrength), vec3(1.0 + uPatchTintStrength * 0.4), stagePatchMacro);
vec3 stagePatchWarmTint = mix(vec3(1.0), vec3(1.0 + uPatchTintStrength * 0.6, 1.0 + uPatchTintStrength * 0.2, 1.0 - uPatchTintStrength * 0.6), stagePatchDry);
diffuseColor.rgb *= stagePatchLushTint * stagePatchWarmTint;`,
      );
      frag = injectAfterChunk(
        frag,
        "roughnessmap_fragment",
        `float stagePatchRoughNoise = stagePatchNoise(vPatchWorldXZ * (uPatchScale * 1.7) + vec2(17.0, 9.0));
roughnessFactor = clamp(roughnessFactor + (stagePatchRoughNoise - 0.5) * uPatchRoughnessSpread, 0.04, 1.0);`,
      );
      frag = injectAfterChunk(
        frag,
        "normal_fragment_maps",
        `if (uPatchNormalDampen > 0.0001) {
  normal = normalize(mix(normal, nonPerturbedNormal, clamp(uPatchNormalDampen, 0.0, 0.95)));
}`,
      );
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export interface StochasticTilingOptions {
  scale?: number;
  rotationStrength?: number;
  contrast?: number;
  preserveDetailUv?: boolean;
}

const STOCHASTIC_GLSL = `
uniform float uStochScale;
uniform float uStochRotation;
uniform float uStochContrast;

mat3 fsStochLattice(vec2 p) {
  float row = p.y * 1.15470053838;
  vec2 lattice = vec2(p.x - 0.5 * row, row);
  vec2 base = floor(lattice);
  vec2 f = fract(lattice);
  vec2 tip = vec2(0.0);
  vec3 w = vec3(1.0 - f.x - f.y, f.x, f.y);
  if (f.x + f.y > 1.0) {
    tip = vec2(1.0);
    w = vec3(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x);
  }
  return mat3(
    vec3(base + tip, w.x),
    vec3(base + vec2(1.0, 0.0), w.y),
    vec3(base + vec2(0.0, 1.0), w.z)
  );
}

vec4 fsStochSample(sampler2D tex, vec2 uv) {
  mat3 tri = fsStochLattice(uv * uStochScale);
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  vec3 pw = pow(max(vec3(tri[0].z, tri[1].z, tri[2].z), vec3(0.0)), vec3(max(uStochContrast, 1.0)));
  vec3 W = pw / max(pw.x + pw.y + pw.z, 1e-6);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 3; i++) {
    vec3 seed = fsHash32(tri[i].xy);
    float a = 6.283185307179586 * seed.x * uStochRotation;
    vec2 cs = normalize(vec2(cos(a), sin(a)));
    mat2 rot = mat2(cs.x, cs.y, -cs.y, cs.x);
    acc += W[i] * textureGrad(tex, rot * uv + seed.yz, rot * dx, rot * dy);
  }
  return acc;
}

vec3 fsStochSampleNormal(sampler2D tex, vec2 uv) {
  mat3 tri = fsStochLattice(uv * uStochScale);
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  vec3 pw = pow(max(vec3(tri[0].z, tri[1].z, tri[2].z), vec3(0.0)), vec3(max(uStochContrast, 1.0)));
  vec3 W = pw / max(pw.x + pw.y + pw.z, 1e-6);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    vec3 seed = fsHash32(tri[i].xy);
    float a = 6.283185307179586 * seed.x * uStochRotation;
    vec2 cs = normalize(vec2(cos(a), sin(a)));
    mat2 rot = mat2(cs.x, cs.y, -cs.y, cs.x);
    mat2 invRot = mat2(cs.x, -cs.y, cs.y, cs.x);
    vec3 n = textureGrad(tex, rot * uv + seed.yz, rot * dx, rot * dy).xyz * 2.0 - 1.0;
    #if defined(USE_PACKED_NORMALMAP)
      n = vec3(n.xy, sqrt(clamp(1.0 - dot(n.xy, n.xy), 0.0, 1.0)));
    #endif
    n.xy = invRot * n.xy;
    acc += W[i] * n;
  }
  return normalize(acc);
}
`;

const STOCH_PRIMARY_CHUNKS = [
  "map_fragment",
  "roughnessmap_fragment",
  "metalnessmap_fragment",
  "normal_fragment_maps",
] as const;

const STOCH_DETAIL_CHUNKS = [
  "alphamap_fragment",
  "emissivemap_fragment",
  "aomap_fragment",
] as const;

function patchStochasticNormalChunk(): string {
  return THREE.ShaderChunk.normal_fragment_maps
    .replace(
      /vec3 mapN = texture2D\( normalMap, vNormalMapUv \)\.xyz \* 2\.0 - 1\.0;\s*#if defined\( USE_PACKED_NORMALMAP \)[\s\S]*?#endif/,
      "vec3 mapN = fsStochSampleNormal( normalMap, vNormalMapUv );",
    )
    .replace(/texture2D\( (\w+), (v\w+Uv) \)/g, (_, sampler, uv) => `fsStochSample( ${sampler}, ${uv} )`);
}

export function applyStochasticTiling<T extends THREE.Material>(
  material: T,
  opts: StochasticTilingOptions = {},
): T {
  if (
    hasMaterialHook(material, "stochastic-tiling") ||
    material.customProgramCacheKey().includes(":hex-tiling")
  ) {
    return material;
  }

  const scale = opts.scale ?? 1.0;
  const rotationStrength = THREE.MathUtils.clamp(opts.rotationStrength ?? 1.0, 0, 1);
  const contrast = Math.max(opts.contrast ?? 2.0, 1.0);
  const preserveDetailUv = opts.preserveDetailUv ?? false;
  const chunks = preserveDetailUv
    ? STOCH_PRIMARY_CHUNKS
    : ([...STOCH_PRIMARY_CHUNKS, ...STOCH_DETAIL_CHUNKS] as const);

  addMaterialHook(material, {
    id: "stochastic-tiling",
    key: preserveDetailUv ? "stochastic-tiling-detail" : "stochastic-tiling",
    uniforms: {
      uStochScale: { value: scale },
      uStochRotation: { value: rotationStrength },
      uStochContrast: { value: contrast },
    },
    onBeforeCompile(shader) {
      let frag = injectChunksAndBlock(shader.fragmentShader, ["pcgHash"], STOCHASTIC_GLSL);

      for (const chunk of chunks) {
        const replacement =
          chunk === "normal_fragment_maps"
            ? patchStochasticNormalChunk()
            : THREE.ShaderChunk[chunk].replace(
                /texture2D\( (\w+), (v\w+Uv) \)/g,
                (_, sampler, uv) => `fsStochSample( ${sampler}, ${uv} )`,
              );
        frag = frag.replace(`#include <${chunk}>`, `${replacement}\n/*fs-after:${chunk}*/`);
      }
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export interface SurfaceWeatheringTopCoat {
  color?: THREE.ColorRepresentation;
  strength?: number;
  slopeMin?: number;
  slopeMax?: number;
  scale?: number;
  roughness?: number;
}

export interface SurfaceWeatheringWetBand {
  height?: number;
  fadeHeight?: number;
  darken?: number;
  roughness?: number;
  noiseHeight?: number;
  scale?: number;
  porosity?: number;
  capillaryDarken?: number;
  capillaryRoughness?: number;
  waterF0?: boolean;
  glaze?: number;
}

export interface SurfaceWeatheringGrime {
  strength?: number;
  scale?: number;
  color?: THREE.ColorRepresentation;
  roughnessSpread?: number;
}

export interface SurfaceWeatheringRainRipples {
  strength?: number;
  scale?: number;
  speed?: number;
  slopeMin?: number;
  wetness?: number;
  porosity?: number;
}

export interface SurfaceWeatheringSnow {
  strength?: number;
  color?: THREE.ColorRepresentation;
  windDir?: readonly [number, number, number] | THREE.Vector3;
  slopeMin?: number;
  slopeMax?: number;
  scale?: number;
  roughness?: number;
  glintStrength?: number;
  glintScale?: number;
}

export interface SurfaceWeatheringEdgeWear {
  strength?: number;
  color?: THREE.ColorRepresentation;
  scale?: number;
  roughness?: number;
  metalness?: number;
  threshold?: number;
}

export interface SurfaceWeatheringPeelingPaint {
  strength?: number;
  undercoatColor?: THREE.ColorRepresentation;
  undercoatRoughness?: number;
  scale?: number;
  curlStrength?: number;
}

export interface SurfaceWeatheringOptions {
  topCoat?: SurfaceWeatheringTopCoat;
  wetBand?: SurfaceWeatheringWetBand;
  grime?: SurfaceWeatheringGrime;
  porosity?: number;
  capillaryDarken?: number;
  capillaryRoughness?: number;
  waterF0?: boolean;
  glaze?: number;
  rainRipples?: SurfaceWeatheringRainRipples;
  snow?: SurfaceWeatheringSnow;
  edgeWear?: SurfaceWeatheringEdgeWear;
  peelingPaint?: SurfaceWeatheringPeelingPaint;
  timeUniform?: THREE.IUniform<number>;
}

const WEATHERING_GLSL = `
uniform vec3 uWeatherTopColor;
uniform float uWeatherTopStrength;
uniform float uWeatherTopSlopeMin;
uniform float uWeatherTopSlopeMax;
uniform float uWeatherTopScale;
uniform float uWeatherTopRoughness;
uniform float uWeatherWetEnabled;
uniform float uWeatherWetHeight;
uniform float uWeatherWetFadeHeight;
uniform float uWeatherWetDarken;
uniform float uWeatherWetRoughness;
uniform float uWeatherWetNoiseHeight;
uniform float uWeatherWetScale;
uniform float uWeatherWetPorosity;
uniform float uWeatherCapillaryDarken;
uniform float uWeatherCapillaryRoughness;
uniform float uWeatherCapillaryGlaze;
uniform float uWeatherCapillaryOnly;
uniform float uWeatherWaterF0;
uniform float uWeatherGrimeStrength;
uniform float uWeatherGrimeScale;
uniform vec3 uWeatherGrimeColor;
uniform float uWeatherGrimeRoughSpread;
varying vec3 vWeatherWorldPos;
varying vec3 vWeatherWorldNormal;

vec4 fsWeatherEval(vec3 wp, vec3 wn) {
  float grimeMask = 0.0;
  float grimeBroad = 0.5;
  if (uWeatherGrimeStrength > 0.0001 || abs(uWeatherGrimeRoughSpread) > 0.0001) {
    grimeBroad = 0.5 + 0.5 * fsFbm(wp * uWeatherGrimeScale, 3);
    vec2 grimeUv = wp.xz * uWeatherGrimeScale + vec2(wp.y * uWeatherGrimeScale * 0.5, -wp.y * uWeatherGrimeScale * 0.35);
    vec2 wq, wr;
    float warpVal = 0.5 + 0.5 * fsWarpedFbm(grimeUv, 0.7, 2, wq, wr);
    float cavity = 1.0 - smoothstep(0.0, 0.18, fsVoronoiBorder(grimeUv * 2.2, 0.85).x);
    grimeMask = clamp((0.55 * warpVal + 0.45 * grimeBroad + 0.35 * cavity) * uWeatherGrimeStrength, 0.0, 1.0);
  }
  float topMask = 0.0;
  if (uWeatherTopStrength > 0.0001) {
    float slope = smoothstep(uWeatherTopSlopeMin, uWeatherTopSlopeMax, wn.y);
    float breakup = 0.5 + 0.5 * fsFbm(wp * uWeatherTopScale, 3);
    topMask = clamp(slope * smoothstep(0.22, 0.78, breakup) * uWeatherTopStrength, 0.0, 1.0);
  }
  float wetMask = 0.0;
  if (uWeatherWetEnabled > 0.5) {
    float wave = fsFbm(wp.xz * uWeatherWetScale, 3) * uWeatherWetNoiseHeight;
    float topY = uWeatherWetHeight + wave;
    wetMask = 1.0 - smoothstep(topY, topY + max(uWeatherWetFadeHeight, 1e-4), wp.y);
  }
  return vec4(grimeMask, topMask, wetMask, grimeBroad);
}
`;

const WEATHERING_RIPPLES_GLSL = `
uniform float uWeatherTime;
uniform float uWeatherRippleStrength;
uniform float uWeatherRippleScale;
uniform float uWeatherRippleSpeed;
uniform float uWeatherRippleSlopeMin;
uniform float uWeatherRippleWetness;

vec2 fsWeatherRainRipples(vec2 xz, float time) {
  vec2 p = xz * uWeatherRippleScale;
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 grad = vec2(0.0);
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 g = vec2(float(i), float(j));
      vec3 rnd = fsHash32(cell + g);
      float t = fract(time * uWeatherRippleSpeed + rnd.z);
      vec2 center = g + 0.15 + 0.7 * rnd.xy;
      vec2 delta = f - center;
      float d = length(delta);
      float radius = t * 1.45;
      float band = d - radius;
      float env = exp(-band * band * 26.0) * (1.0 - t) * (1.0 - t) * smoothstep(0.0, 0.08, t);
      float slope = cos(band * 26.0) * env;
      grad += (delta / max(d, 1e-4)) * slope;
    }
  }
  return grad * uWeatherRippleStrength;
}
`;

const WEATHERING_SNOW_GLSL = `
uniform float uWeatherSnowStrength;
uniform vec3 uWeatherSnowColor;
uniform vec3 uWeatherSnowDir;
uniform float uWeatherSnowSlopeMin;
uniform float uWeatherSnowSlopeMax;
uniform float uWeatherSnowScale;
uniform float uWeatherSnowRoughness;
uniform float uWeatherSnowGlintStrength;
uniform float uWeatherSnowGlintScale;

float fsWeatherSnowMask(vec3 wp, vec3 wn) {
  float align = dot(wn, uWeatherSnowDir);
  float slope = smoothstep(uWeatherSnowSlopeMin, uWeatherSnowSlopeMax, align);
  float breakup = 0.5 + 0.5 * fsFbm(wp * uWeatherSnowScale, 3);
  return clamp(slope * smoothstep(0.25, 0.78, breakup) * uWeatherSnowStrength, 0.0, 1.0);
}

float fsWeatherSnowGlint(vec3 wp, vec3 wn, vec3 viewWorld) {
  vec3 gp = wp * uWeatherSnowGlintScale;
  vec3 cell = floor(gp);
  vec3 h = fsHash33(cell);
  vec3 microN = normalize(wn + (h * 2.0 - 1.0) * 0.65);
  vec3 halfV = normalize(viewWorld + uWeatherSnowDir);
  float ndh = max(dot(microN, halfV), 0.0);
  float spec = pow(max(ndh, 0.0), 48.0);
  float footprint = max(length(fwidth(gp)), 0.01);
  float invJac = clamp(1.0 / (1.0 + footprint * 1.8), 0.08, 1.0);
  float sparse = step(0.84, fsHash13(cell + vec3(19.0, 7.0, 31.0)));
  return spec * invJac * sparse * uWeatherSnowGlintStrength;
}
`;

const WEATHERING_EDGE_WEAR_GLSL = `
uniform float uWeatherEdgeStrength;
uniform vec3 uWeatherEdgeColor;
uniform float uWeatherEdgeScale;
uniform float uWeatherEdgeRoughness;
uniform float uWeatherEdgeMetalness;
uniform float uWeatherEdgeThreshold;

float fsWeatherEdgeWear(vec3 wp, vec3 wn) {
  float dn = length(fwidth(wn));
  float dp = max(length(fwidth(wp)), 1e-4);
  float curv = clamp((dn / dp) * 0.25, 0.0, 1.0);
  float noiseBreakup = 0.5 + 0.5 * fsFbm(wp * uWeatherEdgeScale, 3);
  float raw = smoothstep(uWeatherEdgeThreshold, min(uWeatherEdgeThreshold + 0.35, 0.99), curv * 0.7 + noiseBreakup * 0.45);
  return clamp(raw * uWeatherEdgeStrength, 0.0, 1.0);
}
`;

const WEATHERING_PEEL_GLSL = `
uniform float uWeatherPeelStrength;
uniform vec3 uWeatherPeelUndercoat;
uniform float uWeatherPeelUnderRough;
uniform float uWeatherPeelScale;
uniform float uWeatherPeelCurl;

vec3 fsWeatherPeelEval(vec3 wp) {
  vec2 uv = wp.xz * uWeatherPeelScale + vec2(wp.y * uWeatherPeelScale * 0.7, -wp.y * uWeatherPeelScale * 0.4);
  vec3 vor = fsVoronoiBorder(uv, 0.85);
  float broad = 0.5 + 0.5 * fsFbm(wp * (uWeatherPeelScale * 0.55), 3);
  float flake = smoothstep(0.42, 0.68, broad) * uWeatherPeelStrength;
  float exposed = smoothstep(0.06, 0.14, vor.x) * flake;
  float rim = (1.0 - smoothstep(0.0, 0.12, abs(vor.x - 0.1))) * flake;
  return vec3(clamp(exposed, 0.0, 1.0), clamp(rim, 0.0, 1.0), vor.y);
}
`;

export function updateSurfaceWeatheringTime(material: THREE.Material, t: number): void {
  const safeT = Number.isFinite(t) ? t : 0;
  const u = WEATHERING_TIME_UNIFORMS.get(material);
  if (u) u.value = safeT;
  const shared = getMaterialHookUniforms(material).uWeatherTime;
  if (shared) shared.value = safeT;
}

export function applySurfaceWeathering<T extends THREE.Material>(
  material: T,
  opts: SurfaceWeatheringOptions = {},
): T {
  if (hasMaterialHook(material, "surface-weathering")) return material;

  const hasRain = opts.rainRipples !== undefined;
  const hasSnow = opts.snow !== undefined;
  const hasEdge = opts.edgeWear !== undefined;
  const hasPeel = opts.peelingPaint !== undefined;
  const rawCapDarken = opts.capillaryDarken ?? opts.wetBand?.capillaryDarken;
  const rawCapRough = opts.capillaryRoughness ?? opts.wetBand?.capillaryRoughness;
  const hasWaterF0 = opts.waterF0 === true || opts.wetBand?.waterF0 === true;
  const hasCapillary = rawCapDarken !== undefined || rawCapRough !== undefined || hasWaterF0;
  const hasCapillaryOnly = opts.wetBand === undefined && !hasRain && hasCapillary;
  const hasAnyExplicit =
    opts.topCoat !== undefined ||
    opts.wetBand !== undefined ||
    opts.grime !== undefined ||
    hasRain ||
    hasSnow ||
    hasEdge ||
    hasPeel ||
    hasCapillary;
  const top = opts.topCoat;
  const wet = opts.wetBand;
  const grime = opts.grime ?? (hasAnyExplicit ? undefined : {});

  const topColor = new THREE.Color(top?.color ?? "#8a8578");
  const topStrength = top ? (top.strength ?? 0.45) : 0;
  const topSlopeMin = top?.slopeMin ?? 0.55;
  const topSlopeMax = top?.slopeMax ?? 0.88;
  const topScale = top?.scale ?? 1.4;
  const topRoughness = top?.roughness ?? 0.92;

  const wetEnabled = wet !== undefined ? 1 : 0;
  const wetHeight = wet?.height ?? 0.25;
  const wetFadeHeight = wet?.fadeHeight ?? 0.35;
  const wetDarken = wet?.darken ?? 0.42;
  const wetRoughness = wet?.roughness ?? 0.14;
  const wetNoiseHeight = wet?.noiseHeight ?? 0.08;
  const wetScale = wet?.scale ?? 1.6;
  const wetPorosity = THREE.MathUtils.clamp(
    wet?.porosity ?? opts.rainRipples?.porosity ?? opts.porosity ?? 0,
    0,
    1,
  );
  const capillaryDarken = THREE.MathUtils.clamp(rawCapDarken ?? 0, 0, 1);
  const capillaryRoughness =
    typeof rawCapRough === "number" && Number.isFinite(rawCapRough)
      ? THREE.MathUtils.clamp(rawCapRough, 0.04, 1)
      : -1;
  const capillaryGlaze = THREE.MathUtils.clamp(opts.glaze ?? wet?.glaze ?? 0, 0, 1);

  const grimeStrength = grime ? (grime.strength ?? 0.18) : 0;
  const grimeScale = grime?.scale ?? 0.65;
  const grimeColor = new THREE.Color(grime?.color ?? "#2a251f");
  const grimeRoughSpread = grime ? (grime.roughnessSpread ?? 0.12) : 0;

  const timeUniform: THREE.IUniform<number> = opts.timeUniform ?? { value: 0 };
  WEATHERING_TIME_UNIFORMS.set(material, timeUniform);

  const keyFlags = [
    hasRain ? "rain" : "",
    hasSnow ? "snow" : "",
    hasEdge ? "edge" : "",
    hasPeel ? "peel" : "",
    hasWaterF0 ? "waterf0" : "",
  ]
    .filter(Boolean)
    .join("-");
  const cacheKey = keyFlags ? `surface-weathering-${keyFlags}` : "surface-weathering";

  const uniforms: Record<string, THREE.IUniform> = {
    uWeatherTopColor: { value: topColor },
    uWeatherTopStrength: { value: topStrength },
    uWeatherTopSlopeMin: { value: topSlopeMin },
    uWeatherTopSlopeMax: { value: topSlopeMax },
    uWeatherTopScale: { value: topScale },
    uWeatherTopRoughness: { value: topRoughness },
    uWeatherWetEnabled: { value: wetEnabled },
    uWeatherWetHeight: { value: wetHeight },
    uWeatherWetFadeHeight: { value: wetFadeHeight },
    uWeatherWetDarken: { value: wetDarken },
    uWeatherWetRoughness: { value: wetRoughness },
    uWeatherWetNoiseHeight: { value: wetNoiseHeight },
    uWeatherWetScale: { value: wetScale },
    uWeatherWetPorosity: { value: wetPorosity },
    uWeatherCapillaryDarken: { value: capillaryDarken },
    uWeatherCapillaryRoughness: { value: capillaryRoughness },
    uWeatherCapillaryGlaze: { value: capillaryGlaze },
    uWeatherCapillaryOnly: { value: hasCapillaryOnly ? 1 : 0 },
    uWeatherWaterF0: { value: hasWaterF0 ? 1 : 0 },
    uWeatherGrimeStrength: { value: grimeStrength },
    uWeatherGrimeScale: { value: grimeScale },
    uWeatherGrimeColor: { value: grimeColor },
    uWeatherGrimeRoughSpread: { value: grimeRoughSpread },
  };

  if (hasRain) {
    const rain = opts.rainRipples!;
    uniforms.uWeatherTime = timeUniform;
    uniforms.uWeatherRippleStrength = { value: Math.max(rain.strength ?? 0.45, 0) };
    uniforms.uWeatherRippleScale = { value: Math.max(rain.scale ?? 2.2, 0.05) };
    uniforms.uWeatherRippleSpeed = { value: Math.max(rain.speed ?? 1.15, 0.01) };
    uniforms.uWeatherRippleSlopeMin = { value: THREE.MathUtils.clamp(rain.slopeMin ?? 0.65, 0, 0.99) };
    uniforms.uWeatherRippleWetness = { value: THREE.MathUtils.clamp(rain.wetness ?? 0.7, 0, 1) };
  }

  if (hasSnow) {
    const snow = opts.snow!;
    const rawWind =
      snow.windDir instanceof THREE.Vector3
        ? snow.windDir.clone()
        : new THREE.Vector3(...(snow.windDir ?? [0, 0, 0]));
    const snowDir = new THREE.Vector3(0, 1, 0).addScaledVector(rawWind, 0.55).normalize();
    uniforms.uWeatherSnowStrength = { value: THREE.MathUtils.clamp(snow.strength ?? 0.75, 0, 1) };
    uniforms.uWeatherSnowColor = { value: new THREE.Color(snow.color ?? "#e8eef5") };
    uniforms.uWeatherSnowDir = { value: snowDir };
    uniforms.uWeatherSnowSlopeMin = { value: snow.slopeMin ?? 0.45 };
    uniforms.uWeatherSnowSlopeMax = { value: snow.slopeMax ?? 0.85 };
    uniforms.uWeatherSnowScale = { value: Math.max(snow.scale ?? 1.3, 0.05) };
    uniforms.uWeatherSnowRoughness = { value: THREE.MathUtils.clamp(snow.roughness ?? 0.62, 0.05, 1) };
    uniforms.uWeatherSnowGlintStrength = { value: Math.max(snow.glintStrength ?? 0.65, 0) };
    uniforms.uWeatherSnowGlintScale = { value: Math.max(snow.glintScale ?? 42.0, 1.0) };
  }

  if (hasEdge) {
    const edge = opts.edgeWear!;
    uniforms.uWeatherEdgeStrength = { value: THREE.MathUtils.clamp(edge.strength ?? 0.55, 0, 1) };
    uniforms.uWeatherEdgeColor = { value: new THREE.Color(edge.color ?? "#c4bdb2") };
    uniforms.uWeatherEdgeScale = { value: Math.max(edge.scale ?? 3.0, 0.05) };
    uniforms.uWeatherEdgeRoughness = { value: THREE.MathUtils.clamp(edge.roughness ?? 0.32, 0.04, 1) };
    uniforms.uWeatherEdgeMetalness = { value: THREE.MathUtils.clamp(edge.metalness ?? 0.6, 0, 1) };
    uniforms.uWeatherEdgeThreshold = { value: THREE.MathUtils.clamp(edge.threshold ?? 0.42, 0.05, 0.95) };
  }

  if (hasPeel) {
    const peel = opts.peelingPaint!;
    uniforms.uWeatherPeelStrength = { value: THREE.MathUtils.clamp(peel.strength ?? 0.6, 0, 1) };
    uniforms.uWeatherPeelUndercoat = { value: new THREE.Color(peel.undercoatColor ?? "#5c4d42") };
    uniforms.uWeatherPeelUnderRough = { value: THREE.MathUtils.clamp(peel.undercoatRoughness ?? 0.88, 0.04, 1) };
    uniforms.uWeatherPeelScale = { value: Math.max(peel.scale ?? 2.4, 0.05) };
    uniforms.uWeatherPeelCurl = { value: THREE.MathUtils.clamp(peel.curlStrength ?? 0.35, 0, 1) };
  }

  addMaterialHook(material, {
    id: "surface-weathering",
    key: cacheKey,
    uniforms,
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vWeatherWorldPos;\nvarying vec3 vWeatherWorldNormal;",
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stageWeatherWorld")}
vWeatherWorldPos = stageWeatherWorld.xyz;
vWeatherWorldNormal = normalize(transformNormalByInverseViewMatrix(transformedNormal, viewMatrix));`,
        );

      const extraBlocks = [
        WEATHERING_GLSL,
        hasRain ? WEATHERING_RIPPLES_GLSL : "",
        hasSnow ? WEATHERING_SNOW_GLSL : "",
        hasEdge ? WEATHERING_EDGE_WEAR_GLSL : "",
        hasPeel ? WEATHERING_PEEL_GLSL : "",
      ]
        .filter(Boolean)
        .join("\n");

      let frag = injectChunksAndBlock(shader.fragmentShader, ["pcgHash", "noise"], extraBlocks);
      const hasMap =
        frag.includes("#include <map_fragment>") || frag.includes("/*fs-after:map_fragment*/");

      const mapExtras: string[] = [
        `vec3 stageWeatherWn = normalize(vWeatherWorldNormal);`,
        `vec4 stageWeatherW = fsWeatherEval(vWeatherWorldPos, stageWeatherWn);`,
        `diffuseColor.rgb = mix(diffuseColor.rgb, uWeatherGrimeColor, stageWeatherW.x);`,
        `diffuseColor.rgb = mix(diffuseColor.rgb, uWeatherTopColor, stageWeatherW.y);`,
      ];

      if (hasPeel) {
        mapExtras.push(
          `vec3 stageWeatherPeel = fsWeatherPeelEval(vWeatherWorldPos);`,
          `diffuseColor.rgb = mix(diffuseColor.rgb, uWeatherPeelUndercoat, stageWeatherPeel.x);`,
          `diffuseColor.rgb *= mix(1.0, 0.62, stageWeatherPeel.y * uWeatherPeelCurl);`,
        );
      }

      if (hasEdge) {
        mapExtras.push(
          `float stageWeatherEdge = fsWeatherEdgeWear(vWeatherWorldPos, stageWeatherWn);`,
          `diffuseColor.rgb = mix(diffuseColor.rgb, uWeatherEdgeColor, stageWeatherEdge);`,
        );
      }

      if (hasSnow) {
        mapExtras.push(
          `float stageWeatherSnow = fsWeatherSnowMask(vWeatherWorldPos, stageWeatherWn);`,
          `diffuseColor.rgb = mix(diffuseColor.rgb, uWeatherSnowColor, stageWeatherSnow);`,
        );
      }

      if (hasRain) {
        mapExtras.push(
          `float stageWeatherRainMask = smoothstep(uWeatherRippleSlopeMin, min(uWeatherRippleSlopeMin + 0.2, 1.0), stageWeatherWn.y) * uWeatherRippleWetness;`,
          `float stageWeatherTotalWet = clamp(max(stageWeatherW.z, stageWeatherRainMask), 0.0, 1.0);`,
        );
      } else {
        mapExtras.push(
          `float stageWeatherTotalWet = uWeatherCapillaryOnly > 0.5 ? smoothstep(0.45, 0.8, stageWeatherWn.y) : stageWeatherW.z;`,
        );
      }

      mapExtras.push(
        `if ((uWeatherWetEnabled > 0.5 || ${hasRain ? "true" : "false"}) && uWeatherCapillaryDarken <= 0.0001) {
  if (uWeatherWetPorosity > 0.0001 && stageWeatherTotalWet > 0.0001) {
    diffuseColor.rgb = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(mix(1.0, 2.2, uWeatherWetPorosity * stageWeatherTotalWet)));
  } else {
    diffuseColor.rgb *= mix(1.0, 1.0 - clamp(uWeatherWetDarken, 0.0, 0.9), stageWeatherTotalWet);
  }
}
if (uWeatherCapillaryDarken > 0.0001 && stageWeatherTotalWet > 0.0001) {
  float stageCapFactor = mix(1.0, mix(0.35, 0.76, uWeatherCapillaryGlaze), clamp(uWeatherCapillaryDarken, 0.0, 1.0));
  diffuseColor.rgb *= mix(1.0, stageCapFactor, stageWeatherTotalWet);
}`,
      );

      frag = injectAfterChunk(frag, "map_fragment", mapExtras.join("\n"));

      const roughLines: string[] = [];
      if (!hasMap) {
        roughLines.push(
          `vec3 stageWeatherWn = normalize(vWeatherWorldNormal);`,
          `vec4 stageWeatherW = fsWeatherEval(vWeatherWorldPos, stageWeatherWn);`,
        );
        if (hasRain) {
          roughLines.push(
            `float stageWeatherRainMask = smoothstep(uWeatherRippleSlopeMin, min(uWeatherRippleSlopeMin + 0.2, 1.0), stageWeatherWn.y) * uWeatherRippleWetness;`,
            `float stageWeatherTotalWet = clamp(max(stageWeatherW.z, stageWeatherRainMask), 0.0, 1.0);`,
          );
        } else {
          roughLines.push(
            `float stageWeatherTotalWet = uWeatherCapillaryOnly > 0.5 ? smoothstep(0.45, 0.8, stageWeatherWn.y) : stageWeatherW.z;`,
          );
        }
        if (hasPeel) roughLines.push(`vec3 stageWeatherPeel = fsWeatherPeelEval(vWeatherWorldPos);`);
        if (hasEdge) roughLines.push(`float stageWeatherEdge = fsWeatherEdgeWear(vWeatherWorldPos, stageWeatherWn);`);
        if (hasSnow) roughLines.push(`float stageWeatherSnow = fsWeatherSnowMask(vWeatherWorldPos, stageWeatherWn);`);
      }
      roughLines.push(
        `roughnessFactor = clamp(roughnessFactor + (stageWeatherW.w - 0.5) * uWeatherGrimeRoughSpread + stageWeatherW.x * 0.14, 0.04, 1.0);`,
        `roughnessFactor = mix(roughnessFactor, uWeatherTopRoughness, stageWeatherW.y);`,
      );
      if (hasPeel) {
        roughLines.push(`roughnessFactor = mix(roughnessFactor, uWeatherPeelUnderRough, stageWeatherPeel.x);`);
      }
      if (hasEdge) {
        roughLines.push(`roughnessFactor = mix(roughnessFactor, uWeatherEdgeRoughness, stageWeatherEdge);`);
      }
      if (hasSnow) {
        roughLines.push(`roughnessFactor = mix(roughnessFactor, uWeatherSnowRoughness, stageWeatherSnow);`);
      }
      roughLines.push(
        `float stageWetTargetRough = uWeatherWetPorosity > 0.0001 ? mix(roughnessFactor, min(roughnessFactor, uWeatherWetRoughness), clamp(0.4 + 0.6 * uWeatherWetPorosity, 0.0, 1.0)) : min(roughnessFactor, uWeatherWetRoughness);`,
        `if ((uWeatherWetEnabled > 0.5 || ${hasRain ? "true" : "false"}) && uWeatherCapillaryRoughness < 0.0) { roughnessFactor = mix(roughnessFactor, stageWetTargetRough, stageWeatherTotalWet); }`,
        `if (uWeatherCapillaryRoughness >= 0.0) { roughnessFactor = mix(roughnessFactor, min(roughnessFactor, uWeatherCapillaryRoughness), stageWeatherTotalWet); }`,
      );
      frag = injectAfterChunk(frag, "roughnessmap_fragment", roughLines.join("\n"));

      if (hasWaterF0) {
        frag = injectAfterChunk(
          frag,
          "lights_physical_fragment",
          `if (uWeatherWaterF0 > 0.5 && stageWeatherTotalWet > 0.0001) {
  material.specularColor = mix(material.specularColor, vec3(0.02006), stageWeatherTotalWet);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
}`,
        );
      }

      if (hasEdge) {
        frag = injectAfterChunk(
          frag,
          "metalnessmap_fragment",
          `metalnessFactor = mix(metalnessFactor, uWeatherEdgeMetalness, stageWeatherEdge);`,
        );
      }

      if (hasRain || hasPeel) {
        const normalLines: string[] = [];
        if (hasRain) {
          normalLines.push(
            `if (stageWeatherRainMask > 0.001) {
  vec2 stageRippleGrad = fsWeatherRainRipples(vWeatherWorldPos.xz, uWeatherTime) * stageWeatherRainMask;
  vec3 stageRippleViewGrad = (viewMatrix * vec4(stageRippleGrad.x, 0.0, stageRippleGrad.y, 0.0)).xyz;
  normal = normalize(normal - stageRippleViewGrad);
}`,
          );
        }
        if (hasPeel) {
          normalLines.push(
            `if (stageWeatherPeel.y > 0.001) {
  vec3 stagePeelBump = (viewMatrix * vec4(stageWeatherPeel.z, 0.25, -stageWeatherPeel.z, 0.0)).xyz;
  normal = normalize(normal + stagePeelBump * (stageWeatherPeel.y * uWeatherPeelCurl * 0.45));
}`,
          );
        }
        frag = injectAfterChunk(frag, "normal_fragment_maps", normalLines.join("\n"));
      }

      if (hasSnow) {
        frag = injectAfterChunk(
          frag,
          "lights_fragment_end",
          `if (stageWeatherSnow > 0.01 && uWeatherSnowGlintStrength > 0.0001) {
  vec3 stageSnowViewWorld = normalize(cameraPosition - vWeatherWorldPos);
  float stageGlint = fsWeatherSnowGlint(vWeatherWorldPos, stageWeatherWn, stageSnowViewWorld) * stageWeatherSnow;
  reflectedLight.directSpecular += uWeatherSnowColor * (stageGlint * 1.6);
}`,
        );
      }

      shader.fragmentShader = frag;
    },
  });
  return material;
}

export interface HeightFogOptions {
  baseY?: number;
  density?: number;
  heightFalloff?: number;
  color?: THREE.ColorRepresentation;
  maxOpacity?: number;
  sunDir?: readonly [number, number, number] | THREE.Vector3;
  sunColor?: THREE.ColorRepresentation;
  sunScatter?: number;
  anisotropy?: number;
}

const HEIGHT_FOG_GLSL = `
uniform float uHeightFogBaseY;
uniform float uHeightFogDensity;
uniform float uHeightFogFalloff;
uniform vec3 uHeightFogColor;
uniform float uHeightFogMaxOpacity;
uniform vec3 uHeightFogSunDir;
uniform vec3 uHeightFogSunColor;
uniform float uHeightFogSunScatter;
uniform float uHeightFogAnisotropy;
varying vec3 vHeightFogWorldPos;
`;

export function applyHeightFog<T extends THREE.Material>(
  material: T,
  opts: HeightFogOptions = {},
): T {
  if (hasMaterialHook(material, "height-fog")) return material;

  const baseY = opts.baseY ?? 0;
  const density = Math.max(opts.density ?? 0.025, 0);
  const heightFalloff = Math.max(opts.heightFalloff ?? 0.18, 0);
  const color = new THREE.Color(opts.color ?? "#b8cbe0");
  const maxOpacity = THREE.MathUtils.clamp(opts.maxOpacity ?? 0.92, 0, 1);
  const rawSunDir =
    opts.sunDir instanceof THREE.Vector3
      ? opts.sunDir.clone()
      : new THREE.Vector3(...(opts.sunDir ?? [0.4, 0.35, -0.85]));
  if (rawSunDir.lengthSq() > 1e-8) rawSunDir.normalize();
  else rawSunDir.set(0, 1, 0);
  const sunColor = new THREE.Color(opts.sunColor ?? "#ffe2b0");
  const sunScatter = Math.max(
    opts.sunScatter ?? (opts.sunDir !== undefined || opts.sunColor !== undefined ? 0.35 : 0),
    0,
  );
  const anisotropy = THREE.MathUtils.clamp(opts.anisotropy ?? 0.72, -0.95, 0.95);

  addMaterialHook(material, {
    id: "height-fog",
    key: "height-fog",
    uniforms: {
      uHeightFogBaseY: { value: baseY },
      uHeightFogDensity: { value: density },
      uHeightFogFalloff: { value: heightFalloff },
      uHeightFogColor: { value: color },
      uHeightFogMaxOpacity: { value: maxOpacity },
      uHeightFogSunDir: { value: rawSunDir },
      uHeightFogSunColor: { value: sunColor },
      uHeightFogSunScatter: { value: sunScatter },
      uHeightFogAnisotropy: { value: anisotropy },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vHeightFogWorldPos;")
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stageHeightFogWorld")}
vHeightFogWorldPos = stageHeightFogWorld.xyz;`,
        );

      shader.fragmentShader = injectChunksAndBlock(
        shader.fragmentShader,
        ["atmosphere"],
        HEIGHT_FOG_GLSL,
      ).replace(
        "#include <opaque_fragment>",
        `vec3 stageHfDelta = vHeightFogWorldPos - cameraPosition;
float stageHfDist = length(stageHfDelta);
vec3 stageHfDir = stageHfDelta / max(stageHfDist, 1e-5);
float stageHfTau = fsHeightFogOpticalDepth(cameraPosition, stageHfDir, stageHfDist, uHeightFogBaseY, uHeightFogDensity, uHeightFogFalloff);
float stageHfWeight = clamp(1.0 - exp(-stageHfTau), 0.0, uHeightFogMaxOpacity);
vec3 stageHfColor = uHeightFogColor;
if (uHeightFogSunScatter > 0.0001) {
  float stageHfMu = dot(stageHfDir, uHeightFogSunDir);
  float stageHfPhase = min(fsHgPhase(stageHfMu, uHeightFogAnisotropy) * 4.0, 2.5);
  stageHfColor += uHeightFogSunColor * (stageHfPhase * uHeightFogSunScatter);
}
outgoingLight = mix(outgoingLight, stageHfColor, stageHfWeight);
#include <opaque_fragment>`,
      );
    },
  });
  return material;
}

export type ProceduralReliefMode = "grain" | "plaster" | "brushed" | "stone" | "cracks";

export interface ProceduralReliefOptions {
  mode?: ProceduralReliefMode;
  scale?: number;
  strength?: number;
  roughnessJitter?: number;
}

const RELIEF_MODE_INDEX: Readonly<Record<ProceduralReliefMode, number>> = {
  grain: 0,
  plaster: 1,
  brushed: 2,
  stone: 3,
  cracks: 4,
};

const RELIEF_GLSL = `
uniform int uReliefMode;
uniform float uReliefScale;
uniform float uReliefStrength;
uniform float uReliefRoughJitter;
varying vec3 vReliefWorldPos;

vec4 fsReliefField(vec3 wp, int mode) {
  if (mode == 1) {
    vec4 n0 = fsGradientNoiseD(wp * 0.45);
    vec4 n1 = fsGradientNoiseD(wp * 1.6 + vec3(3.1, 5.7, -2.3));
    vec4 n2 = fsGradientNoiseD(wp * 4.5 + vec3(-4.2, 2.8, 6.1));
    return vec4(
      n0.x * 0.55 + n1.x * 0.30 + n2.x * 0.15,
      n0.yzw * (0.55 * 0.45) + n1.yzw * (0.30 * 1.6) + n2.yzw * (0.15 * 4.5)
    );
  }
  if (mode == 2) {
    vec3 stretch = vec3(0.18, 2.4, 2.4);
    vec4 n0 = fsGradientNoiseD(wp * stretch);
    vec4 n1 = fsGradientNoiseD(wp * (stretch * 2.3) + vec3(5.3, -2.7, 1.9));
    return vec4(
      n0.x * 0.7 + n1.x * 0.3,
      (n0.yzw * 0.7 + n1.yzw * (0.3 * 2.3)) * stretch
    );
  }
  if (mode == 3) {
    vec4 n0 = fsGradientNoiseD(wp * 0.7);
    vec4 n1 = fsGradientNoiseD(wp * 2.3 + vec3(11.2, -6.4, 4.8));
    float r0 = 1.0 - abs(n0.x);
    vec3 g0 = -sign(n0.x) * n0.yzw * 0.7;
    float r1 = 1.0 - abs(n1.x);
    vec3 g1 = -sign(n1.x) * n1.yzw * 2.3;
    return vec4(r0 * 0.65 + r1 * 0.35 - 0.5, g0 * 0.65 + g1 * 0.35);
  }
  if (mode == 4) {
    vec2 uv = wp.xz + vec2(wp.y * 0.63, -wp.y * 0.47);
    const float eps = 0.012;
    float c0 = smoothstep(0.0, 0.085, fsVoronoiBorder(uv * 0.55, 0.88).x) - 1.0;
    float cx = smoothstep(0.0, 0.085, fsVoronoiBorder((uv + vec2(eps, 0.0)) * 0.55, 0.88).x) - 1.0;
    float cz = smoothstep(0.0, 0.085, fsVoronoiBorder((uv + vec2(0.0, eps)) * 0.55, 0.88).x) - 1.0;
    float dcDu = (cx - c0) / eps;
    float dcDv = (cz - c0) / eps;
    vec4 fine = fsGradientNoiseD(wp * 2.2);
    vec3 crackGrad = vec3(dcDu, 0.63 * dcDu - 0.47 * dcDv, dcDv) + fine.yzw * (0.18 * 2.2);
    return vec4(c0 + fine.x * 0.18, crackGrad);
  }
  vec4 n0 = fsGradientNoiseD(wp);
  vec4 n1 = fsGradientNoiseD(wp * 2.13 + vec3(7.3, -4.1, 2.9));
  return vec4(
    n0.x * 0.67 + n1.x * 0.33,
    n0.yzw * 0.67 + n1.yzw * (0.33 * 2.13)
  );
}
`;

export function applyProceduralRelief<T extends THREE.Material>(
  material: T,
  opts: ProceduralReliefOptions = {},
): T {
  if (hasMaterialHook(material, "procedural-relief")) return material;

  const mode: ProceduralReliefMode = opts.mode ?? "grain";
  if (!Object.hasOwn(RELIEF_MODE_INDEX, mode)) {
    throw new Error(
      `Unknown procedural relief mode ${JSON.stringify(mode)}; expected ${Object.keys(RELIEF_MODE_INDEX).join(" | ")}`,
    );
  }
  const modeIndex = RELIEF_MODE_INDEX[mode];
  const scale = Math.max(opts.scale ?? 18.0, 1e-4);
  const strength = Math.max(opts.strength ?? 0.12, 0);
  const roughnessJitter = opts.roughnessJitter ?? 0.04;

  addMaterialHook(material, {
    id: "procedural-relief",
    key: `procedural-relief-${mode}`,
    uniforms: {
      uReliefMode: { value: modeIndex },
      uReliefScale: { value: scale },
      uReliefStrength: { value: strength },
      uReliefRoughJitter: { value: roughnessJitter },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vReliefWorldPos;")
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stageReliefWorld")}
vReliefWorldPos = stageReliefWorld.xyz;`,
        );

      let frag = injectChunksAndBlock(shader.fragmentShader, ["pcgHash", "noise"], RELIEF_GLSL);
      const hasRough =
        frag.includes("#include <roughnessmap_fragment>") ||
        frag.includes("/*fs-after:roughnessmap_fragment*/");
      frag = injectAfterChunk(
        frag,
        "roughnessmap_fragment",
        `vec4 stageReliefSample = (abs(uReliefRoughJitter) > 0.0001 || uReliefStrength > 0.0001)
  ? fsReliefField(vReliefWorldPos * uReliefScale, uReliefMode)
  : vec4(0.0);
if (abs(uReliefRoughJitter) > 0.0001) {
  roughnessFactor = clamp(roughnessFactor + stageReliefSample.x * uReliefRoughJitter, 0.04, 1.0);
}`,
      );
      frag = injectAfterChunk(
        frag,
        "normal_fragment_maps",
        `if (uReliefStrength > 0.0001) {
  ${hasRough ? "" : "vec4 stageReliefSample = fsReliefField(vReliefWorldPos * uReliefScale, uReliefMode);\n  "}vec3 stageRViewGrad = (viewMatrix * vec4(stageReliefSample.yzw, 0.0)).xyz;
  stageRViewGrad -= normal * dot(stageRViewGrad, normal);
  normal = normalize(normal - stageRViewGrad * uReliefStrength);
}`,
      );
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export type SssPresetId = "skin" | "foliage" | "wax" | "fabric";

export interface SssPreset {
  color: string;
  absorbRate: readonly [number, number, number];
  wrap: number;
  strength: number;
  distortion: number;
  power: number;
  thickness: number;
  ambient: number;
}

export const SSS_PRESET_IDS: readonly SssPresetId[] = ["skin", "foliage", "wax", "fabric"] as const;

export const SSS_PRESETS: Readonly<Record<SssPresetId, Readonly<SssPreset>>> = Object.freeze({
  skin: Object.freeze({
    color: "#d95b43",
    absorbRate: [0.35, 1.45, 2.25] as const,
    wrap: 0.42,
    strength: 0.55,
    distortion: 0.32,
    power: 3.2,
    thickness: 0.45,
    ambient: 0.12,
  }),
  foliage: Object.freeze({
    color: "#6ea832",
    absorbRate: [1.65, 0.42, 2.1] as const,
    wrap: 0.35,
    strength: 0.85,
    distortion: 0.42,
    power: 2.6,
    thickness: 0.22,
    ambient: 0.16,
  }),
  wax: Object.freeze({
    color: "#f2a65a",
    absorbRate: [0.25, 0.95, 1.85] as const,
    wrap: 0.55,
    strength: 0.75,
    distortion: 0.36,
    power: 2.4,
    thickness: 0.35,
    ambient: 0.18,
  }),
  fabric: Object.freeze({
    color: "#c8b29b",
    absorbRate: [0.75, 0.85, 0.95] as const,
    wrap: 0.48,
    strength: 0.42,
    distortion: 0.28,
    power: 2.0,
    thickness: 0.3,
    ambient: 0.1,
  }),
});

export interface SubsurfaceTranslucencyOptions {
  preset?: SssPresetId;
  color?: THREE.ColorRepresentation;
  absorbRate?: readonly [number, number, number];
  wrap?: number;
  strength?: number;
  distortion?: number;
  power?: number;
  thickness?: number;
  ambient?: number;
}

const SSS_GLSL = `
uniform vec3 uSssColor;
uniform vec3 uSssAbsorbRate;
uniform float uSssWrap;
uniform float uSssStrength;
uniform float uSssDistortion;
uniform float uSssPower;
uniform float uSssThickness;
uniform float uSssAmbient;
`;

export function applySubsurfaceTranslucency<T extends THREE.Material>(
  material: T,
  opts: SubsurfaceTranslucencyOptions = {},
): T {
  if (hasMaterialHook(material, "subsurface-translucency")) return material;
  const presetId: SssPresetId = opts.preset ?? "skin";
  if (!Object.hasOwn(SSS_PRESETS, presetId)) {
    throw new Error(
      `Unknown SSS preset "${String(presetId)}". Available presets: ${SSS_PRESET_IDS.join(", ")}`,
    );
  }

  const base = SSS_PRESETS[presetId];
  const color = new THREE.Color(opts.color ?? base.color);
  const absorb = opts.absorbRate ?? base.absorbRate;
  const wrap = THREE.MathUtils.clamp(opts.wrap ?? base.wrap, 0, 1);
  const strength = Math.max(opts.strength ?? base.strength, 0);
  const distortion = THREE.MathUtils.clamp(opts.distortion ?? base.distortion, 0, 1);
  const power = Math.max(opts.power ?? base.power, 0.25);
  const thickness = THREE.MathUtils.clamp(opts.thickness ?? base.thickness, 0, 1);
  const ambient = Math.max(opts.ambient ?? base.ambient, 0);

  addMaterialHook(material, {
    id: "subsurface-translucency",
    key: "subsurface-translucency",
    uniforms: {
      uSssColor: { value: color },
      uSssAbsorbRate: { value: new THREE.Vector3(absorb[0], absorb[1], absorb[2]) },
      uSssWrap: { value: wrap },
      uSssStrength: { value: strength },
      uSssDistortion: { value: distortion },
      uSssPower: { value: power },
      uSssThickness: { value: thickness },
      uSssAmbient: { value: ambient },
    },
    onBeforeCompile(shader) {
      let frag = injectChunksAndBlock(shader.fragmentShader, ["shading"], SSS_GLSL);
      frag = injectAfterChunk(
        frag,
        "lights_fragment_end",
        `vec3 stageSssTint = fsLeafBeerTransmittance(uSssColor, uSssAbsorbRate, uSssThickness);
vec3 stageSssAlbedo = material.diffuseColor * 0.3183098861837907;
vec3 stageSssBackTint = stageSssTint * mix(vec3(1.0), material.diffuseColor, 0.35) * (uSssStrength * 0.3183098861837907);
#if NUM_DIR_LIGHTS > 0
  for (int stageSssI = 0; stageSssI < NUM_DIR_LIGHTS; stageSssI++) {
    vec3 stageSssL = directionalLights[stageSssI].direction;
    float stageSssNoL = max(dot(geometryNormal, stageSssL), 0.0);
    float stageSssWrapExtra = max(fsWrapDiffuse(geometryNormal, stageSssL, uSssWrap) - stageSssNoL, 0.0);
    float stageSssBack = fsTranslucency(geometryNormal, geometryViewDir, stageSssL, uSssDistortion, uSssPower, uSssThickness);
    reflectedLight.directDiffuse += directionalLights[stageSssI].color * (stageSssTint * stageSssWrapExtra * stageSssAlbedo + stageSssBackTint * stageSssBack);
  }
#endif
#if NUM_SUN_LIGHTS > 0
  for (int stageSssS = 0; stageSssS < NUM_SUN_LIGHTS; stageSssS++) {
    vec3 stageSssSL = sunLights[stageSssS].direction;
    float stageSssSNoL = max(dot(geometryNormal, stageSssSL), 0.0);
    float stageSssSWrap = max(fsWrapDiffuse(geometryNormal, stageSssSL, uSssWrap) - stageSssSNoL, 0.0);
    float stageSssSBack = fsTranslucency(geometryNormal, geometryViewDir, stageSssSL, uSssDistortion, uSssPower, uSssThickness);
    reflectedLight.directDiffuse += sunLights[stageSssS].color * (stageSssTint * stageSssSWrap * stageSssAlbedo + stageSssBackTint * stageSssSBack);
  }
#endif
#if NUM_POINT_LIGHTS > 0
  for (int stageSssP = 0; stageSssP < NUM_POINT_LIGHTS; stageSssP++) {
    vec3 stageSssPVec = pointLights[stageSssP].position - geometryPosition;
    float stageSssPDist = length(stageSssPVec);
    vec3 stageSssPL = stageSssPVec / max(stageSssPDist, 1e-5);
    vec3 stageSssPCol = pointLights[stageSssP].color * getDistanceAttenuation(stageSssPDist, pointLights[stageSssP].distance, pointLights[stageSssP].decay);
    float stageSssPNoL = max(dot(geometryNormal, stageSssPL), 0.0);
    float stageSssPWrap = max(fsWrapDiffuse(geometryNormal, stageSssPL, uSssWrap) - stageSssPNoL, 0.0);
    float stageSssPBack = fsTranslucency(geometryNormal, geometryViewDir, stageSssPL, uSssDistortion, uSssPower, uSssThickness);
    reflectedLight.directDiffuse += stageSssPCol * (stageSssTint * stageSssPWrap * stageSssAlbedo + stageSssBackTint * stageSssPBack);
  }
#endif
#if NUM_SPOT_LIGHTS > 0
  for (int stageSssSp = 0; stageSssSp < NUM_SPOT_LIGHTS; stageSssSp++) {
    vec3 stageSssSpVec = spotLights[stageSssSp].position - geometryPosition;
    float stageSssSpDist = length(stageSssSpVec);
    vec3 stageSssSpL = stageSssSpVec / max(stageSssSpDist, 1e-5);
    float stageSssSpCos = dot(stageSssSpL, spotLights[stageSssSp].direction);
    float stageSssSpAtten = getSpotAttenuation(spotLights[stageSssSp].coneCos, spotLights[stageSssSp].penumbraCos, stageSssSpCos) * getDistanceAttenuation(stageSssSpDist, spotLights[stageSssSp].distance, spotLights[stageSssSp].decay);
    vec3 stageSssSpCol = spotLights[stageSssSp].color * stageSssSpAtten;
    float stageSssSpNoL = max(dot(geometryNormal, stageSssSpL), 0.0);
    float stageSssSpWrap = max(fsWrapDiffuse(geometryNormal, stageSssSpL, uSssWrap) - stageSssSpNoL, 0.0);
    float stageSssSpBack = fsTranslucency(geometryNormal, geometryViewDir, stageSssSpL, uSssDistortion, uSssPower, uSssThickness);
    reflectedLight.directDiffuse += stageSssSpCol * (stageSssTint * stageSssSpWrap * stageSssAlbedo + stageSssBackTint * stageSssSpBack);
  }
#endif
reflectedLight.indirectDiffuse += reflectedLight.indirectDiffuse * stageSssTint * (uSssAmbient * (1.0 - uSssThickness));`,
      );
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export type FoliageWindMode = "wind" | "underwater";

export interface FoliageWindOptions {
  mode?: FoliageWindMode;
  strength?: number;
  speed?: number;
  heightScale?: number;
  anchorY?: number;
  windDir?: readonly [number, number] | readonly [number, number, number] | THREE.Vector2 | THREE.Vector3;
  gustiness?: number;
  period?: number;
  syncShadows?: boolean | THREE.Object3D;
  domeNormalCenter?: readonly [number, number, number] | THREE.Vector3;
  domeNormalBlend?: number;
}

export interface ShaderTimeHandle {
  update(t: number): void;
}

export interface FoliageWindHandle extends ShaderTimeHandle {
  readonly shadows: ShadowLikeResult | null;
  attachShadows(target: THREE.Object3D): ShadowLikeResult;
  dispose(): void;
}

const FOLIAGE_WIND_VERTEX_GLSL = `
uniform float uWindTime;
uniform int uWindMode;
uniform float uWindStrength;
uniform float uWindSpeed;
uniform float uWindHeightScale;
uniform float uWindAnchorY;
uniform vec2 uWindDir;
uniform float uWindGustiness;
uniform float uWindPeriod;
uniform vec3 uWindDomeCenter;
uniform float uWindDomeBlend;

float fsFoliageSpringHarmonic(float phase, float n) {
  float ratio = n / 3.35;
  float realPart = 1.0 - ratio * ratio;
  float loss = 2.0 * 0.24 * ratio;
  return (realPart * cos(n * phase) + loss * sin(n * phase)) / (realPart * realPart + loss * loss);
}

mat3 fsFoliageWindFrame(vec3 axis, vec3 bendDir) {
  float axisLen = length(axis);
  vec3 z = axisLen > 1e-6 ? axis / axisLen : vec3(0.0, 0.0, 1.0);
  vec3 y = bendDir - z * dot(bendDir, z);
  float bendLen2 = dot(bendDir, bendDir);
  if (dot(y, y) <= 1e-10 * max(bendLen2, 1e-10)) {
    vec3 ref = abs(z.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    y = ref - z * dot(ref, z);
  }
  y = normalize(y);
  return mat3(cross(y, z), y, z);
}

vec3 fsFoliageWindGust(float seconds, float period, float intensity, float flutterPhase) {
  float strength = clamp(intensity, 0.0, 1.0);
  if (strength <= 0.0 || period <= 0.0) return vec3(0.0);
  float phase = 6.283185307179586 * (mod(seconds, period) / period);
  float gust = 0.5 - 0.5 * cos(phase);
  gust *= gust;
  gust *= gust;
  float bend = (
    35.0 - 56.0 * fsFoliageSpringHarmonic(phase, 1.0)
    + 28.0 * fsFoliageSpringHarmonic(phase, 2.0)
    - 8.0 * fsFoliageSpringHarmonic(phase, 3.0)
    + fsFoliageSpringHarmonic(phase, 4.0)
  ) / 128.0;
  float load = strength * gust;
  float flutter = smoothstep(0.18, 0.76, load);
  return vec3(
    strength * bend,
    0.16 * load + 0.43 * flutter * sin(8.0 * phase + flutterPhase - 0.55),
    flutter * sin(8.0 * phase + flutterPhase - 1.18)
  );
}

vec3 fsFoliageDeformPoint(vec3 point, vec3 anchor, mat3 frame, float span, vec2 pose, float flatten) {
  float scaleZ = 1.0 - 0.42 * clamp(flatten, 0.0, 1.0);
  if (span <= 0.0 || (all(equal(pose, vec2(0.0))) && scaleZ == 1.0)) return point;
  vec3 p = transpose(frame) * (point - anchor);
  if (p.z <= 0.0) return point;
  float s = smoothstep(0.0, span, p.z);
  if (pose.y != 0.0) p.xy = fsRot2(pose.y * s) * p.xy;
  p.xy += vec2(0.0, pose.x * s);
  p.z *= scaleZ;
  return anchor + frame * p;
}

vec3 fsFoliageDeformNormal(vec3 point, vec3 nrm, vec3 anchor, mat3 frame, float span, vec2 pose, float flatten) {
  float scaleZ = 1.0 - 0.42 * clamp(flatten, 0.0, 1.0);
  if (span <= 0.0 || (all(equal(pose, vec2(0.0))) && scaleZ == 1.0)) return nrm;
  vec3 p = transpose(frame) * (point - anchor);
  if (p.z <= 0.0) return nrm;
  float u = clamp(p.z / span, 0.0, 1.0);
  float slope = 6.0 * u * (1.0 - u) / span;
  float angle = pose.y * smoothstep(0.0, span, p.z);
  vec2 radial = pose.y != 0.0 ? fsRot2(angle) * p.xy : p.xy;
  vec2 shear = slope * (pose.y * vec2(-radial.y, radial.x) + vec2(0.0, pose.x));
  vec3 n = transpose(frame) * nrm;
  if (pose.y != 0.0) n.xy = fsRot2(angle) * n.xy;
  n.z = (n.z - dot(n.xy, shear)) / scaleZ;
  return normalize(frame * n);
}

vec2 fsWindInstanceSeed() {
  vec3 instPos = vec3(0.0);
  #ifdef USE_INSTANCING
    instPos = instanceMatrix[3].xyz;
  #endif
  vec2 originXZ = (modelMatrix * vec4(instPos, 1.0)).xz;
  return fsHash22(floor(originXZ * 4.0));
}

vec2 fsWindPoseForSeed(vec2 seed) {
  vec3 gust = fsFoliageWindGust(
    uWindTime * uWindSpeed + seed.x * uWindPeriod,
    uWindPeriod,
    uWindGustiness,
    seed.y * 6.283185307179586
  );
  float bend = uWindStrength * (0.28 + 0.72 * gust.x + 0.14 * gust.z);
  float twist = gust.y * uWindStrength * 0.6;
  return vec2(bend, twist);
}

vec2 fsWindLocalDir(vec2 worldDir) {
  mat3 basis = mat3(modelMatrix);
  #ifdef USE_INSTANCING
    basis = basis * mat3(instanceMatrix);
  #endif
  vec2 tgX = basis[0].xz;
  vec2 tgZ = basis[2].xz;
  float tgXL = length(tgX);
  float tgZL = length(tgZ);
  float tgDet = tgX.x * tgZ.y - tgX.y * tgZ.x;
  if (tgXL > 1e-5 && tgZL > 1e-5 && abs(tgDet) > 1e-5 * tgXL * tgZL) {
    vec2 adj = vec2(
      dot(worldDir, vec2(tgZ.y, -tgZ.x)),
      dot(worldDir, vec2(-tgX.y, tgX.x))
    );
    float adjLen = length(adj);
    if (adjLen > 1e-5) {
      return (adj / adjLen) * (tgDet < 0.0 ? -1.0 : 1.0);
    }
  }
  vec3 local = transpose(basis) * vec3(worldDir.x, 0.0, worldDir.y);
  float len = length(local.xz);
  return len > 1e-5 ? local.xz / len : worldDir;
}

float fsUnderwaterBendSlope(float h, float span, float amplitude, float phase) {
  float a1 = phase - 2.4 * h;
  float a2 = 1.7 * phase + 3.1 * h;
  float dfdh = amplitude * (
    2.0 * h * (0.72 * sin(a1) + 0.28 * sin(a2))
    + h * h * (-1.728 * cos(a1) + 0.868 * cos(a2))
  );
  return dfdh / max(span, 1e-4);
}
`;

function resolveWindDir2(dir: FoliageWindOptions["windDir"]): THREE.Vector2 {
  if (!dir) return new THREE.Vector2(1, 0);
  const v =
    dir instanceof THREE.Vector2
      ? dir.clone()
      : dir instanceof THREE.Vector3
        ? new THREE.Vector2(dir.x, dir.z)
        : dir.length === 3
          ? new THREE.Vector2(dir[0], dir[2])
          : new THREE.Vector2(dir[0], dir[1]);
  if (v.lengthSq() > 1e-8) return v.normalize();
  return new THREE.Vector2(1, 0);
}

export function applyFoliageWind(
  material: THREE.Material,
  opts: FoliageWindOptions = {},
): FoliageWindHandle {
  const existing = WIND_HANDLES.get(material);
  if (existing) {
    if (opts.syncShadows instanceof THREE.Object3D) {
      existing.attachShadows(opts.syncShadows);
    }
    return existing;
  }

  const timeUniform: THREE.IUniform<number> = { value: 0 };
  const mode: FoliageWindMode = opts.mode ?? "wind";
  const modeIndex = mode === "underwater" ? 1 : 0;
  const strength = Math.max(opts.strength ?? 0.22, 0);
  const speed = Math.max(opts.speed ?? 1.0, 0);
  const heightScale = Math.max(opts.heightScale ?? 1.5, 1e-4);
  const anchorY = opts.anchorY ?? 0;
  const windDir = resolveWindDir2(opts.windDir);
  const gustiness = THREE.MathUtils.clamp(opts.gustiness ?? 0.65, 0, 1);
  const period = Math.max(opts.period ?? 5.5, 0.25);

  const hasDome = opts.domeNormalCenter !== undefined;
  const domeCenter =
    opts.domeNormalCenter instanceof THREE.Vector3
      ? opts.domeNormalCenter.clone()
      : new THREE.Vector3(...(opts.domeNormalCenter ?? [0, 0, 0]));
  const domeBlend = hasDome ? THREE.MathUtils.clamp(opts.domeNormalBlend ?? 0.65, 0, 1) : 0;

  const windHook: MaterialHook = {
    id: "foliage-wind",
    key: hasDome ? `foliage-wind-${mode}-dome` : `foliage-wind-${mode}`,
    uniforms: {
      uWindTime: timeUniform,
      uWindMode: { value: modeIndex },
      uWindStrength: { value: strength },
      uWindSpeed: { value: speed },
      uWindHeightScale: { value: heightScale },
      uWindAnchorY: { value: anchorY },
      uWindDir: { value: windDir },
      uWindGustiness: { value: gustiness },
      uWindPeriod: { value: period },
      uWindDomeCenter: { value: domeCenter },
      uWindDomeBlend: { value: domeBlend },
    },
    onBeforeCompile(shader) {
      let vert = injectChunksAndBlock(
        shader.vertexShader,
        ["common", "pcgHash", "water"],
        FOLIAGE_WIND_VERTEX_GLSL,
      );
      vert = injectAfterChunk(
        vert,
        "beginnormal_vertex",
        `if (uWindDomeBlend > 0.0001) {
  vec3 stageDomeVec = position - uWindDomeCenter;
  float stageDomeLen = length(stageDomeVec);
  if (stageDomeLen > 1e-5) {
    objectNormal = normalize(mix(objectNormal, stageDomeVec / stageDomeLen, uWindDomeBlend));
  }
}
vec2 stageWindSeed = fsWindInstanceSeed();
vec2 stageWindDirN = fsWindLocalDir(uWindDir);
vec3 stageWindAnchor = vec3(0.0, uWindAnchorY, 0.0);
if (uWindMode == 1) {
  float stageUwH = clamp((position.y - uWindAnchorY) / max(uWindHeightScale, 1e-4), 0.0, 1.0);
  if (stageUwH > 0.0) {
    float stageUwPhase = uWindTime * uWindSpeed + stageWindSeed.x * 6.283185307179586;
    float stageUwSlope = fsUnderwaterBendSlope(stageUwH, uWindHeightScale, uWindStrength, stageUwPhase);
    objectNormal = normalize(vec3(
      objectNormal.x,
      objectNormal.y - dot(objectNormal.xz, stageWindDirN) * stageUwSlope,
      objectNormal.z
    ));
  }
} else {
  mat3 stageWindFrameN = fsFoliageWindFrame(vec3(0.0, 1.0, 0.0), vec3(stageWindDirN.x, 0.0, stageWindDirN.y));
  vec2 stageWindPoseN = fsWindPoseForSeed(stageWindSeed);
  objectNormal = fsFoliageDeformNormal(position, objectNormal, stageWindAnchor, stageWindFrameN, uWindHeightScale, stageWindPoseN, 0.0);
}`,
      );
      vert = injectAfterChunk(
        vert,
        "begin_vertex",
        `vec2 stageWindSeedP = fsWindInstanceSeed();
vec2 stageWindDirP = fsWindLocalDir(uWindDir);
vec3 stageWindAnchorP = vec3(0.0, uWindAnchorY, 0.0);
if (uWindMode == 1) {
  float stageUwHp = clamp((transformed.y - uWindAnchorY) / max(uWindHeightScale, 1e-4), 0.0, 1.0);
  if (stageUwHp > 0.0) {
    float stageUwPhaseP = uWindTime * uWindSpeed + stageWindSeedP.x * 6.283185307179586;
    float stageUwBend = fsCurrentBend(stageUwHp, uWindStrength, stageUwPhaseP);
    transformed.xz += stageWindDirP * stageUwBend;
  }
} else {
  mat3 stageWindFrameP = fsFoliageWindFrame(vec3(0.0, 1.0, 0.0), vec3(stageWindDirP.x, 0.0, stageWindDirP.y));
  vec2 stageWindPoseP = fsWindPoseForSeed(stageWindSeedP);
  transformed = fsFoliageDeformPoint(transformed, stageWindAnchorP, stageWindFrameP, uWindHeightScale, stageWindPoseP, 0.0);
}`,
      );
      shader.vertexShader = vert;
    },
  };

  const hookHandle = addMaterialHook(material, windHook);
  let shadowSync: ShadowLikeResult | null = null;

  const ensureShadows = (target?: THREE.Object3D): ShadowLikeResult => {
    if (!shadowSync) {
      shadowSync = shadowLike(material, windHook, target ? { target } : {});
    } else if (target) {
      shadowSync.attach(target);
    }
    return shadowSync;
  };

  if (opts.syncShadows) {
    ensureShadows(opts.syncShadows instanceof THREE.Object3D ? opts.syncShadows : undefined);
  }

  let disposed = false;
  const handle: FoliageWindHandle = {
    get shadows() {
      return shadowSync;
    },
    update(t: number) {
      timeUniform.value = Number.isFinite(t) ? t : 0;
    },
    attachShadows(target: THREE.Object3D) {
      return ensureShadows(target);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      shadowSync?.dispose();
      shadowSync = null;
      hookHandle.dispose();
      WIND_HANDLES.delete(material);
    },
  };

  WIND_HANDLES.set(material, handle);
  return handle;
}

export type WaterCausticsMode = "lace" | "analytic";

export interface WaterCausticsOptions {
  surfaceY?: number;
  maxDepth?: number;
  scale?: number;
  speed?: number;
  intensity?: number;
  color?: THREE.ColorRepresentation;
  minUpNormal?: number;
  mode?: WaterCausticsMode;
  sunDir?: readonly [number, number, number] | THREE.Vector3;
  rippleStrength?: number;
}

const WATER_CAUSTICS_GLSL = `
uniform float uCausticsTime;
uniform float uCausticsSurfaceY;
uniform float uCausticsMaxDepth;
uniform float uCausticsScale;
uniform float uCausticsSpeed;
uniform float uCausticsIntensity;
uniform vec3 uCausticsColor;
uniform float uCausticsMinUpNormal;
uniform vec3 uCausticsSunDir;
uniform float uCausticsRippleStrength;
varying vec3 vCausticsWorldPos;
varying vec3 vCausticsWorldNormal;
`;

export function applyWaterCaustics(
  material: THREE.Material,
  opts: WaterCausticsOptions = {},
): ShaderTimeHandle {
  const existing = CAUSTICS_TIME_UNIFORMS.get(material);
  if (existing) {
    return {
      update(t: number) {
        existing.value = Number.isFinite(t) ? t : 0;
      },
    };
  }

  const timeUniform: THREE.IUniform<number> = { value: 0 };
  CAUSTICS_TIME_UNIFORMS.set(material, timeUniform);

  const surfaceY = opts.surfaceY ?? 0;
  const maxDepth = Math.max(opts.maxDepth ?? 8.0, 0.1);
  const scale = Math.max(opts.scale ?? 1.6, 1e-4);
  const speed = opts.speed ?? 1.2;
  const intensity = Math.max(opts.intensity ?? 0.65, 0);
  const color = new THREE.Color(opts.color ?? "#b8f0ff");
  const minUpNormal = THREE.MathUtils.clamp(opts.minUpNormal ?? 0.15, -1, 0.99);
  const mode: WaterCausticsMode = opts.mode === "analytic" ? "analytic" : "lace";
  const rawSun =
    opts.sunDir instanceof THREE.Vector3
      ? opts.sunDir.clone()
      : new THREE.Vector3(...(opts.sunDir ?? [0.35, 0.88, 0.32]));
  if (rawSun.lengthSq() > 1e-8) rawSun.normalize();
  else rawSun.set(0.35, 0.88, 0.32).normalize();
  const rippleStrength = Math.max(opts.rippleStrength ?? 0.025, 0);

  addMaterialHook(material, {
    id: "water-caustics",
    key: mode === "analytic" ? "water-caustics-analytic" : "water-caustics",
    uniforms: {
      uCausticsTime: timeUniform,
      uCausticsSurfaceY: { value: surfaceY },
      uCausticsMaxDepth: { value: maxDepth },
      uCausticsScale: { value: scale },
      uCausticsSpeed: { value: speed },
      uCausticsIntensity: { value: intensity },
      uCausticsColor: { value: color },
      uCausticsMinUpNormal: { value: minUpNormal },
      uCausticsSunDir: { value: rawSun },
      uCausticsRippleStrength: { value: rippleStrength },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vCausticsWorldPos;\nvarying vec3 vCausticsWorldNormal;",
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stageCausticsWorld")}
vCausticsWorldPos = stageCausticsWorld.xyz;
vCausticsWorldNormal = normalize(transformNormalByInverseViewMatrix(transformedNormal, viewMatrix));`,
        );

      const patternExpr =
        mode === "analytic"
          ? `float stageCaustC = fsAnalyticCaustic(stageCaustUv, max(stageCaustDepth, 0.0), uCausticsSunDir, uCausticsTime * uCausticsSpeed, stageCaustFootprint, uCausticsRippleStrength);
float stageCaustPattern = clamp((stageCaustC - 1.0) / 3.0, 0.0, 1.5);`
          : `float stageCaustPattern = fsCausticLace(stageCaustUv, uCausticsTime * uCausticsSpeed, stageCaustFootprint);`;

      shader.fragmentShader = injectChunksAndBlock(
        shader.fragmentShader,
        ["water"],
        WATER_CAUSTICS_GLSL,
      ).replace(
        "#include <opaque_fragment>",
        `vec2 stageCaustUv = vCausticsWorldPos.xz * uCausticsScale;
float stageCaustFootprint = max(length(fwidth(stageCaustUv)), 1e-4);
float stageCaustDepth = uCausticsSurfaceY - vCausticsWorldPos.y;
${patternExpr}
float stageCaustSubmerged = smoothstep(0.0, 0.12, stageCaustDepth) * exp(-max(stageCaustDepth, 0.0) / max(uCausticsMaxDepth, 0.1));
float stageCaustUp = smoothstep(uCausticsMinUpNormal, 0.85, normalize(vCausticsWorldNormal).y);
outgoingLight += uCausticsColor * (stageCaustPattern * uCausticsIntensity * stageCaustSubmerged * stageCaustUp);
#include <opaque_fragment>`,
      );
    },
  });

  return {
    update(t: number) {
      timeUniform.value = Number.isFinite(t) ? t : 0;
    },
  };
}

export interface BoxProjectedIBLProbe {
  boxMin: THREE.Vector3;
  boxMax: THREE.Vector3;
  probePos: THREE.Vector3;
}

const BOX_IBL_GLSL = `
uniform vec3 uBoxIblMin;
uniform vec3 uBoxIblMax;
uniform vec3 uBoxIblProbePos;
varying vec3 vBoxIblWorldPos;

vec3 fsBoxProjectReflect(vec3 worldPos, vec3 reflectDir, vec3 boxMin, vec3 boxMax, vec3 probePos) {
  vec3 safeDir = vec3(
    abs(reflectDir.x) > 1e-5 ? reflectDir.x : 1e-5,
    abs(reflectDir.y) > 1e-5 ? reflectDir.y : 1e-5,
    abs(reflectDir.z) > 1e-5 ? reflectDir.z : 1e-5
  );
  vec3 firstPlane = (boxMax - worldPos) / safeDir;
  vec3 secondPlane = (boxMin - worldPos) / safeDir;
  vec3 furthestPlane = max(firstPlane, secondPlane);
  float dist = min(min(furthestPlane.x, furthestPlane.y), furthestPlane.z);
  vec3 intersectPos = worldPos + reflectDir * max(dist, 0.0);
  vec3 toHit = intersectPos - probePos;
  float len = length(toHit);
  return len > 1e-5 ? toHit / len : reflectDir;
}
`;

const R187_PMREM_RADIANCE_ANCHOR =
  "vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) );";

export function applyBoxProjectedIBL<T extends THREE.Material>(
  material: T,
  probe: BoxProjectedIBLProbe,
): T {
  if (hasMaterialHook(material, "box-projected-ibl")) return material;

  const boxMin = new THREE.Vector3(
    Math.min(probe.boxMin.x, probe.boxMax.x),
    Math.min(probe.boxMin.y, probe.boxMax.y),
    Math.min(probe.boxMin.z, probe.boxMax.z),
  );
  const boxMax = new THREE.Vector3(
    Math.max(probe.boxMin.x, probe.boxMax.x),
    Math.max(probe.boxMin.y, probe.boxMax.y),
    Math.max(probe.boxMin.z, probe.boxMax.z),
  );
  const probePos = probe.probePos.clone();

  addMaterialHook(material, {
    id: "box-projected-ibl",
    key: "box-projected-ibl",
    uniforms: {
      uBoxIblMin: { value: boxMin },
      uBoxIblMax: { value: boxMax },
      uBoxIblProbePos: { value: probePos },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vBoxIblWorldPos;")
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stageBoxIblWorld")}
vBoxIblWorldPos = stageBoxIblWorld.xyz;`,
        );

      const patchedEnvChunk = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
        R187_PMREM_RADIANCE_ANCHOR,
        `reflectVec = fsBoxProjectReflect( vBoxIblWorldPos, reflectVec, uBoxIblMin, uBoxIblMax, uBoxIblProbePos );\n\t\t\t${R187_PMREM_RADIANCE_ANCHOR}`,
      );

      let frag = shader.fragmentShader.replace(
        "#include <common>",
        `#include <common>\n${BOX_IBL_GLSL}`,
      );
      if (frag.includes("#include <envmap_physical_pars_fragment>")) {
        frag = frag.replace(
          "#include <envmap_physical_pars_fragment>",
          `${patchedEnvChunk}\n/*fs-after:envmap_physical_pars_fragment*/`,
        );
      } else if (frag.includes(R187_PMREM_RADIANCE_ANCHOR)) {
        frag = frag.replace(
          R187_PMREM_RADIANCE_ANCHOR,
          `reflectVec = fsBoxProjectReflect( vBoxIblWorldPos, reflectVec, uBoxIblMin, uBoxIblMax, uBoxIblProbePos );\n${R187_PMREM_RADIANCE_ANCHOR}`,
        );
      }
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export type ParallaxHeightChannel = "heightMap" | "aoMap.a";

export interface ParallaxOcclusionOptions {
  scale?: number;
  minSteps?: number;
  maxSteps?: number;
  selfShadow?: boolean;
  shadowStrength?: number;
  shadowSteps?: number;
  lightDir?: readonly [number, number, number] | THREE.Vector3;
  invertHeight?: boolean;
  heightChannel?: ParallaxHeightChannel;
}

function buildPomGlsl(useAoMapAlpha: boolean): string {
  const heightDecl = useAoMapAlpha ? "" : "uniform sampler2D uPomHeightMap;\n";
  const heightSample = useAoMapAlpha
    ? `#ifdef USE_AOMAP
  float h = textureGrad(aoMap, uv, dUvDx, dUvDy).a;
#else
  float h = 1.0;
#endif`
    : `float h = textureGrad(uPomHeightMap, uv, dUvDx, dUvDy).r;`;

  return `
${heightDecl}uniform float uPomScale;
uniform float uPomMinSteps;
uniform float uPomMaxSteps;
uniform float uPomInvert;
uniform float uPomSelfShadow;
uniform float uPomShadowStrength;
uniform float uPomShadowSteps;
uniform vec3 uPomLightDir;
varying vec2 vPomUv;

float fsPomSampleHeight(vec2 uv, vec2 dUvDx, vec2 dUvDy) {
${heightSample}
  return uPomInvert > 0.5 ? h : 1.0 - h;
}

mat3 fsPomCotangentFrame(vec3 pos, vec3 n, vec2 uv) {
  vec3 dp1 = dFdx(pos);
  vec3 dp2 = dFdy(pos);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, n);
  vec3 dp1perp = cross(n, dp1);
  vec3 t = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 b = dp2perp * duv1.y + dp1perp * duv2.y;
  float invMax = inversesqrt(max(max(dot(t, t), dot(b, b)), 1e-8));
  return mat3(t * invMax, b * invMax, n);
}

vec4 fsPomRaymarch(vec2 baseUv, vec3 viewPos, vec3 geomNormal) {
  vec2 dUvDx = dFdx(baseUv);
  vec2 dUvDy = dFdy(baseUv);
  float nLen = length(geomNormal);
  vec3 n = nLen > 1e-6 ? geomNormal / nLen : vec3(0.0, 0.0, 1.0);
  vec3 rawV = isOrthographic ? vec3(0.0, 0.0, 1.0) : viewPos;
  float vLen = length(rawV);
  vec3 viewDir = vLen > 1e-6 ? rawV / vLen : vec3(0.0, 0.0, 1.0);
  mat3 tbn = fsPomCotangentFrame(-viewPos, n, baseUv);
  vec3 rawViewTS = transpose(tbn) * viewDir;
  float vtsLen = length(rawViewTS);
  vec3 viewTS = vtsLen > 1e-6 ? rawViewTS / vtsLen : vec3(0.0, 0.0, 1.0);
  float steps = clamp(mix(uPomMaxSteps, uPomMinSteps, clamp(abs(viewTS.z), 0.0, 1.0)), 1.0, 64.0);
  float layerDepth = 1.0 / steps;
  vec2 p = viewTS.xy / max(abs(viewTS.z), 0.15) * uPomScale;
  vec2 deltaUv = p / steps;
  vec2 curUv = baseUv;
  float curLayer = 0.0;
  float curMap = fsPomSampleHeight(curUv, dUvDx, dUvDy);
  for (int i = 0; i < 64; i++) {
    if (curLayer >= curMap || float(i) >= steps) break;
    curUv -= deltaUv;
    curMap = fsPomSampleHeight(curUv, dUvDx, dUvDy);
    curLayer += layerDepth;
  }
  vec2 prevUv = curUv + deltaUv;
  float afterDepth = curMap - curLayer;
  float beforeDepth = fsPomSampleHeight(prevUv, dUvDx, dUvDy) - (curLayer - layerDepth);
  float weight = clamp(afterDepth / (afterDepth - beforeDepth - 1e-6), 0.0, 1.0);
  vec2 finalUv = mix(curUv, prevUv, weight);
  float finalDepth = mix(curMap, curLayer - layerDepth, weight);

  float shadow = 1.0;
  if (uPomSelfShadow > 0.5 && uPomShadowStrength > 0.0001) {
    vec3 rawLightView = (viewMatrix * vec4(uPomLightDir, 0.0)).xyz;
    float lvLen = length(rawLightView);
    vec3 lightView = lvLen > 1e-6 ? rawLightView / lvLen : vec3(0.0, 1.0, 0.0);
    vec3 rawLightTS = transpose(tbn) * lightView;
    float ltsLen = length(rawLightTS);
    vec3 lightTS = ltsLen > 1e-6 ? rawLightTS / ltsLen : vec3(0.0, 0.0, 1.0);
    if (lightTS.z > 0.05) {
      float sSteps = clamp(uPomShadowSteps, 1.0, 32.0);
      float sLayerStep = finalDepth / sSteps;
      vec2 sDelta = (lightTS.xy / max(lightTS.z, 0.2) * uPomScale) / sSteps;
      float occ = 0.0;
      float sLayer = finalDepth - sLayerStep;
      vec2 sUv = finalUv + sDelta;
      for (int j = 0; j < 32; j++) {
        if (sLayer <= 0.0 || float(j) >= sSteps) break;
        float sampleD = fsPomSampleHeight(sUv, dUvDx, dUvDy);
        if (sampleD < sLayer) {
          occ = max(occ, (sLayer - sampleD) * (1.0 - float(j) / sSteps));
        }
        sUv += sDelta;
        sLayer -= sLayerStep;
      }
      shadow = 1.0 - clamp(occ * 3.0 * uPomShadowStrength, 0.0, 0.92);
    }
  }
  return vec4(finalUv - baseUv, finalDepth, shadow);
}
`;
}

const POM_TARGET_CHUNKS = [
  "map_fragment",
  "roughnessmap_fragment",
  "metalnessmap_fragment",
  "normal_fragment_maps",
  "aomap_fragment",
  "emissivemap_fragment",
] as const;

export function applyParallaxOcclusion<T extends THREE.Material>(
  material: T,
  heightMap: THREE.Texture | null | undefined,
  opts?: ParallaxOcclusionOptions,
): T;
export function applyParallaxOcclusion<T extends THREE.Material>(
  material: T,
  opts: ParallaxOcclusionOptions & { heightChannel: "aoMap.a" },
): T;
export function applyParallaxOcclusion<T extends THREE.Material>(
  material: T,
  heightMapOrOpts?: THREE.Texture | null | (ParallaxOcclusionOptions & { heightChannel: "aoMap.a" }),
  opts: ParallaxOcclusionOptions = {},
): T {
  if (hasMaterialHook(material, "parallax-occlusion")) return material;

  const isTexArg =
    heightMapOrOpts !== null &&
    heightMapOrOpts !== undefined &&
    (heightMapOrOpts instanceof THREE.Texture || "isTexture" in heightMapOrOpts);
  const resolvedOpts: ParallaxOcclusionOptions =
    heightMapOrOpts && !isTexArg ? (heightMapOrOpts as ParallaxOcclusionOptions) : opts;
  const resolvedHeightMap = isTexArg ? (heightMapOrOpts as THREE.Texture) : null;
  const heightChannel: ParallaxHeightChannel = resolvedOpts.heightChannel ?? "heightMap";
  const useAoMapAlpha = heightChannel === "aoMap.a";

  const aoMat = material as unknown as { aoMap?: THREE.Texture | null };
  let uvSourceTex: THREE.Texture;
  if (useAoMapAlpha) {
    if (!aoMat.aoMap || aoMat.aoMap.channel !== 0) {
      throw new Error(
        "applyParallaxOcclusion: heightChannel 'aoMap.a' requires material.aoMap != null and material.aoMap.channel === 0",
      );
    }
    aoMat.aoMap.updateMatrix();
    uvSourceTex = aoMat.aoMap;
  } else {
    if (!resolvedHeightMap) {
      throw new Error(
        "applyParallaxOcclusion: heightMap texture is required when heightChannel is 'heightMap'",
      );
    }
    resolvedHeightMap.updateMatrix();
    uvSourceTex = resolvedHeightMap;
  }

  const scale = Math.max(resolvedOpts.scale ?? 0.04, 0);
  const minSteps = THREE.MathUtils.clamp(Math.round(resolvedOpts.minSteps ?? 8), 1, 64);
  const maxSteps = THREE.MathUtils.clamp(Math.round(resolvedOpts.maxSteps ?? 32), minSteps, 64);
  const selfShadow = resolvedOpts.selfShadow ?? false;
  const shadowStrength = THREE.MathUtils.clamp(resolvedOpts.shadowStrength ?? 0.65, 0, 1);
  const shadowSteps = THREE.MathUtils.clamp(Math.round(resolvedOpts.shadowSteps ?? 12), 1, 32);
  const invertHeight = resolvedOpts.invertHeight ?? false;
  const rawLight =
    resolvedOpts.lightDir instanceof THREE.Vector3
      ? resolvedOpts.lightDir.clone()
      : new THREE.Vector3(...(resolvedOpts.lightDir ?? [0.4, 0.7, 0.55]));
  if (rawLight.lengthSq() > 1e-8) rawLight.normalize();
  else rawLight.set(0, 1, 0);

  const keyParts = [
    "parallax-occlusion",
    useAoMapAlpha ? "aomap-alpha" : "",
    selfShadow ? "shadow" : "",
  ].filter(Boolean);

  const uniforms: Record<string, THREE.IUniform> = {
    ...(useAoMapAlpha ? {} : { uPomHeightMap: { value: resolvedHeightMap } }),
    uPomScale: { value: scale },
    uPomMinSteps: { value: minSteps },
    uPomMaxSteps: { value: maxSteps },
    uPomInvert: { value: invertHeight ? 1 : 0 },
    uPomSelfShadow: { value: selfShadow ? 1 : 0 },
    uPomShadowStrength: { value: shadowStrength },
    uPomShadowSteps: { value: shadowSteps },
    uPomLightDir: { value: rawLight },
    uPomUvTransform: { value: uvSourceTex.matrix },
  };

  addMaterialHook(material, {
    id: "parallax-occlusion",
    key: keyParts.join("-"),
    priority: 20,
    uniforms,
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform mat3 uPomUvTransform;\nvarying vec2 vPomUv;",
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
vPomUv = (uPomUvTransform * vec3(uv, 1.0)).xy;`,
        );

      const pomGlsl = buildPomGlsl(useAoMapAlpha);
      let frag = useAoMapAlpha
        ? injectAfterChunk(shader.fragmentShader, "aomap_pars_fragment", pomGlsl)
        : shader.fragmentShader.replace("#include <common>", `#include <common>\n${pomGlsl}`);

      const initBlock = `#ifndef FLAT_SHADED
vec3 stagePomNormal = vNormal;
#else
vec3 stagePomNormal = cross(dFdx(-vViewPosition), dFdy(-vViewPosition));
#endif
vec4 stagePomRes = fsPomRaymarch(vPomUv, vViewPosition, stagePomNormal);`;
      if (frag.includes("#include <map_fragment>")) {
        frag = frag.replace("#include <map_fragment>", `${initBlock}\n#include <map_fragment>`);
      } else if (frag.includes("void main() {")) {
        frag = frag.replace("void main() {", `void main() {\n${initBlock}`);
      }

      let anyExpanded = false;
      for (const chunk of POM_TARGET_CHUNKS) {
        const tag = `#include <${chunk}>`;
        if (!frag.includes(tag)) continue;
        anyExpanded = true;
        const expanded = THREE.ShaderChunk[chunk].replace(
          /\b(v(?:Map|NormalMap|RoughnessMap|MetalnessMap|AoMap|EmissiveMap)Uv)\b/g,
          "($1 + stagePomRes.xy)",
        );
        frag = frag.replace(tag, `${expanded}\n/*fs-after:${chunk}*/`);
      }
      if (!anyExpanded) {
        const mainIdx = frag.indexOf("void main()");
        if (mainIdx !== -1) {
          const head = frag.slice(0, mainIdx);
          const body = frag
            .slice(mainIdx)
            .replace(
              /\b(v(?:Map|NormalMap|RoughnessMap|MetalnessMap|AoMap|EmissiveMap)Uv)\b/g,
              "($1 + stagePomRes.xy)",
            );
          frag = head + body;
        }
      }

      if (selfShadow) {
        frag = injectAfterChunk(
          frag,
          "lights_fragment_end",
          `reflectedLight.directDiffuse *= stagePomRes.w;
reflectedLight.directSpecular *= stagePomRes.w;`,
        );
      }
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export interface TriplanarSplatOptions {
  albedoArray: THREE.DataArrayTexture;
  normalArray?: THREE.DataArrayTexture;
  roughnessArray?: THREE.DataArrayTexture;
  splatMap?: THREE.Texture;
  splatWeights?: readonly [number, number, number, number];
  worldScale?: number;
  triplanarSharpness?: number;
  heightContrast?: number;
  slopeThreshold?: number;
  slopeBlend?: number;
  normalStrength?: number;
}

function buildTriplanarSplatGlsl(
  hasNormalArray: boolean,
  hasRoughnessArray: boolean,
  hasSplatMap: boolean,
): string {
  return `
uniform highp sampler2DArray uTriAlbedoArray;
${hasNormalArray ? "uniform highp sampler2DArray uTriNormalArray;" : ""}
${hasRoughnessArray ? "uniform highp sampler2DArray uTriRoughnessArray;" : ""}
${hasSplatMap ? "uniform sampler2D uTriSplatMap;" : ""}
uniform vec4 uTriWeights;
uniform float uTriWorldScale;
uniform float uTriSharpness;
uniform float uTriHeightContrast;
uniform float uTriSlopeThreshold;
uniform float uTriSlopeBlend;
uniform float uTriNormalStrength;
varying vec3 vTriWorldPos;
varying vec3 vTriWorldNormal;
varying vec2 vTriSplatUv;

vec3 fsTriWeights(vec3 wn) {
  vec3 w = pow(max(abs(wn), vec3(1e-4)), vec3(uTriSharpness));
  return w / max(w.x + w.y + w.z, 1e-5);
}

vec4 fsTriSampleArray(highp sampler2DArray arr, float layer, vec3 wp, vec3 wn, vec3 tw) {
  vec3 p = wp * uTriWorldScale;
  vec2 uvX = vec2(wn.x < 0.0 ? -p.z : p.z, p.y);
  vec2 uvY = vec2(p.x, wn.y < 0.0 ? -p.z : p.z);
  vec2 uvZ = vec2(wn.z < 0.0 ? -p.x : p.x, p.y);
  vec4 sx = texture(arr, vec3(uvX, layer));
  vec4 sy = texture(arr, vec3(uvY, layer));
  vec4 sz = texture(arr, vec3(uvZ, layer));
  return sx * tw.x + sy * tw.y + sz * tw.z;
}

vec3 fsTriRnmBlend(vec3 n1, vec3 n2) {
  vec3 t = n1 + vec3(0.0, 0.0, 1.0);
  vec3 u = n2 * vec3(-1.0, -1.0, 1.0);
  return normalize(t * dot(t, u) - u * t.z);
}

${
  hasNormalArray
    ? `vec3 fsTriSampleNormalWorld(float layer, vec3 wp, vec3 wn, vec3 tw) {
  vec3 p = wp * uTriWorldScale;
  vec2 uvX = vec2(wn.x < 0.0 ? -p.z : p.z, p.y);
  vec2 uvY = vec2(p.x, wn.y < 0.0 ? -p.z : p.z);
  vec2 uvZ = vec2(wn.z < 0.0 ? -p.x : p.x, p.y);
  vec3 tx = texture(uTriNormalArray, vec3(uvX, layer)).xyz * 2.0 - 1.0;
  vec3 ty = texture(uTriNormalArray, vec3(uvY, layer)).xyz * 2.0 - 1.0;
  vec3 tz = texture(uTriNormalArray, vec3(uvZ, layer)).xyz * 2.0 - 1.0;
  float sx = wn.x < 0.0 ? -1.0 : 1.0;
  float sy = wn.y < 0.0 ? -1.0 : 1.0;
  float sz = wn.z < 0.0 ? -1.0 : 1.0;
  tx.xy *= uTriNormalStrength;
  ty.xy *= uTriNormalStrength;
  tz.xy *= uTriNormalStrength;
  tx.x *= sx;
  ty.y *= sy;
  tz.x *= sz;
  vec3 nX = fsTriRnmBlend(vec3(wn.zy, abs(wn.x)), tx);
  vec3 nY = fsTriRnmBlend(vec3(wn.xz, abs(wn.y)), ty);
  vec3 nZ = fsTriRnmBlend(vec3(wn.xy, abs(wn.z)), tz);
  vec3 worldX = vec3(nX.z * sx, nX.y, nX.x);
  vec3 worldY = vec3(nY.x, nY.z * sy, nY.y);
  vec3 worldZ = vec3(nZ.x, nZ.y, nZ.z * sz);
  return normalize(worldX * tw.x + worldY * tw.y + worldZ * tw.z);
}`
    : ""
}

vec4 fsTriHeightBlend(vec4 weights, vec4 heights) {
  vec4 hw = weights + heights;
  float maxH = max(max(hw.x, hw.y), max(hw.z, hw.w)) - max(uTriHeightContrast, 0.01);
  vec4 b = max(hw - vec4(maxH), vec4(0.0));
  b *= step(vec4(1e-4), weights);
  float s = b.x + b.y + b.z + b.w;
  return s > 1e-5 ? b / s : weights / max(weights.x + weights.y + weights.z + weights.w, 1e-5);
}

vec4 fsTriResolveWeights(vec3 wn) {
  vec4 w = ${hasSplatMap ? "texture2D(uTriSplatMap, vTriSplatUv) * uTriWeights" : "uTriWeights"};
  if (uTriSlopeBlend > 0.0001) {
    float cliff = 1.0 - smoothstep(uTriSlopeThreshold - 0.15, uTriSlopeThreshold + 0.15, abs(wn.y));
    w.y = max(w.y, cliff * uTriSlopeBlend);
    w.x *= (1.0 - cliff * uTriSlopeBlend * 0.85);
  }
  float sum = w.x + w.y + w.z + w.w;
  return sum > 1e-5 ? w / sum : vec4(1.0, 0.0, 0.0, 0.0);
}
`;
}

export function applyTriplanarSplat<T extends THREE.Material>(
  material: T,
  opts: TriplanarSplatOptions,
): T {
  if (hasMaterialHook(material, "triplanar-splat")) return material;

  const hasNormalArray = opts.normalArray !== undefined;
  const hasRoughnessArray = opts.roughnessArray !== undefined;
  const hasSplatMap = opts.splatMap !== undefined;
  const w = opts.splatWeights ?? [1, 0, 0, 0];
  const worldScale = Math.max(opts.worldScale ?? 0.5, 1e-4);
  const sharpness = THREE.MathUtils.clamp(opts.triplanarSharpness ?? 4.0, 1.0, 16.0);
  const heightContrast = THREE.MathUtils.clamp(opts.heightContrast ?? 0.18, 0.01, 1.0);
  const slopeThreshold = THREE.MathUtils.clamp(opts.slopeThreshold ?? 0.68, 0.05, 0.99);
  const slopeBlend = THREE.MathUtils.clamp(opts.slopeBlend ?? 0.0, 0.0, 1.0);
  const normalStrength = Math.max(opts.normalStrength ?? 1.0, 0);

  const uniforms: Record<string, THREE.IUniform> = {
    uTriAlbedoArray: { value: opts.albedoArray },
    uTriWeights: { value: new THREE.Vector4(w[0], w[1], w[2], w[3]) },
    uTriWorldScale: { value: worldScale },
    uTriSharpness: { value: sharpness },
    uTriHeightContrast: { value: heightContrast },
    uTriSlopeThreshold: { value: slopeThreshold },
    uTriSlopeBlend: { value: slopeBlend },
    uTriNormalStrength: { value: normalStrength },
  };
  if (hasNormalArray) uniforms.uTriNormalArray = { value: opts.normalArray };
  if (hasRoughnessArray) uniforms.uTriRoughnessArray = { value: opts.roughnessArray };
  if (hasSplatMap) uniforms.uTriSplatMap = { value: opts.splatMap };

  const flags = [hasNormalArray ? "n" : "", hasRoughnessArray ? "r" : "", hasSplatMap ? "s" : ""]
    .filter(Boolean)
    .join("");
  const key = flags ? `triplanar-splat-${flags}` : "triplanar-splat";

  addMaterialHook(material, {
    id: "triplanar-splat",
    key,
    uniforms,
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vTriWorldPos;\nvarying vec3 vTriWorldNormal;\nvarying vec2 vTriSplatUv;",
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stageTriWorld")}
vTriWorldPos = stageTriWorld.xyz;
vTriWorldNormal = normalize(transformNormalByInverseViewMatrix(transformedNormal, viewMatrix));
vTriSplatUv = uv;`,
        );

      let frag = shader.fragmentShader.replace(
        "#include <common>",
        `#include <common>\n${buildTriplanarSplatGlsl(hasNormalArray, hasRoughnessArray, hasSplatMap)}`,
      );

      frag = injectAfterChunk(
        frag,
        "map_fragment",
        `vec3 stageTriWn = normalize(vTriWorldNormal);
vec3 stageTriW = fsTriWeights(stageTriWn);
vec4 stageTriRawW = fsTriResolveWeights(stageTriWn);
vec4 stageTriA0 = fsTriSampleArray(uTriAlbedoArray, 0.0, vTriWorldPos, stageTriWn, stageTriW);
vec4 stageTriA1 = fsTriSampleArray(uTriAlbedoArray, 1.0, vTriWorldPos, stageTriWn, stageTriW);
vec4 stageTriA2 = fsTriSampleArray(uTriAlbedoArray, 2.0, vTriWorldPos, stageTriWn, stageTriW);
vec4 stageTriA3 = fsTriSampleArray(uTriAlbedoArray, 3.0, vTriWorldPos, stageTriWn, stageTriW);
vec4 stageTriBlend = fsTriHeightBlend(stageTriRawW, vec4(stageTriA0.a, stageTriA1.a, stageTriA2.a, stageTriA3.a));
diffuseColor.rgb *= stageTriA0.rgb * stageTriBlend.x + stageTriA1.rgb * stageTriBlend.y + stageTriA2.rgb * stageTriBlend.z + stageTriA3.rgb * stageTriBlend.w;`,
      );

      if (hasRoughnessArray) {
        frag = injectAfterChunk(
          frag,
          "roughnessmap_fragment",
          `float stageTriR0 = fsTriSampleArray(uTriRoughnessArray, 0.0, vTriWorldPos, stageTriWn, stageTriW).r;
float stageTriR1 = fsTriSampleArray(uTriRoughnessArray, 1.0, vTriWorldPos, stageTriWn, stageTriW).r;
float stageTriR2 = fsTriSampleArray(uTriRoughnessArray, 2.0, vTriWorldPos, stageTriWn, stageTriW).r;
float stageTriR3 = fsTriSampleArray(uTriRoughnessArray, 3.0, vTriWorldPos, stageTriWn, stageTriW).r;
roughnessFactor *= clamp(stageTriR0 * stageTriBlend.x + stageTriR1 * stageTriBlend.y + stageTriR2 * stageTriBlend.z + stageTriR3 * stageTriBlend.w, 0.04, 1.0);`,
        );
      }

      if (hasNormalArray) {
        frag = injectAfterChunk(
          frag,
          "normal_fragment_maps",
          `vec3 stageTriN0 = fsTriSampleNormalWorld(0.0, vTriWorldPos, stageTriWn, stageTriW);
vec3 stageTriN1 = fsTriSampleNormalWorld(1.0, vTriWorldPos, stageTriWn, stageTriW);
vec3 stageTriN2 = fsTriSampleNormalWorld(2.0, vTriWorldPos, stageTriWn, stageTriW);
vec3 stageTriN3 = fsTriSampleNormalWorld(3.0, vTriWorldPos, stageTriWn, stageTriW);
vec3 stageTriWorldN = normalize(stageTriN0 * stageTriBlend.x + stageTriN1 * stageTriBlend.y + stageTriN2 * stageTriBlend.z + stageTriN3 * stageTriBlend.w);
normal = normalize((viewMatrix * vec4(stageTriWorldN, 0.0)).xyz);`,
        );
      }

      shader.fragmentShader = frag;
    },
  });
  return material;
}

export interface PatchIridescenceOptions {
  outsideIOR?: number;
  spectralOrders?: number;
  intensityBoost?: number;
}

const PATCHED_IRIDESCENCE_GLSL = `
#ifdef USE_IRIDESCENCE
uniform float uIridOutsideIor;
uniform int uIridSpectralOrders;
uniform float uIridIntensityBoost;

const mat3 XYZ_TO_REC709 = mat3(
   3.2404542, -0.9692660,  0.0556434,
  -1.5371385,  1.8760108, -0.2040259,
  -0.4985314,  0.0415560,  1.0572252
);

vec3 Fresnel0ToIor( vec3 fresnel0 ) {
  vec3 sqrtF0 = sqrt( clamp( fresnel0, 0.0, 0.9999 ) );
  return ( vec3( 1.0 ) + sqrtF0 ) / max( vec3( 1.0 ) - sqrtF0, vec3( 1e-4 ) );
}

vec3 IorToFresnel0( vec3 transmittedIor, float incidentIor ) {
  return pow2( ( transmittedIor - vec3( incidentIor ) ) / ( transmittedIor + vec3( incidentIor ) ) );
}

float IorToFresnel0( float transmittedIor, float incidentIor ) {
  return pow2( ( transmittedIor - incidentIor ) / ( transmittedIor + incidentIor ) );
}

vec2 fsSnellDielectricReflectance( float cosI, float etaI, float etaT ) {
  float ci = clamp( abs( cosI ), 0.0, 1.0 );
  float sinT2 = pow2( etaI / max( etaT, 1e-4 ) ) * max( 0.0, 1.0 - ci * ci );
  if ( sinT2 >= 1.0 ) return vec2( 1.0, 0.0 );
  float ct = sqrt( max( 0.0, 1.0 - sinT2 ) );
  float rs = ( etaI * ci - etaT * ct ) / max( etaI * ci + etaT * ct, 1e-5 );
  float rp = ( etaT * ci - etaI * ct ) / max( etaT * ci + etaI * ct, 1e-5 );
  float r = clamp( 0.5 * ( rs * rs + rp * rp ), 0.0, 1.0 );
  float phase = etaT > etaI ? PI : 0.0;
  return vec2( r, phase );
}

vec3 evalSensitivity( float OPD, vec3 shift ) {
  float phase = 2.0 * PI * OPD * 1.0e-9;
  vec3 val = vec3( 5.4856e-13, 4.4201e-13, 5.2481e-13 );
  vec3 pos = vec3( 1.6810e+06, 1.7953e+06, 2.2084e+06 );
  vec3 var = vec3( 4.3278e+09, 9.3046e+09, 6.6121e+09 );
  vec3 xyz = val * sqrt( 2.0 * PI * var ) * cos( pos * phase + shift ) * exp( - pow2( phase ) * var );
  xyz.x += 9.7470e-14 * sqrt( 2.0 * PI * 4.5282e+09 ) * cos( 2.2399e+06 * phase + shift[ 0 ] ) * exp( - 4.5282e+09 * pow2( phase ) );
  xyz /= 1.0685e-7;
  return XYZ_TO_REC709 * xyz;
}

vec3 evalIridescence( float outsideIOR, float eta2, float cosTheta1, float thinFilmThickness, vec3 baseF0 ) {
  float eta1 = max( uIridOutsideIor > 0.0 ? uIridOutsideIor : outsideIOR, 1.0 );
  float iridescenceIOR = mix( eta1, eta2, smoothstep( 0.0, 0.03, thinFilmThickness ) );
  float sinTheta2Sq = pow2( eta1 / max( iridescenceIOR, 1e-4 ) ) * max( 0.0, 1.0 - pow2( cosTheta1 ) );
  float cosTheta2Sq = 1.0 - sinTheta2Sq;
  if ( cosTheta2Sq < 0.0 ) {
    return vec3( 1.0 );
  }
  float cosTheta2 = sqrt( max( cosTheta2Sq, 0.0 ) );

  vec2 rp12 = fsSnellDielectricReflectance( cosTheta1, eta1, iridescenceIOR );
  float R12 = rp12.x;
  float T121 = 1.0 - R12;
  float phi21 = PI - rp12.y;

  vec3 baseIOR = Fresnel0ToIor( clamp( baseF0, 0.0, 0.9999 ) );
  vec2 rp23R = fsSnellDielectricReflectance( cosTheta2, iridescenceIOR, baseIOR.r );
  vec2 rp23G = fsSnellDielectricReflectance( cosTheta2, iridescenceIOR, baseIOR.g );
  vec2 rp23B = fsSnellDielectricReflectance( cosTheta2, iridescenceIOR, baseIOR.b );
  vec3 R23 = vec3( rp23R.x, rp23G.x, rp23B.x );
  vec3 phi23 = vec3( rp23R.y, rp23G.y, rp23B.y );

  float OPD = 2.0 * iridescenceIOR * thinFilmThickness * cosTheta2;
  vec3 phi = vec3( phi21 ) + phi23;

  vec3 R123 = clamp( R12 * R23, 1e-5, 0.9999 );
  vec3 r123 = sqrt( R123 );
  vec3 Rs = pow2( T121 ) * R23 / max( vec3( 1.0 ) - R123, vec3( 1e-4 ) );
  vec3 I = vec3( R12 ) + Rs;
  vec3 Cm = Rs - vec3( T121 );
  for ( int m = 1; m <= 4; ++m ) {
    if ( m > uIridSpectralOrders ) break;
    Cm *= r123;
    vec3 Sm = 2.0 * evalSensitivity( float( m ) * OPD, float( m ) * phi );
    I += Cm * Sm * uIridIntensityBoost;
  }
  return max( I, vec3( 0.0 ) );
}
#endif
`;

export function patchIridescence<T extends THREE.Material>(
  material: T,
  opts: PatchIridescenceOptions = {},
): T {
  if (hasMaterialHook(material, "patch-iridescence")) return material;

  const outsideIOR = Math.max(opts.outsideIOR ?? 1.0, 1.0);
  const spectralOrders = THREE.MathUtils.clamp(Math.round(opts.spectralOrders ?? 3), 1, 4);
  const intensityBoost = Math.max(opts.intensityBoost ?? 1.0, 0);

  addMaterialHook(material, {
    id: "patch-iridescence",
    key: "snell-iridescence",
    uniforms: {
      uIridOutsideIor: { value: outsideIOR },
      uIridSpectralOrders: { value: spectralOrders },
      uIridIntensityBoost: { value: intensityBoost },
    },
    onBeforeCompile(shader) {
      if (shader.fragmentShader.includes("#include <iridescence_fragment>")) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <iridescence_fragment>",
          `${PATCHED_IRIDESCENCE_GLSL}\n/*fs-after:iridescence_fragment*/`,
        );
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <common>",
          `#include <common>\n${PATCHED_IRIDESCENCE_GLSL}`,
        );
      }
    },
  });
  return material;
}

export interface RealismDefaultsOptions {
  relief?: false | ProceduralReliefOptions;
  reliefOnTextured?: boolean;
  includeSkinned?: boolean;
  includeTransparent?: boolean;
  weathering?: false | SurfaceWeatheringOptions;
  heightFog?: false | HeightFogOptions;
  stochasticTiling?: false | StochasticTilingOptions;
  specularAA?: boolean | SpecularAAOptions;
  filter?: (material: THREE.Material) => boolean;
}

export interface RealismDefaultsResult {
  touched: number;
  materials: THREE.Material[];
}

const DEFAULT_REALISM_RELIEF: Readonly<ProceduralReliefOptions> = Object.freeze({
  mode: "grain",
  scale: 22.0,
  strength: 0.08,
  roughnessJitter: 0.035,
});

export function applyRealismDefaults(
  root: THREE.Object3D | THREE.Material,
  opts: RealismDefaultsOptions = {},
): RealismDefaultsResult {
  const candidates = new Set<THREE.Material>();
  if (root instanceof THREE.Material) {
    candidates.add(root);
  } else {
    root.traverse((obj) => {
      if (!opts.includeSkinned && obj instanceof THREE.SkinnedMesh) return;
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m) candidates.add(m);
      }
    });
  }

  const materials: THREE.Material[] = [];
  for (const mat of candidates) {
    if (REALISM_DEFAULTS_HOOKED.has(mat)) continue;
    if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
    if (
      !opts.includeTransparent &&
      (mat.transparent || (mat instanceof THREE.MeshPhysicalMaterial && mat.transmission > 0))
    ) {
      continue;
    }
    if (opts.filter && !opts.filter(mat)) continue;

    let modified = false;
    const isUntextured = !mat.map && !mat.normalMap && !mat.roughnessMap && !mat.bumpMap;

    if (
      opts.relief !== false &&
      (isUntextured || opts.reliefOnTextured) &&
      !hasMaterialHook(mat, "procedural-relief")
    ) {
      applyProceduralRelief(mat, opts.relief ?? DEFAULT_REALISM_RELIEF);
      modified = true;
    }

    if (
      opts.stochasticTiling &&
      (mat.map || mat.normalMap || mat.roughnessMap) &&
      !hasMaterialHook(mat, "stochastic-tiling") &&
      !mat.customProgramCacheKey().includes(":hex-tiling")
    ) {
      applyStochasticTiling(mat, opts.stochasticTiling);
      modified = true;
    }

    if (opts.weathering && !hasMaterialHook(mat, "surface-weathering")) {
      applySurfaceWeathering(mat, opts.weathering);
      modified = true;
    }

    if (opts.heightFog && !hasMaterialHook(mat, "height-fog")) {
      applyHeightFog(mat, opts.heightFog);
      modified = true;
    }

    if (opts.specularAA && !hasMaterialHook(mat, "specular-aa")) {
      applySpecularAA(mat, opts.specularAA === true ? {} : opts.specularAA);
      modified = true;
    }

    if (modified) {
      REALISM_DEFAULTS_HOOKED.add(mat);
      materials.push(mat);
    }
  }

  return { touched: materials.length, materials };
}

export interface CreateShaderMaterialOptions {
  chunks?: readonly AnyGlslChunkId[];
  vertexChunks?: readonly AnyGlslChunkId[];
  vertexShader?: string;
  fragmentShader: string;
  uniforms?: Record<string, THREE.IUniform>;
  transparent?: boolean;
  depthWrite?: boolean;
  depthTest?: boolean;
  side?: THREE.Side;
  blending?: THREE.Blending;
  wireframe?: boolean;
  allowTonemap?: boolean;
  toneMapped?: boolean;
  name?: string;
}

export interface StageShaderMaterial {
  material: THREE.ShaderMaterial;
  uniforms: Record<string, THREE.IUniform> & { uTime: THREE.IUniform<number> };
  update(t: number): void;
  dispose(): void;
}

const DEFAULT_STAGE_VERTEX_SHADER = `out vec2 vUv;
out vec3 vWorldPos;
out vec3 vWorldNormal;
void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(transpose(inverse(mat3(modelMatrix))) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}`;

const FORBIDDEN_TONEMAP_RE =
  /#include\s*<\s*(?:tonemapping_fragment|colorspace_fragment)\s*>|\b(?:tonemap(?:AgX|AgXPunchy|ACES|Neutral|Reinhard)|linearToSrgb|ditherTPDF)\s*\(/;

function prependShaderHeader(source: string, header: string): string {
  if (!header) return source;
  const precisionMatch = /^(\s*(?:precision\s+\w+\s+\w+;\s*\r?\n)+)/i.exec(source);
  if (precisionMatch) {
    return `${precisionMatch[1]}${header}\n${source.slice(precisionMatch[1].length)}`;
  }
  return `${header}\n${source}`;
}

export function createShaderMaterial(opts: CreateShaderMaterialOptions): StageShaderMaterial {
  if (!opts.allowTonemap && FORBIDDEN_TONEMAP_RE.test(opts.fragmentShader)) {
    throw new Error(
      "createShaderMaterial: fragmentShader contains tonemapping or colorspace output (film-stage/post already runs AgX + sRGB once). Output linear HDR, or pass { allowTonemap: true } explicitly.",
    );
  }

  const fragChunks = opts.chunks?.length ? resolveChunks(opts.chunks) : [];
  const vertChunks = opts.vertexChunks?.length ? resolveChunks(opts.vertexChunks) : [];

  const fragHeaderParts: string[] = [];
  if (!/\buniform\s+float\s+uTime\b/.test(opts.fragmentShader)) {
    fragHeaderParts.push("uniform float uTime;");
  }
  for (const id of fragChunks) {
    if (!opts.fragmentShader.includes(CHUNK_GUARDS[id])) {
      fragHeaderParts.push(GLSL_CHUNKS[id]);
    }
  }

  const rawVert = opts.vertexShader ?? DEFAULT_STAGE_VERTEX_SHADER;
  const vertHeaderParts: string[] = [];
  if (!/\buniform\s+float\s+uTime\b/.test(rawVert)) {
    vertHeaderParts.push("uniform float uTime;");
  }
  for (const id of vertChunks) {
    if (!rawVert.includes(CHUNK_GUARDS[id])) {
      vertHeaderParts.push(GLSL_CHUNKS[id]);
    }
  }

  const uniforms: Record<string, THREE.IUniform> & { uTime: THREE.IUniform<number> } = {
    ...opts.uniforms,
    uTime: (opts.uniforms?.uTime as THREE.IUniform<number> | undefined) ?? { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: prependShaderHeader(rawVert, vertHeaderParts.join("\n")),
    fragmentShader: prependShaderHeader(opts.fragmentShader, fragHeaderParts.join("\n")),
    uniforms,
    transparent: opts.transparent ?? false,
    depthWrite: opts.depthWrite ?? !(opts.transparent ?? false),
    depthTest: opts.depthTest ?? true,
    side: opts.side ?? THREE.FrontSide,
    blending: opts.blending ?? THREE.NormalBlending,
    wireframe: opts.wireframe ?? false,
    toneMapped: opts.toneMapped ?? false,
    ...(opts.name ? { name: opts.name } : {}),
  });

  let disposed = false;
  return {
    material,
    uniforms,
    update(t: number) {
      uniforms.uTime.value = Number.isFinite(t) ? t : 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      material.dispose();
    },
  };
}

export type SpecularAAMode = "quartic" | "linear";

export interface SpecularAAOptions {
  strength?: number;
  minRoughness?: number;
  maxRoughness?: number;
  mode?: SpecularAAMode;
  varianceScale?: number;
  maxVariance?: number;
  stabilizeNormals?: boolean;
}

export function applySpecularAA<T extends THREE.Material>(
  material: T,
  opts: SpecularAAOptions = {},
): T {
  if (hasMaterialHook(material, "specular-aa")) return material;
  const mode: SpecularAAMode = opts.mode === "linear" ? "linear" : "quartic";
  const strength =
    typeof opts.strength === "number" && Number.isFinite(opts.strength)
      ? Math.max(0, opts.strength)
      : 0.5;
  const minRough = THREE.MathUtils.clamp(
    opts.minRoughness ?? (mode === "quartic" ? 0.045 : 0.085),
    0.001,
    1,
  );
  const maxRough = THREE.MathUtils.clamp(opts.maxRoughness ?? 0.98, minRough, 1);
  const varianceScale =
    typeof opts.varianceScale === "number" && Number.isFinite(opts.varianceScale)
      ? Math.max(0, opts.varianceScale)
      : 0.068;
  const maxVariance =
    typeof opts.maxVariance === "number" && Number.isFinite(opts.maxVariance)
      ? Math.max(0, opts.maxVariance)
      : 0.016;
  const stabilize = opts.stabilizeNormals !== false ? 1 : 0;

  addMaterialHook(material, {
    id: "specular-aa",
    key: "specular-aa",
    priority: 30,
    uniforms: {
      uSpecularAaStrength: { value: strength },
      uSpecularAaMin: { value: minRough },
      uSpecularAaMax: { value: maxRough },
      uSpecularAaMode: { value: mode === "linear" ? 0 : 1 },
      uSpecularAaVarianceScale: { value: varianceScale },
      uSpecularAaMaxVariance: { value: maxVariance },
      uSpecularAaStabilize: { value: stabilize },
    },
    onBeforeCompile(shader) {
      let frag = shader.fragmentShader.replace(
        "#include <common>",
        `#include <common>
uniform float uSpecularAaStrength;
uniform float uSpecularAaMin;
uniform float uSpecularAaMax;
uniform float uSpecularAaMode;
uniform float uSpecularAaVarianceScale;
uniform float uSpecularAaMaxVariance;
uniform float uSpecularAaStabilize;`,
      );
      const aaStmt = `if (uSpecularAaStabilize > 0.5) {
  vec3 stViewDir = ( isOrthographic ) ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition );
  vec3 stArea = cross( dFdx( vViewPosition ), dFdy( vViewPosition ) );
  vec3 stGeom = dot( stArea, stArea ) > 1e-30 ? normalize( stArea ) : normal;
  if ( dot( stGeom, stViewDir ) < 0.0 ) stGeom = -stGeom;
  float stGeoFacing = clamp( dot( stGeom, stViewDir ), 0.0, 1.0 );
  float stInvalid = 1.0 - smoothstep( 0.0, 0.32, abs( dot( stGeom, normal ) ) );
  float stCorr = max( 0.0, 0.14 * stGeoFacing - dot( normal, stViewDir ) );
  normal = normalize( mix( normal, stGeom, stInvalid ) + stViewDir * stCorr );
}
if (uSpecularAaMode > 0.5) {
  vec3 aaDx = dFdx( normal );
  vec3 aaDy = dFdy( normal );
  float aaVar = uSpecularAaVarianceScale * ( dot( aaDx, aaDx ) + dot( aaDy, aaDy ) );
  float aaR2 = roughnessFactor * roughnessFactor;
  roughnessFactor = clamp(
    sqrt( sqrt( min( 1.0, aaR2 * aaR2 + min( uSpecularAaMaxVariance, aaVar ) ) ) ),
    uSpecularAaMin,
    uSpecularAaMax
  );
} else {
  roughnessFactor = clamp(
    max( roughnessFactor, length( fwidth(normal) ) * uSpecularAaStrength ),
    uSpecularAaMin,
    uSpecularAaMax
  );
}`;
      if (frag.includes("#include <lights_physical_fragment>")) {
        frag = frag.replace(
          "#include <lights_physical_fragment>",
          `${aaStmt}\n#include <lights_physical_fragment>`,
        );
      } else {
        frag = injectAfterChunk(frag, "normal_fragment_maps", aaStmt);
      }
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export type FoliageCutoutDither = "ign" | "bayer4";

export interface FoliageCutoutOptions {
  radius?: number;
  maxOpen?: number;
  feetMargin?: number;
  depthMargin?: number;
  dither?: FoliageCutoutDither;
  resolution?: readonly [number, number] | THREE.Vector2;
}

export interface FoliageCutoutHandle {
  update(
    heroScreenUv: readonly [number, number] | THREE.Vector2,
    heroViewDepth: number,
    feetY: number,
    resW?: number,
    resH?: number,
  ): void;
  dispose(): void;
}

const FOLIAGE_CUTOUT_GLSL = `
uniform vec2 uCutHeroUv;
uniform float uCutRadius;
uniform float uCutMaxOpen;
uniform vec2 uCutDepthFeet;
uniform vec2 uCutResolution;
uniform float uCutDitherMode;
varying float vCutWorldY;

float fsCutoutIgn(vec2 px) {
  return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
}

float fsCutoutBayer4(vec2 px) {
  ivec2 p = ivec2(floor(px)) & 3;
  int idx = p.x + p.y * 4;
  int m = 0;
  if (idx == 1) m = 8; else if (idx == 2) m = 2; else if (idx == 3) m = 10;
  else if (idx == 4) m = 12; else if (idx == 5) m = 4; else if (idx == 6) m = 14; else if (idx == 7) m = 6;
  else if (idx == 8) m = 3; else if (idx == 9) m = 11; else if (idx == 10) m = 1; else if (idx == 11) m = 9;
  else if (idx == 12) m = 15; else if (idx == 13) m = 7; else if (idx == 14) m = 13; else if (idx == 15) m = 5;
  return (float(m) + 0.5) / 16.0;
}
`;

export function applyFoliageCutout(
  material: THREE.Material,
  opts: FoliageCutoutOptions = {},
): FoliageCutoutHandle {
  const radius = Math.max(opts.radius ?? 0.14, 0.001);
  const maxOpen = THREE.MathUtils.clamp(opts.maxOpen ?? 0.92, 0, 1);
  const feetMargin = Number.isFinite(opts.feetMargin) ? opts.feetMargin! : 0.45;
  const depthMargin = Number.isFinite(opts.depthMargin) ? opts.depthMargin! : 0.25;
  const ditherMode = opts.dither === "bayer4" ? 1 : 0;
  const initRes =
    opts.resolution instanceof THREE.Vector2
      ? opts.resolution.clone()
      : new THREE.Vector2(opts.resolution?.[0] ?? 1920, opts.resolution?.[1] ?? 1080);

  const heroUvUniform = { value: new THREE.Vector2(0.5, 0.5) };
  const radiusUniform = { value: radius };
  const maxOpenUniform = { value: 0 };
  const depthFeetUniform = { value: new THREE.Vector2(0, -1e6) };
  const resolutionUniform = { value: initRes };
  const ditherUniform = { value: ditherMode };

  const hookHandle = addMaterialHook(material, {
    id: "foliage-cutout",
    key: "foliage-cutout",
    priority: -10,
    uniforms: {
      uCutHeroUv: heroUvUniform,
      uCutRadius: radiusUniform,
      uCutMaxOpen: maxOpenUniform,
      uCutDepthFeet: depthFeetUniform,
      uCutResolution: resolutionUniform,
      uCutDitherMode: ditherUniform,
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying float vCutWorldY;")
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
${WORLD_POS_EXPR("stageCutWorld")}
vCutWorldY = stageCutWorld.y;`,
        );

      const cutoutStmt = `#if !defined(DEPTH_PACKING) && !defined(DISTANCE)
if (uCutMaxOpen > 0.001 && uCutRadius > 0.0001 && vViewPosition.z < uCutDepthFeet.x && vCutWorldY >= uCutDepthFeet.y) {
  vec2 safeCutRes = max(uCutResolution, vec2(1.0));
  vec2 cutFragUv = gl_FragCoord.xy / safeCutRes;
  float cutAspect = safeCutRes.x / safeCutRes.y;
  float cutAway = length((cutFragUv - uCutHeroUv) * vec2(cutAspect, 1.0)) / max(uCutRadius, 1e-4);
  if (cutAway < 1.0) {
    float cutOpen = uCutMaxOpen * (1.0 - smoothstep(0.55, 1.0, cutAway));
    float cutThresh = uCutDitherMode > 0.5 ? fsCutoutBayer4(gl_FragCoord.xy) : fsCutoutIgn(gl_FragCoord.xy);
    if (cutThresh < cutOpen) discard;
  }
}
#endif`;

      let frag = shader.fragmentShader.replace(
        "#include <common>",
        `#include <common>\n${FOLIAGE_CUTOUT_GLSL}`,
      );
      if (frag.includes("#include <alphatest_fragment>")) {
        frag = frag.replace("#include <alphatest_fragment>", `${cutoutStmt}\n#include <alphatest_fragment>`);
      } else if (frag.includes("/*fs-after:alphatest_fragment*/")) {
        frag = frag.replace("/*fs-after:alphatest_fragment*/", `/*fs-after:alphatest_fragment*/\n${cutoutStmt}`);
      } else if (frag.includes("#include <normal_fragment_begin>")) {
        frag = frag.replace("#include <normal_fragment_begin>", `${cutoutStmt}\n#include <normal_fragment_begin>`);
      }
      shader.fragmentShader = frag;
    },
  });

  const live = getMaterialHookUniforms(material);
  let disposed = false;
  return {
    update(heroScreenUv, heroViewDepth, feetY, resW, resH) {
      if (disposed) return;
      const hx = heroScreenUv instanceof THREE.Vector2 ? heroScreenUv.x : heroScreenUv[0];
      const hy = heroScreenUv instanceof THREE.Vector2 ? heroScreenUv.y : heroScreenUv[1];
      const uHero = (live.uCutHeroUv ?? heroUvUniform).value as THREE.Vector2;
      const uDepthFeet = (live.uCutDepthFeet ?? depthFeetUniform).value as THREE.Vector2;
      const uRes = (live.uCutResolution ?? resolutionUniform).value as THREE.Vector2;
      const uOpen = live.uCutMaxOpen ?? maxOpenUniform;
      uHero.set(Number.isFinite(hx) ? hx : 0.5, Number.isFinite(hy) ? hy : 0.5);
      const safeDepth = Number.isFinite(heroViewDepth) ? heroViewDepth - depthMargin : 0;
      const safeFeet = Number.isFinite(feetY) ? feetY + feetMargin : 1e6;
      uDepthFeet.set(safeDepth, safeFeet);
      uOpen.value = Number.isFinite(heroViewDepth) && heroViewDepth > 0 ? maxOpen : 0;
      if (typeof resW === "number" && Number.isFinite(resW) && resW > 0 && typeof resH === "number" && Number.isFinite(resH) && resH > 0) {
        uRes.set(resW, resH);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hookHandle.dispose();
    },
  };
}

export interface SurfaceDotGridOptions {
  cellCount?: number | readonly [number, number];
  radius?: number;
  color?: THREE.ColorRepresentation;
  opacity?: number;
  emissive?: number;
  reveal?: number;
  coordinateSpace?: "uv" | "worldXZ" | "worldXY";
}

export function applySurfaceDotGrid<T extends THREE.Material>(
  material: T,
  opts: SurfaceDotGridOptions = {},
): T {
  if (hasMaterialHook(material, "surface-dot-grid")) return material;
  const cellX = Array.isArray(opts.cellCount) ? opts.cellCount[0] : (opts.cellCount ?? 24);
  const cellY = Array.isArray(opts.cellCount) ? opts.cellCount[1] : (opts.cellCount ?? 24);
  const safeCellX = Number.isFinite(cellX) && cellX > 0 ? cellX : 24;
  const safeCellY = Number.isFinite(cellY) && cellY > 0 ? cellY : 24;
  const radius = THREE.MathUtils.clamp(opts.radius ?? 0.085, 0.005, 0.48);
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.85, 0, 1);
  const emissive =
    typeof opts.emissive === "number" && Number.isFinite(opts.emissive)
      ? Math.max(0, opts.emissive)
      : 0.25;
  const reveal = THREE.MathUtils.clamp(opts.reveal ?? 1, 0, 1);
  const spaceIdx = opts.coordinateSpace === "worldXZ" ? 1 : opts.coordinateSpace === "worldXY" ? 2 : 0;

  addMaterialHook(material, {
    id: "surface-dot-grid",
    key: "surface-dot-grid",
    priority: 18,
    uniforms: {
      uDotCellCount: { value: new THREE.Vector2(safeCellX, safeCellY) },
      uDotRadius: { value: radius },
      uDotColor: { value: new THREE.Color(opts.color ?? "#8eeee0") },
      uDotOpacity: { value: opacity },
      uDotEmissive: { value: emissive },
      uDotReveal: { value: reveal },
      uDotSpace: { value: spaceIdx },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec2 vDotGridUv;\nvarying vec3 vDotGridWorld;",
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
vDotGridUv = uv;
${WORLD_POS_EXPR("stageDotWorld")}
vDotGridWorld = stageDotWorld.xyz;`,
        );

      let frag = shader.fragmentShader.replace(
        "#include <common>",
        `#include <common>
uniform vec2 uDotCellCount;
uniform float uDotRadius;
uniform vec3 uDotColor;
uniform float uDotOpacity;
uniform float uDotEmissive;
uniform float uDotReveal;
uniform float uDotSpace;
varying vec2 vDotGridUv;
varying vec3 vDotGridWorld;
float stageDotGridMask() {
  vec2 coord = uDotSpace < 0.5 ? vDotGridUv : (uDotSpace < 1.5 ? vDotGridWorld.xz : vDotGridWorld.xy);
  vec2 grid = coord * uDotCellCount;
  vec2 pixel = max(fwidth(grid), vec2(0.0001));
  float d = length(fract(grid) - 0.5);
  float aa = 0.5 * max(pixel.x, pixel.y);
  float dotMask = 1.0 - smoothstep(uDotRadius - aa, uDotRadius + aa, d);
  float unresolved = smoothstep(0.35, 1.0, max(pixel.x, pixel.y));
  return mix(dotMask, 3.14159265 * uDotRadius * uDotRadius, unresolved) * clamp(uDotReveal, 0.0, 1.0);
}`,
      );
      frag = injectAfterChunk(
        frag,
        "color_fragment",
        `float stageDotCov = stageDotGridMask();
diffuseColor.rgb = mix(diffuseColor.rgb, uDotColor, stageDotCov * uDotOpacity);`,
      );
      frag = injectAfterChunk(
        frag,
        "emissivemap_fragment",
        "totalEmissiveRadiance += uDotColor * (stageDotCov * uDotEmissive);",
      );
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export interface WireframeScanRevealOptions {
  origin?: THREE.Vector3 | readonly [number, number, number];
  maxRadius?: number;
  solidLag?: number;
  rimWidth?: number;
  wireTrail?: number;
  wobbleAmp?: number;
  wobbleFreq?: number;
  color?: THREE.ColorRepresentation;
  wireOpacity?: number;
  trailDarken?: number;
  edgeThresholdAngle?: number;
  useWireframe?: boolean;
  autoDisposeOnComplete?: boolean;
}

export interface WireframeScanRevealHandle {
  readonly cages: readonly THREE.LineSegments[];
  readonly materials: readonly THREE.Material[];
  readonly maxRadius: number;
  readonly origin: THREE.Vector3;
  update: (progress: number) => void;
  dispose: () => void;
}

const WIRE_SCAN_VERT = `out vec3 vScanWorldPos;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vScanWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  gl_Position.z -= 0.00013 * gl_Position.w;
}`;

const WIRE_SCAN_FRAG = `uniform vec3 uScanOrigin;
uniform float uScanRadius;
uniform float uScanEnabled;
uniform float uScanRim;
uniform float uScanTrail;
uniform float uScanWireOpacity;
uniform vec3 uScanColor;
in vec3 vScanWorldPos;
out vec4 fragColor;
void main() {
  if (uScanEnabled < 0.5) discard;
  float d = distance(vScanWorldPos, uScanOrigin);
  float rim = exp(-pow((d - uScanRadius) / max(uScanRim, 1e-4), 2.0));
  float trail = smoothstep(uScanRadius - uScanTrail, uScanRadius, d) * (1.0 - smoothstep(uScanRadius, uScanRadius + uScanRim * 1.5, d));
  float a = clamp((rim * 1.60 + trail * 0.34) * uScanWireOpacity, 0.0, 1.0);
  if (a < 0.01) discard;
  fragColor = vec4(uScanColor * a, a);
}`;

const smooth01 = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function applyWireframeScanReveal(
  root: THREE.Object3D,
  opts: WireframeScanRevealOptions = {},
): WireframeScanRevealHandle {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  const size = new THREE.Vector3();
  if (!box.isEmpty()) box.getSize(size);
  const diag = Math.max(0.5, size.length());

  const origin =
    opts.origin instanceof THREE.Vector3
      ? opts.origin.clone()
      : Array.isArray(opts.origin)
        ? new THREE.Vector3(opts.origin[0], opts.origin[1], opts.origin[2])
        : box.isEmpty()
          ? new THREE.Vector3(-1, -0.5, -1)
          : new THREE.Vector3(
              box.min.x - diag * 0.12,
              box.min.y - diag * 0.08,
              box.min.z - diag * 0.08,
            );

  const solidLag =
    typeof opts.solidLag === "number" && Number.isFinite(opts.solidLag)
      ? Math.max(0, opts.solidLag)
      : Math.max(0.15, diag * 0.18);
  const rimWidth =
    typeof opts.rimWidth === "number" && Number.isFinite(opts.rimWidth)
      ? Math.max(1e-3, opts.rimWidth)
      : Math.max(0.05, diag * 0.06);
  const wireTrail =
    typeof opts.wireTrail === "number" && Number.isFinite(opts.wireTrail)
      ? Math.max(1e-3, opts.wireTrail)
      : Math.max(0.3, diag * 0.35);
  const wobbleAmp =
    typeof opts.wobbleAmp === "number" && Number.isFinite(opts.wobbleAmp)
      ? Math.max(0, opts.wobbleAmp)
      : Math.max(0.02, diag * 0.025);
  const wobbleFreq =
    typeof opts.wobbleFreq === "number" && Number.isFinite(opts.wobbleFreq)
      ? Math.max(0, opts.wobbleFreq)
      : 6.0 / diag;
  const baseWireOpacity = THREE.MathUtils.clamp(opts.wireOpacity ?? 1, 0, 1);
  const trailDarken = THREE.MathUtils.clamp(opts.trailDarken ?? 0.52, 0, 1);
  const edgeAngle = opts.edgeThresholdAngle ?? 25;
  const useWireframe = opts.useWireframe ?? true;
  const autoDisposeOnComplete = opts.autoDisposeOnComplete ?? true;

  let maxCornerDist = diag;
  if (!box.isEmpty()) {
    const corner = new THREE.Vector3();
    maxCornerDist = 0;
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          corner.set(
            ix ? box.max.x : box.min.x,
            iy ? box.max.y : box.min.y,
            iz ? box.max.z : box.min.z,
          );
          maxCornerDist = Math.max(maxCornerDist, corner.distanceTo(origin));
        }
      }
    }
  }
  const maxRadius =
    typeof opts.maxRadius === "number" && Number.isFinite(opts.maxRadius) && opts.maxRadius > 0
      ? opts.maxRadius
      : maxCornerDist + solidLag + wobbleAmp * 1.6 + 5.0 * rimWidth + diag * 0.15 + 0.5;

  const sharedUniforms = {
    uScanOrigin: { value: origin.clone() },
    uScanRadius: { value: 0 },
    uScanEnabled: { value: 1 },
    uScanLag: { value: solidLag },
    uScanRim: { value: rimWidth },
    uScanTrail: { value: wireTrail },
    uScanWobbleAmp: { value: wobbleAmp },
    uScanWobbleFreq: { value: wobbleFreq },
    uScanWireOpacity: { value: baseWireOpacity },
    uScanColor: { value: new THREE.Color(opts.color ?? "#2effea") },
    uScanTrailDarken: { value: trailDarken },
  };

  const hookedMaterials: THREE.Material[] = [];
  const hookHandles: Array<{ dispose(): void }> = [];
  const targetMeshes: THREE.Mesh[] = [];
  const seenMats = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.userData?.isScanWireCage) return;
    if (obj.geometry) targetMeshes.push(obj);
    for (const mat of [obj.material].flat()) {
      if (!mat || seenMats.has(mat)) continue;
      seenMats.add(mat);
      hookedMaterials.push(mat);
      if (!hasMaterialHook(mat, "wireframe-scan-reveal")) {
        const handle = addMaterialHook(mat, {
          id: "wireframe-scan-reveal",
          key: "wireframe-scan-reveal",
          priority: 25,
          uniforms: sharedUniforms,
          onBeforeCompile(shader) {
            shader.vertexShader = shader.vertexShader
              .replace("#include <common>", "#include <common>\nvarying vec3 vScanWorldPos;")
              .replace(
                "#include <project_vertex>",
                `#include <project_vertex>
${WORLD_POS_EXPR("stageScanWorld")}
vScanWorldPos = stageScanWorld.xyz;`,
              );

            let frag = shader.fragmentShader.replace(
              "#include <common>",
              `#include <common>
uniform vec3 uScanOrigin;
uniform float uScanRadius;
uniform float uScanEnabled;
uniform float uScanLag;
uniform float uScanRim;
uniform float uScanWobbleAmp;
uniform float uScanWobbleFreq;
uniform vec3 uScanColor;
uniform float uScanTrailDarken;
varying vec3 vScanWorldPos;
float stageScanWobble(vec3 p) {
  return (sin(p.y * uScanWobbleFreq + p.x * (uScanWobbleFreq * 0.63)) * 0.68
        + sin(p.z * (uScanWobbleFreq * 1.91) + p.y * (uScanWobbleFreq * 1.18)) * 0.32) * uScanWobbleAmp;
}`,
            );

            frag = injectAfterChunk(
              frag,
              "clipping_planes_fragment",
              `if (uScanEnabled > 0.5) {
  float scanDist = distance(vScanWorldPos, uScanOrigin);
  float scanFront = uScanRadius - uScanLag + stageScanWobble(vScanWorldPos);
  if (scanDist > scanFront) discard;
}`,
            );

            if (frag.includes("#include <opaque_fragment>")) {
              frag = frag.replace(
                "#include <opaque_fragment>",
                `if (uScanEnabled > 0.5) {
  float scanD = (distance(vScanWorldPos, uScanOrigin) - (uScanRadius - uScanLag)) / max(uScanRim, 1e-4);
  float scanRim = exp(-2.8 * scanD * scanD);
  float scanTrail = smoothstep(-5.0, -1.2, scanD) * (1.0 - smoothstep(-0.2, 0.5, scanD));
  outgoingLight = mix(outgoingLight, outgoingLight * (1.0 - uScanTrailDarken) + uScanColor * 0.08, scanTrail * 0.64);
  outgoingLight = mix(outgoingLight, uScanColor, scanRim * 0.72);
}
#include <opaque_fragment>`,
              );
            }
            shader.fragmentShader = frag;
          },
        });
        hookHandles.push(handle);
        const shadowHandle = shadowLike(
          mat,
          {
            id: "wireframe-scan-reveal-shadow",
            key: "wireframe-scan-reveal-shadow",
            uniforms: sharedUniforms,
            onBeforeCompile(shader) {
              shader.vertexShader = shader.vertexShader
                .replace("#include <common>", "#include <common>\nvarying vec3 vScanWorldPos;")
                .replace(
                  "#include <project_vertex>",
                  `#include <project_vertex>
${WORLD_POS_EXPR("stageScanWorld")}
vScanWorldPos = stageScanWorld.xyz;`,
                );
              let frag = shader.fragmentShader.replace(
                "#include <common>",
                `#include <common>
uniform vec3 uScanOrigin;
uniform float uScanRadius;
uniform float uScanEnabled;
uniform float uScanLag;
uniform float uScanWobbleAmp;
uniform float uScanWobbleFreq;
varying vec3 vScanWorldPos;
float stageScanWobble(vec3 p) {
  return (sin(p.y * uScanWobbleFreq + p.x * (uScanWobbleFreq * 0.63)) * 0.68
        + sin(p.z * (uScanWobbleFreq * 1.91) + p.y * (uScanWobbleFreq * 1.18)) * 0.32) * uScanWobbleAmp;
}`,
              );
              frag = injectAfterChunk(
                frag,
                "clipping_planes_fragment",
                `if (uScanEnabled > 0.5) {
  float scanDist = distance(vScanWorldPos, uScanOrigin);
  float scanFront = uScanRadius - uScanLag + stageScanWobble(vScanWorldPos);
  if (scanDist > scanFront) discard;
}`,
              );
              shader.fragmentShader = frag;
            },
          },
          { target: root },
        );
        hookHandles.push(shadowHandle);
      }
    }
  });

  const cages: THREE.LineSegments[] = [];
  let cageMat: THREE.ShaderMaterial | null = null;

  const buildCages = () => {
    if (!useWireframe || targetMeshes.length === 0 || cages.length > 0 || cageMat !== null) return;
    cageMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: sharedUniforms,
      vertexShader: WIRE_SCAN_VERT,
      fragmentShader: WIRE_SCAN_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    try {
      for (const mesh of targetMeshes) {
        const edgeGeo =
          edgeAngle < 0
            ? new THREE.WireframeGeometry(mesh.geometry)
            : new THREE.EdgesGeometry(mesh.geometry, edgeAngle);
        const line = new THREE.LineSegments(edgeGeo, cageMat);
        line.frustumCulled = mesh.frustumCulled;
        line.userData = { ...line.userData, isScanWireCage: true };
        cages.push(line);
        mesh.add(line);
      }
    } catch (err) {
      cleanupCages();
      throw err;
    }
  };

  const cleanupCages = () => {
    while (cages.length > 0) {
      const line = cages.pop()!;
      line.removeFromParent();
      line.geometry.dispose();
    }
    if (cageMat) {
      cageMat.dispose();
      cageMat = null;
    }
  };

  try {
    buildCages();
  } catch (err) {
    while (hookHandles.length > 0) hookHandles.pop()?.dispose();
    throw err;
  }

  let disposed = false;

  const update = (progress: number) => {
    if (disposed) return;
    const p = THREE.MathUtils.clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
    const eased = 1 - Math.pow(1 - p, 1.35);
    const wireAlpha = Math.min(1, p / 0.06) * (1 - smooth01(0.72, 1, p));
    sharedUniforms.uScanRadius.value = eased * maxRadius;
    sharedUniforms.uScanWireOpacity.value = wireAlpha * baseWireOpacity;
    sharedUniforms.uScanEnabled.value = p < 1 ? 1 : 0;

    if (p >= 1) {
      if (autoDisposeOnComplete) cleanupCages();
      else {
        for (const c of cages) c.visible = false;
      }
    } else if (useWireframe) {
      if (cages.length === 0) buildCages();
      for (const c of cages) c.visible = wireAlpha * baseWireOpacity > 0.005;
    }
  };

  update(0);

  return {
    cages,
    materials: hookedMaterials,
    maxRadius,
    origin,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanupCages();
      while (hookHandles.length > 0) hookHandles.pop()?.dispose();
    },
  };
}
