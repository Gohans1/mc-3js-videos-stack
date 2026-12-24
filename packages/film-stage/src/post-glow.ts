import { uniform } from "three/tsl";
import * as THREE from "three/webgpu";

import {
  type AnamorphicStreakConfig,
  type BloomConfig,
  DEFAULT_ANAMORPHIC_STREAK,
  DEFAULT_LENS_FLARE,
  DEFAULT_PHYSICAL_HALATION,
  type LensFlareConfig,
  type PhysicalHalationConfig,
} from "./post-meta";
import {
  clampNumber,
  type Color,
  emptyTexture,
  type Inputs,
  screen,
  ScreenEffect,
  type ScreenFrame,
  ScreenPass,
  type ScreenPixel,
  type ScreenShader,
  screenShader,
  type ScreenView,
  textureSlot,
} from "./screen-effect";
import { wgslLibrary } from "./wgsl-library";

type Buffer = THREE.TextureNode;
const buffer = (from?: THREE.Texture | null) => textureSlot(from ?? undefined) as Buffer;

const binomial = (n: number): number[] => {
  let row = [1];
  for (let i = 0; i < n; i++) row = [...row, 0].map((v, j) => v + (row[j - 1] ?? 0));
  return row;
};

function gaussianTaps(kernelSize: number): [offset: number, weight: number][] {
  const row = binomial(kernelSize + 3).slice(2, -2);
  const middle = Math.floor((row.length - 1) / 2);
  const half = row.slice(middle);
  const taps: [number, number][] = [[0, half[0]!]];
  for (let i = 1; i < middle; i += 2) {
    const weight = half[i]! + half[i + 1]!;
    taps.push([(i * half[i]! + (i + 1) * half[i + 1]!) / weight, weight]);
  }
  const sum = taps.reduce((all, [, w], i) => all + w * (i ? 2 : 1), 0);
  return taps.map(([offset, weight]) => [offset, weight / sum]);
}

const blurs = new Map<number, ScreenShader>();
const blurShader = (kernelSize: number): ScreenShader => {
  let made = blurs.get(kernelSize);
  if (!made) {
    const [middle, ...taps] = gaussianTaps(kernelSize);
    made = screenShader(
      `gaussianBlur${kernelSize}`,
      `
  let along = uStep;
  var sum = tap(source, sourceSampler, uv) * ${middle![1]};
${taps
  .map(
    ([offset, weight]) =>
      `  sum += (tap(source, sourceSampler, uv + along * ${offset}) + tap(source, sourceSampler, uv - along * ${offset})) * ${weight};`,
  )
  .join("\n")}
  return sum;
`,
    );
    blurs.set(kernelSize, made);
  }
  return made;
};

export interface GaussianBlurOptions {
  type?: THREE.TextureDataType;
  reach?: { width: number; height: number };
}

export class GaussianBlur {
  readonly #step = uniform(new THREE.Vector2());
  readonly #pass: ScreenPass;

  constructor(kernelSize: number, view: ScreenView) {
    this.#pass = new ScreenPass(`gaussian blur ${kernelSize}`, view, (pixel) =>
      blurShader(kernelSize)(pixel, { uStep: this.#step }),
    );
  }

  draw(
    frame: ScreenFrame,
    source: THREE.Texture,
    target: THREE.RenderTarget,
    { type, reach }: GaussianBlurOptions = {},
  ): void {
    const scratch = frame.take(target.width, target.height, { type });
    const { width } = source.image as { width: number };
    this.#step.value.set(1 / (reach?.width ?? width), 0);
    this.#pass.draw(frame.renderer, source, scratch);
    this.#step.value.set(0, 1 / (reach?.height ?? scratch.height));
    this.#pass.draw(frame.renderer, scratch.texture, target);
    frame.give(scratch);
  }

  dispose(): void {
    this.#pass.dispose();
  }
}

export abstract class LitEffect extends ScreenEffect {
  readonly #owned: { dispose(): void }[] = [];
  protected view: ScreenView | null = null;

  protected own<T extends { dispose(): void }>(made: T): T {
    this.#owned.push(made);
    return made;
  }

  protected pass(name: string, shader: ScreenShader, inputs: Inputs = {}): ScreenPass {
    return this.own(
      new ScreenPass(`${this.name}: ${name}`, this.view!, (pixel) => shader(pixel, inputs)),
    );
  }

  protected abstract build(): void;
  protected abstract light(frame: ScreenFrame, source: THREE.Texture): void;

  override prepare(frame: ScreenFrame, source: THREE.Texture): void {
    if (!this.view) {
      this.view = frame.view;
      this.build();
    }
    this.light(frame, source);
  }

  override dispose(): void {
    for (const made of this.#owned.splice(0)) made.dispose();
    this.view = null;
  }
}

const bright = screenShader(
  "bloomBright",
  `
  let mask = smoothstep(uThreshold, uThreshold + uSmoothing, dot(color.rgb, vec3f(0.2126729, 0.7151522, 0.0721750)));
  return color * mask;
`,
);

const bloomFunctions = wgslLibrary(
  `
fn tapInside(t: texture_2d<f32>, s: sampler, at: vec2f) -> vec4f {
  let inside = all(at >= vec2f(0.0)) && all(at <= vec2f(1.0));
  return select(vec4f(0.0), tap(t, s, at), inside);
}
`,
  screen,
);

const narrow = screenShader(
  "bloomDown",
  `
  let px = 1.0 / vec2f(textureDimensions(source));
  var inner = vec4f(0.0);
  var outer = tap(source, sourceSampler, uv);
  for (var y = -1; y <= 1; y += 2) {
    for (var x = -1; x <= 1; x += 2) {
      inner += tapInside(source, sourceSampler, uv + px * vec2f(f32(x), f32(y)));
      outer += tapInside(source, sourceSampler, uv + px * vec2f(f32(x), f32(y)) * 2.0);
    }
    outer += tapInside(source, sourceSampler, uv + px * vec2f(f32(y) * 2.0, 0.0));
    outer += tapInside(source, sourceSampler, uv + px * vec2f(0.0, f32(y) * 2.0));
  }
  return inner * 0.125 + outer * 0.05556;
`,
  bloomFunctions,
);

const widen = screenShader(
  "bloomUp",
  `
  let px = 1.0 / vec2f(textureDimensions(source));
  var tent = vec4f(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      tent += tap(source, sourceSampler, uv + px * vec2f(f32(x), f32(y))) * 0.25 / f32((1 + abs(x)) * (1 + abs(y)));
    }
  }
  return mix(tap(uSupport, uSupportSampler, uv), tent, uRadius);
`,
);

const addBloom = screenShader(
  "bloom",
  `
  return color + tap(uBloom, uBloomSampler, uv) * uIntensity;
`,
);

const BLOOM_LEVELS = 8;

export class BloomEffect extends LitEffect {
  declare intensity: number;
  declare threshold: number;
  declare smoothing: number;
  declare radius: number;
  readonly #result = buffer();
  readonly #support = buffer();
  #bright!: ScreenPass;
  #down!: ScreenPass;
  #up!: ScreenPass;

  constructor(options: Partial<BloomConfig> = {}) {
    super("bloom");
    this.knobs({
      intensity: [options.intensity, 1, 0, 100],
      threshold: [options.luminanceThreshold, 1, 0, 1e6],
      smoothing: [options.luminanceSmoothing, 0.03, 0, 1e6],
      radius: [options.radius, 0.85, 0, 1],
    });
  }

  override get active(): boolean {
    return super.active && this.intensity > 0;
  }

  protected build(): void {
    const { uThreshold, uSmoothing, uRadius } = this.inputs as Inputs;
    this.#bright = this.pass("bright", bright, {
      uThreshold: uThreshold!,
      uSmoothing: uSmoothing!,
    });
    this.#down = this.pass("down", narrow);
    this.#up = this.pass("up", widen, { uSupport: this.#support, uRadius: uRadius! });
  }

  protected light(frame: ScreenFrame, source: THREE.Texture): void {
    const { renderer, width, height } = frame;
    const first = frame.take(width, height);
    this.#bright.draw(renderer, source, first);
    const levels: THREE.RenderTarget[] = [];
    let last = first;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const next = frame.take(Math.round(last.width * 0.5), Math.round(last.height * 0.5));
      this.#down.draw(renderer, last.texture, next);
      levels.push(next);
      last = next;
    }
    frame.give(first);
    for (const level of levels.slice(0, -1).reverse()) {
      const next = frame.take(level.width, level.height);
      this.#support.value = level.texture;
      this.#up.draw(renderer, last.texture, next);
      frame.give(level);
      frame.give(last);
      last = next;
    }
    this.#result.value = last.texture;
  }

  color(pixel: ScreenPixel): Color {
    return addBloom(pixel, { uBloom: this.#result, uIntensity: this.inputs.uIntensity! });
  }
}

const halationExtract = screenShader(
  "halationExtract",
  `
  let c = max(color.rgb, vec3f(0.0));
  let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let redWarm = max(c.r, lum);
  let smoothEdge = max(uSmoothing, 0.001);
  let mask = smoothstep(uThreshold, uThreshold + smoothEdge, redWarm);
  let excess = max(redWarm - uThreshold, 0.0);
  let energy = min(excess * mask, 16.0);
  let extracted = vec3f(
    energy,
    energy * saturate(c.g / max(c.r, 0.001)) * 0.55,
    energy * saturate(c.b / max(c.r, 0.001)) * 0.2
  );
  return vec4f(extracted, 1.0);
`,
);

const halation = screenShader(
  "halation",
  `
  let tight = max(tap(uTight, uTightSampler, uv).rgb, vec3f(0.0));
  let wide = max(tap(uWide, uWideSampler, uv).rgb, vec3f(0.0));
  return vec4f(max(color.rgb, vec3f(0.0)) + (tight * 0.45 + wide * 0.55) * uTint * uIntensity, color.a);
`,
);

export class PhysicalHalationEffect extends LitEffect {
  declare intensity: number;
  declare threshold: number;
  declare smoothing: number;
  readonly tint: THREE.Vector3;
  readonly #spread: number;
  readonly #near = buffer();
  readonly #far = buffer();
  #extract!: ScreenPass;
  #tight!: GaussianBlur;
  #wide!: GaussianBlur;

  constructor(options: Partial<PhysicalHalationConfig> = {}) {
    super("halation");
    const base = DEFAULT_PHYSICAL_HALATION;
    this.knobs({
      intensity: [options.intensity, base.intensity, 0, 4],
      threshold: [options.threshold, base.threshold, 0, 1e6],
      smoothing: [options.smoothing, base.smoothing, 0.001, 4],
    });
    this.tint = new THREE.Vector3(...(options.tint ?? base.tint));
    this.#spread = clampNumber(options.spread, 0.25, 2, base.spread);
  }

  override get active(): boolean {
    return super.active && this.intensity > 0;
  }

  setTint(r: number, g: number, b: number): void {
    this.tint.set(clampNumber(r, 0, 4, 1), clampNumber(g, 0, 4, 0.18), clampNumber(b, 0, 4, 0.04));
  }

  protected build(): void {
    const { uThreshold, uSmoothing } = this.inputs as Inputs;
    this.#extract = this.pass("extract", halationExtract, {
      uThreshold: uThreshold!,
      uSmoothing: uSmoothing!,
    });
    this.#tight = this.own(new GaussianBlur(this.#spread < 0.75 ? 11 : 15, this.view!));
    this.#wide = this.own(new GaussianBlur(this.#spread > 1.25 ? 43 : 35, this.view!));
  }

  protected light(frame: ScreenFrame, source: THREE.Texture): void {
    const { width, height } = frame;
    const tight = frame.take(width * 0.5, height * 0.5);
    const wide = frame.take(width * 0.25, height * 0.25);
    this.#extract.draw(frame.renderer, source, tight);
    this.#tight.draw(frame, tight.texture, tight);
    this.#wide.draw(frame, tight.texture, wide);
    this.#near.value = tight.texture;
    this.#far.value = wide.texture;
  }

  color(pixel: ScreenPixel): Color {
    return halation(pixel, {
      uTight: this.#near,
      uWide: this.#far,
      uTint: uniform(this.tint),
      uIntensity: this.inputs.uIntensity!,
    });
  }
}

const flareExtract = screenShader(
  "flareExtract",
  `
  let c = max(color.rgb, vec3f(0.0));
  let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  return vec4f(min(c * (max(lum - uThreshold, 0.0) / max(lum, 1e-4)), vec3f(24.0)), 1.0);
`,
);

const flareFunctions = wgslLibrary(
  `
fn flareSplit(flare: texture_2d<f32>, flareSampler: sampler, uv: vec2f, dir: vec2f) -> vec3f {
  let r = tap(flare, flareSampler, clamp(uv + dir, vec2f(0.0), vec2f(1.0))).r;
  let g = tap(flare, flareSampler, clamp(uv, vec2f(0.0), vec2f(1.0))).g;
  let b = tap(flare, flareSampler, clamp(uv - dir, vec2f(0.0), vec2f(1.0))).b;
  return max(vec3f(r, g, b), vec3f(0.0));
}
`,
  screen,
);

const flare = screenShader(
  "lensFlare",
  `

  let flipped = vec2f(1.0) - uv;
  let ghostVec = (vec2f(0.5) - flipped) * 0.36;
  let chromaDir = normalize(ghostVec + vec2f(1e-5)) * uDispersion;
  var accum = vec3f(0.0);

  let count = i32(clamp(uGhostCount, 1.0, 8.0));
  for (var i: i32 = 0; i < 8; i++) {
    if (i >= count) { break; }
    let offset = fract(flipped + ghostVec * f32(i + 1));
    let d = length(offset - vec2f(0.5)) / 0.70710678;
    let weight = pow(max(1.0 - d, 0.0), 4.0);
    accum += flareSplit(uFlare, uFlareSampler, offset, chromaDir) * weight;
  }

  let haloVec = normalize(vec2f(0.5) - flipped + vec2f(1e-5)) * uHaloRadius;
  let haloUv = flipped + haloVec;
  let haloDist = length(vec2f(0.5) - fract(haloUv)) / 0.70710678;
  let haloWeight = pow(max(1.0 - haloDist, 0.0), 5.0);
  accum += flareSplit(uFlare, uFlareSampler, fract(haloUv), chromaDir) * haloWeight * 0.65;

  if (uStarburstIntensity > 0.0) {
    let centered = (uv - 0.5) * vec2f(aspect, 1.0);
    let angle = select(0.0, atan2(centered.y, centered.x), length(centered) > 1e-5);
    let blades = max(uBlades, 3.0);
    let rays = pow(max(abs(cos(angle * blades * 0.5)), 0.0), 14.0);
    let falloff = exp(-length(centered) * 2.8);
    let centerPeak = max(tap(uFlare, uFlareSampler, clamp(flipped, vec2f(0.0), vec2f(1.0))).rgb, vec3f(0.0));
    accum += centerPeak * rays * falloff * uStarburstIntensity * 1.6;
  }

  if (uHasDirt > 0.5) {
    let dirt = max(tap(uDirt, uDirtSampler, uv).rgb, vec3f(0.0));
    accum *= mix(vec3f(1.0), dirt * 2.2, 0.65);
  }

  return vec4f(max(color.rgb, vec3f(0.0)) + accum * uIntensity, color.a);
`,
  flareFunctions,
);

export interface LensFlareOptions extends Partial<LensFlareConfig> {
  lensDirtTexture?: THREE.Texture | null;
}

export class LensFlareEffect extends LitEffect {
  declare intensity: number;
  declare threshold: number;
  declare ghostCount: number;
  declare haloRadius: number;
  declare starburstIntensity: number;
  declare blades: number;
  declare dispersion: number;
  readonly #light = buffer();
  readonly #dirt = buffer();
  readonly #hasDirt = uniform(0);
  #extract!: ScreenPass;
  #blur!: GaussianBlur;

  constructor(options: LensFlareOptions = {}) {
    super("lens flare");
    const base = DEFAULT_LENS_FLARE;
    this.knobs({
      intensity: [options.intensity, base.intensity, 0, 4],
      threshold: [options.threshold, base.threshold, 0, 1e6],
      ghostCount: [options.ghostCount, base.ghostCount, 1, 8, "whole"],
      haloRadius: [options.haloRadius, base.haloRadius, 0.05, 1.2],
      starburstIntensity: [options.starburstIntensity, base.starburstIntensity, 0, 4],
      blades: [options.blades, base.blades, 3, 12, "whole"],
      dispersion: [options.dispersion, base.dispersion, 0, 0.08],
    });
    this.setLensDirt(options.lensDirtTexture ?? null);
  }

  override get active(): boolean {
    return super.active && this.intensity > 0;
  }

  setLensDirt(dirt: THREE.Texture | null): void {
    this.#dirt.value = dirt ?? emptyTexture();
    this.#hasDirt.value = dirt ? 1 : 0;
  }

  protected build(): void {
    this.#extract = this.pass("extract", flareExtract, { uThreshold: this.inputs.uThreshold! });
    this.#blur = this.own(new GaussianBlur(15, this.view!));
  }

  protected light(frame: ScreenFrame, source: THREE.Texture): void {
    const lit = frame.take(frame.width * 0.25, frame.height * 0.25);
    this.#extract.draw(frame.renderer, source, lit);
    this.#blur.draw(frame, lit.texture, lit);
    this.#light.value = lit.texture;
  }

  color(pixel: ScreenPixel): Color {
    const { uThreshold: _, ...knobs } = this.inputs;
    return flare(pixel, {
      ...knobs,
      uFlare: this.#light,
      uDirt: this.#dirt,
      uHasDirt: this.#hasDirt,
    });
  }
}

const streakExtract = screenShader(
  "streakExtract",
  `
  let c = max(color.rgb, vec3f(0.0));
  let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let mask = smoothstep(uThreshold, uThreshold + uSmoothing, lum);
  return vec4f(min(c * (max(lum - uThreshold, 0.0) / max(lum, 1e-4)) * mask, vec3f(24.0)), 1.0);
`,
);

const streakBlur = screenShader(
  "streakBlur",
  `
  var sum = vec3f(0.0);
  var weights = 0.0;
  for (var i = -6; i <= 6; i++) {
    let x = f32(i);
    let weight = exp(-(x * x) / 14.0);
    sum += max(tap(source, sourceSampler, vec2f(saturate(uv.x + x * uStep), uv.y)).rgb, vec3f(0.0)) * weight;
    weights += weight;
  }
  return vec4f(sum / weights, 1.0);
`,
);

const streak = screenShader(
  "anamorphicStreak",
  `
  let light = max(tap(uStreak, uStreakSampler, uv).rgb, vec3f(0.0));
  return vec4f(max(color.rgb, vec3f(0.0)) + light * uTint * uIntensity, color.a);
`,
);

export class AnamorphicStreakEffect extends LitEffect {
  declare intensity: number;
  declare threshold: number;
  declare smoothing: number;
  declare stretch: number;
  readonly tint: THREE.Vector3;
  readonly #step = uniform(0);
  readonly #light = buffer();
  #extract!: ScreenPass;
  #blur!: ScreenPass;

  constructor(options: Partial<AnamorphicStreakConfig> = {}) {
    super("anamorphic streak");
    const base = DEFAULT_ANAMORPHIC_STREAK;
    this.knobs({
      intensity: [options.intensity, base.intensity, 0, 4],
      threshold: [options.threshold, base.threshold, 0, 1e6],
      smoothing: [options.smoothing, base.smoothing, 0.001, 4],
      stretch: [options.stretch, base.stretch, 0.1, 4],
    });
    this.tint = new THREE.Vector3(...(options.tint ?? base.tint));
  }

  override get active(): boolean {
    return super.active && this.intensity > 0;
  }

  protected build(): void {
    const { uThreshold, uSmoothing } = this.inputs as Inputs;
    this.#extract = this.pass("extract", streakExtract, {
      uThreshold: uThreshold!,
      uSmoothing: uSmoothing!,
    });
    this.#blur = this.pass("blur", streakBlur, { uStep: this.#step });
  }

  protected light(frame: ScreenFrame, source: THREE.Texture): void {
    const lit = frame.take(frame.width * 0.25, frame.height * 0.5);
    const scratch = frame.take(lit.width, lit.height);
    this.#extract.draw(frame.renderer, source, lit);
    this.#step.value = (1.8 * this.stretch) / lit.width;
    this.#blur.draw(frame.renderer, lit.texture, scratch);
    this.#step.value = (5.2 * this.stretch) / lit.width;
    this.#blur.draw(frame.renderer, scratch.texture, lit);
    frame.give(scratch);
    this.#light.value = lit.texture;
  }

  color(pixel: ScreenPixel): Color {
    return streak(pixel, {
      uStreak: this.#light,
      uTint: uniform(this.tint),
      uIntensity: this.inputs.uIntensity!,
    });
  }
}

export const BLOOM_PREFILTER_DEFAULT_CAP = 0.55;

export const bloomPrefilter = wgslLibrary(`
fn bloomPrefilterCap(c: vec3f, threshold: f32, knee: f32, cap: f32) -> vec3f {
  let brightest = max(c.r, max(c.g, c.b));
  let raised = clamp(brightest - threshold + knee, 0.0, 2.0 * knee);
  let soft = raised * raised / (4.0 * knee + 1e-4);
  return c * min(max(soft, brightest - threshold), cap) / max(brightest, 1e-4);
}
`);

export function bloomPrefilterCap(
  [r, g, b]: readonly [number, number, number] | THREE.Vector3 | THREE.Color,
  threshold = 1.3,
  knee = 0.6,
  cap = BLOOM_PREFILTER_DEFAULT_CAP,
): [number, number, number] {
  const brightest = Math.max(r, g, b);
  const k = Math.max(0, knee);
  const raised = Math.min(2 * k, Math.max(0, brightest - threshold + k));
  const soft = (raised * raised) / (4 * k + 1e-4);
  const weight =
    Math.min(Math.max(soft, brightest - threshold), Math.max(0, cap)) / Math.max(brightest, 1e-4);
  return [r * weight, g * weight, b * weight];
}
