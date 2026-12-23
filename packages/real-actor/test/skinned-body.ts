import * as THREE from "three";

import type { Performer } from "../src/perform";

export const rad = THREE.MathUtils.degToRad;
export const SIDES = [
  ["Left", 1],
  ["Right", -1],
] as const;

export function bone(name: string, at: [number, number, number], parent: THREE.Object3D) {
  const made = new THREE.Bone();
  made.name = `mixamorig${name}`;
  made.position.set(...at);
  parent.add(made);
  return made;
}

export function body({ half = 0.16, deep = 0.11, quantized = false } = {}) {
  const person = new THREE.Group() as Performer;
  const hips = bone("Hips", [0, 0.95, 0], person);
  const spine = bone("Spine", [0, 0.1, 0], hips);
  const chest = bone("Spine2", [0, 0.25, 0], spine);
  const neck = bone("Neck", [0, 0.2, 0], chest);
  const head = bone("Head", [0, 0.1, 0], neck);
  for (const [side, out] of SIDES) {
    const leg = bone(`${side}UpLeg`, [0.09 * out, -0.05, 0], hips);
    const knee = bone(`${side}Leg`, [0, -0.43, 0], leg);
    bone(`${side}ToeBase`, [0, -0.06, 0.13], bone(`${side}Foot`, [0, -0.43, 0], knee));
    const arm = bone(`${side}Arm`, [0.2 * out, 0.15, 0], chest);
    const hand = bone(`${side}Hand`, [0.25 * out, 0, 0], bone(`${side}ForeArm`, [0.28 * out, 0, 0], arm));
    for (const [i, finger] of ["Thumb", "Index", "Middle", "Ring", "Pinky"].entries()) {
      const first = bone(`${side}Hand${finger}1`, [0.07 * out, 0, (2 - i) * 0.018], hand);
      bone(`${side}Hand${finger}3`, [0.022 * out, 0, 0], bone(`${side}Hand${finger}2`, [0.03 * out, 0, 0], first));
    }
  }
  person.updateMatrixWorld(true);

  const bones: THREE.Bone[] = [];
  person.traverse((o) => o instanceof THREE.Bone && bones.push(o));
  const points: number[] = [];
  const owners: number[] = [];
  const ring = (owner: THREE.Bone, y: number, a: number, b: number) => {
    for (let k = 0; k < 24; k++) {
      points.push(a * Math.cos((k / 24) * Math.PI * 2), y, b * Math.sin((k / 24) * Math.PI * 2));
      owners.push(bones.indexOf(owner), 0, 0, 0);
    }
  };
  for (let y = 1.0; y <= 1.45; y += 0.05) ring(y < 1.25 ? spine : chest, y, half, deep);
  for (let y = -0.1; y <= 0.1; y += 0.025) {
    const r = Math.sqrt(Math.max(0.1 ** 2 - y ** 2, 0));
    ring(head, 1.72 + y, r, r);
  }
  for (const [side, out] of SIDES) {
    const fore = bones.find((b) => b.name === `mixamorig${side}ForeArm`)!;
    for (let x = 0.5; x <= 0.7; x += 0.05)
      for (let k = 0; k < 12; k++) {
        points.push(x * out, 1.45 + 0.035 * Math.cos((k / 12) * Math.PI * 2), 0.035 * Math.sin((k / 12) * Math.PI * 2));
        owners.push(bones.indexOf(fore), 0, 0, 0);
      }
  }
  const skin = (from: number, to: number, scale: number, offset: THREE.Vector3) => {
    const geometry = new THREE.BufferGeometry();
    const stored = points.slice(from * 3, to * 3).map((n, i) => (n - offset.getComponent(i % 3)) / scale);
    const joints = owners.slice(from * 4, to * 4);
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(stored, 3));
    geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(joints, 4));
    geometry.setAttribute(
      "skinWeight",
      new THREE.Float32BufferAttribute(joints.map((_, i) => (i % 4 === 0 ? 1 : 0)), 4),
    );
    const mesh = new THREE.SkinnedMesh(geometry);
    person.add(mesh);
    person.updateMatrixWorld(true);
    const unpack = new THREE.Matrix4().makeScale(scale, scale, scale).setPosition(offset);
    const inverses = bones.map((b) => b.matrixWorld.clone().invert().multiply(unpack));
    mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
  };
  const count = points.length / 3;
  if (quantized) {
    skin(0, 10, 0.01, v(0, 1.6, 0));
    skin(10, count, 0.7, v(0.1, 1, -0.2));
  } else skin(0, count, 1, v(0, 0, 0));
  const inside = (p: THREE.Vector3) =>
    p.y < 1 || p.y > 1.45 ? 0 : Math.max(0, (1 - Math.hypot(p.x / half, p.z / deep)) * Math.min(half, deep));
  return { person, inside };
}

export const at = (person: THREE.Object3D, name: string) =>
  person.getObjectByName(`mixamorig${name}`)!.getWorldPosition(new THREE.Vector3());
export const turned = (person: THREE.Object3D, name: string) =>
  person.getObjectByName(`mixamorig${name}`)!.getWorldQuaternion(new THREE.Quaternion());
export const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export function worstStep(person: THREE.Object3D, bones: string[], steps: number, pose: (u: number) => void) {
  const rest: [THREE.Object3D, THREE.Quaternion][] = [];
  person.traverse((o) => o instanceof THREE.Bone && rest.push([o, o.quaternion.clone()]));
  let worst = 0;
  let last: THREE.Quaternion[] | undefined;
  for (let i = 0; i <= steps; i++) {
    for (const [b, q] of rest) b.quaternion.copy(q);
    person.updateMatrixWorld(true);
    pose(i / steps);
    const now = bones.map((name) => turned(person, name));
    if (last) worst = Math.max(worst, ...now.map((q, k) => THREE.MathUtils.radToDeg(q.angleTo(last![k]!))));
    last = now;
  }
  return worst;
}

