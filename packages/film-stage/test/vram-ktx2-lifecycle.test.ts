import { describe, expect, test } from "bun:test";
import type * as THREE from "three";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import {
  getModelTextureLoader,
  getSurfaceTextureLoader,
  setModelTextureLoader,
  setSurfaceTextureLoader,
} from "../src/assets";
import { attachLookdevKtx2 } from "../src/lookdev";

function makeStubGlRenderer(): THREE.WebGLRenderer {
  return {
    getContext: () => ({}),
    capabilities: { isWebGL2: true },
    extensions: { has: () => false },
  } as unknown as THREE.WebGLRenderer;
}

describe("Lookdev KTX2Loader multi-instance lifecycle and ownership isolation", () => {
  test("skips cleanly when Worker is absent or transcoderPath is false", () => {
    const renderer = makeStubGlRenderer();
    const g = globalThis as { __gohansKtx2Loader?: KTX2Loader | null; Worker?: unknown };
    const origWorker = g.Worker;
    try {
      g.Worker = undefined;
      expect(attachLookdevKtx2(renderer, "/__basis/")).toBeNull();
      expect(g.__gohansKtx2Loader).toBeUndefined();

      g.Worker = class {};
      expect(attachLookdevKtx2(renderer, false)).toBeNull();
      expect(g.__gohansKtx2Loader).toBeUndefined();
    } finally {
      if (origWorker === undefined) delete g.Worker;
      else g.Worker = origWorker;
    }
  });

  test("multi-instance LIFO and FIFO disposal restores surviving loader and preserves custom overrides", () => {
    const renderer = makeStubGlRenderer();
    const g = globalThis as { __gohansKtx2Loader?: KTX2Loader | null; Worker?: unknown };
    const origWorker = g.Worker;
    const origDetect = KTX2Loader.prototype.detectSupport;
    const origDispose = KTX2Loader.prototype.dispose;
    const disposedLoaders: KTX2Loader[] = [];

    g.Worker = class {};
    KTX2Loader.prototype.detectSupport = function () {
      return this;
    };
    KTX2Loader.prototype.dispose = function () {
      disposedLoaders.push(this);
      return this;
    };

    try {
      const a = attachLookdevKtx2(renderer, "/__basis/");
      expect(a).not.toBeNull();
      expect(g.__gohansKtx2Loader).toBe(a!.loader);
      expect(getModelTextureLoader()).toBe(a!.loader);
      expect(getSurfaceTextureLoader()).toBe(a!.loader);

      const b = attachLookdevKtx2(renderer, "/__basis/");
      expect(b).not.toBeNull();
      expect(b!.loader).not.toBe(a!.loader);
      expect(g.__gohansKtx2Loader).toBe(b!.loader);
      expect(getModelTextureLoader()).toBe(b!.loader);
      expect(getSurfaceTextureLoader()).toBe(b!.loader);

      b!.dispose();
      b!.dispose();
      expect(disposedLoaders).toEqual([b!.loader]);
      expect(g.__gohansKtx2Loader).toBe(a!.loader);
      expect(getModelTextureLoader()).toBe(a!.loader);
      expect(getSurfaceTextureLoader()).toBe(a!.loader);

      const c = attachLookdevKtx2(renderer, "/__basis/");
      expect(c).not.toBeNull();
      expect(g.__gohansKtx2Loader).toBe(c!.loader);

      a!.dispose();
      expect(disposedLoaders).toEqual([b!.loader, a!.loader]);
      expect(g.__gohansKtx2Loader).toBe(c!.loader);
      expect(getModelTextureLoader()).toBe(c!.loader);
      expect(getSurfaceTextureLoader()).toBe(c!.loader);

      c!.dispose();
      expect(disposedLoaders).toEqual([b!.loader, a!.loader, c!.loader]);
      expect(g.__gohansKtx2Loader).toBeUndefined();
      expect(getModelTextureLoader()).toBeNull();
      expect(getSurfaceTextureLoader()).toBeNull();

      const d = attachLookdevKtx2(renderer, "/__basis/");
      const custom = new KTX2Loader();
      setModelTextureLoader(custom);
      setSurfaceTextureLoader(custom);
      d!.dispose();
      expect(getModelTextureLoader()).toBe(custom);
      expect(getSurfaceTextureLoader()).toBe(custom);
      expect(g.__gohansKtx2Loader).toBeUndefined();
      setModelTextureLoader(null);
      setSurfaceTextureLoader(null);
    } finally {
      KTX2Loader.prototype.detectSupport = origDetect;
      KTX2Loader.prototype.dispose = origDispose;
      if (origWorker === undefined) delete g.Worker;
      else g.Worker = origWorker;
      setModelTextureLoader(null);
      setSurfaceTextureLoader(null);
      delete g.__gohansKtx2Loader;
    }
  });
});
