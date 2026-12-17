import { expect, test } from "bun:test";
import * as THREE from "three";

import { buildFortniteDanceClip } from "../../src/fortnite-dances";
import { SCENARIO_DANCE } from "../../src/fortnite-dances/dances/scenario";
import { relativePos, relativeQuat } from "../../src/fortnite-dances/hands";
import { computeTorsoFrame } from "../../src/fortnite-dances/solvers";
import { perform } from "../../src/perform";
import {
  CAST_FIXTURES,
  describeFortniteDance,
  loadCastFixture,
  segmentSegmentDist,
} from "./_harness";

describeFortniteDance(SCENARIO_DANCE, {
  minTorsoDist: 0.14,
  minKneeDist: 0.18,
  minShinDist: 0.105,
  maxHeadPitchUpDeg: 18,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
});

test("scenario keeps upright camera-facing head, seamless 118 BPM loop, full-arm/thigh/forearm clearance, and zero pops across all 4 rigs", async () => {
  const dur = SCENARIO_DANCE.data.duration;
  expect(SCENARIO_DANCE.bpm).toBe(118);
  expect(dur).toBeGreaterThanOrEqual(8.08);
  expect(dur).toBeLessThanOrEqual(8.18);
  const rawQuats = new Int16Array(Buffer.from(SCENARIO_DANCE.data.quatsB64, "base64").buffer);
  const rawBoneCount = SCENARIO_DANCE.data.bones.length;
  let maxRawF0F1Deg = 0;
  for (let b = 0; b < rawBoneCount; b++) {
    const q0 = new THREE.Quaternion(
      rawQuats[b * 4]! / 32767,
      rawQuats[b * 4 + 1]! / 32767,
      rawQuats[b * 4 + 2]! / 32767,
      rawQuats[b * 4 + 3]! / 32767,
    ).normalize();
    const o1 = rawBoneCount * 4 + b * 4;
    const q1 = new THREE.Quaternion(
      rawQuats[o1]! / 32767,
      rawQuats[o1 + 1]! / 32767,
      rawQuats[o1 + 2]! / 32767,
      rawQuats[o1 + 3]! / 32767,
    ).normalize();
    maxRawF0F1Deg = Math.max(maxRawF0F1Deg, THREE.MathUtils.radToDeg(q0.angleTo(q1)));
  }
  expect(maxRawF0F1Deg, "raw SCENARIO_DATA f0 != f1 (no duplicate start frame)").toBeGreaterThan(
    0.5,
  );
  const totalFrames = Math.round(dur * 30);

  for (const fixture of CAST_FIXTURES) {
    const person = await loadCastFixture(fixture.file);
    person.updateMatrixWorld(true);
    const headBone = person.getObjectByName("mixamorigHead")!;
    const neckBone = person.getObjectByName("mixamorigNeck")!;
    const qHeadBindInv = relativeQuat(person, headBone).invert();
    const qNeckBindInv = relativeQuat(person, neckBone).invert();

    const clip = buildFortniteDanceClip(person, SCENARIO_DANCE);
    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);
    const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());

    let maxAbsHipsX = 0;
    let maxSupportToeY = -Infinity;
    let maxKickToeY = -Infinity;
    let minHandThighDist = Infinity;
    let minForearmThighDist = Infinity;
    let minForearmDist = Infinity;
    let minOppHandTipDist = Infinity;
    let minTipHeadDist = Infinity;
    let minTipThighDist = Infinity;
    let minTipTorsoNorm = Infinity;
    let minHandHeadDist = Infinity;
    let minHeadUpY = Infinity;
    let minNeckUpY = Infinity;
    let minHeadFwdDotTorso = Infinity;
    let f0HeadFwdZ = -1;
    let minUpperNorm = Infinity;
    let minElbowNorm = Infinity;
    let minForeNorm = Infinity;
    let minHipForeRad = Infinity;
    let minHipForeInfo = "";
    let hipSpan = 0.18;

    const tipSuffixes = [
      "Index2",
      "Index3",
      "Middle2",
      "Middle3",
      "Ring2",
      "Ring3",
      "Pinky2",
      "Pinky3",
      "Thumb2",
      "Thumb3",
    ];
    const handPosL: THREE.Vector3[] = [];
    const handPosR: THREE.Vector3[] = [];

    for (let f = 0; f <= totalFrames; f++) {
      const t = Math.min(dur, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);

      const torso = computeTorsoFrame(person)!;
      const shSpan = relativePos(person, person.getObjectByName("mixamorigLeftArm")!).distanceTo(
        relativePos(person, person.getObjectByName("mixamorigRightArm")!),
      );
      hipSpan = relativePos(person, person.getObjectByName("mixamorigLeftUpLeg")!).distanceTo(
        relativePos(person, person.getObjectByName("mixamorigRightUpLeg")!),
      );
      const spineSeg = new THREE.Line3(torso.hips, torso.spine2);
      const hipSeg = new THREE.Line3(
        torso.hips.clone().addScaledVector(torso.up, -0.08),
        torso.hips.clone().addScaledVector(torso.up, 0.08),
      );

      const dHead = relativeQuat(person, headBone).multiply(qHeadBindInv);
      const dNeck = relativeQuat(person, neckBone).multiply(qNeckBindInv);
      const headUp = new THREE.Vector3(0, 1, 0).applyQuaternion(dHead);
      const headFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(dHead);
      const neckUp = new THREE.Vector3(0, 1, 0).applyQuaternion(dNeck);
      if (f === 0) f0HeadFwdZ = headFwd.z;
      if (headUp.y < minHeadUpY) minHeadUpY = headUp.y;
      if (neckUp.y < minNeckUpY) minNeckUpY = neckUp.y;
      const fwdDot = headFwd.dot(torso.fwd);
      if (fwdDot < minHeadFwdDotTorso) minHeadFwdDotTorso = fwdDot;

      const hipsX = Math.abs(wp("mixamorigHips").x);
      if (hipsX > maxAbsHipsX) maxAbsHipsX = hipsX;

      const yL = wp("mixamorigLeftToeBase").y;
      const yR = wp("mixamorigRightToeBase").y;
      const supportY = Math.min(yL, yR);
      const kickY = Math.max(yL, yR);
      if (supportY > maxSupportToeY) maxSupportToeY = supportY;
      if (kickY > maxKickToeY) maxKickToeY = kickY;

      const dFore = segmentSegmentDist(
        wp("mixamorigLeftForeArm"),
        wp("mixamorigLeftHand"),
        wp("mixamorigRightForeArm"),
        wp("mixamorigRightHand"),
      );
      if (dFore < minForearmDist) minForearmDist = dFore;

      handPosL.push(wp("mixamorigLeftHand"));
      handPosR.push(wp("mixamorigRightHand"));

      const leftHandPts = [
        wp("mixamorigLeftHand"),
        ...tipSuffixes
          .map((s) => person.getObjectByName(`mixamorigLeftHand${s}`))
          .filter((b): b is THREE.Object3D => Boolean(b))
          .map((b) => b.getWorldPosition(new THREE.Vector3())),
      ];
      const rightHandPts = [
        wp("mixamorigRightHand"),
        ...tipSuffixes
          .map((s) => person.getObjectByName(`mixamorigRightHand${s}`))
          .filter((b): b is THREE.Object3D => Boolean(b))
          .map((b) => b.getWorldPosition(new THREE.Vector3())),
      ];
      for (const pl of leftHandPts) {
        for (const pr of rightHandPts) {
          const d = pl.distanceTo(pr);
          if (d < minOppHandTipDist) minOppHandTipDist = d;
        }
      }

      const pHead = relativePos(person, headBone);
      for (const side of ["Left", "Right"] as const) {
        const pArm = relativePos(person, person.getObjectByName(`mixamorig${side}Arm`)!);
        const pEl = relativePos(person, person.getObjectByName(`mixamorig${side}ForeArm`)!);
        const pHa = relativePos(person, person.getObjectByName(`mixamorig${side}Hand`)!);
        const pMid = relativePos(person, person.getObjectByName(`mixamorig${side}HandMiddle2`)!);
        minHandHeadDist = Math.min(minHandHeadDist, pHa.distanceTo(pHead), pMid.distanceTo(pHead));

        const normAt = (pt: THREE.Vector3) => {
          const c = spineSeg.closestPointToPoint(pt, true, new THREE.Vector3());
          const d = pt.clone().sub(c);
          return Math.hypot(d.dot(torso.left) / shSpan, d.dot(torso.fwd) / shSpan);
        };
        minUpperNorm = Math.min(
          minUpperNorm,
          normAt(pArm.clone().lerp(pEl, 0.55)),
          normAt(pArm.clone().lerp(pEl, 0.78)),
        );
        minElbowNorm = Math.min(minElbowNorm, normAt(pEl));
        minForeNorm = Math.min(
          minForeNorm,
          normAt(pEl.clone().lerp(pHa, 0.35)),
          normAt(pEl.clone().lerp(pHa, 0.65)),
          normAt(pHa),
        );
        const hipProbes: readonly [string, THREE.Vector3][] = [
          ["fore55", pEl.clone().lerp(pHa, 0.55)],
          ["fore78", pEl.clone().lerp(pHa, 0.78)],
          ["hand", pHa],
        ];
        for (const [label, pt] of hipProbes) {
          const yRel = pt.clone().sub(torso.hips).dot(torso.up);
          if (yRel < -0.1 || yRel > 0.1) continue;
          const c = hipSeg.closestPointToPoint(pt, true, new THREE.Vector3());
          const off = pt.clone().sub(c);
          const rad = Math.hypot(off.dot(torso.left), off.dot(torso.fwd));
          if (rad < minHipForeRad) {
            minHipForeRad = rad;
            minHipForeInfo = `${side}${label}@f${f}`;
          }
        }
        for (const s of tipSuffixes) {
          const tb = person.getObjectByName(`mixamorig${side}Hand${s}`);
          if (!tb) continue;
          const pTip = relativePos(person, tb);
          minTipHeadDist = Math.min(minTipHeadDist, pTip.distanceTo(pHead));
          minTipTorsoNorm = Math.min(minTipTorsoNorm, normAt(pTip));
        }
      }

      const thighSegs = [
        [wp("mixamorigLeftUpLeg"), wp("mixamorigLeftLeg")],
        [wp("mixamorigRightUpLeg"), wp("mixamorigRightLeg")],
      ] as const;
      for (const side of ["Left", "Right"] as const) {
        const pEl = wp(`mixamorig${side}ForeArm`);
        const pHa = wp(`mixamorig${side}Hand`);
        const pMid = wp(`mixamorig${side}HandMiddle2`);
        for (const [t0, t1] of thighSegs) {
          minHandThighDist = Math.min(minHandThighDist, segmentSegmentDist(pHa, pMid, t0, t1));
          minForearmThighDist = Math.min(minForearmThighDist, segmentSegmentDist(pEl, pHa, t0, t1));
          for (const s of tipSuffixes) {
            const tb = person.getObjectByName(`mixamorig${side}Hand${s}`);
            if (!tb) continue;
            const pTip = tb.getWorldPosition(new THREE.Vector3());
            minTipThighDist = Math.min(minTipThighDist, segmentSegmentDist(pTip, pTip, t0, t1));
          }
        }
      }
    }

    let maxStepDeg = 0;
    let maxQuatSeamDeg = 0;
    let maxWrapStepDeg = 0;
    let maxF0F1Deg = 0;
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    for (const track of clip.tracks) {
      if (!track.name.endsWith(".quaternion")) continue;
      const n = track.times.length;
      const isFinger = /Hand(Thumb|Index|Middle|Ring|Pinky)/i.test(track.name);
      for (let i = 1; i < n; i++) {
        qa.fromArray(track.values, (i - 1) * 4);
        qb.fromArray(track.values, i * 4);
        const deg = 2 * Math.acos(Math.min(1, Math.abs(qa.dot(qb)))) * (180 / Math.PI);
        if (deg > maxStepDeg) maxStepDeg = deg;
        if (!isFinger && i === 1 && deg > maxF0F1Deg) maxF0F1Deg = deg;
        if (!isFinger && (i === 1 || i >= n - 2) && deg > maxWrapStepDeg) {
          maxWrapStepDeg = deg;
        }
      }
      qa.fromArray(track.values, 0);
      qb.fromArray(track.values, (n - 1) * 4);
      const seam = 2 * Math.acos(Math.min(1, Math.abs(qa.dot(qb)))) * (180 / Math.PI);
      if (seam > maxQuatSeamDeg) maxQuatSeamDeg = seam;
    }

    let maxWrapHandTravel = 0;
    for (const arr of [handPosL, handPosR]) {
      const m = arr.length;
      for (const idx of [m - 3, m - 2, 0]) {
        const d = arr[idx]!.distanceTo(arr[idx + 1]!);
        if (d > maxWrapHandTravel) maxWrapHandTravel = d;
      }
    }

    show.at(0);
    person.updateMatrixWorld(true);
    const h0 = relativePos(person, person.getObjectByName("mixamorigHips")!);
    show.at(dur);
    person.updateMatrixWorld(true);
    const hN = relativePos(person, person.getObjectByName("mixamorigHips")!);
    const hipsSeam = h0.distanceTo(hN);

    expect(minHeadUpY, `${fixture.label} head stays upright (headUp.y >= 0.80)`).toBeGreaterThanOrEqual(0.8);
    expect(minNeckUpY, `${fixture.label} neck stays upright (neckUp.y >= 0.75)`).toBeGreaterThanOrEqual(0.75);
    expect(f0HeadFwdZ, `${fixture.label} f0 head faces forward (+Z)`).toBeGreaterThanOrEqual(0.7);
    expect(minHeadFwdDotTorso, `${fixture.label} head stays aligned with torso`).toBeGreaterThanOrEqual(0.1);
    expect(maxQuatSeamDeg, `${fixture.label} quat loop seam < 1 deg`).toBeLessThan(1.0);
    expect(hipsSeam, `${fixture.label} hips loop seam < 5mm`).toBeLessThan(0.005);
    expect(maxF0F1Deg, `${fixture.label} f0 != f1 (no frozen start hold)`).toBeGreaterThan(0.5);
    expect(maxWrapStepDeg, `${fixture.label} cyclic wrap step <= 18 deg`).toBeLessThanOrEqual(18);
    expect(maxWrapHandTravel, `${fixture.label} cyclic wrap hand travel <= 7cm`).toBeLessThanOrEqual(0.07);
    expect(maxStepDeg, `${fixture.label} max bone step < 60 deg`).toBeLessThan(60);
    expect(minUpperNorm, `${fixture.label} upper-arm torso clearance`).toBeGreaterThanOrEqual(0.44);
    expect(minElbowNorm, `${fixture.label} elbow torso clearance`).toBeGreaterThanOrEqual(0.46);
    expect(minForeNorm, `${fixture.label} forearm torso clearance`).toBeGreaterThanOrEqual(0.46);
    expect(
      minHipForeRad,
      `${fixture.label} hip-level radial forearm/hand clearance (${minHipForeInfo})`,
    ).toBeGreaterThanOrEqual(Math.max(0.21, hipSpan * 1.18));
    expect(minTipTorsoNorm, `${fixture.label} fingertip torso clearance`).toBeGreaterThanOrEqual(0.42);
    expect(minHandHeadDist, `${fixture.label} hand-to-head clearance`).toBeGreaterThanOrEqual(0.15);
    expect(minTipHeadDist, `${fixture.label} fingertip-to-head clearance`).toBeGreaterThanOrEqual(0.14);
    expect(maxAbsHipsX, `${fixture.label} |hipsX| <= 0.15m`).toBeLessThanOrEqual(0.15);
    expect(maxSupportToeY, `${fixture.label} grounded support foot`).toBeLessThanOrEqual(0.16);
    expect(maxKickToeY, `${fixture.label} kick-hop height`).toBeGreaterThan(0.35);
    expect(maxKickToeY, `${fixture.label} maxToeY bounded`).toBeLessThanOrEqual(0.68);
    expect(minHandThighDist, `${fixture.label} hand-to-thigh clearance`).toBeGreaterThanOrEqual(0.13);
    expect(minTipThighDist, `${fixture.label} fingertip-to-thigh clearance`).toBeGreaterThanOrEqual(0.105);
    expect(minForearmThighDist, `${fixture.label} forearm-to-thigh clearance`).toBeGreaterThanOrEqual(0.13);
    expect(minForearmDist, `${fixture.label} crossed-forearm clearance`).toBeGreaterThanOrEqual(0.085);
    expect(minOppHandTipDist, `${fixture.label} opposite hand/fingertip clearance`).toBeGreaterThanOrEqual(0.04);
  }
});
