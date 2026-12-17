import { describe, expect, test } from "bun:test";

import { buildAnimalEyeDiveTrack, buildEyeDiveTrack } from "../src/eye-dive";
import { transitionAt } from "../src/transitions";
import { THROUGH_THE_EYE, TRANSITIONS } from "../src/transitions-meta";

describe("throughTheEye transition and eye-dive camera tracks", () => {
  test("throughTheEye is registered under Mask & Iris with exact uniforms and resolves via transitionAt", () => {
    const entry = TRANSITIONS.find((t) => t.id === "throughTheEye");
    expect(entry).toBeDefined();
    expect(entry).toBe(THROUGH_THE_EYE);
    expect(entry!.category).toBe("Mask & Iris");
    expect(entry!.uniforms).toEqual({
      uSpot: [0.5, 0.5],
      uSize: [0.01, 0.6],
      uSlopes: [0.03, 0.6],
    });

    const tr = transitionAt(
      [{ t: 0 }, { t: 10, transition: { fx: "throughTheEye", len: 2.2 } }, { t: 20 }],
      20,
      9.45,
    );
    expect(tr).not.toBeNull();
    expect(tr!.fx).toBe("throughTheEye");
    expect(tr!.progress).toBeCloseTo(0.25, 4);
  });

  test("buildEyeDiveTrack reproduces lion-stare Hermite pupil dive, transition params, and carry-out rush", () => {
    const track = buildEyeDiveTrack({
      pupilAnchor: "Keeper's pupil",
      startPos: [-3.43, 1.435, -0.128],
      pupilAt: [-2.726, 1.615, -0.117],
      lookTarget: [-2.713, 1.623, -0.15],
      startTime: 10,
      duration: 1.1,
      carryOut: {
        duration: 1.5,
        fromPos: [-2.84, 0.85, 0.05],
        toPos: [-3.04, 0.8, 0.065],
        fromLook: [-3.77, 0.79, 0.05],
        toLook: [-3.77, 0.76, 0.064],
      },
    });

    expect(track.diveKeys).toHaveLength(19);
    const firstKey = track.diveKeys[0]!;
    const lastKey = track.diveKeys[track.diveKeys.length - 1]!;
    expect(firstKey.t).toBe(10);
    expect(lastKey.t).toBe(11.1);
    expect(firstKey.p).toMatchObject({ target: "Keeper's pupil" });
    const firstOff = (firstKey.p as { offset: [number, number, number] }).offset;
    const lastOff = (lastKey.p as { offset: [number, number, number] }).offset;
    expect(Math.hypot(...firstOff)).toBeCloseTo(track.far, 2);
    expect(Math.hypot(...lastOff)).toBeCloseTo(0.16, 2);
    expect(lastKey.fov).toBeLessThan(firstKey.fov);
    expect(lastKey.fov).toBeCloseTo(1.253, 2);

    expect(track.transition.fx).toBe("throughTheEye");
    expect(track.transition.len).toBe(2.2);
    expect(track.transition.params.uSize[0]).toBeCloseTo(0.00504, 5);
    expect(track.transition.params.uSize[1]).toBe(0.6);
    expect(track.transition.params.uSlopes).toEqual([0.03, 0.6]);
    expect(track.transition.params.uSpot[0]).toBeCloseTo(0.6396, 4);
    expect(track.transition.params.uSpot[1]).toBeCloseTo(0.6097, 4);

    expect(track.carryOutKeys[0]!.cut).toBe(true);
    expect(track.carryOutKeys[0]!.t).toBe(11.1);
    expect(track.carryOutKeys[0]!.fov).toBeGreaterThan(45);
    expect(track.carryOutKeys.at(-1)!.t).toBe(12.6);
    expect(track.carryOutKeys.at(-1)!.fov).toBeCloseTo(40, 0);
  });

  test("buildAnimalEyeDiveTrack reproduces exponential dive into an animal's eye", () => {
    const track = buildAnimalEyeDiveTrack({
      eyeAnchor: "Rival's eye",
      eyeAt: [-0.29, 0.965, 0.07],
      pupilOffset: [0.0253, 0.006, 0.021],
      intoDir: [0.19, 0.22, 0.957],
      startPos: [3.9, 3.9, 5.8],
      wideTarget: [0, 0.98, 0],
      startTime: 20,
      duration: 2.2,
    });

    expect(track.keys).toHaveLength(41);
    expect(track.keys[0]!.cut).toBe(true);
    expect(track.keys[0]!.fov).toBe(51);
    expect(track.keys[1]!.ease).toBe("linear");
    expect(track.keys.at(-1)!.t).toBe(22.2);
    expect(track.keys.at(-1)!.fov).toBe(2);
    const endOff = (track.keys.at(-1)!.p as { offset: [number, number, number] }).offset;
    const distFromPupil = Math.hypot(
      endOff[0] - 0.0253,
      endOff[1] - 0.006,
      endOff[2] - 0.021,
    );
    expect(distFromPupil).toBeCloseTo(0.145, 2);
  });

  test("buildEyeDiveTrack and buildAnimalEyeDiveTrack reject non-positive or degenerate inputs", () => {
    expect(() =>
      buildEyeDiveTrack({
        startPos: [0, 1.6, 1],
        pupilAt: [0, 1.6, 0],
        lookTarget: [0, 1.6, -1],
        duration: 0,
      }),
    ).toThrow(/duration/);
    expect(() =>
      buildEyeDiveTrack({
        startPos: [0, 1.6, 0],
        pupilAt: [0, 1.6, 0],
        lookTarget: [0, 1.6, -1],
      }),
    ).toThrow(/far/);
    expect(() =>
      buildAnimalEyeDiveTrack({
        eyeAt: [0, 1, 0],
        pupilOffset: [0, 0, 0.02],
        intoDir: [0, 0, 1],
        startPos: [1, 1, 1],
        wideTarget: [0, 1, 0],
        duration: 1,
        nearDistance: -0.1,
      }),
    ).toThrow(/nearDistance/);
    expect(() =>
      buildEyeDiveTrack({
        startPos: [0, 1.6, 1],
        pupilAt: [0, 1.6, 0],
        lookTarget: [0, 1.6, -1],
        aspect: 0,
      }),
    ).toThrow(/aspect/);
    expect(() =>
      buildAnimalEyeDiveTrack({
        eyeAt: [0, 1, 0],
        pupilOffset: [0, 0, 0],
        intoDir: [0, 0, 0],
        startPos: [0, 1, 1],
        wideTarget: [0, 1, 0],
        duration: 1,
      }),
    ).toThrow(/intoDir/);
  });
});
