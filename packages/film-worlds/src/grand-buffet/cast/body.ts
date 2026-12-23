import { gazeWeights } from "real-actor/expressions";
import { armReach, bendBone, type HandSide, legReach, openHand } from "real-actor/ik";
import * as THREE from "three";

export type Key<T> = readonly [number, T];
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const between = (t: number, a: number, b: number) => THREE.MathUtils.smoothstep(t, a, b);
export const during = (t: number, a: number, b: number, rise = 0.25, fall = rise) =>
  Math.min(between(t, a, a + rise), 1 - between(t, b - fall, b));

export function held(keys: readonly Key<number>[], t: number, blend = 0.35) {
  let v = keys[0]![1];
  for (const [at, value] of keys) {
    if (t < at) break;
    v += (value - v) * between(t, at, at + blend);
  }
  return v;
}
export function heldV(keys: readonly Key<readonly number[]>[], t: number, blend = 0.35) {
  return keys[0]![1].map((_, i) => held(keys.map(([at, v]) => [at, v[i]!] as const), t, blend));
}
export function heldFace(keys: readonly Key<Record<string, number>>[], t: number, blend = 0.3) {
  const names = new Set(keys.flatMap(([, f]) => Object.keys(f)));
  return Object.fromEntries([...names].map((n) => [n, held(keys.map(([at, f]) => [at, f[n] ?? 0] as const), t, blend)]));
}

export interface Grip {
  fingers: readonly number[];
  oppose: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const SPINE = ["Spine", "Spine1", "Spine2"] as const;
const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"] as const;
const bone = (p: THREE.Object3D, name: string) => {
  const b = p.getObjectByName(`mixamorig${name}`);
  if (!b) throw new Error(`${p.name} has no bone ${name}`);
  return b;
};

export function puppet(person: THREE.Object3D) {
  person.updateMatrixWorld(true);
  const left = new THREE.Vector3(1, 0, 0);
  const ahead = new THREE.Vector3(0, 0, 1);
  const spine = SPINE.map((n) => bendBone(person, n));
  const head = bone(person, "Head");
  const neck = bone(person, "Neck");
  const inverseBody = person.getWorldQuaternion(new THREE.Quaternion()).invert();
  const headRest = inverseBody.clone().multiply(head.getWorldQuaternion(new THREE.Quaternion()));
  const neckRest = inverseBody.clone().multiply(neck.getWorldQuaternion(new THREE.Quaternion()));
  const q = new THREE.Quaternion();
  const want = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const v = new THREE.Vector3();

  let feet: { foot: THREE.Object3D; knee: THREE.Object3D; hip: THREE.Object3D; long: number; reach: ReturnType<typeof legReach>; at: THREE.Vector3; turned: THREE.Quaternion }[] = [];
  const hips = bone(person, "Hips");
  const balance = (forward: number) => {
    if (!feet.length) return;
    const shift = new THREE.Vector3();
    const joints = feet.map((f) => f.hip.getWorldPosition(new THREE.Vector3()).sub(f.at));
    const gone = joints.reduce((sum, d) => sum + d.dot(ahead), 0) / joints.length;
    shift.addScaledVector(ahead, 0.035 - 0.17 * Math.sin(forward) - gone);
    const rise = feet.map((f, i) => {
      const d = joints[i]!;
      const flat = Math.hypot(d.x + shift.x, d.z + shift.z);
      return Math.sqrt(Math.max(0, (f.long * 0.985) ** 2 - flat * flat)) - d.y;
    });
    shift.y = Math.min(...rise);
    hips.position.copy(hips.parent!.worldToLocal(hips.getWorldPosition(v).add(shift)));
    hips.updateMatrixWorld(true);
  };

  const setWorldQuat = (b: THREE.Object3D, world: THREE.Quaternion, weight: number) => {
    b.getWorldQuaternion(q);
    q.slerp(world, weight);
    b.quaternion.copy(b.parent!.getWorldQuaternion(turn).invert().multiply(q));
    b.updateMatrixWorld(true);
  };

  const hand = (side: HandSide) => {
    const s = side === "Left" ? 1 : -1;
    const wrist = bone(person, `${side}Hand`);
    const fore = bone(person, `${side}ForeArm`);
    const middle = bone(person, `${side}HandMiddle1`);
    const index = bone(person, `${side}HandIndex1`);
    const pinky = bone(person, `${side}HandPinky1`);
    const reach = armReach(person, side);
    const open = openHand(person, side);
    const bends = FINGERS.map((f) => [1, 2, 3].map((i) => bendBone(person, `${side}Hand${f}${i}`)));
    const L = new THREE.Vector3();
    const A = new THREE.Vector3();
    const P = new THREE.Vector3();
    const at = new THREE.Vector3();
    const m = new THREE.Matrix4();
    const now = new THREE.Quaternion();
    const goal = new THREE.Quaternion();
    const basis = () => {
      wrist.getWorldPosition(at);
      L.copy(middle.getWorldPosition(v)).sub(at).normalize();
      A.copy(index.getWorldPosition(v));
      A.sub(pinky.getWorldPosition(v)).addScaledVector(L, -A.dot(L)).normalize();
      P.crossVectors(L, A).multiplyScalar(s);
      return { at, along: L, palm: P, thumb: A };
    };
    const orient = (along: THREE.Vector3, palm: THREE.Vector3, weight: number) => {
      basis();
      now.setFromRotationMatrix(m.makeBasis(L, P, v.crossVectors(L, P)));
      const al = along.clone().normalize();
      const pa = palm.clone().addScaledVector(al, -palm.dot(al)).normalize();
      goal.setFromRotationMatrix(m.makeBasis(al, pa, v.crossVectors(al, pa)));
      const delta = goal.multiply(now.invert());
      const target = delta.multiply(wrist.getWorldQuaternion(new THREE.Quaternion()));
      const axis = wrist.getWorldPosition(new THREE.Vector3()).sub(fore.getWorldPosition(v)).normalize();
      const d = target.clone().multiply(wrist.getWorldQuaternion(new THREE.Quaternion()).invert());
      const twist = 2 * Math.atan2(d.x * axis.x + d.y * axis.y + d.z * axis.z, d.w);
      const turned = Math.atan2(Math.sin(twist), Math.cos(twist));
      foreRoll(axis, turned * 0.55 * weight * (1 - THREE.MathUtils.smoothstep(Math.abs(turned), 1.6, Math.PI)));
      setWorldQuat(wrist, target, weight);
    };
    const foreRoll = bendBone(person, `${side}ForeArm`);
    const curl = (pose: number | readonly number[] | Grip, weight = 1) => {
      if (weight <= 0) return;
      open(weight);
      basis();
      const axis = new THREE.Vector3().crossVectors(L, P);
      const grip = typeof pose === "object" && "oppose" in pose ? pose : undefined;
      const amount = grip ? grip.fingers : (pose as number | readonly number[]);
      if (grip) bends[0]![0]!(L, s * grip.oppose * weight);
      FINGERS.forEach((_, f) => {
        const a = (typeof amount === "number" ? amount : amount[f]!) * weight * (f ? 1 : 0.45);
        bends[f]!.forEach((bend, i) => bend(axis, f && i === 0 ? a * 0.8 : a));
      });
    };
    return {
      basis,
      to: (target: THREE.Vector3, along: THREE.Vector3, palm: THREE.Vector3, weight = 1, elbow?: THREE.Vector3) => {
        if (weight <= 0) return;
        const pole = elbow ?? person.position.clone().addScaledVector(left, s * 0.75).addScaledVector(ahead, -0.1).addScaledVector(UP, 0.55);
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
      feet = (["Left", "Right"] as const).map((side) => {
        const [hip, knee, foot] = [bone(person, `${side}UpLeg`), bone(person, `${side}Leg`), bone(person, `${side}Foot`)];
        const [a, b, at] = [hip, knee, foot].map((o) => o.getWorldPosition(new THREE.Vector3())) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
        return { foot, knee, hip, long: a.distanceTo(b) + b.distanceTo(at), reach: legReach(person, side), at, turned: foot.getWorldQuaternion(new THREE.Quaternion()) };
      });
      return () => {
        for (const f of feet) {
          f.reach(f.at, f.knee.getWorldPosition(new THREE.Vector3()).addScaledVector(ahead, 0.5));
          setWorldQuat(f.foot, f.turned, 1);
        }
      };
    },
    hands: { Left: hand("Left"), Right: hand("Right") },
    begin() {
      const yaw = person.rotation.y;
      left.set(Math.cos(yaw), 0, -Math.sin(yaw));
      ahead.set(Math.sin(yaw), 0, Math.cos(yaw));
    },
    at: (l: number, up: number, f: number) => person.position.clone().addScaledVector(left, l).addScaledVector(UP, up).addScaledVector(ahead, f),
    spine(forward: number, twist = 0, side = 0) {
      for (const bend of spine) {
        bend(left, forward / 3);
        bend(UP, twist / 3);
        bend(ahead, side / 3);
      }
      balance(forward);
    },
    headTo(yaw: number, pitch: number, roll = 0, weight = 1) {
      person.getWorldQuaternion(want);
      const body = want.clone();
      const e = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * 0.45, yaw * 0.45, roll * 0.4, "YXZ"));
      setWorldQuat(neck, body.clone().multiply(e).multiply(neckRest), weight * 0.8);
      e.setFromEuler(new THREE.Euler(pitch, yaw, roll, "YXZ"));
      setWorldQuat(head, body.multiply(e).multiply(headRest), weight);
    },
    aim(target: THREE.Vector3) {
      head.getWorldPosition(v);
      const d = target.clone().sub(v).sub(UP.clone().multiplyScalar(0.07));
      const flat = Math.hypot(d.dot(left), d.dot(ahead));
      return { yaw: Math.atan2(d.dot(left), d.dot(ahead)), pitch: -Math.atan2(d.y, flat) };
    },
    eyes: (yaw: number, pitch: number) => {
      const lids = 0.1 + 0.4 * THREE.MathUtils.clamp(pitch / 0.25, 0, 1);
      return { ...gazeWeights(THREE.MathUtils.clamp(-yaw / 0.6, -1, 1), THREE.MathUtils.clamp(-pitch / 0.5, -1, 1)), eyeBlinkLeft: lids, eyeBlinkRight: lids };
    },
  };
}
export type Puppet = ReturnType<typeof puppet>;
