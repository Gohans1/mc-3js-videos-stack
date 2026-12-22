import {
  BlendFunction,
  CopyMaterial,
  Effect,
  EffectAttribute,
  GaussianBlurMaterial,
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

type GaussianBlurMatLike = GaussianBlurMaterial & {
  direction: THREE.Vector2;
  inputBuffer: THREE.Texture | null;
  setSize: (width: number, height: number) => void;
};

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
  private tightScratch: THREE.WebGLRenderTarget | null = null;
  private wideScratch: THREE.WebGLRenderTarget | null = null;
  private wideTarget: THREE.WebGLRenderTarget | null = null;
  private tightBlurMat: GaussianBlurMatLike | null = null;
  private wideBlurMat: GaussianBlurMatLike | null = null;
  private frameBufferType: THREE.TextureDataType = THREE.HalfFloatType;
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
    const next = clampNum(v, 0, 4, this.intensity);
    this.uniforms.get("uHalationIntensity")!.value = next;
    if (next <= 0) this.releaseTargets();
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

  releaseTargets(): void {
    this.extractTarget?.dispose();
    this.tightScratch?.dispose();
    this.wideScratch?.dispose();
    this.wideTarget?.dispose();
    this.extractTarget = null;
    this.tightScratch = null;
    this.wideScratch = null;
    this.wideTarget = null;
    this.uniforms.get("uHalationTight")!.value = null;
    this.uniforms.get("uHalationWide")!.value = null;
    if (this.extractMaterial) this.extractMaterial.uniforms.uInput.value = null;
    if (this.tightBlurMat) this.tightBlurMat.inputBuffer = null;
    if (this.wideBlurMat) this.wideBlurMat.inputBuffer = null;
  }

  private ensureResources(): void {
    if (!this.extractMaterial) {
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

      const tightKernel = this.spreadVal < 0.75 ? 11 : 15;
      const wideKernel = this.spreadVal > 1.25 ? 43 : 35;
      this.tightBlurMat = new GaussianBlurMaterial({
        kernelSize: tightKernel,
      }) as GaussianBlurMatLike;
      this.wideBlurMat = new GaussianBlurMaterial({
        kernelSize: wideKernel,
      }) as GaussianBlurMatLike;
      if (this.frameBufferType !== THREE.UnsignedByteType) {
        this.tightBlurMat.defines.FRAMEBUFFER_PRECISION_HIGH = "1";
        this.wideBlurMat.defines.FRAMEBUFFER_PRECISION_HIGH = "1";
      }
    }

    if (this.extractTarget) return;
    const w = Math.max(1, Math.floor(this.size[0] * 0.5));
    const h = Math.max(1, Math.floor(this.size[1] * 0.5));
    const qw = Math.max(1, Math.floor(this.size[0] * 0.25));
    const qh = Math.max(1, Math.floor(this.size[1] * 0.25));

    this.extractTarget = new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.tightScratch = new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.wideScratch = new THREE.WebGLRenderTarget(qw, qh, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.wideTarget = new THREE.WebGLRenderTarget(qw, qh, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.tightBlurMat!.setSize(w, h);
    this.wideBlurMat!.setSize(qw, qh);
    this.uniforms.get("uHalationTight")!.value = this.extractTarget.texture;
    this.uniforms.get("uHalationWide")!.value = this.wideTarget.texture;
  }

  override initialize(
    _renderer: THREE.WebGLRenderer,
    _alpha: boolean,
    frameBufferType: THREE.TextureDataType,
  ): void {
    this.frameBufferType = frameBufferType;
    if (frameBufferType !== THREE.UnsignedByteType) {
      if (this.tightBlurMat) {
        this.tightBlurMat.defines.FRAMEBUFFER_PRECISION_HIGH = "1";
        this.tightBlurMat.needsUpdate = true;
      }
      if (this.wideBlurMat) {
        this.wideBlurMat.defines.FRAMEBUFFER_PRECISION_HIGH = "1";
        this.wideBlurMat.needsUpdate = true;
      }
    }
  }

  override setSize(width: number, height: number): void {
    this.size = [Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height))];
    const w = Math.max(1, Math.floor(this.size[0] * 0.5));
    const h = Math.max(1, Math.floor(this.size[1] * 0.5));
    const qw = Math.max(1, Math.floor(this.size[0] * 0.25));
    const qh = Math.max(1, Math.floor(this.size[1] * 0.25));
    this.tightBlurMat?.setSize(w, h);
    this.wideBlurMat?.setSize(qw, qh);
    if (!this.extractTarget) return;
    this.extractTarget.setSize(w, h);
    this.tightScratch?.setSize(w, h);
    this.wideScratch?.setSize(qw, qh);
    this.wideTarget?.setSize(qw, qh);
  }

  override update(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget): void {
    if (this.intensity <= 0) {
      if (this.extractTarget) this.releaseTargets();
      return;
    }
    this.ensureResources();
    const prevTarget = renderer.getRenderTarget();
    const mesh = this.extractMesh!;
    const scene = this.extractScene!;
    const cam = this.extractCamera!;

    this.extractMaterial!.uniforms.uInput.value = inputBuffer.texture;
    mesh.material = this.extractMaterial!;
    renderer.setRenderTarget(this.extractTarget);
    renderer.render(scene, cam);

    const tightMat = this.tightBlurMat!;
    mesh.material = tightMat;
    tightMat.direction.set(1, 0);
    tightMat.inputBuffer = this.extractTarget!.texture;
    renderer.setRenderTarget(this.tightScratch);
    renderer.render(scene, cam);
    tightMat.direction.set(0, 1);
    tightMat.inputBuffer = this.tightScratch!.texture;
    renderer.setRenderTarget(this.extractTarget);
    renderer.render(scene, cam);

    const wideMat = this.wideBlurMat!;
    mesh.material = wideMat;
    wideMat.direction.set(1, 0);
    wideMat.inputBuffer = this.extractTarget!.texture;
    renderer.setRenderTarget(this.wideScratch);
    renderer.render(scene, cam);
    wideMat.direction.set(0, 1);
    wideMat.inputBuffer = this.wideScratch!.texture;
    renderer.setRenderTarget(this.wideTarget);
    renderer.render(scene, cam);

    mesh.material = this.extractMaterial!;
    renderer.setRenderTarget(prevTarget);
  }

  override dispose(): void {
    this.releaseTargets();
    this.tightBlurMat?.dispose();
    this.wideBlurMat?.dispose();
    this.extractMaterial?.dispose();
    this.extractMesh?.geometry.dispose();
    this.tightBlurMat = null;
    this.wideBlurMat = null;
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
uniform sampler2D uCsMask;
uniform float uCsHasMask;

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
  vec3 rawN = cross(dFdx(origin), dFdy(origin));
  float nLen = length(rawN);
  if (nLen < 1e-8) {
    outputColor = inputColor;
    return;
  }
  vec3 viewN = rawN / nLen;
  if (dot(viewN, -origin) < 0.0) viewN = -viewN;
  float nDotL = dot(viewN, uCsSunDirView);
  float facingAtten = smoothstep(0.05, 0.25, nDotL);
  if (facingAtten <= 0.001) {
    outputColor = inputColor;
    return;
  }
  float viewDist = max(abs(origin.z), 0.1);
  vec3 rayOrigin = origin + viewN * (0.002 * viewDist);
  float scaledBias = uCsBias * max(1.0, viewDist * 0.15);
  float scaledThickness = uCsThickness * max(1.0, viewDist * 0.1);

  float steps = clamp(uCsSteps, 4.0, 16.0);
  float stepLen = uCsMaxDistance / steps;
  float qFrame = mod(floor(uCsTime * 24.0), 65536.0);
  float jitter = opticsHash13(vec3(floor(gl_FragCoord.xy), qFrame));
  float occl = 0.0;

  for (int i = 0; i < 16; i++) {
    if (float(i) >= steps) break;
    float dist = (float(i) + 0.35 + jitter * 0.65) * stepLen;
    vec3 rayPos = rayOrigin + uCsSunDirView * dist;
    vec4 clip = uCsProjection * vec4(rayPos, 1.0);
    if (abs(clip.w) < 1e-6) break;
    vec3 ndc = clip.xyz / clip.w;
    vec2 sUv = ndc.xy * 0.5 + 0.5;
    if (sUv.x <= 0.001 || sUv.x >= 0.999 || sUv.y <= 0.001 || sUv.y >= 0.999) break;

    float sampleDepth = readDepth(sUv);
    if (sampleDepth >= 0.9999 || sampleDepth <= 0.0001) continue;
    float sceneZ = getViewZ(sampleDepth);
    float diff = sceneZ - rayPos.z;
    if (diff > scaledBias && diff < scaledThickness) {
      float edgeDist = min(min(sUv.x, 1.0 - sUv.x), min(sUv.y, 1.0 - sUv.y));
      float edgeAtten = smoothstep(0.0, max(uCsEdgeFade, 0.001), edgeDist);
      float distAtten = 1.0 - (dist / max(uCsMaxDistance, 0.001));
      float thickAtten = 1.0 - smoothstep(scaledThickness * 0.55, scaledThickness, diff);
      occl = max(occl, edgeAtten * distAtten * thickAtten);
    }
  }

  float shadow = 1.0 - clamp(occl * uCsIntensity * facingAtten, 0.0, 0.92);
  if (uCsHasMask > 0.5) shadow = mix(shadow, 1.0, texture2D(uCsMask, uv).a);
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
  maskSource: (() => THREE.Texture | null) | null = null;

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
        ["uCsMask", new THREE.Uniform(null)],
        ["uCsHasMask", new THREE.Uniform(0)],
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
      light.updateWorldMatrix(true, false);
      light.getWorldPosition(this.tmpVec);
      if (light.target) {
        light.target.updateWorldMatrix(true, false);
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
    const mask = this.maskSource?.() ?? null;
    this.uniforms.get("uCsMask")!.value = mask;
    this.uniforms.get("uCsHasMask")!.value = mask ? 1 : 0;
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
  private blurMat: GaussianBlurMatLike | null = null;
  private frameBufferType: THREE.TextureDataType = THREE.HalfFloatType;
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
    const next = clampNum(v, 0, 4, this.intensity);
    this.uniforms.get("uFlareIntensity")!.value = next;
    if (next <= 0) this.releaseTargets();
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

  releaseTargets(): void {
    this.extractTarget?.dispose();
    this.blurTarget?.dispose();
    this.extractTarget = null;
    this.blurTarget = null;
    this.uniforms.get("uFlareBuffer")!.value = null;
    if (this.extractMaterial) this.extractMaterial.uniforms.uInput.value = null;
    if (this.blurMat) this.blurMat.inputBuffer = null;
  }

  private ensureResources(): void {
    if (!this.extractMaterial) {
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

      this.blurMat = new GaussianBlurMaterial({ kernelSize: 15 }) as GaussianBlurMatLike;
      if (this.frameBufferType !== THREE.UnsignedByteType) {
        this.blurMat.defines.FRAMEBUFFER_PRECISION_HIGH = "1";
      }
    }

    if (this.extractTarget) return;
    const qw = Math.max(1, Math.floor(this.size[0] * 0.25));
    const qh = Math.max(1, Math.floor(this.size[1] * 0.25));
    this.extractTarget = new THREE.WebGLRenderTarget(qw, qh, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.blurTarget = new THREE.WebGLRenderTarget(qw, qh, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.blurMat!.setSize(qw, qh);
    this.uniforms.get("uFlareBuffer")!.value = this.extractTarget.texture;
  }

  override initialize(
    _renderer: THREE.WebGLRenderer,
    _alpha: boolean,
    frameBufferType: THREE.TextureDataType,
  ): void {
    this.frameBufferType = frameBufferType;
    if (frameBufferType !== THREE.UnsignedByteType && this.blurMat) {
      this.blurMat.defines.FRAMEBUFFER_PRECISION_HIGH = "1";
      this.blurMat.needsUpdate = true;
    }
  }

  override setSize(width: number, height: number): void {
    this.size = [Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height))];
    const qw = Math.max(1, Math.floor(this.size[0] * 0.25));
    const qh = Math.max(1, Math.floor(this.size[1] * 0.25));
    this.blurMat?.setSize(qw, qh);
    if (!this.extractTarget) return;
    this.extractTarget.setSize(qw, qh);
    this.blurTarget?.setSize(qw, qh);
  }

  override update(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget): void {
    if (this.intensity <= 0) {
      if (this.extractTarget) this.releaseTargets();
      return;
    }
    this.ensureResources();
    const prevTarget = renderer.getRenderTarget();
    const mesh = this.extractMesh!;
    const scene = this.extractScene!;
    const cam = this.extractCamera!;

    this.extractMaterial!.uniforms.uInput.value = inputBuffer.texture;
    mesh.material = this.extractMaterial!;
    renderer.setRenderTarget(this.extractTarget);
    renderer.render(scene, cam);

    const blurMat = this.blurMat!;
    mesh.material = blurMat;
    blurMat.direction.set(1, 0);
    blurMat.inputBuffer = this.extractTarget!.texture;
    renderer.setRenderTarget(this.blurTarget);
    renderer.render(scene, cam);
    blurMat.direction.set(0, 1);
    blurMat.inputBuffer = this.blurTarget!.texture;
    renderer.setRenderTarget(this.extractTarget);
    renderer.render(scene, cam);

    mesh.material = this.extractMaterial!;
    renderer.setRenderTarget(prevTarget);
  }

  override dispose(): void {
    this.releaseTargets();
    this.blurMat?.dispose();
    this.extractMaterial?.dispose();
    this.extractMesh?.geometry.dispose();
    this.blurMat = null;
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
    const next = clampNum(v, 0, 4, this.intensity);
    this.uniforms.get("uStreakIntensity")!.value = next;
    if (next <= 0) this.releaseTargets();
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

  releaseTargets(): void {
    this.rtA?.dispose();
    this.rtB?.dispose();
    this.rtA = null;
    this.rtB = null;
    this.uniforms.get("uStreakBuffer")!.value = null;
    if (this.extractMat) this.extractMat.uniforms.uInput.value = null;
    if (this.blurMat) this.blurMat.uniforms.uInput.value = null;
  }

  private ensureResources(): void {
    if (!this.extractMat) {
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
    }

    if (this.rtA) return;
    const w = Math.max(1, Math.floor(this.size[0] * 0.25));
    const h = Math.max(1, Math.floor(this.size[1] * 0.5));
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
    if (!this.rtA) return;
    const w = Math.max(1, Math.floor(this.size[0] * 0.25));
    const h = Math.max(1, Math.floor(this.size[1] * 0.5));
    this.rtA.setSize(w, h);
    this.rtB?.setSize(w, h);
  }

  override update(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget): void {
    if (this.intensity <= 0) {
      if (this.rtA) this.releaseTargets();
      return;
    }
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
    this.releaseTargets();
    this.extractMat?.dispose();
    this.blurMat?.dispose();
    this.quadMesh?.geometry.dispose();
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
uniform float uBevelDispersion;
uniform float uBevelWidth;
uniform float uRimSplash;
uniform float uSprayExposure;
uniform float uSnellDroplets;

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

vec2 rainWetPearl(vec2 p, vec2 radii) {
  vec2 q = p / max(radii, vec2(0.05));
  float d = length(q);
  float aa = 0.58 / max(0.15, min(radii.x, radii.y));
  float body = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, d);
  float edge = 1.0 - smoothstep(0.94, 1.0 + aa * 1.6, d);
  vec2 cOff = q - vec2(-0.31, 0.39);
  float catchlight = exp(-11.0 * dot(cOff, cOff));
  float foot = exp(-18.0 * pow(abs(q.y + 0.61), 2.0)) * exp(-1.8 * q.x * q.x);
  return vec2(edge * (0.28 + 0.48 * smoothstep(0.28, 1.0, d)), body * (0.10 + 0.64 * foot + 1.32 * catchlight + 0.27 * smoothstep(0.66, 0.96, d)));
}

vec2 rainSprayDrop(vec2 p, vec2 v, float size, float exposureSec) {
  vec2 trail = v * exposureSec;
  float along = clamp(dot(p, trail) / max(0.001, dot(trail, trail)), -0.5, 0.5);
  return rainWetPearl(p - trail * along, vec2(size)) / (1.0 + 0.13 * length(trail));
}

vec2 rainCrownSplash(vec2 uv, float t, float exposureSec) {
  vec2 px = vec2(uv.x * aspect, uv.y) * 600.0;
  float rimY = 18.0;
  vec2 shine = vec2(0.0);
  float line = px.y - rimY;
  if (abs(line) > 90.0) return shine;
  for (int j = 0; j < 6; j++) {
    float seed = float(j) + 1.0;
    float s0 = opticsHash12(vec2(seed, 17.0));
    float period = 1.84 + 0.86 * s0;
    float u = t / period + fract(0.61803 * float(j) + 0.14 * s0);
    float k = seed * 53.0 + floor(u);
    float dt = fract(u) * period - 0.175;
    float x = ((float(j) + 0.08 + 0.84 * opticsHash12(vec2(k, 5.0))) / 6.0) * (600.0 * aspect);
    vec2 hit = px - vec2(x, rimY);
    if (abs(hit.x) > 40.0 || dt < 0.0 || dt >= 0.43) continue;
    float size = 0.80 + 0.46 * opticsHash12(vec2(k, 8.0));
    float life = dt / 0.43;
    float fade = 1.0 - smoothstep(0.21, 1.0, life);
    float wave = length(vec2(hit.x, line * 4.2));
    float ring = exp(-0.58 * pow(abs(wave - 17.0 * (1.0 - exp(-6.0 * life))), 2.0));
    shine += vec2(0.31, 0.63) * ring * fade * smoothstep(0.0, 0.025, dt);
    for (int n = 0; n < 4; n++) {
      float a = float(n);
      float salt = opticsHash12(vec2(k, 2.7 * a));
      vec2 v = vec2((a - 1.67) * 36.0 + 12.0 * salt, (61.0 + 52.0 * salt) * size);
      vec2 loc = dt * (v - vec2(0.0, 336.0 * dt));
      float strength = fade * smoothstep(-1.0, 2.0, loc.y);
      shine += rainSprayDrop(hit - loc, v - vec2(0.0, 672.0 * dt), (0.79 + 0.56 * salt) * size, exposureSec) * strength;
    }
  }
  return shine;
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uRainIntensity <= 0.0 && uBevelDispersion <= 0.0 && uRimSplash <= 0.0) {
    outputColor = inputColor;
    return;
  }

  float t = floor(uRainTime * 60.0) / 60.0;
  vec3 l1 = uRainIntensity > 0.0
    ? rainLayer(uv, uRainScale, uRainSpeed, uRainTrailLength, t, 11.0)
    : vec3(0.0);
  vec3 l2 = uRainIntensity > 0.0
    ? rainLayer(uv + vec2(0.37, 0.19), uRainScale * 1.65, uRainSpeed * 0.72, uRainTrailLength * 0.7, t, 53.0)
    : vec3(0.0);
  float mask = clamp(max(l1.z, l2.z * 0.85) * uRainIntensity, 0.0, 1.0);
  vec2 refr = (l1.xy + l2.xy * 0.7) * uRainRefraction * uRainIntensity;

  float bevelW = max(uBevelWidth, 0.005);
  vec2 bevelOffset = vec2(0.0);
  float bevelRim = 0.0;
  float bevelMask = 0.0;
  if (uBevelDispersion > 0.0) {
    vec2 centered = uv - 0.5;
    float edgeDist = 0.5 - max(abs(centered.x), abs(centered.y));
    float shoulder = clamp(1.0 - edgeDist / bevelW, 0.0, 1.0);
    if (shoulder > 0.001) {
      float slope = shoulder * shoulder * (2.30 - 1.31 * shoulder);
      vec2 outward = normalize(centered + vec2(1e-5));
      vec3 bevelN = normalize(vec3(outward * slope, sqrt(max(1.0 - slope * slope, 0.001))));
      vec3 ray = refract(vec3(0.0, 0.0, -1.0), bevelN, 1.0 / 1.46);
      bevelOffset = (bevelW * 0.45) * ray.xy / max(0.15, -ray.z);
      float fresnel = 0.04 + 0.96 * pow(max(0.0, 1.0 - bevelN.z), 5.0);
      float band = exp(-pow(abs(edgeDist - bevelW * 0.22) / max(bevelW * 0.18, 0.002), 2.0));
      bevelRim = shoulder * (0.10 + fresnel * 0.34 + 0.075 * band) * clamp(uBevelDispersion, 0.0, 1.0);
      bevelMask = shoulder;
    }
  }

  vec2 q = clamp(uv - refr - bevelOffset, vec2(0.001), vec2(0.999));
  vec4 sharpCol;
  if (uBevelDispersion > 0.0 && bevelMask > 0.001) {
    vec2 disp = (q - uv) * 0.045 * uBevelDispersion;
    float r = texture2D(inputBuffer, clamp(q + disp, vec2(0.001), vec2(0.999))).r;
    vec4 gSample = texture2D(inputBuffer, q);
    float b = texture2D(inputBuffer, clamp(q - disp, vec2(0.001), vec2(0.999))).b;
    sharpCol = vec4(r, gSample.g, b, gSample.a);
    vec2 reflUv = clamp(uv + normalize(uv - 0.5 + vec2(1e-5)) * bevelW * 0.35, vec2(0.001), vec2(0.999));
    sharpCol.rgb = mix(sharpCol.rgb, texture2D(inputBuffer, reflUv).rgb, bevelRim);
  } else {
    sharpCol = texture2D(inputBuffer, q);
  }

  if (uSnellDroplets > 0.0 && mask > 0.015) {
    vec2 snellN = (l1.xy + l2.xy * 0.7) * 3.2;
    float nr2 = dot(snellN, snellN);
    if (nr2 > 0.995) snellN *= sqrt(0.995 / nr2);
    float r2 = min(0.995, dot(snellN, snellN));
    const float eta = 1.0 / 1.333;
    float cosine = sqrt(max(0.0, 1.0 - r2));
    float k = sqrt(max(0.0, 1.0 - eta * eta * r2)) - eta * cosine;
    vec2 aspectScale = vec2(max(aspect, 0.1), 1.0);
    vec2 bend = snellN / aspectScale;
    vec2 path = clamp(
      q - 0.157 * bend * k / max(eta + k * cosine, 0.05) * clamp(uSnellDroplets, 0.0, 2.0),
      vec2(0.001),
      vec2(0.999)
    );
    vec2 across = 0.0058 * vec2(-snellN.y, snellN.x) / aspectScale;
    vec3 snellImg = 0.44 * texture2D(inputBuffer, path).rgb + 0.28 * (
      texture2D(inputBuffer, clamp(path + across, vec2(0.001), vec2(0.999))).rgb +
      texture2D(inputBuffer, clamp(path - across, vec2(0.001), vec2(0.999))).rgb
    );
    float edge = 1.0 - cosine;
    float fresnel = 0.0204 + 0.9796 * edge * edge * edge * edge * edge;
    vec3 rimSample = texture2D(inputBuffer, clamp(uv + 0.026 * bend, vec2(0.001), vec2(0.999))).rgb;
    vec3 droplet = mix(snellImg, rimSample, fresnel * 0.65);
    sharpCol.rgb = mix(sharpCol.rgb, droplet, clamp(mask * 0.78 * uSnellDroplets, 0.0, 1.0));
  }

  float blurRad = uRainBlur * 0.0045 * uRainIntensity * (1.0 - mask);
  vec4 outCol;
  if (blurRad > 0.0001) {
    vec2 bx = vec2(blurRad / max(aspect, 0.1), 0.0);
    vec2 by = vec2(0.0, blurRad);
    vec4 blurred = (
      texture2D(inputBuffer, clamp(uv + bx + by, vec2(0.001), vec2(0.999))) +
      texture2D(inputBuffer, clamp(uv - bx + by, vec2(0.001), vec2(0.999))) +
      texture2D(inputBuffer, clamp(uv + bx - by, vec2(0.001), vec2(0.999))) +
      texture2D(inputBuffer, clamp(uv - bx - by, vec2(0.001), vec2(0.999)))
    ) * 0.25;
    outCol = mix(blurred, sharpCol, max(mask, bevelMask));
  } else {
    outCol = mix(inputColor, sharpCol, max(mask, bevelMask));
  }

  if (uRimSplash > 0.0) {
    vec2 splash = rainCrownSplash(uv, t, uSprayExposure);
    float wet = clamp(uRimSplash, 0.0, 2.0);
    outCol.rgb = mix(outCol.rgb, vec3(0.016, 0.042, 0.063), min(0.83, splash.x * wet));
    outCol.rgb = mix(outCol.rgb, vec3(0.96, 0.99, 1.0), clamp(1.0 - exp(-1.52 * splash.y * wet), 0.0, 1.0));
  }

  outputColor = outCol;
}
`;

export interface RainGlassOptions extends Partial<RainGlassConfig> {
  blendFunction?: BlendFunction;
  bevelDispersion?: number;
  bevelWidth?: number;
  rimSplash?: number;
  sprayExposureSec?: number;
  snellDroplets?: number;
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
        ["uBevelDispersion", new THREE.Uniform(clampNum(opts.bevelDispersion, 0, 2, 0))],
        ["uBevelWidth", new THREE.Uniform(clampNum(opts.bevelWidth, 0.005, 0.25, 0.06))],
        ["uRimSplash", new THREE.Uniform(clampNum(opts.rimSplash, 0, 2, 0))],
        ["uSprayExposure", new THREE.Uniform(clampNum(opts.sprayExposureSec, 0.001, 0.05, 0.011))],
        ["uSnellDroplets", new THREE.Uniform(clampNum(opts.snellDroplets, 0, 2, 0))],
      ]),
    });
  }

  get intensity(): number {
    return this.uniforms.get("uRainIntensity")!.value as number;
  }

  set intensity(v: number) {
    this.uniforms.get("uRainIntensity")!.value = clampNum(v, 0, 1, this.intensity);
  }

  get bevelDispersion(): number {
    return this.uniforms.get("uBevelDispersion")!.value as number;
  }

  set bevelDispersion(v: number) {
    this.uniforms.get("uBevelDispersion")!.value = clampNum(v, 0, 2, this.bevelDispersion);
  }

  get rimSplash(): number {
    return this.uniforms.get("uRimSplash")!.value as number;
  }

  set rimSplash(v: number) {
    this.uniforms.get("uRimSplash")!.value = clampNum(v, 0, 2, this.rimSplash);
  }

  get sprayExposureSec(): number {
    return this.uniforms.get("uSprayExposure")!.value as number;
  }

  set sprayExposureSec(v: number) {
    this.uniforms.get("uSprayExposure")!.value = clampNum(v, 0.001, 0.05, this.sprayExposureSec);
  }

  get snellDroplets(): number {
    return this.uniforms.get("uSnellDroplets")!.value as number;
  }

  set snellDroplets(v: number) {
    this.uniforms.get("uSnellDroplets")!.value = clampNum(v, 0, 2, this.snellDroplets);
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
  private tempTarget: THREE.WebGLRenderTarget | null = null;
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
    this.syncCamera(camera);
  }

  private releaseTempTarget(): void {
    if (!this.tempTarget) return;
    this.tempTarget.dispose();
    this.tempTarget = null;
  }

  private ensureTempTarget(): THREE.WebGLRenderTarget {
    if (!this.tempTarget) {
      this.tempTarget = new THREE.WebGLRenderTarget(this.widthPx, this.heightPx, {
        depthBuffer: false,
        type: THREE.HalfFloatType,
      });
    } else if (this.tempTarget.width !== this.widthPx || this.tempTarget.height !== this.heightPx) {
      this.tempTarget.setSize(this.widthPx, this.heightPx);
    }
    return this.tempTarget;
  }

  get strength(): number {
    return this.matH.uniforms.uStrength.value as number;
  }

  set strength(v: number) {
    const safe = clampNum(v, 0, 1, this.strength);
    this.matH.uniforms.uStrength.value = safe;
    this.matV.uniforms.uStrength.value = safe;
    if (safe <= 0) this.releaseTempTarget();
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

  override getDepthTexture(): THREE.Texture {
    return this.depthTexture as unknown as THREE.Texture;
  }

  override setDepthTexture(depthTexture: THREE.Texture): void {
    this.depthTexture = depthTexture;
    this.matH.uniforms.uDepthBuffer.value = depthTexture;
    this.matV.uniforms.uDepthBuffer.value = depthTexture;
  }

  override setSize(width: number, height: number): void {
    this.widthPx = Math.max(1, Math.floor(width));
    this.heightPx = Math.max(1, Math.floor(height));
    this.tempTarget?.setSize(this.widthPx, this.heightPx);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    inputBuffer: THREE.WebGLRenderTarget,
    outputBuffer: THREE.WebGLRenderTarget | null,
  ): void {
    if (this.strength <= 0) {
      this.releaseTempTarget();
      if (!this.renderToScreen) {
        this.needsSwap = false;
        return;
      }
      this.needsSwap = false;
      this.matH.uniforms.uColorBuffer.value = inputBuffer.texture;
      this.matH.uniforms.uDepthBuffer.value = this.depthTexture;
      this.fullscreenMaterial = this.matH;
      renderer.setRenderTarget(null);
      renderer.render(this.scene, this.camera);
      return;
    }
    this.needsSwap = true;
    const temp = this.ensureTempTarget();
    if (this.boundCamera) this.syncCamera(this.boundCamera);
    const aspect = this.widthPx / Math.max(1, this.heightPx);
    (this.matH.uniforms.uDir.value as THREE.Vector2).set(1 / Math.max(aspect, 0.1), 0);
    (this.matV.uniforms.uDir.value as THREE.Vector2).set(0, 1);

    this.matH.uniforms.uColorBuffer.value = inputBuffer.texture;
    this.matH.uniforms.uDepthBuffer.value = this.depthTexture;
    this.fullscreenMaterial = this.matH;
    renderer.setRenderTarget(temp);
    renderer.render(this.scene, this.camera);

    this.matV.uniforms.uColorBuffer.value = temp.texture;
    this.matV.uniforms.uDepthBuffer.value = this.depthTexture;
    this.fullscreenMaterial = this.matV;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
  }

  override dispose(): void {
    this.depthTexture = null;
    this.boundCamera = null;
    for (const m of [this.matH, this.matV]) {
      m.uniforms.uColorBuffer.value = null;
      m.uniforms.uDepthBuffer.value = null;
      m.uniforms.uSkinMask.value = null;
    }
    this.releaseTempTarget();
    this.matH.dispose();
    this.matV.dispose();
    super.dispose();
  }
}

export const MAX_FOG_ROOMS = 8;

const VOL_FOG_MARCH_FRAG_GLSL3 = `
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uDepthBuffer;
uniform sampler2D uSolarDepthTex;
uniform float uHasSolarDepth;
uniform mat4 uSolarMatrix;
uniform float uSolarShadowBias;
uniform mat4 uInvProjection;
uniform mat4 uCameraMatrixWorld;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uIntensity;
uniform float uDensity;
uniform float uScatteringAlbedo;
uniform float uHeightFalloff;
uniform float uBaseHeight;
uniform float uAnisotropy;
uniform float uSteps;
uniform float uMaxDistance;
uniform float uNoiseStrength;
uniform float uNoiseScale;
uniform float uTime;
uniform float uIsOrtho;
uniform float uBlindEnabled;
uniform vec3 uWindowOrigin;
uniform vec3 uWindowNormal;
uniform vec2 uWindowSize;
uniform float uBlindPitch;
uniform float uBlindHalfProjY;
uniform float uBlindSlatCount;
uniform float uBlindMullionX;
uniform float uBlindMullionHalfWidth;
uniform float uRoomBoundsEnabled;
uniform vec3 uRoomBoxMin;
uniform vec3 uRoomBoxMax;
uniform int uRoomCount;
uniform vec3 uRoomMins[${MAX_FOG_ROOMS}];
uniform vec3 uRoomMaxs[${MAX_FOG_ROOMS}];
uniform float uRoomDensityScales[${MAX_FOG_ROOMS}];
uniform float uSpotEnabled;
uniform vec3 uSpotPosition;
uniform vec3 uSpotDirection;
uniform vec3 uSpotColor;
uniform float uSpotRadius;
uniform float uSpotCosCutoff;
uniform float uSpotIntensity;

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

float openingIntegral(float y, float spacing, float halfProj) {
  float safeSpacing = max(spacing, 1e-4);
  float q = y / safeSpacing;
  float f = fract(q);
  float clearHalf = max(0.0, 0.5 - halfProj / safeSpacing);
  return safeSpacing * (floor(q) * 2.0 * clearHalf + min(f, clearHalf) + max(0.0, f - (1.0 - clearHalf)));
}

float airSpan(vec3 p, vec3 invRay, float limit, vec3 lo, vec3 hi, out float nearT, out float farT) {
  vec3 a = (lo - p) * invRay;
  vec3 b = (hi - p) * invRay;
  vec3 n = min(a, b);
  vec3 f = max(a, b);
  nearT = max(0.0, max(n.x, max(n.y, n.z)));
  farT = min(limit, min(f.x, min(f.y, f.z)));
  return max(0.0, farT - nearT);
}

float roomDensityAt(vec3 p) {
  if (uRoomCount <= 0) return 1.0;
  float scale = 0.0;
  for (int r = 0; r < ${MAX_FOG_ROOMS}; r++) {
    if (r >= uRoomCount) break;
    if (all(greaterThanEqual(p, uRoomMins[r])) && all(lessThanEqual(p, uRoomMaxs[r]))) {
      scale = max(scale, uRoomDensityScales[r]);
    }
  }
  return scale;
}

float solarVisibility(vec3 p) {
  if (uHasSolarDepth < 0.5) return 1.0;
  vec4 s = uSolarMatrix * vec4(p, 1.0);
  if (s.w <= 1e-5) return 1.0;
  vec3 q = (s.xyz / s.w) * 0.5 + 0.5;
  vec3 edge = min(q, 1.0 - q);
  float coverage = smoothstep(0.006, 0.12, min(edge.x, min(edge.y, edge.z)));
  vec2 penumbra = vec2(0.0028, 0.0017);
  float depth = q.z - uSolarShadowBias;
  float a = smoothstep(depth - 0.0018, depth + 0.0018, texture(uSolarDepthTex, clamp(q.xy + penumbra, 0.0, 1.0)).r);
  float b = smoothstep(depth - 0.0018, depth + 0.0018, texture(uSolarDepthTex, clamp(q.xy - penumbra, 0.0, 1.0)).r);
  float c = smoothstep(depth - 0.0018, depth + 0.0018, texture(uSolarDepthTex, clamp(q.xy + penumbra.yx * vec2(-1.0, 1.0), 0.0, 1.0)).r);
  float d = smoothstep(depth - 0.0018, depth + 0.0018, texture(uSolarDepthTex, clamp(q.xy + penumbra.yx * vec2(1.0, -1.0), 0.0, 1.0)).r);
  return mix(1.0, (a + b + c + d) * 0.25, coverage);
}

float venetianBlindGobo(vec3 p, vec3 rayDir, float dt) {
  if (uBlindEnabled < 0.5) return 1.0;
  if (uRoomBoundsEnabled > 0.5) {
    if (any(lessThan(p, uRoomBoxMin)) || any(greaterThan(p, uRoomBoxMax))) return 0.0;
  }
  vec3 winN = normalize(uWindowNormal);
  float sunPerp = dot(uSunDir, winN);
  float safeSunPerp = sunPerp >= 0.0 ? max(sunPerp, 1e-4) : min(sunPerp, -1e-4);
  float rayT = dot(uWindowOrigin - p, winN) / safeSunPerp;
  if (rayT < 0.0) return 0.0;
  vec3 pane = p + uSunDir * rayT;
  vec3 winUp = abs(winN.y) > 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 winRight = normalize(cross(winUp, winN));
  vec3 paneRel = pane - uWindowOrigin;
  float paneU = dot(paneRel, winRight);
  float y = uWindowSize.y * 0.5 - paneRel.y;
  float windowMask = step(-uWindowSize.x * 0.5, paneU)
    * step(paneU, uWindowSize.x * 0.5)
    * step(0.0, y)
    * step(y, uWindowSize.y);
  if (uBlindMullionHalfWidth > 0.0) {
    windowMask *= smoothstep(uBlindMullionHalfWidth * 0.5, uBlindMullionHalfWidth, abs(paneU - uBlindMullionX));
  }
  float dirPerp = dot(rayDir, winN);
  float footprint = max(0.003, 0.5 * dt * abs(rayDir.y - dirPerp * uSunDir.y / safeSunPerp));
  float coverage = (openingIntegral(y + footprint, uBlindPitch, uBlindHalfProjY)
                  - openingIntegral(y - footprint, uBlindPitch, uBlindHalfProjY)) / (2.0 * footprint);
  float stackHeight = uBlindSlatCount * uBlindPitch;
  float blind = mix(1.0, clamp(coverage, 0.0, 1.0), 1.0 - smoothstep(stackHeight - footprint, stackHeight + footprint, y));
  return windowMask * blind;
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
  float marchStart = 0.0;
  float marchEnd = rayDist;
  if (uRoomCount > 0) {
    vec3 invRay = mix(vec3(-1.0), vec3(1.0), step(vec3(0.0), rayDir)) / max(abs(rayDir), vec3(1e-6));
    float totalAir = 0.0;
    float minNear = rayDist;
    float maxFar = 0.0;
    for (int r = 0; r < ${MAX_FOG_ROOMS}; r++) {
      if (r >= uRoomCount) break;
      float rNear = 0.0;
      float rFar = 0.0;
      float span = airSpan(rayStart, invRay, rayDist, uRoomMins[r], uRoomMaxs[r], rNear, rFar);
      if (span > 0.0) {
        totalAir += span;
        minNear = min(minNear, rNear);
        maxFar = max(maxFar, rFar);
      }
    }
    if (totalAir <= 1e-5) {
      fragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    marchStart = minNear;
    marchEnd = maxFar;
  }
  float dt = max(0.0, marchEnd - marchStart) / steps;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float phase = hgPhase(dot(rayDir, uSunDir), clamp(uAnisotropy, -0.9, 0.92));

  vec3 scatter = vec3(0.0);
  float transmittance = 1.0;

  for (int i = 0; i < 48; i++) {
    if (float(i) >= steps) break;
    float dist = marchStart + (float(i) + jitter) * dt;
    vec3 pos = rayStart + rayDir * dist;
    float roomScale = roomDensityAt(pos);
    if (roomScale <= 0.0) continue;
    float h = max(pos.y - uBaseHeight, 0.0);
    float heightDensity = exp(-h * uHeightFalloff);
    float n = uNoiseStrength > 0.0
      ? mix(1.0, 0.55 + 0.9 * vfNoise3(pos * uNoiseScale + vec3(uTime * 0.08, 0.0, 0.0)), uNoiseStrength)
      : 1.0;
    float localDensity = uDensity * heightDensity * n * roomScale;
    float stepTrans = exp(-localDensity * dt);
    float sunVis = solarVisibility(pos) * venetianBlindGobo(pos, rayDir, dt);
    vec3 lightTerm = uFogColor * 0.65 + uSunColor * (phase * 1.8 * sunVis);
    scatter += transmittance * lightTerm * (1.0 - stepTrans) * uScatteringAlbedo;
    transmittance *= stepTrans;
    if (transmittance < 0.01) break;
  }

  if (uSpotEnabled > 0.5 && uSpotRadius > 0.0 && uSpotIntensity > 0.0) {
    vec3 spStart = rayStart - uSpotPosition;
    float nearest = -dot(spStart, rayDir);
    float offsetSq = dot(spStart, spStart) - nearest * nearest;
    float r2 = uSpotRadius * uSpotRadius;
    if (offsetSq < r2) {
      float chord = sqrt(max(0.0, r2 - offsetSq));
      float cStart = max(0.0, nearest - chord);
      float cEnd = min(rayDist, nearest + chord);
      if (cEnd > cStart) {
        float cDt = (cEnd - cStart) / 16.0;
        vec3 spDir = normalize(uSpotDirection);
        for (int j = 0; j < 16; j++) {
          float dAlong = cStart + (float(j) + jitter) * cDt;
          vec3 sp = rayStart + rayDir * dAlong;
          vec3 toP = sp - uSpotPosition;
          float distToSpot = length(toP);
          vec3 lDir = toP / max(distToSpot, 1e-4);
          float cone = smoothstep(uSpotCosCutoff, min(1.0, uSpotCosCutoff + 0.12), dot(lDir, spDir));
          float radialFade = 1.0 - smoothstep(uSpotRadius * 0.65, uSpotRadius, distToSpot);
          float falloff = cone * radialFade / (1.0 + 0.08 * distToSpot * distToSpot);
          float hSpot = max(sp.y - uBaseHeight, 0.0);
          float dSpot = uDensity * exp(-hSpot * uHeightFalloff) * roomDensityAt(sp);
          float spotPhase = hgPhase(dot(rayDir, -lDir), clamp(uAnisotropy, -0.9, 0.92));
          scatter += uSpotColor * (uSpotIntensity * falloff * spotPhase * dSpot * cDt * uScatteringAlbedo * exp(-dSpot * dAlong * 0.25));
        }
      }
    }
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

export interface VolumetricFogVenetianBlindsOptions {
  enabled?: boolean;
  windowOrigin: readonly [number, number, number];
  windowNormal: readonly [number, number, number];
  windowSize: readonly [number, number];
  pitch: number;
  slatDepth?: number;
  slatThickness?: number;
  tiltRad?: number;
  halfProjY?: number;
  slatCount?: number;
  mullionX?: number;
  mullionHalfWidth?: number;
  roomBounds?: {
    min: readonly [number, number, number];
    max: readonly [number, number, number];
  };
}

export interface VolumetricFogSpotlightOptions {
  enabled?: boolean;
  position: readonly [number, number, number];
  direction: readonly [number, number, number];
  color?: readonly [number, number, number];
  radius?: number;
  angleRad?: number;
  intensity?: number;
}

export interface VolumetricFogRoomBounds {
  min: THREE.Vector3Tuple | readonly [number, number, number];
  max: THREE.Vector3Tuple | readonly [number, number, number];
  densityScale?: number;
}

export interface VolumetricFogPassOptions extends Partial<VolumetricFogConfig> {
  scatteringAlbedo?: number;
  solarDepthTexture?: THREE.Texture | null;
  solarMatrix?: THREE.Matrix4 | null;
  solarShadowBias?: number;
  venetianBlinds?: VolumetricFogVenetianBlindsOptions | null;
  spotlight?: VolumetricFogSpotlightOptions | null;
  roomBounds?: {
    min: THREE.Vector3Tuple | readonly [number, number, number];
    max: THREE.Vector3Tuple | readonly [number, number, number];
  } | null;
  rooms?: ReadonlyArray<VolumetricFogRoomBounds> | null;
}

export function computeBlindProjectedHalfY(
  slatDepth: number,
  slatThickness: number,
  tiltRad: number,
  sunDir: readonly [number, number, number] | THREE.Vector3,
  winNormal: readonly [number, number, number] | THREE.Vector3,
): number {
  const sx = Array.isArray(sunDir) ? sunDir[0] : (sunDir as THREE.Vector3).x;
  const sy = Array.isArray(sunDir) ? sunDir[1] : (sunDir as THREE.Vector3).y;
  const sz = Array.isArray(sunDir) ? sunDir[2] : (sunDir as THREE.Vector3).z;
  const wx = Array.isArray(winNormal) ? winNormal[0] : (winNormal as THREE.Vector3).x;
  const wy = Array.isArray(winNormal) ? winNormal[1] : (winNormal as THREE.Vector3).y;
  const wz = Array.isArray(winNormal) ? winNormal[2] : (winNormal as THREE.Vector3).z;
  const wLen = Math.hypot(wx, wy, wz) || 1;
  const sLen = Math.hypot(sx, sy, sz) || 1;
  const nwx = wx / wLen;
  const nwy = wy / wLen;
  const nwz = wz / wLen;
  const nsx = sx / sLen;
  const nsy = sy / sLen;
  const nsz = sz / sLen;
  const sunDotWin = nsx * nwx + nsy * nwy + nsz * nwz;
  const denom = (sunDotWin >= 0 ? 1 : -1) * Math.max(Math.abs(sunDotWin), 1e-3);
  const alpha = nsy / denom;
  return (
    0.5 *
    (Math.max(0, slatDepth) * Math.abs(Math.sin(tiltRad) + alpha * Math.cos(tiltRad)) +
      Math.max(0, slatThickness) * Math.abs(Math.cos(tiltRad) - alpha * Math.sin(tiltRad)))
  );
}

export class VolumetricFogPass extends Pass {
  private readonly marchMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly fallbackSolarTex: THREE.DataTexture;
  private copyMat: CopyMaterial | null = null;
  private fogTarget: THREE.WebGLRenderTarget | null = null;
  private fogWidth = 1;
  private fogHeight = 1;
  private depthTexture: THREE.Texture | null = null;
  private boundCamera: THREE.Camera | null;
  private blindSpec: {
    slatDepth: number;
    slatThickness: number;
    tiltRad: number;
    explicitHalfProjY: number | undefined;
  } | null = null;
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();

  constructor(camera: THREE.Camera, opts: VolumetricFogPassOptions = {}) {
    super("VolumetricFogPass");
    this.needsDepthTexture = true;
    this.boundCamera = camera;

    const fogColor = opts.fogColor ?? DEFAULT_VOLUMETRIC_FOG.fogColor;
    const sunColor = opts.sunColor ?? DEFAULT_VOLUMETRIC_FOG.sunColor;
    const sunDir = opts.sunDir ?? [0.4, 0.75, 0.52];
    this.fallbackSolarTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.fallbackSolarTex.needsUpdate = true;

    this.marchMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT_GLSL3,
      fragmentShader: VOL_FOG_MARCH_FRAG_GLSL3,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uDepthBuffer: { value: null },
        uSolarDepthTex: { value: opts.solarDepthTexture ?? this.fallbackSolarTex },
        uHasSolarDepth: { value: opts.solarDepthTexture ? 1 : 0 },
        uSolarMatrix: { value: opts.solarMatrix ? opts.solarMatrix.clone() : new THREE.Matrix4() },
        uSolarShadowBias: { value: clampNum(opts.solarShadowBias, 0, 0.05, 0.0017) },
        uInvProjection: { value: new THREE.Matrix4() },
        uCameraMatrixWorld: { value: new THREE.Matrix4() },
        uCameraPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(sunDir[0], sunDir[1], sunDir[2]).normalize() },
        uSunColor: { value: new THREE.Vector3(sunColor[0], sunColor[1], sunColor[2]) },
        uFogColor: { value: new THREE.Vector3(fogColor[0], fogColor[1], fogColor[2]) },
        uIntensity: { value: clampNum(opts.intensity, 0, 2, DEFAULT_VOLUMETRIC_FOG.intensity) },
        uDensity: { value: clampNum(opts.density, 0, 2, DEFAULT_VOLUMETRIC_FOG.density) },
        uScatteringAlbedo: { value: clampNum(opts.scatteringAlbedo, 0, 2, 1.0) },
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
        uBlindEnabled: { value: 0 },
        uWindowOrigin: { value: new THREE.Vector3() },
        uWindowNormal: { value: new THREE.Vector3(1, 0, 0) },
        uWindowSize: { value: new THREE.Vector2(2, 2) },
        uBlindPitch: { value: 0.05 },
        uBlindHalfProjY: { value: 0.015 },
        uBlindSlatCount: { value: 20 },
        uBlindMullionX: { value: 0 },
        uBlindMullionHalfWidth: { value: 0 },
        uRoomBoundsEnabled: { value: 0 },
        uRoomBoxMin: { value: new THREE.Vector3(-10, -10, -10) },
        uRoomBoxMax: { value: new THREE.Vector3(10, 10, 10) },
        uRoomCount: { value: 0 },
        uRoomMins: {
          value: Array.from({ length: MAX_FOG_ROOMS }, () => new THREE.Vector3(-10, -10, -10)),
        },
        uRoomMaxs: {
          value: Array.from({ length: MAX_FOG_ROOMS }, () => new THREE.Vector3(10, 10, 10)),
        },
        uRoomDensityScales: { value: Array.from({ length: MAX_FOG_ROOMS }, () => 1) },
        uSpotEnabled: { value: 0 },
        uSpotPosition: { value: new THREE.Vector3() },
        uSpotDirection: { value: new THREE.Vector3(0, -1, 0) },
        uSpotColor: { value: new THREE.Vector3(1, 0.9, 0.75) },
        uSpotRadius: { value: 18 },
        uSpotCosCutoff: { value: Math.cos(Math.PI / 4) },
        uSpotIntensity: { value: 0 },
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

    this.fullscreenMaterial = this.marchMat;
    this.syncCamera(camera);
    if (opts.venetianBlinds) this.setVenetianBlinds(opts.venetianBlinds);
    if (opts.roomBounds) this.setRoomBounds(opts.roomBounds);
    if (opts.rooms) this.setRooms(opts.rooms);
    if (opts.spotlight) this.setSpotlight(opts.spotlight);
  }

  private releaseFogTarget(): void {
    if (!this.fogTarget) return;
    this.fogTarget.dispose();
    this.fogTarget = null;
    this.compositeMat.uniforms.uFogBuffer.value = null;
  }

  private ensureFogTarget(): THREE.WebGLRenderTarget {
    if (!this.fogTarget) {
      this.fogTarget = new THREE.WebGLRenderTarget(this.fogWidth, this.fogHeight, {
        depthBuffer: false,
        type: THREE.HalfFloatType,
      });
    } else if (
      this.fogTarget.width !== this.fogWidth ||
      this.fogTarget.height !== this.fogHeight
    ) {
      this.fogTarget.setSize(this.fogWidth, this.fogHeight);
    }
    this.compositeMat.uniforms.uFogBuffer.value = this.fogTarget.texture;
    return this.fogTarget;
  }

  get intensity(): number {
    return this.marchMat.uniforms.uIntensity.value as number;
  }

  set intensity(v: number) {
    this.marchMat.uniforms.uIntensity.value = clampNum(v, 0, 2, this.intensity);
    if (this.intensity <= 0 || this.density <= 0) this.releaseFogTarget();
  }

  get density(): number {
    return this.marchMat.uniforms.uDensity.value as number;
  }

  set density(v: number) {
    this.marchMat.uniforms.uDensity.value = clampNum(v, 0, 2, this.density);
    if (this.intensity <= 0 || this.density <= 0) this.releaseFogTarget();
  }

  get scatteringAlbedo(): number {
    return this.marchMat.uniforms.uScatteringAlbedo.value as number;
  }

  set scatteringAlbedo(v: number) {
    this.marchMat.uniforms.uScatteringAlbedo.value = clampNum(v, 0, 2, this.scatteringAlbedo);
  }

  setShadowMap(tex: THREE.Texture | null, matrix?: THREE.Matrix4, bias?: number): void {
    this.marchMat.uniforms.uSolarDepthTex.value = tex ?? this.fallbackSolarTex;
    this.marchMat.uniforms.uHasSolarDepth.value = tex ? 1 : 0;
    if (matrix) {
      (this.marchMat.uniforms.uSolarMatrix.value as THREE.Matrix4).copy(matrix);
    }
    if (bias !== undefined) {
      this.marchMat.uniforms.uSolarShadowBias.value = clampNum(bias, 0, 0.05, 0.0017);
    }
  }

  setRoomBounds(
    bounds: {
      min: THREE.Vector3Tuple | readonly [number, number, number];
      max: THREE.Vector3Tuple | readonly [number, number, number];
    } | null,
  ): void {
    if (!bounds) {
      this.marchMat.uniforms.uRoomBoundsEnabled.value = 0;
      return;
    }
    const minX = Number.isFinite(bounds.min[0]) ? bounds.min[0] : -10;
    const minY = Number.isFinite(bounds.min[1]) ? bounds.min[1] : -10;
    const minZ = Number.isFinite(bounds.min[2]) ? bounds.min[2] : -10;
    const maxX = Number.isFinite(bounds.max[0]) ? bounds.max[0] : 10;
    const maxY = Number.isFinite(bounds.max[1]) ? bounds.max[1] : 10;
    const maxZ = Number.isFinite(bounds.max[2]) ? bounds.max[2] : 10;
    this.marchMat.uniforms.uRoomBoundsEnabled.value = 1;
    (this.marchMat.uniforms.uRoomBoxMin.value as THREE.Vector3).set(
      Math.min(minX, maxX),
      Math.min(minY, maxY),
      Math.min(minZ, maxZ),
    );
    (this.marchMat.uniforms.uRoomBoxMax.value as THREE.Vector3).set(
      Math.max(minX, maxX),
      Math.max(minY, maxY),
      Math.max(minZ, maxZ),
    );
  }

  setRooms(rooms: ReadonlyArray<VolumetricFogRoomBounds> | null): void {
    if (!rooms || rooms.length === 0) {
      this.marchMat.uniforms.uRoomCount.value = 0;
      return;
    }
    const mins = this.marchMat.uniforms.uRoomMins.value as THREE.Vector3[];
    const maxs = this.marchMat.uniforms.uRoomMaxs.value as THREE.Vector3[];
    const scales = this.marchMat.uniforms.uRoomDensityScales.value as number[];
    const count = Math.min(MAX_FOG_ROOMS, rooms.length);
    for (let i = 0; i < count; i++) {
      const r = rooms[i]!;
      const ax = Number.isFinite(r.min[0]) ? r.min[0] : 0;
      const ay = Number.isFinite(r.min[1]) ? r.min[1] : 0;
      const az = Number.isFinite(r.min[2]) ? r.min[2] : 0;
      const bx = Number.isFinite(r.max[0]) ? r.max[0] : 0;
      const by = Number.isFinite(r.max[1]) ? r.max[1] : 0;
      const bz = Number.isFinite(r.max[2]) ? r.max[2] : 0;
      mins[i]!.set(Math.min(ax, bx), Math.min(ay, by), Math.min(az, bz));
      maxs[i]!.set(Math.max(ax, bx), Math.max(ay, by), Math.max(az, bz));
      scales[i] = clampNum(r.densityScale, 0, 10, 1);
    }
    this.marchMat.uniforms.uRoomCount.value = count;
  }

  setVenetianBlinds(cfg: VolumetricFogVenetianBlindsOptions | null): void {
    if (!cfg || cfg.enabled === false) {
      this.blindSpec = null;
      this.marchMat.uniforms.uBlindEnabled.value = 0;
      this.marchMat.uniforms.uRoomBoundsEnabled.value = 0;
      return;
    }
    this.marchMat.uniforms.uBlindEnabled.value = 1;
    (this.marchMat.uniforms.uWindowOrigin.value as THREE.Vector3).set(
      cfg.windowOrigin[0],
      cfg.windowOrigin[1],
      cfg.windowOrigin[2],
    );
    const winNorm = (this.marchMat.uniforms.uWindowNormal.value as THREE.Vector3).set(
      cfg.windowNormal[0],
      cfg.windowNormal[1],
      cfg.windowNormal[2],
    );
    if (winNorm.lengthSq() > 1e-8) winNorm.normalize();
    else winNorm.set(1, 0, 0);
    (this.marchMat.uniforms.uWindowSize.value as THREE.Vector2).set(
      Math.max(0.05, cfg.windowSize[0]),
      Math.max(0.05, cfg.windowSize[1]),
    );
    this.marchMat.uniforms.uBlindPitch.value = Math.max(0.002, cfg.pitch);
    const slatDepth = cfg.slatDepth ?? 0.025;
    const slatThickness = cfg.slatThickness ?? 0.0008;
    const tiltRad = cfg.tiltRad ?? 0;
    this.blindSpec = {
      slatDepth,
      slatThickness,
      tiltRad,
      explicitHalfProjY: cfg.halfProjY,
    };
    const halfProjY =
      cfg.halfProjY !== undefined
        ? Math.max(0, cfg.halfProjY)
        : computeBlindProjectedHalfY(
            slatDepth,
            slatThickness,
            tiltRad,
            this.marchMat.uniforms.uSunDir.value as THREE.Vector3,
            this.marchMat.uniforms.uWindowNormal.value as THREE.Vector3,
          );
    this.marchMat.uniforms.uBlindHalfProjY.value = halfProjY;
    this.marchMat.uniforms.uBlindSlatCount.value = Math.max(1, cfg.slatCount ?? 20);
    this.marchMat.uniforms.uBlindMullionX.value = cfg.mullionX ?? 0;
    this.marchMat.uniforms.uBlindMullionHalfWidth.value = Math.max(0, cfg.mullionHalfWidth ?? 0);
    this.setRoomBounds(cfg.roomBounds ?? null);
  }

  setSpotlight(cfg: VolumetricFogSpotlightOptions | null): void {
    if (!cfg || cfg.enabled === false) {
      this.marchMat.uniforms.uSpotEnabled.value = 0;
      return;
    }
    this.marchMat.uniforms.uSpotEnabled.value = 1;
    (this.marchMat.uniforms.uSpotPosition.value as THREE.Vector3).set(
      cfg.position[0],
      cfg.position[1],
      cfg.position[2],
    );
    const spotDir = (this.marchMat.uniforms.uSpotDirection.value as THREE.Vector3).set(
      cfg.direction[0],
      cfg.direction[1],
      cfg.direction[2],
    );
    if (spotDir.lengthSq() > 1e-8) spotDir.normalize();
    else spotDir.set(0, -1, 0);
    const col = cfg.color ?? [1, 0.9, 0.75];
    (this.marchMat.uniforms.uSpotColor.value as THREE.Vector3).set(col[0], col[1], col[2]);
    this.marchMat.uniforms.uSpotRadius.value = Math.max(0.1, cfg.radius ?? 18);
    this.marchMat.uniforms.uSpotCosCutoff.value = Math.cos(clampNum(cfg.angleRad, 0.05, Math.PI * 0.48, Math.PI / 4));
    this.marchMat.uniforms.uSpotIntensity.value = Math.max(0, cfg.intensity ?? 1.5);
  }

  setTime(t: number): void {
    this.marchMat.uniforms.uTime.value = safeTime(t);
  }

  private syncBlindHalfProjY(): void {
    if (!this.blindSpec || this.blindSpec.explicitHalfProjY !== undefined) return;
    this.marchMat.uniforms.uBlindHalfProjY.value = computeBlindProjectedHalfY(
      this.blindSpec.slatDepth,
      this.blindSpec.slatThickness,
      this.blindSpec.tiltRad,
      this.marchMat.uniforms.uSunDir.value as THREE.Vector3,
      this.marchMat.uniforms.uWindowNormal.value as THREE.Vector3,
    );
  }

  setSunDirection(dir: THREE.Vector3 | readonly [number, number, number] | THREE.Light): void {
    const out = this.marchMat.uniforms.uSunDir.value as THREE.Vector3;
    if ((dir as THREE.Light).isLight) {
      const light = dir as THREE.DirectionalLight;
      light.updateWorldMatrix(true, false);
      light.getWorldPosition(this.tmpVec);
      if (light.target) {
        light.target.updateWorldMatrix(true, false);
        light.target.getWorldPosition(this.tmpTarget);
        this.tmpVec.sub(this.tmpTarget);
      }
      if (this.tmpVec.lengthSq() > 1e-8) {
        out.copy(this.tmpVec).normalize();
        this.syncBlindHalfProjY();
      }
      return;
    }
    if (Array.isArray(dir)) {
      this.tmpVec.set(dir[0], dir[1], dir[2]);
      if (this.tmpVec.lengthSq() > 1e-8) {
        out.copy(this.tmpVec).normalize();
        this.syncBlindHalfProjY();
      }
      return;
    }
    const vec = dir as THREE.Vector3;
    if (vec.lengthSq() > 1e-8) {
      out.copy(vec).normalize();
      this.syncBlindHalfProjY();
    }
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

  override getDepthTexture(): THREE.Texture {
    return this.depthTexture as unknown as THREE.Texture;
  }

  override setDepthTexture(depthTexture: THREE.Texture): void {
    this.depthTexture = depthTexture;
    this.marchMat.uniforms.uDepthBuffer.value = depthTexture;
    this.compositeMat.uniforms.uDepthBuffer.value = depthTexture;
  }

  override setSize(width: number, height: number): void {
    const hw = Math.max(1, Math.floor(width * 0.5));
    const hh = Math.max(1, Math.floor(height * 0.5));
    this.fogWidth = hw;
    this.fogHeight = hh;
    this.fogTarget?.setSize(hw, hh);
    (this.compositeMat.uniforms.uFogTexelSize.value as THREE.Vector2).set(1 / hw, 1 / hh);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    inputBuffer: THREE.WebGLRenderTarget,
    outputBuffer: THREE.WebGLRenderTarget | null,
  ): void {
    if (this.intensity <= 0 || this.density <= 0) {
      this.releaseFogTarget();
      if (!this.renderToScreen) {
        this.needsSwap = false;
        return;
      }
      this.needsSwap = false;
      this.copyMat ??= new CopyMaterial();
      this.copyMat.inputBuffer = inputBuffer.texture;
      this.fullscreenMaterial = this.copyMat;
      renderer.setRenderTarget(null);
      renderer.render(this.scene, this.camera);
      return;
    }
    this.needsSwap = true;
    const fogRt = this.ensureFogTarget();
    if (this.boundCamera) this.syncCamera(this.boundCamera);
    this.marchMat.uniforms.uDepthBuffer.value = this.depthTexture;
    this.fullscreenMaterial = this.marchMat;
    renderer.setRenderTarget(fogRt);
    renderer.render(this.scene, this.camera);

    this.compositeMat.uniforms.uColorBuffer.value = inputBuffer.texture;
    this.compositeMat.uniforms.uDepthBuffer.value = this.depthTexture;
    this.fullscreenMaterial = this.compositeMat;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
  }

  override dispose(): void {
    this.depthTexture = null;
    this.boundCamera = null;
    this.marchMat.uniforms.uDepthBuffer.value = null;
    this.marchMat.uniforms.uSolarDepthTex.value = null;
    this.compositeMat.uniforms.uColorBuffer.value = null;
    this.compositeMat.uniforms.uDepthBuffer.value = null;
    this.releaseFogTarget();
    if (this.copyMat) {
      this.copyMat.inputBuffer = null as unknown as THREE.Texture;
      this.copyMat.dispose();
      this.copyMat = null;
    }
    this.fallbackSolarTex.dispose();
    this.marchMat.dispose();
    this.compositeMat.dispose();
    super.dispose();
  }
}

export const BLOOM_PREFILTER_DEFAULT_CAP = 0.55;

export const BLOOM_PREFILTER_CAP_GLSL = `
vec3 bloomPrefilterCap(vec3 c, float threshold, float knee, float cap) {
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  return c * min(max(soft, br - threshold), cap) / max(br, 1e-4);
}

vec3 bloomPrefilterCap(vec3 c, float threshold, float knee) {
  return bloomPrefilterCap(c, threshold, knee, ${BLOOM_PREFILTER_DEFAULT_CAP});
}
`;

export function bloomPrefilterCap(
  color: readonly [number, number, number] | THREE.Vector3 | THREE.Color,
  threshold = 1.3,
  knee = 0.6,
  cap = BLOOM_PREFILTER_DEFAULT_CAP,
): [number, number, number] {
  const r = Array.isArray(color) ? color[0] : (color as THREE.Vector3).x ?? (color as THREE.Color).r;
  const g = Array.isArray(color) ? color[1] : (color as THREE.Vector3).y ?? (color as THREE.Color).g;
  const b = Array.isArray(color) ? color[2] : (color as THREE.Vector3).z ?? (color as THREE.Color).b;
  const br = Math.max(r, g, b);
  const k = Math.max(0, knee);
  const softRaw = Math.min(2 * k, Math.max(0, br - threshold + k));
  const soft = (softRaw * softRaw) / (4 * k + 1e-4);
  const weight = Math.min(Math.max(soft, br - threshold), Math.max(0, cap)) / Math.max(br, 1e-4);
  return [r * weight, g * weight, b * weight];
}

export const SELECTIVE_ALPHA_FXAA_GLSL = `
float fxaaLuma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

vec4 selectiveAlphaFxaa(sampler2D tSrc, vec2 uv, vec2 px, float alphaThreshold) {
  vec4 M = texture(tSrc, uv);
  vec4 NW = texture(tSrc, uv + vec2(-1.0, -1.0) * px);
  vec4 NE = texture(tSrc, uv + vec2(1.0, -1.0) * px);
  vec4 SW = texture(tSrc, uv + vec2(-1.0, 1.0) * px);
  vec4 SE = texture(tSrc, uv + vec2(1.0, 1.0) * px);
  float mask = max(max(M.a, NW.a), max(max(NE.a, SW.a), SE.a));
  if (mask < alphaThreshold) {
    return vec4(M.rgb, 1.0);
  }
  float lM = fxaaLuma(M.rgb);
  float lNW = fxaaLuma(NW.rgb);
  float lNE = fxaaLuma(NE.rgb);
  float lSW = fxaaLuma(SW.rgb);
  float lSE = fxaaLuma(SE.rgb);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
  float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + red);
  dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * px;
  vec3 A = 0.5 * (texture(tSrc, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(tSrc, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 B = A * 0.5 + 0.25 * (texture(tSrc, uv - dir * 0.5).rgb + texture(tSrc, uv + dir * 0.5).rgb);
  float lB = fxaaLuma(B);
  return vec4((lB < lMin || lB > lMax) ? A : B, 1.0);
}
`;

export function selectiveAlphaFxaa(opts: { alphaThreshold?: number; glsl3?: boolean } = {}): string {
  const thresh = clampNum(opts.alphaThreshold, 0.01, 0.99, 0.5);
  const body = opts.glsl3 === false ? SELECTIVE_ALPHA_FXAA_GLSL.replaceAll("texture(", "texture2D(") : SELECTIVE_ALPHA_FXAA_GLSL;
  return `${body}
vec4 runSelectiveAlphaFxaa(sampler2D tSrc, vec2 uv, vec2 texelSize) {
  return selectiveAlphaFxaa(tSrc, uv, texelSize, ${thresh.toFixed(3)});
}
`;
}
