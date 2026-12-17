import * as THREE from "three";

import {
  CROCODILE_BOUNDS,
  CROCODILE_RIG_SEGMENTS,
  type CrocodileHandle,
  type CrocodilePose,
} from "./crocodile";
import { lerp, smooth } from "./noise";

export interface CrocodileFallBodyTrack {
  joint: readonly number[];
  poses: readonly number[];
}

export interface CrocodileFallBeltTrack {
  name: string;
  off: number;
  nodes: number;
  frames: readonly number[];
}

export interface CrocodileFallDentMap {
  cell: number;
  side: number;
  x: number;
  z: number;
  depth: readonly number[];
}

export interface CrocodileFallHit {
  name: string;
  t: number;
  x: number;
  z: number;
  speed: number;
  bulk: number;
}

export interface CrocodileFallTrack {
  hz: number;
  impact?: number;
  release?: number;
  end?: number;
  ground?: number;
  bodies: Record<string, CrocodileFallBodyTrack>;
  belts?: {
    hz: number;
    list: readonly CrocodileFallBeltTrack[];
  };
  dent?: CrocodileFallDentMap;
  hits?: readonly CrocodileFallHit[];
  path?: readonly (readonly number[])[];
}

export interface CrocodileFooting {
  place: THREE.Vector3;
  turn: THREE.Quaternion;
  yaw: number;
}

export interface CrocodileBeltSample {
  name: string;
  off: number;
  released: boolean;
  points: THREE.Vector3[];
}

export interface CrocodileBeltTransform {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  yaw: number;
  belts: CrocodileBeltSample[];
}

export interface CrocodileFallHandle {
  readonly track: CrocodileFallTrack;
  footing(t: number): CrocodileFooting;
  beltTransform(t: number): CrocodileBeltTransform;
  pose(
    tOrCroc: number | CrocodileHandle,
    awakeOrT: CrocodilePose | number,
    ownOrAwake?: ((segment: string) => number) | CrocodilePose,
    maybeOwn?: (segment: string) => number,
  ): void;
}

export interface CrocodileOnFeetPose {
  x: number;
  z: number;
  yaw: number;
  y: number;
  pitch: number;
  roll: number;
}

export interface ImpactDentTarget {
  press(k: number): void;
}

export interface CrocodileCraterOptions {
  t?: number;
  k?: number;
  fall?: CrocodileFallHandle;
  pose?: Partial<CrocodilePose>;
  own?: (segment: string) => number;
}

export interface CrocodileCraterResult extends CrocodileOnFeetPose {
  press: number;
  craterHeight: (x: number, z: number) => number;
  onFeet: (x: number, z: number, yaw: number) => CrocodileOnFeetPose;
  update: (
    t: number,
    poseOverrides?: Partial<CrocodilePose>,
    own?: (segment: string) => number,
  ) => CrocodileOnFeetPose;
}

export interface CrocodileWay {
  t: number;
  x: number;
  z: number;
  face?: number;
}

export interface CrocodileTravelOptions {
  ways?: readonly CrocodileWay[];
  ground: (x: number, z: number) => number;
  yaw: number;
  float?: number;
  size?: number;
}

export interface CrocodileTravelStep extends CrocodilePose {
  speed: number;
  swim: number;
  walk: number;
  walked: number;
  swum: number;
  tailSway: number;
  tailPhase: number;
  bend: number;
  idle: number;
}

export interface CrocodileWake {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  strength: number;
}

export interface CrocodileTravelHandle {
  readonly from: number;
  readonly to: number;
  readonly duration: number;
  at(t: number): CrocodileTravelStep;
  wake(t: number): CrocodileWake;
  pose(t: number, overrides?: Partial<CrocodilePose>): CrocodilePose;
}

interface RigLink {
  bone: string;
  segment: string;
  parent?: string;
  share: number;
}

const LINKS: readonly RigLink[] = Object.entries(CROCODILE_RIG_SEGMENTS).flatMap(
  ([segment, s]) =>
    s.bones.map((bone, i) => ({
      bone,
      segment,
      parent: s.parent,
      share: s.bones.length === 1 ? 1 : i ? 1 : 0.62,
    })),
);

const TRAVEL_HZ = 120;
const BRISK_SPEED = 0.9;
const LONGER_STRIDE = 0.3;

export function crocodileRecoveryOwn(sinceImpact: number): (segment: string) => number {
  return (segment: string) => {
    if (/^(skull|neck|jaw)/.test(segment)) return smooth(sinceImpact, 1.1, 1.8);
    if (/^(chest|arm)/.test(segment)) return smooth(sinceImpact, 1.5, 2.25);
    return smooth(sinceImpact, 1.7, 2.65);
  };
}

const tmpPoseQuatA = new THREE.Quaternion();
const tmpPoseQuatB = new THREE.Quaternion();

function readBodyPose(
  track: CrocodileFallTrack,
  name: string,
  t: number,
  turn: THREE.Quaternion,
  place?: THREE.Vector3,
): void {
  const body = track.bodies[name];
  if (!body) throw new Error(`CrocodileFallTrack is missing body "${name}"`);
  const { poses } = body;
  if (poses.length < 7) {
    throw new Error(`CrocodileFallTrack body "${name}" has no pose frames`);
  }
  const last = Math.floor(poses.length / 7) - 1;
  const f = THREE.MathUtils.clamp(t * track.hz, 0, last);
  const frameA = Math.floor(f);
  const a = frameA * 7;
  const b = Math.min(last, frameA + 1) * 7;
  const k = f - frameA;
  tmpPoseQuatA.set(poses[a + 3]!, poses[a + 4]!, poses[a + 5]!, poses[a + 6]!);
  tmpPoseQuatB.set(poses[b + 3]!, poses[b + 4]!, poses[b + 5]!, poses[b + 6]!);
  turn.copy(tmpPoseQuatA).slerp(tmpPoseQuatB, k);
  place?.set(
    lerp(poses[a]!, poses[b]!, k),
    lerp(poses[a + 1]!, poses[b + 1]!, k),
    lerp(poses[a + 2]!, poses[b + 2]!, k),
  );
}

function sampleBeltPoints(
  belt: CrocodileFallBeltTrack,
  hz: number,
  t: number,
): THREE.Vector3[] {
  const stride = belt.nodes * 3;
  if (stride <= 0 || belt.frames.length < stride) return [];
  const last = Math.floor(belt.frames.length / stride) - 1;
  const f = THREE.MathUtils.clamp(t * hz, 0, last);
  const frameA = Math.floor(f);
  const frameB = Math.min(last, frameA + 1);
  const k = f - frameA;
  const baseA = frameA * stride;
  const baseB = frameB * stride;
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < belt.nodes; i++) {
    const o = i * 3;
    points.push(
      new THREE.Vector3(
        lerp(belt.frames[baseA + o]!, belt.frames[baseB + o]!, k),
        lerp(belt.frames[baseA + o + 1]!, belt.frames[baseB + o + 1]!, k),
        lerp(belt.frames[baseA + o + 2]!, belt.frames[baseB + o + 2]!, k),
      ),
    );
  }
  return points;
}

function computeRestQuaternions(croc: CrocodileHandle): Map<string, THREE.Quaternion> {
  const rest = new Map<string, THREE.Quaternion>();
  croc.pose({ x: 0, y: 0, z: 0, yaw: 0, idle: 0 });
  for (const { bone } of LINKS) {
    rest.set(bone, croc.bone(bone).getWorldQuaternion(new THREE.Quaternion()));
  }
  return rest;
}

export function createCrocodileFall(track: CrocodileFallTrack): CrocodileFallHandle;
export function createCrocodileFall(
  croc: CrocodileHandle,
  track: CrocodileFallTrack,
): CrocodileFallHandle;
export function createCrocodileFall(
  crocOrTrack: CrocodileHandle | CrocodileFallTrack,
  maybeTrack?: CrocodileFallTrack,
): CrocodileFallHandle {
  const boundCroc = maybeTrack ? (crocOrTrack as CrocodileHandle) : undefined;
  const track = maybeTrack ?? (crocOrTrack as CrocodileFallTrack);
  const restCache = new WeakMap<CrocodileHandle, Map<string, THREE.Quaternion>>();
  if (boundCroc) restCache.set(boundCroc, computeRestQuaternions(boundCroc));

  const turns = new Map<string, THREE.Quaternion>();
  for (const name of Object.keys(track.bodies)) turns.set(name, new THREE.Quaternion());
  const scratchTarget = LINKS.map(() => new THREE.Quaternion());
  const scratchStood = new THREE.Quaternion();
  const scratchSpot = new THREE.Vector3();
  const scratchPlace = new THREE.Vector3();
  const scratchTurn = new THREE.Quaternion();
  const scratchAbove = new THREE.Quaternion();
  const scratchWish = new THREE.Quaternion();
  const scratchJoint = new THREE.Vector3();
  const scratchEuler = new THREE.Euler(0, 0, 0, "YXZ");

  const readFooting = (t: number, place: THREE.Vector3, turn: THREE.Quaternion): number => {
    readBodyPose(track, "pelvis", t, turn, place);
    const pelvis = track.bodies.pelvis;
    if (!pelvis) throw new Error('CrocodileFallTrack is missing body "pelvis"');
    scratchJoint.fromArray(pelvis.joint).applyQuaternion(turn);
    place.sub(scratchJoint);
    return scratchEuler.setFromQuaternion(turn, "YXZ").y;
  };

  const footing = (t: number): CrocodileFooting => {
    const turn = new THREE.Quaternion();
    const place = new THREE.Vector3();
    return { place, turn, yaw: readFooting(t, place, turn) };
  };

  const beltTransform = (t: number): CrocodileBeltTransform => {
    const bodyName = track.bodies.neck
      ? "neck"
      : track.bodies.chest
        ? "chest"
        : "pelvis";
    const quaternion = new THREE.Quaternion();
    const position = new THREE.Vector3();
    readBodyPose(track, bodyName, t, quaternion, position);
    const yaw = scratchEuler.setFromQuaternion(quaternion, "YXZ").y;
    const beltHz = track.belts?.hz ?? 60;
    const belts: CrocodileBeltSample[] = (track.belts?.list ?? []).map((b) => ({
      name: b.name,
      off: b.off,
      released: t > b.off,
      points: sampleBeltPoints(b, beltHz, t),
    }));
    return { position, quaternion, yaw, belts };
  };

  const applyPose = (
    croc: CrocodileHandle,
    t: number,
    awake: CrocodilePose,
    own: (segment: string) => number,
  ): void => {
    let rest = restCache.get(croc);
    if (!rest) {
      rest = computeRestQuaternions(croc);
      restCache.set(croc, rest);
    }
    croc.pose(awake);
    for (let i = 0; i < LINKS.length; i++) {
      scratchTarget[i]!.copy(croc.bone(LINKS[i]!.bone).quaternion);
    }
    readFooting(t, scratchPlace, scratchTurn);
    scratchStood.copy(croc.root.quaternion);
    scratchSpot.copy(croc.root.position);
    croc.root.position.copy(scratchPlace);
    croc.root.quaternion.copy(scratchTurn);
    croc.root.updateMatrixWorld(true);
    for (const [name, q] of turns) readBodyPose(track, name, t, q);
    for (const { bone, segment, parent, share } of LINKS) {
      const b = croc.bone(bone);
      b.parent!.updateWorldMatrix(true, false);
      b.parent!.getWorldQuaternion(scratchAbove);
      scratchWish.copy(turns.get(segment)!);
      if (parent && share < 1) scratchWish.slerp(turns.get(parent)!, 1 - share);
      b.quaternion.copy(scratchAbove.invert().multiply(scratchWish.multiply(rest.get(bone)!)));
      b.updateMatrixWorld(true);
    }
    for (let i = 0; i < LINKS.length; i++) {
      const { bone, segment } = LINKS[i]!;
      const k = own(segment);
      if (k > 0) croc.bone(bone).quaternion.slerp(scratchTarget[i]!, k);
    }
    const k = own("pelvis");
    croc.root.position.lerp(scratchSpot, k);
    croc.root.quaternion.slerp(scratchStood, k);
    croc.root.updateMatrixWorld(true);
  };

  return {
    track,
    footing,
    beltTransform,
    pose(tOrCroc, awakeOrT, ownOrAwake, maybeOwn) {
      if (typeof tOrCroc === "number") {
        if (!boundCroc) {
          throw new Error(
            "createCrocodileFall(track).pose requires croc as first argument or createCrocodileFall(croc, track)",
          );
        }
        const t = tOrCroc;
        const awake = awakeOrT as CrocodilePose;
        const own =
          (ownOrAwake as ((segment: string) => number) | undefined) ??
          crocodileRecoveryOwn(t - (track.impact ?? 0));
        applyPose(boundCroc, t, awake, own);
        return;
      }
      const croc = tOrCroc;
      const t = awakeOrT as number;
      const awake = ownOrAwake as CrocodilePose;
      const own = maybeOwn ?? crocodileRecoveryOwn(t - (track.impact ?? 0));
      applyPose(croc, t, awake, own);
    },
  };
}

export function dentReader(map: CrocodileFallDentMap): (x: number, z: number) => number {
  const at = (i: number, j: number) => map.depth[j * map.side + i] ?? 0;
  return (x: number, z: number) => {
    const u = (x - map.x) / map.cell;
    const v = (z - map.z) / map.cell;
    const i = Math.floor(u);
    const j = Math.floor(v);
    if (i < 0 || j < 0 || i >= map.side - 1 || j >= map.side - 1) return 0;
    const a = u - i;
    const b = v - j;
    return (
      (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) +
      (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
    );
  };
}

export function crocodileOnFeet(
  x: number,
  z: number,
  yaw: number,
  heightAt: (x: number, z: number) => number,
  size = 1,
): CrocodileOnFeetPose {
  const side = CROCODILE_BOUNDS.feet.side * size;
  const front = CROCODILE_BOUNDS.feet.front * size;
  const rear = CROCODILE_BOUNDS.feet.rear * size;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const foot = (s: number, along: number) =>
    heightAt(x + fz * s + fx * along, z - fx * s + fz * along);
  const fl = foot(side, front);
  const fr = foot(-side, front);
  const rl = foot(side, rear);
  const rr = foot(-side, rear);
  const frontAvg = (fl + fr) / 2;
  const rearAvg = (rl + rr) / 2;
  const span = front - rear;
  return {
    x,
    z,
    yaw,
    y: rearAvg + ((frontAvg - rearAvg) * -rear) / span - 0.02,
    pitch: Math.atan2(rearAvg - frontAvg, span),
    roll: Math.atan2((fl + rl - fr - rr) / 2, 2 * side),
  };
}

export function placeCrocodileCrater(
  croc: CrocodileHandle,
  track: CrocodileFallTrack,
  groundAt: (x: number, z: number) => number,
  dent?: ImpactDentTarget | null,
  opts: CrocodileCraterOptions = {},
): CrocodileCraterResult {
  const readDent = track.dent ? dentReader(track.dent) : () => 0;
  const craterHeight = (x: number, z: number) => groundAt(x, z) + readDent(x, z);
  const fall = opts.fall ?? createCrocodileFall(croc, track);
  const impact = track.impact ?? 0;
  const onFeet = (x: number, z: number, yaw: number) =>
    crocodileOnFeet(x, z, yaw, craterHeight, croc.size);

  const update = (
    t: number,
    poseOverrides?: Partial<CrocodilePose>,
    own?: (segment: string) => number,
  ): CrocodileOnFeetPose => {
    const k = smooth(t, impact, impact + 0.13);
    dent?.press(k);
    const now = fall.footing(t);
    const step = onFeet(now.place.x, now.place.z, now.yaw);
    fall.pose(
      croc,
      t,
      { ...step, idle: 0, ...poseOverrides },
      own ?? crocodileRecoveryOwn(t - impact),
    );
    return step;
  };

  const t = opts.t ?? track.end ?? impact + 2;
  const press = opts.k ?? (opts.t !== undefined ? smooth(t, impact, impact + 0.13) : 1);
  dent?.press(press);
  const now = fall.footing(t);
  const step = onFeet(now.place.x, now.place.z, now.yaw);

  if (opts.t !== undefined || opts.pose || opts.own) {
    fall.pose(
      croc,
      t,
      { ...step, idle: 0, ...opts.pose },
      opts.own ?? crocodileRecoveryOwn(t - impact),
    );
  } else {
    croc.pose({ ...step, idle: 0 });
  }

  return {
    ...step,
    press,
    craterHeight,
    onFeet,
    update,
  };
}

export function hermiteCurve(
  keys: readonly (readonly [number, ...number[]])[],
  t: number,
): number[] {
  const n = keys[0]!.length - 1;
  if (t <= keys[0]![0]) return keys[0]!.slice(1);
  if (t >= keys.at(-1)![0]) return keys.at(-1)!.slice(1);
  const i = keys.findIndex((k) => k[0] > t) - 1;
  const a = keys[i]!;
  const b = keys[i + 1]!;
  const h = b[0] - a[0];
  const u = (t - a[0]) / h;
  const slope = (j: number, c: number) => {
    const p = keys[Math.max(0, j - 1)]!;
    const q = keys[Math.min(keys.length - 1, j + 1)]!;
    if (j === 0 || j === keys.length - 1) return 0;
    const before = (keys[j]![c]! - p[c]!) / (keys[j]![0] - p[0]);
    const after = (q[c]! - keys[j]![c]!) / (q[0] - keys[j]![0]);
    if (before * after <= 0) return 0;
    const most = 3 * Math.min(Math.abs(before), Math.abs(after));
    return THREE.MathUtils.clamp((q[c]! - p[c]!) / (q[0] - p[0]), -most, most);
  };
  return Array.from({ length: n }, (_, k) => {
    const c = k + 1;
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      (2 * u3 - 3 * u2 + 1) * a[c]! +
      (u3 - 2 * u2 + u) * h * slope(i, c) +
      (3 * u2 - 2 * u3) * b[c]! +
      (u3 - u2) * h * slope(i + 1, c)
    );
  });
}

export function crocodileWake(
  step: Pick<CrocodileTravelStep, "x" | "z" | "yaw" | "speed" | "swim">,
  size = 1,
): CrocodileWake {
  const fx = Math.sin(step.yaw);
  const fz = Math.cos(step.yaw);
  return {
    x: step.x + fx * 1.2 * size,
    z: step.z + fz * 1.2 * size,
    dirX: fx,
    dirZ: fz,
    speed: Math.max(step.speed, 0.2),
    strength: step.swim * smooth(step.speed, 0.1, 1),
  };
}

export function crocodileHookSpot(
  t: number,
  ground: number,
  opts: {
    spot?: { x: number; z: number };
    height?: number;
    release?: number;
    sling?: number;
  } = {},
): THREE.Vector3 {
  const spot = opts.spot ?? { x: -3.5, z: -9.4 };
  const height = opts.height ?? 13;
  const release = opts.release ?? 0.95;
  const sling = opts.sling ?? 2.5;
  const freed = Math.max(0, t - release);
  const recoil =
    0.16 * Math.exp(-freed * 2.2) * Math.sin(freed * 11) +
    1.1 * smooth(freed, 0.1, 2.2);
  return new THREE.Vector3(
    spot.x + 0.12 * Math.sin(t * 1.1),
    ground + height + sling + 0.06 * Math.sin(t * 1.7) + (freed > 0 ? recoil : 0),
    spot.z + 0.1 * Math.cos(t * 0.9),
  );
}

export function createCrocodileTravel(opts: CrocodileTravelOptions): CrocodileTravelHandle;
export function createCrocodileTravel(
  ways: readonly CrocodileWay[],
  opts: Omit<CrocodileTravelOptions, "ways">,
): CrocodileTravelHandle;
export function createCrocodileTravel(
  waysOrOpts: readonly CrocodileWay[] | CrocodileTravelOptions,
  maybeOpts?: Omit<CrocodileTravelOptions, "ways">,
): CrocodileTravelHandle {
  const opts: CrocodileTravelOptions = Array.isArray(waysOrOpts)
    ? { ...maybeOpts!, ways: waysOrOpts }
    : (waysOrOpts as CrocodileTravelOptions);
  const ways = opts.ways?.length
    ? opts.ways
    : [
        { t: 0, x: 0, z: 0 },
        { t: 1, x: 0, z: 0 },
      ];
  const { ground, yaw, float = -0.84, size = 1 } = opts;

  const from = ways[0]!.t;
  const to = ways.at(-1)!.t;
  const count = Math.max(2, Math.ceil((to - from) * TRAVEL_HZ) + 2);
  const keys = ways.map((w) => [w.t, w.x, w.z] as const);
  const atPts = Array.from({ length: count }, (_, i) => hermiteCurve(keys, from + i / TRAVEL_HZ));
  const heading = new Float64Array(count);
  const speed = new Float64Array(count);
  const walked = new Float64Array(count);
  const stroke = new Float64Array(count);

  const facing = (t: number) => {
    const i = ways.findIndex((w) => w.t > t) - 1;
    const a = ways[i]?.face;
    const b = ways[i + 1]?.face;
    if (a === undefined || b === undefined) return undefined;
    return lerp(a, b, (t - ways[i]!.t) / (ways[i + 1]!.t - ways[i]!.t));
  };

  let last = yaw;
  for (let i = 0; i < count; i++) {
    const a = atPts[Math.max(0, i - 1)]!;
    const b = atPts[Math.min(count - 1, i + 1)]!;
    const v = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!) * (TRAVEL_HZ / 2);
    speed[i] = v;
    if (v > 0.12) {
      const h = Math.atan2(b[0]! - a[0]!, b[1]! - a[1]!);
      last += Math.atan2(Math.sin(h - last), Math.cos(h - last));
    }
    const held = facing(from + i / TRAVEL_HZ);
    if (held !== undefined) last += Math.atan2(Math.sin(held - last), Math.cos(held - last));
    heading[i] = last;
    if (i > 0) {
      walked[i] =
        walked[i - 1]! +
        (Math.min(v, BRISK_SPEED) + Math.max(0, v - BRISK_SPEED) * LONGER_STRIDE) / TRAVEL_HZ;
      stroke[i] = stroke[i - 1]! + Math.min(1.5, 0.45 + v * 0.28) / TRAVEL_HZ;
    }
  }

  const soft = new Float64Array(count);
  const stride = new Float64Array(count);
  const reach = Math.round(0.3 * TRAVEL_HZ);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    let weight = 0;
    let moving = 0;
    for (let k = -reach; k <= reach; k++) {
      const w = 1 - Math.abs(k) / (reach + 1);
      sum += (i + k < 0 ? yaw : heading[Math.min(count - 1, i + k)]!) * w;
      weight += w;
      moving += smooth(speed[THREE.MathUtils.clamp(i + k, 0, count - 1)]!, 0.08, 0.5) * w;
    }
    soft[i] = sum / weight;
    stride[i] = moving / weight;
  }

  const pick = (list: ArrayLike<number>, f: number) => {
    const i = Math.floor(f);
    return lerp(list[i]!, list[Math.min(count - 1, i + 1)]!, f - i);
  };

  const at = (t: number): CrocodileTravelStep => {
    const f = THREE.MathUtils.clamp((t - from) * TRAVEL_HZ, 0, count - 1);
    const [x, z] = hermiteCurve(keys, t);
    const face = pick(soft, f);
    const v = pick(speed, f);
    const fx = Math.sin(face);
    const fz = Math.cos(face);
    const span = 0.85 * size;
    const front = ground(x! + fx * span, z! + fz * span);
    const back = ground(x! - fx * span, z! - fz * span);
    const left = ground(x! + fz * 0.4 * size, z! - fx * 0.4 * size);
    const right = ground(x! - fz * 0.4 * size, z! + fx * 0.4 * size);
    const bed = (front + back) / 2;
    const wet = float * size;
    const swim = smooth(-bed, 0.25 * size, 0.7 * size);
    const y = lerp(bed, wet, swim);
    const before = pick(soft, Math.max(0, f - 12));
    const after = pick(soft, Math.min(count - 1, f + 12));
    return {
      x: x!,
      z: z!,
      y: y + swim * 0.012 * Math.sin(t * 2.3),
      yaw: face,
      pitch: (1 - swim) * Math.atan2(back - front, 2 * span),
      roll: (1 - swim) * Math.atan2(left - right, 0.8 * size) * 0.6,
      speed: v,
      swim,
      walk: pick(stride, f),
      walked: pick(walked, f),
      swum: pick(stroke, f),
      tailSway: swim * (0.75 + 0.35 * smooth(v, 0.5, 3)),
      tailPhase: pick(stroke, f) * Math.PI * 2,
      bend: THREE.MathUtils.clamp((after - before) * 1.5, -0.8, 0.8),
      idle: t,
    };
  };

  return {
    from,
    to,
    duration: Math.max(0, to - from),
    at,
    wake: (t: number) => crocodileWake(at(t), size),
    pose: (t: number, overrides?: Partial<CrocodilePose>): CrocodilePose => ({
      ...at(t),
      ...overrides,
    }),
  };
}
