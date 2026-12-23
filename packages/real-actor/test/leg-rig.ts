import * as THREE from "three";

import type { Cue, Performer } from "../src/perform";

export const bone = (name: string, at: [number, number, number], parent: THREE.Object3D) => {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...at);
  parent.add(b);
  return b;
};

export const leggedRig = (scale = 1) => {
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

export interface LegPose {
  hip: number;
  knee: number;
  roll?: number;
  toe?: number;
}

export const legClip = (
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
        ["Foot", poses.map((p) => turn(-p.hip - p.knee + (p.toe ?? 0), -out * (p.roll ?? 0)))],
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

export const stand = (t: number, act: string, z = 0, more: Partial<Cue> = {}): Cue => ({
  t,
  at: [0, z],
  act,
  ...more,
});
