import * as THREE from "three";

import { posedSkin, type SkinProxy } from "./skin-proxy";

const CHAINS = [
  ["LeftArm", "LeftForeArm", "LeftHand"],
  ["RightArm", "RightForeArm", "RightHand"],
  ["LeftUpLeg", "LeftLeg", "LeftFoot"],
  ["RightUpLeg", "RightLeg", "RightFoot"],
] as const;
const MID_ON = 0.35;
const AT_END = 0.75;
const MID_SPAN = [0.2, 0.8] as const;
const SOFT = 0.02;
const AIRBORNE = [0.03, 0.5] as const;
const NEARLY_ALONG = 0.01;
const NATURAL_BEND = 0.15;
const REACHES = 0.999;
const BENDS_BACK = 0.5;
const SIDED = [-0.3, 0.3] as const;
const INWARD_END = [0, 0.6] as const;
const PAST_UNDER = 1.25 * Math.PI;
const ARM_SOFT = 0.05;
const SWINGS = 4;

const soft = (depth: number, over = SOFT) =>
  depth <= -over ? 0 : depth >= over ? depth : (depth + over) ** 2 / (4 * over);

export interface RestFrame {
  toSpace: THREE.Matrix4;
  fromSpace: THREE.Matrix4;
  up: THREE.Vector3;
  size: number;
  height: (x: number, z: number) => number;
  forward: THREE.Vector3;
  headUp: number;
}

const boundAt = (person: THREE.Object3D, bone: THREE.Object3D) => {
  let found: THREE.Matrix4 | null = null;
  person.traverse((o) => {
    if (found || !(o instanceof THREE.SkinnedMesh)) return;
    const i = o.skeleton.bones.indexOf(bone as THREE.Bone);
    if (i >= 0) found = o.skeleton.boneInverses[i]!.clone().invert();
  });
  return found as THREE.Matrix4 | null;
};

const bindPoseHinge = (person: THREE.Object3D, upper: THREE.Object3D, lower: THREE.Object3D, flexes: number) => {
  const from = boundAt(person, upper);
  const to = boundAt(person, lower);
  if (!from || !to) return null;
  return new THREE.Vector3()
    .setFromMatrixPosition(to)
    .sub(new THREE.Vector3().setFromMatrixPosition(from))
    .cross(new THREE.Vector3(0, 0, flexes))
    .normalize()
    .applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(from)).invert());
};

export function createRestLimbs(person: THREE.Object3D) {
  const limbs = CHAINS.flatMap((names, i) => {
    const [upper, lower, end] = names.map((n) => person.getObjectByName(`mixamorig${n}`));
    if (!upper || !lower || !end) return [];
    const bends = bindPoseHinge(person, upper, lower, i < 2 ? 1 : -1);
    if (!bends) return [];
    const trunk = person.getObjectByName(i < 2 ? "mixamorigSpine2" : "mixamorigHips") ?? upper.parent!;
    return [{ upper, lower, end, bends, part: i + 1, trunk, back: i < 2 ? -BENDS_BACK : BENDS_BACK }];
  });
  if (limbs.length < CHAINS.length) return null;
  type Limb = (typeof limbs)[number];

  const root = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const end = new THREE.Vector3();
  const point = new THREE.Vector3();
  const segment = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const target = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const rise = new THREE.Vector3();
  const lateral = new THREE.Vector3();
  const side = new THREE.Vector3();
  const hinge = new THREE.Vector3();
  const spare = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const endTurn = new THREE.Quaternion();
  const upperTurn = new THREE.Quaternion();
  const parentTurn = new THREE.Quaternion();
  let gaps = new Float32Array(0);

  const where = (node: THREE.Object3D, frame: RestFrame, into: THREE.Vector3) =>
    into.setFromMatrixPosition(node.matrixWorld).applyMatrix4(frame.toSpace);

  const measure = (proxy: SkinProxy, points: Float32Array, { height }: RestFrame) => {
    for (let i = 0; i < proxy.count; i++)
      gaps[i] = points[i * 3 + 1]! - height(points[i * 3]!, points[i * 3 + 2]!) + proxy.soft[i]!;
  };

  const chain = (limb: Limb, frame: RestFrame) => {
    where(limb.upper, frame, root);
    where(limb.lower, frame, mid);
    where(limb.end, frame, end);
    return root.distanceTo(mid) + mid.distanceTo(end);
  };

  const onSegment = (a: THREE.Vector3, b: THREE.Vector3, past: number) => {
    segment.subVectors(b, a);
    const u = THREE.MathUtils.clamp(offset.subVectors(point, a).dot(segment) / Math.max(segment.lengthSq(), 1e-9), 0, past);
    return { u: u * segment.length(), away: offset.addScaledVector(segment, -u).lengthSq() };
  };

  const along = (points: Float32Array, i: number, length: number) => {
    point.fromArray(points, i * 3);
    const upper = onSegment(root, mid, 1);
    const lower = onSegment(mid, end, 2);
    const run = upper.away < lower.away ? upper.u : root.distanceTo(mid) + lower.u;
    return run / Math.max(length, 1e-6);
  };

  const reach = (
    limb: Limb,
    proxy: SkinProxy,
    points: Float32Array,
    lift: number,
    weight: number,
    frame: RestFrame,
  ) => {
    const length = chain(limb, frame);
    let depth = -Infinity;
    let deepest = -Infinity;
    let before = Infinity;
    for (let i = 0; i < proxy.count; i++) {
      if (proxy.part[i] !== limb.part) continue;
      const far = along(points, i, length);
      if (far < MID_ON) continue;
      const sunk = -gaps[i]! / THREE.MathUtils.clamp(far, 0.5, 1);
      deepest = Math.max(deepest, sunk);
      if (far < AT_END && limb.part < 3) continue;
      depth = Math.max(depth, sunk);
      if (far > AT_END) before = Math.min(before, gaps[i]! - lift);
    }
    const resting = 1 - THREE.MathUtils.smoothstep(before, AIRBORNE[0] * frame.size, AIRBORNE[1] * frame.size);
    const over = limb.part < 3 ? ARM_SOFT : SOFT;
    const lower = lift > 0 ? Math.min(lift * resting, Math.max(0, -deepest - over)) : 0;
    const delta = (soft(depth, over) - lower) * weight;
    if (Math.abs(delta) < 1e-4) return;
    where(limb.upper, frame, root);
    where(limb.lower, frame, mid);
    where(limb.end, frame, end);
    limb.end.getWorldPosition(target).addScaledVector(frame.up, delta * frame.fromSpace.getMaxScaleOnAxis());
    bendTo(limb, target);
  };

  const aim = (bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) => {
    turn.setFromUnitVectors(from.normalize(), to.normalize());
    bone.getWorldQuaternion(upperTurn).premultiply(turn);
    bone.parent!.getWorldQuaternion(parentTurn);
    bone.quaternion.copy(parentTurn.invert().multiply(upperTurn)).normalize();
    bone.updateWorldMatrix(false, true);
  };

  const keep = (bone: THREE.Object3D, world: THREE.Quaternion) => {
    bone.parent!.getWorldQuaternion(parentTurn);
    bone.quaternion.copy(parentTurn.invert().multiply(world)).normalize();
    bone.updateWorldMatrix(false, true);
  };

  const bendTo = (limb: Limb, goal: THREE.Vector3) => {
    root.setFromMatrixPosition(limb.upper.matrixWorld);
    mid.setFromMatrixPosition(limb.lower.matrixWorld);
    end.setFromMatrixPosition(limb.end.matrixWorld);
    const a = root.distanceTo(mid);
    const b = mid.distanceTo(end);
    if (a < 1e-6 || b < 1e-6) return;
    limb.end.getWorldQuaternion(endTurn);
    const most = Math.max(root.distanceTo(end), (a + b) * REACHES);
    axis.subVectors(goal, root);
    const far = THREE.MathUtils.clamp(axis.length(), Math.abs(a - b) + 1e-4, most);
    axis.normalize();
    hinge.copy(limb.bends).applyQuaternion(limb.upper.getWorldQuaternion(upperTurn));
    spare.subVectors(end, root).normalize();
    elbow.subVectors(mid, root).addScaledVector(spare, -elbow.dot(spare)).divideScalar(a);
    elbow.addScaledVector(spare.cross(hinge), NATURAL_BEND);
    elbow.addScaledVector(axis, -elbow.dot(axis)).normalize();
    const reached = (a * a - b * b + far * far) / (2 * far);
    elbow.multiplyScalar(Math.sqrt(Math.max(a * a - reached * reached, 0))).addScaledVector(axis, reached).add(root);
    aim(limb.upper, spare.subVectors(mid, root), side.subVectors(elbow, root));
    mid.setFromMatrixPosition(limb.lower.matrixWorld);
    end.setFromMatrixPosition(limb.end.matrixWorld);
    aim(limb.lower, spare.subVectors(end, mid), side.copy(axis).multiplyScalar(far).add(root).sub(mid));
    keep(limb.end, endTurn);
  };

  const swivel = (
    limb: Limb,
    proxy: SkinProxy,
    points: Float32Array,
    weight: number,
    frame: RestFrame,
  ) => {
    const length = chain(limb, frame);
    let depth = -Infinity;
    for (let i = 0; i < proxy.count; i++) {
      if (proxy.part[i] !== limb.part) continue;
      const far = along(points, i, length);
      if (far < MID_SPAN[0] || far > MID_SPAN[1]) continue;
      depth = Math.max(depth, -gaps[i]!);
    }
    const need = soft(depth, limb.part < 3 ? ARM_SOFT : SOFT) * weight;
    if (need <= 1e-4) return;
    axis.subVectors(end, root).normalize();
    elbow.subVectors(mid, root);
    elbow.addScaledVector(axis, -elbow.dot(axis));
    const radius = elbow.length();
    rise.set(0, 1, 0).addScaledVector(axis, -axis.y);
    const steep = rise.length();
    if (radius < NEARLY_ALONG || steep < 0.1) return;
    elbow.divideScalar(radius);
    rise.divideScalar(steep);
    lateral.subVectors(root, where(limb.trunk, frame, spare)).setY(0).normalize().addScaledVector(frame.forward, limb.back);
    side.crossVectors(axis, rise).normalize();
    side.multiplyScalar(2 * THREE.MathUtils.smoothstep(side.dot(lateral.normalize()), ...SIDED) - 1);
    let outwardFromUp = Math.atan2(elbow.dot(side) / Math.max(side.length(), 1e-6), elbow.dot(rise));
    if (outwardFromUp < -Math.PI / 2) outwardFromUp += 2 * Math.PI;
    const wanted = elbow.dot(rise) + need / (radius * steep);
    const enough = Math.acos(THREE.MathUtils.clamp(wanted, -1, 1));
    const goal = THREE.MathUtils.clamp(outwardFromUp, -enough, enough);
    const clear = THREE.MathUtils.smoothstep(Math.min(outwardFromUp + Math.PI / 2, PAST_UNDER - outwardFromUp), ...INWARD_END);
    const most = (SWINGS * need) / radius;
    const by = THREE.MathUtils.clamp(goal - outwardFromUp, -most, most) * clear * Math.min(side.length(), 1);
    if (Math.abs(by) <= 1e-4) return;
    side.normalize();
    elbow.copy(rise).multiplyScalar(Math.cos(outwardFromUp)).addScaledVector(side, Math.sin(outwardFromUp));
    spare.copy(rise).multiplyScalar(-Math.sin(outwardFromUp)).addScaledVector(side, Math.cos(outwardFromUp));
    axis.crossVectors(elbow, spare);
    axis.transformDirection(frame.fromSpace);
    turn.setFromAxisAngle(axis, by);
    limb.end.getWorldQuaternion(endTurn);
    limb.upper.getWorldQuaternion(upperTurn).premultiply(turn);
    keep(limb.upper, upperTurn);
    keep(limb.end, endTurn);
  };

  return {
    bones: limbs.flatMap((l) => [l.upper, l.lower, l.end]),
    rest(proxy: SkinProxy, points: Float32Array, lift: number, weight: number, frame: RestFrame) {
      if (gaps.length < proxy.count) gaps = new Float32Array(proxy.count);
      measure(proxy, points, frame);
      for (const limb of limbs) reach(limb, proxy, points, lift, weight, frame);
      posedSkin(proxy, frame.toSpace, points);
      measure(proxy, points, frame);
      for (const limb of limbs) swivel(limb, proxy, points, limb.part < 3 ? weight * frame.headUp : weight, frame);
    },
  };
}
