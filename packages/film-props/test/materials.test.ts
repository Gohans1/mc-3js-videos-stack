import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  clearMaterialCache,
  getBundledTexture,
  getMaterialCacheStats,
  pbrCardboard,
  pbrCeramic,
  pbrConcrete,
  pbrFabric,
  pbrLeather,
  pbrMetal,
  pbrPaintedMetal,
  pbrPaper,
  pbrPlaster,
  pbrPlastic,
  pbrRubber,
  pbrWood,
  preloadPropTextures,
  setBundledTextureLoaderForTest,
} from "../src/materials";

function readTexturePixels(tex: THREE.Texture): Uint8ClampedArray {
  const canvas = tex.image as {
    width: number;
    height: number;
    getContext: (id: "2d") => CanvasRenderingContext2D | null;
  };
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Missing 2D context on texture canvas");
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

function channelRange(data: Uint8ClampedArray): { min: number; max: number; mean: number } {
  let min = 255;
  let max = 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = data[i + c]!;
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
      count++;
    }
  }
  return { min, max, mean: sum / count };
}

function assertValidPbrMaterial(
  mat: THREE.MeshStandardMaterial,
  opts: { isDielectric: boolean; expectedRoughness?: number },
): void {
  expect(mat.map).toBeInstanceOf(THREE.CanvasTexture);
  expect(mat.roughnessMap).toBeInstanceOf(THREE.CanvasTexture);
  expect(mat.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
  expect(mat.roughness).toBe(1);
  expect(mat.bumpScale).toBeGreaterThan(0);

  const map = mat.map!;
  const rough = mat.roughnessMap!;
  const bump = mat.bumpMap!;

  expect(map.colorSpace).toBe(THREE.SRGBColorSpace);
  expect(rough.colorSpace).toBe(THREE.NoColorSpace);
  expect(bump.colorSpace).toBe(THREE.NoColorSpace);

  for (const tex of [map, rough, bump]) {
    expect(tex.wrapS).toBe(THREE.RepeatWrapping);
    expect(tex.wrapT).toBe(THREE.RepeatWrapping);
    expect(tex.anisotropy).toBe(8);
  }

  const albedoStats = channelRange(readTexturePixels(map));
  expect(albedoStats.max - albedoStats.min).toBeGreaterThan(6);
  if (opts.isDielectric) {
    expect(albedoStats.min).toBeGreaterThanOrEqual(0x28);
    expect(albedoStats.max).toBeLessThanOrEqual(0xd8);
  }

  const roughStats = channelRange(readTexturePixels(rough));
  expect(roughStats.max - roughStats.min).toBeGreaterThan(8);
  if (opts.expectedRoughness !== undefined) {
    expect(roughStats.mean / 255).toBeCloseTo(opts.expectedRoughness, 1);
  }

  const bumpStats = channelRange(readTexturePixels(bump));
  expect(bumpStats.max - bumpStats.min).toBeGreaterThan(15);
}

describe("film-props/materials", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearMaterialCache();
  });

  test("all 12 material factories emit valid PBR texture sets with expected classes and defaults", () => {
    const wood = pbrWood({ resolution: 64 });
    const metal = pbrMetal({ resolution: 64 });
    const painted = pbrPaintedMetal({ resolution: 64 });
    const fabric = pbrFabric({ resolution: 64 });
    const plastic = pbrPlastic({ resolution: 64 });
    const concrete = pbrConcrete({ resolution: 64 });
    const cardboard = pbrCardboard({ resolution: 64 });
    const rubber = pbrRubber({ resolution: 64 });
    const leather = pbrLeather({ resolution: 64 });
    const paper = pbrPaper({ resolution: 64 });
    const ceramic = pbrCeramic({ resolution: 64 });
    const plaster = pbrPlaster({ resolution: 64 });

    expect(wood).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(metal.metalness).toBeCloseTo(0.85, 4);
    expect(painted.metalness).toBeCloseTo(0.15, 4);
    expect(fabric).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(fabric.sheen).toBeCloseTo(0.85, 4);
    expect(fabric.sheenRoughness).toBeCloseTo(0.65, 4);
    expect(ceramic).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(ceramic.clearcoat).toBeCloseTo(0.85, 4);

    assertValidPbrMaterial(wood, { isDielectric: true, expectedRoughness: 0.54 });
    assertValidPbrMaterial(metal, { isDielectric: false, expectedRoughness: 0.32 });
    assertValidPbrMaterial(painted, { isDielectric: true, expectedRoughness: 0.42 });
    assertValidPbrMaterial(fabric, { isDielectric: true, expectedRoughness: 0.86 });
    assertValidPbrMaterial(plastic, { isDielectric: true, expectedRoughness: 0.48 });
    assertValidPbrMaterial(concrete, { isDielectric: true, expectedRoughness: 0.86 });
    assertValidPbrMaterial(cardboard, { isDielectric: true, expectedRoughness: 0.88 });
    assertValidPbrMaterial(rubber, { isDielectric: true, expectedRoughness: 0.8 });
    assertValidPbrMaterial(leather, { isDielectric: true, expectedRoughness: 0.56 });
    assertValidPbrMaterial(paper, { isDielectric: true, expectedRoughness: 0.88 });
    assertValidPbrMaterial(ceramic, { isDielectric: true, expectedRoughness: 0.24 });
    assertValidPbrMaterial(plaster, { isDielectric: true, expectedRoughness: 0.84 });
  });

  test("default resolution produces 256x256 seamless maps and supports explicit 512", () => {
    const wood = pbrWood({ color: "#6b4a30" });
    const canvas = wood.map!.image as { width: number; height: number };
    expect(canvas.width).toBe(256);
    expect(canvas.height).toBe(256);

    const hiRes = pbrMetal({ color: "#a8aeb5", resolution: 512 });
    const hiCanvas = hiRes.map!.image as { width: number; height: number };
    expect(hiCanvas.width).toBe(512);
    expect(hiCanvas.height).toBe(512);

    const concrete = pbrConcrete({ resolution: 256 });
    const pixels = readTexturePixels(concrete.bumpMap!);
    let maxRowEdgeDiff = 0;
    let maxColEdgeDiff = 0;
    for (let y = 0; y < 256; y++) {
      const left = pixels[y * 256 * 4]!;
      const right = pixels[(y * 256 + 255) * 4]!;
      maxRowEdgeDiff = Math.max(maxRowEdgeDiff, Math.abs(left - right));
    }
    for (let x = 0; x < 256; x++) {
      const top = pixels[x * 4]!;
      const bottom = pixels[(255 * 256 + x) * 4]!;
      maxColEdgeDiff = Math.max(maxColEdgeDiff, Math.abs(top - bottom));
    }
    expect(maxRowEdgeDiff).toBeLessThan(48);
    expect(maxColEdgeDiff).toBeLessThan(48);
  });

  test("texture cache reuses GPU textures across matching calls and shares source on custom repeat", () => {
    const a = pbrWood({ color: "#6b4a30", resolution: 64 });
    const b = pbrWood({ color: 0x6b4a30, resolution: 64 });
    expect(a).not.toBe(b);
    expect(a.map).toBe(b.map);
    expect(a.roughnessMap).toBe(b.roughnessMap);
    expect(a.bumpMap).toBe(b.bumpMap);

    const c = pbrWood({ color: "#6b4a30", resolution: 64, repeat: [3, 2] });
    const d = pbrWood({ color: "#6b4a30", resolution: 64, repeat: [3, 2] });
    expect(c.map).not.toBe(a.map);
    expect(c.map).toBe(d.map);
    expect(c.map!.source).toBe(a.map!.source);
    expect(c.roughnessMap!.source).toBe(a.roughnessMap!.source);
    expect(c.bumpMap!.source).toBe(a.bumpMap!.source);
    expect(c.map!.repeat.x).toBe(3);
    expect(c.map!.repeat.y).toBe(2);

    const diffRoughness = pbrWood({ color: "#6b4a30", resolution: 64, roughness: 0.82 });
    expect(diffRoughness.map).toBe(a.map);
    expect(diffRoughness.bumpMap).toBe(a.bumpMap);
    expect(diffRoughness.roughnessMap).not.toBe(a.roughnessMap);
  });

  test("generation is deterministic across identical seeds and varies across distinct seeds", () => {
    const first = pbrLeather({ color: "#6c422c", seed: 42, resolution: 64 });
    const firstMap = new Uint8ClampedArray(readTexturePixels(first.map!));
    const firstBump = new Uint8ClampedArray(readTexturePixels(first.bumpMap!));
    clearMaterialCache();

    const second = pbrLeather({ color: "#6c422c", seed: 42, resolution: 64 });
    const secondMap = readTexturePixels(second.map!);
    const secondBump = readTexturePixels(second.bumpMap!);
    expect(secondMap).toEqual(firstMap);
    expect(secondBump).toEqual(firstBump);

    const third = pbrLeather({ color: "#6c422c", seed: 99, resolution: 64 });
    const thirdMap = readTexturePixels(third.map!);
    let diffs = 0;
    for (let i = 0; i < firstMap.length; i += 4) {
      if (firstMap[i] !== thirdMap[i]) diffs++;
    }
    expect(diffs).toBeGreaterThan(100);
  });

  test("dielectric albedos stay within #282828..#d8d8d8 even for extreme input colors", () => {
    const blackWood = pbrWood({ color: "#000000", resolution: 64 });
    const whitePaper = pbrPaper({ color: "#ffffff", resolution: 64 });
    const blackStats = channelRange(readTexturePixels(blackWood.map!));
    const whiteStats = channelRange(readTexturePixels(whitePaper.map!));

    expect(blackStats.min).toBeGreaterThanOrEqual(0x28);
    expect(blackStats.max).toBeLessThanOrEqual(0xd8);
    expect(whiteStats.min).toBeGreaterThanOrEqual(0x28);
    expect(whiteStats.max).toBeLessThanOrEqual(0xd8);
  });

  test("fabric patterns plain, plaid, herringbone, and stripe generate distinct textures", () => {
    const plain = pbrFabric({ color: "#58687a", accentColor: "#c89d6c", pattern: "plain", resolution: 64 });
    const plaid = pbrFabric({ color: "#58687a", accentColor: "#c89d6c", pattern: "plaid", resolution: 64 });
    const herring = pbrFabric({
      color: "#58687a",
      accentColor: "#c89d6c",
      pattern: "herringbone",
      resolution: 64,
    });
    const stripe = pbrFabric({ color: "#58687a", accentColor: "#c89d6c", pattern: "stripe", resolution: 64 });

    expect(plain.map).not.toBe(plaid.map);
    expect(plaid.map).not.toBe(herring.map);
    expect(herring.map).not.toBe(stripe.map);

    const pBuf = readTexturePixels(plain.map!);
    const plBuf = readTexturePixels(plaid.map!);
    const hBuf = readTexturePixels(herring.map!);
    const sBuf = readTexturePixels(stripe.map!);

    let diffPlainPlaid = 0;
    let diffPlaidHerring = 0;
    let diffHerringStripe = 0;
    for (let i = 0; i < pBuf.length; i += 4) {
      if (Math.abs(pBuf[i]! - plBuf[i]!) > 8) diffPlainPlaid++;
      if (Math.abs(plBuf[i]! - hBuf[i]!) > 8) diffPlaidHerring++;
      if (Math.abs(hBuf[i]! - sBuf[i]!) > 8) diffHerringStripe++;
    }
    expect(diffPlainPlaid).toBeGreaterThan(200);
    expect(diffPlaidHerring).toBeGreaterThan(200);
    expect(diffHerringStripe).toBeGreaterThan(200);
  });

  test("preloadPropTextures is a safe no-op in headless Bun and getBundledTexture returns null", async () => {
    await expect(preloadPropTextures()).resolves.toBeUndefined();
    expect(getBundledTexture("tv_news")).toBeNull();
    expect(getBundledTexture("monitor_ui")).toBeNull();
    expect(getBundledTexture("oak_wood_diff")).toBeNull();
  });

  test("clearMaterialCache disposes cached textures and forces fresh allocation", () => {
    const before = pbrPlastic({ color: "#445566", resolution: 64 });
    let disposedCount = 0;
    before.map!.addEventListener("dispose", () => {
      disposedCount++;
    });
    before.roughnessMap!.addEventListener("dispose", () => {
      disposedCount++;
    });
    before.bumpMap!.addEventListener("dispose", () => {
      disposedCount++;
    });

    clearMaterialCache();
    expect(disposedCount).toBe(3);

    const after = pbrPlastic({ color: "#445566", resolution: 64 });
    expect(after.map).not.toBe(before.map);
  });

  test("lazy per-kind loading fetches only the requested kind textures and disposes superseded procedural fallbacks", async () => {
    const requested: string[] = [];
    let releaseLoad!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    setBundledTextureLoaderForTest(async (name) => {
      requested.push(name);
      await gate;
      const tex = new THREE.DataTexture(new Uint8Array([160, 140, 120, 255]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    });

    const plastic = pbrPlastic({ resolution: 64 });
    const paper = pbrPaper({ resolution: 64 });
    expect(plastic.map).toBeInstanceOf(THREE.CanvasTexture);
    expect(paper.map).toBeInstanceOf(THREE.CanvasTexture);
    await Promise.resolve();
    expect(requested).toEqual([]);

    const wood = pbrWood({ color: "#8a6242", resolution: 64 });
    const fallbackMap = wood.map!;
    const fallbackBump = wood.bumpMap!;
    const fallbackRough = wood.roughnessMap!;
    let fallbackMapDisposed = 0;
    let fallbackDataDisposed = 0;
    fallbackMap.addEventListener("dispose", () => fallbackMapDisposed++);
    fallbackRough.addEventListener("dispose", () => fallbackDataDisposed++);
    fallbackBump.addEventListener("dispose", () => fallbackDataDisposed++);

    await Promise.resolve();
    expect(requested.slice().sort()).toEqual(["oak_wood_arm", "oak_wood_diff", "oak_wood_nor"]);

    releaseLoad();
    for (let i = 0; i < 8; i++) await Promise.resolve();

    expect(wood.map).not.toBe(fallbackMap);
    expect(wood.bumpMap).toBeNull();
    expect(fallbackMapDisposed).toBe(1);
    expect(fallbackDataDisposed).toBe(2);
    expect(getMaterialCacheStats().bundledLoaded).toBe(3);
  });

  test("cloneTextureWithRepeat via repeat option does not bump uploaded source.version", () => {
    const base = pbrWood({ color: "#7a5638", resolution: 64 });
    const initialSourceVersion = base.map!.source.version;
    expect(initialSourceVersion).toBeGreaterThan(0);

    const repeated = pbrWood({ color: "#7a5638", resolution: 64, repeat: [4, 3] });
    expect(repeated.map!.source).toBe(base.map!.source);
    expect(repeated.map!.source.version).toBe(initialSourceVersion);
  });

  test("flyweight shared option reuses matching PBR material instance while keeping default mutable isolation", () => {
    const s1 = pbrMetal({ color: "#b4bac2", roughness: 0.3, resolution: 64, shared: true });
    const s2 = pbrMetal({ color: 0xb4bac2, roughness: 0.3, resolution: 64, shared: true });
    expect(s1).toBe(s2);
    expect(s1.userData?.shared).toBe(true);

    const unique = pbrMetal({ color: "#b4bac2", roughness: 0.3, resolution: 64, shared: true, unique: true });
    expect(unique).not.toBe(s1);
  });
});
