import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { buildFortniteDanceClip } from "../../src/fortnite-dances";
import { ELECTRO_SHUFFLE_DANCE } from "../../src/fortnite-dances/dances/electro-shuffle";
import { resetToBindPose } from "../../src/fortnite-dances/engine";
import { relativePos, relativeQuat } from "../../src/fortnite-dances/hands";
import { computeTorsoFrame } from "../../src/fortnite-dances/solvers";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  detectRotationalPops,
  loadCastFixture,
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

describeFortniteDance(ELECTRO_SHUFFLE_DANCE, {
  minTorsoDist: 0.14,
  minKneeDist: 0.185,
  minShinDist: 0.11,
  maxHeadPitchUpDeg: 18,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
});

describe("real-actor/fortnite-dances/electro-shuffle invariants and regression gates", () => {
  test("matches 127 BPM 16-beat loop timing", () => {
    const dur = ELECTRO_SHUFFLE_DANCE.data.duration;
    expect(ELECTRO_SHUFFLE_DANCE.bpm).toBe(127);
    expect(ELECTRO_SHUFFLE_DANCE.data.fps).toBe(30);
    expect(dur).toBeGreaterThanOrEqual(7.5);
    expect(dur).toBeLessThanOrEqual(7.62);
    expect(Math.abs((16 / dur) * 60 - 127)).toBeLessThan(1.5);
  });

  test("clears full head/crown, full-arm torso, thighs, clamps humerus twist and head pitch, and seals cyclic loop across all 4 rigs", async () => {
    const dur = ELECTRO_SHUFFLE_DANCE.data.duration;
    const nFrames = ELECTRO_SHUFFLE_DANCE.data.frames;
    const lastFrame = nFrames - 1;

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
      const shoulderSpan = relativePos(person, armL).distanceTo(relativePos(person, armR));
      const hipSpan = relativePos(person, person.getObjectByName("mixamorigLeftUpLeg")!).distanceTo(
        relativePos(person, person.getObjectByName("mixamorigRightUpLeg")!),
      );

      const clip = buildFortniteDanceClip(person, ELECTRO_SHUFFLE_DANCE);
      expect(detectRotationalPops(clip), `${fixture.label} pops`).toEqual([]);

      const qa = new THREE.Quaternion();
      const qb = new THREE.Quaternion();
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
        if (!track.name.endsWith(".quaternion") || FINGER_TRACK_RE.test(track.name)) {
          continue;
        }
        const n = track.values.length / 4;
        for (let f = 1; f < n; f++) {
          qa.fromArray(track.values, (f - 1) * 4);
          qb.fromArray(track.values, f * 4);
          const step = THREE.MathUtils.radToDeg(qa.angleTo(qb));
          if (step > maxStepDeg) maxStepDeg = step;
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

      expect(seamHipsDist, `${fixture.label} loop seam hips`).toBeLessThan(0.005);
      expect(seamMaxQuatDeg, `${fixture.label} loop seam quat deg`).toBeLessThan(1);
      expect(maxWrapStepDeg, `${fixture.label} cyclic wrap step deg`).toBeLessThan(48);
      expect(maxStepDeg, `${fixture.label} max per-frame step deg`).toBeLessThan(55);

      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);
      const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

      let minSkullDist = Infinity;
      let minSkullInfo = "";
      let minForeSkullDist = Infinity;
      let minFullArmEllip = Infinity;
      let minFullArmInfo = "";
      let minBackEllip = Infinity;
      let minHandThighDist = Infinity;
      let maxArmTwistDeg = 0;
      let maxArmTwistInfo = "";
      let minHeadPitchDeg = Infinity;
      let minHeadUpY = Infinity;
      let f0HeadFwdZ = -1;
      let maxAbsHipsX = 0;
      let maxToeY = -Infinity;

      for (let f = 0; f <= lastFrame; f++) {
        const t = Math.min(dur, f / 30);
        show.at(t);
        person.updateMatrixWorld(true);

        const hipsX = Math.abs(wp("mixamorigHips").x);
        if (hipsX > maxAbsHipsX) maxAbsHipsX = hipsX;
        const toeY = Math.min(wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);
        if (toeY > maxToeY) maxToeY = toeY;

        const headDeltaQ = relativeQuat(person, headBone).multiply(restHeadQInv);
        const headFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(headDeltaQ);
        const headUp = new THREE.Vector3(0, 1, 0).applyQuaternion(headDeltaQ);
        const pitchDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(headFwd.y, -1, 1)));
        if (pitchDeg < minHeadPitchDeg) minHeadPitchDeg = pitchDeg;
        if (headUp.y < minHeadUpY) minHeadUpY = headUp.y;
        if (f === 0) f0HeadFwdZ = headFwd.z;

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

        const headBase = wp("mixamorigHead");
        const skullAxisUp = headBase.clone().sub(wp("mixamorigSpine2")).normalize();
        const skullSeg = new THREE.Line3(
          headBase.clone().addScaledVector(skullAxisUp, 0.03),
          headBase.clone().addScaledVector(skullAxisUp, 0.23),
        );

        const torso = computeTorsoFrame(person)!;
        const pelvisLow = torso.hips.clone().addScaledVector(torso.up, -0.1);
        const torsoAxis = new THREE.Line3(pelvisLow, torso.spine2);
        const torsoH = torso.spine2.distanceTo(torso.hips);

        for (const side of ["Left", "Right"] as const) {
          const skullBones = [
            `mixamorig${side}Hand`,
            `mixamorig${side}HandThumb2`,
            `mixamorig${side}HandThumb3`,
            `mixamorig${side}HandIndex2`,
            `mixamorig${side}HandIndex3`,
            `mixamorig${side}HandMiddle2`,
            `mixamorig${side}HandMiddle3`,
            `mixamorig${side}HandRing3`,
            `mixamorig${side}HandPinky3`,
          ];
          for (const bn of skullBones) {
            const bone = person.getObjectByName(bn);
            if (!bone) continue;
            const pt = bone.getWorldPosition(new THREE.Vector3());
            const dSkull = pt.distanceTo(skullSeg.closestPointToPoint(pt, true, new THREE.Vector3()));
            if (dSkull < minSkullDist) {
              minSkullDist = dSkull;
              minSkullInfo = `${bn}@f${f}(${t.toFixed(2)}s)`;
            }
          }

          const pElW = wp(`mixamorig${side}ForeArm`);
          const pHaW = wp(`mixamorig${side}Hand`);
          for (const frac of [0.55, 0.75]) {
            const pt = pElW.clone().lerp(pHaW, frac);
            const dFore = pt.distanceTo(skullSeg.closestPointToPoint(pt, true, new THREE.Vector3()));
            if (dFore < minForeSkullDist) minForeSkullDist = dFore;
          }

          const pA = relativePos(person, person.getObjectByName(`mixamorig${side}Arm`)!);
          const pE = relativePos(person, person.getObjectByName(`mixamorig${side}ForeArm`)!);
          const pH = relativePos(person, person.getObjectByName(`mixamorig${side}Hand`)!);
          const torsoProbes: [string, THREE.Vector3, number, boolean][] = [
            [`${side}Upper50`, pA.clone().lerp(pE, 0.5), 0.038, true],
            [`${side}Upper75`, pA.clone().lerp(pE, 0.75), 0.042, true],
            [`${side}Elbow`, pE, 0.048, false],
            [`${side}Fore25`, pE.clone().lerp(pH, 0.25), 0.048, false],
            [`${side}Fore55`, pE.clone().lerp(pH, 0.55), 0.05, false],
            [`${side}Fore78`, pE.clone().lerp(pH, 0.78), 0.05, false],
            [`${side}Hand`, pH, 0.052, false],
          ];
          for (const suffix of ["Thumb2", "Thumb3", "Index2", "Middle2"]) {
            const b = person.getObjectByName(`mixamorig${side}Hand${suffix}`);
            if (b) torsoProbes.push([`${side}${suffix}`, relativePos(person, b), 0.044, false]);
          }
          for (const [label, pt, pad, isUpper] of torsoProbes) {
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
            if (ellip < minFullArmEllip) {
              minFullArmEllip = ellip;
              minFullArmInfo = `${label}@f${f}(${t.toFixed(2)}s)`;
            }
            if (dFwd < 0 && ellip < minBackEllip) minBackEllip = ellip;
          }

          const handPt = wp(`mixamorig${side}HandMiddle2`);
          for (const legS of ["Left", "Right"] as const) {
            const thighSeg = new THREE.Line3(
              wp(`mixamorig${legS}UpLeg`),
              wp(`mixamorig${legS}Leg`),
            );
            const dThigh = handPt.distanceTo(thighSeg.closestPointToPoint(handPt, true, new THREE.Vector3()));
            if (dThigh < minHandThighDist) minHandThighDist = dThigh;
          }
        }
      }

      expect(minSkullDist, `${fixture.label} full-crown fingertip clearance (${minSkullInfo})`).toBeGreaterThanOrEqual(
        0.135,
      );
      expect(minForeSkullDist, `${fixture.label} forearm-crown clearance`).toBeGreaterThanOrEqual(0.125);
      expect(minFullArmEllip, `${fixture.label} full-arm torso clearance (${minFullArmInfo})`).toBeGreaterThanOrEqual(
        0.95,
      );
      expect(minBackEllip, `${fixture.label} back clearance`).toBeGreaterThanOrEqual(0.95);
      expect(maxArmTwistDeg, `${fixture.label} humerus axial twist (${maxArmTwistInfo})`).toBeLessThan(85);
      expect(minHeadPitchDeg, `${fixture.label} downward head pitch`).toBeGreaterThanOrEqual(-18);
      expect(minHeadUpY, `${fixture.label} upright headUp.y`).toBeGreaterThanOrEqual(0.85);
      expect(f0HeadFwdZ, `${fixture.label} f0 camera-facing headFwd.z`).toBeGreaterThanOrEqual(0.8);
      expect(minHandThighDist, `${fixture.label} min hand-thigh clearance`).toBeGreaterThanOrEqual(0.16);
      expect(maxAbsHipsX, `${fixture.label} max |hipsX|`).toBeLessThanOrEqual(0.32);
      expect(maxToeY, `${fixture.label} maxToeY`).toBeLessThanOrEqual(0.35);
    }
  });
});
