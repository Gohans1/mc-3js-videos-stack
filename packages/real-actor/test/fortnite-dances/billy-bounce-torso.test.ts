import { expect, test } from "bun:test";

import * as THREE from "three";

import { buildFortniteDanceClip, computeTorsoFrame, relativePos } from "../../src/fortnite-dances";
import { BILLY_BOUNCE_DANCE } from "../../src/fortnite-dances/dances/billy-bounce";
import { resetToBindPose } from "../../src/fortnite-dances/engine";
import { perform } from "../../src/perform";
import { CAST_FIXTURES, loadCastFixture } from "./_harness";

const TORSO_TIP_SUFFIXES = [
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

test("billy-bounce clears full-arm and fingertip torso ellipsoid across all 4 rigs", async () => {
  const dur = BILLY_BOUNCE_DANCE.data.duration;
  const lastFrame = BILLY_BOUNCE_DANCE.data.frames - 1;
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
    const hipSpan = relativePos(person, person.getObjectByName("mixamorigLeftUpLeg")!).distanceTo(
      relativePos(person, person.getObjectByName("mixamorigRightUpLeg")!),
    );
    const clip = buildFortniteDanceClip(person, BILLY_BOUNCE_DANCE);
    const show = perform(person, { dance: { motion: clip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);

    let minUpperNorm = Infinity;
    let minElbowNorm = Infinity;
    let minForeNorm = Infinity;
    let minFullArmEllip = Infinity;
    let minFullArmInfo = "";

    for (let f = 0; f <= lastFrame; f++) {
      const t = Math.min(dur, f / 30);
      show.at(t);
      person.updateMatrixWorld(true);
      const torso = computeTorsoFrame(person)!;
      const torsoH = torso.spine2.distanceTo(torso.hips);
      pelvisLow.copy(torso.hips).addScaledVector(torso.up, -0.1);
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

        const torsoProbes: [string, THREE.Vector3, number, boolean][] = [
          [`${side}Upper50`, pArm.clone().lerp(pEl, 0.5), 0.038, true],
          [`${side}Upper75`, pArm.clone().lerp(pEl, 0.75), 0.042, true],
          [`${side}Elbow`, pEl, 0.048, false],
          [`${side}Fore25`, pEl.clone().lerp(pHa, 0.25), 0.048, false],
          [`${side}Fore55`, pEl.clone().lerp(pHa, 0.55), 0.05, false],
          [`${side}Fore78`, pEl.clone().lerp(pHa, 0.78), 0.05, false],
          [`${side}Hand`, pHa, 0.052, false],
        ];
        for (const suffix of TORSO_TIP_SUFFIXES) {
          const b = person.getObjectByName(`mixamorig${side}Hand${suffix}`);
          if (b) torsoProbes.push([`${side}${suffix}`, relativePos(person, b), 0.044, false]);
        }

        for (const [label, probePt, pad, isUpper] of torsoProbes) {
          const yRel = off.subVectors(probePt, torso.hips).dot(torso.up);
          if (yRel < -0.14 || yRel > torsoH + 0.12) continue;
          torsoAxis.closestPointToPoint(probePt, true, closest);
          off.subVectors(probePt, closest);
          const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
          const fwdCenter = THREE.MathUtils.lerp(0.014, 0.036, hFrac);
          const dFwd = off.dot(torso.fwd) - fwdCenter;
          const dSide = off.dot(torso.left);
          const rFwdFront = Math.max(
            0.14,
            shSpan * THREE.MathUtils.lerp(0.34, 0.385, hFrac) + pad,
          );
          const rFwdBack = Math.max(
            0.17,
            Math.max(hipSpan * 0.72, shSpan * 0.36) + fwdCenter + pad + 0.012,
          );
          const sidePad = isUpper ? pad * 0.65 : pad;
          const sideBase =
            dFwd < 0
              ? THREE.MathUtils.lerp(0.41, 0.45, hFrac)
              : THREE.MathUtils.lerp(0.39, 0.43, hFrac);
          const rSide = Math.max(0.132, shSpan * sideBase + sidePad);
          const ellip = Math.hypot(dFwd / (dFwd >= 0 ? rFwdFront : rFwdBack), dSide / rSide);
          if (ellip < minFullArmEllip) {
            minFullArmEllip = ellip;
            minFullArmInfo = `${label}@f${f}(${t.toFixed(2)}s)`;
          }
        }
      }
    }

    expect(minUpperNorm, `${fixture.label} upper-arm/torso`).toBeGreaterThanOrEqual(0.49);
    expect(minElbowNorm, `${fixture.label} elbow/torso`).toBeGreaterThanOrEqual(0.52);
    expect(minForeNorm, `${fixture.label} forearm/torso`).toBeGreaterThanOrEqual(0.52);
    expect(
      minFullArmEllip,
      `${fixture.label} full-arm+fingertip torso ellipsoid (${minFullArmInfo})`,
    ).toBeGreaterThanOrEqual(0.95);
  }
}, { timeout: 15000 });
