import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";

import {
  type BundledTextureName,
  getBundledTexture,
  getBundledTextureUrl,
  preloadPropTextures,
  whenBundledTextureReady,
} from "../src/materials";
import {
  createBicycleRack,
  createMonumentSign,
  createNoticeBoard,
  createScaffoldingBay,
  createSlattedParkBench,
  createTreeGrate,
  createUrbanRoad,
} from "../src/street";
import {
  createCitySkylineStrip,
  createPhotoFacadeBuilding,
  createShopfront,
  createStreetFrontage,
  createSuburbanHouse,
  type PhotoFacadeStyle,
  SUBURBAN_STREET_ASSETS,
} from "../src/urban";

function expectFiniteBox(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  expect(box.isEmpty()).toBe(false);
  expect(Number.isFinite(box.min.x) && Number.isFinite(box.max.x)).toBe(true);
  expect(Number.isFinite(box.min.y) && Number.isFinite(box.max.y)).toBe(true);
  expect(Number.isFinite(box.min.z) && Number.isFinite(box.max.z)).toBe(true);
  return box;
}

function expectDielectricPbrBounds(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (mat.metalness >= 0.65 || mat.emissiveIntensity > 0 || mat.transparent) continue;
      const maxCh = Math.max(mat.color.r, mat.color.g, mat.color.b);
      const minCh = Math.min(mat.color.r, mat.color.g, mat.color.b);
      expect(maxCh).toBeLessThanOrEqual(0.75);
      expect(minCh).toBeGreaterThanOrEqual(0.015);
      expect(mat.roughness).toBeGreaterThanOrEqual(0.15);
    }
  });
}

function uvVRange(mesh: THREE.Mesh): { minV: number; maxV: number } {
  const uv = mesh.geometry.getAttribute("uv") as THREE.BufferAttribute;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    const v = uv.getY(i);
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  return { minV, maxV };
}

describe("bundled urban textures and headless fallback", () => {
  const URBAN_TEXTURES: readonly BundledTextureName[] = [
    "facade_a", "facade_b", "facade_c", "facade_d", "sidewalk_pavers", "skyline_day",
    "skyline_night", "carpet_grey", "marble_floor", "rug_herringbone", "walnut_wall", "art_painting",
  ];

  test("all 12 AI-generated urban textures are bundled with provenance and no poster assets", async () => {
    const texturesDir = resolve(import.meta.dir, "../assets/textures");
    const sourcesPath = resolve(texturesDir, "SOURCES.json");
    const sources = JSON.parse(readFileSync(sourcesPath, "utf8")) as Record<
      string,
      { title: string; author: string; license: string }
    >;

    for (const name of URBAN_TEXTURES) {
      expect(existsSync(resolve(texturesDir, `${name}.jpg`))).toBe(true);
      expect(sources[name]?.license).toBe("AI-generated, no third-party source");
      expect(typeof getBundledTextureUrl(name)).toBe("string");
      expect(getBundledTextureUrl(name).length).toBeGreaterThan(0);
      expect(getBundledTexture(name)).toBeNull();
    }

    expect(existsSync(resolve(texturesDir, "posters"))).toBe(false);
    await expect(preloadPropTextures()).resolves.toBeUndefined();
    let called = false;
    whenBundledTextureReady("facade_a", () => {
      called = true;
    });
    expect(called).toBe(false);
  });
});

describe("street.ts park bench and scaffolding upgrades", () => {
  test("createSlattedParkBench grounds at y = 0, exposes accurate seatY, and supports armrests", () => {
    const bench = createSlattedParkBench({ width: 2.1, depth: 0.46, seatHeight: 0.44 });
    const box = expectFiniteBox(bench.group);
    expect(Math.abs(box.min.y)).toBeLessThan(0.015);
    expect(bench.seatY).toBeCloseTo(0.44, 4);
    expectDielectricPbrBounds(bench.group);

    const custom = createSlattedParkBench({
      width: 2.4,
      seatHeight: 0.48,
      armrests: false,
      centerArmrest: false,
    });
    const customBox = expectFiniteBox(custom.group);
    expect(Math.abs(customBox.min.y)).toBeLessThan(0.015);
    expect(custom.seatY).toBeCloseTo(0.48, 4);
    expect(custom.group.children.length).toBeLessThan(bench.group.children.length);

    const divided = createSlattedParkBench({ armrests: true, centerArmrest: true });
    expect(divided.group.children.length).toBeGreaterThan(bench.group.children.length);
  });

  test("createScaffoldingBay preserves THREE.Group compat, exposes deckYs, and applies worksite options", () => {
    const base = createScaffoldingBay({ width: 5.4, lifts: 3, liftHeight: 2.0 });
    expect(base).toBeInstanceOf(THREE.Group);
    const baseBox = expectFiniteBox(base);
    expect(Math.abs(baseBox.min.y)).toBeLessThan(0.015);
    expect(base.deckYs).toEqual([2, 4, 6]);
    expect(base.userData.deckYs).toEqual([2, 4, 6]);
    expectDielectricPbrBounds(base);

    const gated = createScaffoldingBay({
      width: 5.4, lifts: 3, liftHeight: 2.0, openBays: [1], pleatedSheet: true,
      rolledSheet: true, tarpBay: 0, bannerText: "SAFETY FIRST", hazardPanel: true,
    });
    const gatedBox = expectFiniteBox(gated);
    expect(Math.abs(gatedBox.min.y)).toBeLessThan(0.015);
    expect(gated.deckYs).toEqual([2, 4, 6]);
    expectDielectricPbrBounds(gated);

    expect(gated.getObjectByName("ScaffoldingRolledSheet")).toBeDefined();
    expect(gated.getObjectByName("ScaffoldingTarp")).toBeDefined();
    expect(gated.getObjectByName("ScaffoldingBanner")).toBeDefined();
    expect(gated.getObjectByName("ScaffoldingHazardPanel")).toBeDefined();

    const pleatedMeshes: THREE.Mesh[] = [];
    gated.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.name === "ScaffoldingPleatedSheet") {
        pleatedMeshes.push(obj);
      }
    });
    expect(pleatedMeshes.length).toBe(3);
    for (const pm of pleatedMeshes) {
      expect(pm.castShadow).toBe(false);
      const pb = new THREE.Box3().setFromObject(pm);
      const overlapsGateX = pb.max.x > -0.85 && pb.min.x < 0.85;
      if (overlapsGateX) {
        expect(pb.min.y).toBeGreaterThanOrEqual(2.7);
      }
    }

    const closedNoNet = createScaffoldingBay({ width: 5.4, lifts: 2, safetyNet: false });
    const openNoNet = createScaffoldingBay({ width: 5.4, lifts: 2, safetyNet: false, openBays: [1] });
    expect(openNoNet.children.length).toBe(closedNoNet.children.length - 1);
  });
});

describe("urban.ts photo facades, skyline strips, and frontage upgrades", () => {
  test("createPhotoFacadeBuilding builds all 4 styles with UV signage cropping and optional roofKit", () => {
    const styles: readonly PhotoFacadeStyle[] = ["concrete-condo", "glass-tower", "beige-office", "east-asia-commercial"];
    for (const style of styles) {
      const b = createPhotoFacadeBuilding({ style, width: 14, depth: 10, floors: 6, roofKit: true });
      const box = expectFiniteBox(b.group);
      expect(Math.abs(box.min.y)).toBeLessThan(0.015);
      expect(b.style).toBe(style);
      expect(b.group.getObjectByName("RoofKit")).toBeDefined();
      expectDielectricPbrBounds(b.group);
      b.dispose();
    }

    const officeCropped = createPhotoFacadeBuilding({ style: "beige-office", floors: 14, cropGroundSignage: true });
    const officeUncropped = createPhotoFacadeBuilding({ style: "beige-office", floors: 14, cropGroundSignage: false });
    const croppedRange = uvVRange(officeCropped.group.getObjectByName("PhotoFacadeFront") as THREE.Mesh);
    const uncroppedRange = uvVRange(officeUncropped.group.getObjectByName("PhotoFacadeFront") as THREE.Mesh);
    expect(croppedRange.minV).toBeGreaterThanOrEqual(0.189);
    expect(uncroppedRange.minV).toBeCloseTo(0, 4);

    const frontUncropped = officeUncropped.group.getObjectByName("PhotoFacadeFront") as THREE.Mesh;
    const pos = frontUncropped.geometry.getAttribute("position") as THREE.BufferAttribute;
    const uv = frontUncropped.geometry.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) > 6 * 3.2 + 0.5) {
        expect(uv.getY(i)).toBeGreaterThanOrEqual(0.189);
      }
    }

    const glassCropped = createPhotoFacadeBuilding({
      style: "glass-tower",
      floors: 10,
      cropGroundSignage: true,
    });
    const glassMesh = glassCropped.group.getObjectByName("PhotoFacadeFront") as THREE.Mesh;
    expect(uvVRange(glassMesh).minV).toBeGreaterThanOrEqual(0.219);
    const glassMat = glassMesh.material as THREE.MeshPhysicalMaterial;
    const condoMat = (
      createPhotoFacadeBuilding({ style: "concrete-condo", floors: 6 }).group.getObjectByName(
        "PhotoFacadeFront",
      ) as THREE.Mesh
    ).material as THREE.MeshPhysicalMaterial;
    expect(glassMat.roughness).toBeLessThan(condoMat.roughness);
    expect(glassMat.clearcoat).toBeGreaterThan(condoMat.clearcoat);

    officeCropped.dispose();
    officeUncropped.dispose();
    glassCropped.dispose();
  });

  test("createCitySkylineStrip is deterministic, non-overlapping, language-neutral by default, and supports backdrops", () => {
    const stripA = createCitySkylineStrip({ length: 100, sides: "both", corridorWidth: 24, backdrop: "day", seed: 42 });
    const stripB = createCitySkylineStrip({ length: 100, sides: "both", corridorWidth: 24, backdrop: "day", seed: 42 });
    const stripC = createCitySkylineStrip({
      length: 100, sides: "both", corridorWidth: 24, backdrop: "night", includeEastAsiaCommercial: true, seed: 99,
    });

    expectFiniteBox(stripA.group);
    expect(stripA.footprints.length).toBeGreaterThanOrEqual(6);
    expect(stripA.footprints).toEqual(stripB.footprints);
    expect(stripA.footprints).not.toEqual(stripC.footprints);

    for (const side of [-1, 1] as const) {
      const sideRows = stripA.footprints
        .filter((f) => f.side === side)
        .sort((a, b) => a.x - b.x);
      expect(sideRows.length).toBeGreaterThanOrEqual(3);
      for (let i = 0; i < sideRows.length; i++) {
        const cur = sideRows[i]!;
        expect(cur.style).not.toBe("east-asia-commercial");
        if (i > 0) {
          const prev = sideRows[i - 1]!;
          expect(cur.style).not.toBe(prev.style);
          const prevMaxX = prev.x + prev.width * 0.5;
          const curMinX = cur.x - cur.width * 0.5;
          expect(curMinX).toBeGreaterThan(prevMaxX + 0.1);
        }
      }
    }

    expect(stripA.group.getObjectByName("SkylineBackdropCard-day")).toBeDefined();
    expect(stripC.group.getObjectByName("SkylineBackdropCard-night")).toBeDefined();
    const dayCard = stripA.group.getObjectByName("SkylineBackdropCard-day") as THREE.Mesh;
    const nightCard = stripC.group.getObjectByName("SkylineBackdropCard-night") as THREE.Mesh;
    expect(dayCard.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect((dayCard.material as THREE.MeshBasicMaterial).fog).toBe(false);
    expect(nightCard.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect((nightCard.material as THREE.MeshBasicMaterial).fog).toBe(false);

    stripA.dispose();
    stripB.dispose();
    stripC.dispose();
  });

  test("createCitySkylineStrip depthRows: 2 adds taller back row and groundPlinthHeight mounts PhotoFacadePlinth", () => {
    const twoRow = createCitySkylineStrip({
      length: 70,
      sides: "one",
      depthRows: 2,
      seed: 13,
    });
    expectFiniteBox(twoRow.group);
    const row1 = twoRow.footprints.filter((f) => f.row === 1);
    const row2 = twoRow.footprints.filter((f) => f.row === 2);
    expect(row1.length).toBeGreaterThanOrEqual(2);
    expect(row2.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...row2.map((f) => f.floors))).toBeGreaterThan(
      Math.min(...row1.map((f) => f.floors)),
    );
    twoRow.dispose();

    const plinthBuilding = createPhotoFacadeBuilding({
      style: "glass-tower",
      floors: 8,
      groundPlinthHeight: 3.8,
    });
    expectFiniteBox(plinthBuilding.group);
    expect(plinthBuilding.group.getObjectByName("PhotoFacadePlinth")).toBeDefined();
    const front = plinthBuilding.group.getObjectByName("PhotoFacadeFront") as THREE.Mesh;
    expect(front.position.y).toBeCloseTo(3.8, 4);
    plinthBuilding.dispose();
  });

  test("createUrbanRoad, street furniture, and createSuburbanHouse build grounded PBR assets", () => {
    const road4 = createUrbanRoad({ lanes: 4, length: 40, crosswalk: true, tactileStrip: true });
    const roadBox = expectFiniteBox(road4.group);
    expect(Math.abs(roadBox.min.y)).toBeLessThan(0.015);
    expect(road4.roadWidth).toBeCloseTo(14, 4);
    expect(road4.sidewalkY).toBeCloseTo(0.16, 4);
    expectDielectricPbrBounds(road4.group);
    const road2Cross = createUrbanRoad({ lanes: 2, length: 30, crosswalk: true });
    for (const r of [road4, road2Cross]) {
      r.group.updateMatrixWorld(true);
      const stripes: THREE.Box3[] = [];
      const bars: THREE.Box3[] = [];
      r.group.traverse((obj) => {
        if (obj.name === "RoadLaneStripe") stripes.push(new THREE.Box3().setFromObject(obj));
        if (obj.name === "RoadCrosswalkBar") bars.push(new THREE.Box3().setFromObject(obj));
      });
      expect(stripes.length).toBeGreaterThan(0);
      expect(bars.length).toBeGreaterThan(0);
      for (const s of stripes) {
        for (const b of bars) {
          const overlapsXZ = s.min.x < b.max.x && s.max.x > b.min.x && s.min.z < b.max.z && s.max.z > b.min.z;
          expect(overlapsXZ).toBe(false);
        }
      }
    }
    road2Cross.dispose();
    road4.dispose();

    const road2 = createUrbanRoad({ lanes: 2, length: 30, crosswalk: false, tactileStrip: false });
    expectFiniteBox(road2.group);
    expect(road2.roadWidth).toBeCloseTo(7, 4);
    road2.dispose();

    const board = createNoticeBoard({ title: "CITY NOTICES", rows: 2, cols: 3 });
    expect(Math.abs(expectFiniteBox(board.group).min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(board.group);
    board.dispose();

    const pillar = createMonumentSign({ style: "stone-pillar", title: "NORTH GATE" });
    const monolith = createMonumentSign({ style: "tenant-monolith", entries: ["1F LOBBY", "2F LAB"] });
    expect(Math.abs(expectFiniteBox(pillar.group).min.y)).toBeLessThan(0.015);
    expect(Math.abs(expectFiniteBox(monolith.group).min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(pillar.group);
    pillar.dispose();
    monolith.dispose();

    const rack = createBicycleRack({ slots: 4 });
    expect(Math.abs(expectFiniteBox(rack).min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(rack);

    const grate = createTreeGrate({ style: "tree-grate" });
    const manhole = createTreeGrate({ style: "manhole" });
    expect(Math.abs(expectFiniteBox(grate).min.y)).toBeLessThan(0.015);
    expect(Math.abs(expectFiniteBox(manhole).min.y)).toBeLessThan(0.015);

    expect(SUBURBAN_STREET_ASSETS.length).toBeGreaterThanOrEqual(3);
    for (const style of ["wood", "brick", "stucco"] as const) {
      const house = createSuburbanHouse({
        style,
        storeys: style === "stucco" ? 1 : 2,
        roofStyle: style === "brick" ? "hip" : "gable",
        litWindows: false,
      });
      expect(Math.abs(house.bounds.min.y)).toBeLessThan(0.015);
      expectDielectricPbrBounds(house.group);
      if (style === "brick") {
        const hipRoof = house.group.getObjectByName("HouseRoofHip");
        expect(hipRoof).toBeInstanceOf(THREE.Mesh);
        const uvAttr = (hipRoof as THREE.Mesh).geometry.getAttribute("uv");
        expect(uvAttr).toBeDefined();
        expect(uvAttr.count).toBeGreaterThan(0);
        let minU = Infinity;
        let maxU = -Infinity;
        let minV = Infinity;
        let maxV = -Infinity;
        for (let i = 0; i < uvAttr.count; i++) {
          const u = uvAttr.getX(i);
          const v = uvAttr.getY(i);
          expect(Number.isFinite(u) && Number.isFinite(v)).toBe(true);
          if (u < minU) minU = u;
          if (u > maxU) maxU = u;
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
        expect(maxU - minU).toBeGreaterThan(0.1);
        expect(maxV - minV).toBeGreaterThan(0.1);
      }
      house.setLit(true);
      let litFound = false;
      house.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial && obj.material.emissiveIntensity > 0.5) {
          litFound = true;
        }
      });
      expect(litFound).toBe(true);
      house.setLit(false);
      house.dispose();
    }

    for (const storeys of [1, 2] as const) {
      const noPorchHouse = createSuburbanHouse({
        style: "wood",
        storeys,
        porch: false,
      });
      noPorchHouse.group.updateMatrixWorld(true);
      const frontDoor = noPorchHouse.group.getObjectByName("HouseFrontDoor");
      const doorFrame = noPorchHouse.group.getObjectByName("HouseFrontDoorFrame");
      expect(frontDoor).toBeDefined();
      expect(doorFrame).toBeDefined();
      const doorBox = new THREE.Box3().setFromObject(doorFrame!);
      const windows: THREE.Object3D[] = [];
      noPorchHouse.group.traverse((obj) => {
        if (obj.name === "HouseWindow") windows.push(obj);
      });
      expect(windows.length).toBeGreaterThan(0);
      for (const win of windows) {
        const winBox = new THREE.Box3().setFromObject(win);
        expect(doorBox.intersectsBox(winBox)).toBe(false);
      }
      noPorchHouse.dispose();
    }
  });

  test("createStreetFrontage supports optional porch and postBox without breaking default callers", () => {
    const plain = createStreetFrontage({ width: 16 });
    expectFiniteBox(plain.group);
    expect(plain.group.getObjectByName("EntrancePorch")).toBeUndefined();
    expect(plain.group.getObjectByName("PostBox")).toBeUndefined();
    plain.dispose();

    const full = createStreetFrontage({ width: 22, porch: true, postBox: true });
    expectFiniteBox(full.group);
    const porch = full.group.getObjectByName("EntrancePorch");
    const postBox = full.group.getObjectByName("PostBox");
    expect(porch).toBeDefined();
    expect(postBox).toBeDefined();

    const porchBox = expectFiniteBox(porch!);
    expect(Math.abs(porchBox.min.y)).toBeLessThan(0.015);
    expect(porchBox.max.z).toBeGreaterThan(2.2);

    const postBoxBounds = expectFiniteBox(postBox!);
    expect(Math.abs(postBoxBounds.min.y)).toBeLessThan(0.015);
    expect(postBoxBounds.max.y).toBeGreaterThan(1.0);
    full.dispose();

    const shopEn = createShopfront({ length: 8 });
    expectFiniteBox(shopEn.group);
    shopEn.dispose();
    const shopJa = createShopfront({ length: 8, locale: "ja" });
    expectFiniteBox(shopJa.group);
    shopJa.dispose();
  });
});
