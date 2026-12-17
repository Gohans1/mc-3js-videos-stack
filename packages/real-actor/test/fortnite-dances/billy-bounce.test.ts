import { expect, test } from "bun:test";

import * as THREE from "three";

import { buildFortniteDanceClip, computeTorsoFrame, relativePos } from "../../src/fortnite-dances";
import { BILLY_BOUNCE_DANCE } from "../../src/fortnite-dances/dances/billy-bounce";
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
  "Thumb2",
  "Thumb3",
  "Index2",
  "Index3",
  "Middle2",
  "Middle3",
  "Ring2",
  "Ring3",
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
  const c1 = p1.clone().addScaledVector(d1, s);
  const c2 = p2.clone().addScaledVector(d2, t);
  return c1.distanceTo(c2);
}

describeFortniteDance(BILLY_BOUNCE_DANCE, {
  minTorsoDist: 0.135,
  minKneeDist: 0.175,
  minShinDist: 0.1,
  maxHeadPitchUpDeg: 22,
  expectAntiClipDelta: true,
});

test("billy-bounce clears thighs, wrists/fingertips, clamps humerus twist, stays centered/grounded, and loops cleanly across all 4 rigs", async () => {
  const dur = BILLY_BOUNCE_DANCE.data.duration;
  const nFrames = BILLY_BOUNCE_DANCE.data.frames;
  const lastFrame = nFrames - 1;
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

    const clip = buildFortniteDanceClip(person, BILLY_BOUNCE_DANCE);
    expect(detectRotationalPops(clip), `${fixture.label} pops`).toEqual([]);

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

    expect(seamHipsDist, `${fixture.label} hips loop seam < 5mm`).toBeLessThan(0.005);
    expect(seamMaxQuatDeg, `${fixture.label} bone quat loop seam < 1 deg`).toBeLessThan(1.0);
    expect(maxWrapStepDeg, `${fixture.label} cyclic wrap step < 45 deg`).toBeLessThan(45);
    expect(maxStepDeg, `${fixture.label} max joint step <= 45 deg`).toBeLessThanOrEqual(45);

    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);
    const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
    const wq = (n: string) => person.getObjectByName(n)!.getWorldQuaternion(new THREE.Quaternion());

    let minToeY = Infinity;
    let maxToeY = -Infinity;
    let minHandThigh = Infinity;
    let minHandThighInfo = "";
    let minForeWrist = Infinity;
    let minForeWristInfo = "";
    let minTipOppFore = Infinity;
    let minTipOppForeInfo = "";
    let minTipOppTip = Infinity;
    let minTipOppTipInfo = "";
    let maxArmTwistDeg = 0;
    let maxArmTwistInfo = "";
    let maxAbsHipsX = 0;
    let minHeadPitchDeg = 90;
    let minCrossRHandLeftDot = Infinity;
    let minCrossRHandLeftInfo = "";
    let peakCrossRHandLeftDot = -Infinity;
    const lHandPos: THREE.Vector3[] = [];
    const rHandPos: THREE.Vector3[] = [];

    for (let f = 0; f <= lastFrame; f++) {
      const t = Math.min(dur, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);

      const lowToe = Math.min(wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);
      if (lowToe < minToeY) minToeY = lowToe;
      if (lowToe > maxToeY) maxToeY = lowToe;
      maxAbsHipsX = Math.max(maxAbsHipsX, Math.abs(wp("mixamorigHips").x));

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

      const lEl = wp("mixamorigLeftForeArm");
      const lHa = wp("mixamorigLeftHand");
      const rEl = wp("mixamorigRightForeArm");
      const rHa = wp("mixamorigRightHand");
      lHandPos.push(lHa);
      rHandPos.push(rHa);

      if (t >= 8.35 && t <= 8.68) {
        const torsoCross = computeTorsoFrame(person)!;
        const rHandLeftDot = relativePos(person, person.getObjectByName("mixamorigRightHand")!)
          .sub(torsoCross.spine2)
          .dot(torsoCross.left);
        if (rHandLeftDot < minCrossRHandLeftDot) {
          minCrossRHandLeftDot = rHandLeftDot;
          minCrossRHandLeftInfo = `f${f}(${t.toFixed(2)}s)`;
        }
        if (f === 255) peakCrossRHandLeftDot = rHandLeftDot;
      }

      const dFore = exactSegSegDist(lEl, lHa, rEl, rHa);
      if (dFore < minForeWrist) {
        minForeWrist = dFore;
        minForeWristInfo = `f${f}(${t.toFixed(2)}s)`;
      }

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

      for (const [labelL, pL] of tipsL) {
        const dOpp = pL.distanceTo(segR.closestPointToPoint(pL, true, closest));
        if (dOpp < minTipOppFore) {
          minTipOppFore = dOpp;
          minTipOppForeInfo = `${labelL}-RFore@f${f}(${t.toFixed(2)}s)`;
        }
      }
      for (const [labelR, pR] of tipsR) {
        const dOpp = pR.distanceTo(segL.closestPointToPoint(pR, true, closest));
        if (dOpp < minTipOppFore) {
          minTipOppFore = dOpp;
          minTipOppForeInfo = `${labelR}-LFore@f${f}(${t.toFixed(2)}s)`;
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

      const thighSegs = [
        new THREE.Line3(wp("mixamorigLeftUpLeg"), wp("mixamorigLeftLeg")),
        new THREE.Line3(wp("mixamorigRightUpLeg"), wp("mixamorigRightLeg")),
      ];
      for (const [side, elPos, haPos, tips] of [
        ["Left", lEl, lHa, tipsL],
        ["Right", rEl, rHa, tipsR],
      ] as const) {
        for (const seg of thighSegs) {
          const dForeThigh = exactSegSegDist(elPos, haPos, seg.start, seg.end);
          if (dForeThigh < minHandThigh) {
            minHandThigh = dForeThigh;
            minHandThighInfo = `${side}Fore@f${f}(${t.toFixed(2)}s)`;
          }
          for (const [label, pt] of tips) {
            const dPt = pt.distanceTo(seg.closestPointToPoint(pt, true, closest));
            if (dPt < minHandThigh) {
              minHandThigh = dPt;
              minHandThighInfo = `${label}@f${f}(${t.toFixed(2)}s)`;
            }
          }
        }
      }

      const hf = new THREE.Vector3(0, 0, 1).applyQuaternion(
        wq("mixamorigHead").multiply(bindHeadQInv),
      );
      const pitchDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(hf.y, -1, 1)));
      if (pitchDeg < minHeadPitchDeg) minHeadPitchDeg = pitchDeg;
    }

    let maxHandMidDev = 0;
    let maxHandMidDevInfo = "";
    let maxFocusHandMidDev = 0;
    let maxFocusHandMidDevInfo = "";
    const midPt = new THREE.Vector3();
    for (const [sideLabel, arr] of [
      ["LHand", lHandPos],
      ["RHand", rHandPos],
    ] as const) {
      const period = arr.length - 1;
      for (let f = 0; f < period; f++) {
        const prev = arr[(f - 1 + period) % period]!;
        const cur = arr[f]!;
        const next = arr[(f + 1) % period]!;
        midPt.copy(prev).add(next).multiplyScalar(0.5);
        const dev = cur.distanceTo(midPt);
        if (dev > maxHandMidDev) {
          maxHandMidDev = dev;
          maxHandMidDevInfo = `${sideLabel}@f${f}(${(f / 30).toFixed(2)}s)`;
        }
        const ft = f / 30;
        const inFocus =
          (sideLabel === "RHand" && ft >= 2.65 && ft <= 3.0) ||
          (ft >= 8.3 && ft <= 8.75);
        if (inFocus && dev > maxFocusHandMidDev) {
          maxFocusHandMidDev = dev;
          maxFocusHandMidDevInfo = `${sideLabel}@f${f}(${ft.toFixed(2)}s)`;
        }
      }
    }

    expect(minToeY, `${fixture.label} grounded toe`).toBeLessThanOrEqual(0.06);
    expect(maxToeY, `${fixture.label} hop height`).toBeLessThanOrEqual(0.35);
    expect(
      maxArmTwistDeg,
      `${fixture.label} humerus axial twist (${maxArmTwistInfo})`,
    ).toBeLessThanOrEqual(75);
    expect(
      minForeWrist,
      `${fixture.label} opposite ForeArm->Hand (${minForeWristInfo})`,
    ).toBeGreaterThanOrEqual(0.075);
    expect(
      minTipOppFore,
      `${fixture.label} hand/tips vs opposite forearm (${minTipOppForeInfo})`,
    ).toBeGreaterThanOrEqual(0.055);
    expect(
      minTipOppTip,
      `${fixture.label} hand/tips vs opposite hand/tips (${minTipOppTipInfo})`,
    ).toBeGreaterThanOrEqual(0.055);
    expect(
      minHandThigh,
      `${fixture.label} hand/tips-thigh (${minHandThighInfo})`,
    ).toBeGreaterThanOrEqual(0.11);
    expect(
      maxFocusHandMidDev,
      `${fixture.label} swing/cross world-space hand midpoint spike (${maxFocusHandMidDevInfo})`,
    ).toBeLessThanOrEqual(0.055);
    expect(
      maxHandMidDev,
      `${fixture.label} global world-space hand midpoint spike (${maxHandMidDevInfo})`,
    ).toBeLessThanOrEqual(0.105);
    expect(
      minCrossRHandLeftDot,
      `${fixture.label} right hand stays crossed across chest (${minCrossRHandLeftInfo})`,
    ).toBeGreaterThanOrEqual(-0.09);
    expect(
      peakCrossRHandLeftDot,
      `${fixture.label} right hand crosses chest midline at peak f255`,
    ).toBeGreaterThanOrEqual(0.0);
    expect(maxAbsHipsX, `${fixture.label} centered hipsX`).toBeLessThanOrEqual(0.2);
    expect(minHeadPitchDeg, `${fixture.label} head down pitch`).toBeGreaterThanOrEqual(-35);
  }
}, { timeout: 15000 });
