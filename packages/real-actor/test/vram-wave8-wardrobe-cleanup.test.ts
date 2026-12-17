import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { swapRealisticEyes } from "../src/eyes";
import { groomHair } from "../src/hair";
import {
  disposePersonClone,
  dressPerson,
  ensureFaceMorphs,
  markSharedCacheAssets,
} from "../src/person";
import { isPersistentTexture } from "../src/skin";
import {
  drapeLap,
  dropHems,
  fatten,
  roundOffGeometry,
  subdividePhong,
  taperLegs,
} from "../src/wardrobe";
import {
  makeFakeCanvas,
  makeRocketboxRig,
  makeSolidTex,
  trackDispose,
} from "./vram-wave8-helpers";

describe("Wave-8 wardrobe, hair, eyes, and clone cleanup", () => {
  test("Bug 5: groomHair never caches unshared geometry and disposes superseded unshared geometry", () => {
    const sharedOrig = new THREE.SphereGeometry(0.12, 6, 5);
    const root1 = new THREE.Group();
    const hair1 = new THREE.Mesh(
      sharedOrig,
      new THREE.MeshStandardMaterial({ name: "m01_opacity" }),
    );
    hair1.userData.MhObjectType = "Hair";
    const holder = new THREE.Mesh(
      sharedOrig,
      new THREE.MeshStandardMaterial({ name: "other" }),
    );
    root1.add(hair1, holder);

    groomHair(root1);
    const geo1 = hair1.geometry;
    const geo1State = trackDispose(geo1);
    holder.removeFromParent();
    disposePersonClone(root1);
    expect(geo1State.count).toBe(1);

    const root2 = new THREE.Group();
    const hair2 = new THREE.Mesh(
      sharedOrig,
      new THREE.MeshStandardMaterial({ name: "m01_opacity" }),
    );
    hair2.userData.MhObjectType = "Hair";
    const origState = trackDispose(sharedOrig);
    root2.add(hair2);
    groomHair(root2);
    expect(hair2.geometry).not.toBe(geo1);
    expect(origState.count).toBe(1);
    expect(hair2.geometry.getAttribute("position")).toBeDefined();
    disposePersonClone(root2);
  });

  test("Bug 6: chained wardrobe deformations dispose superseded unshared geometries and preserve lazy morph hydration", () => {
    const rig = makeRocketboxRig("Wave8Wardrobe", false);
    markSharedCacheAssets(rig.root);
    dressPerson(rig.root, { realism: false, leanFace: false });

    const body = rig.bodyMesh;
    const baseState = trackDispose(body.geometry);

    taperLegs(rig.root);
    const g1State = trackDispose(body.geometry);

    dropHems(rig.root, 0.25);
    const g2State = trackDispose(body.geometry);
    expect(g1State.count).toBe(1);
    expect(body.geometry.getAttribute("position")).toBeDefined();

    roundOffGeometry(rig.root, { materialMatch: /_body$/ });
    const g3State = trackDispose(body.geometry);
    expect(g2State.count).toBe(1);

    subdividePhong(rig.root, 2, { materialMatch: /_body$/ });
    const g4State = trackDispose(body.geometry);
    expect(g3State.count).toBe(1);

    fatten(rig.root, 0.15);
    const g5State = trackDispose(body.geometry);
    expect(g4State.count).toBe(1);

    drapeLap(rig.root);
    expect([g5State.count, baseState.count]).toEqual([1, 0]);

    ensureFaceMorphs(rig.root);
    const morphPos = body.geometry.morphAttributes.position?.[0];
    expect(morphPos).toBeDefined();
    expect(morphPos!.count).toBe(body.geometry.getAttribute("position").count);
    disposePersonClone(rig.root);
  });

  test("Bug 7: disposePersonClone disposes and clears unshared customDepthMaterial & customDistanceMaterial", () => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.2, 0.2),
      new THREE.MeshStandardMaterial(),
    );
    const depthMat = new THREE.MeshDepthMaterial();
    const distMat = new THREE.MeshDistanceMaterial();
    const depthState = trackDispose(depthMat);
    const distState = trackDispose(distMat);
    mesh.customDepthMaterial = depthMat;
    mesh.customDistanceMaterial = distMat;
    root.add(mesh);

    disposePersonClone(root);
    expect([depthState.count, distState.count]).toEqual([1, 1]);
    expect(mesh.customDepthMaterial).toBeUndefined();
    expect(mesh.customDistanceMaterial).toBeUndefined();
  });

  test("Bug 8: swapRealisticEyes shares 1 iris texture across both eyes and disposes uncached map on dispose", () => {
    const rig = makeRocketboxRig("Wave8Eyes", false);
    const handle = swapRealisticEyes(rig.root, {
      createCanvas: (w, h) => makeFakeCanvas(w, h),
    });
    const leftMap = (handle.left!.eye.material as THREE.MeshPhysicalMaterial)
      .map!;
    const rightMap = (handle.right!.eye.material as THREE.MeshPhysicalMaterial)
      .map!;
    expect(leftMap).toBe(rightMap);
    expect(isPersistentTexture(leftMap)).toBe(false);

    const mapState = trackDispose(leftMap);
    handle.dispose();
    handle.dispose();
    expect(mapState.count).toBe(1);
  });

  test("Bug 9: recolour deduplicates material clones per (rawMaterial, kindKey)", () => {
    const root = new THREE.Group();
    const sharedHairMat = new THREE.MeshStandardMaterial({ name: "Hair_Mat" });
    const hair = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      sharedHairMat,
    );
    hair.userData.MhObjectType = "Hair";
    const brows = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      sharedHairMat,
    );
    brows.userData.MhObjectType = "Eyebrows";

    const sharedShirtMat = new THREE.MeshStandardMaterial({
      name: "shirt_mat",
      map: makeSolidTex(),
    });
    const shirt = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      sharedShirtMat,
    );
    shirt.userData.MhObjectType = "Clothes";
    const shirtMorph = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      sharedShirtMat,
    );
    shirtMorph.userData.MhObjectType = "Clothes";

    root.add(hair, brows, shirt, shirtMorph);
    dressPerson(root, {
      hair: "#221100",
      dye: { shirt: "#112233" },
      realism: false,
    });

    expect(hair.material).not.toBe(sharedHairMat);
    expect(hair.material).toBe(brows.material);
    expect(shirt.material).not.toBe(sharedShirtMat);
    expect(shirt.material).toBe(shirtMorph.material);
  });
});
