import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createDeskPhone } from "../src/electronics";
import { createGlassCup } from "../src/home";
import { createBinderCabinet, createPaperStack } from "../src/office";
import {
  computeDoorFall,
  createCampfire,
  createChainFence,
  createClothTable,
  createFlickeringCandles,
  createRopeMaterial,
  createWebbingMaterial,
} from "../src/outdoor-kit";
import { disposeObject3D } from "../src/shared";

function collectMaterials(root: THREE.Object3D): THREE.Material[] {
  const mats: THREE.Material[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (Array.isArray(obj.material)) mats.push(...obj.material);
    else if (obj.material) mats.push(obj.material);
  });
  return mats;
}

describe("film-props outdoor-kit and realism fixes", () => {
  test("createGlassCup and createBinderCabinet use clear low-roughness glass", () => {
    const cup = createGlassCup({ fill: 0.5 });
    const cupGlass = collectMaterials(cup).filter(
      (m): m is THREE.MeshPhysicalMaterial =>
        m instanceof THREE.MeshPhysicalMaterial && m.name === "GlassCup",
    );
    expect(cupGlass.length).toBeGreaterThan(0);
    for (const m of cupGlass) {
      expect(m.transparent).toBe(true);
      expect(m.roughness).toBeLessThanOrEqual(0.08);
      expect(m.depthWrite).toBe(false);
    }

    const cabinet = createBinderCabinet();
    const cabGlass = collectMaterials(cabinet).filter(
      (m): m is THREE.MeshPhysicalMaterial =>
        m instanceof THREE.MeshPhysicalMaterial && m.name === "CabinetGlass",
    );
    expect(cabGlass.length).toBeGreaterThan(0);
    for (const m of cabGlass) {
      expect(m.transparent).toBe(true);
      expect(m.roughness).toBeLessThanOrEqual(0.08);
      expect(m.depthWrite).toBe(false);
    }
  });

  test("createDeskPhone is grounded within 2 mm of y = 0", () => {
    const phone = createDeskPhone();
    phone.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(phone.group);
    expect(Math.abs(box.min.y)).toBeLessThanOrEqual(0.002);
    phone.dispose();
  });

  test("createPaperStack default top sheet draws no MEMORANDUM heading", () => {
    const prevDoc = (globalThis as { document?: unknown }).document;
    const drawnTexts: string[] = [];
    const noop = () => {};
    const grad = () => ({ addColorStop: noop });
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({
        width: 1,
        height: 1,
        getContext: () => ({
          fillStyle: "#000000",
          strokeStyle: "#000000",
          lineWidth: 1,
          font: "10px sans-serif",
          textAlign: "left",
          textBaseline: "alphabetic",
          fillRect: noop,
          strokeRect: noop,
          clearRect: noop,
          beginPath: noop,
          closePath: noop,
          moveTo: noop,
          lineTo: noop,
          arc: noop,
          rect: noop,
          fill: noop,
          stroke: noop,
          save: noop,
          restore: noop,
          createLinearGradient: grad,
          createRadialGradient: grad,
          createImageData: (w: number, h: number) => ({
            data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4),
            width: w,
            height: h,
          }),
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4),
            width: w,
            height: h,
          }),
          putImageData: noop,
          fillText: (text: string) => drawnTexts.push(text),
        }),
      }),
    };
    try {
      createPaperStack();
      expect(drawnTexts.some((t) => /MEMORANDUM/i.test(t))).toBe(false);
      expect(drawnTexts).toHaveLength(0);

      createPaperStack({ title: "CASE FILE" });
      expect(drawnTexts).toContain("CASE FILE");
    } finally {
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  test("outdoor-kit builders create fence, campfire, cloth table, flickering candles, and seek-independent door fall", () => {
    const fence = createChainFence({ from: -4, to: 4, gate: { z: 0, width: 1.4, height: 2.2 } });
    expect(fence.panels.length).toBeGreaterThan(0);
    expect(fence.door).not.toBeNull();
    fence.swing(0.5);
    expect(fence.door!.rotation.y).toBeCloseTo(-Math.PI / 2 - 0.5, 5);

    const campfire = createCampfire();
    campfire.update(1.5, 12);
    expect(campfire.light.intensity).toBeGreaterThan(0);

    const table = createClothTable({ width: 1.0, length: 1.6, height: 0.75 });
    expect(table.children.length).toBeGreaterThanOrEqual(2);
    expect(new THREE.Box3().setFromObject(table).max.y).toBeCloseTo(0.75, 1);

    const candles = createFlickeringCandles({ spots: [[0, 0, 0], [0.2, 0, 0.1]] });
    candles.update(0.75);
    expect(candles.group.children).toHaveLength(3);

    const atZero = computeDoorFall({ t: 0 });
    expect(atZero.angle).toBe(0);
    expect(atZero.slammed).toBe(false);

    const seekEarly = computeDoorFall({ t: 0.25 });
    const seekLate = computeDoorFall({ t: 2.0 });
    expect(seekLate.slammed).toBe(true);
    expect(seekLate.slamTime).toBeGreaterThan(0);
    expect(computeDoorFall({ t: 0.25 })).toEqual(seekEarly);
    expect(computeDoorFall({ t: 2.0 })).toEqual(seekLate);
  });

  test("computeDoorFall matches forward Euler integration across key seek times", () => {
    const height = 2.0;
    const initialSpin = 2.5;
    const restitution = 0.2;
    const flatAngle = Math.PI / 2 - 0.035;
    const gravity = 9.8;
    const dt = 1 / 1000;
    const k = (3 * gravity) / (2 * height);
    const maxStep = 2500;
    const expected = new Float64Array(maxStep + 1);
    let a = 0;
    let w = initialSpin;
    let expectedSlam = 0;
    for (let i = 0; i <= maxStep; i++) {
      expected[i] = a;
      w += k * Math.sin(a) * dt;
      a += w * dt;
      if (a >= flatAngle) {
        a = flatAngle;
        if (w > 0) {
          if (!expectedSlam) expectedSlam = (i + 1) * dt;
          w = w * restitution < 0.5 ? 0 : -restitution * w;
        } else {
          w = 0;
        }
      }
    }

    const times = [0, 0.25, 0.5, 1.0, 2.0] as const;
    for (const t of [...times, ...[...times].reverse()]) {
      const res = computeDoorFall({ t, doorHeight: height, initialSpin, restitution, flatAngle, gravity });
      const idx = Math.round(t * 1000);
      expect(res.angle).toBeCloseTo(expected[idx]!, 9);
      expect(res.slamTime).toBeCloseTo(expectedSlam, 6);
      expect(res.slammed).toBe(t >= expectedSlam);
    }

    const fireA = createCampfire();
    const fireB = createCampfire();
    fireA.update(0.3, 4);
    fireA.update(1.25, 9);
    fireB.update(1.25, 9);
    expect(fireA.light.intensity).toBeCloseTo(fireB.light.intensity, 9);
    fireA.dispose();
    fireB.dispose();
  });

  test("createCampfire.dispose() frees shadow render targets, lights, sparks, and meshes, and detaches from parent", () => {
    const parent = new THREE.Group();
    const campfire = createCampfire();
    parent.add(campfire.group);

    const shadowRt = new THREE.WebGLRenderTarget(16, 16);
    shadowRt.depthTexture = new THREE.DepthTexture(16, 16);
    campfire.light.shadow.map = shadowRt;

    const lights = campfire.group.children.filter((c): c is THREE.PointLight => c instanceof THREE.PointLight);
    expect(lights.length).toBe(2);

    const flames = campfire.group.getObjectByName("Flames") as THREE.Mesh;
    const coals = campfire.group.getObjectByName("Coals") as THREE.Mesh;

    let depthDisposed = 0;
    let rtDisposed = 0;
    let lightDisposed = 0;
    let sparksDisposed = 0;
    let flamesDisposed = 0;
    let coalsDisposed = 0;

    shadowRt.depthTexture.addEventListener("dispose", () => { depthDisposed++; });
    shadowRt.addEventListener("dispose", () => { rtDisposed++; });
    for (const l of lights) l.addEventListener("dispose", () => { lightDisposed++; });
    campfire.sparks.mesh.addEventListener("dispose", () => { sparksDisposed++; });
    flames.geometry.addEventListener("dispose", () => { flamesDisposed++; });
    (flames.material as THREE.Material).addEventListener("dispose", () => { flamesDisposed++; });
    coals.geometry.addEventListener("dispose", () => { coalsDisposed++; });
    (coals.material as THREE.Material).addEventListener("dispose", () => { coalsDisposed++; });

    campfire.dispose();
    campfire.dispose();

    expect(campfire.group.parent).toBeNull();
    expect(depthDisposed).toBe(1);
    expect(rtDisposed).toBeGreaterThanOrEqual(1);
    expect(lightDisposed).toBe(2);
    expect(sparksDisposed).toBe(1);
    expect(flamesDisposed).toBe(2);
    expect(coalsDisposed).toBe(2);

    const callerBark = new THREE.MeshStandardMaterial({ color: "#4e392a" });
    callerBark.userData = { shared: true, cached: true };
    const callerStoneGeo = new THREE.IcosahedronGeometry(0.1, 0);
    const callerStoneMat = new THREE.MeshStandardMaterial({ color: "#666666" });
    const callerStone = new THREE.Mesh(callerStoneGeo, callerStoneMat);
    let callerDisposed = 0;
    for (const r of [callerBark, callerStoneGeo, callerStoneMat]) {
      r.addEventListener("dispose", () => { callerDisposed++; });
    }
    const customFire = createCampfire({ barkMaterial: callerBark, stoneObject: callerStone, stoneCount: 3 });
    const logMesh = customFire.group.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.material instanceof THREE.Material && c.material.name === "Burning log",
    );
    expect(logMesh).toBeDefined();
    let burningLogDisposed = 0;
    (logMesh!.material as THREE.Material).addEventListener("dispose", () => { burningLogDisposed++; });

    customFire.dispose();
    expect(callerDisposed).toBe(0);
    expect(burningLogDisposed).toBe(1);
    callerBark.dispose();
    callerStoneGeo.dispose();
    callerStoneMat.dispose();
  });

  test("createWebbingMaterial and createRopeMaterial mark map and bumpMap owned for auto-disposal without ownedTextures", () => {
    const webbingMat = createWebbingMaterial("#5d6138");
    const ropeMat = createRopeMaterial("#7a7058", 8);

    expect(webbingMat.map?.userData?.owned).toBe(true);
    expect(webbingMat.bumpMap?.userData?.owned).toBe(true);
    expect(ropeMat.map?.userData?.owned).toBe(true);
    expect(ropeMat.bumpMap?.userData?.owned).toBe(true);

    let webDisposed = 0;
    let ropeDisposed = 0;
    webbingMat.map!.addEventListener("dispose", () => { webDisposed++; });
    webbingMat.bumpMap!.addEventListener("dispose", () => { webDisposed++; });
    ropeMat.map!.addEventListener("dispose", () => { ropeDisposed++; });
    ropeMat.bumpMap!.addEventListener("dispose", () => { ropeDisposed++; });

    const webMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.01, 0.5), webbingMat);
    const ropeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.5), ropeMat);

    disposeObject3D(webMesh);
    expect(webDisposed).toBe(2);
    expect(ropeDisposed).toBe(0);

    disposeObject3D(ropeMesh);
    expect(ropeDisposed).toBe(2);
  });
});
