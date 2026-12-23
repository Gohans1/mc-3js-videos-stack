import * as THREE from "three";

import { getLazyMorphRecord } from "./person";

import { gazeWeights } from "./expressions";
import { armReach, bendBone, type HandSide, keepHung, legReach, openHand } from "./ik";
import type { Cue } from "./perform";

export type Key<T> = readonly [number, T];

export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
export const between = (t: number, a: number, b: number): number =>
  THREE.MathUtils.smoothstep(t, a, b);
export const during = (t: number, a: number, b: number, rise = 0.25, fall = rise): number =>
  Math.min(between(t, a, a + rise), 1 - between(t, b - fall, b));

export function held(keys: readonly Key<number>[], t: number, blend = 0.35): number {
  if (!keys.length) return 0;
  for (let i = 1; i < keys.length; i++)
    if (keys[i]![0] < keys[i - 1]![0])
      throw new Error(
        `held: keys must be in time order: key ${i} at ${keys[i]![0]} s comes before key ${i - 1} at ${keys[i - 1]![0]} s`,
      );
  let v = keys[0]![1];
  for (const [at, value] of keys) {
    if (t < at) break;
    v += (value - v) * between(t, at, at + blend);
  }
  return v;
}

export function heldV(
  keys: readonly Key<readonly number[]>[],
  t: number,
  blend = 0.35,
): number[] {
  if (!keys.length) return [];
  return keys[0]![1].map((_, i) =>
    held(
      keys.map(([at, v]) => [at, v[i]!] as const),
      t,
      blend,
    ),
  );
}

export function heldFace(
  keys: readonly Key<Record<string, number>>[],
  t: number,
  blend = 0.3,
): Record<string, number> {
  if (!keys.length) return {};
  const names = new Set(keys.flatMap(([, f]) => Object.keys(f)));
  return Object.fromEntries(
    [...names].map((n) => [
      n,
      held(
        keys.map(([at, f]) => [at, f[n] ?? 0] as const),
        t,
        blend,
      ),
    ]),
  );
}

export interface PatrolOptions {
  start?: number;
  horizon?: number;
  cornerRadius?: number;
}

export function patrol(
  points: readonly (readonly [number, number])[],
  act: string,
  speed: number,
  startOrOpts: number | PatrolOptions = 0,
): Cue[] {
  if (points.length < 2) {
    throw new Error("patrol requires at least 2 waypoints");
  }
  if (!Number.isFinite(speed) || speed <= 0) {
    throw new Error(`patrol: speed must be positive, got ${speed}`);
  }
  const opts: PatrolOptions =
    typeof startOrOpts === "number" ? { start: startOrOpts } : startOrOpts;
  const start = opts.start ?? 0;
  const horizon = opts.horizon ?? 180;
  const cornerRadius = opts.cornerRadius ?? 0.55;

  const round: [number, number][] = [];
  points.forEach((p, i) => {
    const before = points.at(i - 1)!;
    const after = points[(i + 1) % points.length]!;
    const cut = (to: readonly [number, number]): [number, number] => {
      const d = Math.hypot(to[0] - p[0], to[1] - p[1]);
      const k = d > 1e-6 ? Math.min(0.5, cornerRadius / d) : 0;
      return [p[0] + (to[0] - p[0]) * k, p[1] + (to[1] - p[1]) * k];
    };
    const [a, b] = [cut(before), cut(after)];
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const x = (1 - u) ** 2 * a[0] + 2 * u * (1 - u) * p[0] + u * u * b[0];
      const z = (1 - u) ** 2 * a[1] + 2 * u * (1 - u) * p[1] + u * u * b[1];
      round.push([x, z]);
    }
  });

  let perimeter = 0;
  for (let i = 0; i < round.length; i++) {
    const p = round[i]!;
    const q = round[(i + 1) % round.length]!;
    perimeter += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  if (perimeter <= 1e-6) {
    throw new Error("patrol: waypoints have zero perimeter");
  }

  const cues: Cue[] = [];
  let t = start === 0 ? 0 : -start;
  for (let i = 0; t < horizon; i = (i + 1) % round.length) {
    const p = round[i]!;
    const q = round[(i + 1) % round.length]!;
    const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (dist < 1e-6) continue;
    cues.push({ t, at: p, act });
    t += dist / speed;
    if (t >= horizon) cues.push({ t, at: q, act });
  }
  return cues;
}

export interface FindMouthOptions {
  bonePrefix?: string;
}

export function findMouth(
  person: THREE.Object3D,
  opts: FindMouthOptions = {},
): () => THREE.Vector3 {
  const prefix = opts.bonePrefix ?? "mixamorig";
  person.updateMatrixWorld(true);
  const head = person.getObjectByName(`${prefix}Head`) ?? person.getObjectByName("Head");
  if (!head) {
    throw new Error(`findMouth: ${person.name || "person"} has no Head bone`);
  }
  const sum = new THREE.Vector3();
  const p = new THREE.Vector3();
  let total = 0;
  person.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    const lazy = getLazyMorphRecord(o.geometry);
    const dict = o.morphTargetDictionary ?? lazy?.dictionary;
    const morphGeo = o.morphTargetDictionary ? o.geometry : lazy?.geometry;
    const i = dict?.mouthPucker;
    const shape = i === undefined ? undefined : morphGeo?.morphAttributes.position?.[i];
    if (!shape) return;
    for (let k = 0; k < shape.count; k++) {
      const w = Math.hypot(shape.getX(k), shape.getY(k), shape.getZ(k));
      if (w < 1e-6) continue;
      sum.addScaledVector(o.getVertexPosition(k, p).applyMatrix4(o.matrixWorld), w);
      total += w;
    }
  });
  if (!total) {
    throw new Error(
      `findMouth: ${person.name || "person"} has no mouthPucker face shape to find the lips with`,
    );
  }
  const local = head.worldToLocal(sum.divideScalar(total));
  return () => {
    head.updateWorldMatrix(true, false);
    return head.localToWorld(local.clone());
  };
}

export type Solid = (p: THREE.Vector3) => number;

export function solidRod(from: THREE.Vector3, to: THREE.Vector3, radius: number): Solid {
  const line = new THREE.Line3(from.clone(), to.clone());
  const near = new THREE.Vector3();
  return (p) => line.closestPointToPoint(p, true, near).distanceTo(p) - radius;
}

const FLESH = 0.0085;
const FOLD = [1.45, 1.75, 1.15] as const;
const THUMB_FOLD = [0.55, 0.7, 0.8] as const;

interface Joint {
  bone: THREE.Object3D;
  bend: (axis: THREE.Vector3, angle: number) => void;
}

function lay({ bone, bend }: Joint, tip: THREE.Vector3, axis: THREE.Vector3, solid: Solid, most: number, loose: number) {
  const flat = bone.quaternion.clone();
  const start = bone.getWorldPosition(new THREE.Vector3());
  const gap = (angle: number) => {
    bone.quaternion.copy(flat);
    bone.updateMatrixWorld(true);
    bend(axis, angle);
    const end = bone.localToWorld(tip.clone());
    return Math.min(solid(end), solid(end.lerp(start, 0.45))) - FLESH;
  };
  let from = -0.3;
  while (from > -1.2 && gap(from) <= 0) from -= 0.3;
  let open = from;
  for (let i = 1; i <= 10; i++) {
    let shut = from + ((most - from) * i) / 10;
    if (gap(shut) > 0) {
      open = shut;
      continue;
    }
    for (let k = 0; k < 6; k++) {
      const half = (open + shut) / 2;
      if (gap(half) > 0) open = half;
      else shut = half;
    }
    gap(open);
    return;
  }
  gap(loose);
}

const UP = new THREE.Vector3(0, 1, 0);
const SPINE = ["Spine", "Spine1", "Spine2"] as const;
const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"] as const;

export interface PuppetOptions {
  bonePrefix?: string;
  lidDrop?: boolean;
}

export function puppet(person: THREE.Object3D, opts: PuppetOptions = {}) {
  const prefix = opts.bonePrefix ?? "mixamorig";
  const lidDrop = opts.lidDrop ?? true;
  const boneOpts = { bonePrefix: prefix };
  const findBone = (name: string) =>
    person.getObjectByName(`${prefix}${name}`) ?? person.getObjectByName(name);
  const resolveBone = (name: string) => {
    const b = findBone(name);
    if (!b) throw new Error(`puppet: ${person.name || "person"} has no bone ${name}`);
    return b;
  };

  person.updateMatrixWorld(true);
  const left = new THREE.Vector3(1, 0, 0);
  const ahead = new THREE.Vector3(0, 0, 1);
  const spineBends = SPINE.filter((n) => findBone(n)).map((n) => bendBone(person, n, boneOpts));
  const head = resolveBone("Head");
  const neck = resolveBone("Neck");
  const inverseBody = person.getWorldQuaternion(new THREE.Quaternion()).invert();
  const headRest = inverseBody.clone().multiply(head.getWorldQuaternion(new THREE.Quaternion()));
  const neckRest = inverseBody.clone().multiply(neck.getWorldQuaternion(new THREE.Quaternion()));
  const q = new THREE.Quaternion();
  const want = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const v = new THREE.Vector3();

  const setWorldQuat = (b: THREE.Object3D, world: THREE.Quaternion, weight: number) => {
    b.getWorldQuaternion(q);
    q.slerp(world, weight);
    if (b.parent) {
      b.parent.updateWorldMatrix(true, false);
      b.quaternion.copy(b.parent.getWorldQuaternion(turn).invert().multiply(q)).normalize();
    } else {
      b.quaternion.copy(q).normalize();
    }
    b.updateMatrixWorld(true);
  };

  const makeHand = (side: HandSide) => {
    const s = side === "Left" ? 1 : -1;
    const wrist = resolveBone(`${side}Hand`);
    const fore = resolveBone(`${side}ForeArm`);
    const middle = resolveBone(`${side}HandMiddle1`);
    const index = resolveBone(`${side}HandIndex1`);
    const pinky = findBone(`${side}HandPinky1`) ?? middle;
    const reach = armReach(person, side, boneOpts);
    const foreRoll = bendBone(person, `${side}ForeArm`, boneOpts);
    let open: ((w: number) => void) | null = null;
    try {
      open = openHand(person, side, undefined, boneOpts);
    } catch {
      open = null;
    }
    const joints = FINGERS.map((f) =>
      [1, 2, 3].map((i): Joint | null => {
        const name = `${side}Hand${f}${i}`;
        const bone = findBone(name);
        return bone ? { bone, bend: bendBone(person, name, boneOpts) } : null;
      }),
    );

    const L = new THREE.Vector3();
    const A = new THREE.Vector3();
    const P = new THREE.Vector3();
    const at = new THREE.Vector3();
    const m = new THREE.Matrix4();
    const now = new THREE.Quaternion();
    const goal = new THREE.Quaternion();

    const basis = () => {
      wrist.getWorldPosition(at);
      L.copy(middle.getWorldPosition(v)).sub(at);
      if (L.lengthSq() > 1e-12) L.normalize();
      else L.set(s, 0, 0);
      A.copy(index.getWorldPosition(v));
      A.sub(pinky.getWorldPosition(v)).addScaledVector(L, -A.dot(L));
      if (A.lengthSq() > 1e-12) A.normalize();
      else A.set(0, 0, 1);
      P.crossVectors(L, A).multiplyScalar(s);
      if (P.lengthSq() > 1e-12) P.normalize();
      else P.set(0, -1, 0);
      return { at, along: L, palm: P, thumb: A };
    };

    const orient = (along: THREE.Vector3, palm: THREE.Vector3, weight: number) => {
      if (along.lengthSq() < 1e-12) return;
      basis();
      now.setFromRotationMatrix(m.makeBasis(L, P, v.crossVectors(L, P)));
      const al = along.clone().normalize();
      const pa = palm.clone().addScaledVector(al, -palm.dot(al));
      if (pa.lengthSq() < 1e-12) return;
      pa.normalize();
      goal.setFromRotationMatrix(m.makeBasis(al, pa, v.crossVectors(al, pa)));
      const delta = goal.multiply(now.invert());
      const target = delta.multiply(wrist.getWorldQuaternion(new THREE.Quaternion()));
      const axis = wrist.getWorldPosition(new THREE.Vector3()).sub(fore.getWorldPosition(v));
      if (axis.lengthSq() > 1e-12) {
        axis.normalize();
        const d = target.clone().multiply(wrist.getWorldQuaternion(new THREE.Quaternion()).invert());
        const twist = 2 * Math.atan2(d.x * axis.x + d.y * axis.y + d.z * axis.z, d.w);
        const roll = Math.atan2(Math.sin(twist), Math.cos(twist)) * 0.55 * weight;
        foreRoll(axis, roll);
      }
      setWorldQuat(wrist, target, weight);
    };

    const curl = (amount: number | readonly number[], weight = 1) => {
      if (weight <= 0) return;
      open?.(weight);
      basis();
      const axis = new THREE.Vector3().crossVectors(L, P);
      FINGERS.forEach((_, f) => {
        const raw = typeof amount === "number" ? amount : (amount[f] ?? 0);
        const a = raw * weight * (f ? 1 : 0.45);
        joints[f]!.forEach((j, i) => j?.bend(axis, f && i === 0 ? a * 0.8 : a));
      });
    };

    const close = (solid: Solid, weight = 1, index?: number) => {
      if (weight <= 0) return;
      const all = joints.flat().filter((j) => j !== null);
      const before = all.map((j) => j.bone.quaternion.clone());
      open?.(1);
      basis();
      const axis = new THREE.Vector3().crossVectors(L, P);
      const tipOf = (f: number, i: number) =>
        joints[f]![i + 1]?.bone.position ?? joints[f]![i]!.bone.position.clone().multiplyScalar(0.95);
      for (let f = 1; f < FINGERS.length; f++)
        joints[f]!.forEach((j, i) => {
          if (!j) return;
          if (f === 1 && index !== undefined) j.bend(axis, i === 0 ? index * 0.8 : index);
          else lay(j, tipOf(f, i), axis, solid, FOLD[i]!, 0.6 * FOLD[i]!);
        });
      joints[0]!.forEach((j, i) => {
        if (!j) return;
        const tip = tipOf(0, i);
        const end = j.bone.localToWorld(tip.clone());
        const slope = (x: number, y: number, z: number) =>
          solid(end.clone().add(v.set(x, y, z))) - solid(end);
        const inward = new THREE.Vector3(slope(0.004, 0, 0), slope(0, 0.004, 0), slope(0, 0, 0.004)).negate();
        const swing = end.clone().sub(j.bone.getWorldPosition(v)).cross(inward);
        if (swing.lengthSq() > 1e-14) lay(j, tip, swing.normalize(), solid, THUMB_FOLD[i]!, THUMB_FOLD[i]!);
      });
      all.forEach((j, i) => j.bone.quaternion.slerp(before[i]!, 1 - Math.min(1, weight)));
      wrist.updateMatrixWorld(true);
    };

    return {
      basis,
      orient: (along: THREE.Vector3, palm: THREE.Vector3, weight = 1) => orient(along, palm, weight),
      close,
      to: (
        target: THREE.Vector3,
        along: THREE.Vector3,
        palm: THREE.Vector3,
        weight = 1,
        elbow?: THREE.Vector3,
      ) => {
        if (weight <= 0) return;
        const pole =
          elbow ??
          person.position
            .clone()
            .addScaledVector(left, s * 0.75)
            .addScaledVector(ahead, -0.1)
            .addScaledVector(UP, 0.55);
        reach(target, pole, weight);
        orient(along, palm, weight);
      },
      curl,
    };
  };

  return {
    left,
    ahead,
    head,
    plant() {
      const feet = (["Left", "Right"] as const).map((side) => {
        const foot = resolveBone(`${side}Foot`);
        return {
          foot,
          knee: resolveBone(`${side}Leg`),
          reach: legReach(person, side, boneOpts),
          at: foot.getWorldPosition(new THREE.Vector3()),
          turned: foot.getWorldQuaternion(new THREE.Quaternion()),
        };
      });
      return () => {
        for (const f of feet) {
          f.reach(f.at, f.knee.getWorldPosition(new THREE.Vector3()).addScaledVector(ahead, 0.5));
          setWorldQuat(f.foot, f.turned, 1);
        }
      };
    },
    hands: { Left: makeHand("Left"), Right: makeHand("Right") },
    begin() {
      person.updateWorldMatrix(true, false);
      const yaw = person.rotation.y;
      left.set(Math.cos(yaw), 0, -Math.sin(yaw));
      ahead.set(Math.sin(yaw), 0, Math.cos(yaw));
    },
    at: (l: number, up: number, f: number) =>
      person.position
        .clone()
        .addScaledVector(left, l)
        .addScaledVector(UP, up)
        .addScaledVector(ahead, f),
    spine(forward: number, twist = 0, side = 0) {
      const n = Math.max(1, spineBends.length);
      const turn = () => {
        for (const b of spineBends) {
          b(left, forward / n);
          b(UP, twist / n);
          b(ahead, side / n);
        }
      };
      keepHung(person, "thighs", turn, boneOpts);
    },
    headTo(yaw: number, pitch: number, roll = 0, weight = 1) {
      person.getWorldQuaternion(want);
      const body = want.clone();
      const e = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(pitch * 0.45, yaw * 0.45, roll * 0.4, "YXZ"),
      );
      const turnNeck = () =>
        setWorldQuat(neck, body.clone().multiply(e).multiply(neckRest), weight * 0.8);
      keepHung(person, "shoulders", turnNeck, boneOpts);
      e.setFromEuler(new THREE.Euler(pitch, yaw, roll, "YXZ"));
      setWorldQuat(head, body.multiply(e).multiply(headRest), weight);
    },
    aim(target: THREE.Vector3) {
      head.getWorldPosition(v);
      const d = target.clone().sub(v).sub(UP.clone().multiplyScalar(0.07));
      const flat = Math.hypot(d.dot(left), d.dot(ahead));
      return { yaw: Math.atan2(d.dot(left), d.dot(ahead)), pitch: -Math.atan2(d.y, flat) };
    },
    eyes(yaw: number, pitch: number): Record<string, number> {
      const gaze = gazeWeights(
        THREE.MathUtils.clamp(-yaw / 0.6, -1, 1),
        THREE.MathUtils.clamp(-pitch / 0.5, -1, 1),
      );
      if (!lidDrop) return gaze;
      const lids = 0.1 + 0.4 * THREE.MathUtils.clamp(pitch / 0.25, 0, 1);
      return { ...gaze, eyeBlinkLeft: lids, eyeBlinkRight: lids };
    },
  };
}

export type Puppet = ReturnType<typeof puppet>;
