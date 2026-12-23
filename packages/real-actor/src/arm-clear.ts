import * as THREE from "three";

import { bodySolid, limbRadius, type Obstacle } from "./body-solids";
import type { HandSide } from "./ik";

const PASSES = 8;
const SHOULDER_SHARE = 0.15;
const SETTLING_STEP = 0.6;
const E = 0.004;

const sunk = (depth: number, ease: number) =>
  depth <= 0 ? 0 : depth < ease ? (depth * depth) / (2 * ease) : depth - ease / 2;

function outOf(solid: Obstacle, p: THREE.Vector3, side: 1 | -1) {
  if (solid.away) return solid.away(p, side);
  const at = (x: number, y: number, z: number) => solid(new THREE.Vector3(x, y, z).add(p));
  return new THREE.Vector3(
    at(E, 0, 0) - at(-E, 0, 0),
    at(0, E, 0) - at(0, -E, 0),
    at(0, 0, E) - at(0, 0, -E),
  ).normalize();
}

export function armClear(person: THREE.Object3D, side: HandSide, prefix = "mixamorig") {
  const find = (name: string) => person.getObjectByName(`${prefix}${side}${name}`);
  const upper = find("Arm");
  const fore = find("ForeArm");
  const hand = find("Hand");
  const knuckle = find("HandMiddle1");
  if (!upper || !fore || !hand || !knuckle) return () => 0;
  const tip = find("HandMiddle3") ?? knuckle;
  const s = side === "Left" ? 1 : -1;
  const thick = limbRadius(person, `${side}ForeArm`, `${side}Hand`, prefix);
  const size = person.getWorldScale(new THREE.Vector3()).x;
  const S = new THREE.Vector3();
  const El = new THREE.Vector3();
  const W = new THREE.Vector3();
  const K = new THREE.Vector3();
  const T = new THREE.Vector3();
  const read = () => {
    upper.getWorldPosition(S);
    fore.getWorldPosition(El);
    hand.getWorldPosition(W);
    knuckle.getWorldPosition(K);
    tip.getWorldPosition(T);
  };

  const press = (solids: readonly Obstacle[], p: THREE.Vector3, radius: number, from = p) => {
    const push = new THREE.Vector3();
    let most = 0;
    let total = 0;
    for (const solid of solids) {
      const depth = sunk(radius - solid(p), 0.012 * size);
      if (depth <= 0) continue;
      push.addScaledVector(outOf(solid, from, s), depth * depth);
      most = Math.max(most, depth);
      total += depth * depth;
    }
    if (total > 0) push.divideScalar(total).normalize().multiplyScalar(most);
    return { push, depth: most };
  };
  const blend = (parts: { push: THREE.Vector3; depth: number; share: number }[]) => {
    const push = new THREE.Vector3();
    let most = 0;
    let total = 0;
    for (const part of parts) {
      if (part.depth <= 0) continue;
      const need = part.depth / part.share;
      push.addScaledVector(part.push.clone().normalize(), need * need);
      most = Math.max(most, need);
      total += need * need;
    }
    if (total > 0) push.divideScalar(total).normalize().multiplyScalar(most);
    return { push, depth: most };
  };

  const turnBy = (bone: THREE.Object3D, axis: THREE.Vector3, angle: number) => {
    const q = bone.getWorldQuaternion(new THREE.Quaternion());
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, angle));
    const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
    bone.quaternion.copy(parent.multiply(q)).normalize();
    bone.updateMatrixWorld(true);
  };
  const carry = (goal: THREE.Vector3, weight: number) => {
    const a = El.clone().sub(S);
    const b = W.clone().sub(El);
    const hinge = new THREE.Vector3().crossVectors(a, b);
    const bent = a.angleTo(b);
    const steady = THREE.MathUtils.smoothstep(Math.sin(bent), 0.03, 0.2);
    if (steady > 0) {
      const whole = a.length() + b.length();
      const span = W.distanceTo(S);
      const d = THREE.MathUtils.clamp(goal.distanceTo(S), Math.min(0.3 * whole, span), Math.max(0.99 * whole, span));
      const cos = (d * d - a.lengthSq() - b.lengthSq()) / (2 * a.length() * b.length());
      const open = Math.acos(THREE.MathUtils.clamp(cos, -1, 1));
      turnBy(fore, hinge.normalize(), (open - bent) * steady * weight);
      read();
    }
    const from = W.clone().sub(S).normalize();
    const to = goal.clone().sub(S).normalize();
    const axis = new THREE.Vector3().crossVectors(from, to);
    if (axis.lengthSq() > 1e-12) turnBy(upper, axis.normalize(), from.angleTo(to) * weight);
  };

  return (solids: readonly Obstacle[], weight = 1) => {
    if (weight <= 0 || !solids.length) return 0;
    let worst = 0;
    for (let pass = 0; pass < PASSES; pass++) {
      upper.updateWorldMatrix(true, true);
      read();
      const along = (t: number) => S.clone().copy(El).lerp(W, t);
      const elbow = blend(
        ([0, 0.35] as const).map((t) => ({
          ...press(solids, along(t), thick * 0.85),
          share: 1 - t,
        })),
      );
      if (elbow.depth > 0) {
        const axis = W.clone().sub(S).normalize();
        const out = El.clone().sub(S).projectOnPlane(axis);
        const radius = Math.max(out.length(), 0.06 * size);
        const way = new THREE.Vector3().crossVectors(axis, out).normalize();
        const swings = THREE.MathUtils.smoothstep(out.length(), 0.01 * size, 0.06 * size);
        const turn = THREE.MathUtils.clamp(elbow.push.dot(way) / radius, -0.7, 0.7) * swings;
        turnBy(upper, axis, turn * weight);
        read();
      }
      const wristWay = [
        { at: El, ...press(solids, El, thick * 0.85), share: 0.55 },
        { at: along(0.7), ...press(solids, along(0.7), thick * 0.8), share: 0.7 },
        { at: W.clone(), ...press(solids, W, thick * 0.5), share: 1 },
        { at: K, ...press(solids, K, 0.01 * size, W), share: 1 },
        { at: T, ...press(solids, T, 0.006 * size, W), share: 1 },
      ];
      const low = blend(wristWay);
      if (pass === 0) worst = Math.max(elbow.depth, low.depth);
      if (low.depth <= 0) {
        if (elbow.depth <= 0) break;
        continue;
      }
      const swing = blend(
        wristWay.map(({ at, push, depth }) => {
          const lever = at.clone().sub(S);
          const turn = lever.clone().cross(push).divideScalar(lever.lengthSq());
          return { push: turn, depth: depth > 0 ? turn.length() : 0, share: 1 };
        }),
      );
      if (swing.depth > 0) turnBy(upper, swing.push.normalize(), swing.depth * SHOULDER_SHARE * weight);
      read();
      carry(W.clone().addScaledVector(low.push, SETTLING_STEP), weight);
    }
    return worst;
  };
}

export function fatArms(person: THREE.Object3D, prefix = "mixamorig") {
  let made: { solid: Obstacle; arms: ReturnType<typeof armClear>[] } | undefined;
  const moved = ["Left", "Right"].flatMap((side) =>
    ["Arm", "ForeArm"].flatMap((part) => person.getObjectByName(`${prefix}${side}${part}`) ?? []),
  );
  const was = moved.map(() => new THREE.Quaternion());
  let held = false;
  return {
    undo() {
      if (held) moved.forEach((bone, i) => bone.quaternion.copy(was[i]!));
      held = false;
    },
    apply() {
      if (!(person.userData.fattened > 0)) return;
      made ??= {
        solid: bodySolid(person, prefix),
        arms: (["Left", "Right"] as const).map((side) => armClear(person, side, prefix)),
      };
      moved.forEach((bone, i) => was[i]!.copy(bone.quaternion));
      held = true;
      for (const arm of made.arms) arm([made.solid]);
    },
  };
}
