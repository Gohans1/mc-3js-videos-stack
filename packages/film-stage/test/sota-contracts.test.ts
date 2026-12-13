import { describe, expect, test } from "bun:test";
import { EffectPass } from "postprocessing";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { createDecalGeometry } from "../src/decals";
import { createForest } from "../src/grass";
import { ShaperLutEffect } from "../src/lut";
import {
  addMaterialHook,
  getMaterialHookUniforms,
  hasMaterialHook,
  removeMaterialHook,
} from "../src/material-hooks";
import { createPostPipeline } from "../src/post";
import {
  AnamorphicStreakEffect,
  ContactShadowEffect,
  LensFlareEffect,
  PhysicalHalationEffect,
  SkinSSSPass,
  VolumetricFogPass,
} from "../src/post-optics";
import { applyBoxProjectedIBL } from "../src/shaders";
import { configureShadowLight, createCascadedSun, snapShadowCamera } from "../src/shadows";
import { createVolumetricExplosion, createVolumetricFire } from "../src/volumetric-fx";

function makeStubRenderer(): THREE.WebGLRenderer {
  const gl = {
    getExtension: () => null,
    getParameter: () => 4096,
    getContextAttributes: () => ({ alpha: true, antialias: false }),
    createVertexArray: () => ({}),
    bindVertexArray: () => {},
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    deleteBuffer: () => {},
    deleteVertexArray: () => {},
  };
  const canvas = { width: 640, height: 360, style: {} };
  return {
    capabilities: { isWebGL2: true, maxSamples: 4, maxTextureSize: 4096 },
    domElement: canvas,
    outputColorSpace: THREE.SRGBColorSpace,
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    getContext: () => gl,
    getDrawingBufferSize: (target: THREE.Vector2) => target.set(640, 360),
    getPixelRatio: () => 1,
    getSize: (target: THREE.Vector2) => target.set(640, 360),
    setRenderTarget: () => {},
    setSize: () => {},
    render: () => {},
    clear: () => {},
    dispose: () => {},
  } as unknown as THREE.WebGLRenderer;
}

function assertBoxFitsShadowFrustum(light: THREE.DirectionalLight, box: THREE.Box3): void {
  light.updateMatrixWorld(true);
  light.target.updateMatrixWorld(true);
  const cam = light.shadow.camera;
  cam.position.copy(light.position);
  cam.lookAt(light.target.position);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const viewProj = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(viewProj);
  const center = box.getCenter(new THREE.Vector3());
  expect(frustum.containsPoint(center)).toBe(true);
  expect(frustum.intersectsBox(box)).toBe(true);

  const corner = new THREE.Vector3();
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        corner.set(
          ix ? box.max.x : box.min.x,
          iy ? box.max.y : box.min.y,
          iz ? box.max.z : box.min.z,
        );
        corner.applyMatrix4(viewProj);
        expect(corner.x).toBeGreaterThanOrEqual(-1.001);
        expect(corner.x).toBeLessThanOrEqual(1.001);
        expect(corner.y).toBeGreaterThanOrEqual(-1.001);
        expect(corner.y).toBeLessThanOrEqual(1.001);
        expect(corner.z).toBeGreaterThanOrEqual(-1.001);
        expect(corner.z).toBeLessThanOrEqual(1.001);
      }
    }
  }
}

describe("SOTA shadow, material hook, LUT shaper, and forest contracts", () => {
  test("configureShadowLight fits directional frustum tightly around origin and off-origin boxes without leaking _tmpMat translation", () => {
    const originBox = new THREE.Box3(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(2, 4, 2));
    const dirOrigin = new THREE.DirectionalLight(0xffffff, 2);
    dirOrigin.position.set(10, 17, 10);
    configureShadowLight(dirOrigin, { bounds: originBox, padding: 1 });
    assertBoxFitsShadowFrustum(dirOrigin, originBox);

    const offBox = new THREE.Box3(new THREE.Vector3(100, 0, 50), new THREE.Vector3(104, 4, 54));
    const dirOff = new THREE.DirectionalLight(0xffffff, 2);
    dirOff.position.set(112, 17, 62);
    dirOff.target.position.set(102, 2, 52);
    configureShadowLight(dirOff, { bounds: offBox, padding: 1 });
    assertBoxFitsShadowFrustum(dirOff, offBox);

    const beforeSnap = dirOff.position.clone();
    snapShadowCamera(dirOff, new THREE.Vector3(102, 2, 52));
    expect(dirOff.position.distanceTo(beforeSnap)).toBeLessThan(1.5);
  });

  test("createCascadedSun.dispose restores pre-existing onBeforeCompile hooks and cleans plain materials", () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const customHook: THREE.Material["onBeforeCompile"] = () => {};
    const hookedMat = new THREE.MeshStandardMaterial({ color: 0x888888 });
    hookedMat.onBeforeCompile = customHook;
    const plainMat = new THREE.MeshStandardMaterial({ color: 0xcccccc });

    const geo = new THREE.BoxGeometry(1, 1, 1);
    scene.add(new THREE.Mesh(geo, hookedMat), new THREE.Mesh(geo, plainMat));

    const sun = createCascadedSun(scene, cam, { cascades: 2, shadowMapSize: 256 });
    sun.setupScene(scene);
    expect(hookedMat.onBeforeCompile).not.toBe(customHook);

    sun.dispose();
    expect(hookedMat.onBeforeCompile).toBe(customHook);
    expect(Object.prototype.hasOwnProperty.call(plainMat, "onBeforeCompile")).toBe(false);

    geo.dispose();
    hookedMat.dispose();
    plainMat.dispose();
  });

  test("removeMaterialHook detaches box-projected-ibl without disposing the host material", () => {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    let disposedCount = 0;
    mat.addEventListener("dispose", () => {
      disposedCount++;
    });

    const returned = applyBoxProjectedIBL(mat, {
      boxMin: new THREE.Vector3(-4, 0, -4),
      boxMax: new THREE.Vector3(4, 3, 4),
      probePos: new THREE.Vector3(0, 1.5, 0),
    });
    expect(returned).toBe(mat);
    expect(hasMaterialHook(mat, "box-projected-ibl")).toBe(true);
    expect(removeMaterialHook(mat, "box-projected-ibl")).toBe(true);
    expect(hasMaterialHook(mat, "box-projected-ibl")).toBe(false);
    expect(removeMaterialHook(mat, "box-projected-ibl")).toBe(false);
    expect(disposedCount).toBe(0);

    mat.dispose();
    expect(disposedCount).toBe(1);
  });

  test("ShaperLutEffect.shaper setter syncs default sRGB encode/decode flags while preserving explicit overrides", () => {
    const data = new Uint8Array(2 * 2 * 2 * 4).fill(128);
    const lut = new THREE.Data3DTexture(data, 2, 2, 2);

    const autoFx = new ShaperLutEffect(lut);
    expect(autoFx.shaper).toBe("none");
    expect(autoFx.uniforms.get("uEncodeSrgbInput")!.value).toBe(1);
    expect(autoFx.uniforms.get("uDecodeSrgbOutput")!.value).toBe(1);

    autoFx.shaper = "log2";
    expect(autoFx.shaper).toBe("log2");
    expect(autoFx.uniforms.get("uEncodeSrgbInput")!.value).toBe(0);
    expect(autoFx.uniforms.get("uDecodeSrgbOutput")!.value).toBe(0);

    autoFx.shaper = "none";
    expect(autoFx.uniforms.get("uEncodeSrgbInput")!.value).toBe(1);
    expect(autoFx.uniforms.get("uDecodeSrgbOutput")!.value).toBe(1);

    const explicitFx = new ShaperLutEffect(lut, {
      encodeSrgbInput: false,
      decodeSrgbOutput: true,
    });
    explicitFx.shaper = "log2";
    expect(explicitFx.uniforms.get("uEncodeSrgbInput")!.value).toBe(0);
    expect(explicitFx.uniforms.get("uDecodeSrgbOutput")!.value).toBe(1);

    autoFx.dispose();
    explicitFx.dispose();
    lut.dispose();
  });

  test("ShaperLutEffect.setLut resets stale domainMin/domainMax when switching to plain Data3DTexture", () => {
    const data = new Uint8Array(2 * 2 * 2 * 4).fill(128);
    const customLut = new THREE.Data3DTexture(data, 2, 2, 2) as THREE.Data3DTexture & {
      domainMin: THREE.Vector3;
      domainMax: THREE.Vector3;
    };
    customLut.domainMin = new THREE.Vector3(0.1, 0.2, 0.3);
    customLut.domainMax = new THREE.Vector3(0.9, 0.8, 0.7);
    const plainLut = new THREE.Data3DTexture(data, 2, 2, 2);

    const fx = new ShaperLutEffect(customLut);
    expect((fx.uniforms.get("uDomainMin")!.value as THREE.Vector3).toArray()).toEqual([0.1, 0.2, 0.3]);
    fx.setLut(plainLut);
    expect((fx.uniforms.get("uDomainMin")!.value as THREE.Vector3).toArray()).toEqual([0, 0, 0]);
    expect((fx.uniforms.get("uDomainMax")!.value as THREE.Vector3).toArray()).toEqual([1, 1, 1]);

    fx.dispose();
    customLut.dispose();
    plainLut.dispose();
  });

  test("SkinSSSPass preserves explicit fovDeg overrides and tracks camera FOV when omitted", () => {
    const cam35 = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 100);
    const cam70 = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 100);
    const ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);

    const autoSss = new SkinSSSPass(cam35);
    const expected35 = 1 / Math.tan((35 * Math.PI) / 360);
    const expected70 = 1 / Math.tan((70 * Math.PI) / 360);
    const expected45 = 1 / Math.tan((45 * Math.PI) / 360);
    expect(autoSss.fullscreenMaterial.uniforms.uFovScale.value).toBeCloseTo(expected35, 5);
    autoSss.syncCamera(cam70);
    expect(autoSss.fullscreenMaterial.uniforms.uFovScale.value).toBeCloseTo(expected70, 5);
    autoSss.syncCamera(ortho);
    expect(autoSss.fullscreenMaterial.uniforms.uFovScale.value).toBeCloseTo(expected45, 5);

    const fixedSss = new SkinSSSPass(cam35, { fovDeg: 28 });
    const expected28 = 1 / Math.tan((28 * Math.PI) / 360);
    expect(fixedSss.fullscreenMaterial.uniforms.uFovScale.value).toBeCloseTo(expected28, 5);
    fixedSss.syncCamera(cam70);
    expect(fixedSss.fullscreenMaterial.uniforms.uFovScale.value).toBeCloseTo(expected28, 5);
    fixedSss.syncCamera(ortho);
    expect(fixedSss.fullscreenMaterial.uniforms.uFovScale.value).toBeCloseTo(expected28, 5);

    autoSss.dispose();
    fixedSss.dispose();
  });

  test("createPostPipeline places ContactShadowEffect before SkinSSS, VolumetricFog, and DOF and forwards explicit skinSSS.fovDeg only when set", () => {
    const renderer = makeStubRenderer();
    const scene = new THREE.Scene();
    const cam35 = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 100);
    const cam65 = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 100);

    const pipe = createPostPipeline(renderer, scene, cam35, {
      ao: false,
      smaa: false,
      contactShadow: { intensity: 0.45 },
      skinSSS: { strength: 0.5 },
      volumetricFog: { density: 0.04 },
      dof: true,
    });
    const passes = pipe.composer.passes;
    const csIdx = passes.findIndex(
      (p) => p instanceof EffectPass && p.effects.some((e) => e instanceof ContactShadowEffect),
    );
    const sssIdx = passes.findIndex((p) => p instanceof SkinSSSPass);
    const fogIdx = passes.findIndex((p) => p instanceof VolumetricFogPass);
    const dofIdx = passes.findIndex(
      (p) =>
        p instanceof EffectPass &&
        p.effects.some(
          (e) => e.name === "DepthOfFieldEffect" || e.name === "CinemaBokehEffect",
        ),
    );
    expect(csIdx).toBeGreaterThanOrEqual(0);
    expect(sssIdx).toBeGreaterThan(csIdx);
    expect(fogIdx).toBeGreaterThan(sssIdx);
    expect(dofIdx).toBeGreaterThan(fogIdx);

    pipe.skinSSS!.syncCamera(cam65);
    expect(pipe.skinSSS!.fullscreenMaterial.uniforms.uFovScale.value).toBeCloseTo(
      1 / Math.tan((65 * Math.PI) / 360),
      5,
    );
    pipe.dispose();

    const pinned = createPostPipeline(renderer, scene, cam35, {
      ao: false,
      smaa: false,
      skinSSS: { strength: 0.5, fovDeg: 30 },
    });
    pinned.skinSSS!.syncCamera(cam65);
    expect(pinned.skinSSS!.fullscreenMaterial.uniforms.uFovScale.value).toBeCloseTo(
      1 / Math.tan((30 * Math.PI) / 360),
      5,
    );
    pinned.dispose();
  });

  test("createForest throws a clear error when given a custom tree with zero Mesh children", () => {
    const emptyTree = new THREE.Group();
    expect(() => createForest({ tree: emptyTree, count: 2 })).toThrow(/no Mesh children/i);
  });

  test("addMaterialHook keeps shared uniform references aliased across stacked hooks and sibling detach", () => {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    const uA = { value: 1 };
    const uB = { value: 2 };
    const hA = addMaterialHook(mat, {
      id: "hook-a",
      key: "hook-a",
      uniforms: { uTime: uA },
      onBeforeCompile: () => {},
    });
    const hB = addMaterialHook(mat, {
      id: "hook-b",
      key: "hook-b",
      uniforms: { uTime: uB },
      onBeforeCompile: () => {},
    });

    const shader1 = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: "", fragmentShader: "" };
    mat.onBeforeCompile(shader1 as unknown as THREE.WebGLProgramParametersWithUniforms, makeStubRenderer());
    expect(shader1.uniforms.uTime).toBe(uA);
    expect(hA.uniforms.uTime).toBe(uA);
    expect(hB.uniforms.uTime).toBe(uA);
    expect(getMaterialHookUniforms(mat).uTime).toBe(uA);

    hB.uniforms.uTime.value = 77;
    expect(shader1.uniforms.uTime.value).toBe(77);

    expect(removeMaterialHook(mat, "hook-a")).toBe(true);
    const shader2 = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: "", fragmentShader: "" };
    mat.onBeforeCompile(shader2 as unknown as THREE.WebGLProgramParametersWithUniforms, makeStubRenderer());
    expect(shader2.uniforms.uTime).toBe(hB.uniforms.uTime);
    expect(shader2.uniforms.uTime.value).toBe(77);

    hB.detach();
    mat.dispose();
  });

  test("volumetric fire/explosion use premultipliedAlpha and highlight optics honor high exposure-scaled thresholds", () => {
    const fire = createVolumetricFire();
    expect(fire.material.premultipliedAlpha).toBe(true);
    fire.dispose();

    const boom = createVolumetricExplosion();
    const fb = boom.group.getObjectByName("explosion-fireball") as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.ShaderMaterial
    >;
    expect(fb.material.premultipliedAlpha).toBe(true);
    boom.dispose();

    const hal = new PhysicalHalationEffect();
    const flare = new LensFlareEffect();
    const streak = new AnamorphicStreakEffect();
    hal.threshold = 1e6;
    flare.threshold = 1e6;
    streak.threshold = 1e6;
    expect(hal.threshold).toBe(1e6);
    expect(flare.threshold).toBe(1e6);
    expect(streak.threshold).toBe(1e6);
    hal.dispose();
    flare.dispose();
    streak.dispose();
  });

  test("createDecalGeometry with MeshBVH matches brute-force on non-indexed and indirect BVH meshes without mutating caller geometry", () => {
    const indexedGeo = new THREE.SphereGeometry(2, 16, 12);
    const nonIndexedGeo = indexedGeo.toNonIndexed();
    const mat = new THREE.MeshBasicMaterial();

    const meshNonIdx = new THREE.Mesh(nonIndexedGeo, mat);
    const refDecal = createDecalGeometry(meshNonIdx, [0, 0, 2], [0, 0, 1], [1, 1, 1], { useBvh: false });
    const bvhDecal = createDecalGeometry(meshNonIdx, [0, 0, 2], [0, 0, 1], [1, 1, 1], { useBvh: true });
    expect(nonIndexedGeo.index).toBeNull();
    expect(bvhDecal.getAttribute("position").count).toBe(refDecal.getAttribute("position").count);
    expect(bvhDecal.getAttribute("position").count).toBeGreaterThan(24);
    refDecal.computeBoundingBox();
    bvhDecal.computeBoundingBox();
    expect(bvhDecal.boundingBox!.min.distanceTo(refDecal.boundingBox!.min)).toBeLessThan(1e-4);
    expect(bvhDecal.boundingBox!.max.distanceTo(refDecal.boundingBox!.max)).toBeLessThan(1e-4);

    const meshIdx = new THREE.Mesh(indexedGeo, mat);
    const directDecal = createDecalGeometry(meshIdx, [0, 0, 2], [0, 0, 1], [1, 1, 1], { useBvh: false });
    (indexedGeo as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = new MeshBVH(indexedGeo, {
      indirect: true,
    });
    const indirectDecal = createDecalGeometry(meshIdx, [0, 0, 2], [0, 0, 1], [1, 1, 1]);
    expect(indirectDecal.getAttribute("position").count).toBe(directDecal.getAttribute("position").count);
    directDecal.computeBoundingBox();
    indirectDecal.computeBoundingBox();
    expect(indirectDecal.boundingBox!.min.distanceTo(directDecal.boundingBox!.min)).toBeLessThan(1e-4);
    expect(indirectDecal.boundingBox!.max.distanceTo(directDecal.boundingBox!.max)).toBeLessThan(1e-4);

    refDecal.dispose();
    bvhDecal.dispose();
    directDecal.dispose();
    indirectDecal.dispose();
    indexedGeo.dispose();
    nonIndexedGeo.dispose();
    mat.dispose();
  });
});
