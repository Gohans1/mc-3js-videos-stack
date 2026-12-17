import { expect, test } from "bun:test";
import * as THREE from "three";

import { buildFortniteDanceClip } from "../../src/fortnite-dances";
import { HYPE_DANCE } from "../../src/fortnite-dances/dances/hype";
import { resetToBindPose } from "../../src/fortnite-dances/engine";
import { relativePos, relativeQuat } from "../../src/fortnite-dances/hands";
import { computeTorsoFrame } from "../../src/fortnite-dances/solvers";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  loadCastFixture,
  segmentSegmentDist,
} from "./_harness";

const FINGER_TRACK_RE =
  /^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]\.quaternion$/;

function axialTwistDeg(qDelta: THREE.Quaternion, axis: THREE.Vector3): number {
  const q = qDelta.clone().normalize();
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  const proj = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  const twist = new THREE.Quaternion(axis.x * proj, axis.y * proj, axis.z * proj, q.w);
  if (twist.lengthSq() < 1e-10) return 0;
  twist.normalize();
  if (twist.w < 0) twist.set(-twist.x, -twist.y, -twist.z, -twist.w);
  return THREE.MathUtils.radToDeg(2 * Math.atan2(Math.hypot(twist.x, twist.y, twist.z), twist.w));
}

describeFortniteDance(HYPE_DANCE, {
  minTorsoDist: 0.135,
  minKneeDist: 0.175,
  minShinDist: 0.1,
  maxHeadPitchUpDeg: 22,
  expectClavicleDelta: true,
  expectGroundDelta: true,
});

test("hype matches 143 BPM 8-beat loop timing (~3.37s at 30fps)", () => {
  expect(HYPE_DANCE.bpm).toBe(143);
  expect(HYPE_DANCE.data.fps).toBe(30);
  expect(HYPE_DANCE.data.frames).toBe(102);
  expect(HYPE_DANCE.data.duration).toBeGreaterThan(3.33);
  expect(HYPE_DANCE.data.duration).toBeLessThan(3.4);
  expect(Math.abs((8 / HYPE_DANCE.data.duration) * 60 - 143)).toBeLessThan(1.5);
});

test("hype enforces camera-facing head yaw, humerus twist, Phrase B elbow tuck, full-arm/cross-thigh clearance, cyclic seam, and zero planted slide across all 4 rigs", async () => {
  const dur = HYPE_DANCE.data.duration;
  const nFrames = HYPE_DANCE.data.frames;
  const lastFrame = nFrames - 1;

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    resetToBindPose(person);
    person.updateMatrixWorld(true);

    const armL = person.getObjectByName("mixamorigLeftArm")!;
    const armR = person.getObjectByName("mixamorigRightArm")!;
    const foreR = person.getObjectByName("mixamorigRightForeArm")!;
    const headBone = person.getObjectByName("mixamorigHead")!;
    const bindRArmQInv = armR.quaternion.clone().invert();
    const rArmAxis = foreR.position.clone().normalize();
    const restHeadQInv = relativeQuat(person, headBone).invert();
    const shoulderSpan = relativePos(person, armL).distanceTo(relativePos(person, armR));
    const hipSpan = relativePos(person, person.getObjectByName("mixamorigLeftUpLeg")!).distanceTo(
      relativePos(person, person.getObjectByName("mixamorigRightUpLeg")!),
    );

    const clip = buildFortniteDanceClip(person, HYPE_DANCE);

    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    let seamHipsDist = 0;
    let seamMaxQuatRad = 0;
    let maxBoundaryStepDeg = 0;

    for (const track of clip.tracks) {
      if (track.name === "mixamorigHips.position") {
        const p0 = new THREE.Vector3().fromArray(track.values, 0);
        const pLast = new THREE.Vector3().fromArray(track.values, lastFrame * 3);
        seamHipsDist = p0.distanceTo(pLast);
        continue;
      }
      if (!track.name.endsWith(".quaternion") || FINGER_TRACK_RE.test(track.name)) continue;

      qa.fromArray(track.values, 0);
      qb.fromArray(track.values, lastFrame * 4);
      seamMaxQuatRad = Math.max(seamMaxQuatRad, qa.angleTo(qb));

      for (const [a, b] of [
        [lastFrame - 2, lastFrame - 1],
        [lastFrame - 1, lastFrame],
        [0, 1],
      ] as const) {
        qa.fromArray(track.values, a * 4);
        qb.fromArray(track.values, b * 4);
        maxBoundaryStepDeg = Math.max(maxBoundaryStepDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
      }
    }

    expect(seamHipsDist, `${fixture.label} cyclic hips seam`).toBeLessThan(0.005);
    expect(seamMaxQuatRad, `${fixture.label} cyclic quat seam`).toBeLessThan(0.02);
    expect(maxBoundaryStepDeg, `${fixture.label} cyclic boundary step`).toBeLessThanOrEqual(48);

    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);
    const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

    let maxAbsHeadYaw = 0;
    let maxRightArmTwist = 0;
    let maxPhraseBRElb = 0;
    let maxPhraseBLElb = 0;
    let minPhraseBRHandX = Infinity;
    let minPhraseBLHandX = Infinity;
    let minFullArmEllip = Infinity;
    let minHandThigh = Infinity;
    let minForeThigh = Infinity;
    let minHandHead = Infinity;
    let maxAbsHipsX = 0;
    let maxAbsHandX = 0;
    let maxToeY = 0;
    const plantedLToeZ: number[] = [];

    for (let f = 0; f <= lastFrame; f++) {
      const t = Math.min(dur, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);

      const headFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(
        relativeQuat(person, headBone).multiply(restHeadQInv),
      );
      const headYaw = Math.abs(THREE.MathUtils.radToDeg(Math.atan2(headFwd.x, headFwd.z)));
      if (headYaw > maxAbsHeadYaw) maxAbsHeadYaw = headYaw;

      const rTwist = axialTwistDeg(bindRArmQInv.clone().multiply(armR.quaternion), rArmAxis);
      if (rTwist > maxRightArmTwist) maxRightArmTwist = rTwist;

      maxAbsHipsX = Math.max(maxAbsHipsX, Math.abs(wp("mixamorigHips").x));
      maxAbsHandX = Math.max(
        maxAbsHandX,
        Math.abs(wp("mixamorigLeftHandMiddle3").x),
        Math.abs(wp("mixamorigRightHandMiddle3").x),
      );

      const toeL = wp("mixamorigLeftToeBase");
      const toeR = wp("mixamorigRightToeBase");
      maxToeY = Math.max(maxToeY, toeL.y, toeR.y);
      if (t >= 1.62 && t <= 2.22) plantedLToeZ.push(toeL.z);

      if (t >= 1.45 && t <= 2.95) {
        const pRA = wp("mixamorigRightArm");
        const pRE = wp("mixamorigRightForeArm");
        const pRH = wp("mixamorigRightHand");
        const pLA = wp("mixamorigLeftArm");
        const pLE = wp("mixamorigLeftForeArm");
        const pLH = wp("mixamorigLeftHand");
        const rElb = THREE.MathUtils.radToDeg(
          Math.acos(
            THREE.MathUtils.clamp(
              pRE.clone().sub(pRA).normalize().dot(pRH.clone().sub(pRE).normalize()),
              -1,
              1,
            ),
          ),
        );
        const lElb = THREE.MathUtils.radToDeg(
          Math.acos(
            THREE.MathUtils.clamp(
              pLE.clone().sub(pLA).normalize().dot(pLH.clone().sub(pLE).normalize()),
              -1,
              1,
            ),
          ),
        );
        if (rElb > maxPhraseBRElb) maxPhraseBRElb = rElb;
        if (lElb > maxPhraseBLElb) maxPhraseBLElb = lElb;
        minPhraseBRHandX = Math.min(minPhraseBRHandX, Math.abs(pRH.x));
        minPhraseBLHandX = Math.min(minPhraseBLHandX, Math.abs(pLH.x));
      }

      const torso = computeTorsoFrame(person)!;
      const pelvisLow = torso.hips.clone().addScaledVector(torso.up, -0.1);
      const torsoAxis = new THREE.Line3(pelvisLow, torso.spine2);
      const torsoH = torso.spine2.distanceTo(torso.hips);

      for (const side of ["Left", "Right"] as const) {
        const pA = relativePos(person, person.getObjectByName(`mixamorig${side}Arm`)!);
        const pE = relativePos(person, person.getObjectByName(`mixamorig${side}ForeArm`)!);
        const pH = relativePos(person, person.getObjectByName(`mixamorig${side}Hand`)!);
        const probes: [THREE.Vector3, number, boolean][] = [
          [pA.clone().lerp(pE, 0.5), 0.038, true],
          [pA.clone().lerp(pE, 0.75), 0.042, true],
          [pE, 0.048, false],
          [pE.clone().lerp(pH, 0.25), 0.048, false],
          [pE.clone().lerp(pH, 0.55), 0.05, false],
          [pE.clone().lerp(pH, 0.78), 0.05, false],
          [pH, 0.052, false],
          [relativePos(person, person.getObjectByName(`mixamorig${side}HandMiddle2`)!), 0.044, false],
        ];
        for (const [pt, pad, isUpper] of probes) {
          const yRel = pt.clone().sub(torso.hips).dot(torso.up);
          if (yRel < -0.14 || yRel > torsoH + 0.12) continue;
          const closest = torsoAxis.closestPointToPoint(pt, true, new THREE.Vector3());
          const off = pt.clone().sub(closest);
          const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
          const fwdCenter = THREE.MathUtils.lerp(0.014, 0.036, hFrac);
          const dFwd = off.dot(torso.fwd) - fwdCenter;
          const dSide = off.dot(torso.left);
          const rFwdFront = Math.max(
            0.14,
            shoulderSpan * THREE.MathUtils.lerp(0.34, 0.385, hFrac) + pad,
          );
          const rFwdBack = Math.max(
            0.17,
            Math.max(hipSpan * 0.72, shoulderSpan * 0.36) + fwdCenter + pad + 0.012,
          );
          const sidePad = isUpper ? pad * 0.65 : pad;
          const sideBase =
            dFwd < 0
              ? THREE.MathUtils.lerp(0.41, 0.45, hFrac)
              : THREE.MathUtils.lerp(0.39, 0.43, hFrac);
          const rSide = Math.max(0.132, shoulderSpan * sideBase + sidePad);
          const ellip = Math.hypot(dFwd / (dFwd >= 0 ? rFwdFront : rFwdBack), dSide / rSide);
          if (ellip < minFullArmEllip) minFullArmEllip = ellip;
        }

        for (const thighSide of ["Left", "Right"] as const) {
          const t0 = wp(`mixamorig${thighSide}UpLeg`);
          const t1 = wp(`mixamorig${thighSide}Leg`);
          const dHandThigh = segmentSegmentDist(
            wp(`mixamorig${side}Hand`),
            wp(`mixamorig${side}HandMiddle2`),
            t0,
            t1,
          );
          if (dHandThigh < minHandThigh) minHandThigh = dHandThigh;

          const dForeThigh = segmentSegmentDist(
            wp(`mixamorig${side}ForeArm`),
            wp(`mixamorig${side}Hand`),
            t0,
            t1,
          );
          if (dForeThigh < minForeThigh) minForeThigh = dForeThigh;
        }

        const dHead = wp(`mixamorig${side}HandMiddle2`).distanceTo(wp("mixamorigHead"));
        if (dHead < minHandHead) minHandHead = dHead;
      }
    }

    expect(maxAbsHeadYaw, `${fixture.label} camera-facing head yaw`).toBeLessThanOrEqual(28);
    expect(maxRightArmTwist, `${fixture.label} right humerus axial twist`).toBeLessThanOrEqual(70);
    expect(maxPhraseBRElb, `${fixture.label} Phrase B right elbow tuck`).toBeGreaterThanOrEqual(70);
    expect(maxPhraseBLElb, `${fixture.label} Phrase B left elbow tuck`).toBeGreaterThanOrEqual(70);
    expect(minPhraseBRHandX, `${fixture.label} Phrase B right hand inward`).toBeLessThan(0.22);
    expect(minPhraseBLHandX, `${fixture.label} Phrase B left hand inward`).toBeLessThan(0.22);
    expect(minFullArmEllip, `${fixture.label} full-arm torso clearance`).toBeGreaterThanOrEqual(
      0.98,
    );
    expect(minHandThigh, `${fixture.label} cross-side hand-thigh clearance`).toBeGreaterThan(0.115);
    expect(minForeThigh, `${fixture.label} cross-side forearm-thigh clearance`).toBeGreaterThan(
      0.135,
    );
    expect(minHandHead, `${fixture.label} hand-head clearance`).toBeGreaterThan(0.15);
    expect(maxAbsHipsX, `${fixture.label} centered hips X`).toBeLessThan(0.15);
    expect(maxAbsHandX, `${fixture.label} 9:16 horizontal framing`).toBeLessThan(0.85);
    expect(maxToeY, `${fixture.label} hop toe height lower bound`).toBeGreaterThan(0.2);
    expect(maxToeY, `${fixture.label} hop toe height upper bound`).toBeLessThan(0.45);
    const lToeSlide = Math.max(...plantedLToeZ) - Math.min(...plantedLToeZ);
    expect(lToeSlide, `${fixture.label} planted L toe drift`).toBeLessThan(0.02);
  }
});
