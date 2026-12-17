import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  measureFootPace,
  restoreMixerBones,
  snapshotMixerBones,
  stripNonHipsPositions,
} from "../src/clips";
import {
  armReach,
  balanceHips,
  clampKneesToFloor,
  clampShinsToFloor,
  keepNeck,
  learnGaze,
  lookAt,
  poseFingerCurl,
  poseHandFingers,
  poseTextingThumbs,
} from "../src/ik";

function makeBone(
  name: string,
  pos: [number, number, number],
  parent?: THREE.Object3D,
): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function buildHumanRig(opts: { bip01?: boolean; shoulderUnderNeck?: boolean } = {}) {
  const s = opts.bip01 ? 0.01 : 1;
  const inv = 1 / s;
  const root = new THREE.Group();
  root.name = "TestActor";
  let parent: THREE.Object3D = root;
  if (opts.bip01) {
    const bip = new THREE.Group();
    bip.name = "Bip01";
    bip.rotation.x = -Math.PI / 2;
    bip.scale.setScalar(s);
    root.add(bip);
    parent = bip;
  }

  const hips = makeBone("mixamorigHips", [0, 1 * inv, 0], parent);
  if (opts.bip01) {
    hips.position.set(0, 0, 1 * inv);
    hips.rotation.x = Math.PI / 2;
  }
  const spine = makeBone("mixamorigSpine", [0, 0.12 * inv, 0], hips);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.14 * inv, 0], spine);
  const spine2 = makeBone("mixamorigSpine2", [0, 0.14 * inv, 0], spine1);
  const neck = makeBone("mixamorigNeck", [0, 0.12 * inv, 0], spine2);
  const head = makeBone("mixamorigHead", [0, 0.08 * inv, 0], neck);

  const armRoot = opts.shoulderUnderNeck ? neck : spine2;
  for (const [side, dir] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const shoulder = makeBone(`mixamorig${side}Shoulder`, [0.06 * dir * inv, 0.06 * inv, 0], armRoot);
    const arm = makeBone(`mixamorig${side}Arm`, [0.14 * dir * inv, 0, 0], shoulder);
    const fore = makeBone(`mixamorig${side}ForeArm`, [0.28 * dir * inv, 0, 0], arm);
    const hand = makeBone(`mixamorig${side}Hand`, [0.24 * dir * inv, 0, 0], fore);
    for (const [fIdx, finger] of (["Thumb", "Index", "Middle", "Ring", "Pinky"] as const).entries()) {
      const zOff = (2 - fIdx) * 0.012 * inv;
      const b1 = makeBone(`mixamorig${side}Hand${finger}1`, [0.05 * dir * inv, 0, zOff], hand);
      const b2 = makeBone(`mixamorig${side}Hand${finger}2`, [0.03 * dir * inv, 0, 0], b1);
      makeBone(`mixamorig${side}Hand${finger}3`, [0.02 * dir * inv, 0, 0], b2);
    }
    const upLeg = makeBone(`mixamorig${side}UpLeg`, [0.1 * dir * inv, -0.05 * inv, 0], hips);
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.45 * inv, 0], upLeg);
    const foot = makeBone(`mixamorig${side}Foot`, [0, -0.45 * inv, 0], leg);
    makeBone(`mixamorig${side}ToeBase`, [0, -0.02 * inv, 0.12 * inv], foot);
  }

  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  const skin = new THREE.SkinnedMesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshStandardMaterial());
  skin.bind(skeleton);
  root.add(skin);
  root.updateMatrixWorld(true);

  return { root, hips, neck, head };
}

describe("3D IK bugfixes and upgrades", () => {
  test("limbReach twist stabilization eliminates +/-180 deg upper-arm pops across pole sweep", () => {
    const { root } = buildHumanRig();
    const reach = armReach(root, "Left");
    const upper = root.getObjectByName("mixamorigLeftArm")!;
    const hand = root.getObjectByName("mixamorigLeftHand")!;
    const shoulderPos = upper.getWorldPosition(new THREE.Vector3());
    const target = shoulderPos.clone().add(new THREE.Vector3(0.24, -0.1, 0.25));

    const quats: THREE.Quaternion[] = [];
    for (let step = 0; step <= 48; step++) {
      const a = (step / 48) * Math.PI * 2;
      const pole = shoulderPos
        .clone()
        .add(new THREE.Vector3(0.15, Math.sin(a) * 0.6, -Math.cos(a) * 0.6));
      reach(target, pole, 1);
      expect(hand.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(1e-3);
      quats.push(upper.quaternion.clone());
    }

    for (let i = 1; i < quats.length; i++) {
      const dot = Math.abs(quats[i]!.dot(quats[i - 1]!));
      const stepAngle = 2 * Math.acos(Math.min(1, dot));
      expect(stepAngle).toBeLessThan(0.35);
    }
  });

  test("learnGaze ignores posed head perturbation via boneInverses and keepNeck protects shoulder-under-neck hands", () => {
    const actor = buildHumanRig({ shoulderUnderNeck: true });
    actor.head.rotation.y = 0.85;
    actor.neck.rotation.x = 0.35;
    actor.root.updateMatrixWorld(true);

    const gaze = learnGaze(actor.root);
    expect(gaze.z).toBeCloseTo(1, 4);
    expect(Math.abs(gaze.x)).toBeLessThan(1e-4);

    const actor2 = buildHumanRig({ shoulderUnderNeck: true });
    armReach(actor2.root, "Left")(
      new THREE.Vector3(0.35, 1.35, 0.25),
      new THREE.Vector3(0.35, 1.1, -0.4),
      1,
    );
    actor2.head.rotation.y = 0.7;
    actor2.root.updateMatrixWorld(true);
    const lHand = actor2.root.getObjectByName("mixamorigLeftHand")!;
    const handBefore = lHand.getWorldPosition(new THREE.Vector3());

    lookAt(actor2.root, new THREE.Vector3(0, 1.62, 3), 1, 1.25, { keepShoulders: true });
    const handAfter = lHand.getWorldPosition(new THREE.Vector3());
    expect(handAfter.distanceTo(handBefore)).toBeLessThan(1e-3);

    keepNeck(actor2.root, () => {
      actor2.neck.rotation.y += 0.4;
    });
    expect(lHand.getWorldPosition(new THREE.Vector3()).distanceTo(handAfter)).toBeLessThan(1e-3);
  });

  test("clampKneesToFloor, clampShinsToFloor, and balanceHips stabilize legs and ground contact", () => {
    const actor = buildHumanRig();
    const lUpLeg = actor.root.getObjectByName("mixamorigLeftUpLeg") as THREE.Bone;
    const rUpLeg = actor.root.getObjectByName("mixamorigRightUpLeg") as THREE.Bone;
    lUpLeg.rotation.z = 0.6;
    rUpLeg.rotation.z = -0.6;
    actor.root.updateMatrixWorld(true);

    const lKnee = actor.root.getObjectByName("mixamorigLeftLeg")!;
    const wideX = lKnee.getWorldPosition(new THREE.Vector3()).x;
    clampKneesToFloor(actor.root)(1);
    expect(lKnee.getWorldPosition(new THREE.Vector3()).x).toBeLessThan(wideX - 0.05);

    actor.hips.position.y = 0.08;
    lUpLeg.rotation.set(-Math.PI / 2 - 0.3, 0, 0);
    rUpLeg.rotation.set(-Math.PI / 2 - 0.3, 0, 0);
    actor.root.updateMatrixWorld(true);
    clampShinsToFloor(actor.root)(0, 1);
    const lFoot = actor.root.getObjectByName("mixamorigLeftFoot")!;
    expect(lKnee.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThanOrEqual(0.05);
    expect(lFoot.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThanOrEqual(0.05);

    const standing = buildHumanRig();
    const hipsStart = standing.hips.position.clone();
    const bal = balanceHips(standing.root);
    bal(0.45);
    expect(standing.hips.position.z).not.toBeCloseTo(hipsStart.z, 3);
    expect(Number.isFinite(standing.hips.position.y)).toBe(true);
  });

  test("poseTextingThumbs, poseFingerCurl, and poseHandFingers run deterministically on Bip01 rigs", () => {
    const actor = buildHumanRig({ bip01: true });
    const phone = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.16, 0.009));
    const snap = snapshotMixerBones(actor.root);
    const updateTexting = poseTextingThumbs(actor.root, phone);
    updateTexting(0.25);
    const snapPos = phone.matrix.elements.slice();
    const thumb3 = actor.root.getObjectByName("mixamorigRightHandThumb3")!;
    const thumbQ = thumb3.quaternion.clone();
    restoreMixerBones(snap);
    updateTexting(0.6);
    restoreMixerBones(snap);
    updateTexting(0.25);
    expect(phone.matrix.elements.slice()).toEqual(snapPos);
    expect(thumb3.quaternion.angleTo(thumbQ)).toBeLessThan(1e-5);

    const fingers = poseHandFingers(actor.root, "Left");
    const idx1 = actor.root.getObjectByName("mixamorigLeftHandIndex1")!;
    const restQ = idx1.quaternion.clone();
    fingers.curl(0.8, 0.4, 0.2, 0.5);
    expect(idx1.quaternion.angleTo(restQ)).toBeGreaterThan(0.1);
    fingers.flat();
    expect(idx1.quaternion.angleTo(restQ)).toBeLessThan(1e-5);

    const curlFn = poseFingerCurl(actor.root, "Left");
    curlFn({ Index: 0.2, Middle: 0.9 }, 0.5, 0.4);
    expect(idx1.quaternion.angleTo(restQ)).toBeGreaterThan(0.05);
  });

  test("balanceHips stays invariant under person translation and yaw rotation", () => {
    const refActor = buildHumanRig();
    const movedActor = buildHumanRig();
    const refBal = balanceHips(refActor.root);
    const movedBal = balanceHips(movedActor.root);
    movedActor.root.position.set(4, 1, -3);
    movedActor.root.rotation.y = 1.1;
    movedActor.root.updateMatrixWorld(true);

    refBal(0.5);
    movedBal(0.5);
    expect(movedActor.hips.position.distanceTo(refActor.hips.position)).toBeLessThan(1e-4);
  });

  test("poseTextingThumbs writes world matrix accurately when phone is under translated and rotated parent", () => {
    const refActor = buildHumanRig({ bip01: true });
    const childActor = buildHumanRig({ bip01: true });
    const refPhone = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.16, 0.009));
    const childPhone = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.16, 0.009));
    const parentGroup = new THREE.Group();
    parentGroup.position.set(10, 2, -5);
    parentGroup.rotation.set(0.3, 1.2, -0.2);
    parentGroup.add(childPhone);
    parentGroup.updateMatrixWorld(true);

    poseTextingThumbs(refActor.root, refPhone)(0.4);
    poseTextingThumbs(childActor.root, childPhone)(0.4);
    refPhone.updateMatrixWorld(true);
    childPhone.updateMatrixWorld(true);

    expect(
      childPhone.getWorldPosition(new THREE.Vector3()).distanceTo(refPhone.getWorldPosition(new THREE.Vector3())),
    ).toBeLessThan(1e-4);
    expect(
      childPhone
        .getWorldQuaternion(new THREE.Quaternion())
        .angleTo(refPhone.getWorldQuaternion(new THREE.Quaternion())),
    ).toBeLessThan(1e-4);
  });

  test("learnGaze handles Bip01 rotated-parent SkinnedMesh with GLTF mesh-local and scene-space boneInverses", () => {
    const gltfRig = buildHumanRig({ bip01: true });
    const gltfBip = gltfRig.root.getObjectByName("Bip01")!;
    const gltfOldSkin = gltfRig.root.children.find((c): c is THREE.SkinnedMesh => c instanceof THREE.SkinnedMesh)!;
    const gltfSkin = new THREE.SkinnedMesh(gltfOldSkin.geometry, gltfOldSkin.material);
    gltfBip.add(gltfSkin);
    gltfRig.root.remove(gltfOldSkin);
    gltfRig.root.updateMatrixWorld(true);
    const gltfInvs = gltfOldSkin.skeleton.bones.map((b) =>
      b.matrixWorld.clone().invert().multiply(gltfSkin.matrixWorld),
    );
    const gltfSkel = new THREE.Skeleton(gltfOldSkin.skeleton.bones, gltfInvs);
    gltfSkin.bind(gltfSkel, new THREE.Matrix4());
    gltfRig.head.rotation.set(0.65, -0.35, 0.2);
    gltfRig.neck.rotation.set(-0.25, 0.5, 0.1);
    gltfRig.root.position.set(2, 0.5, -1);
    gltfRig.root.rotation.y = 0.85;
    gltfRig.root.updateMatrixWorld(true);

    const gltfGaze = learnGaze(gltfRig.root);
    expect(gltfGaze.distanceTo(new THREE.Vector3(0, 0, 1))).toBeLessThan(1e-4);
    const reachFn = armReach(gltfRig.root, "Left");
    const upper = gltfRig.root.getObjectByName("mixamorigLeftArm")!;
    const hand = gltfRig.root.getObjectByName("mixamorigLeftHand")!;
    const sPos = upper.getWorldPosition(new THREE.Vector3());
    const target = sPos.clone().add(new THREE.Vector3(0.24, -0.1, 0.25));
    reachFn(target, sPos.clone().add(new THREE.Vector3(0, 0, -0.5)));
    expect(hand.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(0.02);

    const rboxRig = buildHumanRig({ bip01: true });
    const rboxBip = rboxRig.root.getObjectByName("Bip01")!;
    rboxBip.rotation.set(0, -Math.PI / 2, 0);
    rboxRig.hips.rotation.set(0, Math.PI / 2, 0);
    rboxRig.hips.position.set(0, 100, 0);
    const rboxOldSkin = rboxRig.root.children.find((c): c is THREE.SkinnedMesh => c instanceof THREE.SkinnedMesh)!;
    const rboxSkin = new THREE.SkinnedMesh(rboxOldSkin.geometry, rboxOldSkin.material);
    rboxBip.add(rboxSkin);
    rboxRig.root.remove(rboxOldSkin);
    rboxRig.root.updateMatrixWorld(true);
    const rboxInvs = rboxOldSkin.skeleton.bones.map((b) => b.matrixWorld.clone().invert());
    rboxSkin.bind(new THREE.Skeleton(rboxOldSkin.skeleton.bones, rboxInvs), new THREE.Matrix4());
    const expectedRboxFwd = learnGaze(rboxRig.root, { fromBindPose: false });
    rboxRig.head.rotation.set(0.6, 0.4, -0.2);
    rboxRig.neck.rotation.set(-0.3, -0.45, 0.1);
    rboxRig.root.position.set(-3, 0, 4);
    rboxRig.root.rotation.y = -1.2;
    rboxRig.root.updateMatrixWorld(true);
    expect(learnGaze(rboxRig.root).distanceTo(expectedRboxFwd)).toBeLessThan(1e-4);
  });
});

describe("clips upgrades: stripNonHipsPositions and measureFootPace", () => {
  test("stripNonHipsPositions removes limb/finger positions while measureFootPace reports positive walk speed", () => {
    const clip = new THREE.AnimationClip("run", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 100, 0, 0, 100, 150]),
      new THREE.VectorKeyframeTrack("mixamorigLeftHandIndex1.position", [0, 1], [1, 0, 0, 5, 0, 0]),
      new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
    const cleaned = stripNonHipsPositions(clip);
    expect(cleaned.tracks.map((t) => t.name)).toEqual([
      "mixamorigHips.position",
      "mixamorigHips.quaternion",
    ]);

    const actor = buildHumanRig();
    const walkClip = new THREE.AnimationClip("walk", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 0]),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigLeftUpLeg.quaternion",
        [0, 0.5, 1],
        [
          ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.45).toArray(),
          ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.45).toArray(),
          ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.45).toArray(),
        ],
      ),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigRightUpLeg.quaternion",
        [0, 0.5, 1],
        [
          ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.45).toArray(),
          ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.45).toArray(),
          ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.45).toArray(),
        ],
      ),
    ]);
    const pace = measureFootPace(actor.root, walkClip);
    expect(pace).toBeGreaterThan(0.5);
  });
});
