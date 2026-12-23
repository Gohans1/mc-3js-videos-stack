import * as THREE from "three";

import { limbRadius, type Obstacle } from "./body-solids";
import type { HandSide } from "./ik";
import { wayOut } from "./way-out";

const PASSES = 8;
const SHOULDER_SHARE = 0.15;
const SETTLING_STEP = 0.6;

const sunk = (depth: number, ease: number) =>
  depth <= 0 ? 0 : depth < ease ? (depth * depth) / (2 * ease) : depth - ease / 2;

export function armClear(person: THREE.Object3D, side: HandSide, prefix = "mixamorig") {
  const find = (name: string) => person.getObjectByName(`${prefix}${side}${name}`);
  const upper = find("Arm");
  const fore = find("ForeArm");
  const hand = find("Hand");
  const knuckle = find("HandMiddle1");
  if (!upper || !fore || !hand || !knuckle) return null;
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

  const skin = (solid: Obstacle, contact: THREE.Vector3 | undefined) => {
    if (!contact || solid.shift) return 0;
    const under = Math.max(0, -solid(contact));
    return under * (1 - THREE.MathUtils.smoothstep(under, 0.02 * size, 0.04 * size));
  };
  const press = (
    solids: readonly Obstacle[],
    p: THREE.Vector3,
    radius: number,
    lead = p,
    contact?: THREE.Vector3,
  ) => {
    const push = new THREE.Vector3();
    let most = 0;
    let total = 0;
    for (const solid of solids) {
      const way = wayOut(solid, S, p, radius - skin(solid, contact), s, lead);
      const depth = sunk(way.length(), 0.012 * size);
      if (depth <= 0) continue;
      push.addScaledVector(way.normalize(), depth * depth);
      most = Math.max(most, depth);
      total += depth * depth;
    }
    if (total > 0) push.divideScalar(total).normalize().multiplyScalar(most);
    return { push, depth: most };
  };
  const held = (solids: readonly Obstacle[]) => solids.map((solid) => solid.snapshot?.() ?? solid);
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

  const clear = (all: readonly Obstacle[], weight = 1) => {
    if (weight <= 0 || !all.length) return;
    const solids = held(all);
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
  };
  const sense = (solids: readonly Obstacle[], contact?: THREE.Vector3) => {
    upper.updateWorldMatrix(true, true);
    read();
    const sample = (at: THREE.Vector3, radius: number, share: number, lead = at) => ({
      ...press(solids, at, radius, lead, contact),
      share,
    });
    const hand = blend([
      sample(W, thick * 0.5, 1),
      sample(K, 0.01 * size, 1, W),
      sample(T, 0.006 * size, 1, W),
      sample(El.clone().lerp(W, 0.7), thick * 0.5, 0.7),
    ]);
    const elbow = blend([
      sample(El, thick * 0.85, 1),
      sample(S.clone().lerp(El, 0.7), thick * 0.85, 0.7),
      sample(El.clone().lerp(W, 0.35), thick * 0.7, 0.65),
    ]);
    return { hand: hand.push, elbow: elbow.push };
  };
  return { held, sense, clear };
}
