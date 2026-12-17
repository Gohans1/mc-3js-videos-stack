import {
  BlendFunction,
  Effect,
  EffectAttribute,
  EffectComposer,
  EffectMaterial,
  EffectPass,
  GaussianBlurMaterial,
  LookupTexture,
  LUT3DEffect,
  NoiseEffect,
  TextureEffect,
  VignetteEffect,
  VignetteTechnique,
} from "postprocessing";
import {
  BufferGeometry,
  type Camera,
  Color,
  Float32BufferAttribute,
  FramebufferTexture,
  HalfFloatType,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  type Texture,
  type TextureDataType,
  Uniform,
  UnsignedByteType,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";

import { ADJUSTMENTS, type BasicGrade, colorGrade } from "./grade-color";
import { hasSecondary, type SecondaryGrade } from "./grade-secondary";
import { resolveGrade } from "./looks";
import { readLUT } from "./lut";

export { ADJUSTMENTS };
export type Grade = SecondaryGrade & {
  enabled?: boolean;
  look?: string;
  basic?: BasicGrade;
  lut?: { url: string; name: string; amount?: number; enabled?: boolean };
};

const hasActiveGrade = (
  g: Grade,
  hasLut = !!(g.lut && g.lut.enabled !== false && (g.lut.amount ?? 100) > 0),
) =>
  g.enabled !== false &&
  (hasLut || Object.values(g.basic ?? {}).some((v) => v !== 0) || hasSecondary(g));

// glfx.js unsharp mask (MIT): original + strength * (original - blurred), plus physical highlight halation on the broad pass.
// Slider values to shader strengths. Cinetic: final soften stays under 0.8 px, a radial fringe reaches about 6 px per channel at a
// 1080p corner, a fisheye screen look is k 0.18 on r normalised to the half-diagonal.
export function finishStrength(basic: BasicGrade) {
  return {
    sharpen: (basic.sharpen ?? 0) / 50,
    clarity: (basic.clarity ?? 0) / 100,
    halation: ((basic.halation ?? 0) / 100) * 0.55,
    soften: ((basic.soften ?? 0) / 100) * 0.75,
    fringe: ((basic.fringe ?? 0) / 100) * 0.006,
    fisheye: ((basic.fisheye ?? 0) / 100) * 0.18,
  };
}

export function fisheyeCaptureTan(baseTan: number, curve: number): number {
  if (!Number.isFinite(baseTan) || baseTan <= 0) return 0;
  const safeCurve = Number.isFinite(curve) ? curve : 0;
  return baseTan * Math.max(1 + safeCurve, 0.001);
}

export interface LensDistortionOptions {
  fringe?: number;
  fisheye?: number;
  k1?: number;
  k2?: number;
  p1?: number;
  p2?: number;
  spectralCa?: number;
  longitudinalCa?: number;
  center?: readonly [number, number];
}

const clampLens = (v: number | undefined, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

const clampCenter = (c: readonly [number, number] | undefined): Vector2 =>
  new Vector2(
    clampLens(c?.[0], 0, 1, 0.5),
    clampLens(c?.[1], 0, 1, 0.5),
  );

export class LensEffect extends Effect {
  constructor(opts: LensDistortionOptions = {}) {
    super(
      "ShotLens",
      `
      uniform float fringe, fisheye, k1, k2, p1, p2, spectralCa, longitudinalCa;
      uniform vec2 lensCenter;
      vec2 lensUv(vec2 uv, float scale) {
        vec2 d = (uv - lensCenter) * vec2(aspect, 1.0);
        float maxDx = max(lensCenter.x, 1.0 - lensCenter.x) * aspect;
        float maxDy = max(lensCenter.y, 1.0 - lensCenter.y);
        float normDenom = maxDx * maxDx + maxDy * maxDy;
        float r2 = dot(d, d) / max(normDenom, 1e-5);
        vec2 warped = d * ((1.0 + (fisheye + k1) * r2 + k2 * r2 * r2) / max(1.0 + fisheye, 0.001));
        if (p1 != 0.0 || p2 != 0.0) {
          vec2 n = d / sqrt(max(normDenom, 1e-5));
          float nr2 = dot(n, n);
          vec2 tang = vec2(
            2.0 * p1 * n.x * n.y + p2 * (nr2 + 2.0 * n.x * n.x),
            p1 * (nr2 + 2.0 * n.y * n.y) + 2.0 * p2 * n.x * n.y
          );
          warped += tang * sqrt(max(normDenom, 1e-5));
        }
        return warped * scale / vec2(aspect, 1.0) + lensCenter;
      }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec4 center = texture2D(inputBuffer, clamp(lensUv(uv, 1.0), vec2(0.0005), vec2(0.9995)));
        vec3 col;
        if (spectralCa > 0.0) {
          float ca = spectralCa + fringe;
          vec3 t0 = texture2D(inputBuffer, clamp(lensUv(uv, 1.0 / (1.0 + ca)), vec2(0.0005), vec2(0.9995))).rgb;
          vec3 t1 = texture2D(inputBuffer, clamp(lensUv(uv, 1.0 / (1.0 + ca * 0.5)), vec2(0.0005), vec2(0.9995))).rgb;
          vec3 t2 = center.rgb;
          vec3 t3 = texture2D(inputBuffer, clamp(lensUv(uv, 1.0 + ca * 0.5), vec2(0.0005), vec2(0.9995))).rgb;
          vec3 t4 = texture2D(inputBuffer, clamp(lensUv(uv, 1.0 + ca), vec2(0.0005), vec2(0.9995))).rgb;
          col = vec3(
            t0.r * 0.55 + t1.r * 0.45,
            t1.g * 0.30 + t2.g * 0.40 + t3.g * 0.30,
            t3.b * 0.45 + t4.b * 0.55
          );
        } else {
          float r = texture2D(inputBuffer, lensUv(uv, 1.0 / (1.0 + fringe))).r;
          float b = texture2D(inputBuffer, lensUv(uv, 1.0 + fringe)).b;
          col = vec3(r, center.g, b);
        }
        if (longitudinalCa > 0.0) {
          vec2 d = (uv - lensCenter) * vec2(aspect, 1.0);
          float maxDx = max(lensCenter.x, 1.0 - lensCenter.x) * aspect;
          float maxDy = max(lensCenter.y, 1.0 - lensCenter.y);
          float rNorm = clamp(length(d) / max(length(vec2(maxDx, maxDy)), 0.001), 0.0, 1.0);
          vec3 nb = texture2D(inputBuffer, clamp(lensUv(uv + texelSize * 1.5, 1.0), vec2(0.0005), vec2(0.9995))).rgb;
          float edge = clamp(length(col - nb), 0.0, 1.0);
          float lumaDiff = dot(col - nb, vec3(0.2126, 0.7152, 0.0722));
          vec3 locaTint = lumaDiff >= 0.0 ? vec3(0.45, -0.35, 0.55) : vec3(-0.35, 0.45, -0.25);
          col = max(col + locaTint * edge * rNorm * longitudinalCa, vec3(0.0));
        }
        outputColor = vec4(col, center.a);
      }`,
      {
        attributes: EffectAttribute.CONVOLUTION,
        blendFunction: BlendFunction.SRC,
        uniforms: new Map<string, Uniform>([
          ["fringe", new Uniform(clampLens(opts.fringe, -0.05, 0.05, 0))],
          ["fisheye", new Uniform(clampLens(opts.fisheye, -0.5, 0.8, 0))],
          ["k1", new Uniform(clampLens(opts.k1, -0.8, 0.8, 0))],
          ["k2", new Uniform(clampLens(opts.k2, -0.8, 0.8, 0))],
          ["p1", new Uniform(clampLens(opts.p1, -0.25, 0.25, 0))],
          ["p2", new Uniform(clampLens(opts.p2, -0.25, 0.25, 0))],
          ["spectralCa", new Uniform(clampLens(opts.spectralCa, 0, 0.04, 0))],
          ["longitudinalCa", new Uniform(clampLens(opts.longitudinalCa, 0, 1, 0))],
          ["lensCenter", new Uniform(clampCenter(opts.center))],
        ]),
      },
    );
  }
  set strength([fringe, fisheye]: [number, number]) {
    this.uniforms.get("fringe")!.value = fringe;
    this.uniforms.get("fisheye")!.value = fisheye;
  }
  setDistortion(opts: LensDistortionOptions): void {
    if (opts.fringe !== undefined) {
      this.uniforms.get("fringe")!.value = clampLens(opts.fringe, -0.05, 0.05, 0);
    }
    if (opts.fisheye !== undefined) {
      this.uniforms.get("fisheye")!.value = clampLens(opts.fisheye, -0.5, 0.8, 0);
    }
    if (opts.k1 !== undefined) this.uniforms.get("k1")!.value = clampLens(opts.k1, -0.8, 0.8, 0);
    if (opts.k2 !== undefined) this.uniforms.get("k2")!.value = clampLens(opts.k2, -0.8, 0.8, 0);
    if (opts.p1 !== undefined) this.uniforms.get("p1")!.value = clampLens(opts.p1, -0.25, 0.25, 0);
    if (opts.p2 !== undefined) this.uniforms.get("p2")!.value = clampLens(opts.p2, -0.25, 0.25, 0);
    if (opts.spectralCa !== undefined) {
      this.uniforms.get("spectralCa")!.value = clampLens(opts.spectralCa, 0, 0.04, 0);
    }
    if (opts.longitudinalCa !== undefined) {
      this.uniforms.get("longitudinalCa")!.value = clampLens(opts.longitudinalCa, 0, 1, 0);
    }
    if (opts.center !== undefined) {
      (this.uniforms.get("lensCenter")!.value as Vector2).copy(clampCenter(opts.center));
    }
  }
}

type GaussianBlurMatLike = GaussianBlurMaterial & {
  direction: Vector2;
  inputBuffer: Texture | null;
  setSize: (width: number, height: number) => void;
};

class DetailEffect extends Effect {
  // 7 is postprocessing's smallest Gaussian that blurs: its 5 keeps only the centre tap (GaussKernel trims edgeBias 2 a side)
  private blur: [GaussianBlurMatLike | null, GaussianBlurMatLike | null] = [null, null];
  private scratch: [WebGLRenderTarget | null, WebGLRenderTarget | null] = [null, null];
  private targets: [WebGLRenderTarget | null, WebGLRenderTarget | null] = [null, null];
  private quadMesh: Mesh | null = null;
  private quadScene: Scene | null = null;
  private quadCamera: OrthographicCamera | null = null;
  private frameBufferType: TextureDataType = HalfFloatType;
  private size: [number, number] | null = null;
  strength = [0, 0, 0, 0];

  constructor() {
    super(
      "ShotDetail",
      `
      uniform sampler2D fine, broad;
      uniform float sharpen, clarity, halation, soften;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = inputColor.rgb;
        if (sharpen != 0.0) c += sharpen * (inputColor.rgb - texture2D(fine, uv).rgb);
        if (clarity != 0.0 || halation > 0.0) {
          vec3 b = texture2D(broad, uv).rgb;
          c += clarity * (inputColor.rgb - b);
          if (halation > 0.0) {
            float lum = dot(b, vec3(0.2126, 0.7152, 0.0722));
            float glow = smoothstep(0.48, 0.96, lum) * halation * (1.0 - 0.35 * c.r);
            c += vec3(1.0, 0.36, 0.10) * glow;
          }
        }
        if (soften > 0.0) c = mix(c, texture2D(fine, uv).rgb, soften);
        outputColor = vec4(max(c, 0.0), inputColor.a);
      }`,
      {
        attributes: EffectAttribute.CONVOLUTION,
        blendFunction: BlendFunction.SRC,
        uniforms: new Map<string, Uniform>([
          ["fine", new Uniform(null)],
          ["broad", new Uniform(null)],
          ["sharpen", new Uniform(0)],
          ["clarity", new Uniform(0)],
          ["halation", new Uniform(0)],
          ["soften", new Uniform(0)],
        ]),
      },
    );
  }

  private slotSize(index: 0 | 1, width: number, height: number): [number, number] {
    const scale = index === 0 ? 1 : 0.5;
    return [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale))];
  }

  private ensureQuad() {
    if (this.quadScene) return;
    const geo = new BufferGeometry();
    geo.setAttribute("position", new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geo.setAttribute("uv", new Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quadMesh = new Mesh(geo);
    this.quadMesh.frustumCulled = false;
    this.quadScene = new Scene();
    this.quadScene.add(this.quadMesh);
    this.quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  private ensureSlot(index: 0 | 1) {
    if (this.targets[index] && this.scratch[index] && this.blur[index]) return;
    this.ensureQuad();
    const [w, h] = this.size ? this.slotSize(index, this.size[0], this.size[1]) : [1, 1];
    const target = new WebGLRenderTarget(w, h, { depthBuffer: false, type: HalfFloatType });
    const scratch = new WebGLRenderTarget(w, h, { depthBuffer: false, type: HalfFloatType });
    let mat = this.blur[index];
    if (!mat) {
      mat = new GaussianBlurMaterial({ kernelSize: index === 0 ? 7 : 35 }) as GaussianBlurMatLike;
      if (this.frameBufferType !== UnsignedByteType) {
        mat.defines.FRAMEBUFFER_PRECISION_HIGH = "1";
      }
      if (this.size) mat.setSize(this.size[0], this.size[1]);
      this.blur[index] = mat;
    }
    this.targets[index] = target;
    this.scratch[index] = scratch;
    this.uniforms.get(index === 0 ? "fine" : "broad")!.value = target.texture;
  }

  releaseSlot(index: 0 | 1) {
    if (this.targets[index] === null && this.scratch[index] === null) return;
    this.targets[index]?.dispose();
    this.scratch[index]?.dispose();
    this.targets[index] = null;
    this.scratch[index] = null;
    this.uniforms.get(index === 0 ? "fine" : "broad")!.value = null;
  }

  release() {
    this.releaseSlot(0);
    this.releaseSlot(1);
  }

  private runBlur(renderer: WebGLRenderer, index: 0 | 1, inputBuffer: WebGLRenderTarget) {
    this.ensureSlot(index);
    const mat = this.blur[index]!;
    const scratch = this.scratch[index]!;
    const target = this.targets[index]!;
    const prevTarget = renderer.getRenderTarget();
    this.quadMesh!.material = mat;
    mat.direction.set(1, 0);
    mat.inputBuffer = inputBuffer.texture;
    renderer.setRenderTarget(scratch);
    renderer.render(this.quadScene!, this.quadCamera!);
    mat.direction.set(0, 1);
    mat.inputBuffer = scratch.texture;
    renderer.setRenderTarget(target);
    renderer.render(this.quadScene!, this.quadCamera!);
    renderer.setRenderTarget(prevTarget);
  }

  override initialize(_renderer: WebGLRenderer, _alpha: boolean, frameBufferType: TextureDataType) {
    this.frameBufferType = frameBufferType;
    if (frameBufferType !== UnsignedByteType) {
      this.blur.forEach((mat) => {
        if (mat) {
          mat.defines.FRAMEBUFFER_PRECISION_HIGH = "1";
          mat.needsUpdate = true;
        }
      });
    }
  }
  override setSize(width: number, height: number) {
    this.size = [Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height))];
    for (const index of [0, 1] as const) {
      this.blur[index]?.setSize(this.size[0], this.size[1]);
      const [w, h] = this.slotSize(index, this.size[0], this.size[1]);
      this.scratch[index]?.setSize(w, h);
      this.targets[index]?.setSize(w, h);
    }
  }
  override update(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget) {
    this.uniforms.get("sharpen")!.value = this.strength[0];
    this.uniforms.get("clarity")!.value = this.strength[1];
    this.uniforms.get("halation")!.value = this.strength[2];
    this.uniforms.get("soften")!.value = this.strength[3];
    if (this.strength[0] || this.strength[3]) {
      this.runBlur(renderer, 0, inputBuffer);
    } else {
      this.releaseSlot(0);
    }
    if (this.strength[1] || this.strength[2]) {
      this.runBlur(renderer, 1, inputBuffer);
    } else {
      this.releaseSlot(1);
    }
  }
  override dispose() {
    this.release();
    this.blur.forEach((mat) => mat?.dispose());
    this.quadMesh?.geometry.dispose();
    this.blur = [null, null];
    this.quadMesh = null;
    this.quadScene = null;
    this.quadCamera = null;
    super.dispose();
  }
}

export class DitherEffect extends Effect {
  private currentAmount = 0;
  constructor(amount = 0) {
    super(
      "TpdfDither",
      `
      uniform float ditherAmp;
      // The composer works in linear light and encodes sRGB on output: the noise is sized in output levels, so it is
      // added after encoding and decoded back (in linear, the encode's steep slope near black made it grain)
      vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      vec3 toLinear(vec3 c) { return mix(c / 12.92, pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4)), step(0.04045, c)); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        if (ditherAmp <= 0.0) { outputColor = inputColor; return; }
        vec2 fc = gl_FragCoord.xy;
        float u1 = fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715))));
        float u2 = fract(52.9829189 * fract(dot(fc + vec2(17.0, 29.0), vec2(0.00583715, 0.06711056))));
        vec3 s = toSrgb(clamp(inputColor.rgb, 0.0, 1.0));
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        float gate = smoothstep(0.0, 0.015, lum) * (1.0 - smoothstep(0.985, 1.0, lum));
        vec3 c = toLinear(clamp(s + (u1 + u2 - 1.0) * ditherAmp * gate, 0.0, 1.0));
        outputColor = vec4(c, inputColor.a);
      }`,
      {
        blendFunction: BlendFunction.SRC,
        uniforms: new Map<string, Uniform>([["ditherAmp", new Uniform(0)]]),
      },
    );
    this.amount = amount;
  }
  get amount(): number {
    return this.currentAmount;
  }
  set amount(v: number) {
    this.currentAmount = Number.isFinite(v) ? Math.max(0, v) : 0;
    this.uniforms.get("ditherAmp")!.value = this.currentAmount / 50 / 255;
  }
}

export function gradeLUT(basic: BasicGrade, size = 32, secondary: SecondaryGrade = {}) {
  const lut = LookupTexture.createNeutral(size),
    pixels = lut.image.data as Float32Array,
    c = new Color(),
    grade = colorGrade(basic, secondary);
  for (let i = 0; i < pixels.length; i += 4) {
    grade(c.setRGB(pixels[i], pixels[i + 1], pixels[i + 2]));
    pixels[i] = c.r;
    pixels[i + 1] = c.g;
    pixels[i + 2] = c.b;
  }
  lut.needsUpdate = true;
  return lut;
}

const FINISH_KEYS = new Set([
  "sharpen",
  "clarity",
  "halation",
  "soften",
  "fringe",
  "fisheye",
  "vignette",
  "particles",
  "dither",
]);

function makeGradeStage(
  composer: EffectComposer,
  camera: Camera,
  imported: Map<string, LookupTexture>,
) {
  const identity = LookupTexture.createNeutral(32),
    lut = new LUT3DEffect(identity, {
      tetrahedralInterpolation: true,
      inputColorSpace: SRGBColorSpace,
    });
  const custom = new LUT3DEffect(identity, {
    blendFunction: BlendFunction.NORMAL,
    tetrahedralInterpolation: true,
    inputColorSpace: SRGBColorSpace,
  });
  const detail = new DetailEffect(),
    vignette = new VignetteEffect({ technique: VignetteTechnique.ESKIL, offset: 1.2, darkness: 1 });
  const noise = new NoiseEffect({ blendFunction: BlendFunction.SOFT_LIGHT }),
    dither = new DitherEffect();
  const lens = new LensEffect();
  const detailPass = new EffectPass(camera, detail),
    colorPass = new EffectPass(camera, lut),
    lensPass = new EffectPass(camera, lens),
    finishPass = new EffectPass(camera, vignette, noise, dither);
  const customPass = new EffectPass(camera, custom),
    passes = [detailPass, colorPass, customPass, lensPass, finishPass];
  passes.forEach((pass) => {
    composer.addPass(pass);
    pass.enabled = false;
  });
  const cache = new Map<number, { key: string; texture: LookupTexture }>();
  let userDither = 0;
  const apply = (shot: number, settings: Grade | undefined, t: number, bypass = false) => {
    const resolved = resolveGrade(settings);
    const basic = resolved.basic ?? {};
    const importedLut = resolved.lut,
      texture = importedLut && imported.get(importedLut.url);
    const useCustom =
      !!texture && importedLut?.enabled !== false && (importedLut?.amount ?? 100) > 0;
    const active = !bypass && hasActiveGrade(resolved, useCustom);
    detailPass.enabled =
      active && !!(basic.sharpen || basic.clarity || basic.halation || basic.soften);
    lensPass.enabled = active && !!(basic.fringe || basic.fisheye);
    customPass.enabled = active && useCustom;
    colorPass.enabled = finishPass.enabled = active;
    if (!detailPass.enabled) {
      detail.release();
    }
    if (!active) {
      userDither = 0;
      dither.amount = 0;
      return;
    }
    const colorBasic = Object.fromEntries(
      Object.entries(basic).filter(([id]) => !FINISH_KEYS.has(id)),
    );
    const key = JSON.stringify([colorBasic, resolved.hsl, resolved.curves, resolved.wheels]);
    let entry = cache.get(shot);
    if (entry?.key !== key) {
      entry?.texture.dispose();
      entry = { key, texture: gradeLUT(basic, 32, resolved) };
      cache.set(shot, entry);
    }
    lut.lut = entry.texture;
    if (texture) custom.lut = texture;
    custom.blendMode.opacity.value = (importedLut?.amount ?? 100) / 100;
    const k = finishStrength(basic);
    detail.strength = [k.sharpen, k.clarity, k.halation, k.soften];
    if (!(k.sharpen || k.soften)) detail.releaseSlot(0);
    if (!(k.clarity || k.halation)) detail.releaseSlot(1);
    lens.strength = [k.fringe, k.fisheye];
    vignette.darkness = (basic.vignette ?? 0) >= 0 ? 1 : 0;
    vignette.blendMode.opacity.value = Math.abs(basic.vignette ?? 0) / 100;
    noise.blendMode.opacity.value = ((basic.particles ?? 0) / 100) * 0.35;
    userDither = basic.dither ?? 0;
    dither.amount = userDither;
    // Quantize grain to 24fps so multi-sample temporal accumulation in final renders preserves film grain instead of averaging it away.
    (finishPass.fullscreenMaterial as EffectMaterial).time = Math.floor(t * 24) / 24;
  };
  apply.passes = passes;
  apply.finishPass = finishPass;
  apply.syncScreenDither = (isScreen: boolean, fallbackAmount: number) => {
    dither.amount = userDither > 0 ? userDither : isScreen ? fallbackAmount : 0;
  };
  let stageDisposed = false;
  apply.dispose = () => {
    if (stageDisposed) return;
    stageDisposed = true;
    cache.forEach(({ texture }) => texture.dispose());
    cache.clear();
    identity.dispose();
    for (const pass of passes) {
      pass.enabled = false;
      if (typeof composer.removePass === "function") {
        composer.removePass(pass);
      } else if (Array.isArray(composer.passes)) {
        const idx = composer.passes.indexOf(pass);
        if (idx >= 0) composer.passes.splice(idx, 1);
      }
      pass.dispose();
    }
  };
  return apply;
}

class AuxiliaryEffectComposer extends EffectComposer {
  override dispose(): void {
    for (const pass of this.passes) {
      pass.dispose();
    }
    const internals = this as unknown as {
      deleteDepthTexture?: () => void;
      copyPass?: { dispose(): void };
    };
    internals.deleteDepthTexture?.();
    this.inputBuffer.dispose();
    this.outputBuffer.dispose();
    internals.copyPass?.dispose();
    this.getTimer().dispose();
    this.passes = [];
  }
}

export function makeAdjustments(
  composer: EffectComposer,
  camera: Camera,
  opts?: {
    tailDithered?: boolean;
    stageDither?: number;
    sharedImported?: Map<string, LookupTexture>;
  },
) {
  const tail = composer.passes.at(-1)!;
  const tailDithered = opts?.tailDithered === true;
  const initialTailDithering = tail instanceof EffectPass ? tail.dithering : undefined;
  const stageDither = opts?.stageDither ?? (tail instanceof EffectPass ? 50 : 0);
  const ownsImported = !opts?.sharedImported;
  const imported = opts?.sharedImported ?? new Map<string, LookupTexture>(),
    loading = new Map<string, Promise<void>>();
  const stages: ReturnType<typeof makeGradeStage>[] = [];
  let disposed = false;
  const prepare = async (settings: (Grade | undefined)[]) => {
    if (disposed) return;
    await Promise.all(
      settings.flatMap((g) => {
        const url = resolveGrade(g).lut?.url;
        if (!url || imported.has(url)) return [];
        if (!loading.has(url))
          loading.set(
            url,
            fetch(url)
              .then(async (r) => {
                if (!r.ok) {
                  if (disposed) return;
                  throw new Error(`LUT could not load: ${url} (${r.status})`);
                }
                const lut = readLUT(await r.text(), url.endsWith(".3dl") ? "3dl" : "cube");
                if (disposed || imported.has(url)) {
                  lut.dispose();
                  return;
                }
                imported.set(url, lut);
              })
              .finally(() => loading.delete(url)),
          );
        return [loading.get(url)!];
      }),
    );
  };
  let active = false;
  const apply = (
    shot: number,
    settings: Grade | undefined,
    t: number,
    bypass = false,
    layers: { grade: Grade }[] = [],
  ) => {
    if (disposed) return;
    const grades = [settings, ...layers.map((it) => it.grade)];
    for (let i = 0; i < grades.length; i++) {
      stages[i] ??= makeGradeStage(composer, camera, imported);
      stages[i](i === 0 ? shot : 0, grades[i], t, bypass);
    }
    for (let i = grades.length; i < stages.length; i++) stages[i](0, undefined, t, true);
    const passes = [tail, ...stages.flatMap((stage) => stage.passes)];
    passes.forEach((pass) => {
      pass.renderToScreen = false;
    });
    const screen = passes.findLast((pass) => pass.enabled)!;
    active = screen !== tail;
    screen.renderToScreen = true;
    // The 8-bit picture bands smooth light (CAMBI ~20 on a lit floor) unless the screen pass dithers; a setter recompiles
    for (const stage of stages) {
      stage.syncScreenDither(stage.finishPass === screen, stageDither);
    }
    if (tail instanceof EffectPass && !tailDithered) {
      const wantDither = tail === screen;
      if (tail.dithering !== wantDither) tail.dithering = wantDither;
    }
  };
  apply.isActive = () => active;
  apply.prepare = prepare;
  apply.dispose = () => {
    if (disposed) return;
    disposed = true;
    active = false;
    stages.forEach((stage) => stage.dispose());
    stages.length = 0;
    if (tail) {
      tail.renderToScreen = true;
      if (
        tail instanceof EffectPass &&
        !tailDithered &&
        initialTailDithering !== undefined &&
        tail.dithering !== initialTailDithering
      ) {
        tail.dithering = initialTailDithering;
      }
    }
    loading.clear();
    if (ownsImported) {
      imported.forEach((texture) => texture.dispose());
      imported.clear();
    }
  };
  return apply;
}

// Framebuffer copies require matching encodings; decode the display pixels in EffectPass instead of an sRGB texture.
class FramebufferEffect extends TextureEffect {
  constructor(texture: FramebufferTexture) {
    super({ texture, blendFunction: BlendFunction.SRC });
    this.outputColorSpace = SRGBColorSpace;
  }
}

export const hasGradeEffect = (g?: Grade | null) => !!g && hasActiveGrade(resolveGrade(g));

export function makeLayerAdjustments(
  renderer: WebGLRenderer,
  opts?: { sharedImported?: Map<string, LookupTexture> },
) {
  const bufferSize = new Vector2();
  const logicalSize = new Vector2();
  let disposed = false;
  let state: {
    texture: FramebufferTexture;
    composer: EffectComposer;
    apply: ReturnType<typeof makeAdjustments>;
  } | null = null;
  const ensure = () => {
    if (state) return state;
    renderer.getDrawingBufferSize(bufferSize);
    const texture = new FramebufferTexture(Math.max(1, bufferSize.x), Math.max(1, bufferSize.y));
    const camera = new PerspectiveCamera();
    const composer = new AuxiliaryEffectComposer(renderer, {
      depthBuffer: false,
      frameBufferType: HalfFloatType,
    });
    composer.addPass(new EffectPass(camera, new FramebufferEffect(texture)));
    const apply = makeAdjustments(composer, camera, {
      tailDithered: true,
      stageDither: 25,
      sharedImported: opts?.sharedImported,
    });
    apply(0, undefined, 0, true);
    state = { texture, composer, apply };
    return state;
  };
  const release = () => {
    if (!state) return;
    const current = state;
    state = null;
    current.apply.dispose();
    current.composer.dispose();
    current.texture.dispose();
  };
  const draw = (layers: { grade: Grade }[], t: number, bypass = false) => {
    if (disposed) return;
    if (bypass || !layers.some(({ grade: g }) => hasGradeEffect(g))) {
      release();
      return;
    }
    const { texture, composer, apply } = ensure();
    renderer.getDrawingBufferSize(bufferSize);
    if (texture.image.width !== bufferSize.x || texture.image.height !== bufferSize.y) {
      texture.dispose();
      texture.image.width = bufferSize.x;
      texture.image.height = bufferSize.y;
      texture.needsUpdate = true;
      renderer.getSize(logicalSize);
      composer.setSize(logicalSize.x, logicalSize.y, false);
    }
    renderer.setRenderTarget(null);
    renderer.copyFramebufferToTexture(texture);
    apply(-1, layers[0].grade, t, false, layers.slice(1));
    composer.render(0);
  };
  draw.prepare = (settings: (Grade | undefined)[]) => {
    if (disposed) return Promise.resolve();
    if (!settings.some((g) => hasGradeEffect(g) || Boolean(resolveGrade(g).lut?.url))) {
      return Promise.resolve();
    }
    return ensure().apply.prepare(settings);
  };
  draw.release = release;
  draw.dispose = () => {
    if (disposed) return;
    disposed = true;
    release();
  };
  return draw;
}
