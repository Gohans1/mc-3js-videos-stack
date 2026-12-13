import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  armReach,
  bendBone,
  betweenHands,
  inHand,
  legReach,
  limbReach,
  offsetOn,
  onBone,
  openHand,
  orientTwoPoint,
  pinchFrame,
} from "../src/ik";

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D): THREE.Bone {
  const bone = new THREE.Bone();
  bone.name = name;
  bone.position.set(...pos);
  parent?.add(bone);
  return bone;
}

function buildRig(opts?: { bip01Scale?: number; prefix?: string }) {
  const s = opts?.bip01Scale ?? 1;
  const inv = 1 / s;
  const p = opts?.prefix ?? "mixamorig";
  const root = new THREE.Group();
  root.name = "actor";

  let parent: THREE.Object3D = root;
  if (s !== 1) {
    const bip = new THREE.Group();
    bip.name = "Bip01";
    bip.rotation.x = -Math.PI / 2;
    bip.scale.setScalar(s);
    root.add(bip);
    parent = bip;
  }

  const hips = makeBone(`${p}Hips`, [0, 1 * inv, 0], parent);
  if (s !== 1) {
    hips.position.set(0, 0, 1 * inv);
    hips.rotation.x = Math.PI / 2;
  }
  const spine = makeBone(`${p}Spine2`, [0, 0.4 * inv, 0], hips);

  const lArm = makeBone(`${p}LeftArm`, [0.2 * inv, 0.1 * inv, 0], spine);
  const lFore = makeBone(`${p}LeftForeArm`, [0.3 * inv, 0, 0], lArm);
  const lHand = makeBone(`${p}LeftHand`, [0.25 * inv, 0, 0], lFore);
  const lIdx1 = makeBone(`${p}LeftHandIndex1`, [0.08 * inv, 0, 0], lHand);
  const lIdx2 = makeBone(`${p}LeftHandIndex2`, [0.04 * inv, 0, 0], lIdx1);
  makeBone(`${p}LeftHandIndex3`, [0.03 * inv, 0, 0], lIdx2);
  const lMid1 = makeBone(`${p}LeftHandMiddle1`, [0.08 * inv, 0, -0.02 * inv], lHand);
  const lMid2 = makeBone(`${p}LeftHandMiddle2`, [0.04 * inv, 0, 0], lMid1);
  makeBone(`${p}LeftHandMiddle3`, [0.03 * inv, 0, 0], lMid2);
  const lThumb1 = makeBone(`${p}LeftHandThumb1`, [0.03 * inv, 0, 0.04 * inv], lHand);
  const lThumb2 = makeBone(`${p}LeftHandThumb2`, [0.03 * inv, 0, 0.02 * inv], lThumb1);
  makeBone(`${p}LeftHandThumb3`, [0.03 * inv, 0, 0.01 * inv], lThumb2);

  const rArm = makeBone(`${p}RightArm`, [-0.2 * inv, 0.1 * inv, 0], spine);
  const rFore = makeBone(`${p}RightForeArm`, [-0.3 * inv, 0, 0], rArm);
  const rHand = makeBone(`${p}RightHand`, [-0.25 * inv, 0, 0], rFore);
  const rIdx1 = makeBone(`${p}RightHandIndex1`, [-0.08 * inv, 0, 0], rHand);
  makeBone(`${p}RightHandIndex2`, [-0.04 * inv, 0, 0], rIdx1);
  makeBone(`${p}RightHandMiddle1`, [-0.08 * inv, 0, -0.02 * inv], rHand);
  makeBone(`${p}RightHandThumb3`, [-0.06 * inv, 0, 0.05 * inv], rHand);

  const lUpLeg = makeBone(`${p}LeftUpLeg`, [0.1 * inv, -0.05 * inv, 0], hips);
  const lLeg = makeBone(`${p}LeftLeg`, [0, -0.45 * inv, 0], lUpLeg);
  const lFoot = makeBone(`${p}LeftFoot`, [0, -0.45 * inv, 0], lLeg);
  makeBone(`${p}LeftToeBase`, [0, 0, 0.12 * inv], lFoot);

  const rUpLeg = makeBone(`${p}RightUpLeg`, [-0.1 * inv, -0.05 * inv, 0], hips);
  const rLeg = makeBone(`${p}RightLeg`, [0, -0.45 * inv, 0], rUpLeg);
  const rFoot = makeBone(`${p}RightFoot`, [0, -0.45 * inv, 0], rLeg);
  makeBone(`${p}RightToeBase`, [0, 0, 0.12 * inv], rFoot);

  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();
  const geo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const skin = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  skin.bind(skeleton);
  root.add(skin);
  root.updateMatrixWorld(true);

  return {
    root,
    hips,
    lArm,
    lFore,
    lHand,
    lIdx1,
    lIdx2,
    lMid1,
    rArm,
    rFore,
    rHand,
    lUpLeg,
    lLeg,
    lFoot,
  };
}

describe("real-actor/ik", () => {
  test("armReach and legReach hit world targets within 1e-3 m on standard and 0.01-scaled Bip01 rigs", () => {
    for (const bip01Scale of [1, 0.01]) {
      const rig = buildRig({ bip01Scale });
      const reachLeft = armReach(rig.root, "Left");
      const armPos = rig.lArm.getWorldPosition(new THREE.Vector3());
      const target = armPos.clone().add(new THREE.Vector3(0.22, -0.18, 0.28));
      const pole = armPos.clone().add(new THREE.Vector3(0.2, -0.4, -0.5));
      reachLeft(target, pole, 1);

      const handPos = rig.lHand.getWorldPosition(new THREE.Vector3());
      expect(handPos.distanceTo(target)).toBeLessThan(1e-3);

      const reachLeg = legReach(rig.root, "Left");
      const hipPos = rig.lUpLeg.getWorldPosition(new THREE.Vector3());
      const footTarget = hipPos.clone().add(new THREE.Vector3(0.05, -0.62, 0.32));
      const kneePole = hipPos.clone().add(new THREE.Vector3(0, -0.2, 0.8));
      reachLeg(footTarget, kneePole, 1);

      const footPos = rig.lFoot.getWorldPosition(new THREE.Vector3());
      expect(footPos.distanceTo(footTarget)).toBeLessThan(1e-3);
    }
  });

  test("limbReach bends middle joint toward pole and handles collinear pole vectors without NaN", () => {
    const rig = buildRig({ bip01Scale: 0.01 });
    const reach = armReach(rig.root, "Left");
    const armPos = rig.lArm.getWorldPosition(new THREE.Vector3());
    const target = armPos.clone().add(new THREE.Vector3(0.35, 0, 0));

    reach(target, armPos.clone().add(new THREE.Vector3(0.15, 0, 0.9)), 1);
    const elbowFront = rig.lFore.getWorldPosition(new THREE.Vector3());
    expect(elbowFront.z).toBeGreaterThan(armPos.z + 0.1);

    reach(target, armPos.clone().add(new THREE.Vector3(0.15, 0, -0.9)), 1);
    const elbowBack = rig.lFore.getWorldPosition(new THREE.Vector3());
    expect(elbowBack.z).toBeLessThan(armPos.z - 0.1);

    reach(target, target.clone(), 1);
    const handPos = rig.lHand.getWorldPosition(new THREE.Vector3());
    expect(Number.isFinite(handPos.x)).toBe(true);
    expect(Number.isFinite(handPos.y)).toBe(true);
    expect(Number.isFinite(handPos.z)).toBe(true);
    expect(handPos.distanceTo(target)).toBeLessThan(1e-3);
  });

  test("limbReach respects weight blending and aims the end bone toward aim target", () => {
    const rig = buildRig();
    const reach = armReach(rig.root, "Left");
    const startHand = rig.lHand.getWorldPosition(new THREE.Vector3());
    const target = startHand.clone().add(new THREE.Vector3(-0.35, 0.15, 0.25));
    const pole = new THREE.Vector3(0.3, 1.0, -0.5);

    reach(target, pole, 0);
    expect(rig.lHand.getWorldPosition(new THREE.Vector3()).distanceTo(startHand)).toBeLessThan(1e-6);

    const aimPoint = target.clone().add(new THREE.Vector3(0, 0.5, 0));
    reach(target, pole, 1, aimPoint);
    const handAt = rig.lHand.getWorldPosition(new THREE.Vector3());
    const idxAt = rig.lIdx1.getWorldPosition(new THREE.Vector3());
    const dir = idxAt.sub(handAt).normalize();
    const expectedDir = aimPoint.clone().sub(handAt).normalize();
    expect(dir.angleTo(expectedDir)).toBeLessThan(1e-3);
  });

  test("limbReach supports custom bonePrefix", () => {
    const rig = buildRig({ prefix: "custom_" });
    const reach = limbReach(rig.root, "LeftArm", "LeftForeArm", "LeftHand", undefined, {
      bonePrefix: "custom_",
    });
    const armPos = rig.lArm.getWorldPosition(new THREE.Vector3());
    const target = armPos.clone().add(new THREE.Vector3(0.2, -0.25, 0.2));
    reach(target, armPos.clone().add(new THREE.Vector3(0, -0.4, -0.4)), 1);
    expect(rig.lHand.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(1e-3);
  });

  test("offsetOn + onBone/inHand preserve world transform and unit scale under 0.01 Bip01 rig", () => {
    const rig = buildRig({ bip01Scale: 0.01 });
    const scene = new THREE.Scene();
    const prop = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.05));
    prop.position.set(-0.78, 1.48, 0.12);
    prop.rotation.set(0.3, 0.6, -0.2);
    scene.add(rig.root, prop);
    scene.updateMatrixWorld(true);

    const expectedBefore = prop.matrixWorld.clone();
    const offset = offsetOn(rig.root, "RightHand", prop);
    const sync = inHand(rig.root, "Right", prop, offset);

    rig.rArm.rotation.z = -0.5;
    rig.rFore.rotation.y = 0.7;
    rig.hips.position.x += 50;
    rig.root.updateMatrixWorld(true);
    sync();

    const worldScale = new THREE.Vector3();
    prop.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), worldScale);
    expect(worldScale.x).toBeCloseTo(1, 5);
    expect(worldScale.y).toBeCloseTo(1, 5);
    expect(worldScale.z).toBeCloseTo(1, 5);

    const handP = new THREE.Vector3();
    const handQ = new THREE.Quaternion();
    rig.rHand.matrixWorld.decompose(handP, handQ, new THREE.Vector3());
    const expectedWorld = new THREE.Matrix4()
      .compose(handP, handQ, new THREE.Vector3(1, 1, 1))
      .multiply(offset);
    for (let i = 0; i < 16; i++) {
      expect(prop.matrixWorld.elements[i]!).toBeCloseTo(expectedWorld.elements[i]!, 4);
    }

    const rigZero = buildRig({ bip01Scale: 0.01 });
    const prop2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.05));
    prop2.matrixAutoUpdate = false;
    prop2.matrix.copy(expectedBefore);
    prop2.updateMatrixWorld(true);
    const off2 = offsetOn(rigZero.root, "RightHand", prop2);
    onBone(rigZero.root, "RightHand", prop2, off2)();
    expect(prop2.position.length()).toBe(0);
    for (let i = 0; i < 16; i++) {
      expect(prop2.matrixWorld.elements[i]!).toBeCloseTo(expectedBefore.elements[i]!, 4);
    }
  });

  test("betweenHands centers prop between palms with lift and hips yaw", () => {
    const rig = buildRig({ bip01Scale: 0.01 });
    rig.hips.rotation.y = Math.PI / 4;
    rig.root.updateMatrixWorld(true);
    const box = new THREE.Object3D();
    const sync = betweenHands(rig.root, box, 0.15);
    sync();

    const lPos = rig.lHand.getWorldPosition(new THREE.Vector3());
    const rPos = rig.rHand.getWorldPosition(new THREE.Vector3());
    const expectedCenter = lPos.add(rPos).multiplyScalar(0.5);
    expectedCenter.y += 0.15;
    const actualPos = new THREE.Vector3().setFromMatrixPosition(box.matrixWorld);
    expect(actualPos.distanceTo(expectedCenter)).toBeLessThan(1e-5);
  });

  test("pinchFrame yields orthonormal along/across vectors and thumb-index midpoint", () => {
    const rig = buildRig({ bip01Scale: 0.01 });
    const readPinch = pinchFrame(rig.root, "Left");
    const frame = readPinch();
    expect(frame.along.length()).toBeCloseTo(1, 5);
    expect(frame.across.length()).toBeCloseTo(1, 5);
    expect(Math.abs(frame.along.dot(frame.across))).toBeLessThan(1e-5);
    expect(Number.isFinite(frame.at.x)).toBe(true);
  });

  test("bendBone turns bone about world axis by exact angle", () => {
    const rig = buildRig({ bip01Scale: 0.01 });
    const before = rig.lIdx1.getWorldPosition(new THREE.Vector3()).sub(
      rig.lHand.getWorldPosition(new THREE.Vector3()),
    );
    const bend = bendBone(rig.root, "LeftHand");
    bend(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const after = rig.lIdx1.getWorldPosition(new THREE.Vector3()).sub(
      rig.lHand.getWorldPosition(new THREE.Vector3()),
    );
    expect(before.angleTo(after)).toBeCloseTo(Math.PI / 2, 4);
  });

  test("openHand restores bind-pose finger quaternions selectively under 0.01 scale", () => {
    const rig = buildRig({ bip01Scale: 0.01 });
    const restIdx = rig.lIdx1.quaternion.clone();
    const curl = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 1.1);
    rig.lIdx1.quaternion.multiply(curl);
    rig.lIdx2.quaternion.multiply(curl);
    rig.lMid1.quaternion.multiply(curl);
    const curledMid = rig.lMid1.quaternion.clone();
    rig.root.updateMatrixWorld(true);

    const openIndex = openHand(rig.root, "Left", ["Index"]);
    openIndex(1);

    expect(rig.lIdx1.quaternion.angleTo(restIdx)).toBeLessThan(1e-5);
    expect(rig.lMid1.quaternion.angleTo(curledMid)).toBeLessThan(1e-5);
  });

  test("orientTwoPoint aligns localAxis, supports mid anchor, and scales length idempotently", () => {
    const prop = new THREE.Object3D();
    const start = new THREE.Vector3(1, 0, 2);
    const end = new THREE.Vector3(4, 4, 2);
    const dist = start.distanceTo(end);

    orientTwoPoint(prop, start, end, {
      localAxis: new THREE.Vector3(0, 1, 0),
      anchor: "mid",
      scaleLength: 2,
    });

    expect(prop.position.distanceTo(start.clone().lerp(end, 0.5))).toBeLessThan(1e-6);
    expect(prop.scale.y).toBeCloseTo(dist / 2, 5);
    const worldY = new THREE.Vector3(0, 1, 0).applyQuaternion(prop.quaternion);
    const expectedDir = end.clone().sub(start).normalize();
    expect(worldY.angleTo(expectedDir)).toBeLessThan(1e-5);

    orientTwoPoint(prop, start, start.clone(), { localAxis: new THREE.Vector3(0, 1, 0) });
    expect(Number.isFinite(prop.quaternion.x)).toBe(true);
  });
});
