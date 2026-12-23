import * as THREE from "three";

import type { QuadrupedRig } from "../quadruped";

const basis = new THREE.Matrix4();
const x = new THREE.Vector3();
const y = new THREE.Vector3();
const z = new THREE.Vector3();

function mirrorSafeRotation(o: THREE.Object3D, out = new THREE.Quaternion()): THREE.Quaternion {
  o.updateWorldMatrix(true, false);
  o.matrixWorld.extractBasis(x, y, z);
  const flip = o.matrixWorld.determinant() < 0 ? -1 : 1;
  basis.makeBasis(x.normalize().multiplyScalar(flip), y.normalize().multiplyScalar(flip), z.normalize().multiplyScalar(flip));
  return out.setFromRotationMatrix(basis);
}

function spin(b: THREE.Object3D, world: THREE.Quaternion): void {
  const parent = mirrorSafeRotation(b.parent!);
  b.quaternion.premultiply(parent.clone().invert().multiply(world).multiply(parent));
}

export function turnBone(rig: QuadrupedRig, name: string, down: number, side: number): void {
  if ((!down && !side) || !rig.bones.has(name)) return;
  const frame = mirrorSafeRotation(rig.root);
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(down, side, 0, "XYZ"));
  spin(rig.bone(name), frame.clone().multiply(turn).multiply(frame.invert()));
}

const EASE_FROM = 0.94;

export function reachLeg(rig: QuadrupedRig, upper: string, lower: string, end: string, target: THREE.Vector3, hinge: THREE.Vector3): void {
  const a = rig.bone(upper);
  const b = rig.bone(lower);
  const c = rig.bone(end);
  const pa = rig.world(upper);
  const pb = rig.world(lower);
  const pc = rig.world(end);
  const keep = mirrorSafeRotation(c);
  const l1 = pa.distanceTo(pb);
  const l2 = pb.distanceTo(pc);
  if (l1 < 1e-6 || l2 < 1e-6) return;
  const bend = (reach: number) => Math.acos(THREE.MathUtils.clamp((l1 * l1 + l2 * l2 - reach * reach) / (2 * l1 * l2), -1, 1));
  const now = pa.distanceTo(pc);
  let want = Math.max(pa.distanceTo(target), Math.abs(l1 - l2) * 1.02);
  const soft = Math.max(now, (l1 + l2) * EASE_FROM);
  if (want > soft) {
    const room = Math.max(1e-9, (l1 + l2) * 0.999 - soft);
    want = soft + room * (1 - Math.exp((soft - want) / room));
  }
  const axis = pb.clone().sub(pa).cross(pc.clone().sub(pb)).divideScalar(l1 * l2);
  const own = THREE.MathUtils.smoothstep(axis.length(), 0.02, 0.12);
  axis.normalize().multiplyScalar(own).addScaledVector(hinge.clone().transformDirection(rig.root.matrixWorld), 1 - own);
  spin(b, new THREE.Quaternion().setFromAxisAngle(axis.normalize(), bend(now) - bend(want)));
  const tip = rig.world(end).sub(pa);
  const goal = target.clone().sub(pa);
  if (tip.lengthSq() > 1e-12 && goal.lengthSq() > 1e-12) spin(a, new THREE.Quaternion().setFromUnitVectors(tip.normalize(), goal.normalize()));
  c.quaternion.copy(mirrorSafeRotation(c.parent!).invert().multiply(keep));
}
