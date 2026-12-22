import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { buildCrowd, planCrowd } from "../src/crowd";
import { createFootShadowTexture, footShadows } from "../src/foot-shadow";
import {
  extractHairCardLocks,
  furSharedUniforms,
  hairCardsToStrands,
  metricSkin,
  scatterFurCoat,
  setFurPixelScale,
  setFurTime,
  setFurWind,
} from "../src/fur";
import { bend, keepFeet, learnGaze, lookAt, onShoulder, palmTo } from "../src/ik";
import type { Performer } from "../src/perform";
import { findMouth, held, heldFace, heldV, patrol, puppet } from "../src/puppet";

function makeBone(
  name: string,
  pos: [number, number, number],
  parent?: THREE.Object3D,
): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function buildHumanoidRig() {
  const root = new THREE.Group();
  root.name = "Actor";
  const hips = makeBone("mixamorigHips", [0, 1, 0], root);
  const spine = makeBone("mixamorigSpine", [0, 0.12, 0], hips);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.14, 0], spine);
  const spine2 = makeBone("mixamorigSpine2", [0, 0.14, 0], spine1);
  const neck = makeBone("mixamorigNeck", [0, 0.12, 0], spine2);
  const head = makeBone("mixamorigHead", [0, 0.08, 0], neck);

  for (const [side, dir] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const shoulder = makeBone(`mixamorig${side}Shoulder`, [0.06 * dir, 0.08, 0], spine2);
    const arm = makeBone(`mixamorig${side}Arm`, [0.14 * dir, 0, 0], shoulder);
    const fore = makeBone(`mixamorig${side}ForeArm`, [0.28 * dir, 0, 0], arm);
    const hand = makeBone(`mixamorig${side}Hand`, [0.24 * dir, 0, 0], fore);
    for (const [fIdx, finger] of (["Thumb", "Index", "Middle", "Ring", "Pinky"] as const).entries()) {
      const zOff = (2 - fIdx) * 0.012;
      const b1 = makeBone(`mixamorig${side}Hand${finger}1`, [0.06 * dir, 0, zOff], hand);
      const b2 = makeBone(`mixamorig${side}Hand${finger}2`, [0.03 * dir, 0, 0], b1);
      makeBone(`mixamorig${side}Hand${finger}3`, [0.02 * dir, 0, 0], b2);
    }
    const upLeg = makeBone(`mixamorig${side}UpLeg`, [0.1 * dir, -0.05, 0], hips);
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.45, 0], upLeg);
    const foot = makeBone(`mixamorig${side}Foot`, [0, -0.45, 0], leg);
    makeBone(`mixamorig${side}ToeBase`, [0, -0.03, 0.14], foot);
  }

  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  const headGeo = new THREE.SphereGeometry(0.11, 10, 8);
  headGeo.translate(0, 1.62, 0);
  const hPos = headGeo.getAttribute("position");
  const hSkinI = new Uint16Array(hPos.count * 4);
  const hSkinW = new Float32Array(hPos.count * 4);
  const headIdx = bones.indexOf(head);
  for (let i = 0; i < hPos.count; i++) {
    hSkinI[i * 4] = headIdx;
    hSkinW[i * 4] = 1;
  }
  headGeo.setAttribute("skinIndex", new THREE.BufferAttribute(hSkinI, 4));
  headGeo.setAttribute("skinWeight", new THREE.BufferAttribute(hSkinW, 4));
  headGeo.morphTargetsRelative = true;
  const pucker = new Float32Array(hPos.count * 3);
  for (let i = 0; i < hPos.count; i++) {
    if (hPos.getZ(i) > 0.06 && Math.abs(hPos.getY(i) - 1.59) < 0.05) {
      pucker[i * 3 + 2] = 0.02;
    }
  }
  headGeo.morphAttributes.position = [new THREE.BufferAttribute(pucker, 3)];
  const headMesh = new THREE.SkinnedMesh(
    headGeo,
    new THREE.MeshStandardMaterial({ name: "hero_head" }),
  );
  headMesh.morphTargetDictionary = { mouthPucker: 0 };
  headMesh.morphTargetInfluences = [0];
  headMesh.bind(skeleton);
  root.add(headMesh);
  root.updateMatrixWorld(true);

  return { root, hips, spine1, head, skeleton, headMesh };
}

describe("ik upgrades, puppet, foot-shadow, crowd, and fur", () => {
  test("ik onShoulder, palmTo, learnGaze/lookAt, bend, and keepFeet operate cleanly", () => {
    const rig = buildHumanoidRig();
    const sack = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.25, 0.25));
    onShoulder(rig.root, sack, "Right")();
    expect(Number.isFinite(sack.matrix.elements[12])).toBe(true);

    palmTo(rig.root, "Left")(new THREE.Vector3(0, -1, 0), 1);
    expect(Number.isFinite(rig.root.getObjectByName("mixamorigLeftHand")!.quaternion.x)).toBe(true);

    expect(learnGaze(rig.root).length()).toBeCloseTo(1, 5);
    lookAt(rig.root, new THREE.Vector3(1.5, 1.7, 2.0), 1);
    expect(rig.head.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.05);

    bend(rig.root, 0.3, 0.1, 0.2);
    expect(rig.spine1.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.05);

    const leftFoot = rig.root.getObjectByName("mixamorigLeftFoot")!;
    const beforeFoot = leftFoot.getWorldPosition(new THREE.Vector3());
    keepFeet(rig.root, () => {
      rig.hips.position.y -= 0.15;
    });
    expect(leftFoot.getWorldPosition(new THREE.Vector3()).distanceTo(beforeFoot)).toBeLessThan(0.02);
  });

  test("held keys out of time order throw instead of silently ignoring the later ones", () => {
    expect(() => held([[1, 5], [-2, 0]], 0)).toThrow(/key 1 at -2 s comes before key 0 at 1 s/);
    expect(() => heldFace([[2, { a: 1 }], [1, { a: 0 }]], 3)).toThrow(/comes before/);
    expect(held([[0, 1], [1, 2], [1, 3]], 9)).toBeCloseTo(3, 5);
  });

  test("puppet helpers, patrol, findMouth, and world-space puppet engine work end-to-end", () => {
    expect(held([[0, 0], [1, 10]], 0.5, 0.2)).toBeCloseTo(0, 5);
    expect(held([[0, 0], [1, 10]], 1.5, 0.2)).toBeCloseTo(10, 5);
    expect(heldV([[0, [0, 1]], [1, [2, 3]]], 2, 0.2)).toEqual([2, 3]);
    expect(heldFace([[0, { a: 0 }], [1, { a: 1, b: 0.5 }]], 2, 0.2)).toEqual({ a: 1, b: 0.5 });

    const cues = patrol([[0, 0], [4, 0], [4, 4], [0, 4]], "walk", 1.2, { horizon: 15 });
    expect(cues.length).toBeGreaterThan(10);
    expect(cues[0]!.t).toBe(0);
    expect(cues.at(-1)!.t).toBeGreaterThanOrEqual(15);
    expect(() => patrol([[1, 2], [1, 2]], "walk", 1.2)).toThrow(/zero perimeter/);

    const rig = buildHumanoidRig();
    const lipPos = findMouth(rig.root)();
    expect(lipPos.y).toBeGreaterThan(1.5);
    expect(lipPos.z).toBeGreaterThan(0.05);

    const p = puppet(rig.root);
    p.begin();
    const plant = p.plant();
    p.spine(0.2, 0.1, 0);
    const angles = p.aim(new THREE.Vector3(1, 1.5, 2));
    p.headTo(angles.yaw, angles.pitch, 0, 1);
    expect(p.eyes(angles.yaw, angles.pitch).eyeBlinkLeft).toBeGreaterThan(0);
    p.hands.Left.to(p.at(0.25, 1.2, 0.35), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0), 1);
    p.hands.Left.curl(0.5, 1);
    plant();
    expect(Number.isFinite(p.head.quaternion.w)).toBe(true);
  });

  test("footShadows tracks soles and fades when lifted", () => {
    expect(createFootShadowTexture().image.width).toBe(128);
    const rig = buildHumanoidRig();
    const scene = new THREE.Scene();
    scene.add(rig.root);
    const shadows = footShadows(rig.root, scene);
    shadows.follow();
    expect(shadows.meshes.length).toBe(2);
    expect(shadows.meshes[0]!.visible).toBe(true);
    rig.root.position.y = 0.5;
    shadows.follow();
    expect(shadows.meshes[0]!.visible).toBe(false);
    shadows.hide();
    shadows.dispose();

    const raisedRig = buildHumanoidRig();
    const raisedScene = new THREE.Scene().add(raisedRig.root);
    raisedRig.root.position.y = 1.2;
    const raisedShadows = footShadows(raisedRig.root, raisedScene, { floorY: 1.2 });
    raisedShadows.follow();
    expect(raisedShadows.meshes[0]!.visible).toBe(true);
    expect(raisedShadows.meshes[0]!.position.y).toBeCloseTo(1.208, 4);
    raisedRig.root.position.y = 1.7;
    raisedShadows.follow();
    expect(raisedShadows.meshes[0]!.visible).toBe(false);
    raisedShadows.dispose();
  });

  test("crowd planCrowd prevents clashes and buildCrowd binds walkers in DetachedBindMode", async () => {
    const plan = {
      gaits: [{ file: "a", act: "walk", stride: 1.2 }],
      lasts: 4,
      stands: [0, 1.6, 0] as const,
      lens: (t: number) => [0, 1.6, 3 + t * 0.1] as const,
      obstacles: [[2, 2, 0.5]] as const,
      areas: [{ tries: 500, x0: -4, x1: 4, z0: -4, z1: 4, headings: [Math.PI / 2, -Math.PI / 2], spread: 0.1 }],
      maxWalkers: 12,
    };
    const walkers = planCrowd(plan);
    expect(walkers.length).toBeGreaterThan(0);
    for (const w of walkers) {
      expect(Math.hypot(w.x, w.z)).toBeGreaterThan(0.8);
      expect(Math.hypot(w.x - 2, w.z - 2)).toBeGreaterThanOrEqual(0.5);
    }

    const walkClip = new THREE.AnimationClip("walk", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 1.2]),
      new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
    const crowd = await buildCrowd(
      { ...plan, paces: [1], maxWalkers: 3 },
      async () => buildHumanoidRig().root as Performer,
      { walk: { motion: walkClip } },
    );
    expect(crowd.walkers.length).toBe(3);
    crowd.at(1.5);
    expect(crowd.group.visible).toBe(true);
    expect((crowd.group.children[0]!.children[0] as THREE.SkinnedMesh).bindMode).toBe(
      THREE.DetachedBindMode,
    );
    crowd.at(null);
    expect(crowd.group.visible).toBe(false);
    crowd.dispose();

    const scaledCrowd = await buildCrowd(
      { ...plan, paces: [1], maxWalkers: 1 },
      async () => {
        const rig = buildHumanoidRig();
        rig.headMesh.scale.setScalar(0.01);
        rig.headMesh.rotation.x = -Math.PI / 2;
        rig.root.updateMatrixWorld(true);
        rig.headMesh.bind(rig.skeleton, rig.headMesh.matrixWorld.clone());
        return rig.root as Performer;
      },
      { walk: { motion: walkClip } },
    );
    scaledCrowd.at(0);
    scaledCrowd.group.updateMatrixWorld(true);
    const walkerGroup = scaledCrowd.group.children[0]!;
    const walkerMesh = walkerGroup.children[0] as THREE.SkinnedMesh;
    const worldSphere = walkerMesh.boundingSphere!.clone().applyMatrix4(walkerMesh.matrixWorld);
    expect(worldSphere.radius).toBeCloseTo(1.3 * scaledCrowd.walkers[0]!.size, 1);
    const cam = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 50);
    cam.position.set(walkerGroup.position.x, 1.5, walkerGroup.position.z + 2.0);
    cam.lookAt(walkerGroup.position.x, 1.4, walkerGroup.position.z);
    cam.updateMatrixWorld(true);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
    );
    expect(frustum.intersectsObject(walkerMesh)).toBe(true);
    scaledCrowd.dispose();
  });

  test("fur metricSkin, scatterFurCoat with morph follow, and hairCardsToStrands build volumetric GPU coats", () => {
    setFurTime(1.25);
    setFurWind(0.8);
    setFurPixelScale(1080);
    expect(furSharedUniforms.uTime.value).toBe(1.25);
    expect(furSharedUniforms.uWind.value).toBe(0.8);
    expect(furSharedUniforms.uPixelScale.value).toBeCloseTo(2 / 1080, 6);

    const rig = buildHumanoidRig();
    const metric = metricSkin(rig.headMesh, rig.root);
    rig.headMesh.morphTargetInfluences![0] = 1;
    const moved = metric.morphed();
    expect(moved.some((v) => Math.abs(v) > 1e-4)).toBe(true);

    const coat = scatterFurCoat(metric.skin, {
      name: "TestFur",
      count: 64,
      seed: 42,
      segments: 3,
      follows: true,
      into: rig.root,
      tuft(_skin, out) {
        out.length = 0.015;
        out.flow.set(0, -1, 0.2);
        out.width = 0.0005;
        return true;
      },
    });
    expect(coat.geometry.instanceCount).toBe(64);
    expect(coat.customDepthMaterial).toBeInstanceOf(THREE.MeshDepthMaterial);
    expect(coat.customDistanceMaterial).toBeInstanceOf(THREE.MeshDistanceMaterial);
    coat.follow?.(moved);
    coat.coat.density(0.5);
    expect(coat.geometry.instanceCount).toBe(32);
    coat.coat.dispose();

    const cardGeo = new THREE.PlaneGeometry(0.05, 0.2, 1, 4);
    const cardPos = cardGeo.getAttribute("position");
    const cSkinI = new Uint16Array(cardPos.count * 4);
    const cSkinW = new Float32Array(cardPos.count * 4);
    for (let i = 0; i < cardPos.count; i++) cSkinW[i * 4] = 1;
    cardGeo.setAttribute("skinIndex", new THREE.BufferAttribute(cSkinI, 4));
    cardGeo.setAttribute("skinWeight", new THREE.BufferAttribute(cSkinW, 4));
    const cardMesh = new THREE.SkinnedMesh(cardGeo, new THREE.MeshStandardMaterial({ color: 0x3a2618 }));
    cardMesh.bind(rig.skeleton);
    rig.root.add(cardMesh);

    expect(extractHairCardLocks(cardMesh, 3).length).toBe(1);
    const strands = hairCardsToStrands(cardMesh, { count: 48, seed: 7 });
    expect(cardMesh.visible).toBe(false);
    expect(strands.geometry.instanceCount).toBe(48);
    strands.coat.dispose();

    let calls = 0;
    let accepted = 0;
    const sparseCoat = scatterFurCoat(metric.skin, {
      name: "SparseFur",
      count: 64,
      seed: 42,
      segments: 3,
      tries: 1,
      into: rig.root,
      tuft(_skin, out) {
        if (calls++ % 4 !== 0) return false;
        accepted++;
        out.length = 0.015;
        out.flow.set(0, -1, 0.2);
        out.width = 0.0005;
        return true;
      },
    });
    expect(accepted).toBeGreaterThan(0);
    expect(accepted).toBeLessThan(64);
    expect(sparseCoat.geometry.instanceCount).toBe(accepted);
    const aNormal = sparseCoat.geometry.getAttribute("aNormal") as THREE.InstancedBufferAttribute;
    for (let i = 0; i < sparseCoat.geometry.instanceCount; i++) {
      expect(Math.hypot(aNormal.getX(i), aNormal.getY(i), aNormal.getZ(i))).toBeGreaterThan(0);
    }
    sparseCoat.coat.density(0.5);
    expect(sparseCoat.geometry.instanceCount).toBe(Math.round(accepted * 0.5));
    sparseCoat.coat.dispose();
  });
});
