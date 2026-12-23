import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createQuadrupedRig, type QuadrupedRig } from "../src/quadruped";
import { type AnimalCue, travel } from "../src/travel";

const HIP = 1;
const SEGMENT = 0.55;
const KEYS = 40;
const LEGS = [
  { upper: "upperarmL", lower: "forearmL", end: "handL", side: 0.2, lands: 0.25, knee: 1 },
  { upper: "upperarmR", lower: "forearmR", end: "handR", side: -0.2, lands: 0.75, knee: 1 },
  { upper: "thighL", lower: "shinL", end: "footL", side: 0.2, lands: 0, knee: -1 },
  { upper: "thighR", lower: "shinR", end: "footR", side: -0.2, lands: 0.5, knee: -1 },
] as const;

function bone(name: string, at: [number, number, number], parent: THREE.Object3D): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...at);
  parent.add(b);
  return b;
}

function turns(name: string, times: number[], angles: number[]): THREE.QuaternionKeyframeTrack {
  const values = angles.flatMap((a) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a).toArray());
  return new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, values);
}

function legTracks(leg: (typeof LEGS)[number], seconds: number, at: (phase: number) => [forward: number, up: number]) {
  const times = Array.from({ length: KEYS + 1 }, (_, i) => (i / KEYS) * seconds);
  const angles = times.map((t) => {
    const [forward, up] = at(THREE.MathUtils.euclideanModulo(t / seconds - leg.lands, 1));
    const down = HIP - up;
    const aim = Math.atan2(-forward, down);
    const bend = leg.knee * Math.acos(Math.hypot(forward, down) / (2 * SEGMENT));
    return [aim + bend, -2 * bend, bend - aim];
  });
  return [leg.upper, leg.lower, leg.end].map((name, k) => turns(name, times, angles.map((a) => a[k]!)));
}

function walk(u: number): [number, number] {
  if (u < 0.6) return [0.3 - u, 0];
  const swing = (u - 0.6) / 0.4;
  return [-0.3 + 0.6 * THREE.MathUtils.smoothstep(swing, 0, 1), 0.15 * Math.sin(Math.PI * swing)];
}

function animal(): QuadrupedRig {
  const model = new THREE.Group();
  const pelvis = bone("pelvis", [0, HIP, -0.5], model);
  const chest = bone("spine_01", [0, 0, 1], pelvis);
  const neck = bone("neck_01", [0, 0.2, 0.3], chest);
  const head = bone("head", [0, 0.2, 0.3], neck);
  bone("nose", [0, 0, 0.3], head);
  for (const leg of LEGS) {
    const upper = bone(leg.upper, [leg.side, 0, 0], leg.knee > 0 ? chest : pelvis);
    bone(leg.end, [0, -SEGMENT, 0], bone(leg.lower, [0, -SEGMENT, 0], upper));
  }
  model.animations = [
    new THREE.AnimationClip("Walk", 1, LEGS.flatMap((leg) => legTracks(leg, 1, walk))),
    new THREE.AnimationClip("Idle_Breathe", 1, LEGS.flatMap((leg) => legTracks(leg, 1, () => [0, 0]))),
  ];
  return createQuadrupedRig("Stand-in", model);
}

const paws = (rig: QuadrupedRig) => LEGS.map((l) => rig.world(l.end.replace(/([LR])$/, ".$1")));
const pose = (rig: QuadrupedRig) => [...rig.bones.keys()].flatMap((name) => rig.world(name).toArray());

describe("animal travel", () => {
  test("is at each cue's place at the cue's time", () => {
    const tr = travel(animal(), [
      { t: 0, at: [0, 0] },
      { t: 3, at: [0, 3] },
      { t: 6, at: [2, 5] },
    ]);
    expect(tr.where(3).x).toBeCloseTo(0, 1);
    expect(tr.where(3).z).toBeCloseTo(3, 1);
    expect(tr.where(6).x).toBeCloseTo(2, 1);
    expect(tr.where(6).z).toBeCloseTo(5, 1);
  });

  test("holds each planted paw still while the body passes over it", () => {
    const rig = animal();
    const tr = travel(rig, [
      { t: 0, at: [0, 0] },
      { t: 5, at: [0, 6] },
    ]);
    const frames = Array.from({ length: 150 }, (_, i) => {
      tr.at(1.5 + i / 60);
      return paws(rig);
    });
    let stances = 0;
    let slid = 0;
    LEGS.forEach((_, k) => {
      let from: THREE.Vector3 | null = null;
      for (const frame of frames) {
        const paw = frame[k]!;
        if (paw.y > 0.015) {
          from = null;
          continue;
        }
        if (!from) stances++;
        from ??= paw;
        slid = Math.max(slid, Math.hypot(paw.x - from.x, paw.z - from.z));
      }
    });
    expect(stances).toBeGreaterThan(6);
    expect(slid).toBeLessThan(0.03);
  });

  test("draws a time the same whatever was drawn before it", () => {
    const cues: AnimalCue[] = [
      { t: 0, at: [0, 0] },
      { t: 3, at: [1, 3] },
      { t: 5, at: [1, 3], act: "graze" },
    ];
    const fresh = animal();
    travel(fresh, cues).at(2.2);
    const seeked = animal();
    const tr = travel(seeked, cues);
    tr.at(4.5);
    tr.at(0.4);
    tr.at(2.2);
    const want = pose(fresh);
    pose(seeked).forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 5));
  });

  test("keeps two animals on the same route out of step", () => {
    const stepping = (seed: number) => {
      const rig = animal();
      travel(
        rig,
        [
          { t: 0, at: [0, 0] },
          { t: 5, at: [0, 6] },
        ],
        { seed },
      ).at(2.5);
      return paws(rig);
    };
    const one = stepping(1);
    const apart = stepping(2).map((paw, k) => paw.distanceTo(one[k]!));
    expect(Math.max(...apart)).toBeGreaterThan(0.1);
  });

  test("crouches, flies a gravity arc and gives on landing", () => {
    const rig = animal();
    const tr = travel(rig, [
      { t: 0, at: [0, 0] },
      { t: 1, at: [0, 0], act: "jump" },
      { t: 1.8, at: [0, 2] },
      { t: 3, at: [0, 2] },
    ]);
    const hip = (t: number) => {
      tr.at(t);
      return rig.world("pelvis").y;
    };
    const standing = hip(0.3);
    expect(hip(0.88)).toBeLessThan(standing - 0.08);
    expect(tr.where(1.4).y).toBeCloseTo((9.81 * 0.8 ** 2) / 8, 1);
    expect(hip(1.98)).toBeLessThan(standing - 0.06);
    expect(hip(2.9)).toBeCloseTo(standing, 1);
  });

  test("turns the head to what it looks at, only as far as is comfortable", () => {
    const facing = (look: [number, number, number]) => {
      const rig = animal();
      travel(rig, [
        { t: 0, at: [0, 0], look },
        { t: 3, at: [0, 0] },
      ]).at(2);
      const nose = rig.world("nose").sub(rig.world("head"));
      return Math.atan2(nose.x, nose.z);
    };
    const ahead = facing([3, 1.3, 3]);
    expect(ahead).toBeGreaterThan(0.75);
    expect(ahead).toBeLessThan(1.1);
    expect(facing([5, 1.3, -1])).toBeLessThan(1.35);
  });
});
