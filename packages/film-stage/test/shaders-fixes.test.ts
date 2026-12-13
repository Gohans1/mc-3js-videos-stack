import { describe, expect, it } from "bun:test";
import * as THREE from "three";

import { applyHexTiling } from "../src/assets";
import {
  applyFoliageWind,
  applyHeightFog,
  applyProceduralRelief,
  applyRealismDefaults,
  applyStochasticTiling,
  applySubsurfaceTranslucency,
  applySurfaceWeathering,
  applyWaterCaustics,
  createShaderMaterial,
  GLSL_CHUNKS,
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
      #include <roughnessmap_fragment>
      #include <normal_fragment_begin>
      #include <normal_fragment_maps>
      #include <lights_fragment_begin>
      #include <lights_fragment_end>
      #include <opaque_fragment>
    `,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

describe("shaders round-1 review fixes", () => {
  it("computes cracks relief via world-space Voronoi gradient (no dFdx) and evaluates relief and weathering once per fragment", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#807a72" });
    applySurfaceWeathering(mat, {
      topCoat: { strength: 0.4 },
      wetBand: { height: 0.3 },
      grime: { strength: 0.25 },
    });
    applyProceduralRelief(mat, { mode: "cracks", scale: 12, strength: 0.2, roughnessJitter: 0.05 });

    const shader = compileStandardShader(mat);
    const mainBody = shader.fragmentShader.slice(shader.fragmentShader.indexOf("#include <map_fragment>"));

    expect(shader.fragmentShader).toContain("vec3 crackGrad = vec3(dcDu, 0.63 * dcDu - 0.47 * dcDv, dcDv)");
    expect(mainBody).not.toContain("dFdx(");
    expect(mainBody).not.toContain("dFdy(");
    expect(mainBody.match(/fsWeatherEval\(/g)?.length).toBe(1);
    expect(mainBody.match(/fsReliefField\(/g)?.length).toBe(1);
  });

  it("bounds applyHeightFog sun-scatter phase without 4pi blowout", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#889098" });
    applyHeightFog(mat, { sunDir: [0, 0.3, -1], sunScatter: 0.5, anisotropy: 0.95 });
    const shader = compileStandardShader(mat);
    expect(shader.fragmentShader).toContain("min(fsHgPhase(stageHfMu, uHeightFogAnisotropy) * 4.0, 2.5)");
    expect(shader.fragmentShader).not.toContain("* 12.566370614359172");
  });

  it("supports PointLight and SpotLight in applySubsurfaceTranslucency with guarded fsTranslucency and uncrushed backlit tint", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#1d3a14" });
    applySubsurfaceTranslucency(mat, { preset: "foliage" });
    const shader = compileStandardShader(mat);

    expect(GLSL_CHUNKS.shading).toContain("float hl = length(hv);");
    expect(GLSL_CHUNKS.shading).toContain("hl > 1e-5 ? hv / hl : l");
    expect(shader.fragmentShader).toContain("stageSssBackTint");
    expect(shader.fragmentShader).toContain("#if NUM_POINT_LIGHTS > 0");
    expect(shader.fragmentShader).toContain("#if NUM_SPOT_LIGHTS > 0");
    expect(shader.fragmentShader).toContain("getDistanceAttenuation(");
    expect(shader.fragmentShader).toContain("getSpotAttenuation(");
  });

  it("rejects all 7 forbidden display/tonemap functions in createShaderMaterial unless allowTonemap is true", () => {
    const forbidden = [
      "tonemapAgX(vec3(1.0))",
      "tonemapAgXPunchy(vec3(1.0))",
      "tonemapACES(vec3(1.0))",
      "tonemapNeutral(vec3(1.0))",
      "tonemapReinhard(vec3(1.0))",
      "linearToSrgb(vec3(1.0))",
      "ditherTPDF(gl_FragCoord.xy, 0)",
    ];
    for (const call of forbidden) {
      expect(() =>
        createShaderMaterial({
          fragmentShader: `out vec4 fragColor; void main() { fragColor = vec4(${call}, 1.0); }`,
        }),
      ).toThrow(/allowTonemap/i);
    }
    const built = createShaderMaterial({
      fragmentShader: "out vec4 fragColor; void main() { fragColor = vec4(1.0); }",
    });
    expect(built.material.vertexShader).toContain("transpose(inverse(mat3(modelMatrix)))");
    expect(GLSL_CHUNKS.common).toContain("clamp(x, 1e-5, 1.0 - 1e-5)");
    expect(GLSL_CHUNKS.common).toContain("max(4.0 * x * (1.0 - x), 1e-5)");
    built.dispose();
  });

  it("skips applyStochasticTiling on materials already using hex-tiling directly and via applyRealismDefaults", () => {
    const direct = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
    applyHexTiling(direct);
    applyStochasticTiling(direct);
    expect(direct.customProgramCacheKey()).toContain(":hex-tiling");
    expect(direct.customProgramCacheKey()).not.toContain(":stochastic-tiling");

    const viaDefaults = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
    applyHexTiling(viaDefaults);
    const res = applyRealismDefaults(viaDefaults, {
      relief: false,
      stochasticTiling: { scale: 1.2 },
    });
    expect(res.touched).toBe(0);
    expect(viaDefaults.customProgramCacheKey()).toContain(":hex-tiling");
    expect(viaDefaults.customProgramCacheKey()).not.toContain(":stochastic-tiling");

    const reverse = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
    applyStochasticTiling(reverse);
    applyHexTiling(reverse);
    expect(reverse.customProgramCacheKey()).toContain(":stochastic-tiling");
    expect(reverse.customProgramCacheKey()).not.toContain(":hex-tiling");
  });

  it("transforms world windDir into local/instance space, validates relief mode, removes dead pragmas, and guards non-finite time", () => {
    const windMat = new THREE.MeshStandardMaterial({ color: "#3a7a2c" });
    const wind = applyFoliageWind(windMat, { windDir: [1, 0] });
    const windShader = compileStandardShader(windMat);
    expect(windShader.vertexShader).toContain("fsWindLocalDir(uWindDir)");
    expect(windShader.vertexShader).toContain("transpose(basis)");
    wind.update(Number.NaN);
    expect(windShader.uniforms.uWindTime.value).toBe(0);

    const caustMat = new THREE.MeshStandardMaterial({ color: "#668899" });
    const caust = applyWaterCaustics(caustMat);
    const caustShader = compileStandardShader(caustMat);
    caust.update(Number.POSITIVE_INFINITY);
    expect(caustShader.uniforms.uCausticsTime.value).toBe(0);

    const custom = createShaderMaterial({
      fragmentShader: "out vec4 fragColor; void main() { fragColor = vec4(1.0); }",
    });
    custom.update(Number.NaN);
    expect(custom.uniforms.uTime.value).toBe(0);
    custom.dispose();

    const sssMat = new THREE.MeshStandardMaterial({ color: "#3a7a2c" });
    applySubsurfaceTranslucency(sssMat, { preset: "foliage" });
    const sssShader = compileStandardShader(sssMat);
    expect(sssShader.fragmentShader).not.toContain("#pragma unroll_loop_start");

    expect(() =>
      applyProceduralRelief(new THREE.MeshStandardMaterial(), { mode: "bad" as never }),
    ).toThrow(/Unknown procedural relief mode/);
  });
});
