import * as THREE from "three";

import { alignClapPalms, relativePos, relativeQuat } from "./hands";
import type { ClapWindow, CrossedArmsWindow, FingerRig } from "./types";

export { relativePos, relativeQuat };

const HIPS = "mixamorigHips";

const _identQ = new THREE.Quaternion();
const _vFrom = new THREE.Vector3();
const _vTo = new THREE.Vector3();
const _dq = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _faPt = new THREE.Vector3();
const _faA = new THREE.Vector3();
const _faB = new THREE.Vector3();
const _faClosest = new THREE.Vector3();
const _faOff = new THREE.Vector3();
const _faPelvisLow = new THREE.Vector3();
const _faAxis = new THREE.Line3();
const _faWorstPt = new THREE.Vector3();
const _faWorstPush = new THREE.Vector3();
const _faTarget = new THREE.Vector3();
const _faLivePt = new THREE.Vector3();
const _faElPos = new THREE.Vector3();
const _faHaPos = new THREE.Vector3();

export interface TorsoFrame {
  hips: THREE.Vector3;
  spine: THREE.Vector3;
  spine2: THREE.Vector3;
  head: THREE.Vector3;
  axis: THREE.Line3;
  up: THREE.Vector3;
  left: THREE.Vector3;
  fwd: THREE.Vector3;
}

export function computeTorsoFrame(person: THREE.Object3D): TorsoFrame | null {
  const hips = person.getObjectByName(HIPS);
  const spine = person.getObjectByName("mixamorigSpine");
  const spine2 = person.getObjectByName("mixamorigSpine2");
  const head = person.getObjectByName("mixamorigHead");
  const armL = person.getObjectByName("mixamorigLeftArm");
  const armR = person.getObjectByName("mixamorigRightArm");
  if (!hips || !spine || !spine2 || !head || !armL || !armR) return null;

  const pHips = relativePos(person, hips);
  const pSpine = relativePos(person, spine);
  const pSpine2 = relativePos(person, spine2);
  const pHead = relativePos(person, head);
  const pArmL = relativePos(person, armL);
  const pArmR = relativePos(person, armR);

  const up = pHead.clone().sub(pSpine).normalize();
  const left = pArmL.clone().sub(pArmR).normalize();
  const fwd = new THREE.Vector3().crossVectors(left, up).normalize();
  left.crossVectors(up, fwd).normalize();

  return {
    hips: pHips,
    spine: pSpine,
    spine2: pSpine2,
    head: pHead,
    axis: new THREE.Line3(pHips, pSpine2),
    up,
    left,
    fwd,
  };
}

export function rotateJointToward(
  person: THREE.Object3D,
  joint: THREE.Object3D,
  fromPt: THREE.Vector3,
  toPt: THREE.Vector3,
  blend = 1,
) {
  const jPos = relativePos(person, joint);
  _vFrom.subVectors(fromPt, jPos);
  _vTo.subVectors(toPt, jPos);
  if (_vFrom.lengthSq() < 1e-5 || _vTo.lengthSq() < 1e-5) return;
  _vFrom.normalize();
  _vTo.normalize();
  _dq.setFromUnitVectors(_vFrom, _vTo);
  if (blend < 1) _dq.slerp(_identQ, 1 - blend);
  relativeQuat(person, joint, _wq).premultiply(_dq);
  if (joint.parent) {
    joint.parent.updateWorldMatrix(true, false);
    relativeQuat(person, joint.parent, _pq);
    joint.quaternion.copy(_pq.invert().multiply(_wq));
  } else {
    joint.quaternion.copy(_wq);
  }
}

export function windowWeight(
  t: number,
  a: number,
  b: number,
  fadeIn: number,
  fadeOut: number,
): number {
  return (
    THREE.MathUtils.smoothstep(t, a, a + fadeIn) *
    (1 - THREE.MathUtils.smoothstep(t, b - fadeOut, b))
  );
}

export function clampHeadSkyStare(
  person: THREE.Object3D,
  restHeadFwd: THREE.Vector3,
  restHeadQuat: THREE.Quaternion,
  maxUpDeg = 9,
) {
  person.updateMatrixWorld(true);
  const head = person.getObjectByName("mixamorigHead");
  const neck = person.getObjectByName("mixamorigNeck");
  if (!head) return;

  const hq = relativeQuat(person, head);
  const curFwd = restHeadFwd
    .clone()
    .applyQuaternion(hq.clone().multiply(restHeadQuat.clone().invert()));
  const pitchUp = Math.asin(THREE.MathUtils.clamp(curFwd.y, -1, 1));
  const maxUp = THREE.MathUtils.degToRad(maxUpDeg);
  if (pitchUp <= maxUp) return;

  const fixAngle = (pitchUp - maxUp) * 0.85;
  const horizFwd = new THREE.Vector3(curFwd.x, 0, curFwd.z);
  if (horizFwd.lengthSq() <= 1e-4) return;

  horizFwd.normalize();
  const leftAxis = new THREE.Vector3()
    .crossVectors(new THREE.Vector3(0, 1, 0), horizFwd)
    .normalize();
  const fixQ = new THREE.Quaternion().setFromAxisAngle(leftAxis, fixAngle);
  if (neck) {
    const nw = relativeQuat(person, neck).premultiply(fixQ.clone().slerp(_identQ, 0.55));
    if (neck.parent) {
      neck.parent.updateWorldMatrix(true, false);
      neck.quaternion.copy(relativeQuat(person, neck.parent).invert().multiply(nw));
    }
  }
  person.updateMatrixWorld(true);
  const hw = relativeQuat(person, head).premultiply(fixQ.clone().slerp(_identQ, 0.45));
  if (head.parent) {
    head.parent.updateWorldMatrix(true, false);
    head.quaternion.copy(relativeQuat(person, head.parent).invert().multiply(hw));
  }
}

export function clampHeadDownTilt(
  person: THREE.Object3D,
  restHeadFwd: THREE.Vector3,
  restHeadQuat: THREE.Quaternion,
  maxDownDeg = 24,
) {
  person.updateMatrixWorld(true);
  const head = person.getObjectByName("mixamorigHead");
  const neck = person.getObjectByName("mixamorigNeck");
  if (!head) return;

  const hq = relativeQuat(person, head);
  const curFwd = restHeadFwd
    .clone()
    .applyQuaternion(hq.clone().multiply(restHeadQuat.clone().invert()));
  const pitchDown = -Math.asin(THREE.MathUtils.clamp(curFwd.y, -1, 1));
  const maxDown = THREE.MathUtils.degToRad(maxDownDeg);
  if (pitchDown <= maxDown) return;

  const fixAngle = -(pitchDown - maxDown) * 0.85;
  const horizFwd = new THREE.Vector3(curFwd.x, 0, curFwd.z);
  if (horizFwd.lengthSq() <= 1e-4) return;

  horizFwd.normalize();
  const leftAxis = new THREE.Vector3()
    .crossVectors(new THREE.Vector3(0, 1, 0), horizFwd)
    .normalize();
  const fixQ = new THREE.Quaternion().setFromAxisAngle(leftAxis, fixAngle);
  if (neck) {
    const nw = relativeQuat(person, neck).premultiply(fixQ.clone().slerp(_identQ, 0.5));
    if (neck.parent) {
      neck.parent.updateWorldMatrix(true, false);
      neck.quaternion.copy(relativeQuat(person, neck.parent).invert().multiply(nw));
    }
  }
  person.updateMatrixWorld(true);
  const hw = relativeQuat(person, head).premultiply(fixQ.clone().slerp(_identQ, 0.5));
  if (head.parent) {
    head.parent.updateWorldMatrix(true, false);
    head.quaternion.copy(relativeQuat(person, head.parent).invert().multiply(hw));
  }
}

export function solveThighClearance(
  person: THREE.Object3D,
  side: "Left" | "Right",
  minGap = 0.125,
) {
  const arm = person.getObjectByName(`mixamorig${side}Arm`);
  const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
  const hand = person.getObjectByName(`mixamorig${side}Hand`);
  const thighL = person.getObjectByName("mixamorigLeftUpLeg");
  const legL = person.getObjectByName("mixamorigLeftLeg");
  const thighR = person.getObjectByName("mixamorigRightUpLeg");
  const legR = person.getObjectByName("mixamorigRightLeg");
  if (!arm || !forearm || !hand || !thighL || !legL || !thighR || !legR) return;

  const probes: THREE.Object3D[] = [hand];
  for (const suffix of ["Index3", "Middle2", "Middle3", "Pinky3"]) {
    const b = person.getObjectByName(`mixamorig${side}Hand${suffix}`);
    if (b) probes.push(b);
  }

  const ownSign = side === "Left" ? 1 : -1;
  const pt = new THREE.Vector3();
  const closest = new THREE.Vector3();

  for (let iter = 0; iter < 5; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    const segs = [
      new THREE.Line3(relativePos(person, thighL), relativePos(person, legL)),
      new THREE.Line3(relativePos(person, thighR), relativePos(person, legR)),
    ];

    let worstPen = 0;
    let worstProbe: THREE.Object3D | null = null;
    let worstPt: THREE.Vector3 | null = null;
    let worstPush: THREE.Vector3 | null = null;

    for (const pr of probes) {
      relativePos(person, pr, pt);
      for (const seg of segs) {
        seg.closestPointToPoint(pt, true, closest);
        const d = pt.distanceTo(closest);
        if (d < minGap) {
          const pen = minGap - d;
          if (pen > worstPen) {
            worstPen = pen;
            worstProbe = pr;
            worstPt = pt.clone();
            const away = pt.clone().sub(closest);
            away.y *= 0.2;
            away.addScaledVector(torso.left, ownSign * 0.08);
            if (away.lengthSq() < 1e-6) away.copy(torso.left).multiplyScalar(ownSign);
            worstPush = away.normalize();
          }
        }
      }
    }

    if (worstPen <= 0.002 || !worstProbe || !worstPt || !worstPush) break;
    const target = worstPt.clone().addScaledVector(worstPush, worstPen + 0.008);
    rotateJointToward(person, arm, worstPt, target, 0.85);
    person.updateMatrixWorld(true);
    rotateJointToward(person, forearm, relativePos(person, worstProbe), target, 0.4);
  }
}

export function solveClapClearance(
  person: THREE.Object3D,
  t: number,
  fingerRigL: FingerRig | null,
  fingerRigR: FingerRig | null,
  claps: readonly ClapWindow[],
) {
  if (claps.length === 0) return;

  let w = 0;
  let wPeak = 0;
  for (const c of claps) {
    const fade = c.fade ?? 0.06;
    const peakFade = c.peakFade ?? 0.06;
    w = Math.max(w, windowWeight(t, c.start, c.end, fade, fade));
    wPeak = Math.max(wPeak, windowWeight(t, c.peakStart, c.peakEnd, peakFade, peakFade));
  }
  if (w <= 0.01) return;

  const armL = person.getObjectByName("mixamorigLeftArm");
  const armR = person.getObjectByName("mixamorigRightArm");
  const elL = person.getObjectByName("mixamorigLeftForeArm");
  const elR = person.getObjectByName("mixamorigRightForeArm");
  const handL = person.getObjectByName("mixamorigLeftHand");
  const handR = person.getObjectByName("mixamorigRightHand");
  const mid1L = person.getObjectByName("mixamorigLeftHandMiddle1") ?? handL;
  const mid1R = person.getObjectByName("mixamorigRightHandMiddle1") ?? handR;
  const mid2L = person.getObjectByName("mixamorigLeftHandMiddle2");
  const mid2R = person.getObjectByName("mixamorigRightHandMiddle2");
  const idx2L = person.getObjectByName("mixamorigLeftHandIndex2");
  const idx2R = person.getObjectByName("mixamorigRightHandIndex2");
  if (!armL || !armR || !elL || !elR || !handL || !handR || !mid1L || !mid1R) return;

  if (wPeak > 0.01) {
    for (let iter = 0; iter < 5; iter++) {
      person.updateMatrixWorld(true);
      const torso = computeTorsoFrame(person);
      if (!torso) return;
      const pL = relativePos(person, mid1L);
      const pR = relativePos(person, mid1R);
      const center = pL.clone().add(pR).multiplyScalar(0.5);
      const halfGap = 0.021;
      const wantL = center.clone().addScaledVector(torso.left, halfGap);
      const wantR = center.clone().addScaledVector(torso.left, -halfGap);
      const tL = pL.clone().lerp(wantL, 0.95 * wPeak);
      const tR = pR.clone().lerp(wantR, 0.95 * wPeak);
      rotateJointToward(person, elL, pL, tL, 0.65);
      rotateJointToward(person, elR, pR, tR, 0.65);
      person.updateMatrixWorld(true);
      rotateJointToward(person, armL, relativePos(person, mid1L), tL, 0.95);
      rotateJointToward(person, armR, relativePos(person, mid1R), tR, 0.95);
      alignClapPalms(person, fingerRigL, fingerRigR, torso.left, torso.up, torso.fwd, w);
    }
  }

  const pairs: [THREE.Object3D, THREE.Object3D, number][] = [
    [mid1L, mid1R, 0.032],
    ...(mid2L && mid2R ? ([[mid2L, mid2R, 0.028]] as [THREE.Object3D, THREE.Object3D, number][]) : []),
    ...(idx2L && idx2R ? ([[idx2L, idx2R, 0.028]] as [THREE.Object3D, THREE.Object3D, number][]) : []),
  ];

  for (let iter = 0; iter < 3; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    let worstNeed = 0;
    let worstL = new THREE.Vector3();
    let worstR = new THREE.Vector3();

    for (const [bL, bR, minGap] of pairs) {
      const pL = relativePos(person, bL);
      const pR = relativePos(person, bR);
      const d = pL.distanceTo(pR);
      const signedX = pL.clone().sub(pR).dot(torso.left);
      const need = Math.max(minGap - d, minGap * 0.85 - signedX);
      if (need > worstNeed) {
        worstNeed = need;
        worstL = pL;
        worstR = pR;
      }
    }

    if (worstNeed <= 0.001) break;
    const halfNeed = worstNeed * 0.55 * w;
    rotateJointToward(person, armL, worstL, worstL.clone().addScaledVector(torso.left, halfNeed), 1);
    rotateJointToward(person, armR, worstR, worstR.clone().addScaledVector(torso.left, -halfNeed), 1);
  }
}

export function solveTorsoClearance(
  person: THREE.Object3D,
  side: "Left" | "Right",
  chestFwdR: number,
  waistFwdR: number,
  torsoSideR: number,
  extraFrontOffset = 0,
) {
  const arm = person.getObjectByName(`mixamorig${side}Arm`);
  const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
  const hand = person.getObjectByName(`mixamorig${side}Hand`);
  const mid2 = person.getObjectByName(`mixamorig${side}HandMiddle2`);
  const idx2 = person.getObjectByName(`mixamorig${side}HandIndex2`);
  if (!arm || !forearm || !hand) return;

  type ProbeSpec =
    | { kind: "bone"; bone: THREE.Object3D; pad: number; preferForearm: boolean }
    | { kind: "midFore"; pad: number; preferForearm: boolean };

  const probes: ProbeSpec[] = [
    { kind: "bone", bone: hand, pad: 0.032, preferForearm: true },
    ...(mid2 ? [{ kind: "bone" as const, bone: mid2, pad: 0.024, preferForearm: true }] : []),
    ...(idx2 ? [{ kind: "bone" as const, bone: idx2, pad: 0.024, preferForearm: true }] : []),
    { kind: "midFore", pad: 0.036, preferForearm: false },
  ];

  const sampleProbe = (pr: ProbeSpec, out = new THREE.Vector3()) => {
    if (pr.kind === "bone") return relativePos(person, pr.bone, out);
    const pEl = relativePos(person, forearm);
    const pHa = relativePos(person, hand);
    return out.copy(pEl).lerp(pHa, 0.55);
  };

  const pt = new THREE.Vector3();
  const closest = new THREE.Vector3();
  const off = new THREE.Vector3();

  for (let iter = 0; iter < 8; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    const elFwd = relativePos(person, forearm).sub(torso.spine2).dot(torso.fwd);
    let worstPen = 0;
    let worstProbe: ProbeSpec | null = null;
    let worstPt: THREE.Vector3 | null = null;
    let worstPush: THREE.Vector3 | null = null;

    for (const pr of probes) {
      sampleProbe(pr, pt);
      const yRel = pt.clone().sub(torso.hips).dot(torso.up);
      const torsoH = torso.spine2.distanceTo(torso.hips);
      if (yRel < -0.05 || yRel > torsoH + 0.16) continue;

      torso.axis.closestPointToPoint(pt, true, closest);
      off.subVectors(pt, closest);
      const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
      const fwdCenter = THREE.MathUtils.lerp(0.02, 0.045, hFrac);
      const rFwd = THREE.MathUtils.lerp(waistFwdR, chestFwdR, hFrac) + pr.pad + extraFrontOffset;
      const rSide = torsoSideR * THREE.MathUtils.lerp(0.95, 1.05, hFrac) + pr.pad;

      const dFwd = off.dot(torso.fwd) - fwdCenter;
      const dSide = off.dot(torso.left);

      const uFwd = dFwd / rFwd;
      const uSide = dSide / rSide;
      const ellip = Math.hypot(uFwd, uSide);
      if (ellip < 1.0) {
        const pen = (1.0 - ellip) * Math.max(rFwd, rSide);
        if (pen > worstPen) {
          worstPen = pen;
          worstProbe = pr;
          worstPt = pt.clone();
          const ownSign = side === "Left" ? 1 : -1;
          if (elFwd > 0.05 || dFwd > 0.1) {
            const sideBias = Math.abs(uSide) > 0.65 ? Math.sign(uSide) * 0.35 : 0;
            worstPush = torso.fwd.clone().addScaledVector(torso.left, sideBias).normalize();
          } else {
            worstPush = torso.left
              .clone()
              .multiplyScalar(ownSign * 0.85)
              .addScaledVector(torso.fwd, 0.5)
              .normalize();
          }
        }
      }
    }

    if (worstPen <= 0.002 || !worstProbe || !worstPt || !worstPush) break;

    const target = worstPt.clone().addScaledVector(worstPush, worstPen + 0.008);
    if (worstProbe.preferForearm && elFwd > 0.05) {
      rotateJointToward(person, forearm, worstPt, target, 0.55);
      person.updateMatrixWorld(true);
      const livePt = sampleProbe(worstProbe);
      rotateJointToward(person, arm, livePt, target, 0.65);
    } else {
      rotateJointToward(person, arm, worstPt, target, 0.85);
      if (worstProbe.preferForearm) {
        person.updateMatrixWorld(true);
        const livePt = sampleProbe(worstProbe);
        rotateJointToward(person, forearm, livePt, target, 0.45);
      }
    }
  }
}

export interface FullArmTorsoClearanceOptions {
  shoulderSpan: number;
  hipSpan: number;
  extraFrontOffset?: number;
  backMargin?: number;
  frontScale?: number;
  sideScale?: number;
  iterations?: number;
  armBlend?: number;
  forearmBlend?: number;
}

type FullArmProbe =
  | { kind: "bone"; bone: THREE.Object3D; pad: number; preferForearm: boolean }
  | { kind: "upperFrac"; frac: number; pad: number; preferForearm: boolean }
  | { kind: "foreFrac"; frac: number; pad: number; preferForearm: boolean };

function sampleFullArmProbe(
  person: THREE.Object3D,
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  pr: FullArmProbe,
  out: THREE.Vector3,
): THREE.Vector3 {
  if (pr.kind === "bone") return relativePos(person, pr.bone, out);
  if (pr.kind === "upperFrac") {
    relativePos(person, arm, _faA);
    relativePos(person, forearm, _faB);
    return out.copy(_faA).lerp(_faB, pr.frac);
  }
  relativePos(person, forearm, _faA);
  relativePos(person, hand, _faB);
  return out.copy(_faA).lerp(_faB, pr.frac);
}

export function solveFullArmTorsoClearance(
  person: THREE.Object3D,
  side: "Left" | "Right",
  opts: FullArmTorsoClearanceOptions,
) {
  const {
    shoulderSpan,
    hipSpan,
    extraFrontOffset = 0,
    backMargin = 0.012,
    frontScale = 1,
    sideScale = 1,
    iterations = 12,
    armBlend = 0.72,
    forearmBlend = 0.48,
  } = opts;
  const arm = person.getObjectByName(`mixamorig${side}Arm`);
  const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
  const hand = person.getObjectByName(`mixamorig${side}Hand`);
  const mid2 = person.getObjectByName(`mixamorig${side}HandMiddle2`);
  const idx2 = person.getObjectByName(`mixamorig${side}HandIndex2`);
  if (!arm || !forearm || !hand) return;

  const probes: FullArmProbe[] = [
    { kind: "upperFrac", frac: 0.5, pad: 0.038, preferForearm: false },
    { kind: "upperFrac", frac: 0.75, pad: 0.042, preferForearm: false },
    { kind: "bone", bone: forearm, pad: 0.048, preferForearm: false },
    { kind: "foreFrac", frac: 0.25, pad: 0.048, preferForearm: false },
    { kind: "foreFrac", frac: 0.55, pad: 0.05, preferForearm: false },
    { kind: "foreFrac", frac: 0.78, pad: 0.05, preferForearm: true },
    { kind: "bone", bone: hand, pad: 0.052, preferForearm: true },
    ...(mid2 ? [{ kind: "bone" as const, bone: mid2, pad: 0.044, preferForearm: true }] : []),
    ...(idx2 ? [{ kind: "bone" as const, bone: idx2, pad: 0.044, preferForearm: true }] : []),
  ];

  const ownSign = side === "Left" ? 1 : -1;

  for (let iter = 0; iter < iterations; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    _faPelvisLow.copy(torso.hips).addScaledVector(torso.up, -0.1);
    _faAxis.set(_faPelvisLow, torso.spine2);
    const torsoH = torso.spine2.distanceTo(torso.hips);

    relativePos(person, forearm, _faElPos);
    relativePos(person, hand, _faHaPos);
    const elFwd = _faOff.subVectors(_faElPos, torso.spine2).dot(torso.fwd);
    const haFwd = _faOff.subVectors(_faHaPos, torso.hips).dot(torso.fwd);
    const distalFwd = 0.65 * haFwd + 0.35 * elFwd;
    const smoothFwd = THREE.MathUtils.clamp((distalFwd + 0.05) / 0.14, -1, 1);
    const smoothSide = Math.sqrt(Math.max(0.04, 1 - smoothFwd * smoothFwd * 0.92));

    let worstPen = 0;
    let worstProbe: FullArmProbe | null = null;

    for (const pr of probes) {
      sampleFullArmProbe(person, arm, forearm, hand, pr, _faPt);
      const yRel = _faOff.subVectors(_faPt, torso.hips).dot(torso.up);
      if (yRel < -0.14 || yRel > torsoH + 0.12) continue;

      _faAxis.closestPointToPoint(_faPt, true, _faClosest);
      _faOff.subVectors(_faPt, _faClosest);
      const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
      const fwdCenter = THREE.MathUtils.lerp(0.014, 0.036, hFrac);
      const dFwd = _faOff.dot(torso.fwd) - fwdCenter;
      const dSide = _faOff.dot(torso.left);
      const rFwdFront = Math.max(
        0.14,
        shoulderSpan * THREE.MathUtils.lerp(0.34, 0.385, hFrac) * frontScale +
          pr.pad +
          extraFrontOffset,
      );
      const rFwdBack = Math.max(
        0.17,
        Math.max(hipSpan * 0.72, shoulderSpan * 0.36) + fwdCenter + pr.pad + backMargin,
      );
      const sidePad = pr.kind === "upperFrac" ? pr.pad * 0.65 : pr.pad;
      const sideBase =
        (dFwd < 0
          ? THREE.MathUtils.lerp(0.41, 0.45, hFrac)
          : THREE.MathUtils.lerp(0.39, 0.43, hFrac)) * sideScale;
      const rSide = Math.max(0.132, shoulderSpan * sideBase + sidePad);

      const rFwd = dFwd >= 0 ? rFwdFront : rFwdBack;
      const uFwd = dFwd / rFwd;
      const uSide = dSide / rSide;
      const ellip = Math.hypot(uFwd, uSide);

      if (ellip < 1.0) {
        const pen = (1.0 - ellip) * Math.max(rFwd, rSide);
        if (pen > worstPen) {
          worstPen = pen;
          worstProbe = pr;
          _faWorstPt.copy(_faPt);
          const sideSign = Math.abs(dSide) > 0.04 ? Math.sign(dSide) : ownSign;
          const sideMix = Math.max(smoothSide, Math.abs(uSide) * 0.45);
          _faWorstPush
            .copy(torso.fwd)
            .multiplyScalar(smoothFwd)
            .addScaledVector(torso.left, sideSign * sideMix)
            .normalize();
        }
      }
    }

    if (worstPen <= 0.002 || !worstProbe) break;

    _faTarget.copy(_faWorstPt).addScaledVector(_faWorstPush, worstPen + 0.006);
    if (worstProbe.preferForearm) {
      const foreGate = THREE.MathUtils.smoothstep(Math.abs(elFwd), 0.02, 0.08);
      if (foreGate > 0.01) {
        rotateJointToward(person, forearm, _faWorstPt, _faTarget, forearmBlend * foreGate);
        person.updateMatrixWorld(true);
        sampleFullArmProbe(person, arm, forearm, hand, worstProbe, _faLivePt);
        rotateJointToward(person, arm, _faLivePt, _faTarget, armBlend);
      } else {
        rotateJointToward(person, arm, _faWorstPt, _faTarget, armBlend);
      }
    } else {
      rotateJointToward(person, arm, _faWorstPt, _faTarget, armBlend);
    }
  }
}

export function solveCrossedArmsStack(
  person: THREE.Object3D,
  t: number,
  windows: readonly CrossedArmsWindow[],
) {
  for (const win of windows) {
    const w = windowWeight(t, win.start, win.end, win.fadeIn ?? 0.06, win.fadeOut ?? 0.08);
    if (w <= 0.01) continue;

    const frontSide = win.frontSide ?? "Right";
    const backSide = frontSide === "Right" ? "Left" : "Right";

    const armBack = person.getObjectByName(`mixamorig${backSide}Arm`);
    const elBack = person.getObjectByName(`mixamorig${backSide}ForeArm`);
    const hBack = person.getObjectByName(`mixamorig${backSide}Hand`);
    const armFront = person.getObjectByName(`mixamorig${frontSide}Arm`);
    const elFront = person.getObjectByName(`mixamorig${frontSide}ForeArm`);
    const hFront = person.getObjectByName(`mixamorig${frontSide}Hand`);
    const midFront = person.getObjectByName(`mixamorig${frontSide}HandMiddle2`);
    const idxFront = person.getObjectByName(`mixamorig${frontSide}HandIndex2`);
    if (!armBack || !elBack || !hBack || !armFront || !elFront || !hFront) continue;

    const minForearmGap = 0.082;
    const minFingerGap = 0.068;

    for (let iter = 0; iter < 6; iter++) {
      person.updateMatrixWorld(true);
      const torso = computeTorsoFrame(person);
      if (!torso) return;

      const pArmB = relativePos(person, armBack);
      const pElB = relativePos(person, elBack);
      const pHB = relativePos(person, hBack);
      const pElF = relativePos(person, elFront);
      const pHF = relativePos(person, hFront);

      const segBFore = new THREE.Line3(pElB, pHB);
      const segBUpper = new THREE.Line3(pArmB, pElB);
      const segFFore = new THREE.Line3(pElF, pHF);

      type Hit = {
        need: number;
        uSeg?: number;
        bone?: THREE.Object3D;
        pt: THREE.Vector3;
        push: THREE.Vector3;
      };
      let worst: Hit | null = null;

      for (let i = 0; i <= 6; i++) {
        const u = i / 6;
        const ptF = segFFore.at(u, new THREE.Vector3());
        for (const segB of [segBFore, segBUpper]) {
          const ptB = segB.closestPointToPoint(ptF, true, new THREE.Vector3());
          const d = ptF.distanceTo(ptB);
          if (d < minForearmGap) {
            const need = minForearmGap - d;
            if (!worst || need > worst.need) {
              const push = torso.fwd
                .clone()
                .multiplyScalar(0.85)
                .addScaledVector(torso.up, 0.3)
                .normalize();
              worst = { need, uSeg: u, pt: ptF, push };
            }
          }
        }
      }

      for (const fBone of [
        hFront,
        ...(midFront ? [midFront] : []),
        ...(idxFront ? [idxFront] : []),
      ]) {
        const ptF = relativePos(person, fBone);
        for (const segB of [segBFore, segBUpper]) {
          const ptB = segB.closestPointToPoint(ptF, true, new THREE.Vector3());
          const d = ptF.distanceTo(ptB);
          if (d < minFingerGap) {
            const need = minFingerGap - d;
            if (!worst || need > worst.need) {
              const push = torso.fwd
                .clone()
                .multiplyScalar(0.85)
                .addScaledVector(torso.up, 0.35)
                .normalize();
              worst = { need, bone: fBone, pt: ptF, push };
            }
          }
        }
      }

      if (!worst || worst.need <= 0.002) break;

      const target = worst.pt.clone().addScaledVector(worst.push, (worst.need + 0.005) * w);
      rotateJointToward(person, armFront, worst.pt, target, 0.65);
      person.updateMatrixWorld(true);
      const livePt = worst.bone
        ? relativePos(person, worst.bone)
        : relativePos(person, elFront).lerp(relativePos(person, hFront), worst.uSeg!);
      rotateJointToward(person, elFront, livePt, target, 0.5);
    }
  }
}

export function solveLegClearance(
  person: THREE.Object3D,
  hipSpan: number,
  minKneeGapScale = 1.15,
  minShinGapScale = 0.72,
) {
  const thighL = person.getObjectByName("mixamorigLeftUpLeg");
  const legL = person.getObjectByName("mixamorigLeftLeg");
  const footL = person.getObjectByName("mixamorigLeftFoot");
  const thighR = person.getObjectByName("mixamorigRightUpLeg");
  const legR = person.getObjectByName("mixamorigRightLeg");
  const footR = person.getObjectByName("mixamorigRightFoot");
  if (!thighL || !legL || !footL || !thighR || !legR || !footR) return;

  const minKneeGap = Math.max(0.205, hipSpan * minKneeGapScale);
  const minShinGap = Math.max(0.125, hipSpan * minShinGapScale);

  for (let iter = 0; iter < 4; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    const pKL = relativePos(person, legL);
    const pKR = relativePos(person, legR);

    let moved = false;

    const kneeDist = pKL.distanceTo(pKR);
    if (kneeDist < minKneeGap) {
      const sep = pKL.clone().sub(pKR);
      if (sep.lengthSq() < 1e-6) sep.copy(torso.left);
      sep.y *= 0.2;
      sep.normalize();
      const halfNeed = (minKneeGap - kneeDist) * 0.55;
      rotateJointToward(person, thighL, pKL, pKL.clone().addScaledVector(sep, halfNeed), 1);
      rotateJointToward(person, thighR, pKR, pKR.clone().addScaledVector(sep, -halfNeed), 1);
      moved = true;
    }

    person.updateMatrixWorld(true);
    const segL = new THREE.Line3(relativePos(person, legL), relativePos(person, footL));
    const segR = new THREE.Line3(relativePos(person, legR), relativePos(person, footR));
    let bestD = Infinity;
    const bestL = new THREE.Vector3();
    const bestR = new THREE.Vector3();
    for (let i = 0; i <= 5; i++) {
      const pL = segL.at(i / 5, new THREE.Vector3());
      const pR = segR.closestPointToPoint(pL, true, new THREE.Vector3());
      const d = pL.distanceTo(pR);
      if (d < bestD) {
        bestD = d;
        bestL.copy(pL);
        bestR.copy(pR);
      }
    }
    if (bestD < minShinGap) {
      const need = minShinGap - bestD + 0.005;
      const fwdL = bestL.clone().sub(torso.hips).dot(torso.fwd);
      const fwdR = bestR.clone().sub(torso.hips).dot(torso.fwd);
      if (fwdR <= fwdL) {
        const targetR = bestR
          .clone()
          .addScaledVector(torso.fwd, -need * 0.85)
          .addScaledVector(torso.left, -need * 0.3);
        rotateJointToward(person, thighR, bestR, targetR, 0.75);
      } else {
        const targetL = bestL
          .clone()
          .addScaledVector(torso.fwd, -need * 0.85)
          .addScaledVector(torso.left, need * 0.3);
        rotateJointToward(person, thighL, bestL, targetL, 0.75);
      }
      moved = true;
    }

    if (!moved) break;
  }
}

export function smoothJointPops(rotations: Float32Array, frames: number): Set<number> {
  const touched = new Set<number>();
  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();
  const qC = new THREE.Quaternion();
  const qMid = new THREE.Quaternion();

  const quatAt = (f: number, out: THREE.Quaternion) => out.fromArray(rotations, f * 4);
  const stepDeg = (a: number, b: number) =>
    THREE.MathUtils.radToDeg(quatAt(a, qA).angleTo(quatAt(b, qB)));

  for (let pass = 0; pass < 8; pass++) {
    let fixedAny = false;
    const steps = new Float32Array(frames);
    for (let f = 1; f < frames; f++) steps[f] = stepDeg(f - 1, f);

    for (const span of [2, 1]) {
      for (let i = 2; i + span < frames - 1; i++) {
        const flankL = steps[i - 1]!;
        const flankR = steps[i + span]!;
        const inner0 = steps[i]!;
        const innerEnd = steps[i + span - 1]!;
        const total = span === 1 ? inner0 : Math.max(inner0, innerEnd, stepDeg(i - 1, i + 1));

        if (
          total >= 13.5 &&
          inner0 > 3.4 * Math.max(flankL, 1.0) &&
          innerEnd > 3.4 * Math.max(flankR, 1.0)
        ) {
          const copy = rotations.slice((i - 2) * 4, (i + span + 2) * 4);
          const origAt = (idx: number, out: THREE.Quaternion) =>
            out.fromArray(copy, (idx - (i - 2)) * 4);

          for (let f = i - 1; f <= i + span; f++) {
            if (f <= 0 || f >= frames - 1) continue;
            origAt(f - 1, qA);
            origAt(f, qB);
            origAt(f + 1, qC);
            qMid.copy(qA).slerp(qC, 0.5);
            const blend = f === i - 1 || f === i + span ? 0.35 : 0.45;
            qB.slerp(qMid, blend).normalize();
            qB.toArray(rotations, f * 4);
            touched.add(f);
          }
          fixedAny = true;
        }
      }
    }
    if (!fixedAny) break;
  }
  return touched;
}

export function smoothLargeJointSteps(
  rotations: Float32Array,
  frames: number,
  maxStepDeg = 48,
): Set<number> {
  const touched = new Set<number>();
  if (frames < 4 || maxStepDeg <= 0) return touched;
  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();
  const qC = new THREE.Quaternion();
  const qMid = new THREE.Quaternion();
  const quatAt = (f: number, out: THREE.Quaternion) => out.fromArray(rotations, f * 4);
  const stepDeg = (a: number, b: number) =>
    THREE.MathUtils.radToDeg(quatAt(a, qA).angleTo(quatAt(b, qB)));

  for (let pass = 0; pass < 10; pass++) {
    let fixedAny = false;
    const snap = rotations.slice();
    const origAt = (f: number, out: THREE.Quaternion) => out.fromArray(snap, f * 4);
    for (let f = 1; f < frames - 1; f++) {
      const dPrev = stepDeg(f - 1, f);
      const dNext = stepDeg(f, f + 1);
      if (dPrev > maxStepDeg || dNext > maxStepDeg) {
        origAt(f - 1, qA);
        origAt(f, qB);
        origAt(f + 1, qC);
        qMid.copy(qA).slerp(qC, 0.5);
        const excess = Math.max(dPrev, dNext) - maxStepDeg;
        const blend = THREE.MathUtils.clamp(0.35 + excess / 120, 0.35, 0.65);
        qB.slerp(qMid, blend).normalize();
        qB.toArray(rotations, f * 4);
        touched.add(f);
        fixedAny = true;
      }
    }
    if (!fixedAny) break;
  }
  return touched;
}

export function genericDanceFace(t: number, duration: number, bpm = 120): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const safeDur = duration > 1e-4 ? duration : 1;
  const wrapped = ((safeT % safeDur) + safeDur) % safeDur;
  const beatPhase = (wrapped * bpm) / 60;
  const beatPulse = Math.max(0, Math.sin(beatPhase * Math.PI * 2)) ** 2;
  const smile = Math.min(0.82, 0.48 + 0.22 * beatPulse);
  const cheek = smile * 0.5;
  const browUp = 0.14 + 0.2 * beatPulse;
  return {
    mouthSmileLeft: smile,
    mouthSmileRight: smile,
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: 0.18 + 0.08 * beatPulse,
    eyeSquintRight: 0.18 + 0.08 * beatPulse,
    jawOpen: 0.06 + 0.1 * beatPulse,
    browInnerUp: browUp * 0.45,
    browOuterUpLeft: browUp * 0.55,
    browOuterUpRight: browUp * 0.55,
  };
}
