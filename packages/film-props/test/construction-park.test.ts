import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createParkSet, fixLeafCutout, PARK_ASSETS } from "../src/sets/park";
import {
  createCementBag, createCementBagStack, createMaterialStack, createRebarBundle,
  createSiteOffice, createSiteSignBoard, createTimberFramingBay, createWoodenPallet,
  createWorkLamp, rigExcavator,
} from "../src/construction";
import { CONSTRUCTION_SITE_ASSETS, createConstructionSiteSet } from "../src/sets/construction-site";

function expectFiniteBox(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  expect(box.isEmpty()).toBe(false);
  expect(Number.isFinite(box.min.x) && Number.isFinite(box.max.x)).toBe(true);
  expect(Number.isFinite(box.min.y) && Number.isFinite(box.max.y)).toBe(true);
  expect(Number.isFinite(box.min.z) && Number.isFinite(box.max.z)).toBe(true);
  return box;
}

function expectDielectricPbrBounds(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (mat.metalness >= 0.65 || mat.emissiveIntensity > 0 || mat.transparent) continue;
      const maxCh = Math.max(mat.color.r, mat.color.g, mat.color.b);
      const minCh = Math.min(mat.color.r, mat.color.g, mat.color.b);
      expect(maxCh).toBeLessThanOrEqual(0.75);
      expect(minCh).toBeGreaterThanOrEqual(0.015);
      expect(mat.roughness).toBeGreaterThanOrEqual(0.15);
    }
  });
}

function buildMergedTestExcavator(): THREE.Group {
  const positions: number[] = [];
  const pushTriangle = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(...a, ...b, ...c);
  };
  pushTriangle([-0.5, 0.4, 0.2], [0.5, 0.4, 0.2], [0, 0.4, 0.8]);
  pushTriangle([-0.4, 1.5, 2.0], [0.4, 1.5, 2.0], [0, 1.5, 2.6]);
  pushTriangle([-0.2, 0.8, 3.6], [0.2, 0.8, 3.6], [0, 1.1, 4.0]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: "#b84e24", roughness: 0.5 }));
  const group = new THREE.Group();
  group.add(mesh);
  return group;
}

describe("construction props and construction-site set", () => {
  test("standalone worksite props ground at y = 0 and satisfy PBR bounds", () => {
    const office = createSiteOffice({ seed: 2 });
    const officeBox = expectFiniteBox(office.group);
    expect(Math.abs(officeBox.min.y)).toBeLessThan(0.015);
    expect(office.doorAt.x).toBeGreaterThan(0);
    expectDielectricPbrBounds(office.group);
    office.dispose();

    const rebar = createRebarBundle({ length: 4, count: 20 });
    const rebarBox = expectFiniteBox(rebar);
    expect(Math.abs(rebarBox.min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(rebar);

    const ply = createMaterialStack({ kind: "plywood", layers: 5 });
    const timber = createMaterialStack({ kind: "timber", layers: 3 });
    expect(Math.abs(expectFiniteBox(ply).min.y)).toBeLessThan(0.015);
    expect(Math.abs(expectFiniteBox(timber).min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(ply);
    expectDielectricPbrBounds(timber);

    const pallet = createWoodenPallet();
    expect(Math.abs(expectFiniteBox(pallet).min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(pallet);

    const bag = createCementBag({ label: "PORTLAND CEMENT" });
    expect(Math.abs(expectFiniteBox(bag).min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(bag);

    const stack = createCementBagStack({ layers: 2 });
    expect(stack.bags.length).toBe(8);
    expect(Math.abs(expectFiniteBox(stack.group).min.y)).toBeLessThan(0.015);
    stack.dispose();

    const workLamp = createWorkLamp({ on: true, light: true });
    expect(expectFiniteBox(workLamp.group).min.y).toBeGreaterThanOrEqual(0);
    expect(Math.abs(expectFiniteBox(workLamp.group).min.y)).toBeLessThan(0.015);
    const lens = workLamp.group.getObjectByName("WorkLampLens") as THREE.Mesh;
    expect((lens.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(1);
    workLamp.setOn(false);
    expect((lens.material as THREE.MeshStandardMaterial).emissiveIntensity).toBe(0);
    workLamp.dispose();

    const signBoard = createSiteSignBoard({ title: "SAFETY NOTICE", subtitle: "HARD HATS REQUIRED" });
    expect(Math.abs(expectFiniteBox(signBoard.group).min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(signBoard.group);
    signBoard.dispose();

    const framingBay = createTimberFramingBay();
    expect(Math.abs(expectFiniteBox(framingBay).min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(framingBay);
  });

  test("rigExcavator splits tracks, house, and front clusters and articulates independently", () => {
    const model = buildMergedTestExcavator();
    const rig = rigExcavator(model, { axis: "zUp" });

    expect(rig.tracks.children.length).toBeGreaterThan(0);
    expect(rig.house.children.length).toBeGreaterThan(1);
    expect(rig.front.children.length).toBeGreaterThan(0);

    rig.setSwing(0.75);
    rig.setBoom(-0.4);
    expect(rig.house.rotation.z).toBeCloseTo(0.75, 5);
    expect(rig.front.rotation.x).toBeCloseTo(-0.4, 5);
    expect(rig.tracks.rotation.z).toBe(0);

    const mirroredRoot = new THREE.Group();
    const mirroredMesh = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 1.2), new THREE.MeshStandardMaterial({ color: "#787878" }));
    mirroredMesh.position.set(0, 1.2, 0);
    mirroredMesh.scale.x = -1;
    mirroredRoot.add(mirroredMesh);
    const mirroredRig = rigExcavator(mirroredRoot, { axis: "yUp" });
    mirroredRig.group.updateMatrixWorld(true);
    let signedVol = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), cr = new THREE.Vector3();
    mirroredRig.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mPos = obj.geometry.getAttribute("position") as THREE.BufferAttribute;
      const mIdx = obj.geometry.getIndex();
      const triCount = mIdx ? mIdx.count / 3 : mPos.count / 3;
      for (let i = 0; i < triCount; i++) {
        const i0 = mIdx ? mIdx.getX(i * 3) : i * 3;
        const i1 = mIdx ? mIdx.getX(i * 3 + 1) : i * 3 + 1;
        const i2 = mIdx ? mIdx.getX(i * 3 + 2) : i * 3 + 2;
        a.fromBufferAttribute(mPos, i0).applyMatrix4(obj.matrixWorld);
        b.fromBufferAttribute(mPos, i1).applyMatrix4(obj.matrixWorld);
        c.fromBufferAttribute(mPos, i2).applyMatrix4(obj.matrixWorld);
        signedVol += a.dot(cr.crossVectors(b, c)) / 6;
      }
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    });
    expect(signedVol).toBeGreaterThan(0.5);
  });

  test("createConstructionSiteSet builds standalone with valid bounds, anchors, carryOver seek-invariance, and GLB non-mutation", () => {
    expect(CONSTRUCTION_SITE_ASSETS.length).toBeGreaterThanOrEqual(8);

    const set = createConstructionSiteSet({ width: 18, depth: 18, seed: 5 });
    const box = expectFiniteBox(set.group);
    expect(Math.abs(box.min.y)).toBeLessThan(0.015);
    expect(set.deckY).toBeCloseTo(2.0, 4);
    expectDielectricPbrBounds(set.group);

    for (const key of Object.keys(set.anchors) as Array<keyof typeof set.anchors>) {
      const anchor = set.anchors[key];
      expect(box.containsPoint(anchor.pos)).toBe(true);
    }
    for (const partKey of Object.keys(set.parts) as Array<keyof typeof set.parts>) {
      expect(set.parts[partKey]).toBeDefined();
    }

    const countVisibleBags = (atX: number, minZ: number, maxZ: number) => {
      set.group.updateMatrixWorld(true);
      const wp = new THREE.Vector3();
      let visibleCount = 0;
      set.group.traverse((obj) => {
        if (obj instanceof THREE.Group && obj.name === "CementBag") {
          obj.getWorldPosition(wp);
          if (
            obj.visible &&
            Math.abs(wp.x - atX) < 1.0 &&
            wp.z >= minZ &&
            wp.z <= maxZ
          ) {
            visibleCount++;
          }
        }
      });
      return visibleCount;
    };

    const dropX = set.parts.dropPallet.position.x;
    const dropZ = set.parts.dropPallet.position.z;
    const indoorX = set.parts.indoorPallet.position.x;
    const indoorZ = set.parts.indoorPallet.position.z;

    expect(countVisibleBags(dropX, dropZ - 1, dropZ + 1)).toBe(16);
    expect(countVisibleBags(indoorX, indoorZ - 1, indoorZ + 1)).toBe(0);

    set.carryOver(5);
    expect(countVisibleBags(dropX, dropZ - 1, dropZ + 1)).toBe(11);
    expect(countVisibleBags(indoorX, indoorZ - 1, indoorZ + 1)).toBe(5);

    set.carryOver(14);
    set.carryOver(5);
    expect(countVisibleBags(dropX, dropZ - 1, dropZ + 1)).toBe(11);
    expect(countVisibleBags(indoorX, indoorZ - 1, indoorZ + 1)).toBe(5);

    const countTriangles = (root: THREE.Object3D): number => {
      let tris = 0;
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const idx = obj.geometry.getIndex();
          const pos = obj.geometry.getAttribute("position");
          tris += idx ? idx.count / 3 : pos ? pos.count / 3 : 0;
        }
      });
      return tris;
    };

    const excTracks = set.parts.excavator.getObjectByName("ExcavatorTracks");
    const excHouse = set.parts.excavator.getObjectByName("ExcavatorHouse");
    const excFront = set.parts.excavator.getObjectByName("ExcavatorFront");
    expect(excTracks).toBeDefined();
    expect(excHouse).toBeDefined();
    expect(excFront).toBeDefined();
    expect(countTriangles(excTracks!)).toBeGreaterThan(0);
    expect(countTriangles(excHouse!)).toBeGreaterThan(0);
    expect(countTriangles(excFront!)).toBeGreaterThan(0);

    set.poseExcavator(0.5, -0.25);
    expect(excHouse!.rotation.y).toBeCloseTo(0.5, 5);
    expect(excFront!.rotation.x).toBeCloseTo(-0.25, 5);
    set.update?.(1.2);
    expect(excHouse!.rotation.y).not.toBeCloseTo(0.5, 4);
    expect(excFront!.rotation.x).not.toBeCloseTo(-0.25, 4);

    const assertYardDisjoint = (ws: ReturnType<typeof createConstructionSiteSet>) => {
      ws.group.updateMatrixWorld(true);
      const boxes = [
        ws.parts.siteOffice, ws.parts.excavator, ws.group.getObjectByName("Generator"),
        ws.parts.rebar, ws.parts.plywoodStack, ws.parts.timberStack, ws.parts.stackPallet,
        ws.parts.dropPallet, ws.group.getObjectByName("HandTruck"), ws.group.getObjectByName("Barrel"),
        ws.group.getObjectByName("CautionSignBoard"), ws.group.getObjectByName("PermitSignBoard"),
        ...ws.parts.barricades.children, ws.parts.scaffolding, ws.group.getObjectByName("Ladder"),
      ].map((obj) => { expect(obj).toBeDefined(); return new THREE.Box3().setFromObject(obj!); });
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) expect(boxes[i]!.intersectsBox(boxes[j]!)).toBe(false);
      }
    };
    assertYardDisjoint(set);
    const indoorBox = new THREE.Box3().setFromObject(set.parts.indoorPallet);
    set.parts.shell.traverse((obj) => {
      if (obj instanceof THREE.Mesh) expect(new THREE.Box3().setFromObject(obj).intersectsBox(indoorBox)).toBe(false);
    });
    set.dispose();

    const compact = createConstructionSiteSet({ width: 14, depth: 14, seed: 5 });
    const yardSize = new THREE.Box3().setFromObject(compact.parts.yard).getSize(new THREE.Vector3());
    expect(yardSize.x).toBeGreaterThanOrEqual(15.99);
    expect(yardSize.z).toBeGreaterThanOrEqual(15.99);
    assertYardDisjoint(compact);
    compact.dispose();

    const customGeo = new THREE.BoxGeometry(1, 1, 1);
    const customMat = new THREE.MeshStandardMaterial({ color: "#787878", roughness: 0.6 });
    const templateExcavator = new THREE.Mesh(customGeo, customMat);
    const nestedParent = new THREE.Group();
    nestedParent.position.set(0.2, 0.4, 0.6);
    nestedParent.add(templateExcavator);
    const templateWrap = new THREE.Group();
    templateWrap.add(nestedParent);
    templateWrap.position.set(10, 20, 30);

    let geoDisposed = false;
    let matDisposed = false;
    customGeo.addEventListener("dispose", () => { geoDisposed = true; });
    customMat.addEventListener("dispose", () => { matDisposed = true; });
    const withGlb = createConstructionSiteSet({ models: { excavator: templateWrap } });
    expectFiniteBox(withGlb.group);
    expect(templateWrap.position.x).toBe(10);
    expect(templateWrap.position.y).toBe(20);
    expect(templateWrap.position.z).toBe(30);
    withGlb.dispose();
    expect(geoDisposed).toBe(false);
    expect(matDisposed).toBe(false);
    customGeo.dispose();
    customMat.dispose();

    const sfTracksGeo = new THREE.BoxGeometry(1.6, 1.6, 0.5);
    sfTracksGeo.translate(0, 0, 0.25);
    const sfHouseGeo = new THREE.BoxGeometry(1.4, 1.5, 1.2);
    sfHouseGeo.translate(0, 0.15, 1.2);
    const sfBoomGeo = new THREE.BoxGeometry(0.4, 1.5, 2.0);
    sfBoomGeo.translate(0, -2.05, 1.4);
    const sfMat = new THREE.MeshStandardMaterial({ color: "#a45828", roughness: 0.5 });

    let sfGeoDisposed = false;
    let sfMatDisposed = false;
    sfTracksGeo.addEventListener("dispose", () => { sfGeoDisposed = true; });
    sfMat.addEventListener("dispose", () => { sfMatDisposed = true; });

    const sfZupNode = new THREE.Group();
    sfZupNode.rotation.x = -Math.PI / 2;
    sfZupNode.add(
      new THREE.Mesh(sfTracksGeo, sfMat),
      new THREE.Mesh(sfHouseGeo, sfMat),
      new THREE.Mesh(sfBoomGeo, sfMat),
    );
    const sketchfabRoot = new THREE.Group();
    sketchfabRoot.add(sfZupNode);

    const withSketchfab = createConstructionSiteSet({
      models: { excavator: sketchfabRoot },
    });
    const sfExcavator = withSketchfab.parts.excavator;
    const sfTracks = sfExcavator.getObjectByName("ExcavatorTracks")!;
    const sfHouse = sfExcavator.getObjectByName("ExcavatorHouse")!;
    const sfFront = sfExcavator.getObjectByName("ExcavatorFront")!;
    expect(countTriangles(sfTracks)).toBeGreaterThan(0);
    expect(countTriangles(sfHouse)).toBeGreaterThan(0);
    expect(countTriangles(sfFront)).toBeGreaterThan(0);
    expect(sfHouse.position.y).toBeGreaterThan(0);
    expect(sfHouse.position.y).toBeLessThan(2.9);

    sfExcavator.updateMatrixWorld(true);
    const boxBefore = new THREE.Box3().setFromObject(sfExcavator);
    withSketchfab.poseExcavator(Math.PI / 2, 0);
    expect(sfHouse.rotation.y).toBeCloseTo(Math.PI / 2, 5);
    sfExcavator.updateMatrixWorld(true);
    const boxAfter = new THREE.Box3().setFromObject(sfExcavator);
    expect(Math.abs(boxAfter.max.y - boxBefore.max.y)).toBeLessThan(0.05);

    withSketchfab.dispose();
    expect(sfGeoDisposed).toBe(false);
    expect(sfMatDisposed).toBe(false);
    sfTracksGeo.dispose();
    sfHouseGeo.dispose();
    sfBoomGeo.dispose();
    sfMat.dispose();
  });
});

describe("park.ts composable park set", () => {
  test("createParkSet builds standalone with valid bounds, anchors, path clearance for trees, and daylight toggle", () => {
    expect(PARK_ASSETS.length).toBeGreaterThanOrEqual(8);

    const park = createParkSet({ width: 64, depth: 64, treeCount: 24, seed: 7 });
    const box = expectFiniteBox(park.group);
    expect(Math.abs(box.min.y)).toBeLessThan(0.015);
    expectDielectricPbrBounds(park.group);

    for (const key of Object.keys(park.anchors) as Array<keyof typeof park.anchors>) {
      const anchor = park.anchors[key];
      expect(box.containsPoint(anchor.pos)).toBe(true);
    }
    expect(park.anchors.heroBench.seatY).toBeCloseTo(0.44, 4);

    const [mainZ0, mainZ1] = park.pathBounds.main;
    const back = park.pathBounds.back;
    for (const pos of park.treePositions) {
      const insideMainCorridor = pos.z > mainZ0 - 2.0 && pos.z < mainZ1 + 2.0;
      expect(insideMainCorridor).toBe(false);
      if (back) {
        const insideBackCorridor = pos.z > back[0] - 2.0 && pos.z < back[1] + 2.0;
        expect(insideBackCorridor).toBe(false);
      }
    }

    for (let i = 0; i < park.treePositions.length; i++) {
      for (let j = i + 1; j < park.treePositions.length; j++) {
        const a = park.treePositions[i]!;
        const b = park.treePositions[j]!;
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        expect(d).toBeGreaterThanOrEqual(3.8);
      }
    }

    const readLampEmissive = () => {
      let maxE = 0;
      park.parts.lamps.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const m = obj.material;
        if (m instanceof THREE.MeshStandardMaterial && m.color.g > 0.7) {
          maxE = Math.max(maxE, m.emissiveIntensity);
        }
      });
      return maxE;
    };
    park.setDaylight?.(0);
    expect(readLampEmissive()).toBeGreaterThan(1.0);
    park.setDaylight?.(1);
    expect(readLampEmissive()).toBeCloseTo(0, 5);

    park.update?.(3.5);
    park.dispose();
  });

  test("createParkSet mounts optional GLB slots without mutating or disposing caller templates or materials", () => {
    const treeGeo = new THREE.ConeGeometry(1.5, 4, 8);
    const treeMat = new THREE.MeshPhysicalMaterial({
      color: "#4a6438",
      transparent: true,
      opacity: 0.9,
      alphaTest: 0.1,
      roughness: 0.4,
    });
    const treeTemplate = new THREE.Mesh(treeGeo, treeMat);
    const treeWrap = new THREE.Group();
    treeWrap.add(treeTemplate);
    treeWrap.position.set(5, 6, 7);

    const lampGeo = new THREE.SphereGeometry(0.25, 8, 6);
    const lampMat = new THREE.MeshStandardMaterial({
      color: "#fff2d0",
      emissive: "#ffd28a",
      emissiveIntensity: 1.5,
      roughness: 0.3,
    });
    const lampMesh = new THREE.Mesh(lampGeo, lampMat);
    const lampWrap = new THREE.Group();
    lampWrap.add(lampMesh);

    let treeDisposed = false;
    let treeMatDisposed = false;
    let lampDisposed = false;
    let lampMatDisposed = false;
    treeGeo.addEventListener("dispose", () => {
      treeDisposed = true;
    });
    treeMat.addEventListener("dispose", () => {
      treeMatDisposed = true;
    });
    lampGeo.addEventListener("dispose", () => {
      lampDisposed = true;
    });
    lampMat.addEventListener("dispose", () => {
      lampMatDisposed = true;
    });

    const park = createParkSet({
      width: 48,
      depth: 48,
      treeCount: 8,
      perimeterBuildings: false,
      models: {
        treeA: treeWrap,
        lamp: lampWrap,
      },
    });
    expectFiniteBox(park.group);
    expect(treeWrap.position.x).toBe(5);
    expect(treeWrap.position.y).toBe(6);
    expect(treeWrap.position.z).toBe(7);

    expect(treeMat.transparent).toBe(true);
    expect(treeMat.alphaTest).toBeCloseTo(0.1, 5);
    expect(treeMat.roughness).toBeCloseTo(0.4, 5);

    park.setDaylight?.(0);
    expect(lampMat.emissiveIntensity).toBeCloseTo(1.5, 5);
    park.setDaylight?.(1);
    expect(lampMat.emissiveIntensity).toBeCloseTo(1.5, 5);

    park.dispose();
    expect(treeDisposed).toBe(false);
    expect(treeMatDisposed).toBe(false);
    expect(lampDisposed).toBe(false);
    expect(lampMatDisposed).toBe(false);
    treeGeo.dispose();
    treeMat.dispose();
    lampGeo.dispose();
    lampMat.dispose();

    expect(PARK_ASSETS.some((a) => a.slot === "streetTree")).toBe(true);
    const leafMat = new THREE.MeshPhysicalMaterial({
      color: "#4a6438",
      transparent: true,
      depthWrite: false,
      roughness: 0.4,
    });
    const leafMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), leafMat);
    fixLeafCutout(leafMesh);
    expect(leafMat.transparent).toBe(false);
    expect(leafMat.alphaTest).toBe(0.5);
    expect(leafMat.depthWrite).toBe(true);
    expect(leafMat.side).toBe(THREE.DoubleSide);
    expect(leafMat.roughness).toBe(0.9);
    expect(leafMat.specularIntensity).toBeCloseTo(0.3, 4);
    leafMesh.geometry.dispose();
    leafMat.dispose();
  });
});
