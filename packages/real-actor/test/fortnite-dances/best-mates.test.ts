import { expect, test } from "bun:test";
import * as THREE from "three";

import { buildFortniteDanceClip } from "../../src/fortnite-dances";
import { BEST_MATES_DANCE, bestMatesFace } from "../../src/fortnite-dances/dances/best-mates";
import { relativePos } from "../../src/fortnite-dances/hands";
import { computeTorsoFrame } from "../../src/fortnite-dances/solvers";
import { perform } from "../../src/perform";
import { CAST_FIXTURES, describeFortniteDance, loadCastFixture } from "./_harness";

describeFortniteDance(BEST_MATES_DANCE, {
  minTorsoDist: 0.14,
  minKneeDist: 0.185,
  minShinDist: 0.105,
  maxHeadPitchUpDeg: 18,
  expectClavicleDelta: true,
  expectGroundDelta: true,
});

function countCyclicPeaks(values: number[], threshold: number): number[] {
  const n = values.length;
  const peaks: number[] = [];
  for (let i = 0; i < n; i++) {
    const prev = values[(i - 1 + n) % n]!;
    const cur = values[i]!;
    const next = values[(i + 1) % n]!;
    if (cur >= threshold && cur >= prev && cur > next) peaks.push(i);
  }
  return peaks;
}

test("real-actor/fortnite-dances/best-mates matches 1x 108-109 BPM cadence, closed seam, grounding, full-arm clearance, and grin across all 4 rigs", async () => {
  const dur = BEST_MATES_DANCE.data.duration;
  expect(dur).toBeGreaterThanOrEqual(2.14);
  expect(dur).toBeLessThanOrEqual(2.26);

  let maxSmile = 0;
  let maxJaw = 0;
  for (let i = 0; i < 66; i++) {
    const face = bestMatesFace((i / 66) * dur);
    maxSmile = Math.max(maxSmile, face.mouthSmileLeft ?? 0, face.mouthSmileRight ?? 0);
    maxJaw = Math.max(maxJaw, face.jawOpen ?? 0);
  }
  expect(maxSmile, "bestMatesFace ecstatic grin").toBeGreaterThanOrEqual(0.88);
  expect(maxJaw, "bestMatesFace open grin jaw").toBeGreaterThanOrEqual(0.32);

  const cam = new THREE.PerspectiveCamera(42, 9 / 16, 0.05, 500);
  cam.position.set(-0.08, 1.12, 5.45);
  cam.lookAt(-0.04, 0.95, 0);
  cam.updateMatrixWorld(true);

  const totalFrames = Math.round(dur * 30);
  const proj = new THREE.Vector3();

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    const clip = buildFortniteDanceClip(person, BEST_MATES_DANCE);
    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);
    const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

    let minThighHandDist = Infinity;
    let minHeadHandDist = Infinity;
    let minUpperNorm = Infinity;
    let minElbowNorm = Infinity;
    let minForeNorm = Infinity;
    let maxHipsX = 0;
    let maxToeY = 0;
    let maxSupportToeY = 0;
    let maxNdcX = 0;
    const leftToeYs: number[] = [];
    const rightToeYs: number[] = [];

    for (let f = 0; f < totalFrames; f++) {
      const t = Math.min(dur - 1e-4, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);

      const torso = computeTorsoFrame(person)!;
      const shSpan = relativePos(person, person.getObjectByName("mixamorigLeftArm")!).distanceTo(
        relativePos(person, person.getObjectByName("mixamorigRightArm")!),
      );
      const spineSeg = new THREE.Line3(torso.hips, torso.spine2);

      const yL = wp("mixamorigLeftToeBase").y;
      const yR = wp("mixamorigRightToeBase").y;
      leftToeYs.push(yL);
      rightToeYs.push(yR);

      maxHipsX = Math.max(maxHipsX, Math.abs(wp("mixamorigHips").x));
      maxToeY = Math.max(maxToeY, yL, yR);
      maxSupportToeY = Math.max(maxSupportToeY, Math.min(yL, yR));

      const thighL = new THREE.Line3(wp("mixamorigLeftUpLeg"), wp("mixamorigLeftLeg"));
      const thighR = new THREE.Line3(wp("mixamorigRightUpLeg"), wp("mixamorigRightLeg"));
      const headPt = wp("mixamorigHead");

      for (const side of ["Left", "Right"] as const) {
        const pArm = relativePos(person, person.getObjectByName(`mixamorig${side}Arm`)!);
        const pEl = relativePos(person, person.getObjectByName(`mixamorig${side}ForeArm`)!);
        const pHa = relativePos(person, person.getObjectByName(`mixamorig${side}Hand`)!);
        const normAt = (pt: THREE.Vector3) => {
          const c = spineSeg.closestPointToPoint(pt, true, new THREE.Vector3());
          const d = pt.clone().sub(c);
          return Math.hypot(d.dot(torso.left) / shSpan, d.dot(torso.fwd) / shSpan);
        };
        minUpperNorm = Math.min(
          minUpperNorm,
          normAt(pArm.clone().lerp(pEl, 0.5)),
          normAt(pArm.clone().lerp(pEl, 0.75)),
        );
        minElbowNorm = Math.min(minElbowNorm, normAt(pEl));
        minForeNorm = Math.min(
          minForeNorm,
          normAt(pEl.clone().lerp(pHa, 0.25)),
          normAt(pEl.clone().lerp(pHa, 0.55)),
          normAt(pEl.clone().lerp(pHa, 0.78)),
        );

        for (const part of ["Hand", "HandIndex2", "HandMiddle2", "HandPinky2"]) {
          const p = wp(`mixamorig${side}${part}`);
          minHeadHandDist = Math.min(minHeadHandDist, p.distanceTo(headPt));
          for (const seg of [thighL, thighR]) {
            const d = p.distanceTo(seg.closestPointToPoint(p, true, new THREE.Vector3()));
            if (d < minThighHandDist) minThighHandDist = d;
          }
        }
      }

      person.traverse((o) => {
        if ((o as THREE.Bone).isBone) {
          o.getWorldPosition(proj).project(cam);
          maxNdcX = Math.max(maxNdcX, Math.abs(proj.x));
        }
      });
    }

    const leftPeaks = countCyclicPeaks(leftToeYs, 0.22);
    const rightPeaks = countCyclicPeaks(rightToeYs, 0.22);
    const cyclesPerSec = leftPeaks.length / dur;

    let maxQuatSeamRad = 0;
    let maxStepDeg = 0;
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    for (const track of clip.tracks) {
      if (!track.name.endsWith(".quaternion")) continue;
      const n = track.times.length;
      for (let i = 1; i < n; i++) {
        qa.fromArray(track.values, (i - 1) * 4);
        qb.fromArray(track.values, i * 4);
        const deg = 2 * Math.acos(Math.min(1, Math.abs(qa.dot(qb)))) * (180 / Math.PI);
        if (deg > maxStepDeg) maxStepDeg = deg;
      }
      qa.fromArray(track.values, 0);
      qb.fromArray(track.values, (n - 1) * 4);
      const seamRad = 2 * Math.acos(Math.min(1, Math.abs(qa.dot(qb))));
      if (seamRad > maxQuatSeamRad) maxQuatSeamRad = seamRad;
    }

    show.at(0);
    person.updateMatrixWorld(true);
    const h0 = relativePos(person, person.getObjectByName("mixamorigHips")!);
    const lh0 = relativePos(person, person.getObjectByName("mixamorigLeftHand")!);
    const rh0 = relativePos(person, person.getObjectByName("mixamorigRightHand")!);
    show.at(dur - 1e-4);
    person.updateMatrixWorld(true);
    const hN = relativePos(person, person.getObjectByName("mixamorigHips")!);
    const lhN = relativePos(person, person.getObjectByName("mixamorigLeftHand")!);
    const rhN = relativePos(person, person.getObjectByName("mixamorigRightHand")!);
    const hipsSeam = h0.distanceTo(hN);
    const handSeam = Math.max(lh0.distanceTo(lhN), rh0.distanceTo(rhN));

    expect(leftPeaks.length, `${fixture.label} 4 left high-knee peaks`).toBe(4);
    expect(rightPeaks.length, `${fixture.label} 4 right high-knee peaks`).toBe(4);
    expect(cyclesPerSec, `${fixture.label} ~1.8 cycles/s cadence`).toBeGreaterThanOrEqual(1.7);
    expect(cyclesPerSec, `${fixture.label} ~1.8 cycles/s cadence`).toBeLessThanOrEqual(1.95);
    expect(maxQuatSeamRad, `${fixture.label} quat loop seam < 0.02 rad`).toBeLessThan(0.02);
    expect(hipsSeam, `${fixture.label} hips loop seam < 5mm`).toBeLessThan(0.005);
    expect(handSeam, `${fixture.label} hand loop seam < 5mm`).toBeLessThan(0.005);
    expect(maxStepDeg, `${fixture.label} max bone step < 48 deg`).toBeLessThan(48);
    expect(minUpperNorm, `${fixture.label} upper-arm torso clearance`).toBeGreaterThanOrEqual(0.5);
    expect(minElbowNorm, `${fixture.label} elbow torso clearance`).toBeGreaterThanOrEqual(0.6);
    expect(minForeNorm, `${fixture.label} forearm torso clearance`).toBeGreaterThanOrEqual(0.6);
    expect(minThighHandDist, `${fixture.label} hand-to-thigh clearance`).toBeGreaterThanOrEqual(
      0.13,
    );
    expect(minHeadHandDist, `${fixture.label} hand-to-head clearance`).toBeGreaterThanOrEqual(0.25);
    expect(maxHipsX, `${fixture.label} centered hips X`).toBeLessThanOrEqual(0.15);
    expect(maxSupportToeY, `${fixture.label} grounded standing foot`).toBeLessThanOrEqual(0.08);
    expect(maxToeY, `${fixture.label} realistic kick height`).toBeGreaterThanOrEqual(0.25);
    expect(maxToeY, `${fixture.label} realistic kick height`).toBeLessThanOrEqual(0.5);
    expect(maxNdcX, `${fixture.label} 9:16 NDC framing`).toBeLessThanOrEqual(0.85);
  }
});
