import {
  ActorClipPlayer, type ActorMix, actorBoneAt, actorHand, bendActor, castHuman, gentleSmile, HELPER, lookAtActor, moveActorHips, onActorThigh, petAnimalPose, putActor, sitActor, startledFear,
} from "real-actor/characters";
import {
  arcAboutShoulder, armReach, balanceHips, bend, bendBone, betweenHands, boneBasis, bowHead, clampKneesToFloor, clampShinsToFloor, inHand, keepFeet, keepHung, keepNeck, learnGaze, legReach, lookAt,
  matrixWorldTurn, offsetOn, onBone, onShoulder, openHand, orientTwoPoint, palmTo, pinchFrame, poseFingerCurl, poseHandFingers, poseTextingThumbs, seatGripInParentSpace,
} from "real-actor/ik";
import { castPerson, motionLibrary, perform } from "real-actor/perform";
import { motionFor } from "real-actor/person";
import * as wardrobe from "real-actor/wardrobe";
import * as THREE from "three";

import { type Man, man, MOVES, pose } from "../cast";
import { area, eachTime, mesh, PERSON, plain, v, type V3 } from "../kit";
import { display } from "../shelf";
import type { Scene } from "../stage";
import { stick } from "../stand-in";

const ik = area("real-actor", "ik");
const acted = area("real-actor", "characters");

const ACROSS = v(1, 0, 0);
const AHEAD = v(0, 0, 1);
const RED = 0xc0392b;
const box = (size: V3, colour = RED) => mesh(new THREE.BoxGeometry(...size), plain(colour, 0.5));
const placeOf = (person: Man, bone: string) => actorBoneAt({ person }, bone);
const handsUp = (person: Man) => {
  armReach(person, "Left")(v(0.24, 1.18, 0.42), v(0.7, 0.9, -0.1));
  armReach(person, "Right")(v(-0.24, 1.3, 0.42), v(-0.7, 0.9, -0.1));
};

/** The right hand held out flat before the chest, where the camera looks. */
const handOut = (person: Man) => armReach(person, "Right")(v(-0.22, 1.25, 0.4), v(-0.7, 0.9, -0.1), 1, v(-0.2, 1.3, 0.8));

/** An open skirt as tailor.py exports clothes: bone numbers and weights as extra attributes, bone names on the object. */
function skirt() {
  const bones = ["Hips", "LeftUpLeg", "RightUpLeg"];
  const cloth = new THREE.CylinderGeometry(0.19, 0.34, 0.5, 48, 12, true).translate(0, 0.78, 0);
  const spots = cloth.getAttribute("position");
  const [joint, weight] = [new Uint8Array(spots.count * 4), new Float32Array(spots.count * 4)];
  for (let i = 0; i < spots.count; i++) {
    const legs = THREE.MathUtils.smoothstep(1.0 - spots.getY(i), 0.05, 0.4);
    const left = THREE.MathUtils.smoothstep(spots.getX(i), -0.12, 0.12);
    joint.set([0, 1, 2, 0], i * 4);
    weight.set([1 - legs, legs * left, legs * (1 - left), 0], i * 4);
  }
  cloth.setAttribute("_joint", new THREE.BufferAttribute(joint, 4, true)).setAttribute("_weight", new THREE.BufferAttribute(weight, 4));
  const part = new THREE.Group();
  part.name = "skirt";
  part.userData.bones = bones.join(",");
  return new THREE.Group().add(part.add(mesh(cloth, plain(0x4a6fa5, 0.9))));
}

async function actor() {
  const human = await castHuman("helper", HELPER);
  human.person.updateMatrixWorld(true);
  const library = await motionLibrary(MOVES);
  const player = new ActorClipPlayer(human.person, human.person.getObjectsByProperty("isBone", true));
  for (const [name, clip] of [["walk", "Walk_Loop"], ["idle", "Idle_Loop"], ["sit", "Sitting_Idle_Loop"]] as const) {
    const source = library.clips.find((one) => one.name === clip);
    if (!source) throw new Error(`the motion library has no clip ${clip}`);
    player.add(name, motionFor(human.person, source, library.source, library.rig));
  }
  return Object.assign(human, { play: (mix: ActorMix) => player.play(mix) });
}

export const scenes: Scene[] = [
  ik("reach", ["armReach", "limbReach"], man("whole", (person) => void armReach(person, "Right")(v(-0.35, 1.45, 0.42), v(-0.6, 0.9, -0.2)))),
  ik("bend-and-look", ["bend", "lookAt", "learnGaze"], man("whole", (person) => {
    learnGaze(person);
    bend(person, 0.4, 0.1, 0.2);
    lookAt(person, v(1.2, 1.2, 1.4));
  })),
  ik("finger-curl", ["poseFingerCurl"], man("hand", (person) => void poseFingerCurl(person, "Right")(0.8))),
  ik("arc-about-shoulder", ["arcAboutShoulder"], man("whole", (person) => {
    const reach = armReach(person, "Right");
    const shoulder = placeOf(person, "RightArm");
    const [low, high] = [shoulder.clone().add(v(-0.1, -0.5, 0.05)), shoulder.clone().add(v(-0.15, 0.45, 0.2))];
    return (t) => reach(arcAboutShoulder(shoulder, low, high, t), v(-1, 1, -0.5));
  }), [0, 0.5, 1]),
  ik("leg-reach", ["legReach"], man("whole", (person) => void legReach(person, "Right")(v(-0.14, 0.45, 0.4), v(-0.12, 0.9, 1.2)))),
  ik("bend-bone", ["bendBone"], man("whole", (person) => {
    bendBone(person, "Spine1")(AHEAD, 0.45);
    bendBone(person, "Head")(ACROSS, 0.5);
  })),
  ik("bow-head", ["bowHead"], man("head", (person) => bowHead(person)(1.4))),
  ik("balanced-bow", ["balanceHips", "keepFeet"], man("whole", (person) => {
    const balance = balanceHips(person);
    keepFeet(person, () => {
      bend(person, 0.95);
      balance(0.95);
    });
  })),
  ik("feet-kept-in-a-crouch", ["keepFeet", "real-actor/characters#moveActorHips"], man("whole", (person) => keepFeet(person, () => moveActorHips({ person }, 0.06, -0.3, -0.08)))),
  ...(["thighs", "shoulders"] as const).map((limbs) =>
    ik(`hung-${limbs}`, ["keepHung"], man("whole", (person) => keepHung(person, limbs, () => bendBone(person, limbs === "thighs" ? "Spine" : "Neck")(ACROSS, 0.7)))),
  ),
  ik("neck-kept", ["keepNeck"], man("whole", (person) => {
    handsUp(person);
    keepNeck(person, () => bendBone(person, "Neck")(v(0.6, 0, 0.8), 0.6));
  })),
  ik("knees-clamped", ["clampKneesToFloor"], man("whole", (person) => {
    bendBone(person, "LeftUpLeg")(AHEAD, 0.6);
    bendBone(person, "RightUpLeg")(AHEAD, -0.6);
    return clampKneesToFloor(person);
  }), [0, 1]),
  ik("shins-on-the-floor", ["clampShinsToFloor"], man("whole", (person) => {
    moveActorHips({ person }, 0, placeOf(person, "LeftLeg").y - placeOf(person, "LeftUpLeg").y + 0.05, 0);
    bendBone(person, "LeftLeg")(ACROSS, 1.4);
    bendBone(person, "RightLeg")(ACROSS, 1.4);
    clampShinsToFloor(person)(0, 1);
  })),
  ik("in-hand", ["inHand", "offsetOn"], man("whole", (person, { scene }) => {
    const torch = mesh(stick([0, -0.12, 0], [0, 0.35, 0], 0.02, 0.04), plain(RED));
    torch.position.copy(placeOf(person, "RightHandMiddle1"));
    scene.add(torch);
    const follow = inHand(person, "Right", torch, offsetOn(person, "RightHand", torch));
    armReach(person, "Right")(v(-0.45, 1.6, 0.35), v(-0.8, 1, -0.1));
    follow();
  })),
  ik("on-bone", ["onBone", "offsetOn"], man("whole", (person, { scene }) => {
    const hat = box([0.26, 0.12, 0.26]);
    hat.position.copy(placeOf(person, "Head")).add(v(0, 0.24, 0.02));
    scene.add(hat);
    const follow = onBone(person, "Head", hat, offsetOn(person, "Head", hat));
    bend(person, 0.4, 0.2);
    follow();
  })),
  ik("between-hands", ["betweenHands"], man("whole", (person, { scene }) => {
    const crate = box([0.44, 0.26, 0.26], 0x9a6a3a);
    scene.add(crate);
    handsUp(person);
    betweenHands(person, crate, 0.02)();
  })),
  ik("on-shoulder", ["onShoulder"], man("whole", (person, { scene }) => {
    const beam = box([1.5, 0.1, 0.12], 0x9a6a3a);
    scene.add(beam);
    onShoulder(person, beam, "Right")();
  })),
  ik("two-point", ["orientTwoPoint"], man("whole", (person, { scene }) => {
    const rod = mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 24), plain(RED));
    scene.add(rod);
    handsUp(person);
    orientTwoPoint(rod, placeOf(person, "LeftHandMiddle1"), placeOf(person, "RightHandMiddle1"), { localAxis: v(0, 1, 0), anchor: "mid", scaleLength: 0.7 });
  })),
  ik("open-hand", ["openHand"], man("hand", (person) => {
    poseFingerCurl(person, "Right")(1);
    openHand(person, "Right", ["Index", "Middle"])(0.9);
  })),
  ...([["forward", [0, 0, 1]], ["down", [0, -1, 0]]] as const).map(([way, [x, y, z]]) =>
    ik(`palm-${way}`, ["palmTo"], man("hand", (person) => {
      armReach(person, "Right")(v(-0.35, 1.35, 0.35), v(-0.7, 0.9, -0.1));
      palmTo(person, "Right")(v(x, y, z));
    })),
  ),
  ik("pinch", ["pinchFrame"], man("hand", (person, { scene }) => {
    handOut(person);
    poseHandFingers(person, "Right").curl({ Thumb: 0.35, Index: 0.6, Middle: 0.9, Ring: 1, Pinky: 1 });
    const { at, along, across } = pinchFrame(person, "Right")();
    const coin = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.004, 48), plain(0xe0b040, 0.3, 0.8));
    coin.position.copy(at);
    coin.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, across, v(0, 0, 0).crossVectors(along, across)));
    scene.add(coin);
  })),
  ...([["spread", 0, 1], ["point", 0.95, 0]] as const).map(([id, others, apart]) =>
    ik(`hand-fingers/${id}`, ["poseHandFingers"], man("hand", (person) => {
      handOut(person);
      const fingers = poseHandFingers(person, "Right");
      fingers.flat();
      fingers.curl({ Thumb: others, Index: 0, Middle: others, Ring: others, Pinky: others });
      fingers.spread(apart);
    })),
  ),
  ik("texting-thumbs", ["poseTextingThumbs"], async (stage) => {
    const person = await castPerson(PERSON);
    const acting = perform(person, { sit: { motion: await motionLibrary(MOVES), clip: "Sitting_Idle_Loop" } }, [{ t: 0, at: [0, 0], act: "sit", yaw: 0 }], { seed: 5 });
    const phone = new THREE.Group().add(mesh(new THREE.BoxGeometry(0.076, 0.16, 0.009).translate(0, 0.08, 0), plain(0x20242a, 0.3)));
    stage.scene.add(phone);
    const text = poseTextingThumbs(person, phone);
    acting.at(0.5);
    await pose(stage, person);
    return eachTime(stage, (t) => {
      acting.at(t);
      text(t);
    });
  }, [0.2, 0.55]),
  ik("bone-basis", ["boneBasis", "matrixWorldTurn"], man("whole", (person, { scene }) => {
    const axes = boneBasis(person, "Head");
    bend(person, 0.3, 0.2, 0.4);
    const head = person.getObjectByName("mixamorigHead")!;
    const turn = matrixWorldTurn(head, new THREE.Quaternion());
    const from = placeOf(person, "Head").add(v(0, 0.1, 0));
    for (const [axis, colour] of [[axes.right, 0xd84a3a], [axes.up, 0x4aa84a], [axes.forward, 0x3a6ad8]] as const)
      scene.add(mesh(stick(from.toArray(), from.clone().addScaledVector(axis.clone().applyQuaternion(turn), 0.45).toArray(), 0.014, 0.006), plain(colour)));
  })),
  ik("seated-grip", ["seatGripInParentSpace"], async (stage) => {
    const arm = new THREE.Group();
    arm.rotation.set(0.3, -0.9, 0.25);
    const mitt = new THREE.Group().add(mesh(stick([0, 0, 0], [0, 0, 0.3], 0.08, 0.06), plain(0xc99a7c)));
    const pad = new THREE.Object3D();
    pad.position.set(0, 0, 0.36);
    arm.add(mitt.add(pad));
    arm.updateMatrixWorld(true);
    const knob = mesh(new THREE.SphereGeometry(0.06, 32, 24), plain(RED), [0.5, 0.7, 0.3]);
    seatGripInParentSpace(mitt, arm, pad.getWorldPosition(v(0, 0, 0)), knob.position);
    await display(stage, new THREE.Group().add(arm, knob, mesh(stick([0.5, 0, 0.3], [0.5, 0.7, 0.3], 0.02), plain(0x8a8f96))));
  }),

  acted("walking", ["ActorClipPlayer", "putActor", "bendActor", "lookAtActor", "learnActorGaze", "actorHand", "actorBoneAt"], async (stage) => {
    const helper = await actor();
    const act = (t: number) => {
      putActor(helper, 0, 0, t * 0.5, 0.3, [["walk", t]]);
      bendActor(helper, 0.2, 0.1, 0.1);
      lookAtActor(helper, v(2, 1.2, 2));
      actorHand(helper, "right", actorBoneAt(helper, "Head", v(-0.12, 0.12, 0.1)));
    };
    act(0.4);
    await pose(stage, helper.person);
    return eachTime(stage, act);
  }, [0.2, 0.6]),
  acted("sitting-and-petting", ["sitActor", "keepActorFeet", "petAnimalPose", "onActorThigh"], async (stage) => {
    const helper = await actor();
    const animal = mesh(new THREE.SphereGeometry(0.12, 48, 32), plain(0x8a6a4a), [0.42, 0.62, 0.42]);
    const seat = box([0.6, 0.44, 0.5], 0x7a5c3e);
    seat.position.set(0, 0.22, -0.05);
    const held = mesh(new THREE.SphereGeometry(0.03, 24, 16), plain(RED));
    stage.scene.add(animal, seat, held);
    const act = (t: number) => {
      sitActor(helper, { seat: [0, 0.55, 0], yaw: 0, mix: [["sit", t]], feet: true });
      petAnimalPose(helper, { side: "left", headSpot: animal.position, petting: Math.min(1, t), stroke: Math.sin(t * 4), lookWeight: 0.8 });
      held.position.copy(onActorThigh(helper, "Right"));
    };
    act(1.3);
    await pose(stage, helper.person);
    return eachTime(stage, act);
  }, [0.4, 1.3]),
  ...([["smile", gentleSmile], ["fear", startledFear]] as const).map(([id, face]) =>
    acted(`face/${id}`, [id === "smile" ? "gentleSmile" : "startledFear", "bilateralFace"], async (stage) => {
      const helper = await actor();
      putActor(helper, 0, 0, 0, 0, [["idle", 0.2]]);
      await pose(stage, helper.person, "head");
      return eachTime(stage, (k) => helper.face(face(k)));
    }, [0.5, 1]),
  ),
  area("real-actor", "wardrobe")("dressed", ["dress", "wardrobeOf"], man("whole", (person) => {
    wardrobe.dress(person, wardrobe.wardrobeOf(skirt()), ["skirt"]);
    legReach(person, "Right")(v(-0.16, 0.4, 0.35), v(-0.12, 0.9, 1.2));
  })),
];
