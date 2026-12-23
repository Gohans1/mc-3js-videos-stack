import { changeTime } from "film-kit/express";
import { hash } from "film-kit/hash";
import { noise1 } from "film-kit/micro";
import * as THREE from "three";

import { ARKIT_EXPRESSIONS, type ExpressionPresetId, type FaceWeights } from "./expressions";

export type Mood = ExpressionPresetId | FaceWeights;

export type Family = "rocketbox" | "makehuman";

const ASLEEP: FaceWeights = { eyeBlinkLeft: 1, eyeBlinkRight: 1, jawOpen: 0.04 };

const NERVOUS: FaceWeights = {
  browInnerUp: 0.5,
  eyeWideLeft: 0.2,
  eyeWideRight: 0.2,
  mouthPressLeft: 0.3,
  mouthPressRight: 0.3,
};

const NAMED: [Mood, string][] = [
  ["fear", "fear fearful afraid scared frightened terrified terrify terrifying terror panic panicked panicking cower cowering scream screams screaming"],
  [NERVOUS, "nervous nervously anxious anxiously worried worry worrying"],
  ["surprised", "surprise surprised surprising shock shocked startle startled gasp gasps gasping"],
  ["grief", "cry cries cried crying sob sobs sobbing grief grieve grieving mourn mourning weep weeping"],
  ["sad", "sad sadly sadness disappointed depressed sorrow defeat defeated"],
  ["angry", "angry angrily anger rage raging furious furiously yell yells yelling shout shouts shouting argue argues arguing"],
  ["laugh", "laugh laughs laughing laughter"],
  ["smile", "smile smiles smiling"],
  ["grin", "cheer cheers cheering celebrate celebrating victory happy happily joy joyful excited excitedly"],
  ["wince", "pain painful hurt hurting injured wince wincing"],
  ["disgust", "disgust disgusted"],
  ["exhausted", "exhausted exhaustion"],
  ["tired", "tired yawn yawns yawning"],
  ["relief", "relief relieved"],
  [ASLEEP, "sleep sleeps sleeping asleep unconscious"],
];
const MOOD_OF = new Map(NAMED.flatMap(([mood, words]) => words.split(" ").map((w) => [w, mood] as const)));
const DENIED = /^(not|no|never|stop|stops|stopped|stopping|wake|wakes|waking|woke)$/;
const GOING_UNDER = /^(knocked|knockout|falling|falls|getting|gets|hit|punch|punched)$/;

export function moodFromNames(...names: (string | undefined)[]): Mood | undefined {
  const spoken = names.map(
    (name) =>
      name
        ?.replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(/[^a-z]+/) ?? [],
  );
  const goingUnder = spoken.flat().some((w) => GOING_UNDER.test(w));
  for (const words of spoken) {
    if (words.some((w) => DENIED.test(w))) continue;
    for (const word of words) {
      const mood = MOOD_OF.get(word);
      if (mood && !(mood === ASLEEP && goingUnder)) return mood;
    }
  }
  return undefined;
}

export type Feeling = "surprise" | "fear" | "anger" | "disgust" | "joy" | "sadness" | "calm";

const FEELINGS: Partial<Record<ExpressionPresetId, Feeling>> = {
  surprised: "surprise",
  shock: "surprise",
  gasp: "surprise",
  wince: "surprise",
  fear: "fear",
  panic: "fear",
  sad: "sadness",
  grief: "sadness",
  pleading: "sadness",
  tired: "sadness",
  exhausted: "sadness",
  drowsy: "sadness",
  angry: "anger",
  grit: "anger",
  disgust: "disgust",
  smile: "joy",
  grin: "joy",
  laugh: "joy",
  mischief: "joy",
  relief: "joy",
};

function feelingOf(mood: Mood): Feeling {
  if (typeof mood === "string") return FEELINGS[mood] ?? "calm";
  const has = (name: string) => (mood[`${name}Left`] ?? mood[name] ?? 0) > 0.25;
  if (has("eyeWide")) return "fear";
  if (has("mouthFrown")) return "sadness";
  if (has("mouthSmile")) return "joy";
  if (has("browDown")) return "anger";
  return "calm";
}

export type Posture = readonly [number, number, number];
const UPRIGHT: Posture = [0, 0, 0];
const POSTURES: Partial<Record<ExpressionPresetId, Posture>> = {
  sad: [8, 5, -4],
  grief: [13, 8, -5],
  fear: [-2, 2, 9],
  panic: [-3, 0, 10],
  angry: [5, 3, 2],
  grit: [6, 3, 4],
  tired: [8, 4, -4],
  exhausted: [12, 7, -6],
  drowsy: [4, 8, -3],
};

export interface MoodKey {
  t: number;
  mood: Mood;
  posture: boolean;
  cut?: boolean;
}

const KIND_OF_FEELING = {
  surprise: "surprise",
  fear: "fear",
  anger: "anger",
  disgust: "disgust",
  joy: "joy",
  sadness: "sadness",
};

const BROW = 0;
const EYES = 1;
const MOUTH = 2;
const PARTS: [RegExp, number, number][] = [
  [/^brow/, BROW, 0],
  [/^eye/, EYES, 0.03],
  [/^(cheek|nose)/, MOUTH, 0.06],
  [/^jaw/, MOUTH, 0.12],
  [/./, MOUTH, 0.1],
];
const SIDE_DELAY = 0.03;
const SIDE_SIZE = 0.05;
const APART = 0.15;
const OWN_SIZE = 0.07;
const SETTLE = 0.1;
const HOLD_SWAY = 0.09;

const ss = (x: number, a: number, b: number) =>
  b > a ? THREE.MathUtils.smootherstep(x, a, b) : x >= b ? 1 : 0;

export function moodTrack(input: readonly MoodKey[], seed: number, family: Family) {
  const salt = 1 + Math.floor(seed * 1e5);
  const [first = { mood: "neutral" as Mood, posture: false }, ...later] = input;
  const keys = [{ ...first, t: -Infinity }, ...later];
  const targets = keys.map((key) =>
    typeof key.mood === "string" ? calibrated(key.mood, family) : key.mood,
  );
  const names = [...new Set(targets.flatMap((w) => Object.keys(w)))];
  const part = names.map((name) => PARTS.find(([pattern]) => pattern.test(name))!);
  const side = names.map((name) => (name.endsWith("Left") ? 1 : name.endsWith("Right") ? -1 : 0));
  const late = APART * hash(salt, 3);
  const strength = 1 + OWN_SIZE * (2 * hash(salt, 4) - 1);
  const lead = side.map((s, k) => late + part[k]![2] + s * SIDE_DELAY * (hash(salt, 1) - 0.5));
  const size = side.map((s) => strength * (1 + s * SIDE_SIZE * (2 * hash(salt, 2) - 1)));
  const goals = targets.map((w) => names.map((name, k) => (w[name] ?? 0) * size[k]!));
  const feelings = keys.map((key) => feelingOf(key.mood));
  const postures = keys.map(
    (key) => (key.posture && typeof key.mood === "string" && POSTURES[key.mood]) || UPRIGHT,
  );

  const rise: number[] = [];
  const fall: number[] = [];
  keys.forEach((key, i) => {
    const from = feelings[i - 1] ?? "calm";
    const to = feelings[i]!;
    const onset = key.cut ? 0 : changeTime(from, to, KIND_OF_FEELING);
    rise.push(onset);
    fall.push(Math.min(changeTime(from, "calm", KIND_OF_FEELING), onset * 1.5));
  });

  const from: number[][] = [];
  const postureFrom: Posture[] = [];
  const valueAt = (i: number, k: number, t: number): number => {
    const goal = goals[i]![k]!;
    const since = t - keys[i]!.t;
    const settle = i ? 1 - SETTLE * ss(since, rise[i]! + 0.4, rise[i]! + 3) : 1 - SETTLE;
    if (!i) return goal * settle;
    const was = from[i]![k]!;
    const duration = goal >= was ? rise[i]! : fall[i]!;
    return was + (goal * settle - was) * ss(since - (keys[i]!.cut ? 0 : lead[k]!), 0, duration);
  };
  const postureValue = (i: number, c: number, t: number): number => {
    const goal = postures[i]![c]!;
    if (!i) return goal;
    const was = postureFrom[i]![c]!;
    return was + (goal - was) * ss(t - keys[i]!.t - (keys[i]!.cut ? 0 : 0.1), 0, rise[i]! * 1.5);
  };
  keys.forEach((key, i) => {
    from.push(i ? names.map((_, k) => valueAt(i - 1, k, key.t)) : goals[0]!);
    postureFrom.push(
      i ? ([0, 1, 2].map((c) => postureValue(i - 1, c, key.t)) as unknown as Posture) : postures[0]!,
    );
  });

  const indexAt = (t: number) => {
    let i = keys.length - 1;
    while (i && t < keys[i]!.t) i--;
    return i;
  };

  return {
    names,
    feelingAt: (t: number) => feelings[indexAt(t)]!,
    postureAt(t: number, out: number[]) {
      const i = indexAt(t);
      for (let c = 0; c < 3; c++) out[c] = postureValue(i, c, t);
      return out;
    },
    apply(t: number, out: FaceWeights) {
      const i = indexAt(t);
      const sway = [0, 1, 2].map((p) => 1 + HOLD_SWAY * noise1(t / 1.7 + p * 13.1, salt + p));
      for (let k = 0; k < names.length; k++) {
        const value = valueAt(i, k, t) * sway[part[k]![1]]!;
        const name = names[k]!;
        if (value > (out[name] ?? 0)) out[name] = value;
      }
      return out;
    },
  };
}

const CALIBRATION: Record<Family, Record<string, readonly [number, number]>> = {
  rocketbox: {
    browInnerUp: [1.7, 1.7],
    browOuterUp: [1.5, 1.3],
    browDown: [1.5, 1.6],
    eyeWide: [1.9, 1.8],
    eyeSquint: [1.2, 1],
    mouthFrown: [1.5, 1.2],
    mouthSmile: [1.65, 1],
    mouthStretch: [1.2, 0.9],
    noseSneer: [1.3, 1.2],
    cheekSquint: [1.3, 1],
    mouthPress: [1.3, 0.8],
  },
  makehuman: {
    mouthSmile: [0.7, 0.42],
    browInnerUp: [1.1, 1.1],
    eyeWide: [0.85, 0.75],
    eyeBlink: [0.6, 1],
    jawOpen: [1, 0.45],
    mouthUpperUp: [0.3, 0.15],
    mouthLowerDown: [2, 0.8],
    mouthStretch: [0.4, 0.3],
    cheekPuff: [0.4, 0.2],
    mouthClose: [0, 0],
  },
};

function calibrated(mood: ExpressionPresetId, family: Family): FaceWeights {
  const weights = ARKIT_EXPRESSIONS[mood];
  if (!weights)
    throw new Error(
      `unknown mood "${mood}"; expected one of ${Object.keys(ARKIT_EXPRESSIONS).join(", ")}`,
    );
  return Object.fromEntries(
    Object.entries(weights).map(([name, value]) => {
      const [gain, most] = CALIBRATION[family][name.replace(/(Left|Right)$/, "")] ?? [1, 1];
      return [name, Math.min(most, value * gain)];
    }),
  );
}
