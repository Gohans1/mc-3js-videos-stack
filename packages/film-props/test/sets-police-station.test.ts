import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { clearMaterialCache } from "../src/materials";
import {
  POLICE_STATION_ASSETS,
  createPoliceStationSet,
} from "../src/sets/police-station";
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

describe("createPoliceStationSet", () => {
  test("builds locale-neutral standalone set with desk grid, counter, non-overlapping props, waiting zone, and exterior", () => {
    const station = createPoliceStationSet({ deskRows: 2, deskCols: 4, storeys: 4, seed: 3 });
    station.group.updateMatrixWorld(true);
    assertNoNaNs(station.group);

    expect(station.bounds.max.y).toBeGreaterThan(10);
    expect(station.deskSeats.length).toBe(8);
    expect(station.giSpec.floorY).toBe(0);
    expect(station.giSpec.ceilingY).toBeGreaterThan(2.6);
    expect(station.giSpec.spacing).toBeGreaterThan(0);
    expect(Number.isFinite(station.giSpec.probePos.x)).toBe(true);
    expect(station.recommendedLights.length).toBeGreaterThanOrEqual(3);

    for (const anchor of Object.values(station.anchors) as SetAnchor[]) {
      expect(Number.isFinite(anchor.yaw)).toBe(true);
      expect(station.bounds.containsPoint(anchor.pos)).toBe(true);
    }

    const jpRegex = /[\u3040-\u30ff\u4e00-\u9faf]/;
    const jpViolations: string[] = [];
    station.group.traverse((obj) => {
      if (jpRegex.test(obj.name)) jpViolations.push(obj.name);
    });
    expect(jpViolations).toEqual([]);
    expect(POLICE_STATION_ASSETS.some((a) => a.id === "polyhaven:metal_office_desk")).toBe(true);
    expect(POLICE_STATION_ASSETS.some((a) => a.id === "sketchfab:07bc7b73bf4541d1bb4683af771bf2f2")).toBe(true);

    const trays = station.parts.counterClutter.children.filter((c) => c.name === "FormTray");
    expect(trays.length).toBe(3);
    const primaryTray = trays[1]!;
    station.jolt(0);
    const trayRestY = primaryTray.position.y;
    station.jolt(0.06);
    expect(primaryTray.position.y).toBeGreaterThan(trayRestY);
    station.jolt(0);
    expect(primaryTray.position.y).toBeCloseTo(trayRestY, 5);

    const counterBodyBoxes: THREE.Box3[] = [];
    station.parts.counter.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const b = new THREE.Box3().setFromObject(obj);
      if (b.min.y >= 0.08 && b.min.y <= 0.15 && b.max.y >= 0.9 && b.max.y <= 1.05) counterBodyBoxes.push(b);
    });
    expect(counterBodyBoxes.length).toBeGreaterThan(0);
    const bodyFrontZ = Math.max(...counterBodyBoxes.map((b) => b.max.z));
    const notices = station.parts.counterClutter.children.filter((c) => c.name === "Poster");
    expect(notices.length).toBe(6);
    for (const notice of notices) {
      expect(Math.abs(new THREE.Box3().setFromObject(notice).min.z - bodyFrontZ)).toBeLessThanOrEqual(0.012);
    }

    assertNonEmptyNamed(station.parts.waitingZone, ["WestPosterBoard", "EastPosterBoard", "LobbyPlant", "WritingDesk"]);
    assertDisjointBoxes([
      { name: "ReceptionCounter", obj: station.parts.counter },
      ...station.parts.waitingZone.children.filter((c) => c.name && c.name !== "DoorMat").map((obj, i) => ({ name: obj.name || `wait${i}`, obj })),
    ]);

    const backWallNames = ["Whiteboard", "WallCalendar", "StationClock", "CorkBoard", "AreaMap", "WallTV", "BackWallCrest"] as const;
    assertNonEmptyNamed(station.parts.backWall, backWallNames);
    assertDisjointBoxes(backWallNames.map((name) => ({ name, obj: station.parts.backWall.getObjectByName(name)! })));

    const deskChildren = station.parts.desks.children;
    let cursor = 0;
    const backRowChairs: THREE.Object3D[] = [];
    for (let idx = 0; idx < 8; idx++) {
      const count = idx % 2 === 0 ? 10 : 9;
      const slice = deskChildren.slice(cursor, cursor + count);
      cursor += count;
      expect(slice.length).toBe(count);
      if (idx < 4) backRowChairs.push(slice[1]!);
      assertDisjointBoxes(slice.slice(2).map((obj, k) => ({ name: `desk${idx}:${obj.name || k}`, obj })));
    }
    const cabinets = station.parts.backWall.children.filter((c) => c.name.startsWith("BinderCabinet"));
    expect(cabinets.length).toBeGreaterThan(0);
    assertSetsDisjoint(backRowChairs, cabinets);

    assertNonEmptyNamed(station.parts.exterior, ["MastFlag", "UpperStoreys", "ExteriorNoticeBoard", "NamePillar", "EntrancePlant0", "EntrancePlant1", "EntrancePlant2"]);
    assertDisjointBoxes(
      station.parts.exterior.children
        .filter((c) => ["ExteriorNoticeBoard", "AFrameSign", "NamePillar", "MastFlag"].includes(c.name) || c.name.startsWith("PlanterBox") || c.name.startsWith("EntrancePlant"))
        .map((obj) => ({ name: obj.name, obj })),
    );

    const globeL = station.parts.exterior.getObjectByName("PoliceRedGlobeL")!;
    const globeR = station.parts.exterior.getObjectByName("PoliceRedGlobeR")!;
    const maxEmissive = (obj: THREE.Object3D): number => {
      let maxVal = 0;
      obj.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (m && "emissiveIntensity" in m) maxVal = Math.max(maxVal, Number((m as THREE.MeshStandardMaterial).emissiveIntensity));
        }
      });
      return maxVal;
    };
    const sumExtNonGlobeEmissive = (): number => {
      let total = 0;
      station.parts.exterior.traverse((child) => {
        let cur: THREE.Object3D | null = child;
        while (cur) {
          if (cur === globeL || cur === globeR) return;
          cur = cur.parent;
        }
        if (!(child instanceof THREE.Mesh)) return;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (m && "emissiveIntensity" in m) total += Number((m as THREE.MeshStandardMaterial).emissiveIntensity);
        }
      });
      return total;
    };
    station.setDaylight(0);
    const nightExt = sumExtNonGlobeEmissive();
    station.setDaylight(1);
    expect(maxEmissive(globeL)).toBeGreaterThanOrEqual(1.5);
    expect(maxEmissive(globeR)).toBeGreaterThanOrEqual(1.5);
    expect(sumExtNonGlobeEmissive()).toBeLessThan(nightExt);

    const stPivots = station.parts.backWall.getObjectByName("StationClock")!.children.filter((c) => c instanceof THREE.Group);
    station.update(12.5);
    const stA = stPivots.map((p) => p.rotation.z);
    station.update(0);
    station.update(12.5);
    expect(stPivots.map((p) => p.rotation.z)).toEqual(stA);
    station.dispose();
  });

  test("compact dimensions (8.5x8.0x2.7 and 10x9x2.7) clamp desk rows, clear WallTV/EastPosterBoard and canopy/upper storeys, and separate props with zero collisions", () => {
    for (const [w, d] of [[8.5, 8.0], [10, 9]] as const) {
      const compact = createPoliceStationSet({ width: w, depth: d, height: 2.7, deskRows: 2, deskCols: 4, seed: 4 });
      compact.group.updateMatrixWorld(true);
      assertNoNaNs(compact.group);
      expect(compact.deskSeats.length).toBe(4);
      for (const anchor of Object.values(compact.anchors) as SetAnchor[]) {
        expect(compact.bounds.containsPoint(anchor.pos)).toBe(true);
      }

      const wallTv = compact.parts.waitingZone.getObjectByName("WallTV")!;
      expect(new THREE.Box3().setFromObject(wallTv).max.y).toBeLessThanOrEqual(2.7);
      const upper = compact.parts.exterior.getObjectByName("UpperStoreys")!;
      const upperBox = new THREE.Box3().setFromObject(upper);
      for (const child of compact.parts.exterior.children) {
        if (child === upper || !(child instanceof THREE.Mesh)) continue;
        const b = new THREE.Box3().setFromObject(child);
        if (b.min.y > 2.0 && b.max.z > d * 0.5 + 1.0 && b.max.x - b.min.x > 2.0) {
          expect(b.max.y).toBeLessThanOrEqual(upperBox.min.y);
        }
      }

      const desks = compact.parts.desks.children.filter((c) => c.name.startsWith("OfficerDesk"));
      const chairs = compact.parts.desks.children.filter((c) => c.name.startsWith("OfficerChair"));
      assertDisjointBoxes([...desks, ...chairs].map((obj) => ({ name: obj.name, obj })));
      assertDisjointBoxes([
        { name: "ReceptionCounter", obj: compact.parts.counter },
        ...compact.parts.waitingZone.children.filter((c) => c.name && c.name !== "DoorMat").map((obj, i) => ({ name: obj.name || `wait${i}`, obj })),
      ]);
      assertDisjointBoxes(
        compact.parts.exterior.children
          .filter((c) => ["ExteriorNoticeBoard", "AFrameSign", "NamePillar", "MastFlag"].includes(c.name) || c.name.startsWith("PlanterBox") || c.name.startsWith("EntrancePlant"))
          .map((obj) => ({ name: obj.name, obj })),
      );
      const narrowCabs = compact.parts.backWall.children.filter((c) => c.name.startsWith("BinderCabinet"));
      assertSetsDisjoint(narrowCabs, [compact.parts.backWall.getObjectByName("Whiteboard")!, compact.parts.backWall.getObjectByName("AreaMap")!]);
      compact.dispose();
    }

    const oneDesk = createPoliceStationSet({ deskRows: 1, deskCols: 1, exterior: false, seed: 2 });
    expect(oneDesk.deskSeats.length).toBe(1);
    const oneOwned = collectOwnedTextures(oneDesk.group);
    const oneDisposed = new Set<THREE.Texture>();
    for (const tex of oneOwned) tex.addEventListener("dispose", () => oneDisposed.add(tex));
    oneDesk.dispose();
    expect(oneDisposed.size).toBe(oneOwned.length);
  });

  test("supports exterior:false, recordScreen texture, and officerDesk/beamSeats GLB slots without mutating caller templates", () => {
    const { template, origPos, isDisposed } = makeSyntheticModel();
    const recordScreen = new THREE.DataTexture(new Uint8Array([40, 120, 200, 255]), 1, 1);
    recordScreen.needsUpdate = true;

    const station = createPoliceStationSet({
      deskRows: 1,
      deskCols: 2,
      exterior: false,
      seed: 6,
      textures: { recordScreen },
      models: { officerDesk: template, beamSeats: template },
    });
    expect(station.deskSeats.length).toBe(2);
    expect(station.parts.exterior.children.length).toBe(0);
    expect(template.position.equals(origPos)).toBe(true);

    let foundRecordTex = false;
    station.parts.desks.getObjectByName("OfficerPC0")!.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && ((m as THREE.MeshStandardMaterial).map === recordScreen || (m as THREE.MeshStandardMaterial).emissiveMap === recordScreen)) {
          foundRecordTex = true;
        }
      }
    });
    expect(foundRecordTex).toBe(true);
    station.dispose();
    expect(isDisposed()).toBe(false);
    recordScreen.dispose();
  });

  test("supports patrolCar and doorPlant GLB slots without mutating caller templates", () => {
    const carModel = makeSyntheticModel();
    const withCar = createPoliceStationSet({
      deskRows: 1,
      deskCols: 2,
      seed: 8,
      models: { patrolCar: carModel.template, doorPlant: carModel.template },
    });
    withCar.group.updateMatrixWorld(true);
    assertNonEmptyNamed(withCar.parts.exterior, ["PatrolCar", "EntrancePlant0"]);
    withCar.dispose();
    expect(carModel.isDisposed()).toBe(false);
  });

  test("cold-cache build meets tightened texture budget, StationClock rolls monotonically at t=60, and dispose spares caller surfaces while freeing owned CanvasTextures", () => {
    const disposedPoliceSurfaces = new Set<string>();
    const makeSurf = (name: string, color: number): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial({ color });
      m.addEventListener("dispose", () => disposedPoliceSurfaces.add(name));
      return m;
    };
    const policeSurfaces = {
      lobbyFloor: makeSurf("lobbyFloor", 0x9aa0a6),
      plaster: makeSurf("plaster", 0xd2d0c8),
      granite: makeSurf("granite", 0x5c6066),
      woodTop: makeSurf("woodTop", 0x6e4f34),
    };

    clearMaterialCache();
    const station = createPoliceStationSet({ seed: 13, deskRows: 2, deskCols: 4, surfaces: policeSurfaces });
    const polBudget = measureTextureBudget(station.group);
    expect(polBudget.count).toBeLessThanOrEqual(280);
    expect(polBudget.pixels).toBeLessThanOrEqual(8_500_000);

    const stPivots = station.parts.backWall.getObjectByName("StationClock")!.children.filter((c) => c instanceof THREE.Group);
    expect(stPivots.length).toBe(3);
    const [stHour, stMinute] = stPivots;
    station.update(59.9);
    const stHr59 = stHour!.rotation.z;
    const stMin59 = stMinute!.rotation.z;
    station.update(60.0);
    const stHr60 = stHour!.rotation.z;
    const stMin60 = stMinute!.rotation.z;
    station.update(60.5);
    expect(stMin60).toBeLessThan(stMin59);
    expect(stMinute!.rotation.z).toBeLessThan(stMin60);
    expect(stHr60).toBeLessThan(stHr59);

    const owned = collectOwnedTextures(station.group);
    expect(owned.length).toBeGreaterThanOrEqual(40);
    const disposedOwned = new Set<THREE.Texture>();
    for (const tex of owned) tex.addEventListener("dispose", () => disposedOwned.add(tex));
    station.dispose();
    expect(disposedOwned.size).toBe(owned.length);
    expect(disposedPoliceSurfaces.size).toBe(0);
    for (const mat of Object.values(policeSurfaces)) mat.dispose();
  });
});
