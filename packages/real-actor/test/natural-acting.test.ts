import { describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";

import { ARKIT_EXPRESSIONS } from "../src/expressions";
import { setFace } from "../src/face";
import { moodFromNames } from "../src/natural-mood";
import { type Cue, perform, type PerformOptions } from "../src/perform";
import { bone, clip, fists, rig } from "./natural-rig";

const SHAPES = [
  ...new Set([
    ...Object.values(ARKIT_EXPRESSIONS).flatMap((weights) => Object.keys(weights)),
    ...["Left", "Right"].flatMap((side) =>
      ["eyeBlink", "eyeLookIn", "eyeLookOut", "eyeLookUp", "eyeLookDown"].map((k) => k + side),
    ),
  ]),
];

const sitting = new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0.5, 0, 0, 0.5, 0]);

const body = () => {
  const { person, face } = rig();
  person.remove(face);
  const geometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const zero = new Float32Array(geometry.getAttribute("position").count * 3);
  geometry.morphAttributes.position = SHAPES.map(() => new THREE.BufferAttribute(zero, 3));
  const mesh = new THREE.Mesh(geometry);
  mesh.morphTargetDictionary = Object.fromEntries(SHAPES.map((name, i) => [name, i]));
  mesh.morphTargetInfluences = SHAPES.map(() => 0);
  person.add(mesh);
  const chest = bone("mixamorigSpine2", [0, 0.3, 0], person.getObjectByName("mixamorigHips")!);
  const head = bone("mixamorigHead", [0, 0.1, 0], bone("mixamorigNeck", [0, 0.2, 0], chest));
  person.updateMatrixWorld(true);
  const idle = clip("Idle_Loop", fists);
  const acts = {
    idle,
    cheer: clip("Cheering_Loop", fists),
    talk: clip("Idle_Talking_Loop", fists),
    walk: clip("Walk_Loop", fists),
    sit: clip("Sitting_Idle_Loop", [...fists, sitting]),
    sleep: clip("Sleeping_Loop", fists),
  };
  let show: ReturnType<typeof perform>;
  const at = (t: number) => {
    show.at(t);
    const weight = (name: string) => mesh.morphTargetInfluences![SHAPES.indexOf(name)]!;
    person.updateMatrixWorld(true);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(
      head.getWorldQuaternion(new THREE.Quaternion()),
    );
    return {
      weight,
      all: () => [...mesh.morphTargetInfluences!],
      headYaw: THREE.MathUtils.radToDeg(Math.atan2(forward.x, forward.z)),
      headPitch: THREE.MathUtils.radToDeg(Math.asin(forward.y)),
      bodyYaw: THREE.MathUtils.radToDeg(person.rotation.y),
    };
  };
  const direct = (cues: Cue[], options: PerformOptions = {}) => {
    show = perform(person, acts, cues, options);
    return { person, at };
  };
  return { person, direct };
};

const acting = (cues: Cue[], options: PerformOptions = {}) => body().direct(cues, options);

const frames = (from: number, to: number) =>
  Array.from({ length: Math.round((to - from) * 30) }, (_, i) => from + i / 30);
const turned = (to: number, from: number) => THREE.MathUtils.euclideanModulo(to - from + 180, 360) - 180;
const stand = { t: 0, at: [0, 0] as [number, number], act: "idle", yaw: 0 };

describe("a living face", () => {
  test("a mood holds until a later cue changes it, and changes without passing through neutral", () => {
    const { at } = acting([stand, { ...stand, t: 0.5, face: "smile" }, { ...stand, t: 8, face: "fear" }]);
    for (const t of frames(2, 8)) expect(at(t).weight("mouthSmileLeft")).toBeGreaterThan(0.25);
    for (const t of frames(8, 11)) {
      const { weight } = at(t);
      expect(Math.max(weight("mouthSmileLeft") / 0.52, weight("browInnerUp") / 0.85)).toBeGreaterThan(0.3);
    }
    expect(at(11).weight("browInnerUp")).toBeGreaterThan(0.6);
    expect(at(11).weight("mouthSmileLeft")).toBeLessThan(0.15);
  });

  test("an act's name brings its face, and a mood on the cue wins over it", () => {
    const cheer = { ...stand, act: "cheer" };
    expect(acting([cheer]).at(2).weight("mouthSmileLeft")).toBeGreaterThan(0.25);
    const sad = acting([{ ...cheer, face: "sad" }]).at(2);
    expect(sad.weight("mouthSmileLeft")).toBeLessThan(0.15);
    expect(sad.weight("mouthFrownLeft")).toBeGreaterThan(0.3);
    expect(acting([cheer], { natural: false }).at(2).all().every((w) => w === 0)).toBe(true);
  });

  test("setFace after at(t) wins for the keys it is given", () => {
    const { person, at } = acting([{ ...stand, face: "smile", look: [2, 1.55, 1] }]);
    const { weight } = at(3);
    const performed = weight("mouthSmileRight");
    expect(performed).toBeGreaterThan(0.2);
    expect(weight("eyeLookOutLeft")).toBeGreaterThan(0.1);
    setFace(person, { mouthSmileLeft: 0, eyeLookUpLeft: 0.5 });
    expect(weight("mouthSmileLeft")).toBe(0);
    expect(weight("mouthSmileRight")).toBe(performed);
    expect(weight("eyeLookOutLeft")).toBe(0);
  });
});

describe("looking", () => {
  const target: [number, number, number] = [2, 1.55, 1];

  test("the eyes reach the target first and the head follows", () => {
    const { at } = acting([stand, { ...stand, t: 1, look: target }]);
    const early = at(1.3);
    const eyesEarly = early.weight("eyeLookOutLeft");
    expect(eyesEarly).toBeGreaterThan(0.6);
    expect(early.headYaw).toBeLessThan(15);
    const settled = at(3);
    expect(settled.headYaw).toBeGreaterThan(30);
    expect(settled.weight("eyeLookOutLeft")).toBeLessThan(eyesEarly);
  });

  test("a target passing behind never snaps or breaks the neck", () => {
    const circling = (t: number) =>
      new THREE.Vector3(1.5 * Math.sin(t), 1.55, 1.5 * Math.cos(t));
    const { at } = acting([{ ...stand, look: circling }]);
    let last = at(0).headYaw;
    let widest = 0;
    for (const t of frames(0, 7)) {
      const { headYaw } = at(t);
      expect(Math.abs(headYaw)).toBeLessThan(80);
      expect(Math.abs(headYaw - last)).toBeLessThan(6);
      last = headYaw;
      widest = Math.max(widest, Math.abs(headYaw));
    }
    expect(widest).toBeGreaterThan(40);
  });

  test("with no yaw of its own, a standing cue turns the body toward the target", () => {
    const { at } = acting([
      { t: 0, at: [0, 0], act: "idle" },
      { t: 1, at: [0, 0], act: "idle", look: [2, 1.55, -0.5] },
    ]);
    expect(at(4).bodyYaw).toBeGreaterThan(70);
    expect(at(4).bodyYaw).toBeLessThan(105);
  });
});

describe("cues that overlap", () => {
  const free = { t: 0, at: [0, 0] as [number, number], act: "idle" };

  test("a new cue in the middle of a turn carries the turn on", () => {
    const behind: [number, number, number] = [0.2, 1.5, -2];
    const { at } = acting([free, { ...free, t: 1, look: behind }, { ...free, t: 1.5, act: "talk" }]);
    let last = at(1).bodyYaw;
    for (const t of frames(1, 4)) {
      const { bodyYaw } = at(t);
      expect(Math.abs(bodyYaw - last)).toBeLessThan(8);
      last = bodyYaw;
    }
    expect(last).toBeGreaterThan(140);
  });

  test("sitting down while looking at something moves the head over the fade", () => {
    const { at } = acting([
      { ...stand, look: [0.3, 1.4, 1] },
      { ...stand, t: 2, act: "sit", fade: 0.5 },
    ]);
    let last = at(1.9).headPitch;
    for (const t of frames(1.9, 3)) {
      const { headPitch } = at(t);
      expect(Math.abs(headPitch - last)).toBeLessThan(4);
      last = headPitch;
    }
    expect(last).toBeGreaterThan(at(1.9).headPitch + 8);
  });

  test("a face guessed from an act's name lets go when the next act has no feeling", () => {
    const { at } = acting([{ ...stand, act: "sleep" }, { ...stand, t: 3 }]);
    expect(at(2).weight("eyeBlinkLeft")).toBeGreaterThan(0.8);
    const open = frames(6, 9).filter((t) => at(t).weight("eyeBlinkLeft") < 0.5);
    expect(open.length).toBeGreaterThan(80);
  });

  test("a mood held back until its target is seen never overtakes the next one", () => {
    const { at } = acting([
      stand,
      { ...stand, t: 2, look: [2.5, 1.5, -0.3], face: "fear" },
      { ...stand, t: 2.4, face: "smile" },
    ]);
    expect(at(6).weight("mouthSmileLeft")).toBeGreaterThan(0.25);
    expect(at(6).weight("browInnerUp")).toBeLessThan(0.4);
  });

  test("stopping with an old target behind brings the head round gently, not in one frame", () => {
    const { at } = acting([
      { ...free, look: [0, 1.55, 2.5] },
      { ...free, t: 2.5, act: "walk" },
      { ...free, t: 4.5, at: [0, -2.8] },
    ]);
    let last = at(4).headYaw;
    for (const t of frames(4, 7)) {
      const { headYaw } = at(t);
      expect(Math.abs(turned(headYaw, last))).toBeLessThan(12);
      last = headYaw;
    }
    expect(Math.abs(turned(at(7).headYaw, 0))).toBeLessThan(40);
  });

  const glancedBack = [stand, { ...free, t: 1, look: [0.3, 1.55, -5] }] as Cue[];
  const walkedOff = [
    { ...free, look: [0, 1.55, 2.5] },
    { ...free, t: 2.5, act: "walk" },
    { ...free, t: 4.5, at: [0, -2.8] },
  ] as Cue[];
  test.each([
    ["walking to it", glancedBack, [{ t: 1.7, at: [0, 0], act: "walk" }, { t: 4.3, at: [0.2, -3.3], act: "idle" }]],
    ["turning to it by hand", glancedBack, [{ t: 1.7, at: [0, 0], act: "talk", yaw: 3 }]],
    ["stopping and walking back", walkedOff, [{ t: 5, at: [0, -2.8], act: "walk" }, { t: 7, at: [0, 0], act: "idle" }]],
    ["stopping and turning to someone else", walkedOff, [{ t: 4.9, at: [0, -2.8], act: "talk", look: [3, 1.55, -2.8] }]],
  ] as [string, Cue[], Cue[]][])("the head never jumps when a person looking behind goes on by %s", (_, before, next) => {
    const { at } = acting([...before, ...next]);
    const start = next[0]!.t - 0.1;
    let last = at(start).headYaw;
    for (const t of frames(start, start + 1.5)) {
      const { headYaw } = at(t);
      expect(Math.abs(turned(headYaw, last))).toBeLessThan(16);
      last = headYaw;
    }
  });

  test("a hard cut shows the new facing, gaze and face at once", () => {
    const { at } = acting([
      { ...free, face: "sad" },
      { ...free, t: 1, look: [0.3, 1.55, -2] },
      { ...free, t: 5, yaw: 0, fade: 0, look: "ahead", face: "smile" },
    ]);
    expect(at(4.9).weight("mouthFrownLeft")).toBeGreaterThan(0.2);
    expect(at(5).weight("mouthFrownLeft")).toBeLessThan(0.01);
    expect(at(5).weight("mouthSmileLeft")).toBeGreaterThan(0.25);
    expect(Math.abs(at(4.9).bodyYaw)).toBeGreaterThan(100);
    const { bodyYaw, headYaw } = at(5);
    expect(Math.abs(bodyYaw)).toBeLessThan(1);
    expect(Math.abs(headYaw)).toBeLessThan(3);
  });

  test("a prop put in place after perform() is what the person turns to", () => {
    const prop = new THREE.Object3D();
    const { at } = acting([stand, { ...free, t: 1, look: prop }]);
    prop.position.set(3, 1, 0);
    expect(Math.abs(at(4).bodyYaw - 75)).toBeLessThan(1);
  });

  test("a watched prop that moves is warned about once, and one that stays is not", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const ball = new THREE.Object3D();
    ball.position.set(3, 1, 0);
    const { at } = acting([stand, { ...free, t: 1, look: ball }]);
    [0, 2, 4].forEach(at);
    expect(warn).not.toHaveBeenCalled();
    ball.position.set(-3, 1, 0);
    [4, 5].forEach(at);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("(t) =>");
    warn.mockRestore();
  });

  test("a watcher of something that moves by film time faces the same way, whichever frame is drawn first", () => {
    const facing = (times: number[]) => {
      const { at } = acting([stand, { ...free, t: 1, look: (t) => [2 * t - 6, 1, 1] }]);
      return times.map((t) => at(t).bodyYaw).at(-1)!;
    };
    const played = facing([0, 1, 2, 3, 4, 5, 6]);
    expect(Math.abs(played)).toBeGreaterThan(40);
    expect(facing([6])).toBeCloseTo(played, 6);
    expect(facing([3, 6])).toBeCloseTo(played, 6);
  });

  test("two people who look at each other both turn, whichever is performed first", () => {
    const pair = (bFirst: boolean) => {
      const a = body();
      const b = body();
      const directA = () => a.direct([{ ...free, look: b.person }]);
      const directB = () => b.direct([{ ...free, at: [2, -1], look: a.person }]);
      const [second, first] = bFirst ? [directA, directB] : [directB, directA];
      const one = first();
      const two = second();
      const [shownA, shownB] = bFirst ? [two, one] : [one, two];
      return [shownA.at(3).bodyYaw, shownB.at(3).bodyYaw];
    };
    for (const [a, b] of [pair(false), pair(true)]) {
      expect(Math.abs(a! - 117)).toBeLessThan(25);
      expect(Math.abs(b! + 63)).toBeLessThan(25);
    }
  });
});

test("an act's name is read by whole words, and a knockout keeps its eyes open", () => {
  for (const name of ["paintWall", "yellow", "crystal", "sober", "fearless", "notScared", "wakeFromSleep"])
    expect(moodFromNames(name)).toBeUndefined();
  expect(moodFromNames("unconscious", "Knocked_Out_Falling_To_Back")).toBeUndefined();
  expect(moodFromNames("walkAngrily")).toBe("angry");
  expect(moodFromNames("Sitting_And_Smiling")).toBe("smile");
  expect(moodFromNames("Woman_Cries")).toBe("grief");
  expect(moodFromNames("Standing_Screaming")).toBe("fear");
});

test("any order of seeking draws the same face and head", () => {
  const cues = [
    { ...stand, look: "around" as const },
    { ...stand, t: 2, face: "angry" as const, look: [1, 1.2, 1] as [number, number, number] },
  ];
  const forward = acting(cues);
  const times = [0.3, 2.1, 2.4, 5, 9.7];
  const seen = times.map((t) => {
    const frame = forward.at(t);
    return [...frame.all(), frame.headYaw];
  });
  expect(seen[2]).not.toEqual(seen[3]);
  const backward = acting(cues);
  for (const [i, t] of [...times.entries()].reverse()) {
    const frame = backward.at(t);
    [...frame.all(), frame.headYaw].forEach((v, k) => expect(v).toBeCloseTo(seen[i]![k]!, 6));
  }
});
