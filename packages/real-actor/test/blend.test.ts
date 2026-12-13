import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  applyPose,
  type BlendMode,
  blendRigPose,
  capturePose,
  computeBoundary,
  createRigPose,
  type RigPose,
} from "../src/blend";

const MODES: readonly BlendMode[] = ["dead", "inertial", "crossfade"];

function makeHumanoidBones(): THREE.Bone[] {
  const root = new THREE.Group();
  let parent: THREE.Object3D = root;
  const specs = [
    ["mixamorigHips", 0, 1.0, 0],
    ["mixamorigSpine", 0, 0.2, 0],
    ["mixamorigRightArm", -0.2, 0.35, 0],
    ["mixamorigRightForeArm", -0.28, 0, 0],
  ] as const;
  return specs.map(([name, x, y, z]) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    parent = b;
    return b;
  });
}

function bonePose(
  pos: [number, number, number],
  axis: [number, number, number] = [0, 1, 0],
  angle = 0,
): RigPose {
  const bone = new THREE.Bone();
  bone.position.set(pos[0], pos[1], pos[2]);
  if (angle !== 0) {
    bone.quaternion.setFromAxisAngle(new THREE.Vector3(...axis).normalize(), angle);
  }
  return capturePose([bone]);
}

const yPose = (x: number, angle = 0) => bonePose([x, 0, 0], [0, 1, 0], angle);
const quatOf = (pose: RigPose, i = 0) => new THREE.Quaternion().fromArray(pose.quat, i * 4);
const quatAngle = (a: RigPose, b: RigPose, i = 0) => quatOf(a, i).angleTo(quatOf(b, i));
const quatNorm = (pose: RigPose, i = 0) => quatOf(pose, i).length();
const signedYAngle = (pose: RigPose, i = 0) => {
  const q = quatOf(pose, i).normalize();
  return 2 * Math.atan2(q.y, q.w);
};

function expectPoseEqual(actual: RigPose, expected: RigPose): void {
  expect(Array.from(actual.pos)).toEqual(Array.from(expected.pos));
  expect(Array.from(actual.quat)).toEqual(Array.from(expected.quat));
}

function expectFinitePose(pose: RigPose): void {
  for (let i = 0; i < pose.pos.length; i++) expect(Number.isFinite(pose.pos[i]!)).toBe(true);
  for (let i = 0; i < pose.quat.length; i++) expect(Number.isFinite(pose.quat[i]!)).toBe(true);
  for (let b = 0; b < pose.pos.length / 3; b++) expect(quatNorm(pose, b)).toBeCloseTo(1, 5);
}

describe("RigPose creation, capture, and apply on real THREE.Bone rigs", () => {
  test("createRigPose initializes zero positions and identity quaternions", () => {
    const pose = createRigPose(3);

    expect(pose.pos.length).toBe(9);
    expect(pose.quat.length).toBe(12);
    for (let i = 0; i < 9; i++) expect(pose.pos[i]).toBe(0);
    for (let b = 0; b < 3; b++) {
      expect(Array.from(pose.quat.subarray(b * 4, b * 4 + 4))).toEqual([0, 0, 0, 1]);
    }
  });

  test("capturePose and applyPose round-trip transforms and reuse caller buffer", () => {
    const srcBones = makeHumanoidBones();
    srcBones[0]!.position.set(0.15, 0.92, -0.3);
    srcBones[0]!.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.7);
    srcBones[2]!.quaternion.setFromEuler(new THREE.Euler(0.4, -0.5, 0.25));

    const reusable = createRigPose(srcBones.length);
    const captured = capturePose(srcBones, reusable);
    expect(captured).toBe(reusable);

    const dstBones = makeHumanoidBones();
    applyPose(dstBones, captured);

    for (let i = 0; i < srcBones.length; i++) {
      expect(dstBones[i]!.position.distanceTo(srcBones[i]!.position)).toBeLessThan(1e-5);
      for (const c of ["x", "y", "z", "w"] as const) {
        expect(Math.abs(dstBones[i]!.quaternion[c] - srcBones[i]!.quaternion[c])).toBeLessThan(
          1e-6,
        );
      }
      expect(dstBones[i]!.quaternion.angleTo(srcBones[i]!.quaternion)).toBeLessThan(1e-3);
    }
  });

  test("handles empty 0-bone rigs without error across all helpers and modes", () => {
    const empty = capturePose([]);
    const boundary = computeBoundary(empty, empty, 1 / 30);
    for (const mode of MODES) {
      const out = blendRigPose(mode, boundary, null, empty, 0.1, 0.3);
      expect(out.pos.length).toBe(0);
      expect(out.quat.length).toBe(0);
    }
    applyPose([], empty);
  });
});

describe("computeBoundary finite-difference linear and angular velocity", () => {
  test("computes linear velocity and scaled-axis angular velocity accurately", () => {
    const prev = bonePose([1, 2, 3], [0, 1, 0], 0.4);
    const at = bonePose([1.1, 1.9, 3.25], [0, 1, 0], 0.55);

    const boundary = computeBoundary(prev, at, 0.05);

    expect(boundary.vel[0]).toBeCloseTo(2.0, 4);
    expect(boundary.vel[1]).toBeCloseTo(-2.0, 4);
    expect(boundary.vel[2]).toBeCloseTo(5.0, 4);
    expect(boundary.angVel[0]).toBeCloseTo(0, 4);
    expect(boundary.angVel[1]).toBeCloseTo(3.0, 4);
    expect(boundary.angVel[2]).toBeCloseTo(0, 4);
  });

  test("handles antipodal quaternion double-cover (q vs -q) without velocity spike", () => {
    const prev = bonePose([0, 0, 0], [0, 0, 1], 0.5);
    const at = bonePose([0, 0, 0], [0, 0, 1], 0.54);
    for (let i = 0; i < 4; i++) at.quat[i] = -at.quat[i]!;

    const boundary = computeBoundary(prev, at, 0.02);

    expect(boundary.angVel[0]).toBeCloseTo(0, 4);
    expect(boundary.angVel[1]).toBeCloseTo(0, 4);
    expect(boundary.angVel[2]).toBeCloseTo(2.0, 4);
  });

  test("clones at pose so subsequent buffer reuse cannot corrupt boundary state", () => {
    const at = bonePose([1, 2, 3], [1, 0, 0], 0.6);
    const boundary = computeBoundary(bonePose([0, 0, 0]), at, 0.05);

    at.pos.fill(99);
    at.quat.set([0, 0, 0, 1]);

    expect(boundary.pose.pos[0]).toBeCloseTo(1, 5);
    expect(boundary.pose.pos[1]).toBeCloseTo(2, 5);
    expect(boundary.pose.pos[2]).toBeCloseTo(3, 5);
    expect(quatNorm(boundary.pose)).toBeCloseTo(1, 5);
  });

  test("produces zero velocities when dt is non-positive or non-finite", () => {
    const prev = bonePose([0, 0, 0], [0, 1, 0], 0);
    const at = bonePose([5, 5, 5], [0, 1, 0], 1);

    for (const dt of [0, -0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const boundary = computeBoundary(prev, at, dt);
      expect(Array.from(boundary.vel)).toEqual([0, 0, 0]);
      expect(Array.from(boundary.angVel)).toEqual([0, 0, 0]);
    }
  });
});

describe("exact boundary matching across all blend modes", () => {
  const sampleOutgoing = () =>
    computeBoundary(
      bonePose([0, 0, 0], [0, 1, 0], 0.2),
      bonePose([0.5, 0.1, -0.2], [0, 1, 0], 0.4),
      0.1,
    );

  test.each(MODES)("%s: elapsed <= 0 equals outgoing.pose", (mode) => {
    const outgoing = sampleOutgoing();
    const target = bonePose([2.0, -1.0, 0.5], [1, 0, 0], 1.2);
    const dst = createRigPose(1);

    const atZero = blendRigPose(mode, outgoing, target, target, 0, 0.4, dst);
    expect(atZero).toBe(dst);
    expectPoseEqual(atZero, outgoing.pose);
    expectPoseEqual(blendRigPose(mode, outgoing, target, target, -0.1, 0.4), outgoing.pose);
  });

  test.each(MODES)("%s: elapsed >= duration equals targetNow", (mode) => {
    const outgoing = sampleOutgoing();
    const targetAtSwitch = bonePose([1.0, 0, 0], [0, 1, 0], 0.9);
    const targetNow = bonePose([2.0, -1.0, 0.5], [1, 0, 0], 1.2);

    expectPoseEqual(blendRigPose(mode, outgoing, targetAtSwitch, targetNow, 0.4, 0.4), targetNow);
    expectPoseEqual(blendRigPose(mode, outgoing, targetAtSwitch, targetNow, 0.9, 0.4), targetNow);
  });

  test.each(MODES)("%s: duration <= 0 hard-cuts immediately to targetNow", (mode) => {
    const outgoing = sampleOutgoing();
    const target = bonePose([3.0, 1.0, -2.0], [0, 0, 1], 1.1);

    expectPoseEqual(blendRigPose(mode, outgoing, target, target, 0, 0), target);
    expectPoseEqual(blendRigPose(mode, outgoing, target, target, 0.05, -0.2), target);
  });

  test.each(MODES)("%s: non-finite duration or elapsed never produces NaN", (mode) => {
    const moving = sampleOutgoing();
    const stationary = computeBoundary(yPose(0.5, 0.3), yPose(0.5, 0.3), 0.1);
    const target = bonePose([2, 1, -1], [0, 1, 0], 1.2);
    const cases: [number, number][] = [
      [0.2, Infinity],
      [0.2, -Infinity],
      [0.2, Number.NaN],
      [Number.NaN, 0.4],
      [Infinity, 0.4],
      [-Infinity, 0.4],
    ];
    for (const outgoing of [moving, stationary]) {
      for (const [elapsed, duration] of cases) {
        expectFinitePose(blendRigPose(mode, outgoing, target, target, elapsed, duration));
      }
    }
  });
});

describe("velocity continuity at elapsed = 0+", () => {
  test("dead blending preserves linear and angular momentum at t = 0+ while crossfade stalls", () => {
    const dt = 0.01;
    const linSpeed = 2.5;
    const angSpeed = 3.0;
    const outgoing = computeBoundary(
      yPose(1 - linSpeed * dt, 0.2 - angSpeed * dt),
      yPose(1, 0.2),
      dt,
    );
    const target = yPose(2.5, 1.5);
    const eps = 0.001;

    const deadP0 = blendRigPose("dead", outgoing, target, target, 0, 0.4);
    const deadP1 = blendRigPose("dead", outgoing, target, target, eps, 0.4);
    const cfP0 = blendRigPose("crossfade", outgoing, target, target, 0, 0.4);
    const cfP1 = blendRigPose("crossfade", outgoing, target, target, eps, 0.4);

    expect((deadP1.pos[0]! - deadP0.pos[0]!) / eps).toBeGreaterThan(linSpeed * 0.9);
    expect((deadP1.pos[0]! - deadP0.pos[0]!) / eps).toBeLessThan(linSpeed * 1.1);
    expect((signedYAngle(deadP1) - signedYAngle(deadP0)) / eps).toBeGreaterThan(angSpeed * 0.9);
    expect((signedYAngle(deadP1) - signedYAngle(deadP0)) / eps).toBeLessThan(angSpeed * 1.1);
    expect(Math.abs((cfP1.pos[0]! - cfP0.pos[0]!) / eps)).toBeLessThan(0.1);
    expect(Math.abs((signedYAngle(cfP1) - signedYAngle(cfP0)) / eps)).toBeLessThan(0.1);
  });

  test("inertial blending preserves approaching linear and angular momentum at t = 0+", () => {
    const dt = 0.01;
    const linSpeed = 2.0;
    const angSpeed = 2.5;
    const outgoing = computeBoundary(yPose(-linSpeed * dt, -angSpeed * dt), yPose(0, 0), dt);
    const target = yPose(1.0, 1.0);
    const eps = 0.001;

    const inP0 = blendRigPose("inertial", outgoing, target, target, 0, 0.5);
    const inP1 = blendRigPose("inertial", outgoing, target, target, eps, 0.5);

    expect((inP1.pos[0]! - inP0.pos[0]!) / eps).toBeGreaterThan(linSpeed * 0.9);
    expect((inP1.pos[0]! - inP0.pos[0]!) / eps).toBeLessThan(linSpeed * 1.1);
    expect((signedYAngle(inP1) - signedYAngle(inP0)) / eps).toBeGreaterThan(angSpeed * 0.9);
    expect((signedYAngle(inP1) - signedYAngle(inP0)) / eps).toBeLessThan(angSpeed * 1.1);
  });
});

describe("Bollo quintic inertialization overshoot guards", () => {
  test("fast approaching velocity shortens settle time and never overshoots target", () => {
    const dt = 0.005;
    const outgoing = computeBoundary(yPose(1 + 20 * dt, 1 + 15 * dt), yPose(1, 1), dt);
    const target = yPose(0, 0);
    const dst = createRigPose(1);

    for (let step = 0; step <= 80; step++) {
      blendRigPose("inertial", outgoing, target, target, (step / 80) * 0.8, 0.8, dst);
      expect(dst.pos[0]!).toBeGreaterThanOrEqual(-1e-5);
      expect(dst.pos[0]!).toBeLessThanOrEqual(1.0 + 1e-5);
      const angle = signedYAngle(dst);
      expect(angle).toBeGreaterThanOrEqual(-1e-4);
      expect(angle).toBeLessThanOrEqual(1.0 + 1e-4);
      expect(quatNorm(dst)).toBeCloseTo(1, 5);
    }

    blendRigPose("inertial", outgoing, target, target, 0.26, 0.8, dst);
    expect(dst.pos[0]!).toBeCloseTo(0, 5);
  });

  test("away-moving velocity is clamped to zero so pose never moves away from target", () => {
    const dt = 0.005;
    const outgoing = computeBoundary(yPose(1 - 10 * dt, 1 - 8 * dt), yPose(1, 1), dt);
    const target = yPose(0, 0);
    const dst = createRigPose(1);

    for (let step = 0; step <= 50; step++) {
      blendRigPose("inertial", outgoing, target, target, (step / 50) * 0.5, 0.5, dst);
      expect(dst.pos[0]!).toBeLessThanOrEqual(1.0 + 1e-5);
      expect(dst.pos[0]!).toBeGreaterThanOrEqual(-1e-5);
      const angle = signedYAngle(dst);
      expect(angle).toBeLessThanOrEqual(1.0 + 1e-4);
      expect(angle).toBeGreaterThanOrEqual(-1e-4);
    }
  });

  test("decays switch-time offset onto a moving targetNow trajectory", () => {
    const outgoing = computeBoundary(yPose(0), yPose(0), 0.01);
    const atSwitch = yPose(1);
    expect(blendRigPose("inertial", outgoing, atSwitch, yPose(1.5), 0.2, 0.4).pos[0]!).toBeCloseTo(
      1,
      3,
    );
    expect(blendRigPose("inertial", outgoing, atSwitch, yPose(2.0), 0.4, 0.4).pos[0]!).toBeCloseTo(
      2,
      5,
    );
  });
});

describe("Adaptive Dead Blending stability and hemisphere safety", () => {
  test("damps away-moving joints much faster than joints moving toward a distant target", () => {
    const dt = 0.01;
    const speed = 3.0;
    const target = yPose(2.0, 1.5);
    const toward = computeBoundary(yPose(-speed * dt, -speed * dt), yPose(0, 0), dt);
    const away = computeBoundary(yPose(speed * dt, speed * dt), yPose(0, 0), dt);

    const towardMid = blendRigPose("dead", toward, target, target, 0.12, 1.0);
    const awayMid = blendRigPose("dead", away, target, target, 0.12, 1.0);
    const cfMid = blendRigPose("crossfade", toward, target, target, 0.12, 1.0);

    expect(Math.abs(towardMid.pos[0]! - cfMid.pos[0]!)).toBeGreaterThan(
      Math.abs(awayMid.pos[0]! - cfMid.pos[0]!) * 2.5,
    );
    expect(Math.abs(signedYAngle(towardMid) - signedYAngle(cfMid))).toBeGreaterThan(
      Math.abs(signedYAngle(awayMid) - signedYAngle(cfMid)) * 2.5,
    );
  });

  test("caps extreme velocities so long 1.0s blends never explode or break joints", () => {
    const outgoing = {
      pose: yPose(0, 0.5),
      vel: new Float32Array([-100, 80, -60]),
      angVel: new Float32Array([0, -50, 0]),
    };
    const target = yPose(0, 0.5);
    const dst = createRigPose(1);
    let maxPos = 0;
    let maxRot = 0;
    for (let step = 0; step <= 100; step++) {
      blendRigPose("dead", outgoing, target, target, step / 100, 1.0, dst);
      expectFinitePose(dst);
      maxPos = Math.max(maxPos, Math.hypot(dst.pos[0]!, dst.pos[1]!, dst.pos[2]!));
      maxRot = Math.max(maxRot, quatAngle(dst, target));
    }
    expect(maxPos).toBeLessThan(0.5);
    expect(maxRot).toBeLessThan(0.35);
  });

  test("remains hemisphere-safe with no 180-degree pop when spinning past 180 deg from target", () => {
    const outgoing = {
      pose: yPose(0, (175 * Math.PI) / 180),
      vel: new Float32Array([0, 0, 0]),
      angVel: new Float32Array([0, 6.0, 0]),
    };
    const target = yPose(0, 0);
    let prev = blendRigPose("dead", outgoing, target, target, 0, 0.5);
    let maxStepJump = 0;
    for (let i = 1; i <= 100; i++) {
      const curr = blendRigPose("dead", outgoing, target, target, (i / 100) * 0.5, 0.5);
      expect(quatNorm(curr)).toBeCloseTo(1, 5);
      maxStepJump = Math.max(maxStepJump, quatAngle(prev, curr));
      prev = curr;
    }
    expect(maxStepJump).toBeLessThan(0.15);
  });
});

describe("crossfade shortest-arc smoothstep blending", () => {
  test("hits exact midpoint at half duration and takes shortest arc for antipodal quaternions", () => {
    const outgoing = computeBoundary(yPose(0, 0), yPose(0, 0), 0.01);
    const target = bonePose([2, 4, -6], [0, 1, 0], Math.PI / 2);
    for (let i = 0; i < 4; i++) target.quat[i] = -target.quat[i]!;

    const mid = blendRigPose("crossfade", outgoing, target, target, 0.25, 0.5);

    expect(mid.pos[0]).toBeCloseTo(1, 5);
    expect(mid.pos[1]).toBeCloseTo(2, 5);
    expect(mid.pos[2]).toBeCloseTo(-3, 5);
    expect(Math.abs(signedYAngle(mid))).toBeCloseTo(Math.PI / 4, 4);
    expect(quatNorm(mid)).toBeCloseTo(1, 5);
  });
});

function poseRig(s: number): RigPose {
  const bones = makeHumanoidBones();
  bones[0]!.position.set(0.1 * s, 1.0 - 0.05 * s, 0.08 * s);
  bones[1]!.quaternion.setFromEuler(new THREE.Euler(0.15 * s, 0.2 * s, -0.1 * s));
  bones[2]!.quaternion.setFromEuler(new THREE.Euler(-0.4 * s, 0.5 * s, 0.3 * s));
  bones[3]!.quaternion.setFromEuler(new THREE.Euler(0.6 * s, 0.15 * s, -0.2 * s));
  return capturePose(bones);
}

describe("deterministic and seek-independent evaluation", () => {
  test.each(MODES)(
    "%s: forward, backward, and random elapsed order produce bit-identical results",
    (mode) => {
      const outgoing = computeBoundary(poseRig(0), poseRig(1), 1 / 30);
      const targetAtSwitch = poseRig(-1.2);
      const targetNow = poseRig(-0.9);
      const times = [0, 0.03, 0.11, 0.2, 0.31, 0.39, 0.4];
      const forward = times.map((t) =>
        blendRigPose(mode, outgoing, targetAtSwitch, targetNow, t, 0.4),
      );
      const scratch = createRigPose(4);
      const sampleOrder = (order: number[]) =>
        new Map(
          order.map((t) => {
            blendRigPose(mode, outgoing, targetAtSwitch, targetNow, t, 0.4, scratch);
            return [
              t,
              { pos: new Float32Array(scratch.pos), quat: new Float32Array(scratch.quat) },
            ];
          }),
        );

      const backwardMap = sampleOrder([...times].reverse());
      const randomMap = sampleOrder([0.31, 0.03, 0.4, 0.11, 0, 0.39, 0.2]);
      for (let i = 0; i < times.length; i++) {
        expectPoseEqual(backwardMap.get(times[i]!)!, forward[i]!);
        expectPoseEqual(randomMap.get(times[i]!)!, forward[i]!);
      }
    },
  );

  test.each(MODES)(
    "%s: supports targetAtSwitch = null and in-place dst === targetNow aliasing",
    (mode) => {
      const outgoing = computeBoundary(
        bonePose([0, 0, 0], [1, 1, 0], 0.1),
        bonePose([0.2, -0.1, 0.05], [1, 1, 0], 0.3),
        0.05,
      );
      const targetRef = bonePose([1.0, 0.5, -0.5], [0, 1, 1], 1.1);
      const expected = blendRigPose(mode, outgoing, null, targetRef, 0.15, 0.4);

      const targetAlias = bonePose([1.0, 0.5, -0.5], [0, 1, 1], 1.1);
      const inPlace = blendRigPose(mode, outgoing, null, targetAlias, 0.15, 0.4, targetAlias);

      expect(inPlace).toBe(targetAlias);
      expectPoseEqual(inPlace, expected);
      expect(quatNorm(inPlace)).toBeCloseTo(1, 5);
    },
  );
});
