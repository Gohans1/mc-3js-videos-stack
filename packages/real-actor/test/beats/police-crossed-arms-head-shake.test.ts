import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  createCrossedArmsHeadShake,
  POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS,
  POLICE_CROSSED_ARMS_HEAD_SHAKE_META,
  POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS,
  policeCrossedArmsActsFrom,
  policeCrossedArmsCues,
  type CrossedArmsHandPose,
} from "../../src/beats/index";
import { worldOf } from "../../src/beats/shared";
import { perform } from "../../src/perform";

interface TestRig {
  root: THREE.Group;
  hips: THREE.Bone;
  spine: THREE.Bone;
  spine1: THREE.Bone;
  spine2: THREE.Bone;
  neck: THREE.Bone;
  head: THREE.Bone;
  bones: Record<string, THREE.Bone>;
  faceMesh?: THREE.Mesh;
}

function buildOfficerRig(opts?: {
  prefix?: string;
  bip01Scale?: number;
  withFaceMorphs?: boolean;
  withFingers?: boolean;
}): TestRig {
  const prefix = opts?.prefix ?? "mixamorig";
  const root = new THREE.Group();
  root.name = "Officer";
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

  for (const [side, dir] of [["Left", 1], ["Right", -1]] as const) {
    const shoulder = makeBone(`${side}Shoulder`, spine2, [dir * 0.08 * inv, 0.1 * inv, 0]);
    const arm = makeBone(`${side}Arm`, shoulder, [dir * 0.12 * inv, 0, 0]);
    const forearm = makeBone(`${side}ForeArm`, arm, [0, -0.28 * inv, 0]);
    const hand = makeBone(`${side}Hand`, forearm, [0, -0.25 * inv, 0]);
    if (opts?.withFingers) {
      const thumb1 = makeBone(`${side}HandThumb1`, hand, [dir * -0.02 * inv, -0.02 * inv, 0.02 * inv]);
      makeBone(`${side}HandThumb2`, thumb1, [dir * -0.01 * inv, -0.02 * inv, 0.01 * inv]);
      (["Index", "Middle", "Ring", "Pinky"] as const).forEach((fname, idx) => {
        const b1 = makeBone(`${side}Hand${fname}1`, hand, [0, -0.08 * inv, (0.02 - idx * 0.013) * inv]);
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

  let faceMesh: THREE.Mesh | undefined;
  if (opts?.withFaceMorphs) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    faceMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
    faceMesh.morphTargetDictionary = { browDownLeft: 0, browDownRight: 1, jawOpen: 2, mouthStretchLeft: 3, mouthStretchRight: 4 };
    faceMesh.morphTargetInfluences = [0, 0, 0, 0, 0];
    root.add(faceMesh);
  }
  root.updateMatrixWorld(true);
  return { root, hips, spine, spine1, spine2, neck, head, bones, faceMesh };
}

function resetPose(rig: TestRig): void {
  for (const bone of Object.values(rig.bones)) bone.quaternion.identity();
  rig.root.updateMatrixWorld(true);
}

function measurePalmNormal(rig: TestRig, side: "Left" | "Right", prefix = "mixamorig"): THREE.Vector3 {
  const hand = worldOf(rig.root, `${side}Hand`, new THREE.Vector3(), prefix);
  const middle = worldOf(rig.root, `${side}HandMiddle1`, new THREE.Vector3(), prefix);
  const index = worldOf(rig.root, `${side}HandIndex1`, new THREE.Vector3(), prefix);
  const pinky = worldOf(rig.root, `${side}HandPinky1`, new THREE.Vector3(), prefix);
  const along = middle.sub(hand).normalize();
  const across = pinky.sub(index);
  return new THREE.Vector3().crossVectors(along, across).multiplyScalar(side === "Right" ? 1 : -1).normalize();
}

function makeShakeClip(prefix: string, duration = 4.4): THREE.AnimationClip {
  return new THREE.AnimationClip("shakeNo", duration, [
    new THREE.VectorKeyframeTrack(`${prefix}Hips.position`, [0, duration / 2, duration], [0, 0.95, 0, 0, 0.96, 0, 0, 0.95, 0]),
    new THREE.VectorKeyframeTrack(`${prefix}Head.position`, [0, duration], [0, 0.09, 0, 0, 0.09, 0]),
    new THREE.QuaternionKeyframeTrack(
      `${prefix}Head.quaternion`,
      [0, duration * 0.25, duration * 0.5, duration * 0.75, duration],
      [0, 0, 0, 1, 0, 0.25, 0, 0.9682, 0, 0, 0, 1, 0, -0.25, 0, 0.9682, 0, 0, 0, 1],
    ),
    new THREE.QuaternionKeyframeTrack(`${prefix}RightHand.quaternion`, [0, duration], [0, 0.15, 0, 0.9887, 0, 0.15, 0, 0.9887]),
  ]);
}

function makeIdleClip(prefix: string, duration = 2.0): THREE.AnimationClip {
  return new THREE.AnimationClip("idle", duration, [
    new THREE.VectorKeyframeTrack(`${prefix}Hips.position`, [0, duration], [0, 0.95, 0, 0, 0.95, 0]),
    new THREE.QuaternionKeyframeTrack(`${prefix}Spine1.quaternion`, [0, duration], [0, 0, 0, 1, 0, 0, 0, 1]),
  ]);
}

describe("police-crossed-arms-head-shake metadata, presets, acts, and cues", () => {
  test("exports verified Mixamo UUIDs, actor-local presets matching japan-vanish, and registry metadata", () => {
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS.idle.id).toBe("mixamo:c9c6d0d5-b96c-11e4-a802-0aaa78deedf9");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS.idle.url).toBe("motion/mixamo/Breathing_Idle_c9c6d0d5.fbx");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS.shakeNo.id).toBe("mixamo:c9c90fbc-b96c-11e4-a802-0aaa78deedf9");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS.shakeNo.url).toBe("motion/mixamo/Shaking_Head_No_Annoyed_c9c90fbc.fbx");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS.shakeNo.inplace).toBe(true);

    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.cast).toBe("Police_Male_03");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.rate).toBe(2.2);
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.counterDistance).toBe(0.42);
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.counterHeight).toBe(1.0);
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.camera.fov).toBe(50);
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.lighting.name).toBe("station-day");

    const anchor = new THREE.Vector3(1984.58, 0.15, -1.6);
    const ry = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const camPos = new THREE.Vector3(...POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.camera.offset).applyQuaternion(ry).add(anchor);
    const camLook = new THREE.Vector3(...POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.camera.targetOffset).applyQuaternion(ry).add(anchor);
    expect(camPos.toArray()).toEqual([expect.closeTo(1983.4, 5), expect.closeTo(1.9, 5), expect.closeTo(-2.3, 5)]);
    expect(camLook.toArray()).toEqual([expect.closeTo(1986.08, 5), expect.closeTo(1.45, 5), expect.closeTo(-1.2, 5)]);

    const counterSpot = POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.lighting.lights[2]!;
    const spotPos = new THREE.Vector3(...counterSpot.positionOffset!).applyQuaternion(ry).add(anchor);
    expect(spotPos.toArray()).toEqual([expect.closeTo(1984.5, 5), expect.closeTo(3, 5), expect.closeTo(-1.6, 5)]);

    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_META.id).toBe("police-crossed-arms-head-shake");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_META.pairedSet).toBe("film-props/sets/police-station");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_META.snippet).toContain("run.at(t)");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_META.snippet).toContain("beat.update(t)");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_META.clips).toHaveLength(2);
  });

  test.each(["mixamorig", ""])(
    "policeCrossedArmsActsFrom builds 2.2x looping refuse act without non-Hips position tracks (prefix=%p)",
    (prefix) => {
      const rig = buildOfficerRig({ prefix });
      const idle = makeIdleClip(prefix, 2.0);
      const shakeNo = makeShakeClip(prefix, 4.4);
      const acts = policeCrossedArmsActsFrom(rig.root, { idle, shakeNo }, { bonePrefix: prefix });
      expect(acts.idle.once).toBe(false);
      expect(acts.refuse.once).toBe(false);
      const refuseClip = acts.refuse.motion as THREE.AnimationClip;
      expect(refuseClip.name).toBe("refuse");
      expect(refuseClip.duration).toBeCloseTo(2.0, 5);
      expect(refuseClip.tracks.some((tr) => tr.name === `${prefix}Hips.position`)).toBe(true);
      expect(refuseClip.tracks.some((tr) => tr.name === `${prefix}Head.position`)).toBe(false);
      expect(refuseClip.tracks.some((tr) => tr.name === `${prefix}Head.quaternion`)).toBe(true);
      expect(shakeNo.duration).toBeCloseTo(4.4, 5);
    },
  );

  test("policeCrossedArmsCues builds idle -> refuse, skips duplicate cue when shakeAt === from, and rejects shakeAt < from", () => {
    expect(
      policeCrossedArmsCues({ at: [1984.58, 0.15, -1.6], shakeAt: 41.46, from: 39.14, yaw: Math.PI / 2, fade: 0.25 }),
    ).toEqual([
      { t: 39.14, at: [1984.58, 0.15, -1.6], act: "idle", yaw: Math.PI / 2 },
      { t: 41.46, at: [1984.58, 0.15, -1.6], act: "refuse", yaw: Math.PI / 2, fade: 0.25 },
    ]);
    expect(policeCrossedArmsCues({ at: [0, 0, 0], from: 5, shakeAt: 7, hideBefore: true })).toEqual([
      { t: 0, at: [0, 0, 0], act: "idle", hide: true },
      { t: 5, at: [0, 0, 0], act: "idle" },
      { t: 7, at: [0, 0, 0], act: "refuse" },
    ]);
    expect(policeCrossedArmsCues({ at: [0, 0, 0], from: 0, shakeAt: 0, yaw: 1 })).toEqual([
      { t: 0, at: [0, 0, 0], act: "refuse", yaw: 1 },
    ]);
    expect(() => policeCrossedArmsCues({ at: [0, 0, 0], from: 5, shakeAt: 4 })).toThrow(RangeError);
  });
});

describe("crossed arms fold geometry, elbow clearance, handPose, and topArm mirror", () => {
  test.each([
    { label: "Rocketbox 0.01 Bip01 EAST", prefix: "mixamorig", bip01Scale: 0.01, yaw: Math.PI / 2 },
    { label: "Unprefixed rig rotated", prefix: "", bip01Scale: 1, yaw: -0.6 },
  ])(
    "folds arms to exact chest-relative targets with outward elbow clearance and preserved clip hand roll ($label)",
    ({ prefix, bip01Scale, yaw }) => {
      const rig = buildOfficerRig({ prefix, bip01Scale });
      rig.root.position.set(1984.58, 0.15, -1.6);
      rig.root.rotation.y = yaw;
      rig.bones.LeftHand.rotation.z = 0.42;
      rig.bones.RightHand.rotation.x = -0.35;
      rig.root.updateMatrixWorld(true);

      const leftHandQ = rig.bones.LeftHand.quaternion.clone();
      const rightHandQ = rig.bones.RightHand.quaternion.clone();
      const handle = createCrossedArmsHeadShake(rig.root, { bonePrefix: prefix, foldStart: 1.0, foldDuration: 0.4 });

      expect(handle.update(0.9).fold).toBe(0);
      expect(rig.bones.LeftArm.quaternion.equals(new THREE.Quaternion())).toBe(true);
      expect(handle.update(1.4).fold).toBe(1);

      const rootQ = rig.root.getWorldQuaternion(new THREE.Quaternion());
      const left = new THREE.Vector3(1, 0, 0).applyQuaternion(rootQ);
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rootQ);
      const chest = worldOf(rig.root, "Spine2", new THREE.Vector3(), prefix);

      const leftWrist = worldOf(rig.root, "LeftHand", new THREE.Vector3(), prefix);
      const rightWrist = worldOf(rig.root, "RightHand", new THREE.Vector3(), prefix);
      expect(leftWrist.distanceTo(chest.clone().addScaledVector(left, -0.09).addScaledVector(fwd, 0.17).add(new THREE.Vector3(0, -0.12, 0)))).toBeLessThan(2e-3);
      expect(rightWrist.distanceTo(chest.clone().addScaledVector(left, 0.09).addScaledVector(fwd, 0.2).add(new THREE.Vector3(0, -0.08, 0)))).toBeLessThan(2e-3);

      const leftElbow = worldOf(rig.root, "LeftForeArm", new THREE.Vector3(), prefix);
      const rightElbow = worldOf(rig.root, "RightForeArm", new THREE.Vector3(), prefix);
      expect(leftElbow.clone().sub(chest).dot(left)).toBeGreaterThan(0.14);
      expect(rightElbow.clone().sub(chest).dot(left)).toBeLessThan(-0.14);

      const wristDiff = rightWrist.clone().sub(leftWrist);
      expect(wristDiff.dot(fwd)).toBeCloseTo(0.03, 3);
      expect(wristDiff.y).toBeCloseTo(0.04, 3);
      expect(rig.bones.LeftHand.quaternion.angleTo(leftHandQ)).toBeLessThan(1e-6);
      expect(rig.bones.RightHand.quaternion.angleTo(rightHandQ)).toBeLessThan(1e-6);
    },
  );

  test("handPose tuck rolls palms inward/downward toward torso and curls fingers while clip keeps default hand pose", () => {
    const clipRig = buildOfficerRig({ prefix: "mixamorig", bip01Scale: 0.01, withFingers: true });
    const tuckRig = buildOfficerRig({ prefix: "mixamorig", bip01Scale: 0.01, withFingers: true });
    clipRig.root.rotation.y = 0.25;
    tuckRig.root.rotation.y = 0.25;

    const tuckPose: CrossedArmsHandPose = "tuck";
    const clipBeat = createCrossedArmsHeadShake(clipRig.root, { foldDuration: 0 });
    const tuckBeat = createCrossedArmsHeadShake(tuckRig.root, { foldDuration: 0, handPose: tuckPose });
    clipBeat.update(0.5);
    tuckBeat.update(0.5);

    const rootQ = tuckRig.root.getWorldQuaternion(new THREE.Quaternion());
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rootQ);
    const clipLeftPalm = measurePalmNormal(clipRig, "Left");
    const clipRightPalm = measurePalmNormal(clipRig, "Right");
    expect(clipLeftPalm.y).toBeGreaterThan(0.5);
    expect(clipRightPalm.y).toBeGreaterThan(0.5);

    const tuckLeftPalm = measurePalmNormal(tuckRig, "Left");
    const tuckRightPalm = measurePalmNormal(tuckRig, "Right");
    expect(tuckLeftPalm.y).toBeLessThan(-0.2);
    expect(tuckRightPalm.y).toBeLessThan(-0.2);
    expect(tuckLeftPalm.dot(fwd)).toBeLessThan(-0.1);
    expect(tuckRightPalm.dot(fwd)).toBeLessThan(-0.1);

    const tuckClearance = worldOf(tuckRig.root, "RightHand").sub(worldOf(tuckRig.root, "LeftHand"));
    expect(tuckClearance.dot(fwd)).toBeCloseTo(0.04, 3);
    expect(tuckClearance.y).toBeCloseTo(0.04, 3);

    expect(tuckRig.bones.LeftHandIndex2.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.2);
    expect(tuckRig.bones.RightHandMiddle2.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.2);

    const prevLeftQ = tuckRig.bones.LeftHand.quaternion.clone();
    const prevIdxQ = tuckRig.bones.LeftHandIndex2.quaternion.clone();
    tuckBeat.update(0.5);
    expect(tuckRig.bones.LeftHand.quaternion.angleTo(prevLeftQ)).toBeLessThan(1e-6);
    expect(tuckRig.bones.LeftHandIndex2.quaternion.angleTo(prevIdxQ)).toBeLessThan(1e-6);

    const leftTopRig = buildOfficerRig({ prefix: "mixamorig", bip01Scale: 0.01, withFingers: true });
    leftTopRig.root.rotation.y = -0.35;
    const leftTopBeat = createCrossedArmsHeadShake(leftTopRig.root, {
      bonePrefix: "",
      topArm: "Left",
      foldDuration: 0,
      handPose: "tuck",
    });
    leftTopBeat.update(0.5);
    const leftTopFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(leftTopRig.root.getWorldQuaternion(new THREE.Quaternion()));
    const leftTopDiff = worldOf(leftTopRig.root, "LeftHand").sub(worldOf(leftTopRig.root, "RightHand"));
    expect(leftTopDiff.dot(leftTopFwd)).toBeCloseTo(0.04, 3);
    expect(leftTopDiff.y).toBeCloseTo(0.04, 3);
    expect(measurePalmNormal(leftTopRig, "Left").y).toBeLessThan(-0.2);
    expect(measurePalmNormal(leftTopRig, "Right").dot(leftTopFwd)).toBeLessThan(-0.1);
    expect(leftTopRig.bones.LeftHandIndex2.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.2);
  });

  test("topArm: Left mirrors upper/lower wrist stagger and override.fold clamps to [0, 1]", () => {
    const rig = buildOfficerRig({ prefix: "mixamorig", bip01Scale: 0.01 });
    rig.root.rotation.y = 0.35;
    const handle = createCrossedArmsHeadShake(rig.root, { topArm: "Left", foldStart: 0, foldDuration: 0 });
    expect(handle.update(-0.01).fold).toBe(0);
    expect(handle.update(0).fold).toBe(1);

    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rig.root.getWorldQuaternion(new THREE.Quaternion()));
    const diff = worldOf(rig.root, "LeftHand").sub(worldOf(rig.root, "RightHand"));
    expect(diff.dot(fwd)).toBeCloseTo(0.03, 3);
    expect(diff.y).toBeCloseTo(0.04, 3);

    resetPose(rig);
    expect(handle.update(0, { fold: -0.5 }).fold).toBe(0);
    expect(rig.bones.LeftArm.quaternion.equals(new THREE.Quaternion())).toBe(true);
    expect(handle.update(0, { fold: 1.8 }).fold).toBe(1);
  });
});

describe("Spine1 startle jolt, visibility guard, proceduralHeadShake, face, and seek independence", () => {
  test("applies Spine1 startle jolt before Spine2 read even when fold === 0, and supports sinceImpact override", () => {
    const rigA = buildOfficerRig({ prefix: "mixamorig", bip01Scale: 0.01 });
    const rigB = buildOfficerRig({ prefix: "mixamorig", bip01Scale: 0.01 });
    rigA.root.rotation.y = Math.PI / 2;
    rigB.root.rotation.y = Math.PI / 2;

    const baseline = createCrossedArmsHeadShake(rigA.root, { foldDuration: 0 });
    const startled = createCrossedArmsHeadShake(rigB.root, { foldStart: 100, foldDuration: 0, impactTimes: [43.79, 44.15] });

    baseline.update(43.91);
    const foldZeroStartle = startled.update(43.91);
    const expectedAngle = -0.16 * Math.exp(-4 * 0.12);
    expect(foldZeroStartle.fold).toBe(0);
    expect(foldZeroStartle.sinceImpact).toBeCloseTo(0.12, 6);
    expect(foldZeroStartle.startleAngleRad).toBeCloseTo(expectedAngle, 6);
    expect(rigB.spine1.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(Math.abs(expectedAngle), 5);
    expect(worldOf(rigB.root, "Spine2").x).toBeCloseTo(worldOf(rigA.root, "Spine2").x + 0.14 * Math.sin(expectedAngle), 5);

    resetPose(rigB);
    const foldedStartled = createCrossedArmsHeadShake(rigB.root, { foldDuration: 0 });
    expect(foldedStartled.update(43.5, { sinceImpact: -Infinity }).sinceImpact).toBeNull();
    const overridePeak = foldedStartled.update(43.91, { sinceImpact: 0.12 });
    expect(overridePeak.startleAngleRad).toBeCloseTo(expectedAngle, 6);
    const chest = worldOf(rigB.root, "Spine2");
    expect(worldOf(rigB.root, "LeftHand").distanceTo(chest.clone().add(new THREE.Vector3(0.17, -0.12, 0.09)))).toBeLessThan(2e-3);
  });

  test("person.visible = false skips all bone and morph mutations and zeros angles", () => {
    const rig = buildOfficerRig({ prefix: "", withFaceMorphs: true });
    rig.root.visible = false;
    const handle = createCrossedArmsHeadShake(rig.root, {
      bonePrefix: "",
      foldDuration: 0,
      impactTimes: [1.0],
      proceduralHeadShake: { start: 0, end: 5, freqHz: 2.5, ampRad: 0.3 },
      face: { browDownLeft: 0.8 },
    });

    const frame = handle.update(1.12);
    expect(frame.startleAngleRad).toBe(0);
    expect(frame.headShakeAngleRad).toBe(0);
    expect(frame.faceWeights).toBeNull();
    expect(rig.spine1.quaternion.equals(new THREE.Quaternion())).toBe(true);
    expect(rig.bones.LeftArm.quaternion.equals(new THREE.Quaternion())).toBe(true);
    expect(rig.head.quaternion.equals(new THREE.Quaternion())).toBe(true);
    expect(rig.faceMesh!.morphTargetInfluences![0]).toBe(0);
  });

  test("proceduralHeadShake, face options, and seek-independent perform() integration", () => {
    const rig = buildOfficerRig({ prefix: "mixamorig", bip01Scale: 0.01, withFaceMorphs: true });
    const shakeHandle = createCrossedArmsHeadShake(rig.root, {
      foldDuration: 0,
      proceduralHeadShake: { start: 2.0, end: 3.0, freqHz: 2.5, ampRad: 0.3 },
      safeMakeHuman: true,
      face: (_t, s) => ({ browDownLeft: s.sinceImpact !== null ? 0.6 : 0.2, jawOpen: 0.8, mouthStretchLeft: 0.8 }),
    });

    const fBefore = shakeHandle.update(1.9);
    expect(fBefore.headShakeAngleRad).toBe(0);
    expect(fBefore.faceWeights?.browDownLeft).toBeCloseTo(0.2, 6);
    expect((fBefore.faceWeights?.jawOpen ?? 0) + (fBefore.faceWeights?.mouthStretchLeft ?? 0)).toBeLessThanOrEqual(0.85 + 1e-6);

    resetPose(rig);
    expect(shakeHandle.update(2.1).headShakeAngleRad).toBeCloseTo(0.3, 4);
    expect(rig.head.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0.3, 4);

    const rigSeek = buildOfficerRig({ prefix: "mixamorig", bip01Scale: 0.01 });
    const acts = policeCrossedArmsActsFrom(rigSeek.root, { idle: makeIdleClip("mixamorig", 2.0), shakeNo: makeShakeClip("mixamorig", 4.4) });
    const run = perform(rigSeek.root, acts, policeCrossedArmsCues({ at: [1984.58, 0.15, -1.6], from: 39.14, shakeAt: 41.46, yaw: Math.PI / 2 }), { quiet: true });
    const beat = createCrossedArmsHeadShake(rigSeek.root, { foldStart: 39.19, foldDuration: 0.4, impactTimes: [43.79, 44.15, 44.51] });

    run.at(43.91);
    const f1 = beat.update(43.91);
    const q1 = rigSeek.spine1.quaternion.clone();
    const l1 = worldOf(rigSeek.root, "LeftHand");
    run.at(39.35);
    const fMid = beat.update(39.35);
    expect(fMid).toBe(f1);
    run.at(43.91);
    const fReplay = beat.update(43.91);
    expect(fReplay).toBe(f1);
    expect(rigSeek.spine1.quaternion.angleTo(q1)).toBeLessThan(1e-6);
    expect(worldOf(rigSeek.root, "LeftHand").distanceTo(l1)).toBeLessThan(1e-6);
  });
});
