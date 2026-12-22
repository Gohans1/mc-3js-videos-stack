import assert from "node:assert/strict";
import { test } from "node:test";

import * as THREE from "three";

import { lensFaults } from "../checks/lens";

const solid = () => new THREE.MeshStandardMaterial();
const wall = (z: number, material: THREE.Material = solid(), name = "wall") => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.02), material);
  mesh.position.z = z;
  mesh.name = name;
  return mesh;
};
const faults = (objects: THREE.Object3D[], from?: THREE.Vector3) => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);
  scene.add(camera, ...objects);
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  return lensFaults(scene, camera, from).map((f) => `${f.kind} ${f.name}`);
};

test("a surface inside the near plane is named, one well ahead of it is not", () => {
  assert.deepEqual(faults([wall(-0.08)]), ["near wall"]);
  assert.deepEqual(faults([wall(-1)]), []);
});

test("glass, fog, screen overlays and hidden parts are not walls", () => {
  const hidden = wall(-0.08);
  hidden.visible = false;
  assert.deepEqual(
    faults([
      wall(-0.08, new THREE.MeshPhysicalMaterial({ transmission: 1 })),
      wall(-0.08, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })),
      wall(-0.08, new THREE.MeshBasicMaterial({ depthTest: false })),
      hidden,
    ]),
    [],
  );
});

test("a viewpoint inside a head sees only its back faces and is left alone", () => {
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), solid());
  head.name = "head";
  assert.deepEqual(faults([head]), []);
});

test("a lens that passed through a thin wall since the frame before has crossed it", () => {
  assert.deepEqual(faults([wall(0.5)], new THREE.Vector3(0, 0, 1)), ["crossed wall"]);
  assert.deepEqual(faults([wall(0.5)], new THREE.Vector3(0, 0, 0.2)), []);
});

test("where clipping planes cut a hole in a wall there is nothing to hit", () => {
  const cut = () => new THREE.MeshStandardMaterial({ clippingPlanes: [new THREE.Plane(new THREE.Vector3(1, 0, 0), -0.5)] });
  assert.deepEqual(faults([wall(-0.08, cut())]), []);
  assert.deepEqual(faults([wall(0.5, cut())], new THREE.Vector3(0, 0, 1)), []);
  const corner = new THREE.MeshStandardMaterial({
    clipIntersection: true,
    clippingPlanes: [new THREE.Plane(new THREE.Vector3(1, 0, 0), -0.5), new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.5)],
  });
  assert.deepEqual(faults([wall(-0.08, corner)]), []);
  const kept = new THREE.MeshStandardMaterial({ clippingPlanes: [new THREE.Plane(new THREE.Vector3(1, 0, 0), 0.01)] });
  assert.deepEqual(faults([wall(-0.08, kept)]), ["near wall"]);
});

test("one seat of an instanced row and a posed person are seen where they are drawn", () => {
  const seats = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.3, 0.02), solid(), 2);
  seats.name = "seats";
  seats.setMatrixAt(0, new THREE.Matrix4().makeTranslation(5, 0, -1));
  seats.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -0.08));
  assert.deepEqual(faults([seats]), ["near seats"]);

  const geometry = new THREE.BoxGeometry(0.3, 0.3, 0.02);
  const count = geometry.attributes.position!.count;
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) weights[i * 4] = 1;
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const bone = new THREE.Bone();
  const person = new THREE.SkinnedMesh(geometry, solid());
  person.name = "guard";
  person.add(bone);
  person.bind(new THREE.Skeleton([bone]));
  bone.position.set(0, 0, -0.08);
  assert.deepEqual(faults([person]), ["near guard"]);
  bone.position.set(0, 0, -2);
  assert.deepEqual(faults([person]), []);
});
