import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { loadSky, repaintAlbedo } from "../src/assets";
import {
  applyIblDiffuseScale,
  bakeBounceLight,
  createPolishedProbe,
  furnishRoomField,
} from "../src/bounce";
import { buildImpostorForest, type ImpostorAtlas, type ImpostorSubject } from "../src/forest";
import { createCanvas } from "../src/canvas";
import { createDualCascadeSun, shareSkyLight, unshareSkyLight } from "../src/lights";
import {
  addMaterialHook,
  getMaterialHookUniforms,
  hasMaterialHook,
  listMaterialHookIds,
} from "../src/material-hooks";
import { bleedLeaves } from "../src/nature";
import { createDualHdriSky } from "../src/sky";
import { applyRoadPaint, applySeaTimber, applyWeatherStreaks, createRoomGlass } from "../src/surfaces";

function makeSolidTex(r: number, g: number, b: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
}

describe("stream 1 round 2 review regression tests", () => {
  test("addMaterialHook wraps material.clone preserving hooks, cache keys, and independent detach", () => {
    const orig = new THREE.MeshStandardMaterial({ color: "#8899aa" });
    const h1 = addMaterialHook(orig, {
      id: "first-hook",
      key: "first-hook",
      uniforms: { uVal: { value: 1 }, uVec: { value: new THREE.Vector3(1, 2, 3) } },
      onBeforeCompile(shader, _renderer, shared) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <color_fragment>",
          `#include <color_fragment>\ndiffuseColor.rgb *= ${(Number(shared.uVal?.value ?? 1)).toFixed(1)};`,
        );
      },
    });
    const h2 = addMaterialHook(orig, {
      id: "second-hook",
      key: "second-hook",
      onBeforeCompile(shader) {
        shader.fragmentShader += "\n";
      },
    });

    const cloned = orig.clone();
    expect(cloned).not.toBe(orig);
    expect(hasMaterialHook(cloned, "first-hook")).toBe(true);
    expect(hasMaterialHook(cloned, "second-hook")).toBe(true);
    expect(cloned.customProgramCacheKey()).toBe(orig.customProgramCacheKey());

    const clonedVec = (h1.uniforms.uVec?.value as THREE.Vector3);
    expect(clonedVec.x).toBe(1);
    const shaderOrig = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    const shaderCloned = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    orig.onBeforeCompile(shaderOrig, {} as THREE.WebGLRenderer);
    cloned.onBeforeCompile(shaderCloned, {} as THREE.WebGLRenderer);
    expect(shaderCloned.uniforms.uVec?.value).not.toBe(shaderOrig.uniforms.uVec?.value);

    h2.detach();
    expect(hasMaterialHook(orig, "second-hook")).toBe(false);
    expect(hasMaterialHook(cloned, "second-hook")).toBe(true);

    const cloned2 = cloned.clone();
    expect(listMaterialHookIds(cloned2)).toEqual(["first-hook", "second-hook"]);

    h1.detach();
    expect(orig.clone).toBe(THREE.Material.prototype.clone);

    const normTex = makeSolidTex(120, 120, 120);
    const baseMat = new THREE.MeshStandardMaterial({ map: normTex });
    applyWeatherStreaks(baseMat);
    const repainted = repaintAlbedo(baseMat, "#aa5533", { size: 4 });
    expect(hasMaterialHook(repainted, "weather-streaks")).toBe(true);

    const roomRoot = new THREE.Group();
    const chairA = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), baseMat);
    const chairB = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), baseMat);
    chairB.position.set(10, 0, 10);
    roomRoot.add(chairA, chairB);
    furnishRoomField(roomRoot, { min: [-2, 0, -2], max: [2, 3, 2], probe: [0, 1.5, 0] });
    expect(chairA.material).not.toBe(baseMat);
    expect(hasMaterialHook(chairA.material as THREE.Material, "weather-streaks")).toBe(true);
    expect(hasMaterialHook(chairA.material as THREE.Material, "room-ibl-diffuse")).toBe(true);

    const iblOrig = new THREE.MeshStandardMaterial();
    const uOrig = applyIblDiffuseScale(iblOrig, 1);
    const iblCloned = iblOrig.clone();
    const uCloned = applyIblDiffuseScale(iblCloned, 1);
    expect(uCloned).toBe(
      getMaterialHookUniforms(iblCloned).uIblDiffuse as { value: number },
    );
    expect(uCloned).not.toBe(uOrig);
    uCloned.value = 0;
    expect(uOrig.value).toBe(1);
    expect((getMaterialHookUniforms(iblCloned).uIblDiffuse as { value: number }).value).toBe(0);
    iblOrig.dispose();
    iblCloned.dispose();

    orig.dispose();
    cloned.dispose();
    cloned2.dispose();
    normTex.dispose();
    baseMat.dispose();
    repainted.map?.dispose();
    repainted.dispose();
    (chairA.material as THREE.Material).dispose();
    chairA.geometry.dispose();
    chairB.geometry.dispose();
  });

  test("shareSkyLight and unshareSkyLight refcount across overlapping DualCascadeSun instances", () => {
    const origChunk = THREE.ShaderChunk.lights_fragment_begin;
    try {
      const s1 = createDualCascadeSun({ mapSize: 1024 });
      const s2 = createDualCascadeSun({ mapSize: 1024 });
      expect(THREE.ShaderChunk.lights_fragment_begin).toContain("/*dual-cascade-start*/");
      s1.dispose();
      expect(THREE.ShaderChunk.lights_fragment_begin).toContain("/*dual-cascade-start*/");
      s2.dispose();
      expect(THREE.ShaderChunk.lights_fragment_begin).toBe(origChunk);

      shareSkyLight();
      expect(THREE.ShaderChunk.lights_fragment_begin).toContain("/*dual-cascade-start*/");
      unshareSkyLight();
      expect(THREE.ShaderChunk.lights_fragment_begin).toBe(origChunk);
    } finally {
      THREE.ShaderChunk.lights_fragment_begin = origChunk;
    }
  });

  test("buildImpostorForest uses uTiltParams uniform, supports 1-row atlases, and avoids tilt cache collisions", () => {
    const tex = makeSolidTex(80, 130, 60);
    const makeAtlas = (tilts: readonly number[]): ImpostorAtlas => ({
      colour: tex,
      normal: tex,
      rows: tilts.length,
      around: 8,
      tilts,
      cellSize: 64,
      dispose() {},
    });
    const subjects: ImpostorSubject[] = [
      {
        name: "pine",
        parts: [{ geometry: new THREE.BoxGeometry(1, 2, 1), material: new THREE.MeshStandardMaterial() }],
        height: 4,
        width: 2,
      },
    ];
    const trees = [{ x: 0, y: 0, z: 0, turn: 0, size: 1, kind: 0 }];
    const fA = buildImpostorForest({} as THREE.WebGLRenderer, subjects, trees, {
      atlas: makeAtlas([4, 26, 58]),
    });
    const fB = buildImpostorForest({} as THREE.WebGLRenderer, subjects, trees, {
      atlas: makeAtlas([12, 40, 72]),
    });
    const fOneRow = buildImpostorForest({} as THREE.WebGLRenderer, subjects, trees, {
      atlas: makeAtlas([20]),
    });
    const fFourRows = buildImpostorForest({} as THREE.WebGLRenderer, subjects, trees, {
      atlas: makeAtlas([4, 20, 42, 65]),
    });

    expect(fA.material.customProgramCacheKey()).toBe(fB.material.customProgramCacheKey());
    const sA = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    const sB = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    const sOne = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    const sFour = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    fA.material.onBeforeCompile(sA, {} as THREE.WebGLRenderer);
    fB.material.onBeforeCompile(sB, {} as THREE.WebGLRenderer);
    fOneRow.material.onBeforeCompile(sOne, {} as THREE.WebGLRenderer);
    fFourRows.material.onBeforeCompile(sFour, {} as THREE.WebGLRenderer);

    expect((sA.uniforms.uTiltParams!.value as THREE.Vector4).toArray()).toEqual([4, 26, 58, 2]);
    expect((sB.uniforms.uTiltParams!.value as THREE.Vector4).toArray()).toEqual([12, 40, 72, 2]);
    expect((sOne.uniforms.uTiltParams!.value as THREE.Vector4).toArray()).toEqual([20, 21, 20, 0]);
    expect((sFour.uniforms.uTiltParams!.value as THREE.Vector4).toArray()).toEqual([4, 20, 65, 3]);
    expect(fFourRows.uniforms.uTiltParams.value.w).toBe(3);
    expect(sOne.vertexShader).toContain("uTiltParams.w > 0.5");
    expect(sFour.vertexShader).toContain("* max(uTiltParams.w - 1.0, 0.0)");

    fA.dispose();
    fB.dispose();
    fOneRow.dispose();
    fFourRows.dispose();
    subjects[0]!.parts[0]!.geometry.dispose();
    subjects[0]!.parts[0]!.material.dispose();
    tex.dispose();
  });

  test("loadSky keepLightEquirect strips hard sun from tinted PMREM source and createDualHdriSky caches LRU", async () => {
    const w = 16;
    const h = 8;
    const data = new Float32Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = i === 10 ? 500 : 0.4;
      data[i * 4 + 1] = i === 10 ? 450 : 0.35;
      data[i * 4 + 2] = i === 10 ? 400 : 0.8;
      data[i * 4 + 3] = 1;
    }
    const hdrTex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
    hdrTex.image = { width: w, height: h, data };
    hdrTex.needsUpdate = true;

    const origHdr = HDRLoader.prototype.loadAsync;
    const origPmrem = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origDispose = THREE.PMREMGenerator.prototype.dispose;
    HDRLoader.prototype.loadAsync = async () => hdrTex;
    const passedTextures: THREE.Texture[] = [];
    const createdCubes: THREE.CubeTexture[] = [];
    THREE.PMREMGenerator.prototype.fromEquirectangular = (tex: THREE.Texture) => {
      passedTextures.push(tex);
      const cube = new THREE.CubeTexture(
        Array.from({ length: 6 }, () => ({ width: 64, height: 64 }) as unknown as HTMLImageElement),
      );
      cube.isPMREMTexture = true;
      createdCubes.push(cube);
      return { texture: cube, dispose() {} } as unknown as THREE.WebGLRenderTarget;
    };
    THREE.PMREMGenerator.prototype.dispose = () => {};

    const renderer = {
      autoClear: true,
      getRenderTarget: () => null,
      setRenderTarget() {},
      render() {},
    } as unknown as THREE.WebGLRenderer;

    try {
      const loaded = await loadSky(renderer, "sun.hdr", {
        backdrop: "none",
        sun: "key",
        keepLightEquirect: true,
      });
      expect(loaded.lightEquirect).toBeDefined();
      expect(loaded.lightEquirect).not.toBe(loaded.equirect);
      loaded.dispose();

      const renderedTintUniforms: THREE.Color[] = [];
      const rendererCap = {
        autoClear: true,
        getRenderTarget: () => null,
        setRenderTarget() {},
        render(sc: THREE.Scene) {
          const mesh = sc.children[0] as THREE.Mesh | undefined;
          const u = (mesh?.material as THREE.ShaderMaterial | undefined)?.uniforms?.uChroma;
          if (u?.value instanceof THREE.Color) renderedTintUniforms.push(u.value.clone());
        },
      } as unknown as THREE.WebGLRenderer;

      const dual = await createDualHdriSky(rendererCap, {
        skies: {
          day: { url: "sun.hdr", tint: "#ffffff" },
          night: { url: "sun.hdr", tint: "#4080ff" },
        },
        groundBounce: false,
      });
      const scene = new THREE.Scene();
      dual.set(
        scene,
        {
          from: "day",
          to: "night",
          mix: 1,
          turnFrom: 0,
          turnTo: 0,
          gainFrom: 1,
          gainTo: 1,
          tintTo: "#4080fc",
          haze: "#102030",
          hazeAmount: 0,
        },
        1,
      );
      const tintedSource = dual.skies.night ? passedTextures[2] : undefined;
      expect(tintedSource).toBeDefined();
      expect(renderedTintUniforms).toHaveLength(1);
      const rendered = renderedTintUniforms[0]!;
      expect(Math.round(rendered.r * 24) / 24).toBeCloseTo(rendered.r, 5);
      expect(Math.round(rendered.g * 24) / 24).toBeCloseTo(rendered.g, 5);
      expect(Math.round(rendered.b * 24) / 24).toBeCloseTo(rendered.b, 5);
      dual.dispose();
    } finally {
      HDRLoader.prototype.loadAsync = origHdr;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origPmrem;
      THREE.PMREMGenerator.prototype.dispose = origDispose;
      hdrTex.dispose();
      for (const c of createdCubes) c.dispose();
    }
  });

  test("createPolishedProbe composes with applyIblDiffuseScale in both orders, negative inset expands grid, and surfaces stack cleanly", () => {
    const bounds = {
      boxMin: new THREE.Vector3(-2, 0, -2),
      boxMax: new THREE.Vector3(2, 3, 2),
      probePos: new THREE.Vector3(0, 1.5, 0),
    };
    for (const polishedFirst of [true, false]) {
      const m = new THREE.MeshStandardMaterial();
      if (polishedFirst) {
        createPolishedProbe(m, bounds, { irradianceScale: 0.3 });
        applyIblDiffuseScale(m, 0);
      } else {
        applyIblDiffuseScale(m, 0);
        createPolishedProbe(m, bounds, { irradianceScale: 0.3 });
      }
      const shader = {
        uniforms: {},
        vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      } as THREE.WebGLProgramParametersWithUniforms;
      m.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      const frag = shader.fragmentShader;
      expect(frag).toContain("#include <lights_fragment_maps>");
      expect(frag).toContain("iblIrradiance *=");
      expect(frag.indexOf("getIBLIrradiance")).toBeLessThan(frag.indexOf("iblIrradiance *="));
      m.dispose();
    }

    const origBake = LightProbeGridWebGL.prototype.bake;
    LightProbeGridWebGL.prototype.bake = function mockBake() {};
    try {
      const bounce = bakeBounceLight({} as THREE.WebGLRenderer, new THREE.Scene(), {
        center: [0, 1, 0],
        size: [2, 2, 2],
        spacing: 2,
        inset: -0.5,
      });
      expect(bounce.grid.boundingBox.max.x).toBeCloseTo(1.5, 5);
      bounce.dispose();
    } finally {
      LightProbeGridWebGL.prototype.bake = origBake;
    }

    const stacked = createRoomGlass();
    applyWeatherStreaks(stacked);
    const roomShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    stacked.onBeforeCompile(roomShader, {} as THREE.WebGLRenderer);
    expect(roomShader.fragmentShader.match(/uint surfPcg\(/g)).toHaveLength(1);
    stacked.dispose();

    const timber = new THREE.MeshStandardMaterial({ flatShading: true });
    applySeaTimber(timber);
    applyRoadPaint(timber);
    const timberShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    timber.onBeforeCompile(timberShader, {} as THREE.WebGLRenderer);
    expect(timberShader.fragmentShader.match(/uint surfPcg\(/g)).toHaveLength(1);
    expect(timberShader.fragmentShader).toContain("#ifndef FLAT_SHADED");
    timber.dispose();

    const leafCanvas = createCanvas(4, 4);
    const leafCtx = leafCanvas.getContext("2d");
    if (leafCtx) {
      leafCtx.fillStyle = "#558844";
      leafCtx.fillRect(1, 1, 2, 2);
    }
    const leafTex = new THREE.Texture(leafCanvas as unknown as HTMLCanvasElement);
    const origSource = leafTex.source;
    let disposedCount = 0;
    leafTex.dispose = () => {
      disposedCount++;
    };
    bleedLeaves(leafTex);
    expect(disposedCount).toBe(0);
    expect(leafTex.source).not.toBe(origSource);
    THREE.Texture.prototype.dispose.call(leafTex);
  });
});
