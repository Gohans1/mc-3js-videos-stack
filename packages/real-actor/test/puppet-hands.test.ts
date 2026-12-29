import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { puppet, solidRod } from "../src/puppet";

const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"] as const;
const FLESH = 0.0085;

function makeBone(name: string, pos: [number, number, number], parent: THREE.Object3D): THREE.Bone {
  const bone = new THREE.Bone();
  bone.name = `mixamorig${name}`;
  bone.position.set(...pos);
  parent.add(bone);
  return bone;
}

function armsOut() {
  const person = new THREE.Group();
  const neck = makeBone("Neck", [0, 1.5, 0], person);
  makeBone("Head", [0, 0.1, 0], neck);
  for (const [side, out] of [["Left", 1], ["Right", -1]] as const) {
    const arm = makeBone(`${side}Arm`, [0.2 * out, 1.4, 0], person);
    const fore = makeBone(`${side}ForeArm`, [0.28 * out, 0, 0], arm);
    const hand = makeBone(`${side}Hand`, [0.24 * out, 0, 0], fore);
    for (const [i, finger] of FINGERS.entries()) {
      const first = makeBone(`${side}Hand${finger}1`, [0.06 * out, 0, (2 - i) * 0.018], hand);
      const second = makeBone(`${side}Hand${finger}2`, [0.03 * out, 0, 0], first);
      makeBone(`${side}Hand${finger}3`, [0.022 * out, 0, 0], second);
    }
  }
  person.updateMatrixWorld(true);
  return person;
}

const at = (person: THREE.Object3D, name: string) =>
  person.getObjectByName(`mixamorig${name}`)!.getWorldPosition(new THREE.Vector3());

function along(person: THREE.Object3D, finger: (typeof FINGERS)[number]) {
  const last = person.getObjectByName(`mixamorigLeftHand${finger}3`)!;
  const points = [1, 2, 3].map((k) => at(person, `LeftHand${finger}${k}`));
  points.push(last.localToWorld(last.position.clone().multiplyScalar(0.95)));
  return points.flatMap((p, i) => (i ? [p.clone().lerp(points[i - 1]!, 0.45), p] : []));
}

describe("puppet hands", () => {
  test("close lays every finger on the thing in the hand without sinking into it", () => {
    const person = armsOut();
    const wrist = at(person, "LeftHand");
    const under = wrist.clone().add(new THREE.Vector3(0.09, -0.032, 0));
    const rod = solidRod(
      under.clone().setZ(-0.1),
      under.clone().setZ(0.1),
      0.016,
    );

    puppet(person).hands.Left.close(rod);
    person.updateMatrixWorld(true);

    for (const finger of FINGERS.slice(1)) {
      const nearest = Math.min(...along(person, finger).map((p) => rod(p) - FLESH));
      expect(nearest).toBeGreaterThan(-0.001);
      expect(nearest).toBeLessThan(0.002);
    }
  });

  test("close lifts fingers and thumb out of a thing the flat hand already cuts through", () => {
    const person = armsOut();
    const under = at(person, "LeftHand").add(new THREE.Vector3(0.09, -0.01, 0));
    const rod = solidRod(under.clone().setZ(-0.1), under.clone().setZ(0.1), 0.016);

    puppet(person).hands.Left.close(rod);
    person.updateMatrixWorld(true);

    for (const finger of FINGERS)
      expect(Math.min(...along(person, finger).map((p) => rod(p) - FLESH))).toBeGreaterThan(-0.001);
  });

  test("orient points the fingers and palm the way asked and leaves the wrist where it is", () => {
    const person = armsOut();
    const hand = puppet(person).hands.Left;
    const before = at(person, "LeftHand");

    const along = new THREE.Vector3(Math.sqrt(3) / 2, 0, 0.5);
    const palm = new THREE.Vector3(0, -0.5, Math.sqrt(3) / 2).projectOnPlane(along).normalize();

    hand.orient(along, palm);
    const now = hand.basis();

    expect(now.along.angleTo(along)).toBeLessThan(0.01);
    expect(now.palm.angleTo(palm)).toBeLessThan(0.01);
    expect(now.at.distanceTo(before)).toBeLessThan(1e-6);
  });
});
