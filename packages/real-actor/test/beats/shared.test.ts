import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  buildScaledAct,
  buildSeatedUpperAct,
  buriedFace,
  captureFingerRest,
  findBone,
  lin,
  parabolicHop,
  ramp,
  readHeadBasis,
  relaxFingers,
  resolveBone,
  swingArmReach,
  swingLegReach,
  swingLimbReach,
  worldOf,
} from "../../src/beats/shared";

interface BuiltTestRig {
  root: THREE.Group;
  hips: THREE.Bone;
  spine: THREE.Bone;
  spine1: THREE.Bone;
  spine2: THREE.Bone;
  neck: THREE.Bone;
  head: THREE.Bone;
  bones: Record<string, THREE.Bone>;
}

function buildTestRig(opts?: {
  prefix?: string;
  bip01Scale?: number;
  rocketboxHead?: boolean;
  withFingers?: boolean;
}): BuiltTestRig {
  const prefix = opts?.prefix ?? "mixamorig";
  const root = new THREE.Group();
  root.name = "testActor";
  const bones: Record<string, THREE.Bone> = {};

  const makeBone = (key: string, parent: THREE.Object3D, pos: [number, number, number]): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = `${prefix}${key}`;
    b.position.set(pos[0], pos[1], pos[2]);
    parent.add(b);
    bones[key] = b;
    return b;
  };

  let skeletonParent: THREE.Object3D = root;
  const s = opts?.bip01Scale ?? 1;
  if (s !== 1) {
    const bip = new THREE.Group();
    bip.name = "Bip01";
    bip.scale.setScalar(s);
    root.add(bip);
    skeletonParent = bip;
  }

  const inv = 1 / s;
  const hips = makeBone("Hips", skeletonParent, [0, 0.95 * inv, 0]);
  const spine = makeBone("Spine", hips, [0, 0.1 * inv, 0]);
  const spine1 = makeBone("Spine1", spine, [0, 0.12 * inv, 0]);
  const spine2 = makeBone("Spine2", spine1, [0, 0.14 * inv, 0]);
  const neck = makeBone("Neck", spine2, [0, 0.14 * inv, 0]);
  const head = makeBone("Head", neck, [0, 0.09 * inv, 0]);
  if (opts?.rocketboxHead) {
    head.rotation.z = Math.PI / 2;
  }

  const sides = [
    ["Left", 1],
    ["Right", -1],
  ] as const;

  for (const [side, dir] of sides) {
    const shoulder = makeBone(`${side}Shoulder`, spine2, [dir * 0.08 * inv, 0.1 * inv, 0]);
    const arm = makeBone(`${side}Arm`, shoulder, [dir * 0.12 * inv, 0, 0]);
    const forearm = makeBone(`${side}ForeArm`, arm, [0, -0.28 * inv, 0]);
    const hand = makeBone(`${side}Hand`, forearm, [0, -0.25 * inv, 0]);
    if (opts?.withFingers) {
      const thumb1 = makeBone(`${side}HandThumb1`, hand, [dir * -0.02 * inv, -0.02 * inv, 0.02 * inv]);
      makeBone(`${side}HandThumb2`, thumb1, [dir * -0.01 * inv, -0.02 * inv, 0.01 * inv]);
      const fingerNames = ["Index", "Middle", "Ring", "Pinky"] as const;
      fingerNames.forEach((fname, idx) => {
        const b1 = makeBone(`${side}Hand${fname}1`, hand, [0, -0.08 * inv, (0.03 - idx * 0.02) * inv]);
        const b2 = makeBone(`${side}Hand${fname}2`, b1, [0, -0.03 * inv, 0]);
        makeBone(`${side}Hand${fname}3`, b2, [0, -0.02 * inv, 0]);
      });
    } else {
      makeBone(`${side}HandIndex1`, hand, [0, -0.08 * inv, 0.02 * inv]);
    }

    const upLeg = makeBone(`${side}UpLeg`, hips, [dir * 0.1 * inv, -0.05 * inv, 0]);
    const leg = makeBone(`${side}Leg`, upLeg, [0, -0.4 * inv, 0]);
    const foot = makeBone(`${side}Foot`, leg, [0, -0.4 * inv, 0]);
    makeBone(`${side}ToeBase`, foot, [0, -0.06 * inv, 0.14 * inv]);
  }

  root.updateMatrixWorld(true);
  const allBones = Object.values(bones);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4));
  geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
  const skeleton = new THREE.Skeleton(allBones);
  mesh.bind(skeleton, new THREE.Matrix4());
  skeleton.calculateInverses();
  root.add(mesh);

  return { root, hips, spine, spine1, spine2, neck, head, bones };
}

describe("ramp and lin", () => {
  test.each([
    [-1, 1, 3, 0, 0],
    [1, 1, 3, 0, 0],
    [1.5, 1, 3, 0.15625, 0.25],
    [2, 1, 3, 0.5, 0.5],
    [2.5, 1, 3, 0.84375, 0.75],
    [3, 1, 3, 1, 1],
    [5, 1, 3, 1, 1],
    [2, 2, 2, 0, 0],
    [2.1, 2, 2, 1, 1],
  ])("t=%p on [%p, %p] returns smoothstep=%p linear=%p", (t, from, to, expectedRamp, expectedLin) => {
    expect(ramp(t, from, to)).toBeCloseTo(expectedRamp, 6);
    expect(lin(t, from, to)).toBeCloseTo(expectedLin, 6);
  });
});

describe("bone lookup and worldOf", () => {
  test("findBone respects bonePrefix priority and Rocketbox/MakeHuman fallback", () => {
    const dual = new THREE.Group();
    const mHead = new THREE.Bone();
    mHead.name = "mixamorigHead";
    const uHead = new THREE.Bone();
    uHead.name = "Head";
    const cHead = new THREE.Bone();
    cHead.name = "custom_Head";
    dual.add(mHead, uHead, cHead);

    expect(findBone(dual, "Head")).toBe(mHead);
    expect(findBone(dual, "Head", "")).toBe(uHead);
    expect(findBone(dual, "Head", "custom_")).toBe(cHead);
    expect(findBone(dual, "Missing", "custom_")).toBeUndefined();

    const makeHumanOnly = new THREE.Group();
    const mhHead = new THREE.Bone();
    mhHead.name = "Head";
    makeHumanOnly.add(mhHead);
    expect(findBone(makeHumanOnly, "Head")).toBe(mhHead);
    expect(findBone(makeHumanOnly, "Head", "custom_")).toBe(mhHead);

    const rocketboxOnly = new THREE.Group();
    const rbHead = new THREE.Bone();
    rbHead.name = "mixamorigHead";
    rocketboxOnly.add(rbHead);
    expect(findBone(rocketboxOnly, "Head", "")).toBe(rbHead);
  });

  test("resolveBone throws descriptive error when bone does not exist", () => {
    const empty = new THREE.Group();
    empty.name = "boss";
    expect(() => resolveBone(empty, "Spine1")).toThrow(/boss has no mixamorigSpine1 bone/);
    expect(() => resolveBone(empty, "Spine1", "")).toThrow(/boss has no Spine1 bone/);
  });

  test("worldOf returns exact world coordinates under scaled Bip01 and reuses out vector", () => {
    const rig = buildTestRig({ bip01Scale: 0.01 });
    rig.root.position.set(1.5, 0.2, -0.4);
    rig.root.rotation.y = Math.PI / 2;

    const out = new THREE.Vector3();
    const returned = worldOf(rig.root, "Head", out);
    expect(returned).toBe(out);

    const expected = new THREE.Vector3();
    rig.root.updateMatrixWorld(true);
    rig.head.getWorldPosition(expected);
    expect(out.distanceTo(expected)).toBeLessThan(1e-6);
  });
});

describe("swing IK (swingArmReach, swingLegReach, swingLimbReach)", () => {
  test.each([
    { label: "Rocketbox 0.01 Bip01 rotated", prefix: "mixamorig", bip01Scale: 0.01, yaw: 0.7 },
    { label: "MakeHuman unprefixed", prefix: "", bip01Scale: 1, yaw: -0.45 },
  ])("swingArmReach reaches wrist target and respects weight ($label)", ({ prefix, bip01Scale, yaw }) => {
    const rig = buildTestRig({ prefix, bip01Scale });
    rig.root.rotation.y = yaw;
    rig.root.position.set(0.4, 0.1, -0.2);
    rig.root.updateMatrixWorld(true);

    const bonePrefix = prefix;
    const reach = swingArmReach(rig.root, "Right", { bonePrefix });
    const shoulderPos = worldOf(rig.root, "RightArm", new THREE.Vector3(), bonePrefix);
    const target = shoulderPos.clone().add(new THREE.Vector3(-0.22, -0.15, 0.34));
    const pole = shoulderPos.clone().add(new THREE.Vector3(-0.35, -0.3, -0.15));

    reach(target, pole, 1);
    const reachedHand = worldOf(rig.root, "RightHand", new THREE.Vector3(), bonePrefix);
    expect(reachedHand.distanceTo(target)).toBeLessThan(2e-3);
  });

  test("swingArmReach preserves natural axial forearm twist instead of snapping twist to bind hinge", () => {
    const rig = buildTestRig({ prefix: "mixamorig", bip01Scale: 0.01 });
    rig.bones.RightArm.rotation.x = -0.35;
    rig.bones.RightForeArm.rotation.set(0.6, 0.85, 0, "YXZ");
    rig.root.updateMatrixWorld(true);

    const reach = swingArmReach(rig.root, "Right");
    const elbowNow = worldOf(rig.root, "RightForeArm");
    const handNow = worldOf(rig.root, "RightHand");

    reach(handNow, elbowNow, 1);
    rig.root.updateMatrixWorld(true);
    const foreTwistEuler = new THREE.Euler().setFromQuaternion(rig.bones.RightForeArm.quaternion, "YXZ");
    expect(foreTwistEuler.y).toBeCloseTo(0.85, 4);
  });

  test("swingArmReach handles zero weight, collinear pole, and zero-distance target without NaN", () => {
    const rig = buildTestRig({ prefix: "mixamorig", bip01Scale: 1 });
    const reach = swingArmReach(rig.root, "Left");
    const origArmQ = rig.bones.LeftArm.quaternion.clone();
    const origForeQ = rig.bones.LeftForeArm.quaternion.clone();

    const shoulder = worldOf(rig.root, "LeftArm");
    const target = shoulder.clone().add(new THREE.Vector3(0, -0.35, 0.25));

    reach(target, target.clone(), 0);
    expect(rig.bones.LeftArm.quaternion.equals(origArmQ)).toBe(true);
    expect(rig.bones.LeftForeArm.quaternion.equals(origForeQ)).toBe(true);

    reach(target, target.clone(), 1);
    const handAfterCollinear = worldOf(rig.root, "LeftHand");
    expect(Number.isFinite(handAfterCollinear.x)).toBe(true);
    expect(handAfterCollinear.distanceTo(target)).toBeLessThan(2e-3);

    reach(shoulder.clone(), shoulder.clone().add(new THREE.Vector3(0, 0, -1)), 1);
    expect(Number.isFinite(rig.bones.LeftArm.quaternion.w)).toBe(true);
    expect(Number.isFinite(rig.bones.LeftForeArm.quaternion.w)).toBe(true);
  });

  test("swingLegReach places ankle on desk-like elevated target and aims toe", () => {
    const rig = buildTestRig({ prefix: "mixamorig", bip01Scale: 0.01 });
    const reach = swingLegReach(rig.root, "Right");
    const hip = worldOf(rig.root, "RightUpLeg");
    const ankleTarget = hip.clone().add(new THREE.Vector3(0.08, -0.05, 0.55));
    const kneePole = hip.clone().add(new THREE.Vector3(-0.15, 0.5, 0.35));
    const toeAim = ankleTarget.clone().add(new THREE.Vector3(0, 0.25, 0.1));

    reach(ankleTarget, kneePole, 1, toeAim);
    const footPos = worldOf(rig.root, "RightFoot");
    const toePos = worldOf(rig.root, "RightToeBase");
    expect(footPos.distanceTo(ankleTarget)).toBeLessThan(2e-3);
    const toeDir = toePos.sub(footPos).normalize();
    const expectedAimDir = toeAim.sub(ankleTarget).normalize();
    expect(toeDir.dot(expectedAimDir)).toBeGreaterThan(0.95);
  });

  test("swingLimbReach works even without optional tip bone when aim is omitted", () => {
    const root = new THREE.Group();
    const upper = new THREE.Bone();
    upper.name = "LeftArm";
    const mid = new THREE.Bone();
    mid.name = "LeftForeArm";
    mid.position.set(0, -0.3, 0);
    const end = new THREE.Bone();
    end.name = "LeftHand";
    end.position.set(0, -0.25, 0);
    root.add(upper);
    upper.add(mid);
    mid.add(end);
    root.updateMatrixWorld(true);

    const reach = swingLimbReach(root, "LeftArm", "LeftForeArm", "LeftHand", "LeftHandIndex1", {
      bonePrefix: "",
    });
    const target = new THREE.Vector3(0, 0.1, 0.4);
    const pole = new THREE.Vector3(0.3, -0.2, 0);
    reach(target, pole, 1);
    root.updateMatrixWorld(true);
    const handPos = end.getWorldPosition(new THREE.Vector3());
    expect(handPos.distanceTo(target)).toBeLessThan(2e-3);
  });
});

describe("readHeadBasis and finger rest relaxation", () => {
  test("readHeadBasis reads bind-pose up and fwd even after Head is dynamically rotated", () => {
    const rbRig = buildTestRig({ prefix: "mixamorig", rocketboxHead: true });
    rbRig.head.rotation.set(0.4, -0.6, 0.2);
    rbRig.spine1.rotation.x = 0.5;
    rbRig.root.updateMatrixWorld(true);

    const rbBasis = readHeadBasis(rbRig.root);
    expect(rbBasis.up.x).toBeCloseTo(1, 5);
    expect(rbBasis.up.y).toBeCloseTo(0, 5);
    expect(rbBasis.fwd.z).toBeCloseTo(1, 5);

    const mhRig = buildTestRig({ prefix: "", rocketboxHead: false });
    mhRig.head.rotation.set(-0.5, 0.7, 0.3);
    mhRig.root.updateMatrixWorld(true);

    const mhBasis = readHeadBasis(mhRig.root, "");
    expect(mhBasis.up.y).toBeCloseTo(1, 5);
    expect(mhBasis.fwd.z).toBeCloseTo(1, 5);
  });

  test("captureFingerRest extracts bind-pose boneInverses quats and relaxFingers skips thumbs", () => {
    const rig = buildTestRig({ prefix: "mixamorig", bip01Scale: 0.01, withFingers: true });
    const rest = captureFingerRest(rig.root);
    expect(rest.size).toBe(24);

    const idx1 = rig.bones.RightHandIndex1;
    const pink3 = rig.bones.LeftHandPinky3;
    const thumb1 = rig.bones.RightHandThumb1;
    idx1.rotation.z = 1.2;
    pink3.rotation.x = -0.9;
    thumb1.rotation.z = 0.75;

    relaxFingers(rig.root, 1, rest);
    expect(idx1.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-5);
    expect(pink3.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-5);
    expect(thumb1.rotation.z).toBeCloseTo(0.75, 6);

    idx1.rotation.z = 1.2;
    relaxFingers(rig.root, 0.5);
    expect(idx1.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0.6, 4);
  });
});

describe("buildSeatedUpperAct and buildScaledAct", () => {
  test.each(["mixamorig", ""])("buildSeatedUpperAct splices sit lower + subclipped upper tracks (prefix=%p)", (prefix) => {
    const rig = buildTestRig({ prefix });
    const sitClip = new THREE.AnimationClip("sit", 4, [
      new THREE.VectorKeyframeTrack(`${prefix}Hips.position`, [0, 4], [0, 0.5, 0, 0, 0.5, 0]),
      new THREE.QuaternionKeyframeTrack(`${prefix}LeftUpLeg.quaternion`, [0, 4], [0, 0, 0, 1, 0, 0, 0, 1]),
      new THREE.QuaternionKeyframeTrack(`${prefix}Spine.quaternion`, [0, 4], [0, 0, 0, 1, 0, 0, 0, 1]),
      new THREE.QuaternionKeyframeTrack(`${prefix}RightArm.quaternion`, [0, 4], [1, 0, 0, 0, 1, 0, 0, 0]),
    ]);
    const talkClip = new THREE.AnimationClip("talkSeated", 6, [
      new THREE.VectorKeyframeTrack(`${prefix}Hips.position`, [0, 6], [9, 9, 9, 9, 9, 9]),
      new THREE.QuaternionKeyframeTrack(`${prefix}LeftUpLeg.quaternion`, [0, 6], [0, 1, 0, 0, 0, 1, 0, 0]),
      new THREE.QuaternionKeyframeTrack(
        `${prefix}Spine1.quaternion`,
        [0, 1, 2, 3, 4, 5, 6],
        [
          0, 0, 0, 1, 0, 0.1, 0, 0.995, 0, 0.2, 0, 0.9798, 0, 0.3, 0, 0.9539, 0, 0.4, 0, 0.9165, 0, 0.45,
          0, 0.893, 0, 0.5, 0, 0.866,
        ],
      ),
      new THREE.QuaternionKeyframeTrack(`${prefix}RightArm.quaternion`, [0, 6], [0, 0, 0, 1, 0, 0, 0, 1]),
      new THREE.QuaternionKeyframeTrack(`${prefix}Head.quaternion`, [0, 6], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);

    const act = buildSeatedUpperAct(rig.root, sitClip, talkClip, {
      name: "sitTalk",
      from: 0,
      to: 5,
      bonePrefix: prefix,
    });

    expect(act.once).toBe(true);
    expect(act.motion.name).toBe("sitTalk");
    const hipsTrack = act.motion.tracks.find((t) => t.name === `${prefix}Hips.position`);
    expect(hipsTrack?.values[0]).toBe(0);
    const armTracks = act.motion.tracks.filter((t) => t.name === `${prefix}RightArm.quaternion`);
    expect(armTracks).toHaveLength(1);
    expect(armTracks[0]?.values[3]).toBeCloseTo(1, 5);
    const spine1Track = act.motion.tracks.find((t) => t.name === `${prefix}Spine1.quaternion`);
    expect(spine1Track).toBeDefined();
    expect(spine1Track?.times[0]).toBeCloseTo(0, 3);
    expect(spine1Track?.times.at(-1)).toBeCloseTo(4, 3);

    const shiftedAct = buildSeatedUpperAct(rig.root, sitClip, talkClip, {
      name: "sitTalkShifted",
      from: 1,
      to: 5,
      bonePrefix: prefix,
    });
    const shiftedSpine1 = shiftedAct.motion.tracks.find((t) => t.name === `${prefix}Spine1.quaternion`);
    expect(shiftedSpine1?.times[0]).toBeCloseTo(0, 3);
    expect(shiftedSpine1?.times.at(-1)).toBeCloseTo(3, 3);
    expect(shiftedSpine1?.values[1]).toBeCloseTo(0.1, 3);
  });

  test("buildScaledAct strips non-Hips positions, scales times by 1/rate, and preserves source clip", () => {
    const clip = new THREE.AnimationClip("shakeNo", 4.4, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 2.2, 4.4], [0, 1, 0, 0, 1, 0, 0, 1, 0]),
      new THREE.VectorKeyframeTrack("mixamorigHead.position", [0, 4.4], [0, 0, 0, 0, 0, 0]),
      new THREE.QuaternionKeyframeTrack("mixamorigHead.quaternion", [0, 2.2, 4.4], [0, 0, 0, 1, 0, 0.2, 0, 0.9798, 0, 0, 0, 1]),
    ]);

    const act = buildScaledAct(clip, { name: "refuse", rate: 2.2, once: false });
    expect(act.once).toBe(false);
    expect(act.motion.name).toBe("refuse");
    expect(act.motion.tracks.map((t) => t.name)).toEqual([
      "mixamorigHips.position",
      "mixamorigHead.quaternion",
    ]);
    expect(act.motion.duration).toBeCloseTo(2, 5);
    expect(act.motion.tracks[0]?.times[1]).toBeCloseTo(1, 5);
    expect(clip.duration).toBeCloseTo(4.4, 5);
    expect(clip.tracks).toHaveLength(3);
    expect(() => buildScaledAct(clip, { rate: 0 })).toThrow();
  });
});

describe("parabolicHop and buriedFace", () => {
  test.each([
    [-0.1, 0, 0],
    [0, 0, 0],
    [0.05, 0, 0.55 * 0.05 - 4.9 * 0.0025],
    [0.05, 1, 0.69 * 0.05 - 4.9 * 0.0025],
    [0.05, 2, 0.83 * 0.05 - 4.9 * 0.0025],
    [0.3, 2, 0],
    [0.5, 2, 0],
  ])("parabolicHop(t=%p, seed=%p) matches ballistic jolt curve", (elapsed, seed, expected) => {
    expect(parabolicHop(elapsed, seed)).toBeCloseTo(expected, 6);
  });

  test.each(["mixamorig", ""])("buriedFace bows head/spine and brings both hands to face when cover > 0 (prefix=%p)", (prefix) => {
    const rig = buildTestRig({ prefix, bip01Scale: prefix ? 0.01 : 1 });
    const bury = buriedFace(rig.root, { bonePrefix: prefix });
    const initSpineQ = rig.spine1.quaternion.clone();
    const initHeadQ = rig.head.quaternion.clone();

    bury(1.2, 0);
    expect(rig.spine1.quaternion.equals(initSpineQ)).toBe(true);
    expect(rig.head.quaternion.equals(initHeadQ)).toBe(true);

    bury(0.5, 1);
    expect(rig.spine1.quaternion.angleTo(initSpineQ)).toBeGreaterThan(0.05);
    expect(rig.head.quaternion.angleTo(initHeadQ)).toBeGreaterThan(0.15);

    const headPos = worldOf(rig.root, "Head", new THREE.Vector3(), prefix);
    const leftHand = worldOf(rig.root, "LeftHand", new THREE.Vector3(), prefix);
    const rightHand = worldOf(rig.root, "RightHand", new THREE.Vector3(), prefix);
    expect(leftHand.distanceTo(headPos)).toBeLessThan(0.28);
    expect(rightHand.distanceTo(headPos)).toBeLessThan(0.28);
    expect(leftHand.distanceTo(rightHand)).toBeLessThan(0.16);
  });
});
