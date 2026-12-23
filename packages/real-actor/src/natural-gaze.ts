import { lidShut } from "film-kit/blinks";
import { fixations } from "film-kit/gaze";
import { hash } from "film-kit/hash";
import * as THREE from "three";

import type { Feeling } from "./natural-mood";

export type Spot = readonly [number, number, number] | readonly [number, number] | THREE.Vector3;

export type LookAt = Spot | THREE.Object3D | ((t: number) => Spot) | "around" | "ahead";

export interface Gaze {
  yaw: number;
  pitch: number;
  weight: number;
}

export interface LookKey {
  t: number;
  look: LookAt;
  cut?: boolean;
}

const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;
const ss = (x: number, a: number, b: number) =>
  b > a ? THREE.MathUtils.smootherstep(x, a, b) : x >= b ? 1 : 0;

const saccade = (amplitude: number) => THREE.MathUtils.clamp(0.025 + 0.0024 * amplitude, 0.045, 0.2);
const HEAD_LATE = 0.07;
const APART = 0.15;
const headTurn = (amplitude: number) => 0.4 + Math.min(amplitude, 80) / 130;

const AROUND = { reach: 52, uneven: 14, hold: 1.05, spread: 0.3 };

function glances(from: number, salt: number) {
  const side = hash(salt, 31) < 0.5 ? -1 : 1;
  const starts = [from];
  const angles = [rad(side * AROUND.reach)];
  const turns = [headTurn(AROUND.reach)];
  return (t: number) => {
    while (starts.at(-1)! < t) {
      const i = starts.length;
      const angle =
        i % 4 === 3 ? 0 : rad(side * (i % 2 ? -1 : 1) * (AROUND.reach - AROUND.uneven * hash(i, salt + 33)));
      const hold = AROUND.hold + AROUND.spread * (2 * hash(i, salt + 34) - 1);
      starts.push(starts.at(-1)! + turns.at(-1)! + hold);
      turns.push(0.45 + Math.abs(deg(angle - angles.at(-1)!)) / 140);
      angles.push(angle);
    }
    let i = starts.length - 1;
    while (i && t < starts[i]!) i--;
    const was = i ? angles[i - 1]! : 0;
    const to = angles[i]!;
    const since = t - starts[i]!;
    const swing = Math.abs(deg(to - was));
    return {
      start: starts[i]!,
      swing,
      eyes: was + (to - was) * ss(since, 0, saccade(swing)),
      head: was + (to - was) * ss(since - HEAD_LATE, 0, turns[i]!),
    };
  };
}

const AHEAD: Gaze = { yaw: 0, pitch: 0, weight: 0 };
const mixGaze = (a: Gaze, b: Gaze, k: number): Gaze => {
  const weight = a.weight + (b.weight - a.weight) * k;
  const toB = weight > 0 ? (b.weight * k) / weight : k;
  return {
    yaw: a.yaw + (b.yaw - a.yaw) * toB,
    pitch: a.pitch + (b.pitch - a.pitch) * toB,
    weight,
  };
};
const apart = (a: Gaze, b: Gaze) =>
  deg(Math.hypot(b.yaw * b.weight - a.yaw * a.weight, b.pitch * b.weight - a.pitch * a.weight));

const blinkOdds = (amplitude: number) => THREE.MathUtils.clamp((amplitude - 15) / 18, 0, 1);

export function lookTrack(
  input: readonly LookKey[],
  seed: number,
  seeing: (look: Exclude<LookAt, string>, t: number) => Gaze,
) {
  const salt = 1 + Math.floor(seed * 1e5);
  const late = APART * hash(3, salt);
  const [first = { look: "ahead" as LookAt }, ...later] = input;
  const keys = [{ ...first, t: -Infinity }, ...later.map((key) => ({ ...key, t: key.t + (key.cut ? 0 : late) }))];
  const around = keys.map((key, i) =>
    key.look === "around" ? glances(Math.max(key.t, input[0]?.t ?? 0), salt + i) : null,
  );

  const goal = (i: number, t: number, part: "eyes" | "head"): Gaze => {
    const { look } = keys[i]!;
    if (look === "ahead") return AHEAD;
    if (look === "around") return { yaw: around[i]!(t)[part], pitch: rad(-3), weight: 1 };
    return seeing(look, t);
  };
  const swings = keys.map((key, i) =>
    i ? apart(goal(i - 1, key.t, "head"), goal(i, key.t + 1e-3 + (around[i] ? 2 : 0), "head")) : 0,
  );
  const value = (i: number, t: number, part: "eyes" | "head"): Gaze => {
    if (!i || keys[i]!.cut) return goal(i, t, part);
    const eyes = part === "eyes";
    const k = ss(
      t - keys[i]!.t - (eyes ? 0 : HEAD_LATE),
      0,
      eyes ? saccade(swings[i]!) : headTurn(swings[i]!),
    );
    if (k >= 1) return goal(i, t, part);
    const was = value(i - 1, t, part);
    return k <= 0 ? was : mixGaze(was, goal(i, t, part), k);
  };

  const indexAt = (t: number) => {
    let i = keys.length - 1;
    while (i && t < keys[i]!.t) i--;
    return i;
  };

  return {
    lands(at: number) {
      const i = input.findIndex((key) => key.t === at);
      if (i <= 0 || input[i]!.cut) return 0;
      return late + (swings[i]! > 20 ? HEAD_LATE + 0.7 * headTurn(swings[i]!) : saccade(swings[i]!));
    },
    eyes: (t: number) => value(indexAt(t), t, "eyes"),
    head: (t: number) => value(indexAt(t), t, "head"),
    blink(t: number) {
      const i = indexAt(t);
      let shut = 0;
      const shift = (start: number, swing: number, n: number) => {
        if (t >= start && t < start + 0.4 && hash(n, salt + 41) < blinkOdds(swing))
          shut = Math.max(shut, lidShut(t - start));
      };
      if (i && !keys[i]!.cut) shift(keys[i]!.t, swings[i]!, i);
      if (around[i]) {
        const now = around[i]!(t);
        shift(now.start, now.swing, Math.round(now.start * 10));
      }
      return shut;
    },
  };
}

interface Style {
  rests: number;
  size: number;
  down: number;
}
export const EYE_STYLE: Record<Feeling, Style> = {
  calm: { rests: 1.2, size: 3.5, down: 0 },
  joy: { rests: 1, size: 3.5, down: 0 },
  fear: { rests: 0.45, size: 7, down: 0 },
  surprise: { rests: 2.5, size: 1.5, down: 0 },
  anger: { rests: 1.8, size: 2, down: 0 },
  disgust: { rests: 1.4, size: 3, down: 2 },
  sadness: { rests: 2, size: 3, down: 6 },
};

const TOWARD = [15.54, 6.46, 17.69, 7.44, 16.8, 7.89, 20.38, 7.79];
const CENTRED = 0.35;

export function restlessEyes(seed: number, style: (t: number) => Style) {
  const salt = 1 + Math.floor(seed * 1e5);
  let covered = 30;
  const find = () => fixations([], covered, { seed: salt, mean: (t) => style(t).rests, min: 0.25 });
  let times = find();
  const offset = (i: number, out: [number, number]) => {
    if (i < 0 || hash(i, salt + 1) < CENTRED) return [0, 0] as [number, number];
    const { size } = style(times[i]!);
    const reach = rad(Math.min(3 * size, -size * Math.log(1 - 0.999 * hash(i, salt + 2))));
    let pick = hash(i, salt + 3) * 100;
    let way = 0;
    while (way < 7 && pick > TOWARD[way]!) pick -= TOWARD[way++]!;
    const at = rad(way * 45);
    out[0] = reach * Math.cos(at);
    out[1] = 0.6 * reach * Math.sin(at);
    return out;
  };
  const a: [number, number] = [0, 0];
  const b: [number, number] = [0, 0];
  return (t: number): [number, number] => {
    while (t > covered) {
      covered *= 2;
      times = find();
    }
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid]! <= t) lo = mid;
      else hi = mid - 1;
    }
    const to = offset(lo, a);
    const was = offset(lo - 1, b);
    const k = ss(t - times[lo]!, 0, saccade(deg(Math.hypot(to[0] - was[0], to[1] - was[1]))));
    return [was[0] + (to[0] - was[0]) * k, was[1] + (to[1] - was[1]) * k];
  };
}
