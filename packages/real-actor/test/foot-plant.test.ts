import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { measureInPlaceLocomotionPace } from "../src/clips";
import {
  type ActSpec,
  type Cue,
  perform,
  type Performer,
  type PerformOptions,
} from "../src/perform";

const bone = (name: string, at: [number, number, number], parent: THREE.Object3D) => {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...at);
  parent.add(b);
  return b;
};

const leggedRig = (scale = 1) => {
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
  person.scale.setScalar(scale);
  person.updateMatrixWorld(true);
  return person;
};

interface LegPose {
  hip: number;
  knee: number;
  roll?: number;
}

const legClip = (
  name: string,
  duration: number,
  pose: (u: number, side: "Left" | "Right") => LegPose,
  hipsAt?: (u: number) => [number, number, number],
) => {
  const times = Array.from({ length: 41 }, (_, i) => (i / 40) * duration);
  const turn = (bend: number, roll: number) =>
    new THREE.Quaternion().setFromEuler(new THREE.Euler(bend, 0, roll)).toArray();
  const tracks: THREE.KeyframeTrack[] = (["Left", "Right"] as const).flatMap((side) => {
    const out = side === "Left" ? 1 : -1;
    const poses = times.map((t) => pose(t / duration, side));
    return (
      [
        ["UpLeg", poses.map((p) => turn(p.hip, out * (p.roll ?? 0)))],
        ["Leg", poses.map((p) => turn(p.knee, 0))],
        ["Foot", poses.map((p) => turn(-p.hip - p.knee, -out * (p.roll ?? 0)))],
      ] as const
    ).map(
      ([part, turns]) =>
        new THREE.QuaternionKeyframeTrack(
          `mixamorig${side}${part}.quaternion`,
          times,
          turns.flat(),
        ),
    );
  });
  if (hipsAt)
    tracks.push(
      new THREE.VectorKeyframeTrack(
        "mixamorigHips.position",
        times,
        times.flatMap((t) => hipsAt(t / duration)),
      ),
    );
  return new THREE.AnimationClip(name, duration, tracks);
};

const reachFor = (ahead: number, height: number): LegPose => {
  const down = 0.9 - height;
  const flex = Math.acos(Math.min(1, (ahead ** 2 + down ** 2) / (2 * 0.43 ** 2) - 1));
  return { hip: -Math.atan2(ahead, down) - flex / 2, knee: flex };
};

const stance = (spread: number) =>
  legClip(`stance ${spread}`, 1, () => ({ hip: -0.25, knee: 0.5, roll: spread }));

const gait = (speed: number, cycle: number, planted: number, lopsided = 0) =>
  legClip(`gait ${speed} ${lopsided}`, cycle, (u, side) => {
    const phase = (u + (side === "Left" ? 0 : 0.5)) % 1;
    const stride = side === "Left" ? 1 - lopsided : 1 + lopsided;
    const half = (speed * planted * cycle) / 2;
    if (phase <= planted) return reachFor(stride * (half - speed * cycle * phase), 0.07);
    const swing = (phase - planted) / (1 - planted);
    return reachFor(
      stride * (-half + 2 * half * THREE.MathUtils.smoothstep(swing, 0, 1)),
      0.07 + 0.12 * Math.sin(Math.PI * swing),
    );
  });

const sitting = () => legClip("sit", 1, () => ({ hip: -1.5, knee: 1.5 }), () => [0, 0.55, 0]);

const hopping = () =>
  legClip("hop", 1, (u, side) => {
    const air = Math.max(0, Math.sin(2 * Math.PI * u));
    return reachFor((side === "Left" ? 0.15 : -0.15) * air, 0.07 + 0.2 * air);
  });

const floating = () =>
  legClip("float", 1, () => ({ hip: -0.25, knee: 0.5 }), () => [0, 1.35, 0]);

const lying = () => legClip("lie", 1, () => ({ hip: 1.45, knee: 0 }), () => [0, 0.2, 0]);

const locked = () => legClip("locked", 1, () => ({ hip: 0.04, knee: -0.08 }));

const acts = (): Record<string, ActSpec> => ({
  narrow: { motion: stance(0) },
  wide: { motion: stance(0.15) },
  loose: { motion: stance(0), feet: "clip" },
  walk: { motion: gait(1, 0.6, 0.6) },
  run: { motion: gait(2.2, 0.5, 0.36) },
  stroll: { motion: gait(1, 1.1, 0.62) },
  limp: { motion: gait(1, 1.1, 0.62, 0.1) },
  skate: { motion: gait(1, 1.1, 0.62), speed: 2.5 },
  sit: { motion: sitting() },
  hop: { motion: hopping() },
  float: { motion: floating() },
  locked: { motion: locked() },
  tall: { motion: legClip("tall", 1, () => ({ hip: -0.08, knee: 0.16 })) },
  lie: { motion: lying() },
});

interface Drawn {
  toes: THREE.Vector3[];
  joints: THREE.Vector3[];
  legs: number[];
  across: number;
  knees: number[];
  headings: number[];
}

const rate = 60;

const play = (
  cues: Cue[],
  seconds: number,
  options: PerformOptions = {},
  { reversed = false, scale = 1 } = {},
) => {
  const person = leggedRig(scale);
  const show = perform(person, acts(), cues, { quiet: true, ...options });
  const [hips, knees, ankles] = ["UpLeg", "Leg", "Foot"].map((part) =>
    ["Left", "Right"].map((s) => person.getObjectByName(`mixamorig${s}${part}`)!),
  );
  const where = (node: THREE.Object3D) => node.getWorldPosition(new THREE.Vector3());
  const frames: Drawn[] = [];
  const order = Array.from({ length: Math.round(seconds * rate) + 1 }, (_, i) => i);
  for (const i of reversed ? order.toReversed() : order) {
    show.at(i / rate);
    const toes = (["L", "R"] as const).map((side) => person.soleNow!(side, new THREE.Vector3()));
    const left = new THREE.Vector3(1, 0, 0).applyQuaternion(person.quaternion);
    const front = new THREE.Vector3(0, 0, 1).applyQuaternion(person.quaternion);
    frames[i] = {
      across: toes[0]!.dot(left) - toes[1]!.dot(left),
      knees: hips!.map((hip, k) => {
        const along = where(ankles![k]!).sub(where(hip));
        const knee = where(knees![k]!).sub(where(hip));
        return knee.addScaledVector(along, -knee.dot(along) / along.lengthSq()).dot(front);
      }),
      headings: ankles!.map((ankle, k) => {
        const along = toes[k]!.clone().sub(where(ankle));
        return Math.atan2(along.x, along.z);
      }),
      toes,
      joints: [...toes, ...knees!.map(where)],
      legs: hips!.map((hip, k) => where(hip).distanceTo(where(ankles![k]!))),
    };
  }
  return frames;
};

const both = (cues: Cue[], seconds: number, options: PerformOptions = {}, scale = 1) => ({
  planted: play(cues, seconds, options, { scale }),
  clip: play(cues, seconds, { ...options, feet: "clip" }, { scale }),
});

const apart = (a: Drawn[], b: Drawn[]) =>
  Math.max(...a.flatMap((frame, i) => frame.joints.map((p, k) => p.distanceTo(b[i]!.joints[k]!))));

const headingLag = (planted: Drawn[], clip: Drawn[]) =>
  Math.max(
    ...planted.flatMap((frame, i) =>
      frame.headings.map((heading, k) => {
        const off = heading - clip[i]!.headings[k]!;
        return Math.abs(Math.atan2(Math.sin(off), Math.cos(off)));
      }),
    ),
  );

const floorOf = (frames: Drawn[]) => Math.min(...frames[0]!.toes.map((toe) => toe.y));

const worstSlide = (frames: Drawn[], floor: number) => {
  let worst = 0;
  for (const side of [0, 1]) {
    let down: THREE.Vector3 | null = null;
    for (const frame of frames) {
      const toe = frame.toes[side]!;
      if (toe.y > floor + 0.015) down = null;
      else worst = Math.max(worst, Math.hypot(toe.x - (down ??= toe).x, toe.z - down.z));
    }
  }
  return worst;
};

const addedJump = (planted: Drawn[], clip: Drawn[]) => {
  let worst = 0;
  for (let i = 1; i < planted.length; i++)
    for (const [k, joint] of planted[i]!.joints.entries())
      worst = Math.max(
        worst,
        joint.distanceTo(planted[i - 1]!.joints[k]!) -
          clip[i]!.joints[k]!.distanceTo(clip[i - 1]!.joints[k]!),
      );
  return worst;
};

const stand = (t: number, act: string, z = 0, more: Partial<Cue> = {}): Cue => ({
  t,
  at: [0, z],
  act,
  ...more,
});

const turning = [stand(0, "narrow", 0, { yaw: 0 }), stand(0.5, "narrow", 0, { yaw: 0.8 })];
const widening = [stand(0, "narrow"), stand(0.5, "wide")];
const stopping = [stand(0, "narrow"), stand(0.5, "walk"), stand(2.35, "narrow", 1.85)];
const catching = [
  stand(0, "narrow"),
  stand(0.5, "walk"),
  stand(2.575, "narrow", 2.075, { fade: 0.2 }),
];
const braking = [stand(0, "narrow"), stand(0.5, "run"), stand(2.3, "narrow", 3.96)];

describe("perform keeps standing feet on their spots", () => {
  test.each([
    ["a turn on the spot", turning, 2, 0.045],
    ["a change to a wider stance", widening, 2, 0.045],
    ["a walk that stops", stopping, 4, 0.045],
    ["a walk that stops as a foot lands", catching, 4, 0.045],
    ["a run that stops", braking, 4, 0.1],
  ])("%s steps the feet over where the clip alone drags them", (_, cues, seconds, slide) => {
    const { planted, clip } = both(cues, seconds);
    expect(worstSlide(clip, floorOf(clip))).toBeGreaterThan(0.08);
    expect(worstSlide(planted, floorOf(clip))).toBeLessThanOrEqual(slide);
    expect(apart([planted.at(-1)!], [clip.at(-1)!])).toBeLessThan(0.07);
  });

  test.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "a slow walk through a corner lifts the foot that would drag (walk phase %d)",
    (seed) => {
      const corner = [
        stand(0, "stroll"),
        stand(1.95, "stroll", 1.95),
        { t: 4, at: [2.05, 1.95], act: "stroll" } as Cue,
      ];
      const { planted, clip } = both(corner, 4, { seed });
      expect(worstSlide(planted, floorOf(clip))).toBeLessThan(0.015);
    },
  );

  test.each([1, 1.22, 1.44])(
    "a foot landing under a nearly straight leg never snaps the knee (stop from %d s)",
    (start) => {
      const cues = [stand(0, "tall"), stand(start, "skate"), stand(start + 1.5, "tall", 1.5)];
      const { planted, clip } = both(cues, start + 2.8);
      let worst = 0;
      planted.forEach((frame, i) =>
        frame.joints.forEach((joint, k) => {
          if (!i || clip[i]!.joints[k]!.distanceTo(clip[i - 1]!.joints[k]!) > 0.01) return;
          worst = Math.max(worst, joint.distanceTo(planted[i - 1]!.joints[k]!));
        }),
      );
      expect(worst).toBeLessThan(0.04);
    },
  );

  test.each([3, 7])(
    "a walk changing its gait does not hold a foot a stride behind (walk phase %d)",
    (seed) => {
      const cues = [stand(0, "walk"), stand(1.4, "stroll", 1.4), stand(2.9, "stroll", 2.9)];
      const { planted, clip } = both(cues, 2.3, { seed });
      expect(apart(planted.slice(84), clip.slice(84))).toBeLessThan(0.12);
    },
  );

  test("a steady walk with uneven legs never hops a foot the clip has down", () => {
    const { planted, clip } = both([stand(0, "limp"), stand(4, "limp", 4)], 4);
    const floor = floorOf(clip);
    const lifts = planted.slice(30, 200).flatMap((frame, i) =>
      frame.toes.map((toe, side) => {
        const down = clip[i + 30]!.toes[side]!;
        return down.y < floor + 0.012 ? toe.y - down.y : 0;
      }),
    );
    expect(Math.max(...lifts)).toBeLessThan(0.02);
  });

  test("a walk set far too fast for its clip leaves no foot behind", () => {
    const { planted, clip } = both([stand(0, "skate"), stand(3, "skate", 7.5)], 3);
    expect(apart(planted, clip)).toBeLessThan(0.2);
    expect(addedJump(planted, clip)).toBeLessThan(0.1);
  });

  test("a wide turn does not stretch the legs further than the clip does", () => {
    const { planted, clip } = both(
      [stand(0, "wide", 0, { yaw: 0 }), stand(0.5, "wide", 0, { yaw: 2.8 })],
      2,
    );
    const longer = planted.flatMap((frame, i) => frame.legs.map((leg, k) => leg - clip[i]!.legs[k]!));
    expect(Math.max(...longer)).toBeLessThan(0.018);
  });

  test("a turn steps one foot at a time", () => {
    const { planted, clip } = both(turning, 2);
    const floor = floorOf(clip);
    for (const frame of planted)
      expect(Math.min(...frame.toes.map((toe) => toe.y))).toBeLessThan(floor + 0.025);
  });

  test.each([1, 1.25])("a quick turn on the spot takes the feet round with it at scale %d", (scale) => {
    for (const act of ["narrow", "wide"]) {
      const cues = [stand(0, act, 0, { yaw: 0 }), stand(0.5, act, 0, { yaw: 3 })];
      const { planted, clip } = both(cues, 2, {}, scale);
      expect(Math.min(...planted.map((frame) => frame.across))).toBeGreaterThan(0.08 * scale);
      expect(apart([planted.at(-1)!], [clip.at(-1)!])).toBeLessThan(0.07 * scale);
      expect(headingLag(planted, clip)).toBeLessThan(0.75);
    }
  });

  test.each([
    ["stroll", -45, 1.7],
    ["walk", 90, 1.95],
    ["walk", 180, 1.95],
  ])("a %s round a %i degree corner keeps the feet apart and facing along", (act, degrees, at) => {
    const turn = THREE.MathUtils.degToRad(degrees);
    const cues = [
      stand(0, act),
      stand(at, act, at),
      { t: 4, at: [2 * Math.sin(turn), at + 2 * Math.cos(turn)], act } as Cue,
    ];
    const { planted, clip } = both(cues, 4);
    expect(Math.min(...planted.map((frame) => frame.across))).toBeGreaterThan(0.15);
    expect(headingLag(planted, clip)).toBeLessThan(0.75);
  });

  test("a leg the clip locks straight still bends its knee forward", () => {
    const { planted, clip } = both(
      [stand(0, "locked", 0, { yaw: 0 }), stand(0.5, "locked", 0, { yaw: 0.8 })],
      2,
    );
    const lowest = (frames: Drawn[]) => Math.min(...frames.flatMap((frame) => frame.knees));
    expect(lowest(planted)).toBeGreaterThan(lowest(clip) - 0.005);
  });

  test.each([
    [
      "a turn that has just started",
      [
        stand(0, "narrow", 0, { yaw: 0 }),
        stand(0.5, "narrow", 0, { yaw: 1.5 }),
        stand(0.8, "lie", 0, { yaw: 1.5 }),
      ],
    ],
    [
      "a walk that has just stopped",
      [stand(0, "walk"), stand(1.45, "narrow", 1.45), stand(1.7, "lie", 1.45)],
    ],
  ])("lying down out of %s only eases the feet back to the clip", (_, cues) => {
    const { planted, clip } = both(cues, 3);
    expect(addedJump(planted, clip)).toBeLessThan(0.05);
    expect(apart(planted.slice(-30), clip.slice(-30))).toBeLessThan(1e-6);
  });

  test("starting, running and stopping add no one-frame jump and leave no leg behind", () => {
    const cues = [
      stand(0, "narrow"),
      stand(0.5, "run"),
      stand(2.5, "walk", 4.4),
      stand(3.5, "run", 5.4),
      stand(4.5, "narrow", 7.6),
    ];
    const { planted, clip } = both(cues, 6);
    expect(addedJump(planted, clip)).toBeLessThan(0.05);
    expect(apart(planted, clip)).toBeLessThan(0.3);
  });

  test("a time draws the same feet whatever was drawn before it", () => {
    const forward = play(stopping, 4);
    const backward = play(stopping, 4, {}, { reversed: true });
    expect(apart(forward, backward)).toBeLessThan(1e-6);
  });

  test("nothing steps or blends across a cut", () => {
    const cues = [stand(0, "narrow"), stand(0.5, "wide", 0, { fade: 0 })];
    const { planted, clip } = both(cues, 1.5);
    expect(apart(planted.slice(30), clip.slice(30))).toBeLessThan(1e-6);
  });

  const step = (x: number) => (x > 0 ? 0.12 : 0);

  test("a foot is on the ground under it from the first frame and after it steps", () => {
    const planted = play(turning, 2, { groundAt: step });
    const flat = play(turning, 2);
    for (const i of [0, planted.length - 1])
      for (const side of [0, 1]) {
        const toe = planted[i]!.toes[side]!;
        expect(toe.y - step(toe.x)).toBeCloseTo(flat[i]!.toes[side]!.y, 2);
      }
    expect(planted[1]!.joints[0]!.distanceTo(planted[0]!.joints[0]!)).toBeLessThan(0.01);
    expect(addedJump(planted, play(turning, 2, { groundAt: step, feet: "clip" }))).toBeLessThan(0.05);
  });

  test.each([
    ["an act that asks for its clip's feet", [stand(0, "loose", 0, { yaw: 0 }), stand(0.5, "loose", 0, { yaw: 0.8 })]],
    ["a seated person who turns", [stand(0, "sit", 0, { yaw: 0 }), stand(0.5, "sit", 0, { yaw: 0.8 })]],
    ["a clip that hops on the spot", [stand(0, "hop"), stand(2, "hop")]],
    ["a person hanging in the air who turns", [stand(0, "float", 0, { yaw: 0 }), stand(0.5, "float", 0, { yaw: 0.8 })]],
    ["a standing person the cues carry along", [stand(0, "narrow"), stand(2, "narrow", 3)]],
    ["a walk up a ladder", [{ t: 0, at: [0, 0, 0], act: "walk" }, { t: 2, at: [0, 2, 0.4], act: "walk" }] as Cue[]],
  ])("%s is drawn as the clip has it", (_, cues) => {
    const { planted, clip } = both(cues, 2);
    expect(apart(planted, clip)).toBeLessThan(1e-6);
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

const toeRig = (scale = 1) => {
  const person = new THREE.Group();
  bone("mixamorigHips", [0, 0, 0], person);
  bone("mixamorigLeftToeBase", [0.1, 0, 0], person);
  bone("mixamorigRightToeBase", [-0.1, 0, 0], person);
  person.scale.setScalar(scale);
  person.updateMatrixWorld(true);
  return person;
};

const walkAt = (spec: Partial<ActSpec>, distance: number, scale = 1) =>
  perform(toeRig(scale), { walk: { motion: skimmingWalk(), ...spec } }, [
    { t: 0, at: [0, 0], act: "walk" },
    { t: 2, at: [0, distance], act: "walk" },
  ]);

describe("perform walking speed", () => {
  test("a swing toe skimming under the standing one does not hide the walk's pace", () => {
    expect(measureInPlaceLocomotionPace(toeRig(), skimmingWalk())).toBeCloseTo(1.6, 1);
  });

  test("a bigger person walks as much faster", () => {
    expect(walkAt({}, 4.8, 1.5).facts.walk!.speed).toBeCloseTo(2.4, 1);
  });

  test("a bigger person also goes as much further on a clip that travels", () => {
    const striding = legClip("march", 1, () => ({ hip: -0.25, knee: 0.5 }), (u) => [0, 0.95, 1.2 * u]);
    const show = perform(leggedRig(1.5), { march: { motion: striding } }, [stand(0, "march")], {
      quiet: true,
    });
    expect(show.facts.march!.speed).toBeCloseTo(1.8, 1);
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
