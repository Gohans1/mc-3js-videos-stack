import { expect, test } from "bun:test";
import * as THREE from "three";

import {
  buildFortniteDanceClip,
  computeTorsoFrame,
  relativePos,
  relativeQuat,
} from "../../src/fortnite-dances";
import { ORANGE_JUSTICE_DANCE } from "../../src/fortnite-dances/dances/orange-justice";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  loadCastFixture,
  segmentSegmentDist,
} from "./_harness";

describeFortniteDance(ORANGE_JUSTICE_DANCE, {
  minTorsoDist: 0.14,
  minKneeDist: 0.18,
  minShinDist: 0.11,
  maxHeadPitchUpDeg: 18,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
  expectGroundDelta: true,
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

function measureHumerusTwistDeg(
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  bindLocalQuat: THREE.Quaternion,
): number {
  const axis = forearm.position.clone().normalize();
  const qDelta = bindLocalQuat.clone().invert().multiply(arm.quaternion).normalize();
  if (qDelta.w < 0) qDelta.set(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w);
  const proj = qDelta.x * axis.x + qDelta.y * axis.y + qDelta.z * axis.z;
  const qTwist = new THREE.Quaternion(axis.x * proj, axis.y * proj, axis.z * proj, qDelta.w);
  if (qTwist.lengthSq() < 1e-10) return 0;
  qTwist.normalize();
  if (qTwist.w < 0) qTwist.set(-qTwist.x, -qTwist.y, -qTwist.z, -qTwist.w);
  const sinHalf = Math.hypot(qTwist.x, qTwist.y, qTwist.z);
  return THREE.MathUtils.radToDeg(2 * Math.atan2(sinHalf, qTwist.w));
}

test("orange-justice keeps centered framing, realistic bounce, arm/finger/head/thigh clearance, humerus twist, and cyclic loop across all 4 rigs", async () => {
  const dur = ORANGE_JUSTICE_DANCE.data.duration;
  const totalFrames = Math.round(dur * 30);

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    person.updateMatrixWorld(true);
    const bindArmL = extractBindLocalQuat(person, "mixamorigLeftArm");
    const bindArmR = extractBindLocalQuat(person, "mixamorigRightArm");
    const headBone = person.getObjectByName("mixamorigHead")!;
    const qHeadBindInv = relativeQuat(person, headBone).invert();
    const restHeadFwd = new THREE.Vector3(0, 0, 1);
    const shSpan = relativePos(person, person.getObjectByName("mixamorigLeftArm")!).distanceTo(
      relativePos(person, person.getObjectByName("mixamorigRightArm")!),
    );

    const clip = buildFortniteDanceClip(person, ORANGE_JUSTICE_DANCE);

    let maxStepDeg = 0;
    let maxWrapStepDeg = 0;
    let maxQuatSeamDeg = 0;
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    for (const track of clip.tracks) {
      if (!track.name.endsWith(".quaternion") || /Hand(Thumb|Index|Middle|Ring|Pinky)/i.test(track.name)) {
        continue;
      }
      const n = track.values.length / 4;
      for (let f = 1; f < n; f++) {
        qa.fromArray(track.values, (f - 1) * 4);
        qb.fromArray(track.values, f * 4);
        maxStepDeg = Math.max(maxStepDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
      }
      qa.fromArray(track.values, 0);
      qb.fromArray(track.values, (n - 1) * 4);
      maxQuatSeamDeg = Math.max(maxQuatSeamDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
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
    let maxToeY = -Infinity;
    let minHandThighDist = Infinity;
    let minHandHeadDist = Infinity;
    let minForearmDist = Infinity;
    let minCrossArmHandDist = Infinity;
    let maxHumerusTwistDeg = 0;
    let minHeadPitchDeg = Infinity;
    let minUpperNorm = Infinity;
    let minElbowNorm = Infinity;
    let minForeNorm = Infinity;

    const pt = new THREE.Vector3();
    const closest = new THREE.Vector3();
    const off = new THREE.Vector3();
    const pelvisLow = new THREE.Vector3();
    const torsoAxis = new THREE.Line3();

    const armL = person.getObjectByName("mixamorigLeftArm")!;
    const foreL = person.getObjectByName("mixamorigLeftForeArm")!;
    const armR = person.getObjectByName("mixamorigRightArm")!;
    const foreR = person.getObjectByName("mixamorigRightForeArm")!;

    for (let f = 0; f < totalFrames; f++) {
      const t = Math.min(dur - 1e-4, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);

      maxHumerusTwistDeg = Math.max(
        maxHumerusTwistDeg,
        measureHumerusTwistDeg(armL, foreL, bindArmL),
        measureHumerusTwistDeg(armR, foreR, bindArmR),
      );

      const dHead = relativeQuat(person, headBone).multiply(qHeadBindInv);
      const curHeadFwd = restHeadFwd.clone().applyQuaternion(dHead);
      const headPitchDeg = THREE.MathUtils.radToDeg(
        Math.asin(THREE.MathUtils.clamp(curHeadFwd.y, -1, 1)),
      );
      if (headPitchDeg < minHeadPitchDeg) minHeadPitchDeg = headPitchDeg;

      const hipsX = Math.abs(wp("mixamorigHips").x);
      if (hipsX > maxAbsHipsX) maxAbsHipsX = hipsX;

      const toeY = Math.max(wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);
      if (toeY > maxToeY) maxToeY = toeY;

      const lEl = wp("mixamorigLeftForeArm");
      const lHa = wp("mixamorigLeftHand");
      const rEl = wp("mixamorigRightForeArm");
      const rHa = wp("mixamorigRightHand");
      const dFore = segmentSegmentDist(lEl, lHa, rEl, rHa);
      if (dFore < minForearmDist) minForearmDist = dFore;

      const buildLimbSegs = (side: "Left" | "Right") => {
        const el = wp(`mixamorig${side}ForeArm`);
        const ha = wp(`mixamorig${side}Hand`);
        const segs: [THREE.Vector3, THREE.Vector3][] = [[el, ha]];
        for (const tip of ["HandMiddle3", "HandIndex3", "HandPinky3", "HandThumb3"]) {
          const b = person.getObjectByName(`mixamorig${side}${tip}`);
          if (b) segs.push([ha, b.getWorldPosition(new THREE.Vector3())]);
        }
        return segs;
      };
      const lSegs = buildLimbSegs("Left");
      const rSegs = buildLimbSegs("Right");
      for (const [a0, a1] of lSegs) {
        for (const [b0, b1] of rSegs) {
          const d = segmentSegmentDist(a0, a1, b0, b1);
          if (d < minCrossArmHandDist) minCrossArmHandDist = d;
        }
      }

      const pHead = wp("mixamorigHead");
      const thighSegs = [
        [wp("mixamorigLeftUpLeg"), wp("mixamorigLeftLeg")],
        [wp("mixamorigRightUpLeg"), wp("mixamorigRightLeg")],
      ] as const;
      for (const side of ["Left", "Right"] as const) {
        const ha = wp(`mixamorig${side}Hand`);
        const tips = ["HandMiddle2", "HandMiddle3", "HandIndex2", "HandIndex3", "HandThumb2", "HandThumb3"]
          .map((n) => person.getObjectByName(`mixamorig${side}${n}`))
          .filter((b): b is THREE.Object3D => Boolean(b))
          .map((b) => b.getWorldPosition(new THREE.Vector3()));
        for (const pTip of [ha, ...tips]) {
          minHandHeadDist = Math.min(minHandHeadDist, pTip.distanceTo(pHead));
        }
        for (const pTip of tips) {
          for (const [t0, t1] of thighSegs) {
            minHandThighDist = Math.min(minHandThighDist, segmentSegmentDist(ha, pTip, t0, t1));
          }
        }
      }

      const torso = computeTorsoFrame(person)!;
      const torsoH = torso.spine2.distanceTo(torso.hips);
      pelvisLow.copy(torso.hips).addScaledVector(torso.up, -0.08);
      torsoAxis.set(pelvisLow, torso.spine2);

      for (const side of ["Left", "Right"] as const) {
        const pArm = relativePos(person, person.getObjectByName(`mixamorig${side}Arm`)!);
        const pEl = relativePos(person, person.getObjectByName(`mixamorig${side}ForeArm`)!);
        const pHa = relativePos(person, person.getObjectByName(`mixamorig${side}Hand`)!);
        for (const frac of [0.5, 0.75]) {
          pt.copy(pArm).lerp(pEl, frac);
          const yRel = off.subVectors(pt, torso.hips).dot(torso.up);
          if (yRel < -0.1 || yRel > torsoH + 0.08) continue;
          torsoAxis.closestPointToPoint(pt, true, closest);
          minUpperNorm = Math.min(minUpperNorm, pt.distanceTo(closest) / shSpan);
        }
        const elY = off.subVectors(pEl, torso.hips).dot(torso.up);
        if (elY >= -0.1 && elY <= torsoH + 0.1) {
          torsoAxis.closestPointToPoint(pEl, true, closest);
          minElbowNorm = Math.min(minElbowNorm, pEl.distanceTo(closest) / shSpan);
        }
        for (const frac of [0.25, 0.55, 0.78, 1.0]) {
          pt.copy(pEl).lerp(pHa, frac);
          const yRel = off.subVectors(pt, torso.hips).dot(torso.up);
          if (yRel < -0.12 || yRel > torsoH + 0.1) continue;
          torsoAxis.closestPointToPoint(pt, true, closest);
          minForeNorm = Math.min(minForeNorm, pt.distanceTo(closest) / shSpan);
        }
      }
    }

    show.at(0);
    person.updateMatrixWorld(true);
    const h0 = relativePos(person, person.getObjectByName("mixamorigHips")!);
    show.at(dur - 1e-4);
    person.updateMatrixWorld(true);
    const hN = relativePos(person, person.getObjectByName("mixamorigHips")!);
    const hipsSeam = h0.distanceTo(hN);

    expect(minCrossArmHandDist, `${fixture.label} distal hand/finger vs opposite arm >= 55mm`).toBeGreaterThanOrEqual(
      0.055,
    );
    expect(maxHumerusTwistDeg, `${fixture.label} humerus axial twist < 80 deg`).toBeLessThan(80);
    expect(minHeadPitchDeg, `${fixture.label} head downward pitch >= -24 deg`).toBeGreaterThanOrEqual(
      -24,
    );
    expect(minHandHeadDist, `${fixture.label} hand/finger-to-head >= 135mm`).toBeGreaterThanOrEqual(
      0.135,
    );
    expect(maxQuatSeamDeg, `${fixture.label} quat loop seam < 1 deg`).toBeLessThan(1.0);
    expect(hipsSeam, `${fixture.label} hips loop seam < 5mm`).toBeLessThan(0.005);
    expect(maxStepDeg, `${fixture.label} max bone step < 55 deg`).toBeLessThan(55);
    expect(maxWrapStepDeg, `${fixture.label} cyclic wrap step < 48 deg`).toBeLessThan(48);
    expect(minUpperNorm, `${fixture.label} upper-arm/torso`).toBeGreaterThanOrEqual(0.46);
    expect(minElbowNorm, `${fixture.label} elbow/torso`).toBeGreaterThanOrEqual(0.49);
    expect(minForeNorm, `${fixture.label} forearm/torso`).toBeGreaterThanOrEqual(0.5);
    expect(maxAbsHipsX, `${fixture.label} |hipsX| <= 0.30m`).toBeLessThanOrEqual(0.3);
    expect(maxToeY, `${fixture.label} maxToeY realistic bounce`).toBeLessThanOrEqual(0.24);
    expect(minHandThighDist, `${fixture.label} hand-to-thigh clearance`).toBeGreaterThanOrEqual(0.115);
    expect(minForearmDist, `${fixture.label} crossed-forearm clearance`).toBeGreaterThanOrEqual(0.065);
  }
});
