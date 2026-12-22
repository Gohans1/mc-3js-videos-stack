import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { perform } from "../src/perform";

const rig = () => {
  const person = new THREE.Group();
  const armature = new THREE.Group();
  armature.rotation.x = -Math.PI / 2;
  armature.scale.setScalar(0.01);
  person.add(armature);
  const hips = new THREE.Bone();
  hips.name = "mixamorigHips";
  hips.position.set(0, 0, 100);
  hips.rotation.x = Math.PI / 2;
  armature.add(hips);
  person.updateMatrixWorld(true);
  return { person, hips };
};

const walk = (metresPerCycle: number) =>
  new THREE.AnimationClip("walk", 1, [
    new THREE.VectorKeyframeTrack(
      "mixamorigHips.position",
      [0, 0.5, 1],
      [0, 0, 100, 0, (-100 * metresPerCycle) / 2, 103, 0, -100 * metresPerCycle, 100],
    ),
  ]);

const hipsAt = (person: THREE.Object3D, hips: THREE.Object3D) => {
  person.updateMatrixWorld(true);
  return hips.getWorldPosition(new THREE.Vector3());
};

describe("perform cues that are reached off camera", () => {
  test("a jump cue is reached on a cut: the leg before holds its place and nothing slides", () => {
    const { person, hips } = rig();
    const show = perform(person, { idle: { motion: walk(0) } }, [
      { t: 0, at: [0, 0], act: "idle" },
      { t: 2, at: [10, 0], act: "idle", jump: true, yaw: Math.PI },
    ]);
    show.at(1.9);
    expect(hipsAt(person, hips).x).toBeCloseTo(0, 2);
    expect(person.visible).toBe(true);
    show.at(2);
    expect(person.position.x).toBeCloseTo(10, 2);
    expect(person.rotation.y).toBeCloseTo(Math.PI, 3);
    expect(show.warnings).toEqual([]);
  });

  test("an off cue takes the person out of the picture, and the leg before it walks to its place", () => {
    const { person } = rig();
    const show = perform(person, { walk: { motion: walk(1) } }, [
      { t: 0, at: [0, 0], act: "walk" },
      { t: 3, at: [0, 3], act: "walk", off: true },
    ]);
    show.at(1.5);
    expect(person.position.z).toBeCloseTo(1.5, 2);
    expect(person.visible).toBe(true);
    show.at(3.5);
    expect(person.visible).toBe(false);
    expect(show.warnings).toEqual([]);
  });
});
