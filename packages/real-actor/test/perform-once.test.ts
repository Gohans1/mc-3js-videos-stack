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
  bone("mixamorigRightHand", [-40, 30, 0], hips);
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

const idleClip = () =>
  hipsTrack("idle", 1, [
    [0, 0, 100],
    [0, 0, 103],
    [0, 0, 100],
  ]);

const hipsAt = (person: THREE.Object3D, hips: THREE.Object3D) => {
  person.updateMatrixWorld(true);
  return hips.getWorldPosition(new THREE.Vector3());
};

describe("perform once, trimmed, and cut-short carrying/turning clips", () => {
  test("an act given from and rate opens on the clip's pose at from and runs that much faster", () => {
    const { person, hips } = rocketboxLike();
    const getUp = hipsTrack("get up", 4, [
      [0, 0, 20],
      [0, 0, 20],
      [0, 0, 60],
      [0, 0, 100],
      [0, 0, 100],
    ]);

    const show = perform(person, { rise: { motion: getUp, once: true, from: 1, rate: 2 } }, [
      { t: 0, at: [0, 0], act: "rise" },
    ]);

    expect(show.facts.rise!.duration).toBeCloseTo(1.5, 5);
    show.at(0);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.2, 3);
    show.at(0.5);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.6, 3);
  });

  test("a once clip that travels hands its travel to the person, so the next act starts where it ended", () => {
    const { person, hips } = rocketboxLike();
    const step = hipsTrack("step", 1, [
      [0, 0, 100],
      [0, -50, 100],
      [0, -100, 100],
    ]);
    const show = perform(
      person,
      { idle: { motion: idleClip() }, step: { motion: step, once: true } },
      [
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 1, at: [0, 0], act: "step" },
        { t: 3, at: [0, 1], act: "idle" },
      ],
    );
    show.at(2.5);
    expect(hipsAt(person, hips).z).toBeCloseTo(1, 2);
    show.at(3.1);
    expect(hipsAt(person, hips).z).toBeCloseTo(1, 2);
    expect(show.warnings).toEqual([]);
  });

  test("a once clip that travels, followed by a cue somewhere else, names where the clip ends", () => {
    const { person } = rocketboxLike();
    const step = hipsTrack("step", 1, [
      [0, 0, 100],
      [0, -100, 100],
    ]);
    const show = perform(
      person,
      { idle: { motion: idleClip() }, step: { motion: step, once: true } },
      [
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 1, at: [0, 0], act: "step" },
        { t: 3, at: [0, 0], act: "idle" },
      ],
    );
    expect(show.warnings).toEqual([
      "cue at 1 s: step carries the person 1.00 m, to [0.00, 1.00]: put the next cue there (at: [0.00, 1.00]) or the body jumps back there when the next cue starts",
    ]);
  });

  test("a backwards once carry keeps the incoming facing instead of flipping 180° toward the landing spot", () => {
    const { person, hips } = rocketboxLike();
    const stumbleBack = hipsTrack("stumbleBack", 1, [
      [0, 0, 100],
      [0, 50, 100],
      [0, 100, 100],
    ]);
    const show = perform(
      person,
      { idle: { motion: idleClip() }, stumbleBack: { motion: stumbleBack, once: true } },
      [
        { t: 0, at: [0, 2], act: "idle", yaw: 0 },
        { t: 1, at: [0, 2], act: "stumbleBack" },
        { t: 3, at: [0, 1], act: "idle" },
      ],
    );
    show.at(2.5);
    expect(Math.cos(person.rotation.y)).toBeCloseTo(1, 3);
    expect(hipsAt(person, hips).z).toBeCloseTo(1, 2);
    show.at(3.1);
    expect(Math.cos(person.rotation.y)).toBeCloseTo(1, 3);
    expect(hipsAt(person, hips).z).toBeCloseTo(1, 2);
    expect(show.warnings).toEqual([]);
  });

  test("a sideways once carry keeps incoming facing and names its true landing spot when the next cue is off", () => {
    const { person, hips } = rocketboxLike();
    const dodgeRight = hipsTrack("dodgeRight", 1, [
      [0, 0, 100],
      [100, 0, 100],
    ]);
    const matched = perform(
      person,
      { idle: { motion: idleClip() }, dodgeRight: { motion: dodgeRight, once: true } },
      [
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 1, at: [0, 0], act: "dodgeRight" },
        { t: 3, at: [1, 0], act: "idle" },
      ],
    );
    matched.at(2.5);
    expect(Math.cos(person.rotation.y)).toBeCloseTo(1, 3);
    expect(hipsAt(person, hips).x).toBeCloseTo(1, 2);
    expect(matched.warnings).toEqual([]);

    const off = perform(
      person,
      { idle: { motion: idleClip() }, dodgeRight: { motion: dodgeRight, once: true } },
      [
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 1, at: [0, 0], act: "dodgeRight" },
        { t: 3, at: [0, 2], act: "idle" },
      ],
    );
    off.at(2.5);
    expect(Math.cos(person.rotation.y)).toBeCloseTo(1, 3);
    expect(off.warnings).toEqual([
      "cue at 1 s: dodgeRight carries the person 1.00 m, to [1.00, 0.00]: put the next cue there (at: [1.00, 0.00]) or the body jumps back there when the next cue starts",
    ]);
  });

  test("an off-origin clip opens at cue.at in XZ while keeping its hips height", () => {
    const { person, hips } = rocketboxLike();
    const climb = hipsTrack("climb", 1, [
      [100, -50, 100],
      [100, -50, 180],
    ]);

    const show = perform(person, { climb: { motion: climb, once: true } }, [
      { t: 0, at: [2, 3], act: "climb" },
    ]);

    show.at(0);
    const start = hipsAt(person, hips);
    expect(start.x).toBeCloseTo(2, 2);
    expect(start.y).toBeCloseTo(1, 2);
    expect(start.z).toBeCloseTo(3, 2);
    show.at(1);
    const end = hipsAt(person, hips);
    expect(end.x).toBeCloseTo(2, 2);
    expect(end.y).toBeCloseTo(1.8, 2);
    expect(end.z).toBeCloseTo(3, 2);
  });

  test("a trimmed non-turning carrying once clip opens at cue.at and hands off without jumping", () => {
    const { person, hips } = rocketboxLike();
    const stride = hipsTrack("stride", 2, [
      [0, 0, 100],
      [0, -100, 100],
      [0, -200, 100],
    ]);

    const show = perform(
      person,
      { stride: { motion: stride, once: true, from: 1 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "stride", yaw: 0 },
        { t: 1.5, at: [0, 1], act: "idle" },
      ],
    );

    show.at(0);
    expect(hipsAt(person, hips).x).toBeCloseTo(0, 2);
    expect(hipsAt(person, hips).z).toBeCloseTo(0, 2);
    show.at(1.49);
    const beforeFade = hipsAt(person, hips);
    show.at(1.8);
    const afterFade = hipsAt(person, hips);
    expect(Math.hypot(afterFade.x - beforeFade.x, afterFade.z - beforeFade.z)).toBeLessThan(0.02);
    expect(afterFade.z).toBeCloseTo(1, 2);
    expect(show.warnings).toEqual([]);
  });

  test("a trimmed turning and carrying once clip opens at cue.at and hands off at its recommended landing spot", () => {
    const { person, hips } = rocketboxLike();
    const standing = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 2,
    );
    const turnCarry = new THREE.AnimationClip("turnCarry", 2, [
      new THREE.VectorKeyframeTrack(
        "mixamorigHips.position",
        [0, 1, 2],
        [0, 0, 100, 20, -60, 100, 80, -120, 100],
      ),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 1, 2],
        [0, -Math.PI / 6, -Math.PI / 2].flatMap((a) =>
          new THREE.Quaternion()
            .setFromAxisAngle(new THREE.Vector3(0, 0, 1), a)
            .multiply(standing)
            .toArray(),
        ),
      ),
    ]);

    const probe = perform(
      person,
      { move: { motion: turnCarry, once: true, from: 1 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "move", yaw: 0 },
        { t: 1.5, at: [0, 0], act: "idle" },
      ],
    );
    const match = probe.warnings[0]?.match(/at: \[(-?\d+\.\d+), (-?\d+\.\d+)\]/);
    expect(match).not.toBeNull();
    const landing: [number, number] = [Number(match![1]), Number(match![2])];

    const show = perform(
      person,
      { move: { motion: turnCarry, once: true, from: 1 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "move", yaw: 0 },
        { t: 1.5, at: landing, act: "idle" },
      ],
    );

    show.at(0);
    expect(hipsAt(person, hips).x).toBeCloseTo(0, 2);
    expect(hipsAt(person, hips).z).toBeCloseTo(0, 2);
    show.at(1.49);
    const beforeFade = hipsAt(person, hips);
    show.at(1.8);
    const afterFade = hipsAt(person, hips);
    expect(Math.hypot(afterFade.x - beforeFade.x, afterFade.z - beforeFade.z)).toBeLessThan(0.02);
    expect(show.warnings).toEqual([]);
  });

  test("a cut-short turning and carrying once clip propagates its yaw and landing spot at the cut time", () => {
    const { person, hips } = rocketboxLike();
    const standing = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 2,
    );
    const turnCarry = new THREE.AnimationClip("turnCarry", 2, [
      new THREE.VectorKeyframeTrack(
        "mixamorigHips.position",
        [0, 1, 2],
        [0, 0, 100, 0, -60, 100, 60, -100, 100],
      ),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 1, 2],
        [0, -Math.PI / 4, -Math.PI / 2].flatMap((a) =>
          new THREE.Quaternion()
            .setFromAxisAngle(new THREE.Vector3(0, 0, 1), a)
            .multiply(standing)
            .toArray(),
        ),
      ),
    ]);

    const probe = perform(
      person,
      { move: { motion: turnCarry, once: true }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "move", yaw: 0 },
        { t: 1, at: [0, 0], act: "idle" },
      ],
    );
    const match = probe.warnings[0]?.match(/at: \[(-?\d+\.\d+), (-?\d+\.\d+)\]/);
    expect(match).not.toBeNull();
    const landing: [number, number] = [Number(match![1]), Number(match![2])];
    expect(landing[0]).toBeCloseTo(0, 2);
    expect(landing[1]).toBeCloseTo(0.6, 2);

    const show = perform(
      person,
      { move: { motion: turnCarry, once: true }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "move", yaw: 0 },
        { t: 1, at: landing, act: "idle" },
      ],
    );
    expect(show.warnings).toEqual([]);
    show.at(0.99);
    const beforePos = hipsAt(person, hips);
    const beforeYaw = person.rotation.y;
    show.at(1.0);
    expect(Math.abs(THREE.MathUtils.radToDeg(person.rotation.y - beforeYaw))).toBeLessThan(2);
    show.at(1.4);
    const afterPos = hipsAt(person, hips);
    expect(Math.hypot(afterPos.x - beforePos.x, afterPos.z - beforePos.z)).toBeLessThan(0.02);
    expect(THREE.MathUtils.radToDeg(person.rotation.y)).toBeCloseTo(-45, 0);
  });

  test("cutting a turning once clip into a cue with an explicit yaw does not snap on the cut frame", () => {
    const { person } = rocketboxLike();
    const standing = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 2,
    );
    const shakeOff = new THREE.AnimationClip("shakeOff", 2, [
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 1, 2],
        [0, -Math.PI / 3, -Math.PI / 6].flatMap((a) =>
          new THREE.Quaternion()
            .setFromAxisAngle(new THREE.Vector3(0, 0, 1), a)
            .multiply(standing)
            .toArray(),
        ),
      ),
    ]);

    const show = perform(
      person,
      { shake: { motion: shakeOff, once: true }, dance: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "shake", yaw: 0 },
        { t: 1, at: [0, 0], act: "dance", yaw: 0 },
      ],
    );

    show.at(0.99);
    const beforeCut = person.rotation.y;
    show.at(1.0);
    expect(Math.abs(THREE.MathUtils.radToDeg(person.rotation.y - beforeCut))).toBeLessThan(2);
    show.at(1.75);
    expect(THREE.MathUtils.radToDeg(person.rotation.y)).toBeCloseTo(0, 0);
  });

  test("a trimmed in-place swaying once clip keeps sway in the hips without rotating the root", () => {
    const { person } = rocketboxLike();
    const standing = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 2,
    );
    const sway = new THREE.AnimationClip("sway", 2.5, [
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 0.3, 0.8, 1.5, 2.5],
        [0, 35, 45, -35, 0].flatMap((deg) =>
          new THREE.Quaternion()
            .setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(deg))
            .multiply(standing)
            .toArray(),
        ),
      ),
    ]);

    const show = perform(
      person,
      { sway: { motion: sway, once: true, from: 0.3 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "sway", yaw: 0 },
        { t: 1.2, at: [0, 0], act: "idle", yaw: 0 },
      ],
    );

    expect(show.facts.sway!.turned).toBe(0);
    expect(show.warnings).toEqual([]);
    for (const t of [0, 0.5, 1.19, 1.2, 1.6]) {
      show.at(t);
      expect(person.rotation.y).toBeCloseTo(0, 6);
    }
  });

  test("a trimmed genuine turning once clip still transfers its turn to the root", () => {
    const { person } = rocketboxLike();
    const standing = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 2,
    );
    const rightTurn = new THREE.AnimationClip("rightTurn", 1, [
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 0.2, 1],
        [0, -18, -90].flatMap((deg) =>
          new THREE.Quaternion()
            .setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(deg))
            .multiply(standing)
            .toArray(),
        ),
      ),
    ]);

    const show = perform(
      person,
      { turn: { motion: rightTurn, once: true, from: 0.2 }, idle: { motion: idleClip() } },
      [
        { t: 0, at: [0, 0], act: "turn", yaw: 0 },
        { t: 0.8, at: [0, 0], act: "idle" },
      ],
    );

    expect(THREE.MathUtils.radToDeg(show.facts.turn!.turned)).toBeCloseTo(-72, 1);
    expect(show.warnings).toEqual([]);
    show.at(1.2);
    expect(THREE.MathUtils.radToDeg(person.rotation.y)).toBeCloseTo(-72, 1);
  });

  test("rejects negative from, from at or past clip duration, and non-positive rate", () => {
    const { person } = rocketboxLike();
    expect(() =>
      perform(person, { walk: { motion: idleClip(), from: -0.1 } }, [
        { t: 0, at: [0, 0], act: "walk" },
      ]),
    ).toThrow(/from/);
    expect(() =>
      perform(person, { walk: { motion: idleClip(), from: 1 } }, [
        { t: 0, at: [0, 0], act: "walk" },
      ]),
    ).toThrow(/from/);
    expect(() =>
      perform(person, { walk: { motion: idleClip(), from: 2 } }, [
        { t: 0, at: [0, 0], act: "walk" },
      ]),
    ).toThrow(/from/);
    expect(() =>
      perform(person, { walk: { motion: idleClip(), rate: 0 } }, [
        { t: 0, at: [0, 0], act: "walk" },
      ]),
    ).toThrow(/rate/);
    expect(() =>
      perform(person, { walk: { motion: idleClip(), rate: -1 } }, [
        { t: 0, at: [0, 0], act: "walk" },
      ]),
    ).toThrow(/rate/);
  });

  test("a stationary non-turning once cue with a big yaw jump warns about spinning on planted feet", () => {
    const { person } = rocketboxLike();
    const show = perform(
      person,
      { idle: { motion: idleClip() }, nod: { motion: idleClip(), once: true } },
      [
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 2, at: [0, 0], act: "nod", yaw: Math.PI },
      ],
    );
    expect(show.warnings).toEqual([
      "cue at 2 s: nod turns 180° on the spot in 0.35 s, so the body spins on planted feet: give this cue a turn clip (real-asset shelf turn --type motion) or turn less than 45°",
    ]);
  });
});
