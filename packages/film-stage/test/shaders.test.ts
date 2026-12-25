import { describe, expect, test } from "bun:test";
import * as THREE from "three/webgpu";

import {
  addMaterialHook,
  getMaterialHookUniforms,
  hasMaterialHook,
  type HookUniform,
  listMaterialHookIds,
  removeMaterialHook,
} from "../src/material-hooks";
import * as library from "../src/shader-functions";
import {
  applyBoxProjectedIBL,
  applyFoliageCutout,
  applyFoliageWind,
  applyHeightFog,
  applyParallaxOcclusion,
  applyPatchyAntiTiling,
  applyProceduralRelief,
  applyRealismDefaults,
  applySpecularAA,
  applyStochasticTiling,
  applySubsurfaceTranslucency,
  applySurfaceDotGrid,
  applySurfaceWeathering,
  applyUnderFurnitureAO,
  applyWaterAbsorption,
  applyWaterCaustics,
  applyWireframeScanReveal,
  type ProceduralReliefMode,
  SSS_PRESET_IDS,
  SSS_PRESETS,
  type SssPresetId,
} from "../src/shaders";

const standard = (options?: THREE.MeshStandardMaterialParameters) =>
  new THREE.MeshStandardMaterial(options);
const uniformsOf = (material: THREE.Material) =>
  getMaterialHookUniforms(material) as Record<string, HookUniform<any>>;
const valuesOf = (material: THREE.Material, ...names: string[]) =>
  names.map((name) => uniformsOf(material)[name]!.value as number);
const texturesIn = (material: THREE.Material) =>
  Object.values(uniformsOf(material)).filter((u) => u.value instanceof THREE.Texture);

describe("WGSL function library", () => {
  test("offers every function the old shader chunks had", () => {
    const names = (part: object) => Object.keys(part);
    expect(names(library.common)).toEqual(
      expect.arrayContaining([
        "fsRot2",
        "fsRemap",
        "fsLinearstep",
        "fsCubicPulse",
        "fsExpImpulse",
        "fsGain",
        "fsParabola",
      ]),
    );
    expect(names(library.hash)).toEqual(
      expect.arrayContaining(["fsPcg2d", "fsPcg3d", "fsHash12", "fsHash22", "fsHash33"]),
    );
    expect(names(library.noise)).toEqual(
      expect.arrayContaining([
        "fsValueNoise2",
        "fsValueNoise3",
        "fsGradientNoise2",
        "fsGradientNoise3",
        "fsGradientNoiseD2",
        "fsGradientNoiseD3",
        "fsFbm2",
        "fsFbm3",
        "fsFbmLod",
        "fsRidgedFbm",
        "fsWarpedFbm",
        "fsVoronoiBorder",
        "fsCurlNoise2",
        "fsCurlNoise3",
      ]),
    );
    expect(names(library.water)).toEqual(
      expect.arrayContaining([
        "fsWaterDispersion",
        "fsWaterWaveD",
        "fsFresnelDielectric",
        "fsBeerTransmittance",
        "fsCausticLace",
      ]),
    );
    expect(names(library.sdf)).toEqual(
      expect.arrayContaining(["fsSmin", "fsSmax", "fsSdBox", "fsSdRoundBox", "fsSdCapsule"]),
    );
    expect(names(library.atmosphere)).toEqual(
      expect.arrayContaining([
        "fsHgPhase",
        "fsDualLobePhase",
        "fsBeerPowder",
        "fsHeightFogOpticalDepth",
      ]),
    );
    expect(names(library.color)).toEqual(
      expect.arrayContaining([
        "fsLinearSrgbToOklab",
        "fsOklabToLinearSrgb",
        "fsMixOklab",
        "fsOklchToLinearSrgb",
        "fsBlackbody",
        "fsLuminance",
        "fsSaturation",
      ]),
    );
    expect(names(library.shading)).toEqual(
      expect.arrayContaining([
        "fsFresnelSchlick",
        "fsWrapDiffuse",
        "fsTranslucency",
        "fsLeafBeerTransmittance",
        "fsRimLight",
      ]),
    );
    expect(names(library.pattern)).toEqual(
      expect.arrayContaining([
        "fsFilteredChecker",
        "fsFilteredGrid",
        "fsFilteredStripes",
        "fsFacadeWindowMask",
        "fsFillAA",
        "fsStrokeAA",
      ]),
    );
    expect(names(library.debug)).toEqual(
      expect.arrayContaining(["fsDebugNormal", "fsDebugIdColor", "fsDebugHeat"]),
    );
  });
});

describe("surface effects as material hooks", () => {
  test("stack on a hook that was there before, once each, and keep the first settings", () => {
    const material = standard();
    material.customProgramCacheKey = () => "base-key";
    addMaterialHook(material, { id: "own", key: "own", nodes: () => ({}) });
    applyWaterAbsorption(material, {
      surfaceY: 1.2,
      fogDensity: 0.12,
      absorptionRgb: [0.08, 0.04, 0.02],
    });
    applyWaterAbsorption(material, { surfaceY: 99 });
    applyUnderFurnitureAO(material, { minX: -1, maxX: 1, minZ: -2, maxZ: 2, height: 0.4 });
    applyPatchyAntiTiling(material, { scale: 0.05 });
    expect(material.customProgramCacheKey()).toBe(
      "base-key:own:water-absorption:under-furniture-ao:patchy-anti-tiling",
    );
    expect(valuesOf(material, "uWaterSurfaceY", "uPatchScale")).toEqual([1.2, 0.05]);
    expect(uniformsOf(material).uUnderFurnBounds!.value.toArray()).toEqual([-1, 1, -2, 2]);
  });

  test("weathering, fog and relief take their numbers, clamp them, and use no texture", () => {
    const material = standard();
    applySurfaceWeathering(material, {
      topCoat: { strength: 0.6 },
      wetBand: { height: 0.4 },
      grime: { strength: 0.25 },
    });
    applyHeightFog(material, {
      baseY: 0.5,
      density: 0.03,
      maxOpacity: 0.85,
      sunDir: [3, 4, 0],
      anisotropy: 1.5,
    });
    applyProceduralRelief(material, { mode: "stone", scale: 14, strength: 0.18 });
    expect(
      valuesOf(
        material,
        "uWeatherTopStrength",
        "uWeatherWetEnabled",
        "uWeatherWetHeight",
        "uWeatherGrimeStrength",
      ),
    ).toEqual([0.6, 1, 0.4, 0.25]);
    expect(
      valuesOf(
        material,
        "uHeightFogBaseY",
        "uHeightFogDensity",
        "uHeightFogMaxOpacity",
        "uHeightFogAnisotropy",
      ),
    ).toEqual([0.5, 0.03, 0.85, 0.95]);
    expect(uniformsOf(material).uHeightFogSunDir!.value.length()).toBeCloseTo(1, 5);
    expect(valuesOf(material, "uReliefScale", "uReliefStrength")).toEqual([14, 0.18]);
    expect(texturesIn(material)).toEqual([]);
    expect(material.customProgramCacheKey()).toContain(":surface-weathering:height-fog");
  });

  test("water F0 alone wets nothing, and capillary numbers arrive as given", () => {
    const soaked = applySurfaceWeathering(standard(), {
      wetBand: { height: 0.3 },
      capillaryDarken: 0.85,
      capillaryRoughness: 0.08,
      waterF0: true,
    });
    expect(
      valuesOf(soaked, "uWeatherCapillaryDarken", "uWeatherCapillaryRoughness", "uWeatherWaterF0"),
    ).toEqual([0.85, 0.08, 1]);
    expect(texturesIn(soaked)).toEqual([]);
    const dry = applySurfaceWeathering(standard(), { waterF0: true });
    expect(valuesOf(dry, "uWeatherWetEnabled", "uWeatherCapillaryDarken")).toEqual([0, 0]);
  });

  test("each relief mode is its own program, and an unknown one is refused", () => {
    const modes: ProceduralReliefMode[] = ["grain", "plaster", "brushed", "stone", "cracks"];
    const keys = modes.map((mode) =>
      applyProceduralRelief(standard(), { mode }).customProgramCacheKey(),
    );
    for (const [i, mode] of modes.entries())
      expect(keys[i]).toContain(`:procedural-relief-${mode}`);
    expect(new Set(keys).size).toBe(5);
    expect(() => applyProceduralRelief(standard(), { mode: "bad" as never })).toThrow(
      /Unknown procedural relief mode/,
    );
  });

  test("stochastic tiling keeps out of hex-tiled materials, also through the realism defaults", () => {
    const tiled = standard();
    applyStochasticTiling(tiled, { scale: 1.5, rotationStrength: 0.85, contrast: 3 });
    applyStochasticTiling(tiled, { scale: 99 });
    expect(valuesOf(tiled, "uStochScale", "uStochRotation", "uStochContrast")).toEqual([
      1.5, 0.85, 3,
    ]);
    expect(
      applyStochasticTiling(standard(), { preserveDetailUv: true }).customProgramCacheKey(),
    ).toContain(":stochastic-tiling-detail");

    const hex = standard({ map: new THREE.Texture() });
    addMaterialHook(hex, { id: "hex-tiling", key: "hex-tiling", nodes: () => ({}) });
    applyStochasticTiling(hex);
    const { touched } = applyRealismDefaults(hex, {
      relief: false,
      stochasticTiling: { scale: 1.2 },
    });
    expect(touched).toBe(0);
    expect(listMaterialHookIds(hex)).toEqual(["hex-tiling"]);
  });

  test("subsurface presets are the four known ones, the first call wins, others are refused", () => {
    expect([...SSS_PRESET_IDS]).toEqual(["skin", "foliage", "wax", "fabric"]);
    const material = standard();
    applySubsurfaceTranslucency(material, { preset: "foliage", strength: 0.9 });
    applySubsurfaceTranslucency(material, { preset: "skin", strength: 0.1 });
    expect(material.customProgramCacheKey()).toContain(":subsurface-translucency");
    expect(valuesOf(material, "uSssStrength", "uSssWrap")).toEqual([0.9, SSS_PRESETS.foliage.wrap]);
    expect(texturesIn(material)).toEqual([]);
    expect(() =>
      applySubsurfaceTranslucency(standard(), { preset: "marble" as SssPresetId }),
    ).toThrow(/Unknown SSS preset/i);
  });

  test("wind and caustics share one clock per material that jumps anywhere and ignores bad time", () => {
    const leaves = standard();
    const wind = applyFoliageWind(leaves, { strength: 0.3, windDir: [3, 4] });
    const windAgain = applyFoliageWind(leaves, { strength: 99 });
    expect(leaves.customProgramCacheKey()).toContain(":foliage-wind-wind");
    expect(valuesOf(leaves, "uWindStrength")).toEqual([0.3]);
    expect(uniformsOf(leaves).uWindDir!.value.length()).toBeCloseTo(1, 5);
    const kelp = standard();
    applyFoliageWind(kelp, { mode: "underwater" });
    expect(kelp.customProgramCacheKey()).toContain(":foliage-wind-underwater");

    const seabed = standard();
    const caustics = applyWaterCaustics(seabed, { surfaceY: 1.5, intensity: 0.75 });
    const causticsAgain = applyWaterCaustics(seabed, { intensity: 99 });
    expect(seabed.customProgramCacheKey()).toContain(":water-caustics");
    expect(valuesOf(seabed, "uCausticsSurfaceY", "uCausticsIntensity")).toEqual([1.5, 0.75]);
    expect(texturesIn(seabed)).toEqual([]);
    const analytic = standard();
    applyWaterCaustics(analytic, { mode: "analytic" });
    expect(analytic.customProgramCacheKey()).toContain(":water-caustics-analytic");

    for (const [material, clock, first, second] of [
      [leaves, "uWindTime", wind, windAgain],
      [seabed, "uCausticsTime", caustics, causticsAgain],
    ] as const) {
      first.update(1.5);
      expect(valuesOf(material, clock)).toEqual([1.5]);
      second.update(7.25);
      expect(valuesOf(material, clock)).toEqual([7.25]);
      first.update(1.5);
      expect(valuesOf(material, clock)).toEqual([1.5]);
      first.update(Number.NaN);
      expect(valuesOf(material, clock)).toEqual([0]);
      first.update(Number.POSITIVE_INFINITY);
      expect(valuesOf(material, clock)).toEqual([0]);
    }
    wind.dispose();
    expect(hasMaterialHook(leaves, "foliage-wind")).toBe(false);
  });

  test("specular anti-aliasing keeps one program for both modes and survives a clone", () => {
    const quartic = applySpecularAA(standard({ roughness: 0.15 }));
    const linear = applySpecularAA(standard({ roughness: 0.15 }), {
      mode: "linear",
      strength: 0.75,
      stabilizeNormals: false,
    });
    expect(quartic.customProgramCacheKey()).toBe(linear.customProgramCacheKey());
    expect(valuesOf(quartic, "uSpecularAaMode", "uSpecularAaStabilize")).toEqual([1, 1]);
    expect(uniformsOf(quartic).uSpecularAaVarianceScale!.value).toBeCloseTo(0.068, 5);
    expect(uniformsOf(quartic).uSpecularAaMaxVariance!.value).toBeCloseTo(0.016, 5);
    expect(
      valuesOf(linear, "uSpecularAaMode", "uSpecularAaStabilize", "uSpecularAaStrength"),
    ).toEqual([0, 0, 0.75]);
    expect(hasMaterialHook(quartic.clone(), "specular-aa")).toBe(true);
    expect(applySurfaceDotGrid(standard(), { cellCount: [16, 16] }).depthWrite).toBe(true);
  });

  test("the hero cutout follows the hero, the screen size and its dither, and comes off", () => {
    const material = standard();
    const cutout = applyFoliageCutout(material, { radius: 0.16, resolution: [1280, 720] });
    cutout.update([0.4, 0.6], 6.5, 1.2, 1920, 1080);
    const { uCutHeroUv, uCutResolution, uCutDepthFeet } = uniformsOf(material);
    expect(uCutHeroUv!.value.x).toBeCloseTo(0.4, 5);
    expect(uCutResolution!.value.y).toBe(1080);
    expect(uCutDepthFeet!.value.x).toBeLessThan(6.5);
    expect(uCutDepthFeet!.value.y).toBeGreaterThan(1.2);
    cutout.dispose();
    expect(hasMaterialHook(material, "foliage-cutout")).toBe(false);
    const bayer = standard();
    applyFoliageCutout(bayer, { dither: "bayer4" });
    expect(valuesOf(bayer, "uCutDitherMode")).toEqual([1]);
  });

  test("parallax from aoMap.a needs that map on the first uv set and adds no height map", () => {
    const pixel = () => new THREE.DataTexture(new Uint8Array([255, 128, 0, 200]), 1, 1);
    const onAo = { heightChannel: "aoMap.a", scale: 0.03 } as const;
    expect(() => applyParallaxOcclusion(standard(), onAo)).toThrow();
    const second = pixel();
    second.channel = 1;
    expect(() => applyParallaxOcclusion(standard({ aoMap: second }), onAo)).toThrow();
    const bark = applyParallaxOcclusion(standard({ aoMap: pixel() }), onAo);
    expect(bark.customProgramCacheKey()).toContain("aomap-alpha");
    expect(uniformsOf(bark)).not.toHaveProperty("uPomHeightMap");
  });

  test("a box-projected environment comes off without disposing its material", () => {
    const material = standard();
    let disposed = 0;
    material.addEventListener("dispose", () => void disposed++);
    const returned = applyBoxProjectedIBL(material, {
      boxMin: new THREE.Vector3(-4, 0, -4),
      boxMax: new THREE.Vector3(4, 3, 4),
      probePos: new THREE.Vector3(0, 1.5, 0),
    });
    expect(returned).toBe(material);
    expect(removeMaterialHook(material, "box-projected-ibl")).toBe(true);
    expect(hasMaterialHook(material, "box-projected-ibl")).toBe(false);
    expect(removeMaterialHook(material, "box-projected-ibl")).toBe(false);
    expect(disposed).toBe(0);
    material.dispose();
    expect(disposed).toBe(1);
  });

  test("each hook keeps its own uniforms, and hooks share one only by passing the same object", () => {
    const hook = (id: string, uTime: HookUniform) => ({
      id,
      key: id,
      uniforms: { uTime },
      nodes: () => ({}),
    });
    const [first, second] = [{ value: 1 }, { value: 2 }];
    const apart = standard();
    expect(addMaterialHook(apart, hook("a", first)).uniforms.uTime).toBe(first);
    expect(addMaterialHook(apart, hook("b", second)).uniforms.uTime).toBe(second);
    expect(getMaterialHookUniforms(apart, "b").uTime).toBe(second);
    expect(getMaterialHookUniforms(apart)).toEqual({ uTime: first, "b.uTime": second });

    const joined = standard();
    addMaterialHook(joined, hook("a", first));
    addMaterialHook(joined, hook("b", first));
    expect(getMaterialHookUniforms(joined)).toEqual({ uTime: first });
    expect(joined.customProgramCacheKey()).not.toBe(apart.customProgramCacheKey());
    const copy = joined.clone();
    const { uTime } = getMaterialHookUniforms(copy, "a");
    expect(uTime).not.toBe(first);
    expect(getMaterialHookUniforms(copy, "b").uTime).toBe(uTime!);

    expect(removeMaterialHook(joined, "a")).toBe(true);
    expect(getMaterialHookUniforms(joined)).toEqual({ uTime: first });
  });
});

describe("applyRealismDefaults", () => {
  test("touches opaque untextured static meshes only, once, and adds specular AA on request", () => {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const plain = standard();
    const physical = new THREE.MeshPhysicalMaterial();
    const others = [
      standard({ map: new THREE.Texture() }),
      standard({ roughnessMap: new THREE.Texture() }),
      standard({ transparent: true, opacity: 0.5 }),
      new THREE.MeshPhysicalMaterial({ transmission: 0.9 }),
      new THREE.MeshBasicMaterial(),
      new THREE.ShadowMaterial(),
    ];
    const skinned = standard();
    const scene = new THREE.Group().add(
      ...[plain, physical, ...others].map((m) => new THREE.Mesh(geometry, m)),
      new THREE.SkinnedMesh(geometry, skinned),
    );
    const first = applyRealismDefaults(scene);
    expect([...first.materials]).toEqual([plain, physical]);
    expect(first.touched).toBe(2);
    expect(plain.customProgramCacheKey()).toContain(":procedural-relief-grain");
    expect(hasMaterialHook(plain, "specular-aa")).toBe(false);
    expect(applyRealismDefaults(scene).touched).toBe(0);
    expect(applyRealismDefaults(standard(), { relief: false }).touched).toBe(0);

    const textured = standard({ map: new THREE.Texture() });
    const extras = applyRealismDefaults(textured, {
      relief: false,
      weathering: { grime: { strength: 0.2 } },
      heightFog: { density: 0.02 },
    });
    expect(extras.touched).toBe(1);
    expect(textured.customProgramCacheKey()).toContain(":surface-weathering:height-fog");
    const calmed = standard({ roughness: 0.3 });
    applyRealismDefaults(calmed, { relief: false, specularAA: true });
    expect(hasMaterialHook(calmed, "specular-aa")).toBe(true);
  });
});

describe("applyWireframeScanReveal", () => {
  test("drives surface and cage together, drops the cage at the end and rebuilds it on a seek", () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), standard());
    const reveal = applyWireframeScanReveal(new THREE.Group().add(box), { color: "#00ffff" });
    expect(reveal.cages).toHaveLength(1);
    const { uScanEnabled, uScanRadius } = uniformsOf(box.material);
    reveal.update(0.4);
    expect(uScanEnabled!.value).toBe(1);
    expect(uScanRadius!.value).toBeGreaterThan(0);
    let dropped = false;
    reveal.cages[0]!.geometry.addEventListener("dispose", () => void (dropped = true));
    reveal.update(1);
    expect(dropped).toBe(true);
    expect(reveal.cages).toHaveLength(0);
    reveal.update(0.5);
    expect(reveal.cages).toHaveLength(1);
    reveal.dispose();
    expect(reveal.cages).toHaveLength(0);
    expect(hasMaterialHook(box.material, "wireframe-scan-reveal")).toBe(false);
  });
});
