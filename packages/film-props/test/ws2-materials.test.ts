import { afterEach, describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  clearMaterialCache,
  pbrWood,
  preloadPropTextures,
  setBundledTextureLoaderForTest,
} from "../src/materials";

describe("WS-2 film-props material cache and VRAM disposal fixes", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearMaterialCache();
  });

  test("evicts failed bundled texture promise so a subsequent retry succeeds", async () => {
    let attempts = 0;
    setBundledTextureLoaderForTest(async () => {
      attempts++;
      if (attempts <= 3) throw new Error("transient network error");
      return new THREE.DataTexture(new Uint8Array(4), 1, 1);
    });

    await preloadPropTextures();
    const afterFail = attempts;
    expect(afterFail).toBeGreaterThan(0);

    await preloadPropTextures();
    expect(attempts).toBeGreaterThan(afterFail);
  });

  test("disposes fallback roughnessMap, bumpMap, and repeat base textures when bundled ARM replaces them", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    setBundledTextureLoaderForTest(async () => {
      await gate;
      return new THREE.DataTexture(new Uint8Array(4), 1, 1);
    });

    const mat = pbrWood({ repeat: [2, 2], unique: true });
    const fbMap = mat.map;
    const fbRough = mat.roughnessMap;
    const fbBump = mat.bumpMap;
    const disposed: string[] = [];
    fbMap?.addEventListener("dispose", () => disposed.push("map"));
    fbRough?.addEventListener("dispose", () => disposed.push("roughness"));
    fbBump?.addEventListener("dispose", () => disposed.push("bump"));

    release();
    await preloadPropTextures();

    expect(disposed).toContain("map");
    expect(disposed).toContain("roughness");
    expect(disposed).toContain("bump");
  });
});
