import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createBanknote, createCashBrick, createPoleBill } from "../src/documents";
import {
  createCeilingLightFixture,
  createDoNotDisturbSign,
  createFireExtinguisher,
  createFloorCushion,
  createHingedDoor,
  createPottedPlant,
  createSlidingDoor,
  createStudyDesk,
  createWallCalendar,
  createWallClock,
  createWasteBin,
} from "../src/home";
import { clearMaterialCache, pbrWood } from "../src/materials";
import {
  cloneBorrowedMaterial,
  disposeObject3D,
  markOwnedTexture,
  markShared,
  mountOrFallback,
} from "../src/shared";

function boundsOf(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(obj);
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

describe("film-props/home new additions", () => {
  afterEach(() => {
    clearMaterialCache();
  });

  test("createCeilingLightFixture hangs downward at y <= 0, toggles emissive via setOn, and supports pull cord option", () => {
    const withCord = createCeilingLightFixture({ radius: 0.3, pullCord: true, on: true });
    const noCord = createCeilingLightFixture({ radius: 0.3, pullCord: false });

    const bCord = boundsOf(withCord.group);
    const bNoCord = boundsOf(noCord.group);
    expect(bCord.isEmpty()).toBe(false);
    expect(bCord.max.y).toBeLessThanOrEqual(0.001);
    expect(bNoCord.max.y).toBeLessThanOrEqual(0.001);
    expect(bCord.min.y).toBeLessThan(bNoCord.min.y - 0.15);
    expect(withCord.pullPivot).not.toBeNull();
    expect(noCord.pullPivot).toBeNull();

    expect(withCord.diffuserMaterial.emissiveIntensity).toBeGreaterThan(0);
    withCord.setOn(false);
    expect(withCord.diffuserMaterial.emissiveIntensity).toBe(0);
    withCord.setOn(true, 1.25);
    expect(withCord.diffuserMaterial.emissiveIntensity).toBeCloseTo(1.25, 5);

    assertPbrHygiene(withCord.group);
    withCord.dispose();
    noCord.dispose();
  });

  test("createSlidingDoor rests on y = 0, supports fusuma/wood styles, and slides leaf via setOpen(0..1)", () => {
    const fusuma = createSlidingDoor({ width: 1.6, height: 2.0, style: "fusuma", open: 0 });
    const b = boundsOf(fusuma.group);
    expect(Math.abs(b.min.y)).toBeLessThan(1e-4);
    expect(b.max.y).toBeGreaterThan(1.95);
    expect(b.getSize(new THREE.Vector3()).x).toBeGreaterThanOrEqual(1.6);

    const closedX = fusuma.activeLeaf.position.x;
    expect(fusuma.getOpen()).toBe(0);

    fusuma.setOpen(1);
    expect(fusuma.getOpen()).toBe(1);
    const openX = fusuma.activeLeaf.position.x;
    expect(Math.abs(openX - closedX)).toBeGreaterThan(0.5);

    fusuma.setOpen(2.5);
    expect(fusuma.getOpen()).toBe(1);
    expect(fusuma.activeLeaf.position.x).toBeCloseTo(openX, 5);

    fusuma.setOpen(-1);
    expect(fusuma.getOpen()).toBe(0);
    expect(fusuma.activeLeaf.position.x).toBeCloseTo(closedX, 5);

    const woodSingle = createSlidingDoor({ width: 1.0, height: 2.0, style: "wood", panels: 1, open: 0.5 });
    expect(woodSingle.getOpen()).toBeCloseTo(0.5, 5);
    assertPbrHygiene(fusuma.group);
    assertPbrHygiene(woodSingle.group);
    fusuma.dispose();
    woodSingle.dispose();
  });

  test("createDoNotDisturbSign builds tag and cord variants with custom text/color hanging from y = 0", () => {
    const tag = createDoNotDisturbSign({
      text: "QUIET PLEASE",
      subtitle: "SESSION IN PROGRESS",
      color: "#2b4d6e",
      textColor: "#d6d0c4",
    });
    const tagBox = boundsOf(tag.group);
    expect(tagBox.isEmpty()).toBe(false);
    expect(tagBox.min.y).toBeLessThan(-0.15);
    expect(tagBox.max.y).toBeGreaterThan(-0.02);

    const placard = createDoNotDisturbSign({
      text: "DO NOT DISTURB",
      cord: true,
      width: 0.36,
      height: 0.45,
    });
    const cordBox = boundsOf(placard.group);
    expect(cordBox.min.y).toBeLessThan(-0.4);
    expect(cordBox.max.y).toBeCloseTo(0, 2);

    assertPbrHygiene(tag.group);
    assertPbrHygiene(placard.group);
    tag.dispose();
    placard.dispose();
  });

  test("createWasteBin rests on y = 0, toggles crumpled papers deterministically", () => {
    const emptyBin = createWasteBin({ paperCount: 0, height: 0.32 });
    const fullA = createWasteBin({ paperCount: 5, seed: 9, height: 0.32 });
    const fullB = createWasteBin({ paperCount: 5, seed: 9, height: 0.32 });

    const b = boundsOf(fullA.group);
    expect(Math.abs(b.min.y)).toBeLessThan(1e-4);
    expect(b.max.y).toBeGreaterThanOrEqual(0.3);
    expect(fullA.group.children.length).toBe(emptyBin.group.children.length + 5);
    expect(fullA.group.children.map((c) => c.position.toArray())).toEqual(
      fullB.group.children.map((c) => c.position.toArray()),
    );

    assertPbrHygiene(fullA.group);
    emptyBin.dispose();
    fullA.dispose();
    fullB.dispose();
  });

  test("createFloorCushion sits on y = 0 with beveled puff geometry and exposes seatY", () => {
    const cushion = createFloorCushion({ width: 0.6, depth: 0.6, thickness: 0.08, puff: 0.025, color: "#6e2f3a" });
    const b = boundsOf(cushion.group);
    expect(Math.abs(b.min.y)).toBeLessThan(1e-4);
    expect(cushion.seatY).toBeGreaterThan(0.07);
    expect(cushion.seatY).toBeLessThanOrEqual(b.max.y + 0.005);
    assertPbrHygiene(cushion.group);
    cushion.dispose();
  });

  test("createHingedDoor separates frame from leafPivot across swing and fall modes", () => {
    const swing = createHingedDoor({ mode: "swing", openRad: 0 });
    const frameBefore = boundsOf(swing.frame);
    swing.setOpen(Math.PI * 0.45);
    expect(swing.leafPivot.rotation.y).toBeCloseTo(Math.PI * 0.45, 5);
    const frameAfter = boundsOf(swing.frame);
    expect(frameAfter.min.distanceTo(frameBefore.min)).toBeLessThan(1e-5);
    expect(frameAfter.max.distanceTo(frameBefore.max)).toBeLessThan(1e-5);
    assertPbrHygiene(swing.group);
    swing.dispose();

    const fall = createHingedDoor({ mode: "fall" });
    fall.setOpen(Math.PI * 0.5);
    expect(fall.leafPivot.rotation.x).toBeCloseTo(Math.PI * 0.5, 5);
    const fallenBox = boundsOf(fall.leafPivot);
    expect(fallenBox.min.y).toBeGreaterThanOrEqual(0);
    fall.setOpen(0);
    expect(fall.leafPivot.position.y).toBeCloseTo(0, 5);
    fall.dispose();
  });

  test("createHingedDoor reports the size of the hole its frame needs, clamps included", () => {
    const door = createHingedDoor({ width: 0.4, height: 2.3 });
    const frame = boundsOf(door.frame);
    expect(door.outer.width).toBeCloseTo(frame.max.x - frame.min.x, 5);
    expect(door.outer.height).toBeCloseTo(frame.max.y, 5);
    door.dispose();
  });

  test("createPottedPlant, createFireExtinguisher, createWallCalendar, and createStudyDesk build cleanly", () => {
    for (const style of ["ficus", "monstera", "compact"] as const) {
      const plant = createPottedPlant({ height: 0.7, style, seed: 4 });
      const pb = boundsOf(plant);
      expect(Math.abs(pb.min.y)).toBeLessThan(1e-4);
      expect(pb.max.y).toBeGreaterThan(0.5);
      assertPbrHygiene(plant);
      disposeObject3D(plant);
    }

    const ext = createFireExtinguisher({ height: 0.52 });
    const eb = boundsOf(ext);
    expect(Math.abs(eb.min.y)).toBeLessThan(1e-4);
    expect(eb.max.y).toBeGreaterThan(0.45);
    assertPbrHygiene(ext);
    disposeObject3D(ext);

    const cal = createWallCalendar({ title: "JANUARY", seed: 2 });
    const cb = boundsOf(cal);
    expect(cb.max.y).toBeCloseTo(0, 2);
    expect(cb.min.y).toBeLessThan(-0.4);
    assertPbrHygiene(cal);
    disposeObject3D(cal);

    const desk = createStudyDesk({ lampOn: true, seed: 3 });
    const db = boundsOf(desk.group);
    expect(Math.abs(db.min.y)).toBeLessThan(1e-4);
    expect(desk.topY).toBeCloseTo(0.72, 4);
    desk.setLampOn(false);
    desk.setLampOn(true, 1.5);
    assertPbrHygiene(desk.group);
    desk.dispose();
  });

  test("createPoleBill supports locale, custom lines, and torn-edge alphaTest", () => {
    const enBill = createPoleBill({ kind: "rent", locale: "en", torn: true, wrapRadius: 0.16, seed: 9 });
    const mat = enBill.mesh.material as THREE.MeshStandardMaterial;
    expect(mat.alphaTest).toBeCloseTo(0.5, 5);
    expect(boundsOf(enBill.mesh).isEmpty()).toBe(false);
    enBill.dispose();

    const custom = createPoleBill({ title: "PUBLIC NOTICE", lines: ["LINE ONE", "LINE TWO"], locale: "en" });
    expect((custom.mesh.material as THREE.MeshStandardMaterial).alphaTest).toBe(0);
    custom.dispose();
  });
});

describe("film-props/shared lifecycle contract", () => {
  afterEach(() => {
    clearMaterialCache();
  });

  test("mountOrFallback mounts cloned GLB without mutating template and falls back cleanly when omitted", () => {
    const template = new THREE.Group();
    template.name = "TemplateDesk";
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(2, 4, 2),
      new THREE.MeshStandardMaterial({ color: "#7c5438" }),
    );
    mesh.position.set(10, 5, -4);
    template.add(mesh);
    template.position.set(3, 1, 2);
    template.scale.set(2, 2, 2);
    const origPos = template.position.clone();
    const origScale = template.scale.clone();

    const mounted = mountOrFallback(
      template,
      { height: 0.8, position: [1.5, 0, -2], yaw: Math.PI * 0.5, name: "MountedDesk" },
      () => new THREE.Group(),
    );

    expect(template.position.equals(origPos)).toBe(true);
    expect(template.scale.equals(origScale)).toBe(true);
    expect(template.parent).toBeNull();

    const b = boundsOf(mounted);
    expect(mounted.name).toBe("MountedDesk");
    expect(Math.abs(b.min.y)).toBeLessThan(1e-4);
    expect(b.max.y).toBeCloseTo(0.8, 3);
    expect(mounted.position.toArray()).toEqual([1.5, 0, -2]);
    expect(mounted.rotation.y).toBeCloseTo(Math.PI * 0.5, 5);

    const fallback = mountOrFallback(
      undefined,
      { height: 0.8, position: [-1, 0, 3], yaw: 0.4, name: "FallbackDesk" },
      () => {
        const g = new THREE.Group();
        const box = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.75, 0.6), pbrWood({ resolution: 64 }));
        box.position.y = 0.375;
        g.add(box);
        return { group: g };
      },
    );
    const fbBox = boundsOf(fallback);
    expect(fallback.name).toBe("FallbackDesk");
    expect(Math.abs(fbBox.min.y)).toBeLessThan(1e-4);
    expect(fbBox.max.y).toBeCloseTo(0.75, 4);
    expect(fallback.position.toArray()).toEqual([-1, 0, 3]);
    expect(fallback.rotation.y).toBeCloseTo(0.4, 5);

    disposeObject3D(mounted);
    disposeObject3D(fallback);
    disposeObject3D(template);
  });

  test("disposeObject3D disposes owned resources safely without breaking cached shared materials or borrowed models", () => {
    const disposed: string[] = [];
    const track = <T extends THREE.EventDispatcher<{ dispose: unknown }>>(label: string, res: T): T => {
      res.addEventListener("dispose", () => disposed.push(label));
      return res;
    };

    const matA = pbrWood({ color: "#7c5438", resolution: 64 });
    const matB = pbrWood({ color: "#7c5438", resolution: 64 });
    track("cachedMap", matA.map!);
    track("cachedRough", matA.roughnessMap!);
    track("cachedBump", matA.bumpMap!);

    const sharedMat = track("sharedMat", new THREE.MeshStandardMaterial({ color: "#555555" }));
    markShared(sharedMat);
    const sharedGeo = track("sharedGeo", new THREE.BoxGeometry(0.5, 0.5, 0.5));
    markShared(sharedGeo);

    const ownedGeo = track("ownedGeo", new THREE.BoxGeometry(1, 1, 1));
    const ownedTex = track("ownedTex", new THREE.DataTexture(new Uint8Array([200, 180, 160, 255]), 1, 1));
    markOwnedTexture(ownedTex);
    const ownedMat = track("ownedMat", new THREE.MeshStandardMaterial({ map: ownedTex }));

    const callerGeo = track("callerGeo", new THREE.BoxGeometry(0.4, 0.4, 0.4));
    const callerTex = track("callerTex", new THREE.DataTexture(new Uint8Array([120, 140, 160, 255]), 1, 1));
    markOwnedTexture(callerTex);
    const callerMat = track("callerMat", new THREE.MeshStandardMaterial({ color: "#666666", map: callerTex }));
    const callerModel = new THREE.Group().add(new THREE.Mesh(callerGeo, callerMat));
    const mountedBorrowed = mountOrFallback(callerModel, { height: 0.4 }, () => new THREE.Group());

    const skipMat = track("skipMat", new THREE.MeshStandardMaterial({ color: "#777777" }));
    const skipSubtreeMat = track("skipSubtreeMat", new THREE.MeshStandardMaterial({ color: "#888888" }));
    const skipSubtreeGeo = track("skipSubtreeGeo", new THREE.BoxGeometry(0.3, 0.3, 0.3));
    const skipSubtree = new THREE.Group().add(new THREE.Mesh(skipSubtreeGeo, skipSubtreeMat));

    let clonedMatLabel: THREE.Material | undefined;
    const borrowedForClone = new THREE.Group().add(new THREE.Mesh(callerGeo, callerMat));
    const mountedCloned = mountOrFallback(borrowedForClone, { height: 0.4 }, () => new THREE.Group());
    mountedCloned.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.Material) {
        clonedMatLabel = track("clonedMat", cloneBorrowedMaterial(o.material));
        o.material = clonedMatLabel;
      }
    });

    const ownedInBorrowedGeo = track("ownedInBorrowedGeo", new THREE.BoxGeometry(0.1, 0.1, 0.1));
    const ownedInBorrowedMesh = new THREE.Mesh(ownedInBorrowedGeo, callerMat);
    ownedInBorrowedMesh.userData.ownedGeometry = true;
    ownedInBorrowedMesh.userData.borrowedMaterial = true;
    mountedBorrowed.add(ownedInBorrowedMesh);

    const root = new THREE.Group();
    root.add(
      new THREE.Mesh(ownedGeo, matA),
      new THREE.Mesh(sharedGeo, sharedMat),
      new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), ownedMat),
      new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 0.15), skipMat),
      skipSubtree,
      mountedBorrowed,
      mountedCloned,
    );

    disposeObject3D(root, { skipMaterials: [skipMat], skipObjects: [skipSubtree] });
    disposeObject3D(root, { skipMaterials: [skipMat], skipObjects: [skipSubtree] });

    expect(disposed).toContain("ownedGeo");
    expect(disposed).toContain("ownedMat");
    expect(disposed).toContain("ownedTex");
    expect(disposed).toContain("clonedMat");
    expect(disposed).toContain("ownedInBorrowedGeo");
    expect(disposed).not.toContain("cachedMap");
    expect(disposed).not.toContain("cachedRough");
    expect(disposed).not.toContain("cachedBump");
    expect(disposed).not.toContain("sharedMat");
    expect(disposed).not.toContain("sharedGeo");
    expect(disposed).not.toContain("callerGeo");
    expect(disposed).not.toContain("callerMat");
    expect(disposed).not.toContain("callerTex");
    expect(disposed).not.toContain("skipMat");
    expect(disposed).not.toContain("skipSubtreeMat");
    expect(disposed).not.toContain("skipSubtreeGeo");
    expect(matB.map).toBe(matA.map);
  });

  test("createWallClock advances monotonically across 60s rollover without snapping backward", () => {
    const clock = createWallClock({ hour: 10, minute: 10, second: 0 });
    const [hourPivot, minutePivot, secondPivot] = clock.group.children.filter(
      (c): c is THREE.Group => c instanceof THREE.Group,
    ) as [THREE.Group, THREE.Group, THREE.Group];

    clock.setTime(10, 10, 59.9);
    const h59 = hourPivot.rotation.z;
    const m59 = minutePivot.rotation.z;
    const s59 = secondPivot.rotation.z;

    clock.setTime(10, 10, 60.0);
    const h60 = hourPivot.rotation.z;
    const m60 = minutePivot.rotation.z;

    clock.setTime(10, 10, 60.5);
    const h605 = hourPivot.rotation.z;
    const m605 = minutePivot.rotation.z;

    expect(m60).toBeLessThan(m59);
    expect(m605).toBeLessThan(m60);
    expect(h60).toBeLessThan(h59);
    expect(h605).toBeLessThan(h60);
    expect(m59 - m60).toBeCloseTo((0.1 / 60 / 60) * Math.PI * 2, 5);
    expect(s59).toBeCloseTo(-(59.9 / 60) * Math.PI * 2, 5);
    disposeObject3D(clock.group);
  });

  test("createPoleBill, createBanknote, and createCashBrick default to locale-neutral English and own CanvasTextures", () => {
    const billDef = createPoleBill({ kind: "noBills", seed: 7 });
    const billJa = createPoleBill({ kind: "noBills", locale: "ja", seed: 7 });
    const billMap = (billDef.mesh.material as THREE.MeshStandardMaterial).map;
    expect(billDef.mesh.userData.locale).toBe("en");
    expect(billJa.mesh.userData.locale).toBe("ja");
    expect(billMap?.userData?.owned).toBe(true);
    let billTexDisposed = false;
    billMap?.addEventListener("dispose", () => {
      billTexDisposed = true;
    });
    billDef.dispose();
    billJa.dispose();
    expect(billTexDisposed).toBe(true);

    const noteDef = createBanknote();
    const noteJa = createBanknote({ locale: "ja" });
    const noteMap = (noteDef.mesh.material as THREE.MeshStandardMaterial).map;
    expect(noteDef.mesh.userData.locale).toBe("en");
    expect(noteJa.mesh.userData.locale).toBe("ja");
    expect(noteMap?.userData?.owned).toBe(true);
    let noteTexDisposed = false;
    noteMap?.addEventListener("dispose", () => {
      noteTexDisposed = true;
    });
    noteDef.dispose();
    noteJa.dispose();
    expect(noteTexDisposed).toBe(true);

    const brickDef = createCashBrick({ bundles: 2 });
    const brickJa = createCashBrick({ bundles: 2, locale: "ja" });
    const bundle = brickDef.group.children[0];
    const bandMesh = bundle?.children[1] as THREE.Mesh | undefined;
    const bandMat = Array.isArray(bandMesh?.material)
      ? (bandMesh.material[2] as THREE.MeshStandardMaterial | undefined)
      : undefined;
    expect(brickDef.group.userData.locale).toBe("en");
    expect(brickJa.group.userData.locale).toBe("ja");
    expect(bandMat?.map?.userData?.owned).toBe(true);
    let bandTexDisposed = false;
    bandMat?.map?.addEventListener("dispose", () => {
      bandTexDisposed = true;
    });
    brickDef.dispose();
    brickJa.dispose();
    expect(bandTexDisposed).toBe(true);
  });
});
