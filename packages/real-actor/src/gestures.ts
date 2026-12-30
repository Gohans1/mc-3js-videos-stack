import * as THREE from "three";

import { limbRadius } from "./body-solids";
import type { HandSide } from "./ik";
import { soft } from "./joint-limits";
import { nameOf, type Puppet, solidRod } from "./puppet";

const rad = THREE.MathUtils.degToRad;
const UP = new THREE.Vector3(0, 1, 0);
const SIDES = [
  ["Left", 1],
  ["Right", -1],
] as const;

function fromShoulder(pup: Puppet, side: HandSide, out: number, up: number, ahead: number) {
  const hand = pup.hands[side];
  const length = hand.length();
  return hand
    .shoulder()
    .addScaledVector(pup.left, (side === "Left" ? 1 : -1) * out * length)
    .addScaledVector(UP, up * length)
    .addScaledVector(pup.ahead, ahead * length);
}

export function handsUp(pup: Puppet, weight = 1, height = 0) {
  if (weight <= 0) return;
  for (const [side, s] of SIDES) {
    const hand = pup.hands[side];
    const along = UP.clone()
      .addScaledVector(pup.left, s * 0.12)
      .addScaledVector(pup.ahead, 0.1);
    hand.to(
      fromShoulder(pup, side, 0.22, 0.04 + height, 0.42),
      along,
      pup.ahead.clone(),
      weight,
      fromShoulder(pup, side, 0.4, -1, 0.05),
    );
    hand.curl([0.25, 0.1, 0.14, 0.18, 0.22], weight);
  }
}

export function clutchHead(pup: Puppet, weight = 1) {
  if (weight <= 0) return;
  const solid = pup.body();
  if (!solid.head) throw new Error(`clutchHead: ${pup.person.name || "person"} has no skinned head`);
  const head = solid.head();
  for (const [side, s] of SIDES) {
    const out = head.left.clone().multiplyScalar(s);
    const spot = head.middle
      .clone()
      .addScaledVector(out, head.half[0] * 0.92)
      .addScaledVector(head.up, head.half[1] * 0.2);
    pup.hands[side].touch(spot, {
      with: "palm",
      along: head.up.clone().addScaledVector(head.forward, -0.55),
      palm: out.clone().negate(),
      weight,
      elbow: fromShoulder(pup, side, 0.8, -0.25, 0.35),
      lean: false,
    });
    pup.hands[side].close(solid, weight);
  }
}

function withinSwing(pup: Puppet, side: HandSide, way: THREE.Vector3) {
  const s = side === "Left" ? 1 : -1;
  const flat = Math.hypot(way.dot(pup.left), way.dot(pup.ahead));
  const out = s * Math.atan2(way.dot(pup.left), way.dot(pup.ahead));
  const reach = out > 0 ? soft(out, rad(120)) : soft(out, rad(45));
  const turned = s * reach * (1 - THREE.MathUtils.smoothstep(Math.abs(out), rad(150), Math.PI));
  return pup.left
    .clone()
    .multiplyScalar(flat * Math.sin(turned))
    .addScaledVector(pup.ahead, flat * Math.cos(turned))
    .addScaledVector(UP, way.y);
}

const turnedAway = new WeakSet<Puppet["hands"][HandSide]>();

export function pointAt(pup: Puppet, side: HandSide, target: THREE.Vector3, weight = 1) {
  if (weight <= 0) return;
  const hand = pup.hands[side];
  const shoulder = hand.shoulder();
  const asked = target.clone().sub(shoulder).normalize();
  const way = withinSwing(pup, side, asked);
  if (asked.angleTo(way) > rad(45) && !turnedAway.has(hand)) {
    turnedAway.add(hand);
    const spot = target.toArray().map((x) => x.toFixed(2)).join(", ");
    console.warn(
      `pointAt: ${nameOf(pup.person)} cannot point the ${side} arm at (${spot}), it is behind: turn the person to face it`,
    );
  }
  const palm = UP.clone()
    .negate()
    .addScaledVector(pup.left, (side === "Left" ? -1 : 1) * 0.35)
    .projectOnPlane(way);
  hand.to(
    shoulder.clone().addScaledVector(way, 1.05 * hand.length()),
    way,
    palm,
    weight,
    fromShoulder(pup, side, 0.5, -0.7, 0.1),
  );
  hand.curl([0.6, 0, 1.2, 1.3, 1.35], weight);
}

export function holdArm(
  pup: Puppet,
  side: HandSide,
  other: THREE.Object3D,
  otherSide: HandSide,
  weight = 1,
  prefix = "mixamorig",
) {
  if (weight <= 0) return 0;
  const at = (name: string) => {
    const bone = other.getObjectByName(`${prefix}${name}`);
    if (!bone) throw new Error(`holdArm: ${other.name || "person"} has no bone ${name}`);
    return bone.getWorldPosition(new THREE.Vector3());
  };
  const [from, to] = [at(`${otherSide}Arm`), at(`${otherSide}ForeArm`)];
  const radius = armRadius(other, otherSide, prefix);
  const middle = from.clone().lerp(to, 0.6);
  const axis = to.clone().sub(from).normalize();
  const out = middle.clone().sub(at("Spine1")).projectOnPlane(axis).normalize();
  const front = new THREE.Vector3(0, 0, 1).applyQuaternion(
    other.getWorldQuaternion(new THREE.Quaternion()),
  );
  const along = front.addScaledVector(out, -0.35).projectOnPlane(axis).normalize();
  const miss = pup.hands[side].touch(middle.clone().addScaledVector(out, radius), {
    with: "palm",
    along,
    palm: out.clone().negate(),
    weight,
    elbow: fromShoulder(pup, side, 0.35, -0.9, -0.3),
    solids: [other],
  });
  pup.hands[side].close(solidRod(from, to, radius), weight);
  return miss;
}

const radii = new WeakMap<THREE.Object3D, Partial<Record<HandSide, number>>>();
function armRadius(person: THREE.Object3D, side: HandSide, prefix: string) {
  const known = radii.get(person) ?? {};
  radii.set(person, known);
  return (known[side] ??= limbRadius(person, `${side}Arm`, `${side}ForeArm`, prefix));
}

export interface GripOptions {
  weight?: number;
  at?: number;
  palm?: THREE.Vector3;
  elbow?: THREE.Vector3;
}

export function grip(
  pup: Puppet,
  side: HandSide,
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  options: GripOptions = {},
) {
  const weight = options.weight ?? 1;
  if (weight <= 0) return 0;
  const s = side === "Left" ? 1 : -1;
  const hand = pup.hands[side];
  const axis = to.clone().sub(from);
  const line = new THREE.Line3(from, to);
  const middle =
    options.at === undefined
      ? line.closestPointToPoint(hand.shoulder().addScaledVector(pup.ahead, hand.length() * 0.6), true, new THREE.Vector3())
      : line.at(options.at, new THREE.Vector3());
  axis.normalize();
  const thumb = axis.clone();
  if (thumb.dot(UP.clone().addScaledVector(pup.left, -s * 0.5)) < 0) thumb.negate();
  const palm = (options.palm?.clone() ?? middle.clone().sub(hand.shoulder()))
    .projectOnPlane(axis)
    .normalize();
  const along = new THREE.Vector3().crossVectors(thumb, palm).multiplyScalar(s);
  const miss = hand.touch(middle.clone().addScaledVector(palm, -radius), {
    with: "palm",
    along,
    palm,
    weight,
    elbow: options.elbow ?? fromShoulder(pup, side, 0.35, -0.8, -0.1),
  });
  hand.close(solidRod(from, to, radius), weight);
  return miss;
}
