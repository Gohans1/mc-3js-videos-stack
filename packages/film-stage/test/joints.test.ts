import { expect, test } from "bun:test";
import * as THREE from "three";

import { createJoints } from "../src/joints.ts";

function cabinetWithHingedDoorAndDrawer() {
  const model = new THREE.Group();
  const shapes = new THREE.Group();
  shapes.position.set(0, 0.5, 0);
  model.add(shapes);
  const add = (name: string, at: [number, number, number], joint?: object) => {
    const part = new THREE.Object3D();
    part.name = name;
    part.position.set(at[0], at[1] - 0.5, at[2]);
    if (joint) part.userData.joints = [joint];
    shapes.add(part);
    return part;
  };
  add("body", [0, 0, 0]);
  const handle = add("handle", [0.4, 1, 0.5], { type: "fixed", parent: "door", axis: [0, 1, 0] });
  const door = add("door", [0, 1, 0.5], {
    type: "revolute",
    parent: "body",
    pivot: [-0.5, 1, 0.5],
    axis: [0, 1, 0],
    min: -90,
    max: 0,
  });
  const drawer = add("drawer", [0, 0.2, 0], {
    type: "prismatic",
    parent: "body",
    axis: [0, 0, 1],
    min: 0,
    max: 0.4,
  });
  return { model, door, handle, drawer };
}

const placeOf = (node: THREE.Object3D) =>
  node
    .getWorldPosition(new THREE.Vector3())
    .toArray()
    .map((x) => Math.round(x * 1000) / 1000 + 0);

test("a door turns about its hinge and takes its handle along, wherever the model stands", () => {
  const { model, door, handle } = cabinetWithHingedDoorAndDrawer();
  const joints = createJoints(model);
  joints.pose({ door: -90 });
  expect(placeOf(door)).toEqual([-0.5, 1, 1]);
  expect(placeOf(handle)).toEqual([-0.5, 1, 1.4]);
  model.position.set(10, 0, 0);
  expect(placeOf(handle)).toEqual([9.5, 1, 1.4]);
});

test("a pose says where every part is: it stops at the limits and does not add up", () => {
  const { model, door, drawer } = cabinetWithHingedDoorAndDrawer();
  const joints = createJoints(model);
  joints.pose({ drawer: 5, door: -45 });
  expect(placeOf(drawer)).toEqual([0, 0.2, 0.4]);
  joints.pose({ drawer: 0.1 });
  expect(placeOf(drawer)).toEqual([0, 0.2, 0.1]);
  expect(placeOf(door)).toEqual([0, 1, 0.5]);
});

test("the parts that move are listed, and a wrong name says which there are", () => {
  const joints = createJoints(cabinetWithHingedDoorAndDrawer().model);
  expect(joints.parts).toEqual([
    { part: "door", moves: "turns", min: -90, max: 0 },
    { part: "drawer", moves: "slides", min: 0, max: 0.4 },
  ]);
  expect(() => joints.pose({ lid: 1 })).toThrow('no moving part "lid"; it has door, drawer');
});
