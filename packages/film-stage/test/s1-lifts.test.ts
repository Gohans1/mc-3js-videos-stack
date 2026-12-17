import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import {
  applyLightingRig,
  computeDirectionalShadowBias,
  createDualCascadeSun,
  createLightingRig,
} from "../src/lights";
import { lightsAt } from "../src/lights-meta";
import { addMaterialHook, hasMaterialHook, listMaterialHookIds } from "../src/material-hooks";
import {
  axisSteps,
  createAcaciaTree,
  createBedTexture,
  createDaylightTrack,
  createFoliageMaterial,
  createLayeredTerrain,
  createRiverWater,
  createSingleLeaves,
  createSpruceTree,
  createTaperedTube,
  createTroddenGrass,
  roundTip,
  tensorGrid,
} from "../src/nature";
import { configureShadowLight } from "../src/shadows";
import { createCloudLayer, createDualHdriSky, createDuskDome } from "../src/sky";
import { clearGlass } from "../src/surfaces";

function makeSolidDataTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function makeHdrEquirectTexture(r: number, g: number, b: number): THREE.DataTexture {
  const w = 8;
  const h = 4;
  const data = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 1;
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  tex.image = { width: w, height: h, data };
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

describe("stream 1 film-stage lifts and bug fixes", () => {
  test("macro shadow bias drops floors when shadow extent <= 2 and configureShadowLight scales down for tabletop width <= 4", () => {
    const macro = computeDirectionalShadowBias(0.95, 4096, 0.1, 20);
    expect(macro.normalBias).toBeLessThanOrEqual(0.001);
    expect(macro.normalBias).toBeGreaterThanOrEqual(0.0002);
    expect(macro.bias).toBeLessThanOrEqual(-0.000005);

    const light = new THREE.DirectionalLight("#ffffff", 1);
    const configured = configureShadowLight(light, {
      extent: 1.6,
      mapSize: 4096,
      near: 0.1,
      far: 12,
    });
    expect(configured.light.shadow.normalBias).toBeLessThanOrEqual(0.001);
    expect(configured.light.shadow.bias).toBeLessThanOrEqual(-0.000005);
  });

  test("per-practical shadow overrides propagate through lights-meta and syncPracticals", () => {
    const a = {
      id: "lamp",
      name: "Lamp",
      kind: "spot" as const,
      color: "#ffcf99",
      intensity: 8,
      at: [0, 2, 0] as [number, number, number],
      target: [0, 0, 0] as [number, number, number],
      castShadow: true,
      shadowMapSize: 512,
      shadowBias: -0.0001,
      shadowNormalBias: 0.005,
      shadowRadius: 1.5,
    };
    const b = {
      ...a,
      shadowMapSize: 1024,
      shadowBias: -0.0003,
      shadowNormalBias: 0.015,
      shadowRadius: 3.5,
    };
    const stateAtStart = lightsAt([{ t: 0, practicals: [a] }, { t: 2, practicals: [b] }], 0.5);
    expect(stateAtStart.practicals[0]?.shadowMapSize).toBe(512);
    const stateAtMid = lightsAt([{ t: 0, practicals: [a] }, { t: 2, practicals: [b] }], 1);
    const mid = stateAtMid.practicals[0]!;
    expect(mid.shadowMapSize).toBe(1024);
    expect(mid.shadowBias).toBeCloseTo(-0.0003, 6);
    expect(mid.shadowNormalBias).toBeCloseTo(0.015, 6);
    expect(mid.shadowRadius).toBeCloseTo(3.5, 6);

    const scene = new THREE.Scene();
    const rig = createLightingRig(scene);
    applyLightingRig(rig, stateAtStart);
    const handle = rig.practicals.get("lamp");
    expect(handle).toBeDefined();
    expect(handle!.light.shadow.mapSize.x).toBe(512);
    expect(handle!.light.shadow.bias).toBeCloseTo(-0.0001, 6);
    expect(handle!.light.shadow.normalBias).toBeCloseTo(0.005, 6);
    expect(handle!.light.shadow.radius).toBeCloseTo(1.5, 6);

    let disposedMap = false;
    handle!.light.shadow.map = {
      dispose() {
        disposedMap = true;
      },
    } as unknown as THREE.WebGLRenderTarget;
    applyLightingRig(rig, stateAtMid);
    expect(disposedMap).toBe(true);
    expect(handle!.light.shadow.mapSize.x).toBe(1024);
    expect(handle!.light.shadow.bias).toBeCloseTo(-0.0003, 6);
    expect(handle!.light.shadow.normalBias).toBeCloseTo(0.015, 6);
    expect(handle!.light.shadow.radius).toBeCloseTo(3.5, 6);
    rig.dispose();
  });

  test("nature dryMask guard and addMaterialHook composition on nature and clearGlass", async () => {
    const tex = makeSolidDataTexture(160, 140, 110);
    const layer = {
      tile: 4,
      textures: { diffuse: tex, normal: tex, arm: tex },
    };
    const terrain = await createLayeredTerrain({
      xs: axisSteps(-4, 4, [[0, 0]], 2),
      zs: axisSteps(-4, 4, [[0, 0]], 2),
      heightAt: (x, z) => (x + z) * 0.1,
      layers: [layer, layer, layer],
      wetLine: 0,
      weedAmount: 0.45,
      weedColor: "#4f6830",
    });

    expect(terrain.uniforms.uWetLine.value).toBe(0);
    expect((terrain.uniforms.uWeed.value as THREE.Vector4).w).toBeCloseTo(0.45, 4);
    terrain.setWeed(0.8, "#557722");
    expect((terrain.uniforms.uWeed.value as THREE.Vector4).w).toBeCloseTo(0.8, 4);

    const fakeTerrainShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    terrain.material.onBeforeCompile(fakeTerrainShader, {} as THREE.WebGLRenderer);
    expect(fakeTerrainShader.fragmentShader).toContain(
      "uWetLine > 0.0 ? smoothstep(-0.07, -0.01, vGround.y - uWaterLevel) : 0.3",
    );
    expect(fakeTerrainShader.fragmentShader).toContain("uWeed");

    const foliage = createFoliageMaterial({ night: 0.6, dusk: 0.3, mute: 0.2, evening: 0.5 });
    expect(foliage.uniforms.uNight.value).toBeCloseTo(0.6, 4);
    expect(foliage.uniforms.uDusk.value).toBeCloseTo(0.3, 4);
    foliage.setMood({ night: 0.1, evening: 0.9 });
    expect(foliage.uniforms.uNight.value).toBeCloseTo(0.1, 4);
    expect(foliage.uniforms.uEvening.value).toBeCloseTo(0.9, 4);

    let extraRan = false;
    addMaterialHook(foliage.material, {
      id: "extra-foliage-test",
      key: "extra-foliage-test",
      onBeforeCompile() {
        extraRan = true;
      },
    });
    const fakeFoliageShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    foliage.material.onBeforeCompile(fakeFoliageShader, {} as THREE.WebGLRenderer);
    expect(extraRan).toBe(true);
    expect(listMaterialHookIds(foliage.material)).toContain("extra-foliage-test");

    const glass = clearGlass({ faceOpacity: 0.1, edgeOpacity: 0.5, lamps: false });
    expect(hasMaterialHook(glass, "clear-glass-fresnel")).toBe(true);
    let stackedGlassHookRan = false;
    addMaterialHook(glass, {
      id: "stacked-glass-test",
      key: "stacked-glass-test",
      onBeforeCompile() {
        stackedGlassHookRan = true;
      },
    });
    const fakeGlassShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    glass.onBeforeCompile(fakeGlassShader, {} as THREE.WebGLRenderer);
    expect(stackedGlassHookRan).toBe(true);
    expect(fakeGlassShader.fragmentShader).toContain("uGlassFace");
    expect(fakeGlassShader.fragmentShader).toContain("reflectedLight.indirectSpecular");

    terrain.dispose();
    foliage.dispose();
    glass.dispose();
    tex.dispose();
  });

  test("nature R8 river water, single leaves, daylight track, trees, and trodden grass", () => {
    const bed = createBedTexture({ x: [-5, 5], z: [-5, 5] }, [8, 8], () => ({
      bed: -1,
      flowX: 0.4,
      flowZ: 0,
      river: 1,
    }));
    const waterGeo = new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI * 0.5);
    const water = createRiverWater({
      geometry: waterGeo,
      bed,
      maxRings: 72,
      bedColor: [0.14, 0.19, 0.15],
    });
    expect(water.mesh.material.defines.RINGS).toBe(72);
    for (let i = 0; i < 72; i++) {
      water.rings.push({ x: i * 0.1, z: 0, age: 0.2, strength: 0.5 });
    }
    water.update(1.5);
    expect(water.uniforms.uRingCount.value).toBe(72);
    water.dispose();
    waterGeo.dispose();
    bed.texture.dispose();

    const sphere = new THREE.SphereGeometry(1, 8, 6);
    const leaves = createSingleLeaves(sphere, { seed: 9, targetCount: 100 });
    expect(leaves.getAttribute("position").count).toBe(400);
    sphere.dispose();
    leaves.dispose();

    const track = createDaylightTrack([
      { t: 0, mood: "sunny", az: 45, el: 30 },
      { t: 5, mood: "sunset", az: 90, el: 10, cool: 0.42 },
    ]);
    const s = track.at(5);
    expect(s.warm).toBeGreaterThan(0);
    expect(s.cool).toBeCloseTo(0.42, 5);
    expect(s.sky.disc?.size).toBeGreaterThan(0);

    expect(roundTip(0.8)(1)).toBeCloseTo(0, 5);
    const grid = tensorGrid(axisSteps(-1, 1, [[0, 0]], 1), axisSteps(-1, 1, [[0, 0]], 1), () => 0.5);
    expect(grid.getAttribute("position").count).toBeGreaterThan(0);
    grid.dispose();
    const tube = createTaperedTube(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0.2, 2, 0),
      ]),
      6,
      6,
      0.2,
      roundTip(0.8),
    );
    expect(tube.getAttribute("position").count).toBeGreaterThan(0);
    tube.dispose();

    const acacia = createAcaciaTree({ seed: 3 });
    expect(acacia.group.children.length).toBeGreaterThan(0);
    acacia.dispose();

    const spruce = createSpruceTree({ seed: 5 });
    expect(spruce.group.children.length).toBeGreaterThan(0);
    spruce.dispose();

    const grass = createTroddenGrass({
      spots: [
        { x: 0, y: 0, z: 0, turn: 0.3, size: 1 },
        { x: 1, y: 0, z: 0, turn: 1.2, size: 0.9 },
      ],
      blades: 12,
    });
    grass.tread([[0, 0, 0.9, 0.8]]);
    grass.update(1.5);
    expect(grass.mesh.count).toBe(2);
    expect(grass.uniforms.uTrodden.value[0]?.z).toBeCloseTo(0.9, 5);
    grass.dispose();
  });

  test("sky night IBL chromatic tint, uCover storm cloud uniform, dusk dome, and dual cascade sun", async () => {
    const dayTex = makeHdrEquirectTexture(0.8, 0.8, 0.8);
    const nightTex = makeHdrEquirectTexture(0.9, 0.45, 0.25);
    const makeCubePmrem = (): { texture: THREE.CubeTexture; dispose: () => void } => {
      const cube = new THREE.CubeTexture(
        Array.from({ length: 6 }, () => ({ width: 256, height: 256 }) as unknown as HTMLImageElement),
      );
      cube.isPMREMTexture = true;
      return {
        texture: cube,
        dispose() {
          cube.dispose();
        },
      };
    };
    const origHdrLoad = HDRLoader.prototype.loadAsync;
    const origPmremEquirect = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origPmremDispose = THREE.PMREMGenerator.prototype.dispose;
    HDRLoader.prototype.loadAsync = async (url: string) =>
      url.includes("night") ? nightTex : dayTex;
    const envDay = makeCubePmrem();
    const envNight = makeCubePmrem();
    const pmremCalls: THREE.Texture[] = [];
    const createdTintedCubes: { texture: THREE.CubeTexture; dispose: () => void }[] = [];
    THREE.PMREMGenerator.prototype.fromEquirectangular = (tex: THREE.Texture) => {
      pmremCalls.push(tex);
      if (pmremCalls.length === 1) return envDay as unknown as THREE.WebGLRenderTarget;
      if (pmremCalls.length === 2) return envNight as unknown as THREE.WebGLRenderTarget;
      const tinted = makeCubePmrem();
      createdTintedCubes.push(tinted);
      return tinted as unknown as THREE.WebGLRenderTarget;
    };
    THREE.PMREMGenerator.prototype.dispose = () => {};

    let renderCalls = 0;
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
        skies: {
          day: { url: "day.hdr", tint: "#ffffff" },
          night: { url: "night.hdr", tint: "#5588ff" },
        },
        groundBounce: false,
      });
      const scene = new THREE.Scene();
      const mixNight = {
        from: "day",
        to: "night",
        mix: 1,
        turnFrom: 0,
        turnTo: 0,
        gainFrom: 1,
        gainTo: 1,
        haze: "#1a2438",
        hazeAmount: 0.2,
        cover: 0.75,
      };
      sky.set(scene, mixNight, 1);
      expect(sky.envTint.b).toBeGreaterThan(sky.envTint.r);
      expect(renderCalls).toBe(1);
      expect(pmremCalls).toHaveLength(3);
      expect(pmremCalls[2]!.mapping).toBe(THREE.EquirectangularReflectionMapping);
      expect(scene.environment).toBe(createdTintedCubes[0]!.texture);
      expect(scene.environment).not.toBe(envNight.texture);

      sky.set(scene, mixNight, 1);
      expect(renderCalls).toBe(1);
      expect(pmremCalls).toHaveLength(3);

      const domeUniforms = (sky.dome.material as THREE.ShaderMaterial).uniforms;
      expect(domeUniforms.uCover.value).toBeCloseTo(0.75, 5);
      sky.dispose();
    } finally {
      HDRLoader.prototype.loadAsync = origHdrLoad;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origPmremEquirect;
      THREE.PMREMGenerator.prototype.dispose = origPmremDispose;
      dayTex.dispose();
      nightTex.dispose();
      envDay.dispose();
      envNight.dispose();
      for (const cube of createdTintedCubes) cube.dispose();
    }

    const clouds = createCloudLayer();
    clouds.update(2.0, [0.4, -0.2]);
    expect(clouds.uniforms.cloudShift.value.length()).toBeGreaterThan(0);
    clouds.dispose();

    const dusk = createDuskDome({ amount: 0.4 });
    dusk.setAmount(0.85);
    expect(dusk.uniforms.amount.value).toBeCloseTo(0.85, 5);
    dusk.dispose();

    const origLightsBegin = THREE.ShaderChunk.lights_fragment_begin;
    try {
      const key = new THREE.DirectionalLight("#fff2d6", 3.5);
      key.position.set(10, 20, 5);
      const farSun = createDualCascadeSun({ mapSize: 2048 });
      const patchedChunk = THREE.ShaderChunk.lights_fragment_begin;
      expect(patchedChunk).toContain("nearSunCascade");
      expect(patchedChunk).toContain("#if NUM_DIR_LIGHT_SHADOWS >= 2");
      expect(patchedChunk).toContain("#elif UNROLLED_LOOP_INDEX == 1");
      farSun.follow(key, [0, 0, 0], 50);
      expect(farSun.light.shadow.camera.right).toBe(50);
      expect(farSun.light.intensity).toBe(3.5);
      farSun.dispose();
      expect(THREE.ShaderChunk.lights_fragment_begin).toBe(origLightsBegin);
    } finally {
      THREE.ShaderChunk.lights_fragment_begin = origLightsBegin;
    }
  });
});
