import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  FEET_ON_DESK_PHONE_CALL_CLIPS,
  FEET_ON_DESK_PHONE_CALL_META,
  FEET_ON_DESK_PHONE_CALL_PRESETS,
  applyBossHeadSheen,
  createFeetOnDeskPhoneCall,
  feetOnDeskPhoneCallActsFrom,
  feetOnDeskPhoneCallCues,
  feetOnDeskPhoneCallFace,
} from "../../src/beats/feet-on-desk-phone-call";
import { worldOf } from "../../src/beats/shared";
import { clampMakeHumanMouth } from "../../src/expressions";

const TEST_ARKIT_MORPHS = [
  "mouthSmileLeft", "mouthSmileRight", "cheekSquintLeft", "cheekSquintRight",
  "eyeSquintLeft", "eyeSquintRight", "mouthDimpleLeft", "mouthDimpleRight",
  "mouthStretchLeft", "mouthStretchRight", "mouthUpperUpLeft", "mouthUpperUpRight",
  "mouthLowerDownLeft", "mouthLowerDownRight", "browOuterUpLeft", "browInnerUp",
  "eyeBlinkLeft", "eyeBlinkRight", "eyeLookDownLeft", "eyeLookDownRight", "jawOpen",
  "viseme_aa", "viseme_O", "viseme_E", "viseme_SS", "viseme_nn", "viseme_PP", "viseme_I", "viseme_DD",
] as const;

function computePalmNormal(rig: THREE.Object3D, side: "Left" | "Right", prefix = "mixamorig"): THREE.Vector3 {
  rig.updateMatrixWorld(true);
  const hand = worldOf(rig, `${side}Hand`, new THREE.Vector3(), prefix);
  const middle = worldOf(rig, `${side}HandMiddle1`, new THREE.Vector3(), prefix);
  const index = worldOf(rig, `${side}HandIndex1`, new THREE.Vector3(), prefix);
  const pinky = worldOf(rig, `${side}HandPinky1`, new THREE.Vector3(), prefix);
  const along = middle.sub(hand).normalize();
  const across = pinky.sub(index);
  const palm = new THREE.Vector3().crossVectors(along, across).multiplyScalar(side === "Right" ? 1 : -1);
  return palm.addScaledVector(along, -palm.dot(along)).normalize();
}

function buildPhoneCallRig(opts?: {
  prefix?: string;
  bip01Scale?: number;
  rocketboxHead?: boolean;
  includeSheenHead?: boolean;
}): THREE.Group {
  const prefix = opts?.prefix ?? "mixamorig";
  const root = new THREE.Group();
  root.name = "phoneBoss";
  const bones: THREE.Bone[] = [];

  const makeBone = (key: string, parent: THREE.Object3D, pos: [number, number, number]): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = `${prefix}${key}`;
    b.position.set(pos[0], pos[1], pos[2]);
    parent.add(b);
    bones.push(b);
    return b;
  };

  const s = opts?.bip01Scale ?? 1;
  let skelRoot: THREE.Object3D = root;
  if (s !== 1) {
    const bip = new THREE.Group();
    bip.name = "Bip01";
    bip.scale.setScalar(s);
    root.add(bip);
    skelRoot = bip;
  }

  const inv = 1 / s;
  const hips = makeBone("Hips", skelRoot, [0, 0.72 * inv, 0]);
  const spine = makeBone("Spine", hips, [0, 0.1 * inv, 0]);
  const spine1 = makeBone("Spine1", spine, [0, 0.12 * inv, 0]);
  const spine2 = makeBone("Spine2", spine1, [0, 0.14 * inv, 0]);
  const neck = makeBone("Neck", spine2, [0, 0.14 * inv, 0]);
  const head = makeBone("Head", neck, [0, 0.09 * inv, 0]);
  if (opts?.rocketboxHead) head.rotation.z = Math.PI / 2;

  for (const [side, dir] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const shoulder = makeBone(`${side}Shoulder`, spine2, [dir * 0.08 * inv, 0.1 * inv, 0]);
    const arm = makeBone(`${side}Arm`, shoulder, [dir * 0.12 * inv, 0, 0]);
    const fore = makeBone(`${side}ForeArm`, arm, [0, -0.28 * inv, 0]);
    const hand = makeBone(`${side}Hand`, fore, [0, -0.25 * inv, 0]);
    const fNames = ["Index", "Middle", "Ring", "Pinky"] as const;
    fNames.forEach((fname, idx) => {
      const f1 = makeBone(`${side}Hand${fname}1`, hand, [0, -0.08 * inv, (0.03 - idx * 0.02) * inv]);
      const f2 = makeBone(`${side}Hand${fname}2`, f1, [0, -0.03 * inv, 0]);
      makeBone(`${side}Hand${fname}3`, f2, [0, -0.02 * inv, 0]);
    });

    const upLeg = makeBone(`${side}UpLeg`, hips, [dir * 0.1 * inv, -0.05 * inv, 0]);
    const leg = makeBone(`${side}Leg`, upLeg, [0, -0.44 * inv, 0]);
    const foot = makeBone(`${side}Foot`, leg, [0, -0.44 * inv, 0]);
    makeBone(`${side}ToeBase`, foot, [0, -0.06 * inv, 0.14 * inv]);
  }

  root.updateMatrixWorld(true);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4));
  geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const dict: Record<string, number> = {};
  TEST_ARKIT_MORPHS.forEach((m, i) => {
    dict[m] = i;
  });

  const headMat = new THREE.MeshPhysicalMaterial({ name: "m008_head" });
  headMat.map = new THREE.Texture();
  const bodyMat = new THREE.MeshPhysicalMaterial({ name: "m008_suit" });

  const mesh = new THREE.SkinnedMesh(geo, opts?.includeSheenHead ? [headMat, bodyMat] : bodyMat);
  mesh.morphTargetDictionary = dict;
  mesh.morphTargetInfluences = Array.from({ length: TEST_ARKIT_MORPHS.length }, () => 0);
  const skel = new THREE.Skeleton(bones);
  mesh.bind(skel, new THREE.Matrix4());
  skel.calculateInverses();
  root.add(mesh);
  return root;
}

describe("presets, clips, acts, cues, and metadata", () => {
  test("exports verified Mixamo clip IDs, URLs, presets, and registry metadata", () => {
    expect(FEET_ON_DESK_PHONE_CALL_CLIPS.sit.id).toBe("mixamo:c9ccab1b-b96c-11e4-a802-0aaa78deedf9");
    expect(FEET_ON_DESK_PHONE_CALL_CLIPS.talkSeated.id).toBe("mixamo:c9c6500d-b96c-11e4-a802-0aaa78deedf9");
    expect(FEET_ON_DESK_PHONE_CALL_CLIPS.talkSeated.inplace).toBe(true);
    expect(FEET_ON_DESK_PHONE_CALL_PRESETS.cast).toBe("Business_Male_02");
    expect(FEET_ON_DESK_PHONE_CALL_PRESETS.yaw).toBe(-0.4);
    expect(FEET_ON_DESK_PHONE_CALL_PRESETS.deskHeight).toBe(0.76);
    expect(FEET_ON_DESK_PHONE_CALL_PRESETS.camera.fov).toBe(58);
    expect(FEET_ON_DESK_PHONE_CALL_META.id).toBe("feet-on-desk-phone-call");
    expect(FEET_ON_DESK_PHONE_CALL_META.clips).toHaveLength(2);
  });

  test("feetOnDeskPhoneCallActsFrom splices sit lower with 0..5s talkSeated upper and cues target sitTalk", () => {
    const rig = buildPhoneCallRig();
    const sit = new THREE.AnimationClip("sit", 4, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 4], [0, 0.5, 0, 0, 0.5, 0]),
      new THREE.QuaternionKeyframeTrack("mixamorigLeftUpLeg.quaternion", [0, 4], [0, 0, 0, 1, 0, 0, 0, 1]),
      new THREE.QuaternionKeyframeTrack("mixamorigRightArm.quaternion", [0, 4], [1, 0, 0, 0, 1, 0, 0, 0]),
    ]);
    const talkSeated = new THREE.AnimationClip("talkSeated", 8, [
      new THREE.QuaternionKeyframeTrack("mixamorigLeftUpLeg.quaternion", [0, 8], [0, 1, 0, 0, 0, 1, 0, 0]),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigSpine2.quaternion",
        [0, 2, 4, 6, 8],
        [0, 0, 0, 1, 0, 0.1, 0, 0.995, 0, 0.2, 0, 0.9798, 0, 0.3, 0, 0.9539, 0, 0.4, 0, 0.9165],
      ),
    ]);

    const acts = feetOnDeskPhoneCallActsFrom(rig, { sit, talkSeated });
    expect(acts.sitTalk.once).toBe(true);
    expect(acts.sitTalk.motion.tracks.some((t) => t.name === "mixamorigSpine2.quaternion")).toBe(true);
    expect(acts.sitTalk.motion.tracks.find((t) => t.name === "mixamorigLeftUpLeg.quaternion")?.values[1]).toBe(0);

    const cues = feetOnDeskPhoneCallCues({ from: 13.22, at: [5000.3, 24.5, -4.89] });
    expect(cues).toEqual([{ t: 13.22, at: [5000.3, 24.5, -4.89], act: "sitTalk", yaw: -0.4 }]);
  });
});

describe("feetOnDeskPhoneCallFace and applyBossHeadSheen", () => {
  test("computes exact grin, visemes, jawOpen, blink, laugh, mouthOverride, and MakeHuman clamping", () => {
    const base = feetOnDeskPhoneCallFace(13.5, { laugh: 0, down: 0.2 });
    const expectedBeat = Math.floor(13.5 * 7);
    const expectedOpen = 0.5 - 0.5 * Math.cos((13.5 * 7 - expectedBeat) * Math.PI * 2);
    const expectedPhrase = Math.sin(13.5 * 1.7) > 0.75 ? 0.15 : 1;
    expect(base.mouthSmileLeft).toBeCloseTo(0.85, 6);
    expect(base.mouthSmileRight).toBeCloseTo(0.85 * 0.9, 6);
    expect(base.eyeLookDownLeft).toBeCloseTo(0.2, 6);
    expect(base.jawOpen).toBeCloseTo(expectedPhrase * 0.12 * expectedOpen, 6);

    const blinkFrame = feetOnDeskPhoneCallFace(2.65);
    expect(blinkFrame.eyeBlinkLeft).toBe(1);
    expect(blinkFrame.eyeBlinkRight).toBe(1);

    const laughing = feetOnDeskPhoneCallFace(13.67, { laugh: 1 });
    expect(laughing.mouthSmileLeft).toBe(1);
    expect(laughing.jawOpen).toBeCloseTo(0.6 * (0.75 + 0.25 * Math.sin(13.67 * 26)), 6);

    const overridden = feetOnDeskPhoneCallFace(13.5, {
      mouthOverride: { viseme_aa: 0.72, jawOpen: 0.34 },
    });
    expect(overridden.viseme_aa).toBeCloseTo(0.72, 6);
    expect(overridden.jawOpen).toBeCloseTo(0.34, 6);

    const mhSafe = feetOnDeskPhoneCallFace(13.67, { laugh: 1, safeMakeHuman: true });
    const raw = feetOnDeskPhoneCallFace(13.67, { laugh: 1 });
    expect(mhSafe).toEqual(clampMakeHumanMouth(raw));
  });

  test("applyBossHeadSheen updates matching physical material only", () => {
    const rig = buildPhoneCallRig({ includeSheenHead: true });
    const count = applyBossHeadSheen(rig);
    expect(count).toBe(1);

    const mesh = rig.children.find((c): c is THREE.SkinnedMesh => c instanceof THREE.SkinnedMesh)!;
    const mats = mesh.material as THREE.MeshPhysicalMaterial[];
    expect(mats[0]!.sheen).toBe(0.5);
    expect(mats[0]!.roughness).toBe(0.5);
    expect(mats[0]!.sheenRoughness).toBe(0.55);
    expect(mats[0]!.sheenColorMap).toBe(mats[0]!.map);
    expect(mats[1]!.sheen).toBe(0);
  });
});

describe("createFeetOnDeskPhoneCall parity and customization", () => {
  test("places crossed ankles on desk edge plane, phone at right cheek/palm, and chair behind hips", () => {
    const rig = buildPhoneCallRig({ prefix: "mixamorig", bip01Scale: 0.01, rocketboxHead: true });
    const FLOOR = 24.515;
    const DESK_Z0 = -4.338;
    const DESK_TOP = FLOOR + 0.76;
    rig.position.set(5000.3, FLOOR, DESK_Z0 - 0.55);
    rig.rotation.y = -0.4;
    rig.updateMatrixWorld(true);

    const phone = new THREE.Group();
    const chair = new THREE.Group();
    const handle = createFeetOnDeskPhoneCall(rig, {
      deskTopY: DESK_TOP,
      deskEdgeZ: DESK_Z0,
      phone,
      chair,
      chairFloorY: FLOOR,
      chairOffsetSpace: "world",
      laughStarts: [13.27],
      listenWindows: [{ start: 13.32, end: 13.85, phaseOrigin: 13.22 }],
    });

    const frame = handle.update(13.6);
    expect(frame.laugh).toBeGreaterThan(0.5);
    expect(frame.listening).toBe(1);

    const leftFoot = worldOf(rig, "LeftFoot");
    const rightFoot = worldOf(rig, "RightFoot");
    expect(leftFoot.y).toBeCloseTo(DESK_TOP + 0.085, 3);
    expect(rightFoot.y).toBeCloseTo(DESK_TOP + 0.17, 3);
    expect(leftFoot.z).toBeCloseTo(DESK_Z0 + 0.12 - 0.05 * -Math.sin(-0.4), 3);

    const hand = worldOf(rig, "RightHand");
    const mid = worldOf(rig, "RightHandMiddle1");
    const palm = hand.clone().lerp(mid, 0.6);
    const phoneCenter = new THREE.Vector3().setFromMatrixPosition(phone.matrix);
    expect(phoneCenter.distanceTo(palm)).toBeLessThan(0.11);
    expect(phone.matrixAutoUpdate).toBe(false);

    const hips = worldOf(rig, "Hips");
    expect(chair.position.x).toBeCloseTo(hips.x, 4);
    expect(chair.position.y).toBe(FLOOR);
    expect(chair.position.z).toBeCloseTo(hips.z - 0.2, 4);
    expect(chair.rotation.y).toBe(-0.4);
  });

  test.each([
    { topLeg: "Left" as const, phoneSide: "Left" as const, yaw: 0.9, prefix: "" },
    { topLeg: "Right" as const, phoneSide: "Right" as const, yaw: -1.1, prefix: "mixamorig" },
  ])("supports arbitrary yaw, MakeHuman unprefixed bones, and mirrored sides ($topLeg/$phoneSide)", ({
    topLeg,
    phoneSide,
    yaw,
    prefix,
  }) => {
    const rig = buildPhoneCallRig({
      prefix,
      bip01Scale: prefix ? 0.01 : 1,
      rocketboxHead: Boolean(prefix),
    });
    rig.position.set(2, 0.5, -3);
    rig.rotation.y = yaw;
    rig.updateMatrixWorld(true);

    const phone = new THREE.Group();
    const memo = new THREE.Group();
    const pressTarget = new THREE.Vector3(2.2, 1.26, -2.5);
    const handle = createFeetOnDeskPhoneCall(rig, {
      deskTopY: 1.26,
      deskNearDistance: 0.55,
      topLeg,
      phoneSide,
      phone,
      memo,
      memoVisible: (t) => t < 10,
      press: { target: pressTarget, at: 14.5, poleSpace: "local" },
      bonePrefix: prefix,
      face: { safeMakeHuman: prefix === "" },
    });

    const fRead = handle.update(8.0);
    expect(fRead.memoVisible).toBe(true);
    expect(memo.visible).toBe(true);

    const topFoot = worldOf(rig, `${topLeg}Foot`, new THREE.Vector3(), prefix);
    const botLeg = topLeg === "Right" ? "Left" : "Right";
    const botFoot = worldOf(rig, `${botLeg}Foot`, new THREE.Vector3(), prefix);
    expect(topFoot.y - botFoot.y).toBeCloseTo(0.085, 2);

    const fPress = handle.update(14.46);
    expect(fPress.memoVisible).toBe(false);
    expect(memo.visible).toBe(false);
    expect(fPress.press).toBeGreaterThan(0.8);
    expect(fPress.push).toBeGreaterThan(0.5);
    const freeHandSide = phoneSide === "Right" ? "Left" : "Right";
    const pressHandPos = worldOf(rig, `${freeHandSide}Hand`, new THREE.Vector3(), prefix);
    expect(pressHandPos.distanceTo(pressTarget)).toBeLessThan(0.25);
  });

  test("update(t) is seek-independent across out-of-order timestamps", () => {
    const buildAndSample = (timestamps: number[]) => {
      const rig = buildPhoneCallRig({ prefix: "mixamorig", bip01Scale: 0.01, rocketboxHead: true });
      rig.position.set(5000.3, 24.515, -4.888);
      rig.rotation.y = -0.4;
      const phone = new THREE.Group();
      const handle = createFeetOnDeskPhoneCall(rig, {
        deskTopY: 25.275,
        deskEdgeZ: -4.338,
        phone,
        laughStarts: [13.27],
      });
      let lastFrame = handle.update(timestamps[0]!);
      for (const ts of timestamps) {
        rig.traverse((o) => {
          if (o instanceof THREE.Bone) o.quaternion.identity();
        });
        rig.getObjectByName("mixamorigHead")!.rotation.z = Math.PI / 2;
        lastFrame = handle.update(ts);
      }
      return {
        frame: lastFrame,
        headQ: rig.getObjectByName("mixamorigHead")!.quaternion.clone(),
        footPos: worldOf(rig, "RightFoot"),
        phonePos: new THREE.Vector3().setFromMatrixPosition(phone.matrix),
      };
    };

    const forward = buildAndSample([13.2, 13.5, 13.8]);
    const backward = buildAndSample([15.0, 14.1, 13.8]);
    expect(forward.headQ.angleTo(backward.headQ)).toBeLessThan(1e-5);
    expect(forward.footPos.distanceTo(backward.footPos)).toBeLessThan(1e-5);
    expect(forward.phonePos.distanceTo(backward.phonePos)).toBeLessThan(1e-5);
    expect(forward.frame.tap).toBeCloseTo(backward.frame.tap, 6);
  });

  test("rolls mirrored right press hand palm-down while keeping default left roll exact", () => {
    const mirroredRig = buildPhoneCallRig({ prefix: "mixamorig", bip01Scale: 0.01, rocketboxHead: true });
    mirroredRig.rotation.y = 0.8;
    const mirrored = createFeetOnDeskPhoneCall(mirroredRig, {
      deskTopY: 0.82,
      deskNearDistance: 0.52,
      phoneSide: "Left",
      press: { target: new THREE.Vector3(0.4, 0.82, 0.45), at: 3.1, poleSpace: "local" },
    });
    const mf = mirrored.update(3.06);
    expect(mf.press).toBeGreaterThan(0.9);
    const rightPalm = computePalmNormal(mirroredRig, "Right");
    expect(rightPalm.y).toBeLessThan(-0.8);
    const rHand = worldOf(mirroredRig, "RightHand", new THREE.Vector3(), "mixamorig");
    const rMid = worldOf(mirroredRig, "RightHandMiddle1", new THREE.Vector3(), "mixamorig");
    const rAlong = rMid.sub(rHand).normalize();
    const downProj = new THREE.Vector3(0, -1, 0).addScaledVector(rAlong, rAlong.y).normalize();
    expect(rightPalm.dot(downProj)).toBeGreaterThan(0.99);

    const makeDefault = (palmRoll?: number) => {
      const rig = buildPhoneCallRig({ prefix: "mixamorig", bip01Scale: 0.01, rocketboxHead: true });
      const handle = createFeetOnDeskPhoneCall(rig, {
        deskTopY: 0.82,
        deskNearDistance: 0.52,
        phoneSide: "Right",
        press: { target: new THREE.Vector3(0.3, 0.82, 0.55), at: 3.1, poleSpace: "local", palmRoll },
      });
      handle.update(3.06);
      return rig.getObjectByName("mixamorigLeftHand")!.quaternion.clone();
    };
    expect(makeDefault(undefined).angleTo(makeDefault(-1.6))).toBeLessThan(1e-6);
  });

  test("handles phoneScreenAxis, stale parent matrix, post-init move, chair parent, hidden guard, and impact reset", () => {
    const rig = buildPhoneCallRig({ prefix: "mixamorig", bip01Scale: 0.01, rocketboxHead: true });
    rig.rotation.y = 0.7;
    const phoneParent = new THREE.Group();
    const phonePlusZ = new THREE.Group();
    phoneParent.add(phonePlusZ);
    const impacts: [number, number][] = [];
    const handle = createFeetOnDeskPhoneCall(rig, {
      deskTopY: 0.82,
      deskNearDistance: 0.52,
      phoneSide: "Left",
      phoneScreenAxis: "+z",
      phone: phonePlusZ,
      press: {
        target: new THREE.Vector3(0.4, 0.82, 0.45),
        at: 14.54,
        poleSpace: "local",
        onButtonImpact: (push, since) => impacts.push([push, since]),
      },
    });
    rig.position.set(4, 0, -2);
    phoneParent.position.set(10, 3, -5);
    phoneParent.rotation.y = 1.1;
    handle.update(14.5);

    const hPos = worldOf(rig, "LeftHand");
    const mPos = worldOf(rig, "LeftHandMiddle1");
    const forePos = worldOf(rig, "LeftForeArm");
    const palmWorld = hPos.clone().lerp(mPos, 0.6);
    phonePlusZ.updateWorldMatrix(true, false);
    const geomCenter = new THREE.Vector3(0, 0.08, 0).applyMatrix4(phonePlusZ.matrixWorld);
    expect(geomCenter.distanceTo(palmWorld)).toBeLessThan(0.065);
    const forearmSeg = new THREE.Line3(forePos, hPos);
    const lowerCornerA = new THREE.Vector3(-0.036, 0, -0.005).applyMatrix4(phonePlusZ.matrixWorld);
    const lowerCornerB = new THREE.Vector3(0.036, 0, 0.005).applyMatrix4(phonePlusZ.matrixWorld);
    expect(lowerCornerA.distanceTo(forearmSeg.closestPointToPoint(lowerCornerA, true, new THREE.Vector3()))).toBeGreaterThan(0.02);
    expect(lowerCornerB.distanceTo(forearmSeg.closestPointToPoint(lowerCornerB, true, new THREE.Vector3()))).toBeGreaterThan(0.02);

    const cheekNormal = new THREE.Vector3(0, 0, 1).transformDirection(phonePlusZ.matrixWorld);
    const leftPalm = computePalmNormal(rig, "Left");
    const earApprox = new THREE.Vector3(1, 0, 0).applyQuaternion(rig.getWorldQuaternion(new THREE.Quaternion())).normalize();
    expect(cheekNormal.dot(earApprox)).toBeLessThan(-0.4);
    expect(leftPalm.dot(cheekNormal)).toBeGreaterThan(0.75);

    handle.update(14.95);
    handle.update(15.3);
    handle.update(10.0);
    expect(impacts.map(([p]) => p > 0)).toEqual([true, true, false, false]);
    expect(impacts[3]![1]).toBeLessThan(-4);

    const chairParent = new THREE.Group();
    chairParent.position.set(3, 1.5, -1);
    chairParent.rotation.y = 0.9;
    chairParent.updateMatrixWorld(true);
    const chair = new THREE.Group();
    chairParent.add(chair);
    const actorParent = new THREE.Group();
    actorParent.position.set(-2, 0.4, 1);
    actorParent.rotation.y = -0.3;
    const nestedRig = buildPhoneCallRig({ prefix: "mixamorig", bip01Scale: 0.01, rocketboxHead: true, includeSheenHead: true });
    nestedRig.rotation.y = 0.5;
    actorParent.add(nestedRig);
    const nestedPhone = new THREE.Group();
    const nestedMemo = new THREE.Group();
    const hiddenImpacts: number[] = [];
    const nestedHandle = createFeetOnDeskPhoneCall(nestedRig, {
      deskTopY: 1.16,
      chair,
      phone: nestedPhone,
      memo: nestedMemo,
      memoVisible: true,
      press: { target: new THREE.Vector3(-1.8, 1.16, 1.5), at: 5, onButtonImpact: (p) => hiddenImpacts.push(p) },
    });
    nestedHandle.update(5);
    chair.updateWorldMatrix(true, false);
    const chairFwd = new THREE.Vector3(0, 0, 1).transformDirection(chair.matrixWorld);
    const actorFwd = new THREE.Vector3(0, 0, 1).transformDirection(nestedRig.matrixWorld);
    expect(chair.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(0.4, 4);
    expect(chairFwd.distanceTo(actorFwd)).toBeLessThan(1e-4);

    const morphMesh = nestedRig.children.find((c): c is THREE.SkinnedMesh => c instanceof THREE.SkinnedMesh)!;
    morphMesh.morphTargetInfluences!.fill(0);
    const rbHead = morphMesh.material as THREE.MeshPhysicalMaterial[];
    rbHead[0]!.name = "rb_male_head";
    expect(applyBossHeadSheen(nestedRig)).toBe(1);
    const beforeBoneQ = nestedRig.getObjectByName("mixamorigSpine")!.quaternion.clone();
    nestedRig.visible = false;
    const hiddenFrame = nestedHandle.update(5.02);
    expect(nestedPhone.visible).toBe(false);
    expect(nestedMemo.visible).toBe(false);
    expect(morphMesh.morphTargetInfluences!.every((v) => v === 0)).toBe(true);
    expect(nestedRig.getObjectByName("mixamorigSpine")!.quaternion.angleTo(beforeBoneQ)).toBe(0);
    expect(hiddenImpacts).toHaveLength(1);
    expect(hiddenFrame.press).toBeGreaterThan(0.9);
  });

  test("handles deskEdgeZ at yaw=PI and +/-X fallback cleanly and defaults press.poleSpace to local", () => {
    const revRig = buildPhoneCallRig({ prefix: "mixamorig", bip01Scale: 0.01, rocketboxHead: true });
    revRig.rotation.y = Math.PI;
    createFeetOnDeskPhoneCall(revRig, { deskTopY: 0.76, deskEdgeZ: -0.55 }).update(1.0);
    expect(worldOf(revRig, "LeftFoot").z).toBeCloseTo(-0.55 - 0.12, 3);

    const sideRig = buildPhoneCallRig({ prefix: "mixamorig", bip01Scale: 0.01, rocketboxHead: true });
    sideRig.rotation.y = Math.PI / 2;
    createFeetOnDeskPhoneCall(sideRig, { deskTopY: 0.76, deskEdgeZ: -0.55, deskNearDistance: 0.55 }).update(1.0);
    expect(worldOf(sideRig, "LeftFoot").distanceTo(worldOf(sideRig, "Hips"))).toBeLessThan(1.2);

    const solvePress = (poleSpace?: "local" | "world") => {
      const r = buildPhoneCallRig({ prefix: "mixamorig", bip01Scale: 0.01, rocketboxHead: true });
      r.rotation.y = Math.PI / 2;
      const target = new THREE.Vector3(0.6, 0.76, -0.25);
      createFeetOnDeskPhoneCall(r, { deskTopY: 0.76, press: { target, at: 5, poleSpace } }).update(5);
      return r.getObjectByName("mixamorigLeftArm")!.quaternion.clone();
    };
    expect(solvePress(undefined).angleTo(solvePress("local"))).toBeLessThan(1e-6);
    expect(solvePress(undefined).angleTo(solvePress("world"))).toBeGreaterThan(0.02);
  });
});
