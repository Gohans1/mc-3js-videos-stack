import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createPaddockFence, createSheepFlock } from "../src/farm";

function quantizedSheep(): THREE.Object3D {
  const body = new THREE.BoxGeometry(0.4, 0.8, 1, 2, 8, 10).toNonIndexed();
  body.translate(0, 0.4, 0);
  const src = body.getAttribute("position") as THREE.BufferAttribute;
  const q = new Int16Array(src.count * 3);
  for (let i = 0; i < src.array.length; i++) q[i] = Math.round((src.array[i]! / 1.25) * 32767);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(q, 3, true));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  mesh.scale.setScalar(1.25);
  const root = new THREE.Group();
  root.add(mesh);
  return root;
}

function bakedYRange(mesh: THREE.InstancedMesh): [number, number] {
  const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    lo = Math.min(lo, pos.getY(i));
    hi = Math.max(hi, pos.getY(i));
  }
  return [lo, hi];
}

describe("farm sheep flock", () => {
  test("posing a quantized model never wraps vertices through the ground", () => {
    const flock = createSheepFlock({
      model: quantizedSheep(),
      height: 1,
      spots: [
        { x: 0, z: 0, yaw: 0, pose: "alert" },
        { x: 3, z: 0, yaw: 0, pose: "graze" },
      ],
    });
    for (const pose of ["alert", "graze"] as const) {
      for (const mesh of flock.meshes[pose]) {
        const [lo, hi] = bakedYRange(mesh);
        expect(lo).toBeGreaterThan(-0.05);
        expect(hi).toBeLessThan(1.2);
      }
    }
    flock.dispose();
  });
});

describe("farm paddock fence", () => {
  test("an open fence is posted at both ends of its path, where it meets a building", () => {
    const path: [number, number][] = [[-6, 0], [0, -5], [6, 0], [0, 5], [-5.5, 2]];
    const fence = createPaddockFence({ path, closed: false });
    const postedAt = ([x, z]: [number, number]) => fence.posts.some((p) => Math.hypot(p.x - x, p.z - z) < 0.05);
    expect(postedAt(path[0]!)).toBe(true);
    expect(postedAt(path.at(-1)!)).toBe(true);
    fence.dispose();
  });
});
