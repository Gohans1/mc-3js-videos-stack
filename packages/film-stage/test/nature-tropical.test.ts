import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { clearAssetCaches, setSurfaceTextureLoader } from "../src/assets";
import {
  BIRD_ASSETS,
  createDistantBirdFlock,
  createFlyingCrow,
} from "../src/birds";
import {
  applySoakedBark,
  createDriftingLeaves,
  createMudLitter,
  createWaterRadar,
  setObjectDissolve,
} from "../src/coastal-fx";
import { createLightingRig } from "../src/lights";
import {
  applyWorldLighting,
  axisSteps,
  createBedTexture,
  createDaylightTrack,
  createFoliageMaterial,
  createLayeredTerrain,
  createRiverWater,
  limbToward,
  plantSpecies,
  rootedHeight,
  TROPICAL_DAYLIGHT_MOODS,
  TROPICAL_GROUND_PRESETS,
  TROPICAL_WATER_PRESETS,
  WORLD_LIGHTING_PRESETS,
} from "../src/nature";
import { TROPICAL_SKY_FILES } from "../src/sky";

function makeSolidDataTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function fetchUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

describe("tropical & coastal parity in film-stage", () => {
  test("TROPICAL_SKY_FILES, TROPICAL_DAYLIGHT_MOODS, TROPICAL_WATER_PRESETS, and TROPICAL_GROUND_PRESETS match homesick-crocodile", () => {
    expect(TROPICAL_SKY_FILES.day.url).toBe("hdri/kloofendal_48d_partly_cloudy_puresky_4k.hdr");
    expect(TROPICAL_SKY_FILES.day.sunOffsetDeg).toBe(56);
    expect(TROPICAL_SKY_FILES.day.displayGain).toBeCloseTo(1.14, 5);
    expect(TROPICAL_SKY_FILES.sunset.url).toBe("hdri/belfast_sunset_puresky_4k.hdr");
    expect(TROPICAL_SKY_FILES.sunset.sunOffsetDeg).toBe(54);
    expect(TROPICAL_SKY_FILES.sunset.displayGain).toBe(1);

    expect(TROPICAL_DAYLIGHT_MOODS.dayLowSun.power).toBe(5);
    expect(TROPICAL_DAYLIGHT_MOODS.dayLowSun.exposure).toBeCloseTo(1.7, 5);
    expect(TROPICAL_DAYLIGHT_MOODS.sunset.sky).toBe("sunset");
    expect(TROPICAL_DAYLIGHT_MOODS.night.cool).toBe(1);

    expect(TROPICAL_WATER_PRESETS.beach.sea.scatter).toBe("#2f9c94");
    expect(TROPICAL_WATER_PRESETS.beach.surf).toBe(1);
    expect(TROPICAL_WATER_PRESETS.beach.reef).toBe(0.05);
    expect(TROPICAL_WATER_PRESETS.beach.ringStyle).toBe("splash");
    expect(TROPICAL_WATER_PRESETS.beach.glintStyle).toBe("classic");
    expect(TROPICAL_WATER_PRESETS.mangroveRiver.river.scatter).toBe("#4c5234");
    expect(TROPICAL_WATER_PRESETS.mangroveRiver.surf).toBe(0.1);

    expect(TROPICAL_GROUND_PRESETS.beachSand.wetLine).toBe(0.34);
    expect(TROPICAL_GROUND_PRESETS.beachSand.wetDark).toBe(0.74);
    expect(TROPICAL_GROUND_PRESETS.beachSand.minRoughness).toBe(0.08);
    expect(TROPICAL_GROUND_PRESETS.beachSand.shadedFog).toBe(0.35);
    expect(TROPICAL_GROUND_PRESETS.beachSand.mossy).toBe("#5f8a3c");
    expect(TROPICAL_GROUND_PRESETS.mangroveMud.shadedFog).toBe(0.35);
    expect(TROPICAL_GROUND_PRESETS.mangroveMud.gloss).toBe(0.5);
    expect(WORLD_LIGHTING_PRESETS.mangroveRiver.envScale).toBe(0.85);
    expect("canopyShade" in WORLD_LIGHTING_PRESETS.mangroveRiver).toBe(false);
  });

  test("createRiverWater ringStyle splash vs ripple and glintStyle classic vs point", () => {
    const geo = new THREE.PlaneGeometry(4, 4);
    const bed = createBedTexture({ x: [-2, 2], z: [-2, 2] }, [4, 4], () => ({
      bed: -1,
      flowX: 0,
      flowZ: 0,
      river: 0,
    }));

    const defaultWater = createRiverWater({ geometry: geo, bed });
    expect(defaultWater.mesh.material.defines?.WATER_RING_SPLASH).toBeUndefined();
    expect(defaultWater.mesh.material.defines?.WATER_GLINT_CLASSIC).toBeUndefined();
    expect(defaultWater.mesh.material.fragmentShader).toContain("#ifdef WATER_RING_SPLASH");
    expect(defaultWater.mesh.material.fragmentShader).toContain("#ifdef WATER_GLINT_CLASSIC");
    expect(defaultWater.mesh.material.fragmentShader).toContain("float crest = front");
    expect(defaultWater.mesh.material.fragmentShader).toContain("float pointHighlight = 0.5 * F + 0.03;");
    defaultWater.dispose();

    const splashWater = createRiverWater({
      geometry: geo,
      bed,
      ...TROPICAL_WATER_PRESETS.beach,
    });
    expect(splashWater.mesh.material.defines?.WATER_RING_SPLASH).toBe(1);
    expect(splashWater.mesh.material.defines?.WATER_GLINT_CLASSIC).toBe(1);
    expect(splashWater.mesh.material.fragmentShader).toContain("#ifdef WATER_RING_SPLASH");
    expect(splashWater.mesh.material.fragmentShader).toContain("float ringSpan = 0.7 + q.z * 1.5;");
    expect(splashWater.mesh.material.fragmentShader).toContain("#ifdef WATER_GLINT_CLASSIC");
    expect(splashWater.mesh.material.fragmentShader).toContain("min(D * visibility * F * NoL, 60.0)");
    splashWater.dispose();

    bed.texture.dispose();
    geo.dispose();
  });

  test("createLayeredTerrain shadedFog patch and default preservation", async () => {
    const tex = makeSolidDataTexture(160, 140, 110);
    const layer = { tile: 2, textures: { diffuse: tex, normal: tex, arm: tex } };

    const plainTerrain = await createLayeredTerrain({
      xs: axisSteps(-2, 2, [[-1, 1]], 2),
      zs: axisSteps(-2, 2, [[-1, 1]], 2),
      heightAt: () => 0,
      layers: [layer, layer, layer],
    });
    expect(plainTerrain.uniforms.uMinRoughness!.value).toBeCloseTo(0.55, 5);
    expect(plainTerrain.uniforms.uWetDark!.value).toBeCloseTo(0.55, 5);
    const plainShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    plainTerrain.material.onBeforeCompile(plainShader, {} as THREE.WebGLRenderer);
    expect(plainShader.fragmentShader).not.toContain("uShadedFog");
    plainTerrain.dispose();

    const shadedTerrain = await createLayeredTerrain({
      xs: axisSteps(-2, 2, [[-1, 1]], 2),
      zs: axisSteps(-2, 2, [[-1, 1]], 2),
      heightAt: () => 0,
      shadeAt: () => 0.8,
      layers: [layer, layer, layer],
      wetDark: 0.74,
      minRoughness: 0.08,
      shadedFog: 0.35,
    });
    expect(shadedTerrain.uniforms.uMinRoughness!.value).toBeCloseTo(0.08, 5);
    expect(shadedTerrain.uniforms.uWetDark!.value).toBeCloseTo(0.74, 5);
    expect(shadedTerrain.uniforms.uShadedFog!.value).toBeCloseTo(0.35, 5);
    const shadedShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    shadedTerrain.material.onBeforeCompile(shadedShader, {} as THREE.WebGLRenderer);
    expect(shadedShader.fragmentShader).toContain("mix(1.0, uShadedFog, vBlend.y)");
    shadedTerrain.dispose();
    shadedTerrain.dispose();
    tex.dispose();
  });

  test("foliage grain, tide, under, shadedFog, stretch, limbToward, and rootedHeight", () => {
    const tex = makeSolidDataTexture(120, 110, 90);
    const nonTidal = createFoliageMaterial({ map: tex, height: 6 });
    const nonTidalShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    nonTidal.material.onBeforeCompile(nonTidalShader, {} as THREE.WebGLRenderer);
    expect(nonTidalShader.fragmentShader).not.toContain("uTideTop");
    expect(nonTidalShader.fragmentShader).not.toContain("0.92, 0.86, 0.7");
    nonTidal.dispose();

    const bark = createFoliageMaterial({
      map: tex,
      height: 9,
      shaded: true,
      grain: 0.5,
      tide: { top: 1.6, dark: 0.5 },
      under: { canopy: 2.5, floor: 0.25 },
      shadedFog: 0.35,
    });
    expect(bark.uniforms.uGrain.value).toBeCloseTo(0.5, 5);
    expect(bark.uniforms.uTideTop.value).toBeCloseTo(1.6, 5);
    expect(bark.uniforms.uTideDark.value).toBeCloseTo(0.5, 5);
    expect(bark.uniforms.uUnder.value.x).toBeCloseTo(2.5, 5);
    expect(bark.uniforms.uUnder.value.y).toBeCloseTo(0.25, 5);
    expect(bark.uniforms.uShadedFog.value).toBeCloseTo(0.35, 5);

    const fakeShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    bark.material.onBeforeCompile(fakeShader, {} as THREE.WebGLRenderer);
    expect(fakeShader.fragmentShader).toContain("uGrain");
    expect(fakeShader.fragmentShader).toContain("uTideTop");
    expect(fakeShader.fragmentShader).toContain(
      "float tide = (1.0 - smoothstep(-0.2, 0.2, vRise - uTideTop - 0.18 * sin(vPlant.x * 2.3 + vPlant.z * 1.7 + vSeed * 6.0))) * step(1e-3, uTideTop);",
    );
    expect(fakeShader.fragmentShader).toContain("mix(uShadedFog, 1.0, under)");

    const box = new THREE.BoxGeometry(1, 1, 1);
    const planted = plantSpecies(
      [[{ geometry: box, material: bark.material, depth: bark.depth }]],
      [{ x: 1, y: 2, z: 3, turn: 0, size: 2, lod: 0, stretch: [1.5, 0.8] }],
      "Stretched",
    );
    const inst = planted.children[0] as THREE.InstancedMesh;
    const mat = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    inst.getMatrixAt(0, mat);
    mat.decompose(p, q, s);
    expect(s.x).toBeCloseTo(3.0, 4);
    expect(s.y).toBeCloseTo(1.6, 4);
    expect(s.z).toBeCloseTo(3.0, 4);

    expect(limbToward(1, 0, Math.PI)).toBeCloseTo(0, 5);
    const rooted = rootedHeight((x, z) => x * 0.1 + z * 0.05);
    expect(rooted(0, 0, 1)).toBeLessThan(-1.4);

    inst.dispose();
    box.dispose();
    bark.dispose();
    tex.dispose();
  });

  test("tropicalBeach, mangroveRiver, and scienceLab world lighting presets match world.ts", () => {
    const scene = new THREE.Scene();
    const rig = createLightingRig(scene);
    let exposure = 1;
    const post = { config: { saturation: 1 }, setExposure: (v: number) => (exposure = v) };

    const beach = applyWorldLighting("tropicalBeach", { lightingRig: rig, scene, post });
    expect(beach.preset.id).toBe("tropicalBeach");
    expect(rig.hemisphere.intensity).toBeCloseTo(1.15, 5);
    expect(rig.hemisphere.groundColor.getHexString()).toBe("e8c99a");
    expect(exposure).toBeCloseTo(2.05, 5);

    const river = applyWorldLighting("mangroveRiver", { lightingRig: rig, scene, post });
    expect(river.preset.id).toBe("mangroveRiver");
    expect(rig.hemisphere.intensity).toBeCloseTo(1.2, 5);
    expect(exposure).toBeCloseTo(2.05 * 1.22 * 1.16, 4);

    const roomEnv = makeSolidDataTexture(100, 100, 100);
    let shadowNeedsUpdate = false;
    const fakeRenderer = {
      shadowMap: {
        set needsUpdate(v: boolean) {
          shadowNeedsUpdate = v;
        },
        get needsUpdate() {
          return shadowNeedsUpdate;
        },
      },
    } as unknown as THREE.WebGLRenderer;
    const lab = applyWorldLighting(WORLD_LIGHTING_PRESETS.scienceLab, {
      lightingRig: rig,
      renderer: fakeRenderer,
      scene,
      post,
      roomEnv,
    });
    expect(lab.preset.indoors).toBe(true);
    expect(lab.spec.fog.density).toBe(0);
    expect(rig.hemisphere.intensity).toBeCloseTo(0.45, 5);
    expect(scene.environment).toBe(roomEnv);
    expect(scene.environmentIntensity).toBeCloseTo(0.2, 5);
    expect(exposure).toBeCloseTo(2.05 * 1.1, 4);
    expect(shadowNeedsUpdate).toBe(true);

    const nightDay = createDaylightTrack(
      [{ t: 0, mood: "night", az: 320, el: 40 }],
      TROPICAL_DAYLIGHT_MOODS,
    ).at(0);
    applyWorldLighting("tropicalBeach", { lightingRig: rig, scene, post, day: nightDay });
    expect(rig.hemisphere.intensity).toBeCloseTo(0.42 * 0.72, 5);
    expect(rig.hemisphere.color.getHexString()).toBe("466fd0");

    roomEnv.dispose();
    rig.dispose();
  });

  test("coastal-fx and birds work cleanly in headless Bun and dispose idempotently", () => {
    const litter = createMudLitter({
      areas: [{ x: [-4, 4], z: [-4, 4] }],
      heightAt: (x, z) => 0.3 + 0.05 * x + 0.02 * z,
      forestDepthAt: () => 2,
    });
    expect(litter.group.children.length).toBe(5);
    litter.dispose();
    litter.dispose();

    const leaves = createDriftingLeaves({
      count: 16,
      area: { x: [-5, 5], z: [-5, 5] },
      drift: [0.1, 0.4],
    });
    leaves.update(1.5);
    leaves.dispose();
    leaves.dispose();

    const radar = createWaterRadar({ speed: 9, reach: 9, y: 0.1 });
    expect(radar.mesh.visible).toBe(false);
    radar.set(2, -3, 0.4, 0.8);
    expect(radar.mesh.visible).toBe(true);
    expect(radar.mesh.position.x).toBeCloseTo(2, 5);
    expect(radar.mesh.position.z).toBeCloseTo(-3, 5);
    radar.set([{ x: 1, z: 2, age: 0.5 }, { x: 3, z: 4, age: 0.7 }]);
    expect(radar.mesh.position.x).toBeCloseTo(2, 5);
    expect(radar.mesh.position.z).toBeCloseTo(3, 5);
    radar.set([]);
    expect(radar.mesh.visible).toBe(false);
    radar.dispose();
    radar.dispose();

    const logGeo = new THREE.CylinderGeometry(0.2, 0.2, 2);
    const logMat = new THREE.MeshStandardMaterial({ color: "#886644" });
    const logMesh = new THREE.Mesh(logGeo, logMat);
    const soaked = applySoakedBark(logMesh, { waterLevel: 0.2 });
    soaked.setWaterLevel(0.4);
    setObjectDissolve(logMesh, 0.4);
    expect(logMesh.visible).toBe(true);
    expect((logMesh.material as THREE.MeshStandardMaterial).transparent).toBe(true);
    expect((logMesh.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(0.4, 5);
    setObjectDissolve(logMesh, 1);
    expect((logMesh.material as THREE.MeshStandardMaterial).transparent).toBe(false);
    setObjectDissolve(logMesh, 0);
    expect(logMesh.visible).toBe(false);
    soaked.dispose();
    logGeo.dispose();
    logMat.dispose();

    const sharedBarkMat = new THREE.MeshStandardMaterial({ color: "#775533" });
    const barkGeo = new THREE.BoxGeometry(1, 1, 1);
    const barkGroup = new THREE.Group();
    const barkMeshA = new THREE.Mesh(barkGeo, sharedBarkMat);
    const barkMeshB = new THREE.Mesh(barkGeo, sharedBarkMat);
    barkGroup.add(barkMeshA, barkMeshB);
    const clonedSoaked = applySoakedBark(barkGroup, { cloneMaterials: true });
    expect(barkMeshA.material).not.toBe(sharedBarkMat);
    expect(barkMeshA.material).toBe(barkMeshB.material);
    const clonedMat = barkMeshA.material as THREE.MeshStandardMaterial;
    let clonedDisposeCount = 0;
    const origClonedDispose = clonedMat.dispose.bind(clonedMat);
    clonedMat.dispose = () => {
      clonedDisposeCount++;
      origClonedDispose();
    };
    clonedSoaked.dispose();
    expect(barkMeshA.material).toBe(sharedBarkMat);
    expect(barkMeshB.material).toBe(sharedBarkMat);
    expect(clonedDisposeCount).toBe(1);
    barkGeo.dispose();
    sharedBarkMat.dispose();

    expect(BIRD_ASSETS.crow.author).toBe("zixisun02");
    expect(BIRD_ASSETS.flyingCrow.author).toBe("MAXDESIGN-3D");
    expect(BIRD_ASSETS.greatEgret.author).toBe("Fayer Wildlife 3D");
    const flock = createDistantBirdFlock({ count: 6 });
    expect(flock.group.children.length).toBe(6);
    flock.update(2.0);
    flock.dispose();
    flock.dispose();
  });

  test("loadTerrainLayerFolder fast-paths shared ARM, preserves flipY=false in packArmFromMaps, and disposes on partial reject", async () => {
    const tex = makeSolidDataTexture(160, 140, 110);
    const fallbackLayer = { tile: 2, textures: { diffuse: tex, normal: tex, arm: tex } };
    const origFetch = globalThis.fetch;

    const make2RowTex = (top: [number, number, number], bot: [number, number, number], flipY: boolean) => {
      const data = new Uint8Array([...top, 255, ...bot, 255]);
      const t = new THREE.DataTexture(data, 1, 2, THREE.RGBAFormat);
      t.flipY = flipY;
      t.needsUpdate = true;
      return t;
    };

    try {
      clearAssetCaches();
      let armCalls = 0;
      const armSrc = make2RowTex([220, 140, 0], [180, 90, 0], false);
      const diffSrc = make2RowTex([100, 100, 100], [100, 100, 100], false);
      const normSrc = make2RowTex([128, 128, 255], [128, 128, 255], false);

      setSurfaceTextureLoader({
        loadAsync: async (url: string) => {
          if (url.endsWith("shared_arm.ktx2")) {
            armCalls++;
            return armSrc;
          }
          if (url.endsWith("shared_diff.ktx2")) return diffSrc;
          if (url.endsWith("shared_norm.ktx2")) return normSrc;
          throw new Error(`unexpected texture ${url}`);
        },
      } as unknown as KTX2Loader);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = fetchUrl(input);
        if (u.endsWith("/shared_layer/surface.json")) {
          return Response.json({
            map: "shared_diff.ktx2",
            normalMap: "shared_norm.ktx2",
            aoMap: "shared_arm.ktx2",
            roughnessMap: "shared_arm.ktx2",
          });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      const fastTerrain = await createLayeredTerrain({
        xs: axisSteps(-1, 1, [[-1, 1]], 1),
        zs: axisSteps(-1, 1, [[-1, 1]], 1),
        heightAt: () => 0,
        layers: [{ folder: "https://example.invalid/shared_layer", tile: 2 }, fallbackLayer, fallbackLayer],
      });
      expect(armCalls).toBe(1);
      const fastArm = fastTerrain.uniforms.tDryA!.value as THREE.Texture;
      expect(fastArm).not.toBeInstanceOf(THREE.CanvasTexture);
      expect(fastArm.source).toBe(armSrc.source);
      expect(fastArm.flipY).toBe(false);
      fastTerrain.dispose();
      armSrc.dispose();
      diffSrc.dispose();
      normSrc.dispose();

      clearAssetCaches();
      const aoFlipFalse = make2RowTex([210, 0, 0], [40, 0, 0], false);
      const roughFlipTrue = make2RowTex([0, 99, 0], [0, 211, 0], true);
      const roughFlipFalse = make2RowTex([0, 111, 0], [0, 222, 0], false);
      setSurfaceTextureLoader({
        loadAsync: async (url: string) => {
          if (url.endsWith("pack_diff.ktx2")) return diffSrc;
          if (url.endsWith("pack_norm.ktx2")) return normSrc;
          if (url.endsWith("pack_ao_f.ktx2")) return aoFlipFalse;
          if (url.endsWith("pack_rough_f.ktx2")) return roughFlipFalse;
          if (url.endsWith("pack_rough_t.ktx2")) return roughFlipTrue;
          throw new Error(`unexpected texture ${url}`);
        },
      } as unknown as KTX2Loader);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = fetchUrl(input);
        if (u.endsWith("/pack_false/surface.json")) {
          return Response.json({
            map: "pack_diff.ktx2",
            normalMap: "pack_norm.ktx2",
            aoMap: "pack_ao_f.ktx2",
            roughnessMap: "pack_rough_f.ktx2",
          });
        }
        if (u.endsWith("/pack_mixed/surface.json")) {
          return Response.json({
            map: "pack_diff.ktx2",
            normalMap: "pack_norm.ktx2",
            aoMap: "pack_ao_f.ktx2",
            roughnessMap: "pack_rough_t.ktx2",
          });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      const packedFalseTerrain = await createLayeredTerrain({
        xs: axisSteps(-1, 1, [[-1, 1]], 1),
        zs: axisSteps(-1, 1, [[-1, 1]], 1),
        heightAt: () => 0,
        layers: [{ folder: "https://example.invalid/pack_false", tile: 2 }, fallbackLayer, fallbackLayer],
      });
      const packedFalse = packedFalseTerrain.uniforms.tDryA!.value as THREE.CanvasTexture;
      expect(packedFalse).toBeInstanceOf(THREE.CanvasTexture);
      expect(packedFalse.flipY).toBe(false);
      const falseCtx = (packedFalse.image as HTMLCanvasElement).getContext("2d")!;
      const falsePx = falseCtx.getImageData(0, 0, 1, 2).data;
      expect([falsePx[0], falsePx[1], falsePx[4], falsePx[5]]).toEqual([210, 111, 40, 222]);
      packedFalseTerrain.dispose();

      clearAssetCaches();
      const packedMixedTerrain = await createLayeredTerrain({
        xs: axisSteps(-1, 1, [[-1, 1]], 1),
        zs: axisSteps(-1, 1, [[-1, 1]], 1),
        heightAt: () => 0,
        layers: [{ folder: "https://example.invalid/pack_mixed", tile: 2 }, fallbackLayer, fallbackLayer],
      });
      const packedMixed = packedMixedTerrain.uniforms.tDryA!.value as THREE.CanvasTexture;
      expect(packedMixed.flipY).toBe(true);
      const mixedCtx = (packedMixed.image as HTMLCanvasElement).getContext("2d")!;
      const mixedPx = mixedCtx.getImageData(0, 0, 1, 2).data;
      expect([mixedPx[0], mixedPx[1], mixedPx[4], mixedPx[5]]).toEqual([40, 99, 210, 211]);
      packedMixedTerrain.dispose();

      clearAssetCaches();
      const loadedOnReject: THREE.Texture[] = [];
      let disposedOnReject = 0;
      const trackRejectSrc = (t: THREE.Texture) => {
        loadedOnReject.push(t);
        const origClone = t.clone.bind(t);
        t.clone = () => {
          const cloned = origClone();
          const origDispose = cloned.dispose.bind(cloned);
          cloned.dispose = () => {
            disposedOnReject++;
            origDispose();
          };
          return cloned;
        };
        return t;
      };
      const rejDiff = trackRejectSrc(make2RowTex([10, 10, 10], [10, 10, 10], false));
      const rejNorm = trackRejectSrc(make2RowTex([128, 128, 255], [128, 128, 255], false));
      const rejAo = trackRejectSrc(make2RowTex([200, 0, 0], [100, 0, 0], false));
      setSurfaceTextureLoader({
        loadAsync: async (url: string) => {
          if (url.endsWith("rej_diff.ktx2")) return rejDiff;
          if (url.endsWith("rej_norm.ktx2")) return rejNorm;
          if (url.endsWith("rej_ao.ktx2")) return rejAo;
          throw new Error("simulated roughness reject");
        },
      } as unknown as KTX2Loader);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = fetchUrl(input);
        if (u.endsWith("/partial_reject/surface.json")) {
          return Response.json({
            map: "rej_diff.ktx2",
            normalMap: "rej_norm.ktx2",
            aoMap: "rej_ao.ktx2",
            roughnessMap: "rej_rough.ktx2",
          });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      await expect(
        createLayeredTerrain({
          xs: axisSteps(-1, 1, [[-1, 1]], 1),
          zs: axisSteps(-1, 1, [[-1, 1]], 1),
          heightAt: () => 0,
          layers: [{ folder: "https://example.invalid/partial_reject", tile: 2 }, fallbackLayer, fallbackLayer],
        }),
      ).rejects.toThrow();
      expect(loadedOnReject.length).toBe(3);
      expect(disposedOnReject).toBe(3);
      aoFlipFalse.dispose();
      roughFlipTrue.dispose();
      roughFlipFalse.dispose();
      rejDiff.dispose();
      rejNorm.dispose();
      rejAo.dispose();
    } finally {
      globalThis.fetch = origFetch;
      setSurfaceTextureLoader(null);
      clearAssetCaches();
      tex.dispose();
    }
  });

  test("createFlyingCrow disposes SkinnedMesh skeleton and calls mixer.uncacheRoot", async () => {
    const pos = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
    const joints = Buffer.from(new Uint16Array(12).buffer);
    const weights = Buffer.from(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]).buffer);
    const ibm = Buffer.from(new Float32Array(new THREE.Matrix4().identity().elements).buffer);
    const animTimes = Buffer.from(new Float32Array([0, 1]).buffer);
    const animTrans = Buffer.from(new Float32Array([0, 0, 0, 0, 0.2, 0]).buffer);
    const chunks = [pos, joints, weights, ibm, animTimes, animTrans];
    const bin = Buffer.concat(chunks);
    let offset = 0;
    const bufferViews = chunks.map((c) => {
      const view = { buffer: 0, byteOffset: offset, byteLength: c.length };
      offset += c.length;
      return view;
    });
    const gltf = {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0, 1] }],
      nodes: [{ name: "WingBone" }, { name: "CrowBody", mesh: 0, skin: 0 }],
      skins: [{ joints: [0], inverseBindMatrices: 3 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
      animations: [
        {
          name: "Flap",
          channels: [{ sampler: 0, target: { node: 0, path: "translation" } }],
          samplers: [{ input: 4, output: 5 }],
        },
      ],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: "VEC3",
          min: [0, 0, 0],
          max: [1, 1, 0],
        },
        { bufferView: 1, componentType: 5123, count: 3, type: "VEC4" },
        { bufferView: 2, componentType: 5126, count: 3, type: "VEC4" },
        { bufferView: 3, componentType: 5126, count: 1, type: "MAT4" },
        { bufferView: 4, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] },
        { bufferView: 5, componentType: 5126, count: 2, type: "VEC3" },
      ],
      bufferViews,
      buffers: [
        {
          byteLength: bin.length,
          uri: `data:application/octet-stream;base64,${bin.toString("base64")}`,
        },
      ],
    };

    const server = Bun.serve({ port: 0, fetch: () => Response.json(gltf) });
    const hasProgressEvent = "ProgressEvent" in globalThis;
    if (!hasProgressEvent) Reflect.set(globalThis, "ProgressEvent", class extends Event {});
    const origUncacheRoot = THREE.AnimationMixer.prototype.uncacheRoot;
    const uncachedRoots: THREE.Object3D[] = [];
    THREE.AnimationMixer.prototype.uncacheRoot = function (root: THREE.Object3D) {
      uncachedRoots.push(root);
      return origUncacheRoot.call(this, root);
    };

    try {
      clearAssetCaches();
      const crow = await createFlyingCrow({ url: `${server.url}flying-crow.gltf` });
      expect(crow.clip).toBeDefined();
      const skeletons: THREE.Skeleton[] = [];
      crow.group.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh && o.skeleton) skeletons.push(o.skeleton);
      });
      expect(skeletons.length).toBe(1);
      let skeletonDisposed = 0;
      const skel = skeletons[0]!;
      const origSkelDispose = skel.dispose.bind(skel);
      skel.dispose = () => {
        skeletonDisposed++;
        origSkelDispose();
      };

      crow.flap(0.5);
      crow.dispose();
      crow.dispose();
      expect(skeletonDisposed).toBe(1);
      expect(uncachedRoots.length).toBe(1);
    } finally {
      THREE.AnimationMixer.prototype.uncacheRoot = origUncacheRoot;
      if (!hasProgressEvent) Reflect.deleteProperty(globalThis, "ProgressEvent");
      server.stop(true);
      clearAssetCaches();
    }
  });
});
