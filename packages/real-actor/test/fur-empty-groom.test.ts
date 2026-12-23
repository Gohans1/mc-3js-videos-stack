import { expect, test } from "bun:test";
import * as THREE from "three";

import { scatterFurCoat } from "../src/fur";

test("a groom that accepts no tuft says so, with the units its positions are in", () => {
  const bone = new THREE.Bone();
  const geometry = new THREE.BoxGeometry(200, 200, 200);
  const count = geometry.getAttribute("position").count;
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) weights[i * 4] = 1;
  geometry.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint16Array(count * 4), 4));
  geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
  const scalp = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
  scalp.add(bone);
  scalp.bind(new THREE.Skeleton([bone]));

  expect(() =>
    scatterFurCoat(scalp, {
      name: "Curls",
      count: 50,
      seed: 1,
      tuft: ({ at }) => at.y > 1000,
    }),
  ).toThrow(/Curls.*0 of 50.*y -100\.000\.\.100\.000.*metricSkin/s);
});
