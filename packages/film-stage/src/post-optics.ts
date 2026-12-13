import {
  BlendFunction,
  Effect,
  EffectAttribute,
  GaussianBlurPass,
  Pass,
} from "postprocessing";
import * as THREE from "three";

import {
  type AgxLook,
  type AnamorphicStreakConfig,
  type CasSharpenConfig,
  type ContactShadowConfig,
  DEFAULT_ANAMORPHIC_STREAK,
  DEFAULT_CAS_SHARPEN,
  DEFAULT_CONTACT_SHADOW,
  DEFAULT_HEAT_HAZE,
  DEFAULT_LENS_FLARE,
  DEFAULT_NAN_SCRUB_MAX_RADIANCE,
  DEFAULT_PHYSICAL_HALATION,
  DEFAULT_RAIN_GLASS,
  DEFAULT_SKIN_SSS,
  DEFAULT_VOLUMETRIC_FOG,
  type HeatHazeConfig,
  type LensFlareConfig,
  type PhysicalHalationConfig,
  type RainGlassConfig,
  type SkinSSSConfig,
  type VolumetricFogConfig,
} from "./post-meta";

const clampNum = (v: number | undefined, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

const safeTime = (t: number): number => (typeof t === "number" && Number.isFinite(t) ? t : 0);

const PCG_GLSL_BLOCK = `
#if __VERSION__ >= 300
uint opticsPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float opticsHash12(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  uint h = opticsPcg(q.x + opticsPcg(q.y));
  return float(h >> 8u) * (1.0 / 16777216.0);
}

float opticsHash13(vec3 p) {
  uvec3 q = uvec3(ivec3(floor(p)));
  uint h = opticsPcg(q.x + opticsPcg(q.y + opticsPcg(q.z)));
  return float(h >> 8u) * (1.0 / 16777216.0);
}

vec2 opticsHash22(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  uint h1 = opticsPcg(q.x + opticsPcg(q.y));
  uint h2 = opticsPcg(h1 ^ 0x9e3779b9u);
  return vec2(float(h1 >> 8u), float(h2 >> 8u)) * (1.0 / 16777216.0);
}
#else
float opticsHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float opticsHash13(vec3 p) {
  vec3 p3 = fract(p * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 opticsHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
#endif
`;

const FULLSCREEN_VERT_GLSL3 = `
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const FULLSCREEN_VERT_GLSL1 = `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

function createFullscreenTriangleGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  return geo;
}

const NAN_SCRUB_FRAG = `
uniform float uMaxRadiance;

#if __VERSION__ >= 300
bool opticsBadFloat(float x) {
  return isnan(x) || isinf(x);
}
#else
bool opticsBadFloat(float x) {
  return !(x >= -65504.0 && x <= 65504.0);
}
#endif

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float r = opticsBadFloat(inputColor.r) ? 0.0 : clamp(inputColor.r, 0.0, uMaxRadiance);
  float g = opticsBadFloat(inputColor.g) ? 0.0 : clamp(inputColor.g, 0.0, uMaxRadiance);
  float b = opticsBadFloat(inputColor.b) ? 0.0 : clamp(inputColor.b, 0.0, uMaxRadiance);
  float a = opticsBadFloat(inputColor.a) ? 1.0 : clamp(inputColor.a, 0.0, 1.0);
  outputColor = vec4(r, g, b, a);
}
`;

export interface NanScrubOptions {
  maxRadiance?: number;
  blendFunction?: BlendFunction;
}

export class NanScrubEffect extends Effect {
  constructor(opts: NanScrubOptions = {}) {
    const maxRadiance = clampNum(opts.maxRadiance, 1, 65504, DEFAULT_NAN_SCRUB_MAX_RADIANCE);
    super("NanScrubEffect", NAN_SCRUB_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform<number>>([
        ["uMaxRadiance", new THREE.Uniform(maxRadiance)],
      ]),
    });
  }

  get maxRadiance(): number {
    return this.uniforms.get("uMaxRadiance")!.value as number;
  }

  set maxRadiance(v: number) {
    this.uniforms.get("uMaxRadiance")!.value = clampNum(v, 1, 65504, this.maxRadiance);
  }
}

export interface AgxCdlParams {
  slope: readonly [number, number, number];
  offset: readonly [number, number, number];
  power: readonly [number, number, number];
  saturation: number;
}

export const AGX_LOOK_PRESETS: Readonly<Record<AgxLook, AgxCdlParams>> = {
  base: {
    slope: [1, 1, 1],
    offset: [0, 0, 0],
    power: [1, 1, 1],
    saturation: 1,
  },
  punchy: {
    slope: [1, 1, 1],
    offset: [0, 0, 0],
    power: [1.35, 1.35, 1.35],
    saturation: 1.4,
  },
  golden: {
    slope: [1.0, 0.9, 0.5],
    offset: [0, 0, 0],
    power: [0.8, 0.8, 0.8],
    saturation: 0.8,
  },
  needle: {
    slope: [1.04, 1.02, 1.0],
    offset: [-0.008, -0.008, -0.006],
    power: [1.18, 1.18, 1.2],
    saturation: 1.12,
  },
};

const AGX_CDL_FRAG = `
uniform float uExposure;
uniform vec3 uAgxSlope;
uniform vec3 uAgxOffset;
uniform vec3 uAgxPower;
uniform float uAgxSaturation;

vec3 agxCdlContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2
    - 40.14 * x4 * x
    + 31.96 * x4
    - 6.868 * x2 * x
    + 0.4298 * x2
    + 0.1191 * x
    - 0.00232;
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  const mat3 LINEAR_SRGB_TO_REC2020 = mat3(
    vec3(0.6274, 0.0691, 0.0164),
    vec3(0.3293, 0.9195, 0.0880),
    vec3(0.0433, 0.0113, 0.8956)
  );
  const mat3 LINEAR_REC2020_TO_SRGB = mat3(
    vec3(1.6605, -0.1246, -0.0182),
    vec3(-0.5876, 1.1329, -0.1006),
    vec3(-0.0728, -0.0083, 1.1187)
  );
  const mat3 AGX_INSET = mat3(
    vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859)
  );
  const mat3 AGX_OUTSET = mat3(
    vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405)
  );
  const float AGX_MIN_EV = -12.47393;
  const float AGX_MAX_EV = 4.026069;

  vec3 color = max(inputColor.rgb, vec3(0.0)) * max(uExposure, 0.0);
  color = LINEAR_SRGB_TO_REC2020 * color;
  color = AGX_INSET * color;
  color = max(color, vec3(1e-10));
  color = (log2(color) - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV);
  color = clamp(color, 0.0, 1.0);
  color = agxCdlContrastApprox(color);

  vec3 cdl = pow(max(color * uAgxSlope + uAgxOffset, vec3(0.0)), max(uAgxPower, vec3(0.001)));
  float luma = dot(cdl, vec3(0.2126, 0.7152, 0.0722));
  color = max(vec3(luma) + uAgxSaturation * (cdl - vec3(luma)), vec3(0.0));

  color = AGX_OUTSET * color;
  color = pow(max(color, vec3(0.0)), vec3(2.2));
  color = LINEAR_REC2020_TO_SRGB * color;
  outputColor = vec4(clamp(color, 0.0, 1.0), inputColor.a);
}
`;

export interface AgxCdlToneMappingOptions {
  look?: AgxLook;
  slope?: readonly [number, number, number];
  offset?: readonly [number, number, number];
  power?: readonly [number, number, number];
  saturation?: number;
  exposure?: number;
  name?: string;
  blendFunction?: BlendFunction;
}

export class AgxCdlToneMappingEffect extends Effect {
  private fixedExposure: number | null;
  private currentLook: AgxLook;

  constructor(opts: AgxCdlToneMappingOptions = {}) {
    const look = opts.look ?? "base";
    const preset = AGX_LOOK_PRESETS[look] ?? AGX_LOOK_PRESETS.base;
    const slope = opts.slope ?? preset.slope;
    const offset = opts.offset ?? preset.offset;
    const power = opts.power ?? preset.power;
    const saturation = clampNum(opts.saturation, 0, 4, preset.saturation);
    const fixedExp =
      typeof opts.exposure === "number" && Number.isFinite(opts.exposure)
        ? Math.max(0, opts.exposure)
        : null;

    super(opts.name ?? "AgxCdlToneMappingEffect", AGX_CDL_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ["uExposure", new THREE.Uniform(fixedExp ?? 1)],
        ["uAgxSlope", new THREE.Uniform(new THREE.Vector3(slope[0], slope[1], slope[2]))],
        ["uAgxOffset", new THREE.Uniform(new THREE.Vector3(offset[0], offset[1], offset[2]))],
        ["uAgxPower", new THREE.Uniform(new THREE.Vector3(power[0], power[1], power[2]))],
        ["uAgxSaturation", new THREE.Uniform(saturation)],
      ]),
    });
    this.fixedExposure = fixedExp;
    this.currentLook = look;
  }

  get look(): AgxLook {
    return this.currentLook;
  }

  set look(next: AgxLook) {
    this.setLook(next);
  }

  get exposure(): number {
    return this.uniforms.get("uExposure")!.value as number;
  }

  set exposure(v: number | null) {
    if (v === null) {
      this.fixedExposure = null;
      return;
    }
    const safe = clampNum(v, 0, 64, 1);
    this.fixedExposure = safe;
    this.uniforms.get("uExposure")!.value = safe;
  }

  get saturation(): number {
    return this.uniforms.get("uAgxSaturation")!.value as number;
  }

  set saturation(v: number) {
    this.uniforms.get("uAgxSaturation")!.value = clampNum(v, 0, 4, this.saturation);
  }

  setLook(look: AgxLook): void {
    const preset = AGX_LOOK_PRESETS[look];
    if (!preset) return;
    this.currentLook = look;
    this.setCdl(preset);
  }

  setCdl(params: Partial<AgxCdlParams>): void {
    if (params.slope) {
      (this.uniforms.get("uAgxSlope")!.value as THREE.Vector3).set(
        clampNum(params.slope[0], 0, 8, 1),
        clampNum(params.slope[1], 0, 8, 1),
        clampNum(params.slope[2], 0, 8, 1),
      );
    }
    if (params.offset) {
      (this.uniforms.get("uAgxOffset")!.value as THREE.Vector3).set(
        clampNum(params.offset[0], -2, 2, 0),
        clampNum(params.offset[1], -2, 2, 0),
        clampNum(params.offset[2], -2, 2, 0),
      );
    }
    if (params.power) {
      (this.uniforms.get("uAgxPower")!.value as THREE.Vector3).set(
        clampNum(params.power[0], 0.05, 8, 1),
        clampNum(params.power[1], 0.05, 8, 1),
        clampNum(params.power[2], 0.05, 8, 1),
      );
    }
    if (params.saturation !== undefined) {
      this.saturation = params.saturation;
    }
  }

  override update(renderer: THREE.WebGLRenderer): void {
    if (this.fixedExposure !== null) {
      this.uniforms.get("uExposure")!.value = this.fixedExposure;
      return;
    }
    const exp = renderer.toneMappingExposure;
    this.uniforms.get("uExposure")!.value = Number.isFinite(exp) ? Math.max(0, exp) : 1;
  }
}

const HALATION_EXTRACT_FRAG = `
uniform sampler2D uInput;
uniform float uThreshold;
uniform float uSmoothing;
varying vec2 vUv;

void main() {
  vec3 c = max(texture2D(uInput, vUv).rgb, vec3(0.0));
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float redWarm = max(c.r, lum);
  float smoothEdge = max(uSmoothing, 0.001);
  float mask = smoothstep(uThreshold, uThreshold + smoothEdge, redWarm);
  float excess = max(redWarm - uThreshold, 0.0);
  float energy = min(excess * mask, 16.0);
  vec3 extracted = vec3(
    energy,
    energy * clamp(c.g / max(c.r, 0.001), 0.0, 1.0) * 0.55,
    energy * clamp(c.b / max(c.r, 0.001), 0.0, 1.0) * 0.2
  );
  gl_FragColor = vec4(extracted, 1.0);
}
`;

const HALATION_COMPOSITE_FRAG = `
uniform sampler2D uHalationTight;
uniform sampler2D uHalationWide;
uniform float uHalationIntensity;
uniform vec3 uHalationTint;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uHalationIntensity <= 0.0) {
    outputColor = inputColor;
    return;
  }
  vec3 tight = max(texture2D(uHalationTight, uv).rgb, vec3(0.0));
  vec3 wide = max(texture2D(uHalationWide, uv).rgb, vec3(0.0));
  vec3 scatter = (tight * 0.45 + wide * 0.55) * uHalationTint * uHalationIntensity;
  outputColor = vec4(max(inputColor.rgb, vec3(0.0)) + scatter, inputColor.a);
}
`;

export interface PhysicalHalationOptions extends Partial<PhysicalHalationConfig> {
  blendFunction?: BlendFunction;
}

export class PhysicalHalationEffect extends Effect {
  private extractScene: THREE.Scene | null = null;
  private extractCamera: THREE.OrthographicCamera | null = null;
  private extractMaterial: THREE.ShaderMaterial | null = null;
  private extractMesh: THREE.Mesh | null = null;
  private extractTarget: THREE.WebGLRenderTarget | null = null;
  private tightTarget: THREE.WebGLRenderTarget | null = null;
  private wideTarget: THREE.WebGLRenderTarget | null = null;
  private tightBlur: GaussianBlurPass | null = null;
  private wideBlur: GaussianBlurPass | null = null;
  private initArgs: [THREE.WebGLRenderer, boolean, THREE.TextureDataType] | null = null;
  private size: [number, number] = [1, 1];
  private thresholdVal: number;
  private smoothingVal: number;
  private spreadVal: number;

  constructor(opts: PhysicalHalationOptions = {}) {
    const intensity = clampNum(opts.intensity, 0, 4, DEFAULT_PHYSICAL_HALATION.intensity);
    const threshold = clampNum(opts.threshold, 0, 64, DEFAULT_PHYSICAL_HALATION.threshold);
    const smoothing = clampNum(opts.smoothing, 0.001, 4, DEFAULT_PHYSICAL_HALATION.smoothing);
    const tint = opts.tint ?? DEFAULT_PHYSICAL_HALATION.tint;
    const spread = clampNum(opts.spread, 0.25, 2, DEFAULT_PHYSICAL_HALATION.spread);

    super("PhysicalHalationEffect", HALATION_COMPOSITE_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ["uHalationTight", new THREE.Uniform(null)],
        ["uHalationWide", new THREE.Uniform(null)],
        ["uHalationIntensity", new THREE.Uniform(intensity)],
        ["uHalationTint", new THREE.Uniform(new THREE.Vector3(tint[0], tint[1], tint[2]))],
      ]),
    });
    this.thresholdVal = threshold;
    this.smoothingVal = smoothing;
    this.spreadVal = spread;
  }

  get intensity(): number {
    return this.uniforms.get("uHalationIntensity")!.value as number;
  }

  set intensity(v: number) {
    this.uniforms.get("uHalationIntensity")!.value = clampNum(v, 0, 4, this.intensity);
  }

  get threshold(): number {
    return this.thresholdVal;
  }

  set threshold(v: number) {
    this.thresholdVal = clampNum(v, 0, 1e6, this.thresholdVal);
    if (this.extractMaterial) this.extractMaterial.uniforms.uThreshold.value = this.thresholdVal;
  }

  get smoothing(): number {
    return this.smoothingVal;
  }

  set smoothing(v: number) {
    this.smoothingVal = clampNum(v, 0.001, 4, this.smoothingVal);
    if (this.extractMaterial) this.extractMaterial.uniforms.uSmoothing.value = this.smoothingVal;
  }

  setTint(r: number, g: number, b: number): void {
    (this.uniforms.get("uHalationTint")!.value as THREE.Vector3).set(
      clampNum(r, 0, 4, 1),
      clampNum(g, 0, 4, 0.18),
      clampNum(b, 0, 4, 0.04),
    );
  }

  private ensureResources(): void {
    if (this.extractTarget) return;
    const w = Math.max(1, Math.floor(this.size[0] * 0.5));
    const h = Math.max(1, Math.floor(this.size[1] * 0.5));
    const qw = Math.max(1, Math.floor(this.size[0] * 0.25));
    const qh = Math.max(1, Math.floor(this.size[1] * 0.25));

    this.extractMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uInput: { value: null },
        uThreshold: { value: this.thresholdVal },
        uSmoothing: { value: this.smoothingVal },
      },
      vertexShader: FULLSCREEN_VERT_GLSL1,
      fragmentShader: HALATION_EXTRACT_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.extractMesh = new THREE.Mesh(createFullscreenTriangleGeometry(), this.extractMaterial);
    this.extractMesh.frustumCulled = false;
    this.extractScene = new THREE.Scene();
    this.extractScene.add(this.extractMesh);
    this.extractCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.extractTarget = new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.tightTarget = new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.wideTarget = new THREE.WebGLRenderTarget(qw, qh, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    const tightKernel = this.spreadVal < 0.75 ? 11 : 15;
    const wideKernel = this.spreadVal > 1.25 ? 43 : 35;
    this.tightBlur = new GaussianBlurPass({ kernelSize: tightKernel, resolutionScale: 0.5 });
    this.wideBlur = new GaussianBlurPass({ kernelSize: wideKernel, resolutionScale: 0.25 });

    if (this.initArgs) {
      this.tightBlur.initialize(...this.initArgs);
      this.wideBlur.initialize(...this.initArgs);
    }
    this.tightBlur.setSize(this.size[0], this.size[1]);
    this.wideBlur.setSize(this.size[0], this.size[1]);
    this.uniforms.get("uHalationTight")!.value = this.tightTarget.texture;
    this.uniforms.get("uHalationWide")!.value = this.wideTarget.texture;
  }

  override initialize(
    renderer: THREE.WebGLRenderer,
    alpha: boolean,
    frameBufferType: THREE.TextureDataType,
  ): void {
    this.initArgs = [renderer, alpha, frameBufferType];
    this.tightBlur?.initialize(renderer, alpha, frameBufferType);
    this.wideBlur?.initialize(renderer, alpha, frameBufferType);
  }

  override setSize(width: number, height: number): void {
    this.size = [Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height))];
    const w = Math.max(1, Math.floor(this.size[0] * 0.5));
    const h = Math.max(1, Math.floor(this.size[1] * 0.5));
    const qw = Math.max(1, Math.floor(this.size[0] * 0.25));
    const qh = Math.max(1, Math.floor(this.size[1] * 0.25));
    this.extractTarget?.setSize(w, h);
    this.tightTarget?.setSize(w, h);
    this.wideTarget?.setSize(qw, qh);
    this.tightBlur?.setSize(this.size[0], this.size[1]);
    this.wideBlur?.setSize(this.size[0], this.size[1]);
  }

  override update(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget): void {
    if (this.intensity <= 0) return;
    this.ensureResources();
    const prevTarget = renderer.getRenderTarget();
    this.extractMaterial!.uniforms.uInput.value = inputBuffer.texture;
    renderer.setRenderTarget(this.extractTarget);
    renderer.render(this.extractScene!, this.extractCamera!);
    this.tightBlur!.render(renderer, this.extractTarget!, this.tightTarget!);
    this.wideBlur!.render(renderer, this.tightTarget!, this.wideTarget!);
    renderer.setRenderTarget(prevTarget);
  }

  override dispose(): void {
    this.tightBlur?.dispose();
    this.wideBlur?.dispose();
    this.extractTarget?.dispose();
    this.tightTarget?.dispose();
    this.wideTarget?.dispose();
    this.extractMaterial?.dispose();
    this.extractMesh?.geometry.dispose();
    this.tightBlur = null;
    this.wideBlur = null;
    this.extractTarget = null;
    this.tightTarget = null;
    this.wideTarget = null;
    this.extractMaterial = null;
    this.extractMesh = null;
    this.extractScene = null;
    this.extractCamera = null;
    super.dispose();
  }
}

const CONTACT_SHADOW_FRAG = `
${PCG_GLSL_BLOCK}
uniform float uCsIntensity;
uniform float uCsMaxDistance;
uniform float uCsThickness;
uniform float uCsSteps;
uniform float uCsBias;
uniform float uCsEdgeFade;
uniform vec3 uCsSunDirView;
uniform float uCsHasSun;
uniform mat4 uCsProjection;
uniform mat4 uCsInvProjection;
uniform float uCsTime;

vec3 csViewPos(vec2 sampleUv, float rawDepth) {
  vec4 ndc = vec4(sampleUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
  vec4 view = uCsInvProjection * ndc;
  return view.xyz / max(abs(view.w), 1e-6) * sign(view.w);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uCsIntensity <= 0.0 || uCsHasSun < 0.5) {
    outputColor = inputColor;
    return;
  }

  float rawDepth = readDepth(uv);
  if (rawDepth >= 0.9999 || rawDepth <= 0.0001) {
    outputColor = inputColor;
    return;
  }

  vec3 origin = csViewPos(uv, rawDepth);
  float steps = clamp(uCsSteps, 4.0, 16.0);
  float stepLen = uCsMaxDistance / steps;
  float qFrame = mod(floor(uCsTime * 24.0), 65536.0);
  float jitter = opticsHash13(vec3(floor(gl_FragCoord.xy), qFrame));
  float occl = 0.0;

  for (int i = 0; i < 16; i++) {
    if (float(i) >= steps) break;
    float dist = (float(i) + 0.35 + jitter * 0.65) * stepLen;
    vec3 rayPos = origin + uCsSunDirView * dist;
    vec4 clip = uCsProjection * vec4(rayPos, 1.0);
    if (abs(clip.w) < 1e-6) break;
    vec3 ndc = clip.xyz / clip.w;
    vec2 sUv = ndc.xy * 0.5 + 0.5;
    if (sUv.x <= 0.001 || sUv.x >= 0.999 || sUv.y <= 0.001 || sUv.y >= 0.999) break;

    float sampleDepth = readDepth(sUv);
    if (sampleDepth >= 0.9999 || sampleDepth <= 0.0001) continue;
    float sceneZ = getViewZ(sampleDepth);
    float diff = sceneZ - rayPos.z;
    if (diff > uCsBias && diff < uCsThickness) {
      float edgeDist = min(min(sUv.x, 1.0 - sUv.x), min(sUv.y, 1.0 - sUv.y));
      float edgeAtten = smoothstep(0.0, max(uCsEdgeFade, 0.001), edgeDist);
      float distAtten = 1.0 - (dist / max(uCsMaxDistance, 0.001));
      float thickAtten = 1.0 - smoothstep(uCsThickness * 0.55, uCsThickness, diff);
      occl = max(occl, edgeAtten * distAtten * thickAtten);
    }
  }

  float shadow = 1.0 - clamp(occl * uCsIntensity, 0.0, 0.92);
  outputColor = vec4(max(inputColor.rgb, vec3(0.0)) * shadow, inputColor.a);
}
`;

export interface ContactShadowOptions extends Partial<ContactShadowConfig> {
  blendFunction?: BlendFunction;
}

export class ContactShadowEffect extends Effect {
  private worldSunDir: THREE.Vector3 | null = null;
  private boundCamera: THREE.Camera | null = null;
  private readonly tmpMat3 = new THREE.Matrix3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();

  constructor(opts: ContactShadowOptions = {}) {
    const intensity = clampNum(opts.intensity, 0, 1, DEFAULT_CONTACT_SHADOW.intensity);
    const maxDistance = clampNum(opts.maxDistance, 0.05, 4, DEFAULT_CONTACT_SHADOW.maxDistance);
    const thickness = clampNum(opts.thickness, 0.005, 1, DEFAULT_CONTACT_SHADOW.thickness);
    const steps = Math.round(clampNum(opts.steps, 4, 16, DEFAULT_CONTACT_SHADOW.steps));
    const bias = clampNum(opts.bias, 0.0005, 0.2, DEFAULT_CONTACT_SHADOW.bias);
    const edgeFade = clampNum(opts.edgeFade, 0.01, 0.5, DEFAULT_CONTACT_SHADOW.edgeFade);

    super("ContactShadowEffect", CONTACT_SHADOW_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, THREE.Uniform>([
        ["uCsIntensity", new THREE.Uniform(intensity)],
        ["uCsMaxDistance", new THREE.Uniform(maxDistance)],
        ["uCsThickness", new THREE.Uniform(thickness)],
        ["uCsSteps", new THREE.Uniform(steps)],
        ["uCsBias", new THREE.Uniform(bias)],
        ["uCsEdgeFade", new THREE.Uniform(edgeFade)],
        ["uCsSunDirView", new THREE.Uniform(new THREE.Vector3(0, 1, 0))],
        ["uCsHasSun", new THREE.Uniform(0)],
        ["uCsProjection", new THREE.Uniform(new THREE.Matrix4())],
        ["uCsInvProjection", new THREE.Uniform(new THREE.Matrix4())],
        ["uCsTime", new THREE.Uniform(0)],
      ]),
    });

    if (opts.sunDir) {
      this.setSunDirection(opts.sunDir);
    }
  }

  get intensity(): number {
    return this.uniforms.get("uCsIntensity")!.value as number;
  }

  set intensity(v: number) {
    this.uniforms.get("uCsIntensity")!.value = clampNum(v, 0, 1, this.intensity);
  }

  get maxDistance(): number {
    return this.uniforms.get("uCsMaxDistance")!.value as number;
  }

  set maxDistance(v: number) {
    this.uniforms.get("uCsMaxDistance")!.value = clampNum(v, 0.05, 4, this.maxDistance);
  }

  get thickness(): number {
    return this.uniforms.get("uCsThickness")!.value as number;
  }

  set thickness(v: number) {
    this.uniforms.get("uCsThickness")!.value = clampNum(v, 0.005, 1, this.thickness);
  }

  get steps(): number {
    return this.uniforms.get("uCsSteps")!.value as number;
  }

  set steps(v: number) {
    this.uniforms.get("uCsSteps")!.value = Math.round(clampNum(v, 4, 16, this.steps));
  }

  setTime(t: number): void {
    this.uniforms.get("uCsTime")!.value = safeTime(t);
  }

  setSunDirection(
    dir: THREE.Vector3 | readonly [number, number, number] | THREE.Light | null,
  ): void {
    if (!dir) {
      this.worldSunDir = null;
      this.uniforms.get("uCsHasSun")!.value = 0;
      return;
    }
    if ((dir as THREE.Light).isLight) {
      const light = dir as THREE.DirectionalLight;
      light.getWorldPosition(this.tmpVec);
      if (light.target) {
        light.target.getWorldPosition(this.tmpTarget);
        this.tmpVec.sub(this.tmpTarget);
      }
      if (this.tmpVec.lengthSq() < 1e-8) {
        this.worldSunDir = null;
        this.uniforms.get("uCsHasSun")!.value = 0;
        return;
      }
      this.worldSunDir = (this.worldSunDir ?? new THREE.Vector3()).copy(this.tmpVec).normalize();
    } else if (Array.isArray(dir)) {
      const [x, y, z] = dir;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
      this.tmpVec.set(x, y, z);
      if (this.tmpVec.lengthSq() < 1e-8) {
        this.worldSunDir = null;
        this.uniforms.get("uCsHasSun")!.value = 0;
        return;
      }
      this.worldSunDir = (this.worldSunDir ?? new THREE.Vector3()).copy(this.tmpVec).normalize();
    } else {
      const vec = dir as THREE.Vector3;
      if (vec.lengthSq() < 1e-8) {
        this.worldSunDir = null;
        this.uniforms.get("uCsHasSun")!.value = 0;
        return;
      }
      this.worldSunDir = (this.worldSunDir ?? new THREE.Vector3()).copy(vec).normalize();
    }
    this.uniforms.get("uCsHasSun")!.value = 1;
    this.updateCameraUniforms();
  }

  syncCamera(camera: THREE.Camera): void {
    this.boundCamera = camera;
    this.updateCameraUniforms();
  }

  override set mainCamera(camera: THREE.Camera) {
    this.boundCamera = camera;
    this.updateCameraUniforms();
  }

  private updateCameraUniforms(): void {
    if (!this.boundCamera) return;
    (this.uniforms.get("uCsProjection")!.value as THREE.Matrix4).copy(
      this.boundCamera.projectionMatrix,
    );
    (this.uniforms.get("uCsInvProjection")!.value as THREE.Matrix4).copy(
      this.boundCamera.projectionMatrixInverse,
    );
    if (this.worldSunDir) {
      this.tmpMat3.setFromMatrix4(this.boundCamera.matrixWorldInverse);
      (this.uniforms.get("uCsSunDirView")!.value as THREE.Vector3)
        .copy(this.worldSunDir)
        .applyMatrix3(this.tmpMat3)
        .normalize();
    }
  }

  override update(): void {
    this.updateCameraUniforms();
  }
}

const LENS_FLARE_EXTRACT_FRAG = `
uniform sampler2D uInput;
uniform float uThreshold;
varying vec2 vUv;

void main() {
  vec3 c = max(texture2D(uInput, vUv).rgb, vec3(0.0));
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float excess = max(lum - uThreshold, 0.0);
  vec3 outCol = c * (excess / max(lum, 1e-4));
  gl_FragColor = vec4(min(outCol, vec3(24.0)), 1.0);
}
`;

const LENS_FLARE_COMPOSITE_FRAG = `
uniform sampler2D uFlareBuffer;
uniform sampler2D uLensDirt;
uniform float uHasLensDirt;
uniform float uFlareIntensity;
uniform float uGhostCount;
uniform float uHaloRadius;
uniform float uStarburstIntensity;
uniform float uBlades;
uniform float uDispersion;

vec3 flareSampleChroma(vec2 uv, vec2 dir) {
  float r = texture2D(uFlareBuffer, clamp(uv + dir * uDispersion, vec2(0.0), vec2(1.0))).r;
  float g = texture2D(uFlareBuffer, clamp(uv, vec2(0.0), vec2(1.0))).g;
  float b = texture2D(uFlareBuffer, clamp(uv - dir * uDispersion, vec2(0.0), vec2(1.0))).b;
  return max(vec3(r, g, b), vec3(0.0));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uFlareIntensity <= 0.0) {
    outputColor = inputColor;
    return;
  }

  vec2 invUv = vec2(1.0) - uv;
  vec2 ghostVec = (vec2(0.5) - invUv) * 0.36;
  vec2 chromaDir = normalize(ghostVec + vec2(1e-5));
  vec3 accum = vec3(0.0);

  int count = int(clamp(uGhostCount, 1.0, 8.0));
  for (int i = 0; i < 8; i++) {
    if (i >= count) break;
    vec2 offset = fract(invUv + ghostVec * float(i + 1));
    float d = length(offset - vec2(0.5)) / 0.70710678;
    float weight = pow(max(1.0 - d, 0.0), 4.0);
    accum += flareSampleChroma(offset, chromaDir) * weight;
  }

  vec2 haloVec = normalize(vec2(0.5) - invUv + vec2(1e-5)) * uHaloRadius;
  vec2 haloUv = invUv + haloVec;
  float haloDist = length(vec2(0.5) - fract(haloUv)) / 0.70710678;
  float haloWeight = pow(max(1.0 - haloDist, 0.0), 5.0);
  accum += flareSampleChroma(fract(haloUv), chromaDir) * haloWeight * 0.65;

  if (uStarburstIntensity > 0.0) {
    vec2 centered = (uv - 0.5) * vec2(aspect, 1.0);
    float angle = length(centered) > 1e-5 ? atan(centered.y, centered.x) : 0.0;
    float blades = max(uBlades, 3.0);
    float rays = pow(max(abs(cos(angle * blades * 0.5)), 0.0), 14.0);
    float falloff = exp(-length(centered) * 2.8);
    vec3 centerPeak = max(texture2D(uFlareBuffer, clamp(invUv, vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
    accum += centerPeak * rays * falloff * uStarburstIntensity * 1.6;
  }

  if (uHasLensDirt > 0.5) {
    vec3 dirt = max(texture2D(uLensDirt, uv).rgb, vec3(0.0));
    accum *= mix(vec3(1.0), dirt * 2.2, 0.65);
  }

  outputColor = vec4(max(inputColor.rgb, vec3(0.0)) + accum * uFlareIntensity, inputColor.a);
}
`;

export interface LensFlareOptions extends Partial<LensFlareConfig> {
  lensDirtTexture?: THREE.Texture | null;
  blendFunction?: BlendFunction;
}

export class LensFlareEffect extends Effect {
  private extractScene: THREE.Scene | null = null;
  private extractCamera: THREE.OrthographicCamera | null = null;
  private extractMaterial: THREE.ShaderMaterial | null = null;
  private extractMesh: THREE.Mesh | null = null;
  private extractTarget: THREE.WebGLRenderTarget | null = null;
  private blurTarget: THREE.WebGLRenderTarget | null = null;
  private blurPass: GaussianBlurPass | null = null;
  private initArgs: [THREE.WebGLRenderer, boolean, THREE.TextureDataType] | null = null;
  private size: [number, number] = [1, 1];
  private thresholdVal: number;

  constructor(opts: LensFlareOptions = {}) {
    const intensity = clampNum(opts.intensity, 0, 4, DEFAULT_LENS_FLARE.intensity);
    const threshold = clampNum(opts.threshold, 0, 64, DEFAULT_LENS_FLARE.threshold);
    const ghostCount = Math.round(clampNum(opts.ghostCount, 1, 8, DEFAULT_LENS_FLARE.ghostCount));
    const haloRadius = clampNum(opts.haloRadius, 0.05, 1.2, DEFAULT_LENS_FLARE.haloRadius);
    const starburstIntensity = clampNum(
      opts.starburstIntensity,
      0,
      4,
      DEFAULT_LENS_FLARE.starburstIntensity,
    );
    const blades = Math.round(clampNum(opts.blades, 3, 12, DEFAULT_LENS_FLARE.blades));
    const dispersion = clampNum(opts.dispersion, 0, 0.08, DEFAULT_LENS_FLARE.dispersion);

    super("LensFlareEffect", LENS_FLARE_COMPOSITE_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ["uFlareBuffer", new THREE.Uniform(null)],
        ["uLensDirt", new THREE.Uniform(opts.lensDirtTexture ?? null)],
        ["uHasLensDirt", new THREE.Uniform(opts.lensDirtTexture ? 1 : 0)],
        ["uFlareIntensity", new THREE.Uniform(intensity)],
        ["uGhostCount", new THREE.Uniform(ghostCount)],
        ["uHaloRadius", new THREE.Uniform(haloRadius)],
        ["uStarburstIntensity", new THREE.Uniform(starburstIntensity)],
        ["uBlades", new THREE.Uniform(blades)],
        ["uDispersion", new THREE.Uniform(dispersion)],
      ]),
    });
    this.thresholdVal = threshold;
  }

  get intensity(): number {
    return this.uniforms.get("uFlareIntensity")!.value as number;
  }

  set intensity(v: number) {
    this.uniforms.get("uFlareIntensity")!.value = clampNum(v, 0, 4, this.intensity);
  }

  get threshold(): number {
    return this.thresholdVal;
  }

  set threshold(v: number) {
    this.thresholdVal = clampNum(v, 0, 1e6, this.thresholdVal);
    if (this.extractMaterial) this.extractMaterial.uniforms.uThreshold.value = this.thresholdVal;
  }

  setLensDirt(texture: THREE.Texture | null): void {
    this.uniforms.get("uLensDirt")!.value = texture;
    this.uniforms.get("uHasLensDirt")!.value = texture ? 1 : 0;
  }

  private ensureResources(): void {
    if (this.extractTarget) return;
    const qw = Math.max(1, Math.floor(this.size[0] * 0.25));
    const qh = Math.max(1, Math.floor(this.size[1] * 0.25));
    this.extractMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uInput: { value: null },
        uThreshold: { value: this.thresholdVal },
      },
      vertexShader: FULLSCREEN_VERT_GLSL1,
      fragmentShader: LENS_FLARE_EXTRACT_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(createFullscreenTriangleGeometry(), this.extractMaterial);
    mesh.frustumCulled = false;
    this.extractMesh = mesh;
    this.extractScene = new THREE.Scene();
    this.extractScene.add(mesh);
    this.extractCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.extractTarget = new THREE.WebGLRenderTarget(qw, qh, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.blurTarget = new THREE.WebGLRenderTarget(qw, qh, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.blurPass = new GaussianBlurPass({ kernelSize: 15, resolutionScale: 0.25 });
    if (this.initArgs) this.blurPass.initialize(...this.initArgs);
    this.blurPass.setSize(this.size[0], this.size[1]);
    this.uniforms.get("uFlareBuffer")!.value = this.blurTarget.texture;
  }

  override initialize(
    renderer: THREE.WebGLRenderer,
    alpha: boolean,
    frameBufferType: THREE.TextureDataType,
  ): void {
    this.initArgs = [renderer, alpha, frameBufferType];
    this.blurPass?.initialize(renderer, alpha, frameBufferType);
  }

  override setSize(width: number, height: number): void {
    this.size = [Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height))];
    const qw = Math.max(1, Math.floor(this.size[0] * 0.25));
    const qh = Math.max(1, Math.floor(this.size[1] * 0.25));
    this.extractTarget?.setSize(qw, qh);
    this.blurTarget?.setSize(qw, qh);
    this.blurPass?.setSize(this.size[0], this.size[1]);
  }

  override update(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget): void {
    if (this.intensity <= 0) return;
    this.ensureResources();
    const prevTarget = renderer.getRenderTarget();
    this.extractMaterial!.uniforms.uInput.value = inputBuffer.texture;
    renderer.setRenderTarget(this.extractTarget);
    renderer.render(this.extractScene!, this.extractCamera!);
    this.blurPass!.render(renderer, this.extractTarget!, this.blurTarget!);
    renderer.setRenderTarget(prevTarget);
  }

  override dispose(): void {
    this.blurPass?.dispose();
    this.extractTarget?.dispose();
    this.blurTarget?.dispose();
    this.extractMaterial?.dispose();
    this.extractMesh?.geometry.dispose();
    this.blurPass = null;
    this.extractTarget = null;
    this.blurTarget = null;
    this.extractMaterial = null;
    this.extractMesh = null;
    this.extractScene = null;
    this.extractCamera = null;
    super.dispose();
  }
}

const STREAK_EXTRACT_FRAG = `
uniform sampler2D uInput;
uniform float uThreshold;
uniform float uSmoothing;
varying vec2 vUv;

void main() {
  vec3 c = max(texture2D(uInput, vUv).rgb, vec3(0.0));
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float mask = smoothstep(uThreshold, uThreshold + max(uSmoothing, 0.001), lum);
  vec3 excess = c * (max(lum - uThreshold, 0.0) / max(lum, 1e-4)) * mask;
  gl_FragColor = vec4(min(excess, vec3(24.0)), 1.0);
}
`;

const STREAK_BLUR_H_FRAG = `
uniform sampler2D uInput;
uniform float uStepX;
varying vec2 vUv;

void main() {
  vec3 acc = vec3(0.0);
  float wSum = 0.0;
  for (int i = -6; i <= 6; i++) {
    float fi = float(i);
    float w = exp(-(fi * fi) / 14.0);
    vec2 sUv = vec2(clamp(vUv.x + fi * uStepX, 0.0, 1.0), vUv.y);
    acc += max(texture2D(uInput, sUv).rgb, vec3(0.0)) * w;
    wSum += w;
  }
  gl_FragColor = vec4(acc / max(wSum, 1e-4), 1.0);
}
`;

const STREAK_COMPOSITE_FRAG = `
uniform sampler2D uStreakBuffer;
uniform float uStreakIntensity;
uniform vec3 uStreakTint;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uStreakIntensity <= 0.0) {
    outputColor = inputColor;
    return;
  }
  vec3 streak = max(texture2D(uStreakBuffer, uv).rgb, vec3(0.0)) * uStreakTint * uStreakIntensity;
  outputColor = vec4(max(inputColor.rgb, vec3(0.0)) + streak, inputColor.a);
}
`;

export interface AnamorphicStreakOptions extends Partial<AnamorphicStreakConfig> {
  blendFunction?: BlendFunction;
}

export class AnamorphicStreakEffect extends Effect {
  private quadScene: THREE.Scene | null = null;
  private quadCamera: THREE.OrthographicCamera | null = null;
  private quadMesh: THREE.Mesh | null = null;
  private extractMat: THREE.ShaderMaterial | null = null;
  private blurMat: THREE.ShaderMaterial | null = null;
  private rtA: THREE.WebGLRenderTarget | null = null;
  private rtB: THREE.WebGLRenderTarget | null = null;
  private size: [number, number] = [1, 1];
  private thresholdVal: number;
  private smoothingVal: number;
  private stretchVal: number;

  constructor(opts: AnamorphicStreakOptions = {}) {
    const intensity = clampNum(opts.intensity, 0, 4, DEFAULT_ANAMORPHIC_STREAK.intensity);
    const threshold = clampNum(opts.threshold, 0, 64, DEFAULT_ANAMORPHIC_STREAK.threshold);
    const smoothing = clampNum(opts.smoothing, 0.001, 4, DEFAULT_ANAMORPHIC_STREAK.smoothing);
    const stretch = clampNum(opts.stretch, 0.1, 4, DEFAULT_ANAMORPHIC_STREAK.stretch);
    const tint = opts.tint ?? DEFAULT_ANAMORPHIC_STREAK.tint;

    super("AnamorphicStreakEffect", STREAK_COMPOSITE_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ["uStreakBuffer", new THREE.Uniform(null)],
        ["uStreakIntensity", new THREE.Uniform(intensity)],
        ["uStreakTint", new THREE.Uniform(new THREE.Vector3(tint[0], tint[1], tint[2]))],
      ]),
    });
    this.thresholdVal = threshold;
    this.smoothingVal = smoothing;
    this.stretchVal = stretch;
  }

  get intensity(): number {
    return this.uniforms.get("uStreakIntensity")!.value as number;
  }

  set intensity(v: number) {
    this.uniforms.get("uStreakIntensity")!.value = clampNum(v, 0, 4, this.intensity);
  }

  get stretch(): number {
    return this.stretchVal;
  }

  set stretch(v: number) {
    this.stretchVal = clampNum(v, 0.1, 4, this.stretchVal);
  }

  get threshold(): number {
    return this.thresholdVal;
  }

  set threshold(v: number) {
    this.thresholdVal = clampNum(v, 0, 1e6, this.thresholdVal);
    if (this.extractMat) this.extractMat.uniforms.uThreshold.value = this.thresholdVal;
  }

  private ensureResources(): void {
    if (this.rtA) return;
    const w = Math.max(1, Math.floor(this.size[0] * 0.25));
    const h = Math.max(1, Math.floor(this.size[1] * 0.5));
    this.extractMat = new THREE.ShaderMaterial({
      uniforms: {
        uInput: { value: null },
        uThreshold: { value: this.thresholdVal },
        uSmoothing: { value: this.smoothingVal },
      },
      vertexShader: FULLSCREEN_VERT_GLSL1,
      fragmentShader: STREAK_EXTRACT_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        uInput: { value: null },
        uStepX: { value: 0.01 },
      },
      vertexShader: FULLSCREEN_VERT_GLSL1,
      fragmentShader: STREAK_BLUR_H_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.quadMesh = new THREE.Mesh(createFullscreenTriangleGeometry(), this.extractMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quadMesh);
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.rtA = new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.rtB = new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.uniforms.get("uStreakBuffer")!.value = this.rtA.texture;
  }

  override setSize(width: number, height: number): void {
    this.size = [Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height))];
    const w = Math.max(1, Math.floor(this.size[0] * 0.25));
    const h = Math.max(1, Math.floor(this.size[1] * 0.5));
    this.rtA?.setSize(w, h);
    this.rtB?.setSize(w, h);
  }

  override update(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget): void {
    if (this.intensity <= 0) return;
    this.ensureResources();
    const prevTarget = renderer.getRenderTarget();
    const invW = 1 / Math.max(1, this.rtA!.width);

    this.extractMat!.uniforms.uInput.value = inputBuffer.texture;
    this.quadMesh!.material = this.extractMat!;
    renderer.setRenderTarget(this.rtA);
    renderer.render(this.quadScene!, this.quadCamera!);

    this.quadMesh!.material = this.blurMat!;
    this.blurMat!.uniforms.uInput.value = this.rtA!.texture;
    this.blurMat!.uniforms.uStepX.value = invW * 1.8 * this.stretchVal;
    renderer.setRenderTarget(this.rtB);
    renderer.render(this.quadScene!, this.quadCamera!);

    this.blurMat!.uniforms.uInput.value = this.rtB!.texture;
    this.blurMat!.uniforms.uStepX.value = invW * 5.2 * this.stretchVal;
    renderer.setRenderTarget(this.rtA);
    renderer.render(this.quadScene!, this.quadCamera!);

    renderer.setRenderTarget(prevTarget);
  }

  override dispose(): void {
    this.rtA?.dispose();
    this.rtB?.dispose();
    this.extractMat?.dispose();
    this.blurMat?.dispose();
    this.quadMesh?.geometry.dispose();
    this.rtA = null;
    this.rtB = null;
    this.extractMat = null;
    this.blurMat = null;
    this.quadMesh = null;
    this.quadScene = null;
    this.quadCamera = null;
    super.dispose();
  }
}

const CAS_SHARPEN_FRAG = `
uniform float uSharpness;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uSharpness <= 0.0) {
    outputColor = inputColor;
    return;
  }
  vec3 c = clamp(inputColor.rgb, 0.0, 1.0);
  vec3 n = clamp(texture2D(inputBuffer, uv + vec2(0.0, texelSize.y)).rgb, 0.0, 1.0);
  vec3 s = clamp(texture2D(inputBuffer, uv - vec2(0.0, texelSize.y)).rgb, 0.0, 1.0);
  vec3 e = clamp(texture2D(inputBuffer, uv + vec2(texelSize.x, 0.0)).rgb, 0.0, 1.0);
  vec3 w = clamp(texture2D(inputBuffer, uv - vec2(texelSize.x, 0.0)).rgb, 0.0, 1.0);

  vec3 mn = min(c, min(min(n, s), min(e, w)));
  vec3 mx = max(c, max(max(n, s), max(e, w)));
  vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-5)), 0.0, 1.0));
  float peak = -1.0 / mix(8.0, 5.0, clamp(uSharpness, 0.0, 1.0));
  vec3 weight = amp * peak;
  vec3 sharpened = (c + (n + s + e + w) * weight) / (1.0 + 4.0 * weight);
  outputColor = vec4(clamp(sharpened, 0.0, 1.0), inputColor.a);
}
`;

export interface SharpenEffectOptions extends Partial<CasSharpenConfig> {
  blendFunction?: BlendFunction;
}

export class SharpenEffect extends Effect {
  constructor(opts: SharpenEffectOptions = {}) {
    const sharpness = clampNum(opts.sharpness, 0, 1, DEFAULT_CAS_SHARPEN.sharpness);
    super("SharpenEffect", CAS_SHARPEN_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, THREE.Uniform<number>>([
        ["uSharpness", new THREE.Uniform(sharpness)],
      ]),
    });
  }

  get sharpness(): number {
    return this.uniforms.get("uSharpness")!.value as number;
  }

  set sharpness(v: number) {
    this.uniforms.get("uSharpness")!.value = clampNum(v, 0, 1, this.sharpness);
  }
}

const HEAT_HAZE_FRAG = `
${PCG_GLSL_BLOCK}
uniform float uHazeIntensity;
uniform float uHazeFrequency;
uniform float uHazeSpeed;
uniform float uHazePlumeMask;
uniform float uHazeTime;
uniform float uShockRadius;
uniform float uShockWidth;
uniform float uShockStrength;
uniform vec2 uShockCenter;

float hazeValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = opticsHash12(i);
  float b = opticsHash12(i + vec2(1.0, 0.0));
  float c = opticsHash12(i + vec2(0.0, 1.0));
  float d = opticsHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uHazeIntensity <= 0.0 && uShockStrength <= 0.0) {
    outputColor = inputColor;
    return;
  }

  vec2 disp = vec2(0.0);
  if (uHazeIntensity > 0.0) {
    vec2 p = vec2(uv.x * uHazeFrequency * aspect, uv.y * uHazeFrequency - uHazeTime * uHazeSpeed);
    float n1 = hazeValueNoise(p) - 0.5;
    float n2 = hazeValueNoise(p * 2.13 + vec2(17.3, -9.1)) - 0.5;
    float plume = mix(1.0, smoothstep(0.0, 0.25, uv.y) * (1.0 - smoothstep(0.55, 1.0, uv.y)), uHazePlumeMask);
    disp += vec2(n1 * 0.7 + n2 * 0.3, (n2 - n1) * 0.45) * uHazeIntensity * plume;
  }

  if (uShockStrength > 0.0 && uShockRadius > 0.0) {
    vec2 d = (uv - uShockCenter) * vec2(aspect, 1.0);
    float dist = length(d);
    float ring = exp(-pow(max(abs(dist - uShockRadius) / max(uShockWidth, 0.004), 0.0), 2.0));
    vec2 dir = d / max(dist, 1e-4);
    disp += (dir / vec2(aspect, 1.0)) * ring * uShockStrength;
  }

  vec2 sUv = clamp(uv + disp, vec2(0.001), vec2(0.999));
  outputColor = texture2D(inputBuffer, sUv);
}
`;

export interface HeatHazeOptions extends Partial<HeatHazeConfig> {
  blendFunction?: BlendFunction;
}

export class HeatHazeEffect extends Effect {
  constructor(opts: HeatHazeOptions = {}) {
    const center = opts.shockwaveCenter ?? DEFAULT_HEAT_HAZE.shockwaveCenter;
    super("HeatHazeEffect", HEAT_HAZE_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, THREE.Uniform>([
        ["uHazeIntensity", new THREE.Uniform(clampNum(opts.intensity, 0, 0.15, DEFAULT_HEAT_HAZE.intensity))],
        ["uHazeFrequency", new THREE.Uniform(clampNum(opts.frequency, 1, 64, DEFAULT_HEAT_HAZE.frequency))],
        ["uHazeSpeed", new THREE.Uniform(clampNum(opts.speed, 0, 20, DEFAULT_HEAT_HAZE.speed))],
        ["uHazePlumeMask", new THREE.Uniform(clampNum(opts.plumeMask, 0, 1, DEFAULT_HEAT_HAZE.plumeMask))],
        ["uHazeTime", new THREE.Uniform(0)],
        ["uShockRadius", new THREE.Uniform(clampNum(opts.shockwaveRadius, 0, 2, DEFAULT_HEAT_HAZE.shockwaveRadius))],
        ["uShockWidth", new THREE.Uniform(clampNum(opts.shockwaveWidth, 0.005, 0.5, DEFAULT_HEAT_HAZE.shockwaveWidth))],
        ["uShockStrength", new THREE.Uniform(clampNum(opts.shockwaveStrength, 0, 0.2, DEFAULT_HEAT_HAZE.shockwaveStrength))],
        ["uShockCenter", new THREE.Uniform(new THREE.Vector2(center[0], center[1]))],
      ]),
    });
  }

  get intensity(): number {
    return this.uniforms.get("uHazeIntensity")!.value as number;
  }

  set intensity(v: number) {
    this.uniforms.get("uHazeIntensity")!.value = clampNum(v, 0, 0.15, this.intensity);
  }

  setTime(t: number): void {
    this.uniforms.get("uHazeTime")!.value = safeTime(t);
  }

  setShockwave(radius: number, strength: number, center?: readonly [number, number]): void {
    this.uniforms.get("uShockRadius")!.value = clampNum(radius, 0, 2, 0);
    this.uniforms.get("uShockStrength")!.value = clampNum(strength, 0, 0.2, 0);
    if (center) {
      (this.uniforms.get("uShockCenter")!.value as THREE.Vector2).set(
        clampNum(center[0], 0, 1, 0.5),
        clampNum(center[1], 0, 1, 0.5),
      );
    }
  }
}

const RAIN_GLASS_FRAG = `
${PCG_GLSL_BLOCK}
uniform float uRainIntensity;
uniform float uRainScale;
uniform float uRainSpeed;
uniform float uRainBlur;
uniform float uRainRefraction;
uniform float uRainTrailLength;
uniform float uRainTime;

vec3 rainLayer(vec2 uv, float scale, float speed, float trailLen, float t, float seedOffset) {
  vec2 grid = vec2(scale * aspect, scale * 0.55);
  vec2 p = uv * grid;
  p.y += t * speed * 0.35;
  vec2 id = floor(p);
  vec2 gv = fract(p) - 0.5;
  vec2 rnd = opticsHash22(id + vec2(seedOffset, seedOffset * 1.7));
  float phase = fract(t * speed * (0.65 + 0.5 * rnd.y) + rnd.x);
  float dropY = 0.42 - phase * 0.84;
  float dropX = (rnd.x - 0.5) * 0.62 + sin((uv.y * 8.0 + rnd.y * 6.28318)) * 0.08;
  vec2 d = (gv - vec2(dropX, dropY)) * vec2(1.0, 1.35);
  float dropMask = 1.0 - smoothstep(0.05, 0.16, length(d));

  float trailDistX = abs(gv.x - dropX);
  float aboveDrop = smoothstep(dropY, dropY + 0.06, gv.y) * (1.0 - smoothstep(dropY + trailLen * 0.55, dropY + trailLen * 0.85, gv.y));
  float trailMask = (1.0 - smoothstep(0.015, 0.065, trailDistX)) * aboveDrop * 0.65;
  float mask = clamp(max(dropMask, trailMask), 0.0, 1.0);
  vec2 normal = d * dropMask + vec2(gv.x - dropX, 0.0) * trailMask * 0.5;
  return vec3(normal, mask);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uRainIntensity <= 0.0) {
    outputColor = inputColor;
    return;
  }

  float t = floor(uRainTime * 60.0) / 60.0;
  vec3 l1 = rainLayer(uv, uRainScale, uRainSpeed, uRainTrailLength, t, 11.0);
  vec3 l2 = rainLayer(uv + vec2(0.37, 0.19), uRainScale * 1.65, uRainSpeed * 0.72, uRainTrailLength * 0.7, t, 53.0);
  float mask = clamp(max(l1.z, l2.z * 0.85) * uRainIntensity, 0.0, 1.0);
  vec2 refr = (l1.xy + l2.xy * 0.7) * uRainRefraction * uRainIntensity;

  vec2 sharpUv = clamp(uv - refr, vec2(0.001), vec2(0.999));
  vec4 sharpCol = texture2D(inputBuffer, sharpUv);

  float blurRad = uRainBlur * 0.0045 * uRainIntensity * (1.0 - mask);
  if (blurRad > 0.0001) {
    vec2 bx = vec2(blurRad / max(aspect, 0.1), 0.0);
    vec2 by = vec2(0.0, blurRad);
    vec4 blurred = (
      texture2D(inputBuffer, clamp(uv + bx + by, vec2(0.001), vec2(0.999))) +
      texture2D(inputBuffer, clamp(uv - bx + by, vec2(0.001), vec2(0.999))) +
      texture2D(inputBuffer, clamp(uv + bx - by, vec2(0.001), vec2(0.999))) +
      texture2D(inputBuffer, clamp(uv - bx - by, vec2(0.001), vec2(0.999)))
    ) * 0.25;
    outputColor = mix(blurred, sharpCol, mask);
    return;
  }

  outputColor = mix(inputColor, sharpCol, mask);
}
`;

export interface RainGlassOptions extends Partial<RainGlassConfig> {
  blendFunction?: BlendFunction;
}

export class RainGlassEffect extends Effect {
  constructor(opts: RainGlassOptions = {}) {
    super("RainGlassEffect", RAIN_GLASS_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, THREE.Uniform<number>>([
        ["uRainIntensity", new THREE.Uniform(clampNum(opts.intensity, 0, 1, DEFAULT_RAIN_GLASS.intensity))],
        ["uRainScale", new THREE.Uniform(clampNum(opts.scale, 1, 24, DEFAULT_RAIN_GLASS.scale))],
        ["uRainSpeed", new THREE.Uniform(clampNum(opts.speed, 0, 5, DEFAULT_RAIN_GLASS.speed))],
        ["uRainBlur", new THREE.Uniform(clampNum(opts.blur, 0, 1, DEFAULT_RAIN_GLASS.blur))],
        ["uRainRefraction", new THREE.Uniform(clampNum(opts.refraction, 0, 0.15, DEFAULT_RAIN_GLASS.refraction))],
        ["uRainTrailLength", new THREE.Uniform(clampNum(opts.trailLength, 0.1, 1.2, DEFAULT_RAIN_GLASS.trailLength))],
        ["uRainTime", new THREE.Uniform(0)],
      ]),
    });
  }

  get intensity(): number {
    return this.uniforms.get("uRainIntensity")!.value as number;
  }

  set intensity(v: number) {
    this.uniforms.get("uRainIntensity")!.value = clampNum(v, 0, 1, this.intensity);
  }

  setTime(t: number): void {
    this.uniforms.get("uRainTime")!.value = safeTime(t);
  }
}

const SKIN_SSS_FRAG_GLSL3 = `
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uColorBuffer;
uniform sampler2D uDepthBuffer;
uniform sampler2D uSkinMask;
uniform float uHasMask;
uniform vec2 uDir;
uniform float uStrength;
uniform float uWidth;
uniform float uDepthFalloff;
uniform float uCameraNear;
uniform float uCameraFar;
uniform float uIsPerspective;
uniform float uFovScale;

float linearizeDepth(float d) {
  if (uIsPerspective > 0.5) {
    float z = d * 2.0 - 1.0;
    return (2.0 * uCameraNear * uCameraFar) / max(uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear), 1e-4);
  }
  return mix(uCameraNear, uCameraFar, d);
}

float autoSkinMask(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float warmth = smoothstep(0.02, 0.18, c.r - c.b) * smoothstep(-0.02, 0.14, c.r - c.g);
  float chroma = smoothstep(0.03, 0.12, mx - mn);
  float lit = smoothstep(0.01, 0.08, mx);
  return warmth * chroma * lit;
}

void main() {
  vec4 center = texture(uColorBuffer, vUv);
  if (uStrength <= 0.0) {
    fragColor = center;
    return;
  }
  float rawDepth = texture(uDepthBuffer, vUv).r;
  if (rawDepth >= 0.9999 || rawDepth <= 0.0001) {
    fragColor = center;
    return;
  }

  float mask = uHasMask > 0.5 ? texture(uSkinMask, vUv).r : autoSkinMask(center.rgb);
  if (mask <= 0.001) {
    fragColor = center;
    return;
  }

  float centerZ = linearizeDepth(rawDepth);
  float stepScale = (uWidth * uFovScale) / max(centerZ, 0.15);

  const float offsets[7] = float[7](-3.0, -2.0, -1.0, 0.0, 1.0, 2.0, 3.0);
  const vec3 weights[7] = vec3[7](
    vec3(0.048, 0.015, 0.008),
    vec3(0.115, 0.064, 0.036),
    vec3(0.214, 0.218, 0.172),
    vec3(0.246, 0.406, 0.568),
    vec3(0.214, 0.218, 0.172),
    vec3(0.115, 0.064, 0.036),
    vec3(0.048, 0.015, 0.008)
  );

  vec3 accum = vec3(0.0);
  vec3 weightSum = vec3(0.0);
  for (int i = 0; i < 7; i++) {
    vec2 sUv = clamp(vUv + uDir * offsets[i] * stepScale, vec2(0.001), vec2(0.999));
    vec3 sCol = max(texture(uColorBuffer, sUv).rgb, vec3(0.0));
    float sDepth = texture(uDepthBuffer, sUv).r;
    float sZ = linearizeDepth(sDepth);
    float dz = abs(centerZ - sZ);
    float reject = exp(-dz / max(uDepthFalloff, 0.001));
    vec3 w = weights[i] * reject;
    accum += sCol * w;
    weightSum += w;
  }

  vec3 scattered = accum / max(weightSum, vec3(1e-4));
  vec3 outCol = mix(center.rgb, scattered, clamp(uStrength * mask, 0.0, 1.0));
  fragColor = vec4(outCol, center.a);
}
`;

export interface SkinSSSPassOptions extends Partial<SkinSSSConfig> {
  maskTexture?: THREE.Texture | null;
}

export class SkinSSSPass extends Pass {
  private readonly matH: THREE.ShaderMaterial;
  private readonly matV: THREE.ShaderMaterial;
  private readonly tempTarget: THREE.WebGLRenderTarget;
  private depthTexture: THREE.Texture | null = null;
  private widthPx = 1;
  private heightPx = 1;
  private boundCamera: THREE.Camera | null;
  private readonly explicitFovDeg: number | null;

  constructor(camera: THREE.Camera, opts: SkinSSSPassOptions = {}) {
    super("SkinSSSPass");
    this.needsDepthTexture = true;
    this.boundCamera = camera;
    this.explicitFovDeg =
      opts.fovDeg !== undefined && Number.isFinite(opts.fovDeg)
        ? clampNum(opts.fovDeg, 5, 160, DEFAULT_SKIN_SSS.fovDeg)
        : null;

    const strength = clampNum(opts.strength, 0, 1, DEFAULT_SKIN_SSS.strength);
    const width = clampNum(opts.width, 0.001, 0.2, DEFAULT_SKIN_SSS.width);
    const depthFalloff = clampNum(opts.depthFalloff, 0.005, 2, DEFAULT_SKIN_SSS.depthFalloff);
    const fovDeg = this.explicitFovDeg ?? DEFAULT_SKIN_SSS.fovDeg;
    const fovScale = 1 / Math.tan((fovDeg * Math.PI) / 360);

    const makeMat = () =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: FULLSCREEN_VERT_GLSL3,
        fragmentShader: SKIN_SSS_FRAG_GLSL3,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          uColorBuffer: { value: null },
          uDepthBuffer: { value: null },
          uSkinMask: { value: opts.maskTexture ?? null },
          uHasMask: { value: opts.maskTexture ? 1 : 0 },
          uDir: { value: new THREE.Vector2(1, 0) },
          uStrength: { value: strength },
          uWidth: { value: width },
          uDepthFalloff: { value: depthFalloff },
          uCameraNear: { value: 0.1 },
          uCameraFar: { value: 100 },
          uIsPerspective: { value: 1 },
          uFovScale: { value: fovScale },
        },
      });

    this.matH = makeMat();
    this.matV = makeMat();
    this.fullscreenMaterial = this.matH;
    this.tempTarget = new THREE.WebGLRenderTarget(1, 1, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.syncCamera(camera);
  }

  get strength(): number {
    return this.matH.uniforms.uStrength.value as number;
  }

  set strength(v: number) {
    const safe = clampNum(v, 0, 1, this.strength);
    this.matH.uniforms.uStrength.value = safe;
    this.matV.uniforms.uStrength.value = safe;
  }

  setMaskTexture(tex: THREE.Texture | null): void {
    this.matH.uniforms.uSkinMask.value = tex;
    this.matV.uniforms.uSkinMask.value = tex;
    this.matH.uniforms.uHasMask.value = tex ? 1 : 0;
    this.matV.uniforms.uHasMask.value = tex ? 1 : 0;
  }

  syncCamera(camera: THREE.Camera): void {
    this.boundCamera = camera;
    const isPersp = Boolean((camera as THREE.PerspectiveCamera).isPerspectiveCamera);
    const cam = camera as THREE.PerspectiveCamera;
    const near = Number.isFinite(cam.near) ? cam.near : 0.1;
    const far = Number.isFinite(cam.far) ? cam.far : 100;
    const fov =
      this.explicitFovDeg ??
      (isPersp && Number.isFinite(cam.fov)
        ? clampNum(cam.fov, 5, 160, DEFAULT_SKIN_SSS.fovDeg)
        : DEFAULT_SKIN_SSS.fovDeg);
    const fovScale = 1 / Math.tan((fov * Math.PI) / 360);
    for (const m of [this.matH, this.matV]) {
      m.uniforms.uCameraNear.value = near;
      m.uniforms.uCameraFar.value = far;
      m.uniforms.uIsPerspective.value = isPersp ? 1 : 0;
      m.uniforms.uFovScale.value = fovScale;
    }
  }

  override set mainCamera(camera: THREE.Camera) {
    this.syncCamera(camera);
  }

  override setDepthTexture(depthTexture: THREE.Texture): void {
    this.depthTexture = depthTexture;
    this.matH.uniforms.uDepthBuffer.value = depthTexture;
    this.matV.uniforms.uDepthBuffer.value = depthTexture;
  }

  override setSize(width: number, height: number): void {
    this.widthPx = Math.max(1, Math.floor(width));
    this.heightPx = Math.max(1, Math.floor(height));
    this.tempTarget.setSize(this.widthPx, this.heightPx);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    inputBuffer: THREE.WebGLRenderTarget,
    outputBuffer: THREE.WebGLRenderTarget | null,
  ): void {
    if (this.boundCamera) this.syncCamera(this.boundCamera);
    const aspect = this.widthPx / Math.max(1, this.heightPx);
    (this.matH.uniforms.uDir.value as THREE.Vector2).set(1 / Math.max(aspect, 0.1), 0);
    (this.matV.uniforms.uDir.value as THREE.Vector2).set(0, 1);

    this.matH.uniforms.uColorBuffer.value = inputBuffer.texture;
    this.matH.uniforms.uDepthBuffer.value = this.depthTexture;
    this.fullscreenMaterial = this.matH;
    renderer.setRenderTarget(this.tempTarget);
    renderer.render(this.scene, this.camera);

    this.matV.uniforms.uColorBuffer.value = this.tempTarget.texture;
    this.matV.uniforms.uDepthBuffer.value = this.depthTexture;
    this.fullscreenMaterial = this.matV;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
  }

  override dispose(): void {
    this.tempTarget.dispose();
    this.matH.dispose();
    this.matV.dispose();
    super.dispose();
  }
}

const VOL_FOG_MARCH_FRAG_GLSL3 = `
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uDepthBuffer;
uniform mat4 uInvProjection;
uniform mat4 uCameraMatrixWorld;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uIntensity;
uniform float uDensity;
uniform float uHeightFalloff;
uniform float uBaseHeight;
uniform float uAnisotropy;
uniform float uSteps;
uniform float uMaxDistance;
uniform float uNoiseStrength;
uniform float uNoiseScale;
uniform float uTime;
uniform float uIsOrtho;

uint vfPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float vfHash13(vec3 p) {
  uvec3 q = uvec3(ivec3(floor(p)));
  uint h = vfPcg(q.x + vfPcg(q.y + vfPcg(q.z)));
  return float(h >> 8u) * (1.0 / 16777216.0);
}

float vfNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = vfHash13(i + vec3(0.0, 0.0, 0.0));
  float n100 = vfHash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = vfHash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = vfHash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = vfHash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = vfHash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = vfHash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = vfHash13(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.001);
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(denom, 0.001), 1.5));
}

void main() {
  if (uIntensity <= 0.0 || uDensity <= 0.0) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float rawDepth = texture(uDepthBuffer, vUv).r;
  vec4 clipEnd = vec4(vUv * 2.0 - 1.0, min(rawDepth, 0.99999) * 2.0 - 1.0, 1.0);
  vec4 viewEnd = uInvProjection * clipEnd;
  vec3 viewPos = viewEnd.xyz / max(abs(viewEnd.w), 1e-6) * sign(viewEnd.w);
  vec3 worldEnd = (uCameraMatrixWorld * vec4(viewPos, 1.0)).xyz;
  vec3 rayStart = uCameraPos;
  if (uIsOrtho > 0.5) {
    vec4 viewStart = uInvProjection * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
    vec3 viewOrigin = viewStart.xyz / max(abs(viewStart.w), 1e-6) * sign(viewStart.w);
    rayStart = (uCameraMatrixWorld * vec4(viewOrigin, 1.0)).xyz;
  }
  vec3 rayVec = worldEnd - rayStart;
  float rayDist = min(length(rayVec), uMaxDistance);
  vec3 rayDir = rayVec / max(length(rayVec), 1e-5);

  float steps = clamp(uSteps, 6.0, 48.0);
  float dt = rayDist / steps;
  float qFrame = mod(floor(uTime * 24.0), 65536.0);
  float jitter = vfHash13(vec3(floor(gl_FragCoord.xy), qFrame));
  float phase = hgPhase(dot(rayDir, uSunDir), clamp(uAnisotropy, -0.9, 0.92));

  vec3 scatter = vec3(0.0);
  float transmittance = 1.0;

  for (int i = 0; i < 48; i++) {
    if (float(i) >= steps) break;
    float dist = (float(i) + jitter) * dt;
    vec3 pos = rayStart + rayDir * dist;
    float h = max(pos.y - uBaseHeight, 0.0);
    float heightDensity = exp(-h * uHeightFalloff);
    float n = uNoiseStrength > 0.0
      ? mix(1.0, 0.55 + 0.9 * vfNoise3(pos * uNoiseScale + vec3(uTime * 0.08, 0.0, 0.0)), uNoiseStrength)
      : 1.0;
    float localDensity = uDensity * heightDensity * n;
    float stepTrans = exp(-localDensity * dt);
    vec3 lightTerm = uFogColor * 0.65 + uSunColor * (phase * 1.8);
    scatter += transmittance * lightTerm * (1.0 - stepTrans);
    transmittance *= stepTrans;
    if (transmittance < 0.01) break;
  }

  fragColor = vec4(scatter * uIntensity, mix(1.0, transmittance, clamp(uIntensity, 0.0, 1.0)));
}
`;

const VOL_FOG_COMPOSITE_FRAG_GLSL3 = `
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uColorBuffer;
uniform sampler2D uDepthBuffer;
uniform sampler2D uFogBuffer;
uniform vec2 uFogTexelSize;

void main() {
  vec4 baseCol = texture(uColorBuffer, vUv);
  float centerD = texture(uDepthBuffer, vUv).r;
  vec4 acc = vec4(0.0);
  float wSum = 0.0;

  vec2 offs[5] = vec2[5](
    vec2(0.0, 0.0),
    vec2(uFogTexelSize.x, 0.0),
    vec2(-uFogTexelSize.x, 0.0),
    vec2(0.0, uFogTexelSize.y),
    vec2(0.0, -uFogTexelSize.y)
  );

  for (int i = 0; i < 5; i++) {
    vec2 sUv = clamp(vUv + offs[i], vec2(0.001), vec2(0.999));
    float sD = texture(uDepthBuffer, sUv).r;
    float w = exp(-abs(centerD - sD) * 180.0) * (i == 0 ? 2.0 : 1.0);
    acc += texture(uFogBuffer, sUv) * w;
    wSum += w;
  }

  vec4 fog = acc / max(wSum, 1e-4);
  vec3 outRgb = max(baseCol.rgb, vec3(0.0)) * fog.a + max(fog.rgb, vec3(0.0));
  fragColor = vec4(outRgb, baseCol.a);
}
`;

export interface VolumetricFogPassOptions extends Partial<VolumetricFogConfig> {}

export class VolumetricFogPass extends Pass {
  private readonly marchMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly fogTarget: THREE.WebGLRenderTarget;
  private depthTexture: THREE.Texture | null = null;
  private boundCamera: THREE.Camera | null;
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();

  constructor(camera: THREE.Camera, opts: VolumetricFogPassOptions = {}) {
    super("VolumetricFogPass");
    this.needsDepthTexture = true;
    this.boundCamera = camera;

    const fogColor = opts.fogColor ?? DEFAULT_VOLUMETRIC_FOG.fogColor;
    const sunColor = opts.sunColor ?? DEFAULT_VOLUMETRIC_FOG.sunColor;
    const sunDir = opts.sunDir ?? [0.4, 0.75, 0.52];

    this.marchMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT_GLSL3,
      fragmentShader: VOL_FOG_MARCH_FRAG_GLSL3,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uDepthBuffer: { value: null },
        uInvProjection: { value: new THREE.Matrix4() },
        uCameraMatrixWorld: { value: new THREE.Matrix4() },
        uCameraPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(sunDir[0], sunDir[1], sunDir[2]).normalize() },
        uSunColor: { value: new THREE.Vector3(sunColor[0], sunColor[1], sunColor[2]) },
        uFogColor: { value: new THREE.Vector3(fogColor[0], fogColor[1], fogColor[2]) },
        uIntensity: { value: clampNum(opts.intensity, 0, 2, DEFAULT_VOLUMETRIC_FOG.intensity) },
        uDensity: { value: clampNum(opts.density, 0, 2, DEFAULT_VOLUMETRIC_FOG.density) },
        uHeightFalloff: {
          value: clampNum(opts.heightFalloff, 0.001, 4, DEFAULT_VOLUMETRIC_FOG.heightFalloff),
        },
        uBaseHeight: { value: clampNum(opts.baseHeight, -500, 500, DEFAULT_VOLUMETRIC_FOG.baseHeight) },
        uAnisotropy: { value: clampNum(opts.anisotropy, -0.9, 0.92, DEFAULT_VOLUMETRIC_FOG.anisotropy) },
        uSteps: { value: Math.round(clampNum(opts.steps, 6, 48, DEFAULT_VOLUMETRIC_FOG.steps)) },
        uMaxDistance: { value: clampNum(opts.maxDistance, 2, 1000, DEFAULT_VOLUMETRIC_FOG.maxDistance) },
        uNoiseStrength: {
          value: clampNum(opts.noiseStrength, 0, 1, DEFAULT_VOLUMETRIC_FOG.noiseStrength),
        },
        uNoiseScale: { value: clampNum(opts.noiseScale, 0.005, 4, DEFAULT_VOLUMETRIC_FOG.noiseScale) },
        uTime: { value: 0 },
        uIsOrtho: { value: 0 },
      },
    });

    this.compositeMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT_GLSL3,
      fragmentShader: VOL_FOG_COMPOSITE_FRAG_GLSL3,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uColorBuffer: { value: null },
        uDepthBuffer: { value: null },
        uFogBuffer: { value: null },
        uFogTexelSize: { value: new THREE.Vector2(1, 1) },
      },
    });

    this.fogTarget = new THREE.WebGLRenderTarget(1, 1, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.compositeMat.uniforms.uFogBuffer.value = this.fogTarget.texture;
    this.fullscreenMaterial = this.marchMat;
    this.syncCamera(camera);
  }

  get intensity(): number {
    return this.marchMat.uniforms.uIntensity.value as number;
  }

  set intensity(v: number) {
    this.marchMat.uniforms.uIntensity.value = clampNum(v, 0, 2, this.intensity);
  }

  get density(): number {
    return this.marchMat.uniforms.uDensity.value as number;
  }

  set density(v: number) {
    this.marchMat.uniforms.uDensity.value = clampNum(v, 0, 2, this.density);
  }

  setTime(t: number): void {
    this.marchMat.uniforms.uTime.value = safeTime(t);
  }

  setSunDirection(dir: THREE.Vector3 | readonly [number, number, number] | THREE.Light): void {
    const out = this.marchMat.uniforms.uSunDir.value as THREE.Vector3;
    if ((dir as THREE.Light).isLight) {
      const light = dir as THREE.DirectionalLight;
      light.getWorldPosition(this.tmpVec);
      if (light.target) {
        light.target.getWorldPosition(this.tmpTarget);
        this.tmpVec.sub(this.tmpTarget);
      }
      if (this.tmpVec.lengthSq() > 1e-8) out.copy(this.tmpVec).normalize();
      return;
    }
    if (Array.isArray(dir)) {
      this.tmpVec.set(dir[0], dir[1], dir[2]);
      if (this.tmpVec.lengthSq() > 1e-8) out.copy(this.tmpVec).normalize();
      return;
    }
    const vec = dir as THREE.Vector3;
    if (vec.lengthSq() > 1e-8) out.copy(vec).normalize();
  }

  syncCamera(camera: THREE.Camera): void {
    this.boundCamera = camera;
    camera.getWorldPosition(this.marchMat.uniforms.uCameraPos.value as THREE.Vector3);
    (this.marchMat.uniforms.uInvProjection.value as THREE.Matrix4).copy(
      camera.projectionMatrixInverse,
    );
    (this.marchMat.uniforms.uCameraMatrixWorld.value as THREE.Matrix4).copy(camera.matrixWorld);
    this.marchMat.uniforms.uIsOrtho.value = (camera as THREE.OrthographicCamera)
      .isOrthographicCamera
      ? 1
      : 0;
  }

  override set mainCamera(camera: THREE.Camera) {
    this.syncCamera(camera);
  }

  override setDepthTexture(depthTexture: THREE.Texture): void {
    this.depthTexture = depthTexture;
    this.marchMat.uniforms.uDepthBuffer.value = depthTexture;
    this.compositeMat.uniforms.uDepthBuffer.value = depthTexture;
  }

  override setSize(width: number, height: number): void {
    const hw = Math.max(1, Math.floor(width * 0.5));
    const hh = Math.max(1, Math.floor(height * 0.5));
    this.fogTarget.setSize(hw, hh);
    (this.compositeMat.uniforms.uFogTexelSize.value as THREE.Vector2).set(1 / hw, 1 / hh);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    inputBuffer: THREE.WebGLRenderTarget,
    outputBuffer: THREE.WebGLRenderTarget | null,
  ): void {
    if (this.boundCamera) this.syncCamera(this.boundCamera);
    this.marchMat.uniforms.uDepthBuffer.value = this.depthTexture;
    this.fullscreenMaterial = this.marchMat;
    renderer.setRenderTarget(this.fogTarget);
    renderer.render(this.scene, this.camera);

    this.compositeMat.uniforms.uColorBuffer.value = inputBuffer.texture;
    this.compositeMat.uniforms.uDepthBuffer.value = this.depthTexture;
    this.fullscreenMaterial = this.compositeMat;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
  }

  override dispose(): void {
    this.fogTarget.dispose();
    this.marchMat.dispose();
    this.compositeMat.dispose();
    super.dispose();
  }
}
