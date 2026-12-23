import { describe, expect, test } from "bun:test";

import * as THREE from "three";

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
  bone("mixamorigLeftToeBase", [10, -95, 12], hips);
  bone("mixamorigRightToeBase", [-10, -95, 12], hips);
  person.updateMatrixWorld(true);
  return { person, hips };
};

const hipsTrack = (name: string, duration: number, frames: [number, number, number][]) =>
  new THREE.AnimationClip(name, duration, [
    new THREE.VectorKeyframeTrack(
      "mixamorigHips.position",
      frames.map((_, i) => (i * duration) / (frames.length - 1)),
      frames.flat(),
    ),
  ]);

const inPlaceWalk = () =>
  hipsTrack("Walk_Loop", 1, [
    [0, 0, 100],
    [0, 0, 106],
    [0, 0, 100],
  ]);

const idleClip = () =>
  hipsTrack("Idle_Loop", 1, [
    [0, 0, 100],
    [0, 0, 100],
  ]);

const riseClip = () =>
  hipsTrack("Rise", 4, [
    [0, 0, 20],
    [0, 0, 40],
    [0, 0, 60],
    [0, 0, 80],
    [0, 0, 100],
  ]);

const hipsAt = (person: THREE.Object3D, hips: THREE.Object3D) => {
  person.updateMatrixWorld(true);
  return hips.getWorldPosition(new THREE.Vector3());
};

describe("perform supports in-place locomotion speed", () => {
  test("an in-place loop given speed sets facts.speed, faces +Z along path, and emits no foot-slide warning", () => {
    const { person } = rocketboxLike();
    const show = perform(
      person,
      { walk: { motion: inPlaceWalk(), speed: 1.5 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "walk" },
        { t: 2, at: [3, 0], act: "idle" },
      ],
    );

    expect(show.facts.walk!.speed).toBeCloseTo(1.5, 5);
    expect(show.facts.walk!.heading).toBe(0);
    expect(show.warnings).toEqual([]);
    show.at(1);
    expect(person.rotation.y).toBeCloseTo(Math.PI / 2, 5);
  });

  test("an in-place loop given speed stride-locks clip phase to distance covered", () => {
    const { person, hips } = rocketboxLike();
    const show = perform(
      person,
      { walk: { motion: inPlaceWalk(), speed: 1.5 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "walk" },
        { t: 2, at: [0, 0.75], act: "idle", fade: 0 },
      ],
      { seed: 0 },
    );

    show.at(1);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.03, 3);
  });

  test("speed scales with rate so faster playback expects matching ground pace", () => {
    const { person } = rocketboxLike();
    const show = perform(
      person,
      { jog: { motion: inPlaceWalk(), speed: 1.5, rate: 2 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "jog" },
        { t: 1, at: [0, 3], act: "idle" },
      ],
    );

    expect(show.facts.jog!.duration).toBeCloseTo(0.5, 5);
    expect(show.facts.jog!.speed).toBeCloseTo(3, 5);
    expect(show.warnings).toEqual([]);
  });

  test("an in-place loop with speed still warns on mismatched pace or staying on the spot", () => {
    const { person } = rocketboxLike();
    const fast = perform(
      person,
      { walk: { motion: inPlaceWalk(), speed: 1.5 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "walk" },
        { t: 1, at: [0, 6], act: "idle" },
      ],
    );
    expect(fast.warnings).toEqual([
      "cue at 0 s: walk covers 6.00 m in 1.00 s (6.00 m/s), its own pace is 1.50 m/s: give it 4.00 s",
    ]);

    const stuck = perform(person, { walk: { motion: inPlaceWalk(), speed: 1.5 } }, [
      { t: 0, at: [0, 0], act: "walk" },
    ]);
    expect(stuck.warnings).toEqual([
      "cue at 0 s: walk travels 1.50 m/s but this cue stays at one place, so it walks on the spot: end on an act that stays put (an idle) or give the cue somewhere to go",
    ]);
  });

  test("rejects non-positive, non-finite, or once: true speed", () => {
    const { person } = rocketboxLike();
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        perform(person, { walk: { motion: inPlaceWalk(), speed: bad } }, [
          { t: 0, at: [0, 0], act: "walk" },
        ]),
      ).toThrow(/speed/);
    }
    expect(() =>
      perform(person, { walk: { motion: inPlaceWalk(), once: true, speed: 1.5 } }, [
        { t: 0, at: [0, 0], act: "walk" },
      ]),
    ).toThrow(/speed/);
  });
});

describe("perform supports end-trimming clips with to", () => {
  test("to trims the tail of the clip, updates duration, and holds the pose at to", () => {
    const { person, hips } = rocketboxLike();
    const show = perform(person, { rise: { motion: riseClip(), once: true, to: 2 } }, [
      { t: 0, at: [0, 0], act: "rise" },
    ]);

    expect(show.facts.rise!.duration).toBeCloseTo(2, 5);
    show.at(0);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.2, 3);
    show.at(2);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.6, 3);
    show.at(5);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.6, 3);
  });

  test("from, to, and rate slice a middle window and scale its playback speed", () => {
    const { person, hips } = rocketboxLike();
    const show = perform(
      person,
      { mid: { motion: riseClip(), once: true, from: 1, to: 3, rate: 2 } },
      [{ t: 0, at: [0, 0], act: "mid" }],
    );

    expect(show.facts.mid!.duration).toBeCloseTo(1, 5);
    show.at(0);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.4, 3);
    show.at(0.5);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.6, 3);
    show.at(2);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.8, 3);
  });

  test("to past clip duration clamps cleanly to the clip end", () => {
    const { person, hips } = rocketboxLike();
    const show = perform(person, { rise: { motion: riseClip(), once: true, from: 1, to: 10 } }, [
      { t: 0, at: [0, 0], act: "rise" },
    ]);

    expect(show.facts.rise!.duration).toBeCloseTo(3, 5);
    show.at(3);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.0, 3);
  });

  test("trimming to a single-keyframe held pose works without NaN in facts or playback", () => {
    const { person, hips } = rocketboxLike();
    const show = perform(person, { lie: { motion: riseClip(), from: 0, to: 1 / 30 } }, [
      { t: 0, at: [0, 0], act: "lie" },
    ]);

    expect(Number.isFinite(show.facts.lie!.speed)).toBe(true);
    expect(show.facts.lie!.speed).toBe(0);
    expect(show.warnings).toEqual([]);
    show.at(0);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.2, 3);
    show.at(2.5);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.2, 3);
  });

  test("rejects non-finite to or to at or before from", () => {
    const { person } = rocketboxLike();
    for (const spec of [
      { to: 0 },
      { to: -1 },
      { from: 1, to: 1 },
      { from: 1, to: 0.5 },
      { to: Number.NaN },
      { to: Number.POSITIVE_INFINITY },
    ]) {
      expect(() =>
        perform(person, { rise: { motion: riseClip(), once: true, ...spec } }, [
          { t: 0, at: [0, 0], act: "rise" },
        ]),
      ).toThrow(/to/);
    }
  });
});

describe("perform warns on out-of-order cues", () => {
  test("out-of-order cues emit a warning naming both acts and timestamps while still sorting", () => {
    const { person, hips } = rocketboxLike();
    const standClip = () =>
      hipsTrack("Stand_Loop", 1, [
        [0, 0, 50],
        [0, 0, 50],
      ]);
    const acts = { idle: { motion: idleClip() }, stand: { motion: standClip() } };

    const outOfOrder = perform(
      person,
      acts,
      [
        { t: 0, at: [0, 0], act: "idle" },
        { t: 3, at: [0, 0], act: "stand" },
        { t: 2, at: [0, 0], act: "idle" },
      ],
      { fade: 0 },
    );

    expect(outOfOrder.warnings).toHaveLength(1);
    expect(outOfOrder.warnings[0]).toContain("idle");
    expect(outOfOrder.warnings[0]).toContain("2");
    expect(outOfOrder.warnings[0]).toContain("stand");
    expect(outOfOrder.warnings[0]).toContain("3");
    outOfOrder.at(2.5);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.0, 3);
    outOfOrder.at(3.5);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.5, 3);

    const inOrder = perform(
      person,
      acts,
      [
        { t: 0, at: [0, 0], act: "idle" },
        { t: 2, at: [0, 0], act: "stand" },
        { t: 3, at: [0, 0], act: "idle" },
      ],
      { fade: 0 },
    );
    expect(inOrder.warnings).toEqual([]);
  });
});

describe("perform measures horizontal travel consistently with clipFacts", () => {
  test("an in-place loop with vertical drift and tiny -Z noise given speed keeps heading 0 and faces +Z", () => {
    const { person, hips } = rocketboxLike();
    const noisyWalk = hipsTrack("Walk_Noisy", 1, [
      [0, 0, 100],
      [0, 0.5, 103],
      [0, 1, 106],
    ]);
    const show = perform(
      person,
      { walk: { motion: noisyWalk, speed: 1.5 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "walk" },
        { t: 2, at: [0, 3], act: "idle", fade: 0 },
      ],
      { seed: 0 },
    );

    expect(show.facts.walk!.heading).toBe(0);
    expect(show.warnings).toEqual([]);
    show.at(1);
    expect(person.rotation.y).toBeCloseTo(0, 5);
    show.at(0.6);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.036, 3);
  });

  test("an in-place loop with >= 0.05 m horizontal drift below TRAVELS given speed keeps heading 0", () => {
    const { person } = rocketboxLike();
    const driftWalk = hipsTrack("Walk_Drift", 1, [
      [0, 0, 100],
      [0, 3, 103],
      [0, 6, 100],
    ]);
    const show = perform(
      person,
      { walk: { motion: driftWalk, speed: 1.5 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "walk" },
        { t: 2, at: [0, 3], act: "idle" },
      ],
    );

    expect(show.facts.walk!.heading).toBe(0);
    expect(show.warnings).toEqual([]);
    show.at(1);
    expect(person.rotation.y).toBeCloseTo(0, 5);
  });

  test("a stationary loop with vertical Y bounce does not emit a false walks-on-the-spot warning", () => {
    const { person, hips } = rocketboxLike();
    const bounce = hipsTrack("Idle_Bounce", 0.5, [
      [0, 0, 100],
      [0, 0, 106],
    ]);
    const show = perform(person, { idle: { motion: bounce } }, [{ t: 0, at: [0, 0], act: "idle" }], {
      seed: 0,
    });

    expect(show.facts.idle!.speed).toBe(0);
    expect(show.facts.idle!.heading).toBe(0);
    expect(show.warnings).toEqual([]);
    show.at(0.25);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.03, 3);
  });

  test("a travelling loop with vertical drift measures horizontal speed, preserves heading, and strips only XZ travel", () => {
    const { person, hips } = rocketboxLike();
    const diagWalk = hipsTrack("Walk_Diag", 1, [
      [0, 0, 100],
      [30, -40, 103],
      [60, -80, 106],
    ]);
    const show = perform(person, { walk: { motion: diagWalk }, idle: { motion: idleClip() } }, [
      { t: 0, at: [0, 0], act: "walk" },
      { t: 2, at: [0, 2], act: "idle", fade: 0 },
    ], { seed: 0 });

    const expectedHeading = Math.atan2(0.6, 0.8);
    expect(show.facts.walk!.speed).toBeCloseTo(1, 5);
    expect(show.facts.walk!.heading).toBeCloseTo(expectedHeading, 5);
    expect(show.warnings).toEqual([]);
    show.at(0.9);
    expect(person.rotation.y).toBeCloseTo(-expectedHeading, 5);
    const pos = hipsAt(person, hips);
    expect(pos.x).toBeCloseTo(0, 2);
    expect(pos.z).toBeCloseTo(0.9, 2);
    expect(pos.y).toBeCloseTo(1.054, 3);
  });
});
