import { describe, expect, it } from "bun:test";

import {
  BloomEffect,
  EffectAttribute,
  EffectComposer,
  EffectPass,
  HueSaturationEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import * as THREE from "three";

import { makeDof } from "../src/dof";
import { DitherEffect } from "../src/grade";
import { createGodraysPass } from "../src/lights";
import { resolveGrade, SPECTRAL_FILM_LOOK_IDS, spectralFilmLookWithLut } from "../src/looks";
import { createCarPaintMaterial, createMacroMaterial, getJerlovWaterData } from "../src/pbr-presets";
import { JERLOV_WATER_PROFILES } from "../src/water-fft";
import {
  batchAfterToneMapEffects,
  buildMainPassEffects,
  createScreenEffect,
  OpticalFinishEffect,
  syncDofCamera,
  syncGodraysCamera,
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
import { toneMappingMode } from "../src/tone";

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

    expect(toneMappingMode(undefined)).toBe(ToneMappingMode.AGX);
    expect(toneMappingMode("neutral")).toBe(ToneMappingMode.NEUTRAL);
    expect(toneMappingMode("aces")).toBe(ToneMappingMode.ACES_FILMIC);
    expect(() => toneMappingMode("Neutral ")).toThrow(/look\.toneMapping/);
    expect(() => toneMappingMode(3)).toThrow(/look\.toneMapping/);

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

  it("constructs seek-independent screen effects across presets with clamping, CONVOLUTION gating, and disposal", () => {
    const cfg = resolveScreenEffectConfig("cctv", { intensity: 0.65 });
    expect(cfg.intensity).toBe(0.65);
    expect(SCREEN_EFFECT_PRESETS.cctv.intensity).not.toBe(0.65);
    expect(resolveScreenEffectConfig("thermal", { intensity: 5, grain: -2 })).toMatchObject({
      intensity: 1,
      grain: 0,
    });
    expect(() => resolveScreenEffectConfig("sepia" as ScreenEffectPresetId)).toThrow(/cctv/);

    for (const preset of SCREEN_EFFECT_PRESET_IDS) {
      const fx = createScreenEffect(preset);
      fx.update(3.25);
      fx.update(9.0);
      fx.update(3.25);
      expect(fx.effect.uniforms.get("uTime")?.value).toBe(3.25);
      fx.update(Number.NaN);
      expect(fx.effect.uniforms.get("uTime")?.value).toBe(0);
      fx.setIntensity(2);
      expect(fx.effect.uniforms.get("uIntensity")?.value).toBe(1);
      fx.dispose();
      fx.dispose();
    }

    const plain = createScreenEffect("cctv");
    expect(plain.effect.getAttributes() & EffectAttribute.CONVOLUTION).toBe(0);
    plain.dispose();
    const glitched = createScreenEffect("cctv", { chromaticAberration: 0.5, tracking: 0.2 });
    expect(glitched.effect.getAttributes() & EffectAttribute.CONVOLUTION).toBe(
      EffectAttribute.CONVOLUTION,
    );
    glitched.dispose();
  });
});

describe("post pipeline ordering, camera sync, and DitherEffect", () => {
  it("batchAfterToneMapEffects splits conflicting CONVOLUTION effects in order and appends dither at the tail", () => {
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const vhsA = createScreenEffect("vhs-crt");
    const vhsB = createScreenEffect("vhs-crt");
    const cctv = createScreenEffect("cctv");
    const dither = new DitherEffect(40);

    const batches = batchAfterToneMapEffects([vhsA.effect, cctv.effect, vhsB.effect], dither);
    expect(batches).toEqual([
      [vhsA.effect, cctv.effect],
      [vhsB.effect, dither],
    ]);

    const passes = batches.map((batch) => new EffectPass(cam, ...batch));
    passes.forEach((p) => p.dispose());
    vhsA.dispose();
    vhsB.dispose();
    cctv.dispose();
    dither.dispose();
  });

  it("syncDofCamera updates perspective near/far and keeps cocMaterial.version constant in ortho mode", () => {
    const perspA = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const perspB = new THREE.PerspectiveCamera(50, 16 / 9, 0.4, 320);
    perspB.updateProjectionMatrix();
    const passes: EffectPass[] = [];
    const composer = {
      passes,
      addPass: (p: EffectPass) => passes.push(p),
    } as unknown as EffectComposer;

    const dof = makeDof(composer, perspA, { draft: true });
    dof.update({ fstop: 1.8, focusDistance: 4, mm: 50, widthPx: 640 });
    syncDofCamera(dof.effect, perspB);
    expect(dof.effect.cocMaterial.uniforms.cameraNear.value).toBeCloseTo(0.4, 6);
    expect(dof.effect.cocMaterial.uniforms.cameraFar.value).toBeCloseTo(320, 6);

    const ortho = new THREE.OrthographicCamera(-4, 4, 2.25, -2.25, 0.2, 80);
    ortho.updateProjectionMatrix();
    syncDofCamera(dof.effect, ortho);
    const v = dof.effect.cocMaterial.version;
    for (let i = 0; i < 4; i++)
      dof.update({ fstop: 2.0, focusDistance: 5 + i * 0.2, mm: 50, widthPx: 640 });
    expect(dof.effect.cocMaterial.version).toBe(v);
    expect(dof.effect.cocMaterial.defines.PERSPECTIVE_CAMERA).toBeUndefined();
    dof.dispose();
  });

  it("syncGodraysCamera updates camera uniforms and rejects OrthographicCamera", () => {
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.castShadow = true;
    const perspA = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const perspB = new THREE.PerspectiveCamera(35, 16 / 9, 0.5, 450);
    perspB.position.set(3, 4, 5);
    perspB.updateMatrixWorld();
    perspB.updateProjectionMatrix();

    const handle = createGodraysPass(light, perspA, { enabled: false });
    syncGodraysCamera(handle.pass!, perspB);
    const internal = handle.pass as unknown as {
      props: { camera: THREE.PerspectiveCamera };
      compositorPass: {
        sceneCamera: THREE.PerspectiveCamera;
        fullscreenMaterial: { uniforms: Record<string, { value: unknown }> };
      };
      illumPass: { material: { uniforms: Record<string, { value: unknown }> } };
    };
    expect(internal.props.camera).toBe(perspB);
    expect(internal.compositorPass.sceneCamera).toBe(perspB);
    expect(internal.compositorPass.fullscreenMaterial.uniforms.far.value).toBe(450);
    expect(internal.illumPass.material.uniforms.cameraPos.value).toBe(perspB.position);
    handle.dispose();

    const orthoHandle = createGodraysPass(
      light,
      new THREE.OrthographicCamera(-4, 4, 2.25, -2.25, 0.1, 100),
      { enabled: false },
    );
    expect(orthoHandle.supported).toBe(false);
    orthoHandle.dispose();
  });

  it("buildMainPassEffects places tone after ToneMappingEffect and DitherEffect scales 8-bit amplitude", () => {
    const bloom = new BloomEffect({ intensity: 0.4, luminanceThreshold: 1.2, mipmapBlur: true });
    const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.4 });
    const toneMapping = new ToneMappingEffect();
    const tone = new HueSaturationEffect({ saturation: 0 });
    const dither = new DitherEffect(40);

    const effects = buildMainPassEffects({
      bloom,
      vignette,
      toneMapping,
      tone,
      dither,
      hasAfterToneMap: false,
    });
    expect(effects).toEqual([bloom, vignette, toneMapping, tone, dither]);
    expect(
      buildMainPassEffects({
        bloom,
        vignette: null,
        toneMapping,
        tone,
        dither,
        hasAfterToneMap: true,
      }),
    ).toEqual([bloom, toneMapping, tone]);

    dither.amount = 50;
    expect(dither.uniforms.get("ditherAmp")?.value).toBeCloseTo(1 / 255, 8);
    dither.amount = -5;
    expect(dither.uniforms.get("ditherAmp")?.value).toBe(0);

    bloom.dispose();
    vignette.dispose();
    toneMapping.dispose();
    tone.dispose();
    dither.dispose();
  });

  it("keeps contactShadow profile-scoped in draft, guards gateWeave convolution, avoids 404 LUT URLs in spectral looks, and supports non-POT PBR maps", () => {
    expect(resolvePostConfig({ profile: "cinematic", draft: true }).contactShadow).toBe(false);
    expect(resolvePostConfig({ profile: "explainer-clean", draft: true }).contactShadow).toBe(false);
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
