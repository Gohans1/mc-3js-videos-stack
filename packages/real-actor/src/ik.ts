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

export interface LearnGazeOptions extends BoneLookupOptions {
  forward?: THREE.Vector3;
  fromBindPose?: boolean;
}

export interface LookAtOptions extends BoneLookupOptions {
  keepShoulders?: boolean;
}

export interface ClampKneesOptions extends BoneLookupOptions {
  maxSpread?: number;
}

export interface TextingThumbsOptions extends BoneLookupOptions {
  phoneSize?: { w: number; h: number; thick: number };
  flickPeriod?: number;
}

export interface FingerCurlAmount {
  amount: number;
  thumbIn?: number;
  index?: number;
  abduct?: number;
}

export interface OrientTwoPointOptions {
  localAxis?: THREE.Vector3;
  upHint?: THREE.Vector3;
  anchor?: "start" | "mid" | "end";
  scaleLength?: number;
}

export interface OnShoulderOptions extends BoneLookupOptions {
  neckRoom?: number;
  flesh?: number;
  sag?: number;
  noseDown?: number;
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

const _partAt = new THREE.Vector3();
const _partScale = new THREE.Vector3();

export function matrixWorldTurn(o: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
  o.matrixWorld.decompose(_partAt, out, _partScale);
  return out;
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
  bone.updateWorldMatrix(true, false);
  if (bone.parent) matrixWorldTurn(bone.parent, _turnParentQ);
  else _turnParentQ.identity();
  matrixWorldTurn(bone, _turnWorldQ);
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

function findSkeletonBonePos(
  skeleton: THREE.Skeleton,
  pattern: RegExp,
  out: THREE.Vector3,
): boolean {
  const idx = skeleton.bones.findIndex((b) => pattern.test(b.name));
  if (idx < 0) return false;
  const inv = skeleton.boneInverses[idx];
  if (!inv || Math.abs(inv.determinant()) < 1e-12) return false;
  out.setFromMatrixPosition(inv.clone().invert());
  return true;
}

function resolveSkeletonBindToPerson(
  person: THREE.Object3D,
  node: THREE.SkinnedMesh,
): THREE.Matrix4 {
  person.updateMatrixWorld(true);
  const toPersonB = new THREE.Matrix4()
    .copy(person.matrixWorld)
    .invert()
    .multiply(node.matrixWorld)
    .multiply(node.bindMatrix.clone().invert());

  const qB = new THREE.Quaternion();
  toPersonB.decompose(new THREE.Vector3(), qB, new THREE.Vector3());
  if (qB.angleTo(new THREE.Quaternion()) <= 1e-3) {
    return new THREE.Matrix4();
  }

  const headPos = new THREE.Vector3();
  const hipsPos = new THREE.Vector3();
  const leftPos = new THREE.Vector3();
  const rightPos = new THREE.Vector3();
  const hasUp =
    (findSkeletonBonePos(node.skeleton, /Head$/i, headPos) ||
      findSkeletonBonePos(node.skeleton, /Neck$/i, headPos) ||
      findSkeletonBonePos(node.skeleton, /Spine2$/i, headPos)) &&
    (findSkeletonBonePos(node.skeleton, /Hips$/i, hipsPos) ||
      findSkeletonBonePos(node.skeleton, /Pelvis$/i, hipsPos) ||
      findSkeletonBonePos(node.skeleton, /Spine$/i, hipsPos));
  const upRaw = hasUp ? headPos.sub(hipsPos) : null;

  let leftRaw: THREE.Vector3 | null = null;
  for (const [lPat, rPat] of [
    [/LeftArm$/i, /RightArm$/i],
    [/LeftShoulder$/i, /RightShoulder$/i],
    [/LeftUpLeg$/i, /RightUpLeg$/i],
  ] as const) {
    if (
      findSkeletonBonePos(node.skeleton, lPat, leftPos) &&
      findSkeletonBonePos(node.skeleton, rPat, rightPos)
    ) {
      leftRaw = leftPos.clone().sub(rightPos);
      break;
    }
  }

  const scoreCandidate = (toPerson: THREE.Matrix4 | null): number | null => {
    let score = 0;
    let count = 0;
    if (upRaw && upRaw.lengthSq() > EPS_SQ) {
      const v = upRaw.clone();
      if (toPerson) v.transformDirection(toPerson);
      else v.normalize();
      score += v.dot(WORLD_UP);
      count++;
    }
    if (leftRaw && leftRaw.lengthSq() > EPS_SQ) {
      const v = leftRaw.clone();
      if (toPerson) v.transformDirection(toPerson);
      else v.normalize();
      score += v.dot(new THREE.Vector3(1, 0, 0));
      count++;
    }
    return count > 0 ? score : null;
  };

  const scoreA = scoreCandidate(null);
  const scoreB = scoreCandidate(toPersonB);
  if (scoreA !== null && scoreB !== null && Math.abs(scoreB - scoreA) > 0.15) {
    return scoreB > scoreA ? toPersonB : new THREE.Matrix4();
  }

  const bone0 = node.skeleton.bones[0];
  const inv0 = node.skeleton.boneInverses[0];
  if (bone0 && inv0 && Math.abs(inv0.determinant()) >= 1e-12) {
    const bind0 = inv0.clone().invert();
    const qActual = new THREE.Quaternion();
    const qA = new THREE.Quaternion();
    const qCandB = new THREE.Quaternion();
    new THREE.Matrix4()
      .copy(person.matrixWorld)
      .invert()
      .multiply(bone0.matrixWorld)
      .decompose(new THREE.Vector3(), qActual, new THREE.Vector3());
    bind0.decompose(new THREE.Vector3(), qA, new THREE.Vector3());
    toPersonB.clone().multiply(bind0).decompose(new THREE.Vector3(), qCandB, new THREE.Vector3());
    if (qActual.angleTo(qCandB) + 0.1 < qActual.angleTo(qA)) {
      return toPersonB;
    }
  }

  return new THREE.Matrix4();
}

function findBindPoseBoneWorld(
  person: THREE.Object3D,
  bone: THREE.Object3D,
): THREE.Matrix4 | null {
  let result: THREE.Matrix4 | null = null;
  person.traverse((node) => {
    if (result || !(node instanceof THREE.SkinnedMesh) || !node.skeleton) return;
    const idx = node.skeleton.bones.indexOf(bone as THREE.Bone);
    if (idx < 0) return;
    const inv = node.skeleton.boneInverses[idx];
    if (!inv || Math.abs(inv.determinant()) < 1e-12) return;
    result = resolveSkeletonBindToPerson(person, node).multiply(inv.clone().invert());
  });
  return result;
}

function resolveRestLimbFrame(
  person: THREE.Object3D,
  root: string,
  upper: THREE.Object3D,
  fore: THREE.Object3D,
  hand: THREE.Object3D,
): { boneDirLocal: THREE.Vector3; hingeLocal: THREE.Vector3 } {
  const uBind = findBindPoseBoneWorld(person, upper);
  const fBind = findBindPoseBoneWorld(person, fore);
  const hBind = findBindPoseBoneWorld(person, hand);

  const s0 = new THREE.Vector3();
  const e0 = new THREE.Vector3();
  const h0 = new THREE.Vector3();
  const uQuat = new THREE.Quaternion();
  const personFwd = new THREE.Vector3(0, 0, 1);

  if (uBind && fBind) {
    uBind.decompose(s0, uQuat, new THREE.Vector3());
    e0.setFromMatrixPosition(fBind);
    if (hBind) h0.setFromMatrixPosition(hBind);
  } else {
    person.updateMatrixWorld(true);
    upper.getWorldPosition(s0);
    fore.getWorldPosition(e0);
    hand.getWorldPosition(h0);
    upper.getWorldQuaternion(uQuat);
    personFwd.applyQuaternion(person.getWorldQuaternion(new THREE.Quaternion())).normalize();
  }

  const arm0 = e0.clone().sub(s0);
  const hingeWorld = new THREE.Vector3();
  if (hBind || !uBind) {
    const fore0 = h0.clone().sub(e0);
    hingeWorld.crossVectors(arm0, fore0);
  }
  if (hingeWorld.lengthSq() < 1e-8) {
    const isLeg =
      /Leg/i.test(root) ||
      Math.abs(arm0.y) > Math.max(Math.abs(arm0.x), Math.abs(arm0.z)) * 1.5;
    const ref = isLeg ? personFwd.clone().negate() : personFwd;
    hingeWorld.crossVectors(arm0, ref);
  }
  if (hingeWorld.lengthSq() < 1e-10) {
    orthogonalFallback(arm0.lengthSq() > EPS_SQ ? arm0.clone().normalize() : WORLD_UP, hingeWorld);
  }
  hingeWorld.normalize();
  const uQuatInv = uQuat.clone().invert();
  const boneDirLocal = (arm0.lengthSq() > EPS_SQ ? arm0.clone().normalize() : new THREE.Vector3(0, 1, 0))
    .applyQuaternion(uQuatInv)
    .normalize();
  const hingeLocal = hingeWorld.applyQuaternion(uQuatInv).normalize();
  return { boneDirLocal, hingeLocal };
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
  const { boneDirLocal, hingeLocal } = resolveRestLimbFrame(person, root, upper, fore, hand);
  const restX = boneDirLocal.clone().normalize();
  const restZ = hingeLocal.clone().addScaledVector(restX, -hingeLocal.dot(restX));
  if (restZ.lengthSq() < 1e-10) orthogonalFallback(restX, restZ);
  else restZ.normalize();
  const restY = new THREE.Vector3().crossVectors(restZ, restX).normalize();
  const restBasisQInv = new THREE.Quaternion()
    .setFromRotationMatrix(new THREE.Matrix4().makeBasis(restX, restY, restZ))
    .invert();
  const S = new THREE.Vector3();
  const E = new THREE.Vector3();
  const H = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const bend = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const endGoal = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const targetX = new THREE.Vector3();
  const targetY = new THREE.Vector3();
  const targetZ = new THREE.Vector3();
  const targetBasisMat = new THREE.Matrix4();
  const targetWorldQ = new THREE.Quaternion();
  const targetLocalQ = new THREE.Quaternion();
  const upperWorldQ = new THREE.Quaternion();
  const upperParentQ = new THREE.Quaternion();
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

    targetX.subVectors(elbow, S);
    if (targetX.lengthSq() > EPS_SQ) {
      targetX.normalize();
      targetZ.crossVectors(bend, dir);
      targetZ.addScaledVector(targetX, -targetZ.dot(targetX));
      if (targetZ.lengthSq() < 1e-10) {
        upper.getWorldQuaternion(upperWorldQ);
        targetZ.copy(hingeLocal).applyQuaternion(upperWorldQ);
        targetZ.addScaledVector(targetX, -targetZ.dot(targetX));
      }
      if (targetZ.lengthSq() < 1e-10) {
        orthogonalFallback(targetX, targetZ);
      } else {
        targetZ.normalize();
      }
      targetY.crossVectors(targetZ, targetX).normalize();
      targetBasisMat.makeBasis(targetX, targetY, targetZ);
      targetWorldQ.setFromRotationMatrix(targetBasisMat).multiply(restBasisQInv).normalize();
      if (upper.parent) {
        upper.parent.getWorldQuaternion(upperParentQ);
        targetLocalQ.copy(upperParentQ).invert().multiply(targetWorldQ).normalize();
      } else {
        targetLocalQ.copy(targetWorldQ);
      }
      upper.quaternion.slerp(targetLocalQ, w).normalize();
      upper.updateMatrixWorld(true);
    }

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
    if (bone.parent) matrixWorldTurn(bone.parent, parent);
    else parent.identity();
    matrixWorldTurn(bone, world);
    turn.setFromAxisAngle(normAxis, angleRad);
    bone.quaternion.copy(parent.invert().multiply(turn.multiply(world))).normalize();
    bone.updateMatrixWorld(true);
  };
}

export function bowHead(person: THREE.Object3D, opts?: BoneLookupOptions): (amount: number) => void {
  const neck = bendBone(person, "Neck", opts);
  const head = bendBone(person, "Head", opts);
  const side = new THREE.Vector3();
  const q = new THREE.Quaternion();
  return (amount: number) => {
    if (amount === 0) return;
    side.set(1, 0, 0).applyQuaternion(person.getWorldQuaternion(q)).setY(0).normalize();
    neck(side, 0.22 * amount);
    head(side, 0.28 * amount);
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
  const hand = findBone(person, `${side}Hand`, prefix);
  const localBind = new THREE.Matrix4();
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
    childBind.copy(boneInverses[childIdx]!).invert();
    localBind.multiplyMatrices(boneInverses[parentIdx]!, childBind);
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
    (hand ?? opened[0]?.parent)?.updateMatrixWorld(true);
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

export function onShoulder(
  person: THREE.Object3D,
  prop: THREE.Object3D,
  side: HandSide = "Right",
  opts?: OnShoulderOptions,
): () => void {
  const prefix = opts?.bonePrefix;
  const size = new THREE.Box3().setFromObject(prop).getSize(new THREE.Vector3());
  const shoulder = resolveBone(person, `${side}Arm`, prefix);
  const other = resolveBone(person, side === "Left" ? "RightArm" : "LeftArm", prefix);
  const neck = resolveBone(person, "Neck", prefix);
  const reach = armReach(person, side, opts);
  const spine = bendBone(person, "Spine1", opts);
  const head = bendBone(person, "Head", opts);
  const neckRoom = opts?.neckRoom ?? 0.085;
  const flesh = opts?.flesh ?? 0.065;
  const sag = opts?.sag ?? 0.22;
  const noseDown = opts?.noseDown ?? 0.1;
  const out = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const up = new THREE.Vector3();
  const far = new THREE.Vector3();
  const at = new THREE.Vector3();
  const n = new THREE.Vector3();
  const hand = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const fingers = new THREE.Vector3();
  const lie = new THREE.Matrix4();
  const parentInv = new THREE.Matrix4();
  prop.matrixAutoUpdate = false;
  return () => {
    person.updateMatrixWorld(true);
    out.subVectors(shoulder.getWorldPosition(at), other.getWorldPosition(far)).setY(0);
    if (out.lengthSq() > EPS_SQ) out.normalize();
    else out.set(side === "Left" ? 1 : -1, 0, 0);
    fwd.crossVectors(out, WORLD_UP).multiplyScalar(side === "Left" ? 1 : -1);
    const tilt = side === "Left" ? 1 : -1;
    spine(fwd, 0.06 * tilt);
    head(fwd, 0.14 * tilt);
    person.updateMatrixWorld(true);
    shoulder.getWorldPosition(at);
    neck.getWorldPosition(n);
    const beside = out.dot(far.subVectors(at, n));
    at.addScaledVector(out, neckRoom + size.z / 2 - beside).addScaledVector(fwd, 0.04);
    at.y += flesh;
    up.copy(WORLD_UP).multiplyScalar(Math.cos(sag)).addScaledVector(out, Math.sin(sag));
    far.copy(fwd).addScaledVector(WORLD_UP, -noseDown);
    far.addScaledVector(up, -far.dot(up));
    if (far.lengthSq() > EPS_SQ) far.normalize();
    else orthogonalFallback(up, far);
    lie.makeBasis(far, up, n.crossVectors(far, up)).setPosition(at);
    writePropWorldMatrix(prop, lie, parentInv);
    hand
      .copy(at)
      .addScaledVector(far, size.x / 2 + 0.03)
      .addScaledVector(out, 0.02)
      .addScaledVector(up, size.y * 0.35);
    fingers.copy(hand).addScaledVector(up, 0.2).addScaledVector(far, -0.06);
    shoulder.getWorldPosition(elbow).addScaledVector(fwd, 0.3).addScaledVector(out, 0.12);
    elbow.y -= 0.35;
    reach(hand, elbow, 1, fingers);
  };
}

export function palmTo(
  person: THREE.Object3D,
  side: HandSide,
  opts?: BoneLookupOptions,
): (dir: THREE.Vector3, weight?: number) => void {
  const prefix = opts?.bonePrefix;
  const handBone = resolveBone(person, `${side}Hand`, prefix);
  const middleBone = resolveBone(person, `${side}HandMiddle1`, prefix);
  const indexBone = resolveBone(person, `${side}HandIndex1`, prefix);
  const pinkyBone = resolveBone(person, `${side}HandPinky1`, prefix);
  const roll = bendBone(person, `${side}Hand`, opts);
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();
  const palm = new THREE.Vector3();
  const want = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  return (dir: THREE.Vector3, weight = 1) => {
    const w = THREE.MathUtils.clamp(weight, 0, 1);
    if (w <= 0) return;
    person.updateMatrixWorld(true);
    middleBone.getWorldPosition(along).sub(handBone.getWorldPosition(tmp));
    if (along.lengthSq() < EPS_SQ) return;
    along.normalize();
    pinkyBone.getWorldPosition(across).sub(indexBone.getWorldPosition(tmp));
    palm.crossVectors(along, across).multiplyScalar(side === "Right" ? 1 : -1);
    palm.addScaledVector(along, -palm.dot(along));
    if (palm.lengthSq() < EPS_SQ) return;
    palm.normalize();
    want.copy(dir).addScaledVector(along, -dir.dot(along));
    if (want.lengthSq() < EPS_SQ) return;
    want.normalize();
    roll(along, Math.atan2(tmp.crossVectors(palm, want).dot(along), palm.dot(want)) * w);
  };
}

const learnedGazes = new WeakMap<THREE.Object3D, THREE.Vector3>();

function isDescendantOf(node: THREE.Object3D, ancestor: THREE.Object3D | undefined): boolean {
  if (!ancestor) return false;
  for (let cur: THREE.Object3D | null = node.parent; cur; cur = cur.parent) {
    if (cur === ancestor) return true;
  }
  return false;
}

export interface BoneBasis {
  forward: THREE.Vector3;
  up: THREE.Vector3;
  right: THREE.Vector3;
}

export function boneBasis(
  person: THREE.Object3D,
  boneName: string,
  opts?: LearnGazeOptions,
): BoneBasis {
  const bone = resolveBone(person, boneName, opts?.bonePrefix);
  person.updateMatrixWorld(true);
  const fromBind = opts?.fromBindPose !== false ? findBindPoseBoneWorld(person, bone) : null;
  if (fromBind) {
    const inv = fromBind.clone().invert();
    return {
      forward: new THREE.Vector3(0, 0, 1).transformDirection(inv).normalize(),
      up: new THREE.Vector3(0, 1, 0).transformDirection(inv).normalize(),
      right: new THREE.Vector3(1, 0, 0).transformDirection(inv).normalize(),
    };
  }
  const inv = bone.matrixWorld.clone().invert();
  const basisDir = (x: number, y: number, z: number) =>
    new THREE.Vector3(x, y, z)
      .transformDirection(person.matrixWorld)
      .transformDirection(inv)
      .normalize();
  return {
    forward: basisDir(0, 0, 1),
    up: basisDir(0, 1, 0),
    right: basisDir(1, 0, 0),
  };
}

export function learnGaze(
  person: THREE.Object3D,
  opts?: LearnGazeOptions,
): THREE.Vector3 {
  if (opts?.forward && opts.forward.lengthSq() > EPS_SQ) {
    const explicit = opts.forward.clone().normalize();
    learnedGazes.set(person, explicit);
    return explicit.clone();
  }
  const head = resolveBone(person, "Head", opts?.bonePrefix);
  person.updateMatrixWorld(true);
  if (opts?.fromBindPose !== false) {
    const bindHead = findBindPoseBoneWorld(person, head);
    if (bindHead) {
      const dir = new THREE.Vector3(0, 0, 1).transformDirection(bindHead.clone().invert());
      if (dir.lengthSq() > EPS_SQ) {
        const bindForward = dir.normalize();
        learnedGazes.set(person, bindForward);
        return bindForward.clone();
      }
    }
  }
  const localForward = new THREE.Vector3(0, 0, 1)
    .transformDirection(person.matrixWorld)
    .transformDirection(head.matrixWorld.clone().invert())
    .normalize();
  learnedGazes.set(person, localForward);
  return localForward.clone();
}

export function keepNeck(
  person: THREE.Object3D,
  move: () => void,
  opts?: BoneLookupOptions,
): void {
  const prefix = opts?.bonePrefix;
  person.updateMatrixWorld(true);
  const neck = findBone(person, "Neck", prefix);
  const sides: readonly HandSide[] = ["Left", "Right"];
  const savedShoulders: { bone: THREE.Object3D; worldQ: THREE.Quaternion }[] = [];
  const savedArms: {
    hand: THREE.Object3D;
    handPos: THREE.Vector3;
    elbowPos: THREE.Vector3;
    aimPos?: THREE.Vector3;
    reach: (target: THREE.Vector3, pole: THREE.Vector3, weight?: number, aim?: THREE.Vector3) => void;
  }[] = [];

  for (const side of sides) {
    const shoulder = findBone(person, `${side}Shoulder`, prefix);
    if (shoulder && isDescendantOf(shoulder, neck)) {
      savedShoulders.push({
        bone: shoulder,
        worldQ: shoulder.getWorldQuaternion(new THREE.Quaternion()),
      });
    }
    const arm = findBone(person, `${side}Arm`, prefix);
    const fore = findBone(person, `${side}ForeArm`, prefix);
    const hand = findBone(person, `${side}Hand`, prefix);
    if (arm && fore && hand) {
      const idx = findBone(person, `${side}HandIndex1`, prefix);
      savedArms.push({
        hand,
        handPos: hand.getWorldPosition(new THREE.Vector3()),
        elbowPos: fore.getWorldPosition(new THREE.Vector3()),
        aimPos: idx ? idx.getWorldPosition(new THREE.Vector3()) : undefined,
        reach: armReach(person, side, opts),
      });
    }
  }

  move();
  person.updateMatrixWorld(true);

  const parentQ = new THREE.Quaternion();
  for (const s of savedShoulders) {
    if (s.bone.parent) {
      s.bone.parent.getWorldQuaternion(parentQ);
      s.bone.quaternion.copy(parentQ.invert().multiply(s.worldQ)).normalize();
    } else {
      s.bone.quaternion.copy(s.worldQ).normalize();
    }
    s.bone.updateMatrixWorld(true);
  }

  const currentHand = new THREE.Vector3();
  for (const a of savedArms) {
    a.hand.getWorldPosition(currentHand);
    if (currentHand.distanceToSquared(a.handPos) > 1e-10) {
      a.reach(a.handPos, a.elbowPos, 1, a.aimPos);
    }
  }
}

export function lookAt(
  person: THREE.Object3D,
  spot: THREE.Vector3,
  weight = 1,
  maxAngle = 1.25,
  opts?: LookAtOptions,
): void {
  const w = THREE.MathUtils.clamp(weight, 0, 1);
  if (w <= 0) return;
  const applyLook = () => {
    const prefix = opts?.bonePrefix;
    const gaze = learnedGazes.get(person) ?? learnGaze(person, opts);
    const head = resolveBone(person, "Head", prefix);
    const neckBend = findBone(person, "Neck", prefix) ? bendBone(person, "Neck", opts) : null;
    const headBend = bendBone(person, "Head", opts);
    const steps: readonly [((axis: THREE.Vector3, angle: number) => void) | null, number][] = [
      [neckBend, 0.42],
      [headBend, 1],
    ];
    const headPos = new THREE.Vector3();
    const now = new THREE.Vector3();
    const want = new THREE.Vector3();
    const axis = new THREE.Vector3();
    for (const [bender, share] of steps) {
      if (!bender) continue;
      head.updateWorldMatrix(true, false);
      now.copy(gaze).transformDirection(head.matrixWorld);
      headPos.setFromMatrixPosition(head.matrixWorld).addScaledVector(WORLD_UP, 0.07);
      want.subVectors(spot, headPos);
      if (want.lengthSq() < EPS_SQ) continue;
      want.normalize();
      const dot = THREE.MathUtils.clamp(now.dot(want), -1, 1);
      if (dot > 0.999999) continue;
      const behindTaper = THREE.MathUtils.smoothstep(dot, -0.95, -0.5);
      if (behindTaper <= 1e-6) continue;
      axis.crossVectors(now, want);
      if (axis.lengthSq() < 1e-8) continue;
      bender(axis, Math.min(Math.acos(dot), maxAngle) * share * w * behindTaper);
    }
  };
  if (opts?.keepShoulders) {
    keepNeck(person, applyLook, opts);
  } else {
    applyLook();
  }
}

const HUNG = {
  thighs: { limbs: ["LeftUpLeg", "RightUpLeg"], under: /Spine\d*$/ },
  shoulders: { limbs: ["LeftShoulder", "RightShoulder"], under: /Neck$/ },
} as const;

const placed = new WeakMap<
  THREE.Object3D,
  { was: THREE.Vector3; wrote: THREE.Vector3; own: THREE.Quaternion; over: THREE.Quaternion }
>();

export function keepHung(
  person: THREE.Object3D,
  which: keyof typeof HUNG,
  move: () => void,
  opts?: BoneLookupOptions,
): void {
  const { limbs, under } = HUNG[which];
  const kept = limbs.flatMap((name) => {
    const bone = findBone(person, name, opts?.bonePrefix);
    const parent = bone?.parent;
    if (!bone || !parent || !under.test(parent.name)) return [];
    const last = placed.get(bone);
    const ours = last && bone.position.equals(last.wrote);
    if (ours && !bone.quaternion.equals(last.own) && !parent.quaternion.equals(last.over))
      bone.position.copy(last.was);
    const was = ours ? last.was : bone.position.clone();
    bone.updateWorldMatrix(true, false);
    return [{ bone, parent, was, world: bone.matrixWorld.clone() }];
  });
  move();
  const local = new THREE.Matrix4();
  const size = new THREE.Vector3();
  for (const { bone, parent, was, world } of kept) {
    parent.updateWorldMatrix(true, false);
    local.copy(parent.matrixWorld).invert().multiply(world);
    local.decompose(bone.position, bone.quaternion, size);
    bone.updateMatrixWorld(true);
    placed.set(bone, {
      was,
      wrote: bone.position.clone(),
      own: bone.quaternion.clone(),
      over: parent.quaternion.clone(),
    });
  }
}

export interface BendOptions extends BoneLookupOptions {
  legsFollow?: boolean;
}

export function bend(
  person: THREE.Object3D,
  forward: number,
  left = 0,
  twist = 0,
  opts?: BendOptions,
): void {
  person.updateWorldMatrix(true, false);
  const q = person.getWorldQuaternion(new THREE.Quaternion());
  const across = new THREE.Vector3(1, 0, 0).applyQuaternion(q).setY(0);
  if (across.lengthSq() > EPS_SQ) across.normalize();
  else across.set(1, 0, 0);
  const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(q).setY(0);
  if (ahead.lengthSq() > EPS_SQ) ahead.normalize();
  else ahead.set(0, 0, 1);
  const weights: readonly [string, number][] = [
    ["Spine", 0.4],
    ["Spine1", 0.33],
    ["Spine2", 0.27],
  ];
  const turn = () => {
    for (const [name, k] of weights) {
      if (!findBone(person, name, opts?.bonePrefix)) continue;
      const bender = bendBone(person, name, opts);
      if (forward !== 0) bender(across, forward * k);
      if (left !== 0) bender(ahead, -left * k);
      if (twist !== 0) bender(WORLD_UP, twist * k);
    }
  };
  if (opts?.legsFollow) turn();
  else keepHung(person, "thighs", turn, opts);
}

export function keepFeet(
  person: THREE.Object3D,
  move: () => void,
  opts?: BoneLookupOptions,
): void {
  const prefix = opts?.bonePrefix;
  person.updateMatrixWorld(true);
  const sides: readonly HandSide[] = ["Left", "Right"];
  const saved = sides.map((side) => {
    const foot = resolveBone(person, `${side}Foot`, prefix);
    const toe = findBone(person, `${side}ToeBase`, prefix);
    const upLeg = resolveBone(person, `${side}UpLeg`, prefix);
    return {
      side,
      footPos: foot.getWorldPosition(new THREE.Vector3()),
      toePos: toe ? toe.getWorldPosition(new THREE.Vector3()) : undefined,
      upLeg,
      reach: legReach(person, side, opts),
    };
  });
  move();
  person.updateMatrixWorld(true);
  const q = person.getWorldQuaternion(new THREE.Quaternion());
  const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(q).setY(0);
  if (ahead.lengthSq() > EPS_SQ) ahead.normalize();
  else ahead.set(0, 0, 1);
  const pole = new THREE.Vector3();
  for (const entry of saved) {
    entry.upLeg.getWorldPosition(pole).add(ahead);
    entry.reach(entry.footPos, pole, 1, entry.toePos);
  }
}

export function clampKneesToFloor(
  person: THREE.Object3D,
  opts?: ClampKneesOptions,
): (weight: number) => void {
  const prefix = opts?.bonePrefix;
  const maxSpread = opts?.maxSpread ?? 0.14;
  const legs = (["Left", "Right"] as const).map((side) => ({
    hip: resolveBone(person, `${side}UpLeg`, prefix),
    knee: resolveBone(person, `${side}Leg`, prefix),
    bendUpLeg: bendBone(person, `${side}UpLeg`, opts),
    out: side === "Left" ? 1 : -1,
  }));
  const sideVec = new THREE.Vector3();
  const hipPos = new THREE.Vector3();
  const kneePos = new THREE.Vector3();
  const thigh = new THREE.Vector3();
  const inward = new THREE.Vector3();
  const axis = new THREE.Vector3();
  return (weight: number) => {
    const w = THREE.MathUtils.clamp(weight, 0, 1);
    if (w <= 0) return;
    person.updateMatrixWorld(true);
    sideVec.subVectors(
      legs[0]!.hip.getWorldPosition(hipPos),
      legs[1]!.hip.getWorldPosition(kneePos),
    );
    if (sideVec.lengthSq() < EPS_SQ) return;
    sideVec.normalize();
    for (const leg of legs) {
      leg.knee.getWorldPosition(kneePos);
      leg.hip.getWorldPosition(hipPos);
      thigh.subVectors(kneePos, hipPos);
      if (thigh.lengthSq() < EPS_SQ) continue;
      thigh.normalize();
      const spread = thigh.dot(sideVec) * leg.out;
      if (spread <= maxSpread) continue;
      inward
        .copy(thigh)
        .addScaledVector(sideVec, -leg.out * spread);
      if (inward.lengthSq() < EPS_SQ) continue;
      inward
        .normalize()
        .multiplyScalar(Math.sqrt(Math.max(0, 1 - maxSpread * maxSpread)))
        .addScaledVector(sideVec, leg.out * maxSpread);
      axis.crossVectors(thigh, inward);
      if (axis.lengthSq() < EPS_SQ) continue;
      leg.bendUpLeg(axis.normalize(), thigh.angleTo(inward) * w);
    }
  };
}

export function clampShinsToFloor(
  person: THREE.Object3D,
  opts?: BoneLookupOptions,
): (ground: number, weight?: number) => void {
  const prefix = opts?.bonePrefix;
  const legs = (["Left", "Right"] as const).map((side) => ({
    hip: resolveBone(person, `${side}UpLeg`, prefix),
    knee: resolveBone(person, `${side}Leg`, prefix),
    ankle: resolveBone(person, `${side}Foot`, prefix),
    thigh: bendBone(person, `${side}UpLeg`, opts),
    shin: bendBone(person, `${side}Leg`, opts),
  }));
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const way = new THREE.Vector3();
  const flat = new THREE.Vector3();
  const want = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const sideVec = new THREE.Vector3();
  const back = new THREE.Vector3();
  const along = new THREE.Vector3();

  const levelSegment = (
    from: THREE.Object3D,
    to: THREE.Object3D,
    bender: (ax: THREE.Vector3, ang: number) => void,
    ground: number,
    height: number,
    dir: THREE.Vector3,
    weight: number,
  ) => {
    to.updateWorldMatrix(true, false);
    from.getWorldPosition(a);
    to.getWorldPosition(b);
    way.subVectors(b, a);
    const length = way.length();
    if (length < 1e-6) return;
    way.divideScalar(length);
    const natural = a.y + way.y * length;
    const lowest = ground + height * 0.7;
    if (weight <= 0 && natural >= lowest) return;
    const targetY = Math.max(lowest, THREE.MathUtils.lerp(natural, ground + height, weight));
    const rise = THREE.MathUtils.clamp((targetY - a.y) / length, -0.95, 0.95);
    flat.copy(way).setY(0);
    if (flat.lengthSq() < EPS_SQ) flat.copy(dir);
    else flat.normalize();
    flat.lerp(dir, Math.max(weight, 0.02));
    if (flat.lengthSq() < EPS_SQ) flat.copy(dir);
    else flat.normalize();
    want
      .copy(flat)
      .multiplyScalar(Math.sqrt(Math.max(0, 1 - rise * rise)))
      .setY(rise);
    axis.crossVectors(way, want);
    if (axis.lengthSq() > 1e-10) {
      bender(axis.normalize(), way.angleTo(want));
    }
  };

  return (ground: number, weight = 1) => {
    const w = THREE.MathUtils.clamp(weight, 0, 1);
    person.updateMatrixWorld(true);
    sideVec
      .subVectors(legs[0]!.hip.getWorldPosition(a), legs[1]!.hip.getWorldPosition(b))
      .setY(0);
    if (sideVec.lengthSq() < EPS_SQ) sideVec.set(1, 0, 0);
    else sideVec.normalize();
    back.crossVectors(WORLD_UP, sideVec);
    if (back.lengthSq() < EPS_SQ) back.set(0, 0, -1);
    else back.normalize();
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i]!;
      along.copy(back).addScaledVector(sideVec, i ? -0.13 : 0.13).normalize();
      levelSegment(leg.hip, leg.knee, leg.thigh, ground, 0.085, along, w);
      levelSegment(leg.knee, leg.ankle, leg.shin, ground, 0.1, along, w);
    }
  };
}

export function balanceHips(
  person: THREE.Object3D,
  opts?: BoneLookupOptions,
): (forward: number) => void {
  const prefix = opts?.bonePrefix;
  person.updateMatrixWorld(true);
  const personInv = person.matrixWorld.clone().invert();
  const hips = resolveBone(person, "Hips", prefix);
  const feet = (["Left", "Right"] as const).map((side) => {
    const hip = resolveBone(person, `${side}UpLeg`, prefix);
    const knee = resolveBone(person, `${side}Leg`, prefix);
    const foot = resolveBone(person, `${side}Foot`, prefix);
    const a = hip.getWorldPosition(new THREE.Vector3()).applyMatrix4(personInv);
    const b = knee.getWorldPosition(new THREE.Vector3()).applyMatrix4(personInv);
    const at = foot.getWorldPosition(new THREE.Vector3()).applyMatrix4(personInv);
    return { hip, long: a.distanceTo(b) + b.distanceTo(at), at };
  });
  const shift = new THREE.Vector3();
  const diff = new THREE.Vector3();
  const hipsPos = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  return (forward: number) => {
    person.updateMatrixWorld(true);
    personInv.copy(person.matrixWorld).invert();

    let gone = 0;
    const joints = feet.map((f) => {
      const d = f.hip.getWorldPosition(new THREE.Vector3()).applyMatrix4(personInv).sub(f.at);
      gone += d.z;
      return d;
    });
    gone /= feet.length;

    shift.set(0, 0, 0.035 - 0.17 * Math.sin(forward) - gone);
    let minRise = Infinity;
    for (let i = 0; i < feet.length; i++) {
      const f = feet[i]!;
      const d = joints[i]!;
      const flat = Math.hypot(d.x + shift.x, d.z + shift.z);
      const maxLen = f.long * 0.985;
      const rise = Math.sqrt(Math.max(0, maxLen * maxLen - flat * flat)) - d.y;
      if (rise < minRise) minRise = rise;
    }
    shift.y = Number.isFinite(minRise) ? minRise : 0;
    hips.getWorldPosition(tmp).applyMatrix4(personInv).add(shift);
    hipsPos.copy(tmp).applyMatrix4(person.matrixWorld);
    if (hips.parent) {
      diff.copy(hipsPos);
      hips.parent.worldToLocal(diff);
      hips.position.copy(diff);
    } else {
      hips.position.copy(hipsPos);
    }
    hips.updateMatrixWorld(true);
  };
}

const FINGER_SPREAD: readonly { name: Exclude<FingerName, "Thumb">; spread: number }[] = [
  { name: "Index", spread: 1 },
  { name: "Middle", spread: 0.25 },
  { name: "Ring", spread: -0.45 },
  { name: "Pinky", spread: -1 },
];

export interface HandFingersControl {
  flat(): void;
  curl(amount: number | Partial<Record<FingerName, number>>, thumbIn?: number, index?: number, abduct?: number): void;
  spread(amount: number): void;
}

export function poseHandFingers(
  person: THREE.Object3D,
  side: HandSide,
  opts?: BoneLookupOptions,
): HandFingersControl {
  const prefix = opts?.bonePrefix;
  const handBone = resolveBone(person, `${side}Hand`, prefix);
  const middleBone = resolveBone(person, `${side}HandMiddle1`, prefix);
  const indexBone = resolveBone(person, `${side}HandIndex1`, prefix);
  const pinkyBone = resolveBone(person, `${side}HandPinky1`, prefix);

  const fingers: {
    name: Exclude<FingerName, "Thumb">;
    spreadFactor: number;
    joints: { k: number; bend: (axis: THREE.Vector3, angleRad: number) => void }[];
  }[] = FINGER_SPREAD.map(({ name, spread }) => ({
    name,
    spreadFactor: spread,
    joints: [1, 2, 3].flatMap((k) => {
      const b = findBone(person, `${side}Hand${name}${k}`, prefix);
      return b ? [{ k, bend: bendBone(person, `${side}Hand${name}${k}`, opts) }] : [];
    }),
  }));

  const thumbBends = [1, 2, 3].flatMap((k) => {
    const b = findBone(person, `${side}HandThumb${k}`, prefix);
    return b ? [bendBone(person, `${side}HandThumb${k}`, opts)] : [];
  });

  const restQuats = (["Thumb", "Index", "Middle", "Ring", "Pinky"] as const).flatMap((f) =>
    [1, 2, 3].flatMap((k) => {
      const b = findBone(person, `${side}Hand${f}${k}`, prefix);
      return b ? [{ bone: b, q: b.quaternion.clone() }] : [];
    }),
  );

  const flip = side === "Right" ? -1 : 1;
  const sideSign = side === "Left" ? 1 : -1;
  const hPos = new THREE.Vector3();
  const mPos = new THREE.Vector3();
  const iPos = new THREE.Vector3();
  const pPos = new THREE.Vector3();
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();
  const palm = new THREE.Vector3();
  const curlAxis = new THREE.Vector3();
  const thumbAxis = new THREE.Vector3();

  const computeFrame = () => {
    handBone.updateWorldMatrix(true, true);
    handBone.getWorldPosition(hPos);
    middleBone.getWorldPosition(mPos);
    indexBone.getWorldPosition(iPos);
    pinkyBone.getWorldPosition(pPos);
    along.subVectors(mPos, hPos);
    if (along.lengthSq() < EPS_SQ) along.set(0, -1, 0);
    else along.normalize();
    across.subVectors(iPos, pPos);
    across.addScaledVector(along, -across.dot(along));
    if (across.lengthSq() < EPS_SQ) orthogonalFallback(along, across);
    else across.normalize();
    palm.crossVectors(along, across).multiplyScalar(flip);
    if (palm.lengthSq() < EPS_SQ) orthogonalFallback(along, palm);
    else palm.normalize();
  };

  const flat = () => {
    for (const entry of restQuats) entry.bone.quaternion.copy(entry.q);
    handBone.updateWorldMatrix(false, true);
  };

  const spread = (amount: number) => {
    if (amount === 0) return;
    computeFrame();
    for (const f of fingers) {
      const knuckle = f.joints[0];
      if (knuckle) {
        knuckle.bend(palm, amount * f.spreadFactor * sideSign * 0.28);
      }
    }
  };

  const curl = (
    amount: number | Partial<Record<FingerName, number>>,
    thumbIn?: number,
    index?: number,
    abduct = 0,
  ) => {
    computeFrame();
    curlAxis.crossVectors(along, palm);
    if (curlAxis.lengthSq() < EPS_SQ) orthogonalFallback(along, curlAxis);
    else curlAxis.normalize();

    const baseVal = typeof amount === "number" ? amount : (amount.Middle ?? 0);
    for (const f of fingers) {
      const val =
        typeof amount === "number"
          ? f.name === "Index" && index !== undefined
            ? index
            : amount
          : (amount[f.name] ?? baseVal);
      for (const j of f.joints) {
        j.bend(curlAxis, val * (j.k === 1 ? 0.8 : 1.05));
      }
    }

    const thumbVal =
      thumbIn ?? (typeof amount === "number" ? amount * 0.6 : (amount.Thumb ?? baseVal * 0.6));
    thumbAxis.copy(along).multiplyScalar(side === "Right" ? -1 : 1);
    thumbBends.forEach((b, k) => {
      b(k ? curlAxis : thumbAxis, thumbVal * (k ? 0.7 : 0.9));
    });

    if (abduct !== 0) spread(abduct);
  };

  return { flat, curl, spread };
}

export function poseFingerCurl(
  person: THREE.Object3D,
  side: HandSide,
  opts?: BoneLookupOptions,
): (amount: number | Partial<Record<FingerName, number>>, thumbIn?: number, abduct?: number) => void {
  const ctrl = poseHandFingers(person, side, opts);
  return (amount, thumbIn, abduct) => {
    ctrl.curl(amount, thumbIn, undefined, abduct);
  };
}

const TEXTING_WRAP: Record<Exclude<FingerName, "Thumb">, readonly [number, number, number]> = {
  Index: [0.05, 0.3, 0.2],
  Middle: [0.05, 0.75, 0.8],
  Ring: [0.05, 0.8, 0.85],
  Pinky: [0.1, 0.75, 0.85],
};

function flickAt(t: number, period: number): { along: number; off: number } {
  const u = (((t % period) + period) % period) / period;
  const up = THREE.MathUtils.smoothstep(u, 0.12, 0.34);
  const back = THREE.MathUtils.smoothstep(u, 0.5, 0.85);
  return { along: up - back, off: Math.sin(Math.PI * back) };
}

export function poseTextingThumbs(
  person: THREE.Object3D,
  phone: THREE.Object3D,
  opts?: TextingThumbsOptions,
): (t: number) => void {
  const prefix = opts?.bonePrefix;
  const phoneSize = opts?.phoneSize ?? { w: 0.076, h: 0.16, thick: 0.009 };
  const period = opts?.flickPeriod ?? 0.85;

  const restReach = armReach(person, "Left", opts);
  const restPalm = palmTo(person, "Left", opts);
  const restOpen = openHand(person, "Left", undefined, opts);
  const reach = armReach(person, "Right", opts);
  const palm = palmTo(person, "Right", opts);
  const straighten = openHand(person, "Right", undefined, opts);

  const bowNames = ["Spine1", "Neck", "Head"] as const;
  const bow = bowNames.map((n) => (findBone(person, n, prefix) ? bendBone(person, n, opts) : null));
  const spine2 = resolveBone(person, "Spine2", prefix);
  const head = resolveBone(person, "Head", prefix);
  const leftUpLeg = resolveBone(person, "LeftUpLeg", prefix);
  const leftLeg = resolveBone(person, "LeftLeg", prefix);
  const rightHand = resolveBone(person, "RightHand", prefix);
  const rightMiddle1 = resolveBone(person, "RightHandMiddle1", prefix);

  const fingers = (Object.entries(TEXTING_WRAP) as [Exclude<FingerName, "Thumb">, readonly [number, number, number]][]).flatMap(
    ([name, bends]) => {
      const root = findBone(person, `RightHand${name}1`, prefix);
      const next = findBone(person, `RightHand${name}2`, prefix);
      if (!root || !next) return [];
      const joints = bends.flatMap((angle, i) => {
        const b = findBone(person, `RightHand${name}${i + 1}`, prefix);
        return b ? [{ bend: bendBone(person, `RightHand${name}${i + 1}`, opts), angle }] : [];
      });
      return [{ root, next, joints }];
    },
  );

  const thumbBones = [1, 2, 3].map((i) => resolveBone(person, `RightHandThumb${i}`, prefix));
  const thumbTurns = [1, 2, 3].map((i) => bendBone(person, `RightHandThumb${i}`, opts));

  phone.matrixAutoUpdate = false;
  const at = (b: THREE.Object3D, out = new THREE.Vector3()) => b.getWorldPosition(out);
  const ahead = new THREE.Vector3();
  const left = new THREE.Vector3();
  const chest = new THREE.Vector3();
  const eyes = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const face = new THREE.Vector3();
  const up = new THREE.Vector3();
  const right = new THREE.Vector3();
  const hip = new THREE.Vector3();
  const knee = new THREE.Vector3();
  const lap = new THREE.Vector3();
  const toKnee = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const knuckles = new THREE.Vector3();
  const wrist = new THREE.Vector3();
  const fingersWay = new THREE.Vector3();
  const fingerDir = new THREE.Vector3();
  const hinge = new THREE.Vector3();
  const pad = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const fromPos = new THREE.Vector3();
  const tipPos = new THREE.Vector3();
  const aVec = new THREE.Vector3();
  const bVec = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const rightNeg = new THREE.Vector3();
  const faceNeg = new THREE.Vector3();
  const phoneWorld = new THREE.Matrix4();
  const phoneParentInv = new THREE.Matrix4();
  const slant = THREE.MathUtils.degToRad(52);
  const thumbShare = [0.35, 0.5, 0.3] as const;

  const tipWorld = () => {
    at(thumbBones[2]!, t2);
    at(thumbBones[1]!, t1);
    const seg = tmp.subVectors(t2, t1);
    if (seg.lengthSq() > EPS_SQ) seg.setLength(0.027);
    return tipPos.copy(t2).add(seg);
  };

  return (t: number) => {
    person.updateMatrixWorld(true);
    ahead.set(0, 0, 1).transformDirection(person.matrixWorld).normalize();
    left.crossVectors(WORLD_UP, ahead);
    if (left.lengthSq() < EPS_SQ) left.set(1, 0, 0);
    else left.normalize();

    const { along, off } = flickAt(t, period);
    const angles = [0.1, 0.34, 0.36 + 0.02 * Math.sin(t * 1.3)] as const;
    for (let i = 0; i < bow.length; i++) {
      bow[i]?.(left, angles[i]!);
    }
    person.updateMatrixWorld(true);

    at(spine2, chest);
    at(head, eyes).addScaledVector(ahead, 0.09);
    centre
      .copy(chest)
      .addScaledVector(ahead, 0.34)
      .addScaledVector(left, -0.04)
      .addScaledVector(WORLD_UP, -0.01);

    face.subVectors(eyes, centre);
    if (face.lengthSq() < EPS_SQ) face.set(0, 1, 0);
    else face.normalize();
    up.copy(WORLD_UP).addScaledVector(face, -face.y);
    if (up.lengthSq() < EPS_SQ) orthogonalFallback(face, up);
    else up.normalize();
    up.applyAxisAngle(face, 0.12);
    right.crossVectors(up, face).normalize();

    phoneWorld
      .makeBasis(rightNeg.copy(right).negate(), up, faceNeg.copy(face).negate())
      .setPosition(tmp.copy(centre).addScaledVector(up, -phoneSize.h / 2));
    writePropWorldMatrix(phone, phoneWorld, phoneParentInv);

    at(leftUpLeg, hip);
    at(leftLeg, knee);
    lap.lerpVectors(hip, knee, 0.42).addScaledVector(WORLD_UP, 0.08);
    toKnee.subVectors(knee, hip);
    if (toKnee.lengthSq() > EPS_SQ) toKnee.normalize();
    else toKnee.copy(ahead);
    toKnee.addScaledVector(left, -0.35);
    elbow
      .copy(chest)
      .addScaledVector(left, 0.45)
      .addScaledVector(WORLD_UP, -0.45)
      .addScaledVector(ahead, -0.12);
    restReach(lap, elbow, 1, tmp.copy(lap).addScaledVector(toKnee, 0.2));
    restPalm(new THREE.Vector3(0, -1, 0), 1);
    restOpen(0.7);

    fingersWay
      .copy(up)
      .multiplyScalar(Math.cos(slant))
      .addScaledVector(right, -Math.sin(slant));
    const palmLength = at(rightHand, t1).distanceTo(at(rightMiddle1, t2));
    knuckles
      .copy(centre)
      .addScaledVector(right, phoneSize.w / 2 - 0.05)
      .addScaledVector(up, -0.018)
      .addScaledVector(face, -phoneSize.thick / 2 - 0.014);
    wrist.copy(knuckles).addScaledVector(fingersWay, -palmLength);
    elbow.copy(chest).addScaledVector(left, -0.32).addScaledVector(WORLD_UP, -0.5);
    reach(wrist, elbow, 1, tmp.copy(wrist).addScaledVector(fingersWay, 0.2));
    palm(face, 1);
    straighten(1);
    person.updateMatrixWorld(true);

    for (const f of fingers) {
      fingerDir.subVectors(at(f.next, t2), at(f.root, t1));
      if (fingerDir.lengthSq() < EPS_SQ) continue;
      fingerDir.normalize();
      hinge.crossVectors(fingerDir, face);
      if (hinge.lengthSq() < EPS_SQ) continue;
      hinge.normalize();
      for (const j of f.joints) j.bend(hinge, j.angle);
    }

    pad
      .copy(centre)
      .addScaledVector(face, phoneSize.thick / 2 + 0.009 + 0.012 * off)
      .addScaledVector(right, 0.006)
      .addScaledVector(up, -0.022 + 0.036 * along);

    for (let round = 0; round < 10; round++) {
      for (const j of [2, 1, 0] as const) {
        at(thumbBones[j]!, fromPos);
        aVec.subVectors(tipWorld(), fromPos);
        bVec.subVectors(pad, fromPos);
        if (aVec.lengthSq() < EPS_SQ || bVec.lengthSq() < EPS_SQ) continue;
        aVec.normalize();
        bVec.normalize();
        hinge.crossVectors(aVec, bVec);
        if (hinge.length() > 1e-5) {
          thumbTurns[j]!(hinge.normalize(), aVec.angleTo(bVec) * thumbShare[j]!);
        }
      }
    }
    person.updateMatrixWorld(true);
  };
}

const RAD2DEG = 180 / Math.PI;

export const ANATOMY_LIMITS = {
  elbowMinDeg: 10,
  elbowMaxDeg: 152,
  wristBendMaxDeg: 50,
  wristRollMaxDeg: 45,
  forearmTwistMaxDeg: 52,
  upperArmTwistMaxDeg: 52,
  armRaiseMaxDeg: 105,
  skinStretchMax: 2.0,
  skinCrushMax: 3.0,
  maxDegPerFrame: 35,
} as const;

export type AnatomyLimits = typeof ANATOMY_LIMITS;

export interface AuditArmAnatomyOptions extends BoneLookupOptions {
  sides?: readonly HandSide[];
  clip?: THREE.AnimationClip;
  sampleRate?: number;
  steps?: number;
  skinnedMesh?: THREE.SkinnedMesh;
  checkSkin?: boolean;
  limits?: Partial<Record<keyof AnatomyLimits, number>>;
}

export interface ArmSideAuditResult {
  side: HandSide;
  elbowFlexDeg: number;
  elbowMinDeg: number;
  elbowMaxDeg: number;
  armRaiseDeg: number;
  upperArmTwistDeg: number;
  forearmTwistDeg: number;
  wristBendDeg: number;
  wristRollDeg: number;
  maxDegPerFrame: number;
  skinStretchP99: number;
  skinCrushP99: number;
  skinEdgeCount: number;
}

export interface ArmAnatomyViolation {
  side: HandSide;
  metric: keyof AnatomyLimits;
  value: number;
  limit: number;
  time: number;
  message: string;
}

export interface ArmAnatomyAuditResult {
  passed: boolean;
  sides: Partial<Record<HandSide, ArmSideAuditResult>>;
  violations: ArmAnatomyViolation[];
  limits: Record<keyof AnatomyLimits, number>;
}

const _arcV0 = new THREE.Vector3();
const _arcV1 = new THREE.Vector3();
const _arcAxis = new THREE.Vector3();
const _arcDir = new THREE.Vector3();

export function arcAboutShoulder(
  shoulderPos: THREE.Vector3,
  fromWorld: THREE.Vector3,
  toWorld: THREE.Vector3,
  u: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const t = THREE.MathUtils.clamp(Number.isFinite(u) ? u : 0, 0, 1);
  _arcV0.subVectors(fromWorld, shoulderPos);
  _arcV1.subVectors(toWorld, shoulderPos);
  const r0 = _arcV0.length();
  const r1 = _arcV1.length();
  if (r0 < 1e-8 || r1 < 1e-8) {
    return out.lerpVectors(fromWorld, toWorld, t);
  }
  _arcV0.divideScalar(r0);
  _arcV1.divideScalar(r1);
  const dot = THREE.MathUtils.clamp(_arcV0.dot(_arcV1), -1, 1);
  if (dot > 0.99995) {
    _arcDir.lerpVectors(_arcV0, _arcV1, t).normalize();
  } else if (dot < -0.9999) {
    orthogonalFallback(_arcV0, _arcAxis);
    _arcDir.copy(_arcV0).applyAxisAngle(_arcAxis, Math.PI * t);
  } else {
    const theta = Math.acos(dot);
    const sinTheta = Math.sin(theta);
    const w0 = Math.sin((1 - t) * theta) / sinTheta;
    const w1 = Math.sin(t * theta) / sinTheta;
    _arcDir.copy(_arcV0).multiplyScalar(w0).addScaledVector(_arcV1, w1).normalize();
  }
  const radius = THREE.MathUtils.lerp(r0, r1, t);
  return out.copy(shoulderPos).addScaledVector(_arcDir, radius);
}

const _seatDefLocal = new THREE.Vector3();
const _seatTgtLocal = new THREE.Vector3();

export function seatGripInParentSpace(
  handGroup: THREE.Object3D,
  parent: THREE.Object3D | null | undefined,
  deformedPadWorld: THREE.Vector3,
  targetPadWorld: THREE.Vector3,
  outDelta = new THREE.Vector3(),
): THREE.Vector3 {
  const refParent = parent ?? handGroup.parent;
  if (refParent) {
    refParent.updateWorldMatrix(true, false);
    _seatDefLocal.copy(deformedPadWorld);
    _seatTgtLocal.copy(targetPadWorld);
    refParent.worldToLocal(_seatDefLocal);
    refParent.worldToLocal(_seatTgtLocal);
    outDelta.subVectors(_seatTgtLocal, _seatDefLocal);
  } else {
    outDelta.subVectors(targetPadWorld, deformedPadWorld);
  }
  handGroup.position.add(outDelta);
  handGroup.updateMatrix();
  handGroup.updateMatrixWorld(true);
  return outDelta;
}

interface BindBoneData {
  qBindLocal: THREE.Quaternion;
  worldBind: THREE.Matrix4;
}

function resolveBindBoneData(
  person: THREE.Object3D,
  bone: THREE.Object3D,
): BindBoneData | null {
  let result: BindBoneData | null = null;
  person.traverse((node) => {
    if (result || !(node instanceof THREE.SkinnedMesh) || !node.skeleton) return;
    const { bones, boneInverses } = node.skeleton;
    const idx = bones.indexOf(bone as THREE.Bone);
    if (idx < 0) return;
    const inv = boneInverses[idx];
    if (!inv || Math.abs(inv.determinant()) < 1e-12) return;
    const toPerson = resolveSkeletonBindToPerson(person, node);
    const childBind = toPerson.clone().multiply(inv.clone().invert());
    const parentIdx = bone.parent ? bones.indexOf(bone.parent as THREE.Bone) : -1;
    let qBindLocal = bone.quaternion.clone();
    if (parentIdx >= 0 && boneInverses[parentIdx] && Math.abs(boneInverses[parentIdx]!.determinant()) >= 1e-12) {
      const localBind = boneInverses[parentIdx]!.clone().multiply(inv.clone().invert());
      qBindLocal = new THREE.Quaternion();
      localBind.decompose(new THREE.Vector3(), qBindLocal, new THREE.Vector3());
      qBindLocal.normalize();
    }
    result = { qBindLocal, worldBind: childBind };
  });
  return result;
}

function measureSwingTwistDeg(
  currentLocal: THREE.Quaternion,
  bindLocal: THREE.Quaternion,
  axisLocal: THREE.Vector3,
): { swingDeg: number; twistDeg: number } {
  const delta = bindLocal.clone().invert().multiply(currentLocal).normalize();
  const dot = axisLocal.x * delta.x + axisLocal.y * delta.y + axisLocal.z * delta.z;
  const twist = new THREE.Quaternion(axisLocal.x * dot, axisLocal.y * dot, axisLocal.z * dot, delta.w);
  const lenSq = twist.lengthSq();
  if (lenSq <= 1e-12) {
    return {
      swingDeg: 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(delta.w), 0, 1)) * RAD2DEG,
      twistDeg: 0,
    };
  }
  twist.normalize();
  const swing = delta.clone().multiply(twist.clone().invert());
  return {
    swingDeg: 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(swing.w), 0, 1)) * RAD2DEG,
    twistDeg: 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(twist.w), 0, 1)) * RAD2DEG,
  };
}

function classifyArmSkinRegion(boneName: string, side: HandSide, prefix: string): string | null {
  const clean = prefix && boneName.startsWith(prefix) ? boneName.slice(prefix.length) : boneName;
  const sideLetter = side === "Left" ? "L" : "R";
  if (new RegExp(`^${side}(Arm|ForeArm)$`, "i").test(clean)) {
    return `${clean.toLowerCase()}.${sideLetter}`;
  }
  if (new RegExp(`^${side}Hand$`, "i").test(clean)) {
    return `hand.${sideLetter}`;
  }
  if (new RegExp(`^${side}Hand(Thumb|Index|Middle|Ring|Pinky)\\d*$`, "i").test(clean)) {
    return `finger.${sideLetter}`;
  }
  const hg = clean.match(new RegExp(`^(upper_arm|forearm|hand|f_[a-z]+|thumb)(?:\\.\\d+)?\\.${sideLetter}$`, "i"));
  if (hg) {
    const part = hg[1]!.toLowerCase();
    const norm = part.startsWith("f_") || part === "thumb" ? "finger" : part;
    return `${norm}.${sideLetter}`;
  }
  return null;
}

interface SkinArmEdgeSet {
  mesh: THREE.SkinnedMesh;
  edgesBySide: Record<HandSide, { a: number; b: number; region: string; bindLen: number }[]>;
  vertsBySide: Record<HandSide, number[]>;
}

function buildSkinArmEdgeSet(
  rig: THREE.Object3D,
  mesh: THREE.SkinnedMesh,
  prefix: string,
): SkinArmEdgeSet | null {
  const geom = mesh.geometry;
  const pos = geom.getAttribute("position");
  const skinIndex = geom.getAttribute("skinIndex");
  const skinWeight = geom.getAttribute("skinWeight");
  if (!pos || !skinIndex || !skinWeight || !mesh.skeleton) return null;

  const bones = mesh.skeleton.bones;
  const boneSides = bones.map((b) => {
    for (const s of ["Left", "Right"] as const) {
      const reg = classifyArmSkinRegion(b.name, s, prefix);
      if (reg) return { side: s, region: reg };
    }
    return null;
  });

  const vertDomBone = new Int32Array(pos.count).fill(-1);
  const vertRegion = Array.from<{ side: HandSide; region: string } | null>({ length: pos.count });
  for (let i = 0; i < pos.count; i++) {
    let bestIdx = -1;
    let bestW = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      if (w > bestW) {
        bestW = w;
        bestIdx = skinIndex.getComponent(i, k);
      }
    }
    vertDomBone[i] = bestIdx;
    vertRegion[i] = bestIdx >= 0 && bestW > 0.25 ? (boneSides[bestIdx] ?? null) : null;
  }

  const index = geom.getIndex();
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
  const seen = new Set<string>();
  const rawEdges: Record<HandSide, { a: number; b: number; region: string; domBone: number }[]> = {
    Left: [],
    Right: [],
  };
  const vertSets: Record<HandSide, Set<number>> = {
    Left: new Set(),
    Right: new Set(),
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    for (const [a, b] of [
      [i0, i1],
      [i1, i2],
      [i2, i0],
    ] as const) {
      const ra = vertRegion[a];
      const rb = vertRegion[b];
      if (!ra || !rb || ra.side !== rb.side) continue;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const domBone = vertDomBone[a] >= 0 ? vertDomBone[a]! : vertDomBone[b]!;
      rawEdges[ra.side].push({ a, b, region: ra.region, domBone });
      vertSets[ra.side].add(a);
      vertSets[ra.side].add(b);
    }
  }

  if (rawEdges.Left.length === 0 && rawEdges.Right.length === 0) return null;

  rig.updateMatrixWorld(true);
  mesh.updateMatrixWorld(true);
  mesh.skeleton.update();

  const preWorld = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
  const boneSkinMatrices = new Map<number, THREE.Matrix4>();
  const getBoneSkinMatrix = (boneIdx: number): THREE.Matrix4 => {
    const cached = boneSkinMatrices.get(boneIdx);
    if (cached) return cached;
    const bone = bones[boneIdx];
    const inv = mesh.skeleton.boneInverses[boneIdx];
    const m = new THREE.Matrix4();
    if (bone && inv) {
      m.copy(preWorld).multiply(bone.matrixWorld).multiply(inv).multiply(mesh.bindMatrix);
      if (Math.abs(m.determinant()) < 1e-12) m.copy(mesh.matrixWorld);
    } else {
      m.copy(mesh.matrixWorld);
    }
    boneSkinMatrices.set(boneIdx, m);
    return m;
  };

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const geomCache = new Map<number, THREE.Vector3>();
  for (const s of ["Left", "Right"] as const) {
    for (const idx of vertSets[s]) {
      if (!geomCache.has(idx)) {
        geomCache.set(
          idx,
          THREE.Mesh.prototype.getVertexPosition.call(mesh, idx, new THREE.Vector3()),
        );
      }
    }
  }

  const measureBindEdge = (e: { a: number; b: number; region: string; domBone: number }) => {
    const skinMat = getBoneSkinMatrix(e.domBone);
    tmpA.copy(geomCache.get(e.a)!).applyMatrix4(skinMat);
    tmpB.copy(geomCache.get(e.b)!).applyMatrix4(skinMat);
    return { a: e.a, b: e.b, region: e.region, bindLen: Math.max(1e-6, tmpA.distanceTo(tmpB)) };
  };

  const edgesBySide: SkinArmEdgeSet["edgesBySide"] = {
    Left: rawEdges.Left.map(measureBindEdge),
    Right: rawEdges.Right.map(measureBindEdge),
  };

  return {
    mesh,
    edgesBySide,
    vertsBySide: {
      Left: [...vertSets.Left],
      Right: [...vertSets.Right],
    },
  };
}

export function auditArmAnatomy(
  rig: THREE.Object3D,
  opts: AuditArmAnatomyOptions = {},
): ArmAnatomyAuditResult {
  const prefix = opts.bonePrefix ?? DEFAULT_PREFIX;
  const sides = opts.sides ?? (["Left", "Right"] as const);
  const limits: Record<keyof AnatomyLimits, number> = {
    ...ANATOMY_LIMITS,
    ...opts.limits,
  };

  rig.updateMatrixWorld(true);
  const chestBone =
    findBone(rig, "Spine2", prefix) ??
    findBone(rig, "Spine1", prefix) ??
    findBone(rig, "Spine", prefix) ??
    rig;
  const chestBind = chestBone !== rig ? resolveBindBoneData(rig, chestBone) : null;
  const chestDownLocal = new THREE.Vector3(0, -1, 0);
  if (chestBind) {
    const qChestBind = new THREE.Quaternion();
    chestBind.worldBind.decompose(new THREE.Vector3(), qChestBind, new THREE.Vector3());
    chestDownLocal.set(0, -1, 0).applyQuaternion(qChestBind.invert()).normalize();
  } else {
    const rigDown = new THREE.Vector3(0, -1, 0)
      .applyQuaternion(rig.getWorldQuaternion(new THREE.Quaternion()))
      .normalize();
    const qChestNow = chestBone.getWorldQuaternion(new THREE.Quaternion());
    chestDownLocal.copy(rigDown).applyQuaternion(qChestNow.invert()).normalize();
  }

  const candidateMeshes: THREE.SkinnedMesh[] = [];
  if (opts.skinnedMesh) {
    candidateMeshes.push(opts.skinnedMesh);
  } else if (opts.checkSkin ?? true) {
    rig.traverse((o) => {
      if (
        o instanceof THREE.SkinnedMesh &&
        o.geometry.getAttribute("skinIndex") &&
        o.geometry.getAttribute("skinWeight") &&
        o.skeleton
      ) {
        candidateMeshes.push(o);
      }
    });
  }
  const skinEdgeSets: SkinArmEdgeSet[] = [];
  if (opts.checkSkin ?? true) {
    for (const candidate of candidateMeshes) {
      const built = buildSkinArmEdgeSet(rig, candidate, prefix);
      if (built) skinEdgeSets.push(built);
    }
  }

  interface SideContext {
    side: HandSide;
    shoulder?: THREE.Object3D;
    upper: THREE.Object3D;
    fore: THREE.Object3D;
    hand: THREE.Object3D;
    upperBindQ: THREE.Quaternion;
    foreBindQ: THREE.Quaternion;
    handBindQ: THREE.Quaternion;
    upperAxisLocal: THREE.Vector3;
    foreAxisLocal: THREE.Vector3;
    handAxisLocal: THREE.Vector3;
    prevQuats?: [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion, THREE.Quaternion];
    stats: ArmSideAuditResult;
  }

  const contexts: SideContext[] = [];
  for (const side of sides) {
    const upper = findBone(rig, `${side}Arm`, prefix);
    const fore = findBone(rig, `${side}ForeArm`, prefix);
    const hand = findBone(rig, `${side}Hand`, prefix);
    if (!upper || !fore || !hand) continue;
    const shoulder = findBone(rig, `${side}Shoulder`, prefix);
    const finger =
      findBone(rig, `${side}HandMiddle1`, prefix) ??
      findBone(rig, `${side}HandIndex1`, prefix);

    const uBind = resolveBindBoneData(rig, upper);
    const fBind = resolveBindBoneData(rig, fore);
    const hBind = resolveBindBoneData(rig, hand);
    const kBind = finger ? resolveBindBoneData(rig, finger) : null;

    const axisInBind = (
      parentBind: BindBoneData | null,
      childBind: BindBoneData | null,
      parentBone: THREE.Object3D,
      childBone?: THREE.Object3D,
    ): THREE.Vector3 => {
      if (parentBind && childBind) {
        const pPos = new THREE.Vector3().setFromMatrixPosition(parentBind.worldBind);
        const cPos = new THREE.Vector3().setFromMatrixPosition(childBind.worldBind);
        const pQuat = new THREE.Quaternion();
        parentBind.worldBind.decompose(new THREE.Vector3(), pQuat, new THREE.Vector3());
        const d = cPos.sub(pPos).applyQuaternion(pQuat.invert());
        if (d.lengthSq() > EPS_SQ) return d.normalize();
      }
      if (childBone) {
        const d = childBone.position.clone();
        if (d.lengthSq() > EPS_SQ) return d.normalize();
      }
      const fallback = new THREE.Vector3(side === "Left" ? 1 : -1, 0, 0);
      return fallback.applyQuaternion(parentBone.quaternion.clone().invert()).normalize();
    };

    const upperAxisLocal = axisInBind(uBind, fBind, upper, fore);
    const foreAxisLocal = axisInBind(fBind, hBind, fore, hand);
    let handAxisLocal = axisInBind(hBind, kBind, hand, finger);
    if (!kBind && fBind && hBind) {
      const fPos = new THREE.Vector3().setFromMatrixPosition(fBind.worldBind);
      const hPos = new THREE.Vector3().setFromMatrixPosition(hBind.worldBind);
      const hQuat = new THREE.Quaternion();
      hBind.worldBind.decompose(new THREE.Vector3(), hQuat, new THREE.Vector3());
      const d = hPos.sub(fPos).applyQuaternion(hQuat.invert());
      if (d.lengthSq() > EPS_SQ) handAxisLocal = d.normalize();
    }

    contexts.push({
      side,
      shoulder,
      upper,
      fore,
      hand,
      upperBindQ: uBind ? uBind.qBindLocal : upper.quaternion.clone(),
      foreBindQ: fBind ? fBind.qBindLocal : fore.quaternion.clone(),
      handBindQ: hBind ? hBind.qBindLocal : hand.quaternion.clone(),
      upperAxisLocal,
      foreAxisLocal,
      handAxisLocal,
      stats: {
        side,
        elbowFlexDeg: 0,
        elbowMinDeg: Infinity,
        elbowMaxDeg: -Infinity,
        armRaiseDeg: 0,
        upperArmTwistDeg: 0,
        forearmTwistDeg: 0,
        wristBendDeg: 0,
        wristRollDeg: 0,
        maxDegPerFrame: 0,
        skinStretchP99: 1,
        skinCrushP99: 1,
        skinEdgeCount: skinEdgeSets.reduce((acc, s) => acc + s.edgesBySide[side].length, 0),
      },
    });
  }

  const violations: ArmAnatomyViolation[] = [];
  const violationSeen = new Set<string>();
  const recordViolation = (
    side: HandSide,
    metric: keyof AnatomyLimits,
    value: number,
    limit: number,
    time: number,
    op: ">" | "<",
  ) => {
    const key = `${side}:${metric}`;
    if (violationSeen.has(key)) return;
    violationSeen.add(key);
    violations.push({
      side,
      metric,
      value,
      limit,
      time,
      message: `${side} ${metric} ${value.toFixed(1)} ${op} ${limit}`,
    });
  };

  const sPos = new THREE.Vector3();
  const ePos = new THREE.Vector3();
  const hPos = new THREE.Vector3();
  const uDir = new THREE.Vector3();
  const fDir = new THREE.Vector3();
  const chestQ = new THREE.Quaternion();
  const chestDown = new THREE.Vector3();
  const vertWorld = new THREE.Vector3();
  const skinnedCaches = new Map<SkinArmEdgeSet, Map<number, THREE.Vector3>>();

  const evaluateFrame = (time: number, isMultiFrame: boolean) => {
    rig.updateMatrixWorld(true);
    chestBone.getWorldQuaternion(chestQ);
    chestDown.copy(chestDownLocal).applyQuaternion(chestQ).normalize();

    for (const edgeSet of skinEdgeSets) {
      edgeSet.mesh.updateMatrixWorld(true);
      edgeSet.mesh.skeleton.update();
      let cache = skinnedCaches.get(edgeSet);
      if (!cache) {
        cache = new Map<number, THREE.Vector3>();
        skinnedCaches.set(edgeSet, cache);
      } else {
        cache.clear();
      }
      for (const ctx of contexts) {
        for (const idx of edgeSet.vertsBySide[ctx.side]) {
          if (!cache.has(idx)) {
            cache.set(
              idx,
              edgeSet.mesh.getVertexPosition(idx, vertWorld).applyMatrix4(edgeSet.mesh.matrixWorld).clone(),
            );
          }
        }
      }
    }

    for (const ctx of contexts) {
      ctx.upper.getWorldPosition(sPos);
      ctx.fore.getWorldPosition(ePos);
      ctx.hand.getWorldPosition(hPos);
      uDir.subVectors(ePos, sPos);
      fDir.subVectors(hPos, ePos);

      const elbowFlex =
        uDir.lengthSq() > EPS_SQ && fDir.lengthSq() > EPS_SQ
          ? uDir.angleTo(fDir) * RAD2DEG
          : 0;
      const armRaise =
        uDir.lengthSq() > EPS_SQ
          ? Math.acos(THREE.MathUtils.clamp(uDir.clone().normalize().dot(chestDown), -1, 1)) * RAD2DEG
          : 0;

      const uTwist = measureSwingTwistDeg(ctx.upper.quaternion, ctx.upperBindQ, ctx.upperAxisLocal).twistDeg;
      const fTwist = measureSwingTwistDeg(ctx.fore.quaternion, ctx.foreBindQ, ctx.foreAxisLocal).twistDeg;
      const wrist = measureSwingTwistDeg(ctx.hand.quaternion, ctx.handBindQ, ctx.handAxisLocal);

      ctx.stats.elbowFlexDeg = Math.max(ctx.stats.elbowFlexDeg, elbowFlex);
      ctx.stats.elbowMinDeg = Math.min(ctx.stats.elbowMinDeg, elbowFlex);
      ctx.stats.elbowMaxDeg = Math.max(ctx.stats.elbowMaxDeg, elbowFlex);
      ctx.stats.armRaiseDeg = Math.max(ctx.stats.armRaiseDeg, armRaise);
      ctx.stats.upperArmTwistDeg = Math.max(ctx.stats.upperArmTwistDeg, uTwist);
      ctx.stats.forearmTwistDeg = Math.max(ctx.stats.forearmTwistDeg, fTwist);
      ctx.stats.wristBendDeg = Math.max(ctx.stats.wristBendDeg, wrist.swingDeg);
      ctx.stats.wristRollDeg = Math.max(ctx.stats.wristRollDeg, wrist.twistDeg);

      if (elbowFlex < limits.elbowMinDeg) {
        recordViolation(ctx.side, "elbowMinDeg", elbowFlex, limits.elbowMinDeg, time, "<");
      }
      if (elbowFlex > limits.elbowMaxDeg) {
        recordViolation(ctx.side, "elbowMaxDeg", elbowFlex, limits.elbowMaxDeg, time, ">");
      }
      if (armRaise > limits.armRaiseMaxDeg) {
        recordViolation(ctx.side, "armRaiseMaxDeg", armRaise, limits.armRaiseMaxDeg, time, ">");
      }
      if (uTwist > limits.upperArmTwistMaxDeg) {
        recordViolation(ctx.side, "upperArmTwistMaxDeg", uTwist, limits.upperArmTwistMaxDeg, time, ">");
      }
      if (fTwist > limits.forearmTwistMaxDeg) {
        recordViolation(ctx.side, "forearmTwistMaxDeg", fTwist, limits.forearmTwistMaxDeg, time, ">");
      }
      if (wrist.swingDeg > limits.wristBendMaxDeg) {
        recordViolation(ctx.side, "wristBendMaxDeg", wrist.swingDeg, limits.wristBendMaxDeg, time, ">");
      }
      if (wrist.twistDeg > limits.wristRollMaxDeg) {
        recordViolation(ctx.side, "wristRollMaxDeg", wrist.twistDeg, limits.wristRollMaxDeg, time, ">");
      }

      if (isMultiFrame) {
        const curQuats: [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion, THREE.Quaternion] = [
          (ctx.shoulder ?? ctx.upper).quaternion.clone(),
          ctx.upper.quaternion.clone(),
          ctx.fore.quaternion.clone(),
          ctx.hand.quaternion.clone(),
        ];
        if (ctx.prevQuats) {
          for (let qIdx = 0; qIdx < 4; qIdx++) {
            const dot = THREE.MathUtils.clamp(Math.abs(curQuats[qIdx]!.dot(ctx.prevQuats[qIdx]!)), 0, 1);
            const deg = 2 * Math.acos(dot) * RAD2DEG;
            if (deg > ctx.stats.maxDegPerFrame) ctx.stats.maxDegPerFrame = deg;
            if (deg > limits.maxDegPerFrame) {
              recordViolation(ctx.side, "maxDegPerFrame", deg, limits.maxDegPerFrame, time, ">");
            }
          }
        }
        ctx.prevQuats = curQuats;
      }

      if (skinEdgeSets.length > 0) {
        const byRegion = new Map<string, number[]>();
        for (const edgeSet of skinEdgeSets) {
          const edges = edgeSet.edgesBySide[ctx.side];
          if (edges.length === 0) continue;
          const cache = skinnedCaches.get(edgeSet)!;
          for (const edge of edges) {
            const pa = cache.get(edge.a)!;
            const pb = cache.get(edge.b)!;
            const ratio = pa.distanceTo(pb) / edge.bindLen;
            const regKey = `${edgeSet.mesh.uuid}:${edge.region}`;
            let arr = byRegion.get(regKey);
            if (!arr) {
              arr = [];
              byRegion.set(regKey, arr);
            }
            arr.push(ratio);
          }
        }
        for (const list of byRegion.values()) {
          list.sort((a, b) => a - b);
          const p99Stretch = list[Math.min(list.length - 1, Math.floor(list.length * 0.99))]!;
          const p01Ratio = Math.max(1e-6, list[Math.floor(list.length * 0.01)]!);
          const p99Crush = 1 / p01Ratio;
          if (p99Stretch > ctx.stats.skinStretchP99) ctx.stats.skinStretchP99 = p99Stretch;
          if (p99Crush > ctx.stats.skinCrushP99) ctx.stats.skinCrushP99 = p99Crush;
          if (p99Stretch > limits.skinStretchMax) {
            recordViolation(ctx.side, "skinStretchMax", p99Stretch, limits.skinStretchMax, time, ">");
          }
          if (p99Crush > limits.skinCrushMax) {
            recordViolation(ctx.side, "skinCrushMax", p99Crush, limits.skinCrushMax, time, ">");
          }
        }
      }
    }
  };

  if (opts.clip && opts.clip.duration > 0) {
    const saved: { bone: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }[] = [];
    rig.traverse((o) => {
      if (o instanceof THREE.Bone) {
        saved.push({ bone: o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
      }
    });
    const rateRaw = opts.sampleRate ?? 30;
    const rate = Math.max(1, Number.isFinite(rateRaw) ? rateRaw : 30);
    const stepsRaw = opts.steps ?? opts.clip.duration * rate;
    const steps = Math.max(1, Math.round(Number.isFinite(stepsRaw) ? stepsRaw : opts.clip.duration * rate));
    const mixer = new THREE.AnimationMixer(rig);
    const action = mixer.clipAction(opts.clip);
    action.play();
    try {
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * opts.clip.duration;
        mixer.setTime(t);
        evaluateFrame(t, true);
      }
    } finally {
      action.stop();
      mixer.stopAllAction();
      mixer.uncacheRoot(rig);
      for (const entry of saved) {
        entry.bone.position.copy(entry.p);
        entry.bone.quaternion.copy(entry.q);
        entry.bone.scale.copy(entry.s);
      }
      rig.updateMatrixWorld(true);
      for (const candidate of candidateMeshes) {
        candidate.skeleton.update();
      }
    }
  } else {
    evaluateFrame(0, false);
  }

  const sidesOut: Partial<Record<HandSide, ArmSideAuditResult>> = {};
  for (const ctx of contexts) {
    if (!Number.isFinite(ctx.stats.elbowMinDeg)) ctx.stats.elbowMinDeg = 0;
    if (!Number.isFinite(ctx.stats.elbowMaxDeg)) ctx.stats.elbowMaxDeg = 0;
    sidesOut[ctx.side] = ctx.stats;
  }

  return {
    passed: violations.length === 0,
    sides: sidesOut,
    violations,
    limits,
  };
}
