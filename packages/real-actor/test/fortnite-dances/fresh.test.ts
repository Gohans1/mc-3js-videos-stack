import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { buildFortniteDanceClip, computeTorsoFrame, relativePos } from "../../src/fortnite-dances";
import { FRESH_DANCE } from "../../src/fortnite-dances/dances/fresh";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  detectRotationalPops,
  loadCastFixture,
} from "./_harness";

const FINGER_TRACK_RE = /Hand(Thumb|Index|Middle|Ring|Pinky)/i;

const DISTAL_HAND_SUFFIXES = [
  "",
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

const SKULL_THIGH_SUFFIXES = [
  "",
  "Thumb2",
  "Thumb3",
  "Index2",
  "Index3",
  "Middle2",
  "Middle3",
  "Ring3",
  "Pinky3",
] as const;

function exactSegmentDist(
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

describeFortniteDance(FRESH_DANCE, {
  minTorsoDist: 0.14,
  minKneeDist: 0.185,
  minShinDist: 0.11,
  maxHeadPitchUpDeg: 18,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
  expectGroundDelta: true,
});

describe("real-actor/fortnite-dances/fresh skull, thigh, cross-arm, seam, and bounds", () => {
  test("keeps hands and distal fingertips clear of skull, thighs, opposite forearm, and opposite hand on every frame across all 4 rigs", async () => {
    const dur = FRESH_DANCE.data.duration;
    const totalFrames = Math.round(dur * 30);
    const closest = new THREE.Vector3();

    for (const fixture of CAST_FIXTURES) {
      const person = await loadCastFixture(fixture.file);
      const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
      const wq = (n: string) =>
        person.getObjectByName(n)!.getWorldQuaternion(new THREE.Quaternion());
      person.updateMatrixWorld(true);
      const restHeadQInv = wq("mixamorigHead").invert();

      const clip = buildFortniteDanceClip(person, FRESH_DANCE);
      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);

      let minSkullDist = Infinity;
      let minSkullInfo = "";
      let minHandThighDist = Infinity;
      let minThighInfo = "";
      let minForeForeDist = Infinity;
      let minForeForeInfo = "";
      let minHandOppForeDist = Infinity;
      let minHandOppForeInfo = "";
      let minHandHandDist = Infinity;
      let minHandHandInfo = "";
      let minHeadPitchDeg = Infinity;
      let maxAbsHipsX = 0;
      let maxToeY = -Infinity;

      for (let f = 0; f <= totalFrames; f++) {
        const t = Math.min(dur, f / 30);
        show.at(t);
        person.updateMatrixWorld(true);

        const hipsX = Math.abs(wp("mixamorigHips").x);
        if (hipsX > maxAbsHipsX) maxAbsHipsX = hipsX;
        const toeY = Math.min(wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);
        if (toeY > maxToeY) maxToeY = toeY;

        const headFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(
          wq("mixamorigHead").multiply(restHeadQInv),
        );
        const pitchDeg = THREE.MathUtils.radToDeg(
          Math.asin(THREE.MathUtils.clamp(headFwd.y, -1, 1)),
        );
        if (pitchDeg < minHeadPitchDeg) minHeadPitchDeg = pitchDeg;

        const headBase = wp("mixamorigHead");
        const headUp = headBase.clone().sub(wp("mixamorigSpine2")).normalize();
        const skullSeg = new THREE.Line3(headBase, headBase.clone().addScaledVector(headUp, 0.14));
        const thighSegs = [
          new THREE.Line3(wp("mixamorigLeftUpLeg"), wp("mixamorigLeftLeg")),
          new THREE.Line3(wp("mixamorigRightUpLeg"), wp("mixamorigRightLeg")),
        ];

        for (const s of ["Left", "Right"] as const) {
          for (const suffix of SKULL_THIGH_SUFFIXES) {
            const bn = `mixamorig${s}Hand${suffix}`;
            const obj = person.getObjectByName(bn);
            if (!obj) continue;
            const pt = obj.getWorldPosition(new THREE.Vector3());
            const dSkull = pt.distanceTo(skullSeg.closestPointToPoint(pt, true, closest));
            if (dSkull < minSkullDist) {
              minSkullDist = dSkull;
              minSkullInfo = `${bn}@f${f}`;
            }
            for (const thighSeg of thighSegs) {
              const dThigh = pt.distanceTo(thighSeg.closestPointToPoint(pt, true, closest));
              if (dThigh < minHandThighDist) {
                minHandThighDist = dThigh;
                minThighInfo = `${bn}@f${f}`;
              }
            }
          }
        }

        const pElL = wp("mixamorigLeftForeArm");
        const pHaL = wp("mixamorigLeftHand");
        const pElR = wp("mixamorigRightForeArm");
        const pHaR = wp("mixamorigRightHand");
        const dFore = exactSegmentDist(pElL, pHaL, pElR, pHaR);
        if (dFore < minForeForeDist) {
          minForeForeDist = dFore;
          minForeForeInfo = `f${f}`;
        }

        const segForeL = new THREE.Line3(pElL, pHaL);
        const segForeR = new THREE.Line3(pElR, pHaR);
        const ptsL: { name: string; p: THREE.Vector3 }[] = [];
        const ptsR: { name: string; p: THREE.Vector3 }[] = [];
        for (const suffix of DISTAL_HAND_SUFFIXES) {
          const bL = person.getObjectByName(`mixamorigLeftHand${suffix}`);
          if (bL) {
            const p = bL.getWorldPosition(new THREE.Vector3());
            ptsL.push({ name: `LHand${suffix}`, p });
            const dOpp = p.distanceTo(segForeR.closestPointToPoint(p, true, closest));
            if (dOpp < minHandOppForeDist) {
              minHandOppForeDist = dOpp;
              minHandOppForeInfo = `LHand${suffix}->RFore@f${f}`;
            }
          }
          const bR = person.getObjectByName(`mixamorigRightHand${suffix}`);
          if (bR) {
            const p = bR.getWorldPosition(new THREE.Vector3());
            ptsR.push({ name: `RHand${suffix}`, p });
            const dOpp = p.distanceTo(segForeL.closestPointToPoint(p, true, closest));
            if (dOpp < minHandOppForeDist) {
              minHandOppForeDist = dOpp;
              minHandOppForeInfo = `RHand${suffix}->LFore@f${f}`;
            }
          }
        }

        for (const a of ptsL) {
          for (const b of ptsR) {
            const d = a.p.distanceTo(b.p);
            if (d < minHandHandDist) {
              minHandHandDist = d;
              minHandHandInfo = `${a.name}<->${b.name}@f${f}`;
            }
          }
        }
      }

      expect(minSkullDist, `${fixture.label} min skull (${minSkullInfo})`).toBeGreaterThanOrEqual(
        0.12,
      );
      expect(
        minHandThighDist,
        `${fixture.label} min hand-thigh (${minThighInfo})`,
      ).toBeGreaterThanOrEqual(0.115);
      expect(
        minForeForeDist,
        `${fixture.label} min LFore<->RFore (${minForeForeInfo})`,
      ).toBeGreaterThanOrEqual(0.065);
      expect(
        minHandOppForeDist,
        `${fixture.label} min hand/finger->oppFore (${minHandOppForeInfo})`,
      ).toBeGreaterThanOrEqual(0.052);
      expect(
        minHandHandDist,
        `${fixture.label} min hand/finger<->hand/finger (${minHandHandInfo})`,
      ).toBeGreaterThanOrEqual(0.045);
      expect(minHeadPitchDeg, `${fixture.label} head down-pitch`).toBeGreaterThanOrEqual(-25);
      expect(maxAbsHipsX, `${fixture.label} max |hipsX|`).toBeLessThanOrEqual(0.3);
      expect(maxToeY, `${fixture.label} maxToeY`).toBeLessThanOrEqual(0.15);
    }
  });

  test("enforces full-arm torso clearance on every frame, smooth joint steps, 0 pops, and exact cyclic loop seam across all 4 rigs", async () => {
    const dur = FRESH_DANCE.data.duration;
    const frames = Math.round(dur * 30);
    const pt = new THREE.Vector3();
    const closest = new THREE.Vector3();
    const off = new THREE.Vector3();
    const pelvisLow = new THREE.Vector3();
    const torsoAxis = new THREE.Line3();

    for (const fixture of CAST_FIXTURES) {
      const person = await loadCastFixture(fixture.file);
      person.updateMatrixWorld(true);
      const shSpan = relativePos(person, person.getObjectByName("mixamorigLeftArm")!).distanceTo(
        relativePos(person, person.getObjectByName("mixamorigRightArm")!),
      );
      const clip = buildFortniteDanceClip(person, FRESH_DANCE);

      const pops = detectRotationalPops(clip);
      expect(pops, `${fixture.label} 0 rotational pops`).toEqual([]);

      for (const track of clip.tracks) {
        if (!track.name.endsWith(".quaternion") || FINGER_TRACK_RE.test(track.name)) {
          continue;
        }
        const n = track.values.length / 4;
        for (let f = 1; f < n; f++) {
          const qa = new THREE.Quaternion().fromArray(track.values, (f - 1) * 4);
          const qb = new THREE.Quaternion().fromArray(track.values, f * 4);
          expect(
            THREE.MathUtils.radToDeg(qa.angleTo(qb)),
            `${fixture.label} ${track.name} f${f}`,
          ).toBeLessThan(48);
        }
        const qFirst = new THREE.Quaternion().fromArray(track.values, 0);
        const qLast = new THREE.Quaternion().fromArray(track.values, (n - 1) * 4);
        const qPrevLast = new THREE.Quaternion().fromArray(track.values, (n - 2) * 4);
        expect(
          THREE.MathUtils.radToDeg(qFirst.angleTo(qLast)),
          `${fixture.label} ${track.name} seam f0==fLast`,
        ).toBeLessThan(1);
        expect(
          THREE.MathUtils.radToDeg(qPrevLast.angleTo(qFirst)),
          `${fixture.label} ${track.name} wrap step`,
        ).toBeLessThan(48);
      }

      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);

      show.at(0);
      person.updateMatrixWorld(true);
      const hipsStart = person.getObjectByName("mixamorigHips")!.getWorldPosition(new THREE.Vector3());
      show.at(dur);
      person.updateMatrixWorld(true);
      const hipsEnd = person.getObjectByName("mixamorigHips")!.getWorldPosition(new THREE.Vector3());
      expect(hipsStart.distanceTo(hipsEnd), `${fixture.label} hips loop seam`).toBeLessThan(0.005);

      let minUpperNorm = Infinity;
      let minElbowNorm = Infinity;
      let minForeNorm = Infinity;

      for (let f = 0; f <= frames; f++) {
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

      expect(minUpperNorm, `${fixture.label} upper-arm/torso`).toBeGreaterThanOrEqual(0.45);
      expect(minElbowNorm, `${fixture.label} elbow/torso`).toBeGreaterThanOrEqual(0.47);
      expect(minForeNorm, `${fixture.label} forearm/torso`).toBeGreaterThanOrEqual(0.48);
    }
  });
});
