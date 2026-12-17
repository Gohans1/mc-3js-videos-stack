import { describe, expect, it } from "bun:test";
import * as THREE from "three";

import {
  createBraidedCord,
  createCookware,
  createDialTimer,
  createPowerCord,
  createShovel,
  createThreadedFasteners,
} from "../src/hardware";
import { clearMaterialCache } from "../src/materials";
import { clearSharedPropCache, disposeObject3D } from "../src/shared";
import { createInsectSwarm, createTrafficFlow } from "../src/swarm";

describe("hardware props", () => {
  it("builds braided and power cords along control points and rejects degenerate input", () => {
    const pts = [new THREE.Vector3(0, 0.2, 0), new THREE.Vector3(0.2, 0.1, 0.3), new THREE.Vector3(0.4, 0, 0.5)];
    const braid = createBraidedCord(pts, { radius: 0.004 });
    const power = createPowerCord(pts, { radius: 0.005 });

    expect(braid.geometry.getAttribute("position").count).toBeGreaterThan(20);
    expect(power.geometry.getAttribute("position").count).toBeGreaterThan(20);
    expect(() => createBraidedCord([new THREE.Vector3()])).toThrow();
    expect(() => createPowerCord([])).toThrow();
  });

  it("marks createBraidedCord procedural map as owned so disposeObject3D frees it cleanly", () => {
    const pts = [new THREE.Vector3(0, 0.2, 0), new THREE.Vector3(0.3, 0.05, 0.4)];
    const cordA = createBraidedCord(pts);
    const cordB = createBraidedCord(pts);
    const matA = cordA.material as THREE.MeshPhysicalMaterial;
    const matB = cordB.material as THREE.MeshPhysicalMaterial;
    const mapA = matA.map!;
    const mapB = matB.map!;

    expect(mapA.userData?.owned).toBe(true);
    expect(matA.bumpMap).not.toBeNull();
    expect(matA.bumpMap).toBe(matB.bumpMap);

    let mapADisposed = 0;
    let matADisposed = 0;
    let geoADisposed = 0;
    let sharedBumpDisposed = 0;
    let mapBDisposed = 0;
    mapA.addEventListener("dispose", () => { mapADisposed++; });
    matA.addEventListener("dispose", () => { matADisposed++; });
    cordA.geometry.addEventListener("dispose", () => { geoADisposed++; });
    matA.bumpMap!.addEventListener("dispose", () => { sharedBumpDisposed++; });
    mapB.addEventListener("dispose", () => { mapBDisposed++; });

    disposeObject3D(cordA);
    expect(mapADisposed).toBe(1);
    expect(matADisposed).toBe(1);
    expect(geoADisposed).toBe(1);
    expect(sharedBumpDisposed).toBe(0);
    expect(mapBDisposed).toBe(0);

    disposeObject3D(cordB);
    expect(mapBDisposed).toBe(1);
    clearMaterialCache();
  });

  it("grounds createShovel at y = 0 and aligns grip/low points colinearly along shaft", () => {
    const shovel = createShovel({ length: 1.15 });
    shovel.group.updateMatrixWorld(true);
    const restBox = new THREE.Box3().setFromObject(shovel.group);
    expect(Math.abs(restBox.min.y)).toBeLessThan(0.01);

    const blade = new THREE.Vector3(1.2, 0.1, -0.4);
    const grip = new THREE.Vector3(1.7, 1.05, 0.3);
    const { low, high } = shovel.align(blade, grip);

    expect(high.distanceTo(grip)).toBeLessThan(1e-4);
    const targetDir = grip.clone().sub(blade).normalize();
    const gripSpan = high.clone().sub(low).normalize();
    expect(targetDir.clone().cross(gripSpan).length()).toBeLessThan(1e-4);
    expect(targetDir.dot(gripSpan)).toBeGreaterThan(0.999);

    const parent = new THREE.Group();
    parent.position.set(4, 1.2, -3);
    parent.rotation.set(0.2, 1.1, -0.15);
    const nested = createShovel({ length: 1.15 });
    parent.add(nested.group);
    const worldBlade = new THREE.Vector3(3.1, 0.3, -2.5);
    const worldGrip = new THREE.Vector3(3.7, 1.35, -1.9);
    const res = nested.align(worldBlade, worldGrip);
    expect(res.high.distanceTo(worldGrip)).toBeLessThan(1e-4);
    const nestedTargetDir = worldGrip.clone().sub(worldBlade).normalize();
    const nestedGripSpan = res.high.clone().sub(res.low).normalize();
    expect(nestedTargetDir.clone().cross(nestedGripSpan).length()).toBeLessThan(1e-4);
    expect(nestedTargetDir.dot(nestedGripSpan)).toBeGreaterThan(0.999);
  });

  it("packs deterministic createThreadedFasteners with cutaway shell constraint", () => {
    const a = createThreadedFasteners({ count: 80, radius: 0.14, height: 0.2, seed: 19 });
    const b = createThreadedFasteners({ count: 80, radius: 0.14, height: 0.2, seed: 19 });

    const meshesA = a.group.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
    const meshesB = b.group.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
    expect(meshesA.length).toBe(meshesB.length);
    expect(meshesA.reduce((s, m) => s + m.count, 0)).toBe(80);
    expect(Array.from(meshesA[0]!.instanceMatrix.array)).toEqual(Array.from(meshesB[0]!.instanceMatrix.array));

    const cut = createThreadedFasteners({ count: 60, radius: 0.14, height: 0.2, cutawayAngle: 0.6, seed: 19 });
    const m4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    for (const child of cut.group.children) {
      if (!(child instanceof THREE.InstancedMesh)) continue;
      for (let i = 0; i < child.count; i++) {
        child.getMatrixAt(i, m4);
        pos.setFromMatrixPosition(m4);
        expect(pos.x).toBeGreaterThan(0);
        expect(Math.abs(Math.atan2(pos.z, pos.x))).toBeLessThanOrEqual(0.601);
        expect(pos.y).toBeGreaterThanOrEqual(0);
        expect(pos.y).toBeLessThanOrEqual(0.2);
      }
    }

    a.dispose();
    b.dispose();
    cut.dispose();
  });

  it("grounds createDialTimer and rotates dial proportionally in setHour", () => {
    const timer = createDialTimer();
    timer.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(timer.group);
    expect(Math.abs(box.min.y)).toBeLessThan(0.01);

    const spin = timer.group.children[0]!.children.find((c) => c instanceof THREE.Group);
    expect(spin).toBeDefined();
    timer.setHour(6);
    expect(spin!.rotation.z).toBeCloseTo(-Math.PI * 0.5, 5);
    timer.setHour(18);
    expect(spin!.rotation.z).toBeCloseTo(-Math.PI * 1.5, 5);
    timer.dispose();
  });

  it("reduces angular vertex span on createCookware cutaway and exposes lidYAt", () => {
    const full = createCookware({ radius: 0.14, height: 0.3, cutawayRad: 0 });
    const cut = createCookware({ radius: 0.14, height: 0.3, cutawayRad: 1.7 });

    full.group.updateMatrixWorld(true);
    expect(Math.abs(new THREE.Box3().setFromObject(full.group).min.y)).toBeLessThan(0.01);
    expect(full.lidYAt(0)).toBeGreaterThan(full.lidYAt(0.12));

    const firstLathe = (root: THREE.Group) => root.children[0] as THREE.Mesh;
    const angleSpan = (mesh: THREE.Mesh) => {
      const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      const angles: number[] = [];
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        if (Math.hypot(x, z) > 0.05) {
          angles.push((Math.atan2(x, z) + Math.PI * 2) % (Math.PI * 2));
        }
      }
      const minA = Math.min(...angles);
      const maxA = Math.max(...angles);
      return maxA - minA;
    };

    const fullSpan = angleSpan(firstLathe(full.group));
    const cutSpan = angleSpan(firstLathe(cut.group));
    expect(fullSpan).toBeGreaterThan(6.1);
    expect(cutSpan).toBeLessThan(fullSpan - 1.4);
  });
});

describe("swarm and traffic flow", () => {
  it("keeps createInsectSwarm seek-invariant with non-NaN finite positive scales", () => {
    const swarm = createInsectSwarm({ count: 60, radius: 1.2, seed: 11, motionStreak: true });
    const bodies = swarm.group.getObjectByName("InsectBodies") as THREE.InstancedMesh;
    const path = (t: number) => new THREE.Vector3(t * 1.5, 1.3, Math.sin(t));

    swarm.update(3.4, path, { spread: 1.2, shutterSec: 1 / 60 });
    const snap34 = Float32Array.from(bodies.instanceMatrix.array);

    const m4 = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    for (let i = 0; i < bodies.count; i++) {
      bodies.getMatrixAt(i, m4);
      m4.decompose(p, q, s);
      expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
      expect(s.x).toBeGreaterThanOrEqual(1e-4);
      expect(s.y).toBeGreaterThanOrEqual(1e-4);
      expect(s.z).toBeGreaterThanOrEqual(1e-4);
    }

    swarm.update(0.7, path, { spread: 0.8, shutterSec: 1 / 60 });
    swarm.update(3.4, path, { spread: 1.2, shutterSec: 1 / 60 });
    expect(Array.from(bodies.instanceMatrix.array)).toEqual(Array.from(snap34));
    swarm.dispose();
  });

  it("preserves shared cached CanvasTextures when disposing one InsectSwarm while disposing unshared resources", () => {
    clearSharedPropCache();
    const swarmA = createInsectSwarm({ count: 8, color: "#c89228", stripeColor: "#2a2826", seed: 1 });
    const swarmB = createInsectSwarm({ count: 8, color: "#c89228", stripeColor: "#2a2826", seed: 2 });

    const bodiesA = swarmA.group.getObjectByName("InsectBodies") as THREE.InstancedMesh;
    const wingsA = swarmA.group.getObjectByName("InsectWings") as THREE.InstancedMesh;
    const specksA = swarmA.group.getObjectByName("InsectSpecks") as THREE.Points;
    const bodiesB = swarmB.group.getObjectByName("InsectBodies") as THREE.InstancedMesh;
    const wingsB = swarmB.group.getObjectByName("InsectWings") as THREE.InstancedMesh;
    const specksB = swarmB.group.getObjectByName("InsectSpecks") as THREE.Points;

    const bodyMatA = bodiesA.material as THREE.MeshPhysicalMaterial;
    const wingMatA = wingsA.material as THREE.MeshPhysicalMaterial;
    const speckMatA = specksA.material as THREE.PointsMaterial;
    const bodyMatB = bodiesB.material as THREE.MeshPhysicalMaterial;
    const wingMatB = wingsB.material as THREE.MeshPhysicalMaterial;
    const speckMatB = specksB.material as THREE.PointsMaterial;

    expect(bodyMatA.map).toBe(bodyMatB.map);
    expect(wingMatA.map).toBe(wingMatB.map);
    expect(speckMatA.map).toBe(speckMatB.map);

    let sharedBodyTexDisposed = 0;
    let sharedWingTexDisposed = 0;
    let sharedDotTexDisposed = 0;
    bodyMatB.map!.addEventListener("dispose", () => { sharedBodyTexDisposed++; });
    wingMatB.map!.addEventListener("dispose", () => { sharedWingTexDisposed++; });
    speckMatB.map!.addEventListener("dispose", () => { sharedDotTexDisposed++; });

    let ownDisposed = 0;
    for (const r of [bodiesA.geometry, wingsA.geometry, specksA.geometry, bodyMatA, wingMatA, speckMatA]) {
      r.addEventListener("dispose", () => { ownDisposed++; });
    }

    swarmA.dispose();
    expect(sharedBodyTexDisposed).toBe(0);
    expect(sharedWingTexDisposed).toBe(0);
    expect(sharedDotTexDisposed).toBe(0);
    expect(ownDisposed).toBe(6);

    swarmB.dispose();
    expect(sharedBodyTexDisposed).toBe(0);
    expect(sharedWingTexDisposed).toBe(0);
    expect(sharedDotTexDisposed).toBe(0);

    clearSharedPropCache();
    expect(sharedBodyTexDisposed).toBe(1);
    expect(sharedWingTexDisposed).toBe(1);
    expect(sharedDotTexDisposed).toBe(1);
  });

  it("drives createTrafficFlow forward without reversing and brakes for redWindows", () => {
    const car = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 4.0), new THREE.MeshStandardMaterial({ color: "#586882" }));
    const lanes = [
      {
        x: 2.0,
        dirZ: 1 as const,
        zMin: -40,
        zMax: 40,
        speed: 10,
        count: 4,
        stopZ: 0,
        redWindows: [[2, 7]] as const,
      },
      {
        x: -2.0,
        dirZ: -1 as const,
        zMin: -40,
        zMax: 40,
        speed: 8,
        count: 3,
        stopZ: 0,
        redWindows: [[2, 7]] as const,
      },
    ];

    const flowA = createTrafficFlow(lanes, [car], { seed: 5, minGap: 2.0 });
    const flowB = createTrafficFlow(lanes, [car], { seed: 5, minGap: 2.0 });

    flowA.update(4.5);
    flowB.update(4.5);
    expect(flowA.group.children.map((c) => c.position.z)).toEqual(
      flowB.group.children.map((c) => c.position.z),
    );

    const prevZ = flowA.group.children.map((c) => c.position.z);
    flowA.update(1.0);
    const snap1 = flowA.group.children.map((c) => c.position.z);
    flowA.update(4.5);
    flowA.update(1.0);
    expect(flowA.group.children.map((c) => c.position.z)).toEqual(snap1);

    let sawBrakingInRed = false;
    let lastZs: number[] | null = null;
    for (let t = 0; t <= 9; t += 0.25) {
      const res = flowA.update(t);
      if (t >= 2.2 && t <= 6.8 && res.braking.some(Boolean)) {
        sawBrakingInRed = true;
      }
      const zs = flowA.group.children.map((c) => c.position.z);
      if (lastZs) {
        for (let i = 0; i < zs.length; i++) {
          const dir = i < 4 ? 1 : -1;
          const delta = (zs[i]! - lastZs[i]!) * dir;
          const wrapped = delta < -40;
          expect(delta >= -1e-4 || wrapped).toBe(true);
        }
      }
      lastZs = zs;
    }
    expect(prevZ.length).toBe(7);
    expect(sawBrakingInRed).toBe(true);
  });
});
