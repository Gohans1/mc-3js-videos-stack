import { N8AOPostPass } from "n8ao";
import {
  BlendFunction,
  BloomEffect,
  ClearMaskPass,
  type DepthOfFieldEffect,
  Effect,
  EffectAttribute,
  EffectComposer,
  EffectPass,
  HueSaturationEffect,
  type LookupTexture,
  MaskPass,
  type Pass,
  RenderPass,
  SMAAEffect,
  ToneMappingEffect,
  VignetteEffect,
} from "postprocessing";
import * as THREE from "three";
import type { GodraysPass } from "three-good-godrays";

import { makeDof } from "./dof";
import {
  DitherEffect,
  type Grade,
  hasGradeEffect,
  makeAdjustments,
  makeLayerAdjustments,
} from "./grade";
import { createGodraysPass, type GodraysHandle, type GodraysOptions } from "./lights";
import type { GodraysState } from "./lights-meta";
import {
  type AOConfig,
  DEFAULT_NAN_SCRUB_MAX_RADIANCE,
  type OpticalFinishConfig,
  type PostConfigOptions,
  type ResolvedPostConfig,
  resolveOpticalFinishConfig,
  resolvePostConfig,
  resolveScreenEffectConfig,
  type ScreenEffectOptions,
  type ScreenEffectPresetId,
} from "./post-meta";
import {
  AgxCdlToneMappingEffect,
  AnamorphicStreakEffect,
  ContactShadowEffect,
  HeatHazeEffect,
  LensFlareEffect,
  NanScrubEffect,
  PhysicalHalationEffect,
  RainGlassEffect,
  SharpenEffect,
  SkinSSSPass,
  VolumetricFogPass,
} from "./post-optics";
import { programLinker } from "./programs";
import { consumeFreshShadowPass, withSharedShadows } from "./shadow-frame";
import { toneMappingMode } from "./tone";

export * from "./post-meta";
export * from "./post-optics";
export { withSharedShadows };

export interface FilmRendererOptions {
  alpha?: boolean;
  antialias?: boolean;
  powerPreference?: WebGLPowerPreference;
  preserveDrawingBuffer?: boolean;
  checkShaderErrors?: boolean;
  pixelRatio?: number;
  shadowMap?: boolean;
  localClippingEnabled?: boolean;
  toneMappingExposure?: number;
}

export function createFilmRenderer(
  canvas: HTMLCanvasElement,
  W: number,
  H: number,
  opts: FilmRendererOptions = {},
): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: opts.alpha ?? false,
    antialias: opts.antialias ?? false,
    powerPreference: opts.powerPreference ?? "high-performance",
    preserveDrawingBuffer: opts.preserveDrawingBuffer ?? true,
  });
  renderer.debug.checkShaderErrors = opts.checkShaderErrors ?? true;
  if (opts.pixelRatio !== undefined) renderer.setPixelRatio(opts.pixelRatio);
  renderer.setSize(W, H, false);
  renderer.shadowMap.enabled = opts.shadowMap ?? true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.localClippingEnabled = opts.localClippingEnabled ?? true;
  renderer.toneMapping = THREE.NoToneMapping;
  if (opts.toneMappingExposure !== undefined) {
    renderer.toneMappingExposure = opts.toneMappingExposure;
  }
  return renderer;
}

const SCREEN_MODE_INDEX: Record<ScreenEffectPresetId, number> = {
  cctv: 0,
  "vhs-crt": 1,
  "night-vision": 2,
  thermal: 3,
  badJpeg: 4,
  halftoneCmyk: 5,
};

const SCREEN_EFFECT_FRAG = `
uniform int uMode;
uniform float uTime;
uniform float uIntensity;
uniform float uScanlines;
uniform float uGrain;
uniform float uVignette;
uniform float uChromatic;
uniform float uTracking;
uniform vec3 uTint;

vec3 screenToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

vec3 screenToLinear(vec3 c) {
  return mix(c / 12.92, pow((max(c, vec3(0.0)) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

#if __VERSION__ >= 300
uint screenPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float screenHash(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  uint h = screenPcg(q.x + screenPcg(q.y));
  return float(h >> 8u) * (1.0 / 16777216.0);
}
#else
float screenHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
#endif

vec3 thermalRamp(float t) {
  vec3 c0 = vec3(0.04, 0.02, 0.22);
  vec3 c1 = vec3(0.55, 0.06, 0.48);
  vec3 c2 = vec3(0.95, 0.36, 0.04);
  vec3 c3 = vec3(1.0, 0.88, 0.16);
  vec3 c4 = vec3(1.0, 1.0, 0.98);
  float s = clamp(t, 0.0, 1.0) * 4.0;
  if (s < 1.0) return mix(c0, c1, s);
  if (s < 2.0) return mix(c1, c2, s - 1.0);
  if (s < 3.0) return mix(c2, c3, s - 2.0);
  return mix(c3, c4, s - 3.0);
}

vec3 rgbToYcbcr(vec3 c) {
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  float cb = -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b + 0.5;
  float cr = 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b + 0.5;
  return vec3(y, cb, cr);
}

vec3 ycbcrToRgb(vec3 ycc) {
  float cb = ycc.y - 0.5;
  float cr = ycc.z - 0.5;
  return clamp(vec3(
    ycc.x + 1.402 * cr,
    ycc.x - 0.344136 * cb - 0.714136 * cr,
    ycc.x + 1.772 * cb
  ), 0.0, 1.0);
}

float halftoneDot(vec2 px, float angleRad, float spacing, float ink) {
  float ca = cos(angleRad);
  float sa = sin(angleRad);
  vec2 rot = vec2(ca * px.x - sa * px.y, sa * px.x + ca * px.y) / max(spacing, 1.0);
  vec2 cell = fract(rot) - 0.5;
  float radius = sqrt(clamp(ink, 0.0, 1.0)) * 0.54;
  return 1.0 - smoothstep(radius - 0.08, radius + 0.08, length(cell));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uIntensity <= 0.0) {
    outputColor = inputColor;
    return;
  }

  vec3 baseLin = clamp(inputColor.rgb, 0.0, 1.0);
  vec3 srcLin = baseLin;

  if (uChromatic > 0.0 || uTracking > 0.0) {
    float bandPos = fract(uTime * 0.18);
    float bandDist = abs(uv.y - bandPos);
    float trackMask = (1.0 - smoothstep(0.0, 0.06, bandDist)) * uTracking;
    float jitter = (screenHash(vec2(floor(uv.y * 180.0), floor(uTime * 24.0))) - 0.5) * 0.012 * trackMask;
    vec2 sampleUv = vec2(clamp(uv.x + jitter, 0.0, 1.0), uv.y);
    float ca = uChromatic + trackMask * 0.006;
    float r = texture2D(inputBuffer, vec2(clamp(sampleUv.x - ca, 0.0, 1.0), sampleUv.y)).r;
    float g = texture2D(inputBuffer, sampleUv).g;
    float b = texture2D(inputBuffer, vec2(clamp(sampleUv.x + ca, 0.0, 1.0), sampleUv.y)).b;
    srcLin = clamp(vec3(r, g, b), 0.0, 1.0);
  }

  vec3 s = screenToSrgb(srcLin);
  float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
  vec3 fx = s;

  if (uMode == 0) {
    float mono = clamp((lum - 0.5) * 1.18 + 0.5, 0.0, 1.0);
    fx = mix(vec3(mono), s, 0.12) * uTint;
  } else if (uMode == 1) {
    fx = s * uTint;
  } else if (uMode == 2) {
    float amp = clamp(pow(max(clamp(lum * 1.85, 0.0, 1.0), 0.0), 0.72), 0.0, 1.0);
    fx = vec3(amp) * uTint;
  } else if (uMode == 3) {
    float heat = clamp(pow(max(lum, 0.0), 0.88), 0.0, 1.0);
    fx = thermalRamp(heat) * uTint;
  } else if (uMode == 4) {
    vec2 blockPx = vec2(8.0);
    vec2 blockOrigin = (floor(gl_FragCoord.xy / blockPx) + 0.5) * blockPx;
    vec2 blockUv = clamp(blockOrigin * texelSize, vec2(0.001), vec2(0.999));
    vec2 local = fract(gl_FragCoord.xy / blockPx);
    vec3 blockS = screenToSrgb(clamp(texture2D(inputBuffer, blockUv).rgb, 0.0, 1.0));
    vec3 yccPx = rgbToYcbcr(s);
    vec3 yccBlk = rgbToYcbcr(blockS);
    float basis = cos(local.x * 3.14159265) * cos(local.y * 3.14159265);
    float dctDetail = floor((yccPx.x - yccBlk.x) * 6.0 + 0.5) / 6.0;
    float qY = clamp(floor(yccBlk.x * 12.0 + 0.5) / 12.0 + dctDetail * (0.65 + 0.35 * basis), 0.0, 1.0);
    float qCb = floor(yccBlk.y * 10.0 + 0.5) / 10.0;
    float qCr = floor(yccBlk.z * 10.0 + 0.5) / 10.0;
    vec3 blkCol = ycbcrToRgb(vec3(qY, qCb, qCr));
    float edgeMask = step(0.875, max(local.x, local.y));
    float ring = (screenHash(floor(gl_FragCoord.xy / blockPx) + floor(uTime * 12.0)) - 0.5) * 0.06;
    fx = clamp(blkCol + vec3(edgeMask * ring), 0.0, 1.0) * uTint;
  } else {
    float k = 1.0 - max(s.r, max(s.g, s.b));
    float invK = 1.0 / max(1.0 - k, 1e-4);
    float cInk = clamp((1.0 - s.r - k) * invK, 0.0, 1.0);
    float mInk = clamp((1.0 - s.g - k) * invK, 0.0, 1.0);
    float yInk = clamp((1.0 - s.b - k) * invK, 0.0, 1.0);
    float spacing = max(resolution.y / 140.0, 3.0);
    float cDot = halftoneDot(gl_FragCoord.xy, 0.2617994, spacing, cInk);
    float mDot = halftoneDot(gl_FragCoord.xy, 1.3089969, spacing, mInk);
    float yDot = halftoneDot(gl_FragCoord.xy, 0.0, spacing, yInk);
    float kDot = halftoneDot(gl_FragCoord.xy, 0.7853982, spacing, k);
    vec3 paper = vec3(0.97, 0.96, 0.93);
    vec3 rgb = paper * (1.0 - vec3(cDot * 0.85, mDot * 0.85, yDot * 0.82)) * (1.0 - kDot * 0.92);
    fx = clamp(rgb, 0.0, 1.0) * uTint;
  }

  if (uTracking > 0.0) {
    float bandPos = fract(uTime * 0.18);
    float trackBar = (1.0 - smoothstep(0.0, 0.04, abs(uv.y - bandPos))) * uTracking;
    fx += vec3(trackBar * 0.18);
  }

  float scanPhase = sin(gl_FragCoord.y * 3.14159265);
  fx *= 1.0 - uScanlines * (0.5 - 0.5 * scanPhase);

  float qTime = floor(uTime * 24.0) * 0.0416667;
  float n = screenHash(gl_FragCoord.xy + vec2(qTime * 97.3, qTime * 53.1)) - 0.5;
  fx += vec3(n * uGrain);

  vec2 centered = (uv - 0.5) * vec2(aspect, 1.0);
  float rNorm = length(centered) / max(0.5 * length(vec2(aspect, 1.0)), 0.0001);
  float vig = uMode == 2
    ? 1.0 - smoothstep(0.62, 0.98, rNorm) * uVignette
    : 1.0 - smoothstep(0.35, 1.15, rNorm) * uVignette;
  fx = clamp(fx * vig, 0.0, 1.0);

  vec3 outLin = mix(baseLin, screenToLinear(fx), clamp(uIntensity, 0.0, 1.0));
  outputColor = vec4(outLin, inputColor.a);
}
`;

export interface ScreenEffectHandle {
  readonly preset: ScreenEffectPresetId;
  effect: Effect;
  update: (t: number) => void;
  setIntensity: (v: number) => void;
  dispose: () => void;
}

export function createScreenEffect(
  preset: ScreenEffectPresetId,
  opts: ScreenEffectOptions = {},
): ScreenEffectHandle {
  const cfg = resolveScreenEffectConfig(preset, opts);
  const modeIndex = SCREEN_MODE_INDEX[preset];
  const needsConvolution =
    cfg.chromaticAberration > 0 || cfg.tracking > 0 || preset === "badJpeg";
  const effect = new Effect(`ScreenEffect:${preset}`, SCREEN_EFFECT_FRAG, {
    blendFunction: BlendFunction.SRC,
    attributes: needsConvolution ? EffectAttribute.CONVOLUTION : EffectAttribute.NONE,
    uniforms: new Map<string, THREE.Uniform>([
      ["uMode", new THREE.Uniform(modeIndex)],
      ["uTime", new THREE.Uniform(0)],
      ["uIntensity", new THREE.Uniform(cfg.intensity)],
      ["uScanlines", new THREE.Uniform(cfg.scanlines)],
      ["uGrain", new THREE.Uniform(cfg.grain)],
      ["uVignette", new THREE.Uniform(cfg.vignette)],
      ["uChromatic", new THREE.Uniform(cfg.chromaticAberration)],
      ["uTracking", new THREE.Uniform(cfg.tracking)],
      ["uTint", new THREE.Uniform(new THREE.Vector3(cfg.tint[0], cfg.tint[1], cfg.tint[2]))],
    ]),
  });

  let disposed = false;

  return {
    preset,
    effect,
    update(t: number) {
      effect.uniforms.get("uTime")!.value = Number.isFinite(t) ? t : 0;
    },
    setIntensity(v: number) {
      if (!Number.isFinite(v)) return;
      effect.uniforms.get("uIntensity")!.value = Math.min(1, Math.max(0, v));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      effect.dispose();
    },
  };
}

const AGX_PUNCHY_FRAG = `
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = pow(max(inputColor.rgb, vec3(0.0)), vec3(1.0 / 2.2));
  c = pow(max(c, vec3(0.0)), vec3(1.35));
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = clamp(vec3(luma) + 1.4 * (c - vec3(luma)), 0.0, 1.0);
  outputColor = vec4(pow(max(c, vec3(0.0)), vec3(2.2)), inputColor.a);
}
`;

export class AgxPunchyEffect extends Effect {
  constructor() {
    super("AgxPunchyEffect", AGX_PUNCHY_FRAG, {
      blendFunction: BlendFunction.SRC,
    });
  }
}

const FALSE_COLOR_FRAG = `
uniform float uEnabled;

vec3 falseColorToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

vec3 falseColorToLinear(vec3 c) {
  return mix(c / 12.92, pow((max(c, vec3(0.0)) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uEnabled < 0.5) {
    outputColor = inputColor;
    return;
  }
  vec3 s = falseColorToSrgb(clamp(inputColor.rgb, 0.0, 1.0));
  float ire = dot(s, vec3(0.2126, 0.7152, 0.0722)) * 100.0;
  vec3 mapped;
  if (ire < 2.5) mapped = vec3(0.24, 0.06, 0.38);
  else if (ire < 15.0) mapped = vec3(0.11, 0.31, 0.84);
  else if (ire < 28.0) mapped = vec3(0.21, 0.72, 0.83);
  else if (ire < 42.0) mapped = vec3(ire / 100.0);
  else if (ire < 55.0) mapped = vec3(0.19, 0.78, 0.29);
  else if (ire < 70.0) mapped = vec3(0.94, 0.56, 0.72);
  else if (ire < 82.0) mapped = vec3(ire / 100.0);
  else if (ire < 94.0) mapped = vec3(0.96, 0.85, 0.21);
  else mapped = vec3(0.90, 0.13, 0.13);
  outputColor = vec4(falseColorToLinear(mapped), inputColor.a);
}
`;

export class FalseColorEffect extends Effect {
  constructor(enabled = false) {
    super("FalseColorEffect", FALSE_COLOR_FRAG, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform<number>>([
        ["uEnabled", new THREE.Uniform(enabled ? 1 : 0)],
      ]),
    });
  }

  get enabled(): boolean {
    return (this.uniforms.get("uEnabled")?.value as number) >= 0.5;
  }

  set enabled(next: boolean) {
    const u = this.uniforms.get("uEnabled");
    if (u) u.value = next ? 1 : 0;
  }
}

const OPTICAL_FINISH_FRAG = `
uniform float uVignette;
uniform float uGrain;
uniform float uGrainFps;
uniform float uFovDeg;
uniform float uTime;
uniform float uRgbGrain;
uniform vec3 uGrainScaleRgb;
uniform float uGateWeavePx;
uniform float uGateWeaveFps;

#if __VERSION__ >= 300
uint opticalPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float opticalHash13(vec3 p) {
  uvec3 q = uvec3(ivec3(floor(p)));
  uint h = opticalPcg(q.x + opticalPcg(q.y + opticalPcg(q.z)));
  return float(h >> 8u) * (1.0 / 16777216.0);
}
#else
float opticalHash13(vec3 p) {
  vec3 p3 = fract(p * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
#endif

float opticalFovToFocal(float fovDegrees) {
  return 1.0 / tan(radians(clamp(fovDegrees, 5.0, 160.0)) * 0.5);
}

float opticalVignette(vec2 screenUv, float focal) {
  float f2 = focal * focal;
  float k = f2 / (f2 + dot(screenUv, screenUv));
  return k * k;
}

vec3 opticalFilmGrain(vec3 col, float amount, vec3 n) {
  vec3 response = sqrt(max(col, vec3(0.0)));
  vec3 shadowLift = mix(vec3(1.18), vec3(0.72), clamp(col / (col + vec3(0.35)), 0.0, 1.0));
  return col + amount * response * shadowLift * n;
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec4 baseSample = inputColor;
  if (uGateWeavePx > 0.0) {
    float qWeave = mod(floor(uTime * max(uGateWeaveFps, 1.0)), 65536.0);
    float wx = (opticalHash13(vec3(13.0, 29.0, qWeave)) * 2.0 - 1.0) * uGateWeavePx;
    float wy = (opticalHash13(vec3(71.0, 103.0, qWeave)) * 2.0 - 1.0) * uGateWeavePx;
    vec2 wUv = clamp(uv + vec2(wx, wy) * texelSize, vec2(0.0005), vec2(0.9995));
    baseSample = texture2D(inputBuffer, wUv);
  }
  vec3 col = max(baseSample.rgb, vec3(0.0));
  if (uVignette > 0.0) {
    vec2 p = (uv * 2.0 - 1.0) * vec2(aspect, 1.0);
    float focal = opticalFovToFocal(uFovDeg);
    float cos4 = opticalVignette(p, focal);
    col *= mix(1.0, cos4, clamp(uVignette, 0.0, 1.0));
  }
  if (uGrain > 0.0) {
    float qFrame = mod(floor(uTime * max(uGrainFps, 1.0)), 65536.0);
    vec2 fc = floor(gl_FragCoord.xy);
    vec3 noise;
    if (uRgbGrain > 0.5) {
      float nr = opticalHash13(vec3(fc, qFrame)) * 2.0 - 1.0;
      float ng = opticalHash13(vec3(fc + vec2(17.0, 31.0), qFrame + 97.0)) * 2.0 - 1.0;
      float nb = opticalHash13(vec3(fc + vec2(43.0, 67.0), qFrame + 211.0)) * 2.0 - 1.0;
      noise = vec3(nr, ng, nb) * uGrainScaleRgb;
    } else {
      float n = opticalHash13(vec3(fc, qFrame)) * 2.0 - 1.0;
      noise = vec3(n);
    }
    col = max(opticalFilmGrain(col, uGrain, noise), vec3(0.0));
  }
  outputColor = vec4(col, baseSample.a);
}
`;

const clampOptical = (v: number, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export class OpticalFinishEffect extends Effect {
  private readonly hasConvolution: boolean;

  constructor(cfg: OpticalFinishConfig = {}) {
    const resolved = resolveOpticalFinishConfig(cfg);
    const rgbGrain = resolved.rgbGrain === true;
    const scaleRgb = resolved.grainScaleRgb ?? [1.0, 0.88, 1.18];
    const gateWeave = resolved.gateWeave ?? 0;
    const gateWeaveFps = resolved.gateWeaveFps ?? 24;
    super("OpticalFinishEffect", OPTICAL_FINISH_FRAG, {
      blendFunction: BlendFunction.SRC,
      attributes: gateWeave > 0 ? EffectAttribute.CONVOLUTION : EffectAttribute.NONE,
      uniforms: new Map<string, THREE.Uniform>([
        ["uVignette", new THREE.Uniform(resolved.vignette)],
        ["uGrain", new THREE.Uniform(resolved.grain)],
        ["uGrainFps", new THREE.Uniform(resolved.grainFps)],
        ["uFovDeg", new THREE.Uniform(resolved.fovDeg)],
        ["uTime", new THREE.Uniform(0)],
        ["uRgbGrain", new THREE.Uniform(rgbGrain ? 1 : 0)],
        ["uGrainScaleRgb", new THREE.Uniform(new THREE.Vector3(scaleRgb[0], scaleRgb[1], scaleRgb[2]))],
        ["uGateWeavePx", new THREE.Uniform(gateWeave)],
        ["uGateWeaveFps", new THREE.Uniform(gateWeaveFps)],
      ]),
    });
    this.hasConvolution = gateWeave > 0;
  }

  get vignette(): number {
    return this.uniforms.get("uVignette")!.value as number;
  }

  set vignette(v: number) {
    this.uniforms.get("uVignette")!.value = clampOptical(v, 0, 1, this.vignette);
  }

  get grain(): number {
    return this.uniforms.get("uGrain")!.value as number;
  }

  set grain(v: number) {
    this.uniforms.get("uGrain")!.value = clampOptical(v, 0, 0.25, this.grain);
  }

  get grainFps(): number {
    return this.uniforms.get("uGrainFps")!.value as number;
  }

  set grainFps(v: number) {
    this.uniforms.get("uGrainFps")!.value = clampOptical(v, 1, 120, this.grainFps);
  }

  get fovDeg(): number {
    return this.uniforms.get("uFovDeg")!.value as number;
  }

  set fovDeg(v: number) {
    this.uniforms.get("uFovDeg")!.value = clampOptical(v, 5, 160, this.fovDeg);
  }

  get rgbGrain(): boolean {
    return (this.uniforms.get("uRgbGrain")!.value as number) >= 0.5;
  }

  set rgbGrain(v: boolean) {
    this.uniforms.get("uRgbGrain")!.value = v ? 1 : 0;
  }

  get grainScaleRgb(): [number, number, number] {
    const v = this.uniforms.get("uGrainScaleRgb")!.value as THREE.Vector3;
    return [v.x, v.y, v.z];
  }

  set grainScaleRgb(rgb: readonly [number, number, number]) {
    (this.uniforms.get("uGrainScaleRgb")!.value as THREE.Vector3).set(
      clampOptical(rgb[0], 0, 4, 1.0),
      clampOptical(rgb[1], 0, 4, 0.88),
      clampOptical(rgb[2], 0, 4, 1.18),
    );
  }

  get gateWeave(): number {
    return this.uniforms.get("uGateWeavePx")!.value as number;
  }

  set gateWeave(v: number) {
    const clamped = clampOptical(v, 0, 0.9, this.gateWeave);
    if (clamped > 0 && !this.hasConvolution) {
      throw new Error(
        "OpticalFinishEffect: construct with gateWeave > 0 to enable convolution gate weave",
      );
    }
    this.uniforms.get("uGateWeavePx")!.value = clamped;
  }

  get gateWeaveFps(): number {
    return this.uniforms.get("uGateWeaveFps")!.value as number;
  }

  set gateWeaveFps(v: number) {
    this.uniforms.get("uGateWeaveFps")!.value = clampOptical(v, 1, 120, this.gateWeaveFps);
  }

  get time(): number {
    return this.uniforms.get("uTime")!.value as number;
  }

  set time(t: number) {
    this.uniforms.get("uTime")!.value = typeof t === "number" && Number.isFinite(t) ? t : 0;
  }

  setTime(t: number): void {
    this.time = t;
  }

  syncCameraFov(camera: THREE.Camera): void {
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const fov = (camera as THREE.PerspectiveCamera).fov;
      if (Number.isFinite(fov)) this.fovDeg = fov;
    }
  }
}

export type LookdevDebugMode =
  | "off"
  | "false-color"
  | "normals"
  | "albedo"
  | "roughness"
  | "clay";

const VALID_DEBUG_MODES: readonly LookdevDebugMode[] = [
  "off",
  "false-color",
  "normals",
  "albedo",
  "roughness",
  "clay",
];

function isSkyDomeMaterial(mat: THREE.Material): boolean {
  return mat.depthWrite === false && mat.side === THREE.BackSide;
}

function isUtilityDebugMaterial(mat: THREE.Material, skipShader: boolean): boolean {
  if ((mat as THREE.ShadowMaterial).isShadowMaterial) return true;
  if (isSkyDomeMaterial(mat)) return true;
  if (skipShader && (mat as THREE.ShaderMaterial).isShaderMaterial) return true;
  return false;
}

function isUtilityDebugMesh(mesh: THREE.Mesh, skipShader: boolean): boolean {
  const isGroundedSky =
    (mesh as unknown as { isGroundedSkybox?: boolean }).isGroundedSkybox === true ||
    mesh.constructor?.name === "GroundedSkybox";
  if (mesh.renderOrder <= -990 || mesh.name === "Sky" || isGroundedSky) {
    return true;
  }
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  if (mats.length === 0) return false;
  return mats.every((m) => !m || isUtilityDebugMaterial(m, skipShader));
}

function isRawDebugMode(mode: LookdevDebugMode): boolean {
  return mode === "normals" || mode === "albedo" || mode === "roughness";
}

function createAlbedoDebugMaterial(source: THREE.Material): THREE.MeshBasicMaterial {
  const src = source as THREE.MeshStandardMaterial;
  const mat = new THREE.MeshBasicMaterial({
    color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
    map: src.map ?? null,
    vertexColors: Boolean(src.vertexColors),
    side: source.side,
    alphaMap: src.alphaMap ?? null,
    alphaTest: source.alphaTest,
    transparent: source.transparent,
    opacity: source.opacity,
  });
  return mat;
}

function createRoughnessDebugMaterial(source: THREE.Material): THREE.MeshBasicMaterial {
  const src = source as THREE.MeshStandardMaterial;
  const rawRough =
    typeof src.roughness === "number" && Number.isFinite(src.roughness) ? src.roughness : 1;
  const r = Math.min(1, Math.max(0, rawRough));
  const map = src.roughnessMap ?? null;
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(r, r, r),
    map,
    side: source.side,
    alphaMap: src.alphaMap ?? null,
    alphaTest: source.alphaTest,
    transparent: source.transparent,
    opacity: source.opacity,
  });
  if (map) {
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
          vec4 sampledRoughness = texture2D( map, vMapUv );
          diffuseColor.rgb *= vec3( sampledRoughness.g );
        #endif`,
      );
    };
    mat.customProgramCacheKey = () => "film-stage-lookdev-roughness-g";
  }
  return mat;
}

export function buildMainPassEffects(parts: {
  bloom?: Effect | null;
  physicalHalation?: Effect | null;
  lensFlare?: Effect | null;
  anamorphicStreak?: Effect | null;
  vignette?: Effect | null;
  opticalFinish?: Effect | null;
  toneMapping: Effect;
  agxLook?: Effect | null;
  tone: Effect;
  falseColor?: Effect | null;
  dither?: Effect | null;
  hasAfterToneMap?: boolean;
}): Effect[] {
  const effects: Effect[] = [];
  if (parts.bloom) effects.push(parts.bloom);
  if (parts.physicalHalation) effects.push(parts.physicalHalation);
  if (parts.lensFlare) effects.push(parts.lensFlare);
  if (parts.anamorphicStreak) effects.push(parts.anamorphicStreak);
  if (parts.vignette) effects.push(parts.vignette);
  if (parts.opticalFinish) effects.push(parts.opticalFinish);
  effects.push(parts.toneMapping);
  if (parts.agxLook) effects.push(parts.agxLook);
  effects.push(parts.tone);
  if (parts.falseColor) effects.push(parts.falseColor);
  if (parts.dither && !parts.hasAfterToneMap) effects.push(parts.dither);
  return effects;
}

export function batchAfterToneMapEffects(
  effects: readonly Effect[],
  dither: Effect | null = null,
): Effect[][] {
  const batches: Effect[][] = [];
  let current: Effect[] = [];
  let minAttrInCurrent = Number.POSITIVE_INFINITY;

  for (const effect of effects) {
    const attr = effect.getAttributes();
    const isConv = (attr & EffectAttribute.CONVOLUTION) !== 0;
    if (current.length > 0 && (isConv || attr > minAttrInCurrent)) {
      batches.push(current);
      current = [effect];
      minAttrInCurrent = attr;
    } else {
      current.push(effect);
      if (attr < minAttrInCurrent) minAttrInCurrent = attr;
    }
  }
  if (current.length > 0) batches.push(current);
  if (dither && batches.length > 0) batches[batches.length - 1]!.push(dither);
  return batches;
}

export function syncDofCamera(effect: DepthOfFieldEffect, camera: THREE.Camera): void {
  effect.mainCamera = camera;
}

interface GodraysPassInternals {
  props?: { camera: THREE.PerspectiveCamera };
  compositorPass?: {
    sceneCamera: THREE.PerspectiveCamera;
    fullscreenMaterial?: { uniforms?: Record<string, THREE.IUniform> };
  };
  illumPass?: {
    material?: { uniforms?: Record<string, THREE.IUniform> };
  };
}

export function syncGodraysCamera(pass: GodraysPass, camera: THREE.PerspectiveCamera): void {
  const internal = pass as unknown as GodraysPassInternals;
  if (internal.props) internal.props.camera = camera;
  if (internal.compositorPass) {
    internal.compositorPass.sceneCamera = camera;
    const compUniforms = internal.compositorPass.fullscreenMaterial?.uniforms;
    if (compUniforms?.near) compUniforms.near.value = camera.near;
    if (compUniforms?.far) compUniforms.far.value = camera.far;
  }
  const illumUniforms = internal.illumPass?.material?.uniforms;
  if (illumUniforms) {
    if (illumUniforms.cameraPos) illumUniforms.cameraPos.value = camera.position;
    if (illumUniforms.cameraProjectionMatrixInv) {
      illumUniforms.cameraProjectionMatrixInv.value = camera.projectionMatrixInverse;
    }
    if (illumUniforms.cameraMatrixWorld) illumUniforms.cameraMatrixWorld.value = camera.matrixWorld;
    if (illumUniforms.near) illumUniforms.near.value = camera.near;
    if (illumUniforms.far) illumUniforms.far.value = camera.far;
  }
}

interface DisposableLike {
  dispose?: () => void;
}

interface QuadLike {
  material?: DisposableLike | null;
}

interface RenderTargetLike extends DisposableLike {
  depthTexture?: DisposableLike | null;
}

interface N8AOInternals {
  writeTargetInternal?: RenderTargetLike | null;
  readTargetInternal?: RenderTargetLike | null;
  outputTargetInternal?: RenderTargetLike | null;
  accumulationRenderTarget?: RenderTargetLike | null;
  bluenoise?: DisposableLike | null;
  depthDownsampleTarget?: RenderTargetLike | null;
  depthDownsampleQuad?: QuadLike | null;
  transparencyRenderTargetDWFalse?: RenderTargetLike | null;
  transparencyRenderTargetDWTrue?: RenderTargetLike | null;
  depthCopyPass?: QuadLike | null;
  effectShaderQuad?: QuadLike | null;
  poissonBlurQuad?: QuadLike | null;
  standardDenoiseMaterial?: DisposableLike | null;
  neuralDenoiseMaterial?: DisposableLike | null;
  effectCompositerQuad?: QuadLike | null;
  copyQuad?: QuadLike | null;
  accumulationQuad?: QuadLike | null;
  configureAOPass?: (depthBufferType: number, ortho: boolean) => void;
  configureDenoisePass?: (depthBufferType: number, ortho: boolean) => void;
  configureEffectCompositer?: (depthBufferType: number, ortho: boolean) => void;
}

const N8AO_DEPTH_TYPE_DEFAULT = 1;
const N8AO_DEPTH_TYPE_LOG = 2;
const N8AO_DEPTH_TYPE_REVERSE = 3;

const unshadedRoots = (node: THREE.Object3D, found: THREE.Object3D[] = []) => {
  if (!node.visible) return found;
  if (node.userData.cannotReceiveAO) found.push(node);
  else for (const child of node.children) unshadedRoots(child, found);
  return found;
};

class LeanN8AOPostPass extends N8AOPostPass {
  masksEffectsOnly = false;
  private readonly _tmpClear = new THREE.Color();
  private readonly _tmpProjView = new THREE.Matrix4();
  private readonly _tmpCamPos = new THREE.Vector3();
  private readonly _tmpBias = new THREE.Vector2();
  private readonly _tmpHalfRes = new THREE.Vector2();

  constructor(scene: THREE.Scene, camera: THREE.Camera, width?: number, height?: number) {
    super(scene, camera, width, height);
    this.outputTargetInternal.texture.type = THREE.HalfFloatType;
    this.outputTargetInternal.setSize(1, 1);
    this.outputTargetInternal.dispose();
    this.accumulationRenderTarget.setSize(1, 1);
    this.accumulationRenderTarget.dispose();
  }

  override configureHalfResTargets(): void {
    super.configureHalfResTargets();
    const rt = this.depthDownsampleTarget;
    if (rt && (rt.depthBuffer || rt.stencilBuffer)) {
      rt.depthBuffer = false;
      rt.stencilBuffer = false;
      rt.dispose();
    }
  }

  private renderEffectMask(renderer: THREE.WebGLRenderer, effects: THREE.Object3D[]): void {
    const self = this as unknown as {
      camera: THREE.Camera;
      depthTexture: THREE.Texture | null;
      configuration: { depthBufferType: number };
      depthCopyPass: { material: THREE.ShaderMaterial; render: (r: THREE.WebGLRenderer) => void };
      transparencyRenderTargetDWFalse: THREE.WebGLRenderTarget;
      transparencyRenderTargetDWTrue: THREE.WebGLRenderTarget;
    };
    const clear = renderer.getClearColor(this._tmpClear);
    const alpha = renderer.getClearAlpha();
    const { autoClear } = renderer;
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor(0x000000, 0);
    try {
      renderer.setRenderTarget(self.transparencyRenderTargetDWFalse);
      renderer.clear(true, true, true);
      if (effects.length) {
        const { uniforms } = self.depthCopyPass.material;
        uniforms.depthTexture!.value = self.depthTexture;
        uniforms.reverseDepthBuffer!.value =
          self.configuration.depthBufferType === N8AO_DEPTH_TYPE_REVERSE;
        self.depthCopyPass.render(renderer);
        for (const effect of effects) renderer.render(effect, self.camera);
      }
      renderer.setRenderTarget(self.transparencyRenderTargetDWTrue);
      renderer.clear(true, true, true);
    } finally {
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = autoClear;
      renderer.shadowMap.autoUpdate = shadows;
    }
  }

  override setSize(width: number, height: number): void {
    const self = this as unknown as {
      firstFrame: () => void;
      width: number;
      height: number;
      configuration: {
        halfRes: boolean;
        transparencyAware: boolean;
        accumulate: boolean;
      };
      writeTargetInternal: THREE.WebGLRenderTarget;
      readTargetInternal: THREE.WebGLRenderTarget;
      accumulationRenderTarget: THREE.WebGLRenderTarget;
      depthDownsampleTarget: THREE.WebGLRenderTarget | null;
      transparencyRenderTargetDWFalse: THREE.WebGLRenderTarget | null;
      transparencyRenderTargetDWTrue: THREE.WebGLRenderTarget | null;
    };
    self.firstFrame();
    self.width = Math.max(1, Math.floor(width));
    self.height = Math.max(1, Math.floor(height));
    const internalW = self.configuration.halfRes ? Math.max(1, Math.floor(self.width / 2)) : self.width;
    const internalH = self.configuration.halfRes ? Math.max(1, Math.floor(self.height / 2)) : self.height;
    self.writeTargetInternal.setSize(internalW, internalH);
    self.readTargetInternal.setSize(internalW, internalH);
    if (self.configuration.accumulate) {
      self.accumulationRenderTarget.setSize(internalW, internalH);
    } else if (
      self.accumulationRenderTarget.width !== 1 ||
      self.accumulationRenderTarget.height !== 1
    ) {
      self.accumulationRenderTarget.setSize(1, 1);
      self.accumulationRenderTarget.dispose();
    }
    if (self.configuration.halfRes && self.depthDownsampleTarget) {
      self.depthDownsampleTarget.setSize(internalW, internalH);
    }
    if (self.configuration.transparencyAware) {
      self.transparencyRenderTargetDWFalse?.setSize(self.width, self.height);
      const dwTrue = self.transparencyRenderTargetDWTrue;
      if (dwTrue && (dwTrue.width !== self.width || dwTrue.height !== self.height)) {
        dwTrue.depthTexture?.dispose();
        dwTrue.depthTexture = new THREE.DepthTexture(self.width, self.height, THREE.UnsignedIntType);
        dwTrue.setSize(self.width, self.height);
      }
    }
  }

  override render(
    renderer: THREE.WebGLRenderer,
    inputBuffer: THREE.WebGLRenderTarget,
    outputBuffer: THREE.WebGLRenderTarget | null,
  ): void {
    const self = this as unknown as {
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera & { isOrthographicCamera?: boolean };
      width: number;
      height: number;
      frame: number;
      needsFrame: boolean;
      debugMode: boolean;
      autosetGamma: boolean;
      renderToScreen: boolean;
      depthTexture: THREE.Texture | null;
      samples: THREE.Vector3[];
      samplesDenoise: THREE.Vector2[];
      bluenoise: THREE.DataTexture;
      lastViewMatrix: THREE.Matrix4;
      lastProjectionMatrix: THREE.Matrix4;
      _r: THREE.Vector2;
      _c: THREE.Color;
      configuration: {
        aoSamples: number;
        aoRadius: number;
        aoTones: number;
        distanceFalloff: number;
        denoiseSamples: number;
        denoiseRadius: number;
        denoiseIterations: number;
        intensity: number;
        renderMode: number;
        color: THREE.Color;
        colorMultiply: boolean;
        gammaCorrection: boolean;
        halfRes: boolean;
        screenSpaceRadius: boolean;
        accumulate: boolean;
        transparencyAware: boolean;
        depthBufferType: number;
        biasOffset: number;
        biasMultiplier: number;
      };
      writeTargetInternal: THREE.WebGLRenderTarget;
      readTargetInternal: THREE.WebGLRenderTarget;
      accumulationRenderTarget: THREE.WebGLRenderTarget;
      depthDownsampleTarget: { textures: THREE.Texture[] } | null;
      transparencyRenderTargetDWFalse: THREE.WebGLRenderTarget | null;
      transparencyRenderTargetDWTrue: THREE.WebGLRenderTarget | null;
      depthDownsampleQuad: { material: THREE.ShaderMaterial; render: (r: THREE.WebGLRenderer) => void } | null;
      effectShaderQuad: { material: THREE.ShaderMaterial; render: (r: THREE.WebGLRenderer) => void };
      poissonBlurQuad: { material: THREE.ShaderMaterial; render: (r: THREE.WebGLRenderer) => void };
      standardDenoiseMaterial: THREE.ShaderMaterial;
      neuralDenoiseMaterial: THREE.ShaderMaterial | null;
      accumulationQuad: { material: THREE.ShaderMaterial; render: (r: THREE.WebGLRenderer) => void };
      effectCompositerQuad: { material: THREE.ShaderMaterial; render: (r: THREE.WebGLRenderer) => void };
      configureAOPass: (depthBufferType: number, ortho: boolean) => void;
      configureDenoisePass: (depthBufferType: number, ortho: boolean) => void;
      configureEffectCompositer: (depthBufferType: number, ortho: boolean) => void;
      detectTransparency: () => void;
      renderTransparency: (r: THREE.WebGLRenderer) => void;
      shouldUseNeuralDenoise: () => boolean;
    };

    const xrEnabled = renderer.xr.enabled;
    renderer.xr.enabled = false;
    try {
      const caps = renderer.capabilities as {
        reversedDepthBuffer?: boolean;
        reverseDepthBuffer?: boolean;
        logarithmicDepthBuffer?: boolean;
      };
      const rendererUsesReverseDepth =
        caps.reversedDepthBuffer === true || caps.reverseDepthBuffer === true;
      const rendererDepthType = rendererUsesReverseDepth
        ? N8AO_DEPTH_TYPE_REVERSE
        : caps.logarithmicDepthBuffer
          ? N8AO_DEPTH_TYPE_LOG
          : N8AO_DEPTH_TYPE_DEFAULT;
      const isOrtho = Boolean(self.camera.isOrthographicCamera);
      if (self.configuration.depthBufferType !== rendererDepthType) {
        self.configuration.depthBufferType = rendererDepthType;
        self.configureAOPass(rendererDepthType, isOrtho);
        self.configureDenoisePass(rendererDepthType, isOrtho);
        self.configureEffectCompositer(rendererDepthType, isOrtho);
      }
      self.detectTransparency();
      self.camera.updateMatrixWorld();

      const accumulate = self.configuration.accumulate;
      if (
        accumulate &&
        self.lastViewMatrix.equals(self.camera.matrixWorldInverse) &&
        self.lastProjectionMatrix.equals(self.camera.projectionMatrix) &&
        !self.needsFrame
      ) {
        self.frame++;
      } else {
        if (accumulate) {
          const internalW = self.configuration.halfRes
            ? Math.max(1, Math.floor(self.width / 2))
            : self.width;
          const internalH = self.configuration.halfRes
            ? Math.max(1, Math.floor(self.height / 2))
            : self.height;
          if (
            self.accumulationRenderTarget.width !== internalW ||
            self.accumulationRenderTarget.height !== internalH
          ) {
            self.accumulationRenderTarget.setSize(internalW, internalH);
          }
          renderer.setRenderTarget(self.accumulationRenderTarget);
          renderer.clear(true, true, true);
        }
        self.frame = 0;
        self.needsFrame = false;
      }
      self.lastViewMatrix.copy(self.camera.matrixWorldInverse);
      self.lastProjectionMatrix.copy(self.camera.projectionMatrix);

      const effects = this.masksEffectsOnly ? unshadedRoots(self.scene) : null;
      if (effects?.length && !self.configuration.transparencyAware)
        self.configuration.transparencyAware = true;
      if (self.configuration.transparencyAware) {
        if (effects) this.renderEffectMask(renderer, effects);
        else self.renderTransparency(renderer);
      }
      self._r.set(self.width, self.height);
      let trueRadius = self.configuration.aoRadius;
      if (self.configuration.halfRes && self.configuration.screenSpaceRadius) trueRadius *= 0.5;

      const internalRes = self.configuration.halfRes
        ? this._tmpHalfRes.copy(self._r).multiplyScalar(0.5).floor()
        : self._r;
      const camPos = self.camera.getWorldPosition(this._tmpCamPos);
      const nowSec = performance.now() / 1000;

      if (self.frame < 1024 / self.configuration.aoSamples) {
        if (self.configuration.halfRes && self.depthDownsampleTarget && self.depthDownsampleQuad) {
          renderer.setRenderTarget(self.depthDownsampleTarget as unknown as THREE.WebGLRenderTarget);
          const du = self.depthDownsampleQuad.material.uniforms;
          du.sceneDepth.value = self.depthTexture;
          du.resolution.value = self._r;
          du.near.value = self.camera.near;
          du.far.value = self.camera.far;
          du.projectionMatrixInv.value = self.camera.projectionMatrixInverse;
          du.viewMatrixInv.value = self.camera.matrixWorld;
          du.logDepth.value = self.configuration.depthBufferType === N8AO_DEPTH_TYPE_LOG;
          du.ortho.value = isOrtho;
          self.depthDownsampleQuad.render(renderer);
        }

        const eu = self.effectShaderQuad.material.uniforms;
        this._tmpProjView.multiplyMatrices(
          self.camera.projectionMatrix,
          self.camera.matrixWorldInverse,
        );
        this._tmpBias.set(self.configuration.biasOffset, self.configuration.biasMultiplier);
        eu.sceneDiffuse.value = inputBuffer.texture;
        eu.sceneDepth.value =
          self.configuration.halfRes && self.depthDownsampleTarget
            ? self.depthDownsampleTarget.textures[0]
            : self.depthTexture;
        eu.sceneNormal.value =
          self.configuration.halfRes && self.depthDownsampleTarget
            ? self.depthDownsampleTarget.textures[1]
            : null;
        eu.projMat.value = self.camera.projectionMatrix;
        eu.viewMat.value = self.camera.matrixWorldInverse;
        eu.projViewMat.value = this._tmpProjView;
        eu.projectionMatrixInv.value = self.camera.projectionMatrixInverse;
        eu.viewMatrixInv.value = self.camera.matrixWorld;
        eu.cameraPos.value = camPos;
        eu.biasAdjustment.value = this._tmpBias;
        eu.resolution.value = internalRes;
        eu.time.value = nowSec;
        eu.samples.value = self.samples;
        eu.bluenoise.value = self.bluenoise;
        eu.radius.value = trueRadius;
        eu.distanceFalloff.value = self.configuration.distanceFalloff;
        eu.near.value = self.camera.near;
        eu.far.value = self.camera.far;
        eu.ortho.value = isOrtho;
        eu.screenSpaceRadius.value = self.configuration.screenSpaceRadius;
        eu.frame.value = self.frame;

        renderer.setRenderTarget(self.writeTargetInternal);
        self.effectShaderQuad.render(renderer);

        const useNeuralDenoise = self.shouldUseNeuralDenoise();
        for (let i = 0; i < self.configuration.denoiseIterations; i++) {
          [self.writeTargetInternal, self.readTargetInternal] = [
            self.readTargetInternal,
            self.writeTargetInternal,
          ];
          self.poissonBlurQuad.material =
            useNeuralDenoise && i === 1 && self.neuralDenoiseMaterial
              ? self.neuralDenoiseMaterial
              : self.standardDenoiseMaterial;
          const pu = self.poissonBlurQuad.material.uniforms;
          pu.tDiffuse.value = self.readTargetInternal.texture;
          pu.sceneDepth.value =
            self.configuration.halfRes && self.depthDownsampleTarget
              ? self.depthDownsampleTarget.textures[0]
              : self.depthTexture;
          pu.projMat.value = self.camera.projectionMatrix;
          pu.viewMat.value = self.camera.matrixWorldInverse;
          pu.projectionMatrixInv.value = self.camera.projectionMatrixInverse;
          pu.viewMatrixInv.value = self.camera.matrixWorld;
          pu.cameraPos.value = camPos;
          pu.resolution.value = internalRes;
          pu.time.value = nowSec;
          pu.blueNoise.value = self.bluenoise;
          pu.radius.value =
            self.configuration.denoiseRadius * (self.configuration.halfRes ? 0.5 : 1);
          pu.worldRadius.value = trueRadius;
          pu.distanceFalloff.value = self.configuration.distanceFalloff;
          pu.index.value = i;
          pu.poissonDisk.value = self.samplesDenoise;
          pu.near.value = self.camera.near;
          pu.far.value = self.camera.far;
          pu.screenSpaceRadius.value = self.configuration.screenSpaceRadius;
          renderer.setRenderTarget(self.writeTargetInternal);
          self.poissonBlurQuad.render(renderer);
        }

        if (accumulate) {
          renderer.setRenderTarget(self.accumulationRenderTarget);
          const oldAutoClear = renderer.autoClear;
          renderer.autoClear = false;
          try {
            self.accumulationQuad.material.uniforms.tDiffuse.value =
              self.writeTargetInternal.texture;
            self.accumulationQuad.material.uniforms.frame.value = self.frame;
            self.accumulationQuad.render(renderer);
          } finally {
            renderer.autoClear = oldAutoClear;
          }
        }
      }

      const cu = self.effectCompositerQuad.material.uniforms;
      if (self.configuration.transparencyAware) {
        cu.transparencyDWFalse.value = self.transparencyRenderTargetDWFalse?.texture ?? null;
        cu.transparencyDWTrue.value = self.transparencyRenderTargetDWTrue?.texture ?? null;
        cu.transparencyDWTrueDepth.value =
          self.transparencyRenderTargetDWTrue?.depthTexture ?? null;
        cu.transparencyAware.value = true;
      }
      cu.sceneDiffuse.value = inputBuffer.texture;
      cu.sceneDepth.value = self.depthTexture;
      cu.aoTones.value = self.configuration.aoTones;
      cu.near.value = self.camera.near;
      cu.far.value = self.camera.far;
      cu.projectionMatrixInv.value = self.camera.projectionMatrixInverse;
      cu.ortho.value = isOrtho;
      cu.downsampledDepth.value =
        self.configuration.halfRes && self.depthDownsampleTarget
          ? self.depthDownsampleTarget.textures[0]
          : self.depthTexture;
      cu.resolution.value = self._r;
      cu.blueNoise.value = self.bluenoise;
      cu.intensity.value = self.configuration.intensity;
      cu.renderMode.value = self.configuration.renderMode;
      cu.screenSpaceRadius.value = self.configuration.screenSpaceRadius;
      cu.radius.value = trueRadius;
      cu.distanceFalloff.value = self.configuration.distanceFalloff;
      cu.gammaCorrection.value = self.autosetGamma
        ? self.renderToScreen
        : self.configuration.gammaCorrection;
      cu.tDiffuse.value = accumulate
        ? self.accumulationRenderTarget.texture
        : self.writeTargetInternal.texture;
      cu.color.value = self._c.copy(self.configuration.color).convertSRGBToLinear();
      cu.colorMultiply.value = self.configuration.colorMultiply;
      cu.fog.value = Boolean(self.scene.fog);
      if (self.scene.fog) {
        if ((self.scene.fog as THREE.Fog).isFog) {
          const f = self.scene.fog as THREE.Fog;
          cu.fogExp.value = false;
          cu.fogNear.value = f.near;
          cu.fogFar.value = f.far;
        } else if ((self.scene.fog as THREE.FogExp2).isFogExp2) {
          const f = self.scene.fog as THREE.FogExp2;
          cu.fogExp.value = true;
          cu.fogDensity.value = f.density;
        }
      }

      self.effectCompositerQuad.material.depthTest = false;
      self.effectCompositerQuad.material.depthWrite = false;
      renderer.setRenderTarget(self.renderToScreen ? null : outputBuffer);
      self.effectCompositerQuad.render(renderer);
    } finally {
      renderer.xr.enabled = xrEnabled;
    }
  }
}

export class LeanEffectComposer extends EffectComposer {
  private postScratchBuffer: THREE.WebGLRenderTarget | null = null;
  private renderedBuffer: THREE.WebGLRenderTarget;

  constructor(
    renderer?: THREE.WebGLRenderer,
    options?: ConstructorParameters<typeof EffectComposer>[1],
  ) {
    super(renderer, options);
    this.renderedBuffer = this.inputBuffer;
    this.inputBuffer.resolveDepthBuffer = true;
    this.inputBuffer.storeMultisampledDepthBuffer = false;
    this.stripNonSceneBuffer(this.outputBuffer);
  }

  get lastOutputBuffer(): THREE.WebGLRenderTarget {
    return this.renderedBuffer;
  }

  private stripNonSceneBuffer(buf: THREE.WebGLRenderTarget): void {
    let dirty = false;
    if (buf.samples !== 0) {
      buf.samples = 0;
      dirty = true;
    }
    if (buf.depthBuffer) {
      buf.depthBuffer = false;
      dirty = true;
    }
    if (buf.stencilBuffer) {
      buf.stencilBuffer = false;
      dirty = true;
    }
    if (buf.depthTexture) {
      buf.depthTexture.dispose();
      buf.depthTexture = null;
      dirty = true;
    }
    if (dirty) buf.dispose();
  }

  private ensurePostScratchBuffer(): THREE.WebGLRenderTarget {
    if (this.postScratchBuffer === null) {
      const target = new THREE.WebGLRenderTarget(
        Math.max(1, this.outputBuffer.width),
        Math.max(1, this.outputBuffer.height),
        {
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          samples: 0,
          depthBuffer: false,
          stencilBuffer: false,
          type: this.outputBuffer.texture.type,
        },
      );
      target.texture.colorSpace = this.outputBuffer.texture.colorSpace;
      target.texture.name = "LeanEffectComposer.PostScratch";
      target.texture.generateMipmaps = false;
      this.postScratchBuffer = target;
    } else if (
      this.postScratchBuffer.width !== this.outputBuffer.width ||
      this.postScratchBuffer.height !== this.outputBuffer.height
    ) {
      this.postScratchBuffer.setSize(this.outputBuffer.width, this.outputBuffer.height);
    }
    return this.postScratchBuffer;
  }

  override get multisampling(): number {
    return super.multisampling;
  }

  override set multisampling(value: number) {
    super.multisampling = value;
    if (this.outputBuffer && this.outputBuffer.samples !== 0) {
      this.outputBuffer.samples = 0;
      this.outputBuffer.dispose();
    }
  }

  get stableDepthTexture(): THREE.DepthTexture | null {
    return this.inputBuffer.depthTexture;
  }

  createDepthTexture(): void {
    if (this.inputBuffer.depthTexture !== null) return;
    const depthTexture = new THREE.DepthTexture(this.inputBuffer.width, this.inputBuffer.height);
    depthTexture.name = "LeanEffectComposer.InputDepth";
    if (this.inputBuffer.stencilBuffer) {
      depthTexture.format = THREE.DepthStencilFormat;
      depthTexture.type = THREE.UnsignedInt248Type;
    } else {
      depthTexture.type = THREE.FloatType;
    }
    this.inputBuffer.depthTexture = depthTexture;
    this.inputBuffer.resolveDepthBuffer = true;
    this.inputBuffer.storeMultisampledDepthBuffer = false;
    this.inputBuffer.dispose();
  }

  deleteDepthTexture(): void {
    const depthTex = this.inputBuffer.depthTexture;
    if (depthTex !== null) {
      for (const pass of this.passes) {
        if (pass.getDepthTexture() === depthTex) {
          pass.setDepthTexture(null as unknown as THREE.Texture);
        }
      }
      depthTex.dispose();
      this.inputBuffer.depthTexture = null;
      this.inputBuffer.dispose();
    }
    if (this.outputBuffer.depthTexture !== null) {
      this.outputBuffer.depthTexture.dispose();
      this.outputBuffer.depthTexture = null;
    }
  }

  override addPass(pass: Pass, index?: number): void {
    const passes = this.passes;
    const renderer = this.getRenderer();
    const drawingBufferSize = renderer.getDrawingBufferSize(new THREE.Vector2());
    const alpha = Boolean(renderer.getContext().getContextAttributes()?.alpha);
    const frameBufferType = this.inputBuffer.texture.type;
    (pass as unknown as { renderer: THREE.WebGLRenderer }).renderer = renderer;
    pass.setSize(drawingBufferSize.width, drawingBufferSize.height);
    pass.initialize(renderer, alpha, frameBufferType);
    if (this.autoRenderToScreen) {
      if (passes.length > 0) {
        passes[passes.length - 1]!.renderToScreen = false;
      }
      if (pass.renderToScreen) {
        this.autoRenderToScreen = false;
      }
    }
    if (index !== undefined) {
      passes.splice(index, 0, pass);
    } else {
      passes.push(pass);
    }
    if (this.autoRenderToScreen) {
      passes[passes.length - 1]!.renderToScreen = true;
    }
    if (pass.needsDepthTexture || this.stableDepthTexture !== null) {
      if (this.stableDepthTexture === null) {
        this.createDepthTexture();
        for (const existingPass of passes) {
          existingPass.setDepthTexture(this.stableDepthTexture!);
        }
      } else {
        pass.setDepthTexture(this.stableDepthTexture);
      }
    }
  }

  override render(deltaTime?: number): void {
    const renderer = this.getRenderer();
    const copyPass = (this as unknown as { copyPass: Pass }).copyPass;
    let readBuffer: THREE.WebGLRenderTarget = this.inputBuffer;
    let writeBuffer: THREE.WebGLRenderTarget | null = this.outputBuffer;
    let stencilTest = false;

    if (deltaTime === undefined) {
      const timer = this.getTimer();
      timer.update();
      deltaTime = timer.getDelta();
    }

    for (const pass of this.passes) {
      if (!pass.enabled) continue;

      const willSkipWrite =
        pass.renderToScreen ||
        (pass instanceof SkinSSSPass
          ? pass.strength <= 0
          : pass instanceof VolumetricFogPass
            ? pass.intensity <= 0 || pass.density <= 0
            : !pass.needsSwap);
      let targetBuffer: THREE.WebGLRenderTarget;
      if (writeBuffer !== null) {
        targetBuffer = writeBuffer;
      } else if (willSkipWrite) {
        targetBuffer = this.outputBuffer;
      } else {
        targetBuffer = this.ensurePostScratchBuffer();
        writeBuffer = targetBuffer;
      }

      pass.render(renderer, readBuffer, targetBuffer, deltaTime, stencilTest);

      if (pass.needsSwap && !pass.renderToScreen) {
        if (stencilTest) {
          copyPass.renderToScreen = pass.renderToScreen;
          const context = renderer.getContext();
          const stencil = renderer.state.buffers.stencil;
          stencil.setFunc(context.NOTEQUAL, 1, 0xffffffff);
          copyPass.render(renderer, readBuffer, targetBuffer, deltaTime, stencilTest);
          stencil.setFunc(context.EQUAL, 1, 0xffffffff);
        }
        if (readBuffer === this.inputBuffer) {
          readBuffer = targetBuffer;
          writeBuffer = null;
        } else {
          const prevRead = readBuffer;
          readBuffer = targetBuffer;
          writeBuffer = prevRead;
        }
      }

      if (pass instanceof MaskPass) {
        stencilTest = true;
      } else if (pass instanceof ClearMaskPass) {
        stencilTest = false;
      }
    }
    this.renderedBuffer = readBuffer;
  }

  override setSize(width: number, height: number, updateStyle?: boolean): void {
    super.setSize(width, height, updateStyle);
    if (this.postScratchBuffer) {
      this.postScratchBuffer.setSize(this.outputBuffer.width, this.outputBuffer.height);
    }
  }

  override dispose(): void {
    if (this.postScratchBuffer) {
      this.postScratchBuffer.dispose();
      this.postScratchBuffer = null;
    }
    this.renderedBuffer = this.inputBuffer;
    super.dispose();
  }
}

function disposeN8AO(pass: N8AOPostPass | null): void {
  if (!pass) return;
  const internals = pass as unknown as N8AOInternals;
  const targets: (RenderTargetLike | null | undefined)[] = [
    internals.writeTargetInternal,
    internals.readTargetInternal,
    internals.outputTargetInternal,
    internals.accumulationRenderTarget,
    internals.depthDownsampleTarget,
    internals.transparencyRenderTargetDWFalse,
    internals.transparencyRenderTargetDWTrue,
  ];
  for (const rt of targets) {
    rt?.depthTexture?.dispose?.();
    rt?.dispose?.();
  }
  const resources: (DisposableLike | null | undefined)[] = [
    internals.bluenoise,
    internals.standardDenoiseMaterial,
    internals.neuralDenoiseMaterial,
  ];
  for (const res of resources) res?.dispose?.();
  const quads: (QuadLike | null | undefined)[] = [
    internals.depthDownsampleQuad,
    internals.depthCopyPass,
    internals.effectShaderQuad,
    internals.poissonBlurQuad,
    internals.effectCompositerQuad,
    internals.copyQuad,
    internals.accumulationQuad,
  ];
  for (const quad of quads) quad?.material?.dispose?.();
  pass.dispose();
}

export interface PostPipelineOptions extends PostConfigOptions {
  width?: number;
  height?: number;
  godraysLight?: THREE.Light | null;
  godraysOptions?: GodraysOptions & { enabled?: boolean };
  lensDirtTexture?: THREE.Texture | null;
  skinMaskTexture?: THREE.Texture | null;
  afterToneMap?: Effect[];
}

export interface PostSyncCameraOptions {
  aoEnabled?: boolean;
}

export type PostPreRenderHook = (
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
) => void;

export interface PostRenderOptions extends PostSyncCameraOptions {
  deltaTime?: number;
  clear?: boolean;
  time?: number;
  beforeRender?: PostPreRenderHook;
}

export interface PostPipeline {
  composer: EffectComposer;
  readonly ao: N8AOPostPass | null;
  dof: ReturnType<typeof makeDof> | null;
  godrays: GodraysHandle | null;
  nanScrub: NanScrubEffect | null;
  contactShadow: ContactShadowEffect | null;
  bloom: BloomEffect | null;
  physicalHalation: PhysicalHalationEffect | null;
  lensFlare: LensFlareEffect | null;
  anamorphicStreak: AnamorphicStreakEffect | null;
  agxToneMapping: AgxCdlToneMappingEffect | null;
  casSharpen: SharpenEffect | null;
  heatHaze: HeatHazeEffect | null;
  rainGlass: RainGlassEffect | null;
  skinSSS: SkinSSSPass | null;
  volumetricFog: VolumetricFogPass | null;
  tone: HueSaturationEffect;
  vignette: VignetteEffect | null;
  opticalFinish: OpticalFinishEffect | null;
  falseColor: FalseColorEffect;
  adjust: ReturnType<typeof makeAdjustments>;
  layerAdjust: ReturnType<typeof makeLayerAdjustments>;
  config: ResolvedPostConfig;
  setExposure: (exposure: number) => void;
  setContactShadowSun: (
    dir: THREE.Vector3 | readonly [number, number, number] | THREE.Light | null,
  ) => void;
  setTime: (t: number) => void;
  setOpticalTime: (t: number) => void;
  syncCameraFov: (cam: THREE.Camera) => void;
  setDebugMode: (mode: LookdevDebugMode) => void;
  getDebugMode: () => LookdevDebugMode;
  setFalseColor: (enabled: boolean) => void;
  isFalseColorEnabled: () => boolean;
  syncCamera: (cam: THREE.Camera, opts?: PostSyncCameraOptions) => void;
  addPreRender: (hook: PostPreRenderHook) => () => void;
  render: (cam?: THREE.Camera, opts?: PostRenderOptions) => void;
  setSize: (w: number, h: number) => void;
  dispose: () => void;
}

export function createPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  perspectiveCamera: THREE.Camera,
  opts: PostPipelineOptions = {},
): PostPipeline {
  const config = resolvePostConfig(opts);
  const rendererSize = renderer.getSize(new THREE.Vector2());
  const initialW = opts.width ?? Math.max(1, Math.floor(rendererSize.x));
  const initialH = opts.height ?? Math.max(1, Math.floor(rendererSize.y));

  const composer = new LeanEffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    multisampling:
      opts.multisampling === undefined && config.draft && config.smaa ? 0 : config.multisampling,
  });
  if (opts.width !== undefined || opts.height !== undefined) {
    composer.setSize(initialW, initialH, false);
  }
  const renderPass = new RenderPass(scene, perspectiveCamera);
  composer.addPass(renderPass);

  const dbSize = new THREE.Vector2();
  const makeAO = (cam: THREE.Camera, aoCfg: AOConfig): N8AOPostPass => {
    const isOrtho = Boolean((cam as THREE.OrthographicCamera).isOrthographicCamera);
    renderer.getDrawingBufferSize(dbSize);
    const pass = new LeanN8AOPostPass(scene, cam, Math.max(1, dbSize.x), Math.max(1, dbSize.y));
    const qualityMode = aoCfg.qualityMode ?? (config.draft ? "Medium" : "High");
    pass.setQualityMode(qualityMode);
    pass.configuration.aoRadius = aoCfg.aoRadius;
    pass.configuration.distanceFalloff = aoCfg.distanceFalloff;
    pass.configuration.intensity = aoCfg.intensity;
    if (aoCfg.color !== undefined) {
      pass.configuration.color = new THREE.Color(aoCfg.color).convertLinearToSRGB();
    }
    const wantsHalfRes = aoCfg.halfRes ?? (config.draft && !qualityMode.startsWith("Neural-"));
    if (wantsHalfRes !== pass.configuration.halfRes) {
      pass.configuration.halfRes = wantsHalfRes;
    } else if (isOrtho) {
      (pass as unknown as N8AOInternals).configureEffectCompositer?.(
        pass.configuration.depthBufferType,
        true,
      );
    }
    pass.masksEffectsOnly = aoCfg.transparencyAware === undefined;
    const wantsTransparencyAware = aoCfg.transparencyAware === true;
    (pass as unknown as { autoDetectTransparency: boolean }).autoDetectTransparency = false;
    if (pass.configuration.transparencyAware !== wantsTransparencyAware) {
      pass.configuration.transparencyAware = wantsTransparencyAware;
    }
    return pass;
  };

  let aoPass: N8AOPostPass | null = null;
  let isCurrentOrtho = Boolean((perspectiveCamera as THREE.OrthographicCamera).isOrthographicCamera);
  let aoIsOrtho = isCurrentOrtho;

  if (config.ao !== false) {
    aoPass = makeAO(perspectiveCamera, config.ao);
    composer.addPass(aoPass);
  }

  const nanScrub =
    config.nanScrub === false ? null : new NanScrubEffect({ maxRadiance: config.nanScrub });
  const contactShadow =
    config.contactShadow === false ? null : new ContactShadowEffect(config.contactShadow);
  if (contactShadow) {
    contactShadow.syncCamera(perspectiveCamera);
    contactShadow.maskSource = () =>
      aoPass?.enabled && aoPass.configuration.transparencyAware
        ? (aoPass.transparencyRenderTargetDWFalse?.texture ?? null)
        : null;
  }
  const splitContactShadow = Boolean(
    contactShadow &&
      nanScrub &&
      config.nanScrub !== false &&
      config.nanScrub < DEFAULT_NAN_SCRUB_MAX_RADIANCE,
  );
  const preSurfaceEffects: Effect[] = [];
  if (config.smaa) preSurfaceEffects.push(new SMAAEffect());
  if (nanScrub) preSurfaceEffects.push(nanScrub);
  if (contactShadow && !splitContactShadow) preSurfaceEffects.push(contactShadow);
  if (preSurfaceEffects.length > 0) {
    composer.addPass(new EffectPass(perspectiveCamera, ...preSurfaceEffects));
  }
  if (contactShadow && splitContactShadow) {
    composer.addPass(new EffectPass(perspectiveCamera, contactShadow));
  }

  const explicitSkinFovDeg =
    typeof opts.skinSSS === "object" && opts.skinSSS !== null ? opts.skinSSS.fovDeg : undefined;
  const skinSSS =
    config.skinSSS === false
      ? null
      : new SkinSSSPass(perspectiveCamera, {
          strength: config.skinSSS.strength,
          width: config.skinSSS.width,
          depthFalloff: config.skinSSS.depthFalloff,
          ...(explicitSkinFovDeg !== undefined ? { fovDeg: explicitSkinFovDeg } : {}),
          maskTexture: opts.skinMaskTexture ?? null,
        });
  if (skinSSS) composer.addPass(skinSSS);

  const volumetricFog =
    config.volumetricFog === false
      ? null
      : new VolumetricFogPass(perspectiveCamera, config.volumetricFog);
  if (volumetricFog) composer.addPass(volumetricFog);

  const rawDof = config.dof ? makeDof(composer, perspectiveCamera, { draft: config.draft }) : null;

  let composerCamera: THREE.Camera = perspectiveCamera;
  let dofCamera: THREE.Camera = perspectiveCamera;
  let dofNear = (perspectiveCamera as THREE.PerspectiveCamera).near ?? Number.NaN;
  let dofFar = (perspectiveCamera as THREE.PerspectiveCamera).far ?? Number.NaN;

  const syncDofIfNeeded = (cam: THREE.Camera, force = false) => {
    if (!rawDof) return;
    const camNear = (cam as THREE.PerspectiveCamera).near ?? Number.NaN;
    const camFar = (cam as THREE.PerspectiveCamera).far ?? Number.NaN;
    if (force || cam !== dofCamera || camNear !== dofNear || camFar !== dofFar) {
      syncDofCamera(rawDof.effect, cam);
      dofCamera = cam;
      dofNear = camNear;
      dofFar = camFar;
    }
  };

  const dof: ReturnType<typeof makeDof> | null = rawDof
    ? {
        pass: rawDof.pass,
        effect: rawDof.effect,
        update(dofOpts) {
          if ((rawDof.effect as unknown as { camera?: THREE.Camera }).camera !== composerCamera) {
            syncDofIfNeeded(composerCamera);
          }
          const enabled = rawDof.update(dofOpts);
          if (enabled) syncDofIfNeeded(composerCamera);
          return enabled;
        },
        dispose: rawDof.dispose,
      }
    : null;

  const bloom =
    config.bloom === false
      ? null
      : new BloomEffect({
          blendFunction: BlendFunction.ADD,
          intensity: config.bloom.intensity,
          luminanceThreshold: config.bloom.luminanceThreshold,
          luminanceSmoothing: config.bloom.luminanceSmoothing,
          mipmapBlur: config.bloom.mipmapBlur,
          ...(config.bloom.radius !== undefined ? { radius: config.bloom.radius } : {}),
        });
  const physicalHalation =
    config.physicalHalation === false ? null : new PhysicalHalationEffect(config.physicalHalation);
  const lensFlare =
    config.lensFlare === false
      ? null
      : new LensFlareEffect({
          ...config.lensFlare,
          lensDirtTexture: opts.lensDirtTexture ?? null,
        });
  const anamorphicStreak =
    config.anamorphicStreak === false ? null : new AnamorphicStreakEffect(config.anamorphicStreak);
  const tone = new HueSaturationEffect({ saturation: config.saturation });
  const vignette =
    config.vignette === false
      ? null
      : new VignetteEffect({
          offset: config.vignette.offset,
          darkness: config.vignette.darkness,
        });
  const autoSyncOpticalFov = !(
    opts.opticalFinish &&
    typeof opts.opticalFinish === "object" &&
    opts.opticalFinish.fovDeg !== undefined
  );
  const opticalFinish =
    config.opticalFinish === false ? null : new OpticalFinishEffect(config.opticalFinish);
  if (opticalFinish && autoSyncOpticalFov) {
    opticalFinish.syncCameraFov(perspectiveCamera);
  }
  const opticalIsConv = Boolean(
    opticalFinish && (opticalFinish.getAttributes() & EffectAttribute.CONVOLUTION) !== 0,
  );
  const agxToneMapping =
    config.toneMapping === "agx"
      ? new AgxCdlToneMappingEffect({ look: config.agxLook, name: "ToneMappingEffect" })
      : null;
  const toneMapping: Effect =
    agxToneMapping ?? new ToneMappingEffect({ mode: toneMappingMode(config.toneMapping) });
  const casSharpen =
    config.casSharpen === false ? null : new SharpenEffect(config.casSharpen);
  const heatHaze = config.heatHaze === false ? null : new HeatHazeEffect(config.heatHaze);
  const rainGlass = config.rainGlass === false ? null : new RainGlassEffect(config.rainGlass);
  const falseColor = new FalseColorEffect(false);
  let falseColorPass: EffectPass | null = null;
  const dither = config.dither > 0 ? new DitherEffect(config.dither) : null;
  const postToneMapEffects: Effect[] = [];
  if (casSharpen) postToneMapEffects.push(casSharpen);
  if (heatHaze) postToneMapEffects.push(heatHaze);
  if (rainGlass) postToneMapEffects.push(rainGlass);
  if (opts.afterToneMap) postToneMapEffects.push(...opts.afterToneMap);
  const hasAfterToneMap = postToneMapEffects.length > 0;

  let firstPreTonePass: EffectPass | null = null;
  if (opticalFinish && opticalIsConv) {
    const preOpticalEffects: Effect[] = [];
    if (bloom) preOpticalEffects.push(bloom);
    if (physicalHalation) preOpticalEffects.push(physicalHalation);
    if (lensFlare) preOpticalEffects.push(lensFlare);
    if (anamorphicStreak) preOpticalEffects.push(anamorphicStreak);
    if (vignette) preOpticalEffects.push(vignette);
    if (preOpticalEffects.length > 0) {
      firstPreTonePass = new EffectPass(perspectiveCamera, ...preOpticalEffects);
      composer.addPass(firstPreTonePass);
    }
    const opticalPass = new EffectPass(perspectiveCamera, opticalFinish);
    if (!firstPreTonePass) firstPreTonePass = opticalPass;
    composer.addPass(opticalPass);
  }

  const mainEffects = buildMainPassEffects({
    bloom: opticalIsConv ? null : bloom,
    physicalHalation: opticalIsConv ? null : physicalHalation,
    lensFlare: opticalIsConv ? null : lensFlare,
    anamorphicStreak: opticalIsConv ? null : anamorphicStreak,
    vignette: opticalIsConv ? null : vignette,
    opticalFinish: opticalIsConv ? null : opticalFinish,
    toneMapping,
    tone,
    dither,
    hasAfterToneMap,
  });
  const mainPass = new EffectPass(perspectiveCamera, ...mainEffects);
  composer.addPass(mainPass);

  type GodraysLifecycle =
    | { kind: "unsupported" }
    | { kind: "pending"; pendingState: { state: GodraysState; fallbackColor?: string } | null }
    | {
        kind: "active";
        handle: GodraysHandle;
        wanted: boolean;
        camera: THREE.PerspectiveCamera;
        near: number;
        far: number;
      }
    | { kind: "disposed" };

  const godraysLight = opts.godraysLight ?? null;
  const godraysLightCapable = Boolean(
    godraysLight &&
      ((godraysLight as THREE.DirectionalLight).isDirectionalLight ||
        (godraysLight as THREE.PointLight).isPointLight) &&
      (godraysLight as THREE.DirectionalLight).shadow,
  );
  let godraysLifecycle: GodraysLifecycle = godraysLightCapable
    ? { kind: "pending", pendingState: null }
    : { kind: "unsupported" };

  const ensureGodrays = (cam: THREE.Camera): boolean => {
    if (godraysLifecycle.kind !== "pending" || !godraysLight) return false;
    if (!(cam as THREE.PerspectiveCamera).isPerspectiveCamera) return false;
    const perspCam = cam as THREE.PerspectiveCamera;
    const created = createGodraysPass(godraysLight, perspCam, {
      enabled: false,
      ...opts.godraysOptions,
    });
    if (!created.supported || !created.pass) {
      godraysLifecycle = { kind: "unsupported" };
      return false;
    }
    const mainIdx = composer.passes.indexOf(firstPreTonePass ?? mainPass);
    if (mainIdx >= 0) composer.addPass(created.pass, mainIdx);
    else composer.addPass(created.pass);
    const pendingState = godraysLifecycle.pendingState;
    if (pendingState) {
      created.update(pendingState.state, pendingState.fallbackColor);
    }
    godraysLifecycle = {
      kind: "active",
      handle: created,
      wanted: Boolean(created.pass.enabled),
      camera: perspCam,
      near: perspCam.near,
      far: perspCam.far,
    };
    return true;
  };

  if (opts.godraysOptions?.enabled === true) {
    ensureGodrays(perspectiveCamera);
  }

  const godrays: GodraysHandle | null = godraysLight
    ? {
        get supported() {
          if (godraysLifecycle.kind === "active") return godraysLifecycle.handle.supported;
          return godraysLifecycle.kind === "pending";
        },
        get pass() {
          return godraysLifecycle.kind === "active" ? godraysLifecycle.handle.pass : null;
        },
        update(state, fallbackColor) {
          if (godraysLifecycle.kind === "disposed" || godraysLifecycle.kind === "unsupported")
            return;
          if (godraysLifecycle.kind === "pending") {
            const wantsEnable = Boolean(state.enabled && state.weight > 0 && state.density > 0);
            if (!wantsEnable) {
              godraysLifecycle = { kind: "pending", pendingState: null };
              return;
            }
            godraysLifecycle = {
              kind: "pending",
              pendingState: { state: { ...state }, fallbackColor },
            };
            if (!isCurrentOrtho) {
              if (ensureGodrays(composerCamera)) {
                composer.setMainCamera(composerCamera);
                passCount = composer.passes.length;
              }
            }
            return;
          }
          godraysLifecycle.handle.update(state, fallbackColor);
          godraysLifecycle.wanted = Boolean(godraysLifecycle.handle.pass?.enabled);
          if (isCurrentOrtho && godraysLifecycle.handle.pass) {
            godraysLifecycle.handle.pass.enabled = false;
          }
        },
        dispose() {
          if (godraysLifecycle.kind === "active") {
            const pass = godraysLifecycle.handle.pass;
            if (pass) composer.removePass(pass);
            godraysLifecycle.handle.dispose();
          }
          godraysLifecycle = { kind: "disposed" };
        },
      }
    : null;

  if (hasAfterToneMap) {
    for (const batch of batchAfterToneMapEffects(postToneMapEffects, dither)) {
      composer.addPass(new EffectPass(perspectiveCamera, ...batch));
    }
  }

  const sharedLutCache = new Map<string, LookupTexture>();
  const rawAdjust = makeAdjustments(composer, perspectiveCamera, {
    tailDithered: true,
    sharedImported: sharedLutCache,
  });
  const syncDither = () => {
    if (!dither) return;
    dither.amount = rawAdjust.isActive() ? 0 : config.dither;
  };
  let lastInlineLayers: { grade: Grade }[] | null = null;
  const adjust = ((...args: Parameters<typeof rawAdjust>) => {
    const [, , , bypass = false, layers] = args;
    lastInlineLayers = !bypass && layers && layers.length > 0 ? layers : null;
    rawAdjust(...args);
    syncDither();
  }) as ReturnType<typeof makeAdjustments>;
  adjust.prepare = rawAdjust.prepare;
  adjust.dispose = rawAdjust.dispose;
  adjust.isActive = rawAdjust.isActive;

  let rawLayerAdjust: ReturnType<typeof makeLayerAdjustments> | null = null;
  const ensureLayerAdjust = () => {
    rawLayerAdjust ??= makeLayerAdjustments(renderer, { sharedImported: sharedLutCache });
    return rawLayerAdjust;
  };
  const layerAdjust = ((layers, t, bypass) => {
    if (disposed) return;
    if (
      !bypass &&
      layers.length > 0 &&
      lastInlineLayers &&
      layers.length === lastInlineLayers.length &&
      layers.every((it, idx) => it.grade === lastInlineLayers![idx]!.grade)
    ) {
      lastInlineLayers = null;
      rawLayerAdjust?.release();
      return;
    }
    lastInlineLayers = null;
    if (bypass || !layers.some(({ grade: g }) => hasGradeEffect(g))) {
      rawLayerAdjust?.release();
      return;
    }
    ensureLayerAdjust()(layers, t, bypass);
  }) as ReturnType<typeof makeLayerAdjustments>;
  layerAdjust.prepare = (settings) => {
    if (disposed || !settings.some((g) => Boolean(g))) return Promise.resolve();
    return rawAdjust.prepare(settings);
  };
  layerAdjust.release = () => {
    rawLayerAdjust?.release();
  };
  layerAdjust.dispose = () => {
    rawLayerAdjust?.dispose();
    rawLayerAdjust = null;
  };

  let passCount = -1;
  let disposed = false;
  const baseBloomThreshold = config.bloom === false ? 0 : config.bloom.luminanceThreshold;
  const baseBloomSmoothing = config.bloom === false ? 0 : config.bloom.luminanceSmoothing;
  const baseHalationThreshold =
    config.physicalHalation === false ? 0 : config.physicalHalation.threshold;
  const baseHalationSmoothing =
    config.physicalHalation === false ? 0 : config.physicalHalation.smoothing;
  const baseFlareThreshold = config.lensFlare === false ? 0 : config.lensFlare.threshold;
  const baseStreakThreshold =
    config.anamorphicStreak === false ? 0 : config.anamorphicStreak.threshold;
  let appliedExposure = 1;
  let exposureCustomized = false;

  const syncBloomToExposure = (exposure: number) => {
    if (!bloom && !physicalHalation && !lensFlare && !anamorphicStreak) return;
    if (!exposureCustomized && Math.abs(exposure - 1) <= 1e-6) return;
    exposureCustomized = true;
    if (exposure < 1e-4) {
      if (bloom) {
        bloom.luminanceMaterial.threshold = 1e6;
        bloom.luminanceMaterial.smoothing = baseBloomSmoothing;
      }
      if (physicalHalation) physicalHalation.threshold = 1e6;
      if (lensFlare) lensFlare.threshold = 1e6;
      if (anamorphicStreak) anamorphicStreak.threshold = 1e6;
      return;
    }
    if (bloom) {
      bloom.luminanceMaterial.threshold = baseBloomThreshold / exposure;
      bloom.luminanceMaterial.smoothing = baseBloomSmoothing / exposure;
    }
    if (physicalHalation) {
      physicalHalation.threshold = baseHalationThreshold / exposure;
      physicalHalation.smoothing = baseHalationSmoothing / exposure;
    }
    if (lensFlare) lensFlare.threshold = baseFlareThreshold / exposure;
    if (anamorphicStreak) anamorphicStreak.threshold = baseStreakThreshold / exposure;
  };

  const setExposure = (rawExposure: number) => {
    const safe =
      typeof rawExposure === "number" && Number.isFinite(rawExposure)
        ? Math.min(16, Math.max(0, rawExposure))
        : 1;
    renderer.toneMappingExposure = safe;
    appliedExposure = safe;
    syncBloomToExposure(safe);
  };

  if (Number.isFinite(renderer.toneMappingExposure) && renderer.toneMappingExposure !== 1) {
    setExposure(renderer.toneMappingExposure);
  }

  const insertAONext = (pass: N8AOPostPass) => {
    const insertIdx = composer.passes.indexOf(renderPass) + 1;
    composer.addPass(pass, insertIdx);
  };

  let debugMode: LookdevDebugMode = "off";

  const syncCamera = (cam: THREE.Camera, syncOpts?: PostSyncCameraOptions) => {
    const wasOrtho = isCurrentOrtho;
    const isOrtho = Boolean((cam as THREE.OrthographicCamera).isOrthographicCamera);
    isCurrentOrtho = isOrtho;
    const aoWanted = (syncOpts?.aoEnabled ?? true) && !isRawDebugMode(debugMode);

    if (config.ao !== false) {
      if (aoWanted && !aoPass) {
        aoPass = makeAO(cam, config.ao);
        aoIsOrtho = isOrtho;
        insertAONext(aoPass);
      }
      if (aoPass) {
        aoPass.camera = cam;
        if (aoWanted && isOrtho !== aoIsOrtho) {
          const aoInternal = aoPass as unknown as N8AOInternals;
          const depthType = aoPass.configuration.depthBufferType;
          aoInternal.configureAOPass?.(depthType, isOrtho);
          aoInternal.configureDenoisePass?.(depthType, isOrtho);
          aoInternal.configureEffectCompositer?.(depthType, isOrtho);
          aoIsOrtho = isOrtho;
        }
        aoPass.enabled = aoWanted;
      }
    }

    if (isOrtho) {
      if (godraysLifecycle.kind === "active" && godraysLifecycle.handle.pass) {
        if (!wasOrtho) godraysLifecycle.wanted = godraysLifecycle.handle.pass.enabled;
        godraysLifecycle.handle.pass.enabled = false;
      }
    } else {
      const justCreated =
        godraysLifecycle.kind === "pending" && Boolean(godraysLifecycle.pendingState?.state.enabled)
          ? ensureGodrays(cam)
          : false;
      if (godraysLifecycle.kind === "active" && godraysLifecycle.handle.pass) {
        if (wasOrtho && !justCreated) {
          godraysLifecycle.handle.pass.enabled = godraysLifecycle.wanted;
        }
        if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera) {
          const perspCam = cam as THREE.PerspectiveCamera;
          if (
            perspCam !== godraysLifecycle.camera ||
            perspCam.near !== godraysLifecycle.near ||
            perspCam.far !== godraysLifecycle.far
          ) {
            syncGodraysCamera(godraysLifecycle.handle.pass, perspCam);
            godraysLifecycle.camera = perspCam;
            godraysLifecycle.near = perspCam.near;
            godraysLifecycle.far = perspCam.far;
          }
        }
      }
    }

    if (composerCamera !== cam || passCount !== composer.passes.length) {
      composer.setMainCamera(cam);
      composerCamera = cam;
      passCount = composer.passes.length;
    }

    if (rawDof?.pass.enabled) {
      syncDofIfNeeded(cam);
    }

    contactShadow?.syncCamera(cam);
    skinSSS?.syncCamera(cam);
    volumetricFog?.syncCamera(cam);
    if (autoSyncOpticalFov) opticalFinish?.syncCameraFov(cam);
  };

  let normalsMaterial: THREE.MeshNormalMaterial | null = null;
  let clayMaterial: THREE.MeshStandardMaterial | null = null;
  let savedOverrideMaterial: THREE.Material | null = null;
  let activeOverrideMaterial: THREE.Material | null = null;
  let overrideApplied = false;
  const swappedMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  const hiddenDebugMeshes = new Map<THREE.Mesh, boolean>();
  const tempDebugMaterials: THREE.Material[] = [];
  let savedRawPost: {
    bloomIntensity?: number;
    halationIntensity?: number;
    contactShadowIntensity?: number;
    lensFlareIntensity?: number;
    anamorphicStreakIntensity?: number;
    casSharpness?: number;
    heatHazeIntensity?: number;
    rainGlassIntensity?: number;
    skinSssEnabled?: boolean;
    volumetricFogEnabled?: boolean;
    vignetteDarkness?: number;
    opticalVignette?: number;
    opticalGrain?: number;
    opticalGateWeave?: number;
    aoEnabled?: boolean;
  } | null = null;

  const suppressRawDebugPost = () => {
    if (savedRawPost !== null) return;
    savedRawPost = {
      bloomIntensity: bloom ? bloom.intensity : undefined,
      halationIntensity: physicalHalation ? physicalHalation.intensity : undefined,
      contactShadowIntensity: contactShadow ? contactShadow.intensity : undefined,
      lensFlareIntensity: lensFlare ? lensFlare.intensity : undefined,
      anamorphicStreakIntensity: anamorphicStreak ? anamorphicStreak.intensity : undefined,
      casSharpness: casSharpen ? casSharpen.sharpness : undefined,
      heatHazeIntensity: heatHaze ? heatHaze.intensity : undefined,
      rainGlassIntensity: rainGlass ? rainGlass.intensity : undefined,
      skinSssEnabled: skinSSS ? skinSSS.enabled : undefined,
      volumetricFogEnabled: volumetricFog ? volumetricFog.enabled : undefined,
      vignetteDarkness: vignette ? vignette.darkness : undefined,
      opticalVignette: opticalFinish ? opticalFinish.vignette : undefined,
      opticalGrain: opticalFinish ? opticalFinish.grain : undefined,
      opticalGateWeave: opticalFinish ? opticalFinish.gateWeave : undefined,
      aoEnabled: aoPass ? aoPass.enabled : undefined,
    };
    if (bloom) bloom.intensity = 0;
    if (physicalHalation) physicalHalation.intensity = 0;
    if (contactShadow) contactShadow.intensity = 0;
    if (lensFlare) lensFlare.intensity = 0;
    if (anamorphicStreak) anamorphicStreak.intensity = 0;
    if (casSharpen) casSharpen.sharpness = 0;
    if (heatHaze) heatHaze.intensity = 0;
    if (rainGlass) rainGlass.intensity = 0;
    if (skinSSS) skinSSS.enabled = false;
    if (volumetricFog) volumetricFog.enabled = false;
    if (vignette) vignette.darkness = 0;
    if (opticalFinish) {
      opticalFinish.vignette = 0;
      opticalFinish.grain = 0;
      if (opticalFinish.gateWeave > 0) opticalFinish.gateWeave = 0;
    }
    if (aoPass) aoPass.enabled = false;
  };

  const restoreRawDebugPost = () => {
    if (savedRawPost === null) return;
    const prev = savedRawPost;
    savedRawPost = null;
    if (bloom && prev.bloomIntensity !== undefined) bloom.intensity = prev.bloomIntensity;
    if (physicalHalation && prev.halationIntensity !== undefined) {
      physicalHalation.intensity = prev.halationIntensity;
    }
    if (contactShadow && prev.contactShadowIntensity !== undefined) {
      contactShadow.intensity = prev.contactShadowIntensity;
    }
    if (lensFlare && prev.lensFlareIntensity !== undefined) {
      lensFlare.intensity = prev.lensFlareIntensity;
    }
    if (anamorphicStreak && prev.anamorphicStreakIntensity !== undefined) {
      anamorphicStreak.intensity = prev.anamorphicStreakIntensity;
    }
    if (casSharpen && prev.casSharpness !== undefined) casSharpen.sharpness = prev.casSharpness;
    if (heatHaze && prev.heatHazeIntensity !== undefined) {
      heatHaze.intensity = prev.heatHazeIntensity;
    }
    if (rainGlass && prev.rainGlassIntensity !== undefined) {
      rainGlass.intensity = prev.rainGlassIntensity;
    }
    if (skinSSS && prev.skinSssEnabled !== undefined) skinSSS.enabled = prev.skinSssEnabled;
    if (volumetricFog && prev.volumetricFogEnabled !== undefined) {
      volumetricFog.enabled = prev.volumetricFogEnabled;
    }
    if (vignette && prev.vignetteDarkness !== undefined) vignette.darkness = prev.vignetteDarkness;
    if (opticalFinish) {
      if (prev.opticalVignette !== undefined) opticalFinish.vignette = prev.opticalVignette;
      if (prev.opticalGrain !== undefined) opticalFinish.grain = prev.opticalGrain;
      if (prev.opticalGateWeave !== undefined && prev.opticalGateWeave > 0) {
        opticalFinish.gateWeave = prev.opticalGateWeave;
      }
    }
    if (aoPass && prev.aoEnabled !== undefined) aoPass.enabled = prev.aoEnabled;
  };

  const hideUtilityMeshesForOverride = () => {
    scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (!mesh.material || !isUtilityDebugMesh(mesh, false)) return;
      hiddenDebugMeshes.set(mesh, mesh.visible);
      mesh.visible = false;
    });
  };

  const restoreMaterialDebug = () => {
    if (overrideApplied) {
      if (scene.overrideMaterial === activeOverrideMaterial) {
        scene.overrideMaterial = savedOverrideMaterial;
      }
      overrideApplied = false;
      savedOverrideMaterial = null;
      activeOverrideMaterial = null;
    }
    if (hiddenDebugMeshes.size > 0) {
      for (const [mesh, wasVisible] of hiddenDebugMeshes) {
        mesh.visible = wasVisible;
      }
      hiddenDebugMeshes.clear();
    }
    if (swappedMaterials.size > 0) {
      for (const [mesh, orig] of swappedMaterials) {
        mesh.material = orig;
      }
      swappedMaterials.clear();
    }
    while (tempDebugMaterials.length > 0) {
      tempDebugMaterials.pop()?.dispose();
    }
  };

  const applyPerMeshDebug = (kind: "albedo" | "roughness") => {
    const build = kind === "albedo" ? createAlbedoDebugMaterial : createRoughnessDebugMaterial;
    const cache = new Map<THREE.Material, THREE.MeshBasicMaterial>();
    const mapOne = (mat: THREE.Material): THREE.Material => {
      if (isUtilityDebugMaterial(mat, true)) return mat;
      let replacement = cache.get(mat);
      if (!replacement) {
        replacement = build(mat);
        cache.set(mat, replacement);
        tempDebugMaterials.push(replacement);
      }
      return replacement;
    };
    scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (!mesh.material || isUtilityDebugMesh(mesh, true)) return;
      swappedMaterials.set(mesh, mesh.material);
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(mapOne)
        : mapOne(mesh.material);
    });
  };

  const setTime = (t: number) => {
    opticalFinish?.setTime(t);
    contactShadow?.setTime(t);
    heatHaze?.setTime(t);
    rainGlass?.setTime(t);
    volumetricFog?.setTime(t);
  };

  const setOpticalTime = (t: number) => {
    setTime(t);
  };

  const setContactShadowSun = (
    dir: THREE.Vector3 | readonly [number, number, number] | THREE.Light | null,
  ) => {
    contactShadow?.setSunDirection(dir);
    if (dir && volumetricFog) volumetricFog.setSunDirection(dir);
  };

  const syncCameraFov = (cam: THREE.Camera) => {
    opticalFinish?.syncCameraFov(cam);
  };

  const syncFalseColorPass = () => {
    const prevIdx = falseColorPass ? composer.passes.indexOf(falseColorPass) : -1;
    let changed = false;
    if (falseColor.enabled) {
      if (!falseColorPass) {
        falseColorPass = new EffectPass(composerCamera, falseColor);
      }
      if (prevIdx === -1) {
        falseColorPass.renderToScreen = false;
        composer.addPass(falseColorPass);
        changed = true;
      } else if (prevIdx !== composer.passes.length - 1) {
        composer.removePass(falseColorPass);
        falseColorPass.renderToScreen = false;
        composer.addPass(falseColorPass);
        changed = true;
      }
      falseColorPass.enabled = true;
    } else if (falseColorPass) {
      if (prevIdx !== -1) {
        composer.removePass(falseColorPass);
        changed = true;
      }
      falseColorPass.enabled = false;
      falseColorPass.renderToScreen = false;
    }
    if (changed || falseColor.enabled) {
      let lastEnabled: (typeof composer.passes)[number] | null = null;
      for (const p of composer.passes) {
        p.renderToScreen = false;
        if (p.enabled) lastEnabled = p;
      }
      if (lastEnabled) lastEnabled.renderToScreen = true;
    }
  };

  const setDebugMode = (mode: LookdevDebugMode) => {
    if (!VALID_DEBUG_MODES.includes(mode)) {
      throw new Error(
        `Unknown lookdev debug mode ${JSON.stringify(mode)}. Expected one of: ${VALID_DEBUG_MODES.join(", ")}`,
      );
    }
    if (mode === debugMode && mode !== "albedo" && mode !== "roughness") return;
    restoreMaterialDebug();
    if (isRawDebugMode(mode)) {
      suppressRawDebugPost();
    } else {
      restoreRawDebugPost();
    }
    if (mode === "false-color") {
      falseColor.enabled = true;
      syncFalseColorPass();
      debugMode = mode;
      return;
    }
    if (falseColor.enabled) {
      falseColor.enabled = false;
      syncFalseColorPass();
    }
    if (mode === "normals") {
      normalsMaterial ??= new THREE.MeshNormalMaterial();
      hideUtilityMeshesForOverride();
      savedOverrideMaterial = scene.overrideMaterial;
      activeOverrideMaterial = normalsMaterial;
      overrideApplied = true;
      scene.overrideMaterial = normalsMaterial;
    } else if (mode === "clay") {
      clayMaterial ??= new THREE.MeshStandardMaterial({
        color: 0x767676,
        roughness: 0.85,
        metalness: 0,
      });
      hideUtilityMeshesForOverride();
      savedOverrideMaterial = scene.overrideMaterial;
      activeOverrideMaterial = clayMaterial;
      overrideApplied = true;
      scene.overrideMaterial = clayMaterial;
    } else if (mode === "albedo" || mode === "roughness") {
      applyPerMeshDebug(mode);
    }
    debugMode = mode;
  };

  const preRenderHooks = new Set<PostPreRenderHook>();

  const addPreRender = (hook: PostPreRenderHook): (() => void) => {
    preRenderHooks.add(hook);
    return () => {
      preRenderHooks.delete(hook);
    };
  };

  const link = programLinker(renderer, scene);
  const linkFrame = (cam: THREE.Camera) => {
    if (!renderer.compile) return;
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(composer.inputBuffer);
    link(cam);
    renderer.setRenderTarget(target);
  };

  const render = (cam?: THREE.Camera, renderOpts?: PostRenderOptions) => {
    const activeCam = cam ?? composerCamera;
    if (renderOpts?.time !== undefined) setOpticalTime(renderOpts.time);
    syncCamera(activeCam, renderOpts);
    syncDither();
    syncFalseColorPass();
    const liveExposure = renderer.toneMappingExposure;
    if (Number.isFinite(liveExposure) && liveExposure !== appliedExposure) {
      appliedExposure = Math.min(16, Math.max(0, liveExposure));
      syncBloomToExposure(appliedExposure);
    }
    const runComposer = () => {
      if (renderOpts?.clear !== false) renderer.clear();
      const prevAutoUpdate = scene.matrixWorldAutoUpdate;
      if (prevAutoUpdate) {
        scene.updateMatrixWorld();
        scene.matrixWorldAutoUpdate = false;
      }
      try {
        linkFrame(activeCam);
        composer.render(renderOpts?.deltaTime ?? 0);
      } finally {
        scene.matrixWorldAutoUpdate = prevAutoUpdate;
      }
    };
    const hasPreRender = preRenderHooks.size > 0 || renderOpts?.beforeRender !== undefined;
    if (hasPreRender) {
      const alreadyFresh = consumeFreshShadowPass(renderer, scene, activeCam.layers.mask);
      const runPreAndCompose = () => {
        for (const hook of preRenderHooks) hook(renderer, scene, activeCam);
        renderOpts?.beforeRender?.(renderer, scene, activeCam);
        runComposer();
      };
      if (alreadyFresh) {
        const shadowMap = renderer.shadowMap;
        const prevShadowAutoUpdate = shadowMap.autoUpdate;
        shadowMap.autoUpdate = false;
        try {
          runPreAndCompose();
        } finally {
          shadowMap.autoUpdate = prevShadowAutoUpdate;
        }
        return;
      }
      withSharedShadows(renderer, runPreAndCompose);
      return;
    }
    if (consumeFreshShadowPass(renderer, scene, activeCam.layers.mask)) {
      const shadowMap = renderer.shadowMap;
      const prevShadowAutoUpdate = shadowMap.autoUpdate;
      shadowMap.autoUpdate = false;
      try {
        runComposer();
      } finally {
        shadowMap.autoUpdate = prevShadowAutoUpdate;
      }
      return;
    }
    runComposer();
  };

  const setSize = (w: number, h: number) => {
    composer.setSize(w, h, false);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    preRenderHooks.clear();
    restoreMaterialDebug();
    restoreRawDebugPost();
    debugMode = "off";
    normalsMaterial?.dispose();
    normalsMaterial = null;
    clayMaterial?.dispose();
    clayMaterial = null;
    adjust.dispose();
    layerAdjust.dispose();
    sharedLutCache.forEach((tex) => tex.dispose());
    sharedLutCache.clear();
    dof?.dispose();
    godrays?.dispose();
    disposeN8AO(aoPass);
    aoPass = null;
    if (falseColorPass && !composer.passes.includes(falseColorPass)) {
      falseColorPass.dispose();
    } else if (!falseColorPass) {
      falseColor.dispose();
    }
    falseColorPass = null;
    composer.dispose();
  };

  return {
    composer,
    get ao() {
      return aoPass;
    },
    dof,
    godrays,
    nanScrub,
    contactShadow,
    bloom,
    physicalHalation,
    lensFlare,
    anamorphicStreak,
    agxToneMapping,
    casSharpen,
    heatHaze,
    rainGlass,
    skinSSS,
    volumetricFog,
    tone,
    vignette,
    opticalFinish,
    falseColor,
    adjust,
    layerAdjust,
    config,
    setExposure,
    setContactShadowSun,
    setTime,
    setOpticalTime,
    syncCameraFov,
    setDebugMode,
    getDebugMode() {
      return debugMode;
    },
    setFalseColor(enabled: boolean) {
      const next = Boolean(enabled);
      if (next) {
        setDebugMode("false-color");
      } else {
        falseColor.enabled = false;
        syncFalseColorPass();
        if (debugMode === "false-color") debugMode = "off";
      }
    },
    isFalseColorEnabled() {
      return falseColor.enabled;
    },
    syncCamera,
    addPreRender,
    render,
    setSize,
    dispose,
  };
}
