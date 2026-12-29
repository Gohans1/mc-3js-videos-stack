import * as THREE from "three";

import { getLazyMorphRecord } from "./person";

import { bindFrame, bodySolid, type BodySolid, type Obstacle, obstacle } from "./body-solids";
import { gazeWeights } from "./expressions";
import { makeHand, type HandRig } from "./hand";
import { bendBone, keepHung, legReach } from "./ik";
import { aheadOnly, limitHead, soft } from "./joint-limits";
import type { Cue } from "./perform";

export { type HandPoint, nameOf, type Solid, solidRod, type TouchOptions } from "./hand";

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

const UP = new THREE.Vector3(0, 1, 0);
const SPINE = ["Spine", "Spine1", "Spine2"] as const;

export interface PuppetOptions {
  bonePrefix?: string;
  lidDrop?: boolean;
  natural?: boolean;
}

export function puppet(person: THREE.Object3D, opts: PuppetOptions = {}) {
  const prefix = opts.bonePrefix ?? "mixamorig";
  const lidDrop = opts.lidDrop ?? true;
  const natural = opts.natural !== false;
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

  const bound = natural ? bindFrame(person, prefix) : null;
  const size = person.getWorldScale(new THREE.Vector3()).x;
  const chest = neck.parent!;
  const chestRest = inverseBody.clone().multiply(chest.getWorldQuaternion(new THREE.Quaternion()));
  let own: BodySolid | undefined;
  const measured = new WeakMap<THREE.Object3D, Obstacle>();
  const solidOf = (thing: Obstacle | THREE.Object3D) => {
    if (typeof thing === "function") return thing;
    let made = measured.get(thing);
    if (!made) measured.set(thing, (made = obstacle(thing, prefix)));
    return made;
  };
  const inChest = (yaw: number, pitch: number, roll: number) => {
    const turned = person
      .getWorldQuaternion(new THREE.Quaternion())
      .invert()
      .multiply(chest.getWorldQuaternion(new THREE.Quaternion()))
      .multiply(chestRest.clone().invert());
    const asked = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, "YXZ"));
    const rel = new THREE.Euler().setFromQuaternion(turned.clone().invert().multiply(asked), "YXZ");
    const can = limitHead(rel.y, rel.x, rel.z);
    turned.multiply(
      new THREE.Quaternion().setFromEuler(new THREE.Euler(can.pitch, can.yaw, can.roll, "YXZ")),
    );
    const out = new THREE.Euler().setFromQuaternion(turned, "YXZ");
    return { yaw: out.y, pitch: out.x, roll: out.z };
  };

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

  const plant = () => {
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
  };
  const spine = (forward: number, twist = 0, side = 0) => {
    const n = Math.max(1, spineBends.length);
    const turn = () => {
      for (const b of spineBends) {
        b(left, forward / n);
        b(UP, twist / n);
        b(ahead, side / n);
      }
    };
    keepHung(person, "thighs", turn, boneOpts);
  };

  const leanTo = (shoulder: THREE.Vector3, spot: THREE.Vector3, arm: number, weight: number) => {
    const short = shoulder.distanceTo(spot) - 0.95 * arm;
    if (short <= 0) return;
    const hips = person.getObjectByName(`${prefix}Hips`) ?? person.getObjectByName("Hips");
    const trunk = Math.max(shoulder.y - (hips?.getWorldPosition(v).y ?? shoulder.y - 0.5), 0.2);
    const angle = soft(Math.asin(Math.min(short / trunk, 1)), 0.55, 0.6) * weight;
    const way = spot.clone().sub(shoulder);
    const flat = Math.hypot(way.dot(left), way.dot(ahead));
    if (flat < 1e-6) return;
    spine((angle * way.dot(ahead)) / flat, 0, (-angle * way.dot(left)) / flat);
  };

  const rig: HandRig = {
    person,
    prefix,
    natural,
    size,
    left,
    ahead,
    chest,
    bound,
    body: () => (own ??= bodySolid(person, prefix)),
    solidOf,
    leanTo,
    setWorldQuat,
  };

  return {
    person,
    left,
    ahead,
    head,
    body: rig.body,
    plant,
    hands: { Left: makeHand(rig, "Left"), Right: makeHand(rig, "Right") },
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
    spine,
    headTo(yaw: number, pitch: number, roll = 0, weight = 1) {
      if (natural) ({ yaw, pitch, roll } = inChest(yaw, pitch, roll));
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
      const yaw = Math.atan2(d.dot(left), d.dot(ahead));
      const overhead = THREE.MathUtils.smoothstep(flat, 0, 0.15);
      return { yaw: natural ? aheadOnly(yaw) * overhead : yaw, pitch: -Math.atan2(d.y, flat) };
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
