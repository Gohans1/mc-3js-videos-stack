import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  MAKEHUMAN_MAX_JAW_OPEN,
  MAKEHUMAN_MAX_MOUTH_COMBINED,
} from "../../src/expressions";
import { parabolicHop, ramp } from "../../src/beats/shared";
import {
  WOMAN_CRYING_TO_ANGRY_DESK_SLAM_CLIPS,
  WOMAN_CRYING_TO_ANGRY_DESK_SLAM_META,
  WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS,
  createCryingToAngryDeskSlam,
  cryingToAngryDeskSlamActsFrom,
  cryingToAngryDeskSlamCues,
  cryingToAngryDeskSlamFace,
} from "../../src/beats/woman-crying-to-angry-desk-slam";
import type { MotionLibrary } from "../../src/person";

const ARKIT_KEYS = [
  "browInnerUp", "browDownLeft", "browDownRight", "noseSneerLeft", "noseSneerRight",
  "eyeWideLeft", "eyeWideRight", "jawOpen", "mouthFrownLeft", "mouthFrownRight",
  "mouthStretchLeft", "mouthStretchRight", "eyeSquintLeft", "eyeSquintRight",
] as const;

interface TestRig {
  root: THREE.Group;
  bones: Record<string, THREE.Bone>;
  faceMesh?: THREE.Mesh;
  resetPose(): void;
}

function buildSlamTestRig(opts?: {
  prefix?: string;
  withMorphs?: boolean;
  curlFingers?: boolean;
}): TestRig {
  const prefix = opts?.prefix ?? "mixamorig";
  const root = new THREE.Group();
  root.name = "wifeRig";
  const bones: Record<string, THREE.Bone> = {};
  const restQuats = new Map<THREE.Bone, THREE.Quaternion>();

  const makeBone = (key: string, parent: THREE.Object3D, pos: [number, number, number]): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = `${prefix}${key}`;
    b.position.set(pos[0], pos[1], pos[2]);
    parent.add(b);
    bones[key] = b;
    return b;
  };

  const hips = makeBone("Hips", root, [0, 0.85, 0]);
  const spine = makeBone("Spine", hips, [0, 0.09, 0]);
  const spine1 = makeBone("Spine1", spine, [0, 0.1, 0]);
  const spine2 = makeBone("Spine2", spine1, [0, 0.12, 0]);
  const neck = makeBone("Neck", spine2, [0, 0.13, 0]);
  makeBone("Head", neck, [0, 0.09, 0]);

  for (const [side, dir] of [["Left", 1], ["Right", -1]] as const) {
    const shoulder = makeBone(`${side}Shoulder`, spine2, [dir * 0.07, 0.08, 0]);
    const arm = makeBone(`${side}Arm`, shoulder, [dir * 0.11, 0, 0]);
    const forearm = makeBone(`${side}ForeArm`, arm, [0, -0.31, 0]);
    const hand = makeBone(`${side}Hand`, forearm, [0, -0.29, 0]);
    makeBone(`${side}HandThumb1`, hand, [dir * -0.02, -0.02, 0.02]);
    (["Index", "Middle", "Ring", "Pinky"] as const).forEach((fname, idx) => {
      const b1 = makeBone(`${side}Hand${fname}1`, hand, [0, -0.08, 0.03 - idx * 0.02]);
      const b2 = makeBone(`${side}Hand${fname}2`, b1, [0, -0.03, 0]);
      makeBone(`${side}Hand${fname}3`, b2, [0, -0.02, 0]);
    });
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

  for (const b of allBones) restQuats.set(b, b.quaternion.clone());

  const applyFingerCurl = () => {
    if (!opts?.curlFingers) return;
    for (const side of ["Left", "Right"] as const) {
      for (const fname of ["Index", "Middle", "Ring", "Pinky"] as const) {
        bones[`${side}Hand${fname}1`]!.rotation.x = 1.2;
        bones[`${side}Hand${fname}2`]!.rotation.x = 1.2;
      }
    }
  };
  applyFingerCurl();

  let faceMesh: THREE.Mesh | undefined;
  if (opts?.withMorphs) {
    const headGeo = new THREE.BufferGeometry();
    headGeo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    const dict: Record<string, number> = {};
    ARKIT_KEYS.forEach((k, idx) => {
      dict[k] = idx;
    });
    faceMesh = new THREE.Mesh(headGeo, new THREE.MeshBasicMaterial());
    faceMesh.morphTargetDictionary = dict;
    faceMesh.morphTargetInfluences = Array.from({ length: ARKIT_KEYS.length }, () => 0);
    root.add(faceMesh);
  }

  const resetPose = () => {
    for (const [b, q] of restQuats) b.quaternion.copy(q);
    applyFingerCurl();
    root.updateMatrixWorld(true);
  };

  return { root, bones, faceMesh, resetPose };
}

function worldPalmNormal(bones: Record<string, THREE.Bone>, side: "Left" | "Right"): THREE.Vector3 {
  const hand = bones[`${side}Hand`]!.getWorldPosition(new THREE.Vector3());
  const mid = bones[`${side}HandMiddle1`]!.getWorldPosition(new THREE.Vector3());
  const idx = bones[`${side}HandIndex1`]!.getWorldPosition(new THREE.Vector3());
  const pinky = bones[`${side}HandPinky1`]!.getWorldPosition(new THREE.Vector3());
  const along = mid.sub(hand).normalize();
  const across = pinky.sub(idx);
  const palm = new THREE.Vector3().crossVectors(along, across).multiplyScalar(side === "Right" ? 1 : -1);
  palm.addScaledVector(along, -palm.dot(along)).normalize();
  return palm;
}

describe("clips, presets, meta, acts, and cues", () => {
  test("exports verified Mixamo UUIDs, japan-vanish presets, and registry metadata", () => {
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_CLIPS.argue.id).toBe(
      "mixamo:c9cd7919-b96c-11e4-a802-0aaa78deedf9",
    );
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_CLIPS.sad.id).toBe(
      "mixamo:c9cccdb4-b96c-11e4-a802-0aaa78deedf9",
    );
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS).toMatchObject({
      cast: "Female_Adult_14",
      counterHeight: 1.0,
      counterDistance: 0.42,
      slamReachAhead: 0.62,
      slamPalmOffsetY: 0.035,
      slamHalfSpan: 0.17,
      slamCount: 3,
      slamCadence: 0.36,
    });
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.camera.fov).toBe(50);
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.camera.hits).toEqual({
      amount: 1,
      decay: 3.2,
      max: [2.2, 2.4, 1.6],
    });
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.lighting.name).toBe("station-day");
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.lighting.lights?.some((l) => l.kind === "ambient")).toBe(false);
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_META.id).toBe("woman-crying-to-angry-desk-slam");
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_META.pairedSet).toBe("film-props/sets/police-station");
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_META.clips).toHaveLength(2);
  });

  test("cryingToAngryDeskSlamActsFrom accepts both AnimationClips and MotionLibraries with optional person", () => {
    const argueClip = new THREE.AnimationClip("argue", 2, []);
    const sadClip = new THREE.AnimationClip("sad", 2, []);
    const fromClips = cryingToAngryDeskSlamActsFrom({ argue: argueClip, sad: sadClip });
    expect(fromClips.argue).toEqual({ motion: argueClip, once: false });
    expect(fromClips.sad).toEqual({ motion: sadClip, once: false });

    const rig = buildSlamTestRig();
    const fakeLib = { clips: [argueClip], source: rig.root, rig: "mixamo" } as unknown as MotionLibrary;
    const sadLib = { clips: [sadClip], source: rig.root, rig: "mixamo" } as unknown as MotionLibrary;
    const withPerson = cryingToAngryDeskSlamActsFrom(rig.root, { argue: fakeLib, sad: sadLib });
    expect(withPerson.argue.motion).toBe(fakeLib);
    expect(withPerson.sad.motion).toBe(sadLib);
    expect(withPerson.argue.once).toBe(false);
  });

  test("cryingToAngryDeskSlamCues builds optional pleadAt, sad cryAt, and rageAt with fade 0.3", () => {
    const full = cryingToAngryDeskSlamCues({
      at: [1986.22, 0.15, -1.6],
      yaw: -Math.PI / 2,
      hideAt: 0,
      pleadAt: 39.09,
      cryAt: 41.61,
      rageAt: 43.43,
    });
    expect(full).toEqual([
      { t: 0, at: [1986.22, 0.15, -1.6], act: "argue", yaw: -Math.PI / 2, hide: true },
      { t: 39.09, at: [1986.22, 0.15, -1.6], act: "argue", yaw: -Math.PI / 2 },
      { t: 41.61, at: [1986.22, 0.15, -1.6], act: "sad", yaw: -Math.PI / 2 },
      { t: 43.43, at: [1986.22, 0.15, -1.6], act: "argue", yaw: -Math.PI / 2, fade: 0.3 },
    ]);

    const minimal = cryingToAngryDeskSlamCues({ at: [0, 0], cryAt: 1.0, rageAt: 3.0 });
    expect(minimal).toEqual([
      { t: 1.0, at: [0, 0], act: "sad" },
      { t: 3.0, at: [0, 0], act: "argue", fade: 0.3 },
    ]);
  });
});

describe("cryingToAngryDeskSlamFace", () => {
  const spec = { cryAt: 41.61, rageAt: 43.43 };

  test("produces exact plead, sob, and rage ARKit weights", () => {
    const pleadT = 40.0;
    const pleadW = cryingToAngryDeskSlamFace(pleadT, spec);
    const talk = 0.5 + 0.5 * Math.sin(pleadT * 13) * Math.sin(pleadT * 5.3);
    expect(pleadW.browInnerUp).toBeCloseTo(0.9, 6);
    expect(pleadW.browDownLeft).toBeCloseTo(0.25, 6);
    expect(pleadW.eyeWideLeft).toBeCloseTo(0.35, 6);
    expect(pleadW.mouthFrownLeft).toBeCloseTo(0.4, 6);
    expect(pleadW.jawOpen).toBeCloseTo(0.32 * talk, 6);
    expect(pleadW.noseSneerLeft).toBe(0);

    const sobW = cryingToAngryDeskSlamFace(42.5, spec);
    expect(sobW.browInnerUp).toBeCloseTo(0.9, 6);
    expect(sobW.browDownLeft).toBeCloseTo(0, 6);
    expect(sobW.mouthFrownLeft).toBeCloseTo(0.8, 6);
    expect(sobW.mouthStretchLeft).toBeCloseTo(0.3, 6);
    expect(sobW.eyeSquintRight).toBeCloseTo(0.6, 6);
    expect(sobW.jawOpen).toBeCloseTo(0.2, 6);

    const rageT = 44.0;
    const rageW = cryingToAngryDeskSlamFace(rageT, spec);
    const shout = 0.7 + 0.3 * Math.sin(rageT * 17);
    expect(rageW.browInnerUp).toBeCloseTo(0, 6);
    expect(rageW.browDownLeft).toBeCloseTo(1, 6);
    expect(rageW.noseSneerLeft).toBeCloseTo(0.7, 6);
    expect(rageW.eyeWideRight).toBeCloseTo(0.4, 6);
    expect(rageW.mouthFrownRight).toBeCloseTo(0.4, 6);
    expect(rageW.jawOpen).toBeCloseTo(0.85 * shout, 6);
  });

  test("supports pleadBeforeCry: false and safeMakeHuman mouth clamping", () => {
    const directSob = cryingToAngryDeskSlamFace(1.0, {
      cryAt: 2.0,
      rageAt: 4.0,
      pleadBeforeCry: false,
    });
    expect(directSob.eyeWideLeft).toBe(0);
    expect(directSob.mouthFrownLeft).toBeCloseTo(0.8, 6);
    expect(directSob.eyeSquintLeft).toBeCloseTo(0.6, 6);

    const peakShoutT = 43.7 + (Math.PI / 2) / 17;
    const clamped = cryingToAngryDeskSlamFace(peakShoutT, spec, { safeMakeHuman: true });
    expect(clamped.jawOpen).toBeLessThanOrEqual(MAKEHUMAN_MAX_JAW_OPEN);
    expect(
      (clamped.jawOpen ?? 0) +
        Math.max(clamped.mouthStretchLeft ?? 0, clamped.mouthStretchRight ?? 0),
    ).toBeLessThanOrEqual(MAKEHUMAN_MAX_MOUTH_COMBINED + 1e-6);
  });
});

describe("slamLift, sinceSlam, overlap hand-off, and IK parity", () => {
  const cryAt = 41.61;
  const rageAt = 43.43;
  const s1 = rageAt + 0.36;
  const s2 = rageAt + 0.72;
  const s3 = rageAt + 1.08;

  test.each([
    [s1 - 0.35, 0, -1],
    [s1 - 0.23, ramp(s1 - 0.23, s1 - 0.34, s1 - 0.12), -1],
    [s1 - 0.12, 1, -1],
    [s1 - 0.05, 1 - ramp(s1 - 0.05, s1 - 0.1, s1) ** 2, -1],
    [s1, 0, 0],
    [s1 + 0.04, 0, 0.04],
    [s2 - 0.19, ramp(s2 - 0.19, s2 - 0.28, s2 - 0.1), s2 - 0.19 - s1],
    [s2 - 0.1, 1, s2 - 0.1 - s1],
    [s2 - 0.04, 1 - ramp(s2 - 0.04, s2 - 0.1, s2) ** 2, s2 - 0.04 - s1],
    [s2, 0, 0],
    [s3 - 0.1, 1, s3 - 0.1 - s2],
    [s3, 0, 0],
    [s3 + 0.25, 0, 0.25],
  ])("slamLift and sinceSlam match exact curves at t=%f", (t, expectedLift, expectedSince) => {
    const rig = buildSlamTestRig();
    const beat = createCryingToAngryDeskSlam(rig.root, {
      cryAt,
      rageAt,
      surfaceTopY: 1.15,
      face: false,
    });
    expect(beat.impactTimes).toEqual([s1, s2, s3]);
    const frame = beat.update(t);
    expect(frame.slamLift).toBeCloseTo(expectedLift, 6);
    expect(frame.sinceSlam).toBeCloseTo(expectedSince, 6);
  });

  test("applies buriedFace AFTER slam during rageAt..rageAt+0.20 overlap hand-off", () => {
    const rig = buildSlamTestRig({ withMorphs: true });
    const beat = createCryingToAngryDeskSlam(rig.root, { cryAt, rageAt, surfaceTopY: 1.15 });

    rig.resetPose();
    const fullCry = beat.update(cryAt + 0.5);
    expect(fullCry.cover).toBe(1);
    const cryingHand = rig.bones.LeftHand!.getWorldPosition(new THREE.Vector3());

    rig.resetPose();
    const midOverlap = beat.update(rageAt + 0.05);
    expect(midOverlap.slam).toBeGreaterThan(0);
    expect(midOverlap.cover).toBeGreaterThan(0.8);
    const headAtOverlap = rig.bones.Head!.getWorldPosition(new THREE.Vector3());
    const handAtOverlap = rig.bones.LeftHand!.getWorldPosition(new THREE.Vector3());
    expect(handAtOverlap.distanceTo(headAtOverlap)).toBeLessThan(0.28);
    expect(handAtOverlap.distanceTo(cryingHand)).toBeLessThan(0.15);

    rig.resetPose();
    const postOverlap = beat.update(rageAt + 0.24);
    expect(postOverlap.cover).toBe(0);
    expect(postOverlap.slam).toBe(1);
    expect(rig.bones.LeftHand!.getWorldPosition(new THREE.Vector3()).distanceTo(cryingHand)).toBeGreaterThan(0.2);
  });

  test("lands open palms flat on surfaceTopY + 0.035 and fires onSurfaceJolt", () => {
    const rig = buildSlamTestRig({ withMorphs: true, curlFingers: true });
    rig.root.position.set(1986.22, 0.15, -1.6);
    rig.root.rotation.y = -Math.PI / 2;
    rig.root.updateMatrixWorld(true);

    const jolts: number[] = [];
    let hopAtSample = 0;
    const beat = createCryingToAngryDeskSlam(rig.root, {
      cryAt,
      rageAt,
      surfaceTopY: 1.15,
      onSurfaceJolt: (s) => {
        jolts.push(s);
        hopAtSample = parabolicHop(s, 0);
      },
    });

    beat.update(40.0);
    expect(jolts.at(-1)).toBe(-1);
    expect(hopAtSample).toBe(0);

    rig.resetPose();
    const atImpact = beat.update(s1);
    expect(atImpact.phase).toBe("rage");
    expect(atImpact.slam).toBe(1);
    expect(atImpact.slamLift).toBe(0);
    expect(atImpact.sinceSlam).toBe(0);

    const leftHand = rig.bones.LeftHand!.getWorldPosition(new THREE.Vector3());
    const rightHand = rig.bones.RightHand!.getWorldPosition(new THREE.Vector3());
    expect(leftHand.x).toBeCloseTo(1986.22 - 0.62, 2);
    expect(leftHand.y).toBeCloseTo(1.185, 2);
    expect(leftHand.z).toBeCloseTo(-1.6 + 0.17, 2);
    expect(rightHand.x).toBeCloseTo(1986.22 - 0.62, 2);
    expect(rightHand.y).toBeCloseTo(1.185, 2);
    expect(rightHand.z).toBeCloseTo(-1.6 - 0.17, 2);

    expect(Math.abs(rig.bones.LeftHandIndex1!.rotation.x)).toBeLessThan(1e-4);
    expect(worldPalmNormal(rig.bones, "Left").y).toBeLessThan(-0.95);
    expect(worldPalmNormal(rig.bones, "Right").y).toBeLessThan(-0.95);

    rig.resetPose();
    beat.update(s1 + 0.08);
    expect(jolts.at(-1)).toBeCloseTo(0.08, 6);
    expect(hopAtSample).toBeGreaterThan(0);
  });

  test.each([0, -Math.PI / 2, 0.8])("maintains exact counter contact and height under actor yaw=%f", (yaw) => {
    const rig = buildSlamTestRig({ curlFingers: true });
    rig.root.position.set(3, 0.15, -2);
    rig.root.rotation.y = yaw;
    rig.root.updateMatrixWorld(true);

    const beat = createCryingToAngryDeskSlam(rig.root, { cryAt: 1, rageAt: 3, surfaceTopY: 1.15, face: false });
    beat.update(3.36);

    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const left = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const expectedLeft = new THREE.Vector3(3, 1.185, -2).addScaledVector(fwd, 0.62).addScaledVector(left, 0.17);
    const expectedRight = new THREE.Vector3(3, 1.185, -2).addScaledVector(fwd, 0.62).addScaledVector(left, -0.17);

    expect(rig.bones.LeftHand!.getWorldPosition(new THREE.Vector3()).distanceTo(expectedLeft)).toBeLessThan(0.02);
    expect(rig.bones.RightHand!.getWorldPosition(new THREE.Vector3()).distanceTo(expectedRight)).toBeLessThan(0.02);
  });

  test("is seek-independent across non-monotonic timestamps", () => {
    const rigA = buildSlamTestRig({ withMorphs: true, curlFingers: true });
    const rigB = buildSlamTestRig({ withMorphs: true, curlFingers: true });
    const beatA = createCryingToAngryDeskSlam(rigA.root, { cryAt, rageAt, surfaceTopY: 1.15 });
    const beatB = createCryingToAngryDeskSlam(rigB.root, { cryAt, rageAt, surfaceTopY: 1.15 });

    beatA.update(40.0);
    rigA.resetPose();
    beatA.update(44.5);
    rigA.resetPose();
    const frameA = beatA.update(s1);
    const frameB = beatB.update(s1);
    expect(frameA).toEqual(frameB);
    expect(rigA.bones.LeftHand!.quaternion.angleTo(rigB.bones.LeftHand!.quaternion)).toBeLessThan(1e-6);
    expect(rigA.bones.Spine1!.quaternion.angleTo(rigB.bones.Spine1!.quaternion)).toBeLessThan(1e-6);
  });

  test("supports MakeHuman unprefixed bones (explicit and inferred) and safeMakeHuman", () => {
    const rig = buildSlamTestRig({ prefix: "", withMorphs: true, curlFingers: true });
    const beatInferred = createCryingToAngryDeskSlam(rig.root, {
      cryAt: 1, rageAt: 3, surfaceTopY: 1.1, slams: [3.4], face: { safeMakeHuman: true },
    });
    expect(beatInferred.impactTimes).toEqual([3.4]);

    const peakT = 3.3 + (Math.PI / 2) / 17;
    const frame = beatInferred.update(peakT);
    expect(frame.faceWeights.jawOpen).toBeLessThanOrEqual(MAKEHUMAN_MAX_JAW_OPEN);
    const jawIdx = rig.faceMesh!.morphTargetDictionary!.jawOpen!;
    expect(rig.faceMesh!.morphTargetInfluences![jawIdx]).toBeLessThanOrEqual(MAKEHUMAN_MAX_JAW_OPEN);

    rig.resetPose();
    const beatExplicit = createCryingToAngryDeskSlam(rig.root, {
      bonePrefix: "", cryAt: 1, rageAt: 3, surfaceTopY: 1.1, slamCount: 2, slamCadence: 0.4, face: false,
    });
    expect(beatExplicit.impactTimes).toEqual([3.4, 3.8]);
    beatExplicit.update(3.4);
    expect(rig.bones.LeftHand!.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(1.135, 2);
  });

  test("skips face, IK, and surface jolt mutations when person.visible is false while returning frame values", () => {
    const rig = buildSlamTestRig({ withMorphs: true, curlFingers: true });
    rig.root.visible = false;
    const initHandQ = rig.bones.LeftHand!.quaternion.clone();
    const initSpineQ = rig.bones.Spine1!.quaternion.clone();
    let joltCalls = 0;

    const beat = createCryingToAngryDeskSlam(rig.root, {
      cryAt, rageAt, surfaceTopY: 1.15, onSurfaceJolt: () => { joltCalls += 1; },
    });

    const hiddenFrame = beat.update(s1);
    expect(hiddenFrame.phase).toBe("rage");
    expect(hiddenFrame.slam).toBe(1);
    expect(hiddenFrame.slamLift).toBe(0);
    expect(hiddenFrame.sinceSlam).toBe(0);
    expect(hiddenFrame.faceWeights.jawOpen).toBeGreaterThan(0);
    expect(joltCalls).toBe(0);
    expect(rig.faceMesh!.morphTargetInfluences!.every((w) => w === 0)).toBe(true);
    expect(rig.bones.LeftHand!.quaternion.angleTo(initHandQ)).toBe(0);
    expect(rig.bones.Spine1!.quaternion.angleTo(initSpineQ)).toBe(0);

    rig.root.visible = true;
    beat.update(s1);
    expect(joltCalls).toBe(1);
    expect(rig.faceMesh!.morphTargetInfluences!.some((w) => w > 0)).toBe(true);
  });

  test("handles empty slams and slamCount: 0 without impacts", () => {
    const rigA = buildSlamTestRig({ curlFingers: true });
    const beatEmpty = createCryingToAngryDeskSlam(rigA.root, {
      cryAt: 1, rageAt: 3, surfaceTopY: 1.15, slams: [], face: false,
    });
    const beatZero = createCryingToAngryDeskSlam(rigA.root, {
      cryAt: 1, rageAt: 3, surfaceTopY: 1.15, slamCount: 0, face: false,
    });
    expect(beatEmpty.impactTimes).toEqual([]);
    expect(beatZero.impactTimes).toEqual([]);
    const frame = beatEmpty.update(3.4);
    expect(frame.slamLift).toBe(0);
    expect(frame.sinceSlam).toBe(-1);
    expect(rigA.bones.LeftHand!.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(1.185, 2);
  });
});
