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

const humanoidRig = () => {
  const person = new THREE.Group();
  const armature = new THREE.Group();
  armature.rotation.x = -Math.PI / 2;
  armature.scale.setScalar(0.01);
  person.add(armature);
  const hips = bone("mixamorigHips", [0, 0, 100], armature);
  hips.rotation.x = Math.PI / 2;
  const head = bone("mixamorigHead", [0, 60, 0], hips);
  const rightArm = bone("mixamorigRightArm", [-20, 40, 0], hips);
  bone("mixamorigLeftToeBase", [10, -95, 12], hips);
  bone("mixamorigRightToeBase", [-10, -95, 12], hips);
  person.updateMatrixWorld(true);
  return { person, hips, head, rightArm };
};

const hipsAt = (person: THREE.Object3D, hips: THREE.Object3D) => {
  person.updateMatrixWorld(true);
  return hips.getWorldPosition(new THREE.Vector3());
};

const stillClip = (name: string, hipsHeightCm: number, hipsTiltDeg = 0, duration = 1) => {
  const upright = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const tilted = new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(hipsTiltDeg))
    .multiply(upright);
  return new THREE.AnimationClip(name, duration, [
    new THREE.VectorKeyframeTrack(
      "mixamorigHips.position",
      [0, duration],
      [0, 0, hipsHeightCm, 0, 0, hipsHeightCm],
    ),
    new THREE.QuaternionKeyframeTrack(
      "mixamorigHips.quaternion",
      [0, duration],
      [...tilted.toArray(), ...tilted.toArray()],
    ),
  ]);
};

describe("perform per-cue fade controls and validation", () => {
  test("per-cue fade: 0 produces an exact hard cut with zero bleed from the previous act", () => {
    const { person, hips } = humanoidRig();
    const show = perform(
      person,
      {
        stand: { motion: stillClip("stand", 100) },
        crouch: { motion: stillClip("crouch", 50) },
      },
      [
        { t: 0, at: [0, 0], act: "stand" },
        { t: 1, at: [0, 0], act: "crouch", fade: 0 },
      ],
      { fade: 0.4 },
    );

    show.at(0.99);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.0, 3);
    show.at(1.0);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.5, 3);
    show.at(1.05);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.5, 3);
  });

  test("per-cue fade overrides PerformOptions.fade independently on each cue", () => {
    const { person, hips } = humanoidRig();
    const show = perform(
      person,
      {
        lowStand: { motion: stillClip("lowStand", 80) },
        highStand: { motion: stillClip("highStand", 120) },
      },
      [
        { t: 0, at: [0, 0], act: "lowStand" },
        { t: 1, at: [0, 0], act: "highStand", fade: 0.6 },
        { t: 2, at: [0, 0], act: "lowStand", fade: 0.1 },
      ],
      { fade: 0.25 },
    );

    show.at(1.3);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.0, 3);

    show.at(2.05);
    expect(hipsAt(person, hips).y).toBeCloseTo(1.0, 3);

    show.at(2.15);
    expect(hipsAt(person, hips).y).toBeCloseTo(0.8, 3);
  });

  test("rejects negative or non-finite fade on PerformOptions and per-cue overrides", () => {
    const { person } = humanoidRig();
    const acts = { stand: { motion: stillClip("stand", 100) } };
    for (const bad of [-0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() =>
        perform(person, acts, [{ t: 0, at: [0, 0], act: "stand" }], { fade: bad }),
      ).toThrow(/fade/);
      expect(() => perform(person, acts, [{ t: 0, at: [0, 0], act: "stand", fade: bad }])).toThrow(
        /fade/,
      );
    }
  });
});

describe("perform posture-seam guardrail warnings", () => {
  test("warns when transitioning stand to low or stand to lying with fade > 0 and gives shelf + fade: 0 hints", () => {
    const { person } = humanoidRig();
    const show = perform(
      person,
      {
        stand: { motion: stillClip("stand", 100) },
        crouch: { motion: stillClip("crouch", 50) },
        prone: { motion: stillClip("prone", 20, -90) },
      },
      [
        { t: 0, at: [0, 0], act: "stand" },
        { t: 1, at: [0, 0], act: "crouch", fade: 0.3 },
        { t: 2, at: [0, 0], act: "prone" },
        { t: 3, at: [0, 0], act: "stand" },
      ],
      { fade: 0.25 },
    );

    expect(show.warnings).toEqual([
      "cue at 1 s: transitions directly from stand (stand) to low (crouch) with 0.3 s fade, which can look unnatural: insert a transition clip (real-asset shelf stand to low --type motion --look) or set fade: 0 on a camera cut",
      "cue at 2 s: transitions directly from low (crouch) to lying (prone) with 0.25 s fade, which can look unnatural: insert a transition clip (real-asset shelf low to lying --type motion --look) or set fade: 0 on a camera cut",
      "cue at 3 s: transitions directly from lying (prone) to stand (stand) with 0.25 s fade, which can look unnatural: insert a transition clip (real-asset shelf lying to stand --type motion --look) or set fade: 0 on a camera cut",
    ]);
  });

  test("detects lying posture on an elevated bed via spine uprightness even when hips stay high", () => {
    const { person } = humanoidRig();
    const show = perform(
      person,
      {
        stand: { motion: stillClip("stand", 100, 0) },
        bedLie: { motion: stillClip("bedLie", 70, -90) },
      },
      [
        { t: 0, at: [0, 0], act: "stand" },
        { t: 1, at: [0, 0], act: "bedLie" },
      ],
    );

    expect(show.warnings).toHaveLength(1);
    expect(show.warnings[0]).toContain("stand (stand) to lying (bedLie)");
    expect(show.warnings[0]).toContain("real-asset shelf stand to lying --type motion --look");
  });

  test("suppresses posture-seam warnings on same posture, hard cuts (fade: 0), hidden reveals, and bridged transition clips", () => {
    const { person } = humanoidRig();
    const upright = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 2,
    );
    const lying = new THREE.Quaternion()
      .setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
      .multiply(upright);
    const standUp = new THREE.AnimationClip("standUp", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0, 20, 0, 0, 100]),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHips.quaternion",
        [0, 1],
        [...lying.toArray(), ...upright.toArray()],
      ),
    ]);

    const show = perform(
      person,
      {
        standA: { motion: stillClip("standA", 100) },
        standB: { motion: stillClip("standB", 90) },
        prone: { motion: stillClip("prone", 20, -90) },
        standUp: { motion: standUp, once: true },
      },
      [
        { t: 0, at: [0, 0], act: "standA" },
        { t: 1, at: [0, 0], act: "standB" },
        { t: 2, at: [0, 0], act: "prone", fade: 0 },
        { t: 3, at: [0, 0], act: "standUp" },
        { t: 4.5, at: [0, 0], act: "standA" },
        { t: 5.5, at: [0, 0], act: "standA", hide: true },
        { t: 6.5, at: [0, 0], act: "prone" },
      ],
    );

    expect(show.warnings).toEqual([]);
  });

  test("measures posture relative to ground elevation so standing on a hill does not misclassify posture", () => {
    const { person } = humanoidRig();
    const show = perform(
      person,
      {
        stand: { motion: stillClip("stand", 100) },
        crouch: { motion: stillClip("crouch", 50) },
      },
      [
        { t: 0, at: [0, 0], act: "stand" },
        { t: 1, at: [0, 0], act: "crouch" },
      ],
      { groundAt: () => 2.5 },
    );

    expect(show.warnings).toHaveLength(1);
    expect(show.warnings[0]).toContain("stand (stand) to low (crouch)");
  });
});

const armSwingClip = (name: string, fromDeg: number, toDeg: number, duration = 1) => {
  const q0 = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    THREE.MathUtils.degToRad(fromDeg),
  );
  const q1 = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    THREE.MathUtils.degToRad(toDeg),
  );
  return new THREE.AnimationClip(name, duration, [
    new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, duration], [0, 0, 100, 0, 0, 100]),
    new THREE.QuaternionKeyframeTrack(
      "mixamorigRightArm.quaternion",
      [0, duration],
      [...q0.toArray(), ...q1.toArray()],
    ),
  ]);
};

const armAngleDeg = (arm: THREE.Object3D) =>
  THREE.MathUtils.radToDeg(new THREE.Quaternion().angleTo(arm.quaternion));

describe("perform dead, inertial, and crossfade transition modes", () => {
  test("default dead and explicit inertial blend preserve outgoing angular and linear momentum compared to static crossfade", () => {
    const makeLinearActs = () => ({
      rise: {
        motion: new THREE.AnimationClip("rise", 1, [
          new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0, 80, 0, 0, 110]),
          new THREE.QuaternionKeyframeTrack(
            "mixamorigRightArm.quaternion",
            [0, 1],
            [
              ...new THREE.Quaternion().toArray(),
              ...new THREE.Quaternion()
                .setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(90))
                .toArray(),
            ],
          ),
        ]),
        once: true,
      },
      holdHigh: {
        motion: new THREE.AnimationClip("holdHigh", 1, [
          new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0, 120, 0, 0, 120]),
          new THREE.QuaternionKeyframeTrack(
            "mixamorigRightArm.quaternion",
            [0, 1],
            [
              ...new THREE.Quaternion()
                .setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(110))
                .toArray(),
              ...new THREE.Quaternion()
                .setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(110))
                .toArray(),
            ],
          ),
        ]),
      },
    });
    const cues = [
      { t: 0, at: [0, 0] as [number, number], act: "rise" },
      { t: 0.5, at: [0, 0] as [number, number], act: "holdHigh" },
    ];

    const run = (blend?: "dead" | "inertial" | "crossfade") => {
      const { person, hips, rightArm } = humanoidRig();
      const show = perform(person, makeLinearActs(), cues, { fade: 0.4, blend });
      show.at(0.5);
      const atSwitchY = hipsAt(person, hips).y;
      const atSwitchDeg = armAngleDeg(rightArm);
      show.at(0.56);
      const earlyY = hipsAt(person, hips).y;
      const earlyDeg = armAngleDeg(rightArm);
      show.at(0.95);
      const endY = hipsAt(person, hips).y;
      const endDeg = armAngleDeg(rightArm);
      return { atSwitchY, atSwitchDeg, earlyY, earlyDeg, endY, endDeg };
    };

    const crossfade = run("crossfade");
    const defaultDead = run(undefined);
    const explicitDead = run("dead");
    const inertial = run("inertial");

    expect(defaultDead.earlyDeg).toBeCloseTo(explicitDead.earlyDeg, 5);
    expect(defaultDead.earlyY).toBeCloseTo(explicitDead.earlyY, 5);

    expect(defaultDead.atSwitchDeg).toBeCloseTo(45, 1);
    expect(inertial.atSwitchDeg).toBeCloseTo(45, 1);
    expect(defaultDead.earlyDeg).toBeGreaterThan(crossfade.earlyDeg + 1);
    expect(inertial.earlyDeg).toBeGreaterThan(crossfade.earlyDeg + 1);
    expect(defaultDead.earlyY).toBeGreaterThan(crossfade.earlyY + 0.002);
    expect(inertial.earlyY).toBeGreaterThan(crossfade.earlyY + 0.002);

    expect(defaultDead.endY).toBeCloseTo(1.2, 3);
    expect(defaultDead.endDeg).toBeCloseTo(110, 1);
    expect(inertial.endY).toBeCloseTo(1.2, 3);
    expect(inertial.endDeg).toBeCloseTo(110, 1);
  });

  test("per-cue blend overrides PerformOptions.blend independently", () => {
    const evalArm = (
      opts: Parameters<typeof perform>[3],
      cueBlend?: "dead" | "inertial" | "crossfade",
    ) => {
      const { person, rightArm } = humanoidRig();
      const show = perform(
        person,
        {
          swing: { motion: armSwingClip("swing", 0, 90, 1), once: true },
          target: { motion: armSwingClip("target", 110, 110, 1) },
        },
        [
          { t: 0, at: [0, 0], act: "swing" },
          { t: 0.5, at: [0, 0], act: "target", ...(cueBlend ? { blend: cueBlend } : {}) },
        ],
        opts,
      );
      show.at(0.58);
      return armAngleDeg(rightArm);
    };

    const overridden = evalArm({ fade: 0.4, blend: "dead" }, "crossfade");
    const refCrossfade = evalArm({ fade: 0.4, blend: "crossfade" });
    const defaultDead = evalArm({ fade: 0.4, blend: "dead" });
    expect(overridden).toBeCloseTo(refCrossfade, 4);
    expect(defaultDead).toBeGreaterThan(overridden + 1);
  });

  test("at(t) is 100% seek-independent across forward, backward, and random scrub order in all blend modes", () => {
    const times = [0.2, 0.5, 0.55, 0.62, 0.78, 0.9, 1.15, 1.25, 1.6];
    const randomOrder = [1.25, 0.55, 1.6, 0.2, 0.78, 1.15, 0.5, 0.9, 0.62];

    for (const blend of ["dead", "inertial", "crossfade"] as const) {
      const { person, hips, rightArm } = humanoidRig();
      const show = perform(
        person,
        {
          a: { motion: armSwingClip("a", 0, 90, 1), once: true },
          b: { motion: armSwingClip("b", 120, 60, 1), once: true },
          c: { motion: armSwingClip("c", 10, 10, 1) },
        },
        [
          { t: 0, at: [0, 0], act: "a" },
          { t: 0.5, at: [0, 0], act: "b" },
          { t: 1.1, at: [0, 0], act: "c" },
        ],
        { fade: 0.35, blend },
      );

      const snapshot = (t: number) => {
        show.at(t);
        return {
          y: hipsAt(person, hips).y,
          q: rightArm.quaternion.toArray(),
        };
      };

      const forward = new Map(times.map((t) => [t, snapshot(t)]));
      const backward = new Map([...times].reverse().map((t) => [t, snapshot(t)]));
      const random = new Map(randomOrder.map((t) => [t, snapshot(t)]));

      for (const t of times) {
        expect(backward.get(t)!.y).toBeCloseTo(forward.get(t)!.y, 6);
        expect(random.get(t)!.y).toBeCloseTo(forward.get(t)!.y, 6);
        for (let k = 0; k < 4; k++) {
          expect(backward.get(t)!.q[k]!).toBeCloseTo(forward.get(t)!.q[k]!, 6);
          expect(random.get(t)!.q[k]!).toBeCloseTo(forward.get(t)!.q[k]!, 6);
        }
      }
    }
  });

  test("rapid chained cues interrupting an in-flight transition stay continuous without snapping", () => {
    const { person, rightArm } = humanoidRig();
    const show = perform(
      person,
      {
        a: { motion: armSwingClip("a", 0, 0, 1) },
        b: { motion: armSwingClip("b", 90, 90, 1) },
        c: { motion: armSwingClip("c", 150, 150, 1) },
      },
      [
        { t: 0, at: [0, 0], act: "a" },
        { t: 1.0, at: [0, 0], act: "b", fade: 0.4 },
        { t: 1.15, at: [0, 0], act: "c", fade: 0.4 },
      ],
      { blend: "dead" },
    );

    show.at(1.149);
    const justBeforeInterrupt = armAngleDeg(rightArm);
    show.at(1.15);
    const atInterrupt = armAngleDeg(rightArm);
    show.at(1.16);
    const justAfterInterrupt = armAngleDeg(rightArm);

    expect(atInterrupt).toBeGreaterThan(10);
    expect(atInterrupt).toBeLessThan(80);
    expect(Math.abs(atInterrupt - justBeforeInterrupt)).toBeLessThan(1.5);
    expect(Math.abs(justAfterInterrupt - atInterrupt)).toBeLessThan(10);

    show.at(1.6);
    expect(armAngleDeg(rightArm)).toBeCloseTo(150, 1);

    show.at(1.15);
    expect(armAngleDeg(rightArm)).toBeCloseTo(atInterrupt, 5);
  });

  test("unanimated bones on an incoming act smoothly return to rest and never corrupt subsequent seeks", () => {
    const { person, rightArm } = humanoidRig();
    const show = perform(
      person,
      {
        wave: { motion: armSwingClip("wave", 80, 80, 1) },
        idle: { motion: stillClip("idle", 100) },
      },
      [
        { t: 0, at: [0, 0], act: "wave" },
        { t: 1, at: [0, 0], act: "idle", fade: 0.4 },
      ],
      { blend: "dead" },
    );

    show.at(1.2);
    expect(armAngleDeg(rightArm)).toBeCloseTo(40, 1);
    show.at(1.5);
    expect(armAngleDeg(rightArm)).toBeCloseTo(0, 1);
    show.at(0.5);
    expect(armAngleDeg(rightArm)).toBeCloseTo(80, 1);
    show.at(1.5);
    expect(armAngleDeg(rightArm)).toBeCloseTo(0, 1);
  });

  test("honors custom track.createInterpolant overrides and routes sub-property tracks without NaN", () => {
    const { person, hips, rightArm } = humanoidRig();
    const customTrack = new THREE.VectorKeyframeTrack(
      "mixamorigRightArm.position",
      [0, 1],
      [0, 0, 0, 0, 0, 0],
    ) as THREE.VectorKeyframeTrack & { createInterpolant?: () => THREE.Interpolant };
    customTrack.createInterpolant = () =>
      new THREE.LinearInterpolant(
        new Float32Array([0, 1]),
        new Float32Array([-20, 40, 0, -20, 70, 0]),
        3,
      );
    const subPropTrack = new THREE.NumberKeyframeTrack(
      "mixamorigHips.position[z]",
      [0, 1],
      [100, 110],
    );
    const customClip = new THREE.AnimationClip("custom", 1, [customTrack, subPropTrack]);
    const show = perform(person, { custom: { motion: customClip, once: true } }, [
      { t: 0, at: [0, 0], act: "custom" },
    ]);

    show.at(0.5);
    expect(rightArm.position.y).toBeCloseTo(55, 2);
    expect(Number.isFinite(hips.position.x)).toBe(true);
    expect(Number.isFinite(hips.position.y)).toBe(true);
    expect(hips.position.z).toBeCloseTo(105, 2);
  });
});
