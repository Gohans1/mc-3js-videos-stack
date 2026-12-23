import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { type Cue, perform } from "../src/perform";
import { clipOf, quat, skinnedRig } from "./body-rig";

const FACE_UP = quat(-Math.PI / 2);
const lying = () => clipOf("lie", 1, [[0, 0.07, 0]], { Hips: [FACE_UP] });
const sitting = (height = 0.55) =>
  clipOf("sit", 1, [[0, height, 0]], {
    LeftUpLeg: [quat(-Math.PI / 2)],
    RightUpLeg: [quat(-Math.PI / 2)],
    LeftLeg: [quat(Math.PI / 2)],
    RightLeg: [quat(Math.PI / 2)],
  });

const still = (at: Cue["at"] = [0, 0]): Cue[] => [{ t: 0, at, act: "a", yaw: 0 }];
const hipsOf = (hips: THREE.Object3D) => hips.getWorldPosition(new THREE.Vector3());
const boneAt = (person: THREE.Object3D, name: string) =>
  person.getObjectByName(`mixamorig${name}`)!.getWorldPosition(new THREE.Vector3());

describe("a body rests on the ground", () => {
  test("a lying body is lifted until nothing of it is under the floor, and still touches it", () => {
    const { person, lowest } = skinnedRig();
    const show = perform(person, { a: { motion: lying() } }, still());
    show.at(0.5);
    expect(lowest()).toBeGreaterThan(-0.015);
    expect(lowest()).toBeLessThan(0.015);
  });

  test("a fall meets the floor when the body gets there, not before", () => {
    const { person, hips, lowest } = skinnedRig();
    const fall = clipOf(
      "fall",
      1,
      [
        [0, 0.95, 0],
        [0, 0.5, 0],
        [0, 0.07, 0],
      ],
      { Hips: [quat(0), FACE_UP, FACE_UP] },
    );
    const show = perform(person, { a: { motion: fall, once: true } }, still());
    show.at(0.25);
    expect(hipsOf(hips).y).toBeCloseTo(0.725, 2);
    show.at(0.999);
    expect(lowest()).toBeGreaterThan(-0.015);
  });

  test("on a slope the lying body tilts with it instead of hovering at one end", () => {
    const { person, hips } = skinnedRig();
    const groundAt = (_: number, z: number) => -0.25 * z;
    const show = perform(person, { a: { motion: lying() } }, still(), { groundAt });
    show.at(0);
    const head = person.getObjectByName("mixamorigHead")!.getWorldPosition(new THREE.Vector3());
    const rise = (head.y - hipsOf(hips).y) / (head.z - hipsOf(hips).z);
    expect(rise).toBeCloseTo(-0.25, 1);
  });

  test("a sitter is not pushed, and an act that asks for the drawn pose keeps it", () => {
    const sitter = skinnedRig();
    perform(sitter.person, { a: { motion: sitting() } }, still()).at(0);
    expect(hipsOf(sitter.hips).y).toBeCloseTo(0.55, 5);

    const drawn = skinnedRig();
    perform(drawn.person, { a: { motion: lying(), natural: false } }, still()).at(0);
    expect(hipsOf(drawn.hips).y).toBeCloseTo(0.07, 5);
  });

  test("a hand under the floor bends the arm and leaves the knees and hips where they were", () => {
    const kneeling = () =>
      clipOf("kneel", 1, [[0, 0.56, 0]], {
        Spine: [quat(2)],
        LeftArm: [quat(-2)],
        RightArm: [quat(-2)],
        LeftLeg: [quat(Math.PI / 2)],
        RightLeg: [quat(Math.PI / 2)],
        LeftFoot: [quat(-Math.PI / 2)],
        RightFoot: [quat(-Math.PI / 2)],
      });
    const drawn = skinnedRig();
    perform(drawn.person, { a: { motion: kneeling(), natural: false } }, still()).at(0);
    expect(drawn.lowest()).toBeLessThan(-0.05);

    const { person, hips, lowest } = skinnedRig();
    perform(person, { a: { motion: kneeling() } }, still()).at(0);
    expect(lowest()).toBeGreaterThan(-0.015);
    expect(hipsOf(hips).y).toBeCloseTo(0.56, 2);
  });

  test("a cue that set its own height is the floor for a lying body there", () => {
    const { person, lowest } = skinnedRig();
    perform(person, { a: { motion: lying() } }, still([0, 0.6, 0])).at(0);
    expect(lowest(() => 0.6)).toBeGreaterThan(-0.015);
  });

  test("a sitter on a ledge whose height the cue set keeps its legs hanging", () => {
    const { person, hips } = skinnedRig();
    perform(person, { a: { motion: sitting(0.1) } }, still([0, 1, 0])).at(0);
    expect(hipsOf(hips).y).toBeCloseTo(1.1, 5);
  });

  test("getting up from a lie does not drop the body into the floor at the cue", () => {
    const { person, lowest } = skinnedRig();
    const sunk = clipOf("sunk", 1, [[0, -0.05, 0]], { Hips: [FACE_UP] });
    const idle = clipOf("idle", 1, [[0, 0.95, 0]]);
    const show = perform(person, { a: { motion: sunk }, b: { motion: idle } }, [
      { t: 0, at: [0, 0], act: "a", yaw: 0 },
      { t: 2, at: [0, 0], act: "b" },
    ]);
    for (const t of [2, 2.03]) {
      show.at(t);
      expect(lowest()).toBeGreaterThan(-0.03);
    }
  });
});

describe("climbing and falling between heights", () => {
  const climb = () =>
    clipOf(
      "climb",
      1,
      [
        [0, 1, 0],
        [0, 1.2, 0],
        [0, 1.4, 0],
      ],
      { LeftArm: [quat(0), quat(-1.8), quat(-1.2), quat(-0.6), quat(0)] },
    );
  const climbed = (cues: Cue[]) => {
    const { person, hips } = skinnedRig();
    const show = perform(person, { a: { motion: climb() } }, cues);
    return (t: number) => {
      show.at(t);
      person.updateMatrixWorld(true);
      return {
        height: hipsOf(hips).y,
        hand: boneAt(person, "LeftHand").sub(hipsOf(hips)),
        facing: person.getWorldDirection(new THREE.Vector3()),
      };
    };
  };

  test("a rising loop is carried up by the cue heights without snapping back", () => {
    const { person, hips } = skinnedRig();
    const show = perform(person, { a: { motion: climb() } }, [
      { t: 0, at: [0, 0, 0], act: "a", yaw: 0 },
      { t: 5, at: [0, 2, 0], act: "a" },
      { t: 7, at: [0, 2, 0], act: "a" },
    ]);
    expect(show.facts.a!.speed).toBeCloseTo(0.4, 2);
    expect(show.warnings).toEqual([]);
    const height = (t: number) => (show.at(t), hipsOf(hips).y);
    for (let t = 0.1; t < 5; t += 0.1) expect(height(t) - height(t - 0.1)).toBeCloseTo(0.04, 3);
    expect(height(6)).toBeCloseTo(height(5), 3);
  });

  test("a ladder climbed down is the climb up in reverse, still facing the ladder", () => {
    const foot: Cue["at"] = [0, 0, 0];
    const top: Cue["at"] = [0, 1.92, 0.56];
    const up = climbed([
      { t: 0, at: foot, act: "a" },
      { t: 5, at: top, act: "a" },
    ]);
    const down = climbed([
      { t: 0, at: top, act: "a" },
      { t: 5, at: foot, act: "a" },
    ]);
    for (let t = 0.1; t < 5; t += 0.1) expect(down(t).height - down(t - 0.1).height).toBeCloseTo(-0.0384, 3);
    for (const t of [1.25, 3.25]) {
      expect(down(t).hand.distanceTo(up(5 - t).hand)).toBeLessThan(0.01);
      expect(down(t).facing.z).toBeCloseTo(1, 5);
    }
  });

  test("a climb told in two cues looks like the one climb", () => {
    const whole = climbed([
      { t: 0, at: [0, 0, 0], act: "a", yaw: 0 },
      { t: 5, at: [0, 2, 0], act: "a" },
    ]);
    const split = climbed([
      { t: 0, at: [0, 0, 0], act: "a", yaw: 0 },
      { t: 1.25, at: [0, 0.5, 0], act: "a" },
      { t: 5, at: [0, 2, 0], act: "a" },
    ]);
    for (const t of [2.5, 3.25]) expect(split(t).hand.distanceTo(whole(t).hand)).toBeLessThan(0.01);
  });

  test("a rising loop on level cues says it needs a height", () => {
    const { person } = skinnedRig();
    const show = perform(person, { a: { motion: climb() } }, [
      { t: 0, at: [0, 0], act: "a", yaw: 0 },
      { t: 5, at: [0, 2], act: "a" },
    ]);
    expect(show.warnings.join()).toContain("stays level");
  });

  const jump = () =>
    clipOf("jump", 1.2, [
      [0, 0.95, 0],
      [0, 0.95, 0],
      [0, 1.25, 0],
      [0, 1.35, 0],
      [0, 1.25, 0],
      [0, 0.95, 0],
      [0, 0.95, 0],
    ]);
  const box = (_: number, z: number) => (z > 0.5 ? 0.6 : 0);

  test.each([
    ["up onto a box", [0, 0], [0, 1], 0.95, 1.55],
    ["down off it", [0, 1], [0, 0], 1.55, 0.95],
  ] as const)("a jump %s flies under gravity and lands on it", (_, from, to, start, end) => {
    const { person, hips } = skinnedRig();
    const show = perform(
      person,
      { a: { motion: jump(), once: true } },
      [
        { t: 0, at: [...from], act: "a", yaw: 0 },
        { t: 2, at: [...to], act: "a" },
      ],
      { groundAt: box },
    );
    const height = (t: number) => (show.at(t), hipsOf(hips).y);
    expect(show.warnings).toEqual([]);
    expect(height(0)).toBeCloseTo(start, 2);
    expect(height(1.9)).toBeCloseTo(end, 2);
    const step = 0.05;
    for (const t of [0.35, 0.45, 0.5])
      expect((height(t + step) - 2 * height(t) + height(t - step)) / step ** 2).toBeCloseTo(-9.81, 0);
  });

  const hipsKeys = (heights: number[]) => heights.map((y): [number, number, number] => [0, y, 0]);
  const drawnFromHigh = [1.75, 1.75, 1.9, 2, 1.6, 0.95, 0.95];
  const drawnToHigh = [0.95, 0.95, 1.6, 2.2, 1.9, 1.75, 1.75];

  test.each([
    ["starts high in its clip", drawnFromHigh, 0.8, 0],
    ["ends high in its clip", drawnToHigh, 0, 0.8],
  ] as const)("a jump that %s stands on both floors between idles", (_, heights, from, to) => {
    const { person, hips } = skinnedRig();
    const idle = clipOf("idle", 1, [[0, 0.95, 0]]);
    const show = perform(
      person,
      { i: { motion: idle }, j: { motion: clipOf("jump", 1.2, hipsKeys([...heights])), once: true } },
      [
        { t: 0, at: [0, 0], act: "i", yaw: 0 },
        { t: 1, at: [0, 0], act: "j" },
        { t: 3, at: [0, 1], act: "i" },
      ],
      { groundAt: (_, z) => (z > 0.5 ? to : from) },
    );
    const height = (t: number) => (show.at(t), hipsOf(hips).y);
    const frames = Array.from({ length: 106 }, (_, i) => height(i / 30));
    frames.slice(1).forEach((y, i) => expect(Math.abs(y - frames[i]!)).toBeLessThan(0.2));
    for (const t of [0.9, 1, 1.1]) expect(height(t)).toBeCloseTo(from + 0.95, 1);
    for (const t of [2.9, 3, 3.5]) expect(height(t)).toBeCloseTo(to + 0.95, 1);
  });

  test("a fall that travels down a slope stays on it instead of flying", () => {
    const fall = () =>
      clipOf(
        "faceFall",
        1,
        [
          [0, 0.95, 0],
          [0, 0.85, 0.4],
          [0, 0.12, 0.9],
        ],
        { Hips: [quat(0), quat(Math.PI / 8), quat(Math.PI / 2)] },
      );
    const groundAt = (_: number, z: number) => -0.4 * z;
    const { person, hips, lowest } = skinnedRig();
    const show = perform(
      person,
      { a: { motion: fall(), once: true } },
      [
        { t: 0, at: [0, 0], act: "a", yaw: 0 },
        { t: 2, at: [0, 0.9], act: "a" },
      ],
      { groundAt },
    );
    const above = (t: number) => {
      show.at(t);
      const at = hipsOf(hips);
      return at.y - groundAt(at.x, at.z);
    };
    expect(above(0.5)).toBeCloseTo(0.85, 1);
    expect(above(1.5)).toBeLessThan(0.2);
    expect(lowest(groundAt)).toBeGreaterThan(-0.02);
  });

  test("a collapse off a height falls under gravity and lands on the lower floor", () => {
    const { person } = skinnedRig();
    const collapse = clipOf(
      "collapse",
      1,
      [
        [0, 0.95, 0],
        [0, 0.95, 0],
        [0, 0.6, 0],
        [0, 0.15, 0],
        [0, 0.15, 0],
      ],
      { Hips: [quat(0), quat(0), quat(-Math.PI / 4), FACE_UP, FACE_UP] },
    );
    const show = perform(person, { a: { motion: collapse, once: true } }, [
      { t: 0, at: [0, 3, 0], act: "a", yaw: 0 },
      { t: 3, at: [0, 0, 0], act: "a" },
    ]);
    const hips = person.getObjectByName("mixamorigHips")!;
    const height = (t: number) => (show.at(t), hipsOf(hips).y);
    const step = 0.1;
    for (const t of [0.6, 0.8, 1])
      expect((height(t + step) - 2 * height(t) + height(t - step)) / step ** 2).toBeCloseTo(-9.81, 0);
    expect(height(2.5)).toBeCloseTo(0.15, 1);
  });
});

const furthestPerFrame = (
  person: THREE.Object3D,
  show: { at: (t: number) => void },
  names: string[],
  seconds: number,
) => {
  const furthest = names.map(() => 0);
  let before: THREE.Vector3[] = [];
  for (let frame = 0; frame <= seconds * 30; frame++) {
    show.at(frame / 30);
    person.updateMatrixWorld(true);
    const now = names.map((name) => boneAt(person, name));
    before.forEach((at, i) => (furthest[i] = Math.max(furthest[i]!, at.distanceTo(now[i]!))));
    before = now;
  }
  return furthest;
};

describe("beside a step or a drop", () => {
  const reachingOut = () =>
    clipOf("reach", 2, [[0, 0.1, 0]], { Hips: [FACE_UP], LeftArm: [quat(0), quat(0, Math.PI / 2)] });
  const arm = ["LeftForeArm", "LeftHand"];

  test.each([0.2, 0.8, -0.2, -0.8])("an arm swung over a %d m edge moves as smoothly as it was drawn", (rise) => {
    const groundAt = (x: number) => (x > 0.35 ? rise : 0);
    const [drawn, rested] = [false, undefined].map((natural) => {
      const { person } = skinnedRig();
      const show = perform(person, { a: { motion: reachingOut(), once: true, natural } }, still(), { groundAt });
      return furthestPerFrame(person, show, arm, 2);
    });
    rested!.forEach((moved, i) => expect(moved - drawn![i]!).toBeLessThan(0.02));
  });

  test.each([0.45, -0.45])("a body dragged over a %d m edge changes height a little at a time", (rise) => {
    const { person } = skinnedRig();
    const show = perform(
      person,
      { a: { motion: lying() } },
      [
        { t: 0, at: [0, 0], act: "a", yaw: 0 },
        { t: 3, at: [0, 2], act: "a" },
      ],
      { groundAt: (_, z) => (z > 1 ? rise : 0) },
    );
    for (const moved of furthestPerFrame(person, show, ["Hips", "LeftHand", "LeftFoot"], 3))
      expect(moved).toBeLessThan(0.15);
  });
});

describe("a clip that goes through its floor", () => {
  const dive = () =>
    clipOf(
      "dive",
      1,
      [
        [0, 0.95, 0],
        [0, 0.5, 0.5],
        [0, -1.2, 1],
      ],
      { Hips: [quat(0), quat(Math.PI / 2), quat(Math.PI * 0.75)] },
    );
  const bones = ["Hips", "Head", "LeftFoot", "RightFoot"];
  const shape = (natural: boolean | undefined, groundAt?: (x: number, z: number) => number) => {
    const { person } = skinnedRig();
    const show = perform(person, { a: { motion: dive(), once: true, natural } }, still(), { groundAt });
    const at = [0.3, 0.6, 0.9].map((t) => {
      show.at(t);
      person.updateMatrixWorld(true);
      return bones.map((name) => boneAt(person, name).toArray());
    });
    return { at, warnings: show.warnings.join() };
  };

  test("a dive with no lower floor is left as drawn, and says what to give it", () => {
    const rested = shape(undefined);
    expect(rested.at).toEqual(shape(false).at);
    expect(rested.warnings).toContain("goes 1.62 m below the ground");
  });

  test("a dive into a floor that groundAt gives is not warned", () => {
    expect(shape(undefined, (_, z) => (z > 0.4 ? -2 : 0)).warnings).toBe("");
  });

  test("a clip that ends a little under the floor is still lifted onto it", () => {
    const { person, lowest } = skinnedRig();
    const slump = clipOf(
      "slump",
      1,
      [
        [0, 0.95, 0],
        [0, -0.05, 0],
      ],
      { Hips: [quat(0), FACE_UP] },
    );
    const show = perform(person, { a: { motion: slump, once: true } }, still());
    show.at(0.999);
    expect(lowest()).toBeGreaterThan(-0.015);
    expect(show.warnings).toEqual([]);
  });
});

test("in a low crawl the elbow goes out to the side and stays above the floor", () => {
  const crawling = () =>
    clipOf("crawl", 1, [[0, 0.15, 0]], {
      Hips: [quat(Math.PI / 2)],
      LeftArm: [quat(-Math.PI / 2)],
      RightArm: [quat(-Math.PI / 2)],
      LeftForeArm: [quat(-Math.PI / 2)],
      RightForeArm: [quat(-Math.PI / 2)],
    });
  const posed = (natural: boolean | undefined) => {
    const { person, lowest } = skinnedRig();
    perform(person, { a: { motion: crawling(), natural } }, still()).at(0);
    person.updateMatrixWorld(true);
    return { elbow: boneAt(person, "LeftForeArm"), lowest: lowest() };
  };
  const drawn = posed(false);
  const rested = posed(undefined);
  expect(drawn.lowest).toBeLessThan(-0.12);
  expect(rested.lowest).toBeGreaterThan(-0.04);
  expect(Math.abs(rested.elbow.x)).toBeGreaterThan(Math.abs(drawn.elbow.x) + 0.1);
});

test("an elbow caught under an arm that lies on the floor is not swung down through it", () => {
  const trapped = () =>
    clipOf("trapped", 1, [[0, 0.1, 0]], {
      Hips: [quat(Math.PI / 2)],
      LeftArm: [quat(-0.6, -0.4)],
      LeftForeArm: [quat(-2.4)],
    });
  const elbow = (natural: boolean | undefined) => {
    const { person } = skinnedRig();
    perform(person, { a: { motion: trapped(), natural } }, still()).at(0);
    person.updateMatrixWorld(true);
    return boneAt(person, "LeftForeArm").y;
  };
  expect(elbow(undefined)).toBeGreaterThan(elbow(false) - 0.02);
});

describe("warnings about height and time", () => {
  const climb = () =>
    clipOf("climb", 1, [
      [0, 1, 0],
      [0, 1.4, 0],
    ]);

  test("a climbing loop that no cue gives a height says it climbs on the spot", () => {
    const { person } = skinnedRig();
    const show = perform(person, { a: { motion: climb() } }, still());
    expect(show.warnings.join()).toContain("so it climbs on the spot");
  });

  const collapse = () =>
    clipOf(
      "collapse",
      1,
      [
        [0, 0.95, 0],
        [0, 0.15, 0],
      ],
      { Hips: [quat(0), FACE_UP] },
    );
  const cutShort: Cue[] = [
    { t: 0, at: [0, 3, 0], act: "a", yaw: 0 },
    { t: 0.3, at: [0, 0, 0], act: "a" },
  ];

  test("a fall whose next cue comes before it lands is named", () => {
    const { person } = skinnedRig();
    const show = perform(person, { a: { motion: collapse(), once: true } }, cutShort);
    expect(show.warnings.join()).toContain("give the fall its time");
  });

  test("a quiet act that lands late says nothing", () => {
    const { person } = skinnedRig();
    const show = perform(person, { a: { motion: collapse(), once: true, quiet: true } }, cutShort);
    expect(show.warnings.join()).not.toContain("give the fall its time");
  });
});
