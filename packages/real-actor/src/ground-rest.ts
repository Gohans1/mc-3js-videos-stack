import * as THREE from "three";

import { CORE, LIMBS, posedSkin, type SkinProxy, skinProxy } from "./skin-proxy";

const LOW_HIPS = [0.72, 0.9] as const;
const FLAT_SPINE = [0.35, 0.75] as const;
const DOWN_HIPS = [0.3, 0.45] as const;
const TILT_SPINE = [0, 1] as const;
const TILT_HIPS = [0.15, 1] as const;
const HOVER = [0.02, 0.12] as const;
const AIRBORNE = [0.03, 0.5] as const;
const SUPPORTS = [0.4, 0.85] as const;
const ARM_OUT = [0.08, 0.24] as const;
const AHEAD = [0, 0.5] as const;
const LEAST_LEVER = 0.4;
const OWN_HEIGHT = [0.02, 0.1] as const;
const PRESSES = [0, 0.03] as const;
const OUTWARD = [0.15, 0.35] as const;
const RAISE_MOST = 1;
const LOWER_MOST = 0.5;
const STEEPEST = 0.55;
const EDGE = 0.04;
const ADULT_HIPS = 0.95;
const UP = new THREE.Vector3(0, 1, 0);

const ROOTS = ["LeftArm", "RightArm", "LeftUpLeg", "RightUpLeg"];
const ENDS = ["LeftHand", "RightHand", "LeftFoot", "RightFoot"];
const MIDS = ["LeftForeArm", "RightForeArm", "LeftLeg", "RightLeg"];
const REACH: [string, number][] = [
  ["Hips", 0.24],
  ["Spine2", 0.24],
  ["Head", 0.3],
  ...MIDS.map((n) => [n, 0.14] as [string, number]),
  ...ENDS.map((n) => [n, 0.22] as [string, number]),
];

export interface Surface {
  height: (x: number, z: number) => number;
  raised: number;
}

export function surfaceUnder(here: THREE.Vector3, groundAt?: (x: number, z: number) => number): Surface {
  const floor = groundAt ?? (() => 0);
  const raised = eased(Math.abs(here.y - floor(here.x, here.z)), OWN_HEIGHT);
  const own = here.y;
  return { raised, height: raised ? (x, z) => THREE.MathUtils.lerp(floor(x, z), own, raised) : floor };
}

const eased = (value: number, [from, to]: readonly [number, number], size = 1) =>
  THREE.MathUtils.smoothstep(value, from * size, to * size);

export function createGroundRest(person: THREE.Object3D) {
  const bone = (name: string) => person.getObjectByName(`mixamorig${name}`);
  const hips = bone("Hips");
  const head = bone("Head");
  const limbs = ROOTS.map((root, i) => ({ root: bone(root), mid: bone(MIDS[i]!) }));
  if (!hips?.parent || !head || limbs.some((l) => !l.root || !l.mid)) return null;
  const reaches = REACH.flatMap(([name, reach]) => {
    const node = bone(name);
    return node ? [{ node, reach }] : [];
  });
  person.updateMatrixWorld(true);
  const standing = hips.getWorldPosition(new THREE.Vector3()).y - person.getWorldPosition(new THREE.Vector3()).y;

  const toSpace = new THREE.Matrix4();
  const fromSpace = new THREE.Matrix4();
  const spaceTurn = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const neck = new THREE.Vector3();
  const joint = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const out = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const tilt = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const parentTurn = new THREE.Quaternion();
  const swung = new THREE.Quaternion();
  const intoParent = new THREE.Matrix4();
  let points = new Float32Array(0);
  let gaps = new Float32Array(0);

  const where = (node: THREE.Object3D, into: THREE.Vector3) =>
    into.setFromMatrixPosition(node.matrixWorld).applyMatrix4(toSpace);

  const moveHips = (to: THREE.Vector3) => {
    intoParent.copy(hips.parent!.matrixWorld).invert();
    hips.position.copy(to.applyMatrix4(fromSpace).applyMatrix4(intoParent));
    hips.updateWorldMatrix(false, true);
  };

  const rotate = (node: THREE.Object3D, inSpace: THREE.Quaternion) => {
    node.parent!.getWorldQuaternion(parentTurn);
    node.getWorldQuaternion(turn);
    swung.copy(spaceTurn).invert().premultiply(inSpace).premultiply(spaceTurn).multiply(turn);
    node.quaternion.copy(parentTurn.invert().multiply(swung)).normalize();
    node.updateWorldMatrix(false, true);
  };

  const slopeUnder = (proxy: SkinProxy, height: Surface["height"]) => {
    let n = 0;
    let mx = 0;
    let mz = 0;
    let my = 0;
    for (let i = 0; i < proxy.count; i++) {
      if (proxy.part[i] !== CORE) continue;
      n++;
      mx += points[i * 3]!;
      mz += points[i * 3 + 2]!;
      my += height(points[i * 3]!, points[i * 3 + 2]!);
    }
    mx /= n;
    mz /= n;
    my /= n;
    const ridge = n * (0.05 * proxy.size) ** 2;
    let xx = ridge;
    let zz = ridge;
    let xz = 0;
    let xy = 0;
    let zy = 0;
    for (let i = 0; i < proxy.count; i++) {
      if (proxy.part[i] !== CORE) continue;
      const x = points[i * 3]! - mx;
      const z = points[i * 3 + 2]! - mz;
      const y = height(points[i * 3]!, points[i * 3 + 2]!) - my;
      xx += x * x;
      zz += z * z;
      xz += x * z;
      xy += x * y;
      zy += z * y;
    }
    const det = xx * zz - xz * xz;
    const a = THREE.MathUtils.clamp((xy * zz - zy * xz) / det, -STEEPEST, STEEPEST);
    const b = THREE.MathUtils.clamp((zy * xx - xy * xz) / det, -STEEPEST, STEEPEST);
    return normal.set(-a, 1, -b).normalize();
  };

  const swingLimb = (proxy: SkinProxy, limb: number, lift: number, weight: number) => {
    const { root, mid } = limbs[limb]!;
    where(root!, joint);
    axis.subVectors(where(mid!, out), joint);
    const length = axis.length();
    axis.cross(UP);
    const sideways = axis.length() / Math.max(length, 1e-6);
    if (sideways < 0.05) return;
    axis.normalize();
    out.crossVectors(UP, axis);
    let before = Infinity;
    for (let i = 0; i < proxy.count; i++) {
      if (proxy.part[i] !== limb + 1) continue;
      const reach = Math.hypot(points[i * 3]! - joint.x, points[i * 3 + 1]! - joint.y, points[i * 3 + 2]! - joint.z);
      before = Math.min(before, gaps[i]! + proxy.soft[i]! + (1 - eased(reach, OUTWARD, proxy.size)));
    }
    const down = Math.max(0, before + lift - Math.max(0, before + lift * eased(before, AIRBORNE, proxy.size)));
    const lever = Math.max(length * sideways, LEAST_LEVER * length, 1e-6);
    let lower = Math.min(LOWER_MOST, down / lever);
    let raise = 0;
    let deepest = 0;
    for (let i = 0; i < proxy.count; i++) {
      if (proxy.part[i] !== limb + 1) continue;
      const y = points[i * 3 + 1]! - joint.y;
      const h = (points[i * 3]! - joint.x) * out.x + (points[i * 3 + 2]! - joint.z) * out.z;
      const r = Math.hypot(h, y);
      const turns = eased(h / Math.max(r, 1e-6), AHEAD) * eased(r, ARM_OUT, proxy.size);
      if (!turns) continue;
      const room = gaps[i]! + lift + proxy.soft[i]!;
      const turned = Math.abs(room) / Math.max(h, LEAST_LEVER * r);
      if (room >= 0) lower = Math.min(lower, LOWER_MOST + turns * (turned - LOWER_MOST));
      else {
        raise = Math.max(raise, turns * turned);
        deepest = Math.max(deepest, -room);
      }
    }
    const angle =
      (Math.min(raise, RAISE_MOST) - lower * (1 - eased(deepest, PRESSES, proxy.size))) *
      weight *
      eased(sideways, [0.05, 0.35]);
    if (!angle) return;
    rotate(root!, tilt.setFromAxisAngle(axis, angle));
  };

  return {
    bones: [hips, ...limbs.map((l) => l.root!)],
    apply({ height: ground, raised }: Surface) {
      fromSpace.copy(person.parent?.matrixWorld ?? fromSpace.identity());
      toSpace.copy(fromSpace).invert();
      fromSpace.decompose(at, spaceTurn, out);
      const scale = person.scale.y;
      const size = (standing / ADULT_HIPS) * scale;
      where(hips, at);
      where(head, neck);
      const above = at.y - ground(at.x, at.z);
      const upright = (neck.y - at.y) / Math.max(neck.distanceTo(at), 1e-6);
      const low = 1 - eased(above, LOW_HIPS, standing * scale);
      const flat = 1 - eased(upright, FLAT_SPINE);
      const down = flat * (1 - eased(above, DOWN_HIPS, size));
      const weight = THREE.MathUtils.lerp(Math.max(low, flat), down, raised);
      if (weight <= 0) return;
      const clear = reaches.every(({ node, reach }) => {
        where(node, joint);
        return joint.y - ground(joint.x, joint.z) > reach * size;
      });
      const tilted = (1 - eased(upright, TILT_SPINE)) * (1 - eased(above, TILT_HIPS, size)) * (1 - raised);
      const level = ground(at.x + 0.5, at.z) === ground(at.x - 0.5, at.z) && ground(at.x, at.z + 0.5) === ground(at.x, at.z - 0.5);
      if (clear && !down && (level || !tilted)) return;
      const proxy = skinProxy(person);
      if (!proxy) return;

      const edge = EDGE * scale;
      const height = raised === 1
        ? ground
        : (x: number, z: number) =>
            (ground(x, z) * 2 + ground(x + edge, z) + ground(x - edge, z) + ground(x, z + edge) + ground(x, z - edge)) / 6;
      if (points.length < proxy.count * 3) {
        points = new Float32Array(proxy.count * 3);
        gaps = new Float32Array(proxy.count);
      }
      posedSkin(proxy, toSpace, points);

      const grounded = down * (1 - raised);
      if (tilted > 0) {
        const lean = slopeUnder(proxy, height);
        if (lean.y < 0.9999) {
          const world = new THREE.Quaternion().setFromUnitVectors(UP, lean).slerp(turn.identity(), 1 - tilted);
          rotate(hips, world);
          posedSkin(proxy, toSpace, points);
        }
      }

      let lift = 0;
      let hover = Infinity;
      for (let i = 0; i < proxy.count; i++) {
        const x = points[i * 3]!;
        const y = points[i * 3 + 1]!;
        const z = points[i * 3 + 2]!;
        const gap = y - height(x, z);
        gaps[i] = gap;
        const part = proxy.part[i]!;
        if (part === CORE) hover = Math.min(hover, gap);
        const sunk = -gap - proxy.soft[i]!;
        if (sunk <= lift) continue;
        if (part === CORE) lift = sunk;
        else {
          where(limbs[part - 1]!.root!, joint);
          const reach = Math.hypot(x - joint.x, y - joint.y, z - joint.z);
          const holds = Math.max(1 - eased(reach, ARM_OUT, proxy.size), eased((joint.y - y) / reach, SUPPORTS));
          lift = Math.max(lift, sunk * holds);
        }
      }
      if (hover > 0) lift -= grounded * hover * (1 - eased(hover, HOVER, size)) * (1 - eased(lift, PRESSES, size));
      lift *= weight;
      if (lift) {
        moveHips(where(hips, joint).setY(joint.y + lift));
        for (let i = 0; i < proxy.count; i++) points[i * 3 + 1]! += lift;
      }
      for (let limb = 0; limb < LIMBS.length; limb++) swingLimb(proxy, limb, lift, weight);
    },
  };
}
