import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { buildFortniteDanceClip, computeTorsoFrame, relativePos } from "../../src/fortnite-dances";
import { FLOSS_DANCE, flossFace } from "../../src/fortnite-dances/dances/floss";
import { perform } from "../../src/perform";
import { CAST_FIXTURES, describeFortniteDance, loadCastFixture, segmentSegmentDist } from "./_harness";

describeFortniteDance(FLOSS_DANCE, {
  minTorsoDist: 0.15,
  minKneeDist: 0.22,
  minShinDist: 0.2,
  maxHeadPitchUpDeg: 14,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
});

describe("real-actor/fortnite-dances/floss extra clearances", () => {
  test("maintains centered hips, grounded feet, seamless loop, and hand-to-thigh clearance", async () => {
    const dur = FLOSS_DANCE.data.duration;
    expect(dur).toBeGreaterThanOrEqual(1.55);
    expect(dur).toBeLessThanOrEqual(1.65);

    for (const fixture of CAST_FIXTURES) {
      const person = await loadCastFixture(fixture.file);
      const clip = buildFortniteDanceClip(person, FLOSS_DANCE);
      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);
      const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

      let maxAbsHipsX = 0;
      let maxToeY = 0;
      let minHandThigh = Infinity;
      const frames = Math.round(dur * 30);
      for (let f = 0; f <= frames; f++) {
        show.at(Math.min(dur - 1e-4, f / 30));
        person.updateMatrixWorld(true);
        maxAbsHipsX = Math.max(maxAbsHipsX, Math.abs(wp("mixamorigHips").x));
        maxToeY = Math.max(maxToeY, wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);
        for (const hSide of ["Left", "Right"] as const) {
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
      }
      expect(maxAbsHipsX, `${fixture.label} hipsX`).toBeLessThanOrEqual(0.25);
      expect(maxToeY, `${fixture.label} grounded toes`).toBeLessThanOrEqual(0.12);
      expect(minHandThigh, `${fixture.label} hand-thigh`).toBeGreaterThanOrEqual(0.11);

      for (const track of clip.tracks) {
        if (track.name.endsWith(".quaternion")) {
          const n = track.values.length / 4;
          const q0 = new THREE.Quaternion().fromArray(track.values, 0);
          const qN = new THREE.Quaternion().fromArray(track.values, (n - 1) * 4);
          expect(q0.angleTo(qN), `${fixture.label} ${track.name} seam`).toBeLessThan(0.01);
        } else if (track.name.endsWith(".position")) {
          const n = track.values.length / 3;
          const p0 = new THREE.Vector3().fromArray(track.values, 0);
          const pN = new THREE.Vector3().fromArray(track.values, (n - 1) * 3);
          expect(p0.distanceTo(pN), `${fixture.label} ${track.name} seam`).toBeLessThan(0.005);
        }
      }
    }
  });

  test("keeps upper arm, elbow, and full forearm outside torso front and back across all cast rigs", async () => {
    const dur = FLOSS_DANCE.data.duration;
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
      const clip = buildFortniteDanceClip(person, FLOSS_DANCE);
      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);

      let minUpperNorm = Infinity;
      let minElbowNorm = Infinity;
      let minForeNorm = Infinity;
      let minFrontArmFwd = Infinity;
      let minBackHandDist = Infinity;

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
            const d = pt.distanceTo(closest);
            if (d / shSpan < minUpperNorm) minUpperNorm = d / shSpan;
            const dSide = off.subVectors(pt, closest).dot(torso.left);
            const dFwd = off.dot(torso.fwd);
            if (dFwd > 0.02 && Math.abs(dSide) < shSpan * 0.35) {
              if (dFwd / shSpan < minFrontArmFwd) minFrontArmFwd = dFwd / shSpan;
            }
          }

          {
            const yRel = off.subVectors(pEl, torso.hips).dot(torso.up);
            if (yRel >= -0.1 && yRel <= torsoH + 0.1) {
              torsoAxis.closestPointToPoint(pEl, true, closest);
              const d = pEl.distanceTo(closest);
              if (d / shSpan < minElbowNorm) minElbowNorm = d / shSpan;
            }
          }

          for (const frac of [0.25, 0.5, 0.75, 1.0]) {
            pt.copy(pEl).lerp(pHa, frac);
            const yRel = off.subVectors(pt, torso.hips).dot(torso.up);
            if (yRel < -0.12 || yRel > torsoH + 0.1) continue;
            torsoAxis.closestPointToPoint(pt, true, closest);
            const d = pt.distanceTo(closest);
            if (d / shSpan < minForeNorm) minForeNorm = d / shSpan;
            const dFwd = off.subVectors(pt, closest).dot(torso.fwd);
            if (frac === 1.0 && dFwd < -0.05 && d < minBackHandDist) {
              minBackHandDist = d;
            }
          }
        }
      }

      expect(minUpperNorm, `${fixture.label} upper-arm/torso`).toBeGreaterThanOrEqual(0.45);
      expect(minElbowNorm, `${fixture.label} elbow/torso`).toBeGreaterThanOrEqual(0.48);
      expect(minForeNorm, `${fixture.label} forearm/torso`).toBeGreaterThanOrEqual(0.47);
      expect(minFrontArmFwd, `${fixture.label} front-chest upper-arm fwd`).toBeGreaterThanOrEqual(
        0.38,
      );
      expect(minBackHandDist, `${fixture.label} behind-back hand clearance`).toBeGreaterThanOrEqual(
        0.16,
      );
    }
  });

  test("keeps flossFace authentically deadpan", () => {
    const dur = FLOSS_DANCE.data.duration;
    for (let i = 0; i <= 16; i++) {
      const w = flossFace((dur * i) / 16);
      expect(w.mouthSmileLeft ?? 0).toBeLessThanOrEqual(0.22);
      expect(w.mouthSmileRight ?? 0).toBeLessThanOrEqual(0.22);
    }
  });
});

