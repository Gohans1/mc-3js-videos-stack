import { expect, test } from "bun:test";

import { attention } from "../src/attention";
import { balance } from "../src/balance";
import { cartoon } from "../src/cartoon";
import { curve } from "../src/curve";
import { express } from "../src/express";
import { type Aim, gaze } from "../src/gaze";
import { handheld } from "../src/handheld";
import { idle } from "../src/idle";
import { frameSubject } from "../src/lens";
import { micro } from "../src/micro";
import { overlap } from "../src/overlap";
import { addPose, canonical, type Pose, scalePose, throughPose } from "../src/pose";
import { posture } from "../src/posture";
import { shake } from "../src/shake";
import { followTarget } from "../src/spring";
import { startle } from "../src/startle";
import { steady } from "../src/steady";
import { steer } from "../src/steer";
import { chain } from "../src/transition";
import { tremor } from "../src/tremor";
import { yawns } from "../src/yawn";

const END = 10;
const walk = (t: number): Pose => ({
  root: { x: Math.sin(t), ry: 200 * t },
  body: [20 * Math.sin(t), 0, 5],
  ...(t < 5 ? { head: [0, 40 * Math.cos(t), 0] } : { uaL: [t, 2 * t, 0] }),
});
const other = (t: number): Pose => (t < 5 ? { uaR: [t, 1, 2] } : { root: { y: t } });
const keys = [
  { t: 1, v: [0, 1, 2] },
  { t: 4, v: [3, -1, 2] },
  { t: 8, v: [0, 0, 0] },
];
const look: Aim = (f, off) => [20 * Math.sin(Math.floor(f)) + off[0], off[1]];
const eyes = gaze([2, 5.5], END, { think: (t) => (t > 6 ? 1 : 0) });
const yawning = yawns([{ t: 3 }]);

type Helper = (t: number, out?: any) => unknown;
const helpers: Record<string, [Helper, object]> = {
  addPose: [(t, out) => addPose(walk(t), other(t), out), {}],
  scalePose: [(t, out) => scalePose(walk(t), 0.5, out), {}],
  canonical: [(t, out) => canonical(walk(t), out), {}],
  throughPose: [
    (t, out) => throughPose(null, walk(1), other(6), walk(7), [0, 2, 8, 9], t, out),
    {},
  ],
  attention: [attention((t) => (t < 5 ? { yaw: 40, down: 5 * t, w: 1 } : null), END), {}],
  balance: [balance((t) => [Math.sin(t), t / 9], END), {}],
  cartoon: [cartoon(walk, END), {}],
  overlap: [overlap(walk, END), {}],
  steady: [steady(walk, END), {}],
  idle: [idle(walk, END, { standing: () => 1 }), {}],
  micro: [micro(), {}],
  posture: [posture([{ t: 1, mood: "sad" }, { t: 6, mood: "happy" }]), {}],
  tremor: [tremor(() => 1), {}],
  express: [
    express(
      [{ t: 1, mood: "sad" }, { t: 6, mood: "happy" }],
      { neutral: { y: 0 }, sad: { y: -1, tilt: 2 }, happy: { smile: 1 } } as never,
    ),
    {},
  ],
  curve: [curve(keys), []],
  "curve speed": [curve(keys).vel, []],
  followTarget: [followTarget((t) => [Math.sin(t), t, 0], { from: 1, to: 9 }), [0, 0, 0]],
  chain: [
    chain([
      { t: 0, f: (t: number) => [t, 1, 0] },
      { t: 5, f: (t: number) => [0, t, 2] },
    ]),
    [0, 0, 0],
  ],
  shake: [shake([{ t: 2, amount: 0.9 }]), [0, 0, 0]],
  gaze: [
    (t, out) => eyes(t, look, out),
    { look: [0, 0], blink: 0, lid: 0, pursuing: false, thinking: false },
  ],
  handheld: [handheld(), { pos: [0, 0, 0], rot: [0, 0, 0], quat: [0, 0, 0, 1] }],
  startle: [startle([{ t: 2, k: 1 }]), { pose: {}, blink: 0 }],
  steer: [
    steer((t) => ({ x: Math.sin(t), z: t, speed: 1 })),
    { at: [0, 0, 0], head: [0, 0, 0], w: 0 },
  ],
  frameSubject: [
    (t, out) => frameSubject([t, 1, 0], { yaw: 30 * t, thirdX: 0.3 }, out),
    { p: [0, 0, 0], l: [0, 0, 0], fov: 0, mm: 0 },
  ],
  yawns: [yawning, {}],
};

/** What a reused object still holds from another time must read as 0, which is what a missing joint means. */
const agrees = (fresh: any, reused: any): boolean => {
  if (fresh === undefined)
    return typeof reused === "object"
      ? Object.values(reused).every((v) => agrees(undefined, v))
      : reused === 0 || reused === undefined;
  if (fresh === null || typeof fresh !== "object") return fresh === reused;
  return [...new Set([...Object.keys(fresh), ...Object.keys(reused)])].every((k) =>
    agrees(fresh[k], reused[k]),
  );
};

for (const [name, [helper, out]] of Object.entries(helpers))
  test(`${name}: an object used again holds what a fresh one would`, () => {
    for (let i = 0; i < 200; i++) {
      const t = ((i * 73) % 200) / 18;
      const fresh = helper(t);
      const again = helper(t, out);
      if (fresh === null) expect(again).toBeNull();
      else {
        expect(again).toBe(out);
        expect([t, agrees(fresh, out)]).toEqual([t, true]);
      }
    }
  });

test("a pose can be written over itself", () => {
  const p = walk(2);
  expect(addPose(p, other(2), p)).toEqual(addPose(walk(2), other(2)));
});
