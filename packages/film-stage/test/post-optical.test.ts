import { describe, expect, test } from "bun:test";

import * as THREE from "three/webgpu";

import { type LookdevDebugMode, OpticalFinishEffect, PostPipeline } from "../src/post";
import { LOOKDEV_PROFILES, resolvePostConfig } from "../src/post-meta";
import { stillRenderer } from "./still-renderer";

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

  test("OpticalFinishEffect clamps uniforms, follows a perspective camera's lens, and works on scene light before tone mapping", () => {
    const fx = new OpticalFinishEffect({ vignette: 0.2, grain: 0.008, grainFps: 24, fovDeg: 50 });
    expect([fx.vignette, fx.grain, fx.grainFps, fx.fovDeg]).toEqual([0.2, 0.008, 24, 50]);

    fx.vignette = 2;
    fx.grain = 1;
    fx.grainFps = 0;
    fx.fovDeg = 200;
    expect([fx.vignette, fx.grain, fx.grainFps, fx.fovDeg]).toEqual([1, 0.25, 1, 160]);

    const persp = new THREE.PerspectiveCamera(28, 16 / 9, 0.1, 100);
    fx.syncCameraFov(persp);
    expect(fx.fovDeg).toBe(28);
    const ortho = new THREE.OrthographicCamera(-2, 2, 1, -1, 0.1, 100);
    fx.syncCameraFov(ortho);
    expect(fx.fovDeg).toBe(28);

    fx.dispose();
    const pipeline = new PostPipeline(stillRenderer(), new THREE.Scene(), persp, {
      profile: "photoreal",
      smaa: false,
    });
    const order = pipeline.steps.flatMap(({ name }) => name.split(" + "));
    expect(order.indexOf("optical finish")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("optical finish")).toBeLessThan(order.indexOf("tone mapping agx"));
    pipeline.dispose();
  });
});

describe("PostPipeline multi-mode lookdev debug & optical controls", () => {
  test("debugMode switches cleanly between every view and restores materials on off and dispose", () => {
    const scene = new THREE.Scene();
    const matA = new THREE.MeshStandardMaterial({
      color: 0xcc4422,
      roughness: 0.35,
      metalness: 0.1,
    });
    const matB = new THREE.MeshStandardMaterial({ color: 0x2266aa, roughness: 0.75, metalness: 0 });
    const meshA = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), matA);
    const meshMulti = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [matA, matB]);
    scene.add(meshA, meshMulti);

    const cam = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 100);
    const pipeline = new PostPipeline(stillRenderer(), scene, cam, {
      profile: "photoreal",
      ao: false,
      smaa: false,
      dof: false,
      bloom: false,
    });

    expect(pipeline.debugMode).toBe("off");
    pipeline.debugMode = "false-color";
    expect(pipeline.debugMode).toBe("false-color");
    expect(pipeline.falseColor.enabled).toBe(true);

    pipeline.debugMode = "normals";
    expect(pipeline.debugMode).toBe("normals");
    expect(pipeline.falseColor.enabled).toBe(false);
    expect(scene.overrideMaterial).toBeInstanceOf(THREE.MeshBasicNodeMaterial);

    pipeline.debugMode = "clay";
    expect(scene.overrideMaterial).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect((scene.overrideMaterial as THREE.MeshStandardMaterial).metalness).toBe(0);

    pipeline.debugMode = "albedo";
    expect(scene.overrideMaterial).toBeNull();
    expect(meshA.material).toBeInstanceOf(THREE.MeshBasicNodeMaterial);
    expect((meshA.material as THREE.MeshBasicNodeMaterial).color.getHex()).toBe(0xcc4422);
    expect(Array.isArray(meshMulti.material)).toBe(true);

    pipeline.debugMode = "roughness";
    expect(meshA.material).toBeInstanceOf(THREE.MeshBasicNodeMaterial);
    expect((meshA.material as THREE.MeshBasicNodeMaterial).color.r).toBeCloseTo(0.35, 5);

    pipeline.debugMode = "off";
    expect(pipeline.debugMode).toBe("off");
    expect(scene.overrideMaterial).toBeNull();
    expect(meshA.material).toBe(matA);
    expect(meshMulti.material).toEqual([matA, matB]);

    expect(() => {
      pipeline.debugMode = "wireframe" as LookdevDebugMode;
    }).toThrow(/Unknown lookdev debug mode/);

    pipeline.debugMode = "albedo";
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

  test("raw debug views rest AO, glow and lens effects, hide shadow catchers and skies, and bring them back", () => {
    const scene = new THREE.Scene();
    const subjectMat = new THREE.MeshStandardMaterial({ color: 0x88aa44, roughness: 0.4 });
    const subjectMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), subjectMat);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.5 });
    const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), shadowMat);
    const skyMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(50, 8, 6), skyMat);
    scene.add(subjectMesh, shadowCatcher, skyDome);

    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const pipeline = new PostPipeline(stillRenderer(), scene, cam, {
      profile: "photoreal",
      opticalFinish: { fovDeg: 28, vignette: 0.18, grain: 0.008 },
      vignette: { offset: 0.3, darkness: 0.4 },
      ao: { aoRadius: 0.5, distanceFalloff: 0.8, intensity: 1.5 },
      smaa: false,
      dof: false,
      bloom: { intensity: 0.2 },
    });

    const { ao, bloom, vignette, opticalFinish } = pipeline;
    const polish = [ao!, bloom!, vignette!, opticalFinish!];
    const awake = () => polish.map((part) => part.active);
    const all = [true, true, true, true];
    const none = [false, false, false, false];
    expect(opticalFinish!.fovDeg).toBe(28);
    expect(awake()).toEqual(all);

    pipeline.debugMode = "normals";
    expect(awake()).toEqual(none);
    expect(shadowCatcher.visible).toBe(false);
    expect(skyDome.visible).toBe(false);
    expect(subjectMesh.visible).toBe(true);

    pipeline.debugMode = "albedo";
    expect(shadowCatcher.visible).toBe(true);
    expect(skyDome.visible).toBe(true);
    expect(shadowCatcher.material).toBe(shadowMat);
    expect(skyDome.material).toBe(skyMat);
    expect(subjectMesh.material).toBeInstanceOf(THREE.MeshBasicNodeMaterial);

    pipeline.debugMode = "roughness";
    expect(shadowCatcher.material).toBe(shadowMat);
    expect(skyDome.material).toBe(skyMat);
    expect(awake()).toEqual(none);

    pipeline.debugMode = "clay";
    expect(awake()).toEqual(all);
    expect(shadowCatcher.visible).toBe(false);
    expect(skyDome.visible).toBe(false);

    pipeline.debugMode = "off";
    expect(shadowCatcher.visible).toBe(true);
    expect(skyDome.visible).toBe(true);
    expect(awake()).toEqual(all);

    pipeline.debugMode = "normals";
    pipeline.dispose();
    expect(shadowCatcher.visible).toBe(true);
    expect(skyDome.visible).toBe(true);
    expect(scene.overrideMaterial).toBeNull();

    subjectMesh.geometry.dispose();
    subjectMat.dispose();
    shadowCatcher.geometry.dispose();
    shadowMat.dispose();
    skyDome.geometry.dispose();
    skyMat.dispose();
  });
});
