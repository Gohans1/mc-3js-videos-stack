import { describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";

import { createAssetsStageController } from "./AssetsStageController";

const makeMockCanvas = (): HTMLCanvasElement => {
  const noop = (): void => {};
  return {
    style: {},
    ownerDocument: { addEventListener: noop, removeEventListener: noop },
    addEventListener: noop,
    removeEventListener: noop,
    getRootNode: () => ({ addEventListener: noop, removeEventListener: noop }),
    setPointerCapture: noop,
    releasePointerCapture: noop,
    clientWidth: 1280,
    clientHeight: 720,
  } as unknown as HTMLCanvasElement;
};

const flushMicrotasks = async (turns = 12): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
};

const collectSceneGeometries = (root: THREE.Object3D): THREE.BufferGeometry[] => {
  const geos = new Set<THREE.BufferGeometry>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.BufferGeometry) {
      geos.add(obj.geometry);
    }
  });
  return [...geos];
};

describe("Wave-13 AssetsStageController batched geometry disposal", () => {
  test("disposes merged static-batch geometries on controller.dispose() for custom non-traversing handle.dispose()", async () => {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const origDispose = THREE.BufferGeometry.prototype.dispose;
    const disposeSpy = spyOn(THREE.BufferGeometry.prototype, "dispose").mockImplementation(
      function (this: THREE.BufferGeometry) {
        disposedGeos.add(this);
        return origDispose.call(this);
      },
    );

    const meshCounts: number[] = [];
    const ctrl = createAssetsStageController(() => {
      const tel = ctrl.getTelemetry();
      if (!tel.loading && tel.meshCount > 0) {
        meshCounts.push(tel.meshCount);
      }
    });
    const scene = new THREE.Scene();
    try {
      ctrl.mount({
        scene,
        canvas: makeMockCanvas(),
        theme: "dark",
        markDirty: () => {},
        setStudioFloorVisible: () => {},
      });

      await ctrl.loadAsset("outdoor-flotsam-patch");
      await flushMicrotasks();

      expect(meshCounts.length).toBeGreaterThanOrEqual(2);
      expect(meshCounts.at(-1)!).toBeLessThan(meshCounts[0]!);

      const batchedGeos = collectSceneGeometries(scene);
      expect(batchedGeos.length).toBeGreaterThan(0);
      for (const geo of batchedGeos) {
        expect(disposedGeos.has(geo)).toBe(false);
      }

      ctrl.dispose();

      for (const geo of batchedGeos) {
        expect(disposedGeos.has(geo)).toBe(true);
      }
    } finally {
      ctrl.dispose();
      disposeSpy.mockRestore();
    }
  });

  test("disposes merged static-batch geometries on LRU cache eviction before controller.dispose()", async () => {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const origDispose = THREE.BufferGeometry.prototype.dispose;
    const disposeSpy = spyOn(THREE.BufferGeometry.prototype, "dispose").mockImplementation(
      function (this: THREE.BufferGeometry) {
        disposedGeos.add(this);
        return origDispose.call(this);
      },
    );

    const ctrl = createAssetsStageController();
    const scene = new THREE.Scene();
    try {
      ctrl.mount({
        scene,
        canvas: makeMockCanvas(),
        theme: "dark",
        markDirty: () => {},
        setStudioFloorVisible: () => {},
      });

      await ctrl.loadAsset("outdoor-flotsam-patch");
      await flushMicrotasks();

      const flotsamGeos = collectSceneGeometries(scene);
      expect(flotsamGeos.length).toBeGreaterThan(0);

      const evictionFillers = [
        "cloth-draped-tablecloth",
        "home-terracotta-jar",
        "home-framed-photo",
        "home-framed-painting",
        "home-round-table",
        "outdoor-raw-steak",
        "outdoor-felled-log",
        "outdoor-drying-rack",
      ];
      for (const id of evictionFillers) {
        await ctrl.loadAsset(id);
        await flushMicrotasks();
      }

      for (const geo of flotsamGeos) {
        expect(disposedGeos.has(geo)).toBe(true);
      }
    } finally {
      ctrl.dispose();
      disposeSpy.mockRestore();
    }
  }, 20000);

  test("disposes already-created merged geometries when controller.dispose() aborts time-sliced batching mid-way", async () => {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const origDispose = THREE.BufferGeometry.prototype.dispose;
    const disposeSpy = spyOn(THREE.BufferGeometry.prototype, "dispose").mockImplementation(
      function (this: THREE.BufferGeometry) {
        disposedGeos.add(this);
        return origDispose.call(this);
      },
    );

    const origRaf = globalThis.requestAnimationFrame;
    const queuedRafs: FrameRequestCallback[] = [];
    let fakeNow = 0;

    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      queuedRafs.push(cb);
      return queuedRafs.length;
    }) as typeof requestAnimationFrame;
    const perfSpy = spyOn(performance, "now").mockImplementation(() => {
      fakeNow += 10;
      return fakeNow;
    });

    const ctrl = createAssetsStageController();
    const scene = new THREE.Scene();
    try {
      ctrl.mount({
        scene,
        canvas: makeMockCanvas(),
        theme: "dark",
        markDirty: () => {},
        setStudioFloorVisible: () => {},
      });

      const loadPromise = ctrl.loadAsset("outdoor-flotsam-patch");
      while (queuedRafs.length === 0) {
        await flushMicrotasks(2);
      }
      queuedRafs.shift()!(fakeNow);
      await loadPromise;

      await flushMicrotasks(4);
      expect(queuedRafs.length).toBeGreaterThan(0);

      queuedRafs.shift()!(fakeNow);
      await flushMicrotasks(4);
      expect(queuedRafs.length).toBeGreaterThan(0);

      const partialGeos = collectSceneGeometries(scene);
      expect(partialGeos.length).toBeGreaterThan(0);

      ctrl.dispose();

      for (const geo of partialGeos) {
        expect(disposedGeos.has(geo)).toBe(true);
      }

      const disposedBeforeFlush = disposedGeos.size;
      while (queuedRafs.length > 0) {
        queuedRafs.shift()!(fakeNow);
        await flushMicrotasks(4);
      }
      expect(disposedGeos.size).toBe(disposedBeforeFlush);
    } finally {
      ctrl.dispose();
      perfSpy.mockRestore();
      globalThis.requestAnimationFrame = origRaf;
      disposeSpy.mockRestore();
    }
  });
});
