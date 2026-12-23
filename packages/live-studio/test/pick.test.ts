import { expect, test } from "bun:test";

import * as THREE from "three";

import { pickAt } from "../render/pick";

const plane = (name: string, z: number, material: THREE.MeshBasicMaterialParameters = {}) => {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial(material));
  mesh.name = name;
  mesh.position.z = z;
  return mesh;
};

test("a pick names what is drawn there, through glass and hidden things, down to the instance", () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  const hidden = plane("hidden", -2);
  hidden.visible = false;
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 2);
  posts.name = "posts";
  posts.computeBoundingSphere();
  posts.setMatrixAt(0, new THREE.Matrix4().makeTranslation(40, 0, 0));
  posts.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -8));
  const staleSphere = posts.boundingSphere!.clone();
  const fence = new THREE.Group();
  fence.name = "fence";
  fence.add(posts);
  scene.add(hidden, plane("glass", -4, { transparent: true, opacity: 0.3 }), fence, plane("wall", -20));

  const layers = pickAt(scene, camera, [0.5, 0.5], [[fence, "the fence"]]);

  expect(layers.map((layer) => layer.split("\n")[0])).toEqual([
    "glass",
    'fence > posts (label "the fence")',
  ]);
  expect(layers[1]).toContain("instance 1 of 2 at [0,0,-8]");
  expect(posts.boundingSphere).toEqual(staleSphere);
  expect(pickAt(scene, camera, [0.6, 0.4]).map((layer) => layer.split("\n")[0])).toEqual(["glass", "wall"]);
});
