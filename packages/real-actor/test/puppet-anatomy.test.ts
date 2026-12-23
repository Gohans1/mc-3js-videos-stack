import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { pointAt } from "../src/gestures";
import { perform } from "../src/perform";
import { puppet } from "../src/puppet";
import { at, body, bone, rad, SIDES, turned, v, worstStep } from "./skinned-body";

describe("a puppet moves like a body", () => {
  test("a wrist asked to fold back on itself stops at the end of its range", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;

    hand.to(v(-0.35, 1.3, 0.35), v(0, 0, -1), v(0, -1, 0));

    const forearm = at(person, "RightHand").sub(at(person, "RightForeArm"));
    expect(forearm.angleTo(hand.basis().along)).toBeLessThan(rad(82));
  });

  test("turning the palm steadily all the way round never flips the forearm over", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;

    const worst = worstStep(person, ["RightForeArm", "RightHand"], 180, (u) =>
      hand.to(v(-0.35, 1.2, 0.35), v(0, 0, 1), v(Math.sin(u * 6.283), -Math.cos(u * 6.283), 0)),
    );

    expect(worst).toBeLessThan(15);
  });

  test("the head follows a thing going behind it without leaving the neck's range or snapping across", () => {
    const { person } = body();
    const pup = puppet(person);
    let farthest = 0;

    const worst = worstStep(person, ["Neck", "Head"], 180, (u) => {
      const look = pup.aim(v(Math.sin(u * 6.283), 1.72, Math.cos(u * 6.283)));
      pup.headTo(look.yaw, look.pitch);
      farthest = Math.max(farthest, turned(person, "Head").angleTo(new THREE.Quaternion()));
    });

    expect(farthest).toBeLessThan(rad(82));
    expect(worst).toBeLessThan(10);
  });

  test("a turn of the head leaves the arms where they were even when the collarbones hang on the neck", () => {
    const { person } = body();
    for (const [side] of SIDES)
      bone(`${side}Shoulder`, [0, 0, 0], person.getObjectByName("mixamorigNeck")!).attach(
        person.getObjectByName(`mixamorig${side}Arm`)!,
      );
    person.updateMatrixWorld(true);
    const hand = at(person, "RightHand");

    puppet(person).headTo(0.7, 0);

    expect(turned(person, "Head").angleTo(new THREE.Quaternion())).toBeGreaterThan(0.5);
    expect(at(person, "RightHand").distanceTo(hand)).toBeLessThan(0.02);
  });

  test("a hand sent into its own chest stays outside it, as it does when not held to a body's limits", () => {
    const reach = (natural: boolean) => {
      const { person, inside } = body();
      puppet(person, { natural }).hands.Right.to(v(-0.03, 1.3, 0.02), v(1, 0, 0), v(0, 0, -1));
      return inside(at(person, "RightHand"));
    };

    expect(reach(false)).toBeGreaterThan(0.05);
    expect(reach(true)).toBeLessThan(0.005);
  });

  test("touch lays a fingertip on a point and says how far short it fell of one out of reach", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;
    const near = v(-0.25, 1.3, 0.45);

    expect(hand.touch(near, { with: "fingertip", along: v(0, 0, 1), palm: v(0, -1, 0) })).toBeLessThan(0.01);
    expect(hand.touch(v(-0.2, 1.4, 2), { along: v(0, 0, 1), lean: false })).toBeGreaterThan(1);
  });

  test("pointing at a thing that circles the body never throws the arm from one side to the other", () => {
    const { person } = body();
    const pup = puppet(person);

    const worst = worstStep(person, ["RightArm", "RightForeArm"], 360, (u) =>
      pointAt(pup, "Right", v(2 * Math.sin(u * 6.283), 1.3, 2 * Math.cos(u * 6.283))),
    );

    expect(worst).toBeLessThan(15);
  });

  test("a clip drawn for a slimmer body keeps its arms outside a fattened one, at any time in any order", () => {
    const play = (natural: boolean) => {
      const { person, inside } = body({ half: 0.34, deep: 0.24 });
      person.userData.fattened = 1.45;
      const down = SIDES.map(([side, out]) => {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rad(-80) * out)).toArray();
        return new THREE.QuaternionKeyframeTrack(`mixamorig${side}Arm.quaternion`, [0, 2], [...q, ...q]);
      });
      const show = perform(
        person,
        { a: { motion: new THREE.AnimationClip("Idle_Loop", 2, down) } },
        [{ t: 0, at: [0, 0], act: "a", yaw: 0 }],
        { natural, quiet: true },
      );
      return (t: number) => {
        show.at(t);
        person.updateMatrixWorld(true);
        return { deep: inside(at(person, "LeftForeArm")), arm: turned(person, "LeftArm").toArray() };
      };
    };

    const kept = play(true);
    const first = kept(0.5);
    kept(1.5);

    expect(play(false)(0.5).deep).toBeGreaterThan(0.04);
    expect(first.deep).toBeLessThan(0.01);
    expect(kept(0.5).arm).toEqual(first.arm);
  });
});
