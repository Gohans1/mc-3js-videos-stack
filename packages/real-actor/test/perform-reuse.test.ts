import { describe, expect, test } from "bun:test";

import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { perform } from "../src/perform";

const bone = (name: string, at: [number, number, number], parent: THREE.Object3D) => {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...at);
  parent.add(b);
  return b;
};

const rocketboxLike = () => {
  const person = new THREE.Group();
  const armature = new THREE.Group();
  armature.rotation.x = -Math.PI / 2;
  armature.scale.setScalar(0.01);
  person.add(armature);
  const hips = bone("mixamorigHips", [0, 0, 100], armature);
  hips.rotation.x = Math.PI / 2;
  const hand = bone("mixamorigRightHand", [-40, 30, 0], hips);
  person.updateMatrixWorld(true);
  return { person, hips, hand };
};

const seated = () =>
  new THREE.AnimationClip("sit", 1, [
    new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0, 40, 0, 0, 40]),
  ]);

const wave = () =>
  new THREE.AnimationClip("wave", 1, [
    new THREE.QuaternionKeyframeTrack(
      "mixamorigRightHand.quaternion",
      [0, 1],
      [0, 0, 0, 1, 0, 0, 0, 1],
    ),
  ]);

describe("perform on a person who has already performed", () => {
  test("a second perform() starts from the person's own rest, not from the pose the first left", () => {
    const { person, hips } = rocketboxLike();
    perform(person, { sit: { motion: seated(), once: true } }, [
      { t: 0, at: [0, 0], act: "sit" },
    ]).at(0.5);
    person.updateMatrixWorld(true);
    expect(hips.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(0.4, 5);

    perform(person, { wave: { motion: wave() } }, [{ t: 0, at: [0, 0], act: "wave" }]).at(0.5);

    person.updateMatrixWorld(true);
    expect(hips.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(1, 5);
  });

  test("a clone of a person who performed starts from the original rest too", () => {
    const { person } = rocketboxLike();
    perform(person, { sit: { motion: seated(), once: true } }, [
      { t: 0, at: [0, 0], act: "sit" },
    ]).at(0.5);
    const copy = clone(person);

    perform(copy, { wave: { motion: wave() } }, [{ t: 0, at: [0, 0], act: "wave" }]).at(0.5);

    copy.updateMatrixWorld(true);
    const hips = copy.getObjectByName("mixamorigHips")!;
    expect(hips.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(1, 5);
  });

  test("perform() on a person leaves someone posed and parented under them alone", () => {
    const carrier = rocketboxLike();
    const carried = rocketboxLike();
    carrier.hand.add(carried.person);
    perform(carried.person, { sit: { motion: seated(), once: true } }, [
      { t: 0, at: [0, 0], act: "sit" },
    ]).at(0.5);

    perform(carrier.person, { wave: { motion: wave() } }, [{ t: 0, at: [0, 0], act: "wave" }]);

    expect(carried.hips.position.z).toBeCloseTo(40, 5);
  });

  test("at() faces the cue's yaw even after something left the person turned by a quaternion", () => {
    const { person } = rocketboxLike();
    const show = perform(person, { wave: { motion: wave() } }, [
      { t: 0, at: [0, 0], act: "wave", yaw: 0.2 },
    ]);
    person.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (170 * Math.PI) / 180);

    show.at(0.5);

    const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(person.quaternion);
    expect(Math.atan2(ahead.x, ahead.z)).toBeCloseTo(0.2, 5);
  });
});
