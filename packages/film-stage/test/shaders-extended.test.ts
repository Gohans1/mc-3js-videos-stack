import { describe, expect, it } from "bun:test";
import * as THREE from "three";

import { applyHexTiling } from "../src/assets";
import { addMaterialHook } from "../src/material-hooks";
import {
  applyFoliageWind,
  applyHeightFog,
  applyPatchyAntiTiling,
  applyProceduralRelief,
  applyRealismDefaults,
  applyStochasticTiling,
  applySubsurfaceTranslucency,
  applySurfaceWeathering,
  applyWaterCaustics,
  createShaderMaterial,
  GLSL_CHUNK_IDS,
  GLSL_CHUNKS,
  type GlslChunkId,
  type ProceduralReliefMode,
  SSS_PRESET_IDS,
  SSS_PRESETS,
  type SssPresetId,
} from "../src/shaders";

function compileStandardShader(material: THREE.Material) {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: `
      #include <common>
      #include <beginnormal_vertex>
      #include <defaultnormal_vertex>
      #include <begin_vertex>
      #include <project_vertex>
    `,
    fragmentShader: `
      #include <common>
      #include <map_fragment>
      #include <alphamap_fragment>
      #include <roughnessmap_fragment>
      #include <metalnessmap_fragment>
      #include <normal_fragment_begin>
      #include <normal_fragment_maps>
      #include <emissivemap_fragment>
      #include <lights_fragment_begin>
      #include <lights_fragment_end>
      #include <aomap_fragment>
      #include <opaque_fragment>
    `,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

describe("GLSL_CHUNKS library", () => {
  it("exports all 10 WebGL2 chunks with required GPU-verified functions, no linearToSrgb, and zero sine hashes", () => {
    expect([...GLSL_CHUNK_IDS]).toEqual([
      "common", "pcgHash", "noise", "water", "sdf",
      "atmosphere", "color", "shading", "pattern", "debug",
    ]);

    const expectedSymbols: Record<GlslChunkId, string[]> = {
      common: ["fsSaturate", "fsRot2", "fsRemap", "fsLinearstep", "fsCubicPulse", "fsExpImpulse", "fsGain", "fsParabola"],
      pcgHash: ["fsPcg2d", "fsPcg3d", "fsHash12", "fsHash22", "fsHash33"],
      noise: ["fsValueNoise", "fsGradientNoise", "fsGradientNoiseD", "fsFbm", "fsFbmLod", "fsRidgedFbm", "fsWarpedFbm", "fsVoronoiBorder", "fsCurlNoise"],
      water: ["fsWaterDispersion", "fsWaterWaveD", "fsFresnelDielectric", "fsBeerTransmittance", "fsCausticLace"],
      sdf: ["fsSmin", "fsSmax", "fsSdBox", "fsSdRoundBox", "fsSdCapsule"],
      atmosphere: ["fsHgPhase", "fsDualLobePhase", "fsBeerPowder", "fsHeightFogOpticalDepth"],
      color: ["fsLinearSrgbToOklab", "fsOklabToLinearSrgb", "fsMixOklab", "fsOklchToLinearSrgb", "fsBlackbody", "fsLuminance", "fsSaturation"],
      shading: ["fsFresnelSchlick", "fsWrapDiffuse", "fsTranslucency", "fsLeafBeerTransmittance", "fsRimLight"],
      pattern: ["fsFilteredChecker", "fsFilteredGrid", "fsFilteredStripes", "fsFacadeWindowMask", "fsFillAA", "fsStrokeAA"],
      debug: ["fsDebugNormal", "fsDebugIdColor", "fsDebugHeat"],
    };

    for (const id of GLSL_CHUNK_IDS) {
      const src = GLSL_CHUNKS[id];
      expect(src).not.toContain("sin(dot(");
      for (const fn of expectedSymbols[id]) {
        expect(src).toContain(fn);
      }
    }
    expect(GLSL_CHUNKS.color).not.toContain("linearToSrgb");
    expect(GLSL_CHUNKS.common).toContain("normalize(vec2(cos(a), sin(a)))");
  });
});

describe("HEX_TILING and applyPatchyAntiTiling PCG upgrade", () => {
  it("uses bit-exact PCG hash in applyHexTiling and composes cleanly with prior and downstream hooks", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#998877" });
    let priorCalls = 0;
    mat.customProgramCacheKey = () => "surface-base";
    mat.onBeforeCompile = (s) => {
      priorCalls++;
      s.uniforms.uPrior = { value: 42 };
    };

    applyHexTiling(mat);
    applyHexTiling(mat);
    applySurfaceWeathering(mat, { wetBand: { height: 0.3, darken: 0.5 } });
    applyHeightFog(mat, { density: 0.04 });

    const shader = compileStandardShader(mat);
    expect(priorCalls).toBe(1);
    expect(shader.uniforms.uPrior.value).toBe(42);
    expect(mat.customProgramCacheKey()).toBe(
      "surface-base:surface-weathering:height-fog:hex-tiling",
    );
    expect(shader.fragmentShader).toContain("hexPcg2d");
    expect(shader.fragmentShader).toContain("uvec2(ivec2(floor(p)))");
    expect(shader.fragmentShader).toContain("fsWeatherEval");
    expect(shader.fragmentShader).toContain("fsHeightFogOpticalDepth");
    expect(shader.fragmentShader).not.toContain("sin(dot(");
  });

  it("lets a later hook on a stock include survive hex tiling, and says so when a hook takes the map away", () => {
    const paintedAfter = (replacement: string) => {
      const mat = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
      applyHexTiling(mat);
      addMaterialHook(mat, {
        key: `paint-${replacement.length}`,
        priority: 10,
        onBeforeCompile(shader) {
          shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", replacement);
        },
      });
      return compileStandardShader(mat).fragmentShader;
    };
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
    try {
      const added = paintedAfter("#include <map_fragment>\ndiffuseColor.r *= 0.5;");
      expect(added.indexOf("hexMap( map")).toBeGreaterThan(-1);
      expect(added.indexOf("diffuseColor.r *= 0.5;")).toBeGreaterThan(added.indexOf("hexMap( map"));
      expect(warned).toEqual([]);

      expect(paintedAfter("diffuseColor.rgb = vec3(1.0);")).toContain("diffuseColor.rgb = vec3(1.0);");
      expect(warned.join(" ")).toContain("#include <map_fragment>");
    } finally {
      console.warn = warn;
    }
  });

  it("keeps PCG hash above noise and all chunks above hook blocks when stacking stochastic + weathering + relief", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#888078" });
    applyStochasticTiling(mat);
    applySurfaceWeathering(mat, { grime: { strength: 0.2 } });
    applyProceduralRelief(mat, { mode: "cracks" });
    const shader = compileStandardShader(mat);
    const pcgIdx = shader.fragmentShader.indexOf("FS_CHUNK_PCG_HASH");
    const noiseIdx = shader.fragmentShader.indexOf("FS_CHUNK_NOISE");
    const stochIdx = shader.fragmentShader.indexOf("vec4 fsStochSample(");
    const weatherIdx = shader.fragmentShader.indexOf("vec4 fsWeatherEval(");
    const reliefIdx = shader.fragmentShader.indexOf("vec4 fsReliefField(");
    expect(pcgIdx).toBeGreaterThan(-1);
    expect(pcgIdx).toBeLessThan(noiseIdx);
    expect(noiseIdx).toBeLessThan(stochIdx);
    expect(noiseIdx).toBeLessThan(weatherIdx);
    expect(noiseIdx).toBeLessThan(reliefIdx);
  });

  it("uses bit-exact PCG hash in applyPatchyAntiTiling with zero sine hash", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#778866" });
    applyPatchyAntiTiling(mat, { scale: 0.1 });
    const shader = compileStandardShader(mat);
    expect(shader.fragmentShader).toContain("stagePatchPcg");
    expect(shader.fragmentShader).toContain("uvec2(ivec2(floor(p)))");
    expect(shader.fragmentShader).not.toContain("sin(dot(");
  });
});

describe("applyStochasticTiling", () => {
  it("samples triangle lattice with PCG hash, textureGrad, inverse-rotated normals, and composes idempotently", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#aa9988" });
    let priorCalls = 0;
    mat.customProgramCacheKey = () => "rock";
    mat.onBeforeCompile = (s) => {
      priorCalls++;
      s.uniforms.uKeep = { value: 7 };
    };

    applyStochasticTiling(mat, { scale: 1.5, rotationStrength: 0.85, contrast: 3.0 });
    applyStochasticTiling(mat, { scale: 99 });

    const shader = compileStandardShader(mat);
    expect(priorCalls).toBe(1);
    expect(shader.uniforms.uKeep.value).toBe(7);
    expect(shader.uniforms.uStochScale.value).toBe(1.5);
    expect(shader.uniforms.uStochRotation.value).toBe(0.85);
    expect(shader.uniforms.uStochContrast.value).toBe(3.0);
    expect(mat.customProgramCacheKey()).toBe("rock:stochastic-tiling");
    expect(shader.fragmentShader).toContain("fsStochLattice");
    expect(shader.fragmentShader).toContain("textureGrad(tex, rot * uv + seed.yz, rot * dx, rot * dy)");
    expect(shader.fragmentShader).toContain("fsStochSampleNormal( normalMap, vNormalMapUv )");
    expect(shader.fragmentShader).toContain("n.xy = invRot * n.xy;");
    expect(shader.fragmentShader).toContain("fsStochSample( aoMap, vAoMapUv )");
    expect(shader.fragmentShader.indexOf("vec3 fsHash32(")).toBeLessThan(
      shader.fragmentShader.indexOf("vec4 fsStochSample("),
    );
    expect(shader.fragmentShader).not.toContain("sin(dot(");
    expect(shader.fragmentShader).not.toContain("#include <tonemapping_fragment>");
    expect(shader.fragmentShader).not.toContain("#include <colorspace_fragment>");
  });

  it("preserves authored detail UVs when preserveDetailUv is true", () => {
    const mat = new THREE.MeshStandardMaterial();
    applyStochasticTiling(mat, { preserveDetailUv: true });
    const shader = compileStandardShader(mat);
    expect(mat.customProgramCacheKey()).toContain(":stochastic-tiling-detail");
    expect(shader.fragmentShader).toContain("fsStochSample( map, vMapUv )");
    expect(shader.fragmentShader).toContain("fsStochSampleNormal( normalMap, vNormalMapUv )");
    expect(shader.fragmentShader).toContain("#include <aomap_fragment>");
    expect(shader.fragmentShader).toContain("#include <emissivemap_fragment>");
    expect(shader.fragmentShader).toContain("#include <alphamap_fragment>");
  });
});

describe("applySurfaceWeathering, applyHeightFog, and applyProceduralRelief", () => {
  it("applies zero-sampler weathering, height fog with HG sun scatter, and relief without chunk redefinition", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#88847c", roughness: 0.7 });
    applySurfaceWeathering(mat, {
      topCoat: { color: "#dde4ec", strength: 0.6, slopeMin: 0.5, slopeMax: 0.9, scale: 2.0, roughness: 0.95 },
      wetBand: { height: 0.4, fadeHeight: 0.3, darken: 0.45, roughness: 0.12, noiseHeight: 0.06, scale: 1.8 },
      grime: { strength: 0.25, scale: 0.8, color: "#221e19", roughnessSpread: 0.15 },
    });
    applyHeightFog(mat, {
      baseY: 0.5,
      density: 0.03,
      heightFalloff: 0.22,
      color: "#c0d2e6",
      maxOpacity: 0.85,
      sunDir: [3, 4, 0],
      sunColor: "#ffdca8",
      sunScatter: 0.4,
      anisotropy: 1.5,
    });
    applyProceduralRelief(mat, { mode: "stone", scale: 14, strength: 0.18, roughnessJitter: 0.05 });

    const shader = compileStandardShader(mat);
    expect(shader.uniforms.uWeatherTopStrength.value).toBe(0.6);
    expect(shader.uniforms.uWeatherWetEnabled.value).toBe(1);
    expect(shader.uniforms.uWeatherWetHeight.value).toBe(0.4);
    expect(shader.uniforms.uWeatherGrimeStrength.value).toBe(0.25);

    expect(shader.uniforms.uHeightFogBaseY.value).toBe(0.5);
    expect(shader.uniforms.uHeightFogDensity.value).toBe(0.03);
    expect(shader.uniforms.uHeightFogMaxOpacity.value).toBe(0.85);
    expect((shader.uniforms.uHeightFogSunDir.value as THREE.Vector3).length()).toBeCloseTo(1, 5);
    expect(shader.uniforms.uHeightFogAnisotropy.value).toBe(0.95);

    expect(shader.uniforms.uReliefMode.value).toBe(3);
    expect(shader.uniforms.uReliefScale.value).toBe(14);
    expect(shader.uniforms.uReliefStrength.value).toBe(0.18);

    expect(shader.fragmentShader.match(/#define FS_CHUNK_PCG_HASH/g)?.length).toBe(1);
    expect(shader.fragmentShader.match(/#define FS_CHUNK_NOISE/g)?.length).toBe(1);
    expect(shader.fragmentShader.match(/#define FS_CHUNK_ATMOSPHERE/g)?.length).toBe(1);
    expect(shader.fragmentShader.indexOf("FS_CHUNK_PCG_HASH")).toBeLessThan(
      shader.fragmentShader.indexOf("FS_CHUNK_NOISE"),
    );
    expect(shader.fragmentShader.indexOf("FS_CHUNK_NOISE")).toBeLessThan(
      shader.fragmentShader.indexOf("vec4 fsWeatherEval("),
    );
    expect(shader.fragmentShader.indexOf("FS_CHUNK_NOISE")).toBeLessThan(
      shader.fragmentShader.indexOf("vec4 fsReliefField("),
    );
    expect(shader.fragmentShader).not.toContain("uniform sampler2D");
    expect(shader.fragmentShader).not.toContain("sin(dot(");
    expect(shader.fragmentShader).not.toContain("#include <tonemapping_fragment>");
    expect(shader.fragmentShader).not.toContain("#include <colorspace_fragment>");
  });

  it("maps every procedural relief mode to a distinct shader mode index", () => {
    const modes: ProceduralReliefMode[] = ["grain", "plaster", "brushed", "stone", "cracks"];
    const indices = modes.map((mode) => {
      const m = new THREE.MeshStandardMaterial();
      applyProceduralRelief(m, { mode });
      const s = compileStandardShader(m);
      return {
        mode,
        index: s.uniforms.uReliefMode.value as number,
        key: m.customProgramCacheKey(),
      };
    });
    expect(indices.map((x) => x.index)).toEqual([0, 1, 2, 3, 4]);
    expect(indices[4]?.key).toContain(":procedural-relief-cracks");
  });
});

describe("applySubsurfaceTranslucency, applyFoliageWind, and applyWaterCaustics", () => {
  it("applies all 4 SSS presets into lights_fragment_end with zero samplers and rejects invalid presets", () => {
    expect([...SSS_PRESET_IDS]).toEqual(["skin", "foliage", "wax", "fabric"]);
    const mat = new THREE.MeshStandardMaterial({ color: "#4e7a34" });
    mat.customProgramCacheKey = () => "leaf";
    applySubsurfaceTranslucency(mat, { preset: "foliage", strength: 0.9 });
    applySubsurfaceTranslucency(mat, { preset: "skin", strength: 0.1 });

    const shader = compileStandardShader(mat);
    expect(mat.customProgramCacheKey()).toBe("leaf:subsurface-translucency");
    expect(shader.uniforms.uSssStrength.value).toBe(0.9);
    expect(shader.uniforms.uSssWrap.value).toBe(SSS_PRESETS.foliage.wrap);
    expect(shader.fragmentShader).toContain("fsWrapDiffuse");
    expect(shader.fragmentShader).toContain("fsTranslucency");
    expect(shader.fragmentShader).toContain("fsLeafBeerTransmittance");
    expect(shader.fragmentShader).not.toContain("uniform sampler2D");
    expect(shader.fragmentShader).not.toContain("sin(dot(");

    expect(() =>
      applySubsurfaceTranslucency(new THREE.MeshStandardMaterial(), {
        preset: "marble" as SssPresetId,
      }),
    ).toThrow(/Unknown SSS preset/i);
  });

  it("applies seek-independent foliage wind and underwater current with exact normal Jacobians", () => {
    const leafMat = new THREE.MeshStandardMaterial({ color: "#4f7932" });
    const wind = applyFoliageWind(leafMat, {
      mode: "wind",
      strength: 0.3,
      speed: 1.2,
      heightScale: 2.0,
      windDir: [3, 4],
      gustiness: 0.8,
    });
    const windAgain = applyFoliageWind(leafMat, { strength: 99 });
    const windShader = compileStandardShader(leafMat);

    expect(leafMat.customProgramCacheKey()).toContain(":foliage-wind-wind");
    expect(windShader.uniforms.uWindMode.value).toBe(0);
    expect(windShader.uniforms.uWindStrength.value).toBe(0.3);
    expect((windShader.uniforms.uWindDir.value as THREE.Vector2).length()).toBeCloseTo(1, 5);
    expect(windShader.vertexShader).toContain("fsFoliageDeformNormal");
    expect(windShader.vertexShader).toContain("fsFoliageDeformPoint");
    expect(windShader.vertexShader.indexOf("mat2 fsRot2(")).toBeLessThan(
      windShader.vertexShader.indexOf("vec3 fsFoliageDeformPoint("),
    );
    expect(windShader.vertexShader.indexOf("vec2 fsHash22(")).toBeLessThan(
      windShader.vertexShader.indexOf("vec2 fsWindInstanceSeed("),
    );
    expect(windShader.vertexShader).toContain("USE_INSTANCING");
    expect(windShader.vertexShader).not.toContain("sin(dot(");

    wind.update(1.5);
    expect(windShader.uniforms.uWindTime.value).toBe(1.5);
    windAgain.update(7.25);
    expect(windShader.uniforms.uWindTime.value).toBe(7.25);
    wind.update(1.5);
    expect(windShader.uniforms.uWindTime.value).toBe(1.5);

    const kelpMat = new THREE.MeshStandardMaterial({ color: "#2d5d44" });
    const current = applyFoliageWind(kelpMat, { mode: "underwater", strength: 0.25 });
    const kelpShader = compileStandardShader(kelpMat);
    expect(kelpMat.customProgramCacheKey()).toContain(":foliage-wind-underwater");
    expect(kelpShader.uniforms.uWindMode.value).toBe(1);
    expect(kelpShader.vertexShader).toContain("fsCurrentBend");
    expect(kelpShader.vertexShader).toContain("fsUnderwaterBendSlope");
    current.update(3.4);
    expect(kelpShader.uniforms.uWindTime.value).toBe(3.4);
  });

  it("applies footprint-filtered underwater caustics with zero samplers and seek-independent time", () => {
    const seabed = new THREE.MeshStandardMaterial({ color: "#887e66" });
    const caustics = applyWaterCaustics(seabed, {
      surfaceY: 1.5,
      maxDepth: 6.0,
      scale: 2.0,
      speed: 1.4,
      intensity: 0.75,
    });
    const causticsAgain = applyWaterCaustics(seabed, { intensity: 99 });
    const shader = compileStandardShader(seabed);

    expect(seabed.customProgramCacheKey()).toContain(":water-caustics");
    expect(shader.uniforms.uCausticsSurfaceY.value).toBe(1.5);
    expect(shader.uniforms.uCausticsIntensity.value).toBe(0.75);
    expect(shader.fragmentShader).toContain("fsCausticLace");
    expect(shader.fragmentShader).toContain("fwidth(stageCaustUv)");
    expect(shader.fragmentShader).not.toContain("uniform sampler2D");
    expect(shader.fragmentShader).not.toContain("sin(dot(");

    caustics.update(2.2);
    expect(shader.uniforms.uCausticsTime.value).toBe(2.2);
    causticsAgain.update(9.5);
    expect(shader.uniforms.uCausticsTime.value).toBe(9.5);
    caustics.update(2.2);
    expect(shader.uniforms.uCausticsTime.value).toBe(2.2);
  });
});

describe("applyRealismDefaults", () => {
  it("touches opaque untextured static meshes and skips SkinnedMesh, transparent, transmissive, and textured materials", () => {
    const scene = new THREE.Group();
    const untexturedStd = new THREE.MeshStandardMaterial({ color: "#70757a" });
    const untexturedPhys = new THREE.MeshPhysicalMaterial({ color: "#b08866" });
    const texturedMap = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
    const texturedRough = new THREE.MeshStandardMaterial({ roughnessMap: new THREE.Texture() });
    const transparentMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 });
    const glassMat = new THREE.MeshPhysicalMaterial({ transmission: 0.9 });
    const skinnedMat = new THREE.MeshStandardMaterial({ color: "#d8a890" });
    const basicMat = new THREE.MeshBasicMaterial({ color: "#ffffff" });
    const shaderMat = new THREE.ShaderMaterial();
    const shadowMat = new THREE.ShadowMaterial();

    const geo = new THREE.BoxGeometry(1, 1, 1);
    scene.add(
      new THREE.Mesh(geo, untexturedStd),
      new THREE.Mesh(geo, untexturedPhys),
      new THREE.Mesh(geo, texturedMap),
      new THREE.Mesh(geo, texturedRough),
      new THREE.Mesh(geo, transparentMat),
      new THREE.Mesh(geo, glassMat),
      new THREE.SkinnedMesh(geo, skinnedMat),
      new THREE.Mesh(geo, basicMat),
      new THREE.Mesh(geo, shaderMat),
      new THREE.Mesh(geo, shadowMat),
    );

    const first = applyRealismDefaults(scene);
    expect(first.touched).toBe(2);
    expect(first.materials).toContain(untexturedStd);
    expect(first.materials).toContain(untexturedPhys);
    expect(first.materials).not.toContain(skinnedMat);
    expect(first.materials).not.toContain(transparentMat);
    expect(first.materials).not.toContain(glassMat);
    expect(first.materials).not.toContain(texturedRough);
    expect(first.materials).not.toContain(texturedMap);
    expect(untexturedStd.customProgramCacheKey()).toContain(":procedural-relief-grain");

    expect(applyRealismDefaults(scene).touched).toBe(0);
    expect(applyRealismDefaults(new THREE.MeshStandardMaterial(), { relief: false }).touched).toBe(0);

    const single = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
    const withExtras = applyRealismDefaults(single, {
      relief: false,
      weathering: { grime: { strength: 0.2 } },
      heightFog: { density: 0.02 },
    });
    expect(withExtras.touched).toBe(1);
    expect(single.customProgramCacheKey()).toContain(":surface-weathering:height-fog");
    geo.dispose();
  });
});

describe("createShaderMaterial", () => {
  it("injects uTime and dependency-resolved GLSL3 chunks, scrubs deterministically, and disposes idempotently", () => {
    const built = createShaderMaterial({
      chunks: ["noise", "water", "color"],
      vertexChunks: ["sdf"],
      uniforms: { uGain: { value: 1.5 } },
      transparent: true,
      fragmentShader: `
in vec2 vUv;
out vec4 fragColor;
void main() {
  float n = fsFbm(vUv * 4.0 + uTime, 3);
  float f = fsFresnelDielectric(0.5, 1.0, 1.333);
  vec3 c = fsBlackbody(3200.0);
  fragColor = vec4(c * (n * f), 1.0);
}`,
    });

    expect(built.material.glslVersion).toBe(THREE.GLSL3);
    expect(built.material.transparent).toBe(true);
    expect(built.material.depthWrite).toBe(false);
    expect(built.material.toneMapped).toBe(false);
    expect(built.material.fragmentShader).toContain("uniform float uTime;");
    expect(built.material.fragmentShader).toContain("fsPcg3d");
    expect(built.material.fragmentShader).toContain("fsFbm");
    expect(built.material.fragmentShader).toContain("fsFresnelDielectric");
    expect(built.material.fragmentShader).toContain("fsBlackbody");
    expect(built.material.fragmentShader.indexOf("FS_CHUNK_PCG_HASH")).toBeLessThan(
      built.material.fragmentShader.indexOf("FS_CHUNK_NOISE"),
    );
    expect(built.material.vertexShader).toContain("fsSdRoundBox");
    expect(built.uniforms.uGain.value).toBe(1.5);

    built.update(2.75);
    expect(built.uniforms.uTime.value).toBe(2.75);
    built.update(9.0);
    built.update(2.75);
    expect(built.uniforms.uTime.value).toBe(2.75);

    built.dispose();
    built.dispose();
  });

  it("blocks accidental double tonemapping unless allowTonemap is true and rejects unknown chunk ids", () => {
    expect(() =>
      createShaderMaterial({
        fragmentShader: "out vec4 fragColor; void main() { #include <tonemapping_fragment> }",
      }),
    ).toThrow(/allowTonemap/i);

    expect(() =>
      createShaderMaterial({
        fragmentShader: "out vec4 fragColor; void main() { fragColor = vec4(tonemapAgX(vec3(1.0)), 1.0); }",
      }),
    ).toThrow(/allowTonemap/i);

    const allowed = createShaderMaterial({
      allowTonemap: true,
      fragmentShader: "out vec4 fragColor; void main() { #include <colorspace_fragment> }",
    });
    expect(allowed.material.fragmentShader).toContain("#include <colorspace_fragment>");
    allowed.dispose();

    expect(() =>
      createShaderMaterial({
        chunks: ["nonexistent" as GlslChunkId],
        fragmentShader: "out vec4 fragColor; void main() { fragColor = vec4(1.0); }",
      }),
    ).toThrow(/Unknown GLSL chunk/i);
  });
});
