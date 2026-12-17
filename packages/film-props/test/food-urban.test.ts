import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  createBanquetDrinks,
  createBuffetPan,
  createCarafe,
  createChocolateFountain,
  createConvenienceBag,
  createCrockeryStack,
  createCupNoodle,
  createDiningBooth as createFoodDiningBooth,
  createEatenBowl,
  createEatenSandwich,
  createEggSandwich,
  createFoodMound,
  createMorselCatalog,
  createPackagedSnack,
  createPartyCup,
  createPendantLamp as createFoodPendantLamp,
  createPlatedHelping,
  createSandwichPack,
  createTablewareSpread,
  createTumbler,
} from "../src/food";
import { createDiningBooth, createPendantLamp } from "../src/home";
import {
  createColonialBarracks,
  createGarbagePoint,
  createModularBuilding,
  createNightSkyline,
  createRoofKit,
  createRooftopPergola,
  createShopfront,
  createStreetFrontage,
  createStreetSign,
  createTownBlock,
} from "../src/urban";

function expectFiniteBox(obj: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3().setFromObject(obj);
  expect(box.isEmpty()).toBe(false);
  expect(Number.isFinite(box.min.x) && Number.isFinite(box.max.x)).toBe(true);
  expect(Number.isFinite(box.min.y) && Number.isFinite(box.max.y)).toBe(true);
  expect(Number.isFinite(box.min.z) && Number.isFinite(box.max.z)).toBe(true);
  return box;
}

describe("food.ts props", () => {
  test("morsel catalog builds 38 valid grounded Object3Ds and disposes", () => {
    const catalog = createMorselCatalog();
    const names = Object.keys(catalog) as (keyof typeof catalog)[];
    expect(names.length).toBeGreaterThanOrEqual(38);
    for (const name of names) {
      const entry = catalog[name];
      expectFiniteBox(entry);
      entry.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m?.dispose();
      });
    }
  });

  test("buffet pans fill() hides/scales mound cleanly and mounds/platings/fountain build", () => {
    const pan = createBuffetPan({
      width: 0.325,
      depth: 0.53,
      panDepth: 0.065,
      mound: { dome: 0.04, wet: true, seed: 3 },
    });
    expectFiniteBox(pan.group);
    const moundGroup = pan.group.children.find((c) => c.name !== "SteelPan" && c.name !== "PanRim");
    expect(moundGroup).toBeDefined();
    pan.fill(0);
    expect(moundGroup!.visible).toBe(false);
    pan.fill(0.5);
    expect(moundGroup!.visible).toBe(true);
    const midY = moundGroup!.position.y;
    pan.fill(1);
    expect(moundGroup!.position.y).toBeGreaterThan(midY);
    pan.dispose();

    const mound = createFoodMound({ width: 0.24, depth: 0.34, dome: 0.04, sauce: 0.5, round: true });
    expectFiniteBox(mound.group);
    mound.dispose();

    const plating = createPlatedHelping({ bedRadius: 0.09, tiers: [[0.03, 0.015, 6]], seed: 5 });
    expectFiniteBox(plating.group);
    plating.dispose();

    const eatenBowl = createEatenBowl({ radius: 0.08, height: 0.06, seed: 2 });
    expectFiniteBox(eatenBowl.group);
    eatenBowl.dispose();

    const crockery = createCrockeryStack({
      kind: "plate",
      columns: [
        [0, 0, 4],
        [0.24, 0, 3],
      ],
    });
    expectFiniteBox(crockery.group);
    expect(crockery.group.children.length).toBeGreaterThan(0);
    crockery.dispose();

    const fountain = createChocolateFountain();
    expectFiniteBox(fountain.group);
    fountain.dispose();
  });

  test("konbini food, eaten() bite progression, drinkware, and Pastifact re-exports behave cleanly", () => {
    const sando = createEggSandwich();
    expectFiniteBox(sando.group);
    sando.dispose();

    const eatenSando = createEatenSandwich();
    expect(eatenSando.group.children).toHaveLength(4);
    expect(eatenSando.group.children[0]!.visible).toBe(true);
    expect(eatenSando.group.children[1]!.visible).toBe(false);
    eatenSando.eaten(2);
    expect(eatenSando.group.children[0]!.visible).toBe(false);
    expect(eatenSando.group.children[2]!.visible).toBe(true);
    eatenSando.eaten(99);
    expect(eatenSando.group.children[3]!.visible).toBe(true);
    eatenSando.dispose();

    const pack = createSandwichPack();
    expectFiniteBox(pack.group);
    pack.dispose();

    const bag = createConvenienceBag();
    expectFiniteBox(bag.group);
    bag.dispose();

    const cupNoodle = createCupNoodle();
    expectFiniteBox(cupNoodle.group);
    cupNoodle.dispose();

    const snackPouch = createPackagedSnack({ kind: "pouch" });
    const snackBox = createPackagedSnack({ kind: "box" });
    expectFiniteBox(snackPouch.group);
    expectFiniteBox(snackBox.group);
    snackPouch.dispose();
    snackBox.dispose();

    const tumbler = createTumbler({ fill: 0.7 });
    const carafe = createCarafe({ fill: 0.5 });
    const partyCup = createPartyCup({ fill: 0.6 });
    expectFiniteBox(tumbler.group);
    expectFiniteBox(carafe.group);
    expectFiniteBox(partyCup.group);
    tumbler.dispose();
    carafe.dispose();
    partyCup.dispose();

    const drinks = createBanquetDrinks([
      { position: [0, 0, 0], color: "#d8a83a" },
      { position: [0.1, 0, 0], color: "#8c1d18" },
    ]);
    expectFiniteBox(drinks.mesh);
    expect(drinks.mesh.count).toBe(2);
    drinks.dispose();

    const spread = createTablewareSpread({ includeGlass: true });
    expectFiniteBox(spread.group);
    spread.dispose();

    expect(createFoodDiningBooth).toBe(createDiningBooth);
    expect(createFoodPendantLamp).toBe(createPendantLamp);
  });
});

describe("urban.ts props", () => {
  test("street signs, roof kits, buildings, blocks, shopfronts, garbage, barracks, pergola build cleanly", () => {
    const horiz = createStreetSign({ text: "TOKYO", vertical: false, width: 1.6, height: 0.5 });
    const vert = createStreetSign({ text: "BOOKS", vertical: true, width: 0.5, height: 1.8 });
    const hBox = expectFiniteBox(horiz.mesh);
    const vBox = expectFiniteBox(vert.mesh);
    expect(hBox.max.x - hBox.min.x).toBeGreaterThan(hBox.max.y - hBox.min.y);
    expect(vBox.max.y - vBox.min.y).toBeGreaterThan(vBox.max.x - vBox.min.x);
    horiz.dispose();
    vert.dispose();

    const roof = createRoofKit({ width: 6, depth: 5, kind: "hip" });
    expectFiniteBox(roof.group);
    roof.dispose();

    const buildingA = createModularBuilding({ width: 6, depth: 5, floors: 3, balcony: "bars", roofKind: "parapet" });
    const buildingB = createModularBuilding({
      width: 6,
      depth: 5,
      floors: 3,
      balcony: (bay) => (bay % 2 ? "solid" : "bars"),
      roofKind: "rail",
    });
    expectFiniteBox(buildingA.group);
    expectFiniteBox(buildingB.group);
    buildingA.dispose();
    buildingB.dispose();

    const block = createTownBlock({ buildings: [{ width: 6, depth: 5, floors: 2 }], spacing: 1 });
    expectFiniteBox(block.group);
    block.dispose();

    const shop = createShopfront({ length: 8 });
    expectFiniteBox(shop.group);
    shop.dispose();

    const frontage = createStreetFrontage({ width: 8 });
    expectFiniteBox(frontage.group);
    frontage.dispose();

    const garbage = createGarbagePoint({ bagCount: 3 });
    expectFiniteBox(garbage.group);
    garbage.dispose();

    const barracks = createColonialBarracks({ bays: 3 });
    expectFiniteBox(barracks.group);
    barracks.dispose();

    const pergola = createRooftopPergola({ halfWidth: 2, backZ: -1.5, frontZ: 1.5 });
    expectFiniteBox(pergola.group);
    pergola.dispose();
  });

  test("createNightSkyline uses uBaseY uniform without cache collisions and updates headlights deterministically", () => {
    const skyA = createNightSkyline({ spanX: 80, spanZ: 80, baseY: 1.5, seed: 11 });
    const skyB = createNightSkyline({ spanX: 80, spanZ: 80, baseY: 4.5, seed: 12 });
    expectFiniteBox(skyA.group);
    expectFiniteBox(skyB.group);

    const wallMeshA = skyA.group.getObjectByName("SkylineBuildings") as THREE.InstancedMesh;
    const wallMeshB = skyB.group.getObjectByName("SkylineBuildings") as THREE.InstancedMesh;
    const matA = wallMeshA.material as THREE.MeshStandardMaterial;
    const matB = wallMeshB.material as THREE.MeshStandardMaterial;
    expect(matA.customProgramCacheKey()).toBe(matB.customProgramCacheKey());

    const shaderA = {
      vertexShader: "#include <common>\n#include <begin_vertex>",
      fragmentShader: "#include <common>\n#include <emissivemap_fragment>",
      uniforms: {} as Record<string, THREE.IUniform>,
    };
    const shaderB = {
      vertexShader: "#include <common>\n#include <begin_vertex>",
      fragmentShader: "#include <common>\n#include <emissivemap_fragment>",
      uniforms: {} as Record<string, THREE.IUniform>,
    };
    matA.onBeforeCompile(shaderA as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    matB.onBeforeCompile(shaderB as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(shaderA.uniforms.uBaseY?.value).toBeCloseTo(1.5, 5);
    expect(shaderB.uniforms.uBaseY?.value).toBeCloseTo(4.5, 5);

    const lights = skyA.group.getObjectByName("SkylineLights") as THREE.InstancedMesh;
    const m0 = new THREE.Matrix4();
    const m1 = new THREE.Matrix4();
    const mSeek = new THREE.Matrix4();
    const lastIdx = lights.count - 1;
    lights.getMatrixAt(lastIdx, m0);
    skyA.update(2.25);
    lights.getMatrixAt(lastIdx, m1);
    expect(m1.elements[14]).not.toBeCloseTo(m0.elements[14]!, 3);
    skyA.update(9.5);
    skyA.update(2.25);
    lights.getMatrixAt(lastIdx, mSeek);
    expect(mSeek.elements[14]).toBeCloseTo(m1.elements[14]!, 6);

    skyA.dispose();
    skyB.dispose();
  });
});
