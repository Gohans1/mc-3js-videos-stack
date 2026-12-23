import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { measureInPlaceLocomotionPace } from "../src/clips";
import { type ActSpec, perform, type PerformOptions } from "../src/perform";
import { bone, legClip, leggedRig, stand } from "./leg-rig";

const skimmingWalk = () => {
  const keys = [0, 0.25, 0.5, 0.65, 0.675, 0.825, 0.85, 1];
  const track = (side: string, x: number, offset: number) => {
    const at = Array.from({ length: 81 }, (_, i) => i / 80);
    const values = at.flatMap((t) => {
      const u = (t + offset) % 1;
      if (u <= keys[2]!) return [x, 0.01, 0.4 - 1.6 * u];
      const swing = (u - 0.5) / 0.5;
      const skims = swing > 0.3 && swing < 0.65;
      return [x, skims ? 0 : 0.08, -0.4 + 0.8 * swing];
    });
    return new THREE.VectorKeyframeTrack(`mixamorig${side}ToeBase.position`, at, values);
  };
  return new THREE.AnimationClip("walk", 1, [track("Left", 0.1, 0), track("Right", -0.1, 0.5)]);
};

const toeRig = (scale = 1) => {
  const person = new THREE.Group();
  bone("mixamorigHips", [0, 0, 0], person);
  bone("mixamorigLeftToeBase", [0.1, 0, 0], person);
  bone("mixamorigRightToeBase", [-0.1, 0, 0], person);
  person.scale.setScalar(scale);
  person.updateMatrixWorld(true);
  return person;
};

const walkAt = (spec: Partial<ActSpec>, distance: number, scale = 1, options: PerformOptions = {}) =>
  perform(
    toeRig(scale),
    { walk: { motion: skimmingWalk(), ...spec } },
    [
      { t: 0, at: [0, 0], act: "walk" },
      { t: 2, at: [0, distance], act: "walk" },
    ],
    options,
  );

describe("perform walking speed", () => {
  test("a swing toe skimming under the standing one does not hide the walk's pace", () => {
    expect(measureInPlaceLocomotionPace(toeRig(), skimmingWalk())).toBeCloseTo(1.6, 1);
  });

  test("a bigger person walks as much faster", () => {
    expect(walkAt({}, 4.8, 1.5).facts.walk!.speed).toBeCloseTo(2.4, 1);
  });

  const marchAt = (options: PerformOptions = {}, speed?: number) => {
    const striding = legClip("march", 1, () => ({ hip: -0.25, knee: 0.5 }), (u) => [0, 0.95, 1.2 * u]);
    return perform(
      leggedRig(1.5),
      { march: { motion: striding, speed } },
      [stand(0, "march"), stand(2, "march", 3.6)],
      options,
    );
  };

  test("a bigger person also goes as much further on a clip that travels", () => {
    expect(marchAt().facts.march!.speed).toBeCloseTo(1.8, 1);
  });

  test("a film pinned with natural acting off keeps the pace it was made with", () => {
    expect(walkAt({}, 3.2, 1, { natural: false }).facts.walk!.speed).toBeLessThan(0.1);
    expect(marchAt({ natural: false }).facts.march!.speed).toBeCloseTo(1.2, 1);
    expect(marchAt({ natural: false }, 1.8).warnings.join()).not.toContain("slides the feet");
  });

  test.each([
    [{ speed: 2.4 }, ["act walk: speed 2.4 slides the feet"]],
    [{ speed: 1.6 }, []],
    [{ speed: 1.2, rate: 2 }, ["act walk: speed 1.2 slides the feet"]],
    [{ speed: 1.6, rate: 2 }, []],
  ])("a hand-set %o is checked against the clip's feet", (spec, warnings) => {
    const named = walkAt(spec, 3.2).warnings.filter((w) => w.includes("slides the feet"));
    expect(named.map((w) => w.split(", this")[0])).toEqual(warnings);
  });
});
