import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { measureInPlaceLocomotionPace } from "../src/clips";
import { type Cue, perform, type Performer, type PerformOptions } from "../src/perform";

const bone = (name: string, at: [number, number, number], parent: THREE.Object3D) => {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...at);
  parent.add(b);
  return b;
};

const leggedRig = () => {
  const person = new THREE.Group() as Performer;
  const hips = bone("mixamorigHips", [0, 0.95, 0], person);
  for (const [side, x] of [
    ["Left", 0.1],
    ["Right", -0.1],
  ] as const) {
    const upper = bone(`mixamorig${side}UpLeg`, [x, -0.05, 0], hips);
    const lower = bone(`mixamorig${side}Leg`, [0, -0.43, 0], upper);
    const foot = bone(`mixamorig${side}Foot`, [0, -0.43, 0], lower);
    bone(`mixamorig${side}ToeBase`, [0, -0.06, 0.13], foot);
  }
  person.updateMatrixWorld(true);
  return person;
};

const stance = (spread: number) =>
  new THREE.AnimationClip(
    `stance ${spread}`,
    1,
    (
      [
        ["Left", 1],
        ["Right", -1],
      ] as const
    ).flatMap(([side, out]) =>
      (
        [
          ["UpLeg", -0.25, out * spread],
          ["Leg", 0.5, 0],
          ["Foot", -0.25, -out * spread],
        ] as const
      ).map(([part, bend, roll]) => {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(bend, 0, roll)).toArray();
        return new THREE.QuaternionKeyframeTrack(
          `mixamorig${side}${part}.quaternion`,
          [0, 1],
          [...q, ...q],
        );
      }),
    ),
  );

const times = Array.from({ length: 121 }, (_, i) => i / 60);

const solesAt = (show: ReturnType<typeof perform>, person: Performer, t: number) => {
  show.at(t);
  return (["L", "R"] as const).map((side) => person.soleNow!(side, new THREE.Vector3()));
};

const worstSlide = (tracks: THREE.Vector3[][], floor: number) => {
  let worst = 0;
  for (const side of [0, 1]) {
    let down: THREE.Vector3 | null = null;
    for (const frame of tracks) {
      const toe = frame[side]!;
      if (toe.y > floor + 0.01) down = null;
      else worst = Math.max(worst, Math.hypot(toe.x - (down ??= toe).x, toe.z - down.z));
    }
  }
  return worst;
};

const run = (cues: Cue[], options: PerformOptions = {}, order = times) => {
  const person = leggedRig();
  const show = perform(
    person,
    { narrow: { motion: stance(0) }, wide: { motion: stance(0.15) } },
    cues,
    options,
  );
  const floor = Math.min(...solesAt(show, person, 0).map((toe) => toe.y));
  const tracks: THREE.Vector3[][] = [];
  for (const t of order) tracks[times.indexOf(t)] = solesAt(show, person, t);
  return { tracks, floor };
};

const switches: [string, Cue[]][] = [
  [
    "a turn on the spot",
    [
      { t: 0, at: [0, 0], act: "narrow", yaw: 0 },
      { t: 0.5, at: [0, 0], act: "narrow", yaw: 0.8 },
    ],
  ],
  [
    "a change to a wider stance",
    [
      { t: 0, at: [0, 0], act: "narrow" },
      { t: 0.5, at: [0, 0], act: "wide" },
    ],
  ],
];

describe("perform keeps standing feet on their spots", () => {
  test.each(switches)("%s steps the feet over where the clip alone drags them", (_, cues) => {
    const planted = run(cues);
    const clip = run(cues, { feet: "clip" });
    expect(worstSlide(clip.tracks, clip.floor)).toBeGreaterThan(0.08);
    expect(worstSlide(planted.tracks, planted.floor)).toBeLessThanOrEqual(0.04);
    for (const side of [0, 1])
      expect(planted.tracks.at(-1)![side]!.distanceTo(clip.tracks.at(-1)![side]!)).toBeLessThan(0.07);
  });

  test("a time draws the same feet whatever was drawn before it", () => {
    const cues = switches[0]![1];
    const forward = run(cues).tracks;
    const backward = run(cues, {}, times.toReversed()).tracks;
    for (const [i, frame] of forward.entries())
      for (const side of [0, 1])
        expect(backward[i]![side]!.distanceTo(frame[side]!)).toBeLessThan(1e-6);
  });

  test("nothing steps or blends across a cut", () => {
    const cues: Cue[] = [
      { t: 0, at: [0, 0], act: "narrow" },
      { t: 0.5, at: [0, 0], act: "wide", fade: 0 },
    ];
    const planted = run(cues).tracks;
    const clip = run(cues, { feet: "clip" }).tracks;
    for (let i = times.indexOf(0.5); i < times.length; i++)
      for (const side of [0, 1])
        expect(planted[i]![side]!.distanceTo(clip[i]![side]!)).toBeLessThan(1e-6);
  });
});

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

const toeRig = () => {
  const person = new THREE.Group();
  bone("mixamorigHips", [0, 0, 0], person);
  bone("mixamorigLeftToeBase", [0.1, 0, 0], person);
  bone("mixamorigRightToeBase", [-0.1, 0, 0], person);
  person.updateMatrixWorld(true);
  return person;
};

describe("perform walking speed", () => {
  test("a swing toe skimming under the standing one does not hide the walk's pace", () => {
    expect(measureInPlaceLocomotionPace(toeRig(), skimmingWalk())).toBeCloseTo(1.6, 1);
  });

  test.each([
    [2.4, ["act walk: speed 2.4 but its clip's feet move at 1.60 m/s"]],
    [1.6, []],
  ])("a hand-set speed of %f is checked against the clip's feet", (speed, warnings) => {
    const show = perform(toeRig(), { walk: { motion: skimmingWalk(), speed } }, [
      { t: 0, at: [0, 0], act: "walk" },
      { t: 2, at: [0, 2 * speed], act: "walk" },
    ]);
    const named = show.warnings.filter((w) => w.includes("feet move"));
    expect(named.map((w) => w.split(", so")[0])).toEqual(warnings);
  });
});
