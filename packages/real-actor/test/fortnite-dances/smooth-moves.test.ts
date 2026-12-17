import { expect, test } from "bun:test";

import * as THREE from "three";

import { buildFortniteDanceClip, computeTorsoFrame, relativePos } from "../../src/fortnite-dances";
import {
  SMOOTH_MOVES_DANCE,
  SMOOTH_MOVES_HAND_TIMELINE_L,
  SMOOTH_MOVES_HAND_TIMELINE_R,
} from "../../src/fortnite-dances/dances/smooth-moves";
import { resetToBindPose } from "../../src/fortnite-dances/engine";
import { relativeQuat, sampleHandPose } from "../../src/fortnite-dances/hands";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  detectRotationalPops,
  loadCastFixture,
  segmentSegmentDist,
} from "./_harness";

const FINGER_TRACK_RE =
  /^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]\.quaternion$/;

const TIP_SUFFIXES = [
  "Thumb1",
  "Thumb2",
  "Thumb3",
  "Index3",
  "Middle3",
  "Ring3",
  "Pinky3",
] as const;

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

function detectWrapPops(clip: THREE.AnimationClip): string[] {
  const pops: string[] = [];
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  for (const track of clip.tracks) {
    if (!track.name.endsWith(".quaternion") || FINGER_TRACK_RE.test(track.name)) continue;
    const n = track.values.length / 4;
    if (n < 7) continue;
    const period = n - 1;
    const ringIdx = [period - 3, period - 2, period - 1, 0, 1, 2, 3];
    const steps: number[] = [0];
    for (let k = 1; k < ringIdx.length; k++) {
      qa.fromArray(track.values, ringIdx[k - 1]! * 4);
      qb.fromArray(track.values, ringIdx[k]! * 4);
      steps.push(THREE.MathUtils.radToDeg(qa.angleTo(qb)));
    }
    for (const span of [2, 1]) {
      for (let i = 2; i + span < ringIdx.length - 1; i++) {
        const flankL = steps[i - 1]!;
        const flankR = steps[i + span]!;
        const inner0 = steps[i]!;
        const innerEnd = steps[i + span - 1]!;
        qa.fromArray(track.values, ringIdx[i - 1]! * 4);
        qb.fromArray(track.values, ringIdx[i + span - 1]! * 4);
        const total =
          span === 1
            ? inner0
            : Math.max(inner0, innerEnd, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
        if (total >= 15 && inner0 > 4 * Math.max(flankL, 1) && innerEnd > 4 * Math.max(flankR, 1)) {
          pops.push(`${track.name}@wrap(${ringIdx[i]}:${total.toFixed(1)}°)`);
        }
      }
    }
  }
  return pops;
}

describeFortniteDance(SMOOTH_MOVES_DANCE, {
  minTorsoDist: 0.135,
  minKneeDist: 0.175,
  minShinDist: 0.1,
  maxHeadPitchUpDeg: 22,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
});

test("smooth-moves matches 9.60s 100 BPM 16-beat loop timing and clenched-fist V-pose", () => {
  expect(SMOOTH_MOVES_DANCE.data.fps).toBe(30);
  expect(SMOOTH_MOVES_DANCE.data.frames).toBe(289);
  expect(SMOOTH_MOVES_DANCE.data.duration).toBeCloseTo(9.6, 4);
  expect(SMOOTH_MOVES_DANCE.bpm).toBe(100);

  const vLeft = sampleHandPose(SMOOTH_MOVES_HAND_TIMELINE_L, 4.68);
  const vRight = sampleHandPose(SMOOTH_MOVES_HAND_TIMELINE_R, 4.68);
  for (const [label, pose] of [
    ["left", vLeft],
    ["right", vRight],
  ] as const) {
    expect(pose.index, `V-pose ${label} index fist`).toBeGreaterThanOrEqual(0.9);
    expect(pose.middle, `V-pose ${label} middle fist`).toBeGreaterThanOrEqual(0.9);
    expect(pose.ring, `V-pose ${label} ring fist`).toBeGreaterThanOrEqual(0.9);
    expect(pose.pinky, `V-pose ${label} pinky fist`).toBeGreaterThanOrEqual(0.9);
    expect(pose.thumb, `V-pose ${label} thumb fist`).toBeGreaterThanOrEqual(0.7);
  }
});

test("smooth-moves clears head, crown, thighs, and opposite hand/forearm for all distal fingertips, clamps downward head pitch and humerus twist, and closes cyclic loop across all 4 rigs", async () => {
  const dur = SMOOTH_MOVES_DANCE.data.duration;
  const lastFrame = SMOOTH_MOVES_DANCE.data.frames - 1;
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const pt = new THREE.Vector3();
  const closest = new THREE.Vector3();
  const skullBase = new THREE.Vector3();
  const skullTop = new THREE.Vector3();
  const skullSeg = new THREE.Line3();
  const crownPt = new THREE.Vector3();
  const thighSegL = new THREE.Line3();
  const thighSegR = new THREE.Line3();
  const foreSegL = new THREE.Line3();
  const foreSegR = new THREE.Line3();

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    resetToBindPose(person);
    person.updateMatrixWorld(true);

    const armL = person.getObjectByName("mixamorigLeftArm")!;
    const armR = person.getObjectByName("mixamorigRightArm")!;
    const foreL = person.getObjectByName("mixamorigLeftForeArm")!;
    const foreR = person.getObjectByName("mixamorigRightForeArm")!;
    const headBone = person.getObjectByName("mixamorigHead")!;
    const bindLArmQInv = armL.quaternion.clone().invert();
    const bindRArmQInv = armR.quaternion.clone().invert();
    const lArmAxis = foreL.position.clone().normalize();
    const rArmAxis = foreR.position.clone().normalize();
    const restHeadQInv = relativeQuat(person, headBone).invert();

    const clip = buildFortniteDanceClip(person, SMOOTH_MOVES_DANCE);
    expect(detectRotationalPops(clip), `${fixture.label} interior pops`).toEqual([]);
    expect(detectWrapPops(clip), `${fixture.label} wrap pops`).toEqual([]);

    let seamHipsDist = 0;
    let seamMaxQuatDeg = 0;
    let maxWrapStepDeg = 0;
    let maxStepDeg = 0;

    for (const track of clip.tracks) {
      if (track.name === "mixamorigHips.position") {
        const p0 = new THREE.Vector3().fromArray(track.values, 0);
        const pLast = new THREE.Vector3().fromArray(track.values, lastFrame * 3);
        seamHipsDist = p0.distanceTo(pLast);
        continue;
      }
      if (!track.name.endsWith(".quaternion") || FINGER_TRACK_RE.test(track.name)) continue;
      const n = track.values.length / 4;
      for (let f = 1; f < n; f++) {
        qa.fromArray(track.values, (f - 1) * 4);
        qb.fromArray(track.values, f * 4);
        maxStepDeg = Math.max(maxStepDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
      }
      qa.fromArray(track.values, 0);
      qb.fromArray(track.values, lastFrame * 4);
      seamMaxQuatDeg = Math.max(seamMaxQuatDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));

      for (const [a, b] of [
        [lastFrame - 2, lastFrame - 1],
        [lastFrame - 1, lastFrame],
        [lastFrame - 1, 0],
        [0, 1],
      ] as const) {
        qa.fromArray(track.values, a * 4);
        qb.fromArray(track.values, b * 4);
        maxWrapStepDeg = Math.max(maxWrapStepDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
      }
    }

    expect(seamHipsDist, `${fixture.label} hips loop seam`).toBeLessThan(0.005);
    expect(seamMaxQuatDeg, `${fixture.label} quat loop seam`).toBeLessThanOrEqual(1);
    expect(maxWrapStepDeg, `${fixture.label} cyclic wrap step`).toBeLessThan(48);
    expect(maxStepDeg, `${fixture.label} max interior step`).toBeLessThanOrEqual(48);

    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);
    const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

    let minTipHead = Infinity;
    let minTipHeadInfo = "";
    let minTipCrown = Infinity;
    let minTipCrownInfo = "";
    let minTipSkull = Infinity;
    let minTipSkullInfo = "";
    let minTipThigh = Infinity;
    let minTipThighInfo = "";
    let minForearm = Infinity;
    let minTipOppFore = Infinity;
    let minTipOppForeInfo = "";
    let minTipOppTip = Infinity;
    let minTipOppTipInfo = "";
    let minHeadPitchDeg = Infinity;
    let maxArmTwistDeg = 0;
    let maxArmTwistInfo = "";
    let maxAbsHipsX = 0;

    for (let f = 0; f <= lastFrame; f++) {
      const t = Math.min(dur, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);

      maxAbsHipsX = Math.max(maxAbsHipsX, Math.abs(wp("mixamorigHips").x));

      const headDeltaQ = relativeQuat(person, headBone).multiply(restHeadQInv);
      const headFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(headDeltaQ);
      const pitchDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(headFwd.y, -1, 1)));
      if (pitchDeg < minHeadPitchDeg) minHeadPitchDeg = pitchDeg;

      const lTwist = axialTwistDeg(bindLArmQInv.clone().multiply(armL.quaternion), lArmAxis);
      if (lTwist > maxArmTwistDeg) {
        maxArmTwistDeg = lTwist;
        maxArmTwistInfo = `LeftArm@f${f}(${t.toFixed(2)}s)`;
      }
      const rTwist = axialTwistDeg(bindRArmQInv.clone().multiply(armR.quaternion), rArmAxis);
      if (rTwist > maxArmTwistDeg) {
        maxArmTwistDeg = rTwist;
        maxArmTwistInfo = `RightArm@f${f}(${t.toFixed(2)}s)`;
      }

      const headPos = wp("mixamorigHead");
      const torso = computeTorsoFrame(person)!;
      const skullUp = headPos.clone().sub(wp("mixamorigSpine2")).normalize();
      crownPt.copy(headPos).addScaledVector(torso.up, 0.08);
      skullBase.copy(headPos).addScaledVector(skullUp, 0.03);
      skullTop.copy(headPos).addScaledVector(skullUp, 0.23);
      skullSeg.set(skullBase, skullTop);

      thighSegL.set(wp("mixamorigLeftUpLeg"), wp("mixamorigLeftLeg"));
      thighSegR.set(wp("mixamorigRightUpLeg"), wp("mixamorigRightLeg"));
      foreSegL.set(wp("mixamorigLeftForeArm"), wp("mixamorigLeftHandMiddle2"));
      foreSegR.set(wp("mixamorigRightForeArm"), wp("mixamorigRightHandMiddle2"));

      const dFore = segmentSegmentDist(
        foreSegL.start,
        foreSegL.end,
        foreSegR.start,
        foreSegR.end,
      );
      if (dFore < minForearm) minForearm = dFore;

      const leftTips: [string, THREE.Vector3][] = [];
      const rightTips: [string, THREE.Vector3][] = [];

      for (const side of ["Left", "Right"] as const) {
        const oppFore = side === "Left" ? foreSegR : foreSegL;
        const tipList = side === "Left" ? leftTips : rightTips;

        for (const suffix of TIP_SUFFIXES) {
          const bn = `mixamorig${side}Hand${suffix}`;
          const bone = person.getObjectByName(bn);
          if (!bone) continue;
          bone.getWorldPosition(pt);
          tipList.push([bn, pt.clone()]);

          const dHead = pt.distanceTo(headPos);
          if (dHead < minTipHead) {
            minTipHead = dHead;
            minTipHeadInfo = `${bn}@f${f}(${t.toFixed(2)}s)`;
          }

          const dCrown = pt.distanceTo(crownPt);
          if (dCrown < minTipCrown) {
            minTipCrown = dCrown;
            minTipCrownInfo = `${bn}@f${f}(${t.toFixed(2)}s)`;
          }

          skullSeg.closestPointToPoint(pt, true, closest);
          const dSkull = pt.distanceTo(closest);
          if (dSkull < minTipSkull) {
            minTipSkull = dSkull;
            minTipSkullInfo = `${bn}@f${f}(${t.toFixed(2)}s)`;
          }

          for (const thighSeg of [thighSegL, thighSegR]) {
            thighSeg.closestPointToPoint(pt, true, closest);
            const dThigh = pt.distanceTo(closest);
            if (dThigh < minTipThigh) {
              minTipThigh = dThigh;
              minTipThighInfo = `${bn}@f${f}(${t.toFixed(2)}s)`;
            }
          }

          oppFore.closestPointToPoint(pt, true, closest);
          const dOppFore = pt.distanceTo(closest);
          if (dOppFore < minTipOppFore) {
            minTipOppFore = dOppFore;
            minTipOppForeInfo = `${bn}@f${f}(${t.toFixed(2)}s)`;
          }
        }
      }

      for (const [lName, lp] of leftTips) {
        for (const [rName, rp] of rightTips) {
          const d = lp.distanceTo(rp);
          if (d < minTipOppTip) {
            minTipOppTip = d;
            minTipOppTipInfo = `${lName}<->${rName}@f${f}(${t.toFixed(2)}s)`;
          }
        }
      }
    }

    expect(minTipHead, `${fixture.label} tip-head (${minTipHeadInfo})`).toBeGreaterThanOrEqual(0.14);
    expect(minTipCrown, `${fixture.label} tip-crown (${minTipCrownInfo})`).toBeGreaterThanOrEqual(
      0.14,
    );
    expect(minTipSkull, `${fixture.label} tip-skull (${minTipSkullInfo})`).toBeGreaterThanOrEqual(
      0.14,
    );
    expect(minTipThigh, `${fixture.label} tip-thigh (${minTipThighInfo})`).toBeGreaterThanOrEqual(
      0.11,
    );
    expect(minForearm, `${fixture.label} forearm-forearm`).toBeGreaterThanOrEqual(0.065);
    expect(
      minTipOppFore,
      `${fixture.label} tip-oppFore (${minTipOppForeInfo})`,
    ).toBeGreaterThanOrEqual(0.055);
    expect(
      minTipOppTip,
      `${fixture.label} tip-oppTip (${minTipOppTipInfo})`,
    ).toBeGreaterThanOrEqual(0.055);
    expect(minHeadPitchDeg, `${fixture.label} downward head pitch`).toBeGreaterThanOrEqual(-24);
    expect(maxArmTwistDeg, `${fixture.label} humerus twist (${maxArmTwistInfo})`).toBeLessThan(85);
    expect(maxAbsHipsX, `${fixture.label} centered hipsX`).toBeLessThanOrEqual(0.25);
  }
});

test("smooth-moves clears upper arm, elbow, and forearm against torso with bounded joint steps across all 4 rigs", async () => {
  const dur = SMOOTH_MOVES_DANCE.data.duration;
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
    const clip = buildFortniteDanceClip(person, SMOOTH_MOVES_DANCE);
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
      if (!track.name.endsWith(".quaternion") || FINGER_TRACK_RE.test(track.name)) continue;
      const n = track.values.length / 4;
      for (let f = 1; f < n; f++) {
        qa.fromArray(track.values, (f - 1) * 4);
        qb.fromArray(track.values, f * 4);
        maxStepDeg = Math.max(maxStepDeg, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
      }
    }

    expect(minUpperNorm, `${fixture.label} upper-arm/torso`).toBeGreaterThanOrEqual(0.48);
    expect(minElbowNorm, `${fixture.label} elbow/torso`).toBeGreaterThanOrEqual(0.53);
    expect(minForeNorm, `${fixture.label} forearm/torso`).toBeGreaterThanOrEqual(0.53);
    expect(maxStepDeg, `${fixture.label} max joint step`).toBeLessThanOrEqual(48);
  }
});
