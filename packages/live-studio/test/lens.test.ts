import assert from "node:assert/strict";
import { test } from "node:test";

import * as THREE from "three";

import { type LensOptions, lensFaults } from "../checks/lens";

const solid = () => new THREE.MeshStandardMaterial();
const wall = (z: number, material: THREE.Material = solid(), name = "wall") => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.02), material);
  mesh.position.z = z;
  mesh.name = name;
  return mesh;
};
const faults = (objects: THREE.Object3D[], from?: THREE.Vector3, options?: LensOptions) => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);
  scene.add(camera, ...objects);
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  return lensFaults(scene, camera, from, options).map((f) => `${f.kind} ${f.name}`);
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

const block = (width: number, height: number, depth: number, material: THREE.Material = solid()) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.name = "block";
  return mesh;
};

const person = (geometry: THREE.BufferGeometry, ...bones: THREE.Bone[]) => {
  const count = geometry.attributes.position!.count;
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) weights[i * 4] = 1;
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const mesh = new THREE.SkinnedMesh(geometry, solid());
  mesh.name = "guard";
  mesh.add(bones[0]!);
  mesh.bind(new THREE.Skeleton(bones));
  return mesh;
};

test("a still lens inside a one-sided closed solid is named, however far its faces are", () => {
  assert.deepEqual(faults([block(3, 3, 0.5)]), ["inside block"]);
  const mirrored = block(3, 3, 0.5);
  mirrored.scale.x = -1;
  assert.deepEqual(faults([mirrored]), ["inside block"]);
});

test("a room drawn from inside and a shell with a side missing are not solids", () => {
  const room = (side: THREE.Side) => block(3, 3, 3, new THREE.MeshStandardMaterial({ side }));
  assert.deepEqual(faults([room(THREE.BackSide)]), []);
  assert.deepEqual(faults([room(THREE.DoubleSide)]), []);
  const open = block(3, 3, 0.5);
  const index = [...open.geometry.index!.array];
  open.geometry.setIndex([...index.slice(0, 12), ...index.slice(18)]);
  assert.deepEqual(faults([open]), []);
});

test("a lens in a person's body is named, one at the eyes of its own head is not", () => {
  const body = () => {
    const hips = new THREE.Bone();
    const head = new THREE.Bone();
    head.name = "Bip01_Head";
    head.position.y = 0.75;
    hips.add(head);
    const upper = person(new THREE.BoxGeometry(0.4, 1.8, 0.4), hips, head);
    upper.material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
    const lower = new THREE.SkinnedMesh(upper.geometry.clone(), upper.material);
    lower.bind(new THREE.Skeleton([hips, head]), upper.bindMatrix);
    const index = [...upper.geometry.index!.array];
    upper.geometry.setIndex(index.slice(0, 18));
    lower.geometry.setIndex(index.slice(18));
    lower.name = "guard";
    upper.add(lower);
    return upper;
  };
  assert.deepEqual(faults([body()]), ["inside guard"]);
  const field = new THREE.Group();
  const steward = Object.assign(new THREE.Group(), { name: "Steward", soleNow: () => 0 });
  field.add(steward.add(body()));
  assert.deepEqual(faults([field], undefined, { labels: new Map([[field, "Field"]]) }), ["inside Steward"]);
  const own = body();
  own.position.y = -0.75;
  assert.deepEqual(faults([own]), []);
  const passed = body();
  passed.position.z = 0.5;
  assert.deepEqual(faults([passed], new THREE.Vector3(0, 0, 1)), ["crossed guard"]);
});

test("a mirrored surface is still seen from its drawn side", () => {
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), solid());
  pane.name = "pane";
  pane.position.z = -0.08;
  pane.scale.x = -1;
  assert.deepEqual(faults([pane]), ["near pane"]);
});

test("meshes marked skipClearance or on a layer the camera does not draw are left out", () => {
  const skipped = wall(-0.08);
  skipped.userData.skipClearance = true;
  const unseen = wall(-0.08);
  unseen.layers.set(1);
  assert.deepEqual(faults([skipped, unseen]), []);
});

test("a turned instance reaches where it is drawn, and a moved one is followed", () => {
  const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 0.02, 0.02), solid(), 1);
  beams.name = "beams";
  const rows = new WeakMap();
  const place = (matrix: THREE.Matrix4) => {
    beams.setMatrixAt(0, matrix);
    beams.instanceMatrix.needsUpdate = true;
    return faults([beams], undefined, { rows });
  };
  const endOn = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0, 0, -1.1);
  assert.deepEqual(place(endOn), ["near beams"]);
  assert.deepEqual(place(new THREE.Matrix4().makeTranslation(5, 0, -1)), []);
  assert.deepEqual(place(endOn), ["near beams"]);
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

  const bone = new THREE.Bone();
  const guard = person(new THREE.BoxGeometry(0.3, 0.3, 0.02), bone);
  bone.position.set(0, 0, -0.08);
  assert.deepEqual(faults([guard]), ["near guard"]);
  bone.position.set(0, 0, -2);
  assert.deepEqual(faults([guard]), []);
});
