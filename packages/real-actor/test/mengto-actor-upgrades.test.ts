import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { applyFabricWeave, bakeModalWindTrack, MODAL_WIND_PRESETS } from "../src/actor-fx";
import { fixLoopClip, measureFootPace, measureInPlaceLocomotionPace } from "../src/clips";
import {
  applyRealisticEyes,
  cloneRealisticEyes,
  DEFAULT_EYE_SOCKET_DEPTH,
  evaluateAlmondEyeAperture,
  getRealisticEyesHandle,
  isInsideAlmondEyeCutout,
  swapRealisticEyes,
} from "../src/eyes";
import { ANATOMY_LIMITS, arcAboutShoulder, auditArmAnatomy, seatGripInParentSpace } from "../src/ik";
import { capturePortrait } from "../src/portraits";

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D) {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function buildSkinnedArmRig(opts: { armatureScale?: number; splitMeshes?: boolean; glbBind?: boolean } = {}) {
  const s = opts.armatureScale ?? 1;
  const inv = 1 / s;
  const geoInv = opts.glbBind ? 1 : inv;
  const root = new THREE.Group();
  root.name = "AuditRig";
  const armature = new THREE.Group();
  armature.name = "Armature";
  armature.scale.setScalar(s);
  root.add(armature);

  const hips = makeBone("mixamorigHips", [0, 1 * inv, 0], armature);
  const spine = makeBone("mixamorigSpine", [0, 0.15 * inv, 0], hips);
  const spine2 = makeBone("mixamorigSpine2", [0, 0.25 * inv, 0], spine);
  makeBone("mixamorigNeck", [0, 0.12 * inv, 0], spine2);
  makeBone("mixamorigHead", [0, 0.1 * inv, 0], spine2);

  for (const [side, dir] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const shoulder = makeBone(`mixamorig${side}Shoulder`, [0.06 * dir * inv, 0.08 * inv, 0], spine2);
    const arm = makeBone(`mixamorig${side}Arm`, [0.14 * dir * inv, 0, 0], shoulder);
    const fore = makeBone(`mixamorig${side}ForeArm`, [0, -0.28 * inv, 0], arm);
    const hand = makeBone(`mixamorig${side}Hand`, [0, -0.24 * inv, 0], fore);
    makeBone(`mixamorig${side}HandMiddle1`, [0, -0.08 * inv, 0], hand);
    makeBone(`mixamorig${side}HandIndex1`, [0.02 * dir * inv, -0.08 * inv, 0.01 * inv], hand);
  }

  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const leftArmIdx = bones.findIndex((b) => b.name === "mixamorigLeftArm");
  const leftForeIdx = bones.findIndex((b) => b.name === "mixamorigLeftForeArm");

  const makeArmMesh = (name: string, yCenter: number, height: number) => {
    const geo = new THREE.CylinderGeometry(0.05 * geoInv, 0.05 * geoInv, height * geoInv, 8, 6);
    geo.translate(0.2 * geoInv, yCenter * geoInv, 0);
    const pos = geo.getAttribute("position");
    const sIdx = new Uint16Array(pos.count * 4);
    const sWt = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / geoInv;
      const wFore = THREE.MathUtils.clamp((1.48 - y) / 0.52, 0, 1);
      sIdx[i * 4] = leftArmIdx;
      sIdx[i * 4 + 1] = leftForeIdx;
      sWt[i * 4] = 1 - wFore;
      sWt[i * 4 + 1] = wFore;
    }
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(sIdx, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(sWt, 4));
    const skel = new THREE.Skeleton(bones);
    skel.calculateInverses();
    const m = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
    m.name = name;
    armature.add(m);
    root.updateMatrixWorld(true);
    m.bind(skel, opts.glbBind ? new THREE.Matrix4() : m.matrixWorld);
    return m;
  };

  if (opts.splitMeshes) {
    makeArmMesh("UpperArmSleeve", 1.35, 0.26);
    makeArmMesh("ForeArmSkin", 1.09, 0.26);
  } else {
    makeArmMesh("ArmSkinMesh", 1.22, 0.52);
  }
  root.updateMatrixWorld(true);
  return { root, armature };
}

function buildLocomotionRig() {
  const root = new THREE.Group();
  const hips = makeBone("mixamorigHips", [0, 1, 0], root);
  for (const [side, dir] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const up = makeBone(`mixamorig${side}UpLeg`, [0.1 * dir, -0.05, 0], hips);
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.45, 0], up);
    const foot = makeBone(`mixamorig${side}Foot`, [0, -0.45, 0], leg);
    makeBone(`mixamorig${side}ToeBase`, [0, -0.02, 0.12], foot);
  }
  root.updateMatrixWorld(true);
  return { root };
}

function buildEyeActor(
  name: string,
  opts: { boneScale?: number; headMatName?: string; skinnedHead?: boolean; glbHead?: boolean; skipWorldUpdate?: boolean } = {},
) {
  const s = opts.boneScale ?? 1;
  const inv = 1 / s;
  const geoInv = opts.glbHead ? 1 : inv;
  const person = new THREE.Group();
  person.name = name;
  const armature = new THREE.Group();
  armature.name = "Armature";
  armature.scale.setScalar(s);
  person.add(armature);

  const hips = makeBone("mixamorigHips", [0, 1 * inv, 0], armature);
  const head = makeBone("mixamorigHead", [0, 0.65 * inv, 0], hips);
  const leftEyeBone = makeBone("mixamorigLeftEye", [0.032 * inv, 0.05 * inv, 0.08 * inv], head);
  leftEyeBone.rotation.set(0.3, -0.4, 0.2);
  makeBone("mixamorigRightEye", [-0.032 * inv, 0.05 * inv, 0.08 * inv], head);

  const headGeo = new THREE.BoxGeometry(0.18 * geoInv, 0.22 * geoInv, 0.18 * geoInv, 2, 2, 2);
  headGeo.translate(0, 1.68 * geoInv, 0);
  headGeo.clearGroups();
  headGeo.addGroup(0, 18, 0);
  headGeo.addGroup(18, 18, 1);
  const headMat = new THREE.MeshPhysicalMaterial({ name: opts.headMatName ?? "Actor_head" });
  const hairMat = new THREE.MeshStandardMaterial({ name: "Hair" });
  let headMesh: THREE.Mesh;
  if (opts.skinnedHead) {
    const bones = [hips, head];
    const count = headGeo.getAttribute("position").count;
    const sIdx = new Uint16Array(count * 4);
    const sWt = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      sIdx[i * 4] = 1;
      sWt[i * 4] = 1;
    }
    headGeo.setAttribute("skinIndex", new THREE.BufferAttribute(sIdx, 4));
    headGeo.setAttribute("skinWeight", new THREE.BufferAttribute(sWt, 4));
    person.updateMatrixWorld(true);
    const skel = new THREE.Skeleton(bones);
    skel.calculateInverses();
    const sm = new THREE.SkinnedMesh(headGeo, [headMat, hairMat]);
    armature.add(sm);
    if (!opts.skipWorldUpdate) person.updateMatrixWorld(true);
    sm.bind(skel, opts.glbHead ? new THREE.Matrix4() : sm.matrixWorld);
    headMesh = sm;
  } else {
    headMesh = new THREE.Mesh(headGeo, [headMat, hairMat]);
    if (s !== 1) headMesh.scale.setScalar(s);
    person.add(headMesh);
  }
  headMesh.name = "HeadMesh";

  const eyeGeo = new THREE.SphereGeometry(0.012, 12, 10);
  const eyeMat = new THREE.MeshStandardMaterial({ name: "EyeMat" });
  const leftEyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
  leftEyeMesh.name = "LeftEyeMesh";
  leftEyeMesh.userData.MhObjectType = "Eyes";
  const rightEyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
  rightEyeMesh.name = "RightEyeMesh";
  rightEyeMesh.userData.MhObjectType = "Eyes";
  person.add(leftEyeMesh, rightEyeMesh);

  if (!opts.skipWorldUpdate) person.updateMatrixWorld(true);
  return { person, headMesh, eyeMat, headMat, hairMat };
}

describe("MengTo SOTA upgrades in packages/real-actor", () => {
  test("portraits.ts: capturePortrait uses precise skinned Box3 bounds", () => {
    const root = new THREE.Group();
    const base = makeBone("BaseBone", [0, 0, 0], root);
    const tip = makeBone("TipBone", [0, 1.7, 0], base);
    root.updateMatrixWorld(true);
    const geo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    geo.translate(0, 1.7, 0);
    const count = geo.getAttribute("position").count;
    const sIdx = new Uint16Array(count * 4);
    const sWt = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      sIdx[i * 4] = 1;
      sWt[i * 4] = 1;
    }
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(sIdx, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(sWt, 4));
    const skel = new THREE.Skeleton([base, tip]);
    skel.calculateInverses();
    const skinned = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
    skinned.bind(skel);
    root.add(skinned);
    base.rotation.z = -Math.PI / 2;
    root.updateMatrixWorld(true);

    const camPos = new THREE.Vector3();
    const rt = new THREE.WebGLRenderTarget(16, 16);
    const renderer = {
      shadowMap: { enabled: false },
      getRenderTarget: () => rt,
      setRenderTarget: () => {},
      clear: () => {},
      render: (_s: THREE.Scene, cam: THREE.Camera) => camPos.copy(cam.position),
      initRenderTarget: () => {},
      copyTextureToTexture: () => {},
    } as unknown as THREE.WebGLRenderer;

    const shot = capturePortrait(renderer, root, { width: 32, height: 32, samples: 0, useRoomEnvironment: false });
    shot.dispose();
    rt.dispose();
    geo.dispose();
    (skinned.material as THREE.Material).dispose();
    expect(camPos.x).toBeGreaterThan(1.4);
    expect(camPos.y).toBeLessThan(0.3);
  });

  test("ik.ts: auditArmAnatomy checks limits, snap rate, and scaled/Rocketbox GLB Armatures", () => {
    expect(ANATOMY_LIMITS).toEqual({
      elbowMinDeg: 10, elbowMaxDeg: 152, wristBendMaxDeg: 50, wristRollMaxDeg: 45,
      forearmTwistMaxDeg: 52, upperArmTwistMaxDeg: 52, armRaiseMaxDeg: 105,
      skinStretchMax: 2.0, skinCrushMax: 3.0, maxDegPerFrame: 35,
    });

    const rig = buildSkinnedArmRig({ armatureScale: 0.01 });
    rig.root.rotation.set(0.2, Math.PI * 0.5, 0.15);
    const lFore = rig.root.getObjectByName("mixamorigLeftForeArm") as THREE.Bone;
    const rFore = rig.root.getObjectByName("mixamorigRightForeArm") as THREE.Bone;
    lFore.rotation.x = -0.5;
    rFore.rotation.x = -0.5;
    const ok = auditArmAnatomy(rig.root);
    expect(ok.passed).toBe(true);
    expect(ok.sides.Left!.elbowFlexDeg).toBeCloseTo((0.5 * 180) / Math.PI, 1);
    expect(ok.sides.Left!.armRaiseDeg).toBeLessThan(5);
    expect(ok.sides.Left!.skinStretchP99).toBeGreaterThan(0.95);
    expect(ok.sides.Left!.skinStretchP99).toBeLessThan(1.3);
    expect(rig.armature.scale.x).toBeCloseTo(0.01, 6);

    const rbGlb = buildSkinnedArmRig({ armatureScale: 0.01, glbBind: true });
    (rbGlb.root.getObjectByName("mixamorigLeftForeArm") as THREE.Bone).rotation.x = -0.5;
    (rbGlb.root.getObjectByName("mixamorigRightForeArm") as THREE.Bone).rotation.x = -0.5;
    const rbOk = auditArmAnatomy(rbGlb.root);
    expect(rbOk.passed).toBe(true);
    expect(rbOk.sides.Left!.skinStretchP99).toBeGreaterThan(0.95);
    expect(rbOk.sides.Left!.skinStretchP99).toBeLessThan(1.3);

    const lArm = rig.root.getObjectByName("mixamorigLeftArm") as THREE.Bone;
    const lHand = rig.root.getObjectByName("mixamorigLeftHand") as THREE.Bone;
    lArm.rotation.z = 2.1;
    lFore.rotation.set(0, 1.3, 0);
    lHand.rotation.z = 1.1;
    const badMetrics = auditArmAnatomy(rig.root).violations.map((v) => v.metric);
    expect(badMetrics).toContain("elbowMinDeg");
    expect(badMetrics).toContain("armRaiseMaxDeg");
    expect(badMetrics).toContain("forearmTwistMaxDeg");
    expect(badMetrics).toContain("wristBendMaxDeg");

    lArm.rotation.set(0, 0, 0);
    lFore.rotation.set(0, 0, 0);
    lHand.rotation.set(0, 0, 0);
    const snapClip = new THREE.AnimationClip("snap", 0.5, [
      new THREE.QuaternionKeyframeTrack(
        "mixamorigLeftForeArm.quaternion",
        [0, 0.5],
        [0, 0, 0, 1, ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -2.8).toArray()],
      ),
    ]);
    const clipAudit = auditArmAnatomy(rig.root, { clip: snapClip, sampleRate: 4 });
    expect(clipAudit.passed).toBe(false);
    expect(clipAudit.sides.Left!.maxDegPerFrame).toBeGreaterThan(ANATOMY_LIMITS.maxDegPerFrame);
    expect(lFore.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);

    const splitRig = buildSkinnedArmRig({ splitMeshes: true });
    (splitRig.root.getObjectByName("mixamorigLeftForeArm") as THREE.Bone).position.y -= 1.2;
    const stretchAudit = auditArmAnatomy(splitRig.root);
    expect(stretchAudit.sides.Left!.skinEdgeCount).toBeGreaterThan(0);
    expect(stretchAudit.sides.Left!.skinStretchP99).toBeGreaterThan(ANATOMY_LIMITS.skinStretchMax);
    expect(stretchAudit.violations.some((v) => v.metric === "skinStretchMax")).toBe(true);
  });

  test("ik.ts: arcAboutShoulder and seatGripInParentSpace work in metric and parent space", () => {
    const shoulder = new THREE.Vector3(0.2, 1.4, 0);
    const fromW = new THREE.Vector3(0.65, 1.4, 0.05);
    const toW = new THREE.Vector3(-0.25, 1.4, 0.05);
    const midArc = arcAboutShoulder(shoulder, fromW, toW, 0.5);
    expect(midArc.distanceTo(shoulder)).toBeCloseTo(fromW.distanceTo(shoulder), 5);
    expect(midArc.z).toBeGreaterThan(0.4);
    expect(arcAboutShoulder(shoulder, fromW, toW, 0).distanceTo(fromW)).toBeLessThan(1e-6);
    expect(arcAboutShoulder(shoulder, fromW, toW, 1).distanceTo(toW)).toBeLessThan(1e-6);

    const parent = new THREE.Group();
    parent.position.set(3, -1.5, 2);
    parent.rotation.set(0.3, -1.1, 0.25);
    parent.scale.setScalar(0.01);
    const handGroup = new THREE.Group();
    handGroup.position.set(12, 8, -5);
    parent.add(handGroup);
    const padAnchor = new THREE.Object3D();
    padAnchor.position.set(1.5, -0.5, 2);
    handGroup.add(padAnchor);
    parent.updateMatrixWorld(true);
    const deformedPadWorld = padAnchor.getWorldPosition(new THREE.Vector3());
    const targetPadWorld = new THREE.Vector3(4.2, 0.8, 1.1);
    seatGripInParentSpace(handGroup, parent, deformedPadWorld, targetPadWorld);
    expect(padAnchor.getWorldPosition(new THREE.Vector3()).distanceTo(targetPadWorld)).toBeLessThan(1e-5);
  });

  test("eyes.ts: cutout math, per-clone blink sync, 0.01 cm socketDepth uniform, and Basemesh/Hair swap cutout", () => {
    expect(DEFAULT_EYE_SOCKET_DEPTH).toBe(0.022);
    const mid = evaluateAlmondEyeAperture(0);
    const corner = evaluateAlmondEyeAperture(1);
    expect(mid.upper).toBeGreaterThan(corner.upper);
    expect(mid.lower).toBeLessThan(corner.lower);
    expect(isInsideAlmondEyeCutout(0, 0)).toBe(true);
    expect(isInsideAlmondEyeCutout(0.044, 0.02)).toBe(false);

    const { person: src, headMesh, eyeMat, headMat, hairMat } = buildEyeActor("EyeUpgradeSrc", {
      boneScale: 0.01,
      skinnedHead: true,
    });
    const handle = applyRealisticEyes(src, {
      lidBevel: { color: "#9c7058", waterlineGloss: 0.9 },
      upperLashCards: { count: 12, length: 0.007 },
      upperLidShadowBand: { strength: 0.75, bandHeight: 0.4, sharpness: 0.35 },
      shapedCutout: { socketDepth: 0.022 },
      blinkOcclusion: [0.1, 0.2],
    });
    expect(getRealisticEyesHandle(src)).toBe(handle);
    expect(src.userData.realActorEyes).toBeUndefined();
    const headMats = headMesh.material as THREE.Material[];
    expect(headMats[0]!.customProgramCacheKey?.()).toContain("ra-eye-shaped-cutout");
    expect(headMats[1]!).toBe(hairMat);
    expect(headMats[1]!.customProgramCacheKey?.() ?? "").not.toContain("ra-eye-shaped-cutout");

    const fakeShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: "#include <common>\n#include <begin_vertex>",
      fragmentShader: "#include <common>\n#include <clipping_planes_fragment>",
    };
    headMats[0]!.onBeforeCompile(fakeShader as never, {} as never);
    expect(fakeShader.uniforms.uEyeCutoutSocketDepth!.value).toBeCloseTo(2.2, 4);

    const srcAnchor = src.getObjectByName("LeftEyeSocketUpgrades")!;
    srcAnchor.updateMatrixWorld(true);
    expect(new THREE.Vector3().setFromMatrixScale(srcAnchor.matrixWorld).x).toBeCloseTo(1, 3);

    handle.setBlinkOcclusion(0.95, 0.1);
    const cloned = src.clone(true);
    const cloneHandle = cloneRealisticEyes(src, cloned, { cloneMaterials: true })!;
    expect(cloneHandle).toBeDefined();
    expect(cloneHandle.materials[0]).not.toBe(handle.materials[0]);
    expect(cloned.getObjectByName("UpperLidBevelRibbon")!.rotation.x).toBeGreaterThan(0.35);

    cloneHandle.setBlinkOcclusion(0.15, 0.85);
    expect(src.getObjectByName("UpperLidBevelRibbon")!.rotation.x).toBeGreaterThan(0.35);
    expect(cloned.getObjectByName("UpperLidBevelRibbon")!.rotation.x).toBeLessThan(0);

    cloneHandle.dispose();
    expect(src.getObjectByName("UpperLidBevelRibbon")).toBeDefined();
    expect(cloned.getObjectByName("UpperLidBevelRibbon")).toBeUndefined();

    handle.dispose();
    expect(getRealisticEyesHandle(src)).toBeUndefined();
    expect((headMesh.material as THREE.Material[])[0]).toBe(headMat);
    expect(src.getObjectByName("UpperLidBevelRibbon")).toBeUndefined();
    expect((src.getObjectByName("LeftEyeMesh") as THREE.Mesh).material).toBe(eyeMat);

    const { person: swapActor, headMesh: swapHead, headMat: swapHeadMat, hairMat: swapHair } =
      buildEyeActor("SwapActor", { headMatName: "Basemesh", boneScale: 0.01, skinnedHead: true });
    const swapped = swapRealisticEyes(swapActor, {
      radius: 0.012,
      lidBevel: true,
      upperLashCards: true,
      upperLidShadowBand: true,
      shapedCutout: { socketDepth: 0.022 },
    });
    const swapMats = swapHead.material as THREE.Material[];
    expect(swapMats[0]!.customProgramCacheKey?.()).toContain("ra-eye-shaped-cutout");
    expect(swapMats[1]!).toBe(swapHair);
    expect(swapMats[1]!.customProgramCacheKey?.() ?? "").not.toContain("ra-eye-shaped-cutout");
    swapped.setBlink(0.8, 0.2);
    expect(swapActor.getObjectByName("UpperLidBevelRibbon")).toBeDefined();
    swapped.dispose();
    expect((swapHead.material as THREE.Material[])[0]).toBe(swapHeadMat);
    expect(swapActor.getObjectByName("UpperLidBevelRibbon")).toBeUndefined();

    const freshRb = buildEyeActor("FreshRbHead", { boneScale: 0.01, skinnedHead: true, glbHead: true, skipWorldUpdate: true });
    const freshHandle = applyRealisticEyes(freshRb.person, { shapedCutout: { socketDepth: 0.022 } });
    const freshShader = { ...fakeShader, uniforms: {} as Record<string, { value: unknown }> };
    (freshRb.headMesh.material as THREE.Material[])[0]!.onBeforeCompile(freshShader as never, {} as never);
    expect(freshShader.uniforms.uEyeCutoutSocketDepth!.value).toBeCloseTo(0.022, 4);
    freshHandle.dispose();
  });

  test("clips.ts: fixLoopClip aligns mismatched tracks, flips antipodal quats, and supports snap mode", () => {
    const sharedTimes = new Float32Array([0.1, 0.35, 0.6]);
    const shortTimes = new Float32Array([0.1, 0.6]);
    const posValues = new Float32Array([0, 1, 0, 0, 1.1, 0.2, 0.05, 1, 0]);
    const qStart = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.2);
    const qEnd = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.55);
    const qOppEnd = new THREE.Quaternion(-qEnd.x, -qEnd.y, -qEnd.z, -qEnd.w);
    const quatValues = new Float32Array([...qStart.toArray(), ...qOppEnd.toArray()]);

    const src = new THREE.AnimationClip("TripoRun", 0.6, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", sharedTimes, posValues),
      new THREE.QuaternionKeyframeTrack("mixamorigLeftArm.quaternion", shortTimes, quatValues),
    ]);
    const fixed = fixLoopClip(src);
    expect(fixed.tracks[0]!.times).not.toBe(sharedTimes);
    expect(fixed.tracks[1]!.times).not.toBe(shortTimes);
    expect(sharedTimes[0]).toBeCloseTo(0.1, 6);
    expect(fixed.duration).toBeCloseTo(0.75, 5);
    expect(fixed.tracks[0]!.times[fixed.tracks[0]!.times.length - 1]).toBeCloseTo(fixed.duration, 5);
    expect(fixed.tracks[1]!.times[fixed.tracks[1]!.times.length - 1]).toBeCloseTo(fixed.duration, 5);
    expect(fixed.tracks[0]!.values[fixed.tracks[0]!.values.length - 3]).toBeCloseTo(0, 5);
    const fixedEndQ = new THREE.Quaternion().fromArray(fixed.tracks[1]!.values, fixed.tracks[1]!.values.length - 4);
    expect(fixedEndQ.angleTo(qStart)).toBeLessThan(1e-5);
    expect(fixedEndQ.dot(qStart)).toBeLessThan(-0.99);

    const snapped = fixLoopClip(src, { mode: "snap" });
    expect(snapped.duration).toBeCloseTo(0.5, 5);
    expect(snapped.tracks[0]!.times.length).toBe(3);
    expect(snapped.tracks[0]!.values[6]).toBeCloseTo(0, 5);
  });

  test("clips.ts: floor-gated pace carries airborne velocity and honors explicit floorGated: false", () => {
    const { root } = buildLocomotionRig();
    const times = [0, 0.3, 0.35, 0.5, 0.8, 0.85, 1];
    const runClip = new THREE.AnimationClip("InPlaceRun", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 0]),
      new THREE.VectorKeyframeTrack(
        "mixamorigLeftUpLeg.position",
        times,
        [0.1, -0.05, 0.3, 0.1, -0.05, -0.3, 0.1, 0.14, -0.3, 0.1, 0.14, 0.3, 0.1, 0.14, 0.3, 0.1, 0.14, 0.3, 0.1, -0.05, 0.3],
      ),
      new THREE.VectorKeyframeTrack(
        "mixamorigRightUpLeg.position",
        times,
        [-0.1, 0.14, 0.3, -0.1, 0.14, 0.3, -0.1, 0.14, 0.3, -0.1, -0.05, 0.3, -0.1, -0.05, -0.3, -0.1, 0.14, -0.3, -0.1, 0.14, 0.3],
      ),
    ]);
    const gatedCarry = measureFootPace(root, runClip, { floorGated: true, floorTolerance: 0.04, airborneCarry: true, steps: 80 });
    const gatedNoCarry = measureFootPace(root, runClip, { floorGated: true, floorTolerance: 0.04, airborneCarry: false, steps: 80 });
    const legacy = measureFootPace(root, runClip);
    const forcedLegacy = measureFootPace(root, runClip, { floorGated: false, floorTolerance: 0.04, airborneCarry: false });
    const locoGated = measureInPlaceLocomotionPace(root, runClip, { floorGated: true, floorTolerance: 0.04, airborneCarry: true, steps: 80 });
    const locoLegacy = measureInPlaceLocomotionPace(root, runClip, { floorGated: false, floorTolerance: 0.04 });
    expect(gatedCarry).toBeGreaterThan(gatedNoCarry);
    expect(gatedCarry).toBeGreaterThan(0.8);
    expect(forcedLegacy).toBeCloseTo(legacy, 6);
    expect(locoGated).toBeCloseTo(gatedCarry, 4);
    expect(locoLegacy).toBeCloseTo(measureInPlaceLocomotionPace(root, runClip), 6);
  });

  test("actor-fx.ts: sheen/anisotropy floor, explicit sheen override, and bakeModalWindTrack", () => {
    const physMat = new THREE.MeshPhysicalMaterial({ name: "SilkShirt", sheen: 0.8, anisotropy: 0 });
    const weave = applyFabricWeave(physMat, { sheen: 0.2, anisotropy: 0 });
    expect(physMat.sheen).toBeCloseTo(0.2, 5);
    expect(physMat.anisotropy).toBeGreaterThanOrEqual(0.0001);
    weave.setSheen(0);
    weave.setAnisotropy(0);
    expect(physMat.sheen).toBeGreaterThanOrEqual(0.0001);
    expect(physMat.anisotropy).toBeGreaterThanOrEqual(0.0001);
    weave.dispose();

    expect(Math.min(...MODAL_WIND_PRESETS.short.frequenciesHz)).toBeGreaterThanOrEqual(2.8);
    expect(Math.max(...MODAL_WIND_PRESETS.short.frequenciesHz)).toBeLessThanOrEqual(4.2);
    expect(Math.min(...MODAL_WIND_PRESETS.long.frequenciesHz)).toBeGreaterThanOrEqual(1.2);
    expect(Math.max(...MODAL_WIND_PRESETS.long.frequenciesHz)).toBeLessThanOrEqual(2.8);

    const stepShort = bakeModalWindTrack({ preset: "short", duration: 2, sampleRate: 120, loop: false, coupling: 0, input: () => 1 });
    const stepLong = bakeModalWindTrack({ preset: "long", duration: 2, sampleRate: 120, loop: false, coupling: 0, input: () => 1 });
    expect(stepShort.sampleMode(0.15, 0)).toBeGreaterThan(stepLong.sampleMode(0.15, 0));
    expect(stepShort.sampleMode(1.99, 0)).toBeGreaterThan(0.95);
    expect(stepShort.sampleMode(1.99, 0)).toBeLessThan(1.05);

    const wind = bakeModalWindTrack({ preset: "long", duration: 12, sampleRate: 120, loop: true });
    const sA = wind.sample(3.45);
    wind.sample(9.8);
    expect(wind.sample(3.45)).toEqual(sA);
    expect(wind.sampleMode(3.45, 0)).toBeCloseTo(sA[0]!, 6);
    expect(wind.values[0]).toBeCloseTo(wind.values[wind.values.length - wind.modeCount]!, 3);
    expect(wind.sample(0)[0]).toBeCloseTo(wind.sample(12 - 1e-4)[0]!, 2);
    expect(wind.blendWithPose(0.4, 3.45, 0.5, 0)).toBeCloseTo(0.4 + 0.6 * 0.5 * THREE.MathUtils.clamp(sA[0]!, 0, 1), 6);
  });
});
