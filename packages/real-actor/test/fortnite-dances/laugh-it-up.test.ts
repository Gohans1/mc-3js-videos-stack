import { expect, test } from "bun:test";
import * as THREE from "three";

import { buildFortniteDanceClip, computeTorsoFrame, relativePos } from "../../src/fortnite-dances";
import { LAUGH_IT_UP_DANCE } from "../../src/fortnite-dances/dances/laugh-it-up";
import { perform } from "../../src/perform";
import { CAST_FIXTURES, describeFortniteDance, loadCastFixture } from "./_harness";

const HAND_TIP_PARTS = [
  "Hand",
  "HandIndex2",
  "HandIndex3",
  "HandMiddle2",
  "HandMiddle3",
  "HandRing2",
  "HandRing3",
  "HandPinky2",
  "HandPinky3",
  "HandThumb2",
  "HandThumb3",
] as const;

const FINGER_TRACK_RE = /Hand(Thumb|Index|Middle|Ring|Pinky)/i;

function computeHumerusTwistDeg(
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  bindQuatInv: THREE.Quaternion,
): number {
  const boneAxis = forearm.position.clone().normalize();
  if (boneAxis.lengthSq() < 1e-6) return 0;
  const dq = bindQuatInv.clone().multiply(arm.quaternion);
  const proj = dq.x * boneAxis.x + dq.y * boneAxis.y + dq.z * boneAxis.z;
  return THREE.MathUtils.radToDeg(2 * Math.atan2(Math.abs(proj), Math.abs(dq.w)));
}

describeFortniteDance(LAUGH_IT_UP_DANCE, {
  minTorsoDist: 0.14,
  minKneeDist: 0.185,
  minShinDist: 0.105,
  maxHeadPitchUpDeg: 21,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
  expectGroundDelta: true,
});

test("real-actor/fortnite-dances/laugh-it-up keeps hands and distal fingertips clear of thighs and hips centered across all 4 rigs", async () => {
  const dur = LAUGH_IT_UP_DANCE.data.duration;
  const totalFrames = Math.round(dur * 30);

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    const clip = buildFortniteDanceClip(person, LAUGH_IT_UP_DANCE);
    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);
    const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

    let minThighHandDist = Infinity;
    let minThighInfo = "";
    let maxHipsX = 0;
    let maxToeY = 0;

    for (let f = 0; f <= totalFrames; f++) {
      const t = Math.min(dur, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);

      maxHipsX = Math.max(maxHipsX, Math.abs(wp("mixamorigHips").x));
      maxToeY = Math.max(maxToeY, wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);

      const thighL = new THREE.Line3(wp("mixamorigLeftUpLeg"), wp("mixamorigLeftLeg"));
      const thighR = new THREE.Line3(wp("mixamorigRightUpLeg"), wp("mixamorigRightLeg"));
      for (const side of ["Left", "Right"] as const) {
        for (const part of HAND_TIP_PARTS) {
          const bone = person.getObjectByName(`mixamorig${side}${part}`);
          if (!bone) continue;
          const p = bone.getWorldPosition(new THREE.Vector3());
          for (const seg of [thighL, thighR]) {
            const d = p.distanceTo(seg.closestPointToPoint(p, true, new THREE.Vector3()));
            if (d < minThighHandDist) {
              minThighHandDist = d;
              minThighInfo = `${side}${part}@f${f}(${t.toFixed(2)}s)`;
            }
          }
        }
      }
    }

    expect(
      minThighHandDist,
      `${fixture.label} hand/tip-to-thigh clearance (${minThighInfo})`,
    ).toBeGreaterThanOrEqual(0.115);
    expect(maxHipsX, `${fixture.label} centered hips X`).toBeLessThanOrEqual(0.15);
    expect(maxToeY, `${fixture.label} grounded feet`).toBeLessThanOrEqual(0.1);
  }
});

test("real-actor/fortnite-dances/laugh-it-up closes loop seam smoothly with bounded joint steps across all 4 rigs", async () => {
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    const clip = buildFortniteDanceClip(person, LAUGH_IT_UP_DANCE);
    for (const track of clip.tracks) {
      if (track.name.endsWith(".position")) {
        const n = track.values.length / 3;
        pa.fromArray(track.values, 0);
        pb.fromArray(track.values, (n - 1) * 3);
        expect(pa.distanceTo(pb), `${fixture.label} ${track.name} loop seam`).toBeLessThan(0.002);
        continue;
      }
      if (!track.name.endsWith(".quaternion") || FINGER_TRACK_RE.test(track.name)) {
        continue;
      }
      const n = track.values.length / 4;
      for (let f = 1; f < n; f++) {
        qa.fromArray(track.values, (f - 1) * 4);
        qb.fromArray(track.values, f * 4);
        expect(
          THREE.MathUtils.radToDeg(qa.angleTo(qb)),
          `${fixture.label} ${track.name} step f${f - 1}->f${f}`,
        ).toBeLessThan(35);
      }

      qa.fromArray(track.values, 0);
      qb.fromArray(track.values, (n - 1) * 4);
      expect(
        THREE.MathUtils.radToDeg(qa.angleTo(qb)),
        `${fixture.label} ${track.name} loop seam f0==fLast`,
      ).toBeLessThan(0.5);

      qa.fromArray(track.values, (n - 2) * 4);
      qb.fromArray(track.values, 4);
      expect(
        THREE.MathUtils.radToDeg(qa.angleTo(qb)),
        `${fixture.label} ${track.name} cyclic wrap fLast-1->f1`,
      ).toBeLessThan(35);
    }
  }
});

test("real-actor/fortnite-dances/laugh-it-up keeps belly-clutch arm anterior, clears full arm and distal tips from torso, and limits humerus twist across all 4 rigs", async () => {
  const dur = LAUGH_IT_UP_DANCE.data.duration;
  const totalFrames = Math.round(dur * 30);
  const pt = new THREE.Vector3();
  const closest = new THREE.Vector3();
  const off = new THREE.Vector3();
  const pelvisLow = new THREE.Vector3();
  const torsoAxis = new THREE.Line3();
  const spineUp = new THREE.Vector3();
  const spineFwd = new THREE.Vector3();

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    person.updateMatrixWorld(true);
    const armL = person.getObjectByName("mixamorigLeftArm")!;
    const armR = person.getObjectByName("mixamorigRightArm")!;
    const foreL = person.getObjectByName("mixamorigLeftForeArm")!;
    const foreR = person.getObjectByName("mixamorigRightForeArm")!;
    const shSpan = relativePos(person, armL).distanceTo(relativePos(person, armR));
    const bindArmLInv = armL.quaternion.clone().invert();
    const bindArmRInv = armR.quaternion.clone().invert();

    const clip = buildFortniteDanceClip(person, LAUGH_IT_UP_DANCE);
    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);
    let minUpperNorm = Infinity;
    let minElbowNorm = Infinity;
    let minForeNorm = Infinity;
    let minTipTorsoDist = Infinity;
    let minTipTorsoInfo = "";
    let minLeftHandSpineFwd = Infinity;
    let minLeftHandFwdInfo = "";
    let maxHumerusTwistDeg = 0;
    let maxTwistInfo = "";

    for (let f = 0; f <= totalFrames; f++) {
      const t = Math.min(dur - 1e-4, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);
      const torso = computeTorsoFrame(person)!;
      const torsoH = torso.spine2.distanceTo(torso.hips);
      pelvisLow.copy(torso.hips).addScaledVector(torso.up, -0.08);
      torsoAxis.set(pelvisLow, torso.spine2);

      spineUp.subVectors(torso.spine2, torso.hips).normalize();
      spineFwd.crossVectors(torso.left, spineUp).normalize();

      const twistL = computeHumerusTwistDeg(armL, foreL, bindArmLInv);
      const twistR = computeHumerusTwistDeg(armR, foreR, bindArmRInv);
      if (twistL > maxHumerusTwistDeg) {
        maxHumerusTwistDeg = twistL;
        maxTwistInfo = `LeftArm@f${f}(${t.toFixed(2)}s)`;
      }
      if (twistR > maxHumerusTwistDeg) {
        maxHumerusTwistDeg = twistR;
        maxTwistInfo = `RightArm@f${f}(${t.toFixed(2)}s)`;
      }

      if (t >= 3.6 && t <= 4.9) {
        const pHandL = relativePos(person, person.getObjectByName("mixamorigLeftHand")!);
        torsoAxis.closestPointToPoint(pHandL, true, closest);
        const fwdL = off.subVectors(pHandL, closest).dot(spineFwd);
        if (fwdL < minLeftHandSpineFwd) {
          minLeftHandSpineFwd = fwdL;
          minLeftHandFwdInfo = `f${f}(${t.toFixed(2)}s)`;
        }
      }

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
        for (const part of HAND_TIP_PARTS) {
          const bone = person.getObjectByName(`mixamorig${side}${part}`);
          if (!bone) continue;
          relativePos(person, bone, pt);
          const yRel = off.subVectors(pt, torso.hips).dot(spineUp);
          if (yRel < -0.12 || yRel > torsoH + 0.12) continue;
          torsoAxis.closestPointToPoint(pt, true, closest);
          const d = pt.distanceTo(closest);
          if (d < minTipTorsoDist) {
            minTipTorsoDist = d;
            minTipTorsoInfo = `${side}${part}@f${f}(${t.toFixed(2)}s)`;
          }
        }
      }
    }

    expect(
      minLeftHandSpineFwd,
      `${fixture.label} LeftHand anterior during 3.6-4.9s (${minLeftHandFwdInfo})`,
    ).toBeGreaterThan(0);
    expect(minUpperNorm, `${fixture.label} upper-arm/torso`).toBeGreaterThanOrEqual(0.46);
    expect(minElbowNorm, `${fixture.label} elbow/torso`).toBeGreaterThanOrEqual(0.49);
    expect(minForeNorm, `${fixture.label} forearm/torso`).toBeGreaterThanOrEqual(0.49);
    expect(
      minTipTorsoDist,
      `${fixture.label} distal-tip/torso (${minTipTorsoInfo})`,
    ).toBeGreaterThanOrEqual(0.14);
    expect(
      maxHumerusTwistDeg,
      `${fixture.label} humerus twist (${maxTwistInfo})`,
    ).toBeLessThan(90);
  }
});
