import { describe, expect, spyOn, test } from "bun:test";

import { HueSaturationEffect, ToneMappingEffect } from "postprocessing";
import * as THREE from "three";

import { createPhysicalSkyEnvironment, mixOklabHex, sunStateAt } from "../src/lights";
import {
  buildMainPassEffects,
  createPostPipeline,
  type LookdevDebugMode,
  OpticalFinishEffect,
} from "../src/post";
import { LOOKDEV_PROFILES, resolvePostConfig } from "../src/post-meta";

function makeStubRenderer(): THREE.WebGLRenderer {
  const ctx = {
    getContextAttributes: () => ({ alpha: false }),
    getParameter: () => 0,
    isContextLost: () => false,
  };
  return {
    capabilities: { isWebGL2: true, maxSamples: 4 },
    getContext: () => ctx,
    getDrawingBufferSize: (t: THREE.Vector2) => t.set(320, 180),
    getSize: (t: THREE.Vector2) => t.set(320, 180),
    getPixelRatio: () => 1,
    toneMappingExposure: 1,
    autoClear: true,
    clear: () => {},
    render: () => {},
    getRenderTarget: () => null,
    setRenderTarget: () => {},
  } as unknown as THREE.WebGLRenderer;
}

const hexToRgb = (hex: string): [number, number, number] => {
  const c = hex.replace("#", "");
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
};

describe("resolvePostConfig opticalFinish & OpticalFinishEffect", () => {
  test("resolves photoreal opticalFinish defaults, opt-out, partial overrides, and clamping without mutating profiles", () => {
    const basePhoto = LOOKDEV_PROFILES.photoreal.opticalFinish;
    const photoreal = resolvePostConfig({ profile: "photoreal" });
    expect(photoreal.opticalFinish).toEqual({
      vignette: 0.14,
      grain: 0.005,
      grainFps: 24,
      fovDeg: 45,
    });

    const optOut = resolvePostConfig({ profile: "photoreal", opticalFinish: false });
    expect(optOut.opticalFinish).toBe(false);

    const custom = resolvePostConfig({
      profile: "photoreal",
      opticalFinish: { grain: 0.012, fovDeg: 35 },
    });
    expect(custom.opticalFinish).toEqual({
      vignette: 0.14,
      grain: 0.012,
      grainFps: 24,
      fovDeg: 35,
    });
    expect(LOOKDEV_PROFILES.photoreal.opticalFinish).toEqual(basePhoto);

    expect(resolvePostConfig({ profile: "cinematic" }).opticalFinish).toBe(false);
    expect(resolvePostConfig({ profile: "explainer-clean" }).opticalFinish).toBe(false);

    const clamped = resolvePostConfig({
      profile: "cinematic",
      opticalFinish: { vignette: 5, grain: -1, grainFps: 999, fovDeg: 2 },
    });
    expect(clamped.opticalFinish).toEqual({
      vignette: 1,
      grain: 0,
      grainFps: 120,
      fovDeg: 5,
    });
  });

  test("OpticalFinishEffect clamps uniforms, stays seek-independent, syncs camera FOV, and runs linear HDR pre-tonemap", () => {
    const fx = new OpticalFinishEffect({ vignette: 0.2, grain: 0.008, grainFps: 24, fovDeg: 50 });
    expect([fx.vignette, fx.grain, fx.grainFps, fx.fovDeg, fx.time]).toEqual([
      0.2, 0.008, 24, 50, 0,
    ]);

    fx.vignette = 2;
    fx.grain = 1;
    fx.grainFps = 0;
    fx.fovDeg = 200;
    expect([fx.vignette, fx.grain, fx.grainFps, fx.fovDeg]).toEqual([1, 0.25, 1, 160]);

    fx.setTime(2.5);
    fx.setTime(9.0);
    fx.setTime(2.5);
    expect(fx.uniforms.get("uTime")?.value).toBe(2.5);
    fx.setTime(Number.NaN);
    expect(fx.uniforms.get("uTime")?.value).toBe(0);

    const persp = new THREE.PerspectiveCamera(28, 16 / 9, 0.1, 100);
    fx.syncCameraFov(persp);
    expect(fx.fovDeg).toBe(28);
    const ortho = new THREE.OrthographicCamera(-2, 2, 1, -1, 0.1, 100);
    fx.syncCameraFov(ortho);
    expect(fx.fovDeg).toBe(28);

    const frag = fx.fragmentShader;
    expect(frag.includes("sqrt(max(col")).toBe(true);
    expect(frag.includes("tan(radians(")).toBe(true);
    expect(/toneMapping|ACES|AgX|Reinhard|12\.92|0\.04045|0\.0031308|1\.0 \/ 2\.2|1\.0 \/ 2\.4/i.test(frag)).toBe(false);

    const toneMapping = new ToneMappingEffect();
    const tone = new HueSaturationEffect({ saturation: 0 });
    const ordered = buildMainPassEffects({
      opticalFinish: fx,
      toneMapping,
      tone,
    });
    expect(ordered.indexOf(fx)).toBeLessThan(ordered.indexOf(toneMapping));

    fx.dispose();
    toneMapping.dispose();
    tone.dispose();
  });
});

describe("PostPipeline multi-mode lookdev debug & optical controls", () => {
  test("setDebugMode switches all modes cleanly, restores materials on off/dispose, and syncs optical time & FOV", () => {
    const scene = new THREE.Scene();
    const matA = new THREE.MeshStandardMaterial({ color: 0xcc4422, roughness: 0.35, metalness: 0.1 });
    const matB = new THREE.MeshStandardMaterial({ color: 0x2266aa, roughness: 0.75, metalness: 0 });
    const meshA = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), matA);
    const meshMulti = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [matA, matB]);
    scene.add(meshA, meshMulti);

    const cam = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 100);
    const pipeline = createPostPipeline(makeStubRenderer(), scene, cam, {
      profile: "photoreal",
      ao: false,
      smaa: false,
      dof: false,
      bloom: false,
    });

    expect(pipeline.opticalFinish).not.toBeNull();
    expect(pipeline.opticalFinish!.fovDeg).toBe(32);
    pipeline.setOpticalTime(4.125);
    expect(pipeline.opticalFinish!.time).toBe(4.125);
    const wideCam = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 100);
    pipeline.syncCamera(wideCam);
    expect(pipeline.opticalFinish!.fovDeg).toBe(68);

    expect(pipeline.getDebugMode()).toBe("off");
    pipeline.setDebugMode("false-color");
    expect(pipeline.getDebugMode()).toBe("false-color");
    expect(pipeline.isFalseColorEnabled()).toBe(true);

    pipeline.setDebugMode("normals");
    expect(pipeline.getDebugMode()).toBe("normals");
    expect(pipeline.isFalseColorEnabled()).toBe(false);
    expect(scene.overrideMaterial).toBeInstanceOf(THREE.MeshNormalMaterial);

    pipeline.setDebugMode("clay");
    expect(scene.overrideMaterial).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect((scene.overrideMaterial as THREE.MeshStandardMaterial).metalness).toBe(0);

    pipeline.setDebugMode("albedo");
    expect(scene.overrideMaterial).toBeNull();
    expect(meshA.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect((meshA.material as THREE.MeshBasicMaterial).color.getHex()).toBe(0xcc4422);
    expect(Array.isArray(meshMulti.material)).toBe(true);

    pipeline.setDebugMode("roughness");
    expect(meshA.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect((meshA.material as THREE.MeshBasicMaterial).color.r).toBeCloseTo(0.35, 5);

    pipeline.setDebugMode("off");
    expect(pipeline.getDebugMode()).toBe("off");
    expect(scene.overrideMaterial).toBeNull();
    expect(meshA.material).toBe(matA);
    expect(meshMulti.material).toEqual([matA, matB]);

    expect(() => pipeline.setDebugMode("wireframe" as LookdevDebugMode)).toThrow(
      /Unknown lookdev debug mode/,
    );

    pipeline.setDebugMode("albedo");
    expect(meshA.material).not.toBe(matA);
    pipeline.dispose();
    expect(meshA.material).toBe(matA);
    expect(meshMulti.material).toEqual([matA, matB]);
    expect(scene.overrideMaterial).toBeNull();

    meshA.geometry.dispose();
    meshMulti.geometry.dispose();
    matA.dispose();
    matB.dispose();
  });

  test("preserves explicit opticalFinish.fovDeg, suppresses post/AO in raw debug modes, and excludes shadow/sky utility meshes", () => {
    const scene = new THREE.Scene();
    const subjectMat = new THREE.MeshStandardMaterial({ color: 0x88aa44, roughness: 0.4 });
    const subjectMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), subjectMat);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.5 });
    const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), shadowMat);
    const skyMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(50, 8, 6), skyMat);
    scene.add(subjectMesh, shadowCatcher, skyDome);

    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const wideCam = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 100);
    const pipeline = createPostPipeline(makeStubRenderer(), scene, cam, {
      profile: "photoreal",
      opticalFinish: { fovDeg: 28, vignette: 0.18, grain: 0.008 },
      vignette: { offset: 0.3, darkness: 0.4 },
      ao: { aoRadius: 0.5, distanceFalloff: 0.8, intensity: 1.5 },
      smaa: false,
      dof: false,
    });

    expect(pipeline.opticalFinish!.fovDeg).toBe(28);
    pipeline.syncCamera(wideCam);
    expect(pipeline.opticalFinish!.fovDeg).toBe(28);
    const renderSpy = spyOn(pipeline.composer, "render").mockImplementation(() => {});
    pipeline.render(wideCam, { time: 1.5 });
    expect(pipeline.opticalFinish!.fovDeg).toBe(28);
    expect(pipeline.opticalFinish!.time).toBe(1.5);
    pipeline.syncCameraFov(wideCam);
    expect(pipeline.opticalFinish!.fovDeg).toBe(75);

    const baseBloom = pipeline.bloom!.intensity;
    const baseVig = pipeline.vignette!.darkness;
    expect(pipeline.ao!.enabled).toBe(true);

    pipeline.setDebugMode("normals");
    expect(pipeline.ao!.enabled).toBe(false);
    expect(pipeline.bloom!.intensity).toBe(0);
    expect(pipeline.vignette!.darkness).toBe(0);
    expect(pipeline.opticalFinish!.vignette).toBe(0);
    expect(pipeline.opticalFinish!.grain).toBe(0);
    expect(shadowCatcher.visible).toBe(false);
    expect(skyDome.visible).toBe(false);
    expect(subjectMesh.visible).toBe(true);

    pipeline.render(wideCam, { aoEnabled: true });
    expect(pipeline.ao!.enabled).toBe(false);

    pipeline.setDebugMode("albedo");
    expect(shadowCatcher.visible).toBe(true);
    expect(skyDome.visible).toBe(true);
    expect(shadowCatcher.material).toBe(shadowMat);
    expect(skyDome.material).toBe(skyMat);
    expect(subjectMesh.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(pipeline.bloom!.intensity).toBe(0);
    expect(pipeline.opticalFinish!.vignette).toBe(0);

    pipeline.setDebugMode("roughness");
    expect(shadowCatcher.material).toBe(shadowMat);
    expect(skyDome.material).toBe(skyMat);
    expect(pipeline.ao!.enabled).toBe(false);

    pipeline.setDebugMode("clay");
    expect(pipeline.ao!.enabled).toBe(true);
    expect(pipeline.bloom!.intensity).toBe(baseBloom);
    expect(pipeline.vignette!.darkness).toBe(baseVig);
    expect(pipeline.opticalFinish!.vignette).toBe(0.18);
    expect(pipeline.opticalFinish!.grain).toBe(0.008);
    expect(shadowCatcher.visible).toBe(false);
    expect(skyDome.visible).toBe(false);

    pipeline.setDebugMode("off");
    expect(shadowCatcher.visible).toBe(true);
    expect(skyDome.visible).toBe(true);
    expect(pipeline.ao!.enabled).toBe(true);
    expect(pipeline.bloom!.intensity).toBe(baseBloom);

    pipeline.setDebugMode("normals");
    pipeline.dispose();
    expect(shadowCatcher.visible).toBe(true);
    expect(skyDome.visible).toBe(true);
    expect(scene.overrideMaterial).toBeNull();
    renderSpy.mockRestore();

    subjectMesh.geometry.dispose();
    subjectMat.dispose();
    shadowCatcher.geometry.dispose();
    shadowMat.dispose();
    skyDome.geometry.dispose();
    skyMat.dispose();
  });
});

describe("createPhysicalSkyEnvironment & mixOklabHex", () => {
  test("createPhysicalSkyEnvironment bakes physical sky + optional clouds via PMREM and frees temporary GPU resources", () => {
    const fakeEnv = new THREE.Texture();
    let capturedScene: THREE.Scene | null = null;
    let pmremDisposed = 0;
    let targetDisposed = 0;

    const fromSceneSpy = spyOn(THREE.PMREMGenerator.prototype, "fromScene").mockImplementation(
      (s) => {
        capturedScene = s;
        return {
          texture: fakeEnv,
          dispose: () => targetDisposed++,
        } as unknown as THREE.WebGLRenderTarget;
      },
    );
    const disposeSpy = spyOn(THREE.PMREMGenerator.prototype, "dispose").mockImplementation(() => {
      pmremDisposed++;
    });

    try {
      const env = createPhysicalSkyEnvironment(
        {} as THREE.WebGLRenderer,
        { preset: "golden-hour", size: 128 },
        { preset: "golden-cumulus", time: 3.5 },
      );
      expect(env.texture).toBe(fakeEnv);
      expect(pmremDisposed).toBe(1);
      expect(targetDisposed).toBe(0);
      expect(capturedScene!.children.length).toBe(0);

      env.dispose();
      env.dispose();
      expect(targetDisposed).toBe(1);
    } finally {
      fromSceneSpy.mockRestore();
      disposeSpy.mockRestore();
    }
  });

  test("mixOklabHex matches exact endpoints and avoids muddy grey midpoints on complementary and sky colors", () => {
    expect(mixOklabHex("#e8a878", "#1f2e45", 0)).toBe("#e8a878");
    expect(mixOklabHex("#e8a878", "#1f2e45", 1)).toBe("#1f2e45");
    expect(mixOklabHex("#e8a878", "#1f2e45", -0.5)).toBe("#e8a878");
    expect(mixOklabHex("#e8a878", "#1f2e45", 2)).toBe("#1f2e45");
    expect(mixOklabHex("#f00", "#00f", 0)).toBe("#ff0000");

    const midComp = hexToRgb(mixOklabHex("#0000ff", "#ffff00", 0.5));
    const chromaSpan = Math.max(...midComp) - Math.min(...midComp);
    expect(chromaSpan).toBeGreaterThan(25);

    const dawn = sunStateAt(6.2);
    const dusk = sunStateAt(19.5);
    expect(dawn.skyColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(dusk.fogColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(dawn.skyColor).not.toBe(dusk.skyColor);
  });
});
