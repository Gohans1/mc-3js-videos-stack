import * as THREE from "three";

import { createRestLimbs, type RestFrame } from "./rest-limbs";
import { restSurface } from "./rest-surface";
import { CORE, posedSkin, type SkinProxy, skinProxy, standingHips } from "./skin-proxy";

const LOW_HIPS = [0.72, 0.9] as const;
const FLAT_SPINE = [0.35, 0.75] as const;
const DOWN_HIPS = [0.3, 0.45] as const;
const TILT_SPINE = [0, 1] as const;
const TILT_HIPS = [0.15, 1] as const;
const HOVER = [0.02, 0.12] as const;
const ARMS_CARRY_OVER = 0.1;
const ARMS_CARRY_RATE = 0.6;
const SUPPORTS = [0.4, 0.85] as const;
const WITHIN_KNEE = [0.45, 0.65] as const;
const OWN_HEIGHT = [0.02, 0.1] as const;
const PRESSES = [0, 0.03] as const;
const GETS_LOW = 0.85;
const POSES = 24;
const ADULT_HIPS = 0.95;
const DIVES = 0.15;
const HEAD_UP = [-0.55, -0.35] as const;
const LEGS_CARRY = [0.5, 0.7] as const;
const UP = new THREE.Vector3(0, 1, 0);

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
  const limbs = createRestLimbs(person);
  if (!hips?.parent || !head || !limbs) return null;
  const roots = ["LeftArm", "RightArm", "LeftUpLeg", "RightUpLeg"].map((n) => bone(n)!);
  person.updateMatrixWorld(true);
  const standing = standingHips(person);
  if (!standing) return null;
  const size = standing / ADULT_HIPS;

  const frame: RestFrame = {
    toSpace: new THREE.Matrix4(),
    fromSpace: new THREE.Matrix4(),
    up: UP,
    size,
    height: () => 0,
    forward: new THREE.Vector3(),
    headUp: 1,
  };
  const { toSpace, fromSpace } = frame;
  const spaceTurn = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const neck = new THREE.Vector3();
  const joint = new THREE.Vector3();
  const spare = new THREE.Vector3();
  const stood = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const lean = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const parentTurn = new THREE.Quaternion();
  const swung = new THREE.Quaternion();
  const intoParent = new THREE.Matrix4();
  let points = new Float32Array(0);

  const where = (node: THREE.Object3D, into: THREE.Vector3) =>
    into.setFromMatrixPosition(node.matrixWorld).applyMatrix4(toSpace);

  const enterSpace = () => {
    fromSpace.copy(person.parent?.matrixWorld ?? fromSpace.identity());
    toSpace.copy(fromSpace).invert();
    fromSpace.decompose(joint, spaceTurn, spare);
  };

  const uprightness = () => {
    where(hips, at);
    where(head, neck);
    return (neck.y - at.y) / Math.max(neck.distanceTo(at), 1e-6);
  };

  const moveHips = (rise: number) => {
    intoParent.copy(hips.parent!.matrixWorld).invert();
    where(hips, joint).y += rise;
    hips.position.copy(joint.applyMatrix4(fromSpace).applyMatrix4(intoParent));
    hips.updateWorldMatrix(false, true);
  };

  const tiltHips = (inSpace: THREE.Quaternion) => {
    hips.parent!.getWorldQuaternion(parentTurn);
    hips.getWorldQuaternion(turn);
    swung.copy(spaceTurn).invert().premultiply(inSpace).premultiply(spaceTurn).multiply(turn);
    hips.quaternion.copy(parentTurn.invert().multiply(swung)).normalize();
    hips.updateWorldMatrix(false, true);
  };

  const liftFor = (proxy: SkinProxy, height: Surface["height"], grounded: number, shift: number) => {
    let lift = 0;
    let arms = 0;
    let hover = Infinity;
    let clear = Infinity;
    for (let i = 0; i < proxy.count; i++) {
      const x = points[i * 3]!;
      const y = points[i * 3 + 1]!;
      const z = points[i * 3 + 2]!;
      const gap = y - height(x, z);
      const part = proxy.part[i]!;
      const sunk = -gap - proxy.soft[i]!;
      if (part === 1 || part === 2) {
        arms = Math.max(arms, sunk);
        continue;
      }
      clear = Math.min(clear, -sunk);
      if (part === CORE) {
        hover = Math.min(hover, gap);
        lift = Math.max(lift, sunk);
      } else if (sunk > lift) {
        where(roots[part - 1]!, joint).y += shift;
        const reach = Math.hypot(x - joint.x, y - joint.y, z - joint.z);
        const holds = Math.max(1 - eased(reach, WITHIN_KNEE, size), eased((joint.y - y) / reach, SUPPORTS));
        lift = Math.max(lift, sunk * holds);
      }
    }
    const spared = Math.max(0, clear + lift - ARMS_CARRY_OVER * size) * ARMS_CARRY_RATE;
    lift = Math.max(lift, Math.min(arms, spared));
    if (hover > 0) lift -= grounded * hover * (1 - eased(hover, HOVER, size)) * (1 - eased(lift, PRESSES, size));
    return lift;
  };

  return {
    bones: [hips, ...limbs.bones],
    survey(poseAt: (time: number) => void, duration: number) {
      const deepest = { drop: 0, time: 0, offset: new THREE.Vector3() };
      let low = false;
      for (let k = 0; k <= POSES; k++) {
        const time = Math.min((k / POSES) * duration, Math.max(0, duration - 1e-4));
        poseAt(time);
        person.updateMatrixWorld(true);
        enterSpace();
        const upright = uprightness();
        at.sub(person.position);
        neck.sub(person.position);
        if (upright < FLAT_SPINE[1] || at.y < GETS_LOW * standing) low = true;
        const under = neck.y < at.y ? neck : at;
        if (under.y >= deepest.drop) continue;
        deepest.drop = under.y;
        deepest.time = time;
        deepest.offset.copy(under).setY(0).applyAxisAngle(UP, -person.rotation.y);
      }
      return { low, deepest };
    },
    divesBelow: (drop: number, from: number, floor: number) =>
      Math.min(-drop, floor - from - drop) > DIVES * size ? floor - from - drop : 0,
    apply({ height: ground, raised }: Surface, share: number) {
      enterSpace();
      const upright = uprightness();
      stood.copy(person.position);
      const own = ground(stood.x, stood.z);
      const above = at.y - own;
      const low = 1 - eased(above, LOW_HIPS, standing);
      const flat = 1 - eased(upright, FLAT_SPINE);
      const down = flat * (1 - eased(above, DOWN_HIPS, size));
      const weight = share * THREE.MathUtils.lerp(Math.max(low, flat), down, raised);
      const proxy = weight > 0 && skinProxy(person);
      if (!proxy) return;

      if (points.length < proxy.count * 3) points = new Float32Array(proxy.count * 3);
      posedSkin(proxy, toSpace, points);
      const rest = restSurface(proxy, points, ground, size);
      if (!rest) return;
      const tilted = (1 - eased(upright, TILT_SPINE)) * (1 - eased(above, TILT_HIPS, size)) * (1 - raised);
      if (tilted > 0 && (rest.a || rest.b)) {
        lean.setFromUnitVectors(UP, normal.set(-rest.a, 1, -rest.b).normalize()).slerp(turn.identity(), 1 - tilted * share);
        tiltHips(lean);
        posedSkin(proxy, toSpace, points);
      }

      const trunkCarries = flat * (1 - eased(above, LEGS_CARRY, size));
      const shift = (rest.plane(at.x, at.z) - own) * weight * trunkCarries;
      for (let i = 0; i < proxy.count; i++) points[i * 3 + 1]! += shift;
      frame.height = rest.height;
      frame.forward.set(0, 0, 1).applyQuaternion(person.quaternion);
      frame.headUp = eased(upright, HEAD_UP);
      const lift = liftFor(proxy, rest.height, share * down * (1 - raised), shift) * weight;
      if (shift + lift) moveHips(shift + lift);
      if (lift) for (let i = 0; i < proxy.count; i++) points[i * 3 + 1]! += lift;
      limbs.rest(proxy, points, lift, weight, frame);
    },
  };
}
