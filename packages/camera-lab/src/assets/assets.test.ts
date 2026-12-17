import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import * as THREE from "three";

import assetsManifest from "../../public/assets.json";
import { DEFAULT_ASSET_ID as TYPES_DEFAULT_ASSET_ID } from "../types";
import { createAssetsStageController } from "./AssetsStageController";
import { ASSET_RUNNER_IDS, disposeLoadedAsset, loadAssetById, prefetchAssetModule } from "./assetsLoader";
import {
  ASSET_BY_ID,
  ASSET_CATEGORIES,
  ASSETS_BY_CATEGORY,
  ASSETS_CATALOG,
  buildAssetImportSnippet,
  DEFAULT_ASSET_ID,
  PROP_ASSETS,
  SET_ASSETS,
  serializeAssetsManifest,
} from "./catalog";

const CATALOG_SRC_PATH = resolve(import.meta.dir, "catalog.ts");
const LOADER_SRC_PATH = resolve(import.meta.dir, "assetsLoader.ts");

describe("Assets Showcase Catalog", () => {
  test("contains all 14 sets and 97 solo props across 11 categories with unique ids", () => {
    expect(ASSET_CATEGORIES.map((c) => c.id)).toEqual([
      "sets",
      "office",
      "home",
      "food",
      "tech",
      "street",
      "docs",
      "hardware",
      "cloth",
      "outdoor",
      "urban",
    ]);
    expect(SET_ASSETS.length).toBe(14);
    expect(PROP_ASSETS.length).toBe(97);
    expect(ASSETS_CATALOG.length).toBe(111);
    expect(ASSET_BY_ID[DEFAULT_ASSET_ID]?.scale).toBe("set");

    const seenIds = new Set<string>();
    const categoryIds = new Set(ASSET_CATEGORIES.map((c) => c.id));
    for (const asset of ASSETS_CATALOG) {
      expect(seenIds.has(asset.id)).toBe(false);
      seenIds.add(asset.id);
      expect(categoryIds.has(asset.category)).toBe(true);
      expect(asset.label.trim().length).toBeGreaterThan(2);
      expect(asset.factory.startsWith("create")).toBe(true);
    }

    for (const cat of ASSET_CATEGORIES) {
      expect(ASSETS_BY_CATEGORY[cat.id].length).toBeGreaterThan(0);
    }
  });

  test("resolves every set includedItemId to an existing solo prop", () => {
    for (const set of SET_ASSETS) {
      expect(set.includedItemIds?.length).toBeGreaterThan(0);
      const seenChildren = new Set<string>();
      for (const childId of set.includedItemIds ?? []) {
        expect(seenChildren.has(childId)).toBe(false);
        seenChildren.add(childId);
        const prop = ASSET_BY_ID[childId];
        expect(prop).toBeDefined();
        expect(prop!.scale).toBe("prop");
      }
    }
  });

  test("matches factory runner registry 1:1 with catalog entries", () => {
    const catalogIds = ASSETS_CATALOG.map((a) => a.id).sort();
    const runnerIds = [...ASSET_RUNNER_IDS].sort();
    expect(runnerIds).toEqual(catalogIds);
  });

  test("matches public/assets.json 1:1 with serializeAssetsManifest()", () => {
    const expected = serializeAssetsManifest();
    expect(assetsManifest.version).toBe(1);
    expect(assetsManifest.count).toBe(expected.count);
    expect(assetsManifest.setsCount).toBe(expected.setsCount);
    expect(assetsManifest.propsCount).toBe(expected.propsCount);
    expect(assetsManifest).toEqual(expected);
  });

  test("generates clean copy-pasteable TypeScript import snippets", () => {
    const desk = ASSET_BY_ID["office-executive-desk"]!;
    expect(buildAssetImportSnippet(desk)).toBe(
      'import { createExecutiveDesk } from "film-props/office";\nconst item = createExecutiveDesk();',
    );

    const flag = ASSET_BY_ID["cloth-mast-flag"]!;
    expect(buildAssetImportSnippet(flag)).toBe(
      'import * as THREE from "three";\nimport { createMastFlag } from "film-props/cloth";\nconst item = createMastFlag(new THREE.Vector3(0, 0, 0), { poleHeight: 4.5 });',
    );

    for (const asset of ASSETS_CATALOG) {
      const snippet = buildAssetImportSnippet(asset);
      expect(snippet).toContain(`import { ${asset.factory} } from "film-props/${asset.subpath}";`);
      expect(snippet).toContain(`const item = ${asset.factory}(${asset.argsLiteral});`);
    }
  });

  test("enforces zero startup cost invariants in catalog.ts and assetsLoader.ts", () => {
    const catalogSrc = readFileSync(CATALOG_SRC_PATH, "utf8");
    expect(catalogSrc).not.toMatch(/^\s*import\b.*from\s+["'](?:three|film-props)/m);
    expect(catalogSrc).not.toMatch(/\bimport\s*\(\s*["'](?:three|film-props)/);

    const loaderSrc = readFileSync(LOADER_SRC_PATH, "utf8");
    expect(loaderSrc).not.toContain("preloadPropTextures");
    expect(loaderSrc).not.toMatch(/^\s*import\s+.*from\s+["']film-props\//m);
  });

  test("loads, updates, measures, and cleanly disposes real procedural assets", async () => {
    const clothRes = await loadAssetById("cloth-draped-tablecloth");
    expect(clothRes.ok).toBe(true);
    if (clothRes.ok) {
      const box = new THREE.Box3().setFromObject(clothRes.asset.root);
      expect(box.isEmpty()).toBe(false);
      disposeLoadedAsset(clothRes.asset);
    }

    const swarmRes = await loadAssetById("outdoor-insect-swarm");
    expect(swarmRes.ok).toBe(true);
    if (swarmRes.ok) {
      expect(swarmRes.asset.update).toBeDefined();
      swarmRes.asset.update?.(0.5);
      const box = new THREE.Box3().setFromObject(swarmRes.asset.root);
      expect(box.isEmpty()).toBe(false);
      disposeLoadedAsset(swarmRes.asset);
    }
  });

  test("AssetsStageController grounds assets, updates telemetry, and restores scene fog/shadow on unmount", async () => {
    const ctrl = createAssetsStageController();
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x141312, 16, 44);
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.6);
    keyLight.position.set(4.5, 6.8, 5.2);
    keyLight.target.position.set(0, 1.0, 0);
    keyLight.castShadow = true;
    keyLight.shadow.camera.left = -6.5;
    keyLight.shadow.camera.right = 6.5;
    keyLight.shadow.camera.top = 6.5;
    keyLight.shadow.camera.bottom = -4.5;
    keyLight.shadow.camera.near = 1.0;
    keyLight.shadow.camera.far = 24.0;
    scene.add(keyLight, keyLight.target);

    let floorVisible = true;
    let dirtyCalls = 0;
    const noop = (): void => {};
    const mockCanvas = {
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

    ctrl.mount({
      scene,
      canvas: mockCanvas,
      theme: "dark",
      markDirty: () => {
        dirtyCalls += 1;
      },
      setStudioFloorVisible: (v) => {
        floorVisible = v;
      },
    });

    await ctrl.loadAsset("cloth-draped-tablecloth");
    const tel = ctrl.getTelemetry();
    expect(tel.assetId).toBe("cloth-draped-tablecloth");
    expect(tel.error).toBeNull();
    expect(tel.loading).toBe(false);
    expect(tel.meshCount).toBeGreaterThan(0);
    expect(tel.boundsMeters[0]).toBeGreaterThan(0);
    expect(tel.boundsMeters[1]).toBeGreaterThan(0);
    expect(tel.boundsMeters[2]).toBeGreaterThan(0);
    expect(floorVisible).toBe(true);
    expect(dirtyCalls).toBeGreaterThan(0);

    ctrl.setAngle("top");
    expect(ctrl.getTelemetry().angle).toBe("top");
    ctrl.setCutaway(false);
    expect(ctrl.getTelemetry().cutaway).toBe(false);

    ctrl.unmount();
    expect((scene.fog as THREE.Fog).near).toBe(16);
    expect((scene.fog as THREE.Fog).far).toBe(44);
    expect(keyLight.shadow.camera.left).toBe(-6.5);
    expect(keyLight.shadow.camera.far).toBe(24.0);
    expect(floorVisible).toBe(true);

    ctrl.dispose();
  });

  test("keeps DEFAULT_ASSET_ID single-sourced from types.ts", () => {
    expect(DEFAULT_ASSET_ID).toBe(TYPES_DEFAULT_ASSET_ID);
  });

  test.each(SET_ASSETS.map((s) => s.id))(
    "populates non-empty framingBounds on %s",
    async (setId) => {
      const res = await loadAssetById(setId);
      expect(res.ok, setId).toBe(true);
      if (res.ok) {
        expect(res.asset.framingBounds, setId).toBeInstanceOf(THREE.Box3);
        expect(res.asset.framingBounds?.isEmpty(), setId).toBe(false);
        disposeLoadedAsset(res.asset);
      }
    },
    20000,
  );

  test("keeps living-room-home exterior visible on cutaway and loads all 16 new props cleanly", async () => {
    const homeRes = await loadAssetById("set-living-room-home");
    expect(homeRes.ok).toBe(true);
    if (homeRes.ok) {
      homeRes.asset.setCutaway?.(true);
      expect(homeRes.asset.root.getObjectByName("Ceiling")?.visible).toBe(false);
      expect(homeRes.asset.root.getObjectByName("HouseRoof")?.visible).toBe(false);
      expect(homeRes.asset.root.getObjectByName("Exterior")?.visible).toBe(true);
      homeRes.asset.setCutaway?.(false);
      expect(homeRes.asset.root.getObjectByName("Ceiling")?.visible).toBe(true);
      expect(homeRes.asset.root.getObjectByName("HouseRoof")?.visible).toBe(true);
      disposeLoadedAsset(homeRes.asset);
    }

    const newPropIds = [
      "home-round-table",
      "home-table-lamp",
      "home-floor-lamp",
      "home-terracotta-jar",
      "home-roller-blinds",
      "home-framed-painting",
      "home-framed-photo",
      "home-window-bookcase",
      "home-floating-hearts",
      "home-house-exterior",
      "outdoor-drying-rack",
      "outdoor-felled-log",
      "outdoor-kicked-dust",
      "outdoor-raw-steak",
      "outdoor-enclosure-bin",
      "outdoor-flying-saucer",
    ];
    for (const id of newPropIds) {
      const res = await loadAssetById(id);
      expect(res.ok, id).toBe(true);
      if (res.ok) {
        res.asset.update?.(0.5);
        const box = new THREE.Box3().setFromObject(res.asset.root);
        expect(box.isEmpty(), id).toBe(false);
        disposeLoadedAsset(res.asset);
      }
    }
  }, 20000);

  test("supports science-lab cutaway and loads all 6 coastal/swamp/lab props cleanly", async () => {
    const labRes = await loadAssetById("set-science-lab");
    expect(labRes.ok).toBe(true);
    if (labRes.ok) {
      labRes.asset.setCutaway?.(true);
      expect(labRes.asset.root.getObjectByName("Ceiling")?.visible).toBe(false);
      expect(labRes.asset.root.getObjectByName("Hallway ceiling")?.visible).toBe(false);
      expect(labRes.asset.root.getObjectByName("Exterior")?.visible).toBe(true);
      labRes.asset.setCutaway?.(false);
      expect(labRes.asset.root.getObjectByName("Ceiling")?.visible).toBe(true);
      expect(labRes.asset.root.getObjectByName("Hallway ceiling")?.visible).toBe(true);
      disposeLoadedAsset(labRes.asset);
    }

    const coastalAndLabProps = [
      "outdoor-shore-finds",
      "outdoor-voyage-islet",
      "outdoor-flotsam-patch",
      "outdoor-mangrove-litter",
      "outdoor-swamp-log",
      "lab-glassware-cluster",
    ];
    for (const id of coastalAndLabProps) {
      const res = await loadAssetById(id);
      expect(res.ok, id).toBe(true);
      if (res.ok) {
        res.asset.update?.(0.5);
        const box = new THREE.Box3().setFromObject(res.asset.root);
        expect(box.isEmpty(), id).toBe(false);
        disposeLoadedAsset(res.asset);
      }
    }
  }, 20000);

  test("streams progressive sets with early Stage-1 mount, clean mid-stream abort, and zero per-frame shadow rebakes", async () => {
    const snapshots: Array<{ assetId: string; loading: boolean; streaming?: boolean; streamStage?: string | null; bounds0: number }> = [];
    let abortTriggered = false;
    let shadowInvalidations = 0;
    const noop = (): void => {};
    const mockCanvas = {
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
    const mockCanvas = {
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
    const mockCanvas = {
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
