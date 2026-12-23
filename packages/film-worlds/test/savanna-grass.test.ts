import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createFollowGrass } from "../src/savanna-highway/grass";
import { createGrasses } from "../src/savanna-highway/land";

const grassOnFlatOpenGround = () =>
  createFollowGrass({
    species: (widen) => createGrasses({ uTime: { value: 0 } }, widen),
    grows: () => true,
    heightAt: () => 0,
  });

function standAt(grass: ReturnType<typeof createFollowGrass>, x: number, z: number, { height = 1.7, lookAt = [x, 1.7, z - 10] as [number, number, number], only = "" } = {}) {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(x, height, z);
  camera.lookAt(...lookAt);
  camera.updateMatrixWorld();
  grass.around(camera);
  const roots: [number, number][] = [];
  const at = new THREE.Matrix4();
  for (const field of grass.group.children.filter((f) => f.visible))
    for (const mesh of (field.children as THREE.InstancedMesh[]).filter((m) => m.name.endsWith(only)))
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, at);
        roots.push([at.elements[12]!, at.elements[14]!]);
      }
  return roots;
}

const fingerprint = (roots: [number, number][]) => [roots.length, ...roots.reduce(([x, z], r) => [x! + r[0], z! + r[1]], [0, 0])];

describe("savanna grass sown around the camera", () => {
  test("plants the ground in every direction, far from every place the film looked", () => {
    const roots = standAt(grassOnFlatOpenGround(), -900, 800);

    for (let turn = 0; turn < 8; turn++)
      for (const away of [1, 15, 50, 200]) {
        const [x, z] = [-900 + away * Math.cos((turn * Math.PI) / 4), 800 + away * Math.sin((turn * Math.PI) / 4)];
        expect(roots.some((r) => Math.hypot(r[0] - x, r[1] - z) < 3)).toBe(true);
      }
  }, 60_000);

  test("sows the close-up grass where a far camera looks, not only at its feet", () => {
    const roots = standAt(grassOnFlatOpenGround(), 0, 0, { height: 60, lookAt: [0, 0, -100], only: "L0" });

    expect(roots.filter((r) => Math.hypot(r[0], r[1] + 100) < 2).length).toBeGreaterThan(100);
  }, 60_000);

  test("draws the same grass for a camera whatever it saw before, so any frame can be rendered alone", () => {
    const grass = grassOnFlatOpenGround();
    const first = fingerprint(standAt(grass, 40, 60));

    standAt(grass, 700, -500);

    expect(fingerprint(standAt(grass, 40, 60))).toEqual(first);
  }, 60_000);
});
