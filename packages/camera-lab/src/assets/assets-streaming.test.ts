import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { createAssetsStageController } from "./AssetsStageController";
import { prefetchAssetModule } from "./assetsLoader";

function createMockCanvas(): HTMLCanvasElement {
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
}

describe("Assets Showcase Streaming & Shadow Guards", () => {
  test("streams progressive sets with early Stage-1 mount, clean mid-stream abort, and zero per-frame shadow rebakes", async () => {
    const snapshots: Array<{
      assetId: string;
      loading: boolean;
      streaming?: boolean;
      streamStage?: string | null;
      bounds0: number;
    }> = [];
    let abortTriggered = false;
    let shadowInvalidations = 0;
    const noop = (): void => {};
    const mockCanvas = createMockCanvas();

    const scene = new THREE.Scene();
    const ctrl = createAssetsStageController(() => {
      const tel = ctrl.getTelemetry();
      snapshots.push({
        assetId: tel.assetId,
        loading: tel.loading,
        streaming: tel.streaming,
        streamStage: tel.streamStage,
        bounds0: tel.boundsMeters[0],
      });
    });

    ctrl.mount({
      scene,
      canvas: mockCanvas,
      theme: "dark",
      markDirty: noop,
      setStudioFloorVisible: noop,
      invalidateShadow: () => {
        shadowInvalidations += 1;
      },
    });

    prefetchAssetModule("set-savanna-plains");
    prefetchAssetModule("set-savanna-plains");

    await ctrl.loadAsset("set-savanna-plains");
    const streamedSnap = snapshots.find(
      (s) => s.assetId === "set-savanna-plains" && !s.loading && s.streaming === true,
    );
    expect(streamedSnap).toBeDefined();
    expect(streamedSnap!.streamStage).toBe("ground");
    expect(streamedSnap!.bounds0).toBeGreaterThan(0);

    const finalTel = ctrl.getTelemetry();
    expect(finalTel.assetId).toBe("set-savanna-plains");
    expect(finalTel.loading).toBe(false);
    expect(finalTel.streaming).toBe(false);
    expect(finalTel.streamStage).toBeNull();
    expect(finalTel.error).toBeNull();

    const shadowBeforeUpdate = shadowInvalidations;
    for (let i = 1; i <= 5; i++) {
      ctrl.update(1 / 60, i * 0.1, true);
    }
    expect(shadowInvalidations).toBe(shadowBeforeUpdate);

    await ctrl.loadAsset("set-living-room-home");
    const embeddedShadowLights: THREE.Light[] = [];
    scene.traverse((obj) => {
      if (obj instanceof THREE.Light && obj.castShadow) {
        embeddedShadowLights.push(obj);
      }
    });
    expect(embeddedShadowLights.length).toBeGreaterThan(0);
    for (const light of embeddedShadowLights) {
      const shadow = (light as THREE.Light & { shadow?: { autoUpdate?: boolean } }).shadow;
      expect(shadow?.autoUpdate).toBe(false);
    }
    const homeShadowsBefore = shadowInvalidations;
    ctrl.update(1 / 60, 0.25, true);
    expect(shadowInvalidations).toBe(homeShadowsBefore);

    let switchPromise: Promise<void> | null = null;
    const abortCtrl = createAssetsStageController(() => {
      const tel = abortCtrl.getTelemetry();
      if (!switchPromise && tel.assetId === "set-savanna-enclosure" && tel.streaming) {
        abortTriggered = true;
        switchPromise = abortCtrl.loadAsset("cloth-draped-tablecloth");
      }
    });
    const abortScene = new THREE.Scene();
    abortCtrl.mount({
      scene: abortScene,
      canvas: mockCanvas,
      theme: "dark",
      markDirty: noop,
      setStudioFloorVisible: noop,
      invalidateShadow: noop,
    });
    await abortCtrl.loadAsset("set-savanna-enclosure");
    expect(abortTriggered).toBe(true);
    expect(switchPromise).not.toBeNull();
    await switchPromise!;
    const afterSwitch = abortCtrl.getTelemetry();
    expect(afterSwitch.assetId).toBe("cloth-draped-tablecloth");
    expect(afterSwitch.loading).toBe(false);
    expect(afterSwitch.streaming).toBe(false);
    expect(afterSwitch.error).toBeNull();
    const wrapper = abortScene.getObjectByName("AssetsWrapper");
    expect(wrapper?.children.length).toBe(1);

    ctrl.dispose();
    abortCtrl.dispose();
  }, 30000);

  test("preserves cutaway and hidden animated subtrees after time-sliced batching and survives non-progressive to progressive rAF switches", async () => {
    const noop = (): void => {};
    const mockCanvas = createMockCanvas();

    const flushBatching = async () => {
      for (let i = 0; i < 8; i++) {
        await Promise.resolve();
      }
    };

    const countGroupMeshes = (obj: THREE.Object3D | null | undefined): number => {
      if (!obj) return 0;
      let n = 0;
      obj.traverse((c) => {
        if (c instanceof THREE.Mesh) n += 1;
      });
      return n;
    };

    const scene = new THREE.Scene();
    const ctrl = createAssetsStageController();
    ctrl.mount({
      scene,
      canvas: mockCanvas,
      theme: "dark",
      markDirty: noop,
      setStudioFloorVisible: noop,
      invalidateShadow: noop,
    });

    await ctrl.loadAsset("set-living-room-home");
    await flushBatching();
    const activeRoot = () => scene.getObjectByName("AssetsWrapper")!.children[0]!;
    const homeRoot = activeRoot();
    expect(homeRoot).toBeDefined();
    const roof = homeRoot.getObjectByName("HouseRoof");
    const hearts = homeRoot.getObjectByName("FloatingHearts");
    expect(roof?.visible).toBe(false);
    expect(countGroupMeshes(roof)).toBeGreaterThanOrEqual(4);
    expect(countGroupMeshes(hearts)).toBeGreaterThanOrEqual(5);
    ctrl.setCutaway(false);
    expect(roof?.visible).toBe(true);
    ctrl.setCutaway(true);
    expect(roof?.visible).toBe(false);

    await ctrl.loadAsset("set-tenement-corridor");
    await flushBatching();
    const corrRoot = activeRoot();
    expect(corrRoot.getObjectByName("CorridorCeiling")?.visible).toBe(false);
    expect(countGroupMeshes(corrRoot.getObjectByName("CorridorCeiling"))).toBeGreaterThan(0);
    expect(countGroupMeshes(corrRoot.getObjectByName("CorridorLights"))).toBeGreaterThan(0);

    await ctrl.loadAsset("set-apartment-room");
    await flushBatching();
    const aptRoot = activeRoot();
    expect(aptRoot.getObjectByName("ApartmentCeiling")?.visible).toBe(false);
    expect(countGroupMeshes(aptRoot.getObjectByName("ApartmentCeiling"))).toBeGreaterThan(0);
    const paperSheets: THREE.Object3D[] = [];
    aptRoot.traverse((c) => {
      if (c.name === "DocumentSheet") paperSheets.push(c);
    });
    expect(paperSheets.length).toBeGreaterThanOrEqual(6);
    const beforeMats = paperSheets.map((s) => s.matrix.elements.slice());
    ctrl.update(1 / 60, 0.5, true);
    aptRoot.updateMatrixWorld();
    let movedSheets = 0;
    paperSheets.forEach((s, i) => {
      expect(s.matrixAutoUpdate).toBe(true);
      if (s.matrix.elements.some((v, idx) => Math.abs(v - beforeMats[i]![idx]!) > 1e-5)) {
        movedSheets += 1;
      }
    });
    expect(movedSheets).toBeGreaterThan(0);

    await ctrl.loadAsset("set-police-station");
    await flushBatching();
    const policeRoot = activeRoot();
    expect(policeRoot.getObjectByName("AcousticCeiling")?.visible).toBe(false);
    expect(countGroupMeshes(policeRoot.getObjectByName("AcousticCeiling"))).toBeGreaterThan(0);

    ctrl.dispose();

    const prevRaf = globalThis.requestAnimationFrame;
    const rafQueue: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    }) as typeof requestAnimationFrame;

    const raceScene = new THREE.Scene();
    const raceCtrl = createAssetsStageController();
    raceCtrl.mount({
      scene: raceScene,
      canvas: mockCanvas,
      theme: "dark",
      markDirty: noop,
      setStudioFloorVisible: noop,
      invalidateShadow: noop,
    });

    try {
      const p1 = raceCtrl.loadAsset("set-police-station");
      const p2 = raceCtrl.loadAsset("set-savanna-plains");
      let ticks = 0;
      let done = false;
      const both = Promise.all([p1, p2]).then(() => {
        done = true;
      });
      while (!done && ticks < 400) {
        ticks += 1;
        const batch = rafQueue.splice(0, rafQueue.length);
        for (const cb of batch) cb(ticks * 16);
        await new Promise<void>((r) => queueMicrotask(r));
      }
      await both;
      const raceTel = raceCtrl.getTelemetry();
      expect(raceTel.assetId).toBe("set-savanna-plains");
      expect(raceTel.loading).toBe(false);
      expect(raceTel.streaming).toBe(false);
      expect(raceTel.error).toBeNull();
      const raceWrapper = raceScene.getObjectByName("AssetsWrapper");
      expect(raceWrapper?.children.length).toBe(1);
      expect(raceWrapper?.children[0]?.name).toBe("SavannaPlainsSet");
    } finally {
      globalThis.requestAnimationFrame = prevRaf;
      raceCtrl.dispose();
    }

    expect(() => prefetchAssetModule("non-existent-asset-id")).not.toThrow();
    expect(() => prefetchAssetModule("cloth-draped-tablecloth")).not.toThrow();
  }, 30000);

  test("avoids per-frame shadow rebakes on animated coastal, swamp, and lab assets", async () => {
    const noop = (): void => {};
    const mockCanvas = createMockCanvas();

    let shadowInvalidations = 0;
    const scene = new THREE.Scene();
    const ctrl = createAssetsStageController();
    ctrl.mount({
      scene,
      canvas: mockCanvas,
      theme: "dark",
      markDirty: noop,
      setStudioFloorVisible: noop,
      invalidateShadow: () => {
        shadowInvalidations += 1;
      },
    });

    try {
      for (const id of [
        "set-tropical-beach",
        "set-mangrove-river",
        "set-science-lab",
        "outdoor-swamp-log",
      ]) {
        await ctrl.loadAsset(id);
        const before = shadowInvalidations;
        for (let i = 1; i <= 5; i++) {
          ctrl.update(1 / 60, i * 0.1, true);
        }
        expect(shadowInvalidations, id).toBe(before);
      }
    } finally {
      ctrl.dispose();
    }
  }, 30000);
});
