import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  actorBoneAt,
  actorHand,
  ActorClipPlayer,
  AT_HOME,
  atHomeSpec,
  blinkPulse,
  CHARACTER_PRESETS,
  forearmBandage,
  GATHERER,
  gentleSmile,
  HANDLER,
  HELPER,
  hideCoatFur,
  HUNTER,
  KEEPER,
  keepActorFeet,
  kurtaHidePaint,
  LION_STARE_CAST_ASSETS,
  mixFaces,
  moveActorHips,
  petAnimalPose,
  POACHER,
  sitActor,
  startledFear,
  tannedFace,
  weatheredFace,
} from "../src/characters";
import { addGrin } from "../src/expressions";
import { metricSkin } from "../src/fur";
import { armReach, bendBone, legReach } from "../src/ik";
import {
  beardShade,
  browlineShade,
  earShade,
  fadeCut,
  growStrandHair,
  hairlineShade,
  mopCut,
  napeShade,
} from "../src/strand-hair";

function makeCharacterRig(name = "TestHuman") {
  const person = new THREE.Group();
  person.name = name;

  const armature = new THREE.Group();
  armature.name = "Armature";
  person.add(armature);

  const mkBone = (boneName: string, x: number, y: number, z: number, parent: THREE.Object3D) => {
    const b = new THREE.Bone();
    b.name = `mixamorig${boneName}`;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };

  const hips = mkBone("Hips", 0, 0.95, 0, armature);
  const spine = mkBone("Spine", 0, 0.1, 0, hips);
  const spine1 = mkBone("Spine1", 0, 0.15, 0, spine);
  const spine2 = mkBone("Spine2", 0, 0.15, 0, spine1);
  const neck = mkBone("Neck", 0, 0.18, 0, spine2);
  const head = mkBone("Head", 0, 0.12, 0, neck);

  for (const [side, sx] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const arm = mkBone(`${side}Arm`, sx * 0.18, 0.14, 0, spine2);
    const fore = mkBone(`${side}ForeArm`, sx * 0.28, 0, 0, arm);
    const hand = mkBone(`${side}Hand`, sx * 0.25, 0, 0, fore);
    mkBone(`${side}HandIndex1`, sx * 0.08, 0, 0, hand);

    const upLeg = mkBone(`${side}UpLeg`, sx * 0.1, -0.05, 0, hips);
    const leg = mkBone(`${side}Leg`, 0, -0.43, 0, upLeg);
    const foot = mkBone(`${side}Foot`, 0, -0.42, 0, leg);
    mkBone(`${side}ToeBase`, 0, -0.05, 0.12, foot);
  }

  person.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  person.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const headIdx = bones.indexOf(head);

  const headGeo = new THREE.BoxGeometry(0.18, 0.24, 0.18, 4, 4, 4);
  headGeo.translate(0, 1.62, 0);
  const pos = headGeo.getAttribute("position");
  const uv = headGeo.getAttribute("uv");
  const vCount = pos.count;
  const skinIndex = new Uint16Array(vCount * 4);
  const skinWeight = new Float32Array(vCount * 4);
  for (let i = 0; i < vCount; i++) {
    skinIndex[i * 4] = headIdx;
    skinWeight[i * 4] = 1;
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    if (vz > 0.04) {
      uv.setXY(i, 0.5 + vx * 2.2, 0.14 + ((1.74 - vy) / 0.24) * 0.44);
    }
  }
  headGeo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  headGeo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));

  const smileDelta = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    smileDelta[i * 3 + 1] = 0.004;
  }
  headGeo.morphAttributes.position = [new THREE.BufferAttribute(smileDelta, 3)];
  headGeo.morphTargetsRelative = true;

  const headMesh = new THREE.SkinnedMesh(
    headGeo,
    new THREE.MeshPhysicalMaterial({ name: "Male_Adult_11_head" }),
  );
  headMesh.name = "HeadMesh";
  headMesh.morphTargetDictionary = { mouthSmileLeft: 0 };
  headMesh.morphTargetInfluences = [0];
  headMesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  person.add(headMesh);

  return { person, headMesh, bones };
}

describe("strand hair and custom human characters", () => {
  test("strand-hair shades, cuts, and morph-following FurCoat generation", () => {
    expect(earShade(0.242, 0.362)).toBeGreaterThan(0.9);
    expect(earShade(0.5, 0.362)).toBe(0);
    expect(napeShade(0.5, 0.25)).toBe(1);
    expect(napeShade(0.5, 0.42)).toBe(0);
    expect(hairlineShade(0.5, 0.12)).toBeGreaterThan(0.9);
    expect(browlineShade(0.57, 0.248)).toBeGreaterThan(0.2);
    expect(beardShade(0.5, 0.406)).toBe(0);
    expect(beardShade(0.5, 0.48)).toBeGreaterThan(0.5);

    const fadeSample = { length: 0, flow: new THREE.Vector3(), lift: 0, width: 0, stiff: 0 };
    fadeCut(new THREE.Vector3(0, 1.72, 0.05), 1.74, fadeSample);
    expect(fadeSample.length).toBeCloseTo(0.015, 3);
    expect(fadeSample.stiff).toBe(0.8);

    const mopSample: {
      length: number;
      flow: THREE.Vector3;
      lift: number;
      width: number;
      stiff: number;
      hang?: number;
    } = { length: 0, flow: new THREE.Vector3(), lift: 0, width: 0, stiff: 0 };
    mopCut(0.15, 0.1)(new THREE.Vector3(0.02, 1.65, 0.02), 1.74, mopSample);
    expect(mopSample.length).toBeGreaterThan(0.1);
    expect(mopSample.hang).toBeGreaterThan(1);

    const { person, headMesh } = makeCharacterRig("HairRig");
    addGrin(headMesh);
    expect(headMesh.morphTargetDictionary!.grin).toBeDefined();

    const metric = metricSkin(headMesh, person);
    const coats = growStrandHair(
      metric,
      {
        color: "#35241a",
        seed: 41,
        scalp: { count: 120, cut: fadeCut, dark: 0.9, line: hairlineShade },
        beard: { count: 80, cheek: 0.0045, chin: 0.013 },
        brows: 40,
      },
      person,
    );
    expect(coats.length).toBe(3);
    headMesh.morphTargetInfluences![0] = 1;
    const moved = metric.morphed();
    for (const coat of coats) {
      coat.follow?.(moved);
      const aMove = coat.geometry.getAttribute("aMove") as THREE.InstancedBufferAttribute;
      expect(aMove).toBeDefined();
      expect((aMove.array as Float32Array).some((v) => Math.abs(v) > 1e-4)).toBe(true);
      coat.coat.dispose();
    }
    metric.dispose();
  });

  test("character presets, painters, face helpers, and cast asset manifest parity", () => {
    expect(Object.keys(CHARACTER_PRESETS)).toEqual([
      "KEEPER",
      "AT_HOME",
      "HUNTER",
      "GATHERER",
      "POACHER",
      "HELPER",
      "HANDLER",
    ]);
    expect(KEEPER.body).toBe("Male_Adult_11");
    expect(HUNTER.body).toBe("Male_Adult_15");
    expect(HUNTER.head).toBe("Male_Adult_11");
    expect(GATHERER.body).toBe("Female_Adult_08");
    expect(POACHER.body).toBe("Male_Adult_11");
    expect(HELPER.body).toBe("Male_Adult_08");
    expect(HANDLER.body).toBe("Female_Adult_08");
    expect(LION_STARE_CAST_ASSETS.models.Male_Adult_11.license).toBe("MIT");

    const withBandage = atHomeSpec({ bandage: true }).wear(140, 95, 70, 0.78, 0.7);
    const noBandage = atHomeSpec({ bandage: false }).wear(140, 95, 70, 0.78, 0.7);
    expect(withBandage![0]).toBeGreaterThan(180);
    expect(noBandage![0]).toBeLessThan(120);
    expect(AT_HOME.wear(140, 95, 70, 0.78, 0.7)).toEqual(withBandage);

    expect(forearmBandage(0.75, 0.68)[0]).toBeGreaterThan(140);
    const irisSample = tannedFace([0.82, 0.8, 0.7])(beardShade)(140, 130, 120, 0.263, 0.932);
    expect(irisSample![0]).toBeGreaterThan(irisSample![2]!);
    expect(weatheredFace([0.74, 0.7, 0.62])(beardShade)(120, 100, 80, 0.263, 0.932)).toBeNull();
    expect(kurtaHidePaint([150, 102, 72])(180, 150, 120, 0.5, 0.5)).not.toBeNull();

    expect(gentleSmile(0.45).mouthUpperUpLeft).toBe(0);
    expect(gentleSmile(0.95).mouthUpperUpLeft).toBeGreaterThan(0.15);
    expect(gentleSmile(0.95).grin).toBeCloseTo(0.9975, 4);
    expect(startledFear(1).eyeWideLeft).toBeCloseTo(0.9, 5);
    expect(blinkPulse(1.0, [1.0, 2.0]).eyeBlinkLeft).toBe(1);
    expect(blinkPulse(1.2, [1.0, 2.0]).eyeBlinkLeft).toBe(0);
    expect(mixFaces({ grin: 0.3, eyeBlinkLeft: 0.8 }, { grin: 0.9 })).toEqual({
      grin: 0.9,
      eyeBlinkLeft: 0.8,
    });
  });

  test("hideCoatFur mounts body pelt with cuffs and disposes cleanly", () => {
    const { person, bones } = makeCharacterRig("HideRig");
    const torsoGeo = new THREE.BoxGeometry(0.4, 1.0, 0.3, 4, 8, 4);
    torsoGeo.translate(0, 1.0, 0);
    const bodyMesh = new THREE.SkinnedMesh(
      torsoGeo,
      new THREE.MeshStandardMaterial({ name: "Male_Adult_15_body" }),
    );
    const pCount = torsoGeo.getAttribute("position").count;
    const si = new Uint16Array(pCount * 4);
    const sw = new Float32Array(pCount * 4);
    for (let i = 0; i < pCount; i++) sw[i * 4] = 1;
    torsoGeo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    torsoGeo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    bodyMesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
    person.add(bodyMesh);

    const beforeChildren = person.children.length;
    const coats = hideCoatFur({
      color: "#6b5a46",
      seed: 19,
      from: 0.6,
      to: 1.45,
      wide: 0.25,
      cuffs: true,
      count: 1500,
    })(person as unknown as Parameters<ReturnType<typeof hideCoatFur>>[0]);
    expect(coats.length).toBe(1);
    expect(person.children.length).toBeGreaterThan(beforeChildren);
    expect(coats[0]!.geometry.instanceCount).toBeGreaterThan(0);

    coats[0]!.coat.dispose();
    expect(person.children.length).toBe(beforeChildren);
  });

  test("ActorClipPlayer blends clips with slerp, wraps time, and ignores non-TRS tracks", () => {
    const { person, bones } = makeCharacterRig("ClipRig");
    const player = new ActorClipPlayer(person, bones);

    const qId = new THREE.Quaternion().toArray();
    const qRot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2).toArray();
    const clipA = new THREE.AnimationClip("a", 2, [
      new THREE.QuaternionKeyframeTrack("mixamorigHead.quaternion", [0, 2], [...qId, ...qId]),
      new THREE.NumberKeyframeTrack("HeadMesh.morphTargetInfluences[0]", [0, 2], [0, 1]),
    ]);
    const clipB = new THREE.AnimationClip("b", 2, [
      new THREE.QuaternionKeyframeTrack("mixamorigHead.quaternion", [0, 2], [...qRot, ...qRot]),
    ]);
    player.add("a", clipA);
    player.add("b", clipB);

    player.play([
      ["a", 2.5, 0.5],
      ["b", -0.5, 0.5],
    ]);
    const head = person.getObjectByName("mixamorigHead")!;
    expect(
      head.quaternion.angleTo(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 4)),
    ).toBeLessThan(1e-3);
  });

  test("acting IK helpers keepActorFeet, sitActor, petAnimalPose, and actorHand move bones", () => {
    const { person } = makeCharacterRig("ActingRig");
    const actor = {
      person,
      play: () => {},
      left: armReach(person, "Left"),
      right: armReach(person, "Right"),
      leftLeg: legReach(person, "Left"),
      rightLeg: legReach(person, "Right"),
      bend: {
        Hips: bendBone(person, "Hips"),
        Spine: bendBone(person, "Spine"),
        Spine1: bendBone(person, "Spine1"),
        Spine2: bendBone(person, "Spine2"),
        Neck: bendBone(person, "Neck"),
        Head: bendBone(person, "Head"),
        LeftHand: bendBone(person, "LeftHand"),
        RightHand: bendBone(person, "RightHand"),
      },
    };

    const startLeftFoot = actorBoneAt(actor, "LeftFoot").clone();
    keepActorFeet(actor, () => moveActorHips(actor, 0.05, -0.08, 0.02), [
      [0.14, 0.25],
      [-0.14, 0.25],
    ]);
    const plantedLeftFoot = actorBoneAt(actor, "LeftFoot");
    expect(plantedLeftFoot.x).toBeCloseTo(0.14, 2);
    expect(plantedLeftFoot.z).toBeCloseTo(0.25, 2);
    expect(plantedLeftFoot.y).toBeCloseTo(startLeftFoot.y, 2);

    sitActor(actor, { seat: [-0.74, 0.52, 0.24], yaw: 0.4, mix: [], feet: true });
    expect(actorBoneAt(actor, "Hips").y).toBeCloseTo(0.52, 2);

    const reach = petAnimalPose(actor, {
      headSpot: new THREE.Vector3(0.06, 0.65, 0.55),
      petting: 1,
      stroke: 0.5,
    });
    expect(reach.y).toBeGreaterThan(0.75);

    const shoulder = actorBoneAt(actor, "RightArm");
    const handTarget = shoulder.clone().add(new THREE.Vector3(-0.04, -0.22, 0.26));
    actorHand(actor, "right", handTarget);
    const rightHandAt = actorBoneAt(actor, "RightHand");
    expect(rightHandAt.distanceTo(handTarget)).toBeLessThan(0.03);
  });
});
