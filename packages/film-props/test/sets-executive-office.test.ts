import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { clearMaterialCache } from "../src/materials";
import {
  EXECUTIVE_OFFICE_ASSETS,
  createExecutiveOfficeSet,
} from "../src/sets/executive-office";
import type { SetAnchor } from "../src/sets/types";

function assertNoNaNs(root: THREE.Object3D): void {
  const failures: string[] = [];
  root.traverse((obj) => {
    for (let i = 0; i < obj.matrixWorld.elements.length; i++) {
      if (!Number.isFinite(obj.matrixWorld.elements[i])) {
        failures.push(`${obj.name || obj.type}:mw[${i}]`);
        break;
      }
    }
    if (obj instanceof THREE.Mesh) {
      const pos = obj.geometry.getAttribute("position");
      if (pos instanceof THREE.BufferAttribute && !(pos instanceof THREE.InterleavedBufferAttribute)) {
        for (let i = 0; i < pos.array.length; i++) {
          if (!Number.isFinite(pos.array[i])) {
            failures.push(`${obj.name || obj.type}:pos[${i}]`);
            break;
          }
        }
      }
    }
  });
  expect(failures).toEqual([]);
}

function makeSyntheticModel() {
  let geoDisposed = false;
  let matDisposed = false;
  const geo = new THREE.BoxGeometry(0.5, 2.0, 0.5);
  geo.addEventListener("dispose", () => { geoDisposed = true; });
  const mat = new THREE.MeshStandardMaterial({ color: 0x607080 });
  mat.addEventListener("dispose", () => { matDisposed = true; });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(6, 4, -3);
  const template = new THREE.Group();
  template.position.set(2, 1, -2);
  template.add(mesh);
  return { template, origPos: template.position.clone(), isDisposed: () => geoDisposed || matDisposed };
}

function collectOwnedTextures(root: THREE.Object3D): THREE.Texture[] {
  const found = new Set<THREE.Texture>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      for (const slot of ["map", "emissiveMap"] as const) {
        const tex = (mat as Record<string, unknown>)[slot];
        if (tex instanceof THREE.Texture && tex.userData?.owned === true) found.add(tex);
      }
    }
  });
  return [...found];
}

function measureTextureBudget(root: THREE.Object3D): { count: number; pixels: number } {
  const seen = new Set<THREE.Texture>();
  let pixels = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      for (const slot of ["map", "normalMap", "roughnessMap", "bumpMap", "emissiveMap"] as const) {
        const tex = (mat as Record<string, unknown>)[slot];
        if (!(tex instanceof THREE.Texture) || seen.has(tex)) continue;
        seen.add(tex);
        const img = tex.image as { width?: number; height?: number } | undefined;
        pixels += (img?.width ?? 0) * (img?.height ?? 0);
      }
    }
  });
  return { count: seen.size, pixels };
}

function boxOverlaps(a: THREE.Box3, b: THREE.Box3, tol = 0.002): boolean {
  if (a.isEmpty() || b.isEmpty()) return false;
  return (
    Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x) > tol &&
    Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y) > tol &&
    Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z) > tol
  );
}

function assertDisjointBoxes(items: readonly { name: string; obj: THREE.Object3D }[]): void {
  const boxes = items.map((item) => ({ name: item.name, box: new THREE.Box3().setFromObject(item.obj) }));
  const overlaps: string[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (boxOverlaps(boxes[i]!.box, boxes[j]!.box)) overlaps.push(`${boxes[i]!.name} <-> ${boxes[j]!.name}`);
    }
  }
  expect(overlaps).toEqual([]);
}

function assertSetsDisjoint(setA: readonly THREE.Object3D[], setB: readonly THREE.Object3D[]): void {
  const boxesA = setA.map((obj, i) => ({ name: obj.name || `A${i}`, box: new THREE.Box3().setFromObject(obj) }));
  const boxesB = setB.map((obj, i) => ({ name: obj.name || `B${i}`, box: new THREE.Box3().setFromObject(obj) }));
  const overlaps: string[] = [];
  for (const a of boxesA) {
    for (const b of boxesB) {
      if (boxOverlaps(a.box, b.box)) overlaps.push(`${a.name} <-> ${b.name}`);
    }
  }
  expect(overlaps).toEqual([]);
}

function assertNonEmptyNamed(root: THREE.Object3D, names: readonly string[]): void {
  for (const name of names) {
    const obj = root.getObjectByName(name);
    expect(obj).toBeDefined();
    expect(new THREE.Box3().setFromObject(obj!).isEmpty()).toBe(false);
  }
}

function sumEmissiveIntensity(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat && "emissiveIntensity" in mat) total += Number((mat as THREE.MeshStandardMaterial).emissiveIntensity);
    }
  });
  return total;
}

describe("createExecutiveOfficeSet", () => {
  test("builds standalone zero-GLB executive office with valid bounds, anchors, giSpec, non-overlapping desk/cabinet props, and asset manifest", () => {
    const room = createExecutiveOfficeSet({ seed: 5 });
    room.group.updateMatrixWorld(true);
    assertNoNaNs(room.group);

    expect(room.bounds.min.y).toBeCloseTo(0, 3);
    expect(room.giSpec.floorY).toBe(0);
    expect(room.giSpec.ceilingY).toBeGreaterThan(2.4);
    expect(room.giSpec.spacing).toBeGreaterThan(0);
    expect(Number.isFinite(room.giSpec.probePos.x)).toBe(true);
    expect(Number.isFinite(room.giSpec.probePos.y)).toBe(true);
    expect(Number.isFinite(room.giSpec.probePos.z)).toBe(true);
    expect(room.recommendedLights.length).toBeGreaterThanOrEqual(3);
    for (const light of room.recommendedLights) {
      expect(Number.isFinite(light.pos.x) && Number.isFinite(light.pos.y) && Number.isFinite(light.pos.z)).toBe(true);
      expect(light.intensity).toBeGreaterThan(0);
    }

    for (const anchor of Object.values(room.anchors) as SetAnchor[]) {
      expect(Number.isFinite(anchor.yaw)).toBe(true);
      expect(room.bounds.containsPoint(anchor.pos)).toBe(true);
    }
    expect(room.anchors.bossSeat.seatY).toBeGreaterThan(0.35);
    expect(room.anchors.sofaSeat.seatY).toBeGreaterThan(0.35);
    expect(room.anchors.deskTop.pos.y).toBeCloseTo(0.76, 2);

    expect(Object.keys(room.parts).length).toBeGreaterThanOrEqual(12);
    assertNonEmptyNamed(room.group, ["DeskLamp", "FloorLamp", "LoungeArmchair0", "LoungeArmchair1", "FilingCabinet0", "Poster"]);
    assertDisjointBoxes(room.parts.deskProps.children.map((obj, idx) => ({ name: obj.name || `deskProp${idx}`, obj })));
    assertSetsDisjoint(room.parts.plants.children, room.parts.cabinets.children);

    expect(EXECUTIVE_OFFICE_ASSETS.length).toBeGreaterThanOrEqual(12);
    expect(EXECUTIVE_OFFICE_ASSETS.some((a) => a.id.includes("5540183da1c7452f810f8de33734879a"))).toBe(false);
    expect(EXECUTIVE_OFFICE_ASSETS.some((a) => a.id === "polyhaven:potted_plant_01" && a.license === "CC0 1.0")).toBe(true);

    room.dispose();
    room.dispose();
  });

  test("compact minimum dimensions (5.5x4.8x2.5) clear window mullions, Whiteboard/WallClock, cabinets, and desk/lounge furniture with zero collisions", () => {
    const narrow = createExecutiveOfficeSet({ seed: 5, width: 5.5, depth: 4.8, height: 2.5 });
    narrow.group.updateMatrixWorld(true);
    assertNoNaNs(narrow.group);
    const wbObj = narrow.group.getObjectByName("Whiteboard")!;
    const clockObj = narrow.group.getObjectByName("WallClock")!;
    const wbBox = new THREE.Box3().setFromObject(wbObj);
    const clockBox = new THREE.Box3().setFromObject(clockObj);
    expect(wbBox.max.x).toBeLessThan(-0.77);
    expect(clockBox.max.x).toBeLessThan(-0.77);
    expect(clockBox.max.y).toBeLessThanOrEqual(2.5);
    assertDisjointBoxes([
      { name: "Whiteboard", obj: wbObj },
      { name: "WallClock", obj: clockObj },
    ]);
    expect(new THREE.Box3().setFromObject(narrow.group.getObjectByName("AreaMap")!).min.x).toBeGreaterThan(0.77);

    const loungeFloor = narrow.parts.lounge.children.filter((c) => c.name !== "TeaSet" && c.name !== "TissueBox");
    const filingCabs = narrow.parts.cabinets.children.filter((c) => c.name.startsWith("FilingCabinet"));
    assertDisjointBoxes([
      { name: "ExecutiveDesk", obj: narrow.parts.desk },
      ...loungeFloor.map((obj, idx) => ({ name: obj.name || `lounge${idx}`, obj })),
      ...narrow.parts.plants.children.map((obj, idx) => ({ name: obj.name || `plant${idx}`, obj })),
      ...filingCabs.map((obj, idx) => ({ name: obj.name || `cab${idx}`, obj })),
      ...narrow.parts.bookcases.children.map((obj, idx) => ({ name: obj.name || `bookcase${idx}`, obj })),
    ]);
    assertSetsDisjoint(narrow.parts.plants.children, narrow.parts.cabinets.children);
    assertDisjointBoxes(narrow.parts.deskProps.children.map((obj, idx) => ({ name: obj.name || `deskProp${idx}`, obj })));
    narrow.dispose();
  });

  test("supports jolt(elapsed), ringBell, setDaylight, setDoorOpen, setFrontGlassOpacity, update(t), and desk/plant/books GLB slots without mutating caller templates", () => {
    const { template, origPos, isDisposed } = makeSyntheticModel();
    const room = createExecutiveOfficeSet({ seed: 7, models: { desk: template, plant: template, books: template } });
    expect(template.position.equals(origPos)).toBe(true);
    expect(room.parts.deskProps.getObjectByName("DeskLamp")).toBeDefined();
    expect(room.parts.deskProps.getObjectByName("DeskBooks")).toBeDefined();
    expect(room.parts.lounge.getObjectByName("FloorLamp")).toBeDefined();

    const lamp = room.parts.deskProps.getObjectByName("DeskLamp")!;
    const books = room.parts.deskProps.getObjectByName("DeskBooks")!;
    const firstProp = room.parts.deskProps.children[0]!;
    room.jolt(0);
    const restLampY = lamp.position.y;
    const restBooksY = books.position.y;
    const restPropY = firstProp.position.y;
    room.jolt(0.08);
    expect(lamp.position.y).toBeGreaterThan(restLampY);
    expect(books.position.y).toBeGreaterThan(restBooksY);
    expect(firstProp.position.y).toBeGreaterThan(restPropY);
    room.jolt(0);
    expect(lamp.position.y).toBeCloseTo(restLampY, 5);
    expect(books.position.y).toBeCloseTo(restBooksY, 5);
    room.jolt(2.0);
    expect(lamp.position.y).toBeCloseTo(restLampY, 5);

    room.ringBell(0.05);
    const doorPivot = room.group.getObjectByName("HingedDoorLeafPivot")!;
    room.setDoorOpen(0.85);
    expect(doorPivot.rotation.y).toBeCloseTo(0.85, 3);
    room.setDoorOpen(0);
    expect(doorPivot.rotation.y).toBeCloseTo(0, 3);

    const glassCandidates: THREE.Mesh[] = [];
    room.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material;
      if ((mat instanceof THREE.MeshPhysicalMaterial || mat instanceof THREE.MeshStandardMaterial) && mat.transparent && mat.opacity > 0.05 && mat.opacity < 0.6) {
        glassCandidates.push(obj);
      }
    });
    room.setFrontGlassOpacity(0);
    const hiddenPanes = glassCandidates.filter((m) => !m.visible);
    expect(hiddenPanes.length).toBeGreaterThan(0);
    room.setFrontGlassOpacity(0.2);
    for (const pane of hiddenPanes) {
      expect(pane.visible).toBe(true);
      expect((pane.material as THREE.Material).opacity).toBeCloseTo(0.2, 3);
    }

    room.setDaylight(0);
    const nightEmissive = sumEmissiveIntensity(room.parts.lounge);
    room.setDaylight(1);
    expect(nightEmissive).toBeGreaterThan(sumEmissiveIntensity(room.parts.lounge));

    const clock = room.group.getObjectByName("WallClock")!;
    const pivots = clock.children.filter((c) => c instanceof THREE.Group);
    room.update(15.25);
    const rotA = pivots.map((p) => p.rotation.z);
    room.update(0);
    room.update(15.25);
    expect(pivots.map((p) => p.rotation.z)).toEqual(rotA);
    room.dispose();
    expect(isDisposed()).toBe(false);
  });

  test("custom GLB deskLamp/floorLamp/armchair slots stay unmutated and preserve emissive on setDaylight", () => {
    const slotModel = makeSyntheticModel();
    const slotRoom = createExecutiveOfficeSet({
      seed: 9,
      models: { deskLamp: slotModel.template, floorLamp: slotModel.template, armchair: slotModel.template },
    });
    slotRoom.group.updateMatrixWorld(true);
    assertNonEmptyNamed(slotRoom.group, ["DeskLamp", "FloorLamp", "LoungeArmchair0"]);
    slotRoom.dispose();
    expect(slotModel.isDisposed()).toBe(false);

    const lampGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.4, 8);
    let lampMatDisposed = false;
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: "#ffaa44", emissiveIntensity: 1.5 });
    lampMat.addEventListener("dispose", () => { lampMatDisposed = true; });
    const lampTemplate = new THREE.Group();
    lampTemplate.add(new THREE.Mesh(lampGeo, lampMat));
    const lampRoom = createExecutiveOfficeSet({ seed: 13, models: { deskLamp: lampTemplate, floorLamp: lampTemplate } });
    lampRoom.setDaylight(0);
    expect(lampMat.emissiveIntensity).toBe(1.5);
    lampRoom.setDaylight(1);
    expect(lampMat.emissiveIntensity).toBe(1.5);
    lampRoom.dispose();
    expect(lampMatDisposed).toBe(false);
    lampGeo.dispose();
    lampMat.dispose();
  });

  test("cold-cache build meets tightened texture budget, WallClock rolls monotonically at t=60, and dispose spares caller surfaces while freeing owned CanvasTextures", () => {
    const disposedExecSurfaces = new Set<string>();
    const makeSurf = (name: string, color: number): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial({ color });
      m.addEventListener("dispose", () => disposedExecSurfaces.add(name));
      return m;
    };
    const execSurfaces = {
      carpet: makeSurf("carpet", 0x3a3f45),
      grasscloth: makeSurf("grasscloth", 0xb8b0a0),
      walnut: makeSurf("walnut", 0x5c3e26),
      ceiling: makeSurf("ceiling", 0xd0cec8),
    };

    clearMaterialCache();
    const execRoom = createExecutiveOfficeSet({ seed: 11, surfaces: execSurfaces });
    const execBudget = measureTextureBudget(execRoom.group);
    expect(execBudget.count).toBeLessThanOrEqual(240);
    expect(execBudget.pixels).toBeLessThanOrEqual(4_500_000);

    const pivots = execRoom.group.getObjectByName("WallClock")!.children.filter((c) => c instanceof THREE.Group);
    expect(pivots.length).toBe(3);
    const [hourPivot, minutePivot] = pivots;
    execRoom.update(59.9);
    const hr59 = hourPivot!.rotation.z;
    const min59 = minutePivot!.rotation.z;
    execRoom.update(60.0);
    const hr60 = hourPivot!.rotation.z;
    const min60 = minutePivot!.rotation.z;
    execRoom.update(60.5);
    expect(min60).toBeLessThan(min59);
    expect(minutePivot!.rotation.z).toBeLessThan(min60);
    expect(hr60).toBeLessThan(hr59);

    const owned = collectOwnedTextures(execRoom.group);
    expect(owned.length).toBeGreaterThanOrEqual(8);
    const disposedOwned = new Set<THREE.Texture>();
    for (const tex of owned) tex.addEventListener("dispose", () => disposedOwned.add(tex));
    execRoom.dispose();
    expect(disposedOwned.size).toBe(owned.length);
    expect(disposedExecSurfaces.size).toBe(0);
    for (const mat of Object.values(execSurfaces)) mat.dispose();
  });
});
