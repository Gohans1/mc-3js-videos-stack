import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { hold, perform } from "../src/perform";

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

const walk = (metresPerCycle: number) =>
  hipsTrack("walk", 1, [
    [0, 0, 100],
    [0, (-100 * metresPerCycle) / 2, 103],
    [0, -100 * metresPerCycle, 100],
  ]);

const hipsAt = (person: THREE.Object3D, hips: THREE.Object3D) => {
  person.updateMatrixWorld(true);
  return hips.getWorldPosition(new THREE.Vector3());
};

describe("perform walks a person along timed cues with any Mixamo clip", () => {
  test("a travelling walk loop moves the body without popping back each cycle, at its measured speed", () => {
    const { person, hips } = rocketboxLike();
    const show = perform(person, { walk: { motion: walk(1) } }, [
      { t: 0, at: [0, 0], act: "walk" },
      { t: 4, at: [0, 4], act: "walk" },
    ]);
    expect(show.facts.walk!.speed).toBeCloseTo(1, 3);
    let last = hipsAt(person, hips).z;
    for (let f = 1; f <= 120; f++) {
      show.at(f / 30);
      const z = hipsAt(person, hips).z;
      expect(Math.abs(z - last)).toBeLessThan(0.05);
      last = z;
    }
    expect(last).toBeCloseTo(4, 2);
  });

  test("the walk cycle follows distance, so a slower path plays the clip slower", () => {
    const { person, hips } = rocketboxLike();
    const show = perform(person, { walk: { motion: walk(1) } }, [
      { t: 0, at: [0, 0], act: "walk" },
      { t: 2, at: [0, 0.5], act: "walk" },
    ], { seed: 0 });
    show.at(1);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.015, 3);
  });

  test("a leg far off the clip's own pace is named with the time it takes at that pace", () => {
    const { person } = rocketboxLike();
    const show = perform(person, { walk: { motion: walk(1) }, idle: { motion: walk(0) } }, [
      { t: 0, at: [0, 0], act: "walk" },
      { t: 1, at: [0, 3], act: "walk" },
      { t: 4, at: [0, 6], act: "idle" },
    ]);
    expect(show.warnings).toEqual([
      "cue at 0 s: walk covers 3.00 m in 1.00 s (3.00 m/s), its own pace is 1.00 m/s: give it 3.00 s",
    ]);
  });

  test("a travelling clip on a cue that goes nowhere would walk on the spot, and is named", () => {
    const { person } = rocketboxLike();
    const show = perform(person, { walk: { motion: walk(1) } }, [
      { t: 0, at: [0, 0], act: "walk" },
      { t: 4, at: [0, 4], act: "walk" },
    ]);
    expect(show.warnings).toEqual([
      "cue at 4 s: walk travels 1.00 m/s but this cue stays at one place, so it walks on the spot: end on an act that stays put (an idle) or give the cue somewhere to go",
    ]);
  });

  test("a clip that stays on the spot, moved along a path, would slide its feet, and is named", () => {
    const { person } = rocketboxLike();
    const show = perform(person, { idle: { motion: walk(0) } }, [
      { t: 0, at: [0, 0], act: "idle" },
      { t: 2, at: [0, 4], act: "idle" },
    ]);
    expect(show.warnings).toEqual([
      "cue at 0 s: idle stays on the spot but this cue covers 4.00 m, so its feet slide: use a clip that travels (real-asset get without --in-place) or set speed: <m/s> on an in-place locomotion loop",
    ]);
  });

  test("a big turn on the spot is named only when its cue leaves no time to step round", () => {
    const { person } = rocketboxLike();
    const show = perform(person, { idle: { motion: walk(0) } }, [
      { t: 0, at: [0, 0], act: "idle", yaw: 0 },
      { t: 2, at: [0, 0], act: "idle", yaw: Math.PI },
      { t: 4, at: [0, 0], act: "idle", yaw: Math.PI / 6 },
      { t: 4.4, at: [0, 0], act: "idle" },
    ]);
    expect(show.warnings).toEqual([
      "cue at 4 s: idle turns 150° on the spot in 0.40 s, so the body spins on planted feet: give this cue a turn clip (real-asset shelf turn --type motion) or turn less than 45°",
    ]);
  });

  test("a once clip that stays on the spot, on a cue that moves on, would slide the body, and is named", () => {
    const { person } = rocketboxLike();
    const show = perform(
      person,
      { idle: { motion: walk(0) }, nod: { motion: walk(0), once: true } },
      [
        { t: 0, at: [0, 0], act: "nod" },
        { t: 2, at: [0, 4], act: "idle" },
      ],
    );
    expect(show.warnings).toEqual([
      "cue at 0 s: nod plays once on the spot but this cue covers 4.00 m, so the body slides there: put the next cue at the same place and leave it with a clip that travels",
    ]);
  });

  test("a stationary non-turning once cue that both spins over 45° and slides reports both warnings", () => {
    const { person } = rocketboxLike();
    const show = perform(
      person,
      { idle: { motion: walk(0) }, nod: { motion: walk(0), once: true } },
      [
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 1, at: [0, 0], act: "nod", yaw: Math.PI },
        { t: 3, at: [0, 4], act: "idle" },
      ],
    );
    expect(show.warnings).toEqual([
      "cue at 1 s: nod turns 180° on the spot in 0.35 s, so the body spins on planted feet: give this cue a turn clip (real-asset shelf turn --type motion) or turn less than 45°",
      "cue at 1 s: nod plays once on the spot but this cue covers 4.00 m, so the body slides there: put the next cue at the same place and leave it with a clip that travels",
    ]);
  });

  test("a once turn clip turns the person for good, so the next act carries on facing the new way", () => {
    const { person, hips } = rocketboxLike();
    const standing = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 2,
    );
    const turnLeft = new THREE.AnimationClip("turn", 1, [
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 0.5, 1],
        [0, Math.PI / 4, Math.PI / 2].flatMap((a) =>
          new THREE.Quaternion()
            .setFromAxisAngle(new THREE.Vector3(0, 0, 1), a)
            .multiply(standing)
            .toArray(),
        ),
      ),
    ]);
    const show = perform(
      person,
      { idle: { motion: walk(0) }, turn: { motion: turnLeft, once: true } },
      [
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 1, at: [0, 0], act: "turn" },
        { t: 3, at: [0, 0], act: "idle" },
      ],
    );
    const facing = () => {
      person.updateMatrixWorld(true);
      const f = new THREE.Vector3(0, 0, 1).applyQuaternion(
        hips.getWorldQuaternion(new THREE.Quaternion()),
      );
      return THREE.MathUtils.radToDeg(Math.atan2(f.x, f.z));
    };
    show.at(1.5);
    expect(facing()).toBeCloseTo(45, 0);
    show.at(4);
    expect(facing()).toBeCloseTo(90, 0);
    expect(show.warnings).toEqual([]);
  });

  test("a body that falls and rolls onto its side on the ground has not turned, so standing back up is no spin", () => {
    const { person } = rocketboxLike();
    const axis = (x: number, y: number, z: number, a: number) =>
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(x, y, z), a);
    const standing = axis(1, 0, 0, Math.PI / 2);
    const lying = axis(1, 0, 0, -Math.PI / 2).multiply(standing);
    const fallAndRoll = new THREE.AnimationClip("fall", 1, [
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 0.5, 1],
        [standing, lying, axis(0, 1, 0, Math.PI / 3).multiply(lying)].flatMap((q) => q.toArray()),
      ),
    ]);
    const show = perform(
      person,
      { idle: { motion: walk(0) }, fall: { motion: fallAndRoll, once: true } },
      [
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 1, at: [0, 0], act: "fall" },
        { t: 3, at: [0, 0], act: "idle", yaw: 0 },
      ],
    );
    expect(show.warnings).toEqual([]);
  });

  test("a clip that ends away from its start pose, played as a loop, is named so it gets once", () => {
    const { person } = rocketboxLike();
    const standing = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 2,
    );
    const turnLeft = new THREE.AnimationClip("turn", 1, [
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 1],
        [0, Math.PI / 2].flatMap((a) =>
          new THREE.Quaternion()
            .setFromAxisAngle(new THREE.Vector3(0, 0, 1), a)
            .multiply(standing)
            .toArray(),
        ),
      ),
    ]);
    const show = perform(person, { turn: { motion: turnLeft } }, [
      { t: 0, at: [0, 0], act: "turn" },
    ]);
    expect(show.warnings).toEqual([
      "act turn: its clip ends 90° turned and 0.00 m higher than it starts, so every loop snaps back: give it once: true",
    ]);
  });

  test("a clip that walks backwards faces away from where the cues lead", () => {
    const { person, hips } = rocketboxLike();
    const show = perform(person, { back: { motion: walk(-1) } }, [
      { t: 0, at: [0, 0], act: "back" },
      { t: 4, at: [0, 4], act: "back" },
    ]);
    show.at(2);
    expect(Math.cos(person.rotation.y)).toBeCloseTo(-1, 3);
    expect(hipsAt(person, hips).z).toBeCloseTo(2, 2);
  });

  test("a once act holds its last frame", () => {
    const { person, hips } = rocketboxLike();
    const fall = hipsTrack("fall", 1, [
      [0, 0, 100],
      [0, 0, 10],
    ]);
    const show = perform(person, { fall: { motion: fall, once: true } }, [
      { t: 0, at: [0, 0], act: "fall" },
    ]);
    show.at(3);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.1, 3);
  });

  test("one act fades into the next, halfway through the fade the pose is halfway", () => {
    const { person, hips } = rocketboxLike();
    const still = (name: string, height: number) =>
      hipsTrack(name, 1, [
        [0, 0, height],
        [0, 0, height],
      ]);
    const show = perform(
      person,
      { idle: { motion: still("idle", 100) }, rise: { motion: still("rise", 120) } },
      [
        { t: 0, at: [0, 0], act: "idle" },
        { t: 1, at: [0, 0], act: "rise" },
      ],
      { fade: 0.4 },
    );
    show.at(1.2);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.1, 3);
  });

  test("consecutive visible cues with the same stationary loop keep continuous phase instead of snapping to frame 0", () => {
    const { person, hips } = rocketboxLike();
    const arm = bone("mixamorigRightArm", [-20, 40, 0], hips);
    const q0 = new THREE.Quaternion();
    const q90 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    const talk = new THREE.AnimationClip("talk", 2, [
      new THREE.QuaternionKeyframeTrack(
        "mixamorigRightArm.quaternion",
        [0, 1, 2],
        [...q0.toArray(), ...q90.toArray(), ...q0.toArray()],
      ),
    ]);
    const show = perform(
      person,
      { talk: { motion: talk } },
      [
        { t: 0, at: [0, 0], act: "talk", yaw: 0 },
        { t: 1, at: [0, 0], act: "talk", yaw: 0.3 },
      ],
      { seed: 0 },
    );
    expect(show.warnings).toEqual([]);
    show.at(0.99);
    const before = arm.quaternion.clone();
    show.at(1.0);
    expect(THREE.MathUtils.radToDeg(before.angleTo(arm.quaternion))).toBeLessThan(2);
    expect(THREE.MathUtils.radToDeg(q0.angleTo(arm.quaternion))).toBeCloseTo(90, 0);
  });

  test("a cue for an act that was never given fails and names the acts", () => {
    const { person } = rocketboxLike();
    expect(() =>
      perform(person, { walk: { motion: walk(1) } }, [{ t: 0, at: [0, 0], act: "run" }]),
    ).toThrow(/run.*walk/);
  });

  test("footfalls names each moment a foot comes back down, with the foot and where it lands", () => {
    const { person } = rocketboxLike();
    const lift = (side: string, x: number, at: number) =>
      new THREE.VectorKeyframeTrack(
        `mixamorig${side}ToeBase.position`,
        [0, at - 0.25, at, at + 0.25, 1],
        [x, -95, 12, x, -95, 12, x, -75, 12, x, -95, 12, x, -95, 12],
      );
    const stride = new THREE.AnimationClip("stride", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0, 100, 0, 0, 100]),
      lift("Left", 10, 0.25),
      lift("Right", -10, 0.75),
    ]);
    const show = perform(person, { stride: { motion: stride, sync: true } }, [
      { t: 0, at: [3, 0], act: "stride" },
    ]);

    const steps = show.footfalls(0, 2);

    expect(steps.map((step) => step.foot)).toEqual(["L", "R", "L", "R"]);
    [0.46, 0.96, 1.46, 1.96].forEach((t, i) => expect(steps[i]!.t).toBeCloseTo(t, 1));
    expect(steps[0]!.at[0]).toBeCloseTo(3.1, 2);
    expect(steps[1]!.at[0]).toBeCloseTo(2.9, 2);
  });

  test("a person hidden by a cue makes no footfalls", () => {
    const { person } = rocketboxLike();
    const hop = new THREE.AnimationClip("hop", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0, 100, 0, 0, 100]),
      new THREE.VectorKeyframeTrack(
        "mixamorigLeftToeBase.position",
        [0, 0.5, 1],
        [10, -95, 12, 10, -75, 12, 10, -95, 12],
      ),
    ]);
    const show = perform(person, { hop: { motion: hop } }, [
      { t: 0, at: [0, 0], act: "hop", hide: true },
    ]);

    expect(show.footfalls(0, 3)).toEqual([]);
  });

  test("footfalls ignores hidden cues when measuring the planted foot height", () => {
    const { person } = rocketboxLike();
    const crouch = hipsTrack("crouch", 1, [
      [0, 0, 60],
      [0, 0, 60],
    ]);
    const hop = new THREE.AnimationClip("hop", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0, 100, 0, 0, 100]),
      new THREE.VectorKeyframeTrack(
        "mixamorigLeftToeBase.position",
        [0, 0.5, 1],
        [10, -95, 12, 10, -75, 12, 10, -95, 12],
      ),
    ]);
    const show = perform(person, { crouch: { motion: crouch }, hop: { motion: hop, sync: true } }, [
      { t: 0, at: [0, 0], act: "crouch", hide: true },
      { t: 1, at: [0, 0], act: "hop" },
    ]);

    const steps = show.footfalls(0, 3);
    expect(steps.map((step) => step.foot)).toEqual(["L", "L"]);
    expect(steps[0]!.t).toBeCloseTo(1.93, 1);
  });

  test("revealing from a hidden cue at a new place and yaw emits no warnings and snaps facing and pose immediately", () => {
    const { person, hips } = rocketboxLike();
    const high = hipsTrack("high", 1, [
      [0, 0, 120],
      [0, 0, 120],
    ]);
    const show = perform(
      person,
      { high: { motion: high }, idle: { motion: walk(0) } },
      [
        { t: 0, at: [0, 0], act: "high", hide: true },
        { t: 3, at: [5, 2], act: "idle", yaw: Math.PI },
      ],
      { fade: 0.4, turn: 0.35, seed: 0 },
    );

    expect(show.warnings).toEqual([]);
    show.at(1.5);
    expect(person.visible).toBe(false);
    expect(person.position.x).toBeCloseTo(0, 5);
    expect(person.position.z).toBeCloseTo(0, 5);

    show.at(3.0);
    expect(person.visible).toBe(true);
    expect(person.position.x).toBeCloseTo(5, 5);
    expect(person.position.z).toBeCloseTo(2, 5);
    expect(person.rotation.y).toBeCloseTo(Math.PI, 5);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.0, 3);
  });

  test("a visible cue followed by a hidden cue at another place stays stationary until hidden", () => {
    const { person } = rocketboxLike();
    const show = perform(person, { idle: { motion: walk(0) } }, [
      { t: 0, at: [0, 0], act: "idle" },
      { t: 3, at: [5, 0], act: "idle", hide: true },
    ]);

    expect(show.warnings).toEqual([]);
    show.at(1.5);
    expect(person.visible).toBe(true);
    expect(person.position.x).toBeCloseTo(0, 5);
    expect(person.position.z).toBeCloseTo(0, 5);
    show.at(3.0);
    expect(person.visible).toBe(false);
  });

  test("a carrying once cue into a hidden cue emits no jump-back warning and hidden carry does not drift", () => {
    const { person } = rocketboxLike();
    const step = hipsTrack("step", 1, [
      [0, 0, 100],
      [0, -100, 100],
    ]);
    const show = perform(
      person,
      { step: { motion: step, once: true }, idle: { motion: walk(0) } },
      [
        { t: 0, at: [0, 0], act: "step", yaw: 0 },
        { t: 2, at: [5, 5], act: "step", hide: true },
        { t: 4, at: [2, 2], act: "idle", yaw: Math.PI },
      ],
    );

    expect(show.warnings).toEqual([]);
    show.at(2.5);
    expect(person.visible).toBe(false);
    expect(person.position.x).toBeCloseTo(5, 5);
    expect(person.position.z).toBeCloseTo(5, 5);
    show.at(4.0);
    expect(person.visible).toBe(true);
    expect(person.position.x).toBeCloseTo(2, 5);
    expect(person.position.z).toBeCloseTo(2, 5);
    expect(person.rotation.y).toBeCloseTo(Math.PI, 5);
  });

  test("soleNow gives the toe in the world, so the render checks can watch for foot slide", () => {
    const { person } = rocketboxLike();
    const show = perform(person, { walk: { motion: walk(1) } }, [
      { t: 0, at: [2, 0], act: "walk" },
    ]);
    show.at(0);
    const toe = person
      .getObjectByName("mixamorigLeftToeBase")!
      .getWorldPosition(new THREE.Vector3());
    expect(show.person.soleNow!("L", new THREE.Vector3()).distanceTo(toe)).toBeLessThan(1e-6);
  });
});

describe("hold puts a prop in a hand at its real size", () => {
  test("under a centimetre-scaled armature the prop keeps scale 1 and the offset is in metres", () => {
    const { person } = rocketboxLike();
    const cup = new THREE.Object3D();
    hold(person, cup, "mixamorigRightHand", [0, 0.1, 0]);
    person.updateMatrixWorld(true);
    const hand = person
      .getObjectByName("mixamorigRightHand")!
      .getWorldPosition(new THREE.Vector3());
    expect(cup.getWorldScale(new THREE.Vector3()).x).toBeCloseTo(1, 5);
    expect(cup.getWorldPosition(new THREE.Vector3()).distanceTo(hand)).toBeCloseTo(0.1, 5);
  });
});
