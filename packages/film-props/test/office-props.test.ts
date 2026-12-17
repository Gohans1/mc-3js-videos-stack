import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  createAedCabinet,
  createAreaMap,
  createBeamSeats,
  createBinderRow,
  createBookcase,
  createDeskLamp,
  createDeskMic,
  createDoorMat,
  createExecutiveChair,
  createExecutiveDesk,
  createFilingCabinet,
  createFolderStack,
  createFormTray,
  createGuideStand,
  createHandSanitizer,
  createHangingSign,
  createLeafletRack,
  createLoungeArmchair,
  createLoungeSofa,
  createPenCup,
  createReceptionCounter,
  createTableSign,
  createTicketMachine,
  createTrophy,
  createUmbrellaStand,
  createWritingDesk,
  fillBookShelf,
} from "../src/office";
import { disposeObject3D } from "../src/shared";

function boundsOf(obj: THREE.Object3D): THREE.Box3 {
  let root = obj;
  while (root.parent) root = root.parent;
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(obj);
}

function assertNoNaNs(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  const failures: string[] = [];
  root.traverse((obj) => {
    const els = obj.matrixWorld.elements;
    for (let i = 0; i < els.length; i++) {
      if (!Number.isFinite(els[i])) {
        failures.push(`${obj.name || obj.type}:matrixWorld[${i}]=${els[i]}`);
        break;
      }
    }
    if (!(obj instanceof THREE.Mesh)) return;
    const pos = obj.geometry.getAttribute("position");
    if (!pos) return;
    if (pos instanceof THREE.BufferAttribute && !(pos instanceof THREE.InterleavedBufferAttribute)) {
      const arr = pos.array;
      for (let i = 0; i < arr.length; i++) {
        if (!Number.isFinite(arr[i]!)) {
          failures.push(`${obj.name || obj.type}:position[${i}]=${arr[i]}`);
          break;
        }
      }
      return;
    }
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        failures.push(`${obj.name || obj.type}:position[${i}]=(${x},${y},${z})`);
        break;
      }
    }
  });
  expect(failures).toEqual([]);
}

function assertStandingProp(obj: THREE.Object3D): THREE.Box3 {
  assertNoNaNs(obj);
  const b = boundsOf(obj);
  expect(b.isEmpty()).toBe(false);
  expect(Number.isFinite(b.min.x) && Number.isFinite(b.max.x)).toBe(true);
  expect(Number.isFinite(b.min.y) && Number.isFinite(b.max.y)).toBe(true);
  expect(Number.isFinite(b.min.z) && Number.isFinite(b.max.z)).toBe(true);
  expect(Math.abs(b.min.y)).toBeLessThan(0.015);
  expect(b.max.y).toBeGreaterThan(0.01);
  return b;
}

function assertCeilingProp(obj: THREE.Object3D): THREE.Box3 {
  assertNoNaNs(obj);
  const b = boundsOf(obj);
  expect(b.isEmpty()).toBe(false);
  expect(b.max.y).toBeLessThanOrEqual(0.01);
  expect(b.min.y).toBeLessThan(-0.05);
  return b;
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

describe("film-props/office civic, reception, and executive additions", () => {
  test("all standing civic/executive props rest on y = 0 with finite bounds and PBR hygiene", () => {
    const counter = createReceptionCounter();
    const desk = createExecutiveDesk();
    const chair = createExecutiveChair();
    const sofa = createLoungeSofa();
    const beam = createBeamSeats();

    const standing = [
      createTrophy({ plaqueText: "LEADERSHIP" }),
      createAedCabinet({ label: "EMERGENCY AED" }),
      createUmbrellaStand({ umbrellas: 3, seed: 5 }),
      createDoorMat({ width: 1.4, depth: 0.9 }),
      createTableSign({ title: "INQUIRIES", subtitle: "Take a ticket", style: "l-stand" }),
      createTableSign({ title: "RESERVED", subtitle: "Staff only", style: "tent" }),
      createHandSanitizer({ title: "GEL" }),
      createDeskMic(),
      createPenCup({ penCount: 6, seed: 3 }),
      createFolderStack({ count: 4, seed: 2 }),
      createBinderRow({ count: 5, seed: 7 }),
      createWritingDesk({ title: "APPLICATIONS", seed: 4 }),
      createTicketMachine({ title: "TICKETS", ticketNumber: "108", prompt: "PRESS BUTTON" }),
      createGuideStand({ title: "DIRECTORY", items: [{ label: "RECEPTION", badge: "1" }] }),
      createAreaMap({ title: "CITY SECTOR", seed: 11 }),
      createLeafletRack({ tiers: 3, columns: 3, seed: 9 }),
      counter.group,
      desk.group,
      chair.group,
      sofa.group,
      beam.group,
    ];

    for (const prop of standing) {
      assertStandingProp(prop);
      assertPbrHygiene(prop);
    }

    counter.dispose();
    desk.dispose();
    chair.dispose();
    sofa.dispose();
    beam.dispose();
  });

  test("createHangingSign hangs strictly below y = 0 with customizable options", () => {
    const sign = createHangingSign({
      title: "PERMITS",
      subtitle: "WINDOW 3",
      width: 1.2,
      height: 0.36,
      drop: 0.4,
    });
    const b = assertCeilingProp(sign);
    expect(b.min.y).toBeCloseTo(-0.77, 2);
    assertPbrHygiene(sign);
  });

  test("createReceptionCounter exposes counterY, bays, dividers, and optional overheadSigns", () => {
    const plainCounter = createReceptionCounter({
      width: 4.5,
      depth: 0.8,
      height: 1.05,
      bays: 3,
      dividers: false,
      overheadSigns: false,
      bayLabels: ["RECEPTION", { title: "RECORDS", subtitle: "WINDOW 2" }, "PERMITS"],
    });
    expect(plainCounter.counterY).toBeCloseTo(1.05, 5);
    expect(plainCounter.bays).toHaveLength(3);
    expect(plainCounter.bays[0]!.label).toBe("RECEPTION");
    expect(plainCounter.bays[1]!.label).toBe("RECORDS");
    expect(plainCounter.bays[2]!.label).toBe("PERMITS");
    expect(plainCounter.bays[0]!.centerX).toBeLessThan(plainCounter.bays[1]!.centerX);
    expect(plainCounter.bays[0]!.visitorZ).toBeGreaterThan(0);
    expect(plainCounter.bays[0]!.staffZ).toBeLessThan(0);

    const withExtras = createReceptionCounter({
      width: 4.5,
      height: 1.05,
      bays: 3,
      dividers: true,
      overheadSigns: true,
      ceilingHeight: 2.8,
    });
    const signs = withExtras.group.children.filter((c) => c.name === "HangingSign");
    expect(signs).toHaveLength(3);
    expect(withExtras.group.children.length).toBeGreaterThan(plainCounter.group.children.length);

    plainCounter.dispose();
    withExtras.dispose();
  });

  test("createAreaMap honors caller-supplied map texture and creates custom canvas without", () => {
    const customTex = new THREE.DataTexture(new Uint8Array([120, 140, 160, 255]), 1, 1);
    customTex.needsUpdate = true;

    const customMap = createAreaMap({ width: 1.5, height: 1.0, map: customTex });
    assertStandingProp(customMap);
    let foundTex: THREE.Texture | null = null;
    customMap.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial && obj.material.map) {
        foundTex = obj.material.map;
      }
    });
    expect(foundTex).toBe(customTex);
    customTex.dispose();
  });

  test("seeded civic props are deterministic across identical seeds", () => {
    const snapshot = (root: THREE.Object3D) =>
      root.children.map((c) => [c.position.x, c.position.y, c.position.z, c.rotation.x, c.rotation.y, c.rotation.z]);

    const u1 = createUmbrellaStand({ umbrellas: 4, seed: 17 });
    const u2 = createUmbrellaStand({ umbrellas: 4, seed: 17 });
    const u3 = createUmbrellaStand({ umbrellas: 4, seed: 91 });
    expect(snapshot(u1)).toEqual(snapshot(u2));
    expect(snapshot(u1)).not.toEqual(snapshot(u3));

    const p1 = createPenCup({ penCount: 6, seed: 23 });
    const p2 = createPenCup({ penCount: 6, seed: 23 });
    const p3 = createPenCup({ penCount: 6, seed: 88 });
    expect(snapshot(p1)).toEqual(snapshot(p2));
    expect(snapshot(p1)).not.toEqual(snapshot(p3));

    const f1 = createFolderStack({ count: 5, seed: 31 });
    const f2 = createFolderStack({ count: 5, seed: 31 });
    const f3 = createFolderStack({ count: 5, seed: 97 });
    expect(snapshot(f1)).toEqual(snapshot(f2));
    expect(snapshot(f1)).not.toEqual(snapshot(f3));

    const b1 = createBinderRow({ count: 5, seed: 41 });
    const b2 = createBinderRow({ count: 5, seed: 41 });
    const b3 = createBinderRow({ count: 5, seed: 103 });
    expect(snapshot(b1)).toEqual(snapshot(b2));
    expect(snapshot(b1)).not.toEqual(snapshot(b3));
  });

  test("procedural furniture fallbacks expose accurate metrics and configuration", () => {
    const desk = createExecutiveDesk({ width: 2.1, depth: 0.92, height: 0.78 });
    const deskBox = assertStandingProp(desk.group);
    expect(desk.topY).toBeCloseTo(0.78, 5);
    expect(deskBox.max.y).toBeGreaterThanOrEqual(0.78);
    expect(desk.kneeClearance.width).toBeGreaterThan(0.8);
    expect(desk.kneeClearance.height).toBeGreaterThan(0.5);
    expect(desk.kneeClearance.depth).toBeGreaterThan(0.5);

    const chair = createExecutiveChair({ seatY: 0.49, height: 1.2 });
    const chairBox = assertStandingProp(chair.group);
    expect(chair.seatY).toBeCloseTo(0.49, 5);
    expect(chairBox.max.y).toBeGreaterThan(1.0);

    const sofa2 = createLoungeSofa({ seats: 2, material: "fabric" });
    const sofa3 = createLoungeSofa({ seats: 3, material: "leather" });
    const box2 = assertStandingProp(sofa2.group);
    const box3 = assertStandingProp(sofa3.group);
    expect(box3.getSize(new THREE.Vector3()).x).toBeGreaterThan(box2.getSize(new THREE.Vector3()).x);
    expect(sofa2.seatY).toBeCloseTo(0.43, 5);

    const beam2 = createBeamSeats({ seats: 2, armrests: false });
    const beam4 = createBeamSeats({ seats: 4, armrests: true });
    const beamBox2 = assertStandingProp(beam2.group);
    const beamBox4 = assertStandingProp(beam4.group);
    expect(beamBox4.getSize(new THREE.Vector3()).x).toBeGreaterThan(beamBox2.getSize(new THREE.Vector3()).x);
    expect(beam4.seatY).toBeCloseTo(0.44, 5);

    desk.dispose();
    chair.dispose();
    sofa2.dispose();
    sofa3.dispose();
    beam2.dispose();
    beam4.dispose();
  });

  test("createDeskLamp, createFilingCabinet, createLoungeArmchair, createFormTray, and unfilled createBookcase", () => {
    const lamp = createDeskLamp({ height: 0.48, on: true });
    assertStandingProp(lamp.group);
    assertPbrHygiene(lamp.group);
    let bulbMat: THREE.MeshStandardMaterial | undefined;
    lamp.group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.name === "DeskLampBulb") {
        bulbMat = o.material;
      }
    });
    expect(bulbMat).toBeDefined();
    expect(bulbMat!.emissiveIntensity).toBeGreaterThan(0);
    lamp.setOn(false);
    expect(bulbMat!.emissiveIntensity).toBe(0);
    lamp.setOn(true);
    expect(bulbMat!.emissiveIntensity).toBeGreaterThan(0);
    lamp.dispose();

    const cab2 = createFilingCabinet({ drawers: 2 });
    const cab4 = createFilingCabinet({ drawers: 4 });
    const boxCab2 = assertStandingProp(cab2.group);
    const boxCab4 = assertStandingProp(cab4.group);
    assertPbrHygiene(cab2.group);
    expect(cab2.topY).toBeCloseTo(0.72, 4);
    expect(cab4.topY).toBeCloseTo(1.32, 4);
    expect(boxCab4.max.y).toBeGreaterThan(boxCab2.max.y);
    cab2.dispose();
    cab4.dispose();

    const arm = createLoungeArmchair({ material: "leather" });
    const armBox = assertStandingProp(arm.group);
    assertPbrHygiene(arm.group);
    expect(arm.seatY).toBeCloseTo(0.43, 4);
    expect(armBox.getSize(new THREE.Vector3()).x).toBeLessThan(1.1);
    arm.dispose();

    const singleTray = createFormTray({ slots: 1, title: "INCIDENT REPORT" });
    const multiTray = createFormTray({ slots: 3 });
    assertStandingProp(singleTray);
    assertStandingProp(multiTray);
    assertPbrHygiene(singleTray);
    assertPbrHygiene(multiTray);

    const filledCase = createBookcase({ shelves: 4, filled: true });
    const emptyCase = createBookcase({ shelves: 4, filled: false });
    assertStandingProp(filledCase);
    assertStandingProp(emptyCase);
    const filledBooks = filledCase.children.find((c) => c instanceof THREE.InstancedMesh);
    const emptyBooks = emptyCase.children.find((c) => c instanceof THREE.InstancedMesh);
    expect(filledBooks).toBeInstanceOf(THREE.InstancedMesh);
    expect(emptyBooks).toBeUndefined();
  });

  test("fillBookShelf, createReceptionCounter topMaterial, and uncached CanvasTextures dispose safely without touching caller objects", () => {
    const callerGeo = new THREE.BoxGeometry(0.12, 0.2, 0.12);
    const callerMat = new THREE.MeshStandardMaterial({ color: "#68707a", roughness: 0.5 });
    const callerMesh = new THREE.Mesh(callerGeo, callerMat);
    const callerGroup = new THREE.Group();
    callerGroup.add(callerMesh);
    let callerGeoDisposed = false;
    let callerMatDisposed = false;
    callerGeo.addEventListener("dispose", () => {
      callerGeoDisposed = true;
    });
    callerMat.addEventListener("dispose", () => {
      callerMatDisposed = true;
    });

    const shelf = fillBookShelf({ items: [{ books: 3 }, { object: callerGroup }] });
    shelf.dispose();
    expect(callerGeoDisposed).toBe(false);
    expect(callerMatDisposed).toBe(false);
    callerGeo.dispose();
    callerMat.dispose();

    const callerTopMat = new THREE.MeshStandardMaterial({ color: "#8a6844", roughness: 0.45 });
    let topMatDisposed = false;
    callerTopMat.addEventListener("dispose", () => {
      topMatDisposed = true;
    });
    const counter = createReceptionCounter({ topMaterial: callerTopMat, overheadSigns: true });
    counter.dispose();
    expect(topMatDisposed).toBe(false);
    callerTopMat.dispose();

    const propRoot = new THREE.Group();
    propRoot.add(
      createTrophy(),
      createTableSign(),
      createAreaMap(),
      createHandSanitizer(),
      createDoorMat(),
      createFormTray(),
    );
    const ownedFound = new Set<THREE.Texture>();
    const disposedTex = new Set<THREE.Texture>();
    propRoot.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial && m.map?.userData?.owned === true) {
          ownedFound.add(m.map);
          m.map.addEventListener("dispose", () => {
            disposedTex.add(m.map!);
          });
        }
      }
    });
    expect(ownedFound.size).toBeGreaterThanOrEqual(6);
    disposeObject3D(propRoot);
    expect(disposedTex.size).toBe(ownedFound.size);
  });
});
