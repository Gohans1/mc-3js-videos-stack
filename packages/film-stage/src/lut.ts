import { LUT3dlLoader } from "three/addons/loaders/LUT3dlLoader.js";
import { LUTCubeLoader } from "three/addons/loaders/LUTCubeLoader.js";
import { texture3D, uniform } from "three/tsl";
import * as THREE from "three/webgpu";

import { type Color, ScreenEffect, type ScreenPixel, screenShader } from "./screen-effect";
import { wgslLibrary } from "./wgsl-library";

export type LutShaperMode = "none" | "log2";

export interface LutShaperConfig {
  shaper?: LutShaperMode;
  minEv?: number;
  maxEv?: number;
}

export interface LutFacts {
  shaper: LutShaperMode;
  minEv: number;
  maxEv: number;
  domainMin: THREE.Vector3;
  domainMax: THREE.Vector3;
}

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
  opts: LutShaperConfig = {},
): THREE.Data3DTexture {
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
  const cube = format === "cube" ? new LUTCubeLoader().setType(THREE.FloatType).parse(input) : null;
  const parsed = cube ?? new LUT3dlLoader().setType(THREE.FloatType).parse(input);
  if (
    cube?.domainMin
      .toArray()
      .some((v, i) => !Number.isFinite(v) || v >= cube.domainMax.toArray()[i]!)
  )
    throw new Error("The LUT input domain must increase on every channel");
  const lut = lutTexture(parsed.texture3D.image.data as Float32Array<ArrayBuffer>, size);
  lut.name = cube?.title ?? "";
  const [minEv, maxEv] = clampEvRange(opts.minEv, opts.maxEv);
  lut.userData = {
    shaper: opts.shaper === "log2" ? "log2" : "none",
    minEv,
    maxEv,
    ...(cube ? { domainMin: cube.domainMin.clone(), domainMax: cube.domainMax.clone() } : {}),
  } satisfies Partial<LutFacts>;
  return lut;
}

export function lutTexture(data: Float32Array<ArrayBuffer>, size: number): THREE.Data3DTexture {
  const lut = new THREE.Data3DTexture(data, size, size, size);
  lut.type = THREE.FloatType;
  lut.format = THREE.RGBAFormat;
  lut.needsUpdate = true;
  return lut;
}

export function neutralLut(size: number): THREE.Data3DTexture {
  const data = new Float32Array(size ** 3 * 4);
  for (let i = 0; i < size ** 3; i++) {
    const cell = [i % size, Math.floor(i / size) % size, Math.floor(i / size ** 2)];
    data.set([...cell.map((v) => v / (size - 1)), 1], i * 4);
  }
  return lutTexture(data, size);
}

const factsOf = (lut: THREE.Data3DTexture): LutFacts => {
  const facts = lut.userData as Partial<LutFacts>;
  const [minEv, maxEv] = clampEvRange(facts.minEv, facts.maxEv);
  return {
    shaper: facts.shaper ?? "none",
    minEv,
    maxEv,
    domainMin: facts.domainMin ?? new THREE.Vector3(0, 0, 0),
    domainMax: facts.domainMax ?? new THREE.Vector3(1, 1, 1),
  };
};

const lookup = wgslLibrary(`
fn lutColor(t: texture_3d<f32>, c: vec3f) -> vec3f {
  let last = f32(textureDimensions(t).x) - 1.0;
  let at = c * last;
  let low = min(floor(at), vec3f(last - 1.0));
  let f = at - low;
  let cell = vec3i(low);
  var second: vec3i;
  var third: vec3i;
  var w: vec3f;
  if (f.r >= f.g) {
    if (f.g > f.b) { second = vec3i(1, 0, 0); third = vec3i(1, 1, 0); w = f.rgb; }
    else if (f.r >= f.b) { second = vec3i(1, 0, 0); third = vec3i(1, 0, 1); w = f.rbg; }
    else { second = vec3i(0, 0, 1); third = vec3i(1, 0, 1); w = f.brg; }
  } else {
    if (f.b > f.g) { second = vec3i(0, 0, 1); third = vec3i(0, 1, 1); w = f.bgr; }
    else if (f.r >= f.b) { second = vec3i(0, 1, 0); third = vec3i(1, 1, 0); w = f.grb; }
    else { second = vec3i(0, 1, 0); third = vec3i(0, 1, 1); w = f.gbr; }
  }
  return textureLoad(t, cell, 0).rgb * (1.0 - w.x)
    + textureLoad(t, cell + second, 0).rgb * (w.x - w.y)
    + textureLoad(t, cell + third, 0).rgb * (w.y - w.z)
    + textureLoad(t, cell + 1, 0).rgb * w.z;
}
`);

const applyLut = screenShader(
  "applyLut",
  `
  let c = max(color.rgb, vec3f(0.0));
  let wide = uDomainMax - uDomainMin;
  let shown = select(c, encodeSrgb(saturate(c)), uEncodeInput > 0.5);
  let shaped = (log2(max(c, vec3f(1e-6))) - uMinEv) / (uMaxEv - uMinEv);
  let at = select((shown - uDomainMin) / max(wide, vec3f(1e-5)), shaped, uLog2 > 0.5);
  if (uKeepOutside > 0.5 && uLog2 < 0.5 && any(at != saturate(at))) { return color; }
  let found = lutColor(uLut, saturate(at));
  let light = select(max(found, vec3f(0.0)), decodeSrgb(saturate(found)), uDecodeOutput > 0.5);
  return vec4f(light, color.a);
`,
  lookup,
);

export interface LutEffectOptions extends LutShaperConfig {
  opacity?: number;
  encodeSrgbInput?: boolean;
  decodeSrgbOutput?: boolean;
  keepOutside?: boolean;
}

export class LutEffect extends ScreenEffect {
  readonly #lut: THREE.TextureNode;
  readonly #options: LutEffectOptions;
  readonly #log2 = uniform(0);
  readonly #encode = uniform(1);
  readonly #decode = uniform(1);
  readonly #minEv = uniform(DEFAULT_LOG2_MIN_EV);
  readonly #maxEv = uniform(DEFAULT_LOG2_MAX_EV);
  readonly #domainMin = uniform(new THREE.Vector3());
  readonly #domainMax = uniform(new THREE.Vector3(1, 1, 1));

  constructor(lut: THREE.Data3DTexture, options: LutEffectOptions = {}) {
    super("lookup table");
    this.#options = options;
    this.opacity = Math.min(1, Math.max(0, options.opacity ?? 1));
    this.#lut = texture3D(lut) as unknown as THREE.TextureNode;
    Object.assign(this.inputs, {
      uLut: this.#lut,
      uLog2: this.#log2,
      uEncodeInput: this.#encode,
      uDecodeOutput: this.#decode,
      uMinEv: this.#minEv,
      uMaxEv: this.#maxEv,
      uDomainMin: this.#domainMin,
      uDomainMax: this.#domainMax,
      uKeepOutside: uniform(options.keepOutside ? 1 : 0),
    });
    this.#lut.mergeable = false;
    this.lut = lut;
    if (options.shaper) this.shaper = options.shaper;
    if (options.minEv !== undefined || options.maxEv !== undefined)
      this.setShaperRange(options.minEv ?? this.#minEv.value, options.maxEv ?? this.#maxEv.value);
  }

  get lut(): THREE.Data3DTexture {
    return this.#lut.value as THREE.Data3DTexture;
  }

  set lut(lut: THREE.Data3DTexture) {
    const facts = factsOf(lut);
    this.#lut.value = lut;
    this.#domainMin.value.copy(facts.domainMin);
    this.#domainMax.value.copy(facts.domainMax);
    this.shaper = facts.shaper;
    this.setShaperRange(facts.minEv, facts.maxEv);
  }

  get shaper(): LutShaperMode {
    return this.#log2.value > 0.5 ? "log2" : "none";
  }

  set shaper(mode: LutShaperMode) {
    const shown = mode !== "log2";
    this.#log2.value = shown ? 0 : 1;
    this.#encode.value = (this.#options.encodeSrgbInput ?? shown) ? 1 : 0;
    this.#decode.value = (this.#options.decodeSrgbOutput ?? shown) ? 1 : 0;
  }

  get encodesSrgbInput(): boolean {
    return this.#encode.value > 0.5;
  }

  get decodesSrgbOutput(): boolean {
    return this.#decode.value > 0.5;
  }

  setShaperRange(minEv: number, maxEv: number): void {
    [this.#minEv.value, this.#maxEv.value] = clampEvRange(minEv, maxEv);
  }

  color(pixel: ScreenPixel): Color {
    return applyLut(pixel, this.inputs);
  }
}
