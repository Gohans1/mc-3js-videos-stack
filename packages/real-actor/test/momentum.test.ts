import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { type Cue, perform, type PerformOptions } from "../src/perform";
import { bone, clip, rig, swing } from "./natural-rig";

const body = () => {
  const { person } = rig();
  const spine = bone("mixamorigSpine", [0, 0.1, 0], person.getObjectByName("mixamorigHips")!);
  const neck = bone("mixamorigNeck", [0, 0.4, 0], spine);
  bone("mixamorigHead", [0, 0.1, 0], neck);
  person.updateMatrixWorld(true);
  return person;
};

const show = (cues: Cue[], options: PerformOptions = {}) => {
  const person = body();
  const played = perform(
    person,
    {
      idle: clip("Idle_Loop", []),
      walk: { ...clip("Walk_Loop", swing), speed: 1.4 },
      run: { ...clip("Run_Loop", swing), speed: 4 },
    },
    cues,
    { feet: "clip", ...options },
  );
  const at = (t: number) => {
    played.at(t);
    person.updateMatrixWorld(true);
    return person;
  };
  const place = (t: number) => at(t).position.clone();
  const speed = (t: number) => place(t + 0.01).distanceTo(place(t - 0.01)) / 0.02;
  return { at, place, speed, warnings: played.warnings };
};

const goThere = (act: string, far: number, seconds: number): Cue[] => [
  { t: 0, at: [0, 0], act: "idle", yaw: 0 },
  { t: 1, at: [0, 0], act },
  { t: 1 + seconds, at: [0, far], act: "idle" },
];

describe("a body with weight", () => {
  test("speed builds up from rest and runs down to it, and the cue's place is met on time", () => {
    const { place, speed } = show(goThere("walk", 5, 4));
    expect(speed(1.1)).toBeLessThan(0.4);
    expect(speed(3)).toBeGreaterThan(1.25);
    expect(speed(4.9)).toBeLessThan(0.4);
    expect(place(1).z).toBeCloseTo(0, 3);
    expect(place(5).z).toBeCloseTo(5, 3);
  });

  test("a gait whose clip cannot hold its feet is still sped up and braked", () => {
    const { speed } = show(goThere("run", 19, 5), { feet: "plant" });
    expect(speed(1.2)).toBeLessThan(1.5);
    expect(speed(3.5)).toBeGreaterThan(4);
    expect(speed(5.9)).toBeLessThan(1);
  });

  test("a runner sent off to the side turns while barely moving", () => {
    const { at, place } = show(
      [
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 1, at: [0, 0], act: "run" },
        { t: 6, at: [19, 0], act: "idle" },
      ],
      { feet: "plant" },
    );
    let sideways = 0;
    for (let t = 1; t < 3; t += 1 / 60) {
      const step = place(t + 1 / 60).sub(place(t));
      if (step.length() < 1e-6) continue;
      const off = Math.atan2(step.x, step.z) - at(t).rotation.y;
      if (Math.cos(off) < Math.SQRT1_2) sideways += step.length();
    }
    expect(sideways).toBeLessThan(0.2);
    expect(at(2).rotation.y).toBeCloseTo(Math.PI / 2, 2);
  });

  const trunk = (cues: Cue[], setTurned = 0) => {
    const { at } = show(cues);
    return (t: number) => {
      const person = at(t);
      if (setTurned && !person.parent) {
        const set = new THREE.Group();
        set.rotation.y = setTurned;
        set.add(person);
        set.updateMatrixWorld(true);
        at(t);
      }
      const where = (name: string) =>
        person.getObjectByName(`mixamorig${name}`)!.getWorldPosition(new THREE.Vector3());
      const up = where("Neck").sub(where("Hips"));
      return person.parent ? up.applyQuaternion(person.parent.quaternion.clone().invert()) : up;
    };
  };

  test.each([
    ["walking forward", undefined, 0],
    ["walking forward on a set turned right round", undefined, Math.PI],
    ["walking backwards", Math.PI, 0],
  ])("the trunk tips into each change of speed when %s", (_, yaw, setTurned) => {
    const lean = trunk(
      [
        { t: 0, at: [0, 0], act: "idle", yaw: yaw ?? 0 },
        { t: 1, at: [0, 0], act: "walk", yaw },
        { t: 5, at: [0, 5], act: "idle", yaw },
      ],
      setTurned,
    );
    const upright = lean(0.2).z;
    expect(lean(1.25).z - upright).toBeGreaterThan(0.02);
    expect(lean(3).z - upright).toBeCloseTo(0, 2);
    expect(lean(4.7).z - upright).toBeLessThan(-0.02);
  });

  test("the trunk leans into a corner", () => {
    const cues: Cue[] = [
      { t: 0, at: [0, 0], act: "idle", yaw: 0 },
      { t: 1, at: [0, 0], act: "walk" },
      { t: 4, at: [0, 4], act: "walk" },
      { t: 7, at: [4, 4], act: "idle" },
    ];
    const lean = trunk(cues);
    const { at } = show(cues);
    const inward = lean(3.7).applyQuaternion(at(3.7).quaternion.clone().invert()).x;
    expect(inward).toBeGreaterThan(0.03);
  });

  test("the hips shift a little over one foot before the first step", () => {
    const { at } = show(goThere("walk", 5, 4), { feet: "plant" });
    let most = 0;
    for (let t = 0.6; t < 1.6; t += 1 / 30)
      most = Math.max(most, Math.abs(at(t).getObjectByName("mixamorigHips")!.position.x));
    expect(most).toBeGreaterThan(0.01);
    expect(most).toBeLessThan(0.04);
  });

  test("the first step grows out of the standing pose", () => {
    const { at } = show(goThere("walk", 5, 4));
    const thigh = (t: number) => at(t).getObjectByName("mixamorigLeftUpLeg")!.quaternion.clone();
    const standing = thigh(0.5);
    for (let t = 1; t < 1.12; t += 1 / 60) expect(thigh(t).angleTo(standing)).toBeLessThan(0.05);
    expect(thigh(2).angleTo(standing)).toBeGreaterThan(0.2);
  });

  test("a run takes longer to stop than a walk", () => {
    const braking = (act: string, far: number) => {
      const { speed } = show(goThere(act, far, 5));
      const cruise = speed(3);
      let t = 3;
      while (t < 6 && speed(t) > cruise * 0.9) t += 0.02;
      return 6 - t;
    };
    expect(braking("run", 19)).toBeGreaterThan(braking("walk", 6.5) + 0.06);
  });

  test("a walk already under way is at full speed on its first frame", () => {
    const opening = show([
      { t: 0, at: [0, 0], act: "walk" },
      { t: 4, at: [0, 5], act: "idle" },
    ]);
    expect(opening.speed(0.02)).toBeGreaterThan(1.2);
    const cut = show([
      { t: 0, at: [0, 0], act: "idle", yaw: 0 },
      { t: 1, at: [0, 0], act: "walk", fade: 0 },
      { t: 5, at: [0, 5], act: "idle" },
    ]);
    expect(cut.speed(1.02)).toBeGreaterThan(1.1);
  });

  test("a waypoint is rounded on its cue time without stopping or snapping round", () => {
    const { at, place, speed } = show([
      { t: 0, at: [0, 0], act: "idle", yaw: 0 },
      { t: 1, at: [0, 0], act: "walk" },
      { t: 4, at: [0, 4], act: "walk" },
      { t: 7, at: [4, 4], act: "idle" },
    ]);
    expect(place(4).distanceTo(new THREE.Vector3(0, 0, 4))).toBeLessThan(0.01);
    expect(speed(4)).toBeGreaterThan(0.8);
    let yaw = at(3).rotation.y;
    let most = 0;
    for (let t = 3; t < 5; t += 1 / 30) {
      const next = at(t).rotation.y;
      most = Math.max(most, Math.abs(next - yaw));
      yaw = next;
    }
    expect(THREE.MathUtils.radToDeg(most)).toBeLessThan(12);
  });

  test("someone sent off behind them who soon rounds a corner keeps turning one way", () => {
    const { at } = show([
      { t: 0, at: [0, 0], act: "idle", yaw: Math.PI },
      { t: 1, at: [0, 0], act: "walk" },
      { t: 1.9, at: [0, 0.6], act: "walk" },
      { t: 4, at: [2, 0.6], act: "idle" },
    ]);
    let most = 0;
    for (let t = 1; t < 4; t += 1 / 60) {
      const turned = at(t + 1 / 60).rotation.y - at(t).rotation.y;
      most = Math.max(most, Math.abs(Math.atan2(Math.sin(turned), Math.cos(turned))));
    }
    expect(THREE.MathUtils.radToDeg(most)).toBeLessThan(12);
  });

  test("a cue written twice does not restart the walk's stride", () => {
    const way: Cue[] = [
      { t: 0, at: [0, 0], act: "idle", yaw: 0 },
      { t: 1, at: [0, 0], act: "walk" },
      { t: 3, at: [0, 2.5], act: "walk" },
      { t: 5, at: [0, 5], act: "idle" },
    ];
    const once = show(way);
    const twice = show([...way.slice(0, 3), way[2]!, { t: 5, at: [0, 5], act: "walk" }, way[3]!]);
    for (const t of [2.4, 3.1, 3.5, 5.02, 5.1]) {
      const thigh = (walk: typeof once) => walk.at(t).getObjectByName("mixamorigLeftUpLeg")!.quaternion;
      expect(thigh(twice).angleTo(thigh(once))).toBeLessThan(0.01);
    }
  });

  test("a stop the cue times leave no room for is walked through, not braked in a frame", () => {
    const { speed } = show([
      { t: 0, at: [0, 0], act: "idle", yaw: 0 },
      { t: 1, at: [0, 0], act: "run" },
      { t: 3, at: [0, 8], act: "run" },
      { t: 3.1, at: [0, 8.4], act: "idle" },
    ]);
    expect(speed(3.07)).toBeGreaterThan(2);
  });

  test("a turn on the spot is led by the head and takes longer the further round it goes", () => {
    const turning = (yaw: number) => {
      const { at } = show([
        { t: 0, at: [0, 0], act: "idle", yaw: 0 },
        { t: 1, at: [0, 0], act: "idle", yaw },
      ]);
      const head = (t: number) => {
        const q = at(t).getObjectByName("mixamorigHead")!.getWorldQuaternion(new THREE.Quaternion());
        const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
        return Math.atan2(ahead.x, ahead.z);
      };
      let done = 1;
      while (done < 4 && Math.abs(at(done).rotation.y - yaw) > 0.05) done += 0.02;
      return { lead: head(1.25) - at(1.25).rotation.y, done };
    };
    const quarter = turning(Math.PI / 2);
    expect(quarter.lead).toBeGreaterThan(0.2);
    expect(turning(Math.PI * 0.9).done).toBeGreaterThan(quarter.done + 0.3);
  });

  test("the head stays on the side it leads to when a runner turns back", () => {
    const { at } = show([
      { t: 0, at: [0, 0], act: "idle", yaw: 0 },
      { t: 1, at: [0, 0], act: "run" },
      { t: 6, at: [0, 20], act: "run" },
      { t: 11, at: [0, 0], act: "idle" },
    ]);
    const neck = (t: number) => at(t).getObjectByName("mixamorigNeck")!.quaternion.clone();
    let most = 0;
    for (let t = 5; t < 7; t += 1 / 30) most = Math.max(most, neck(t).angleTo(neck(t + 1 / 30)));
    expect(THREE.MathUtils.radToDeg(most)).toBeLessThan(8);
  });

  test("a walk given the seconds its pace warning asks for moves at its own pace", () => {
    const [warning] = show(goThere("walk", 6, 2.7)).warnings;
    const [pace, seconds] = warning!.match(/own pace is ([\d.]+) m\/s: give it ([\d.]+) s/)!.slice(1).map(Number);
    const { speed, warnings } = show(goThere("walk", 6, seconds!));
    expect(warnings).toEqual([]);
    const speeds = Array.from({ length: 40 }, (_, i) => speed(1 + (seconds! * i) / 40));
    expect(Math.max(...speeds) / pace!).toBeCloseTo(1, 1);
  });

  test("people on one cue set off apart unless they share a seed", () => {
    const places = (seed: number) => {
      const { place } = show(goThere("walk", 5, 4), { seed });
      return [1.3, 1.6, 2].map((t) => place(t).z.toFixed(4)).join();
    };
    expect(places(3)).toBe(places(3));
    expect(places(4)).not.toBe(places(3));
  });
});
