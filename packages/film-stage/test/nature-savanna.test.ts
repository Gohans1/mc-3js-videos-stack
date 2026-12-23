import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { createLightingRig } from "../src/lights";
import { createDualHdriSky } from "../src/sky";
import {
  applyWorldLighting,
  axisSteps,
  createAcaciaTree,
  createBiasedGround,
  createDaylightTrack,
  createFoliageMaterial,
  createGrassFieldLOD,
  createTroddenGrass,
  signedFbm,
  growAcaciaSpecies,
  growGardenTreeSpecies,
  growSpruceSpecies,
  jittered,
  signedNoise2,
  plantSpecies,
  SAVANNA_DAYLIGHT_MOODS,
  SAVANNA_SKY_FILES,
  smoothMin,
  sowGrassField,
  WORLD_LIGHTING_PRESETS,
} from "../src/nature";

function makeSolidDataTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

describe("savanna & lion-stare parity in film-stage/nature", () => {
  test("SAVANNA_DAYLIGHT_MOODS, WORLD_LIGHTING_PRESETS, and applyWorldLighting match lion-stare", () => {
    expect(SAVANNA_SKY_FILES.day.url).toBe("hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr");
    expect(SAVANNA_SKY_FILES.day.sunOffsetDeg).toBe(56);
    expect(SAVANNA_SKY_FILES.night.url).toBe("hdri/qwantani_night_puresky_4k.hdr");
    expect(SAVANNA_SKY_FILES.night.sunOffsetDeg).toBe(54);
    expect(SAVANNA_SKY_FILES.night.tintEnvironment).toBe(false);

    expect(SAVANNA_DAYLIGHT_MOODS.morning.gain).toBeCloseTo(1.05, 5);
    expect(SAVANNA_DAYLIGHT_MOODS.morning.haze).toBe("#cbcbc2");
    expect(SAVANNA_DAYLIGHT_MOODS.morning.hazeAmount).toBeCloseTo(0.34, 5);
    expect(SAVANNA_DAYLIGHT_MOODS.gold.gain).toBe(1);
    expect(SAVANNA_DAYLIGHT_MOODS.night.sky).toBe("night");
    expect(SAVANNA_DAYLIGHT_MOODS.night.gain).toBeCloseTo(0.62, 5);
    expect(SAVANNA_DAYLIGHT_MOODS.night.tint).toBe("#5f8cf0");
    expect(SAVANNA_DAYLIGHT_MOODS.night.exposure).toBeCloseTo(1.6, 5);
    expect(SAVANNA_DAYLIGHT_MOODS.night.env).toBeCloseTo(1.4, 5);
    expect(SAVANNA_DAYLIGHT_MOODS.night.disc).toBeCloseTo(0.016, 5);
    expect(SAVANNA_DAYLIGHT_MOODS.noon.sky).toBe("day");
    expect(SAVANNA_DAYLIGHT_MOODS.dusk.sky).toBe("sunset");
    expect(SAVANNA_DAYLIGHT_MOODS.dawn.sky).toBe("sunset");

    const nightSample = createDaylightTrack(
      [{ t: 0, mood: "night", az: 268, el: 24, disc: [108.5, 37.5] }],
      SAVANNA_DAYLIGHT_MOODS,
    ).at(0);
    expect(nightSample.sky.from).toBe("night");
    expect(nightSample.sky.disc?.azimuth).toBeCloseTo(108.5, 5);

    const scene = new THREE.Scene();
    const rig = createLightingRig(scene);
    let exposure = 1;
    const post = { config: { saturation: 1 }, setExposure: (v: number) => (exposure = v) };
    let boundsHit: [number, number] = [0, 0];
    let droughtHit = -1;
    const huntApplied = applyWorldLighting("savannaHunt", {
      lightingRig: rig,
      scene,
      post,
      drought: 0.4,
      ground: {
        setShadowBounds: (c, r) => {
          const v = Array.isArray(c) ? c[0] : (c as THREE.Vector3).x;
          boundsHit = [v, r ?? 0];
        },
        setDrought: (d) => {
          droughtHit = d;
        },
      },
    });
    expect(huntApplied.preset.id).toBe("savannaHunt");
    expect(rig.hemisphere.intensity).toBeCloseTo(1.7, 5);
    expect(rig.ambient.intensity).toBe(0);
    expect(exposure).toBeCloseTo(1.7, 5);
    expect(boundsHit[0]).toBeCloseTo(-8.2, 5);
    expect(boundsHit[1]).toBeCloseTo(10.5, 5);
    expect(droughtHit).toBeCloseTo(0.4, 5);

    const roomEnv = makeSolidDataTexture(120, 120, 120);
    const homeApplied = applyWorldLighting(WORLD_LIGHTING_PRESETS.homeEvening, {
      lightingRig: rig,
      scene,
      post,
      roomEnv,
    });
    expect(homeApplied.preset.indoors).toBe(true);
    expect(scene.environment).toBe(roomEnv);
    expect(scene.environmentIntensity).toBeCloseTo(0.5, 5);

    const campPost = { config: { saturation: 1 }, setExposure: () => {} };
    for (let frame = 0; frame < 20; frame++) {
      applyWorldLighting("prehistoricCamp", { lightingRig: rig, scene, post: campPost });
    }
    expect(campPost.config.saturation).toBeCloseTo(1 + SAVANNA_DAYLIGHT_MOODS.night.saturation, 5);

    roomEnv.dispose();
    rig.dispose();
  });

  test("noise2, fbm, smoothMin, axisSteps, and jittered helpers match ground truth", () => {
    const n = signedNoise2(1.7, -2.3);
    expect(n).toBeGreaterThanOrEqual(-1);
    expect(n).toBeLessThanOrEqual(1);

    const f = signedFbm(3.1, -4.2, 3);
    expect(f).toBeGreaterThan(-1.1);
    expect(f).toBeLessThan(1.1);
    expect(signedFbm(3.1, -4.2, 3)).toBe(f);

    expect(smoothMin(2, 2.4, 1)).toBeLessThan(2);
    expect(smoothMin(2, 5, 1)).toBe(2);
    expect(smoothMin(2, 5, 0)).toBe(2);

    const steps = axisSteps(-10, 10, [[-2, 2]], 0.5, 0.1);
    expect(steps[0]).toBe(-10);
    expect(steps[steps.length - 1]!).toBeGreaterThanOrEqual(10);

    const spots = jittered({ x: [-8, 8], z: [-8, 8] }, () => 1.5, () => true, 12, 4);
    expect(spots.length).toBeGreaterThan(10);
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const d2 = (spots[i]!.x - spots[j]!.x) ** 2 + (spots[i]!.z - spots[j]!.z) ** 2;
        expect(d2).toBeGreaterThanOrEqual(1.5 * 1.5 - 1e-6);
      }
    }
  });

  test("createBiasedGround injects groundTwist 0.61, distant scrub, drought, damp, and shadow bounds", async () => {
    const tex = makeSolidDataTexture(160, 140, 110);
    const layer = { tile: 2.4, textures: { diffuse: tex, normal: tex, arm: tex } };
    const ground = await createBiasedGround({
      name: "TestSavanna",
      xs: axisSteps(-6, 6, [[-2, 2]], 2),
      zs: axisSteps(-6, 6, [[-2, 2]], 2),
      height: (x, z) => (x + z) * 0.05,
      base: layer,
      cover: layer,
      coverAt: () => 0.85,
      wetAt: (x, z) => Math.max(0, 1 - Math.hypot(x, z) * 0.3),
      distant: { color: "#6f7638", from: 130 },
    });

    ground.setDrought(0.75);
    ground.setDamp(0.9);
    ground.setShadowBounds(4, -3, 12);
    expect(ground.uniforms.uDrought!.value).toBeCloseTo(0.75, 5);
    expect(ground.uniforms.uDamp!.value).toBeCloseTo(0.9, 5);
    expect((ground.uniforms.uShadowCentre!.value as THREE.Vector3).x).toBe(4);
    expect((ground.uniforms.uShadowCentre!.value as THREE.Vector3).z).toBe(-3);
    expect(ground.uniforms.uShadowReach!.value).toBe(12);
    expect(ground.uniforms.uFarFrom!.value).toBe(130);

    const fakeShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    ground.material.onBeforeCompile(fakeShader, {} as THREE.WebGLRenderer);
    expect(fakeShader.fragmentShader).toContain("* 0.61 + 0.37");
    expect(fakeShader.fragmentShader).toContain("nFbm(xz * 0.21)");
    expect(fakeShader.fragmentShader).toContain("nFbm(xz * 0.07 + 9.0)");
    expect(fakeShader.fragmentShader).toContain("max(ha, hb) - 0.2");
    expect(fakeShader.fragmentShader).toContain("outsideShadowMap(vGround) * vBlend.x");
    expect(fakeShader.fragmentShader).toContain("uDrought");
    expect(fakeShader.fragmentShader).toContain("uDamp");

    ground.dispose();
    tex.dispose();
  });

  test("createFoliageMaterial relief/mute/exactAlpha and plantSpecies 45m spatial chunks", () => {
    const normalTex = makeSolidDataTexture(128, 128, 255);
    const defaultLeaf = createFoliageMaterial({ leaf: true });
    expect(defaultLeaf.uniforms.uMute.value).toBeCloseTo(0.13, 5);

    const exactLeaf = createFoliageMaterial({
      leaf: true,
      mute: 0,
      relief: 1.5,
      exactAlpha: true,
      normalMap: normalTex,
    });
    expect(exactLeaf.uniforms.uMute.value).toBe(0);
    expect(exactLeaf.material.normalScale.x).toBeCloseTo(1.5, 5);
    const fakeShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    exactLeaf.material.onBeforeCompile(fakeShader, {} as THREE.WebGLRenderer);
    expect(fakeShader.fragmentShader).toContain("1.0 + lod * 0.2");
    expect(fakeShader.fragmentShader).toContain("smoothstep(0.12, 0.75, plantAo)");

    const box = new THREE.BoxGeometry(0.5, 1, 0.5);
    const species = [
      [{ geometry: box, material: exactLeaf.material, depth: exactLeaf.depth }],
      [{ geometry: box, material: exactLeaf.material, depth: exactLeaf.depth }],
      [{ geometry: box, material: exactLeaf.material, depth: exactLeaf.depth }],
    ];
    const group = plantSpecies(
      species,
      [
        { x: 2, y: 0, z: 2, turn: 0.4, size: 1, lod: 0, lean: 0.2 },
        { x: 55, y: 0, z: 2, turn: 1.1, size: 1.2, lod: 2 },
      ],
      "TestTrees",
      { cast: (lod) => lod < 2 },
    );
    expect(group.children.length).toBe(2);
    const l0 = group.children.find((c) => c.name === "TestTrees L0") as THREE.InstancedMesh;
    const l2 = group.children.find((c) => c.name === "TestTrees L2") as THREE.InstancedMesh;
    expect(l0.castShadow).toBe(true);
    expect(l2.castShadow).toBe(false);

    box.dispose();
    defaultLeaf.dispose();
    exactLeaf.dispose();
    normalTex.dispose();
  });

  test("createAcaciaTree dome leaf fix, growAcaciaSpecies, and growGardenTreeSpecies", () => {
    const domeTree = createAcaciaTree({ crown: "dome", height: 9, reach: 4.3, trunk: 2.3, seed: 5 });
    expect(domeTree.leafGeometry.getIndex()!.count / 6).toBeGreaterThan(200);
    domeTree.dispose();

    const umbrellaTree = createAcaciaTree({ crown: "umbrella", height: 7.5, reach: 4.8, trunk: 3.6, seed: 19 });
    const umbPos = umbrellaTree.trunkGeometry.getAttribute("position") as THREE.BufferAttribute;
    let umbMinY = Infinity;
    for (let i = 0; i < umbPos.count; i++) {
      if (Math.hypot(umbPos.getX(i), umbPos.getZ(i)) < 1) {
        umbMinY = Math.min(umbMinY, umbPos.getY(i));
      }
    }
    expect(umbMinY).toBeGreaterThan(-0.1);
    expect(umbMinY).toBeLessThan(0.05);
    umbrellaTree.dispose();

    const acaciaDefaultBark = growAcaciaSpecies({ height: 8, reach: 5, trunk: 3.8, seed: 19 });
    expect(acaciaDefaultBark.wood.material.map!.wrapS).toBe(THREE.RepeatWrapping);
    expect(acaciaDefaultBark.wood.material.map!.wrapT).toBe(THREE.RepeatWrapping);
    const spPos = acaciaDefaultBark[0]![0]!.geometry.getAttribute("position") as THREE.BufferAttribute;
    let spMinY = Infinity;
    for (let i = 0; i < spPos.count; i++) {
      if (Math.hypot(spPos.getX(i), spPos.getZ(i)) < 1) {
        spMinY = Math.min(spMinY, spPos.getY(i));
      }
    }
    expect(spMinY).toBeGreaterThan(-0.1);
    expect(spMinY).toBeLessThan(0.05);
    acaciaDefaultBark.dispose();

    const barkTex = makeSolidDataTexture(140, 120, 95);
    const barkNorm = makeSolidDataTexture(128, 128, 255);
    const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, normalMap: barkNorm });

    const acacia = growAcaciaSpecies({ height: 8, reach: 5, trunk: 3.8, seed: 19, bark: barkMat });
    expect(acacia.length).toBe(3);
    expect(acacia.wood.material.normalScale.x).toBeCloseTo(1.5, 5);
    expect(acacia.wood.material.color.r).toBeCloseTo(new THREE.Color("#a89b88").multiplyScalar(2).r, 4);
    expect(acacia.leaf.uniforms.uMute.value).toBe(0);
    const leafImg = acacia.leaf.material.map!.image as { width: number; height: number };
    expect(leafImg.width).toBe(1024);
    expect(leafImg.height).toBe(1024);
    acacia.dispose();

    const garden = growGardenTreeSpecies({ height: 9, reach: 4.3, trunk: 2.3, seed: 5 });
    expect(garden.length).toBe(3);
    expect(garden[0]![1]!.geometry.getIndex()!.count / 6).toBeGreaterThan(500);
    garden.dispose();

    barkMat.dispose();
    barkTex.dispose();
    barkNorm.dispose();
  }, 15000);

  test("growSpruceSpecies supports procedural fallback and custom branch/bark maps", () => {
    const barkTex = makeSolidDataTexture(140, 120, 95);
    const barkNorm = makeSolidDataTexture(128, 128, 255);
    const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, normalMap: barkNorm });

    const spruceFallback = growSpruceSpecies({ height: 10.5, reach: 2.5, skirt: 0.5, seed: 14 });
    expect(spruceFallback.length).toBe(3);
    expect(spruceFallback.wood.material.map!.wrapS).toBe(THREE.RepeatWrapping);
    expect(spruceFallback.wood.material.map!.wrapT).toBe(THREE.RepeatWrapping);
    expect(spruceFallback[0]![0]!.geometry.getAttribute("position").count).toBeGreaterThan(
      spruceFallback[2]![0]!.geometry.getAttribute("position").count,
    );
    spruceFallback.dispose();

    const branchMap = makeSolidDataTexture(80, 110, 60);
    const spruceCustom = growSpruceSpecies({
      height: 13,
      reach: 2.9,
      skirt: 1.5,
      seed: 3,
      bark: barkMat,
      branchColorMap: branchMap,
      branchNormalMap: barkNorm,
    });
    expect(spruceCustom.wood.material.map).toBe(barkTex);
    expect(spruceCustom.leaf.material.map).toBe(branchMap);
    expect(spruceCustom.leaf.material.normalMap).toBe(barkNorm);
    spruceCustom.dispose();

    barkMat.dispose();
    barkTex.dispose();
    barkNorm.dispose();
    branchMap.dispose();
  });

  test("createTroddenGrass lean/setShadowBounds and createGrassFieldLOD/sowGrassField 3-LOD chunks", () => {
    const trodden = createTroddenGrass({
      spots: [
        { x: 0, y: 0, z: 0, turn: 0.5, size: 1, lean: 0.25 },
        { x: 1, y: 0, z: 1, turn: 1.2, size: 0.9 },
      ],
      blades: 10,
    });
    const m0 = new THREE.Matrix4();
    trodden.mesh.getMatrixAt(0, m0);
    expect(Math.abs(m0.elements[1]!)).toBeGreaterThan(0.01);
    trodden.setShadowBounds(-3, 2, 14);
    expect(trodden.uniforms.uShadowCentre.value.x).toBe(-3);
    expect(trodden.uniforms.uShadowCentre.value.z).toBe(2);
    expect(trodden.uniforms.uShadowReach.value).toBe(14);
    trodden.dispose();

    const species = createGrassFieldLOD(
      { blades: 50, tall: [0.26, 0.72], wide: 0.0034, spread: 0.1, bend: 0.8, seeds: 4, seed: 13 },
      { base: "#4c4a1c", tip: "#a09448", straw: "#cbb67e", dry: 0.36, through: "#dfc766" },
    );
    expect(species.length).toBe(3);
    const v0 = species[0]![0]!.geometry.getAttribute("position").count;
    const v1 = species[1]![0]!.geometry.getAttribute("position").count;
    const v2 = species[2]![0]!.geometry.getAttribute("position").count;
    expect(v0).toBeGreaterThan(v1);
    expect(v1).toBeGreaterThan(v2);

    const sown = sowGrassField(
      species,
      [
        { x: 0, y: 0, z: 0, turn: 0.2, size: 1, lod: 0, lean: 0.15 },
        { x: 60, y: 0, z: 0, turn: 0.9, size: 1.1, lod: 2 },
      ],
      "SavannaGrass",
      { disposeSpecies: true },
    );
    expect(sown.children.length).toBe(2);
    const g0 = sown.children.find((c) => c.name === "SavannaGrass L0") as THREE.InstancedMesh;
    const g2 = sown.children.find((c) => c.name === "SavannaGrass L2") as THREE.InstancedMesh;
    expect(g0.castShadow).toBe(true);
    expect(g2.castShadow).toBe(false);
    sown.setWind(1.4);
    sown.setDrought(0.65);
    sown.setShadowBounds(2, -5, 18);
    sown.update(3.25);
    expect(sown.uniforms.uWind.value).toBeCloseTo(1.4, 5);
    expect(sown.uniforms.uDrought.value).toBeCloseTo(0.65, 5);
    expect(sown.uniforms.uShadowCentre.value.x).toBe(2);
    expect(sown.uniforms.uShadowCentre.value.z).toBe(-5);
    expect(sown.uniforms.uShadowReach.value).toBe(18);
    expect(sown.uniforms.uTime.value).toBeCloseTo(3.25, 5);
    sown.dispose();
  });

  test("createDualHdriSky keeps SAVANNA_SKY_FILES.night environment untinted when tintEnvironment is false", async () => {
    const makeHdr = (r: number, g: number, b: number) => {
      const data = new Float32Array(8 * 4 * 4);
      for (let i = 0; i < 32; i++) data.set([r, g, b, 1], i * 4);
      const tex = new THREE.DataTexture(data, 8, 4, THREE.RGBAFormat, THREE.FloatType);
      tex.image = { width: 8, height: 4, data };
      tex.mapping = THREE.EquirectangularReflectionMapping;
      return tex;
    };
    const makeCube = () => {
      const cube = new THREE.CubeTexture(
        Array.from({ length: 6 }, () => ({ width: 64, height: 64 }) as unknown as HTMLImageElement),
      );
      cube.isPMREMTexture = true;
      return { texture: cube, dispose: () => cube.dispose() };
    };
    const dayTex = makeHdr(0.8, 0.8, 0.8);
    const nightTex = makeHdr(0.2, 0.35, 0.6);
    const envDay = makeCube();
    const envNight = makeCube();
    const origHdrLoad = HDRLoader.prototype.loadAsync;
    const origFromEquirect = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origDispose = THREE.PMREMGenerator.prototype.dispose;
    let renderCalls = 0;
    HDRLoader.prototype.loadAsync = async (url: string) => (url.includes("night") ? nightTex : dayTex);
    let idx = 0;
    THREE.PMREMGenerator.prototype.fromEquirectangular = () =>
      (idx++ === 0 ? envDay : envNight) as unknown as THREE.WebGLCubeRenderTarget;
    THREE.PMREMGenerator.prototype.dispose = () => {};
    const fakeRenderer = {
      autoClear: true,
      getRenderTarget: () => null,
      setRenderTarget() {},
      render() {
        renderCalls++;
      },
    } as unknown as THREE.WebGLRenderer;

    try {
      const sky = await createDualHdriSky(fakeRenderer, {
        skies: SAVANNA_SKY_FILES,
        groundBounce: false,
      });
      const scene = new THREE.Scene();
      const nightSample = createDaylightTrack(
        [{ t: 0, mood: "night", az: 128, el: 48, env: 1, gain: 0.5, turn: 200 }],
        SAVANNA_DAYLIGHT_MOODS,
      ).at(0);
      sky.set(scene, nightSample.sky, nightSample.env);
      expect(scene.environment).toBe(sky.skies.night!.env);
      expect(scene.environment).toBe(envNight.texture);
      expect(renderCalls).toBe(0);
      expect(sky.envTint.r).toBeCloseTo(1, 5);
      expect(sky.envTint.g).toBeCloseTo(1, 5);
      expect(sky.envTint.b).toBeCloseTo(1, 5);
      expect(scene.environmentIntensity).toBeGreaterThan(0);
      sky.dispose();
    } finally {
      HDRLoader.prototype.loadAsync = origHdrLoad;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origFromEquirect;
      THREE.PMREMGenerator.prototype.dispose = origDispose;
      dayTex.dispose();
      nightTex.dispose();
    }
  });
});
