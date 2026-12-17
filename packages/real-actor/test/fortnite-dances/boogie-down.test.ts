import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { buildFortniteDanceClip } from "../../src/fortnite-dances";
import { BOOGIE_DOWN_DANCE } from "../../src/fortnite-dances/dances/boogie-down";
import { perform } from "../../src/perform";
import { CAST_FIXTURES, describeFortniteDance, loadCastFixture } from "./_harness";

describeFortniteDance(BOOGIE_DOWN_DANCE, {
  minTorsoDist: 0.14,
  minKneeDist: 0.185,
  minShinDist: 0.105,
  maxHeadPitchUpDeg: 18,
  expectClavicleDelta: true,
});

describe("real-actor/fortnite-dances/boogie-down fidelity & bounds", () => {
  test("matches 108 BPM 8-beat loop duration, realistic jump height, centered XZ framing, thigh clearance, and head tilt bounds across all 4 rigs", async () => {
    const dur = BOOGIE_DOWN_DANCE.data.duration;
    expect(dur).toBeGreaterThanOrEqual(4.35);
    expect(dur).toBeLessThanOrEqual(4.5);

    for (const fixture of CAST_FIXTURES) {
      const person = await loadCastFixture(fixture.file);
      const clip = buildFortniteDanceClip(person, BOOGIE_DOWN_DANCE);
      const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
      const wq = (n: string) =>
        person.getObjectByName(n)!.getWorldQuaternion(new THREE.Quaternion());
      person.updateMatrixWorld(true);
      const restHeadQInv = wq("mixamorigHead").invert();

      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);

      let maxJumpToeY = -Infinity;
      let maxAbsHipsX = 0;
      let maxAbsHandX = 0;
      let minThighDist = Infinity;
      let minThighInfo = "";
      let minHeadPitchDeg = 90;

      const totalFrames = Math.round(dur * 30);
      for (let f = 0; f <= totalFrames; f++) {
        const t = Math.min(dur, f / 30);
        show.at(t);
        person.updateMatrixWorld(true);

        const toeY = Math.min(wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);
        if (toeY > maxJumpToeY) maxJumpToeY = toeY;

        const hips = wp("mixamorigHips");
        maxAbsHipsX = Math.max(maxAbsHipsX, Math.abs(hips.x));

        for (const side of ["Left", "Right"] as const) {
          const seg = new THREE.Line3(wp(`mixamorig${side}UpLeg`), wp(`mixamorig${side}Leg`));
          for (const bone of [
            `mixamorig${side}Hand`,
            `mixamorig${side}HandIndex3`,
            `mixamorig${side}HandMiddle2`,
            `mixamorig${side}HandPinky3`,
          ]) {
            const p = wp(bone);
            maxAbsHandX = Math.max(maxAbsHandX, Math.abs(p.x));
            const d = p.distanceTo(seg.closestPointToPoint(p, true, new THREE.Vector3()));
            if (d < minThighDist) {
              minThighDist = d;
              minThighInfo = `${bone}@${t.toFixed(2)}s`;
            }
          }
        }

        const hf = new THREE.Vector3(0, 0, 1).applyQuaternion(
          wq("mixamorigHead").multiply(restHeadQInv),
        );
        const pitch = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(hf.y, -1, 1)));
        if (pitch < minHeadPitchDeg) minHeadPitchDeg = pitch;
      }

      show.at(0);
      person.updateMatrixWorld(true);
      const hipsStart = wp("mixamorigHips");
      show.at(dur);
      person.updateMatrixWorld(true);
      const hipsEnd = wp("mixamorigHips");

      expect(hipsStart.distanceTo(hipsEnd), `${fixture.label} seamless loop`).toBeLessThan(0.01);
      expect(maxJumpToeY, `${fixture.label} realistic jump min`).toBeGreaterThanOrEqual(0.18);
      expect(maxJumpToeY, `${fixture.label} no levitation jump max`).toBeLessThanOrEqual(0.36);
      expect(maxAbsHipsX, `${fixture.label} centered hips X`).toBeLessThanOrEqual(0.3);
      expect(maxAbsHandX, `${fixture.label} hands inside 9:16`).toBeLessThanOrEqual(0.92);
      expect(minThighDist, `${fixture.label} thigh clearance (${minThighInfo})`).toBeGreaterThanOrEqual(0.115);
      expect(minHeadPitchDeg, `${fixture.label} no excessive downward stare`).toBeGreaterThan(-32);
    }
  });
});
