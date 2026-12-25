import { screenCoordinate, texture, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

import { AmbientOcclusion } from "./ao";
import { DebugView, type LookdevDebugMode } from "./debug-view";
import { DepthOfField } from "./dof";
import { EffectMask } from "./effect-mask";
import { canCastGodrays, Godrays, type GodraysOptions } from "./godrays";
import {
  type Grade,
  type GradeLayer,
  GradeStack,
  type LayerAdjustments,
  type LutShelf,
  makeLayerAdjustments,
} from "./grade";
import {
  AnamorphicStreakEffect,
  BloomEffect,
  LensFlareEffect,
  PhysicalHalationEffect,
} from "./post-glow";
import {
  FalseColorEffect,
  HeatHazeEffect,
  OpticalFinishEffect,
  RainGlassEffect,
  SharpenEffect,
  VignetteEffect,
} from "./post-lens";
import {
  DEFAULT_NAN_SCRUB_MAX_RADIANCE,
  type PostConfigOptions,
  type ResolvedPostConfig,
  resolvePostConfig,
} from "./post-meta";
import {
  ContactShadowEffect,
  NanScrubEffect,
  SkinSSSPass,
  type SunDirection,
  VolumetricFogPass,
} from "./post-optics";
import type { Painter } from "./painter";
import type { FilmRenderer } from "./renderer";
import {
  clampNumber,
  EffectStep,
  fuse,
  OutputPass,
  runSteps,
  type ScreenEffect,
  ScreenFrame,
  type ScreenStep,
  ScreenView,
  TargetPool,
} from "./screen-effect";
import { withSharedShadows } from "./shadow-frame";
import { SmaaEffect } from "./smaa";
import { AgxCdlToneMappingEffect, SaturationEffect, ToneMappingEffect } from "./tone";
import type { Compiler } from "./warm-up";

export * from "./debug-view";
export * from "./post-glow";
export * from "./post-lens";
export * from "./post-meta";
export * from "./post-optics";
export { createFilmRenderer, FilmRenderer, type FilmRendererOptions } from "./renderer";
export { withSharedShadows };

const INLINE_DITHER = 50;
const DARK = 1e-4;
const NEVER = 1e6;

class SceneDepth {
  readonly #from = texture(new THREE.DepthTexture(1, 1)) as THREE.TextureNode;
  readonly #material = new THREE.NodeMaterial();
  readonly #quad: THREE.QuadMesh;
  readonly target: THREE.RenderTarget;

  constructor(depth: THREE.DepthTexture, width: number, height: number) {
    this.#from.value = depth;
    this.target = new THREE.RenderTarget(width, height, {
      type: THREE.FloatType,
      format: THREE.RedFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });
    const material = this.#material;
    material.name = "scene depth";
    material.depthTest = material.depthWrite = false;
    material.fragmentNode = vec4(this.#from.load(screenCoordinate.toIVec2()).r, 0, 0, 1);
    this.#quad = new THREE.QuadMesh(material);
  }

  draw(painter: Painter): void {
    painter.drawScene(this.#quad, this.#quad.camera, this.target);
  }

  dispose(): void {
    this.target.dispose();
    this.#material.dispose();
  }
}

export interface PostPipelineOptions extends PostConfigOptions {
  width?: number;
  height?: number;
  godraysLight?: THREE.Light | null;
  godraysOptions?: GodraysOptions;
  lensDirtTexture?: THREE.Texture | null;
  skinMaskTexture?: THREE.Texture | null;
  afterToneMap?: ScreenEffect[];
}

export type PostPreRenderHook = (
  renderer: FilmRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
) => void;

export interface PostRenderOptions {
  aoEnabled?: boolean;
  time?: number;
  beforeRender?: PostPreRenderHook;
}

export interface InlineAdjustments {
  (
    shot: number,
    settings: Grade | undefined,
    t: number,
    bypass?: boolean,
    layers?: readonly GradeLayer[],
  ): void;
  prepare(settings: readonly (Grade | undefined)[]): Promise<void>;
  isActive(): boolean;
}

const sameGrades = (a: readonly GradeLayer[], b: readonly GradeLayer[]) =>
  a.length === b.length && a.every(({ grade }, i) => grade === b[i]!.grade);

export class PostPipeline {
  readonly view = new ScreenView();
  readonly config: ResolvedPostConfig;
  readonly ao: AmbientOcclusion | null;
  readonly nanScrub: NanScrubEffect | null;
  readonly contactShadow: ContactShadowEffect | null;
  readonly skinSSS: SkinSSSPass | null;
  readonly volumetricFog: VolumetricFogPass | null;
  readonly dof: DepthOfField | null;
  readonly godrays: Godrays | null;
  readonly bloom: BloomEffect | null;
  readonly physicalHalation: PhysicalHalationEffect | null;
  readonly lensFlare: LensFlareEffect | null;
  readonly anamorphicStreak: AnamorphicStreakEffect | null;
  readonly vignette: VignetteEffect | null;
  readonly opticalFinish: OpticalFinishEffect | null;
  readonly toneMapping: ToneMappingEffect;
  readonly tone: SaturationEffect;
  readonly casSharpen: SharpenEffect | null;
  readonly heatHaze: HeatHazeEffect | null;
  readonly rainGlass: RainGlassEffect | null;
  readonly falseColor = new FalseColorEffect();
  readonly adjust: InlineAdjustments;
  readonly layerAdjust: LayerAdjustments;
  readonly steps: readonly ScreenStep[];
  readonly #scene: THREE.Scene;
  readonly #renderer: FilmRenderer;
  readonly #target: THREE.RenderTarget;
  readonly #depth: SceneDepth;
  readonly #mask: EffectMask;
  readonly #pool = new TargetPool();
  readonly #output: OutputPass;
  readonly #falseColorStep: EffectStep;
  readonly #smaa: SmaaEffect | null;
  readonly #debug: DebugView;
  readonly #grades: GradeStack;
  readonly #hooks = new Set<PostPreRenderHook>();
  readonly #lits: { effect: { threshold: number; smoothing?: number }; base: LitBase }[];
  readonly #followsFov: boolean;
  #inlineLayers: readonly GradeLayer[] | null = null;
  #camera: THREE.Camera;
  #exposure = 1;

  constructor(
    renderer: FilmRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    options: PostPipelineOptions = {},
  ) {
    this.#renderer = renderer;
    this.#scene = scene;
    this.#camera = camera;
    const { view } = this;
    const config = resolvePostConfig(options);
    this.config = config;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const width = options.width ?? size.x;
    const height = options.height ?? size.y;
    const { draft } = config;
    const samples =
      options.multisampling === undefined && draft && config.smaa ? 0 : config.multisampling;
    this.#target = new THREE.RenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples,
      depthTexture: new THREE.DepthTexture(width, height, THREE.FloatType),
    });
    this.#target.texture.name = "scene light";
    this.#depth = new SceneDepth(this.#target.depthTexture!, width, height);
    view.depth.value = this.#depth.target.texture;
    this.#mask = new EffectMask(renderer, view);

    const made = <T, C extends object>(from: C | false, Kind: new (from: C) => T): T | null =>
      from === false ? null : new Kind(from);
    this.ao =
      config.ao === false
        ? null
        : new AmbientOcclusion(view, this.#mask.node, {
            ...config.ao,
            qualityMode: config.ao.qualityMode ?? (draft ? "Medium" : "High"),
            halfRes: config.ao.halfRes ?? draft,
          });
    this.#smaa = config.smaa ? new SmaaEffect() : null;
    this.nanScrub =
      config.nanScrub === false ? null : new NanScrubEffect({ maxRadiance: config.nanScrub });
    this.contactShadow =
      config.contactShadow === false
        ? null
        : new ContactShadowEffect(this.#mask.node, config.contactShadow);
    this.skinSSS =
      config.skinSSS === false
        ? null
        : new SkinSSSPass(view, {
            ...config.skinSSS,
            fovDeg: typeof options.skinSSS === "object" ? options.skinSSS.fovDeg : undefined,
            maskTexture: options.skinMaskTexture,
          });
    this.volumetricFog =
      config.volumetricFog === false ? null : new VolumetricFogPass(view, config.volumetricFog);
    this.dof = config.dof ? new DepthOfField(view, { draft }) : null;
    const { godraysLight } = options;
    this.godrays = canCastGodrays(godraysLight)
      ? new Godrays(view, godraysLight, options.godraysOptions)
      : null;
    this.bloom = made(config.bloom, BloomEffect);
    this.physicalHalation = made(config.physicalHalation, PhysicalHalationEffect);
    this.lensFlare = made(
      config.lensFlare && { ...config.lensFlare, lensDirtTexture: options.lensDirtTexture },
      LensFlareEffect,
    );
    this.anamorphicStreak = made(config.anamorphicStreak, AnamorphicStreakEffect);
    this.vignette = made(config.vignette, VignetteEffect);
    this.opticalFinish = made(config.opticalFinish, OpticalFinishEffect);
    this.#followsFov = !(options.opticalFinish && options.opticalFinish.fovDeg !== undefined);
    this.toneMapping =
      config.toneMapping === "agx"
        ? new AgxCdlToneMappingEffect({ look: config.agxLook })
        : new ToneMappingEffect(config.toneMapping);
    this.tone = new SaturationEffect(config.saturation);
    this.casSharpen = made(config.casSharpen, SharpenEffect);
    this.heatHaze = made(config.heatHaze, HeatHazeEffect);
    this.rainGlass = made(config.rainGlass, RainGlassEffect);

    const fused = (...effects: (ScreenEffect | null)[]) =>
      fuse(
        effects.filter((effect) => effect !== null),
        view,
      );
    const capped = config.nanScrub !== false && config.nanScrub < DEFAULT_NAN_SCRUB_MAX_RADIANCE;
    const steps: (ScreenStep | null)[] = [
      this.ao,
      ...fused(this.#smaa, this.nanScrub, capped ? null : this.contactShadow),
      ...(capped ? fused(this.contactShadow) : []),
      this.skinSSS,
      this.volumetricFog,
      this.dof,
      this.godrays,
      ...fused(
        this.bloom,
        this.physicalHalation,
        this.lensFlare,
        this.anamorphicStreak,
        this.vignette,
        this.opticalFinish,
        this.toneMapping,
        this.tone,
        this.casSharpen,
        this.heatHaze,
        this.rainGlass,
        ...(options.afterToneMap ?? []),
      ),
    ];
    this.steps = steps.filter((step) => step !== null);
    this.#falseColorStep = new EffectStep([this.falseColor], view);
    this.#output = new OutputPass(view);

    const lit = [
      [this.bloom, config.bloom && config.bloom.luminanceThreshold],
      [this.physicalHalation, config.physicalHalation && config.physicalHalation.threshold],
      [this.lensFlare, config.lensFlare && config.lensFlare.threshold],
      [this.anamorphicStreak, config.anamorphicStreak && config.anamorphicStreak.threshold],
    ] as const;
    this.#lits = lit.flatMap(([effect, threshold]) => {
      if (!effect || threshold === false) return [];
      const smoothing =
        effect === this.anamorphicStreak ? undefined : (effect as { smoothing?: number }).smoothing;
      return [{ effect, base: { threshold, smoothing } }];
    });
    this.#followExposure();

    this.#debug = new DebugView(scene, this.falseColor, () => [
      this.ao,
      this.contactShadow,
      this.skinSSS,
      this.volumetricFog,
      this.bloom,
      this.physicalHalation,
      this.lensFlare,
      this.anamorphicStreak,
      this.vignette,
      this.opticalFinish,
      this.casSharpen,
      this.heatHaze,
      this.rainGlass,
    ]);

    const shelf: LutShelf = new Map();
    this.#grades = new GradeStack(view, shelf);
    this.adjust = Object.assign(
      (
        shot: number,
        settings: Grade | undefined,
        t: number,
        bypass = false,
        layers: readonly GradeLayer[] = [],
      ) => {
        this.#inlineLayers = bypass || layers.length === 0 ? null : layers;
        this.#grades.set(shot, settings, t, bypass, layers);
      },
      {
        prepare: (settings: readonly (Grade | undefined)[]) => this.#grades.prepare(settings),
        isActive: () => this.#grades.active,
      },
    );
    const overlay = makeLayerAdjustments(renderer, shelf);
    this.layerAdjust = Object.assign(
      (layers: readonly GradeLayer[], t: number, bypass?: boolean) => {
        const inline = this.#inlineLayers;
        this.#inlineLayers = null;
        if (!inline || !sameGrades(inline, layers)) overlay(layers, t, bypass);
      },
      { prepare: overlay.prepare, dispose: overlay.dispose },
    );
  }

  async ready(): Promise<this> {
    await this.#smaa?.ready();
    return this;
  }

  get debugMode(): LookdevDebugMode {
    return this.#debug.mode;
  }

  set debugMode(mode: LookdevDebugMode) {
    this.#debug.mode = mode;
  }

  setExposure(exposure: number): void {
    this.#renderer.toneMappingExposure = clampNumber(exposure, 0, 16, 1);
    this.#followExposure();
  }

  setContactShadowSun(sun: SunDirection | null): void {
    this.contactShadow?.setSunDirection(sun);
    if (sun) this.volumetricFog?.setSunDirection(sun);
  }

  setTime(t: number): void {
    this.view.time.value = Number.isFinite(t) ? t : 0;
  }

  addPreRender(hook: PostPreRenderHook): () => void {
    this.#hooks.add(hook);
    return () => this.#hooks.delete(hook);
  }

  render(camera: THREE.Camera = this.#camera, options: PostRenderOptions = {}): void {
    this.#camera = camera;
    if (options.time !== undefined) this.setTime(options.time);
    this.#followExposure();
    if (this.#followsFov) this.opticalFinish?.syncCameraFov(camera);
    const hooks = [...this.#hooks];
    if (options.beforeRender) hooks.push(options.beforeRender);
    const { matrixWorldAutoUpdate } = this.#scene;
    if (matrixWorldAutoUpdate) this.#scene.updateMatrixWorld();
    this.#scene.matrixWorldAutoUpdate = false;
    try {
      withSharedShadows(this.#scene, () => {
        for (const hook of hooks) hook(this.#renderer, this.#scene, camera);
        this.#draw(camera, options.aoEnabled ?? true);
      });
    } finally {
      this.#scene.matrixWorldAutoUpdate = matrixWorldAutoUpdate;
    }
  }

  async compile(ahead: Compiler, camera: THREE.Camera = this.#camera): Promise<void> {
    this.#followExposure();
    ahead.drawScene(this.#scene, camera, this.#target);
    await ahead.settled();
    this.#develop(ahead, camera, true);
  }

  #draw(camera: THREE.Camera, aoEnabled: boolean): void {
    const renderer = this.#renderer;
    const before = renderer.getRenderTarget();
    renderer.drawScene(this.#scene, camera, this.#target);
    renderer.setRenderTarget(before);
    this.#develop(renderer, camera, aoEnabled);
  }

  #develop(painter: Painter, camera: THREE.Camera, aoEnabled: boolean): void {
    const renderer = this.#renderer;
    const { width, height } = this.#target;
    const before = renderer.getRenderTarget();
    this.view.look(camera);
    this.#depth.draw(painter);

    const steps = this.steps.filter((step) => aoEnabled || step !== this.ao);
    const { transparencyAware } = this.config.ao || {};
    if (transparencyAware !== false && (this.ao?.active || this.contactShadow?.active)) {
      const scope = transparencyAware ? "transparent" : "marked";
      this.#mask.draw(painter, this.#scene, camera, scope, width, height);
    }

    const frame = new ScreenFrame(
      renderer,
      this.#pool,
      this.view,
      this.#scene,
      camera,
      width,
      height,
      painter,
    );
    const drawn = runSteps(
      frame,
      [...steps, ...this.#grades.steps, this.#falseColorStep],
      this.#target,
    );
    renderer.setRenderTarget(before);
    const dither = this.#grades.active ? this.#grades.dither(INLINE_DITHER) : this.config.dither;
    this.#output.draw(renderer.picture, drawn.texture, dither, painter);
    if (drawn !== this.#target) this.#pool.give(drawn);
    this.#pool.endFrame();
  }

  #followExposure(): void {
    const exposure = clampNumber(this.#renderer.toneMappingExposure, 0, 16, 1);
    if (exposure === this.#exposure) return;
    this.#exposure = exposure;
    for (const { effect, base } of this.#lits) {
      effect.threshold = exposure < DARK ? NEVER : base.threshold / exposure;
      if (base.smoothing !== undefined)
        effect.smoothing = exposure < DARK ? base.smoothing : base.smoothing / exposure;
    }
  }

  setSize(width: number, height: number): void {
    this.#target.setSize(width, height);
    this.#depth.target.setSize(width, height);
  }

  dispose(): void {
    this.#hooks.clear();
    this.#debug.off();
    for (const step of this.steps) step.dispose();
    this.#falseColorStep.dispose();
    this.#grades.dispose();
    this.layerAdjust.dispose();
    for (const lut of this.#grades.shelf.values()) lut.dispose();
    this.#grades.shelf.clear();
    this.#output.dispose();
    this.#mask.dispose();
    this.#depth.dispose();
    this.#pool.dispose();
    this.#target.depthTexture?.dispose();
    this.#target.dispose();
  }
}

interface LitBase {
  threshold: number;
  smoothing?: number;
}

export const createPostPipeline = (
  renderer: FilmRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: PostPipelineOptions = {},
): Promise<PostPipeline> => new PostPipeline(renderer, scene, camera, options).ready();
