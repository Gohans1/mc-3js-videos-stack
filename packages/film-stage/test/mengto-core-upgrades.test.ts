import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  acquireProceduralNoiseField,
  applySpecularAA,
  applySurfaceDotGrid,
  applyWireframeScanReveal,
  applyWorldUV,
  createCelestialDisc,
  createMetalStudioCards,
  createProceduralCloth,
  createProceduralMetal,
  createProceduralMoonTexture,
  createProceduralPaper,
  createProceduralWood,
  createStarfield,
  disposeProceduralPbrCaches,
  fisheyeCaptureTan,
  GLSL_CHUNKS,
  LensEffect,
  loadImageBitmap,
  loadTexture,
  prewarmShaders,
  releaseTextureCache,
  transitionAt,
  TRANSITIONS,
} from "../src/lookdev";
import { eyePlaneDepth, resolveFocusDistance, signedBlurRadius } from "../src/camera";
import { hasMaterialHook } from "../src/material-hooks";

const PNG_1X1 = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
  0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5,
  0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

function compileHookShader(
  material: THREE.Material,
  lib: "standard" | "physical" = "physical",
) {
  const base = THREE.ShaderLib[lib];
  const shader = {
    uniforms: THREE.UniformsUtils.clone(base.uniforms),
    vertexShader: base.vertexShader,
    fragmentShader: base.fragmentShader,
  } as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

describe("MengTo camera, optics & grade upgrades", () => {
  test("resolveFocusDistance projects off-center targets into camera -Z and preserves last valid focus behind camera", () => {
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    cam.position.set(0, 0, 0);
    cam.lookAt(0, 0, -1);
    cam.updateMatrixWorld(true);

    const offCenter = new THREE.Vector3(3, 0, -4);
    const resolved = resolveFocusDistance({ point: [3, 0, -4] }, cam, () => null);
    expect(resolved.distance).toBeCloseTo(4, 5);
    expect(eyePlaneDepth(cam, [offCenter])).toBeCloseTo(4, 5);

    const behind = resolveFocusDistance({ point: [0, 0, 2] }, cam, () => null);
    expect(behind.distance).toBeCloseTo(4, 5);
    expect(eyePlaneDepth(cam, [new THREE.Vector3(0, 0, 2)])).toBeNull();

    const freshCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    freshCam.lookAt(0, 0, -1);
    expect(resolveFocusDistance({ point: [0, 0, 2] }, freshCam, () => null)).toEqual({});
    expect(
      resolveFocusDistance({ point: [0, 0, 2] }, freshCam, () => null, undefined, {
        lastValidFocus: 6.5,
      }).distance,
    ).toBeCloseTo(6.5, 5);
  });

  test("signedBlurRadius computes signed thin-lens CoC scaled linearly by backing-buffer pixel height", () => {
    const nearCoc = signedBlurRadius({ depth: 2, focus: 5, mm: 50, fStop: 2, pixelsHigh: 1080 });
    const exactCoc = signedBlurRadius({ depth: 5, focus: 5, mm: 50, fStop: 2, pixelsHigh: 1080 });
    const farCoc = signedBlurRadius({ depth: 10, focus: 5, mm: 50, fStop: 2, pixelsHigh: 1080 });
    const retinaCoc = signedBlurRadius({
      depth: 10,
      focus: 5,
      mm: 50,
      fStop: 2,
      pixelsHigh: 1080,
      pixelRatio: 2,
    });
    const expectedFar = (((0.05 * 0.05) / (2 * (5 - 0.05))) * (1 - 5 / 10) * 0.5 * 1080) / 0.02025;
    expect(nearCoc).toBeLessThan(0);
    expect(exactCoc).toBe(0);
    expect(farCoc).toBeCloseTo(expectedFar, 6);
    expect(retinaCoc).toBeCloseTo(farCoc * 2, 6);
    expect(signedBlurRadius({ depth: 2, focus: 0.01, mm: 50, fStop: 2, pixelsHigh: 1080 })).toBe(0);
  });

  test("fisheyeCaptureTan matches exact inverse of LensEffect center magnification", () => {
    const tan0 = Math.tan(THREE.MathUtils.degToRad(35) / 2);
    const curve = 0.3 * 0.8 * 0.8;
    expect(fisheyeCaptureTan(tan0, curve)).toBeCloseTo(tan0 * (1 + curve), 8);
    expect(fisheyeCaptureTan(0, curve)).toBe(0);
    const lens = new LensEffect({ fisheye: curve, center: [0.35, 0.65] });
    expect((lens.uniforms.get("lensCenter")!.value as THREE.Vector2).toArray()).toEqual([
      expect.closeTo(0.35, 5),
      expect.closeTo(0.65, 5),
    ]);
    lens.dispose();
  });
});

describe("MengTo assets, sky & bounce upgrades", () => {
  test("loadImageBitmap and loadTexture honor colorSpaceConversion: none for linear data maps", async () => {
    const origBitmap = globalThis.createImageBitmap;
    const seenOpts: unknown[] = [];
    let closedBitmaps = 0;
    globalThis.createImageBitmap = (async (_src: unknown, opts?: unknown) => {
      seenOpts.push(opts);
      return {
        width: 1,
        height: 1,
        close() {
          closedBitmaps++;
        },
      } as unknown as ImageBitmap;
    }) as typeof createImageBitmap;

    const server = Bun.serve({
      port: 0,
      fetch() {
        return new Response(PNG_1X1, { headers: { "content-type": "image/png" } });
      },
    });
    try {
      const bmp = await loadImageBitmap(`${server.url}sdf.png`, { colorSpaceConversion: "none" });
      expect(bmp.width).toBe(1);
      const texFy1 = await loadTexture(`${server.url}rough.png`, {
        srgb: false,
        colorSpaceConversion: "none",
      });
      const texFy0 = await loadTexture(`${server.url}rough.png`, {
        srgb: false,
        flipY: false,
      });
      expect(texFy1.colorSpace).toBe(THREE.NoColorSpace);
      expect(texFy1.flipY).toBe(false);
      expect(texFy0.flipY).toBe(false);
      expect(seenOpts).toEqual([
        { colorSpaceConversion: "none" },
        { colorSpaceConversion: "none", imageOrientation: "flipY" },
        { colorSpaceConversion: "none", imageOrientation: "from-image" },
      ]);
      texFy1.dispose();
      texFy0.dispose();
      releaseTextureCache();
      expect(closedBitmaps).toBe(2);
    } finally {
      globalThis.createImageBitmap = origBitmap;
      server.stop(true);
    }
  });

  test("applyWorldUV aligns long axis onto U and adds deterministic seeded offsets", () => {
    const postA = new THREE.BoxGeometry(0.2, 3.0, 0.2);
    const postB = new THREE.BoxGeometry(0.2, 3.0, 0.2);
    applyWorldUV(postA, { density: 2, seed: 11 });
    applyWorldUV(postB, { density: 2, seed: 29 });

    const uvA = postA.getAttribute("uv") as THREE.BufferAttribute;
    const uvB = postB.getAttribute("uv") as THREE.BufferAttribute;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = 0; i < 4; i++) {
      minU = Math.min(minU, uvA.getX(i));
      maxU = Math.max(maxU, uvA.getX(i));
      minV = Math.min(minV, uvA.getY(i));
      maxV = Math.max(maxV, uvA.getY(i));
    }
    expect(maxU - minU).toBeCloseTo(6.0, 5);
    expect(maxV - minV).toBeCloseTo(0.4, 5);
    expect(uvA.getX(0)).not.toBeCloseTo(uvB.getX(0), 3);

    const translatedBox = new THREE.BoxGeometry(1, 2, 1).translate(5, 3, -2);
    applyWorldUV(translatedBox, { density: 1, offset: [0, 0], alignLongAxis: false });
    const tUv = translatedBox.getAttribute("uv") as THREE.BufferAttribute;
    expect(tUv.getX(0)).toBeGreaterThanOrEqual(-1e-6);
    expect(tUv.getX(0)).toBeLessThanOrEqual(1 + 1e-6);
    expect(tUv.getY(0)).toBeGreaterThanOrEqual(-1e-6);
    expect(tUv.getY(0)).toBeLessThanOrEqual(2 + 1e-6);

    const plane24 = new THREE.PlaneGeometry(2, 3, 5, 3);
    applyWorldUV(plane24, { density: 1, offset: [0, 0] });
    const pUv = plane24.getAttribute("uv") as THREE.BufferAttribute;
    const distinctU = new Set<number>();
    for (let i = 0; i < pUv.count; i++) distinctU.add(Math.round(pUv.getX(i) * 1000));
    expect(distinctU.size).toBeGreaterThan(2);

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    applyWorldUV(unitBox, { size: [0.2, 3.0, 0.2], density: 2, offset: [0, 0] });
    const uUv = unitBox.getAttribute("uv") as THREE.BufferAttribute;
    let uMinU = Infinity;
    let uMaxU = -Infinity;
    let uMinV = Infinity;
    let uMaxV = -Infinity;
    for (let i = 0; i < 4; i++) {
      uMinU = Math.min(uMinU, uUv.getX(i));
      uMaxU = Math.max(uMaxU, uUv.getX(i));
      uMinV = Math.min(uMinV, uUv.getY(i));
      uMaxV = Math.max(uMaxV, uUv.getY(i));
    }
    expect(uMaxU - uMinU).toBeCloseTo(6.0, 5);
    expect(uMaxV - uMinV).toBeCloseTo(0.4, 5);

    const unitPlane = new THREE.PlaneGeometry(1, 1);
    applyWorldUV(unitPlane, { size: [4, 2, 1], density: 1, offset: [0, 0] });
    const upUv = unitPlane.getAttribute("uv") as THREE.BufferAttribute;
    expect(Math.max(...Array.from({ length: 4 }, (_, i) => upUv.getX(i)))).toBeCloseTo(4.0, 5);
    expect(Math.max(...Array.from({ length: 4 }, (_, i) => upUv.getY(i)))).toBeCloseTo(2.0, 5);

    postA.dispose();
    postB.dispose();
    translatedBox.dispose();
    plane24.dispose();
    unitBox.dispose();
    unitPlane.dispose();
  });

  test("createStarfield honors pixelRatio, setPixelRatio and guards", () => {
    const stars = createStarfield({ count: 16, pixelRatio: 1.75 });
    expect((stars.material.uniforms.uPixelRatio as { value: number }).value).toBeCloseTo(1.75, 5);
    expect(stars.material.vertexShader).toContain("uPixelRatio");
    stars.setPixelRatio(2.5);
    expect((stars.material.uniforms.uPixelRatio as { value: number }).value).toBeCloseTo(2.5, 5);
    stars.setPixelRatio(Number.NaN);
    stars.setPixelRatio(-1);
    expect((stars.material.uniforms.uPixelRatio as { value: number }).value).toBeCloseTo(2.5, 5);
    stars.dispose();
    stars.setPixelRatio(1);
    expect((stars.material.uniforms.uPixelRatio as { value: number }).value).toBeCloseTo(2.5, 5);
  });

  test("createProceduralMoonTexture and createCelestialDisc support textured moon and cleanup", () => {
    const tex = createProceduralMoonTexture({ size: 128, seed: 91, craterCount: 80 });
    expect(tex).toBeInstanceOf(THREE.CanvasTexture);
    expect(tex.colorSpace).toBe(THREE.SRGBColorSpace);
    expect((tex.image as { width: number }).width).toBe(128);
    tex.dispose();

    const moon = createCelestialDisc({ kind: "moon", proceduralMoon: { size: 64 } });
    expect(moon.moonTexture).toBeInstanceOf(THREE.CanvasTexture);
    expect((moon.material.uniforms.uHasMoonMap as { value: number }).value).toBe(1);
    let moonTexDisposed = false;
    moon.moonTexture!.addEventListener("dispose", () => {
      moonTexDisposed = true;
    });
    moon.dispose();
    expect(moonTexDisposed).toBe(true);
  });

  test("prewarmShaders executes optional 1x1 flushReadback render and restores previous target", async () => {
    let currentTarget: THREE.WebGLRenderTarget | null = null;
    const renderSizes: Array<[number, number]> = [];
    let readPixelsCalls = 0;
    const renderer = {
      getRenderTarget: () => currentTarget,
      setRenderTarget: (rt: THREE.WebGLRenderTarget | null) => {
        currentTarget = rt;
      },
      compileAsync: async () => {},
      render: () => {
        renderSizes.push([currentTarget?.width ?? 0, currentTarget?.height ?? 0]);
      },
      readRenderTargetPixels: () => {
        readPixelsCalls++;
      },
    } as unknown as THREE.WebGLRenderer;

    await prewarmShaders(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), {
      flushReadback: true,
    });
    expect(renderSizes).toEqual([[1, 1]]);
    expect(readPixelsCalls).toBe(1);
    expect(currentTarget).toBeNull();
  });
});

describe("MengTo shaders, transitions & procedural PBR upgrades", () => {
  test("mikkelsenBump includes 0.38 gradient clamp, and SpecularAA + DotGrid preserve cache keys", () => {
    expect(GLSL_CHUNKS.mikkelsenBump).toContain("0.38");

    const specA = applySpecularAA(new THREE.MeshStandardMaterial({ roughness: 0.2 }), {
      strength: 0.5,
    });
    const specB = applySpecularAA(new THREE.MeshStandardMaterial({ roughness: 0.2 }), {
      strength: 0.9,
      minRoughness: 0.12,
    });
    expect(specA.customProgramCacheKey()).toBe(specB.customProgramCacheKey());
    const specShader = compileHookShader(specA, "standard");
    expect(specShader.fragmentShader).toContain("fwidth(normal)");

    const clonedSpec = specA.clone();
    expect(hasMaterialHook(clonedSpec, "specular-aa")).toBe(true);

    const dotMat = applySurfaceDotGrid(new THREE.MeshStandardMaterial({ roughness: 0.6 }), {
      cellCount: [16, 16],
      radius: 0.085,
    });
    expect(dotMat.depthWrite).toBe(true);
    const dotShader = compileHookShader(dotMat, "standard");
    expect(dotShader.fragmentShader).toContain("3.14159265 * uDotRadius * uDotRadius");

    specA.dispose();
    specB.dispose();
    clonedSpec.dispose();
    dotMat.dispose();
  });

  test("applyWireframeScanReveal syncs solid + cage, cleans up cages at 1.0, and seeks deterministically", () => {
    const group = new THREE.Group();
    const boxMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2, 2, 2),
      new THREE.MeshStandardMaterial(),
    );
    group.add(boxMesh);

    const handle = applyWireframeScanReveal(group, { color: "#00ffff" });
    expect(handle.cages.length).toBe(1);
    const cageMat = handle.cages[0]!.material as THREE.ShaderMaterial;

    handle.update(0.4);
    expect((cageMat.uniforms.uScanEnabled as { value: number }).value).toBe(1);
    expect((cageMat.uniforms.uScanRadius as { value: number }).value).toBeGreaterThan(0);
    expect((cageMat.uniforms.uScanWireOpacity as { value: number }).value).toBeGreaterThan(0);

    let geoDisposed = false;
    handle.cages[0]!.geometry.addEventListener("dispose", () => {
      geoDisposed = true;
    });

    handle.update(1);
    expect(geoDisposed).toBe(true);
    expect(handle.cages.length).toBe(0);

    handle.update(0.5);
    expect(handle.cages.length).toBe(1);
    handle.dispose();
    expect(handle.cages.length).toBe(0);
    expect(hasMaterialHook(boxMesh.material as THREE.Material, "wireframe-scan-reveal")).toBe(false);
    expect(boxMesh.customDepthMaterial).toBeUndefined();

    boxMesh.geometry.dispose();
    (boxMesh.material as THREE.Material).dispose();
  });

  test("TRANSITIONS includes paperBurn and transitionAt resolves burnPaper alias", () => {
    const paperBurn = TRANSITIONS.find((t) => t.id === "paperBurn");
    expect(paperBurn).toBeDefined();
    expect(paperBurn!.glsl).not.toContain("dFdx");
    expect(paperBurn!.glsl).toContain("kbEdgeNLine");

    const viaAlias = transitionAt([{ t: 0 }, { t: 2, transition: { fx: "burnPaper", len: 1 } }], 4, 2);
    expect(viaAlias).not.toBeNull();
    expect(viaAlias!.progress).toBeCloseTo(0.5, 5);
  });

  test("Kibori procedural PBR builders enforce guards, distinct cache keys, NoColorSpace, envMap & clone safety", () => {
    const envTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const woodRaw = createProceduralWood({ species: "keyaki", finish: "raw", envMap: envTex });
    const woodUrushi = createProceduralWood({ species: "keyaki", finish: "urushi", envMap: envTex });
    expect(woodRaw.customProgramCacheKey()).not.toBe(woodUrushi.customProgramCacheKey());
    expect(woodRaw.envMap).toBe(envTex);

    const woodRawClone = woodRaw.clone();
    expect(hasMaterialHook(woodRawClone, "procedural-wood")).toBe(true);
    const woodShader = compileHookShader(woodRaw, "physical");
    expect((woodShader.uniforms.uWoodField.value as THREE.Texture).colorSpace).toBe(
      THREE.NoColorSpace,
    );

    const metalPolished = createProceduralMetal({
      alloy: "brass",
      finish: "polished",
      roughness: 0.08,
      roughnessFloor: 0.3,
      envMap: envTex,
    });
    const metalAged = createProceduralMetal({ alloy: "copper", finish: "aged", envMap: envTex });
    expect(metalPolished.customProgramCacheKey()).not.toBe(metalAged.customProgramCacheKey());
    expect(metalPolished.anisotropy).toBeGreaterThanOrEqual(0.0001);
    expect(metalAged.envMap).toBe(envTex);
    const metalShader = compileHookShader(metalPolished, "physical");
    expect((metalShader.uniforms.uMetalFloor as { value: number }).value).toBeCloseTo(0.3, 5);
    expect(metalShader.fragmentShader).toContain("max(uMetalFloor, 0.045)");

    const clothSilk = createProceduralCloth({ preset: "silk", sheen: 0, anisotropy: 0 });
    expect(clothSilk.sheen).toBeGreaterThanOrEqual(0.0001);
    expect(clothSilk.anisotropy).toBeGreaterThanOrEqual(0.0001);
    const clothShader = compileHookShader(clothSilk, "physical");
    expect((clothShader.uniforms.uWeaveInfo.value as THREE.Texture).colorSpace).toBe(
      THREE.NoColorSpace,
    );

    const paperWashi = createProceduralPaper({ stock: "washi", sheen: 0 });
    const paperKraft = createProceduralPaper({ stock: "kraft" });
    expect(paperWashi.sheen).toBeGreaterThanOrEqual(0.0001);
    expect(paperWashi.customProgramCacheKey()).not.toBe(paperKraft.customProgramCacheKey());
    compileHookShader(paperWashi, "physical");

    for (const sz of [64, 512]) {
      const nf = acquireProceduralNoiseField(undefined, sz) as THREE.DataTexture;
      const d = nf.image.data as Uint8Array;
      let minR = 255;
      let maxR = 0;
      let minB = 255;
      let maxB = 0;
      let maxHighOctDev = 0;
      for (let i = 0; i < d.length; i += 4) {
        minR = Math.min(minR, d[i]!);
        maxR = Math.max(maxR, d[i]!);
        minB = Math.min(minB, d[i + 2]!);
        maxB = Math.max(maxB, d[i + 2]!);
        maxHighOctDev = Math.max(maxHighOctDev, Math.abs(d[i + 1]! - (0.6 * d[i]! + 51)));
      }
      expect(maxR - minR).toBeGreaterThan(20);
      expect(maxB - minB).toBeGreaterThan(20);
      expect(maxHighOctDev).toBeGreaterThan(8);
    }

    const origPmrem = THREE.PMREMGenerator.prototype.fromScene;
    const origPmremDispose = THREE.PMREMGenerator.prototype.dispose;
    let capturedSigma = -1;
    let pmremDisposed = false;
    const fakeRt = new THREE.WebGLRenderTarget(16, 16);
    THREE.PMREMGenerator.prototype.fromScene = function (_scene, sigma) {
      capturedSigma = sigma ?? -1;
      return fakeRt;
    };
    THREE.PMREMGenerator.prototype.dispose = function () {
      pmremDisposed = true;
    };
    try {
      const studio = createMetalStudioCards({} as THREE.WebGLRenderer);
      expect(capturedSigma).toBeCloseTo(0.006, 6);
      expect(pmremDisposed).toBe(true);
      expect(studio.texture).toBe(fakeRt.texture);
      studio.dispose();
    } finally {
      THREE.PMREMGenerator.prototype.fromScene = origPmrem;
      THREE.PMREMGenerator.prototype.dispose = origPmremDispose;
    }

    woodRaw.dispose();
    woodRawClone.dispose();
    woodUrushi.dispose();
    metalPolished.dispose();
    metalAged.dispose();
    clothSilk.dispose();
    paperWashi.dispose();
    paperKraft.dispose();
    envTex.dispose();
    disposeProceduralPbrCaches();
  });
});
