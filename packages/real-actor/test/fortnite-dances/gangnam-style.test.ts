import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { buildFortniteDanceClip, computeTorsoFrame, relativePos } from "../../src/fortnite-dances";
import { GANGNAM_STYLE_DANCE } from "../../src/fortnite-dances/dances/gangnam-style";
import { resetToBindPose } from "../../src/fortnite-dances/engine";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  detectRotationalPops,
  loadCastFixture,
} from "./_harness";

const FINGER_TRACK_RE =
  /^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]\.quaternion$/;

const HAND_TIP_SUFFIXES = [
  "",
  "Thumb1",
  "Thumb2",
  "Thumb3",
  "Index1",
  "Index2",
  "Index3",
  "Middle1",
  "Middle2",
  "Middle3",
  "Ring1",
  "Ring2",
  "Ring3",
  "Pinky1",
  "Pinky2",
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

function exactSegSegDist(
  p1: THREE.Vector3,
  q1: THREE.Vector3,
  p2: THREE.Vector3,
  q2: THREE.Vector3,
): number {
  const d1 = q1.clone().sub(p1);
  const d2 = q2.clone().sub(p2);
  const r = p1.clone().sub(p2);
  const a = d1.lengthSq();
  const e = d2.lengthSq();
  const f = d2.dot(r);
  let s = 0;
  let t = 0;
  if (a <= 1e-10 && e <= 1e-10) return p1.distanceTo(p2);
  if (a <= 1e-10) {
    t = THREE.MathUtils.clamp(f / e, 0, 1);
  } else {
    const c = d1.dot(r);
    if (e <= 1e-10) {
      s = THREE.MathUtils.clamp(-c / a, 0, 1);
    } else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? THREE.MathUtils.clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = THREE.MathUtils.clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = THREE.MathUtils.clamp((b - c) / a, 0, 1);
      }
    }
  }
  return p1.clone().addScaledVector(d1, s).distanceTo(p2.clone().addScaledVector(d2, t));
}

describeFortniteDance(GANGNAM_STYLE_DANCE, {
  minTorsoDist: 0.135,
  minKneeDist: 0.175,
  minShinDist: 0.1,
  maxHeadPitchUpDeg: 20,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
  expectGroundDelta: true,
});

describe("real-actor/fortnite-dances/gangnam-style choreography checks", () => {
  test("clamps humerus twist, faces camera in front gallop, clears crossed fingers/forearms, sweeps lasso overhead, and loops cleanly across all 4 rigs", async () => {
    const dur = GANGNAM_STYLE_DANCE.data.duration;
    const lastFrame = GANGNAM_STYLE_DANCE.data.frames - 1;
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    const closest = new THREE.Vector3();

    for (const fixture of CAST_FIXTURES) {
      const person = await loadCastFixture(fixture.file);
      resetToBindPose(person);
      person.updateMatrixWorld(true);

      const armL = person.getObjectByName("mixamorigLeftArm")!;
      const armR = person.getObjectByName("mixamorigRightArm")!;
      const foreL = person.getObjectByName("mixamorigLeftForeArm")!;
      const foreR = person.getObjectByName("mixamorigRightForeArm")!;
      const bindLArmQInv = armL.quaternion.clone().invert();
      const bindRArmQInv = armR.quaternion.clone().invert();
      const lArmAxis = foreL.position.clone().normalize();
      const rArmAxis = foreR.position.clone().normalize();
      const bindHeadQInv = person
        .getObjectByName("mixamorigHead")!
        .getWorldQuaternion(new THREE.Quaternion())
        .invert();

      const clip = buildFortniteDanceClip(person, GANGNAM_STYLE_DANCE);
      expect(detectRotationalPops(clip), `${fixture.label} interior pops`).toEqual([]);

      let seamHipsDist = 0;
      let seamMaxQuatDeg = 0;
      let maxWrapStepDeg = 0;
      let maxStepDeg = 0;
      const wrapPops: string[] = [];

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

        const wrapSteps: number[] = [];
        for (const [a, b] of [
          [lastFrame - 2, lastFrame - 1],
          [lastFrame - 1, 0],
          [0, 1],
          [1, 2],
        ] as const) {
          qa.fromArray(track.values, a * 4);
          qb.fromArray(track.values, b * 4);
          const deg = THREE.MathUtils.radToDeg(qa.angleTo(qb));
          wrapSteps.push(deg);
          maxWrapStepDeg = Math.max(maxWrapStepDeg, deg);
        }
        const wrapFlankL = wrapSteps[0]!;
        const wrapSeamStep = wrapSteps[1]!;
        const wrapFlankR = wrapSteps[2]!;
        if (
          wrapSeamStep >= 15 &&
          wrapSeamStep > 4 * Math.max(wrapFlankL, 1) &&
          wrapSeamStep > 4 * Math.max(wrapFlankR, 1)
        ) {
          wrapPops.push(`${track.name}@wrap(${wrapSeamStep.toFixed(1)}°)`);
        }
      }

      expect(wrapPops, `${fixture.label} cyclic wrap pops`).toEqual([]);
      expect(seamHipsDist, `${fixture.label} hips loop seam < 5mm`).toBeLessThan(0.005);
      expect(seamMaxQuatDeg, `${fixture.label} bone quat loop seam < 1 deg`).toBeLessThan(1.0);
      expect(maxWrapStepDeg, `${fixture.label} cyclic wrap step <= 48 deg`).toBeLessThanOrEqual(48);
      expect(maxStepDeg, `${fixture.label} max joint step <= 48 deg`).toBeLessThanOrEqual(48);

      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);
      const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
      const wq = (n: string) => person.getObjectByName(n)!.getWorldQuaternion(new THREE.Quaternion());

      let maxArmTwistDeg = 0;
      let maxArmTwistInfo = "";
      let maxFrontGallopYawDeg = 0;
      let maxFrontGallopYawInfo = "";
      let maxFrontGallopPitchDeg = -90;
      let minCrossForearm = Infinity;
      let minCrossHand = Infinity;
      let minTipOppFore = Infinity;
      let minTipOppForeInfo = "";
      let minTipOppTip = Infinity;
      let minTipOppTipInfo = "";
      let minThighHand = Infinity;
      let minCrownLasso = Infinity;
      let minCrownLassoInfo = "";
      let minAnkle = Infinity;
      let maxHipsX = 0;
      let maxToeY = -Infinity;
      let maxLassoY1 = -Infinity;
      let maxLassoY2 = -Infinity;
      let sumLassoY1 = 0;
      let countLasso1 = 0;
      let sumLassoY2 = 0;
      let countLasso2 = 0;

      for (let f = 0; f <= lastFrame; f++) {
        const t = Math.min(dur, f / 30);
        show.at(t);
        person.updateMatrixWorld(true);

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

        const headFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(
          wq("mixamorigHead").multiply(bindHeadQInv),
        );
        const pitchDeg = THREE.MathUtils.radToDeg(
          Math.asin(THREE.MathUtils.clamp(headFwd.y, -1, 1)),
        );
        const yawDeg = THREE.MathUtils.radToDeg(Math.atan2(headFwd.x, headFwd.z));
        if (t >= 10.8 && t <= 14.2) {
          if (Math.abs(yawDeg) > maxFrontGallopYawDeg) {
            maxFrontGallopYawDeg = Math.abs(yawDeg);
            maxFrontGallopYawInfo = `${yawDeg.toFixed(1)}deg@f${f}(${t.toFixed(2)}s)`;
          }
          if (pitchDeg > maxFrontGallopPitchDeg) maxFrontGallopPitchDeg = pitchDeg;
        }

        const lEl = wp("mixamorigLeftForeArm");
        const lHa = wp("mixamorigLeftHand");
        const rEl = wp("mixamorigRightForeArm");
        const rHa = wp("mixamorigRightHand");
        const segL = new THREE.Line3(lEl, lHa);
        const segR = new THREE.Line3(rEl, rHa);

        const tipsL: [string, THREE.Vector3][] = [];
        const tipsR: [string, THREE.Vector3][] = [];
        for (const suffix of HAND_TIP_SUFFIXES) {
          const bL = person.getObjectByName(`mixamorigLeftHand${suffix}`);
          if (bL) tipsL.push([`L${suffix || "Hand"}`, bL.getWorldPosition(new THREE.Vector3())]);
          const bR = person.getObjectByName(`mixamorigRightHand${suffix}`);
          if (bR) tipsR.push([`R${suffix || "Hand"}`, bR.getWorldPosition(new THREE.Vector3())]);
        }

        if ((t >= 0 && t <= 1.92) || (t >= 7.15 && t <= 9.2) || t >= 14.25) {
          minCrossForearm = Math.min(minCrossForearm, exactSegSegDist(lEl, lHa, rEl, rHa));
          minCrossHand = Math.min(minCrossHand, lHa.distanceTo(rHa));
        }

        for (const [labelL, pL] of tipsL) {
          const dOpp = pL.distanceTo(segR.closestPointToPoint(pL, true, closest));
          if (dOpp < minTipOppFore) {
            minTipOppFore = dOpp;
            minTipOppForeInfo = `${labelL}->RFore@f${f}(${t.toFixed(2)}s)`;
          }
        }
        for (const [labelR, pR] of tipsR) {
          const dOpp = pR.distanceTo(segL.closestPointToPoint(pR, true, closest));
          if (dOpp < minTipOppFore) {
            minTipOppFore = dOpp;
            minTipOppForeInfo = `${labelR}->LFore@f${f}(${t.toFixed(2)}s)`;
          }
        }
        for (const [labelL, pL] of tipsL) {
          for (const [labelR, pR] of tipsR) {
            const dTip = pL.distanceTo(pR);
            if (dTip < minTipOppTip) {
              minTipOppTip = dTip;
              minTipOppTipInfo = `${labelL}-${labelR}@f${f}(${t.toFixed(2)}s)`;
            }
          }
        }

        const pHead = wp("mixamorigHead");
        const pNeck = wp("mixamorigNeck");
        const headUp = pHead.clone().sub(pNeck).normalize();
        const crownTop = pHead.clone().addScaledVector(headUp, 0.22);
        const skullSeg = new THREE.Line3(pNeck, crownTop);
        const dCrownFore = exactSegSegDist(rEl, rHa, pNeck, crownTop);
        if (dCrownFore < minCrownLasso) {
          minCrownLasso = dCrownFore;
          minCrownLassoInfo = `RFore@f${f}(${t.toFixed(2)}s)`;
        }
        for (const [labelR, pR] of tipsR) {
          const dCrownTip = pR.distanceTo(skullSeg.closestPointToPoint(pR, true, closest));
          if (dCrownTip < minCrownLasso) {
            minCrownLasso = dCrownTip;
            minCrownLassoInfo = `${labelR}@f${f}(${t.toFixed(2)}s)`;
          }
        }

        if (t >= 2.0 && t <= 3.33) {
          const dy = rHa.y - pHead.y;
          maxLassoY1 = Math.max(maxLassoY1, dy);
          sumLassoY1 += dy;
          countLasso1++;
        }
        if (t >= 9.27 && t <= 10.6) {
          const dy = rHa.y - pHead.y;
          maxLassoY2 = Math.max(maxLassoY2, dy);
          sumLassoY2 += dy;
          countLasso2++;
        }

        maxHipsX = Math.max(maxHipsX, Math.abs(wp("mixamorigHips").x));
        maxToeY = Math.max(maxToeY, wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);
        minAnkle = Math.min(minAnkle, wp("mixamorigLeftFoot").distanceTo(wp("mixamorigRightFoot")));
        minThighHand = Math.min(
          minThighHand,
          exactSegSegDist(
            lHa,
            wp("mixamorigLeftHandMiddle2"),
            wp("mixamorigLeftUpLeg"),
            wp("mixamorigLeftLeg"),
          ),
          exactSegSegDist(
            rHa,
            wp("mixamorigRightHandMiddle2"),
            wp("mixamorigRightUpLeg"),
            wp("mixamorigRightLeg"),
          ),
        );
      }

      const avgLassoY1 = sumLassoY1 / Math.max(1, countLasso1);
      const avgLassoY2 = sumLassoY2 / Math.max(1, countLasso2);

      expect(
        maxArmTwistDeg,
        `${fixture.label} humerus axial twist (${maxArmTwistInfo})`,
      ).toBeLessThanOrEqual(70);
      expect(
        maxFrontGallopYawDeg,
        `${fixture.label} front-gallop camera head yaw (${maxFrontGallopYawInfo})`,
      ).toBeLessThanOrEqual(25);
      expect(
        maxFrontGallopPitchDeg,
        `${fixture.label} front-gallop upright head pitch`,
      ).toBeLessThan(15);
      expect(minCrossForearm, `${fixture.label} crossed forearm gap`).toBeGreaterThan(0.065);
      expect(minCrossHand, `${fixture.label} crossed wrist gap`).toBeGreaterThan(0.07);
      expect(
        minTipOppFore,
        `${fixture.label} finger-to-opposite-forearm (${minTipOppForeInfo})`,
      ).toBeGreaterThanOrEqual(0.048);
      expect(
        minTipOppTip,
        `${fixture.label} finger-to-finger (${minTipOppTipInfo})`,
      ).toBeGreaterThanOrEqual(0.032);
      expect(minThighHand, `${fixture.label} thigh hand clearance`).toBeGreaterThan(0.115);
      expect(
        minCrownLasso,
        `${fixture.label} head/crown lasso clearance (${minCrownLassoInfo})`,
      ).toBeGreaterThanOrEqual(0.16);
      expect(minAnkle, `${fixture.label} ankle separation`).toBeGreaterThan(0.2);
      expect(maxHipsX, `${fixture.label} centered hipsX`).toBeLessThan(0.2);
      expect(maxToeY, `${fixture.label} realistic hop toeY`).toBeLessThan(0.46);
      expect(maxLassoY1, `${fixture.label} overhead lasso 1 peak`).toBeGreaterThan(0.15);
      expect(maxLassoY2, `${fixture.label} overhead lasso 2 peak`).toBeGreaterThan(0.15);
      expect(avgLassoY1, `${fixture.label} overhead lasso 1 sustained height`).toBeGreaterThan(0.14);
      expect(avgLassoY2, `${fixture.label} overhead lasso 2 sustained height`).toBeGreaterThan(0.14);
    }
  });

  test("preserves full-arm torso clearance across all 4 rigs", async () => {
    const dur = GANGNAM_STYLE_DANCE.data.duration;
    const totalFrames = Math.round(dur * 30);
    const pt = new THREE.Vector3();
    const closest = new THREE.Vector3();
    const off = new THREE.Vector3();
    const pelvisLow = new THREE.Vector3();
    const torsoAxis = new THREE.Line3();

    for (const fixture of CAST_FIXTURES) {
      const person = await loadCastFixture(fixture.file);
      resetToBindPose(person);
      person.updateMatrixWorld(true);
      const shSpan = relativePos(person, person.getObjectByName("mixamorigLeftArm")!).distanceTo(
        relativePos(person, person.getObjectByName("mixamorigRightArm")!),
      );
      const clip = buildFortniteDanceClip(person, GANGNAM_STYLE_DANCE);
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

      expect(minUpperNorm, `${fixture.label} upper-arm/torso`).toBeGreaterThanOrEqual(0.5);
      expect(minElbowNorm, `${fixture.label} elbow/torso`).toBeGreaterThanOrEqual(0.58);
      expect(minForeNorm, `${fixture.label} forearm/torso`).toBeGreaterThanOrEqual(0.55);
    }
  });

  test("keeps both hands free of 1-frame midpoint whip teleports across interior and cyclic wrap frames on all 4 rigs", async () => {
    const dur = GANGNAM_STYLE_DANCE.data.duration;
    const lastFrame = GANGNAM_STYLE_DANCE.data.frames - 1;
    const mid = new THREE.Vector3();

    for (const fixture of CAST_FIXTURES) {
      const person = await loadCastFixture(fixture.file);
      resetToBindPose(person);
      person.updateMatrixWorld(true);

      const clip = buildFortniteDanceClip(person, GANGNAM_STYLE_DANCE);
      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);

      const handL = person.getObjectByName("mixamorigLeftHand")!;
      const handR = person.getObjectByName("mixamorigRightHand")!;
      const posL: THREE.Vector3[] = [];
      const posR: THREE.Vector3[] = [];

      for (let f = 0; f <= lastFrame; f++) {
        show.at(Math.min(dur, f / 30));
        person.updateMatrixWorld(true);
        posL.push(handL.getWorldPosition(new THREE.Vector3()));
        posR.push(handR.getWorldPosition(new THREE.Vector3()));
      }

      for (const [label, positions] of [
        ["LeftHand", posL],
        ["RightHand", posR],
      ] as const) {
        let maxMidDev = 0;
        let maxMidDevInfo = "";
        for (let f = 0; f < lastFrame; f++) {
          const prev = f === 0 ? positions[lastFrame - 1]! : positions[f - 1]!;
          const next = positions[f + 1]!;
          mid.addVectors(prev, next).multiplyScalar(0.5);
          const dev = positions[f]!.distanceTo(mid);
          if (dev > maxMidDev) {
            maxMidDev = dev;
            maxMidDevInfo = `${label}@f${f}(${(f / 30).toFixed(2)}s)`;
          }
        }
        expect(maxMidDev, `${fixture.label} ${maxMidDevInfo} midDev`).toBeLessThanOrEqual(0.085);
      }
    }
  });
});
