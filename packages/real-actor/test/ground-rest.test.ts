import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { type Cue, perform } from "../src/perform";
import { clipOf, quat, skinnedRig } from "./body-rig";

const FACE_UP = quat(-Math.PI / 2);
const lying = () => clipOf("lie", 1, [[0, 0.07, 0]], { Hips: [FACE_UP] });
const sitting = () =>
  clipOf("sit", 1, [[0, 0.55, 0]], {
    LeftUpLeg: [quat(-Math.PI / 2)],
    RightUpLeg: [quat(-Math.PI / 2)],
    LeftLeg: [quat(Math.PI / 2)],
    RightLeg: [quat(Math.PI / 2)],
  });

const still = (at: Cue["at"] = [0, 0]): Cue[] => [{ t: 0, at, act: "a", yaw: 0 }];
const hipsOf = (hips: THREE.Object3D) => hips.getWorldPosition(new THREE.Vector3());

describe("a body rests on the ground", () => {
  test("a lying body is lifted until nothing of it is under the floor, and still touches it", () => {
    const { person, lowest } = skinnedRig();
    const show = perform(person, { a: { motion: lying() } }, still());
    show.at(0.5);
    expect(lowest()).toBeGreaterThan(-0.015);
    expect(lowest()).toBeLessThan(0.015);
  });

  test("a fall meets the floor when the body gets there, not before", () => {
    const { person, hips, lowest } = skinnedRig();
    const fall = clipOf(
      "fall",
      1,
      [
        [0, 0.95, 0],
        [0, 0.5, 0],
        [0, 0.07, 0],
      ],
      { Hips: [quat(0), FACE_UP, FACE_UP] },
    );
    const show = perform(person, { a: { motion: fall, once: true } }, still());
    show.at(0.25);
    expect(hipsOf(hips).y).toBeCloseTo(0.725, 2);
    show.at(0.999);
    expect(lowest()).toBeGreaterThan(-0.015);
  });

  test("on a slope the lying body tilts with it instead of hovering at one end", () => {
    const { person, hips } = skinnedRig();
    const groundAt = (_: number, z: number) => -0.25 * z;
    const show = perform(person, { a: { motion: lying() } }, still(), { groundAt });
    show.at(0);
    const head = person.getObjectByName("mixamorigHead")!.getWorldPosition(new THREE.Vector3());
    const rise = (head.y - hipsOf(hips).y) / (head.z - hipsOf(hips).z);
    expect(rise).toBeCloseTo(-0.25, 1);
  });

  test("a sitter is not pushed, and an act that asks for the drawn pose keeps it", () => {
    const sitter = skinnedRig();
    perform(sitter.person, { a: { motion: sitting() } }, still()).at(0);
    expect(hipsOf(sitter.hips).y).toBeCloseTo(0.55, 5);

    const drawn = skinnedRig();
    perform(drawn.person, { a: { motion: lying(), natural: false } }, still()).at(0);
    expect(hipsOf(drawn.hips).y).toBeCloseTo(0.07, 5);
  });

  test("a cue that set its own height is the floor for a lying body there", () => {
    const { person, lowest } = skinnedRig();
    perform(person, { a: { motion: lying() } }, still([0, 0.6, 0])).at(0);
    expect(lowest(() => 0.6)).toBeGreaterThan(-0.015);
  });
});

describe("climbing and falling between heights", () => {
  const climb = () =>
    clipOf("climb", 1, [
      [0, 1, 0],
      [0, 1.2, 0],
      [0, 1.4, 0],
    ]);

  test("a rising loop is carried up by the cue heights without snapping back", () => {
    const { person, hips } = skinnedRig();
    const show = perform(person, { a: { motion: climb() } }, [
      { t: 0, at: [0, 0, 0], act: "a", yaw: 0 },
      { t: 5, at: [0, 2, 0], act: "a" },
      { t: 7, at: [0, 2, 0], act: "a" },
    ]);
    expect(show.facts.a!.speed).toBeCloseTo(0.4, 2);
    expect(show.warnings).toEqual([]);
    const height = (t: number) => (show.at(t), hipsOf(hips).y);
    for (let t = 0.1; t < 5; t += 0.1) expect(height(t) - height(t - 0.1)).toBeCloseTo(0.04, 3);
    expect(height(6)).toBeCloseTo(height(5), 3);
  });

  test("a collapse off a height falls under gravity and lands on the lower floor", () => {
    const { person } = skinnedRig();
    const collapse = clipOf(
      "collapse",
      1,
      [
        [0, 0.95, 0],
        [0, 0.95, 0],
        [0, 0.6, 0],
        [0, 0.15, 0],
        [0, 0.15, 0],
      ],
      { Hips: [quat(0), quat(0), quat(-Math.PI / 4), FACE_UP, FACE_UP] },
    );
    const show = perform(person, { a: { motion: collapse, once: true } }, [
      { t: 0, at: [0, 3, 0], act: "a", yaw: 0 },
      { t: 3, at: [0, 0, 0], act: "a" },
    ]);
    const hips = person.getObjectByName("mixamorigHips")!;
    const height = (t: number) => (show.at(t), hipsOf(hips).y);
    const step = 0.1;
    for (const t of [0.6, 0.8, 1])
      expect((height(t + step) - 2 * height(t) + height(t - step)) / step ** 2).toBeCloseTo(-9.81, 0);
    expect(height(2.5)).toBeCloseTo(0.15, 1);
  });
});
