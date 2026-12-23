import * as THREE from "three";

import { type ActSpec, type Cue, perform, type PerformOptions } from "../src/perform";
import { legClip, type LegPose, leggedRig } from "./leg-rig";

export const reachFor = (ahead: number, height: number): LegPose => {
  const down = 0.9 - height;
  const flex = Math.acos(Math.min(1, (ahead ** 2 + down ** 2) / (2 * 0.43 ** 2) - 1));
  return { hip: -Math.atan2(ahead, down) - flex / 2, knee: flex };
};

export const stance = (spread: number) =>
  legClip(`stance ${spread}`, 1, () => ({ hip: -0.25, knee: 0.5, roll: spread }));

export const gait = (speed: number, cycle: number, planted: number, lopsided = 0) =>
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

const crouching = () => legClip("crouch", 1, () => ({ hip: -1, knee: 2 }), () => [0, 0.575, 0]);

const squatting = () => legClip("squat", 1, () => ({ hip: -1.1, knee: 2.2 }), () => [0, 0.5, 0]);

const lunging = () =>
  legClip(
    "lunge",
    1,
    (_, side) => (side === "Left" ? { hip: -1.7, knee: 1.6 } : { hip: -0.4, knee: 2.2 }),
    () => [0, 0.47, 0],
  );

export const kneeling = () =>
  legClip(
    "kneel",
    1,
    (_, side) => (side === "Left" ? { hip: -1.5, knee: 1.5 } : { hip: 0, knee: 1.8 }),
    () => [0, 0.52, 0],
  );

export const lying = () => legClip("lie", 1, () => ({ hip: 1.45, knee: 0 }), () => [0, 0.2, 0]);

export const locked = () => legClip("locked", 1, () => ({ hip: 0.04, knee: -0.08 }));

export const acts = (): Record<string, ActSpec> => ({
  narrow: { motion: stance(0) },
  wide: { motion: stance(0.15) },
  loose: { motion: stance(0), feet: "clip" },
  dance: { motion: stance(0) },
  walk: { motion: gait(1, 0.6, 0.6) },
  run: { motion: gait(2.2, 0.5, 0.36) },
  dash: { motion: gait(3.2, 0.55, 0.3) },
  stroll: { motion: gait(1, 1.1, 0.62) },
  limp: { motion: gait(1, 1.1, 0.62, 0.1) },
  skate: { motion: gait(1, 1.1, 0.62), speed: 2.5 },
  sit: { motion: sitting() },
  hop: { motion: hopping() },
  float: { motion: floating() },
  locked: { motion: locked() },
  tall: { motion: legClip("tall", 1, () => ({ hip: -0.08, knee: 0.16 })) },
  lie: { motion: lying() },
  crouch: { motion: crouching() },
  squat: { motion: squatting() },
  lunge: { motion: lunging() },
  kneel: { motion: kneeling() },
});

export interface Drawn {
  toes: THREE.Vector3[];
  joints: THREE.Vector3[];
  legs: number[];
  across: number;
  knees: number[];
  headings: number[];
}

export const rate = 60;

export const play = (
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

export const both = (cues: Cue[], seconds: number, options: PerformOptions = {}, scale = 1) => ({
  planted: play(cues, seconds, options, { scale }),
  clip: play(cues, seconds, { ...options, feet: "clip" }, { scale }),
});

export const apart = (a: Drawn[], b: Drawn[]) =>
  Math.max(...a.flatMap((frame, i) => frame.joints.map((p, k) => p.distanceTo(b[i]!.joints[k]!))));

export const headingLag = (planted: Drawn[], clip: Drawn[]) =>
  Math.max(
    ...planted.flatMap((frame, i) =>
      frame.headings.map((heading, k) => {
        const off = heading - clip[i]!.headings[k]!;
        return Math.abs(Math.atan2(Math.sin(off), Math.cos(off)));
      }),
    ),
  );

export const floorOf = (frames: Drawn[]) => Math.min(...frames[0]!.toes.map((toe) => toe.y));

export const worstSlide = (frames: Drawn[], floor: number) => {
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

export const addedJump = (planted: Drawn[], clip: Drawn[]) => {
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

const peaks = (frames: Drawn[], change: (i: number, k: number) => number) =>
  frames[0]!.joints.map((_, k) => Math.max(...frames.slice(2).map((_, i) => change(i + 2, k))));

export const jolts = (frames: Drawn[]) =>
  peaks(frames, (i, k) =>
    frames[i]!.joints[k]!.clone()
      .add(frames[i - 2]!.joints[k]!)
      .addScaledVector(frames[i - 1]!.joints[k]!, -2)
      .length(),
  );

export const fastest = (frames: Drawn[]) =>
  peaks(frames, (i, k) => frames[i]!.joints[k]!.distanceTo(frames[i - 1]!.joints[k]!));
