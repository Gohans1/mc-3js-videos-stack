import * as THREE from "three";

import { armSolve } from "./arm-solve";
import type { bindFrame, BodySolid, Obstacle } from "./body-solids";
import { armReach, bendBone, type HandSide, openHand } from "./ik";
import { limitHand, soft } from "./joint-limits";

export type Solid = (p: THREE.Vector3) => number;

export function solidRod(from: THREE.Vector3, to: THREE.Vector3, radius: number): Solid {
  const line = new THREE.Line3(from.clone(), to.clone());
  const near = new THREE.Vector3();
  return (p) => line.closestPointToPoint(p, true, near).distanceTo(p) - radius;
}

export function nameOf(person: THREE.Object3D) {
  if (person.userData.name) return String(person.userData.name);
  if (person.name && person.name !== "Scene") return person.name;
  return `person at (${person.position.x.toFixed(1)}, ${person.position.z.toFixed(1)})`;
}

const FLESH = 0.0085;
const FOLD = [1.45, 1.75, 1.15] as const;
const THUMB_FOLD = [0.55, 0.7, 0.8] as const;
const X = new THREE.Vector3(1, 0, 0);
const UP = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"] as const;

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

export interface HandRig {
  person: THREE.Object3D;
  prefix: string;
  natural: boolean;
  size: number;
  left: THREE.Vector3;
  ahead: THREE.Vector3;
  chest: THREE.Object3D;
  bound: ReturnType<typeof bindFrame> | null;
  body: () => BodySolid;
  solidOf: (thing: Obstacle | THREE.Object3D) => Obstacle;
  leanTo: (shoulder: THREE.Vector3, spot: THREE.Vector3, arm: number, weight: number) => void;
  setWorldQuat: (bone: THREE.Object3D, world: THREE.Quaternion, weight: number) => void;
}

export function makeHand(rig: HandRig, side: HandSide) {
  const { person, prefix, natural, size, left, ahead, bound, setWorldQuat } = rig;
  const boneOpts = { bonePrefix: prefix };
  const findBone = (name: string) =>
    person.getObjectByName(`${prefix}${name}`) ?? person.getObjectByName(name);
  const resolveBone = (name: string) => {
    const b = findBone(name);
    if (!b) throw new Error(`puppet: ${person.name || "person"} has no bone ${name}`);
    return b;
  };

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

  const v = new THREE.Vector3();
  const L = new THREE.Vector3();
  const A = new THREE.Vector3();
  const P = new THREE.Vector3();
  const at = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const now = new THREE.Quaternion();
  const goal = new THREE.Quaternion();

  const upper = resolveBone(`${side}Arm`);
  const solve = natural
    ? armSolve({ person, side, prefix, chest: rig.chest, left, ahead, reach })
    : null;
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
  const warn = (miss: number, spot: THREE.Vector3, { beyond, blocked }: { beyond: number; blocked: number }) => {
    if (miss < worst) return;
    worst = miss + 0.05 * size;
    const why =
      Math.max(beyond, blocked) <= 0.02 * size
        ? "the wrist cannot turn that far: change along or palm"
        : beyond >= blocked
          ? `it is ${Math.round(beyond * 100)} cm beyond the arm: move the person or the target closer`
          : "a body or solid holds the hand out: turn it with along or palm, or put the target on the near side";
    const at = spot.toArray().map((x) => x.toFixed(2)).join(", ");
    console.warn(
      `puppet: ${nameOf(person)} ${side} hand stops ${Math.round(miss * 100)} cm short of (${at}) because ${why}`,
    );
  };

  const posed = () => {
    const moved = [upper, fore, wrist];
    const was = moved.map((o) => o.quaternion.clone());
    return (share: number) => {
      moved.forEach((o, i) => o.quaternion.slerp(was[i]!, share));
      upper.updateMatrixWorld(true);
    };
  };
  const plain = (
    target: THREE.Vector3,
    along: THREE.Vector3,
    palm: THREE.Vector3,
    weight: number,
    elbow: THREE.Vector3 | undefined,
  ) => {
    reach(
      target,
      elbow ??
        person.position
          .clone()
          .addScaledVector(left, s * 0.75)
          .addScaledVector(ahead, -0.1)
          .addScaledVector(UP, 0.55),
      weight,
    );
    orient(along, palm, weight);
  };
  const around = (solids: readonly (Obstacle | THREE.Object3D)[]) => [rig.body(), ...solids.map(rig.solidOf)];

  const layAlong = (along: THREE.Vector3, spot: THREE.Vector3, solids: readonly Obstacle[]) => {
    const under = solids.reduce((least, o) => (o(spot) < least(spot) ? o : least));
    const step = 0.01 * size;
    const slope = (axis: THREE.Vector3) =>
      under(spot.clone().addScaledVector(axis, step)) - under(spot.clone().addScaledVector(axis, -step));
    const out = new THREE.Vector3(slope(X), slope(UP), slope(Z)).normalize();
    const near = 1 - THREE.MathUtils.smoothstep(Math.abs(under(spot)), 0.06 * size, 0.12 * size);
    const rise = along.dot(out);
    const glancing = THREE.MathUtils.smoothstep(rise, -0.9, -0.7);
    along.addScaledVector(out, near * glancing * Math.max(0, 0.15 - rise)).normalize();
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
    const held = solve?.({
      wrist: target,
      along,
      weight,
      elbow,
      solids: around(solids),
      turnHand: () => orient(along, palm, 1),
    });
    if (!held) plain(target, along, palm, weight, elbow);
    const miss = wrist.getWorldPosition(new THREE.Vector3()).distanceTo(target);
    if (held && weight >= 0.999 && miss > 0.05 * size) warn(miss, target, held);
    return miss;
  };

  const touch = (spot: THREE.Vector3, options: TouchOptions = {}) => {
    const weight = options.weight ?? 1;
    if (weight <= 0) return 0;
    const part = points[options.with ?? "palm"];
    const along = (options.along ?? spot.clone().sub(upper.getWorldPosition(v))).clone().normalize();
    const palm = (options.palm ?? UP.clone().negate()).clone().projectOnPlane(along);
    if (palm.lengthSq() < 1e-10) palm.copy(ahead).projectOnPlane(along);
    palm.normalize();
    const solids = natural ? around(options.solids ?? []) : [];
    if (natural) layAlong(along, spot, solids);
    palm.addScaledVector(along, -palm.dot(along)).normalize();
    const offset = (a: THREE.Vector3, p: THREE.Vector3, thumb: THREE.Vector3) =>
      a.clone().multiplyScalar(part.x).addScaledVector(thumb, part.y).addScaledVector(p, part.z);
    const thumb = palm.clone().cross(along).multiplyScalar(s);
    const start = spot.clone().sub(offset(along, palm, thumb));
    if (natural && options.lean !== false) rig.leanTo(upper.getWorldPosition(new THREE.Vector3()), start, lengths(), weight);
    const back = posed();
    const landed = () => {
      const f = basis();
      return offset(f.along, f.palm, f.thumb).add(f.at);
    };
    const target = start.clone();
    if (!solve) {
      for (let i = 0; i < 4; i++) {
        if (i > 0) {
          target.add(spot).sub(landed());
          back(1);
        }
        plain(target, along, palm, 1, options.elbow);
      }
      const miss = landed().distanceTo(spot);
      if (weight < 1) back(1 - weight);
      return miss;
    }
    const held = (weight: number) =>
      solve({
        wrist: target,
        along,
        weight,
        elbow: options.elbow,
        solids,
        contact: spot,
        turnHand: () => orient(along, palm, 1),
      });
    const off = new THREE.Vector3();
    let state = held(1);
    for (let i = 0; i < 3; i++) {
      off.copy(spot).sub(landed()).add(wrist.getWorldPosition(v)).sub(start);
      if (off.lengthSq() > 0) off.setLength(soft(off.length(), 0.15 * size, 0.6));
      target.copy(start).add(off);
      back(1);
      state = held(1);
    }
    const miss = landed().distanceTo(spot);
    if (weight < 1) {
      back(1);
      held(weight);
    } else if (miss > 0.02 * size) warn(miss, spot, { beyond: upper.getWorldPosition(v).distanceTo(start) - lengths(), blocked: state.blocked });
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
}
