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

  test("speeding every track up in place makes the clip that much shorter", () => {
    const src = armRig("src_", 0, 1);
    const dst = armRig("dst_", Math.PI / 4, 1);
    const out = retargetClip(clip, src.root, dst.root, names, { fps: 10 });
    for (const track of out.tracks) track.scale(1 / 2);
    expect(out.resetDuration().duration).toBeCloseTo(0.5, 5);
  });

  test("an unmapped twist bone between the source's shoulder and hand still aims the target's arm like the source", () => {
    const src = armRig("src_", Math.PI / 3, 1);
    const hand = src.hand;
    const twist = bone("src_twist", [0.3, 0, 0], src.shoulder);
    twist.add(hand);
    hand.position.set(0.3, 0, 0);
    src.root.updateMatrixWorld(true);
    const dst = armRig("dst_", 0, 1);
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

  test("mismatched hips-to-leg proportions keep rest standing height and floor contact while scaling stride by leg length", () => {
    const rigWith = (prefix: string, hipsY: number, legLen: number) => {
      const root = new THREE.Group();
      const hips = bone(`${prefix}hips`, [0, hipsY, 0]);
      const shoulder = bone(`${prefix}shoulder`, [0, 0.4, 0], hips);
      bone(`${prefix}hand`, [0.5, 0, 0], shoulder);
      const knee = bone(`${prefix}knee`, [0, -legLen / 2, 0], hips);
      bone(`${prefix}foot`, [0, -legLen / 2, 0], knee);
      root.add(hips);
      root.updateMatrixWorld(true);
      return { root, hips };
    };
    const src = rigWith("src_", 0.9, 0.8);
    const dst = rigWith("dst_", 0.96, 0.72);
    const crouchAndLie = new THREE.AnimationClip("crouchAndLie", 1, [
      new THREE.VectorKeyframeTrack(
        "src_hips.position",
        [0, 0.5, 1],
        [0, 0.9, 0, 0, 0.45, 1, 0, 0, 2],
      ),
    ]);

    const out = retargetClip(crouchAndLie, src.root, dst.root, names, {
      fps: 10,
      hips: "src_hips",
      legs: [["src_hips", "src_knee", "src_foot"]],
    });
    const mixer = playOnce(dst.root, out);

    mixer.setTime(0);
    expect(dst.hips.position.y).toBeCloseTo(0.96, 3);
    mixer.setTime(0.5);
    expect(dst.hips.position.y).toBeCloseTo(0.48, 3);
    expect(dst.hips.position.z).toBeCloseTo(0.9, 3);
    mixer.setTime(1);
    expect(dst.hips.position.y).toBeCloseTo(0, 3);
    expect(dst.hips.position.z).toBeCloseTo(1.8, 3);
  });

  test("hips resting at y = 0 falls back to leg scale without producing NaN", () => {
    const src = armRig("src_", 0, 1);
    const dst = armRig("dst_", 0, 1.5);
    src.hips.position.y = 0;
    dst.hips.position.y = 0;
    src.root.updateMatrixWorld(true);
    dst.root.updateMatrixWorld(true);

    const out = retargetClip(clip, src.root, dst.root, names, {
      fps: 10,
      hips: "src_hips",
      legs: [["src_hips", "src_knee", "src_foot"]],
    });
    const mixer = playOnce(dst.root, out);
    mixer.setTime(1);
    expect(Number.isFinite(dst.hips.position.y)).toBe(true);
    expect(dst.hips.position.y).toBeCloseTo(1.5, 3);
    expect(dst.hips.position.z).toBeCloseTo(3, 3);
  });

  test("opts.align restricts rest-pose direction alignment to listed bones while transferring deltas on others", () => {
    const makeRig = (prefix: string, clavAngle: number, armDown: number) => {
      const root = new THREE.Group();
      const hips = bone(`${prefix}hips`, [0, 1, 0]);
      const clav = bone(`${prefix}clav`, [0.05, 0.4, 0], hips);
      clav.rotation.z = clavAngle;
      const arm = bone(`${prefix}arm`, [0.15, 0, 0], clav);
      arm.rotation.z = -armDown;
      const hand = bone(`${prefix}hand`, [0.5, 0, 0], arm);
      root.add(hips);
      root.updateMatrixWorld(true);
      return { root, hips, clav, arm, hand };
    };
    const dir = (root: THREE.Object3D, a: THREE.Object3D, b: THREE.Object3D) => {
      root.updateMatrixWorld(true);
      return b
        .getWorldPosition(new THREE.Vector3())
        .sub(a.getWorldPosition(new THREE.Vector3()))
        .normalize();
    };
    const src = makeRig("src_", 0, 0);
    const dst = makeRig("dst_", -0.5, Math.PI / 4);
    const dstRestClavDir = dir(dst.root, dst.clav, dst.arm);
    const shrug = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      THREE.MathUtils.degToRad(20),
    );
    const partialClip = new THREE.AnimationClip("shrug", 1, [
      new THREE.QuaternionKeyframeTrack(
        "src_clav.quaternion",
        [0, 1],
        [0, 0, 0, 1, ...shrug.toArray()],
      ),
    ]);
    const out = retargetClip(
      partialClip,
      src.root,
      dst.root,
      {
        src_hips: "dst_hips",
        src_clav: "dst_clav",
        src_arm: "dst_arm",
        src_hand: "dst_hand",
      },
      { fps: 10, align: new Set(["src_arm"]) },
    );

    const srcMixer = playOnce(src.root, partialClip);
    const dstMixer = playOnce(dst.root, out);

    srcMixer.setTime(0);
    dstMixer.setTime(0);
    expect(dir(dst.root, dst.clav, dst.arm).angleTo(dstRestClavDir)).toBeLessThan(1e-3);
    expect(dir(dst.root, dst.arm, dst.hand).angleTo(dir(src.root, src.arm, src.hand))).toBeLessThan(
      1e-3,
    );

    srcMixer.setTime(1);
    dstMixer.setTime(1);
    const expectedClavDir = dstRestClavDir.clone().applyQuaternion(shrug);
    expect(dir(dst.root, dst.clav, dst.arm).angleTo(expectedClavDir)).toBeLessThan(1e-3);
    expect(dir(dst.root, dst.arm, dst.hand).angleTo(dir(src.root, src.arm, src.hand))).toBeLessThan(
      1e-3,
    );
  });
});
