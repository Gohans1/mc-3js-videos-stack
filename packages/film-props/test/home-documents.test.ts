import { describe, expect, test } from "bun:test";
import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import {
  createDocumentSheet,
  createMoneyStack,
  createOpenBook,
  createPoster,
  createWarningSign,
} from "../src/documents";
import {
  createBunting,
  createCardboardBox,
  createGlassCup,
  createNotebookPen,
  createPictureFrame,
  createStringLights,
  createTrashPile,
  createWallClock,
  mountOnWall,
} from "../src/home";

function boundsOf(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(obj);
}

function assertStandingProp(obj: THREE.Object3D): void {
  const b = boundsOf(obj);
  expect(b.isEmpty()).toBe(false);
  expect(Number.isFinite(b.min.x)).toBe(true);
  expect(Number.isFinite(b.max.y)).toBe(true);
  expect(Number.isFinite(b.max.z)).toBe(true);
  expect(Math.abs(b.min.y)).toBeLessThan(0.02);
  expect(b.max.y).toBeGreaterThan(0.005);
}

function assertPbrHygiene(root: THREE.Object3D): void {
  const srgb = new THREE.Color();
  const minChan = 0x26 / 255;
  const maxChan = 0xda / 255;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (mat.transparent || mat.metalness >= 0.5 || mat.emissiveIntensity > 0 || mat.map) continue;
      srgb.copy(mat.color).convertLinearToSRGB();
      expect(srgb.r).toBeGreaterThanOrEqual(minChan);
      expect(srgb.g).toBeGreaterThanOrEqual(minChan);
      expect(srgb.b).toBeGreaterThanOrEqual(minChan);
      expect(srgb.r).toBeLessThanOrEqual(maxChan);
      expect(srgb.g).toBeLessThanOrEqual(maxChan);
      expect(srgb.b).toBeLessThanOrEqual(maxChan);
      expect(mat.roughness).toBeGreaterThanOrEqual(0.15);
    }
  });
}

describe("film-props/home", () => {
  test("createWallClock rotates hands proportionally via setTime and mounts via mountOnWall", () => {
    const clock = createWallClock({ radius: 0.25, hour: 12, minute: 0, second: 0 });
    const pivots = clock.group.children.filter((c): c is THREE.Group => c instanceof THREE.Group);
    expect(pivots.length).toBe(3);
    const [hourPivot, minutePivot, secondPivot] = pivots as [THREE.Group, THREE.Group, THREE.Group];

    expect(hourPivot.rotation.z).toBeCloseTo(0, 5);
    expect(minutePivot.rotation.z).toBeCloseTo(0, 5);
    expect(secondPivot.rotation.z).toBeCloseTo(0, 5);

    clock.setTime(3, 0, 0);
    expect(hourPivot.rotation.z).toBeCloseTo(-Math.PI * 0.5, 5);
    expect(minutePivot.rotation.z).toBeCloseTo(0, 5);

    clock.setTime(6, 30, 15);
    expect(hourPivot.rotation.z).toBeCloseTo(-((6.5 + 15 / 3600) / 12) * Math.PI * 2, 4);
    expect(minutePivot.rotation.z).toBeCloseTo(-((30 + 0.25) / 60) * Math.PI * 2, 4);
    expect(secondPivot.rotation.z).toBeCloseTo(-Math.PI * 0.5, 5);

    mountOnWall(clock.group, [2, 1.8, -3], [0, 0, 1], 0.02);
    expect(clock.group.position.toArray()).toEqual([2, 1.8, -2.98]);
    expect(clock.group.rotation.y).toBeCloseTo(0, 5);

    mountOnWall(clock.group, [2, 1.8, -3], [1, 0, 0], 0.05);
    expect(clock.group.position.x).toBeCloseTo(2.05, 5);
    expect(clock.group.rotation.y).toBeCloseTo(Math.PI * 0.5, 5);
    assertPbrHygiene(clock.group);
  });

  test("createPictureFrame frames texture cleanly with optional glass", () => {
    const tex = createCanvasTexture(0.5, 0.4, (ctx, w, h) => {
      ctx.fillStyle = "#5a7fb0";
      ctx.fillRect(0, 0, w, h);
    });
    const plainFrame = createPictureFrame(tex, 0.5, 0.4);
    const glassFrame = createPictureFrame(tex, 0.5, 0.4, { glass: true });
    expect(glassFrame.children.length).toBe(plainFrame.children.length + 1);
    const box = boundsOf(glassFrame);
    expect(Math.abs(box.min.z)).toBeLessThan(1e-4);
    expect(box.getSize(new THREE.Vector3()).x).toBeGreaterThan(0.55);
    assertPbrHygiene(glassFrame);
    tex.dispose();
  });

  test("createCardboardBox rests on y = 0 and rotates all 4 flaps via setFlaps", () => {
    const carton = createCardboardBox({ width: 0.4, height: 0.3, depth: 0.3 });
    assertStandingProp(carton.group);

    carton.setFlaps(0);
    const closedBox = boundsOf(carton.group);
    expect(closedBox.max.y).toBeLessThan(0.32);

    carton.setFlaps(Math.PI * 0.5);
    const upBox = boundsOf(carton.group);
    expect(upBox.max.y).toBeGreaterThan(0.42);

    carton.setFlaps([0.2, 0.8, 1.1, 1.4]);
    const pivots = carton.group.children.filter((c): c is THREE.Group => c instanceof THREE.Group);
    expect(pivots.length).toBe(4);
    expect(pivots[0]!.rotation.x).toBeCloseTo(0.2, 5);
    expect(pivots[1]!.rotation.x).toBeCloseTo(-0.8, 5);
    expect(pivots[2]!.rotation.z).toBeCloseTo(1.1, 5);
    expect(pivots[3]!.rotation.z).toBeCloseTo(-1.4, 5);
    assertPbrHygiene(carton.group);
  });

  test("createStringLights and createBunting build sagged spans between endpoints", () => {
    const lights = createStringLights(
      [[new THREE.Vector3(-2, 2.5, 0), new THREE.Vector3(2, 2.5, 0)]],
      { step: 0.5, sag: 0.4 },
    );
    const lightsBox = boundsOf(lights);
    expect(lightsBox.min.y).toBeLessThan(2.15);
    expect(lightsBox.max.x).toBeGreaterThan(1.9);

    const bunting = createBunting(
      [new THREE.Vector3(0, 3, 0), new THREE.Vector3(3, 3, 0), new THREE.Vector3(3, 3, 3)],
      { step: 0.4, sag: 0.3 },
    );
    const buntingBox = boundsOf(bunting);
    expect(buntingBox.min.y).toBeLessThan(2.6);
    expect(buntingBox.max.z).toBeGreaterThan(2.9);
    assertPbrHygiene(bunting);
  });

  test("createTrashPile, createGlassCup, and createNotebookPen are grounded and deterministic", () => {
    const t1 = createTrashPile({ count: 6, seed: 7, crowNet: true });
    const t2 = createTrashPile({ count: 6, seed: 7, crowNet: true });
    const tNoNet = createTrashPile({ count: 6, seed: 7, crowNet: false });
    assertStandingProp(t1);
    expect(t1.children.length).toBe(tNoNet.children.length + 1);
    expect(t1.children.map((c) => c.position.toArray())).toEqual(
      t2.children.map((c) => c.position.toArray()),
    );

    const fullCup = createGlassCup({ fill: 0.7 });
    const emptyCup = createGlassCup({ fill: 0 });
    assertStandingProp(fullCup);
    assertStandingProp(emptyCup);
    expect(fullCup.children.length).toBe(emptyCup.children.length + 1);

    const notebook = createNotebookPen({ seed: 3 });
    assertStandingProp(notebook);
    assertPbrHygiene(t1);
    assertPbrHygiene(notebook);
  });
});

describe("film-props/documents", () => {
  test("createDocumentSheet and createPoster apply curl, tear alphaTest, and photo slots", () => {
    const flat = createDocumentSheet({
      header: "MEMO",
      title: "FIELD REPORT",
      bodyLines: ["Line one of report", "Line two of report"],
      stamp: { text: "APPROVED", shape: "rect" },
      curl: 0,
      seed: 2,
    });
    const curled = createDocumentSheet({ curl: 0.015, seed: 2 });
    const flatBox = boundsOf(flat);
    const curledBox = boundsOf(curled);
    expect(curledBox.max.z).toBeGreaterThan(flatBox.max.z + 0.01);

    const snap = createCanvasTexture(0.2, 0.2, (ctx, w, h) => {
      ctx.fillStyle = "#486888";
      ctx.fillRect(0, 0, w, h);
    });
    const poster = createPoster({
      header: "NOTICE",
      title: "TEST SUBJECT",
      photo: snap,
      torn: true,
      seed: 5,
    });
    expect((poster.material as THREE.MeshStandardMaterial).alphaTest).toBeGreaterThan(0);
    expect(poster.children.length).toBe(1);
    snap.dispose();
  });

  test("createOpenBook setWrite advances nibLocal monotonically and is seek-independent", () => {
    const book = createOpenBook({
      writeText: "Inspector Signature",
      highlightPhrase: "authorisation required",
    });

    const p0 = book.setWrite(0);
    const pHalf = book.setWrite(0.5);
    const pFull = book.setWrite(1);

    expect(pHalf.x).toBeGreaterThan(p0.x);
    expect(pFull.x).toBeGreaterThan(pHalf.x);
    expect(pHalf.y).toBeCloseTo(p0.y, 5);
    expect(pHalf.z).toBeGreaterThan(0.01);
    expect(book.nibLocal().distanceTo(pFull)).toBeLessThan(1e-6);

    const pBack = book.setWrite(0.5);
    expect(pBack.distanceTo(pHalf)).toBeLessThan(1e-6);

    book.setHighlight(0);
    book.setHighlight(0.6);
    book.setHighlight(1);
    assertPbrHygiene(book.group);
    book.dispose();
  });

  test("createWarningSign and createMoneyStack satisfy geometry bounds and PBR hygiene", () => {
    const triSign = createWarningSign({
      shape: "triangle",
      symbol: "voltage",
      title: "HIGH VOLTAGE",
    });
    const rectSign = createWarningSign({
      shape: "rect",
      symbol: "stop",
      title: "RESTRICTED",
    });
    assertStandingProp(triSign);
    assertStandingProp(rectSign);

    const smallStack = createMoneyStack({ count: 50, denomination: "20" });
    const bigStack = createMoneyStack({ count: 250, denomination: "100" });
    assertStandingProp(smallStack);
    assertStandingProp(bigStack);
    expect(boundsOf(bigStack).max.y).toBeGreaterThan(boundsOf(smallStack).max.y);

    assertPbrHygiene(triSign);
    assertPbrHygiene(rectSign);
    assertPbrHygiene(smallStack);
    assertPbrHygiene(bigStack);
  });
});
