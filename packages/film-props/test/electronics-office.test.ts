import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  createDeskPhone,
  createFlashlight,
  createKeyboardMouse,
  createMonitor,
  createSmartphone,
  createWallTV,
} from "../src/electronics";
import {
  createBinderCabinet,
  createBookcase,
  createCeilingCassette,
  createCeilingSpeaker,
  createCorkBoard,
  createDomeCamera,
  createExitSign,
  createFloorLamp,
  createLetterTray,
  createMug,
  createNameplate,
  createOfficeSafe,
  createPaperStack,
  createPenStand,
  createServiceBell,
  createShredder,
  createSmokeDetector,
  createSprinkler,
  createTiledCeiling,
  createTissueBox,
  createVenetianBlinds,
  createWaterCooler,
  createWhiteboard,
} from "../src/office";

function boundsOf(obj: THREE.Object3D): THREE.Box3 {
  let root = obj;
  while (root.parent) root = root.parent;
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(obj);
}

function assertStandingProp(obj: THREE.Object3D): void {
  const b = boundsOf(obj);
  expect(b.isEmpty()).toBe(false);
  expect(Number.isFinite(b.min.x)).toBe(true);
  expect(Number.isFinite(b.max.y)).toBe(true);
  expect(Number.isFinite(b.max.z)).toBe(true);
  expect(Math.abs(b.min.y)).toBeLessThan(0.02);
  expect(b.max.y).toBeGreaterThan(0.01);
}

function assertCeilingProp(obj: THREE.Object3D): void {
  const b = boundsOf(obj);
  expect(b.isEmpty()).toBe(false);
  expect(b.max.y).toBeLessThanOrEqual(0.01);
  expect(b.min.y).toBeLessThan(-0.002);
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

describe("film-props/electronics", () => {
  test("createSmartphone builds real-world metric bounds and toggles glint", () => {
    const phone = createSmartphone();
    const box = boundsOf(phone.group);
    const size = box.getSize(new THREE.Vector3());

    expect(Math.abs(box.min.y)).toBeLessThan(0.005);
    expect(size.x).toBeGreaterThan(0.07);
    expect(size.x).toBeLessThan(0.09);
    expect(size.y).toBeGreaterThan(0.145);
    expect(size.y).toBeLessThan(0.165);
    expect(size.z).toBeGreaterThan(0.007);
    expect(size.z).toBeLessThan(0.02);

    const sprite = phone.group.children.find((c): c is THREE.Sprite => c instanceof THREE.Sprite);
    expect(sprite).toBeInstanceOf(THREE.Sprite);
    expect(sprite!.visible).toBe(false);

    phone.setGlint(0.8);
    expect(sprite!.visible).toBe(true);
    expect(sprite!.material.opacity).toBeCloseTo(0.8, 5);
    const activeScale = sprite!.scale.x;

    phone.setGlint(0);
    expect(sprite!.visible).toBe(false);
    expect(sprite!.scale.x).toBeLessThan(activeScale);
    assertPbrHygiene(phone.group);
    phone.dispose();
  });

  test("createDeskPhone rebuilds coiled cord between hungUp and held states", () => {
    const phone = createDeskPhone();
    assertStandingProp(phone.group);

    const cord = phone.group.getObjectByName("DeskPhoneCord") as THREE.Mesh;
    expect(cord).toBeInstanceOf(THREE.Mesh);
    const hungGeo = cord.geometry;
    const hungPos = hungGeo.getAttribute("position") as THREE.BufferAttribute;
    expect(hungPos.count).toBeGreaterThan(100);
    const hungBox = new THREE.Box3().setFromBufferAttribute(hungPos);

    phone.handset.matrix.makeTranslation(0.25, 0.45, 0.25);
    phone.held();
    const heldGeo = cord.geometry;
    expect(heldGeo).not.toBe(hungGeo);
    const heldPos = heldGeo.getAttribute("position") as THREE.BufferAttribute;
    const heldBox = new THREE.Box3().setFromBufferAttribute(heldPos);
    expect(heldBox.max.y).toBeGreaterThan(hungBox.max.y + 0.15);

    phone.hungUp();
    const resetBox = new THREE.Box3().setFromBufferAttribute(
      cord.geometry.getAttribute("position") as THREE.BufferAttribute,
    );
    expect(resetBox.max.y).toBeCloseTo(hungBox.max.y, 4);

    phone.group.position.set(3, 0.75, -2);
    phone.group.rotation.y = 0.8;
    phone.hungUp();
    const deskBaseBox = boundsOf(phone.base);
    const deskHandsetBox = boundsOf(phone.handset);
    const deskCordBox = boundsOf(cord);
    expect(deskHandsetBox.getCenter(new THREE.Vector3()).distanceTo(deskBaseBox.getCenter(new THREE.Vector3()))).toBeLessThan(0.2);
    expect(deskCordBox.min.y).toBeGreaterThanOrEqual(0.75);
    expect(deskCordBox.getCenter(new THREE.Vector3()).distanceTo(deskBaseBox.getCenter(new THREE.Vector3()))).toBeLessThan(0.25);

    const heldWorld = new THREE.Matrix4().makeTranslation(3.22, 1.18, -1.78);
    phone.held(heldWorld);
    const heldWorldBox = boundsOf(phone.handset);
    const heldWorldCordBox = boundsOf(cord);
    expect(heldWorldBox.getCenter(new THREE.Vector3()).distanceTo(new THREE.Vector3(3.22, 1.18, -1.78))).toBeLessThan(0.05);
    expect(heldWorldCordBox.max.y).toBeGreaterThan(0.95);
    expect(heldWorldCordBox.min.x).toBeGreaterThan(2.7);
    assertPbrHygiene(phone.group);
    phone.dispose();
  });

  test("createMonitor, createKeyboardMouse, createWallTV, and createFlashlight satisfy contracts", () => {
    const mon = createMonitor({ width: 0.6, height: 0.34 });
    assertStandingProp(mon.group);
    expect(mon.screen.position.z).toBeGreaterThan(0);

    const ansi = createKeyboardMouse({ layout: "ansi" });
    const jis = createKeyboardMouse({ layout: "jis" });
    assertStandingProp(ansi.group);
    assertStandingProp(jis.group);
    expect(ansi.keyboard.position.x).toBeLessThan(ansi.pad.position.x);
    expect(ansi.mouse.position.y).toBeGreaterThan(0);

    const tv = createWallTV({ headline: "WEATHER ALERT", ticker: "WIND ADVISORY" });
    const tvBox = boundsOf(tv.group);
    expect(tvBox.min.z).toBeGreaterThanOrEqual(-0.001);
    expect(tv.screen.position.z).toBeGreaterThan(0.1);

    const torch = createFlashlight({ beamLength: 2.5, beamOpacity: 0.2 });
    const cone = torch.group.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.geometry instanceof THREE.ConeGeometry,
    );
    expect(cone).toBeInstanceOf(THREE.Mesh);
    expect(cone!.visible).toBe(true);
    torch.setBeam(0);
    expect(cone!.visible).toBe(false);
    torch.setBeam(1.2);
    expect(cone!.visible).toBe(true);

    assertPbrHygiene(mon.group);
    assertPbrHygiene(ansi.group);
    assertPbrHygiene(tv.group);
    assertPbrHygiene(torch.group);
    mon.dispose();
    ansi.dispose();
    jis.dispose();
    tv.dispose();
    torch.dispose();
  });
});

describe("film-props/office", () => {
  test("ceiling MEP props hang strictly below y = 0", () => {
    const props = [
      createVenetianBlinds(1.2, 1.4),
      createTiledCeiling(4.8, 4.8, { tileSize: 0.6, lightEvery: [2, 2], seed: 3 }),
      createCeilingCassette(0.95),
      createSmokeDetector(),
      createSprinkler(),
      createDomeCamera(),
      createCeilingSpeaker(),
      createExitSign({ drop: 0.3, label: "EXIT" }),
    ];
    for (const prop of props) {
      assertCeilingProp(prop);
      assertPbrHygiene(prop);
    }
  });

  test("standing office props rest on y = 0 and satisfy PBR hygiene", () => {
    const standing = [
      createWhiteboard(1.4, 0.9, { title: "DISPATCH", seed: 4 }),
      createCorkBoard(1.2, 0.8, { noteCount: 6, seed: 4 }),
      createNameplate("DIRECTOR"),
      createBinderCabinet({ width: 0.9, height: 1.85, depth: 0.4, seed: 2 }),
      createBookcase({ width: 1.0, height: 2.2, depth: 0.4, shelves: 5, seed: 2 }),
      createOfficeSafe(),
      createFloorLamp({ height: 1.6 }),
      createPaperStack({ layers: 4, seed: 9 }),
      createPenStand(),
      createLetterTray(3, { seed: 5 }),
      createMug(),
      createTissueBox(),
      createWaterCooler(),
      createShredder(),
    ];
    for (const prop of standing) {
      assertStandingProp(prop);
      assertPbrHygiene(prop);
    }
  });

  test("seeded office builders are deterministic across identical seeds", () => {
    const b1 = createBookcase({ seed: 42 });
    const b2 = createBookcase({ seed: 42 });
    const b3 = createBookcase({ seed: 99 });

    const im1 = b1.children.find((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh)!;
    const im2 = b2.children.find((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh)!;
    const im3 = b3.children.find((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh)!;
    expect(im1.count).toBe(im2.count);

    const m1 = new THREE.Matrix4();
    const m2 = new THREE.Matrix4();
    const m3 = new THREE.Matrix4();
    im1.getMatrixAt(0, m1);
    im2.getMatrixAt(0, m2);
    im3.getMatrixAt(0, m3);
    expect(m1.elements).toEqual(m2.elements);
    expect(m1.elements).not.toEqual(m3.elements);

    const c1 = createCorkBoard(1.2, 0.9, { noteCount: 6, seed: 11 });
    const c2 = createCorkBoard(1.2, 0.9, { noteCount: 6, seed: 11 });
    expect(c1.children.length).toBe(c2.children.length);
    const p1 = c1.children.map((child) => child.position.toArray());
    const p2 = c2.children.map((child) => child.position.toArray());
    expect(p1).toEqual(p2);
  });

  test("createServiceBell ring(elapsed) is pure and seek-independent", () => {
    const bell = createServiceBell({ radius: 0.05 });
    assertStandingProp(bell.group);

    const plunger = bell.group.children.find((c): c is THREE.Group => c instanceof THREE.Group)!;
    const dome = bell.group.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.geometry instanceof THREE.SphereGeometry,
    )!;

    bell.ring(0);
    const restPlungerY = plunger.position.y;
    const restDomeScale = dome.scale.x;

    bell.ring(0.06);
    expect(plunger.position.y).toBeLessThan(restPlungerY);
    const strikePlungerY = plunger.position.y;

    bell.ring(0.18);
    expect(dome.scale.x).not.toBe(restDomeScale);
    const ringScaleX = dome.scale.x;

    bell.ring(0);
    expect(plunger.position.y).toBe(restPlungerY);
    expect(dome.scale.x).toBe(restDomeScale);

    bell.ring(0.06);
    expect(plunger.position.y).toBe(strikePlungerY);
    bell.ring(0.18);
    expect(dome.scale.x).toBe(ringScaleX);
  });
});
