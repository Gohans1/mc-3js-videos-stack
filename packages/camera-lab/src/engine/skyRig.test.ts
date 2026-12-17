import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { AssetsStageController } from "../assets/AssetsStageController";
import { LightingRig } from "./lighting";
import {
  clampExposure,
  clampSunElevation,
  DEFAULT_SKY_PRESET,
  defaultSkyStateForPreset,
  evaluateSkyLighting,
  EXPOSURE_RANGE,
  isSkyPresetId,
  loadSkyState,
  MAX_PMREM_CACHE,
  normalizeSunAzimuth,
  pmremCacheKeyForSky,
  resolveInitialSkyState,
  resolveSkyState,
  saveSkyState,
  serializeSkyManifest,
  SKY_DOME_FRAG,
  SKY_DOME_VERT,
  SKY_PRESET_IDS,
  SKY_PRESET_LIST,
  SKY_PRESETS,
  SKY_STORAGE_KEY,
  SkyRig,
  SUN_AZIMUTH_RANGE,
  SUN_ELEVATION_RANGE,
  sunDirectionFromAngles,
} from "./skyRig";

describe("Sky & Time-of-Day presets and math", () => {
  const globalAny = globalThis as unknown as { localStorage?: Storage };
  const originalStorage = globalAny.localStorage;

  afterEach(() => {
    if (originalStorage === undefined) {
      delete globalAny.localStorage;
    } else {
      globalAny.localStorage = originalStorage;
    }
  });

  test("defines all 8 presets with morning default and valid calibrated ranges", () => {
    expect(DEFAULT_SKY_PRESET).toBe("morning");
    expect(SKY_PRESET_IDS).toEqual([
      "morning",
      "dawn",
      "noon",
      "golden",
      "sunset",
      "twilight",
      "night",
      "studio",
    ]);
    expect(SKY_PRESET_LIST.length).toBe(8);

    for (const preset of SKY_PRESET_LIST) {
      expect(isSkyPresetId(preset.id)).toBe(true);
      expect(preset.sunAzimuth).toBeGreaterThanOrEqual(SUN_AZIMUTH_RANGE.min);
      expect(preset.sunAzimuth).toBeLessThanOrEqual(SUN_AZIMUTH_RANGE.max);
      expect(preset.sunElevation).toBeGreaterThanOrEqual(SUN_ELEVATION_RANGE.min);
      expect(preset.sunElevation).toBeLessThanOrEqual(SUN_ELEVATION_RANGE.max);
      expect(preset.exposure).toBeGreaterThanOrEqual(EXPOSURE_RANGE.min);
      expect(preset.exposure).toBeLessThanOrEqual(EXPOSURE_RANGE.max);
      expect(preset.lighting.keyIntensity).toBeGreaterThan(0);
      expect(preset.lighting.fogFar).toBeGreaterThan(preset.lighting.fogNear);
      expect(preset.isStudio).toBe(preset.id === "studio");
    }

    expect(isSkyPresetId("unknown")).toBe(false);
    expect(isSkyPresetId(null)).toBe(false);

    const manifest = serializeSkyManifest();
    expect(manifest.defaultPreset).toBe("morning");
    expect(manifest.presets.length).toBe(8);
  });

  test("normalizes azimuth, clamps elevation and exposure, and guards non-finite values", () => {
    expect(normalizeSunAzimuth(0)).toBe(0);
    expect(normalizeSunAzimuth(360)).toBe(0);
    expect(normalizeSunAzimuth(-45)).toBe(315);
    expect(normalizeSunAzimuth(725)).toBe(5);
    expect(normalizeSunAzimuth(Number.NaN)).toBe(SKY_PRESETS.morning.sunAzimuth);

    expect(clampSunElevation(-40)).toBe(SUN_ELEVATION_RANGE.min);
    expect(clampSunElevation(95)).toBe(SUN_ELEVATION_RANGE.max);
    expect(clampSunElevation(22.44)).toBe(22.4);
    expect(clampSunElevation(Number.POSITIVE_INFINITY)).toBe(SKY_PRESETS.morning.sunElevation);

    expect(clampExposure(0.1)).toBe(EXPOSURE_RANGE.min);
    expect(clampExposure(4.5)).toBe(EXPOSURE_RANGE.max);
    expect(clampExposure(1.256)).toBe(1.26);
    expect(clampExposure(Number.NaN)).toBe(SKY_PRESETS.morning.exposure);

    const resolved = resolveSkyState({
      skyPreset: "golden",
      sunAzimuth: -90,
      sunElevation: 120,
      exposure: 0.2,
    });
    expect(resolved).toEqual({
      skyPreset: "golden",
      sunAzimuth: 270,
      sunElevation: 88,
      exposure: 0.5,
    });
  });

  test("maps spherical sun angles to unit 3D direction vectors accurately", () => {
    const zenith = sunDirectionFromAngles(0, 88);
    expect(zenith.length()).toBeCloseTo(1, 6);
    expect(zenith.y).toBeGreaterThan(0.999);

    const southHorizon = sunDirectionFromAngles(0, 0);
    expect(southHorizon.x).toBeCloseTo(0, 6);
    expect(southHorizon.y).toBeCloseTo(0, 6);
    expect(southHorizon.z).toBeCloseTo(1, 6);

    const eastHorizon = sunDirectionFromAngles(90, 0);
    expect(eastHorizon.x).toBeCloseTo(1, 6);
    expect(eastHorizon.z).toBeCloseTo(0, 6);

    const belowHorizon = sunDirectionFromAngles(180, -10);
    expect(belowHorizon.y).toBeLessThan(0);
    expect(belowHorizon.length()).toBeCloseTo(1, 6);
  });

  test("evaluates continuous day-to-night atmosphere transitions and studio isolation", () => {
    const noon = evaluateSkyLighting(defaultSkyStateForPreset("noon"));
    const morning = evaluateSkyLighting(defaultSkyStateForPreset("morning"));
    const golden = evaluateSkyLighting(defaultSkyStateForPreset("golden"));
    const sunset = evaluateSkyLighting(defaultSkyStateForPreset("sunset"));
    const twilight = evaluateSkyLighting(defaultSkyStateForPreset("twilight"));
    const night = evaluateSkyLighting(defaultSkyStateForPreset("night"));
    const studio = evaluateSkyLighting(defaultSkyStateForPreset("studio"));

    expect(noon.isStudio).toBe(false);
    expect(noon.dominantLight).toBe("sun");
    expect(noon.keyIntensity).toBeGreaterThan(morning.keyIntensity);
    expect(noon.dome.starIntensity).toBe(0);
    expect(noon.dome.moonIntensity).toBe(0);

    expect(golden.keyColor.r).toBeGreaterThan(golden.keyColor.b);
    expect(sunset.keyColor.r).toBeGreaterThan(sunset.keyColor.b * 1.6);
    expect(sunset.keyDir.y).toBeGreaterThan(0.05);

    expect(twilight.dominantLight).toBe("moon");
    expect(twilight.dome.starIntensity).toBeGreaterThan(0.3);
    expect(twilight.dome.moonIntensity).toBeGreaterThan(0.5);
    expect(twilight.keyDir.y).toBeGreaterThan(0.35);

    expect(night.dominantLight).toBe("moon");
    expect(night.dome.starIntensity).toBeGreaterThan(1.0);
    expect(night.dome.moonIntensity).toBeGreaterThan(1.0);
    expect(night.keyColor.b).toBeGreaterThan(night.keyColor.r);

    const draggedToNight = evaluateSkyLighting({
      skyPreset: "morning",
      sunAzimuth: 90,
      sunElevation: -9,
      exposure: 1.1,
    });
    expect(draggedToNight.dominantLight).toBe("moon");
    expect(draggedToNight.dome.starIntensity).toBeGreaterThan(0.9);
    expect(draggedToNight.dome.moonIntensity).toBeGreaterThan(0.8);
    expect(draggedToNight.moonDir.x).toBeLessThan(-0.5);

    expect(studio.isStudio).toBe(true);
    expect(studio.dome.domeExposure).toBe(0);
    expect(studio.fogNear).toBe(16);
    expect(studio.fogFar).toBe(44);
  });

  test("persists and recovers sky state cleanly in localStorage with URL precedence", () => {
    const store = new Map<string, string>();
    globalAny.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    } as unknown as Storage;

    expect(loadSkyState()).toEqual(defaultSkyStateForPreset("morning"));

    saveSkyState({
      skyPreset: "sunset",
      sunAzimuth: 240,
      sunElevation: 5,
      exposure: 1.2,
    });
    expect(loadSkyState()).toEqual({
      skyPreset: "sunset",
      sunAzimuth: 240,
      sunElevation: 5,
      exposure: 1.2,
    });

    const urlOverride = resolveInitialSkyState({ skyPreset: "night" });
    expect(urlOverride).toEqual(defaultSkyStateForPreset("night"));

    const partialUrl = resolveInitialSkyState({ sunAzimuth: 110 });
    expect(partialUrl).toEqual({
      skyPreset: "sunset",
      sunAzimuth: 110,
      sunElevation: 5,
      exposure: 1.2,
    });

    store.set(SKY_STORAGE_KEY, "{invalid json");
    expect(loadSkyState()).toEqual(defaultSkyStateForPreset("morning"));
  });

  test("SkyRig configures camera-centered fog-free dome, quantizes PMREM cache keys, and disposes cleanly", () => {
    const scene = new THREE.Scene();
    const rig = new SkyRig(null, scene);

    expect(scene.children).toContain(rig.domeMesh);
    expect(rig.domeMesh.frustumCulled).toBe(false);
    expect(rig.domeMesh.renderOrder).toBeGreaterThan(0);
    expect(rig.domeMesh.material.side).toBe(THREE.BackSide);
    expect(rig.domeMesh.material.depthWrite).toBe(false);
    expect(rig.domeMesh.material.depthTest).toBe(true);
    expect(rig.domeMesh.material.depthFunc).toBe(THREE.LessEqualDepth);
    expect(rig.domeMesh.material.fog).toBe(false);
    expect(rig.domeMesh.material.toneMapped).toBe(true);
    expect(SKY_DOME_VERT).toContain("mat4(mat3(viewMatrix))");
    expect(SKY_DOME_VERT).toContain("p.xyww");
    expect(SKY_DOME_FRAG).toContain("TONE_MAPPING");
    expect(SKY_DOME_FRAG).toContain("linearToOutputTexel");

    rig.apply(defaultSkyStateForPreset("golden"));
    expect(rig.domeMesh.visible).toBe(true);
    expect(rig.uniforms.uSunDir.value.length()).toBeCloseTo(1, 5);
    expect(scene.environmentIntensity).toBeCloseTo(SKY_PRESETS.golden.lighting.envIntensity, 4);

    rig.apply(defaultSkyStateForPreset("studio"));
    expect(rig.domeMesh.visible).toBe(false);
    expect(scene.environmentIntensity).toBeCloseTo(SKY_PRESETS.studio.lighting.envIntensity, 4);

    expect(pmremCacheKeyForSky(defaultSkyStateForPreset("studio"))).toBe("studio");
    expect(pmremCacheKeyForSky({ skyPreset: "morning", sunAzimuth: 44, sunElevation: 39, exposure: 1 })).toBe(
      pmremCacheKeyForSky({ skyPreset: "morning", sunAzimuth: 41, sunElevation: 38, exposure: 1.5 }),
    );
    expect(pmremCacheKeyForSky({ skyPreset: "morning", sunAzimuth: 180, sunElevation: 38, exposure: 1 })).not.toBe(
      pmremCacheKeyForSky({ skyPreset: "morning", sunAzimuth: 42, sunElevation: 38, exposure: 1 }),
    );

    rig.dispose();
    expect(scene.children).not.toContain(rig.domeMesh);
    expect(rig.getCacheSize()).toBe(0);
  });

  test("AssetsStageController syncSkyLighting rotates key light around bounds and restores latest sky on unmount", async () => {
    const ctrl = new AssetsStageController();
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xc6dceb, 28, 115);

    const keyLight = new THREE.DirectionalLight(0xfff4e2, 3.1);
    keyLight.position.set(4, 6, 5);
    keyLight.target.position.set(0, 1, 0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -6.5;
    keyLight.shadow.camera.right = 6.5;
    keyLight.shadow.camera.top = 6.5;
    keyLight.shadow.camera.bottom = -4.5;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 26;
    scene.add(keyLight, keyLight.target);

    let shadowInvalidations = 0;
    const noop = (): void => {};
    const mockCanvas = {
      style: {},
      ownerDocument: { addEventListener: noop, removeEventListener: noop },
      addEventListener: noop,
      removeEventListener: noop,
      getRootNode: () => ({ addEventListener: noop, removeEventListener: noop }),
      setPointerCapture: noop,
      releasePointerCapture: noop,
      clientWidth: 1280,
      clientHeight: 720,
    } as unknown as HTMLCanvasElement;

    ctrl.mount({
      scene,
      canvas: mockCanvas,
      theme: "dark",
      markDirty: noop,
      setStudioFloorVisible: noop,
      invalidateShadow: () => {
        shadowInvalidations += 1;
      },
    });
    await ctrl.loadAsset("cloth-draped-tablecloth");

    const beforeDir = new THREE.Vector3()
      .subVectors(keyLight.position, keyLight.target.position)
      .normalize();
    const newDir = sunDirectionFromAngles(252, 12);
    const newDefaultPos = newDir.clone().multiplyScalar(9.2).add(new THREE.Vector3(0, 1, 0));

    const prevInvalidations = shadowInvalidations;
    ctrl.syncSkyLighting(newDir, newDefaultPos, 22, 90);
    expect(shadowInvalidations).toBeGreaterThan(prevInvalidations);

    const afterDir = new THREE.Vector3()
      .subVectors(keyLight.position, keyLight.target.position)
      .normalize();
    expect(afterDir.distanceTo(newDir)).toBeLessThan(1e-4);
    expect(afterDir.distanceTo(beforeDir)).toBeGreaterThan(0.5);

    ctrl.unmount();
    expect(keyLight.position.distanceTo(newDefaultPos)).toBeLessThan(1e-4);
    expect((scene.fog as THREE.Fog).near).toBe(22);
    expect((scene.fog as THREE.Fog).far).toBe(90);

    ctrl.dispose();
  });

  test("SkyRig caches PMREM targets, evicts LRU beyond capacity, and re-bakes cleanly after context restore", () => {
    const scene = new THREE.Scene();
    const bakedKeys: string[] = [];
    const disposedKeys: string[] = [];

    const rig = new SkyRig(null, scene, {
      bakeEnvironment: (key) => {
        bakedKeys.push(key);
        const rt = new THREE.WebGLRenderTarget(4, 4);
        rt.addEventListener("dispose", () => disposedKeys.push(key));
        return rt;
      },
    });

    rig.apply({ skyPreset: "morning", sunAzimuth: 40, sunElevation: 38, exposure: 1.08 });
    const firstTex = scene.environment;
    expect(firstTex).not.toBeNull();
    expect(bakedKeys.length).toBe(1);

    rig.apply({ skyPreset: "morning", sunAzimuth: 44, sunElevation: 39, exposure: 1.4 });
    expect(scene.environment).toBe(firstTex);
    expect(bakedKeys.length).toBe(1);

    for (let i = 0; i < MAX_PMREM_CACHE + 3; i++) {
      rig.apply({
        skyPreset: i % 2 === 0 ? "morning" : "golden",
        sunAzimuth: (i * 30) % 360,
        sunElevation: 8 + (i % 4) * 16,
        exposure: 1.1,
      });
    }
    expect(rig.getCacheSize()).toBe(MAX_PMREM_CACHE);
    expect(disposedKeys.length).toBe(bakedKeys.length - MAX_PMREM_CACHE);

    const envBeforeRestore = scene.environment;
    const activeBakedCount = bakedKeys.length;
    rig.invalidateEnvironment();
    expect(scene.environment).toBeNull();
    expect(rig.getCacheSize()).toBe(0);
    expect(disposedKeys.length).toBe(activeBakedCount);

    rig.apply({ skyPreset: "morning", sunAzimuth: 40, sunElevation: 38, exposure: 1.08 });
    expect(scene.environment).not.toBeNull();
    expect(scene.environment).not.toBe(envBeforeRestore);
    expect(bakedKeys.length).toBe(activeBakedCount + 1);

    rig.dispose();
    expect(scene.environment).toBeNull();
    expect(rig.getCacheSize()).toBe(0);
    expect(disposedKeys.length).toBe(bakedKeys.length);
  });

  test("LightingRig isolates camera overrides to studio, recovers IBL on context restore, and disposes cleanly", () => {
    const scene = new THREE.Scene();
    const renderer = { toneMappingExposure: 1.0 } as unknown as THREE.WebGLRenderer;
    let bakeCalls = 0;
    let disposeCalls = 0;

    const rig = new LightingRig(renderer, scene, "dark", defaultSkyStateForPreset("golden"), false, {
      bakeEnvironment: () => {
        bakeCalls += 1;
        const rt = new THREE.WebGLRenderTarget(4, 4);
        rt.addEventListener("dispose", () => {
          disposeCalls += 1;
        });
        return rt;
      },
    });

    const keyLight = scene.children.find(
      (c): c is THREE.DirectionalLight => c instanceof THREE.DirectionalLight && c.castShadow,
    )!;
    expect(keyLight).toBeDefined();
    expect(renderer.toneMappingExposure).toBeCloseTo(SKY_PRESETS.golden.exposure, 3);
    expect(bakeCalls).toBe(1);

    const goldenIntensity = keyLight.intensity;
    const goldenColorHex = keyLight.color.getHex();
    expect(
      rig.applyLightingOverride({
        keyAzimuthDeg: 180,
        keyElevationDeg: 70,
        keyIntensity: 0.4,
        kelvin: 2200,
      }),
    ).toBe(false);
    expect(keyLight.intensity).toBeCloseTo(goldenIntensity, 5);
    expect(keyLight.color.getHex()).toBe(goldenColorHex);

    const prevEnv = scene.environment;
    rig.handleContextRestored();
    expect(disposeCalls).toBe(1);
    expect(bakeCalls).toBe(2);
    expect(scene.environment).not.toBe(prevEnv);

    rig.setSkyState(defaultSkyStateForPreset("studio"));
    expect(rig.applyLightingOverride({ keyAzimuthDeg: 120, keyElevationDeg: 60, keyIntensity: 4.2 })).toBe(
      true,
    );
    expect(keyLight.intensity).toBeCloseTo(4.2, 5);

    expect(rig.applyLightingOverride(undefined)).toBe(true);
    expect(keyLight.intensity).toBeCloseTo(SKY_PRESETS.studio.lighting.keyIntensity, 5);

    rig.dispose();
    expect(scene.environment).toBeNull();
    expect(scene.children.length).toBe(0);
    expect(disposeCalls).toBe(bakeCalls);
  });
});
