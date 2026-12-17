import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createGrassField, SNOW_COVER_COLOR, syncTerrainSnowColor } from "../src/grass";
import { listMaterialHookIds } from "../src/material-hooks";
import { createBedTexture, createRiverWater } from "../src/nature";
import {
  createDepthSnowField,
  createFallingLeavesField,
  createParticleField,
  createSurfaceDissolve,
  guardAgxRedEmissive,
} from "../src/particles";
import {
  BLOOM_PREFILTER_CAP_GLSL,
  BLOOM_PREFILTER_DEFAULT_CAP,
  bloomPrefilterCap,
  computeBlindProjectedHalfY,
  RainGlassEffect,
  SELECTIVE_ALPHA_FXAA_GLSL,
  selectiveAlphaFxaa,
  VolumetricFogPass,
} from "../src/post-optics";
import {
  createUnderwaterGodRays,
  createVolumetricFire,
  createVolumetricNoise3DTarget,
} from "../src/volumetric-fx";

describe("MengTo SOTA FX upgrades in film-stage", () => {
  test("volumetric-fx: god rays use acrossSun, NEAR=4.0, static IGN, forward dual-lobe HG, CustomBlending", () => {
    const rays = createUnderwaterGodRays({
      width: 16,
      height: 12,
      depth: 16,
      waterSurfaceY: 4,
      shaftFloor: -0.05,
      henyeyG: 0.82,
    });
    const mat = rays.material;
    expect(mat.blending).toBe(THREE.CustomBlending);
    expect(mat.blendSrc).toBe(THREE.OneFactor);
    expect(mat.blendDst).toBe(THREE.OneFactor);
    expect(mat.blendSrcAlpha).toBe(THREE.ZeroFactor);
    expect(mat.blendDstAlpha).toBe(THREE.OneFactor);
    expect(mat.uniforms.uShaftFloor.value).toBeCloseTo(-0.05, 5);

    const frag = mat.fragmentShader;
    expect(frag).toContain("acrossSun");
    expect(frag).toContain("shaftFocus");
    expect(frag).toContain("shaftWeb");
    expect(frag).toContain("const float NEAR = 4.0");
    expect(frag).toContain("dot(viewWorld, sunDir)");
    expect(frag).toContain("0.65 + min(dualPhase, 2.5)");
    expect(frag).not.toContain("floor(uTime * 24.0)");
    expect(frag).not.toContain("exp(-w1 * 3.8)");

    rays.update(1.25);
    expect(mat.uniforms.uTime.value).toBeCloseTo(1.25, 5);
    rays.setSun([0, 1, 0], "#88eeff", 2.2);
    expect(mat.uniforms.uIntensity.value).toBeCloseTo(2.2, 5);
    rays.dispose();
  });

  test("volumetric-fx: fire upgrades ppc band-limiting, edge fade, blue-root mix & 3D HalfFloat Linear target", () => {
    const rt = createVolumetricNoise3DTarget(32);
    expect(rt).toBeInstanceOf(THREE.WebGL3DRenderTarget);
    expect(rt.texture.type).toBe(THREE.HalfFloatType);
    expect(rt.texture.format).toBe(THREE.RGBAFormat);
    expect(rt.texture.minFilter).toBe(THREE.LinearFilter);
    expect(rt.texture.magFilter).toBe(THREE.LinearFilter);
    expect(rt.texture.generateMipmaps).toBe(false);
    rt.dispose();

    const noise3d = new THREE.Data3DTexture(new Uint8Array(8), 2, 2, 2);
    noise3d.needsUpdate = true;
    const fire = createVolumetricFire({ blueRoot: 0.75, steps: 28, noiseTexture3d: noise3d });
    expect(fire.material.premultipliedAlpha).toBe(true);
    expect(fire.material.uniforms.uHasNoise3d.value).toBe(1);
    expect(fire.material.uniforms.uBlueRoot.value).toBeCloseTo(0.75, 5);
    expect(fire.material.fragmentShader).toContain("fbm3dBandLimited");
    expect(fire.material.fragmentShader).toContain("boxEdgeFade");
    expect(fire.material.fragmentShader).toContain("blueWeight / max(coverage, 1e-4)");
    expect(fire.material.fragmentShader).toContain("mix(accum, vec3(0.05, 0.26, 1.2)");
    fire.update(2.5);
    expect(fire.material.uniforms.uTime.value).toBeCloseTo(2.5, 5);
    fire.dispose();
    noise3d.dispose();
  });

  test("particles: createDepthSnowField perspective clip adaptation, 9-tap shutter, 3-grain bokeh, pure seek", () => {
    const snow = createDepthSnowField({
      count: 640,
      focusDistance: 7.5,
      wind: 0.9,
      resolution: [1920, 1080],
    });
    const vert = snow.material.vertexShader;
    const frag = snow.material.fragmentShader;
    expect(vert).toContain("* projected.w");
    expect(vert).toContain("sqrt(1.0 + 1.6 * vCoc * vCoc)");
    expect(vert).toContain("worldBase = (aSeed.xyz - 0.5) * uBounds;");
    expect(vert).toContain("viewMatrix * vec4(worldPos, 1.0)");
    expect(vert).toContain("in vec4 aSeed;");
    expect(frag).toContain("in float vCoc;");
    expect(frag).toContain("hexPlate");
    expect(frag).toContain("for (int i = 0; i < 9; i++)");
    expect(frag).toContain("1.0 + 0.61 * t - 2.8 * t * t");

    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    cam.position.set(2, 1.5, 8);
    cam.lookAt(0, 1, 0);
    snow.update(3.2, cam);
    expect(snow.uniforms.uTime.value).toBeCloseTo(3.2, 5);
    expect(snow.uniforms.uTravel.value).toBeCloseTo(0.9 * 3.2, 5);
    expect(snow.uniforms.uUseWorldWrap.value).toBe(1);

    snow.update(0.5, cam);
    snow.update(3.2, cam);
    expect(snow.uniforms.uTravel.value).toBeCloseTo(0.9 * 3.2, 5);

    snow.setFocus(11);
    expect(snow.uniforms.uFocusDistance.value).toBeCloseTo(11, 5);
    snow.setIntensity(0);
    expect(snow.mesh.visible).toBe(false);
    snow.dispose();
  });

  test("particles: falling leaves non-billboard tumble, alphaTest, band-area density, roof cull & AgX guard", () => {
    const safeRed = guardAgxRedEmissive(0x8c1410);
    expect(safeRed.r).toBeGreaterThan(0.2);
    expect(safeRed.g).toBeLessThanOrEqual(0.008);
    expect(safeRed.b).toBe(0);
    const clampedRed = guardAgxRedEmissive(0xc62c1a);
    expect(clampedRed.r).toBeGreaterThan(0.4);
    expect(clampedRed.g).toBeLessThanOrEqual(0.008);
    expect(clampedRed.b).toBe(0);

    const leaves = createFallingLeavesField({
      count: 200,
      spread: 10,
      ahead: 11,
      resolution: [1440, 900],
      emissive: 0x8c1410,
      emissiveIntensity: 0.72,
      roofBoxes: [new THREE.Box3(new THREE.Vector3(-100, -100, -100), new THREE.Vector3(100, 100, 100))],
    });
    expect(leaves.material.alphaTest).toBeCloseTo(0.42, 4);
    expect(leaves.material.transparent).toBe(false);
    expect(leaves.material.depthWrite).toBe(true);
    expect(leaves.material.emissive.g).toBeLessThanOrEqual(0.008);
    expect(leaves.material.emissive.b).toBe(0);
    expect(leaves.mesh.count).toBe(200);
    const densityAtFull = leaves.densityPerSqM;

    leaves.setResolution(640, 360);
    expect(leaves.mesh.count).toBe(100);
    expect(leaves.densityPerSqM).toBeCloseTo(densityAtFull * 0.5, 5);

    leaves.update(1.0);
    const mRoof = new THREE.Matrix4();
    leaves.mesh.getMatrixAt(0, mRoof);
    expect(Math.hypot(mRoof.elements[0], mRoof.elements[1], mRoof.elements[2])).toBe(0);

    leaves.setRoofBoxes([]);
    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
    cam.position.set(0, 2, 10);
    cam.lookAt(0, 2, 0);
    leaves.update(1.2, cam);
    const snapA = Array.from(leaves.mesh.instanceMatrix.array);
    leaves.update(2.4, cam);
    const snapB = Array.from(leaves.mesh.instanceMatrix.array);
    expect(snapA).not.toEqual(snapB);
    leaves.update(1.2, cam);
    expect(Array.from(leaves.mesh.instanceMatrix.array)).toEqual(snapA);

    const leafTex = leaves.material.map as THREE.DataTexture;
    const texData = leafTex.image.data as Uint8Array;
    const texSize = leafTex.image.width;
    const bladeRows = Math.floor(texSize * 0.7);
    let bladeNonZero = 0;
    for (let py = 0; py < bladeRows; py++) {
      for (let px = 0; px < texSize; px++) {
        if (texData[(py * texSize + px) * 4 + 3]! > 20) bladeNonZero++;
      }
    }
    expect(bladeNonZero / (bladeRows * texSize)).toBeGreaterThan(0.15);

    const contLeaves = createFallingLeavesField({
      count: 6,
      spread: 8,
      ahead: 11,
      wind: [0.3, -0.4, 0.1],
      resolution: [1920, 1080],
    });
    cam.position.set(0, 2, 10);
    cam.lookAt(0, 2, 0);
    const mStep = new THREE.Matrix4();
    const posPrev = new THREE.Vector3();
    const posCurr = new THREE.Vector3();
    contLeaves.update(0, cam);
    let maxStepJumpXZ = 0;
    const prevByIdx: THREE.Vector3[] = [];
    for (let i = 0; i < 6; i++) {
      contLeaves.mesh.getMatrixAt(i, mStep);
      prevByIdx.push(new THREE.Vector3().setFromMatrixPosition(mStep));
    }
    for (let step = 1; step <= 40; step++) {
      contLeaves.update(step * 0.25, cam);
      for (let i = 0; i < 6; i++) {
        contLeaves.mesh.getMatrixAt(i, mStep);
        posCurr.setFromMatrixPosition(mStep);
        const dy = Math.abs(posCurr.y - prevByIdx[i]!.y);
        if (dy < 3.0) {
          maxStepJumpXZ = Math.max(
            maxStepJumpXZ,
            Math.abs(posCurr.x - prevByIdx[i]!.x),
            Math.abs(posCurr.z - prevByIdx[i]!.z),
          );
        }
        prevByIdx[i]!.copy(posCurr);
      }
    }
    expect(maxStepJumpXZ).toBeLessThan(1.5);

    contLeaves.update(1.2, cam);
    let stableIdx = -1;
    for (let i = 0; i < 6; i++) {
      contLeaves.mesh.getMatrixAt(i, mStep);
      posPrev.setFromMatrixPosition(mStep);
      if (Math.abs(posPrev.x) < 20 && Math.abs(posPrev.z + 1) < 20) {
        stableIdx = i;
        break;
      }
    }
    expect(stableIdx).toBeGreaterThanOrEqual(0);
    contLeaves.mesh.getMatrixAt(stableIdx, mStep);
    posPrev.setFromMatrixPosition(mStep);
    cam.position.set(2.5, 2, 12);
    cam.lookAt(2.5, 2, 2);
    contLeaves.update(1.2, cam);
    contLeaves.mesh.getMatrixAt(stableIdx, mStep);
    posCurr.setFromMatrixPosition(mStep);
    expect(Math.abs(posCurr.x - posPrev.x)).toBeLessThan(1e-4);
    expect(Math.abs(posCurr.z - posPrev.z)).toBeLessThan(1e-4);
    contLeaves.dispose();

    const presetLeaves = createParticleField({ preset: "leaves", count: 8, textureSize: 32 });
    expect(presetLeaves.material.alphaTest).toBeCloseTo(0.42, 4);
    expect(presetLeaves.material.transparent).toBe(false);
    presetLeaves.update(1.0, cam);
    const pm = new THREE.Matrix4();
    const pPos = new THREE.Vector3();
    const pQuat = new THREE.Quaternion();
    const pScale = new THREE.Vector3();
    presetLeaves.mesh.getMatrixAt(0, pm);
    pm.decompose(pPos, pQuat, pScale);
    const camZ = new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion);
    const leafZ = new THREE.Vector3(0, 0, 1).applyQuaternion(pQuat);
    expect(Math.abs(leafZ.dot(camZ))).toBeLessThan(0.999);
    presetLeaves.dispose();
    leaves.dispose();
  });

  test("particles: createSurfaceDissolve area sampler, material hook + shadowSync, frustumCulled=false", () => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: 0x4488aa });
    const mesh = new THREE.Mesh(geo, mat);
    const dissolve = createSurfaceDissolve(mesh, { count: 512, seed: 99 });

    expect(dissolve.sampleCount).toBe(512);
    expect(dissolve.totalArea).toBeCloseTo(6, 3);
    expect(dissolve.points.frustumCulled).toBe(false);
    expect(dissolve.points.visible).toBe(false);
    const posAttr = dissolve.points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const normAttr = dissolve.points.geometry.getAttribute("normal") as THREE.BufferAttribute;
    for (let i = 0; i < 32; i++) {
      const ax = Math.abs(posAttr.getX(i));
      const ay = Math.abs(posAttr.getY(i));
      const az = Math.abs(posAttr.getZ(i));
      expect(Math.max(ax, ay, az)).toBeCloseTo(0.5, 4);
      expect(Math.hypot(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i))).toBeCloseTo(1, 4);
    }
    expect(listMaterialHookIds(mat).some((id) => id.startsWith("surface-dissolve-"))).toBe(true);
    expect(mesh.customDepthMaterial).toBeInstanceOf(THREE.MeshDepthMaterial);
    expect(mesh.customDistanceMaterial).toBeInstanceOf(THREE.MeshDistanceMaterial);

    const stdShader = {
      uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    const fakeRenderer = undefined as unknown as THREE.WebGLRenderer;
    mat.onBeforeCompile(stdShader, fakeRenderer);
    expect(stdShader.vertexShader).toContain("vDissolveHome");
    expect(stdShader.fragmentShader).toContain("dissolveErosion");

    const depthShader = {
      uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.depth.uniforms),
      vertexShader: THREE.ShaderLib.depth.vertexShader,
      fragmentShader: THREE.ShaderLib.depth.fragmentShader,
    };
    mesh.customDepthMaterial!.onBeforeCompile(depthShader, fakeRenderer);
    expect(depthShader.fragmentShader).toContain("dissolveErosion");

    const distShader = {
      uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.distance.uniforms),
      vertexShader: THREE.ShaderLib.distance.vertexShader,
      fragmentShader: THREE.ShaderLib.distance.fragmentShader,
    };
    mesh.customDistanceMaterial!.onBeforeCompile(distShader, fakeRenderer);
    expect(distShader.fragmentShader).toContain("dissolveErosion");

    const mesh2 = new THREE.Mesh(geo, mat);
    const dissolve2 = createSurfaceDissolve(mesh2, { count: 64, seed: 7 });
    const hookIds = listMaterialHookIds(mat).filter((id) => id.startsWith("surface-dissolve-"));
    expect(hookIds.length).toBe(2);
    expect(hookIds[0]).not.toBe(hookIds[1]);
    dissolve.dispose();
    dissolve.dispose();
    expect(listMaterialHookIds(mat).filter((id) => id.startsWith("surface-dissolve-")).length).toBe(1);
    dissolve2.update(0.75, [1, 2, 3], 1.0);
    const sharedAfterD1 = {
      uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(sharedAfterD1, fakeRenderer);
    expect(sharedAfterD1.uniforms.uDissolveAmount.value).toBeCloseTo(0.75, 5);
    expect((sharedAfterD1.uniforms.uDissolveBrush.value as THREE.Vector3).toArray()).toEqual([1, 2, 3]);

    const clonedMat = mat.clone();
    expect(listMaterialHookIds(clonedMat).some((id) => id.startsWith("surface-dissolve-"))).toBe(true);
    clonedMat.dispose();

    dissolve2.update(0.45, [0.2, 0.3, 0.4], 1.5);
    expect(dissolve2.points.visible).toBe(true);
    expect(dissolve2.points.material.uniforms.uDissolveAmount.value).toBeCloseTo(0.45, 5);
    expect(dissolve2.points.material.uniforms.uDissolveTime.value).toBeCloseTo(1.5, 5);

    dissolve2.update(0);
    expect(dissolve2.points.visible).toBe(false);
    dissolve2.dispose();
    expect(mesh.customDepthMaterial).toBeUndefined();
    expect(mesh.customDistanceMaterial).toBeUndefined();
    expect(mesh2.customDepthMaterial).toBeUndefined();
    expect(mesh2.customDistanceMaterial).toBeUndefined();
    geo.dispose();
    mat.dispose();
  });

  test("post-optics: VolumetricFogPass albedo/shadow/blinds/spotlight, RainGlassEffect optics, bloom/FXAA helpers", () => {
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const fog = new VolumetricFogPass(cam, {
      intensity: 0.6,
      density: 0.04,
      scatteringAlbedo: 0.72,
      spotlight: { position: [1, 4, 2], direction: [0, -1, 0], radius: 14, intensity: 2.0 },
    });
    expect(fog.scatteringAlbedo).toBeCloseTo(0.72, 5);
    fog.scatteringAlbedo = 0.55;
    expect(fog.scatteringAlbedo).toBeCloseTo(0.55, 5);

    const depthTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    depthTex.needsUpdate = true;
    fog.setShadowMap(depthTex, new THREE.Matrix4(), 0.002);
    fog.setVenetianBlinds({
      windowOrigin: [-3.3, 2.4, -0.9],
      windowNormal: [1, 0, 0],
      windowSize: [4.4, 2.75],
      pitch: 0.08,
      slatDepth: 0.025,
      slatThickness: 0.0008,
      tiltRad: 0.55,
      slatCount: 20,
      roomBounds: { min: [-3.3, 0, -3.8], max: [4, 4.45, 2.8] },
    });
    const halfProjFlat = computeBlindProjectedHalfY(0.025, 0.0008, 0, [-1, 0.47, -0.27], [1, 0, 0]);
    const halfProjClosed = computeBlindProjectedHalfY(0.025, 0.0008, -0.55, [-1, 0.47, -0.27], [1, 0, 0]);
    expect(halfProjFlat).toBeGreaterThan(0.005);
    expect(halfProjClosed).toBeGreaterThan(halfProjFlat);

    const wallPX = computeBlindProjectedHalfY(0.025, 0.0008, 0.4, [-0.866, 0.5, 0], [1, 0, 0]);
    const wallNX = computeBlindProjectedHalfY(0.025, 0.0008, 0.4, [0.866, 0.5, 0], [-1, 0, 0]);
    const wallPZ = computeBlindProjectedHalfY(0.025, 0.0008, 0.4, [0, 0.5, -0.866], [0, 0, 1]);
    const wallNZ = computeBlindProjectedHalfY(0.025, 0.0008, 0.4, [0, 0.5, 0.866], [0, 0, -1]);
    const wallDiag = computeBlindProjectedHalfY(0.025, 0.0008, 0.4, [-0.866, 0.5, 0.015], [0.99985, 0, -0.017]);
    expect(wallNX).toBeCloseTo(wallPX, 5);
    expect(wallPZ).toBeCloseTo(wallPX, 5);
    expect(wallNZ).toBeCloseTo(wallPX, 5);
    expect(Math.abs(wallDiag - wallPX)).toBeLessThan(1e-3);

    const marchMat = (fog as unknown as { marchMat: THREE.ShaderMaterial }).marchMat;
    const beforeSunHalfProj = marchMat.uniforms.uBlindHalfProjY.value as number;
    fog.setSunDirection([0.1, 0.96, 0.25]);
    const afterSunHalfProj = marchMat.uniforms.uBlindHalfProjY.value as number;
    expect(afterSunHalfProj).not.toBeCloseTo(beforeSunHalfProj, 4);

    expect(marchMat.uniforms.uHasSolarDepth.value).toBe(1);
    expect(marchMat.uniforms.uBlindEnabled.value).toBe(1);
    expect(marchMat.uniforms.uSpotEnabled.value).toBe(1);
    expect(marchMat.fragmentShader).toContain("openingIntegral");
    expect(marchMat.fragmentShader).toContain("solarVisibility");
    expect(marchMat.fragmentShader).toContain("uScatteringAlbedo");
    depthTex.dispose();
    fog.dispose();

    const rain = new RainGlassEffect({
      intensity: 0.5,
      bevelDispersion: 0.85,
      rimSplash: 0.9,
      sprayExposureSec: 0.011,
    });
    expect(rain.bevelDispersion).toBeCloseTo(0.85, 5);
    expect(rain.rimSplash).toBeCloseTo(0.9, 5);
    expect(rain.sprayExposureSec).toBeCloseTo(0.011, 5);
    const rainFrag = rain.fragmentShader;
    expect(rainFrag).toContain("1.0 / 1.46");
    expect(rainFrag).toContain("0.045 * uBevelDispersion");
    expect(rainFrag).toContain("rainCrownSplash");
    rain.dispose();

    const defaultRain = new RainGlassEffect();
    expect(defaultRain.bevelDispersion).toBe(0);
    expect(defaultRain.rimSplash).toBe(0);
    expect(defaultRain.sprayExposureSec).toBeCloseTo(0.011, 5);
    defaultRain.dispose();

    expect(BLOOM_PREFILTER_DEFAULT_CAP).toBe(0.55);
    const capped = bloomPrefilterCap([10, 10, 10], 1.3, 0.6, 0.55);
    expect(capped[0]).toBeCloseTo(0.55, 5);
    expect(capped[1]).toBeCloseTo(0.55, 5);
    expect(capped[2]).toBeCloseTo(0.55, 5);
    const dark = bloomPrefilterCap([0.2, 0.2, 0.2], 1.3, 0.6, 0.55);
    expect(dark[0]).toBeCloseTo(0, 5);
    expect(BLOOM_PREFILTER_CAP_GLSL).toContain("0.55");
    expect(SELECTIVE_ALPHA_FXAA_GLSL).toContain("selectiveAlphaFxaa");
    expect(selectiveAlphaFxaa({ alphaThreshold: 0.5 })).toContain("0.500");
    expect(selectiveAlphaFxaa({ glsl3: false })).toContain("texture2D(");
  });

  test("grass & nature: synchronized snowPack uSnow cover and uncapped point-highlight river water", () => {
    const grass = createGrassField({ nearCount: 32, farCount: 32, snowPack: 0.35 });
    expect(grass.uniforms.uSnow.value).toBeCloseTo(0.35, 5);
    grass.setSnowPack(0.8);
    expect(grass.uniforms.uSnow.value).toBeCloseTo(0.8, 5);
    grass.update(1.5, 0.6);
    expect(grass.uniforms.uSnow.value).toBeCloseTo(0.6, 5);

    const terrainMat = new THREE.MeshStandardMaterial({ color: 0x3b4d2a });
    syncTerrainSnowColor(terrainMat, 0x3b4d2a, 1.0, 0.8);
    const expected = new THREE.Color(0x3b4d2a).lerp(new THREE.Color(SNOW_COVER_COLOR), 0.8);
    expect(terrainMat.color.r).toBeCloseTo(expected.r, 5);
    expect(terrainMat.color.g).toBeCloseTo(expected.g, 5);
    terrainMat.dispose();
    grass.dispose();

    const bed = createBedTexture({ x: [-5, 5], z: [-5, 5] }, [4, 4], () => ({
      bed: -1,
      flowX: 0.3,
      flowZ: 0,
      river: 1,
    }));
    const waterGeo = new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI * 0.5);
    const water = createRiverWater({
      geometry: waterGeo,
      bed,
      glitterStrength: 0.6,
      glitterSigma: 0.04,
    });
    expect(water.uniforms.uGlitterStrength.value).toBeCloseTo(0.6, 5);
    expect(water.uniforms.uGlitterSigma.value).toBeCloseTo(0.04, 5);
    expect(water.mesh.material.defines?.WATER_GLINT_CLASSIC).toBeUndefined();
    const waterFrag = water.mesh.material.fragmentShader;
    const glintElse =
      waterFrag.split("#ifdef WATER_GLINT_CLASSIC")[1]?.split("#else")[1]?.split("#endif")[0] ?? "";
    expect(glintElse).toContain("0.5 * F + 0.03");
    expect(glintElse).toContain("min(discD * discVis * pointHighlight * NoL, 26.0)");
    expect(glintElse).not.toContain("min(D * visibility * F * NoL, 60.0)");
    expect(waterFrag).toContain("sunDown > 0.0 && NoL > 0.0");
    expect(waterFrag).toContain("smoothstep(0.0, 0.08, sunDown)");
    water.dispose();
    waterGeo.dispose();
    bed.texture.dispose();
  });
});
