import * as THREE from "three";

import {
  applyHandPose,
  buildFingerRig,
  FINGER_RE,
  HAND_POSES,
  relativePos,
  relativeQuat,
  sampleHandPose,
} from "./hands";
import {
  clampHeadDownTilt,
  clampHeadSkyStare,
  smoothJointPops,
  smoothLargeJointSteps,
  solveClapClearance,
  solveCrossedArmsStack,
  solveFullArmTorsoClearance,
  solveLegClearance,
  solveThighClearance,
  solveTorsoClearance,
} from "./solvers";
import type {
  ClapWindow,
  FortniteDanceDefinition,
  FortniteDanceOptions,
  PackedDanceData,
} from "./types";

const HIPS = "mixamorigHips";
const CLAVICLES = new Set(["mixamorigLeftShoulder", "mixamorigRightShoulder"]);
const DEFAULT_LIMB_ALIGN_BONES = new Set([
  "mixamorigLeftUpLeg",
  "mixamorigLeftLeg",
  "mixamorigRightUpLeg",
  "mixamorigRightLeg",
  "mixamorigLeftArm",
  "mixamorigLeftForeArm",
  "mixamorigRightArm",
  "mixamorigRightForeArm",
]);
const LEG_CHAINS = [
  ["mixamorigLeftUpLeg", "mixamorigLeftLeg", "mixamorigLeftFoot"],
  ["mixamorigRightUpLeg", "mixamorigRightLeg", "mixamorigRightFoot"],
] as const;

const _identQ = new THREE.Quaternion();

interface DecodedDanceBuffers {
  quats: Int16Array;
  hips: Int16Array;
}

const decodedCache = new WeakMap<PackedDanceData, DecodedDanceBuffers>();

export function decodeInt16Base64(b64: string): Int16Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    const bytes = new Uint8Array(buf.byteLength);
    bytes.set(buf);
    return new Int16Array(bytes.buffer);
  }
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

function getDecodedBuffers(data: PackedDanceData): DecodedDanceBuffers {
  const cached = decodedCache.get(data);
  if (cached) return cached;
  const decoded = {
    quats: decodeInt16Base64(data.quatsB64),
    hips: decodeInt16Base64(data.hipsB64),
  };
  decodedCache.set(data, decoded);
  return decoded;
}

const depthOf = (o: THREE.Object3D) => {
  let d = 0;
  for (let p = o.parent; p; p = p.parent) d++;
  return d;
};

const chainLength = (root: THREE.Object3D, bones: THREE.Object3D[]) => {
  let total = 0;
  for (let i = 1; i < bones.length; i++)
    total += relativePos(root, bones[i - 1]!).distanceTo(relativePos(root, bones[i]!));
  return total;
};

const snapshot = (root: THREE.Object3D) => {
  const saved: [THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3][] = [];
  root.traverse((o) => saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  return () => {
    for (const [o, p, q, s] of saved) {
      o.position.copy(p);
      o.quaternion.copy(q);
      o.scale.copy(s);
    }
    root.updateMatrixWorld(true);
  };
};

export function resetToBindPose(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const visited = new Set<THREE.Object3D>();
  const mInv = new THREE.Matrix4();
  const mLocal = new THREE.Matrix4();
  const mParentInv = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();

  root.traverse((o) => {
    if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return;
    const mesh = o as THREE.SkinnedMesh;
    const skel = mesh.skeleton;
    if (!skel || !skel.bones.length || skel.boneInverses.length !== skel.bones.length) return;

    mesh.updateWorldMatrix(true, false);
    const indexByBone = new Map<THREE.Object3D, number>();
    skel.bones.forEach((b, idx) => indexByBone.set(b, idx));
    const order = skel.bones
      .map((bone, idx) => ({ bone, idx, depth: depthOf(bone) }))
      .sort((a, b) => a.depth - b.depth);

    for (const { bone, idx } of order) {
      if (visited.has(bone)) continue;
      visited.add(bone);
      const inv = skel.boneInverses[idx]!;
      mInv.copy(inv).invert();
      const parentIdx = bone.parent ? indexByBone.get(bone.parent) : undefined;
      if (parentIdx !== undefined) {
        mLocal.multiplyMatrices(skel.boneInverses[parentIdx]!, mInv);
      } else if (bone.parent) {
        bone.parent.updateWorldMatrix(true, false);
        mParentInv.copy(bone.parent.matrixWorld).invert();
        mLocal
          .multiplyMatrices(mParentInv, root.matrixWorld)
          .multiply(mesh.bindMatrix)
          .multiply(mInv);
      } else {
        mLocal.copy(mInv);
      }
      mLocal.decompose(pos, quat, scl);
      if (parentIdx === undefined) bone.position.copy(pos);
      bone.quaternion.copy(quat);
    }
  });
  root.updateMatrixWorld(true);
}

function isInsideAnyClap(t: number, claps: readonly ClapWindow[]): boolean {
  for (const c of claps) {
    if (t >= c.start + 0.02 && t <= c.end - 0.02) return true;
  }
  return false;
}

export function buildFortniteDanceClip(
  person: THREE.Object3D,
  def: FortniteDanceDefinition,
  opts: FortniteDanceOptions = {},
): THREE.AnimationClip {
  const {
    name = def.clipName,
    ground = true,
    antiClip = true,
    clavicleScale = def.clavicleScale ?? 0.45,
  } = opts;
  const restore = snapshot(person);

  try {
    resetToBindPose(person);

    const dstHips = person.getObjectByName(HIPS);
    if (!dstHips) {
      throw new Error(`fortniteDanceClip(${def.id}): person has no ${HIPS} bone`);
    }

    const { data } = def;
    const boneEntries = data.bones
      .map((boneName, srcIdx) => {
        const dst = person.getObjectByName(boneName);
        return dst ? { boneName, srcIdx, dst } : null;
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    const matchedCore = boneEntries.filter((e) => !FINGER_RE.test(e.boneName)).length;
    if (matchedCore < 14) {
      throw new Error(
        `fortniteDanceClip(${def.id}): only ${boneEntries.length}/${data.bones.length} Mixamo bones (${matchedCore} core) matched on ${person.name || "person"}`,
      );
    }

    const dstLeg = LEG_CHAINS.reduce((sum, chain) => {
      const bones = chain.map((n) => person.getObjectByName(n));
      return bones.every(Boolean) ? sum + chainLength(person, bones as THREE.Object3D[]) : sum;
    }, 0);
    const dstToeL = person.getObjectByName("mixamorigLeftToeBase");
    const dstToeR = person.getObjectByName("mixamorigRightToeBase");
    const dstFootL = person.getObjectByName("mixamorigLeftFoot");
    const dstFootR = person.getObjectByName("mixamorigRightFoot");
    const rawHipsY = relativePos(person, dstHips).y;
    const rawToeY =
      dstToeL && dstToeR
        ? Math.min(relativePos(person, dstToeL).y, relativePos(person, dstToeR).y)
        : 0.015;
    const rawFootY =
      dstFootL && dstFootR
        ? Math.min(relativePos(person, dstFootL).y, relativePos(person, dstFootR).y)
        : 0.1;
    const soleToHips = rawHipsY - rawToeY;
    const restToeY = Math.max(0.002, Math.min(0.04, rawToeY));
    const dstHipsRestY = soleToHips + restToeY;
    const restFootY = Math.max(0.06, rawFootY - rawToeY + restToeY);

    const armL = person.getObjectByName("mixamorigLeftArm");
    const armR = person.getObjectByName("mixamorigRightArm");
    const shoulderSpan =
      armL && armR ? relativePos(person, armL).distanceTo(relativePos(person, armR)) : 0.42;
    const thighL = person.getObjectByName("mixamorigLeftUpLeg");
    const thighR = person.getObjectByName("mixamorigRightUpLeg");
    const hipSpan =
      thighL && thighR ? relativePos(person, thighL).distanceTo(relativePos(person, thighR)) : 0.18;

    const chestFwdR = Math.max(0.12, shoulderSpan * 0.295);
    const waistFwdR = Math.max(0.125, shoulderSpan * 0.305);
    const torsoSideR = Math.max(0.16, shoulderSpan * 0.4);

    const headBone = person.getObjectByName("mixamorigHead");
    const restHeadQuat = headBone ? relativeQuat(person, headBone) : new THREE.Quaternion();
    const restHeadFwd = new THREE.Vector3(0, 0, 1);

    const fingerRigL = buildFingerRig(person, "Left");
    const fingerRigR = buildFingerRig(person, "Right");
    const restHandLocalL = fingerRigL ? fingerRigL.hand.quaternion.clone() : new THREE.Quaternion();
    const restHandLocalR = fingerRigR ? fingerRigR.hand.quaternion.clone() : new THREE.Quaternion();

    dstHips.parent?.updateWorldMatrix(true, false);
    const parentFromPerson = dstHips.parent
      ? dstHips.parent.matrixWorld.clone().invert().multiply(person.matrixWorld)
      : new THREE.Matrix4();

    const dstSet = new Set(boneEntries.map((e) => e.dst));
    const mappedParentOf = (o: THREE.Object3D) => {
      let p = o.parent;
      while (p && !dstSet.has(p)) p = p.parent;
      return p;
    };

    const solvers = def.solvers ?? {};
    const limbAlignSet = solvers.limbAlignBones
      ? new Set(solvers.limbAlignBones)
      : DEFAULT_LIMB_ALIGN_BONES;
    const useRawFingers = solvers.useRawFingers === true && !def.handTimelineL && !def.handTimelineR;

    const pairs = boneEntries.map((entry) => {
      const child = boneEntries.find((m) => mappedParentOf(m.dst) === entry.dst);
      const align = new THREE.Quaternion();
      const srcDirArr = data.alignDirs[entry.boneName];
      if (child && srcDirArr && limbAlignSet.has(entry.boneName)) {
        const srcDir = new THREE.Vector3(srcDirArr[0], srcDirArr[1], srcDirArr[2]).normalize();
        const dstDir = relativePos(person, child.dst)
          .sub(relativePos(person, entry.dst))
          .normalize();
        align.setFromUnitVectors(dstDir, srcDir);
      }
      return {
        ...entry,
        isClavicle: CLAVICLES.has(entry.boneName),
        isFinger: FINGER_RE.test(entry.boneName),
        dstRestAligned: relativeQuat(person, entry.dst).premultiply(align),
      };
    });
    pairs.sort((a, b) => depthOf(a.dst) - depthOf(b.dst));

    const { quats: qRaw, hips: hRaw } = getDecodedBuffers(data);
    const frames = data.frames;
    const boneCount = data.bones.length;
    const spine2SrcIdx = data.bones.indexOf("mixamorigSpine2");
    const hasSpine2 = spine2SrcIdx >= 0 && Boolean(person.getObjectByName("mixamorigSpine2"));

    const times = new Float32Array(frames);
    const rotations = pairs.map(() => new Float32Array(frames * 4));
    const hipsLocalTravels: THREE.Vector3[] = [];
    const floorLifts = new Float32Array(frames);

    const srcDelta = new THREE.Quaternion();
    const s2Delta = new THREE.Quaternion();
    const localClav = new THREE.Quaternion();
    const world = new THREE.Quaternion();
    const parentWorld = new THREE.Quaternion();
    const travel = new THREE.Vector3();
    const clampedClav = THREE.MathUtils.clamp(clavicleScale, 0, 1);

    const claps = solvers.claps ?? [];
    const crossedArms = solvers.crossedArms ?? [];
    const runTorsoClearance = solvers.torsoClearance !== false;
    const runFullArmTorsoClearance = solvers.fullArmTorsoClearance === true;
    const runThighClearance = solvers.thighClearance === true;
    const minThighGap = solvers.minThighGap ?? 0.125;
    const runLegClearance = solvers.legClearance !== false;
    const minKneeGapScale = solvers.minKneeGapScale ?? 1.15;
    const minShinGapScale = solvers.minShinGapScale ?? 0.72;
    const maxStepDeg = solvers.maxStepDeg ?? null;
    const headPitchMaxDeg = solvers.headPitchMaxDeg === undefined ? 9 : solvers.headPitchMaxDeg;
    const headPitchMinDeg = solvers.headPitchMinDeg ?? null;

    for (let f = 0; f < frames; f++) {
      const t = Math.min(data.duration, f / data.fps);
      times[f] = t;

      for (let i = 0; i < pairs.length; i++) {
        const pair = pairs[i]!;
        if (pair.isFinger && !useRawFingers) continue;

        const off = (f * boneCount + pair.srcIdx) * 4;
        srcDelta
          .set(
            qRaw[off]! / 32767,
            qRaw[off + 1]! / 32767,
            qRaw[off + 2]! / 32767,
            qRaw[off + 3]! / 32767,
          )
          .normalize();

        if (pair.isClavicle && clampedClav < 1 && hasSpine2) {
          const s2Off = (f * boneCount + spine2SrcIdx) * 4;
          s2Delta
            .set(
              qRaw[s2Off]! / 32767,
              qRaw[s2Off + 1]! / 32767,
              qRaw[s2Off + 2]! / 32767,
              qRaw[s2Off + 3]! / 32767,
            )
            .normalize();
          localClav.copy(s2Delta).invert().multiply(srcDelta);
          localClav.slerp(_identQ, 1 - clampedClav);
          srcDelta.copy(s2Delta).multiply(localClav);
        }

        world.copy(srcDelta).multiply(pair.dstRestAligned);
        if (pair.dst.parent) {
          pair.dst.parent.updateWorldMatrix(true, false);
          relativeQuat(person, pair.dst.parent, parentWorld);
        } else {
          parentWorld.identity();
        }
        pair.dst.quaternion.copy(parentWorld.invert().multiply(world));
      }

      travel.set(
        (hRaw[f * 3]! / 10000) * dstLeg,
        (hRaw[f * 3 + 1]! / 10000) * dstHipsRestY,
        (hRaw[f * 3 + 2]! / 10000) * dstLeg,
      );
      hipsLocalTravels.push(travel.clone());
      dstHips.position.copy(travel).applyMatrix4(parentFromPerson);

      if (!useRawFingers) {
        const poseL = def.handTimelineL ? sampleHandPose(def.handTimelineL, t) : HAND_POSES.LOOSE;
        const poseR = def.handTimelineR ? sampleHandPose(def.handTimelineR, t) : HAND_POSES.LOOSE;
        applyHandPose(fingerRigL, poseL, restHandLocalL);
        applyHandPose(fingerRigR, poseR, restHandLocalR);
      }

      if (headPitchMaxDeg !== null && headPitchMaxDeg < 90) {
        clampHeadSkyStare(person, restHeadFwd, restHeadQuat, headPitchMaxDeg);
      }
      if (headPitchMinDeg !== null && headPitchMinDeg < 90) {
        clampHeadDownTilt(person, restHeadFwd, restHeadQuat, headPitchMinDeg);
      }

      if (def.polish) {
        def.polish({
          person,
          t,
          frame: f,
          duration: data.duration,
          restHeadFwd,
          restHeadQuat,
          fingerRigL,
          fingerRigR,
          shoulderSpan,
          hipSpan,
        });
      }

      if (antiClip) {
        if (runFullArmTorsoClearance) {
          const leftOff = solvers.leftFrontOffset ? solvers.leftFrontOffset(t) : 0;
          const rightOff = solvers.rightFrontOffset ? solvers.rightFrontOffset(t) : 0;
          solveFullArmTorsoClearance(person, "Left", {
            shoulderSpan,
            hipSpan,
            extraFrontOffset: leftOff,
          });
          solveFullArmTorsoClearance(person, "Right", {
            shoulderSpan,
            hipSpan,
            extraFrontOffset: rightOff,
          });
        } else if (runTorsoClearance) {
          const leftOff = solvers.leftFrontOffset ? solvers.leftFrontOffset(t) : 0;
          const rightOff = solvers.rightFrontOffset ? solvers.rightFrontOffset(t) : 0;
          solveTorsoClearance(person, "Left", chestFwdR, waistFwdR, torsoSideR, leftOff);
          solveTorsoClearance(person, "Right", chestFwdR, waistFwdR, torsoSideR, rightOff);
        }
        if (runThighClearance) {
          solveThighClearance(person, "Left", minThighGap);
          solveThighClearance(person, "Right", minThighGap);
        }
        if (claps.length > 0) {
          solveClapClearance(person, t, fingerRigL, fingerRigR, claps);
        }
        if (crossedArms.length > 0) {
          solveCrossedArmsStack(person, t, crossedArms);
        }
        if (runLegClearance) {
          solveLegClearance(person, hipSpan, minKneeGapScale, minShinGapScale);
        }
        if (def.antiClip) {
          def.antiClip({
            person,
            t,
            frame: f,
            chestFwdR,
            waistFwdR,
            torsoSideR,
            shoulderSpan,
            hipSpan,
            fingerRigL,
            fingerRigR,
            isPopReverify: false,
          });
        }
      }

      for (let i = 0; i < pairs.length; i++) {
        pairs[i]!.dst.quaternion.toArray(rotations[i]!, f * 4);
      }
    }

    const enforceHemisphere = () => {
      for (let i = 0; i < pairs.length; i++) {
        const arr = rotations[i]!;
        for (let f = 1; f < frames; f++) {
          const p = (f - 1) * 4;
          const c = f * 4;
          const dot =
            arr[p]! * arr[c]! +
            arr[p + 1]! * arr[c + 1]! +
            arr[p + 2]! * arr[c + 2]! +
            arr[p + 3]! * arr[c + 3]!;
          if (dot < 0) {
            arr[c] = -arr[c]!;
            arr[c + 1] = -arr[c + 1]!;
            arr[c + 2] = -arr[c + 2]!;
            arr[c + 3] = -arr[c + 3]!;
          }
        }
      }
    };

    enforceHemisphere();
    const popTouchedArmFrames = new Set<number>();
    const popTouchedLegFrames = new Set<number>();
    for (let i = 0; i < pairs.length; i++) {
      if (pairs[i]!.isFinger) continue;
      const bn = pairs[i]!.boneName;
      const isArm = /Arm|Shoulder|Hand/.test(bn);
      const isLeg = /Leg|Foot|Toe/.test(bn);
      for (const f of smoothJointPops(rotations[i]!, frames)) {
        if (isArm) popTouchedArmFrames.add(f);
        if (isLeg) popTouchedLegFrames.add(f);
      }
      if (maxStepDeg !== null && maxStepDeg > 0) {
        for (const f of smoothLargeJointSteps(rotations[i]!, frames, maxStepDeg)) {
          if (isArm) popTouchedArmFrames.add(f);
          if (isLeg) popTouchedLegFrames.add(f);
        }
      }
    }

    const popTouchedFrames = new Set([...popTouchedArmFrames, ...popTouchedLegFrames]);
    if (antiClip && popTouchedFrames.size > 0) {
      for (const f of popTouchedFrames) {
        const t = times[f]!;
        for (let i = 0; i < pairs.length; i++) {
          pairs[i]!.dst.quaternion.fromArray(rotations[i]!, f * 4);
        }
        dstHips.position.copy(hipsLocalTravels[f]!).applyMatrix4(parentFromPerson);
        const inClap = isInsideAnyClap(t, claps);
        if (popTouchedArmFrames.has(f) && !inClap) {
          if (runFullArmTorsoClearance) {
            const leftOff = solvers.leftFrontOffset ? solvers.leftFrontOffset(t) : 0;
            const rightOff = solvers.rightFrontOffset ? solvers.rightFrontOffset(t) : 0;
            solveFullArmTorsoClearance(person, "Left", {
              shoulderSpan,
              hipSpan,
              extraFrontOffset: leftOff,
            });
            solveFullArmTorsoClearance(person, "Right", {
              shoulderSpan,
              hipSpan,
              extraFrontOffset: rightOff,
            });
          } else if (runTorsoClearance) {
            const leftOff = solvers.leftFrontOffset ? solvers.leftFrontOffset(t) : 0;
            const rightOff = solvers.rightFrontOffset ? solvers.rightFrontOffset(t) : 0;
            solveTorsoClearance(person, "Left", chestFwdR, waistFwdR, torsoSideR, leftOff);
            solveTorsoClearance(person, "Right", chestFwdR, waistFwdR, torsoSideR, rightOff);
          }
          if (runThighClearance) {
            solveThighClearance(person, "Left", minThighGap);
            solveThighClearance(person, "Right", minThighGap);
          }
          if (crossedArms.length > 0) {
            solveCrossedArmsStack(person, t, crossedArms);
          }
        }
        if (popTouchedLegFrames.has(f) && runLegClearance) {
          solveLegClearance(person, hipSpan, minKneeGapScale, minShinGapScale);
        }
        if (def.antiClip) {
          def.antiClip({
            person,
            t,
            frame: f,
            chestFwdR,
            waistFwdR,
            torsoSideR,
            shoulderSpan,
            hipSpan,
            fingerRigL,
            fingerRigR,
            isPopReverify: true,
          });
        }
        for (let i = 0; i < pairs.length; i++) {
          pairs[i]!.dst.quaternion.toArray(rotations[i]!, f * 4);
        }
      }
      enforceHemisphere();
    }

    if (ground && dstToeL && dstToeR && dstFootL && dstFootR) {
      for (let f = 0; f < frames; f++) {
        for (let i = 0; i < pairs.length; i++) {
          pairs[i]!.dst.quaternion.fromArray(rotations[i]!, f * 4);
        }
        dstHips.position.copy(hipsLocalTravels[f]!).applyMatrix4(parentFromPerson);
        person.updateMatrixWorld(true);
        const lowToe = Math.min(relativePos(person, dstToeL).y, relativePos(person, dstToeR).y);
        const lowFoot = Math.min(relativePos(person, dstFootL).y, relativePos(person, dstFootR).y);
        const toePen = Math.max(0, restToeY - lowToe);
        const footPen = Math.max(0, restFootY * 0.65 - lowFoot);
        floorLifts[f] = Math.max(toePen, footPen);
      }
    }

    const hipsTrack = new Float32Array(frames * 3);
    for (let f = 0; f < frames; f++) {
      const p = hipsLocalTravels[f]!.clone();
      if (ground) {
        const prev = floorLifts[Math.max(0, f - 1)]!;
        const cur = floorLifts[f]!;
        const next = floorLifts[Math.min(frames - 1, f + 1)]!;
        const lift = Math.max(cur, 0.25 * prev + 0.5 * cur + 0.25 * next);
        p.y += lift;
      }
      p.applyMatrix4(parentFromPerson).toArray(hipsTrack, f * 3);
    }

    const tracks: THREE.KeyframeTrack[] = pairs.map(
      (pair, i) =>
        new THREE.QuaternionKeyframeTrack(
          `${pair.dst.name}.quaternion`,
          times.slice(),
          rotations[i]!,
        ),
    );
    tracks.push(new THREE.VectorKeyframeTrack(`${dstHips.name}.position`, times.slice(), hipsTrack));
    return new THREE.AnimationClip(name, data.duration, tracks);
  } finally {
    restore();
  }
}
