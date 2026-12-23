import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { type Cue, perform } from "../src/perform";
import {
  acts,
  addedJump,
  apart,
  both,
  type Drawn,
  fastest,
  floorOf,
  gait,
  headingLag,
  jolts,
  kneeling,
  locked,
  lying,
  play,
  rate,
  reachFor,
  stance,
  worstSlide,
} from "./foot-rig";
import { legClip, leggedRig, stand } from "./leg-rig";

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
      const { planted } = both(cues, start + 2.8);
      const stopping = planted.slice(Math.round((start + 0.75) * rate));
      expect(Math.max(...jolts(stopping))).toBeLessThan(0.04);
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

  test.each(["narrow", "wide"])("a planted foot is not swung round under a quick turn, %s stance", (act) => {
    const cues = [stand(0, act, 0, { yaw: 0 }), stand(0.5, act, 0, { yaw: 3 })];
    const { planted, clip } = both(cues, 2);
    expect(worstSlide(planted, floorOf(clip))).toBeLessThan(0.03);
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
    const lying = Math.round(cues.at(-1)!.t * rate);
    expect(addedJump(planted.slice(lying), clip.slice(lying))).toBeLessThan(0.05);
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
    const usual = fastest(clip);
    fastest(planted).forEach((step, joint) => expect(step).toBeLessThan(usual[joint]! + 0.03));
  });

  test.each([2.8, 3.1, 3.4, 3.7, 4])(
    "a walk ends on a planted step without skating the trailing foot (%d s long)",
    (seconds) => {
      const cues = [stand(0, "narrow"), stand(0.5, "stroll"), stand(0.5 + seconds, "narrow", 2.5)];
      const { planted, clip } = both(cues, seconds + 2, { seed: 3 });
      const last = planted.slice(Math.round((seconds - 0.5) * rate));
      expect(worstSlide(last, floorOf(clip))).toBeLessThan(0.01);
    },
  );

  test("setting off to a point behind turns the shoes with the body, never round in a frame", () => {
    const away = { t: 4, at: [0, -3], act: "narrow" } as Cue;
    const { planted, clip } = both([stand(0, "narrow", 0, { yaw: 0 }), stand(0.5, "stroll"), away], 3);
    const spin = (frames: Drawn[]) => headingLag(frames.slice(1), frames.slice(0, -1));
    const lag = headingLag(planted, clip);
    expect(lag).toBeGreaterThan(0.3);
    expect(lag).toBeLessThan(0.75);
    expect(spin(planted)).toBeLessThan(spin(clip) + 0.1);
  });

  test.each([
    ["crouch", 0.01],
    ["squat", 0.01],
    ["lunge", 0.015],
    ["sit", 0.015],
  ] as const)("a walk that ends in a %s still lands on a planted step", (low, most) => {
    const cues = [stand(0, "narrow"), stand(0.5, "stroll"), stand(3.6, low, 2.5)];
    const { planted, clip } = both(cues, 5.1, { seed: 3 });
    const last = planted.slice(Math.round(2.6 * rate));
    expect(worstSlide(last, floorOf(clip))).toBeLessThan(most);
  });

  test.each(["crouch", "squat", "lunge", "sit"])("a run that ends in a %s sinks over its last step", (low) => {
    const cues = [stand(0, "narrow"), stand(0.5, "run"), stand(3.6, low, 6)];
    const person = leggedRig();
    const { at } = perform(person, acts(), cues, { quiet: true, seed: 3 });
    const hips = person.getObjectByName("mixamorigHips")!;
    const heights = Array.from({ length: 60 }, (_, i) => {
      at(2.5 + i / 30);
      return hips.getWorldPosition(new THREE.Vector3()).y;
    });
    const falls = heights.slice(1).map((height, i) => heights[i]! - height);
    expect(Math.max(...falls)).toBeLessThan(0.065);
  });

  test("a walk that ends kneeling on a raised toe never throws that foot up in one frame", () => {
    const frames = play([stand(0, "narrow"), stand(0.5, "stroll"), stand(3.6, "kneel", 2.5)], 4, { seed: 3 });
    const folds = frames.slice(1).flatMap(({ legs }, i) => legs.map((leg, k) => Math.abs(leg - frames[i]!.legs[k]!)));
    expect(Math.max(...folds)).toBeLessThan(0.045);
  });

  test("a run that sinks into a low pose keeps its feet as near the floor as it does", () => {
    const frames = play([stand(0, "narrow"), stand(0.5, "run"), stand(3, "lunge", 4.3)], 3, { seed: 3 });
    let air = 0;
    const longest = Math.max(...frames.map(({ toes }) => (air = toes.every(({ y }) => y > 0.04) ? air + 1 : 0)));
    expect(longest / rate).toBeLessThan(0.15);
  });

  test("a time draws the same feet whatever was drawn before it", () => {
    const forward = play(stopping, 4);
    const backward = play(stopping, 4, {}, { reversed: true });
    expect(apart(forward, backward)).toBeLessThan(1e-6);
  });

  test("a swinging foot whose toe skims the ground is not a footfall", () => {
    const skimming = legClip("skim", 1, (u, side) => {
      const at = (u + (side === "Left" ? 0 : 0.5)) % 1;
      if (at < 0.6) return reachFor(0.3 - at, 0);
      const swing = (at - 0.6) / 0.4;
      return { ...reachFor(-0.3 + 0.6 * swing, 0.12 * Math.sin(Math.PI * swing)), toe: 0.8 * Math.sin(Math.PI * swing) };
    });
    const steps = perform(
      leggedRig(),
      { ...acts(), skim: { motion: skimming } },
      [stand(0, "skim"), stand(5, "narrow", 5)],
      { quiet: true },
    ).footfalls(1, 4);
    expect(steps.length).toBe(6);
    for (let i = 1; i < steps.length; i++) expect(steps[i]!.foot).not.toBe(steps[i - 1]!.foot);
  });

  test("footfalls land when the foot meets a slope, as they do on the flat", () => {
    const landings = (slope: number) =>
      perform(leggedRig(), acts(), [stand(0, "walk"), stand(5, "narrow", 5, { fade: 0 })], {
        groundAt: (_, z) => slope * z,
        quiet: true,
      }).footfalls(0.5, 4.5);
    const flat = landings(0);
    expect(flat.length).toBeGreaterThan(5);
    const uphill = landings(0.18);
    expect(uphill.map((step) => step.foot)).toEqual(flat.map((step) => step.foot));
    uphill.forEach((step, i) => expect(Math.abs(step.t - flat[i]!.t)).toBeLessThan(0.07));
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
    ["a dancer whose toes hardly move", [stand(0, "dance", 0, { yaw: 0 }), stand(0.5, "dance", 0, { yaw: 0.8 })]],
    ["a clip that hops on the spot", [stand(0, "hop"), stand(2, "hop")]],
    ["a person hanging in the air who turns", [stand(0, "float", 0, { yaw: 0 }), stand(0.5, "float", 0, { yaw: 0.8 })]],
    ["a standing person the cues carry along", [stand(0, "narrow"), stand(2, "narrow", 3)]],
    ["a walk up a ladder", [{ t: 0, at: [0, 0, 0], act: "walk" }, { t: 2, at: [0, 2, 0.4], act: "walk" }] as Cue[]],
  ])("%s is drawn as the clip has it", (_, cues) => {
    const { planted, clip } = both(cues, 2);
    expect(apart(planted, clip)).toBeLessThan(1e-6);
  });
});
