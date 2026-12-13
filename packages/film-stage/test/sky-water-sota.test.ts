import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  createCelestialDisc,
  createCloudLayer,
  createPhysicalSkyDome,
  createVolumetricCloudDome,
  PHYSICAL_SKY_PRESET_IDS,
  PHYSICAL_SKY_PRESETS,
  type PhysicalSkyPresetId,
  VOLUMETRIC_CLOUD_PRESET_IDS,
  VOLUMETRIC_CLOUD_PRESETS,
  type VolumetricCloudPresetId,
} from "../src/sky";
import {
  ANALYTIC_WATER_PRESET_IDS,
  ANALYTIC_WATER_PRESETS,
  type AnalyticWaterPresetName,
  createAnalyticWater,
  createCausticsPlane,
  createFlame,
  createWetGround,
} from "../src/surfaces";

function expectDisposedOnce(targets: THREE.EventDispatcher[], dispose: () => void) {
  const counts = targets.map(() => 0);
  targets.forEach((t, i) => t.addEventListener("dispose", () => counts[i]++));
  dispose();
  dispose();
  expect(counts).toEqual(targets.map(() => 1));
}

function expectGlsl3LinearHdrZeroSampler(mat: THREE.ShaderMaterial) {
  expect(mat.glslVersion).toBe(THREE.GLSL3);
  const src = `${mat.vertexShader}\n${mat.fragmentShader}`;
  expect(src).not.toContain("#include <tonemapping_fragment>");
  expect(src).not.toContain("#include <colorspace_fragment>");
  expect(src).not.toContain("tonemapAgX");
  expect(src).not.toContain("linearToSrgb");
  expect(src).not.toContain("sin(dot(");
  expect(src).not.toMatch(/\bsampler(?:2D|3D|Cube)\b/);
  expect(mat.fragmentShader).toContain("out vec4 fragColor");
}

describe("createAnalyticWater", () => {
  test("instantiates all 7 presets with GLSL3 zero-sampler HDR shaders and physical water terms", () => {
    expect(ANALYTIC_WATER_PRESET_IDS).toEqual([
      "ocean",
      "coastal",
      "lake",
      "river",
      "pool",
      "dark-sea",
      "tropical",
    ]);

    for (const id of ANALYTIC_WATER_PRESET_IDS) {
      const w = createAnalyticWater({ preset: id });
      expectGlsl3LinearHdrZeroSampler(w.material);
      expect(w.mesh.rotation.x).toBeCloseTo(-Math.PI / 2, 6);
      expect(w.uniforms.uDepth.value).toBeCloseTo(ANALYTIC_WATER_PRESETS[id].depth, 6);
      expect(w.uniforms.uSunDir.value.length()).toBeCloseTo(1, 5);
      expect(w.material.fragmentShader).toContain("waterDispersion");
      expect(w.material.fragmentShader).toContain("waterWaveD");
      expect(w.material.fragmentShader).toContain("fresnelDielectric");
      expect(w.material.fragmentShader).toContain("beerTransmittance");
      expect(w.material.fragmentShader).toContain("fwidth(vWorldPos.xz)");
      w.dispose();
    }
  });

  test("supports displacement segments, shore contact, lighting sync, seek-invariance, NaN guards, and idempotent disposal", () => {
    const scene = new THREE.Scene();
    const water = createAnalyticWater({
      preset: "coastal",
      size: [80, 60],
      y: 0.5,
      displace: true,
      segments: 32,
      shoreY: 0.2,
      shoreDepth: 0.65,
      extinction: [0.5, 0.12, 0.06],
      opacity: 0.92,
      doubleSide: true,
    });
    scene.add(water.mesh);

    expect(water.mesh.geometry.parameters.widthSegments).toBe(32);
    expect(water.mesh.geometry.parameters.heightSegments).toBe(32);
    expect(water.uniforms.uDisplace.value).toBe(1);
    expect(water.uniforms.uHasShore.value).toBe(1);
    expect(water.uniforms.uShoreY.value).toBeCloseTo(0.2, 6);
    expect(water.material.transparent).toBe(true);
    expect(water.material.depthWrite).toBe(false);
    expect(water.material.side).toBe(THREE.DoubleSide);

    water.setSun([3, 4, 0], "#ffddaa", 4.5);
    expect(water.uniforms.uSunDir.value.length()).toBeCloseTo(1, 5);
    expect(water.uniforms.uSunDir.value.x).toBeCloseTo(0.6, 5);
    expect(water.uniforms.uSunColor.value.getHexString()).toBe("ffddaa");
    expect(water.uniforms.uSunIntensity.value).toBe(4.5);

    water.setSun([0, 0, 0], undefined, -5);
    expect(water.uniforms.uSunDir.value.length()).toBeCloseTo(1, 5);
    expect(water.uniforms.uSunIntensity.value).toBe(0);

    water.setSky("#112244", "#aabbcc");
    expect(water.uniforms.uSkyZenith.value.getHexString()).toBe("112244");
    expect(water.uniforms.uSkyHorizon.value.getHexString()).toBe("aabbcc");

    water.update(2);
    const snap = water.uniforms.uTime.value;
    water.update(15);
    expect(water.uniforms.uTime.value).toBe(15);
    water.update(2);
    expect(water.uniforms.uTime.value).toBe(snap);
    water.update(Number.NaN);
    expect(water.uniforms.uTime.value).toBe(0);

    expectDisposedOnce([water.mesh.geometry, water.material], water.dispose);
    expect(scene.children).not.toContain(water.mesh);
  });

  test("rejects invalid presets and clamps NaN/out-of-range options", () => {
    for (const bad of ["bogus", "toString"] as const) {
      expect(() => createAnalyticWater({ preset: bad as AnalyticWaterPresetName })).toThrow(
        /Unknown analytic water preset/,
      );
    }

    const clamped = createAnalyticWater({
      depth: Number.NaN,
      swellLength: -10,
      swellHeight: -3,
      chop: 5,
      waveCount: 99,
      roughness: Number.POSITIVE_INFINITY,
      foamAmount: -1,
      sunDir: [Number.NaN, 1, 0],
      extinction: [-1, Number.NaN, 0.2],
    });
    expect(clamped.uniforms.uDepth.value).toBeGreaterThan(0);
    expect(clamped.uniforms.uSwellLength.value).toBeGreaterThan(0);
    expect(clamped.uniforms.uSwellHeight.value).toBe(0);
    expect(clamped.uniforms.uChop.value).toBeLessThanOrEqual(0.95);
    expect(clamped.uniforms.uWaveCount.value).toBe(12);
    expect(Number.isFinite(clamped.uniforms.uRoughness.value)).toBe(true);
    expect(clamped.uniforms.uFoamAmount.value).toBe(0);
    expect(clamped.uniforms.uSunDir.value.length()).toBeCloseTo(1, 5);
    expect(clamped.uniforms.uExtinction.value.x).toBe(0);
    expect(Number.isFinite(clamped.uniforms.uExtinction.value.y)).toBe(true);
    clamped.dispose();
  });
});

describe("createPhysicalSkyDome", () => {
  test("instantiates all 8 presets with GLSL3 Rayleigh/Mie scattering, sun disk, and BackSide depth contract", () => {
    expect(PHYSICAL_SKY_PRESET_IDS).toEqual([
      "daylight",
      "golden-hour",
      "dawn",
      "dusk",
      "overcast",
      "high-altitude",
      "hazy-sunset",
      "night",
    ]);

    for (const id of PHYSICAL_SKY_PRESET_IDS) {
      const sky = createPhysicalSkyDome({ preset: id });
      expectGlsl3LinearHdrZeroSampler(sky.material);
      expect(sky.material.side).toBe(THREE.BackSide);
      expect(sky.material.depthWrite).toBe(false);
      expect(sky.mesh.renderOrder).toBeLessThan(0);
      expect(sky.uniforms.uTurbidity.value).toBeCloseTo(PHYSICAL_SKY_PRESETS[id].turbidity, 6);
      expect(sky.uniforms.uSunDir.value.length()).toBeCloseTo(1, 5);
      expect(sky.material.fragmentShader).toContain("atmosphereSky");
      expect(sky.material.fragmentShader).toContain("phaseCornetteShanks");
      expect(sky.material.fragmentShader).toContain("sunDisk");
      expect(sky.material.fragmentShader).toContain("pcgStarfield");
      sky.dispose();
    }
  });

  test("supports set(), syncWithSun(), parented follow(), NaN clamping, error guards, and idempotent disposal", () => {
    const scene = new THREE.Scene();
    const sky = createPhysicalSkyDome({ preset: "golden-hour", radius: 520 });
    scene.add(sky.mesh);

    sky.set({
      turbidity: 2.4,
      rayleigh: 1.3,
      mie: 1.8,
      mieG: 0.99,
      exposure: 0.72,
      sunIntensity: 24,
      overcast: 1.5,
      starIntensity: -2,
    });
    expect(sky.uniforms.uTurbidity.value).toBeCloseTo(2.4, 6);
    expect(sky.uniforms.uRayleigh.value).toBeCloseTo(1.3, 6);
    expect(sky.uniforms.uMie.value).toBeCloseTo(1.8, 6);
    expect(sky.uniforms.uMieG.value).toBeCloseTo(0.98, 6);
    expect(sky.uniforms.uExposure.value).toBeCloseTo(0.72, 6);
    expect(sky.uniforms.uSunIntensity.value).toBeCloseTo(24, 6);
    expect(sky.uniforms.uOvercast.value).toBe(1);
    expect(sky.uniforms.uStarIntensity.value).toBe(0);

    sky.syncWithSun([0, 3, -4], "#ffe8cc");
    expect(sky.uniforms.uSunDir.value.y).toBeCloseTo(0.6, 5);
    expect(sky.uniforms.uSunDir.value.z).toBeCloseTo(-0.8, 5);
    expect(sky.uniforms.uSunColor.value.getHexString()).toBe("ffe8cc");

    sky.set({ sunDir: [Number.NaN, 0, 0], turbidity: Number.NaN, exposure: Number.NaN });
    expect(sky.uniforms.uSunDir.value.length()).toBeCloseTo(1, 5);
    expect(sky.uniforms.uTurbidity.value).toBeCloseTo(2.4, 6);
    expect(sky.uniforms.uExposure.value).toBeCloseTo(0.72, 6);

    const rig = new THREE.Group();
    rig.position.set(12, 4, -8);
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(-2, 1, 3);
    rig.add(cam);
    scene.add(rig);
    sky.follow(cam);
    expect(sky.mesh.position.toArray()).toEqual([10, 5, -5]);

    expectDisposedOnce([sky.mesh.geometry, sky.material], sky.dispose);
    expect(scene.children).not.toContain(sky.mesh);

    for (const bad of ["mars", "toString"] as const) {
      expect(() => createPhysicalSkyDome({ preset: bad as PhysicalSkyPresetId })).toThrow(
        /Unknown physical sky preset/,
      );
    }
  });
});

describe("createVolumetricCloudDome", () => {
  test("instantiates all 6 presets with GLSL3 volumetric raymarching, dual-lobe HG, and Beer-Powder shading", () => {
    expect(VOLUMETRIC_CLOUD_PRESET_IDS).toEqual([
      "cumulus",
      "golden-cumulus",
      "overcast-deck",
      "storm-front",
      "wispy-cirrus",
      "sunset-scattered",
    ]);

    for (const id of VOLUMETRIC_CLOUD_PRESET_IDS) {
      const clouds = createVolumetricCloudDome({ preset: id });
      expectGlsl3LinearHdrZeroSampler(clouds.material);
      expect(clouds.material.side).toBe(THREE.BackSide);
      expect(clouds.material.transparent).toBe(true);
      expect(clouds.material.depthWrite).toBe(false);
      expect(clouds.uniforms.uCoverage.value).toBeCloseTo(
        VOLUMETRIC_CLOUD_PRESETS[id].coverage,
        6,
      );
      expect(clouds.material.fragmentShader).toContain("dualLobePhase");
      expect(clouds.material.fragmentShader).toContain("beerPowder");
      expect(clouds.material.fragmentShader).toContain("volumeStep");
      expect(clouds.material.fragmentShader).toContain("fbmVolumeLod");
      clouds.dispose();
    }
  });

  test("enforces quality budgets, seek-invariance, set(), syncWithSun(), follow(), NaN guards, and disposal", () => {
    const scene = new THREE.Scene();
    const fast = createVolumetricCloudDome({ preset: "cumulus", quality: 1 });
    const balanced = createVolumetricCloudDome({ preset: "cumulus", quality: 2 });
    const detailed = createVolumetricCloudDome({ preset: "cumulus", quality: 3 });

    expect(fast.uniforms.uSteps.value).toBeLessThan(balanced.uniforms.uSteps.value);
    expect(balanced.uniforms.uSteps.value).toBeLessThan(detailed.uniforms.uSteps.value);
    expect(fast.uniforms.uLightSteps.value).toBeLessThan(detailed.uniforms.uLightSteps.value);
    fast.dispose();
    detailed.dispose();

    scene.add(balanced.mesh);
    balanced.update(2);
    const snapT = balanced.uniforms.uTime.value;
    balanced.update(15);
    expect(balanced.uniforms.uTime.value).toBe(15);
    balanced.update(2);
    expect(balanced.uniforms.uTime.value).toBe(snapT);
    balanced.update(Number.NaN);
    expect(balanced.uniforms.uTime.value).toBe(0);

    balanced.set({
      coverage: 1.4,
      density: -3,
      cloudBase: 3.0,
      cloudTop: 2.0,
      quality: 3,
      wind: [0.1, -0.05],
    });
    expect(balanced.uniforms.uCoverage.value).toBe(1);
    expect(balanced.uniforms.uDensity.value).toBe(0);
    expect(balanced.uniforms.uCloudTop.value).toBeGreaterThan(balanced.uniforms.uCloudBase.value);
    expect(balanced.uniforms.uSteps.value).toBe(72);
    expect(balanced.uniforms.uWind.value.toArray()).toEqual([0.1, -0.05]);

    balanced.syncWithSun([-3, 4, 0], "#ffaa66");
    expect(balanced.uniforms.uSunDir.value.x).toBeCloseTo(-0.6, 5);
    expect(balanced.uniforms.uSunColor.value.getHexString()).toBe("ffaa66");

    const cam = new THREE.PerspectiveCamera();
    cam.position.set(4, 9, -12);
    balanced.follow(cam);
    expect(balanced.mesh.position.toArray()).toEqual([4, 9, -12]);

    expectDisposedOnce([balanced.mesh.geometry, balanced.material], balanced.dispose);
    expect(scene.children).not.toContain(balanced.mesh);

    for (const bad of ["bogus", "toString"] as const) {
      expect(() => createVolumetricCloudDome({ preset: bad as VolumetricCloudPresetId })).toThrow(
        /Unknown volumetric cloud preset/,
      );
    }
  });
});

describe("SOTA shader polish across wet ground, caustics, flame, clouds, and lunar disc", () => {
  test("eliminates sin(dot()) hashes and uses physical dielectric Fresnel, filtered causticLace, and blackbody flame", () => {
    const wet = createWetGround({ res: 64 });
    const wetMat = wet.mesh.material as THREE.ShaderMaterial;
    expect(wetMat.fragmentShader).not.toContain("sin(dot(");
    expect(wetMat.fragmentShader).toContain("fresnelDielectric(view.y, 1.0, 1.333)");
    wet.dispose();

    const caustics = createCausticsPlane({ scale: 12, sharpness: 4 });
    expectGlsl3LinearHdrZeroSampler(caustics.material);
    expect(caustics.material.fragmentShader).toContain("causticLace");
    expect(caustics.material.fragmentShader).toContain("fwidth(vUv * uScale)");
    caustics.dispose();

    const defaultFlame = createFlame({ preset: "torch" });
    expectGlsl3LinearHdrZeroSampler(defaultFlame.material);
    expect(defaultFlame.material.fragmentShader).toContain("pcgHash");
    expect(defaultFlame.material.fragmentShader).toContain("blackbody");
    expect(defaultFlame.material.uniforms.uBlackbody.value).toBe(0);
    defaultFlame.dispose();

    const bbFlame = createFlame({ preset: "campfire", blackbody: true });
    expect(bbFlame.material.uniforms.uBlackbody.value).toBe(1);
    bbFlame.dispose();
  });

  test("supports lunar phaseDir terminator on createCelestialDisc and deterministic PCG cloud grids", () => {
    const fullMoon = createCelestialDisc({ kind: "moon" });
    expect(fullMoon.material.fragmentShader).toContain("lunarDiskLight");
    expect((fullMoon.material.uniforms.uHasPhase as { value: number }).value).toBe(0);
    fullMoon.set({ phaseDir: [3, 4, 0] });
    expect((fullMoon.material.uniforms.uHasPhase as { value: number }).value).toBe(1);
    const pDir = (fullMoon.material.uniforms.uPhaseDir as { value: THREE.Vector3 }).value;
    expect(pDir.length()).toBeCloseTo(1, 5);
    expect(pDir.x).toBeCloseTo(0.6, 5);
    fullMoon.dispose();

    const crescent = createCelestialDisc({ kind: "moon", phaseDir: [-1, 0.2, -0.4] });
    expect((crescent.material.uniforms.uHasPhase as { value: number }).value).toBe(1);
    expect(
      (crescent.material.uniforms.uPhaseDir as { value: THREE.Vector3 }).value.length(),
    ).toBeCloseTo(1, 5);
    crescent.dispose();

    const c1 = createCloudLayer({ gridSize: 12, coverage: 0.4, seed: 7 });
    const c2 = createCloudLayer({ gridSize: 12, coverage: 0.4, seed: 7 });
    const c3 = createCloudLayer({ gridSize: 12, coverage: 0.4, seed: 99 });
    expect(Array.from(c1.mesh.geometry.getAttribute("position").array)).toEqual(
      Array.from(c2.mesh.geometry.getAttribute("position").array),
    );
    expect(Array.from(c1.mesh.geometry.getAttribute("position").array)).not.toEqual(
      Array.from(c3.mesh.geometry.getAttribute("position").array),
    );
    c1.dispose();
    c2.dispose();
    c3.dispose();
  });

  test("guards specularGGX half-vector, pow(0) UB, and calibrates physical sky lower-hemisphere bounce", () => {
    const water = createAnalyticWater({ preset: "ocean" });
    expect(water.material.fragmentShader).not.toContain("normalize(v + l)");
    expect(water.material.fragmentShader).toContain("if (hl <= 1e-5) return 0.0;");
    expect(water.material.fragmentShader).toContain("pow(max(clamp(dot(-v, sunDir), 0.0, 1.0), 1e-5), 4.0)");
    water.dispose();

    const daySky = createPhysicalSkyDome({ preset: "daylight" });
    expect(daySky.material.fragmentShader).toContain("pow(vec3(max(muLimb, 1e-5))");
    expect(daySky.material.fragmentShader).toContain("vec3 skyBounce = atmosphereSky(");
    expect(daySky.uniforms.uGroundAlbedo.value.r).toBeGreaterThan(0.1);
    daySky.dispose();

    const dawnSky = createPhysicalSkyDome({ preset: "dawn" });
    expect(dawnSky.uniforms.uGroundAlbedo.value.r).toBeGreaterThan(0.05);
    dawnSky.dispose();

    const nightSky = createPhysicalSkyDome({ preset: "night" });
    expect(nightSky.uniforms.uGroundAlbedo.value.r).toBeLessThan(0.02);
    nightSky.dispose();
  });
});
