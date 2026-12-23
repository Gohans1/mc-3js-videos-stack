import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import type { QuadrupedRig } from "../src/quadruped";
import { type AnimalCue, travel } from "../src/travel";
import { catStandIn as animal, deerStandIn, paws, wolfStandIn } from "./animal-stand-ins";

const pose = (rig: QuadrupedRig) => [...rig.bones.keys()].flatMap((name) => rig.world(name).toArray());

describe("animal travel", () => {
  test("is at each cue's place at the cue's time", () => {
    const tr = travel(animal(), [
      { t: 0, at: [0, 0] },
      { t: 3, at: [0, 3] },
      { t: 6, at: [2, 5] },
    ]);
    expect(tr.where(3).x).toBeCloseTo(0, 1);
    expect(tr.where(3).z).toBeCloseTo(3, 1);
    expect(tr.where(6).x).toBeCloseTo(2, 1);
    expect(tr.where(6).z).toBeCloseTo(5, 1);
  });

  test("holds each planted paw still while the body passes over it", () => {
    const rig = animal();
    const tr = travel(rig, [
      { t: 0, at: [0, 0] },
      { t: 5, at: [0, 6] },
    ]);
    const frames = Array.from({ length: 150 }, (_, i) => {
      tr.at(1.5 + i / 60);
      return paws(rig);
    });
    let stances = 0;
    let slid = 0;
    [0, 1, 2, 3].forEach((k) => {
      let from: THREE.Vector3 | null = null;
      for (const frame of frames) {
        const paw = frame[k]!;
        if (paw.y > 0.015) {
          from = null;
          continue;
        }
        if (!from) stances++;
        from ??= paw;
        slid = Math.max(slid, Math.hypot(paw.x - from.x, paw.z - from.z));
      }
    });
    expect(stances).toBeGreaterThan(6);
    expect(slid).toBeLessThan(0.03);
  });

  test("draws a time the same whatever was drawn before it", () => {
    const cues: AnimalCue[] = [
      { t: 0, at: [0, 0] },
      { t: 3, at: [1, 3] },
      { t: 5, at: [1, 3], act: "graze" },
    ];
    const fresh = animal();
    travel(fresh, cues).at(2.2);
    const seeked = animal();
    const tr = travel(seeked, cues);
    tr.at(4.5);
    tr.at(0.4);
    tr.at(2.2);
    const want = pose(fresh);
    pose(seeked).forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 5));
  });

  test("keeps two animals on the same route out of step", () => {
    const stepping = (seed: number) => {
      const rig = animal();
      travel(
        rig,
        [
          { t: 0, at: [0, 0] },
          { t: 5, at: [0, 6] },
        ],
        { seed },
      ).at(2.5);
      return paws(rig);
    };
    const one = stepping(1);
    const apart = stepping(2).map((paw, k) => paw.distanceTo(one[k]!));
    expect(Math.max(...apart)).toBeGreaterThan(0.1);
  });

  test("turns the head to what it looks at, only as far as is comfortable", () => {
    const facing = (look: [number, number, number]) => {
      const rig = animal();
      travel(rig, [
        { t: 0, at: [0, 0], look },
        { t: 3, at: [0, 0] },
      ]).at(2);
      const nose = rig.world("nose").sub(rig.world("head"));
      return Math.atan2(nose.x, nose.z);
    };
    const ahead = facing([3, 1.3, 3]);
    expect(ahead).toBeGreaterThan(0.75);
    expect(ahead).toBeLessThan(1.1);
    expect(facing([5, 1.3, -1])).toBeLessThan(1.35);
  });

  test("keeps grazing long after the last cue", () => {
    const rig = deerStandIn();
    const tr = travel(rig, [{ t: 0, at: [0, 0], act: "graze" }]);
    const head = (t: number) => {
      tr.at(t);
      return rig.world("nose");
    };
    expect(head(30).distanceTo(head(31))).toBeGreaterThan(0.05);
  });

  test("turns round at a believable rate and keeps the yaw asked at the start", () => {
    for (const cues of [
      [{ t: 0, at: [0, 0] }, { t: 5, at: [0, 5] }, { t: 10, at: [0, 0] }],
      [{ t: 0, at: [0, 0], yaw: 0 }, { t: 4, at: [0, -4] }],
    ] as AnimalCue[][]) {
      const tr = travel(animal(), cues);
      expect(tr.where(0).yaw).toBeCloseTo(0, 1);
      for (let i = 1; i <= cues.at(-1)!.t * 30; i++) {
        const turned = tr.where(i / 30).yaw - tr.where((i - 1) / 30).yaw;
        expect(Math.abs(Math.atan2(Math.sin(turned), Math.cos(turned))) * 30).toBeLessThan(4);
      }
      for (const c of cues) expect(Math.hypot(tr.where(c.t).x - c.at[0], tr.where(c.t).z - c.at[1])).toBeLessThan(0.05);
    }
  });

  test("faces the yaw a standing cue asks for", () => {
    const tr = travel(animal(), [
      { t: 0, at: [0, 0] },
      { t: 1, at: [0, 0], yaw: 1.5 },
      { t: 4, at: [0, 0] },
    ]);
    expect(tr.where(3.5).yaw).toBeCloseTo(1.5, 2);
  });

  test("changes gait with speed", () => {
    const gait = (metres: number) =>
      travel(deerStandIn(), [
        { t: 0, at: [0, 0] },
        { t: 4, at: [0, metres] },
      ]).where(2).gait;
    expect(gait(4)).toBe("walk");
    expect(gait(32)).toBe("run");
  });

  test("hops when startled", () => {
    const tr = travel(animal(), [{ t: 1, at: [0, 0], act: "startle" }]);
    expect(tr.where(1.2).y).toBeGreaterThan(0.05);
  });

  test("breathes while a wolf stands, and moves its head as it grazes", () => {
    const span = (cue: AnimalCue, bone: string) => {
      const rig = wolfStandIn();
      const tr = travel(rig, [cue]);
      const heights = Array.from({ length: 40 }, (_, i) => {
        tr.at(3 + i / 10);
        return rig.world(bone).y;
      });
      return Math.max(...heights) - Math.min(...heights);
    };
    expect(span({ t: 0, at: [0, 0] }, "spine_01")).toBeGreaterThan(0.004);
    expect(span({ t: 0, at: [0, 0], act: "graze" }, "nose")).toBeGreaterThan(0.02);
  });
});
