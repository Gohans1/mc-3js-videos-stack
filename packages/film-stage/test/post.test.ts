import { describe, expect, it } from "bun:test";

import * as THREE from "three/webgpu";

import { DepthOfField } from "../src/dof";
import { resolveGrade, SPECTRAL_FILM_LOOK_IDS, spectralFilmLookWithLut } from "../src/looks";
import {
  createCarPaintMaterial,
  createMacroMaterial,
  getJerlovWaterData,
} from "../src/pbr-presets";
import {
  AnamorphicStreakEffect,
  createScreenEffect,
  LensFlareEffect,
  OpticalFinishEffect,
  PhysicalHalationEffect,
  PostPipeline,
  type PostPipelineOptions,
} from "../src/post";
import {
  LOOKDEV_PROFILES,
  type LookdevProfileId,
  resolvePostConfig,
  resolveScreenEffectConfig,
  SCREEN_EFFECT_PRESET_IDS,
  SCREEN_EFFECT_PRESETS,
  type ScreenEffectPresetId,
} from "../src/post-meta";
import { fuse, ScreenView } from "../src/screen-effect";
import { toneMapName } from "../src/tone";
import { JERLOV_WATER_PROFILES } from "../src/water-fft";
import { stillRenderer } from "./still-renderer";

const pipelineOf = (options: PostPipelineOptions) =>
  new PostPipeline(stillRenderer(), new THREE.Scene(), new THREE.PerspectiveCamera(), {
    smaa: false,
    ...options,
  });

describe("resolvePostConfig & createScreenEffect", () => {
  it("merges partial overrides without mutating presets, handles undefined/false/0, and validates inputs", () => {
    const origIntensity = LOOKDEV_PROFILES["explainer-clean"].bloom.intensity;
    const cfg = resolvePostConfig({
      profile: "explainer-clean",
      bloom: { intensity: 0.4 },
      ao: { aoRadius: undefined, intensity: 2.5 },
      dither: 0,
      multisampling: 0,
      saturation: Number.NaN,
    });
    expect(cfg.toneMapping).toBe("neutral");
    expect(cfg.bloom).toEqual({ ...LOOKDEV_PROFILES["explainer-clean"].bloom, intensity: 0.4 });
    expect(cfg.ao).toEqual({ ...LOOKDEV_PROFILES["explainer-clean"].ao, intensity: 2.5 });
    expect(cfg.dither).toBe(0);
    expect(cfg.multisampling).toBe(0);
    expect(cfg.saturation).toBe(0);
    expect(LOOKDEV_PROFILES["explainer-clean"].bloom.intensity).toBe(origIntensity);

    const disabled = resolvePostConfig({
      profile: "neon-night",
      vignette: false,
      bloom: false,
      ao: false,
      dof: false,
      smaa: false,
    });
    expect([disabled.vignette, disabled.bloom, disabled.ao, disabled.dof, disabled.smaa]).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(
      resolvePostConfig({ profile: "cinematic", vignette: { darkness: 0.45 } }).vignette,
    ).toEqual({ offset: 0.3, darkness: 0.45 });

    expect(toneMapName(undefined)).toBe("agx");
    expect(toneMapName("neutral")).toBe("neutral");
    expect(toneMapName("aces")).toBe("aces");
    expect(() => toneMapName("Neutral ")).toThrow(/look\.toneMapping/);
    expect(() => toneMapName(3)).toThrow(/look\.toneMapping/);

    expect(() => resolvePostConfig({ profile: "sci-fi" as LookdevProfileId })).toThrow(
      /Unknown lookdev profile/,
    );
    expect(() => resolvePostConfig({ toneMapping: "filmic" as "agx" })).toThrow(
      /agx.*neutral.*aces/,
    );

    const photoreal = resolvePostConfig({ profile: "photoreal" });
    expect(photoreal.toneMapping).toBe("agx");
    expect(photoreal.agxLook).toBe("base");
    expect(photoreal.bloom !== false && photoreal.bloom.luminanceThreshold >= 2.5).toBe(true);
    expect(photoreal.bloom !== false && photoreal.bloom.intensity <= 0.25).toBe(true);
    expect(photoreal.ao !== false && photoreal.ao.transparencyAware === undefined).toBe(true);

    const cinematic = resolvePostConfig({ profile: "cinematic" });
    expect(cinematic.bloom !== false && cinematic.bloom.luminanceThreshold >= 2.4).toBe(true);
    expect(cinematic.bloom !== false && cinematic.bloom.intensity <= 0.28).toBe(true);

    const punchy = resolvePostConfig({ profile: "photoreal", agxLook: "punchy" });
    expect(punchy.agxLook).toBe("punchy");
    expect(() => resolvePostConfig({ agxLook: "vivid" as "base" })).toThrow(/agxLook/i);
  });

  it("builds every screen effect preset with clamped strength, and a pass of its own only where it reads its neighbours", () => {
    const cfg = resolveScreenEffectConfig("cctv", { intensity: 0.65 });
    expect(cfg.intensity).toBe(0.65);
    expect(SCREEN_EFFECT_PRESETS.cctv.intensity).not.toBe(0.65);
    expect(resolveScreenEffectConfig("thermal", { intensity: 5, grain: -2 })).toMatchObject({
      intensity: 1,
      grain: 0,
    });
    expect(() => resolveScreenEffectConfig("sepia" as ScreenEffectPresetId)).toThrow(/cctv/);

    for (const preset of SCREEN_EFFECT_PRESET_IDS) {
      const effect = createScreenEffect(preset);
      effect.intensity = 2;
      expect(effect.intensity).toBe(1);
      expect(effect.active).toBe(true);
      effect.intensity = 0;
      expect(effect.active).toBe(false);
      effect.dispose();
      effect.dispose();
    }

    expect(createScreenEffect("cctv").neighbours).toBe(false);
    const glitched = createScreenEffect("cctv", { chromaticAberration: 0.5, tracking: 0.2 });
    expect(glitched.neighbours).toBe(true);
  });
});

describe("post pipeline order, focus, and per-camera settings", () => {
  it("fuse starts a new pass only at an effect that reads its neighbours, and keeps the order", () => {
    const vhsA = createScreenEffect("vhs-crt");
    const cctv = createScreenEffect("cctv");
    const vhsB = createScreenEffect("vhs-crt");
    const steps = fuse([vhsA, cctv, vhsB], new ScreenView());
    expect(steps.map((step) => step.effects)).toEqual([[vhsA, cctv], [vhsB]]);
    for (const step of steps) step.dispose();
  });

  it("depth of field rests at f/0, and refocusing never changes its set of passes", () => {
    const dof = new DepthOfField(new ScreenView(), { draft: true });
    expect(dof.active).toBe(false);
    expect(dof.update({ fstop: 1.8, focusDistance: 4, mm: 50, widthPx: 640 })).toBe(true);
    expect(dof.focusDistance).toBeCloseTo(4, 6);
    const near = dof.bokehScale;
    dof.update({ fstop: 2.8, focusDistance: 4, mm: 50, widthPx: 640 });
    expect(dof.bokehScale).toBeLessThan(near);
    expect(dof.update({ fstop: 0 })).toBe(false);
    expect(dof.active).toBe(false);
    dof.dispose();
  });

  it("one view serves perspective and orthographic cameras in turn", () => {
    const view = new ScreenView();
    const persp = new THREE.PerspectiveCamera(35, 16 / 9, 0.5, 450);
    persp.position.set(3, 4, 5);
    persp.updateMatrixWorld();
    view.look(persp);
    expect([view.near.value, view.far.value, view.orthographic.value]).toEqual([0.5, 450, 0]);
    expect(view.cameraPosition.value.toArray()).toEqual([3, 4, 5]);
    view.look(new THREE.OrthographicCamera(-4, 4, 2.25, -2.25, 0.2, 80));
    expect([view.near.value, view.far.value, view.orthographic.value]).toEqual([0.2, 80, 1]);
  });

  it("runs optics on scene light, tone mapping after them, the saturation trim next, and custom effects last", () => {
    const key = new THREE.DirectionalLight();
    key.castShadow = true;
    const custom = createScreenEffect("cctv");
    const pipeline = pipelineOf({
      profile: "photoreal",
      godraysLight: key,
      contactShadow: { intensity: 0.45 },
      skinSSS: { strength: 0.5 },
      volumetricFog: { density: 0.04 },
      dof: true,
      vignette: { darkness: 0.4 },
      afterToneMap: [custom],
    });
    const order = pipeline.steps.flatMap(({ name }) => name.split(" + "));
    const wanted = [
      "ambient occlusion",
      "NaN scrub",
      "contact shadow",
      "skin scatter",
      "volumetric fog",
      "depth of field",
      "god rays",
      "bloom",
      "halation",
      "vignette",
      "optical finish",
      "tone mapping agx",
      "saturation",
      "CAS sharpen",
      "screen preset cctv",
    ];
    expect(order).toEqual(wanted);
    pipeline.dispose();
    pipeline.dispose();
  });

  it("skin scatter follows the shot's lens unless the film pins one", () => {
    const wide = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 100);
    const ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    const fov = (skinSSS: PostPipelineOptions["skinSSS"]) => {
      const pipeline = pipelineOf({ ao: false, skinSSS });
      const seen = [wide, ortho].map((camera) => pipeline.skinSSS!.fovFor(camera));
      pipeline.dispose();
      return seen;
    };
    expect(fov({ strength: 0.5 })).toEqual([70, 45]);
    expect(fov({ strength: 0.5, fovDeg: 30 })).toEqual([30, 30]);
  });

  it("glow thresholds take the very high values a dark exposure asks for", () => {
    for (const Kind of [PhysicalHalationEffect, LensFlareEffect, AnamorphicStreakEffect]) {
      const effect = new Kind();
      effect.threshold = 1e6;
      expect(effect.threshold).toBe(1e6);
      effect.dispose();
    }
  });

  it("keeps contactShadow profile-scoped in draft, guards gateWeave without a pass of its own, avoids 404 LUT URLs in spectral looks, and supports non-POT PBR maps", () => {
    expect(resolvePostConfig({ profile: "cinematic", draft: true }).contactShadow).toBe(false);
    expect(resolvePostConfig({ profile: "explainer-clean", draft: true }).contactShadow).toBe(
      false,
    );
    expect(resolvePostConfig({ profile: "photoreal", draft: true }).contactShadow).not.toBe(false);
    expect(resolvePostConfig({ profile: "photoreal", draft: false }).contactShadow).not.toBe(false);

    const optNoWeave = new OpticalFinishEffect({ gateWeave: 0 });
    expect(() => {
      optNoWeave.gateWeave = 0.4;
    }).toThrow(/gateWeave > 0/);
    optNoWeave.dispose();

    const optWithWeave = new OpticalFinishEffect({ gateWeave: 0.3 });
    optWithWeave.gateWeave = 0.6;
    expect(optWithWeave.gateWeave).toBeCloseTo(0.6, 5);
    optWithWeave.dispose();

    for (const id of SPECTRAL_FILM_LOOK_IDS) {
      expect(resolveGrade({ look: id }).lut).toBeUndefined();
      const withLut = spectralFilmLookWithLut(id, "/studio-luts/test.cube");
      expect(withLut.lut?.url).toBe("/studio-luts/test.cube");
      expect(withLut.lut?.enabled).toBe(true);
    }

    const jerlovI = getJerlovWaterData("I");
    expect(jerlovI.kd[0]).toBeCloseTo(0.36, 4);
    expect(jerlovI.kd[1]).toBeCloseTo(0.063, 4);
    expect(jerlovI.kd[2]).toBeCloseTo(0.019, 4);
    expect(jerlovI.kd).toEqual(JERLOV_WATER_PROFILES.I.kdRgb);

    let flakeDisposed = 0;
    const carPaint = createCarPaintMaterial({ flakeTextureSize: 100 });
    expect(carPaint.normalMap?.image.width).toBe(100);
    carPaint.normalMap?.addEventListener("dispose", () => {
      flakeDisposed++;
    });
    carPaint.dispose();
    expect(flakeDisposed).toBe(1);

    const clampedPaint = createCarPaintMaterial({ flakeTextureSize: -10 });
    expect(clampedPaint.normalMap?.image.width).toBe(16);
    clampedPaint.dispose();

    let clothTexDisposed = 0;
    const cloth = createMacroMaterial("cloth", { textureSize: 96 });
    expect(cloth.normalMap?.image.width).toBe(96);
    for (const tex of [cloth.map, cloth.normalMap, cloth.roughnessMap]) {
      tex?.addEventListener("dispose", () => {
        clothTexDisposed++;
      });
    }
    cloth.dispose();
    expect(clothTexDisposed).toBe(3);

    const nanCloth = createMacroMaterial("cloth", { textureSize: Number.NaN });
    expect(nanCloth.normalMap?.image.width).toBe(128);
    nanCloth.dispose();
  });
});
