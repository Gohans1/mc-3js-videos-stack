import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import * as THREE from "three";

import assetsManifest from "../../public/assets.json";
import { DEFAULT_ASSET_ID as TYPES_DEFAULT_ASSET_ID } from "../types";
import { createAssetsStageController } from "./AssetsStageController";
import { ASSET_RUNNER_IDS, disposeLoadedAsset, loadAssetById } from "./assetsLoader";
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
});
