import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  createBanquetDrinks,
  createConvenienceBag,
  createFoodMound,
  createMorselCatalog,
  createPlatedHelping,
} from "../src/food";
import { createChainFence } from "../src/outdoor-kit";
import { disposeObject3D, markOwnedTexture, markShared } from "../src/shared";
import { createTrafficFlow } from "../src/swarm";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

describe("Wave-7 film-props VRAM & caller-UAF fixes", () => {
  test("createBanquetDrinks().dispose() frees InstancedMesh VBOs, geometry, and material", () => {
    const drinks = createBanquetDrinks([
      { position: [0, 0, 0], color: "#cc2222" },
      { position: [0.1, 0, 0.1], color: "#22aa44" },
    ]);
    const meshDispose = trackDispose(drinks.mesh);
    const geoDispose = trackDispose(drinks.mesh.geometry);
    const matDispose = trackDispose(drinks.mesh.material as THREE.Material);

    drinks.dispose();

    expect(meshDispose.count).toBe(1);
    expect(geoDispose.count).toBe(1);
    expect(matDispose.count).toBe(1);
  });

  test("disposeObject3D disposes customDepthMaterial and customDistanceMaterial with borrowed/shared/owned-texture rules", () => {
    const ownedDepthTex = markOwnedTexture(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1));
    const ownedDistTex = markOwnedTexture(new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1));
    const sharedDepthTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);

    const depthMat = new THREE.MeshDepthMaterial({ alphaMap: ownedDepthTex, map: sharedDepthTex });
    const distMat = new THREE.MeshDistanceMaterial({ alphaMap: ownedDistTex });
    const skippedDepth = new THREE.MeshDepthMaterial();
    const sharedDepth = markShared(new THREE.MeshDepthMaterial());
    const borrowedDepth = new THREE.MeshDepthMaterial();

    const depthDisposed = trackDispose(depthMat);
    const distDisposed = trackDispose(distMat);
    const ownedDepthTexDisposed = trackDispose(ownedDepthTex);
    const ownedDistTexDisposed = trackDispose(ownedDistTex);
    const sharedDepthTexDisposed = trackDispose(sharedDepthTex);
    const skippedDisposed = trackDispose(skippedDepth);
    const sharedDisposed = trackDispose(sharedDepth);
    const borrowedDisposed = trackDispose(borrowedDepth);

    const root = new THREE.Group();
    const ownedMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    ownedMesh.customDepthMaterial = depthMat;
    ownedMesh.customDistanceMaterial = distMat;

    const skippedMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    skippedMesh.customDepthMaterial = skippedDepth;

    const sharedMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    sharedMesh.customDepthMaterial = sharedDepth;

    const borrowedMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    borrowedMesh.userData.borrowedMaterial = true;
    borrowedMesh.customDepthMaterial = borrowedDepth;

    root.add(ownedMesh, skippedMesh, sharedMesh, borrowedMesh);
    disposeObject3D(root, { skipMaterials: [skippedDepth] });

    expect(depthDisposed.count).toBe(1);
    expect(distDisposed.count).toBe(1);
    expect(ownedDepthTexDisposed.count).toBe(1);
    expect(ownedDistTexDisposed.count).toBe(1);
    expect(sharedDepthTexDisposed.count).toBe(0);
    expect(skippedDisposed.count).toBe(0);
    expect(sharedDisposed.count).toBe(0);
    expect(borrowedDisposed.count).toBe(0);

    const fence = createChainFence({ from: -2, to: 2, gate: { z: 0, width: 1.2, height: 2.0 } });
    const panel = fence.panels[0]!;
    const fenceDepthMat = panel.customDepthMaterial!;
    expect(fenceDepthMat).toBeDefined();
    const fenceDepthDisposed = trackDispose(fenceDepthMat);

    disposeObject3D(fence.group);
    expect(fenceDepthDisposed.count).toBe(1);
  });

  test("createFoodMound spares caller opts.mix geometry/material while disposing InstancedMesh and owned bed", () => {
    const catalog = createMorselCatalog();
    const sharedFood = catalog.pea;
    const peaMesh = sharedFood.children[0] as THREE.Mesh;
    const peaGeoDisposed = trackDispose(peaMesh.geometry);
    const peaMatDisposed = trackDispose(peaMesh.material as THREE.Material);

    const moundA = createFoodMound({
      seed: 1,
      mix: [{ food: sharedFood, count: 16 }],
    });
    const moundB = createFoodMound({
      seed: 2,
      mix: [{ food: sharedFood, count: 12 }],
    });

    const imA = moundA.group.getObjectByProperty("isInstancedMesh", true) as THREE.InstancedMesh;
    const bedA = moundA.group.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && !(c instanceof THREE.InstancedMesh),
    )!;
    const imADisposed = trackDispose(imA);
    const bedGeoDisposed = trackDispose(bedA.geometry);
    const bedMatDisposed = trackDispose(bedA.material as THREE.Material);

    moundA.dispose();

    expect(imADisposed.count).toBe(1);
    expect(bedGeoDisposed.count).toBe(1);
    expect(bedMatDisposed.count).toBe(1);
    expect(peaGeoDisposed.count).toBe(0);
    expect(peaMatDisposed.count).toBe(0);

    expect(new THREE.Box3().setFromObject(moundB.group).isEmpty()).toBe(false);
    moundB.dispose();
    expect(peaGeoDisposed.count).toBe(0);
    expect(peaMatDisposed.count).toBe(0);

    for (const o of Object.values(catalog)) disposeObject3D(o);
    expect(peaGeoDisposed.count).toBe(1);
    expect(peaMatDisposed.count).toBe(1);
  });

  test("default createFoodMound and createPlatedHelping build valid bounds and dispose cleanly", () => {
    const mound = createFoodMound({ seed: 4 });
    const plating = createPlatedHelping({ seed: 4 });

    expect(new THREE.Box3().setFromObject(mound.group).isEmpty()).toBe(false);
    expect(new THREE.Box3().setFromObject(plating.group).isEmpty()).toBe(false);

    const tracked: { count: number }[] = [];
    for (const root of [mound.group, plating.group]) {
      root.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) tracked.push(trackDispose(obj));
        if (obj instanceof THREE.Mesh) {
          tracked.push(trackDispose(obj.geometry));
          tracked.push(trackDispose(obj.material as THREE.Material));
        }
      });
    }

    mound.dispose();
    plating.dispose();
    for (const entry of tracked) expect(entry.count).toBe(1);
  });

  test("createConvenienceBag detaches and preserves caller opts.contents on dispose", () => {
    const itemGeo = new THREE.BoxGeometry(0.05, 0.05, 0.05);
    const itemMat = new THREE.MeshStandardMaterial({ color: "#44aa88" });
    const callerItem = new THREE.Mesh(itemGeo, itemMat);
    const movedItem = new THREE.Mesh(itemGeo, itemMat);
    const otherParent = new THREE.Group();
    const itemGeoDisposed = trackDispose(itemGeo);
    const itemMatDisposed = trackDispose(itemMat);

    const bag = createConvenienceBag({ contents: [callerItem, movedItem] });
    const sack = bag.group.getObjectByName("BagSack") as THREE.Mesh;
    const sackGeoDisposed = trackDispose(sack.geometry);
    const sackMatDisposed = trackDispose(sack.material as THREE.Material);

    expect(callerItem.parent).toBe(bag.group);
    otherParent.add(movedItem);
    bag.dispose();

    expect(callerItem.parent).toBeNull();
    expect(movedItem.parent).toBe(otherParent);
    expect(itemGeoDisposed.count).toBe(0);
    expect(itemMatDisposed.count).toBe(0);
    expect(sackGeoDisposed.count).toBe(1);
    expect(sackMatDisposed.count).toBe(1);

    itemGeo.dispose();
    itemMat.dispose();
  });

  test("createTrafficFlow shares one brake-lamp BoxGeometry, spares caller vehicle template, and disposes owned lamps", () => {
    const carGeo = new THREE.BoxGeometry(1.8, 1.4, 4.0);
    const carMat = new THREE.MeshStandardMaterial({ color: "#586882" });
    const car = new THREE.Mesh(carGeo, carMat);
    const carGeoDisposed = trackDispose(carGeo);
    const carMatDisposed = trackDispose(carMat);

    const flow = createTrafficFlow(
      [{ x: 2, dirZ: 1, zMin: -20, zMax: 20, speed: 10, count: 4 }],
      [car],
      { seed: 7 },
    );

    const lampGeos = new Set<THREE.BufferGeometry>();
    const lampMatTrackers: { count: number }[] = [];
    flow.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.geometry !== carGeo) {
        lampGeos.add(obj.geometry);
        lampMatTrackers.push(trackDispose(obj.material as THREE.Material));
      }
    });

    expect(lampGeos.size).toBe(1);
    expect(lampMatTrackers.length).toBe(8);
    const sharedLampGeoDisposed = trackDispose([...lampGeos][0]!);

    flow.dispose();

    expect(sharedLampGeoDisposed.count).toBe(1);
    for (const tracker of lampMatTrackers) expect(tracker.count).toBe(1);
    expect(carGeoDisposed.count).toBe(0);
    expect(carMatDisposed.count).toBe(0);

    carGeo.dispose();
    carMat.dispose();
  });
});
