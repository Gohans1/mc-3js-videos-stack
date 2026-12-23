import * as THREE from "three";

import { getLazyMorphRecord } from "./person";

import { armClear } from "./arm-clear";
import { holdCollarbones } from "./collarbones";
import { bindFrame, bodySolid, type BodySolid, type Obstacle, obstacle } from "./body-solids";
import { gazeWeights } from "./expressions";
import { armReach, bendBone, type HandSide, legReach, openHand } from "./ik";
import { aheadOnly, limitHand, limitHead, soft } from "./joint-limits";
import type { Cue } from "./perform";

export type Key<T> = readonly [number, T];

export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
export const between = (t: number, a: number, b: number): number =>
  THREE.MathUtils.smoothstep(t, a, b);
export const during = (t: number, a: number, b: number, rise = 0.25, fall = rise): number =>
  Math.min(between(t, a, a + rise), 1 - between(t, b - fall, b));

export function held(keys: readonly Key<number>[], t: number, blend = 0.35): number {
  if (!keys.length) return 0;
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
const FREE_REACH = 0.96;
const LOCKED_REACH = 0.997;
const SETTLE_PASSES = 8;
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
  natural?: boolean;
}

export type HandPoint = "wrist" | "grip" | "palm" | "knuckles" | "fingertip";

export interface TouchOptions {
  with?: HandPoint;
  along?: THREE.Vector3;
  palm?: THREE.Vector3;
  weight?: number;
  elbow?: THREE.Vector3;
  solids?: readonly (Obstacle | THREE.Object3D)[];
  lean?: boolean;
}

export function nameOf(person: THREE.Object3D) {
  if (person.userData.name) return String(person.userData.name);
  if (person.name && person.name !== "Scene") return person.name;
  return `person at (${person.position.x.toFixed(1)}, ${person.position.z.toFixed(1)})`;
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
  const collared = natural ? holdCollarbones(person, prefix) : (turn: () => void) => turn();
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
    for (const b of spineBends) {
      b(left, forward / n);
      b(UP, twist / n);
      b(ahead, side / n);
    }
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

    const upper = resolveBone(`${side}Arm`);
    const clear = natural ? armClear(person, side, prefix) : null;
    const hinge = bound?.position(fore).sub(bound.position(upper)).cross(bound.forward).normalize();
    const hingeLocal = hinge?.clone().applyQuaternion(bound!.turn(upper).invert());
    const neutralLocal = hinge
      ?.clone()
      .multiplyScalar(s)
      .projectOnPlane(bound!.position(wrist).sub(bound!.position(fore)).normalize())
      .normalize()
      .applyQuaternion(bound!.turn(fore).invert());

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
      const axis = wrist.getWorldPosition(new THREE.Vector3()).sub(fore.getWorldPosition(v));
      let roll: number | null = null;
      if (natural && axis.lengthSq() > 1e-12) {
        axis.normalize();
        const neutral = hingeLocal!
          .clone()
          .applyQuaternion(upper.getWorldQuaternion(new THREE.Quaternion()))
          .multiplyScalar(s)
          .projectOnPlane(axis)
          .normalize();
        const turn = limitHand(s, axis, neutral, al, pa);
        goal.setFromRotationMatrix(m.makeBasis(al, pa, v.crossVectors(al, pa)));
        const held = neutralLocal!
          .clone()
          .applyQuaternion(fore.getWorldQuaternion(new THREE.Quaternion()))
          .projectOnPlane(axis)
          .normalize();
        const rolled = s * Math.atan2(v.crossVectors(neutral, held).dot(axis), neutral.dot(held));
        roll = s * (0.55 * turn - rolled);
      }
      const delta = goal.multiply(now.invert());
      const target = delta.multiply(wrist.getWorldQuaternion(new THREE.Quaternion()));
      if (roll !== null) foreRoll(axis, roll * weight);
      else if (axis.lengthSq() > 1e-12) {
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

    const close = (around: Solid, weight = 1, index?: number) => {
      if (weight <= 0) return;
      const solid = (around as Obstacle).snapshot?.() ?? around;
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

    const lengths = () => {
      upper.getWorldPosition(at);
      const elbow = fore.getWorldPosition(new THREE.Vector3());
      return at.distanceTo(elbow) + elbow.distanceTo(wrist.getWorldPosition(v));
    };
    const points = (() => {
      const frame = basis();
      const from = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3()).sub(frame.at);
      const knuckles = from(middle).length();
      const chain = [1, 2, 3].map((i) => findBone(`${side}HandIndex${i}`));
      const tip = from(index);
      if (chain[1] && chain[2]) {
        const [a, b, c] = chain.map((o) => from(o!)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
        tip.copy(c).addScaledVector(c.clone().sub(b).normalize(), b.distanceTo(a) * 0.6);
      }
      return {
        wrist: new THREE.Vector3(),
        grip: new THREE.Vector3(0.72 * knuckles, 0, 0.024 * size),
        palm: new THREE.Vector3(0.72 * knuckles, 0, 0.014 * size),
        knuckles: new THREE.Vector3(knuckles, 0, -0.012 * size),
        fingertip: new THREE.Vector3(tip.length(), from(index).dot(frame.thumb), 0),
      } satisfies Record<HandPoint, THREE.Vector3>;
    })();
    let worst = 0;
    const warn = (miss: number, allowed: number, weight: number, spot: THREE.Vector3, blocked: number) => {
      if (!natural || weight < 0.999 || miss <= allowed * size || miss < worst + 0.05 * size) return;
      worst = miss;
      const beyond = upper.getWorldPosition(new THREE.Vector3()).distanceTo(spot) - lengths();
      const why =
        beyond > 0.01 * size
          ? `it is ${Math.round(beyond * 100)} cm beyond the arm: move the person or the target closer`
          : blocked > 0.02 * size
            ? "a body or solid is in the way: put the target on the near side, or move the person round it"
            : "the wrist cannot turn that far: change along or palm";
      const at = spot.toArray().map((x) => x.toFixed(2)).join(", ");
      console.warn(
        `puppet: ${nameOf(person)} ${side} hand stops ${Math.round(miss * 100)} cm short of (${at}) because ${why}`,
      );
    };

    const elbowAt = (target: THREE.Vector3) => {
      if (!natural)
        return person.position
          .clone()
          .addScaledVector(left, s * 0.75)
          .addScaledVector(ahead, -0.1)
          .addScaledVector(UP, 0.55);
      const shoulder = upper.getWorldPosition(new THREE.Vector3());
      const rest = ahead.clone().addScaledVector(UP, -0.15).normalize();
      const down = left.clone().multiplyScalar(0.5 * s).addScaledVector(UP, -0.85).projectOnPlane(rest).normalize();
      const way = target.clone().sub(shoulder).addScaledVector(UP, -0.1 * size).normalize();
      return down.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(rest, way)).add(shoulder);
    };
    const around = (solids: readonly (Obstacle | THREE.Object3D)[]) => {
      own ??= bodySolid(person, prefix);
      return [own, ...solids.map(solidOf)];
    };
    const pose = (
      target: THREE.Vector3,
      along: THREE.Vector3,
      palm: THREE.Vector3,
      weight: number,
      elbow: THREE.Vector3 | undefined,
    ) => {
      let aimAt = target;
      if (natural) {
        const length = lengths();
        const shoulder = upper.getWorldPosition(new THREE.Vector3());
        const far = shoulder.distanceTo(target);
        const stop = FREE_REACH * length + soft(Math.max(far - FREE_REACH * length, 0), (LOCKED_REACH - FREE_REACH) * length, 0);
        if (far > FREE_REACH * length) aimAt = target.clone().sub(shoulder).setLength(stop).add(shoulder);
      }
      reach(aimAt, elbow ?? elbowAt(aimAt), weight);
      orient(along, palm, weight);
    };
    const moved = [upper, fore, wrist];
    const posed = () => {
      const was = moved.map((o) => o.quaternion.clone());
      return (share: number) => {
        moved.forEach((o, i) => o.quaternion.slerp(was[i]!, share));
        upper.updateMatrixWorld(true);
      };
    };
    const settle = (
      target: THREE.Vector3,
      along: THREE.Vector3,
      palm: THREE.Vector3,
      weight: number,
      elbow: THREE.Vector3 | undefined,
      solids: readonly (Obstacle | THREE.Object3D)[],
      contact?: THREE.Vector3,
    ) => {
      if (!clear) {
        pose(target, along, palm, weight, elbow);
        return 0;
      }
      const all = clear.held(around(solids));
      const back = posed();
      const goal = target.clone();
      const swivel = new THREE.Vector3();
      for (let pass = 0; ; pass++) {
        back(1);
        pose(goal, along, palm, 1, (elbow ?? elbowAt(goal)).clone().add(swivel));
        if (pass === SETTLE_PASSES) break;
        const push = clear.sense(all, contact);
        if (push.hand.lengthSq() + push.elbow.lengthSq() < 1e-8) break;
        goal.addScaledVector(push.hand, 0.6);
        swivel.add(push.elbow);
      }
      if (weight < 1) {
        back(1 - weight);
        clear.clear(all, THREE.MathUtils.smoothstep(weight, 0, 0.3));
      }
      return goal.distanceTo(target);
    };

    const to = (
      target: THREE.Vector3,
      along: THREE.Vector3,
      palm: THREE.Vector3,
      weight = 1,
      elbow?: THREE.Vector3,
      solids: readonly (Obstacle | THREE.Object3D)[] = [],
    ) => {
      if (weight <= 0) return 0;
      const blocked = settle(target, along, palm, weight, elbow, solids);
      const miss = wrist.getWorldPosition(new THREE.Vector3()).distanceTo(target);
      warn(miss, 0.05, weight, target, blocked);
      return miss;
    };

    const leanTo = (spot: THREE.Vector3, weight: number) => {
      const shoulder = upper.getWorldPosition(new THREE.Vector3());
      const short = shoulder.distanceTo(spot) - 0.95 * lengths();
      if (short <= 0) return;
      const hips = person.getObjectByName(`${prefix}Hips`) ?? person.getObjectByName("Hips");
      const trunk = Math.max(shoulder.y - (hips?.getWorldPosition(v).y ?? shoulder.y - 0.5), 0.2);
      const angle = soft(Math.asin(Math.min(short / trunk, 1)), 0.55, 0.6) * weight;
      const way = spot.clone().sub(shoulder);
      const flat = Math.hypot(way.dot(left), way.dot(ahead));
      if (flat < 1e-6) return;
      const settle = plant();
      spine((angle * way.dot(ahead)) / flat, 0, (-angle * way.dot(left)) / flat);
      settle();
    };

    const touch = (spot: THREE.Vector3, options: TouchOptions = {}) => {
      const weight = options.weight ?? 1;
      if (weight <= 0) return 0;
      const part = points[options.with ?? "palm"];
      const along = (options.along ?? spot.clone().sub(upper.getWorldPosition(v))).clone().normalize();
      const palm = (options.palm ?? UP.clone().negate()).clone().projectOnPlane(along);
      if (palm.lengthSq() < 1e-10) palm.copy(ahead).projectOnPlane(along);
      palm.normalize();
      const offset = (a: THREE.Vector3, p: THREE.Vector3, thumb: THREE.Vector3) =>
        a.clone().multiplyScalar(part.x).addScaledVector(thumb, part.y).addScaledVector(p, part.z);
      const thumb = palm.clone().cross(along).multiplyScalar(s);
      const goal = spot.clone().sub(offset(along, palm, thumb));
      if (natural && options.lean !== false) leanTo(goal, weight);
      const back = posed();
      const landed = () => {
        const f = basis();
        return offset(f.along, f.palm, f.thumb).add(f.at);
      };
      for (let i = 0; i < 4; i++) {
        if (i > 0) {
          goal.add(spot).sub(landed());
          back(1);
        }
        pose(goal, along, palm, 1, options.elbow);
      }
      back(1);
      const blocked = settle(goal, along, palm, 1, options.elbow, options.solids ?? [], spot);
      const miss = landed().distanceTo(spot);
      if (weight < 1) {
        back(1 - weight);
        clear?.clear(clear.held(around(options.solids ?? [])), THREE.MathUtils.smoothstep(weight, 0, 0.3));
      }
      warn(miss, 0.03, weight, spot, blocked);
      return miss;
    };

    return {
      basis,
      orient: (along: THREE.Vector3, palm: THREE.Vector3, weight = 1) => orient(along, palm, weight),
      close,
      to,
      touch,
      curl,
      shoulder: () => upper.getWorldPosition(new THREE.Vector3()),
      length: lengths,
    };
  };

  return {
    person,
    left,
    ahead,
    head,
    body: () => (own ??= bodySolid(person, prefix)),
    plant,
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
    spine,
    headTo(yaw: number, pitch: number, roll = 0, weight = 1) {
      if (natural) ({ yaw, pitch, roll } = inChest(yaw, pitch, roll));
      person.getWorldQuaternion(want);
      const body = want.clone();
      const e = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(pitch * 0.45, yaw * 0.45, roll * 0.4, "YXZ"),
      );
      collared(() => setWorldQuat(neck, body.clone().multiply(e).multiply(neckRest), weight * 0.8));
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
