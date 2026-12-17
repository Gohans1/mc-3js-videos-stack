import { expect, test } from "bun:test";
import * as THREE from "three";

import {
  buildFortniteDanceClip,
  computeTorsoFrame,
  relativePos,
  relativeQuat,
} from "../../src/fortnite-dances";
import { RENEGADE_DANCE } from "../../src/fortnite-dances/dances/renegade";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  loadCastFixture,
  segmentSegmentDist,
} from "./_harness";

describeFortniteDance(RENEGADE_DANCE, {
  minTorsoDist: 0.135,
  minKneeDist: 0.175,
  minShinDist: 0.1,
  maxHeadPitchUpDeg: 22,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
  expectGroundDelta: true,
});

function axialTwistDeg(localDeltaQ: THREE.Quaternion, localAxis: THREE.Vector3): number {
  const proj =
    localDeltaQ.x * localAxis.x + localDeltaQ.y * localAxis.y + localDeltaQ.z * localAxis.z;
  const tw = new THREE.Quaternion(
    localAxis.x * proj,
    localAxis.y * proj,
    localAxis.z * proj,
    localDeltaQ.w,
  );
  if (tw.lengthSq() < 1e-10) return 0;
  tw.normalize();
  return THREE.MathUtils.radToDeg(2 * Math.acos(Math.min(1, Math.abs(tw.w))));
}

const TIP_SUFFIXES = [
  "Index2",
  "Index3",
  "Middle2",
  "Middle3",
  "Ring2",
  "Ring3",
  "Pinky2",
  "Pinky3",
  "Thumb1",
  "Thumb2",
  "Thumb3",
] as const;

test("renegade clears head, thighs, forearms, and stays centered across all 4 rigs", async () => {
  const dur = RENEGADE_DANCE.data.duration;
  const totalFrames = Math.round(dur * 30);

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    person.updateMatrixWorld(true);
    const armL = person.getObjectByName("mixamorigLeftArm")!;
    const foreL = person.getObjectByName("mixamorigLeftForeArm")!;
    const handL = person.getObjectByName("mixamorigLeftHand")!;
    const armR = person.getObjectByName("mixamorigRightArm")!;
    const foreR = person.getObjectByName("mixamorigRightForeArm")!;
    const handR = person.getObjectByName("mixamorigRightHand")!;
    const headBone = person.getObjectByName("mixamorigHead")!;
    const restArmLInv = armL.quaternion.clone().invert();
    const restArmRInv = armR.quaternion.clone().invert();
    const restForeLInv = foreL.quaternion.clone().invert();
    const restForeRInv = foreR.quaternion.clone().invert();
    const axisArmL = foreL.position.clone().normalize();
    const axisArmR = foreR.position.clone().normalize();
    const axisForeL = handL.position.clone().normalize();
    const axisForeR = handR.position.clone().normalize();
    const restHeadQInv = relativeQuat(person, headBone).invert();
    const restHeadFwd = computeTorsoFrame(person)!.fwd.clone();

    const clip = buildFortniteDanceClip(person, RENEGADE_DANCE);
    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);
    const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

    let minHandThigh = Infinity;
    let minTipThigh = Infinity;
    let minHandHead = Infinity;
    let minTipHead = Infinity;
    let minTipCrown = Infinity;
    let minTipFace = Infinity;
    let minForearmGap = Infinity;
    let minTipOppFore = Infinity;
    let minTipOppHand = Infinity;
    let minPalmDist = Infinity;
    let maxHumerusTwistDeg = 0;
    let maxForearmTwistDeg = 0;
    let minHeadPitchDeg = Infinity;
    let maxAbsHipsX = 0;
    let maxToeY = 0;
    const endWindowRToeZ: number[] = [];

    for (let f = 0; f <= totalFrames; f++) {
      const t = Math.min(dur, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);
      const torso = computeTorsoFrame(person)!;
      const hips = wp("mixamorigHips");
      maxAbsHipsX = Math.max(maxAbsHipsX, Math.abs(hips.x));
      const toeL = wp("mixamorigLeftToeBase");
      const toeR = wp("mixamorigRightToeBase");
      maxToeY = Math.max(maxToeY, toeL.y, toeR.y);
      if (t >= 12.66 && t <= 12.9) endWindowRToeZ.push(toeR.z);

      maxHumerusTwistDeg = Math.max(
        maxHumerusTwistDeg,
        axialTwistDeg(restArmLInv.clone().multiply(armL.quaternion), axisArmL),
        axialTwistDeg(restArmRInv.clone().multiply(armR.quaternion), axisArmR),
      );
      maxForearmTwistDeg = Math.max(
        maxForearmTwistDeg,
        axialTwistDeg(restForeLInv.clone().multiply(foreL.quaternion), axisForeL),
        axialTwistDeg(restForeRInv.clone().multiply(foreR.quaternion), axisForeR),
      );

      const hq = relativeQuat(person, headBone);
      const curHeadFwd = restHeadFwd.clone().applyQuaternion(hq.clone().multiply(restHeadQInv));
      const pitchDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(curHeadFwd.y, -1, 1)));
      if (pitchDeg < minHeadPitchDeg) minHeadPitchDeg = pitchDeg;

      const pHead = wp("mixamorigHead");
      const pCrown = pHead.clone().addScaledVector(torso.up, 0.135);
      const pFace = pHead.clone().addScaledVector(torso.up, 0.04).addScaledVector(torso.fwd, 0.08);
      const pUpL = wp("mixamorigLeftUpLeg");
      const pLegL = wp("mixamorigLeftLeg");
      const pUpR = wp("mixamorigRightUpLeg");
      const pLegR = wp("mixamorigRightLeg");
      const pForeL = wp("mixamorigLeftForeArm");
      const pHandL = wp("mixamorigLeftHand");
      const pForeR = wp("mixamorigRightForeArm");
      const pHandR = wp("mixamorigRightHand");

      const leftPts = [pHandL];
      const rightPts = [pHandR];
      for (const suf of TIP_SUFFIXES) {
        const bL = person.getObjectByName(`mixamorigLeftHand${suf}`);
        if (bL) leftPts.push(bL.getWorldPosition(new THREE.Vector3()));
        const bR = person.getObjectByName(`mixamorigRightHand${suf}`);
        if (bR) rightPts.push(bR.getWorldPosition(new THREE.Vector3()));
      }

      for (const side of ["Left", "Right"] as const) {
        const dThigh = segmentSegmentDist(
          wp(`mixamorig${side}Hand`),
          wp(`mixamorig${side}HandMiddle2`),
          wp(`mixamorig${side}UpLeg`),
          wp(`mixamorig${side}Leg`),
        );
        if (dThigh < minHandThigh) minHandThigh = dThigh;

        const dHead = wp(`mixamorig${side}HandMiddle2`).distanceTo(pHead);
        if (dHead < minHandHead) minHandHead = dHead;
      }

      for (const pt of [...leftPts, ...rightPts]) {
        minTipHead = Math.min(minTipHead, pt.distanceTo(pHead));
        minTipCrown = Math.min(minTipCrown, pt.distanceTo(pCrown));
        minTipFace = Math.min(minTipFace, pt.distanceTo(pFace));
        minTipThigh = Math.min(
          minTipThigh,
          segmentSegmentDist(pt, pt, pUpL, pLegL),
          segmentSegmentDist(pt, pt, pUpR, pLegR),
        );
      }

      const dFore = segmentSegmentDist(pForeL, pHandL, pForeR, pHandR);
      if (dFore < minForearmGap) minForearmGap = dFore;

      for (const pt of leftPts) {
        minTipOppFore = Math.min(minTipOppFore, segmentSegmentDist(pt, pt, pForeR, pHandR));
      }
      for (const pt of rightPts) {
        minTipOppFore = Math.min(minTipOppFore, segmentSegmentDist(pt, pt, pForeL, pHandL));
      }
      for (const pl of leftPts) {
        for (const pr of rightPts) {
          const d = pl.distanceTo(pr);
          if (d < minTipOppHand) minTipOppHand = d;
        }
      }

      const dPalm = wp("mixamorigLeftHandMiddle1").distanceTo(wp("mixamorigRightHandMiddle1"));
      if (dPalm < minPalmDist) minPalmDist = dPalm;
    }

    show.at(0);
    person.updateMatrixWorld(true);
    const h0 = relativePos(person, person.getObjectByName("mixamorigHips")!);
    show.at(dur);
    person.updateMatrixWorld(true);
    const hLast = relativePos(person, person.getObjectByName("mixamorigHips")!);
    const hipsSeam = h0.distanceTo(hLast);

    let maxQuatSeamDeg = 0;
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    for (const tr of clip.tracks) {
      if (!tr.name.endsWith(".quaternion")) continue;
      const n = tr.values.length / 4;
      qa.fromArray(tr.values, 0);
      qb.fromArray(tr.values, (n - 1) * 4);
      maxQuatSeamDeg = Math.max(maxQuatSeamDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
      if (n >= 6 && !/Hand(Thumb|Index|Middle|Ring|Pinky)/i.test(tr.name)) {
        const period = n - 1;
        const qAt = (idx: number) => {
          const m = ((idx % period) + period) % period;
          return new THREE.Quaternion().fromArray(tr.values, m * 4);
        };
        for (const idx of [period - 2, period - 1, 0]) {
          const stepDeg = THREE.MathUtils.radToDeg(qAt(idx).angleTo(qAt(idx + 1)));
          const flankPrev = THREE.MathUtils.radToDeg(qAt(idx - 1).angleTo(qAt(idx)));
          const flankNext = THREE.MathUtils.radToDeg(qAt(idx + 1).angleTo(qAt(idx + 2)));
          const isWrapPop =
            stepDeg >= 15 &&
            stepDeg > 4 * Math.max(flankPrev, 1) &&
            stepDeg > 4 * Math.max(flankNext, 1);
          expect(isWrapPop, `${fixture.label} ${tr.name} cyclic wrap pop@${idx}`).toBe(false);
        }
      }
    }

    expect(maxForearmTwistDeg, `${fixture.label} forearm axial twist <= 95 deg`).toBeLessThanOrEqual(
      95,
    );
    expect(maxHumerusTwistDeg, `${fixture.label} humerus axial twist <= 80 deg`).toBeLessThanOrEqual(
      80,
    );
    expect(minHeadPitchDeg, `${fixture.label} head downward pitch >= -22 deg`).toBeGreaterThanOrEqual(
      -22,
    );
    expect(minHandThigh, `${fixture.label} hand-thigh clearance`).toBeGreaterThan(0.1);
    expect(minTipThigh, `${fixture.label} fingertip-thigh clearance`).toBeGreaterThanOrEqual(0.105);
    expect(minHandHead, `${fixture.label} hand-head clearance`).toBeGreaterThan(0.11);
    expect(minTipHead, `${fixture.label} fingertip-head clearance`).toBeGreaterThanOrEqual(0.11);
    expect(minTipCrown, `${fixture.label} fingertip-crown clearance`).toBeGreaterThanOrEqual(0.11);
    expect(minTipFace, `${fixture.label} fingertip-face clearance`).toBeGreaterThanOrEqual(0.095);
    expect(minForearmGap, `${fixture.label} forearm clearance`).toBeGreaterThan(0.065);
    expect(
      minTipOppFore,
      `${fixture.label} bidirectional fingertip-opposite-forearm clearance`,
    ).toBeGreaterThanOrEqual(0.048);
    expect(
      minTipOppHand,
      `${fixture.label} fingertip-opposite-hand clearance`,
    ).toBeGreaterThanOrEqual(0.03);
    expect(minPalmDist, `${fixture.label} palm clearance`).toBeGreaterThan(0.03);
    expect(maxQuatSeamDeg, `${fixture.label} quat loop seam < 1 deg`).toBeLessThan(1.0);
    expect(hipsSeam, `${fixture.label} hips loop seam < 5mm`).toBeLessThan(0.005);
    expect(maxAbsHipsX, `${fixture.label} centered hips X`).toBeLessThan(0.2);
    expect(maxToeY, `${fixture.label} max toe height`).toBeLessThan(0.2);
    const rToeDrift = Math.max(...endWindowRToeZ) - Math.min(...endWindowRToeZ);
    expect(rToeDrift, `${fixture.label} planted R toe drift`).toBeLessThan(0.028);
  }
});

test("renegade clears upper arm, elbow, and forearm against torso with bounded joint steps across all 4 rigs", async () => {
  const fingerRe = /^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]\.quaternion$/;
  const dur = RENEGADE_DANCE.data.duration;
  const totalFrames = Math.round(dur * 30);
  const pt = new THREE.Vector3();
  const closest = new THREE.Vector3();
  const off = new THREE.Vector3();
  const pelvisLow = new THREE.Vector3();
  const torsoAxis = new THREE.Line3();
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    person.updateMatrixWorld(true);
    const shSpan = relativePos(person, person.getObjectByName("mixamorigLeftArm")!).distanceTo(
      relativePos(person, person.getObjectByName("mixamorigRightArm")!),
    );
    const clip = buildFortniteDanceClip(person, RENEGADE_DANCE);
    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);

    let minUpperNorm = Infinity;
    let minElbowNorm = Infinity;
    let minForeNorm = Infinity;

    for (let f = 0; f <= totalFrames; f++) {
      show.at(Math.min(dur - 1e-4, f / 30));
      person.updateMatrixWorld(true);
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

        {
          const yRel = off.subVectors(pEl, torso.hips).dot(torso.up);
          if (yRel >= -0.1 && yRel <= torsoH + 0.1) {
            torsoAxis.closestPointToPoint(pEl, true, closest);
            minElbowNorm = Math.min(minElbowNorm, pEl.distanceTo(closest) / shSpan);
          }
        }

        for (const frac of [0.25, 0.5, 0.75, 1.0]) {
          pt.copy(pEl).lerp(pHa, frac);
          const yRel = off.subVectors(pt, torso.hips).dot(torso.up);
          if (yRel < -0.12 || yRel > torsoH + 0.1) continue;
          torsoAxis.closestPointToPoint(pt, true, closest);
          minForeNorm = Math.min(minForeNorm, pt.distanceTo(closest) / shSpan);
        }
      }
    }

    let maxStepDeg = 0;
    for (const track of clip.tracks) {
      if (!track.name.endsWith(".quaternion") || fingerRe.test(track.name)) continue;
      const n = track.values.length / 4;
      for (let f = 1; f < n; f++) {
        qa.fromArray(track.values, (f - 1) * 4);
        qb.fromArray(track.values, f * 4);
        maxStepDeg = Math.max(maxStepDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
      }
    }

    expect(minUpperNorm, `${fixture.label} upper-arm/torso`).toBeGreaterThanOrEqual(0.5);
    expect(minElbowNorm, `${fixture.label} elbow/torso`).toBeGreaterThanOrEqual(0.53);
    expect(minForeNorm, `${fixture.label} forearm/torso`).toBeGreaterThanOrEqual(0.52);
    expect(maxStepDeg, `${fixture.label} max joint step`).toBeLessThanOrEqual(52);
  }
});
