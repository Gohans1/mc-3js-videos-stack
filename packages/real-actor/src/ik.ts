import * as THREE from "three";

export type HandSide = "Left" | "Right";
export type FingerName = "Thumb" | "Index" | "Middle" | "Ring" | "Pinky";

export interface PinchFrame {
  at: THREE.Vector3;
  along: THREE.Vector3;
  across: THREE.Vector3;
}

export interface BoneLookupOptions {
  bonePrefix?: string;
}

export interface OrientTwoPointOptions {
  localAxis?: THREE.Vector3;
  upHint?: THREE.Vector3;
  anchor?: "start" | "mid" | "end";
  scaleLength?: number;
}

const DEFAULT_PREFIX = "mixamorig";
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WORLD_FWD = new THREE.Vector3(0, 0, 1);
const WORLD_RIGHT = new THREE.Vector3(1, 0, 0);
const EPS_SQ = 1e-12;

function findBone(
  person: THREE.Object3D,
  name: string,
  bonePrefix = DEFAULT_PREFIX,
): THREE.Object3D | undefined {
  const full = bonePrefix && !name.startsWith(bonePrefix) ? `${bonePrefix}${name}` : name;
  return person.getObjectByName(full) ?? (full !== name ? person.getObjectByName(name) : undefined);
}

function resolveBone(
  person: THREE.Object3D,
  name: string,
  bonePrefix = DEFAULT_PREFIX,
): THREE.Object3D {
  const bone = findBone(person, name, bonePrefix);
  if (!bone) {
    const full = bonePrefix && !name.startsWith(bonePrefix) ? `${bonePrefix}${name}` : name;
    throw new Error(`${person.name || "actor"} has no ${full} bone`);
  }
  return bone;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function orthogonalFallback(dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const ref = Math.abs(dir.z) < 0.9 ? WORLD_FWD : WORLD_RIGHT;
  return out.crossVectors(ref, dir).normalize();
}

function writePropWorldMatrix(prop: THREE.Object3D, worldMatrix: THREE.Matrix4, scratch: THREE.Matrix4): void {
  if (prop.parent) {
    prop.parent.updateWorldMatrix(true, false);
    scratch.copy(prop.parent.matrixWorld).invert();
    prop.matrix.multiplyMatrices(scratch, worldMatrix);
  } else {
    prop.matrix.copy(worldMatrix);
  }
  prop.matrixWorldNeedsUpdate = true;
  prop.updateMatrixWorld(true);
}

const _turnFull = new THREE.Quaternion();
const _turnSwing = new THREE.Quaternion();
const _turnParentQ = new THREE.Quaternion();
const _turnWorldQ = new THREE.Quaternion();
const _turnFrom = new THREE.Vector3();
const _turnTo = new THREE.Vector3();

function turnBone(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, weight: number): void {
  if (from.lengthSq() < EPS_SQ || to.lengthSq() < EPS_SQ) return;
  _turnFrom.copy(from).normalize();
  _turnTo.copy(to).normalize();
  _turnFull.setFromUnitVectors(_turnFrom, _turnTo);
  _turnSwing.identity().slerp(_turnFull, weight);
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    bone.parent.getWorldQuaternion(_turnParentQ);
  } else {
    _turnParentQ.identity();
  }
  bone.getWorldQuaternion(_turnWorldQ);
  bone.quaternion.copy(_turnParentQ.invert().multiply(_turnSwing.multiply(_turnWorldQ))).normalize();
  bone.updateMatrixWorld(true);
}

export function pinchFrame(
  person: THREE.Object3D,
  side: HandSide,
  bonePrefix = DEFAULT_PREFIX,
): () => PinchFrame {
  const hand = resolveBone(person, `${side}Hand`, bonePrefix);
  const thumb = resolveBone(person, `${side}HandThumb3`, bonePrefix);
  const index = resolveBone(person, `${side}HandIndex2`, bonePrefix);
  const knuckle = resolveBone(person, `${side}HandMiddle1`, bonePrefix);
  const h = new THREE.Vector3();
  const k = new THREE.Vector3();
  const t = new THREE.Vector3();
  const i = new THREE.Vector3();
  const frame: PinchFrame = {
    at: new THREE.Vector3(),
    along: new THREE.Vector3(),
    across: new THREE.Vector3(),
  };
  return () => {
    hand.updateWorldMatrix(true, false);
    knuckle.updateWorldMatrix(true, false);
    thumb.updateWorldMatrix(true, false);
    index.updateWorldMatrix(true, false);
    hand.getWorldPosition(h);
    knuckle.getWorldPosition(k);
    thumb.getWorldPosition(t);
    index.getWorldPosition(i);
    frame.at.lerpVectors(t, i, 0.5);
    frame.along.subVectors(k, h);
    if (frame.along.lengthSq() > EPS_SQ) frame.along.normalize();
    else frame.along.copy(WORLD_FWD);
    frame.across.subVectors(i, t);
    frame.across.addScaledVector(frame.along, -frame.across.dot(frame.along));
    if (frame.across.lengthSq() > EPS_SQ) frame.across.normalize();
    else orthogonalFallback(frame.along, frame.across);
    return frame;
  };
}

export function onBone(
  person: THREE.Object3D,
  boneName: string,
  prop: THREE.Object3D,
  offset: THREE.Matrix4,
  opts?: BoneLookupOptions,
): () => void {
  const bone = resolveBone(person, boneName, opts?.bonePrefix);
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const boneWorld = new THREE.Matrix4();
  const desiredWorld = new THREE.Matrix4();
  const parentInv = new THREE.Matrix4();
  prop.matrixAutoUpdate = false;
  return () => {
    bone.updateWorldMatrix(true, false);
    bone.matrixWorld.decompose(p, q, s);
    boneWorld.compose(p, q, UNIT_SCALE);
    desiredWorld.multiplyMatrices(boneWorld, offset);
    writePropWorldMatrix(prop, desiredWorld, parentInv);
  };
}

export function inHand(
  person: THREE.Object3D,
  side: HandSide,
  prop: THREE.Object3D,
  offset: THREE.Matrix4,
  opts?: BoneLookupOptions,
): () => void {
  return onBone(person, `${side}Hand`, prop, offset, opts);
}

export function betweenHands(
  person: THREE.Object3D,
  prop: THREE.Object3D,
  lift = 0,
  opts?: BoneLookupOptions,
): () => void {
  const prefix = opts?.bonePrefix;
  const left = resolveBone(person, "LeftHand", prefix);
  const right = resolveBone(person, "RightHand", prefix);
  const hips = resolveBone(person, "Hips", prefix);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const desiredWorld = new THREE.Matrix4();
  const parentInv = new THREE.Matrix4();
  prop.matrixAutoUpdate = false;
  return () => {
    left.updateWorldMatrix(true, false);
    right.updateWorldMatrix(true, false);
    hips.updateWorldMatrix(true, false);
    left.getWorldPosition(a);
    right.getWorldPosition(b);
    hips.getWorldQuaternion(q);
    fwd.copy(WORLD_FWD).applyQuaternion(q);
    const yaw = Math.atan2(fwd.x, fwd.z);
    a.add(b).multiplyScalar(0.5);
    a.y += lift;
    q.setFromAxisAngle(WORLD_UP, yaw);
    desiredWorld.compose(a, q, UNIT_SCALE);
    writePropWorldMatrix(prop, desiredWorld, parentInv);
  };
}

export function offsetOn(
  person: THREE.Object3D,
  boneName: string,
  prop: THREE.Object3D,
  opts?: BoneLookupOptions,
): THREE.Matrix4 {
  person.updateMatrixWorld(true);
  prop.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  resolveBone(person, boneName, opts?.bonePrefix).matrixWorld.decompose(p, q, s);
  return new THREE.Matrix4().compose(p, q, UNIT_SCALE).invert().multiply(prop.matrixWorld);
}

export function limbReach(
  person: THREE.Object3D,
  root: string,
  middle: string,
  end: string,
  tip?: string,
  opts?: BoneLookupOptions,
): (target: THREE.Vector3, pole: THREE.Vector3, weight?: number, aim?: THREE.Vector3) => void {
  const prefix = opts?.bonePrefix;
  const upper = resolveBone(person, root, prefix);
  const fore = resolveBone(person, middle, prefix);
  const hand = resolveBone(person, end, prefix);
  const finger = tip ? findBone(person, tip, prefix) : undefined;
  const S = new THREE.Vector3();
  const E = new THREE.Vector3();
  const H = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const bend = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const endGoal = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  return (target: THREE.Vector3, pole: THREE.Vector3, weight = 1, aim?: THREE.Vector3) => {
    const w = THREE.MathUtils.clamp(weight, 0, 1);
    if (w <= 0) return;
    person.updateMatrixWorld(true);
    upper.getWorldPosition(S);
    fore.getWorldPosition(E);
    hand.getWorldPosition(H);
    const la = S.distanceTo(E);
    const lb = E.distanceTo(H);
    if (la < 1e-6 || lb < 1e-6) return;
    dir.subVectors(target, S);
    const rawLen = dir.length();
    if (rawLen < 1e-6) {
      dir.subVectors(H, S);
      if (dir.lengthSq() < EPS_SQ) dir.set(0, -1, 0);
    }
    const minDist = Math.abs(la - lb) + 1e-4;
    const maxDist = (la + lb) * 0.9999;
    const d = THREE.MathUtils.clamp(rawLen, minDist, maxDist);
    dir.normalize();
    const cos = THREE.MathUtils.clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1);
    const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
    bend.subVectors(pole, S);
    bend.addScaledVector(dir, -bend.dot(dir));
    if (bend.lengthSq() < 1e-10) {
      bend.subVectors(E, S);
      bend.addScaledVector(dir, -bend.dot(dir));
    }
    if (bend.lengthSq() < 1e-10) {
      orthogonalFallback(dir, bend);
    } else {
      bend.normalize();
    }
    elbow.copy(S).addScaledVector(dir, la * cos).addScaledVector(bend, la * sin);
    turnBone(upper, a.subVectors(E, S), b.subVectors(elbow, S), w);
    fore.getWorldPosition(E);
    hand.getWorldPosition(H);
    endGoal.copy(S).addScaledVector(dir, d);
    turnBone(fore, a.subVectors(H, E), b.subVectors(endGoal, E), w);
    if (!aim || !finger) return;
    hand.getWorldPosition(H);
    finger.getWorldPosition(E);
    turnBone(hand, a.subVectors(E, H), b.subVectors(aim, H), w);
  };
}

export function armReach(
  person: THREE.Object3D,
  side: HandSide,
  opts?: BoneLookupOptions,
): (target: THREE.Vector3, pole: THREE.Vector3, weight?: number, aim?: THREE.Vector3) => void {
  return limbReach(person, `${side}Arm`, `${side}ForeArm`, `${side}Hand`, `${side}HandIndex1`, opts);
}

export function legReach(
  person: THREE.Object3D,
  side: HandSide,
  opts?: BoneLookupOptions,
): (target: THREE.Vector3, pole: THREE.Vector3, weight?: number, aim?: THREE.Vector3) => void {
  return limbReach(person, `${side}UpLeg`, `${side}Leg`, `${side}Foot`, `${side}ToeBase`, opts);
}

export function bendBone(
  person: THREE.Object3D,
  boneName: string,
  opts?: BoneLookupOptions,
): (axis: THREE.Vector3, angleRad: number) => void {
  const bone = resolveBone(person, boneName, opts?.bonePrefix);
  const turn = new THREE.Quaternion();
  const parent = new THREE.Quaternion();
  const world = new THREE.Quaternion();
  const normAxis = new THREE.Vector3();
  return (axis: THREE.Vector3, angleRad: number) => {
    if (angleRad === 0 || axis.lengthSq() < EPS_SQ) return;
    normAxis.copy(axis).normalize();
    bone.updateWorldMatrix(true, false);
    if (bone.parent) {
      bone.parent.getWorldQuaternion(parent);
    } else {
      parent.identity();
    }
    bone.getWorldQuaternion(world);
    turn.setFromAxisAngle(normAxis, angleRad);
    bone.quaternion.copy(parent.invert().multiply(turn.multiply(world))).normalize();
    bone.updateMatrixWorld(true);
  };
}

export function openHand(
  person: THREE.Object3D,
  side: HandSide,
  fingers: string | readonly FingerName[] = ["Thumb", "Index", "Middle", "Ring", "Pinky"],
  opts?: BoneLookupOptions,
): (weight: number) => void {
  const prefix = opts?.bonePrefix ?? DEFAULT_PREFIX;
  const fingerPattern = typeof fingers === "string" ? fingers : fingers.join("|");
  const fingerRe = new RegExp(`^${escapeRegExp(prefix)}${side}Hand(${fingerPattern})[1-3]$`);
  const probeName = `${prefix}${side}HandIndex1`;
  let skeleton: THREE.Skeleton | undefined;
  person.traverse((node) => {
    if (skeleton || !(node instanceof THREE.SkinnedMesh)) return;
    if (
      node.skeleton.bones.some(
        (b) => b.name === probeName || fingerRe.test(b.name),
      )
    ) {
      skeleton = node.skeleton;
    }
  });
  if (!skeleton) {
    throw new Error(`openHand: ${person.name || "actor"} has no skinned ${side} hand`);
  }
  const { bones, boneInverses } = skeleton;
  const boneIndex = new Map<THREE.Object3D, number>();
  bones.forEach((b, i) => boneIndex.set(b, i));
  const opened = bones.filter((b) => fingerRe.test(b.name));
  const localBind = new THREE.Matrix4();
  const parentBind = new THREE.Matrix4();
  const childBind = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const rest = opened.map((b) => {
    const childIdx = boneIndex.get(b);
    const parentIdx = b.parent ? boneIndex.get(b.parent) : undefined;
    if (
      childIdx === undefined ||
      parentIdx === undefined ||
      !boneInverses[childIdx] ||
      !boneInverses[parentIdx]
    ) {
      return b.quaternion.clone();
    }
    parentBind.copy(boneInverses[parentIdx]!).invert();
    childBind.copy(boneInverses[childIdx]!).invert();
    localBind.multiplyMatrices(parentBind.invert(), childBind);
    const q = new THREE.Quaternion();
    localBind.decompose(pos, q, scale);
    return q.normalize();
  });
  return (weight: number) => {
    const w = THREE.MathUtils.clamp(weight, 0, 1);
    if (w <= 0) return;
    opened.forEach((b, i) => {
      b.quaternion.slerp(rest[i]!, w);
    });
    opened[0]?.parent?.updateMatrixWorld(true);
  };
}

const _orientDelta = new THREE.Vector3();
const _orientDir = new THREE.Vector3();
const _orientLocalAxis = new THREE.Vector3();
const _orientHint = new THREE.Vector3();
const _orientLocalRight = new THREE.Vector3();
const _orientLocalUp = new THREE.Vector3();
const _orientWorldRight = new THREE.Vector3();
const _orientWorldUp = new THREE.Vector3();
const _orientLocalBasis = new THREE.Matrix4();
const _orientWorldBasis = new THREE.Matrix4();
const _orientWorldQuat = new THREE.Quaternion();
const _orientParentQuat = new THREE.Quaternion();
const _orientAnchor = new THREE.Vector3();

export function orientTwoPoint(
  prop: THREE.Object3D,
  startWorld: THREE.Vector3,
  endWorld: THREE.Vector3,
  opts?: OrientTwoPointOptions,
): void {
  _orientDelta.subVectors(endWorld, startWorld);
  const len = _orientDelta.length();
  if (len < 1e-9) return;
  _orientDir.copy(_orientDelta).divideScalar(len);
  if (opts?.localAxis && opts.localAxis.lengthSq() > EPS_SQ) {
    _orientLocalAxis.copy(opts.localAxis).normalize();
  } else {
    _orientLocalAxis.copy(WORLD_FWD);
  }
  const lRef = Math.abs(_orientLocalAxis.y) < 0.99 ? WORLD_UP : WORLD_FWD;
  _orientLocalRight.crossVectors(lRef, _orientLocalAxis).normalize();
  _orientLocalUp.crossVectors(_orientLocalAxis, _orientLocalRight).normalize();
  _orientLocalBasis.makeBasis(_orientLocalRight, _orientLocalUp, _orientLocalAxis);

  if (opts?.upHint && opts.upHint.lengthSq() > EPS_SQ) {
    _orientHint.copy(opts.upHint).normalize();
  } else {
    _orientHint.copy(WORLD_UP);
  }
  _orientWorldRight.crossVectors(_orientHint, _orientDir);
  if (_orientWorldRight.lengthSq() < 1e-10) {
    orthogonalFallback(_orientDir, _orientWorldRight);
  } else {
    _orientWorldRight.normalize();
  }
  _orientWorldUp.crossVectors(_orientDir, _orientWorldRight).normalize();
  _orientWorldBasis.makeBasis(_orientWorldRight, _orientWorldUp, _orientDir);

  _orientLocalBasis.transpose();
  _orientWorldBasis.multiply(_orientLocalBasis);
  _orientWorldQuat.setFromRotationMatrix(_orientWorldBasis).normalize();

  const anchor = opts?.anchor ?? "start";
  if (anchor === "mid") {
    _orientAnchor.lerpVectors(startWorld, endWorld, 0.5);
  } else if (anchor === "end") {
    _orientAnchor.copy(endWorld);
  } else {
    _orientAnchor.copy(startWorld);
  }

  if (opts?.scaleLength !== undefined && opts.scaleLength > 0) {
    const ratio = len / opts.scaleLength;
    const ax = Math.abs(_orientLocalAxis.x);
    const ay = Math.abs(_orientLocalAxis.y);
    const az = Math.abs(_orientLocalAxis.z);
    if (ax >= ay && ax >= az) prop.scale.x = ratio;
    else if (ay >= az) prop.scale.y = ratio;
    else prop.scale.z = ratio;
  }

  if (prop.parent) {
    prop.parent.updateWorldMatrix(true, false);
    prop.parent.getWorldQuaternion(_orientParentQuat);
    prop.parent.worldToLocal(_orientAnchor);
    prop.position.copy(_orientAnchor);
    prop.quaternion.copy(_orientParentQuat.invert().multiply(_orientWorldQuat)).normalize();
  } else {
    prop.position.copy(_orientAnchor);
    prop.quaternion.copy(_orientWorldQuat);
  }
  prop.updateMatrix();
  prop.updateMatrixWorld(true);
}
