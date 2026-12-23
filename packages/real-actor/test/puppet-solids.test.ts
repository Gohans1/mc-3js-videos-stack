import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";

import { bodySolid, boxSolid, limbRadius } from "../src/body-solids";
import { grip } from "../src/gestures";
import { perform } from "../src/perform";
import { puppet } from "../src/puppet";
import { at, body, rad, v, worstStep } from "./skinned-body";

const RIGHT = ["RightArm", "RightForeArm", "RightHand"];

function slab(size: THREE.Vector3, middle: THREE.Vector3) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z));
  mesh.position.copy(middle);
  mesh.updateMatrixWorld(true);
  return mesh;
}

describe("a body is measured as it is drawn", () => {
  test("meshes stored with their own scale and offset give the same trunk and arm as one mesh", () => {
    const { person } = body({ quantized: true });
    const solid = bodySolid(person);

    expect(solid(v(0, 1.15, 0.16))).toBeCloseTo(0.05, 2);
    expect(solid(v(-0.21, 1.15, 0))).toBeCloseTo(0.05, 2);
    expect(limbRadius(person, "RightForeArm", "RightHand")).toBeCloseTo(0.035, 2);
  });
});

describe("a hand stays on the person's side of a thing", () => {
  test("sent past a thin wall it stops at the near face and slides without snapping", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;
    const wall = slab(v(3, 3, 0.1), v(0, 1.3, 0.4));
    let farthest = 0;

    const worst = worstStep(person, RIGHT, 60, (u) => {
      hand.to(v(-0.25, 1.3, 0.2 + 0.45 * u), v(0, 0.2, 1), v(0, -1, 0), 1, undefined, [wall]);
      farthest = Math.max(farthest, at(person, "RightHandMiddle3").z, at(person, "RightHand").z);
    });

    expect(farthest).toBeLessThan(0.355);
    expect(worst).toBeLessThan(12);
  });

  test("sent down through a table top it stays above it", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;
    const top = slab(v(1.6, 0.06, 0.6), v(0, 1.07, 0.5));

    hand.to(v(-0.25, 0.9, 0.4), v(0, 0, 1), v(0, -1, 0), 1, undefined, [top]);

    expect(at(person, "RightHand").y).toBeGreaterThan(1.1);
    expect(at(person, "RightHandMiddle3").y).toBeGreaterThan(1.1);
  });

  test("a touch half blended in still keeps the hand out of the other person", () => {
    const { person } = body();
    const other = body();
    other.person.position.set(-0.2, 0, 0.55);
    other.person.updateMatrixWorld(true);
    const hand = puppet(person).hands.Right;
    let deepest = 0;

    worstStep(person, RIGHT, 20, (u) => {
      hand.touch(v(-0.2, 1.3, 0.55), { along: v(0, 0.2, 1), palm: v(0, -1, 0), weight: u, solids: [other.person] });
      for (const part of ["RightHand", "RightHandMiddle1"])
        deepest = Math.max(deepest, other.inside(at(person, part).sub(other.person.position)));
    });

    expect(deepest).toBeLessThan(0.01);
  });

  test("a touch held a few centimetres short of its spot says what holds it", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;
    const board = slab(v(3, 3, 0.1), v(0, 1.3, 0.4));
    const said = spyOn(console, "warn").mockImplementation(() => {});

    const miss = hand.touch(v(-0.25, 1.3, 0.39), { along: v(0, 1, 0.2), palm: v(0, 0, 1), solids: [board], lean: false });
    const warned = said.mock.calls.join();
    said.mockRestore();

    expect(miss).toBeGreaterThan(0.02);
    expect(miss).toBeLessThan(0.05);
    expect(warned).toContain("holds the hand out");
  });

  test("a gesture on a rail lands the palm on it", () => {
    const { person } = body();
    const pup = puppet(person);
    const rail = [v(-0.6, 1.15, 0.38), v(0.6, 1.15, 0.38)] as const;

    expect(grip(pup, "Right", ...rail, 0.02, { at: 0.3 })).toBeLessThan(0.02);
    const palm = at(person, "RightHandMiddle1");
    expect(new THREE.Line3(...rail).closestPointToPoint(palm, true, new THREE.Vector3()).distanceTo(palm)).toBeLessThan(0.08);
  });

  test("a point just beyond the arm is reached by leaning from the waist", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;
    const spot = v(-0.2, 1.3, 0.62);

    expect(hand.touch(spot, { with: "wrist", lean: false })).toBeGreaterThan(0.08);
    const upright = at(person, "Neck").z;
    expect(hand.touch(spot, { with: "wrist" })).toBeLessThan(0.04);
    expect(at(person, "Neck").z).toBeGreaterThan(upright + 0.05);
  });
});

describe("a hand never whips round from one frame to the next", () => {
  test("sweeping from behind, past the side, to the front", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;

    const worst = worstStep(person, RIGHT, 90, (u) => {
      const a = -2.6 + 3.4 * u;
      const target = v(0.4 * Math.sin(a), 1.15, 0.4 * Math.cos(a));
      hand.to(target, v(Math.sin(a), 0, Math.cos(a)), v(0, -1, 0));
    });

    expect(worst).toBeLessThan(15);
  });

  test("pushing into the own chest or across the belly turns the arm no more than a free reach does", () => {
    const paths = [
      (u: number) => [v(-0.06, 1.3, 0.45 - 0.45 * u), v(1, 0.1, 0.1)] as const,
      (u: number) => [v(-0.4 + 0.6 * u, 1.1, 0.06), v(1, 0, 0)] as const,
    ];
    for (const path of paths) {
      const push = (natural: boolean) => {
        const { person } = body();
        const hand = puppet(person, { natural }).hands.Right;
        return worstStep(person, RIGHT, 40, (u) => hand.to(...path(u), v(0, 0, -1)));
      };

      expect(push(true)).toBeLessThan(push(false) + 4);
    }
  });

  test("a clip crossing a fattened belly turns the arm little faster than the clip itself", () => {
    const play = (kept: boolean) => {
      const { person, inside } = body({ half: 0.3, deep: 0.22 });
      if (kept) person.userData.fattened = 1.45;
      const key = (name: string, times: number[], turns: [number, number, number][]) =>
        new THREE.QuaternionKeyframeTrack(
          `mixamorig${name}.quaternion`,
          times,
          turns.flatMap(([x, y, z]) =>
            new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(x), rad(y), rad(z))).toArray(),
          ),
        );
      const down: [number, number, number] = [0, 0, 78];
      const over: [number, number, number] = [0, 60, 75];
      const across = new THREE.AnimationClip("Idle_Loop", 2, [
        key("RightArm", [0, 1, 2], [down, over, down]),
        key("RightForeArm", [0, 1, 2], [[0, 10, 0], [0, 100, 0], [0, 10, 0]]),
      ]);
      const show = perform(person, { a: { motion: across } }, [{ t: 0, at: [0, 0], act: "a", yaw: 0 }], {
        quiet: true,
      });
      let last: THREE.Quaternion[] | undefined;
      let worst = 0;
      let deepest = 0;
      for (let i = 0; i <= 120; i++) {
        show.at(i / 60);
        person.updateMatrixWorld(true);
        const now = RIGHT.map((name) => person.getObjectByName(`mixamorig${name}`)!.quaternion.clone());
        if (last) worst = Math.max(worst, ...now.map((q, k) => THREE.MathUtils.radToDeg(q.angleTo(last![k]!))));
        last = now;
        const wrist = at(person, "RightHand");
        deepest = Math.max(deepest, inside(wrist), inside(wrist.lerp(at(person, "RightForeArm"), 0.5)));
      }
      return { worst, deepest };
    };
    const [off, on] = [play(false), play(true)];

    expect(off.deepest).toBeGreaterThan(0.04);
    expect(on.deepest).toBeLessThan(0.02);
    expect(on.worst).toBeLessThan(off.worst + 3);
  });
});

describe("a hand eased in or carried along moves no faster than a plain blend", () => {
  type Hands = ReturnType<typeof puppet>["hands"];
  const heavy = { half: 0.24, deep: 0.18 };
  const inward = v(0, 0, -1);
  const eased = (u: number) => THREE.MathUtils.smootherstep(u, 0, 1);
  const worst = (natural: boolean, steps: number, move: (hands: Hands, u: number) => void) => {
    const { person } = body(heavy);
    const { hands } = puppet(person, { natural });
    return worstStep(person, [...RIGHT, "LeftArm", "LeftForeArm"], steps, (u) => move(hands, eased(u)));
  };

  test("both hands to the belt of a heavy body, up to the last frame of the blend", () => {
    const belt = (hands: Hands, u: number) => {
      hands.Left.to(v(0.05, 1.01, 0.18), v(-1, -0.45, 0), inward, u);
      hands.Right.to(v(-0.05, 1.01, 0.21), v(1, -0.45, 0), inward, u);
    };

    expect(worst(true, 15, belt)).toBeLessThan(worst(false, 15, belt) + 5);
  });

  test("a sweep just in front of the belly", () => {
    const sweep = (hands: Hands, u: number) =>
      hands.Right.to(v(-0.42 + 0.6 * u, 1.1, 0.19), v(1, 0, 0.2), inward);

    expect(worst(true, 30, sweep)).toBeLessThan(worst(false, 30, sweep) + 2.5);
  });
});

describe("a hand laid on its own body", () => {
  test("rests on the cheek with the fingers along the face, not inside the head", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;

    expect(hand.touch(v(-0.1, 1.7, 0), { along: v(0.6, 1, 0), palm: v(1, 0, 0) })).toBeLessThan(0.02);
    expect(at(person, "RightHandMiddle3").distanceTo(v(0, 1.72, 0))).toBeGreaterThan(0.106);
  });

  test("finds the back of the neck without being told where the elbow goes", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;

    expect(hand.touch(v(-0.01, 1.6, -0.08), { along: v(0.9, 0.1, -0.4), palm: v(0.2, 0, 1) })).toBeLessThan(0.02);
  });
});

test("a box solid is measured from the object it wraps", () => {
  const solid = boxSolid(slab(v(1, 0.06, 0.5), v(0, 1, 0)));

  expect(solid(v(0, 1.13, 0))).toBeCloseTo(0.1, 5);
});
