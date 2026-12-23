import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { clipFacts } from "../src/clip-facts";

const yaw = (deg: number) =>
  new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    THREE.MathUtils.degToRad(deg),
  );

const clip = (duration: number, hips: [number, number, number][], turnDeg = 0, armEndDeg = 0) =>
  new THREE.AnimationClip("mixamo.com", duration, [
    new THREE.VectorKeyframeTrack(
      "mixamorigHips.position",
      hips.map((_, i) => (i * duration) / (hips.length - 1)),
      hips.flat(),
    ),
    new THREE.QuaternionKeyframeTrack(
      "mixamorigHips.quaternion",
      [0, duration],
      [...yaw(0).toArray(), ...yaw(turnDeg).toArray()],
    ),
    new THREE.QuaternionKeyframeTrack(
      "mixamorigLeftArm.quaternion",
      [0, duration],
      [
        ...new THREE.Quaternion().toArray(),
        ...new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(armEndDeg))
          .toArray(),
      ],
    ),
  ]);

describe("clipFacts measures a Mixamo clip from its hips, in metres", () => {
  test("a walk cycle: forward at its pace, ends as it starts so it loops, standing", () => {
    const f = clipFacts(
      clip(1.5, [
        [0, 100, 0],
        [0, 103, 60],
        [0, 100, 120],
      ]),
    );
    expect(f).toMatchObject({
      seconds: 1.5,
      moves: "forward",
      loops: true,
      from: "stand",
      to: "stand",
      rise: 0,
    });
    expect(f.speed).toBeCloseTo(0.8, 2);
  });

  test("walking backwards and sideways are named by the way the body goes", () => {
    expect(
      clipFacts(
        clip(1, [
          [0, 100, 0],
          [0, 100, -80],
        ]),
      ).moves,
    ).toBe("back");
    expect(
      clipFacts(
        clip(1, [
          [0, 100, 0],
          [70, 100, 0],
        ]),
      ).moves,
    ).toBe("left");
    expect(
      clipFacts(
        clip(1, [
          [0, 100, 0],
          [-70, 100, 0],
        ]),
      ).moves,
    ).toBe("right");
  });

  test("going diagonally names both ways", () => {
    expect(
      clipFacts(
        clip(1, [
          [0, 100, 0],
          [60, 100, 60],
        ]),
      ).moves,
    ).toBe("forward left");
    expect(
      clipFacts(
        clip(1, [
          [0, 100, 0],
          [-50, 100, -60],
        ]),
      ).moves,
    ).toBe("back right");
  });

  test("a single held pose is a pose, not a loop", () => {
    const f = clipFacts(
      clip(0.03, [
        [0, 100, 0],
        [0, 100, 0],
      ]),
    );
    expect(f).toMatchObject({ pose: true, loops: false });
    expect(
      clipFacts(
        clip(1, [
          [0, 100, 0],
          [0, 103, 60],
          [0, 100, 120],
        ]),
      ).pose,
    ).toBe(false);
  });

  test("sitting down stays on the spot, does not loop, and ends low", () => {
    const f = clipFacts(
      clip(
        2,
        [
          [0, 100, 0],
          [0, 50, 5],
        ],
        0,
        80,
      ),
    );
    expect(f).toMatchObject({ moves: "in place", loops: false, from: "stand", to: "low" });
  });

  test("a turn on the spot gives its net turn, a body ending on the floor is lying", () => {
    expect(
      clipFacts(
        clip(
          2,
          [
            [0, 100, 0],
            [0, 100, 0],
          ],
          90,
        ),
      ).turn,
    ).toBe(90);
    expect(
      clipFacts(
        clip(2, [
          [0, 100, 0],
          [0, 15, 0],
        ]),
      ).to,
    ).toBe("lying");
  });
});

describe("with the clip's own skeleton, posture follows the body, not only the hips height", () => {
  const rig = new THREE.Group();
  const hips = new THREE.Bone();
  hips.name = "mixamorigHips";
  const head = new THREE.Bone();
  head.name = "mixamorigHead";
  head.position.set(0, 60, 0);
  hips.add(head);
  rig.add(hips);
  const bendTo = (tiltDeg: number, endHipsCm: number) => {
    const tilt = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      THREE.MathUtils.degToRad(tiltDeg),
    );
    return new THREE.AnimationClip("mixamo.com", 2, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 2], [0, 100, 0, 0, endHipsCm, 0]),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 2],
        [0, 0, 0, 1, ...tilt.toArray()],
      ),
    ]);
  };

  test("lying on a bed keeps the hips high but the body flat", () => {
    expect(clipFacts(bendTo(90, 70), rig)).toMatchObject({ from: "stand", to: "lying" });
  });

  test("a crouched sneak leans far forward on bent legs and is low, not lying", () => {
    expect(clipFacts(bendTo(60, 73), rig)).toMatchObject({ from: "stand", to: "low" });
  });

  test("a zero-duration single-keyframe pose reports zero speed and in place instead of NaN", () => {
    const held = new THREE.AnimationClip("held", 0, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0], [0, 100, 0]),
      new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0], [0, 0, 0, 1]),
    ]);
    const facts = clipFacts(held, rig);
    expect(Number.isFinite(facts.speed)).toBe(true);
    expect(facts).toMatchObject({
      seconds: 0,
      speed: 0,
      moves: "in place",
      pose: true,
      loops: false,
      from: "stand",
      to: "stand",
    });
  });
});
