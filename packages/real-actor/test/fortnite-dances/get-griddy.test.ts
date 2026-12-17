import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  buildFortniteDanceClip,
  computeTorsoFrame,
  relativePos,
  relativeQuat,
} from "../../src/fortnite-dances";
import { GET_GRIDDY_DANCE } from "../../src/fortnite-dances/dances/get-griddy";
import { buildFingerRig } from "../../src/fortnite-dances/hands";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  loadCastFixture,
  segmentSegmentDist,
} from "./_harness";

describeFortniteDance(GET_GRIDDY_DANCE, {
  minTorsoDist: 0.14,
  minKneeDist: 0.18,
  minShinDist: 0.105,
  maxHeadPitchUpDeg: 18,
  expectClavicleDelta: true,
});

function extractBindLocalQuat(root: THREE.Object3D, boneName: string): THREE.Quaternion {
  const out = new THREE.Quaternion();
  const mInv = new THREE.Matrix4();
  const mLocal = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  let found = false;
  root.traverse((o) => {
    if (found || !(o as THREE.SkinnedMesh).isSkinnedMesh) return;
    const skel = (o as THREE.SkinnedMesh).skeleton;
    if (!skel || skel.boneInverses.length !== skel.bones.length) return;
    const idx = skel.bones.findIndex((b) => b.name === boneName);
    if (idx < 0) return;
    const bone = skel.bones[idx]!;
    const parentIdx = bone.parent ? skel.bones.indexOf(bone.parent as THREE.Bone) : -1;
    mInv.copy(skel.boneInverses[idx]!).invert();
    if (parentIdx >= 0) mLocal.multiplyMatrices(skel.boneInverses[parentIdx]!, mInv);
    else mLocal.copy(mInv);
    mLocal.decompose(pos, out, scl);
    found = true;
  });
  return out;
}

function axialTwistDeg(
  bone: THREE.Object3D,
  axisLocal: THREE.Vector3,
  bindLocalQuat: THREE.Quaternion,
): number {
  const axis = axisLocal.clone().normalize();
  const qDelta = bindLocalQuat.clone().invert().multiply(bone.quaternion).normalize();
  if (qDelta.w < 0) qDelta.set(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w);
  const proj = qDelta.x * axis.x + qDelta.y * axis.y + qDelta.z * axis.z;
  const qTwist = new THREE.Quaternion(axis.x * proj, axis.y * proj, axis.z * proj, qDelta.w);
  if (qTwist.lengthSq() < 1e-10) return 0;
  qTwist.normalize();
  if (qTwist.w < 0) qTwist.set(-qTwist.x, -qTwist.y, -qTwist.z, -qTwist.w);
  return THREE.MathUtils.radToDeg(2 * Math.atan2(Math.hypot(qTwist.x, qTwist.y, qTwist.z), qTwist.w));
}

const ALL_FINGER_TIPS = [
  "HandIndex1",
  "HandIndex2",
  "HandIndex3",
  "HandMiddle1",
  "HandMiddle2",
  "HandMiddle3",
  "HandRing1",
  "HandRing2",
  "HandRing3",
  "HandPinky1",
  "HandPinky2",
  "HandPinky3",
  "HandThumb2",
  "HandThumb3",
] as const;

const DISTAL_TIPS = [
  "HandIndex3",
  "HandMiddle3",
  "HandRing3",
  "HandPinky3",
  "HandThumb3",
] as const;

describe("real-actor/fortnite-dances/get-griddy extra clearances", () => {
  test("enforces twist limits, smooth frame steps, fingertip-thigh/head/hand-hand clearance, camera-facing goggles, and closed loop across all 4 rigs", async () => {
    const dur = GET_GRIDDY_DANCE.data.duration;
    for (const fixture of CAST_FIXTURES) {
      const person = await loadCastFixture(fixture.file);
      person.updateMatrixWorld(true);
      const bindArmL = extractBindLocalQuat(person, "mixamorigLeftArm");
      const bindArmR = extractBindLocalQuat(person, "mixamorigRightArm");
      const bindHandL = extractBindLocalQuat(person, "mixamorigLeftHand");
      const bindHandR = extractBindLocalQuat(person, "mixamorigRightHand");
      const fingerRigL = buildFingerRig(person, "Left")!;
      const fingerRigR = buildFingerRig(person, "Right")!;
      const headBone = person.getObjectByName("mixamorigHead")!;
      const restHeadQInv = headBone.getWorldQuaternion(new THREE.Quaternion()).invert();

      const clip = buildFortniteDanceClip(person, GET_GRIDDY_DANCE);

      let maxNonFingerStepDeg = 0;
      let maxWrapStepDeg = 0;
      let maxQuatSeamDeg = 0;
      const qa = new THREE.Quaternion();
      const qb = new THREE.Quaternion();
      for (const track of clip.tracks) {
        if (!track.name.endsWith(".quaternion")) continue;
        const n = track.values.length / 4;
        qa.fromArray(track.values, 0);
        qb.fromArray(track.values, (n - 1) * 4);
        maxQuatSeamDeg = Math.max(maxQuatSeamDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
        if (/Hand(Thumb|Index|Middle|Ring|Pinky)/i.test(track.name)) continue;
        for (let i = 1; i < n; i++) {
          qa.fromArray(track.values, (i - 1) * 4);
          qb.fromArray(track.values, i * 4);
          maxNonFingerStepDeg = Math.max(
            maxNonFingerStepDeg,
            THREE.MathUtils.radToDeg(qa.angleTo(qb)),
          );
        }
        if (n >= 3) {
          qa.fromArray(track.values, (n - 2) * 4);
          qb.fromArray(track.values, (n - 1) * 4);
          maxWrapStepDeg = Math.max(maxWrapStepDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
          qa.fromArray(track.values, 0);
          qb.fromArray(track.values, 4);
          maxWrapStepDeg = Math.max(maxWrapStepDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
        }
      }

      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);
      const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

      let maxAbsHipsX = 0;
      let maxToeY = 0;
      let minHeadDist = Infinity;
      let minFaceDist = Infinity;
      let minHandThigh = Infinity;
      let minHandHandDist = Infinity;
      let minHeadPitchDeg = Infinity;
      let maxHumerusTwistDeg = 0;
      let maxWristTwistDeg = 0;
      const frames = Math.round(dur * 30);

      const armL = person.getObjectByName("mixamorigLeftArm")!;
      const foreL = person.getObjectByName("mixamorigLeftForeArm")!;
      const handL = person.getObjectByName("mixamorigLeftHand")!;
      const armR = person.getObjectByName("mixamorigRightArm")!;
      const foreR = person.getObjectByName("mixamorigRightForeArm")!;
      const handR = person.getObjectByName("mixamorigRightHand")!;

      for (let f = 0; f < frames; f++) {
        show.at(Math.min(dur - 1e-4, f / 30));
        person.updateMatrixWorld(true);

        maxHumerusTwistDeg = Math.max(
          maxHumerusTwistDeg,
          axialTwistDeg(armL, foreL.position, bindArmL),
          axialTwistDeg(armR, foreR.position, bindArmR),
        );
        maxWristTwistDeg = Math.max(
          maxWristTwistDeg,
          axialTwistDeg(handL, fingerRigL.fingerFwdLocal, bindHandL),
          axialTwistDeg(handR, fingerRigR.fingerFwdLocal, bindHandR),
        );

        maxAbsHipsX = Math.max(maxAbsHipsX, Math.abs(wp("mixamorigHips").x));
        maxToeY = Math.max(maxToeY, wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);

        const dqHead = headBone.getWorldQuaternion(new THREE.Quaternion()).multiply(restHeadQInv);
        const headFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(dqHead);
        const headPitch = THREE.MathUtils.radToDeg(
          Math.asin(THREE.MathUtils.clamp(headFwd.y, -1, 1)),
        );
        if (headPitch < minHeadPitchDeg) minHeadPitchDeg = headPitch;

        const headBase = wp("mixamorigHead");
        const spine2 = wp("mixamorigSpine2");
        const pArmL = wp("mixamorigLeftArm");
        const pArmR = wp("mixamorigRightArm");
        const headUp = headBase.clone().sub(spine2).normalize();
        const torsoLeft = pArmL.clone().sub(pArmR).normalize();
        const torsoFwd = new THREE.Vector3().crossVectors(torsoLeft, headUp).normalize();
        const skullSeg = new THREE.Line3(headBase, headBase.clone().addScaledVector(headUp, 0.13));
        const faceFront = headBase
          .clone()
          .addScaledVector(torsoFwd, 0.095)
          .addScaledVector(headUp, 0.045);

        const thighSegs = [
          [wp("mixamorigLeftUpLeg"), wp("mixamorigLeftLeg")],
          [wp("mixamorigRightUpLeg"), wp("mixamorigRightLeg")],
        ] as const;

        const handSegsL: [THREE.Vector3, THREE.Vector3][] = [];
        const handSegsR: [THREE.Vector3, THREE.Vector3][] = [];

        for (const hSide of ["Left", "Right"] as const) {
          const pHa = wp(`mixamorig${hSide}Hand`);
          const targetSegs = hSide === "Left" ? handSegsL : handSegsR;
          for (const suffix of ALL_FINGER_TIPS) {
            const b = person.getObjectByName(`mixamorig${hSide}${suffix}`);
            if (!b) continue;
            const pt = b.getWorldPosition(new THREE.Vector3());
            const dh = pt.distanceTo(skullSeg.closestPointToPoint(pt, true, new THREE.Vector3()));
            if (dh < minHeadDist) minHeadDist = dh;
            const df = pt.distanceTo(faceFront);
            if (df < minFaceDist) minFaceDist = df;
          }
          for (const suffix of DISTAL_TIPS) {
            const b = person.getObjectByName(`mixamorig${hSide}${suffix}`);
            if (!b) continue;
            const pTip = b.getWorldPosition(new THREE.Vector3());
            targetSegs.push([pHa, pTip]);
            for (const [t0, t1] of thighSegs) {
              const d = segmentSegmentDist(pHa, pTip, t0, t1);
              if (d < minHandThigh) minHandThigh = d;
            }
          }
        }

        for (const [a0, a1] of handSegsL) {
          for (const [b0, b1] of handSegsR) {
            const d = segmentSegmentDist(a0, a1, b0, b1);
            if (d < minHandHandDist) minHandHandDist = d;
          }
        }
      }

      show.at(3.48);
      person.updateMatrixWorld(true);
      const torsoGog = computeTorsoFrame(person)!;
      const shSpan = relativePos(person, armL).distanceTo(relativePos(person, armR));
      const pHeadGog = relativePos(person, headBone);
      const eyeLObj = person.getObjectByName("mixamorigLeftEye") ?? person.getObjectByName("LeftEye");
      const eyeRObj =
        person.getObjectByName("mixamorigRightEye") ?? person.getObjectByName("RightEye");
      let faceLeftGog: THREE.Vector3;
      let pEyeL: THREE.Vector3;
      let pEyeR: THREE.Vector3;
      if (eyeLObj && eyeRObj) {
        pEyeL = relativePos(person, eyeLObj);
        pEyeR = relativePos(person, eyeRObj);
        faceLeftGog = pEyeL.clone().sub(pEyeR).normalize();
      } else {
        faceLeftGog = torsoGog.left.clone();
        faceLeftGog.y *= 0.25;
        faceLeftGog.normalize();
        const eyeMid = pHeadGog
          .clone()
          .add(new THREE.Vector3(0, Math.max(0.075, shSpan * 0.24), 0))
          .addScaledVector(torsoGog.fwd, Math.max(0.06, shSpan * 0.17));
        const halfEye = Math.max(0.031, shSpan * 0.075);
        pEyeL = eyeMid.clone().addScaledVector(faceLeftGog, halfEye);
        pEyeR = eyeMid.clone().addScaledVector(faceLeftGog, -halfEye);
      }
      const rawUp = new THREE.Vector3(0, 1, 0);
      const faceUpGog = rawUp.addScaledVector(faceLeftGog, -rawUp.dot(faceLeftGog)).normalize();
      const faceFwdGog = new THREE.Vector3().crossVectors(faceLeftGog, faceUpGog).normalize();

      for (const [side, rig, pEye] of [
        ["Left", fingerRigL, pEyeL],
        ["Right", fingerRigR, pEyeR],
      ] as const) {
        const ownSign = side === "Left" ? 1 : -1;
        const hq = relativeQuat(person, rig.hand);
        const wPalm = rig.palmNormalLocal.clone().applyQuaternion(hq).normalize();
        const wFwd = rig.fingerFwdLocal.clone().applyQuaternion(hq).normalize();
        const wAperture = new THREE.Vector3().crossVectors(wPalm, wFwd).normalize();
        const inwardDot = wPalm.dot(faceLeftGog) * -ownSign;
        const apertureCameraDot = Math.abs(wAperture.dot(faceFwdGog));
        const pRing = relativePos(person, person.getObjectByName(`mixamorig${side}HandThumb3`)!)
          .add(relativePos(person, person.getObjectByName(`mixamorig${side}HandIndex2`)!))
          .multiplyScalar(0.5);
        const eyeErrY = Math.abs(pRing.y - pEye.y);

        expect(
          inwardDot,
          `${fixture.label} ${side} goggles palm angles inward toward nose`,
        ).toBeGreaterThanOrEqual(0.45);
        expect(
          apertureCameraDot,
          `${fixture.label} ${side} goggles O-ring aperture faces camera`,
        ).toBeGreaterThanOrEqual(0.5);
        expect(
          eyeErrY,
          `${fixture.label} ${side} goggles O-ring aligned with eye height`,
        ).toBeLessThanOrEqual(0.075);
      }

      show.at(0);
      person.updateMatrixWorld(true);
      const h0 = relativePos(person, person.getObjectByName("mixamorigHips")!);
      show.at(dur - 1e-4);
      person.updateMatrixWorld(true);
      const hN = relativePos(person, person.getObjectByName("mixamorigHips")!);
      const hipsSeam = h0.distanceTo(hN);

      expect(maxWristTwistDeg, `${fixture.label} wrist axial twist <= 55 deg`).toBeLessThanOrEqual(
        55,
      );
      expect(
        maxHumerusTwistDeg,
        `${fixture.label} humerus axial twist <= 80 deg`,
      ).toBeLessThanOrEqual(80);
      expect(
        maxNonFingerStepDeg,
        `${fixture.label} max non-finger single-frame step <= 40 deg`,
      ).toBeLessThanOrEqual(40);
      expect(
        maxWrapStepDeg,
        `${fixture.label} cyclic wrap step <= 40 deg`,
      ).toBeLessThanOrEqual(40);
      expect(maxQuatSeamDeg, `${fixture.label} quat loop seam < 1 deg`).toBeLessThan(1.0);
      expect(hipsSeam, `${fixture.label} hips position loop seam < 5mm`).toBeLessThan(0.005);
      expect(minHandHandDist, `${fixture.label} L/R hand-finger separation >= 55mm`).toBeGreaterThanOrEqual(
        0.055,
      );
      expect(minHandThigh, `${fixture.label} *3 fingertip-thigh clearance >= 110mm`).toBeGreaterThanOrEqual(
        0.11,
      );
      expect(minHeadDist, `${fixture.label} all-fingertip skull clearance >= 120mm`).toBeGreaterThanOrEqual(
        0.12,
      );
      expect(minFaceDist, `${fixture.label} all-fingertip face clearance >= 95mm`).toBeGreaterThanOrEqual(
        0.095,
      );
      expect(maxAbsHipsX, `${fixture.label} |hipsX|`).toBeLessThanOrEqual(0.25);
      expect(maxToeY, `${fixture.label} maxToeY lower`).toBeGreaterThanOrEqual(0.14);
      expect(maxToeY, `${fixture.label} maxToeY upper`).toBeLessThanOrEqual(0.36);
      expect(minHeadPitchDeg, `${fixture.label} min head pitch down`).toBeGreaterThanOrEqual(-38);
    }

    const manYoung = await loadCastFixture("man_young.glb");
    const clipped = buildFortniteDanceClip(manYoung, GET_GRIDDY_DANCE);
    const unclipped = buildFortniteDanceClip(manYoung, GET_GRIDDY_DANCE, { antiClip: false });
    const a = clipped.tracks.find((t) => t.name === "mixamorigRightArm.quaternion")!;
    const b = unclipped.tracks.find((t) => t.name === "mixamorigRightArm.quaternion")!;
    let maxDiff = 0;
    for (let i = 0; i < a.values.length; i += 4) {
      const qa = new THREE.Quaternion().fromArray(a.values, i);
      const qb = new THREE.Quaternion().fromArray(b.values, i);
      maxDiff = Math.max(maxDiff, qa.angleTo(qb));
    }
    expect(maxDiff).toBeGreaterThan(0.02);
  });
});
