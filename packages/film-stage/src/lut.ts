import { BlendFunction, Effect, LookupTexture } from "postprocessing";
import { type Data3DTexture, FloatType, Uniform, Vector3 } from "three";
import { LUT3dlLoader } from "three/addons/loaders/LUT3dlLoader.js";
import { LUTCubeLoader } from "three/addons/loaders/LUTCubeLoader.js";

export type LutShaperMode = "none" | "log2";

export interface LutShaperConfig {
  shaper?: LutShaperMode;
  minEv?: number;
  maxEv?: number;
}

export interface ReadLutOptions extends LutShaperConfig {}

export const DEFAULT_LOG2_MIN_EV = -10.0;
export const DEFAULT_LOG2_MAX_EV = 6.5;

const clampEvRange = (minEv?: number, maxEv?: number): [number, number] => {
  const lo = typeof minEv === "number" && Number.isFinite(minEv) ? minEv : DEFAULT_LOG2_MIN_EV;
  const hi = typeof maxEv === "number" && Number.isFinite(maxEv) ? maxEv : DEFAULT_LOG2_MAX_EV;
  return hi > lo ? [lo, hi] : [DEFAULT_LOG2_MIN_EV, DEFAULT_LOG2_MAX_EV];
};

export function encodeLog2Shaper(
  linear: number,
  minEv = DEFAULT_LOG2_MIN_EV,
  maxEv = DEFAULT_LOG2_MAX_EV,
): number {
  const [lo, hi] = clampEvRange(minEv, maxEv);
  const safe = Math.max(linear, 1e-6);
  const norm = (Math.log2(safe) - lo) / (hi - lo);
  return Math.min(1, Math.max(0, norm));
}

export function decodeLog2Shaper(
  encoded: number,
  minEv = DEFAULT_LOG2_MIN_EV,
  maxEv = DEFAULT_LOG2_MAX_EV,
): number {
  const [lo, hi] = clampEvRange(minEv, maxEv);
  const clamped = Math.min(1, Math.max(0, encoded));
  return 2 ** (lo + clamped * (hi - lo));
}

export function readLUT(
  source: string,
  format: "cube" | "3dl" = "cube",
  opts: ReadLutOptions = {},
) {
  const input = source
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/[\t ]+/g, " "))
    .join("\n");
  const grid = format === "3dl" ? input.match(/^\d+(?: +\d+)+$/m)?.[0] : null;
  const size =
    format === "cube" ? Number(input.match(/^LUT_3D_SIZE +(\d+)$/m)?.[1]) : grid?.split(" ").length;
  if (!size || size < 2 || size > 65)
    throw new Error("Use a 3D LUT with 2–65 samples per color channel");
  if (format === "3dl" && size === 3)
    throw new Error("Three-sample 3DL grids are unsupported; export this LUT as .cube");
  const points = [...input.matchAll(/^([\d.e+-]+) +([\d.e+-]+) +([\d.e+-]+) *$/gm)];
  const count = points.length;
  if (
    count !== size ** 3 ||
    points.some((p) => p.slice(1).some((v) => !Number.isFinite(Number(v))))
  )
    throw new Error(`The LUT needs ${size ** 3} complete RGB entries`);
  const cube = format === "cube" ? new LUTCubeLoader().setType(FloatType).parse(input) : null;
  const parsed = cube ?? new LUT3dlLoader().setType(FloatType).parse(input);
  const texture = new LookupTexture(parsed.texture3D.image.data as Float32Array, size);
  if (cube) {
    if (
      cube.domainMin
        .toArray()
        .some((v, i) => !Number.isFinite(v) || v >= cube.domainMax.toArray()[i])
    )
      throw new Error("The LUT input domain must increase on every channel");
    texture.domainMin.copy(cube.domainMin);
    texture.domainMax.copy(cube.domainMax);
  }
  texture.name = cube?.title ?? "";
  const shaper: LutShaperMode = opts.shaper === "log2" ? "log2" : "none";
  const [minEv, maxEv] = clampEvRange(opts.minEv, opts.maxEv);
  texture.userData = {
    ...texture.userData,
    shaper,
    minEv,
    maxEv,
  };
  return texture;
}

const SHAPER_LUT_FRAG = `
uniform highp sampler3D uLut3d;
uniform float uLutSize;
uniform float uLutIntensity;
uniform float uUseLog2Shaper;
uniform float uMinEv;
uniform float uMaxEv;
uniform vec3 uDomainMin;
uniform vec3 uDomainMax;
uniform float uEncodeSrgbInput;
uniform float uDecodeSrgbOutput;

vec3 lutToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

vec3 lutToLinear(vec3 c) {
  return mix(c / 12.92, pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4)), step(0.04045, c));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uLutIntensity <= 0.0) {
    outputColor = inputColor;
    return;
  }
  vec3 c = max(inputColor.rgb, vec3(0.0));
  vec3 coord;
  if (uUseLog2Shaper > 0.5) {
    vec3 lg = log2(max(c, vec3(1e-6)));
    coord = clamp((lg - uMinEv) / max(uMaxEv - uMinEv, 0.001), 0.0, 1.0);
  } else {
    vec3 src = uEncodeSrgbInput > 0.5 ? lutToSrgb(clamp(c, 0.0, 1.0)) : c;
    coord = clamp((src - uDomainMin) / max(uDomainMax - uDomainMin, vec3(1e-5)), 0.0, 1.0);
  }
  float scale = (uLutSize - 1.0) / max(uLutSize, 2.0);
  float offset = 0.5 / max(uLutSize, 2.0);
  vec3 sampled = texture(uLut3d, coord * scale + offset).rgb;
  vec3 outLin = uDecodeSrgbOutput > 0.5 ? lutToLinear(clamp(sampled, 0.0, 1.0)) : max(sampled, vec3(0.0));
  outputColor = vec4(mix(c, outLin, clamp(uLutIntensity, 0.0, 1.0)), inputColor.a);
}
`;

export interface ShaperLutEffectOptions extends LutShaperConfig {
  intensity?: number;
  encodeSrgbInput?: boolean;
  decodeSrgbOutput?: boolean;
  blendFunction?: BlendFunction;
}

export class ShaperLutEffect extends Effect {
  private readonly explicitEncodeSrgb: boolean;
  private readonly explicitDecodeSrgb: boolean;

  constructor(lut: LookupTexture | Data3DTexture, opts: ShaperLutEffectOptions = {}) {
    const meta = (lut.userData ?? {}) as { shaper?: LutShaperMode; minEv?: number; maxEv?: number };
    const shaper: LutShaperMode = opts.shaper ?? meta.shaper ?? "none";
    const [minEv, maxEv] = clampEvRange(opts.minEv ?? meta.minEv, opts.maxEv ?? meta.maxEv);
    const size = (lut.image as { width?: number })?.width ?? 17;
    const domainMin =
      (lut as LookupTexture).domainMin instanceof Vector3
        ? (lut as LookupTexture).domainMin.clone()
        : new Vector3(0, 0, 0);
    const domainMax =
      (lut as LookupTexture).domainMax instanceof Vector3
        ? (lut as LookupTexture).domainMax.clone()
        : new Vector3(1, 1, 1);
    const intensity =
      typeof opts.intensity === "number" && Number.isFinite(opts.intensity)
        ? Math.min(1, Math.max(0, opts.intensity))
        : 1;
    const encodeSrgb = opts.encodeSrgbInput ?? shaper !== "log2";
    const decodeSrgb = opts.decodeSrgbOutput ?? shaper !== "log2";

    super("ShaperLutEffect", SHAPER_LUT_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      uniforms: new Map<string, Uniform>([
        ["uLut3d", new Uniform(lut)],
        ["uLutSize", new Uniform(size)],
        ["uLutIntensity", new Uniform(intensity)],
        ["uUseLog2Shaper", new Uniform(shaper === "log2" ? 1 : 0)],
        ["uMinEv", new Uniform(minEv)],
        ["uMaxEv", new Uniform(maxEv)],
        ["uDomainMin", new Uniform(domainMin)],
        ["uDomainMax", new Uniform(domainMax)],
        ["uEncodeSrgbInput", new Uniform(encodeSrgb ? 1 : 0)],
        ["uDecodeSrgbOutput", new Uniform(decodeSrgb ? 1 : 0)],
      ]),
    });
    this.explicitEncodeSrgb = opts.encodeSrgbInput !== undefined;
    this.explicitDecodeSrgb = opts.decodeSrgbOutput !== undefined;
  }

  get intensity(): number {
    return this.uniforms.get("uLutIntensity")!.value as number;
  }

  set intensity(v: number) {
    if (!Number.isFinite(v)) return;
    this.uniforms.get("uLutIntensity")!.value = Math.min(1, Math.max(0, v));
  }

  get shaper(): LutShaperMode {
    return (this.uniforms.get("uUseLog2Shaper")!.value as number) >= 0.5 ? "log2" : "none";
  }

  set shaper(mode: LutShaperMode) {
    const useLog2 = mode === "log2";
    this.uniforms.get("uUseLog2Shaper")!.value = useLog2 ? 1 : 0;
    if (!this.explicitEncodeSrgb) {
      this.uniforms.get("uEncodeSrgbInput")!.value = useLog2 ? 0 : 1;
    }
    if (!this.explicitDecodeSrgb) {
      this.uniforms.get("uDecodeSrgbOutput")!.value = useLog2 ? 0 : 1;
    }
  }

  setShaperRange(minEv: number, maxEv: number): void {
    const [lo, hi] = clampEvRange(minEv, maxEv);
    this.uniforms.get("uMinEv")!.value = lo;
    this.uniforms.get("uMaxEv")!.value = hi;
  }

  setLut(lut: LookupTexture | Data3DTexture): void {
    this.uniforms.get("uLut3d")!.value = lut;
    const size = (lut.image as { width?: number })?.width ?? 17;
    this.uniforms.get("uLutSize")!.value = size;
    const minTarget = this.uniforms.get("uDomainMin")!.value as Vector3;
    const maxTarget = this.uniforms.get("uDomainMax")!.value as Vector3;
    if ((lut as LookupTexture).domainMin instanceof Vector3) {
      minTarget.copy((lut as LookupTexture).domainMin);
    } else {
      minTarget.set(0, 0, 0);
    }
    if ((lut as LookupTexture).domainMax instanceof Vector3) {
      maxTarget.copy((lut as LookupTexture).domainMax);
    } else {
      maxTarget.set(1, 1, 1);
    }
    const meta = (lut.userData ?? {}) as { shaper?: LutShaperMode; minEv?: number; maxEv?: number };
    if (meta.shaper === "log2" || meta.shaper === "none") {
      this.shaper = meta.shaper;
    }
    if (meta.minEv !== undefined || meta.maxEv !== undefined) {
      const [lo, hi] = clampEvRange(
        meta.minEv ?? (this.uniforms.get("uMinEv")!.value as number),
        meta.maxEv ?? (this.uniforms.get("uMaxEv")!.value as number),
      );
      this.uniforms.get("uMinEv")!.value = lo;
      this.uniforms.get("uMaxEv")!.value = hi;
    }
  }
}
