import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { buildFortniteDanceClip } from "../../src/fortnite-dances";
import {
  TAKE_THE_L_DANCE,
  TAKE_THE_L_HAND_TIMELINE_L,
  takeTheLFace,
} from "../../src/fortnite-dances/dances/take-the-l";
import { computeTorsoFrame } from "../../src/fortnite-dances/solvers";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  loadCastFixture,
  segmentSegmentDist,
} from "./_harness";

describeFortniteDance(TAKE_THE_L_DANCE, {
  minTorsoDist: 0.14,
  minKneeDist: 0.18,
  minShinDist: 0.105,
  maxHeadPitchUpDeg: 18,
  expectClavicleDelta: true,
});

describe("real-actor/fortnite-dances/take-the-l extra clearances", () => {
  test("maintains centered hips, alternating high kicks, forehead L-hand clearance, hand-thigh clearance, framing, and seamless loop across all 4 rigs", async () => {
    const dur = TAKE_THE_L_DANCE.data.duration;
    const cam = new THREE.PerspectiveCamera(42, 9 / 16, 0.1, 100);
    cam.position.set(-0.14, 1.1, 5.35);
    cam.lookAt(-0.04, 0.95, 0);
    cam.updateMatrixWorld(true);
    const proj = new THREE.Vector3();

    for (const fixture of CAST_FIXTURES) {
      const person = await loadCastFixture(fixture.file);
      const clip = buildFortniteDanceClip(person, TAKE_THE_L_DANCE);
      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);
      const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

      let maxAbsHipsX = 0;
      let maxLeftToeFirstHalf = 0;
      let maxRightToeFirstHalf = 0;
      let maxLeftToeSecondHalf = 0;
      let maxRightToeSecondHalf = 0;
      let minHeadDist = Infinity;
      let minFaceDist = Infinity;
      let minThumb1SkullDist = Infinity;
      let minRightHandAboveEye = Infinity;
      let maxRightHandAboveEye = -Infinity;
      let minLSignAngleDeg = Infinity;
      let maxLSignAngleDeg = -Infinity;
      let maxIdxOffVertDeg = 0;
      let maxThumbElevDeg = 0;
      let minThumb3AboveEye = Infinity;
      let minHandThigh = Infinity;
      let minLeftForearmLeftThigh = Infinity;
      let minFullArmTorsoEllip = Infinity;
      let maxNdcX = 0;
      const frames = Math.round(dur * 30);

      for (let f = 0; f <= frames; f++) {
        const t = Math.min(dur - 1e-4, f / 30);
        show.at(t);
        person.updateMatrixWorld(true);

        maxAbsHipsX = Math.max(maxAbsHipsX, Math.abs(wp("mixamorigHips").x));
        const lToeY = wp("mixamorigLeftToeBase").y;
        const rToeY = wp("mixamorigRightToeBase").y;
        if (t < dur * 0.5) {
          maxLeftToeFirstHalf = Math.max(maxLeftToeFirstHalf, lToeY);
          maxRightToeFirstHalf = Math.max(maxRightToeFirstHalf, rToeY);
        } else {
          maxLeftToeSecondHalf = Math.max(maxLeftToeSecondHalf, lToeY);
          maxRightToeSecondHalf = Math.max(maxRightToeSecondHalf, rToeY);
        }

        for (const bn of TAKE_THE_L_DANCE.data.bones) {
          const bone = person.getObjectByName(bn);
          if (!bone) continue;
          proj.copy(bone.getWorldPosition(proj)).project(cam);
          maxNdcX = Math.max(maxNdcX, Math.abs(proj.x));
        }

        const headBase = wp("mixamorigHead");
        const spine2 = wp("mixamorigSpine2");
        const armL = wp("mixamorigLeftArm");
        const armR = wp("mixamorigRightArm");
        const shoulderSpan = armL.distanceTo(armR);
        const hipSpan = wp("mixamorigLeftUpLeg").distanceTo(wp("mixamorigRightUpLeg"));
        const headUp = headBase.clone().sub(spine2).normalize();
        const torsoLeft = armL.clone().sub(armR).normalize();
        const torsoFwd = new THREE.Vector3().crossVectors(torsoLeft, headUp).normalize();
        const skullSeg = new THREE.Line3(headBase, headBase.clone().addScaledVector(headUp, 0.14));
        const faceFront = headBase
          .clone()
          .addScaledVector(torsoFwd, 0.095)
          .addScaledVector(headUp, 0.055);

        const eyeBone =
          person.getObjectByName("mixamorigRightEye") ?? person.getObjectByName("mixamorigLeftEye");
        const eyeY = eyeBone
          ? eyeBone.getWorldPosition(new THREE.Vector3()).y
          : headBase.y + headUp.y * Math.max(0.075, shoulderSpan * 0.24);
        const rHandAboveEye = wp("mixamorigRightHand").y - eyeY;
        minRightHandAboveEye = Math.min(minRightHandAboveEye, rHandAboveEye);
        maxRightHandAboveEye = Math.max(maxRightHandAboveEye, rHandAboveEye);

        const vIdx = wp("mixamorigRightHandIndex3")
          .sub(wp("mixamorigRightHandIndex1"))
          .normalize();
        const vThumb = wp("mixamorigRightHandThumb3")
          .sub(wp("mixamorigRightHandThumb1"))
          .normalize();
        const lSignDeg = THREE.MathUtils.radToDeg(vIdx.angleTo(vThumb));
        minLSignAngleDeg = Math.min(minLSignAngleDeg, lSignDeg);
        maxLSignAngleDeg = Math.max(maxLSignAngleDeg, lSignDeg);
        const idxOffVertDeg = THREE.MathUtils.radToDeg(
          Math.acos(THREE.MathUtils.clamp(vIdx.y, -1, 1)),
        );
        if (idxOffVertDeg > maxIdxOffVertDeg) maxIdxOffVertDeg = idxOffVertDeg;
        const thumbElevDeg = THREE.MathUtils.radToDeg(
          Math.asin(THREE.MathUtils.clamp(Math.abs(vThumb.y), 0, 1)),
        );
        if (thumbElevDeg > maxThumbElevDeg) maxThumbElevDeg = thumbElevDeg;
        const thumb3AboveEye = wp("mixamorigRightHandThumb3").y - eyeY;
        if (thumb3AboveEye < minThumb3AboveEye) minThumb3AboveEye = thumb3AboveEye;

        for (const hSide of ["Left", "Right"] as const) {
          for (const bn of [
            `mixamorig${hSide}Hand`,
            `mixamorig${hSide}HandIndex1`,
            `mixamorig${hSide}HandIndex2`,
            `mixamorig${hSide}HandIndex3`,
            `mixamorig${hSide}HandMiddle1`,
            `mixamorig${hSide}HandMiddle2`,
            `mixamorig${hSide}HandThumb1`,
            `mixamorig${hSide}HandThumb2`,
            `mixamorig${hSide}HandThumb3`,
          ]) {
            const pt = wp(bn);
            const dh = pt.distanceTo(skullSeg.closestPointToPoint(pt, true, new THREE.Vector3()));
            if (dh < minHeadDist) minHeadDist = dh;
            if (bn === "mixamorigRightHandThumb1" && dh < minThumb1SkullDist) {
              minThumb1SkullDist = dh;
            }
            const df = pt.distanceTo(faceFront);
            if (df < minFaceDist) minFaceDist = df;
          }

          for (const tSide of ["Left", "Right"] as const) {
            const d = segmentSegmentDist(
              wp(`mixamorig${hSide}Hand`),
              wp(`mixamorig${hSide}HandMiddle2`),
              wp(`mixamorig${tSide}UpLeg`),
              wp(`mixamorig${tSide}Leg`),
            );
            if (d < minHandThigh) minHandThigh = d;
          }
        }

        const dLeftForeThigh = segmentSegmentDist(
          wp("mixamorigLeftForeArm"),
          wp("mixamorigLeftHand"),
          wp("mixamorigLeftUpLeg"),
          wp("mixamorigLeftLeg"),
        );
        if (dLeftForeThigh < minLeftForearmLeftThigh) minLeftForearmLeftThigh = dLeftForeThigh;

        const torso = computeTorsoFrame(person)!;
        const pelvisLow = torso.hips.clone().addScaledVector(torso.up, -0.1);
        const torsoAxis = new THREE.Line3(pelvisLow, torso.spine2);
        const torsoH = torso.spine2.distanceTo(torso.hips);
        for (const side of ["Left", "Right"] as const) {
          const pArm = wp(`mixamorig${side}Arm`);
          const pEl = wp(`mixamorig${side}ForeArm`);
          const pHa = wp(`mixamorig${side}Hand`);
          const armProbes: [THREE.Vector3, number, boolean][] = [
            [pArm.clone().lerp(pEl, 0.5), 0.038, true],
            [pArm.clone().lerp(pEl, 0.75), 0.042, true],
            [pEl, 0.048, false],
            [pEl.clone().lerp(pHa, 0.25), 0.048, false],
            [pEl.clone().lerp(pHa, 0.55), 0.05, false],
            [pEl.clone().lerp(pHa, 0.78), 0.05, false],
            [pHa, 0.052, false],
          ];
          for (const suf of [
            "Index3",
            "Middle3",
            "Ring3",
            "Pinky3",
            "Thumb1",
            "Thumb2",
            "Thumb3",
          ]) {
            const fb = person.getObjectByName(`mixamorig${side}Hand${suf}`);
            if (fb) armProbes.push([fb.getWorldPosition(new THREE.Vector3()), 0.052, false]);
          }
          for (const [pt, pad, isUpper] of armProbes) {
            const yRel = pt.clone().sub(torso.hips).dot(torso.up);
            if (yRel < -0.14 || yRel > torsoH + 0.12) continue;
            const c = torsoAxis.closestPointToPoint(pt, true, new THREE.Vector3());
            const off = pt.clone().sub(c);
            const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
            const fwdCenter = THREE.MathUtils.lerp(0.014, 0.036, hFrac);
            const dFwd = off.dot(torso.fwd) - fwdCenter;
            const dSide = off.dot(torso.left);
            const rFwd =
              dFwd >= 0
                ? Math.max(0.14, shoulderSpan * THREE.MathUtils.lerp(0.34, 0.385, hFrac) + pad)
                : Math.max(
                    0.17,
                    Math.max(hipSpan * 0.72, shoulderSpan * 0.36) + fwdCenter + pad + 0.012,
                  );
            const sidePad = isUpper ? pad * 0.65 : pad;
            const sideBase =
              dFwd < 0
                ? THREE.MathUtils.lerp(0.41, 0.45, hFrac)
                : THREE.MathUtils.lerp(0.39, 0.43, hFrac);
            const rSide = Math.max(0.132, shoulderSpan * sideBase + sidePad);
            const ellip = Math.hypot(dFwd / rFwd, dSide / rSide);
            if (ellip < minFullArmTorsoEllip) minFullArmTorsoEllip = ellip;
          }
        }
      }

      expect(maxAbsHipsX, `${fixture.label} |hipsX|`).toBeLessThanOrEqual(0.25);
      expect(maxLeftToeFirstHalf, `${fixture.label} L kick peak (1st half)`).toBeGreaterThan(0.75);
      expect(maxLeftToeFirstHalf, `${fixture.label} L kick upper`).toBeLessThanOrEqual(1.25);
      expect(maxRightToeFirstHalf, `${fixture.label} R low during L kick`).toBeLessThan(0.55);
      expect(maxRightToeSecondHalf, `${fixture.label} R kick peak (2nd half)`).toBeGreaterThan(
        0.75,
      );
      expect(maxRightToeSecondHalf, `${fixture.label} R kick upper`).toBeLessThanOrEqual(1.25);
      expect(maxLeftToeSecondHalf, `${fixture.label} L low during R kick`).toBeLessThan(0.55);
      expect(
        minRightHandAboveEye,
        `${fixture.label} right wrist above eye (forehead height)`,
      ).toBeGreaterThanOrEqual(0.02);
      expect(
        maxRightHandAboveEye,
        `${fixture.label} right wrist stays at forehead`,
      ).toBeLessThanOrEqual(0.14);
      expect(minLSignAngleDeg, `${fixture.label} L-sign min angle`).toBeGreaterThanOrEqual(70);
      expect(maxLSignAngleDeg, `${fixture.label} L-sign max angle`).toBeLessThanOrEqual(110);
      expect(maxIdxOffVertDeg, `${fixture.label} L-sign index upright <= 26 deg`).toBeLessThanOrEqual(
        26,
      );
      expect(
        maxThumbElevDeg,
        `${fixture.label} L-sign thumb horizontal <= 25 deg`,
      ).toBeLessThanOrEqual(25);
      expect(
        minThumb3AboveEye,
        `${fixture.label} RightHandThumb3 clears eye level >= 30mm`,
      ).toBeGreaterThanOrEqual(0.03);
      expect(minHeadDist, `${fixture.label} min forehead/skull clearance`).toBeGreaterThanOrEqual(
        0.125,
      );
      expect(
        minThumb1SkullDist,
        `${fixture.label} RightHandThumb1 skull clearance`,
      ).toBeGreaterThanOrEqual(0.125);
      expect(minFaceDist, `${fixture.label} min face-front clearance`).toBeGreaterThanOrEqual(
        0.1,
      );
      expect(minHandThigh, `${fixture.label} min hand-thigh clearance`).toBeGreaterThanOrEqual(
        0.115,
      );
      expect(
        minLeftForearmLeftThigh,
        `${fixture.label} LeftForeArm..LeftHand to LeftThigh clearance`,
      ).toBeGreaterThanOrEqual(0.125);
      expect(
        minFullArmTorsoEllip,
        `${fixture.label} full-arm torso ellipsoid clearance`,
      ).toBeGreaterThanOrEqual(0.95);
      expect(maxNdcX, `${fixture.label} 9:16 |ndcX|`).toBeLessThanOrEqual(0.9);

      const hipsTrack = clip.tracks.find((t) => t.name === "mixamorigHips.position")!;
      expect(hipsTrack, `${fixture.label} hips position track`).toBeDefined();
      const hipsN = hipsTrack.values.length / 3;
      const p0 = new THREE.Vector3().fromArray(hipsTrack.values, 0);
      const pN = new THREE.Vector3().fromArray(hipsTrack.values, (hipsN - 1) * 3);
      expect(p0.distanceTo(pN), `${fixture.label} hips position loop seam`).toBeLessThan(0.005);

      for (const track of clip.tracks) {
        if (!track.name.endsWith(".quaternion")) continue;
        const n = track.values.length / 4;
        const q0 = new THREE.Quaternion().fromArray(track.values, 0);
        const qN = new THREE.Quaternion().fromArray(track.values, (n - 1) * 4);
        expect(q0.angleTo(qN), `${fixture.label} ${track.name} seam`).toBeLessThan(0.02);
        if (n >= 6 && !/Hand(Thumb|Index|Middle|Ring|Pinky)/i.test(track.name)) {
          const period = n - 1;
          const qAt = (idx: number) => {
            const m = ((idx % period) + period) % period;
            return new THREE.Quaternion().fromArray(track.values, m * 4);
          };
          for (const idx of [period - 2, period - 1, 0]) {
            const stepDeg = THREE.MathUtils.radToDeg(qAt(idx).angleTo(qAt(idx + 1)));
            const flankPrev = THREE.MathUtils.radToDeg(qAt(idx - 1).angleTo(qAt(idx)));
            const flankNext = THREE.MathUtils.radToDeg(qAt(idx + 1).angleTo(qAt(idx + 2)));
            const isWrapPop =
              stepDeg >= 15 &&
              stepDeg > 4 * Math.max(flankPrev, 1) &&
              stepDeg > 4 * Math.max(flankNext, 1);
            expect(
              isWrapPop,
              `${fixture.label} ${track.name} cyclic step@${idx} pop (${flankPrev.toFixed(1)} -> ${stepDeg.toFixed(1)} -> ${flankNext.toFixed(1)} deg)`,
            ).toBe(false);

            const span2Deg = THREE.MathUtils.radToDeg(qAt(idx).angleTo(qAt(idx + 2)));
            const flankSpanPrev = THREE.MathUtils.radToDeg(qAt(idx - 2).angleTo(qAt(idx)));
            const flankSpanNext = THREE.MathUtils.radToDeg(qAt(idx + 2).angleTo(qAt(idx + 4)));
            const isSpan2Pop =
              span2Deg >= 20 &&
              span2Deg > 4 * Math.max(flankSpanPrev, 1) &&
              span2Deg > 4 * Math.max(flankSpanNext, 1);
            expect(
              isSpan2Pop,
              `${fixture.label} ${track.name} cyclic span2@${idx} pop (${flankSpanPrev.toFixed(1)} -> ${span2Deg.toFixed(1)} -> ${flankSpanNext.toFixed(1)} deg)`,
            ).toBe(false);
          }
        }
      }
    }

    const leftWaistPose = TAKE_THE_L_HAND_TIMELINE_L[0]![1];
    expect(leftWaistPose.index, "left waist hand relaxed index").toBeLessThan(0.5);
    expect(leftWaistPose.middle, "left waist hand relaxed middle").toBeLessThan(0.5);
    expect(leftWaistPose.ring, "left waist hand relaxed ring").toBeLessThan(0.5);
    expect(leftWaistPose.pinky, "left waist hand relaxed pinky").toBeLessThan(0.5);

    const fBase = takeTheLFace(0);
    const fPeak = takeTheLFace(dur * 0.25);
    expect(fBase.mouthSmileRight! - fBase.mouthSmileLeft!, "smirk asymmetry at rest").toBeGreaterThan(
      0.15,
    );
    expect(fPeak.mouthSmileRight! - fPeak.mouthSmileLeft!, "smirk asymmetry at peak").toBeGreaterThan(
      0.2,
    );
    expect(
      fPeak.browOuterUpRight! - fPeak.browOuterUpLeft!,
      "mocking cocked brow asymmetry",
    ).toBeGreaterThan(0.25);
    expect(fPeak.mouthSmileRight!, "kick-pulse smile boost").toBeGreaterThan(
      fBase.mouthSmileRight!,
    );

    const womanAsian = await loadCastFixture("woman_asian.glb");
    const clipped = buildFortniteDanceClip(womanAsian, TAKE_THE_L_DANCE);
    const unclipped = buildFortniteDanceClip(womanAsian, TAKE_THE_L_DANCE, { antiClip: false });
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
