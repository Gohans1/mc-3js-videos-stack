import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import {
  applyDirectionalLightMap,
  applyRealismDefaults,
  applyRoomClampedProbe,
  applyShadowCastHierarchy,
  createPeriodicNoise3D,
  createProceduralPlaster,
  createProceduralPoolTile,
  createProceduralStone,
  createSplitShadowRig,
  createSpotBounceRSM,
  createStainedGlassLight,
  disablePCSS,
  disposeProceduralPbrCaches,
  enablePCSS,
  loadRealModel,
  shareSkyLight,
  unshareSkyLight,
} from "../src/lookdev";
import { getMaterialHookUniforms, hasMaterialHook } from "../src/material-hooks";

function compileLibShader(
  material: THREE.Material,
  lib: "standard" | "physical" = "physical",
): THREE.WebGLProgramParametersWithUniforms {
  const base = THREE.ShaderLib[lib];
  const shader = {
    uniforms: THREE.UniformsUtils.clone(base.uniforms),
    vertexShader: base.vertexShader,
    fragmentShader: base.fragmentShader,
  } as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}


describe("Astra Phase 2B procedural-pbr mineral, tile, plaster & 3D periodic noise", () => {
  test("creates independent repeat clones without mutating cached textures and wraps travertine/plaster seamlessly", () => {
    const stoneA = createProceduralStone({ kind: "limestone", textureSize: 64, seed: 5, repeat: [2, 2] });
    const stoneB = createProceduralStone({ kind: "limestone", textureSize: 64, seed: 5, repeat: [8, 8] });
    const stoneDefault = createProceduralStone({ kind: "limestone", textureSize: 64, seed: 5 });
    expect(stoneA.map!.repeat.toArray()).toEqual([2, 2]);
    expect(stoneB.map!.repeat.toArray()).toEqual([8, 8]);
    expect(stoneDefault.map!.repeat.toArray()).toEqual([1, 1]);
    expect(stoneA.map!.source).toBe(stoneDefault.map!.source);

    const travertine = createProceduralStone({ kind: "travertine", textureSize: 64, seed: 5 });
    const plaster = createProceduralPlaster({ textureSize: 64, age: 0.35 });
    for (const tex of [travertine.map!, plaster.map!]) {
      const data = tex.image.data as Uint8Array;
      const w = tex.image.width;
      let maxInterior = 0;
      let maxSeam = 0;
      for (let y = 0; y < w; y++) {
        maxSeam = Math.max(maxSeam, Math.abs(data[(y * w + (w - 1)) * 4]! - data[y * w * 4]!));
        for (let x = 0; x < w - 1; x++) {
          maxInterior = Math.max(maxInterior, Math.abs(data[(y * w + x + 1) * 4]! - data[(y * w + x) * 4]!));
        }
      }
      for (let x = 0; x < w; x++) {
        maxSeam = Math.max(maxSeam, Math.abs(data[((w - 1) * w + x) * 4]! - data[x * 4]!));
        for (let y = 0; y < w - 1; y++) {
          maxInterior = Math.max(maxInterior, Math.abs(data[((y + 1) * w + x) * 4]! - data[(y * w + x) * 4]!));
        }
      }
      expect(maxSeam).toBeLessThanOrEqual(Math.max(12, maxInterior * 2));
    }

    const tile = createProceduralPoolTile({ textureSize: 64, chipStrength: 0.4, glaze: 0.9 });
    expect(tile).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(tile.clearcoat).toBeGreaterThan(0.2);
    expect(tile.map?.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(tile.normalMap?.colorSpace).toBe(THREE.NoColorSpace);
    expect(tile.roughnessMap?.colorSpace).toBe(THREE.NoColorSpace);

    for (const m of [stoneA, stoneB, stoneDefault, travertine, plaster, tile]) m.dispose();
  });

  test("creates cached 80^3 RGBA8 periodic 3D noise with NoColorSpace and clean disposal", () => {
    const noiseA = createPeriodicNoise3D();
    const noiseB = createPeriodicNoise3D();
    expect(noiseA).toBe(noiseB);
    expect(noiseA).toBeInstanceOf(THREE.Data3DTexture);
    expect(noiseA.colorSpace).toBe(THREE.NoColorSpace);
    expect([noiseA.wrapS, noiseA.wrapT, noiseA.wrapR]).toEqual([THREE.RepeatWrapping, THREE.RepeatWrapping, THREE.RepeatWrapping]);
    expect([noiseA.image.width, noiseA.image.height, noiseA.image.depth]).toEqual([80, 80, 80]);
    expect((noiseA.image.data as Uint8Array).length).toBe(80 * 80 * 80 * 4);

    let noiseDisposed = 0;
    noiseA.addEventListener("dispose", () => noiseDisposed++);
    disposeProceduralPbrCaches();
    expect(noiseDisposed).toBe(1);
    expect(createPeriodicNoise3D()).not.toBe(noiseA);
    disposeProceduralPbrCaches();
  });
});

describe("Astra Phase 2B bounce GI, stained glass, split shadows & loadRealModel defaults", () => {
  test("applyDirectionalLightMap injects after lightmap_pars_fragment with real lightMap and zero extra samplers", () => {
    const lightMap = new THREE.DataTexture(new Uint8Array([120, 140, 160, 160]), 1, 1);
    const mat = applyDirectionalLightMap(new THREE.MeshPhysicalMaterial({ lightMap }), { skyHalfUvOffset: 0.5, momentStrength: 1.1 });
    const shader = compileLibShader(mat, "physical");
    const lmParsIdx = shader.fragmentShader.indexOf("#include <lightmap_pars_fragment>");
    const uvParsIdx = shader.fragmentShader.indexOf("#include <uv_pars_fragment>");
    const fnIdx = shader.fragmentShader.indexOf("float fsDirLightMapMoment");
    const bodyIdx = shader.fragmentShader.indexOf("fsDirLightMapMoment(");

    expect(fnIdx).toBeGreaterThan(uvParsIdx);
    expect(fnIdx).toBeGreaterThan(lmParsIdx);
    expect(fnIdx).toBeLessThan(bodyIdx);
    const fnBody = shader.fragmentShader.slice(fnIdx, shader.fragmentShader.indexOf("}", fnIdx) + 1);
    expect(fnBody).not.toContain("vLightMapUv");
    expect(Object.values(getMaterialHookUniforms(mat)).some((u) => u?.value instanceof THREE.Texture)).toBe(false);
    mat.dispose();
    lightMap.dispose();
  });

  test("applyRoomClampedProbe clamps probeWorldPos dynamically while preserving shareSkyLight and downstream chunks", () => {
    shareSkyLight();
    try {
      const box = new THREE.Box3(new THREE.Vector3(-4, 0, -4), new THREE.Vector3(4, 3, 4));
      const mat = applyRoomClampedProbe(new THREE.MeshStandardMaterial(), box);
      const shader = compileLibShader(mat, "standard");

      const probeLineIdx = shader.fragmentShader.indexOf("vec3 probeWorldPos =");
      const clampIdx = shader.fragmentShader.indexOf(
        "probeWorldPos = clamp( probeWorldPos, uRoomProbeMin, uRoomProbeMax );",
      );
      expect(probeLineIdx).toBeGreaterThan(-1);
      expect(clampIdx).toBeGreaterThan(probeLineIdx);
      expect(shader.fragmentShader).toContain("/*dual-cascade-start*/");
      expect(shader.fragmentShader).toContain("#include <lights_fragment_maps>");
      expect(shader.fragmentShader).toContain("#include <lights_fragment_end>");
      expect((shader.uniforms.uRoomProbeMin.value as THREE.Vector3).x).toBe(-4);
      expect((shader.uniforms.uRoomProbeMax.value as THREE.Vector3).y).toBe(3);

      applyRoomClampedProbe(mat, { min: [-2, 0, -2], max: [2, 2.5, 2] });
      expect((shader.uniforms.uRoomProbeMin.value as THREE.Vector3).x).toBe(-2);
      mat.dispose();
    } finally {
      unshareSkyLight();
    }
  });

  test("createSpotBounceRSM swaps plain surfaces safely, stays deterministic across seeks, and disposes cleanly", () => {
    const scene = new THREE.Scene();
    const originalMat = new THREE.MeshStandardMaterial({ color: 0xcc4422 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), originalMat);
    scene.add(mesh);

    const spot = new THREE.SpotLight(0xfff0d0, 8, 15, Math.PI / 5);
    spot.position.set(0, 4, 0);
    spot.target.position.set(0, 0, 1);
    scene.add(spot, spot.target);

    const boundTargets: Array<THREE.WebGLRenderTarget | null> = [];
    let currentTarget: THREE.WebGLRenderTarget | null = null;
    const clearColors: Array<[number, number]> = [];
    let activeClearHex = 0x0000ff;
    let activeClearAlpha = 1;
    const seenMaterialsDuringRsm: THREE.Material[] = [];
    const renderer = {
      shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
      getRenderTarget: () => currentTarget,
      setRenderTarget: (rt: THREE.WebGLRenderTarget | null) => { currentTarget = rt; boundTargets.push(rt); },
      getClearColor: (out: THREE.Color) => out.setHex(activeClearHex),
      getClearAlpha: () => activeClearAlpha,
      setClearColor: (color: THREE.ColorRepresentation, alpha = 1) => {
        activeClearHex = new THREE.Color(color).getHex();
        activeClearAlpha = alpha;
        clearColors.push([activeClearHex, activeClearAlpha]);
      },
      clear: () => {},
      render: (s: THREE.Scene) => {
        if (currentTarget === rsm.fluxTarget) seenMaterialsDuringRsm.push(mesh.material as THREE.Material);
        expect(s).toBeTruthy();
      },
    } as unknown as THREE.WebGLRenderer;

    const rsm = createSpotBounceRSM({ size: 64, bounceIntensity: 0.5 });
    const recvMat = rsm.apply(new THREE.MeshStandardMaterial());
    const recvShader = compileLibShader(recvMat, "standard");
    expect(recvShader.fragmentShader).toContain("tSpotBounceRsm");
    expect(recvShader.fragmentShader.match(/uSpotBounceIntensity/g)?.length).toBe(3);

    rsm.update(renderer, scene, spot);
    const posA = rsm.bounceLight.position.clone();
    const intA = rsm.bounceLight.intensity;
    expect(clearColors[0]).toEqual([0x000000, 0]);
    expect(activeClearHex).toBe(0x0000ff);
    expect(activeClearAlpha).toBe(1);

    spot.position.set(2, 5, -1);
    rsm.update(renderer, scene, spot);
    spot.position.set(0, 4, 0);
    rsm.update(renderer, scene, spot);

    expect(rsm.bounceLight.position.distanceTo(posA)).toBeLessThan(1e-6);
    expect(rsm.bounceLight.intensity).toBeCloseTo(intA, 6);
    expect(mesh.material).toBe(originalMat);
    expect(seenMaterialsDuringRsm[0]).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(boundTargets[boundTargets.length - 1]).toBeNull();
    expect(rsm.fluxTarget.width).toBe(64);
    expect(rsm.bounceTarget.width).toBe(16);
    expect(rsm.bounceTarget.height).toBe(2);

    rsm.dispose();
    expect(rsm.bounceLight.parent).toBeNull();
    expect(hasMaterialHook(recvMat, "spot-bounce-rsm")).toBe(false);
    recvMat.dispose();
    originalMat.dispose();
    mesh.geometry.dispose();
  });

  test("applyStainedGlassLight shares one mosaic texture across pane, SpotLight gobo, and bounceLight", () => {
    const stained = createStainedGlassLight({ size: 64, palette: [0x2040cc, 0xcc6020], intensity: 12, transmission: 0.7 });
    expect(stained.pane.castShadow).toBe(false);
    expect(stained.light.map).toBe(stained.texture);
    expect(stained.material.map).toBe(stained.texture);
    expect(stained.material.emissiveMap).toBe(stained.texture);
    expect(stained.material.transparent).toBe(false);
    expect(stained.material.transmission).toBeCloseTo(0.7, 5);
    expect(stained.bounceLight.color.getHex()).toBe(stained.bounceColor.getHex());
    expect(stained.bounceLight.castShadow).toBe(false);
    const glassRoot = new THREE.Group();
    glassRoot.add(stained.pane);
    expect(applyShadowCastHierarchy(glassRoot, { minCastRadius: 0.08 })).toEqual({ total: 1, casters: 0, excluded: 1 });
    expect(stained.pane.castShadow).toBe(false);
    let texDisposed = 0;
    stained.texture.addEventListener("dispose", () => texDisposed++);
    stained.dispose();
    expect(texDisposed).toBe(1);
  });

  test("applyShadowCastHierarchy, createSplitShadowRig depth centering, and enablePCSS BasicShadowMap IGN", () => {
    const root = new THREE.Group();
    const arch = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 0.5), new THREE.MeshStandardMaterial());
    const pebble = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 6), new THREE.MeshStandardMaterial());
    const scatter = new THREE.InstancedMesh(new THREE.BoxGeometry(0.02, 0.02, 0.02), new THREE.MeshStandardMaterial(), 8);
    for (let i = 0; i < 8; i++) scatter.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 2, 0, 0));
    root.add(arch, pebble, scatter);

    expect(applyShadowCastHierarchy(root, { minCastRadius: 0.08 })).toEqual({ total: 3, casters: 1, excluded: 2 });
    expect(arch.castShadow).toBe(true);
    expect(pebble.castShadow).toBe(false);
    expect(pebble.userData.excludeFromGIBake).toBe(true);
    expect(scatter.castShadow).toBe(false);
    expect(scatter.userData.excludeFromGIBake).toBe(true);

    const scene = new THREE.Scene();
    const rig = createSplitShadowRig({ scene, staticExtent: 30, dynamicExtent: 4, distance: 12, intensity: 2.5 });
    expect(rig.staticLight.shadow.autoUpdate).toBe(false);
    expect(rig.dynamicLight.shadow.autoUpdate).toBe(true);
    expect(rig.dynamicLight.shadow.camera.right).toBe(4);
    expect(rig.staticLight.shadow.camera.right).toBe(30);

    rig.dynamicLight.shadow.updateMatrices(rig.dynamicLight);
    const shadowProj = new THREE.Matrix4().multiplyMatrices(
      rig.dynamicLight.shadow.camera.projectionMatrix,
      rig.dynamicLight.shadow.camera.matrixWorldInverse,
    );
    expect(Math.abs(rig.dynamicLight.target.position.clone().applyMatrix4(shadowProj).z)).toBeLessThan(0.15);

    rig.trackDynamicTarget([6, 1, -3], 3);
    expect(rig.dynamicLight.shadow.camera.right).toBe(3);
    expect(rig.dynamicLight.target.position.distanceTo(new THREE.Vector3(6, 1, -3))).toBeLessThan(0.25);

    rig.staticLight.shadow.needsUpdate = false;
    rig.refreshStatic();
    expect(rig.staticLight.shadow.needsUpdate).toBe(true);

    enablePCSS();
    try {
      const pcssStart = THREE.ShaderChunk.shadowmap_pars_fragment.indexOf("float fsShadowIgn");
      const pcssBlock = THREE.ShaderChunk.shadowmap_pars_fragment.slice(
        pcssStart,
        THREE.ShaderChunk.shadowmap_pars_fragment.indexOf("#if NUM_SUN_LIGHT_SHADOWS", pcssStart),
      );
      expect(pcssBlock).toContain("fsShadowIgn( gl_FragCoord.xy )");
      expect(pcssBlock).not.toContain("interleavedGradientNoise");
    } finally {
      disablePCSS();
    }

    rig.dispose();
    expect(rig.staticLight.parent).toBeNull();
    expect(rig.dynamicLight.parent).toBeNull();

    const bigBounds = new THREE.Box3(new THREE.Vector3(-50, 0, -50), new THREE.Vector3(50, 20, 50));
    const boundedRig = createSplitShadowRig({ staticBounds: bigBounds, distance: 30 });
    boundedRig.staticLight.shadow.updateMatrices(boundedRig.staticLight);
    const staticProj = new THREE.Matrix4().multiplyMatrices(
      boundedRig.staticLight.shadow.camera.projectionMatrix,
      boundedRig.staticLight.shadow.camera.matrixWorldInverse,
    );
    const c = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      c.set(i & 1 ? 50 : -50, i & 2 ? 20 : 0, i & 4 ? 50 : -50).applyMatrix4(staticProj);
      expect(Math.abs(c.x)).toBeLessThanOrEqual(1.01);
      expect(Math.abs(c.y)).toBeLessThanOrEqual(1.01);
      expect(Math.abs(c.z)).toBeLessThanOrEqual(1.01);
    }
    boundedRig.dispose();
  });

  test("applyRealismDefaults keeps specularAA opt-in while loadRealModel enables it by default unless opted out", async () => {
    const plain = new THREE.MeshStandardMaterial({ roughness: 0.3 });
    applyRealismDefaults(plain);
    expect(hasMaterialHook(plain, "specular-aa")).toBe(false);

    const optIn = new THREE.MeshStandardMaterial({ roughness: 0.3 });
    applyRealismDefaults(optIn, { relief: false, specularAA: true });
    expect(hasMaterialHook(optIn, "specular-aa")).toBe(true);

    const origGltf = GLTFLoader.prototype.loadAsync;
    const sharedTex = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
    GLTFLoader.prototype.loadAsync = async () => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: sharedTex, roughness: 0.2 })));
      return { scene: g, animations: [] } as never;
    };
    try {
      const defModel = await loadRealModel("https://example.invalid/sota-aa-on.glb", "on");
      const optOutModel = await loadRealModel("https://example.invalid/sota-aa-on.glb", "off", { realism: { specularAA: false } });
      expect(hasMaterialHook((defModel.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial, "specular-aa")).toBe(true);
      expect(hasMaterialHook((optOutModel.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial, "specular-aa")).toBe(false);
    } finally {
      GLTFLoader.prototype.loadAsync = origGltf;
      sharedTex.dispose();
    }
    plain.dispose();
    optIn.dispose();
  });
});
