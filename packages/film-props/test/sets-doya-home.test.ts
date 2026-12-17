import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { clearMaterialCache } from "../src/materials";
import {
  APARTMENT_ROOM_ASSETS,
  TENEMENT_CORRIDOR_ASSETS,
  createApartmentRoomSet,
  createTenementCorridorSet,
} from "../src/sets/index";

function assertFiniteBox(box: THREE.Box3): void {
  expect(box.isEmpty()).toBe(false);
  expect(Number.isFinite(box.min.x) && Number.isFinite(box.max.x)).toBe(true);
  expect(Number.isFinite(box.min.y) && Number.isFinite(box.max.y)).toBe(true);
  expect(Number.isFinite(box.min.z) && Number.isFinite(box.max.z)).toBe(true);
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

describe("film-props/sets/tenement-corridor", () => {
  test("builds parameterized roomsPerSide and style standalone with anchors inside bounds", () => {
    clearMaterialCache();
    const tatamiSet = createTenementCorridorSet({ roomsPerSide: 3, style: "tatami", seed: 7 });
    assertFiniteBox(tatamiSet.bounds);
    expect(tatamiSet.roomCenters).toHaveLength(6);
    expect(tatamiSet.giSpec?.floorY).toBe(0);
    expect(tatamiSet.giSpec?.ceilingY).toBeGreaterThan(2.0);
    expect(tatamiSet.giSpec?.probePos).toBeDefined();
    expect(tatamiSet.giSpec?.spacing).toBeGreaterThan(0);
    expect(tatamiSet.recommendedLights?.length).toBeGreaterThan(0);
    expect(TENEMENT_CORRIDOR_ASSETS.length).toBeGreaterThan(0);
    expect(TENEMENT_CORRIDOR_ASSETS.some((a) => a.id === "sketchfab:footwear_pair")).toBe(false);

    for (const anchor of Object.values(tatamiSet.anchors)) {
      expect(tatamiSet.bounds.containsPoint(anchor.pos)).toBe(true);
    }
    for (const center of tatamiSet.roomCenters) {
      expect(tatamiSet.bounds.containsPoint(center)).toBe(true);
    }

    const r0 = tatamiSet.room(0);
    const r1 = tatamiSet.room(1);
    const r2 = tatamiSet.room(2);
    expect(r0.bounds.containsPoint(tatamiSet.roomCenters[0]!)).toBe(true);
    expect(r0.door).toBeNull();
    expect(r2.door).not.toBeNull();

    const futon0 = r0.group.getObjectByName("Futon");
    const futon1 = r1.group.getObjectByName("Futon");
    expect(futon0).toBeDefined();
    expect(futon1).toBeDefined();
    expect(futon0!.rotation.y).toBeCloseTo(Math.PI * 0.5, 5);
    expect(futon1!.rotation.y).toBeCloseTo(-Math.PI * 0.5, 5);

    tatamiSet.update?.(0.5);
    tatamiSet.setDaylight?.(0.1);
    tatamiSet.setDaylight?.(1.0);
    assertPbrHygiene(tatamiSet.group);
    tatamiSet.dispose();

    const woodSet = createTenementCorridorSet({ roomsPerSide: 2, style: "wood", seed: 11 });
    expect(woodSet.roomCenters).toHaveLength(4);
    assertFiniteBox(woodSet.bounds);
    woodSet.dispose();
  });

  test("supports dressRoom hook, custom GLB slots without mutating templates, and excludes banned Easter eggs", () => {
    const dressedIndices: number[] = [];
    const customTv = new THREE.Group();
    customTv.name = "CustomCrtTemplate";
    customTv.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: "#44484e" })));
    customTv.position.set(2, 3, 4);
    const tvPosBefore = customTv.position.clone();

    const set = createTenementCorridorSet({
      roomsPerSide: 2,
      dndRooms: [1],
      tvRooms: [0, 2],
      models: { crtTv: customTv },
      dressRoom: (idx, roomGroup) => {
        dressedIndices.push(idx);
        const marker = new THREE.Object3D();
        marker.name = `CustomDress_${idx}`;
        roomGroup.add(marker);
      },
    });

    expect(dressedIndices).toEqual([0, 1, 2, 3]);
    expect(customTv.position.equals(tvPosBefore)).toBe(true);
    expect(set.group.getObjectByName("CustomDress_0")).toBeDefined();
    expect(set.group.getObjectByName("DoNotDisturbSign")).toBeDefined();

    const bannedNames = ["gta6", "fortnite", "roblox", "kim", "gao-1", "gao-2", "dance"];
    set.group.traverse((obj) => {
      const lower = obj.name.toLowerCase();
      for (const word of bannedNames) {
        expect(lower).not.toContain(word);
      }
    });

    set.dispose();
  });

  test("places corridorWall material on corridor-facing side of both left and right hall walls", () => {
    const corridorMat = new THREE.MeshStandardMaterial({ name: "TestCorridorMat", color: "#90887c" });
    const roomMat = new THREE.MeshStandardMaterial({ name: "TestRoomMat", color: "#b6aa96" });
    const set = createTenementCorridorSet({
      roomsPerSide: 1,
      surfaces: { corridorWall: corridorMat, roomWall: roomMat },
    });
    set.group.updateMatrixWorld(true);

    const wallMeshes: { mesh: THREE.Mesh; centerX: number; worldZ: THREE.Vector3 }[] = [];
    set.parts.walls.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !Array.isArray(o.material)) return;
      if (!o.material.includes(corridorMat) || !o.material.includes(roomMat)) return;
      const center = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
      const q = o.getWorldQuaternion(new THREE.Quaternion());
      wallMeshes.push({ mesh: o, centerX: center.x, worldZ: new THREE.Vector3(0, 0, 1).applyQuaternion(q) });
    });

    const leftWall = wallMeshes.find((w) => w.centerX < 0);
    const rightWall = wallMeshes.find((w) => w.centerX > 0);
    expect(leftWall).toBeDefined();
    expect(rightWall).toBeDefined();

    for (const sideWall of [leftWall!, rightWall!]) {
      const mats = sideWall.mesh.material as THREE.Material[];
      const toCenterSign = Math.sign(-sideWall.centerX);
      const outerFacesCorridor = sideWall.worldZ.x * toCenterSign > 0.9;
      expect(outerFacesCorridor).toBe(true);
      expect(mats[4]).toBe(corridorMat);
      expect(mats[5]).toBe(roomMat);
    }

    set.dispose();
    corridorMat.dispose();
    roomMat.dispose();
  });

  test("preserves caller surfaces while disposing room-owned materials and tatami textures", () => {
    const callerCorridor = new THREE.MeshStandardMaterial({ color: "#68523d" });
    const callerRoomFloor = new THREE.MeshStandardMaterial({ color: "#7c7252" });
    let callerCorridorDisposed = false;
    let callerRoomFloorDisposed = false;
    callerCorridor.addEventListener("dispose", () => {
      callerCorridorDisposed = true;
    });
    callerRoomFloor.addEventListener("dispose", () => {
      callerRoomFloorDisposed = true;
    });

    const withSurfaces = createTenementCorridorSet({
      roomsPerSide: 1,
      surfaces: { corridorFloor: callerCorridor, roomFloor: callerRoomFloor },
    });
    withSurfaces.dispose();
    expect(callerCorridorDisposed).toBe(false);
    expect(callerRoomFloorDisposed).toBe(false);
    callerCorridor.dispose();
    callerRoomFloor.dispose();

    const tatamiDefault = createTenementCorridorSet({ roomsPerSide: 1, style: "tatami", seed: 14 });
    let disposedTatamiMat = 0;
    let disposedTatamiTex = 0;
    let disposedWallMat = 0;
    tatamiDefault.parts.furniture.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.map?.userData?.owned) {
        o.material.addEventListener("dispose", () => {
          disposedTatamiMat++;
        });
        o.material.map.addEventListener("dispose", () => {
          disposedTatamiTex++;
        });
      }
    });
    const firstWall = tatamiDefault.parts.walls.children.find((c): c is THREE.Mesh => c instanceof THREE.Mesh);
    if (firstWall?.material instanceof THREE.Material) {
      firstWall.material.addEventListener("dispose", () => {
        disposedWallMat++;
      });
    }
    tatamiDefault.dispose();
    expect(disposedTatamiMat).toBeGreaterThan(0);
    expect(disposedTatamiTex).toBeGreaterThan(0);
    expect(disposedWallMat).toBeGreaterThan(0);
  });

  test("keeps futons inside room walls and disjoint from TV table props even at compact clamped sizes", () => {
    const compact = createTenementCorridorSet({
      roomsPerSide: 2,
      roomWidth: 1.4,
      roomDepth: 1.8,
      hallHalfWidth: 0.5,
      ceilingHeight: 2.1,
      tvRooms: [0, 1],
      seed: 7,
    });
    compact.group.updateMatrixWorld(true);
    const padBox = new THREE.Box3().setFromObject(compact.parts.corridorFloor);

    for (let i = 0; i < 4; i++) {
      const entry = compact.room(i);
      const futon = entry.group.getObjectByName("Futon") ?? entry.group.getObjectByName("FoldedFuton");
      expect(futon).toBeDefined();
      const futonBox = new THREE.Box3().setFromObject(futon!);
      expect(futonBox.min.x).toBeGreaterThan(padBox.min.x + 0.01);
      expect(futonBox.max.x).toBeLessThan(padBox.max.x - 0.01);

      for (const propName of ["LowTable", "CrtTv", "CupNoodle"] as const) {
        const prop = entry.group.getObjectByName(propName);
        if (prop) {
          expect(futonBox.intersectsBox(new THREE.Box3().setFromObject(prop))).toBe(false);
        }
      }
    }
    compact.dispose();
  });
});

describe("film-props/sets/apartment-room", () => {
  test("builds modern style standalone with grounded bounds, anchors, and omits empty studyDesk", () => {
    clearMaterialCache();
    const modern = createApartmentRoomSet({ style: "modern", seed: 3 });
    assertFiniteBox(modern.bounds);
    expect(Math.abs(modern.bounds.min.y)).toBeLessThan(0.3);
    expect(modern.giSpec?.floorY).toBe(0);
    expect(modern.parts.doorPivot).toBeDefined();
    expect(APARTMENT_ROOM_ASSETS.length).toBeGreaterThan(0);

    for (const anchor of Object.values(modern.anchors)) {
      expect(modern.bounds.containsPoint(anchor.pos)).toBe(true);
    }

    expect(modern.group.getObjectByName("ApartmentStudyDesk")).toBeUndefined();

    modern.setDaylight?.(0);
    modern.setDaylight?.(1);
    assertPbrHygiene(modern.group);
    modern.dispose();
  });

  test("builds tatami style standalone with grounded bounds, closet, hallStub, studyDesk, and independent doorPivot", () => {
    const tatami = createApartmentRoomSet({
      style: "tatami",
      doorStyle: "closed",
      closet: true,
      hallStub: true,
      studyDesk: true,
      seed: 5,
    });
    assertFiniteBox(tatami.bounds);
    expect(tatami.bounds.min.y).toBeGreaterThanOrEqual(0);
    expect(tatami.anchors.tableSeat.seatY).toBeGreaterThan(0.05);
    expect(tatami.giSpec?.probePos).toBeDefined();
    expect(tatami.recommendedLights?.length).toBeGreaterThanOrEqual(3);
    expect(tatami.parts.hallStub.children.length).toBeGreaterThan(0);
    expect(tatami.parts.studyDesk.children.length).toBeGreaterThan(0);

    const compact = createApartmentRoomSet({
      width: 2.6,
      depth: 2.6,
      style: "tatami",
      closet: true,
      studyDesk: true,
      seed: 9,
    });
    const kotatsuBox = new THREE.Box3().setFromObject(compact.parts.table);
    const deskBox = new THREE.Box3().setFromObject(compact.parts.studyDesk);
    expect(kotatsuBox.intersectsBox(deskBox)).toBe(false);
    const closetDoor = compact.parts.closet.getObjectByName("SlidingDoor");
    expect(closetDoor).toBeDefined();
    const doorBox = new THREE.Box3().setFromObject(closetDoor!);
    const blockingSkirts = compact.parts.walls.children.filter((c) => {
      if (!(c instanceof THREE.Mesh)) return false;
      const b = new THREE.Box3().setFromObject(c);
      return (
        b.max.y <= 0.08 &&
        b.min.z > 1.25 &&
        b.max.x > doorBox.min.x + 0.06 &&
        b.min.x < doorBox.max.x - 0.06
      );
    });
    expect(blockingSkirts.length).toBe(0);
    compact.dispose();

    const wallsBefore = new THREE.Box3().setFromObject(tatami.parts.walls);
    tatami.parts.doorPivot.rotation.x = Math.PI * 0.5 - 0.035;
    const wallsAfter = new THREE.Box3().setFromObject(tatami.parts.walls);
    expect(wallsAfter.min.distanceTo(wallsBefore.min)).toBeLessThan(1e-5);
    expect(wallsAfter.max.distanceTo(wallsBefore.max)).toBeLessThan(1e-5);

    assertPbrHygiene(tatami.group);
    tatami.dispose();
  });

  test("drives deterministic seek-independent paperBurst trajectories in update(t)", () => {
    const room = createApartmentRoomSet({
      style: "tatami",
      paperBurst: { count: 4, seed: 12, start: 1.0 },
    });

    expect(room.papers.length).toBe(4);
    room.update?.(0.5);
    const prePositions = room.papers.map((p) => p.position.toArray());

    room.update?.(1.55);
    const midPositions = room.papers.map((p) => p.position.toArray());
    expect(midPositions).not.toEqual(prePositions);

    room.update?.(4.0);
    const floorBox = new THREE.Box3().setFromObject(room.parts.floor);
    const landedPositions = room.papers.map((p) => p.position.toArray());
    for (const pos of landedPositions) {
      expect(pos[1]).toBeGreaterThan(floorBox.max.y);
      expect(pos[1]).toBeLessThan(0.04);
    }

    room.update?.(0.2);
    expect(room.papers.map((p) => p.position.toArray())).toEqual(prePositions);
    room.update?.(1.55);
    expect(room.papers.map((p) => p.position.toArray())).toEqual(midPositions);

    room.dispose();
  });

  test("mounts optional GLB slots without mutating caller templates", () => {
    const chairTemplate = new THREE.Group();
    chairTemplate.name = "ChairGlb";
    chairTemplate.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.0, 0.5), new THREE.MeshStandardMaterial({ color: "#68523d" })));
    chairTemplate.position.set(-5, 2, 1);
    const origPos = chairTemplate.position.clone();

    const room = createApartmentRoomSet({
      style: "modern",
      models: { chair: chairTemplate },
    });

    expect(chairTemplate.position.equals(origPos)).toBe(true);
    expect(chairTemplate.parent).toBeNull();
    room.dispose();
  });

  test("seals EastWall flush at hw with inward-facing WindowPane, preserves caller surfaces, disposes owned resources, and rolls clock smoothly", () => {
    const callerFloor = new THREE.MeshStandardMaterial({ color: "#78583e" });
    const callerWalls = new THREE.MeshStandardMaterial({ color: "#b8b2a6" });
    const callerTex = new THREE.DataTexture(new Uint8Array([140, 130, 120, 255]), 1, 1);
    let callerFloorDisposed = false;
    let callerWallsDisposed = false;
    let callerTexDisposed = false;
    callerFloor.addEventListener("dispose", () => {
      callerFloorDisposed = true;
    });
    callerWalls.addEventListener("dispose", () => {
      callerWallsDisposed = true;
    });
    callerTex.addEventListener("dispose", () => {
      callerTexDisposed = true;
    });

    const roomWithSurfaces = createApartmentRoomSet({
      width: 3.6,
      depth: 3.2,
      style: "modern",
      surfaces: { floor: callerFloor, walls: callerWalls },
      textures: { pictureMap: callerTex },
    });

    roomWithSurfaces.group.updateMatrixWorld(true);
    const hw = 1.8;
    const eastWall = roomWithSurfaces.parts.walls.children[2]!;
    const eastBox = new THREE.Box3().setFromObject(eastWall);
    expect(eastBox.min.x).toBeCloseTo(hw, 3);
    expect(eastBox.max.x).toBeCloseTo(hw + 0.1, 3);

    const winPane = roomWithSurfaces.parts.walls.children.find(
      (c): c is THREE.Mesh =>
        c instanceof THREE.Mesh &&
        c.material instanceof THREE.Material &&
        c.material.name === "ApartmentWindowGlass",
    );
    expect(winPane).toBeDefined();
    expect((winPane!.material as THREE.Material).side).toBe(THREE.DoubleSide);
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(winPane!.getWorldQuaternion(new THREE.Quaternion()));
    expect(normal.x).toBeLessThan(-0.9);

    const clockPivots = roomWithSurfaces.parts.wallClock.children.filter(
      (c): c is THREE.Group => c instanceof THREE.Group,
    ) as [THREE.Group, THREE.Group, THREE.Group];
    roomWithSurfaces.update?.(59.9);
    const m59 = clockPivots[1].rotation.z;
    const h59 = clockPivots[0].rotation.z;
    roomWithSurfaces.update?.(60.0);
    const m60 = clockPivots[1].rotation.z;
    const h60 = clockPivots[0].rotation.z;
    expect(m60).toBeLessThan(m59);
    expect(h60).toBeLessThan(h59);

    roomWithSurfaces.dispose();
    expect(callerFloorDisposed).toBe(false);
    expect(callerWallsDisposed).toBe(false);
    expect(callerTexDisposed).toBe(false);
    callerFloor.dispose();
    callerWalls.dispose();
    callerTex.dispose();

    const tatamiDefault = createApartmentRoomSet({ style: "tatami", seed: 18 });
    let tatamiMatDisposed = false;
    let tatamiTexDisposed = false;
    let glassMatDisposed = false;
    tatamiDefault.parts.floor.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.map?.userData?.owned) {
        o.material.addEventListener("dispose", () => {
          tatamiMatDisposed = true;
        });
        o.material.map.addEventListener("dispose", () => {
          tatamiTexDisposed = true;
        });
      }
    });
    const tatamiPane = tatamiDefault.parts.walls.children.find(
      (c): c is THREE.Mesh =>
        c instanceof THREE.Mesh &&
        c.material instanceof THREE.Material &&
        c.material.name === "ApartmentWindowGlass",
    );
    (tatamiPane?.material as THREE.Material | undefined)?.addEventListener("dispose", () => {
      glassMatDisposed = true;
    });
    tatamiDefault.dispose();
    expect(tatamiMatDisposed).toBe(true);
    expect(tatamiTexDisposed).toBe(true);
    expect(glassMatDisposed).toBe(true);
  });
});
