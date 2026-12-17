import * as THREE from "three";

import { type ActSpec, type Cue, motionLibrary, type Place } from "./perform";
import type { MotionLibrary } from "./person";

export const DANCE_OUTRO_CLIPS = {
  relief: {
    id: "mixamo:c9cd8b3a-b96c-11e4-a802-0aaa78deedf9",
    url: "motion/mixamo/Shaking_It_Off_In_Relief_c9cd8b3a.fbx",
  },
  dance: {
    id: "mixamo:c9c651ae-b96c-11e4-a802-0aaa78deedf9",
    url: "motion/mixamo/Female_African_Rainbow_Dance_c9c651ae.fbx",
  },
} as const;

export interface DanceOutroSpec {
  at: Place;
  yaw?: number;
  relief: number;
  dance?: number;
  end: number;
}

export interface DanceOutroCameraKey {
  t: number;
  p: [number, number, number];
  l: [number, number, number];
  fov: number;
}

const RELIEF_BEFORE_DANCE = 1.15;
const RELIEF_STARTS_AT = 0.3;
const RELIEF_RATE = 1.1;
const SMILE_AFTER_RELIEF = 0.2;
const SMILE_BLEND = 0.25;
const SMILE = {
  mouthSmileLeft: 0.75,
  mouthSmileRight: 0.75,
  cheekSquintLeft: 0.4,
  cheekSquintRight: 0.4,
  eyeSquintLeft: 0.25,
  eyeSquintRight: 0.25,
};

type Offset = { side: number; ahead: number; up: number };
const PUSH_IN: { camera: Offset; look: Offset; fov: number }[] = [
  {
    camera: { side: 0.35, ahead: 3.55, up: 1.7 },
    look: { side: 0.2, ahead: -0.15, up: 1.45 },
    fov: 40,
  },
  {
    camera: { side: 0.2, ahead: 2.75, up: 1.55 },
    look: { side: 0.1, ahead: -0.05, up: 1.2 },
    fov: 40,
  },
  {
    camera: { side: 0.15, ahead: 2.2, up: 1.45 },
    look: { side: 0.15, ahead: 0, up: 1.12 },
    fov: 38,
  },
];
const WIDE_AFTER_RELIEF = 0.35;
const MID_AFTER_DANCE = 0.15;

const danceAt = (spec: DanceOutroSpec) => spec.dance ?? spec.relief + RELIEF_BEFORE_DANCE;
const round = (n: number) => Math.round(n * 1000) / 1000;

export function danceOutroCues(spec: DanceOutroSpec): Cue[] {
  const stay = spec.yaw === undefined ? {} : { yaw: spec.yaw };
  return [
    { t: spec.relief, at: spec.at, act: "outroRelief", ...stay },
    { t: danceAt(spec), at: spec.at, act: "outroDance", ...stay },
  ];
}

export function danceOutroCamera(spec: DanceOutroSpec): DanceOutroCameraKey[] {
  const [x, y, z] = spec.at.length === 3 ? spec.at : [spec.at[0], 0, spec.at[1]];
  const yaw = spec.yaw ?? 0;
  const place = ({ side, ahead, up }: Offset): [number, number, number] => [
    round(x + side * Math.cos(yaw) + ahead * Math.sin(yaw)),
    round(y + up),
    round(z - side * Math.sin(yaw) + ahead * Math.cos(yaw)),
  ];
  const times = [spec.relief + WIDE_AFTER_RELIEF, danceAt(spec) + MID_AFTER_DANCE, spec.end];
  return PUSH_IN.map((key, i) => ({
    t: round(times[i]!),
    p: place(key.camera),
    l: place(key.look),
    fov: key.fov,
  }));
}

export function danceOutroFace(spec: DanceOutroSpec, t: number): Record<string, number> {
  const from = spec.relief + SMILE_AFTER_RELIEF;
  const smiling = THREE.MathUtils.smoothstep(t, from, from + SMILE_BLEND);
  return Object.fromEntries(Object.entries(SMILE).map(([shape, full]) => [shape, full * smiling]));
}

export async function danceOutroActs(
  urls: { relief: string; dance: string } = {
    relief: DANCE_OUTRO_CLIPS.relief.url,
    dance: DANCE_OUTRO_CLIPS.dance.url,
  },
): Promise<Record<"outroRelief" | "outroDance", ActSpec>> {
  const [relief, dance] = await Promise.all([
    motionLibrary(urls.relief),
    motionLibrary(urls.dance),
  ]);
  return danceOutroActsFrom({ relief, dance });
}

export function danceOutroActsFrom(libraries: {
  relief: MotionLibrary;
  dance: MotionLibrary;
}): Record<"outroRelief" | "outroDance", ActSpec> {
  return {
    outroRelief: { motion: libraries.relief, once: true, from: RELIEF_STARTS_AT, rate: RELIEF_RATE },
    outroDance: { motion: libraries.dance },
  };
}
