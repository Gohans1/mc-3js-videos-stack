import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { auditPointLightClearance, POINT_CLEARANCE } from "../checks/lighting-clearance.ts";

describe("auditPointLightClearance", () => {
  test("passes when PointLight has >= 0.45m clearance or low irradiance", () => {
    const scene = new THREE.Scene();
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.MeshStandardMaterial({ color: "#cccccc", side: THREE.DoubleSide }),
    );
    ceiling.name = "Ceiling";
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 3.0, 0);
    scene.add(ceiling);

    const safeLight = new THREE.PointLight("#fff0dc", 4, 8, 2);
    safeLight.name = "safe-lamp";
    safeLight.position.set(0, 2.3, 0);
    scene.add(safeLight);

    const dimCloseLight = new THREE.PointLight("#ffa552", 1.2, 4, 2);
    dimCloseLight.name = "nightlight";
    dimCloseLight.position.set(1, 2.8, 0);
    scene.add(dimCloseLight);

    scene.updateMatrixWorld(true);
    expect(auditPointLightClearance(scene)).toEqual([]);
  });

  test("flags PointLight hugging ceiling with high I/d^2 irradiance and names the burned mesh", () => {
    const scene = new THREE.Scene();
    const ceiling = new THREE.Mesh(
      new THREE.BoxGeometry(10, 0.2, 10),
      new THREE.MeshStandardMaterial({ color: "#d4d0c8" }),
    );
    ceiling.name = "DoyaCeiling";
    ceiling.position.set(0, 5.8, 0);
    scene.add(ceiling);

    const tube = new THREE.PointLight("#eef3ff", 4, 5, 2);
    tube.name = "hall-tube-0";
    tube.position.set(0, 5.6, 0);
    scene.add(tube);

    scene.updateMatrixWorld(true);
    const hits = auditPointLightClearance(scene);
    expect(hits.length).toBe(1);
    expect(hits[0]!.lightName).toBe("hall-tube-0");
    expect(hits[0]!.surfaceName).toBe("DoyaCeiling");
    expect(hits[0]!.clearanceM).toBeCloseTo(0.1, 2);
    expect(hits[0]!.irradiance).toBeGreaterThan(POINT_CLEARANCE.maxIrradiance);
  });

  test("ignores invisible lights, zero-intensity lights, and non-opaque glass meshes", () => {
    const scene = new THREE.Scene();
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(4, 0.1, 4),
      new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.2 }),
    );
    glass.position.set(0, 2.7, 0);
    scene.add(glass);

    const offLight = new THREE.PointLight("#ffffff", 0, 5, 2);
    offLight.position.set(0, 2.6, 0);
    scene.add(offLight);

    const hiddenLight = new THREE.PointLight("#ffffff", 20, 5, 2);
    hiddenLight.visible = false;
    hiddenLight.position.set(0, 2.6, 0);
    scene.add(hiddenLight);

    const nearGlass = new THREE.PointLight("#ffffff", 10, 5, 2);
    nearGlass.position.set(0, 2.6, 0);
    scene.add(nearGlass);

    scene.updateMatrixWorld(true);
    expect(auditPointLightClearance(scene)).toEqual([]);
  });
});
