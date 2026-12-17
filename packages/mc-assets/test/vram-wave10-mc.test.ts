import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { printProps } from "../src/ink";
import { createBlockCracks } from "../src/mining";
import type { ModelRendererApi } from "../src/model";
import { createScreenEffects } from "../src/screen-effects";
import { createMinecraftSky } from "../src/sky";
import { createMinecraftWeather } from "../src/weather";
import { fakeRenderer } from "./vanilla-data";

function withTextureDisposeSpy(
  run: (ctx: { disposedTextures: Set<THREE.Texture>; disposedGeos: Set<THREE.BufferGeometry>; disposedMats: Set<THREE.Material> }) => Promise<void> | void,
) {
  const prevTexDispose = THREE.Texture.prototype.dispose;
  const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const prevMatDispose = THREE.Material.prototype.dispose;
  const disposedTextures = new Set<THREE.Texture>();
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();

  THREE.Texture.prototype.dispose = function () {
    disposedTextures.add(this);
    return prevTexDispose.call(this);
  };
  THREE.BufferGeometry.prototype.dispose = function () {
    disposedGeos.add(this);
    return prevGeoDispose.call(this);
  };
  THREE.Material.prototype.dispose = function () {
    disposedMats.add(this);
    return prevMatDispose.call(this);
  };

  return Promise.resolve(run({ disposedTextures, disposedGeos, disposedMats })).finally(() => {
    THREE.Texture.prototype.dispose = prevTexDispose;
    THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    THREE.Material.prototype.dispose = prevMatDispose;
  });
}

describe("Wave-10 mc-assets VRAM & partial-failure fixes", () => {
  test("Bug 5a: createMinecraftSky disposes sky-clear mesh and already-loaded textures when a moon texture rejects", async () => {
    await withTextureDisposeSpy(async ({ disposedTextures, disposedGeos, disposedMats }) => {
      const base = fakeRenderer();
      let loadedCount = 0;
      const renderer: ModelRendererApi = {
        ...base,
        async readTexture(path, sources) {
          if (path.includes("moon/waning_crescent")) {
            throw new Error("moon/waning_crescent load failed");
          }
          loadedCount += 1;
          return base.readTexture!(path, sources);
        },
      };

      await expect(
        createMinecraftSky([], { biome: "plains", time: 6000, renderer }),
      ).rejects.toThrow("moon/waning_crescent load failed");

      expect(loadedCount).toBe(4);
      expect(disposedTextures.size).toBe(4);
      expect(disposedGeos.size).toBeGreaterThanOrEqual(1);
      expect(disposedMats.size).toBeGreaterThanOrEqual(1);
    });
  });

  test("Bug 5b: createScreenEffects disposes resolved underwater or fire frames when sibling load rejects", async () => {
    await withTextureDisposeSpy(async ({ disposedTextures }) => {
      const base = fakeRenderer();
      const renderer: ModelRendererApi = {
        ...base,
        async readTexture(path) {
          if (path.includes("fire_1")) {
            throw new Error("fire_1 load failed");
          }
          return { image: { path } };
        },
      };

      await expect(createScreenEffects([], { renderer })).rejects.toThrow("fire_1 load failed");
      expect(disposedTextures.size).toBe(1);
    });

    await withTextureDisposeSpy(async ({ disposedTextures }) => {
      const base = fakeRenderer();
      const renderer: ModelRendererApi = {
        ...base,
        async readTexture(path) {
          if (path.includes("underwater")) {
            throw new Error("underwater load failed");
          }
          return { image: { path }, frames: [{ path: "f0" }, { path: "f1" }], times: [1, 1] };
        },
      };

      await expect(createScreenEffects([], { renderer })).rejects.toThrow("underwater load failed");
      expect(disposedTextures.size).toBe(2);
    });
  });

  test("Bug 5c: createMinecraftWeather disposes rain texture when snow texture rejects", async () => {
    await withTextureDisposeSpy(async ({ disposedTextures }) => {
      const base = fakeRenderer();
      const renderer: ModelRendererApi = {
        ...base,
        async readTexture(path) {
          if (path.includes("environment/snow")) {
            throw new Error("snow load failed");
          }
          return { image: { path } };
        },
      };

      await expect(
        createMinecraftWeather([], {
          renderer,
          precipitation: () => "rain",
          minY: 0,
        }),
      ).rejects.toThrow("snow load failed");
      expect(disposedTextures.size).toBe(1);
    });
  });

  test("Bug 5d: createBlockCracks disposes already-loaded destroy stage textures when a later stage rejects", async () => {
    await withTextureDisposeSpy(async ({ disposedTextures }) => {
      const base = fakeRenderer();
      const renderer: ModelRendererApi = {
        ...base,
        async readTexture(path) {
          if (path.includes("destroy_stage_4")) {
            throw new Error("stage 4 load failed");
          }
          return { image: { path } };
        },
      };

      await expect(createBlockCracks([], { renderer })).rejects.toThrow("stage 4 load failed");
      expect(disposedTextures.size).toBe(9);
    });
  });

  test("Bug 7: printProps preserves array return, marks created resources owned, and exposes non-breaking dispose()", async () => {
    const prevDoc = globalThis.document;
    const fakeCtx = {
      imageSmoothingEnabled: true,
      fillStyle: "",
      fillRect() {},
    };
    globalThis.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
      }),
    } as unknown as Document;

    await withTextureDisposeSpy(({ disposedTextures, disposedGeos, disposedMats }) => {
      const fakeFont = {
        tinted: () => ({}),
        lineW: (s: string) => s.length * 6,
        print: () => {},
      };
      const sheetMesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.01, 0.5), new THREE.MeshBasicMaterial());
      const scrapMesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.01, 0.4), new THREE.MeshBasicMaterial());
      const folderMesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.4, 0.05), new THREE.MeshBasicMaterial());

      const pageMats = printProps(fakeFont, {
        sheets: [sheetMesh],
        scrap: scrapMesh,
        folders: [folderMesh],
        pages: [{ title: "Page 1", lines: ["Alpha", "Beta"] }],
        note: { lines: ["Remember"] },
      }) as THREE.MeshLambertMaterial[] & { dispose?: () => void };

      expect(Array.isArray(pageMats)).toBe(true);
      expect(pageMats).toHaveLength(1);
      expect(pageMats[0]!.userData.owned).toBe(true);
      expect(pageMats[0]!.map!.userData.owned).toBe(true);
      expect(sheetMesh.children).toHaveLength(1);
      expect(scrapMesh.children).toHaveLength(1);
      expect(folderMesh.children).toHaveLength(2);
      expect(sheetMesh.children[0]!.userData.owned).toBe(true);
      expect((sheetMesh.children[0] as THREE.Mesh).geometry.userData.owned).toBe(true);

      pageMats.dispose?.();
      expect(sheetMesh.children).toHaveLength(0);
      expect(scrapMesh.children).toHaveLength(0);
      expect(folderMesh.children).toHaveLength(0);
      expect(disposedTextures.size).toBe(3);
      expect(disposedMats.size).toBe(3);
      expect(disposedGeos.size).toBe(4);

      sheetMesh.geometry.dispose();
      sheetMesh.material.dispose();
      scrapMesh.geometry.dispose();
      scrapMesh.material.dispose();
      folderMesh.geometry.dispose();
      folderMesh.material.dispose();
    }).finally(() => {
      globalThis.document = prevDoc;
    });
  });
});
