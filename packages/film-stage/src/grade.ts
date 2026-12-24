import { texture, uniform } from "three/tsl";
import * as THREE from "three/webgpu";

import { ADJUSTMENTS, type BasicGrade, colorGrade } from "./grade-color";
import { hasSecondary, type SecondaryGrade } from "./grade-secondary";
import { resolveGrade } from "./looks";
import { LutEffect, neutralLut, readLUT } from "./lut";
import { GaussianBlur } from "./post-glow";
import { VignetteEffect } from "./post-lens";
import type { FilmRenderer } from "./renderer";
import {
  type Color,
  emptyTexture,
  fuse,
  OutputPass,
  runSteps,
  screen,
  ScreenEffect,
  ScreenFrame,
  ScreenPass,
  type ScreenPixel,
  screenShader,
  type ScreenStep,
  ScreenView,
  TargetPool,
} from "./screen-effect";
import { wgslLibrary } from "./wgsl-library";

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

const lensFunctions = wgslLibrary(
  `
struct ShotLens {
  center: vec2f,
  aspect: f32,
  fisheye: f32,
  k1: f32,
  k2: f32,
  p1: f32,
  p2: f32,
}

fn lensCorner(lens: ShotLens) -> vec2f {
  return max(lens.center, 1.0 - lens.center) * vec2f(lens.aspect, 1.0);
}

fn lensUv(uv: vec2f, scale: f32, lens: ShotLens) -> vec2f {
  let wide = vec2f(lens.aspect, 1.0);
  let d = (uv - lens.center) * wide;
  let corner = lensCorner(lens);
  let whole = max(dot(corner, corner), 1e-5);
  let r2 = dot(d, d) / whole;
  let n = d / sqrt(whole);
  let nr2 = dot(n, n);
  let sideways = vec2f(
    2.0 * lens.p1 * n.x * n.y + lens.p2 * (nr2 + 2.0 * n.x * n.x),
    lens.p1 * (nr2 + 2.0 * n.y * n.y) + 2.0 * lens.p2 * n.x * n.y
  );
  let radial = (1.0 + (lens.fisheye + lens.k1) * r2 + lens.k2 * r2 * r2) / max(1.0 + lens.fisheye, 0.001);
  return (d * radial + sideways * sqrt(whole)) * scale / wide + lens.center;
}

fn lensTap(t: texture_2d<f32>, s: sampler, uv: vec2f, scale: f32, lens: ShotLens) -> vec4f {
  return tap(t, s, clamp(lensUv(uv, scale, lens), vec2f(0.0005), vec2f(0.9995)));
}
`,
  screen,
);

const shotLens = screenShader(
  "shotLens",
  `
  let lens = ShotLens(uCenter, aspect, uFisheye, uK1, uK2, uP1, uP2);
  let center = lensTap(source, sourceSampler, uv, 1.0, lens);
  var col: vec3f;
  if (uSpectralCa > 0.0) {
    let ca = uSpectralCa + uFringe;
    let t0 = lensTap(source, sourceSampler, uv, 1.0 / (1.0 + ca), lens);
    let t1 = lensTap(source, sourceSampler, uv, 1.0 / (1.0 + ca * 0.5), lens);
    let t3 = lensTap(source, sourceSampler, uv, 1.0 + ca * 0.5, lens);
    let t4 = lensTap(source, sourceSampler, uv, 1.0 + ca, lens);
    col = vec3f(
      t0.r * 0.55 + t1.r * 0.45,
      t1.g * 0.30 + center.g * 0.40 + t3.g * 0.30,
      t3.b * 0.45 + t4.b * 0.55
    );
  } else {
    col = vec3f(
      tap(source, sourceSampler, lensUv(uv, 1.0 / (1.0 + uFringe), lens)).r,
      center.g,
      tap(source, sourceSampler, lensUv(uv, 1.0 + uFringe, lens)).b
    );
  }
  if (uLongitudinalCa > 0.0) {
    let d = (uv - uCenter) * vec2f(aspect, 1.0);
    let far = saturate(length(d) / max(length(lensCorner(lens)), 0.001));
    let beside = lensTap(source, sourceSampler, uv + texel * 1.5, 1.0, lens).rgb;
    let edge = saturate(length(col - beside));
    let brighter = dot(col - beside, vec3f(0.2126, 0.7152, 0.0722)) >= 0.0;
    let tint = select(vec3f(-0.35, 0.45, -0.25), vec3f(0.45, -0.35, 0.55), brighter);
    col = max(col + tint * edge * far * uLongitudinalCa, vec3f(0.0));
  }
  return vec4f(col, center.a);
`,
  lensFunctions,
);

export class LensEffect extends ScreenEffect {
  declare fringe: number;
  declare fisheye: number;
  declare k1: number;
  declare k2: number;
  declare p1: number;
  declare p2: number;
  declare spectralCa: number;
  declare longitudinalCa: number;
  readonly center = new THREE.Vector2(0.5, 0.5);

  constructor(options: LensDistortionOptions = {}) {
    super("shot lens", true);
    this.knobs({
      fringe: [options.fringe, 0, -0.05, 0.05],
      fisheye: [options.fisheye, 0, -0.5, 0.8],
      k1: [options.k1, 0, -0.8, 0.8],
      k2: [options.k2, 0, -0.8, 0.8],
      p1: [options.p1, 0, -0.25, 0.25],
      p2: [options.p2, 0, -0.25, 0.25],
      spectralCa: [options.spectralCa, 0, 0, 0.04],
      longitudinalCa: [options.longitudinalCa, 0, 0, 1],
    });
    this.inputs.uCenter = uniform(this.center);
    if (options.center) this.#aim(options.center);
  }

  setDistortion({ center, ...options }: LensDistortionOptions): void {
    for (const [name, value] of Object.entries(options))
      if (value !== undefined) this[name as Exclude<keyof LensDistortionOptions, "center">] = value;
    if (center) this.#aim(center);
  }

  #aim(center: readonly [number, number]): void {
    this.center.set(center[0], center[1]).clampScalar(0, 1);
  }

  color(pixel: ScreenPixel): Color {
    return shotLens(pixel, this.inputs);
  }
}

const shotDetail = screenShader(
  "shotDetail",
  `
  var c = color.rgb;
  if (uSharpen != 0.0) { c += uSharpen * (color.rgb - tap(uFine, uFineSampler, uv).rgb); }
  if (uClarity != 0.0 || uHalation > 0.0) {
    let b = tap(uBroad, uBroadSampler, uv).rgb;
    c += uClarity * (color.rgb - b);
    if (uHalation > 0.0) {
      let light = dot(b, vec3f(0.2126, 0.7152, 0.0722));
      c += vec3f(1.0, 0.36, 0.10) * (smoothstep(0.48, 0.96, light) * uHalation * (1.0 - 0.35 * c.r));
    }
  }
  if (uSoften > 0.0) { c = mix(c, tap(uFine, uFineSampler, uv).rgb, uSoften); }
  return vec4f(max(c, vec3f(0.0)), color.a);
`,
);

const FINE_KERNEL = 7;
const BROAD_KERNEL = 35;

class DetailEffect extends ScreenEffect {
  declare sharpen: number;
  declare clarity: number;
  declare halation: number;
  declare soften: number;
  readonly #fine = texture(emptyTexture()) as THREE.TextureNode;
  readonly #broad = texture(emptyTexture()) as THREE.TextureNode;
  readonly #blurs: [GaussianBlur, GaussianBlur];

  constructor(view: ScreenView) {
    super("shot detail", true);
    this.knobs({
      sharpen: [0, 0, -16, 16],
      clarity: [0, 0, -16, 16],
      halation: [0, 0, 0, 16],
      soften: [0, 0, 0, 1],
    });
    this.inputs.uFine = this.#fine;
    this.inputs.uBroad = this.#broad;
    this.#blurs = [new GaussianBlur(FINE_KERNEL, view), new GaussianBlur(BROAD_KERNEL, view)];
  }

  override get active(): boolean {
    return super.active && [this.sharpen, this.clarity, this.halation, this.soften].some(Boolean);
  }

  override prepare(frame: ScreenFrame, source: THREE.Texture): void {
    const { width, height } = frame;
    const [fine, broad] = this.#blurs;
    if (this.sharpen || this.soften) {
      const target = frame.take(width, height);
      fine.draw(frame, source, target);
      this.#fine.value = target.texture;
    }
    if (this.clarity || this.halation) {
      const target = frame.take(width / 2, height / 2);
      broad.draw(frame, source, target, { reach: frame });
      this.#broad.value = target.texture;
    }
  }

  color(pixel: ScreenPixel): Color {
    return shotDetail(pixel, this.inputs);
  }

  override dispose(): void {
    for (const blur of this.#blurs) blur.dispose();
  }
}

const filmParticles = screenShader(
  "filmParticles",
  `
  let turns = dot(uv * (1.0 + uTime), vec2f(12.9898, 78.233));
  let grain = fract(sin(turns - 3.141592653589793 * floor(turns / 3.141592653589793)) * 43758.5453);
  let dst = color.rgb;
  let lift = 2.0 * grain - 1.0;
  let dark = dst + lift * dst * (1.0 - dst);
  let shadows = dst * ((16.0 * dst - 12.0) * dst + 3.0);
  let bright = (dst + lift) * select(sqrt(dst) - dst, shadows, dst < vec3f(0.25));
  return vec4f(select(dark, bright, grain >= 0.5), color.a);
`,
);

class ParticlesEffect extends ScreenEffect {
  readonly #time = uniform(0);

  constructor() {
    super("film particles");
    this.inputs.uTime = this.#time;
  }

  set time(t: number) {
    this.#time.value = Math.floor(t * 24) / 24;
  }

  color(pixel: ScreenPixel): Color {
    return filmParticles(pixel, this.inputs);
  }
}

export function gradeLUT(basic: BasicGrade, size = 32, secondary: SecondaryGrade = {}) {
  const lut = neutralLut(size);
  const pixels = lut.image.data as Float32Array;
  const c = new THREE.Color();
  const grade = colorGrade(basic, secondary);
  for (let i = 0; i < pixels.length; i += 4) {
    grade(c.setRGB(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!));
    pixels.set([c.r, c.g, c.b], i);
  }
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

export type LutShelf = Map<string, THREE.Data3DTexture>;

class GradeStage {
  readonly steps: readonly ScreenStep[];
  active = false;
  dither = 0;
  readonly #neutral = neutralLut(2);
  readonly #detail: DetailEffect;
  readonly #lut = new LutEffect(this.#neutral);
  readonly #custom = new LutEffect(this.#neutral, { keepOutside: true });
  readonly #lens = new LensEffect();
  readonly #vignette = new VignetteEffect({ eskil: true, offset: 1.2, darkness: 1 });
  readonly #particles = new ParticlesEffect();
  readonly #cache = new Map<number, { key: string; lut: THREE.Data3DTexture }>();

  constructor(
    view: ScreenView,
    readonly shelf: LutShelf,
  ) {
    this.#detail = new DetailEffect(view);
    this.steps = fuse(
      [this.#detail, this.#lut, this.#custom, this.#lens, this.#vignette, this.#particles],
      view,
    );
  }

  set(shot: number, settings: Grade | undefined, t: number, bypass: boolean): void {
    const resolved = resolveGrade(settings);
    const { basic = {}, lut: wanted } = resolved;
    const custom = wanted && this.shelf.get(wanted.url);
    const useCustom = !!custom && wanted.enabled !== false && (wanted.amount ?? 100) > 0;
    this.active = !bypass && hasActiveGrade(resolved, useCustom);
    this.dither = this.active ? (basic.dither ?? 0) : 0;
    const k = finishStrength(this.active ? basic : {});
    const { fringe, fisheye, ...detail } = k;
    Object.assign(this.#detail, detail);
    this.#lens.setDistortion({ fringe, fisheye });
    this.#lens.enabled = Boolean(fringe || fisheye);
    this.#lut.enabled = this.active;
    this.#custom.enabled = this.active && useCustom;
    const vignette = this.active ? (basic.vignette ?? 0) : 0;
    this.#vignette.darkness = vignette >= 0 ? 1 : 0;
    this.#vignette.opacity = Math.abs(vignette) / 100;
    this.#particles.opacity = this.active ? ((basic.particles ?? 0) / 100) * 0.35 : 0;
    this.#particles.time = t;
    if (!this.active) return;
    this.#lut.lut = this.#lutFor(shot, basic, resolved);
    if (custom) this.#custom.lut = custom;
    this.#custom.opacity = (wanted?.amount ?? 100) / 100;
  }

  #lutFor(shot: number, basic: BasicGrade, resolved: Grade): THREE.Data3DTexture {
    const colour = Object.entries(basic).filter(([id]) => !FINISH_KEYS.has(id));
    const key = JSON.stringify([colour, resolved.hsl, resolved.curves, resolved.wheels]);
    const kept = this.#cache.get(shot);
    if (kept?.key === key) return kept.lut;
    kept?.lut.dispose();
    const lut = gradeLUT(basic, 32, resolved);
    this.#cache.set(shot, { key, lut });
    return lut;
  }

  dispose(): void {
    for (const step of this.steps) step.dispose();
    for (const { lut } of this.#cache.values()) lut.dispose();
    this.#cache.clear();
    this.#neutral.dispose();
  }
}

export interface GradeLayer {
  grade: Grade;
}

export class GradeStack {
  readonly #stages: GradeStage[] = [];
  readonly #loading = new Map<string, Promise<void>>();
  readonly #ownShelf: boolean;
  readonly shelf: LutShelf;
  #disposed = false;

  constructor(
    readonly view: ScreenView,
    shelf?: LutShelf,
  ) {
    this.#ownShelf = !shelf;
    this.shelf = shelf ?? new Map();
  }

  get active(): boolean {
    return this.#stages.some((stage) => stage.active);
  }

  get steps(): ScreenStep[] {
    return this.#stages.filter((stage) => stage.active).flatMap((stage) => stage.steps);
  }

  dither(fallback: number): number {
    return this.#stages.findLast((stage) => stage.active)?.dither || fallback;
  }

  set(
    shot: number,
    settings: Grade | undefined,
    t: number,
    bypass = false,
    layers: readonly GradeLayer[] = [],
  ): void {
    if (this.#disposed) return;
    const grades = [settings, ...layers.map(({ grade }) => grade)];
    grades.forEach((grade, i) => {
      if (!this.#stages[i] && !bypass && hasGradeEffect(grade))
        for (let at = this.#stages.length; at <= i; at++)
          this.#stages[at] = new GradeStage(this.view, this.shelf);
      this.#stages[i]?.set(i === 0 ? shot : 0, grade, t, bypass);
    });
    for (const stage of this.#stages.slice(grades.length)) stage.set(0, undefined, t, true);
  }

  async prepare(settings: readonly (Grade | undefined)[]): Promise<void> {
    const urls = new Set(settings.flatMap((grade) => resolveGrade(grade).lut?.url ?? []));
    await Promise.all(
      [...urls].filter((url) => !this.shelf.has(url)).map((url) => this.#load(url)),
    );
  }

  #load(url: string): Promise<void> {
    const running = this.#loading.get(url);
    if (running) return running;
    const load = async () => {
      const response = await fetch(url);
      if (this.#disposed) return;
      if (!response.ok) throw new Error(`LUT could not load: ${url} (${response.status})`);
      const lut = readLUT(await response.text(), url.endsWith(".3dl") ? "3dl" : "cube");
      if (this.#disposed || this.shelf.has(url)) lut.dispose();
      else this.shelf.set(url, lut);
    };
    const loading = load().finally(() => this.#loading.delete(url));
    this.#loading.set(url, loading);
    return loading;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const stage of this.#stages) stage.dispose();
    this.#stages.length = 0;
    if (!this.#ownShelf) return;
    for (const lut of this.shelf.values()) lut.dispose();
    this.shelf.clear();
  }
}

export const hasGradeEffect = (g?: Grade | null) => !!g && hasActiveGrade(resolveGrade(g));

const decodePicture = screenShader(
  "decodePicture",
  `
  return vec4f(decodeSrgb(color.rgb), color.a);
`,
);

const LAYER_DITHER = 25;

export interface LayerAdjustments {
  (layers: readonly GradeLayer[], t: number, bypass?: boolean): void;
  prepare(settings: readonly (Grade | undefined)[]): Promise<void>;
  dispose(): void;
}

export function makeLayerAdjustments(renderer: FilmRenderer, shelf?: LutShelf): LayerAdjustments {
  const view = new ScreenView();
  const pool = new TargetPool();
  const stack = new GradeStack(view, shelf);
  const decode = new ScreenPass("decode picture", view, (pixel) => decodePicture(pixel));
  const output = new OutputPass(view);
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const draw = (layers: readonly GradeLayer[], t: number, bypass = false) => {
    if (bypass || !layers.some(({ grade }) => hasGradeEffect(grade))) return;
    const [first, ...rest] = layers;
    stack.set(-1, first!.grade, t, false, rest);
    const { picture } = renderer;
    const { width, height } = picture;
    const frame = new ScreenFrame(renderer, pool, view, scene, camera, width, height);
    const light = pool.take(width, height);
    const before = renderer.getRenderTarget();
    decode.draw(renderer, picture.texture, light);
    const graded = runSteps(frame, stack.steps, light);
    renderer.setRenderTarget(before);
    output.draw(picture, graded.texture, stack.dither(LAYER_DITHER));
    pool.give(light);
    if (graded !== light) pool.give(graded);
    pool.endFrame();
  };
  return Object.assign(draw, {
    prepare: (settings: readonly (Grade | undefined)[]) => stack.prepare(settings),
    dispose: () => {
      stack.dispose();
      decode.dispose();
      output.dispose();
      pool.dispose();
    },
  });
}
