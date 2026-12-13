import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  combineUpperLower,
  stripBonePositions,
  stripTravel,
  trimClip,
} from "../src/clips";

function makeWalkClip() {
  const times = [0, 0.5, 1];
  const hipsPos = new THREE.VectorKeyframeTrack(
    "mixamorigHips.position",
    times,
    [0, 1.0, 0, 0.2, 1.12, 1.0, 0.4, 0.9, 2.0],
  );
  const hipsRot = new THREE.QuaternionKeyframeTrack(
    "mixamorigHips.quaternion",
    times,
    [0, 0, 0, 1, 0, 0.1, 0, 0.995, 0, 0, 0, 1],
  );
  const spineRot = new THREE.QuaternionKeyframeTrack(
    "mixamorigSpine1.quaternion",
    times,
    [0, 0, 0, 1, 0.1, 0, 0, 0.995, 0.2, 0, 0, 0.98],
  );
  const fingerPos = new THREE.VectorKeyframeTrack(
    "mixamorigLeftHandIndex1.position",
    times,
    [0, 0, 0, 5, 5, 5, 10, 10, 10],
  );
  const leftLegRot = new THREE.QuaternionKeyframeTrack(
    "mixamorigLeftUpLeg.quaternion",
    times,
    [0, 0, 0, 1, 0.3, 0, 0, 0.954, 0, 0, 0, 1],
  );
  return new THREE.AnimationClip("walk", 1, [
    hipsPos,
    hipsRot,
    spineRot,
    fingerPos,
    leftLegRot,
  ]);
}

describe("real-actor/clips", () => {
  test("stripTravel removes horizontal drift while keeping vertical bob/drop and without mutating input", () => {
    const src = makeWalkClip();
    const origValues = src.tracks[0]!.values.slice();

    const xzClip = stripTravel(src, { mode: "xz" });
    const vXz = xzClip.tracks[0]!.values;
    expect(vXz[0]).toBeCloseTo(0, 5);
    expect(vXz[2]).toBeCloseTo(0, 5);
    expect(vXz[6]).toBeCloseTo(0, 5);
    expect(vXz[8]).toBeCloseTo(0, 5);
    expect(vXz[4]).toBeCloseTo(1.12, 5);
    expect(vXz[7]).toBeCloseTo(0.9, 5);
    expect(Array.from(src.tracks[0]!.values)).toEqual(Array.from(origValues));

    const dropClip = stripTravel(src, { mode: "drop" });
    expect(dropClip.tracks[0]!.values[6]).toBeCloseTo(0, 5);
    expect(dropClip.tracks[0]!.values[7]).toBeCloseTo(0.9, 5);
    expect(dropClip.tracks[0]!.values[8]).toBeCloseTo(0, 5);

    const xyzClip = stripTravel(src, { mode: "xyz" });
    const vXyz = xyzClip.tracks[0]!.values;
    expect(vXyz[6]).toBeCloseTo(0, 5);
    expect(vXyz[7]).toBeCloseTo(1.0, 5);
    expect(vXyz[8]).toBeCloseTo(0, 5);
  });

  test("stripTravel handles rotated and 0.01-scaled Bip01 parent frames via toPerson", () => {
    const times = [0, 1];
    const clip = new THREE.AnimationClip("dive", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", times, [0, 0, 100, 0, 200, 40]),
    ]);
    const rot = new THREE.Matrix4().makeRotationX(-Math.PI / 2).scale(new THREE.Vector3(0.01, 0.01, 0.01));
    const toPerson = new THREE.Matrix3().setFromMatrix4(rot);

    const out = stripTravel(clip, { mode: "drop", toPerson });
    const v = out.tracks[0]!.values;
    expect(v[3]).toBeCloseTo(0, 4);
    expect(v[4]).toBeCloseTo(0, 4);
    expect(v[5]).toBeCloseTo(40, 4);
  });

  test("stripBonePositions drops non-Hips position tracks while keeping Hips and rotations", () => {
    const src = makeWalkClip();
    const cleaned = stripBonePositions(src);

    const names = cleaned.tracks.map((t) => t.name);
    expect(names).toContain("mixamorigHips.position");
    expect(names).not.toContain("mixamorigLeftHandIndex1.position");
    expect(names).toContain("mixamorigSpine1.quaternion");
    expect(src.tracks.map((t) => t.name)).toContain("mixamorigLeftHandIndex1.position");

    const custom = stripBonePositions(src, { keepBones: ["mixamorigLeftHandIndex1"] });
    const customNames = custom.tracks.map((t) => t.name);
    expect(customNames).toContain("mixamorigLeftHandIndex1.position");
    expect(customNames).not.toContain("mixamorigHips.position");
  });

  test("combineUpperLower merges lower legs/hips with upper spine/arms and strips finger positions", () => {
    const sitLower = new THREE.AnimationClip("sit", 2, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 2], [0, 0.5, 0, 0, 0.5, 0]),
      new THREE.QuaternionKeyframeTrack("mixamorigLeftUpLeg.quaternion", [0, 2], [0.5, 0, 0, 0.866, 0.5, 0, 0, 0.866]),
      new THREE.QuaternionKeyframeTrack("mixamorigRightArm.quaternion", [0, 2], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
    const talkUpper = new THREE.AnimationClip("talk", 1.5, [
      new THREE.QuaternionKeyframeTrack("mixamorigLeftUpLeg.quaternion", [0, 1.5], [0, 0, 0, 1, 0, 0, 0, 1]),
      new THREE.QuaternionKeyframeTrack("mixamorigRightArm.quaternion", [0, 1.5], [0, 0, 0.707, 0.707, 0, 0, 0.707, 0.707]),
      new THREE.VectorKeyframeTrack("mixamorigRightHandIndex1.position", [0, 1.5], [0, 0, 0, 20, 20, 20]),
    ]);

    const combined = combineUpperLower(sitLower, talkUpper, { name: "sitTalk" });
    expect(combined.name).toBe("sitTalk");
    expect(combined.duration).toBeCloseTo(2, 5);
    const trackNames = combined.tracks.map((t) => t.name);
    expect(trackNames).toContain("mixamorigHips.position");
    expect(trackNames).toContain("mixamorigLeftUpLeg.quaternion");
    expect(trackNames).toContain("mixamorigRightArm.quaternion");
    expect(trackNames).not.toContain("mixamorigRightHandIndex1.position");

    const legTrack = combined.tracks.find((t) => t.name === "mixamorigLeftUpLeg.quaternion")!;
    expect(legTrack.values[0]).toBeCloseTo(0.5, 3);
    const armTrack = combined.tracks.find((t) => t.name === "mixamorigRightArm.quaternion")!;
    expect(armTrack.values[2]).toBeCloseTo(0.707, 3);

    const unstripped = combineUpperLower(sitLower, talkUpper, { stripNonHipPositions: false });
    expect(unstripped.tracks.map((t) => t.name)).toContain("mixamorigRightHandIndex1.position");
  });

  test("trimClip slices and interpolates sparse tracks, scales rate, and validates arguments", () => {
    const qEnd = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const sparse = new THREE.AnimationClip("sparse", 4, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 4], [0, 0, 0, 0, 0, 8]),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigSpine1.quaternion",
        [0, 4],
        [0, 0, 0, 1, qEnd.x, qEnd.y, qEnd.z, qEnd.w],
      ),
    ]);

    const trimmed = trimClip(sparse, { from: 1, to: 3, rate: 2, name: "fastMid" });
    expect(trimmed.name).toBe("fastMid");
    expect(trimmed.duration).toBeCloseTo(1, 5);

    const posTrack = trimmed.tracks[0]!;
    expect(posTrack.times[0]).toBeCloseTo(0, 5);
    expect(posTrack.times[posTrack.times.length - 1]).toBeCloseTo(1, 5);
    expect(posTrack.values[2]).toBeCloseTo(2, 5);
    expect(posTrack.values[posTrack.values.length - 1]).toBeCloseTo(6, 5);

    const quatTrack = trimmed.tracks[1]!;
    const qStart = new THREE.Quaternion().fromArray(quatTrack.values, 0);
    expect(qStart.length()).toBeCloseTo(1, 5);

    const srcHips = new THREE.Bone();
    srcHips.name = "mixamorigHips";
    const srcBone = new THREE.Bone();
    srcBone.name = "mixamorigSpine1";
    srcHips.add(srcBone);
    const srcRoot = new THREE.Group();
    srcRoot.add(srcHips);

    const dstHips = new THREE.Bone();
    dstHips.name = "mixamorigHips";
    const dstBone = new THREE.Bone();
    dstBone.name = "mixamorigSpine1";
    dstHips.add(dstBone);
    const dstRoot = new THREE.Group();
    dstRoot.add(dstHips);

    const srcMixer = new THREE.AnimationMixer(srcRoot);
    const srcAction = srcMixer.clipAction(sparse);
    srcAction.setLoop(THREE.LoopOnce, 1);
    srcAction.clampWhenFinished = true;
    srcAction.play();

    const dstMixer = new THREE.AnimationMixer(dstRoot);
    const dstAction = dstMixer.clipAction(trimmed);
    dstAction.setLoop(THREE.LoopOnce, 1);
    dstAction.clampWhenFinished = true;
    dstAction.play();

    srcMixer.setTime(1);
    dstMixer.setTime(0);
    expect(dstBone.quaternion.y).toBeCloseTo(srcBone.quaternion.y, 5);
    expect(dstBone.quaternion.w).toBeCloseTo(srcBone.quaternion.w, 5);
    expect(dstBone.quaternion.angleTo(srcBone.quaternion)).toBeLessThan(1e-3);

    srcMixer.setTime(2);
    dstMixer.setTime(0.5);
    expect(dstBone.quaternion.y).toBeCloseTo(srcBone.quaternion.y, 5);
    expect(dstBone.quaternion.w).toBeCloseTo(srcBone.quaternion.w, 5);
    expect(dstBone.quaternion.angleTo(srcBone.quaternion)).toBeLessThan(1e-3);

    srcMixer.setTime(3);
    dstMixer.setTime(1);
    expect(dstBone.quaternion.y).toBeCloseTo(srcBone.quaternion.y, 5);
    expect(dstBone.quaternion.w).toBeCloseTo(srcBone.quaternion.w, 5);
    expect(dstBone.quaternion.angleTo(srcBone.quaternion)).toBeLessThan(1e-3);

    expect(sparse.duration).toBe(4);
    expect(() => trimClip(sparse, { from: -1 })).toThrow();
    expect(() => trimClip(sparse, { from: 2, to: 1 })).toThrow();
    expect(() => trimClip(sparse, { rate: 0 })).toThrow();
  });
});
