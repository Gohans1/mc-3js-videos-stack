import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { applyCameraFeelFromPath } from "../src/camera";
import { listMaterialHookIds } from "../src/material-hooks";
import { MAX_FOG_ROOMS, RainGlassEffect, VolumetricFogPass } from "../src/post-optics";
import {
  applyJointedGrout,
  applyWeatherStreaks,
  bakeBeamletCausticMap,
  createAnalyticWater,
  createCausticsPlane,
  createWetGround,
} from "../src/surfaces";

function compileWithShaderLib(
  material: THREE.Material,
  libKey: "standard" | "basic" = "standard",
): THREE.WebGLProgramParametersWithUniforms {
  const lib = THREE.ShaderLib[libKey];
  const shader = {
    uniforms: THREE.UniformsUtils.clone(lib.uniforms),
    vertexShader: lib.vertexShader,
    fragmentShader: lib.fragmentShader,
  } as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

function countSamplers(src: string): number {
  return (src.match(/\bsampler(?:2D|3D|Cube)\b/g) ?? []).length;
}

function hasTextureUniform(uniforms: Record<string, THREE.IUniform>): boolean {
  return Object.values(uniforms).some(
    (u) =>
      u?.value instanceof THREE.Texture ||
      (Array.isArray(u?.value) && u.value.some((v) => v instanceof THREE.Texture)),
  );
}

describe("Astra Phase 2B SOTA surfaces, water, optics, and camera feel", () => {
  test("applyJointedGrout supports triplanar/uv projections, tile-aligned AO/chips/bevels, and MeshBasicMaterial safety", () => {
    const baseA = applyJointedGrout(new THREE.MeshStandardMaterial(), {
      slabSize: 0.6,
      stripWidth: 0.004,
      groutColor: "#443322",
    });
    const baseB = applyJointedGrout(new THREE.MeshStandardMaterial(), {
      projection: "triplanar",
      recessNormal: 0.35,
      jointAO: 0.8,
      tileRoughnessJitter: 0.12,
      groutRoughness: 0.92,
      tileTintJitter: 0.08,
      chipRate: 0.35,
      chipTilt: 0.4,
    });
    expect(baseA.customProgramCacheKey()).toBe(baseB.customProgramCacheKey());

    const compiledB = compileWithShaderLib(baseB, "standard");
    expect(compiledB.uniforms.uGroutProj.value).toBe(2);
    expect(compiledB.uniforms.uGroutRecessNormal.value).toBeCloseTo(0.35, 5);
    expect(compiledB.uniforms.uGroutJointAO.value).toBeCloseTo(0.8, 5);
    expect(compiledB.uniforms.uGroutRoughJitter.value).toBeCloseTo(0.12, 5);
    expect(compiledB.uniforms.uGroutRoughness.value).toBeCloseTo(0.92, 5);
    expect(compiledB.uniforms.uGroutTintJitter.value).toBeCloseTo(0.08, 5);
    expect(compiledB.uniforms.uGroutChipRate.value).toBeCloseTo(0.35, 5);
    expect(compiledB.uniforms.uGroutChipTilt.value).toBeCloseTo(0.4, 5);
    expect(compiledB.fragmentShader).toContain("gGroutTileId = floor(slab);");
    expect(compiledB.fragmentShader).toContain("float minEdge = min(away.x, away.y);");
    expect(compiledB.fragmentShader).not.toContain("floor(slab - 0.5)");
    expect(compiledB.fragmentShader).not.toContain("vec2(0.5) - away");
    expect(compiledB.fragmentShader).not.toContain("vec2(0.5) - gGroutAway");
    expect(compiledB.fragmentShader).toContain("1.0 - smoothstep(vec2(uGroutStrip), vec2(uGroutStrip + 0.035), edgeD)");
    expect(compiledB.fragmentShader).not.toContain("smoothstep(uGroutStrip + 0.035, uGroutStrip, edgeD)");
    const nanOriginMat = applyJointedGrout(new THREE.MeshStandardMaterial(), {
      origin: [Number.NaN, Number.POSITIVE_INFINITY],
    });
    const compiledNanOrigin = compileWithShaderLib(nanOriginMat, "standard");
    expect(compiledNanOrigin.uniforms.uGroutOrigin.value.toArray()).toEqual([0, 0]);
    nanOriginMat.dispose();
    expect(countSamplers(compiledB.fragmentShader)).toBe(
      countSamplers(THREE.ShaderLib.standard.fragmentShader),
    );
    expect(hasTextureUniform(compiledB.uniforms)).toBe(false);

    const basicMat = applyJointedGrout(new THREE.MeshBasicMaterial(), {
      projection: "uv",
      recessNormal: 0.3,
    });
    const compiledBasic = compileWithShaderLib(basicMat, "basic");
    expect(compiledBasic.uniforms.uGroutProj.value).toBe(1);
    expect(compiledBasic.vertexShader).toContain("#if defined( USE_ENVMAP ) || defined( USE_SKINNING )");
    expect(compiledBasic.vertexShader).toContain("mat3(modelMatrix) * normal;");
    expect(compiledBasic.fragmentShader).toContain("duvDx");

    const cloned = baseB.clone();
    expect(listMaterialHookIds(cloned)).toContain("jointed-grout");

    baseA.dispose();
    baseB.dispose();
    basicMat.dispose();
    cloned.dispose();
  });

  test("applyWeatherStreaks anchors sills/pipes/waterline cleanly, clamps >8 anchors, and guards pow UB", () => {
    const plain = applyWeatherStreaks(new THREE.MeshStandardMaterial());
    const baseMat = new THREE.MeshStandardMaterial();
    const manySills = Array.from({ length: 12 }, (_, i) => [i, 3, -4, 1.2] as const);
    const manyPipes = Array.from({ length: 10 }, (_, i) => [i, 2, -4] as const);
    const anchored = applyWeatherStreaks(baseMat, {
      clone: true,
      sillAnchors: manySills,
      pipeAnchors: manyPipes,
      waterlineY: 0.45,
      waterlineBand: 0.22,
    });
    expect(anchored).not.toBe(baseMat);
    expect(plain.customProgramCacheKey()).toBe(anchored.customProgramCacheKey());
    baseMat.dispose();

    const compiledPlain = compileWithShaderLib(plain, "standard");
    expect(compiledPlain.uniforms.uWeatherSillCount.value).toBe(0);
    expect(compiledPlain.uniforms.uWeatherPipeCount.value).toBe(0);

    const compiled = compileWithShaderLib(anchored, "standard");
    expect(compiled.uniforms.uWeatherSillCount.value).toBe(8);
    expect(compiled.uniforms.uWeatherPipeCount.value).toBe(8);
    expect((compiled.uniforms.uWeatherWaterline.value as THREE.Vector3).toArray()).toEqual([
      0.45, 0.22, 1,
    ]);
    expect(compiled.fragmentShader).not.toContain("pow(relY");
    expect(countSamplers(compiled.fragmentShader)).toBe(
      countSamplers(THREE.ShaderLib.standard.fragmentShader),
    );
    expect(hasTextureUniform(compiled.uniforms)).toBe(false);

    const nanMat = applyWeatherStreaks(new THREE.MeshStandardMaterial(), {
      sillAnchors: [[Number.NaN, 2, 0, Number.NaN]],
      waterlineY: Number.NaN,
    });
    const compiledNan = compileWithShaderLib(nanMat, "standard");
    expect((compiledNan.uniforms.uWeatherSills.value as THREE.Vector4[])[0]!.toArray()).toEqual([
      0, 2, 0, 1.2,
    ]);
    expect((compiledNan.uniforms.uWeatherWaterline.value as THREE.Vector3).z).toBe(0);

    plain.dispose();
    anchored.dispose();
    nanMat.dispose();
  });

  test("createWetGround configures GLSL3 mipmapped reflections by default and clamps LOD=0 for MSAA", () => {
    const wetDefault = createWetGround({ res: 256, strength: 0.7 });
    const matDefault = wetDefault.mesh.material as THREE.ShaderMaterial;
    const rtDefault = wetDefault.mesh.getRenderTarget();
    expect(matDefault.glslVersion).toBe(THREE.GLSL3);
    expect(matDefault.polygonOffset).toBe(true);
    expect(rtDefault.samples).toBe(0);
    expect(rtDefault.texture.generateMipmaps).toBe(true);
    expect(rtDefault.texture.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(matDefault.uniforms.uMaxMipLod.value).toBeGreaterThan(0);
    expect(matDefault.fragmentShader).toContain("out vec4 fragColor;");
    expect(matDefault.fragmentShader).toContain("textureLod(tDiffuse, tapUv, mipLod)");

    const wetMsaa = createWetGround({ res: 64, multisample: 4 });
    const matMsaa = wetMsaa.mesh.material as THREE.ShaderMaterial;
    const rtMsaa = wetMsaa.mesh.getRenderTarget();
    expect(matMsaa.glslVersion).toBe(THREE.GLSL3);
    expect(rtMsaa.samples).toBe(4);
    expect(rtMsaa.texture.generateMipmaps).toBe(false);
    expect(rtMsaa.texture.minFilter).toBe(THREE.LinearFilter);
    expect(matMsaa.uniforms.uMaxMipLod.value).toBe(0);

    let disposed = 0;
    rtDefault.addEventListener("dispose", () => disposed++);
    wetDefault.dispose();
    wetDefault.dispose();
    expect(disposed).toBe(1);
    wetMsaa.dispose();
  });

  test("bakeBeamletCausticMap produces deterministic RGBA8 DataTexture with slopes, density, and focal cusps", () => {
    const texA = bakeBeamletCausticMap({ size: 512, seed: 7350119 });
    const texB = bakeBeamletCausticMap({ size: 512, seed: 7350119 });
    const tex256 = bakeBeamletCausticMap({ size: 256, seed: 42 });

    expect(texA.image.width).toBe(512);
    expect(texA.image.height).toBe(512);
    expect(texA.format).toBe(THREE.RGBAFormat);
    expect(texA.type).toBe(THREE.UnsignedByteType);
    expect(texA.colorSpace).toBe(THREE.NoColorSpace);
    expect(texA.wrapS).toBe(THREE.RepeatWrapping);
    expect(texA.wrapT).toBe(THREE.RepeatWrapping);
    expect(texA.minFilter).toBe(THREE.LinearMipmapLinearFilter);

    const dataA = texA.image.data as Uint8Array;
    const dataB = texB.image.data as Uint8Array;
    expect(dataA.length).toBe(512 * 512 * 4);
    expect(Buffer.from(dataA).equals(Buffer.from(dataB))).toBe(true);

    let slopeSpread = 0;
    let maxDensity = 0;
    let maxCusp = 0;
    for (let i = 0; i < dataA.length; i += 4) {
      slopeSpread = Math.max(slopeSpread, Math.abs(dataA[i]! - 127.5));
      maxDensity = Math.max(maxDensity, dataA[i + 2]!);
      maxCusp = Math.max(maxCusp, dataA[i + 3]!);
    }
    expect(slopeSpread).toBeGreaterThan(20);
    expect(maxDensity).toBeGreaterThan(40);
    expect(maxCusp).toBeGreaterThan(0);
    expect(tex256.image.width).toBe(256);

    let disposed = 0;
    texA.addEventListener("dispose", () => disposed++);
    texA.dispose();
    expect(disposed).toBe(1);
    texB.dispose();
    tex256.dispose();
  });

  test("createCausticsPlane keeps 0 samplers by default and binds opt-in beamletMap without owning it", () => {
    const planeDefault = createCausticsPlane({ scale: 10 });
    expect(countSamplers(planeDefault.material.fragmentShader)).toBe(0);
    expect(hasTextureUniform(planeDefault.material.uniforms)).toBe(false);
    planeDefault.dispose();

    const beamletMap = bakeBeamletCausticMap({ size: 256, seed: 11 });
    const planeBeamlet = createCausticsPlane({ scale: 10, beamletMap });
    expect(planeBeamlet.material.uniforms.uBeamletMap?.value).toBe(beamletMap);
    expect(countSamplers(planeBeamlet.material.fragmentShader)).toBe(1);
    expect(planeBeamlet.material.fragmentShader).toContain("pow(max(combined, 1e-5)");

    let texDisposed = 0;
    beamletMap.addEventListener("dispose", () => texDisposed++);
    planeBeamlet.dispose();
    expect(texDisposed).toBe(0);
    beamletMap.dispose();
    expect(texDisposed).toBe(1);
  });

  test("createAnalyticWater supports analytic caustics mode, bounded solar glint, and capillary meniscus", () => {
    const waterLace = createAnalyticWater({ preset: "pool" });
    expect(waterLace.uniforms.uCausticsMode.value).toBe(0);
    expect(waterLace.uniforms.uMeniscusMargin.value).toBe(0);
    expect(waterLace.material.fragmentShader).toContain("waterSolarGlint");
    expect(countSamplers(waterLace.material.fragmentShader)).toBe(0);

    const waterAnalytic = createAnalyticWater({
      preset: "pool",
      size: [12, 8],
      causticsMode: "analytic",
      meniscusMargin: 0.06,
    });
    expect(waterAnalytic.uniforms.uCausticsMode.value).toBe(1);
    expect(waterAnalytic.uniforms.uMeniscusMargin.value).toBeCloseTo(0.06, 5);
    expect(waterAnalytic.uniforms.uBasinHalfSize.value.toArray()).toEqual([6, 4]);
    expect(waterAnalytic.material.fragmentShader).toContain("fsAnalyticCaustic");
    expect(countSamplers(waterAnalytic.material.fragmentShader)).toBe(0);

    waterLace.dispose();
    waterAnalytic.dispose();
  });

  test("VolumetricFogPass supports multi-room setRooms clamping/NaN guards and single-room compatibility", () => {
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const fog = new VolumetricFogPass(cam, { intensity: 0.7, density: 0.05 });
    const uniforms = (fog as unknown as { marchMat: THREE.ShaderMaterial }).marchMat.uniforms;

    expect(MAX_FOG_ROOMS).toBe(8);
    expect(uniforms.uRoomCount.value).toBe(0);

    fog.setRoomBounds({ min: [-2, 0, -2], max: [2, 3, 2] });
    expect(uniforms.uRoomBoundsEnabled.value).toBe(1);
    expect((uniforms.uRoomBoxMax.value as THREE.Vector3).toArray()).toEqual([2, 3, 2]);
    fog.setRoomBounds(null);
    expect(uniforms.uRoomBoundsEnabled.value).toBe(0);

    const manyRooms = Array.from({ length: 12 }, (_, i) => ({
      min: [i + 2, 3, 4] as const,
      max: [i, 0, -4] as const,
      densityScale: i === 0 ? 0.8 : 1.5,
    }));
    fog.setRooms(manyRooms);
    expect(uniforms.uRoomCount.value).toBe(8);
    expect((uniforms.uRoomMins.value as THREE.Vector3[])[0]!.toArray()).toEqual([0, 0, -4]);
    expect((uniforms.uRoomMaxs.value as THREE.Vector3[])[0]!.toArray()).toEqual([2, 3, 4]);
    expect((uniforms.uRoomDensityScales.value as number[])[1]).toBeCloseTo(1.5, 5);

    fog.setRooms([{ min: [Number.NaN, 0, -1], max: [3, Number.NaN, 2], densityScale: Number.NaN }]);
    expect(uniforms.uRoomCount.value).toBe(1);
    expect((uniforms.uRoomMins.value as THREE.Vector3[])[0]!.toArray()).toEqual([0, 0, -1]);
    expect((uniforms.uRoomMaxs.value as THREE.Vector3[])[0]!.toArray()).toEqual([3, 0, 2]);
    expect((uniforms.uRoomDensityScales.value as number[])[0]).toBe(1);

    fog.setRooms([]);
    expect(uniforms.uRoomCount.value).toBe(0);
    fog.dispose();
  });

  test("RainGlassEffect defaults snellDroplets=0 and clamps snellDroplets updates", () => {
    const rainDefault = new RainGlassEffect();
    expect(rainDefault.snellDroplets).toBe(0);
    rainDefault.snellDroplets = 5;
    expect(rainDefault.snellDroplets).toBe(2);
    rainDefault.snellDroplets = -1;
    expect(rainDefault.snellDroplets).toBe(0);
    rainDefault.dispose();

    const rainSnell = new RainGlassEffect({ intensity: 0.7, snellDroplets: 0.85 });
    expect(rainSnell.snellDroplets).toBeCloseTo(0.85, 5);
    rainSnell.dispose();
  });

  test("applyCameraFeelFromPath integrates seek-independent arc-length, stops on wall freeze, and handles sample variants", () => {
    const path = (t: number): THREE.Vector3 =>
      t <= 2 ? new THREE.Vector3(t * 4, 1.7, 0) : new THREE.Vector3(8, 1.7, 0);

    const atSprint = applyCameraFeelFromPath(path, 1.5, {
      l: new THREE.Vector3(20, 1.7, 0),
      bob: 1,
      wave: 0,
    });
    expect(atSprint.walked).toBeCloseTo(6.0, 2);
    expect(atSprint.speed).toBeCloseTo(4.0, 2);
    expect(atSprint.breath).toBeGreaterThan(0.4);

    const justStopped = applyCameraFeelFromPath(path, 2.3, {
      l: new THREE.Vector3(20, 1.7, 0),
      bob: 1,
      wave: 0,
    });
    expect(justStopped.walked).toBeCloseTo(8.0, 1);
    expect(justStopped.speed).toBe(0);
    expect(justStopped.breath).toBeGreaterThan(0.2);

    const laterStopped = applyCameraFeelFromPath(path, 4.5, {
      l: new THREE.Vector3(20, 1.7, 0),
      bob: 1,
      wave: 0,
    });
    expect(laterStopped.walked).toBeCloseTo(justStopped.walked, 5);
    expect(laterStopped.speed).toBe(0);
    expect(laterStopped.breath).toBe(0);

    const reseek = applyCameraFeelFromPath(path, 1.5, {
      l: new THREE.Vector3(20, 1.7, 0),
      bob: 1,
      wave: 0,
    });
    expect(reseek.p.toArray()).toEqual(atSprint.p.toArray());
    expect(reseek.roll).toBe(atSprint.roll);

    const atT0 = applyCameraFeelFromPath(path, 0, { t0: 0 });
    expect(atT0.walked).toBe(0);
    expect(atT0.speed).toBe(0);

    const atNan = applyCameraFeelFromPath(path, Number.NaN, { t0: 0 });
    expect(atNan.walked).toBe(0);
    expect(atNan.speed).toBe(0);

    const tupleRes = applyCameraFeelFromPath((u) => [u * 2, 1, 0], 1, {
      strideMeters: 0.5,
      minVelocity: 0.1,
    });
    expect(tupleRes.walked).toBeCloseTo(4.0, 2);
    expect(tupleRes.l.x).toBeGreaterThan(tupleRes.p.x);

    const slowDrift = applyCameraFeelFromPath((u) => [u * 0.02, 0, 0], 2, {
      minVelocity: 0.05,
    });
    expect(slowDrift.walked).toBe(0);
    expect(slowDrift.speed).toBe(0);

    const sharedVec = new THREE.Vector3();
    const sharedObj = { p: sharedVec, roll: 0.25, up: new THREE.Vector3(0, 1, 0) };
    const zeroAllocRes = applyCameraFeelFromPath(
      (u) => {
        sharedVec.set(Math.min(u, 1) * 3, 1.6, 0);
        sharedObj.roll = u <= 1 ? 0.25 : 0.99;
        return sharedObj;
      },
      1.0,
      { bob: 0, wave: 0, breathScale: 0 },
    );
    expect(zeroAllocRes.roll).toBeCloseTo(0.25, 5);
    expect(zeroAllocRes.walked).toBeCloseTo(3.0, 1);

    const stoppedHeading = applyCameraFeelFromPath(path, 3.0, { bob: 0, wave: 0 });
    expect(stoppedHeading.l.x).toBeGreaterThan(stoppedHeading.p.x);

    const nanBobRes = applyCameraFeelFromPath(path, 1.0, { bob: Number.NaN, wave: 0.5 });
    expect(Number.isFinite(nanBobRes.p.x)).toBe(true);
    expect(Number.isFinite(nanBobRes.p.y)).toBe(true);
    expect(Number.isFinite(nanBobRes.roll)).toBe(true);
  });
});
