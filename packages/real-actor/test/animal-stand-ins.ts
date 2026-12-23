import * as THREE from "three";

import { createQuadrupedRig, type QuadrupedRig } from "../src/quadruped";

const HIP = 1;
const KEYS = 80;

interface Leg {
  bones: readonly string[];
  side: number;
  lands: number;
  knee: 1 | -1;
}

type Paw = (phase: number) => [forward: number, up: number];

const CAT_LEGS: readonly Leg[] = [
  { bones: ["upperarmL", "forearmL", "handL"], side: 0.2, lands: 0.25, knee: 1 },
  { bones: ["upperarmR", "forearmR", "handR"], side: -0.2, lands: 0.75, knee: 1 },
  { bones: ["thighL", "shinL", "footL"], side: 0.2, lands: 0, knee: -1 },
  { bones: ["thighR", "shinR", "footR"], side: -0.2, lands: 0.5, knee: -1 },
];

const DEER_LEGS: readonly Leg[] = [
  ["LF", "015", "016", "017", "018"],
  ["RF", "031", "032", "033", "034"],
  ["LB", "03", "04", "05", "06"],
  ["RB", "07", "08", "09", "010"],
].map(([at, a, b, c, d], k) => ({ ...CAT_LEGS[k]!, bones: [`Rig${at}Leg1_${a}`, `Rig${at}Leg2_${b}`, `Rig${at}Leg3_${c}`, `Rig${at}LegAnkle_${d}`] }));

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

const keys = (seconds: number) => Array.from({ length: KEYS + 1 }, (_, i) => (i / KEYS) * seconds);

function legTracks(leg: Leg, segment: number, seconds: number, at: Paw, offset: number) {
  const times = keys(seconds);
  const angles = times.map((t) => {
    const [forward, up] = at(offset ? THREE.MathUtils.euclideanModulo(t / seconds - leg.lands, 1) : t);
    const down = HIP - up;
    const aim = Math.atan2(-forward, down);
    const bend = leg.knee * Math.acos(Math.min(1, Math.hypot(forward, down) / (2 * segment)));
    return [aim + bend, -2 * bend, bend - aim];
  });
  return leg.bones.slice(0, 3).map((name, k) => turns(name, times, angles.map((a) => a[k]!)));
}

function stepping(u: number): [number, number] {
  if (u < 0.6) return [0.3 - u, 0];
  const swing = (u - 0.6) / 0.4;
  return [-0.3 + 0.6 * THREE.MathUtils.smoothstep(swing, 0, 1), 0.15 * Math.sin(Math.PI * swing)];
}

const still: Paw = () => [0, 0];

function cycle(name: string, legs: readonly Leg[], segment: number, seconds: number, at: Paw = stepping) {
  return new THREE.AnimationClip(name, seconds, legs.flatMap((leg) => legTracks(leg, segment, seconds, at, 1)));
}

function body(legs: readonly Leg[], segment: number, names: { pelvis: string; chest: string; neck: string; head: string }) {
  const model = new THREE.Group();
  const pelvis = bone(names.pelvis, [0, HIP, -0.5], model);
  const chest = bone(names.chest, [0, 0, 1], pelvis);
  const neck = bone(names.neck, [0, 0.2, 0.3], chest);
  const head = bone(names.head, [0, 0.2, 0.3], neck);
  bone("nose", [0, 0, 0.3], head);
  for (const leg of legs) {
    let joint: THREE.Object3D = bone(leg.bones[0]!, [leg.side, 0, 0], leg.knee > 0 ? chest : pelvis);
    for (const name of leg.bones.slice(1)) joint = bone(name, [0, name.includes("Ankle") ? 0 : -segment, 0], joint);
  }
  return { model, chest };
}

export function catStandIn(): QuadrupedRig {
  const { model, chest } = body(CAT_LEGS, 0.55, { pelvis: "pelvis", chest: "spine_01", neck: "neck_01", head: "head" });
  bone("chest", [0, 0, 0.1], chest);
  model.animations = [cycle("Walk", CAT_LEGS, 0.55, 1), cycle("Idle_Breathe", CAT_LEGS, 0.55, 1, still)];
  return createQuadrupedRig("Stand-in cat", model);
}

function curve(points: readonly (readonly [number, number])[], t: number): number {
  const next = points.findIndex(([at]) => at >= t);
  if (next <= 0) return points[next === 0 ? 0 : points.length - 1]![1];
  const [a, from] = points[next - 1]!;
  const [b, to] = points[next]!;
  return THREE.MathUtils.lerp(from, to, THREE.MathUtils.smoothstep(t, a, b));
}

const LIFT = [[0, 0], [0.3, -0.11], [0.45, -0.04], [0.6, 0.3], [0.85, 0.9], [1.05, 0.5], [1.2, 0.03], [1.32, -0.15], [1.9, 0]] as const;
const FRONT = [[0.33, 0], [0.45, 0.6], [0.7, 1.2], [0.9, 0.5], [1.05, 0]] as const;
const HIND = [[0.48, 0], [0.6, 0.45], [0.9, 1.35], [1.1, 0.5], [1.17, 0]] as const;
const DEER_SEGMENT = 0.8;

function jumpClip(): THREE.AnimationClip {
  const seconds = 1.9;
  const times = keys(seconds);
  const hips = times.flatMap((t) => [0, HIP + curve(LIFT, t), -0.5]);
  const legs = DEER_LEGS.flatMap((leg) => legTracks(leg, DEER_SEGMENT, seconds, (t) => [0, curve(leg.knee > 0 ? FRONT : HIND, t) - curve(LIFT, t)], 0));
  return new THREE.AnimationClip("JumpStand", seconds, [new THREE.VectorKeyframeTrack("RigPelvis_02.position", times, hips), ...legs]);
}

export function deerStandIn(): QuadrupedRig {
  const { model } = body(DEER_LEGS, DEER_SEGMENT, { pelvis: "RigPelvis_02", chest: "RigChest_013", neck: "RigNeck1_019", head: "RigHead_00" });
  const grazing = keys(4);
  model.animations = [
    cycle("Walk", DEER_LEGS, DEER_SEGMENT, 1),
    cycle("Trot", DEER_LEGS, DEER_SEGMENT, 0.6),
    cycle("Run", DEER_LEGS, DEER_SEGMENT, 0.4),
    cycle("Stand_Breathing_01", DEER_LEGS, DEER_SEGMENT, 1, still),
    new THREE.AnimationClip("Stand_Eating_01", 4, [turns("RigNeck1_019", grazing, grazing.map((t) => 1 + 0.2 * Math.sin((t * Math.PI) / 2)))]),
    jumpClip(),
  ];
  return createQuadrupedRig("Stand-in deer", model);
}

export function wolfStandIn(): QuadrupedRig {
  return Object.assign(catStandIn(), { kind: { size: 0.78, lying: [0.22, 0.35], paws: { apart: 0.13, ahead: 0.42 }, pant: 0, wag: 0, perk: 0 } });
}

const PAWS = {
  cat: CAT_LEGS.map((l) => l.bones[2]!.replace(/([LR])$/, ".$1")),
  deer: DEER_LEGS.map((l) => l.bones[3]!),
};

export const paws = (rig: QuadrupedRig) => (rig.bones.has(PAWS.deer[0]!) ? PAWS.deer : PAWS.cat).map((name) => rig.world(name));
