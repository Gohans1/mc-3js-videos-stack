import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { danceOutroCamera, danceOutroCues, danceOutroFace } from "../src/dance-outro";
import { perform } from "../src/perform";

const groundDistance = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);

function dancerRig() {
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
  return person;
}

function swayReliefClip() {
  const standing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  return new THREE.AnimationClip("relief", 5.8, [
    new THREE.QuaternionKeyframeTrack(
      "mixamorigHips.quaternion",
      [0, 0.3, 0.73, 1.56, 5.8],
      [0, 31, 56, -38, 0].flatMap((deg) =>
        new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(deg))
          .multiply(standing)
          .toArray(),
      ),
    ),
  ]);
}

function danceLoopClip() {
  return new THREE.AnimationClip("dance", 1, [
    new THREE.VectorKeyframeTrack(
      "mixamorigHips.position",
      [0, 0.5, 1],
      [0, 0, 100, 0, 0, 104, 0, 0, 100],
    ),
  ]);
}

describe("dance outro: a relieved shake-off into a looping dance while the camera pushes in", () => {
  test("the camera only ever moves closer to the dancer and lands on the film's last frame", () => {
    const keys = danceOutroCamera({ at: [2, -3], relief: 18.64, dance: 19.79, end: 21.04 });

    const distances = keys.map((key) => groundDistance(key.p, [2, 0, -3]));
    expect(distances).toEqual([...distances].sort((a, b) => b - a));
    expect(distances.at(-1)).toBeLessThan(distances[0]! - 1);
    expect(keys.at(-1)!.t).toBe(21.04);
  });

  test("the camera stands in front of the dancer whichever way they face", () => {
    const facingPlusX = danceOutroCamera({
      at: [2, -3],
      yaw: Math.PI / 2,
      relief: 10,
      end: 13,
    });

    for (const key of facingPlusX) {
      expect(key.p[0]).toBeGreaterThan(2 + 2);
      expect(Math.abs(key.p[2] - -3)).toBeLessThan(0.5);
    }
  });

  test("the dancer shakes off then dances on the same spot, facing the same way", () => {
    const cues = danceOutroCues({ at: [2, -3], yaw: 0.4, relief: 10, dance: 11.2, end: 13 });

    expect(cues).toEqual([
      { t: 10, at: [2, -3], act: "outroRelief", yaw: 0.4 },
      { t: 11.2, at: [2, -3], act: "outroDance", yaw: 0.4 },
    ]);
  });

  test("with no dance time given, the dance starts 1.15 s into the shake-off", () => {
    const cues = danceOutroCues({ at: [0, 0], relief: 10, end: 13 });

    expect(cues[1]!.t).toBeCloseTo(11.15, 6);
  });

  test("the face is neutral before the shake-off and smiling once the dance starts", () => {
    const spec = { at: [0, 0] as [number, number], relief: 10, dance: 11.15, end: 13 };

    expect(danceOutroFace(spec, 9.9).mouthSmileLeft).toBe(0);
    expect(danceOutroFace(spec, 11.15).mouthSmileLeft).toBeCloseTo(0.75, 6);
  });

  test("danceOutroCues performed with a trimmed swaying relief clip keeps yaw steady with no warnings", () => {
    const acts = {
      outroRelief: { motion: swayReliefClip(), once: true, from: 0.3, rate: 1.1 },
      outroDance: { motion: danceLoopClip() },
    };

    for (const yaw of [0.4, undefined]) {
      const person = dancerRig();
      const spec = { at: [2, -3] as [number, number], yaw, relief: 1, end: 4 };
      const show = perform(person, acts, danceOutroCues(spec));
      const expectedYaw = yaw ?? 0;

      expect(show.warnings).toEqual([]);
      expect(show.facts.outroRelief!.turned).toBe(0);
      for (const t of [1, 1.5, 2.14, 2.15, 2.5, 4]) {
        show.at(t);
        expect(person.rotation.y).toBeCloseTo(expectedYaw, 6);
      }
    }
  });
});
