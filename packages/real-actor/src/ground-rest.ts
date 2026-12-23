import * as THREE from "three";

import { createRestLimbs, type RestFrame } from "./rest-limbs";
import { slopeUnder } from "./rest-slope";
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
const WALL = [0.2, 0.3] as const;
const WALL_SLOPE = 0.55;
const GETS_LOW = 0.85;
const POSES = 24;
const EDGE = 0.04;
const ADULT_HIPS = 0.95;
const UP = new THREE.Vector3(0, 1, 0);

const REACH: [string, number][] = [
  ["Hips", 0.24],
  ["Spine2", 0.24],
  ["Head", 0.3],
  ...["LeftForeArm", "RightForeArm", "LeftLeg", "RightLeg"].map((n) => [n, 0.14] as [string, number]),
  ...["LeftHand", "RightHand", "LeftFoot", "RightFoot"].map((n) => [n, 0.22] as [string, number]),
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
  const limbs = createRestLimbs(person);
  if (!hips?.parent || !head || !limbs) return null;
  const roots = ["LeftArm", "RightArm", "LeftUpLeg", "RightUpLeg"].map((n) => bone(n)!);
  const reaches = REACH.flatMap(([name, reach]) => {
    const node = bone(name);
    return node ? [{ node, reach }] : [];
  });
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
  };
  const { toSpace, fromSpace } = frame;
  const spaceTurn = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const neck = new THREE.Vector3();
  const joint = new THREE.Vector3();
  const spare = new THREE.Vector3();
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

  const smoothed = (ground: Surface["height"], edge: number) => (x: number, z: number) =>
    (ground(x, z) * 2 + ground(x + edge, z) + ground(x - edge, z) + ground(x, z + edge) + ground(x, z - edge)) / 6;

  const withoutWalls = (ground: Surface["height"]) => {
    const { x: cx, z: cz } = at;
    const support = ground(cx, cz);
    return (x: number, z: number) => {
      const found = ground(x, z);
      if (found - support <= WALL[0] * size) return found;
      const climbs = found - support - WALL_SLOPE * Math.sqrt((x - cx) ** 2 + (z - cz) ** 2);
      return THREE.MathUtils.lerp(found, support, eased(climbs, WALL, size));
    };
  };

  const liftFor = (proxy: SkinProxy, height: Surface["height"], grounded: number) => {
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
        where(roots[part - 1]!, joint);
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

  const restingPose = ({ height: ground, raised }: Surface, share: number) => {
    const upright = uprightness();
    const above = at.y - ground(at.x, at.z);
    const low = 1 - eased(above, LOW_HIPS, standing);
    const flat = 1 - eased(upright, FLAT_SPINE);
    const down = flat * (1 - eased(above, DOWN_HIPS, size));
    const weight = share * THREE.MathUtils.lerp(Math.max(low, flat), down, raised);
    if (weight <= 0) return null;
    const clear = reaches.every(({ node, reach }) => {
      where(node, joint);
      return joint.y - ground(joint.x, joint.z) > reach * size;
    });
    const tilted = (1 - eased(upright, TILT_SPINE)) * (1 - eased(above, TILT_HIPS, size)) * (1 - raised);
    const level =
      ground(at.x + 0.5, at.z) === ground(at.x - 0.5, at.z) && ground(at.x, at.z + 0.5) === ground(at.x, at.z - 0.5);
    return clear && !down && (level || !tilted) ? null : { weight, down, tilted };
  };

  const tiltToSlope = (proxy: SkinProxy, share: number) => {
    const under = slopeUnder(proxy, points, frame.height, size, normal);
    if (under.y >= 0.9999) return;
    lean.setFromUnitVectors(UP, under).slerp(turn.identity(), 1 - share);
    tiltHips(lean);
    posedSkin(proxy, toSpace, points);
  };

  return {
    bones: [hips, ...limbs.bones],
    getsLow(poseAt: (time: number) => void, duration: number) {
      for (let k = 0; k <= POSES; k++) {
        poseAt(Math.min((k / POSES) * duration, Math.max(0, duration - 1e-4)));
        person.updateMatrixWorld(true);
        enterSpace();
        if (uprightness() < FLAT_SPINE[1] || at.y - where(person, spare).y < GETS_LOW * standing) return true;
      }
      return false;
    },
    apply(surface: Surface, share: number) {
      enterSpace();
      const pose = restingPose(surface, share);
      const proxy = pose && skinProxy(person);
      if (!pose || !proxy) return;
      const { weight, down, tilted } = pose;
      const { height: ground, raised } = surface;

      const walled = withoutWalls(ground);
      frame.height = raised === 1 ? walled : smoothed(walled, EDGE * size);
      if (points.length < proxy.count * 3) points = new Float32Array(proxy.count * 3);
      posedSkin(proxy, toSpace, points);
      if (tilted > 0) tiltToSlope(proxy, tilted * share);

      const lift = liftFor(proxy, frame.height, share * down * (1 - raised)) * weight;
      if (lift) {
        moveHips(lift);
        for (let i = 0; i < proxy.count; i++) points[i * 3 + 1]! += lift;
      }
      limbs.rest(proxy, points, lift, weight, frame);
    },
  };
}
