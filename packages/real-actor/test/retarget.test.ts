import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { retargetClip } from "../src/retarget";

const bone = (name: string, at: [number, number, number], parent?: THREE.Bone) => {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...at);
  parent?.add(b);
  return b;
};

const armRig = (prefix: string, armDown: number, scale: number) => {
  const root = new THREE.Group();
  const hips = bone(`${prefix}hips`, [0, 1 * scale, 0]);
  const shoulder = bone(`${prefix}shoulder`, [0, 0.5 * scale, 0], hips);
  shoulder.rotation.z = -armDown;
  const hand = bone(`${prefix}hand`, [0.6 * scale, 0, 0], shoulder);
  const knee = bone(`${prefix}knee`, [0, -0.5 * scale, 0], hips);
  bone(`${prefix}foot`, [0, -0.5 * scale, 0], knee);
  root.add(hips);
  root.updateMatrixWorld(true);
  return { root, hips, shoulder, hand };
};

const playOnce = (root: THREE.Object3D, clip: THREE.AnimationClip) => {
  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  return mixer;
};

const handDirection = (rig: ReturnType<typeof armRig>) => {
  rig.root.updateMatrixWorld(true);
  const s = new THREE.Vector3().setFromMatrixPosition(rig.shoulder.matrixWorld);
  return new THREE.Vector3().setFromMatrixPosition(rig.hand.matrixWorld).sub(s).normalize();
};

describe("retargetClip moves a differently posed, differently sized rig like the source", () => {
  const names = {
    src_hips: "dst_hips",
    src_shoulder: "dst_shoulder",
    src_hand: "dst_hand",
    src_knee: "dst_knee",
    src_foot: "dst_foot",
  };
  const raise = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 3);
  const clip = new THREE.AnimationClip("raise", 1, [
    new THREE.QuaternionKeyframeTrack(
      "src_shoulder.quaternion",
      [0, 1],
      [0, 0, 0, 1, ...raise.toArray()],
    ),
    new THREE.VectorKeyframeTrack("src_hips.position", [0, 1], [0, 1, 0, 0, 1, 2]),
  ]);

  test("a T-posed source drives an A-posed target's arm to the same world direction", () => {
    const src = armRig("src_", 0, 1);
    const dst = armRig("dst_", Math.PI / 4, 1);
    const out = retargetClip(clip, src.root, dst.root, names, { fps: 10 });
    const srcMixer = playOnce(src.root, clip);
    const dstMixer = playOnce(dst.root, out);
    for (const t of [0, 0.5, 1]) {
      srcMixer.setTime(t);
      dstMixer.setTime(t);
      expect(handDirection(dst).angleTo(handDirection(src))).toBeLessThan(1e-3);
    }
  });

  test("hips travel scales with the target's leg length", () => {
    const src = armRig("src_", 0, 1);
    const dst = armRig("dst_", 0, 1.5);
    const out = retargetClip(clip, src.root, dst.root, names, {
      fps: 10,
      hips: "src_hips",
      legs: [["src_hips", "src_knee", "src_foot"]],
    });
    const mixer = playOnce(dst.root, out);
    mixer.setTime(1);
    expect(dst.hips.position.z).toBeCloseTo(3, 3);
    expect(dst.hips.position.y).toBeCloseTo(1.5, 3);
  });

  test("a bone map for another rig fails loudly instead of leaving the person in rest pose", () => {
    const src = armRig("src_", 0, 1);
    const other = armRig("ue_", 0, 1);
    expect(() => retargetClip(clip, src.root, other.root, names)).toThrow(/bones match/);
  });

  test("a target under a turned, centimetre-scaled armature node gets the same hand turn and hips path", () => {
    const twist = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const wave = new THREE.AnimationClip("wave", 1, [
      ...clip.tracks,
      new THREE.QuaternionKeyframeTrack(
        "src_hand.quaternion",
        [0, 1],
        [0, 0, 0, 1, ...twist.toArray()],
      ),
    ]);
    const src = armRig("src_", 0, 1);
    const dst = armRig("dst_", Math.PI / 4, 100);
    const armature = new THREE.Group();
    armature.rotation.x = -Math.PI / 2;
    armature.scale.setScalar(0.01);
    dst.root.add(armature);
    armature.add(dst.hips);
    dst.hips.position.set(0, 0, 100);
    dst.hips.rotation.x = Math.PI / 2;
    dst.root.updateMatrixWorld(true);

    const turnOf = (root: THREE.Object3D, o: THREE.Object3D, rest: THREE.Quaternion) => {
      root.updateMatrixWorld(true);
      return o.getWorldQuaternion(new THREE.Quaternion()).multiply(rest.clone().invert());
    };
    const srcRest = src.hand.getWorldQuaternion(new THREE.Quaternion());
    const dstRest = dst.hand.getWorldQuaternion(new THREE.Quaternion());
    const out = retargetClip(wave, src.root, dst.root, names, {
      fps: 10,
      hips: "src_hips",
      legs: [["src_hips", "src_knee", "src_foot"]],
    });
    const srcMixer = playOnce(src.root, wave);
    const dstMixer = playOnce(dst.root, out);
    for (const t of [0.5, 1]) {
      srcMixer.setTime(t);
      dstMixer.setTime(t);
      const srcTurn = turnOf(src.root, src.hand, srcRest);
      expect(turnOf(dst.root, dst.hand, dstRest).angleTo(srcTurn)).toBeLessThan(1e-3);
    }
    const hipsAt = dst.hips.getWorldPosition(new THREE.Vector3());
    expect(hipsAt.z).toBeCloseTo(2, 3);
    expect(hipsAt.y).toBeCloseTo(1, 3);
  });
});
