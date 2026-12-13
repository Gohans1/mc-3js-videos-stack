import { describe, expect, it } from "bun:test";
import * as THREE from "three";

import {
  createConformalTape,
  createCurtains,
  createDrapedTablecloth,
  createFlagCloth,
  createMastFlag,
  createQuilt,
  createVerticalBanner,
  createWallFlag,
} from "../src/cloth";
import {
  createAFrameSign,
  createBarricade,
  createCatenaryWire,
  createCurveMirror,
  createGuardRail,
  createNeonSign,
  createRazorWireCoil,
  createScaffoldingBay,
  createSpeedHump,
  createStreetLamp,
  createTrafficCone,
  createTrafficSignal,
  createUtilityPole,
} from "../src/street";

function collectMaterials(root: THREE.Object3D): THREE.Material[] {
  const mats: THREE.Material[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of list) mats.push(m);
  });
  return mats;
}

function expectDielectricPbrBounds(root: THREE.Object3D): void {
  for (const mat of collectMaterials(root)) {
    if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
    if (mat.metalness >= 0.65 || mat.emissiveIntensity > 0 || mat.transparent) continue;
    const maxCh = Math.max(mat.color.r, mat.color.g, mat.color.b);
    const minCh = Math.min(mat.color.r, mat.color.g, mat.color.b);
    expect(maxCh).toBeLessThanOrEqual(0.75);
    expect(minCh).toBeGreaterThanOrEqual(0.015);
    expect(mat.roughness).toBeGreaterThanOrEqual(0.15);
  }
}

describe("cloth props", () => {
  it("keeps createQuilt seek-invariant, lifts vertices near grip, and shrinks Z when folded", () => {
    const quilt = createQuilt();
    quilt.draw({ t: 5, restlessness: 0.4 });
    const posAttr = quilt.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const snap5 = Float32Array.from(posAttr.array);

    quilt.draw({ t: 1.2, restlessness: 0.1 });
    quilt.draw({ t: 5, restlessness: 0.4 });
    expect(Array.from(posAttr.array)).toEqual(Array.from(snap5));

    quilt.draw({ t: 0, restlessness: 0 });
    const restMaxY = (() => {
      let maxY = -Infinity;
      for (let i = 0; i < posAttr.count; i++) maxY = Math.max(maxY, posAttr.getY(i));
      return maxY;
    })();

    quilt.draw({ t: 0, restlessness: 0, grip: new THREE.Vector3(0.4, 1.8, 0.1) });
    let liftedNearGrip = 0;
    for (let i = 0; i < posAttr.count; i++) {
      if (Math.hypot(posAttr.getX(i) - 0.4, posAttr.getZ(i) - 0.1) < 0.35 && posAttr.getY(i) > restMaxY + 0.05) {
        liftedNearGrip++;
      }
    }
    expect(liftedNearGrip).toBeGreaterThan(0);

    quilt.draw({ fold: 1 });
    expect(quilt.mesh.scale.z).toBeLessThan(0.4);
  });

  it("raises hem vertices on createDrapedTablecloth setLift(1) and restores on setLift(0)", () => {
    const cloth = createDrapedTablecloth({ width: 0.8, depth: 0.8, topY: 0.45 });
    const pos = cloth.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const restSnap = Float32Array.from(pos.array);

    const hemAvgY = () => {
      let sum = 0;
      let count = 0;
      for (let i = 0; i < pos.count; i++) {
        if (Math.hypot(pos.getX(i), pos.getZ(i)) > 0.72) {
          sum += pos.getY(i);
          count++;
        }
      }
      return sum / Math.max(1, count);
    };

    const y0 = hemAvgY();
    expect(y0).toBeGreaterThanOrEqual(0);

    cloth.setLift(1);
    const y1 = hemAvgY();
    expect(y1).toBeGreaterThan(y0 + 0.12);

    cloth.setLift(0);
    expect(Array.from(pos.array)).toEqual(Array.from(restSnap));
  });

  it("opens createCurtains panels outward and animates breeze deterministically", () => {
    const curtains = createCurtains(1.8, 2.2);
    curtains.draw(2.5, 0);
    curtains.group.updateMatrixWorld(true);
    const closedBox = new THREE.Box3().setFromObject(curtains.group);
    expect(closedBox.min.y).toBeGreaterThanOrEqual(-0.01);

    const panels = curtains.group.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && c.geometry instanceof THREE.PlaneGeometry);
    expect(panels.length).toBe(2);

    const minAbsX = () => {
      let minVal = Infinity;
      for (const p of panels) {
        const attr = p.geometry.getAttribute("position") as THREE.BufferAttribute;
        for (let i = 0; i < attr.count; i++) {
          const worldX = p.position.x + attr.getX(i);
          minVal = Math.min(minVal, Math.abs(worldX));
        }
      }
      return minVal;
    };

    const closedInner = minAbsX();
    curtains.draw(2.5, 1);
    const openInner = minAbsX();
    expect(openInner).toBeGreaterThan(closedInner + 0.3);

    const posA = Float32Array.from((panels[0]!.geometry.getAttribute("position") as THREE.BufferAttribute).array);
    curtains.draw(9.1, 0.2);
    curtains.draw(2.5, 1);
    const posB = Float32Array.from((panels[0]!.geometry.getAttribute("position") as THREE.BufferAttribute).array);
    expect(Array.from(posB)).toEqual(Array.from(posA));
  });

  it("pins pole-edge vertices on createFlagCloth and grounds mast/banner mounts", () => {
    const flag = createFlagCloth(1.2, 0.8);
    const pos = flag.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    flag.wave(4.2);
    const snapA = Float32Array.from(pos.array);

    let maxFreeZ = 0;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getX(i) < 1e-5) {
        expect(Math.abs(pos.getZ(i))).toBeLessThan(1e-6);
      }
      if (pos.getX(i) > 1.1) {
        maxFreeZ = Math.max(maxFreeZ, Math.abs(pos.getZ(i)));
      }
    }
    expect(maxFreeZ).toBeGreaterThan(0.005);

    flag.wave(0.3);
    flag.wave(4.2);
    expect(Array.from(pos.array)).toEqual(Array.from(snapA));
    flag.dispose();

    const wallMount = createWallFlag(new THREE.Vector3(0, 2.5, 0), new THREE.Vector3(0, 0, 1));
    wallMount.wave(1.5);
    expect(wallMount.group.children.length).toBeGreaterThanOrEqual(2);
    wallMount.dispose();

    const mast = createMastFlag(new THREE.Vector3(0, 0, 0), { poleHeight: 6 });
    mast.wave(1.1);
    mast.group.updateMatrixWorld(true);
    const mastBox = new THREE.Box3().setFromObject(mast.group);
    expect(Math.abs(mastBox.min.y)).toBeLessThan(0.02);
    mast.dispose();

    const banner = createVerticalBanner({ label: "SAFETY" });
    banner.wave(0.9);
    banner.group.updateMatrixWorld(true);
    const bannerBox = new THREE.Box3().setFromObject(banner.group);
    expect(Math.abs(bannerBox.min.y)).toBeLessThan(0.02);
    banner.dispose();
  });

  it("lifts createConformalTape cleanly above depthAt surface", () => {
    const depthAt = (x: number, y: number) => 0.1 * Math.cos(x * 4) + 0.05 * y;
    const tape = createConformalTape(0.05, 0.22, { angleRad: 0.4, depthAt, seed: 3 });
    const pos = tape.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      expect(pos.getZ(i)).toBeGreaterThan(depthAt(x, y));
    }
  });
});

describe("street props", () => {
  it("grounds standing street props at y = 0 with realistic dielectric PBR albedos", () => {
    const props = [
      createUtilityPole({ height: 9, seed: 42 }),
      createStreetLamp({ height: 6 }),
      createCurveMirror(),
      createTrafficCone(),
      createBarricade(),
      createScaffoldingBay({ width: 3.6, lifts: 2 }),
      createGuardRail(4),
      createAFrameSign({ title: "WORK" }),
      createRazorWireCoil(3),
    ];

    for (const prop of props) {
      prop.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(prop);
      expect(Number.isFinite(box.min.y)).toBe(true);
      expect(Math.abs(box.min.y)).toBeLessThan(0.02);
      expectDielectricPbrBounds(prop);
    }
  });

  it("switches traffic signal lens emissive state cleanly", () => {
    const sig = createTrafficSignal({ orientation: "vertical", phase: "red" });
    sig.group.updateMatrixWorld(true);
    expect(Math.abs(new THREE.Box3().setFromObject(sig.group).min.y)).toBeLessThan(0.02);

    const litCount = () => {
      let n = 0;
      const seen = new Set<THREE.Material>();
      sig.group.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const m = obj.material;
        if (m instanceof THREE.MeshStandardMaterial && m.emissiveIntensity > 1 && !seen.has(m)) {
          seen.add(m);
          n++;
        }
      });
      return n;
    };

    expect(litCount()).toBe(1);
    sig.setPhase("yellow");
    expect(litCount()).toBe(1);
    sig.setPhase("green");
    expect(litCount()).toBe(1);
  });

  it("computes accurate createSpeedHump profiles across hump, table, and cushion", () => {
    const hump = createSpeedHump({ width: 6, length: 3.6, height: 0.1, kind: "hump" });
    expect(hump.heightAt(0, 0)).toBeCloseTo(0.1, 4);
    expect(hump.heightAt(3.1, 0)).toBe(0);
    expect(hump.heightAt(0, 1.9)).toBe(0);
    expect(hump.heightAt(0, 0.9)).toBeGreaterThan(0.02);

    const table = createSpeedHump({ width: 6, length: 4, height: 0.12, kind: "table" });
    expect(table.heightAt(0, 0)).toBeCloseTo(0.12, 4);
    expect(table.heightAt(0, 0.8)).toBeCloseTo(0.12, 4);

    const cushion = createSpeedHump({ width: 6, length: 3, height: 0.08, kind: "cushion", cushionBlocks: 3 });
    expect(cushion.heightAt(0, 0)).toBeCloseTo(0.08, 4);
    expect(cushion.heightAt(1.0, 0)).toBe(0);
    expect(cushion.heightAt(2.0, 0)).toBeCloseTo(0.08, 4);
  });

  it("builds drooping catenary wire and vertical/horizontal neon signs", () => {
    const a = new THREE.Vector3(-4, 6, 0);
    const b = new THREE.Vector3(4, 6, 0);
    const wire = createCatenaryWire(a, b, { sag: 0.5 });
    const box = new THREE.Box3().setFromObject(wire);
    expect(box.min.y).toBeLessThan(5.55);
    expect(box.max.y).toBeLessThanOrEqual(6.02);

    const horiz = createNeonSign("OPEN 24H", { vertical: false });
    const vert = createNeonSign("HOTEL", { vertical: true });
    expect(horiz.children.length).toBeGreaterThanOrEqual(2);
    expect(vert.children.length).toBeGreaterThanOrEqual(2);
  });
});
