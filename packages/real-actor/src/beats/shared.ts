import * as THREE from "three";

import { bendBone, boneBasis, matrixWorldTurn } from "../ik";
import { motionFor, type MotionLibrary } from "../person";
import type { ActSpec } from "../perform";
import type {
  BoneLookup,
  BuriedFaceHandle,
  BuriedFaceUpdateOpts,
  FingerRestMap,
  HeadBasis,
  ParabolicHopOptions,
  RetargetMotionOptions,
  ScaledActOptions,
  SeatedUpperActOptions,
  Side,
  SwingLimbReach,
} from "./types";

const DEFAULT_PREFIX = "mixamorig";
const FINGER_NAMES = ["Index", "Middle", "Ring", "Pinky"] as const;
const FINGER_SEGMENTS = [1, 2, 3] as const;
const SIDES: readonly Side[] = ["Left", "Right"];
const EPS_SQ = 1e-12;
const WORLD_FWD = new THREE.Vector3(0, 0, 1);
const WORLD_RIGHT = new THREE.Vector3(1, 0, 0);

const scratchFull = new THREE.Quaternion();
const scratchSwing = new THREE.Quaternion();
const scratchParentQ = new THREE.Quaternion();
const scratchWorldQ = new THREE.Quaternion();

const cachedFingerRests = new WeakMap<THREE.Object3D, Map<string, FingerRestMap>>();

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildUpperTrackPattern(bonePrefix?: string): RegExp {
  const prefixGroup =
    bonePrefix === undefined
      ? `(?:${DEFAULT_PREFIX})?`
      : bonePrefix === ""
        ? ""
        : `(?:${escapeRegExp(bonePrefix)}|${DEFAULT_PREFIX})?`;
  return new RegExp(
    `^${prefixGroup}(Spine1|Spine2|Neck|Head|(Left|Right)(Shoulder|Arm|ForeArm|Hand).*)\\.`,
  );
}

function orthogonalFallback(dir: THREE.Vector3, hint: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.copy(hint).addScaledVector(dir, -hint.dot(dir));
  if (out.lengthSq() >= EPS_SQ) return out.normalize();
  const ref = Math.abs(dir.z) < 0.9 ? WORLD_FWD : WORLD_RIGHT;
  return out.crossVectors(ref, dir).normalize();
}

function turnBone(
  bone: THREE.Object3D,
  from: THREE.Vector3,
  to: THREE.Vector3,
  weight: number,
): void {
  if (!Number.isFinite(weight) || weight <= 0) return;
  if (from.lengthSq() < EPS_SQ || to.lengthSq() < EPS_SQ) return;
  const w = Math.min(1, weight);
  scratchFull.setFromUnitVectors(from.normalize(), to.normalize());
  scratchSwing.identity().slerp(scratchFull, w);
  bone.updateWorldMatrix(true, false);
  if (bone.parent) matrixWorldTurn(bone.parent, scratchParentQ);
  else scratchParentQ.identity();
  matrixWorldTurn(bone, scratchWorldQ);
  bone.quaternion.copy(scratchParentQ.invert().multiply(scratchSwing.multiply(scratchWorldQ)));
  bone.updateMatrixWorld(true);
}

function isHipsPositionTrack(trackName: string, bonePrefix?: string): boolean {
  if (!trackName.endsWith(".position")) return true;
  if (trackName.startsWith(`${DEFAULT_PREFIX}Hips.`) || trackName.startsWith("Hips.")) return true;
  return Boolean(bonePrefix && trackName.startsWith(`${bonePrefix}Hips.`));
}

export function ramp(t: number, from: number, to: number): number {
  const x = Math.min(1, Math.max(0, (t - from) / Math.max(1e-6, to - from)));
  return x * x * (3 - 2 * x);
}

export function lin(t: number, from: number, to: number): number {
  return Math.min(1, Math.max(0, (t - from) / Math.max(1e-6, to - from)));
}

export function findBone(
  person: THREE.Object3D,
  name: string,
  bonePrefix = DEFAULT_PREFIX,
): THREE.Object3D | undefined {
  const preferred = bonePrefix && !name.startsWith(bonePrefix) ? `${bonePrefix}${name}` : name;
  const foundPreferred = person.getObjectByName(preferred);
  if (foundPreferred) return foundPreferred;

  const mixamo = name.startsWith(DEFAULT_PREFIX) ? name : `${DEFAULT_PREFIX}${name}`;
  if (mixamo !== preferred) {
    const foundMixamo = person.getObjectByName(mixamo);
    if (foundMixamo) return foundMixamo;
  }

  if (name !== preferred && name !== mixamo) {
    return person.getObjectByName(name);
  }
  return undefined;
}

export function resolveBone(
  person: THREE.Object3D,
  name: string,
  bonePrefix = DEFAULT_PREFIX,
): THREE.Object3D {
  const bone = findBone(person, name, bonePrefix);
  if (!bone) {
    const label = bonePrefix && !name.startsWith(bonePrefix) ? `${bonePrefix}${name}` : name;
    throw new Error(`${person.name || "actor"} has no ${label} bone`);
  }
  return bone;
}

export function worldOf(
  person: THREE.Object3D,
  boneName: string,
  out = new THREE.Vector3(),
  bonePrefix?: string,
): THREE.Vector3 {
  const bone = resolveBone(person, boneName, bonePrefix);
  bone.updateWorldMatrix(true, false);
  return bone.getWorldPosition(out);
}

export function swingLimbReach(
  person: THREE.Object3D,
  root: string,
  middle: string,
  end: string,
  tip: string,
  opts?: BoneLookup,
): SwingLimbReach {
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
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();

  return (target: THREE.Vector3, pole: THREE.Vector3, weight = 1, aim?: THREE.Vector3) => {
    if (!Number.isFinite(weight) || weight <= 0) return;
    const w = Math.min(1, weight);
    person.updateMatrixWorld(true);
    upper.getWorldPosition(S);
    fore.getWorldPosition(E);
    hand.getWorldPosition(H);

    const la = S.distanceTo(E);
    const lb = E.distanceTo(H);
    if (la < 1e-6 || lb < 1e-6) return;

    dir.subVectors(target, S);
    const rawLen = dir.length();
    if (rawLen < 1e-8) {
      dir.subVectors(H, S);
      if (dir.lengthSq() < EPS_SQ) dir.set(0, -1, 0);
    }

    const minEps = Math.min(1e-3, (la + lb) * 0.05);
    const maxReach = (la + lb) * 0.999;
    const minReach = Math.min(Math.abs(la - lb) + minEps, maxReach);
    const d = THREE.MathUtils.clamp(rawLen, minReach, maxReach);
    dir.normalize();

    const cos = THREE.MathUtils.clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1);
    bend.subVectors(pole, S);
    bend.addScaledVector(dir, -bend.dot(dir));
    if (bend.lengthSq() < EPS_SQ) {
      a.subVectors(E, S);
      orthogonalFallback(dir, a, bend);
    } else {
      bend.normalize();
    }

    elbow
      .copy(S)
      .addScaledVector(dir, la * cos)
      .addScaledVector(bend, la * Math.sqrt(Math.max(0, 1 - cos * cos)));

    turnBone(upper, a.subVectors(E, S), b.subVectors(elbow, S), w);
    fore.getWorldPosition(E);
    hand.getWorldPosition(H);
    turnBone(fore, a.subVectors(H, E), b.copy(S).addScaledVector(dir, d).sub(E), w);

    if (!aim || !finger) return;
    hand.getWorldPosition(H);
    finger.getWorldPosition(E);
    turnBone(hand, a.subVectors(E, H), b.subVectors(aim, H), w);
  };
}

export function swingArmReach(
  person: THREE.Object3D,
  side: Side,
  opts?: BoneLookup,
): SwingLimbReach {
  return swingLimbReach(
    person,
    `${side}Arm`,
    `${side}ForeArm`,
    `${side}Hand`,
    `${side}HandIndex1`,
    opts,
  );
}

export function swingLegReach(
  person: THREE.Object3D,
  side: Side,
  opts?: BoneLookup,
): SwingLimbReach {
  return swingLimbReach(
    person,
    `${side}UpLeg`,
    `${side}Leg`,
    `${side}Foot`,
    `${side}ToeBase`,
    opts,
  );
}

export function readHeadBasis(person: THREE.Object3D, bonePrefix?: string): HeadBasis {
  const head = resolveBone(person, "Head", bonePrefix);
  const basis = boneBasis(person, head.name, { bonePrefix: "" });
  const up = basis.up.lengthSq() > EPS_SQ ? basis.up : new THREE.Vector3(0, 1, 0);
  const fwd = basis.forward.lengthSq() > EPS_SQ ? basis.forward : new THREE.Vector3(0, 0, 1);
  const right = basis.right.lengthSq() > EPS_SQ ? basis.right : new THREE.Vector3(1, 0, 0);
  return {
    up,
    fwd,
    forward: fwd.clone(),
    right,
  };
}

export function captureFingerRest(person: THREE.Object3D, bonePrefix?: string): FingerRestMap {
  const meshes: THREE.SkinnedMesh[] = [];
  person.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton) meshes.push(obj);
  });

  const rest: FingerRestMap = new Map();
  const invMat = new THREE.Matrix4();
  const localMat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();

  for (const side of SIDES) {
    for (const finger of FINGER_NAMES) {
      for (const seg of FINGER_SEGMENTS) {
        const bone = findBone(person, `${side}Hand${finger}${seg}`, bonePrefix);
        if (!bone) continue;

        let captured: THREE.Quaternion | undefined;
        for (const mesh of meshes) {
          const { bones, boneInverses } = mesh.skeleton;
          const idx = bones.indexOf(bone as THREE.Bone);
          if (idx < 0 || !boneInverses[idx] || !bone.parent) continue;
          const parentIdx = bones.indexOf(bone.parent as THREE.Bone);
          if (parentIdx < 0 || !boneInverses[parentIdx]) continue;

          if (Math.abs(boneInverses[idx].determinant()) <= EPS_SQ) continue;
          invMat.copy(boneInverses[idx]).invert();
          localMat.multiplyMatrices(boneInverses[parentIdx], invMat);
          const q = new THREE.Quaternion();
          localMat.decompose(pos, q, scale);
          if (Number.isFinite(q.w) && q.lengthSq() > EPS_SQ) {
            captured = q.normalize();
            break;
          }
        }
        rest.set(bone, captured ?? bone.quaternion.clone());
      }
    }
  }
  return rest;
}

export function relaxFingers(
  person: THREE.Object3D,
  weight: number,
  rest?: FingerRestMap,
  bonePrefix?: string,
): void {
  const w = THREE.MathUtils.clamp(weight, 0, 1);
  if (!Number.isFinite(w) || w <= 0) return;

  let map = rest;
  if (!map) {
    const key = bonePrefix ?? DEFAULT_PREFIX;
    let perRig = cachedFingerRests.get(person);
    if (!perRig) {
      perRig = new Map();
      cachedFingerRests.set(person, perRig);
    }
    map = perRig.get(key);
    if (!map) {
      map = captureFingerRest(person, bonePrefix);
      perRig.set(key, map);
    }
  }

  for (const [bone, quat] of map) {
    bone.quaternion.slerp(quat, w);
  }
}

export function retargetMotion(
  person: THREE.Object3D,
  motion: MotionLibrary | THREE.AnimationClip,
  opts?: RetargetMotionOptions,
): THREE.AnimationClip {
  if (motion instanceof THREE.AnimationClip) return motion;
  const clip = opts?.clipName
    ? THREE.AnimationClip.findByName(motion.clips, opts.clipName)
    : motion.clips[opts?.clipIndex ?? 0];
  if (!clip) {
    throw new Error(
      opts?.clipName
        ? `MotionLibrary has no clip named ${opts.clipName}`
        : "MotionLibrary has no clips",
    );
  }
  return motionFor(person, clip, motion.source, motion.rig, opts?.fps ?? 30);
}

export function buildSeatedUpperAct(
  person: THREE.Object3D,
  sitClip: THREE.AnimationClip | MotionLibrary,
  talkClip: THREE.AnimationClip | MotionLibrary,
  opts?: SeatedUpperActOptions,
): ActSpec {
  const fps = opts?.fps ?? 30;
  const name = opts?.name ?? "sitTalk";
  const from = Math.max(0, opts?.from ?? 0);
  const sit = retargetMotion(person, sitClip, { fps });
  const talk = retargetMotion(person, talkClip, { fps });
  const to = opts?.to ?? talk.duration;
  const upperPattern = opts?.upperPattern ?? buildUpperTrackPattern(opts?.bonePrefix);

  const startFrame = Math.round(from * fps);
  const endFrame = Math.max(startFrame + 1, Math.round(Math.min(to, talk.duration) * fps));
  const top = THREE.AnimationUtils.subclip(talk, name, startFrame, endFrame, fps).tracks.filter(
    (track) => upperPattern.test(track.name),
  );
  const legs = sit.tracks.filter((track) => !upperPattern.test(track.name)).map((t) => t.clone());
  return { motion: new THREE.AnimationClip(name, -1, [...legs, ...top]), once: true };
}

export function buildScaledAct(clip: THREE.AnimationClip, opts?: ScaledActOptions): ActSpec {
  const rate = opts?.rate ?? 1;
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new RangeError(`buildScaledAct requires a positive finite rate, got ${rate}`);
  }
  const fps = opts?.fps ?? 30;
  const name = opts?.name ?? clip.name;
  const from = Math.max(0, opts?.from ?? 0);
  const once = opts?.once ?? false;

  const cut =
    from === 0 && opts?.to === undefined
      ? clip.clone()
      : THREE.AnimationUtils.subclip(
          clip,
          name,
          Math.round(from * fps),
          Math.max(
            Math.round(from * fps) + 1,
            Math.round(Math.min(opts?.to ?? clip.duration, clip.duration) * fps),
          ),
          fps,
        );

  cut.name = name;
  cut.tracks = cut.tracks.filter((track) => isHipsPositionTrack(track.name, opts?.bonePrefix));
  if (rate !== 1) {
    for (const track of cut.tracks) track.scale(1 / rate);
  }
  cut.resetDuration();
  return { motion: cut, once };
}

export function parabolicHop(
  elapsed: number,
  seedIndex = 0,
  opts?: ParabolicHopOptions,
): number {
  const maxWindow = opts?.maxWindow ?? 0.3;
  if (!Number.isFinite(elapsed) || elapsed <= 0 || elapsed >= maxWindow) return 0;

  const baseSpeed = opts?.baseSpeed ?? 0.55;
  const stepSpeed = opts?.stepSpeed ?? 0.07;
  const mod = Math.max(1, Math.trunc(opts?.mod ?? 5));
  const multiplier = Math.trunc(opts?.multiplier ?? 7);
  const gravityHalf = opts?.gravityHalf ?? 4.9;
  const bucket = (((Math.trunc(seedIndex) * multiplier) % mod) + mod) % mod;
  const up = baseSpeed + stepSpeed * bucket;
  return Math.max(0, up * elapsed - gravityHalf * elapsed * elapsed);
}

export function buriedFace(
  person: THREE.Object3D,
  opts?: BoneLookup,
): BuriedFaceHandle {
  const prefix = opts?.bonePrefix;
  const leftArm = resolveBone(person, "LeftArm", prefix);
  const rightArm = resolveBone(person, "RightArm", prefix);
  const headBone = resolveBone(person, "Head", prefix);
  const neckBone = resolveBone(person, "Neck", prefix);
  const spine2Bone = resolveBone(person, "Spine2", prefix);
  const spine1Bone = resolveBone(person, "Spine1", prefix);

  const spine = bendBone(person, spine1Bone.name, { bonePrefix: "" });
  const head = bendBone(person, headBone.name, { bonePrefix: "" });
  const leftReach = swingArmReach(person, "Left", { bonePrefix: prefix });
  const rightReach = swingArmReach(person, "Right", { bonePrefix: prefix });

  const left = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const chest = new THREE.Vector3();
  const face = new THREE.Vector3();
  const browUp = new THREE.Vector3();
  const wrist = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const fingers = new THREE.Vector3();
  const v = new THREE.Vector3();

  return (t: number, cover: number, updateOpts?: BuriedFaceUpdateOpts) => {
    if (!Number.isFinite(cover) || cover <= 0) return;
    const c = Math.min(1, cover);
    const lean = updateOpts?.lean ?? 0.06;
    const sob = updateOpts?.sob ?? 0.04;
    const bow = updateOpts?.bow ?? 0.2;
    const elbows = updateOpts?.elbows ?? 0.3;

    person.updateMatrixWorld(true);
    leftArm.getWorldPosition(v);
    rightArm.getWorldPosition(face);
    left.subVectors(v, face).setY(0);
    if (left.lengthSq() < EPS_SQ) {
      left.set(1, 0, 0);
    } else {
      left.normalize();
    }
    fwd.crossVectors(left, THREE.Object3D.DEFAULT_UP);

    spine(left, c * (lean + sob * Math.max(0, Math.sin(t * 9))));
    head(left, c * bow);

    person.updateMatrixWorld(true);
    headBone.getWorldPosition(face);
    spine2Bone.getWorldPosition(chest);
    neckBone.getWorldPosition(v);

    browUp.subVectors(face, v);
    if (browUp.lengthSq() < EPS_SQ) {
      browUp.copy(THREE.Object3D.DEFAULT_UP);
    } else {
      browUp.normalize();
    }

    fwd.addScaledVector(browUp, -fwd.dot(browUp));
    if (fwd.lengthSq() < EPS_SQ) {
      orthogonalFallback(browUp, THREE.Object3D.DEFAULT_UP, fwd);
    } else {
      fwd.normalize();
    }

    face.addScaledVector(browUp, 0.08).addScaledVector(fwd, 0.1);

    wrist
      .copy(face)
      .addScaledVector(fwd, 0.05)
      .addScaledVector(left, 0.04)
      .addScaledVector(browUp, -0.03);
    elbow
      .copy(chest)
      .addScaledVector(left, elbows)
      .addScaledVector(fwd, 0.1);
    elbow.y -= 0.3;
    leftReach(wrist, elbow, c, fingers.copy(wrist).addScaledVector(browUp, 0.15));

    wrist
      .copy(face)
      .addScaledVector(fwd, 0.05)
      .addScaledVector(left, -0.04)
      .addScaledVector(browUp, -0.03);
    elbow
      .copy(chest)
      .addScaledVector(left, -elbows)
      .addScaledVector(fwd, 0.1);
    elbow.y -= 0.3;
    rightReach(wrist, elbow, c, fingers.copy(wrist).addScaledVector(browUp, 0.15));
  };
}
