import { expect, test } from "bun:test";
import * as THREE from "three";

import { isDistalBone, pickSupportHit } from "../checks/pops.mjs";

test("isDistalBone excludes Mixamo/Rocketbox finger phalanges and toe bases while keeping limbs, hands, and feet", () => {
  for (const excluded of [
    "mixamorigLeftHandThumb1",
    "mixamorigRightHandThumb3",
    "mixamorigLeftHandIndex2",
    "mixamorigRightHandMiddle4",
    "LeftHandRing1",
    "mixamorigRightHandPinky3",
    "mixamorigLeftToeBase",
    "mixamorigRightToeBase",
    "LeftToe_End",
    "RightToe_End",
  ]) {
    expect(isDistalBone(excluded)).toBe(true);
  }
  for (const kept of [
    "mixamorigHips",
    "mixamorigLeftHand",
    "mixamorigRightHand",
    "mixamorigLeftFoot",
    "mixamorigRightFoot",
    "mixamorigLeftForeArm",
    "mixamorigRightLeg",
    "laR",
    "uaL",
    "",
  ]) {
    expect(isDistalBone(kept)).toBe(false);
  }
});

test("pickSupportHit breaks coplanar ties deterministically by id regardless of raycast hit order", () => {
  const a = { distance: 0.03001, id: "aaa-grass" };
  const b = { distance: 0.03, id: "bbb-shadow" };
  const deeper = { distance: 0.04, id: "000-basement" };

  expect(pickSupportHit([a, b, deeper])?.id).toBe("aaa-grass");
  expect(pickSupportHit([b, a, deeper])?.id).toBe("aaa-grass");
  expect(pickSupportHit([deeper, b, a])?.id).toBe("aaa-grass");
  expect(pickSupportHit([deeper])?.id).toBe("000-basement");
  expect(pickSupportHit([])).toBeNull();

  const geo = new THREE.PlaneGeometry(4, 4);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial();
  const m1 = new THREE.Mesh(geo, mat);
  const m2 = new THREE.Mesh(geo, mat);
  m1.uuid = "1111-first";
  m2.uuid = "2222-second";
  m1.updateMatrixWorld(true);
  m2.updateMatrixWorld(true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0.03, 0), new THREE.Vector3(0, -1, 0), 0, 0.06);
  const fromOrder1 = ray
    .intersectObjects([m1, m2], false)
    .map((h) => ({ distance: h.distance, id: h.object.uuid }));
  const fromOrder2 = ray
    .intersectObjects([m2, m1], false)
    .map((h) => ({ distance: h.distance, id: h.object.uuid }));
  expect(pickSupportHit(fromOrder1)?.id).toBe("1111-first");
  expect(pickSupportHit(fromOrder2)?.id).toBe("1111-first");
});
