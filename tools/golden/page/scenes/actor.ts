import { applyFabricWeave, applyWetSkinAndRain, bakeFabricWeaveNormalMap, createColdBreath } from "real-actor/actor-fx";
import { createCrossedArmsHeadShake, createCryingToAngryDeskSlam, createFeetOnDeskPhoneCall } from "real-actor/beats";
import { castCanine, corgiAction, wolfAction } from "real-actor/canine";
import { castHuman, CHARACTER_PRESETS } from "real-actor/characters";
import { bakeVatActor, buildCrowd, createVatCrowd } from "real-actor/crowd";
import { CROCODILE_TONES, loadCrocodile } from "real-actor/crocodile";
import { danceOutroActs, danceOutroCues } from "real-actor/dance-outro";
import { addGrin, ARKIT_EXPRESSIONS, chatterVisemes, EXPRESSION_PRESET_IDS, gazeWeights } from "real-actor/expressions";
import { applyRealisticEyes, attachShapedEyeCutout, buildEyeLidBevelRibbon, buildUpperLashCards, swapRealisticEyes } from "real-actor/eyes";
import { setFace } from "real-actor/face";
import { createFootShadowTexture, footShadows } from "real-actor/foot-shadow";
import { applyHandPose, buildFingerRig, FORTNITE_DANCE_IDS, FORTNITE_DANCES, fortniteDanceClip, fortniteDanceFace, HAND_POSES, type HandPoseName } from "real-actor/fortnite-dances";
import { hairCardsToStrands, metricSkin, scatterFurCoat, setFurPixelScale, setFurTime, setFurWind } from "real-actor/fur";
import { applyRealisticHair, combHair, configureHairTransparency, dullScalp, frayRoots, groomHair, mattePaintedHair } from "real-actor/hair";
import { armReach, bend, learnGaze, lookAt, poseFingerCurl } from "real-actor/ik";
import { castHerd, poseHerd } from "real-actor/kudu";
import { castLion, lionPreset, poseLion } from "real-actor/lion";
import { castPerson, hold, motionLibrary, perform } from "real-actor/perform";
import { loadPerson, motionFor, type PersonLook } from "real-actor/person";
import { capturePortrait, takePortraits } from "real-actor/portraits";
import { createAnimalEyeball, createAnimalEyelids, createEyeball, poseCanine } from "real-actor/quadruped";
import { applyFaceGloss, applyRealisticSkin, bakePreIntegratedSkinLUT, bakeSkinCurvature, createFaceGlossMap, darkenEyeIrises } from "real-actor/skin";
import { fadeCut, growStrandHair, hairlineShade, mopCut } from "real-actor/strand-hair";
import * as wardrobe from "real-actor/wardrobe";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { area, boundsOf, each, eachTime, look, mesh, PERSON, pinned, plain, relaxArms, shadowed, v, V3 } from "../kit";
import { display } from "../shelf";
import type { Scene, Stage } from "../stage";

const MOVES = "motion/ual1/AnimationLibrary_Godot_Standard.gltf";
const at = (module: string) => area("real-actor", module);

type View = "whole" | "head" | "eye" | "hand" | "feet";
const NEAR: Record<Exclude<View, "whole">, { bone: string; lift: V3; from: V3; away: number }> = {
  head: { bone: "mixamorigHead", lift: [0, 0.07, 0], from: [0.18, 0.04, 1], away: 0.85 },
  eye: { bone: "mixamorigHead", lift: [0.034, 0.075, 0.08], from: [0.1, 0.04, 1], away: 0.24 },
  hand: { bone: "mixamorigRightHandMiddle1", lift: [0, 0, 0], from: [-0.8, 0.12, 0.7], away: 0.6 },
  feet: { bone: "mixamorigHips", lift: [0, -0.85, 0], from: [0.5, 0.55, 0.9], away: 1.5 },
};

/** Stands the person under the display light, then moves the camera to the part that matters. */
async function pose(stage: Stage, person: THREE.Object3D, view: View = "whole") {
  await display(stage, shadowed(person), { from: [0.3, 0.12, 1], room: 0.95 });
  if (view === "whole") return;
  const { bone, lift, from, away } = NEAR[view];
  const joint = person.getObjectByName(bone);
  if (!joint) throw new Error(`the person has no bone ${bone}`);
  const middle = joint.getWorldPosition(v(0, 0, 0)).add(v(...lift));
  stage.camera.position.copy(middle).addScaledVector(v(...from).normalize(), away);
  stage.camera.near = 0.01;
  stage.camera.lookAt(middle);
}

type Man = THREE.Object3D;
type Act = (t: number) => void;

/** One standing man changed by one export. The change may give back what moves him over time. */
const man = (view: View, change: (person: Man, stage: Stage) => void | Act | Promise<void | Act>, look: PersonLook = {}): Scene["build"] => async (stage) => {
  const person = await loadPerson(PERSON, look);
  relaxArms(person);
  person.updateMatrixWorld(true);
  const act = await change(person, stage);
  await pose(stage, person, view);
  return eachTime(stage, (t) => act?.(t));
};

const part = (person: Man, kind: RegExp) => {
  const found: THREE.SkinnedMesh[] = [];
  person.traverse((child) => {
    const skin = child as THREE.SkinnedMesh;
    if (skin.isSkinnedMesh && kind.test((skin.material as THREE.Material).name)) found.push(skin);
  });
  if (!found[0]) throw new Error(`no skinned mesh of the person wears a material like ${kind}`);
  return found[0];
};
const bodyOf = (person: Man) => part(person, /body/);
const headOf = (person: Man) => part(person, /head/);
const cardsOf = (person: Man) => part(person, /opacity/);

const clipped = (clips: string[]) => clips.map((clip) => [clip, clip.replace(/_Loop$/, "").toLowerCase().replaceAll("_", "-")] as const);
const CLIPS = clipped(["Idle_Loop", "Walk_Loop", "Jog_Fwd_Loop", "Sitting_Idle_Loop", "Crouch_Idle_Loop", "Dance_Loop", "Punch_Cross", "Interact"]);
const VISEMES = ["PP", "FF", "TH", "DD", "kk", "CH", "SS", "nn", "RR", "aa", "E", "I", "O", "U"] as const;
const DRESS = { drops: /body/, skin: /head/ };

const beast = (module: string, id: string, names: string[], cast: (stage: Stage) => Promise<{ root: THREE.Object3D; act?: Act }>, times = [0.4, 1.4]) =>
  at(module)(id, names, async (stage) => {
    const { root, act } = await cast(stage);
    setFurPixelScale(stage.height);
    act?.(times[0]!);
    await display(stage, shadowed(root), { from: [0.9, 0.2, 0.6] });
    return eachTime(stage, (t) => {
      setFurTime(t);
      act?.(t);
    });
  }, times);

/** An acting beat over a library clip: the beat moves arms, legs and head after the clip has posed them. */
const beat = (id: string, names: string[], clip: string, start: (person: Man, stage: Stage) => { update(t: number): unknown }) =>
  at("beats")(id, names, async (stage) => {
    const person = await castPerson(PERSON);
    const acting = perform(person, { act: { motion: await motionLibrary(MOVES), clip } }, [{ t: 0, at: [0, 0], act: "act", yaw: 0 }], { seed: 5 });
    acting.at(0);
    await pose(stage, person);
    const played = start(person, stage);
    return eachTime(stage, (t) => {
      acting.at(t);
      played.update(t);
    });
  }, [0.6, 1.6]);

export const scenes: Scene[] = [
  at("person")("standing", ["loadPerson", "dressPerson", "loadRawPerson", "loadRawPersonScene"], man("whole", () => {})),
  at("person")("standing-face", ["loadPerson", "dressPerson"], man("head", () => {})),
  at("person")("mannequin", ["loadPerson", "dressPerson"], man("whole", () => {}, { mannequin: true, mannequinColor: 0xd8d2c6 })),
  at("person")("realism", ["loadPerson", "dressPerson"], man("head", () => {}, { realism: true, faceGloss: true })),
  at("person")("small-textures", ["loadPerson", "capPersonTextures", "leanFace"], man("head", () => {}, { maxTextureSize: 256, leanFace: true })),
  at("person")("dyed", ["loadPerson", "dressPerson"], man("whole", () => {}, { dye: { body: 0x4a6fa5 } })),

  ...CLIPS.map(([clip, id]) =>
    at("perform")(`clip/${id}`, ["perform", "castPerson", "motionLibrary", "real-actor/person#motionFor", "real-actor/retarget#retargetClip"], async (stage) => {
      const person = await castPerson(PERSON);
      const acting = perform(person, { act: { motion: await motionLibrary(MOVES), clip } }, [{ t: 0, at: [0, 0], act: "act", yaw: 0 }], { seed: 5 });
      acting.at(0.3);
      await pose(stage, person);
      return eachTime(stage, (t) => void acting.at(t));
    }, [0.3, 0.9]),
  ),
  at("perform")("walks-a-path", ["perform", "real-actor/clips#walkInPlace"], async (stage) => {
    const person = await castPerson(PERSON);
    const motion = await motionLibrary(MOVES);
    const acting = perform(person, { walk: { motion, clip: "Walk_Loop" }, idle: { motion, clip: "Idle_Loop" } }, [{ t: 0, at: [-1.4, 0], act: "walk" }, { t: 2, at: [0.9, 0.5], act: "idle", yaw: 0.4 }], { seed: 5 });
    acting.at(1);
    await pose(stage, person);
    stage.camera.position.set(1.2, 1.7, 6);
    stage.camera.lookAt(0, 0.9, 0);
    return eachTime(stage, (t) => void acting.at(t));
  }, [0.5, 1.5, 2.6]),
  at("perform")("hold", ["hold"], man("whole", (person) => void hold(person, mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 24), plain(0xc0392b)), undefined, [0, 0.08, 0.03]))),

  ...each(EXPRESSION_PRESET_IDS, (id) => at("expressions")(`preset/${id}`, ["ARKIT_EXPRESSIONS", "EXPRESSION_PRESET_IDS", "real-actor/face#setFace"], man("head", (person) => void setFace(person, ARKIT_EXPRESSIONS[id])))),
  ...each(VISEMES, (id) => at("face")(`viseme/${id}`, ["setFace"], man("head", (person) => void setFace(person, { [`viseme_${id}`]: 1 })))),
  at("expressions")("grin", ["addGrin"], man("head", (person) => {
    addGrin(person);
    setFace(person, { grin: 1 });
  })),
  at("expressions")("chatter", ["chatterVisemes"], man("head", (person) => (t) => void setFace(person, chatterVisemes(t))), [0.2, 0.5]),
  at("expressions")("gaze", ["gazeWeights"], man("head", (person) => (t) => void setFace(person, gazeWeights(t, t / 2))), [-0.8, 0.8]),

  ...each(FORTNITE_DANCE_IDS, (id) =>
    at("fortnite-dances")(`dance/${id}`, ["fortniteDanceClip", "fortniteDanceAct", "fortniteDanceFace", "buildFortniteDanceClip", "FORTNITE_DANCES", "FORTNITE_DANCE_IDS", danceConst(id)], async (stage) => {
      const person = await castPerson(PERSON);
      const clip = fortniteDanceClip(person, id);
      const mixer = new THREE.AnimationMixer(person);
      mixer.clipAction(clip).play();
      const act = (t: number) => {
        mixer.setTime(t);
        setFace(person, fortniteDanceFace(id, t));
      };
      act(0.6);
      await pose(stage, person);
      return eachTime(stage, act);
    }, [0.6, 1.5]),
  ),
  ...each(Object.keys(HAND_POSES) as HandPoseName[], (id) =>
    at("fortnite-dances")(`hand/${id}`, ["HAND_POSES", "applyHandPose", "buildFingerRig"], man("hand", (person) => {
      const rig = buildFingerRig(person, "Right");
      if (!rig) throw new Error("the person has no finger bones");
      applyHandPose(rig, HAND_POSES[id], person.getObjectByName("mixamorigRightHand")!.quaternion.clone());
    })),
  ),

  at("ik")("reach", ["armReach", "limbReach"], man("whole", (person) => void armReach(person, "Right")(v(-0.35, 1.45, 0.42), v(-0.6, 0.9, -0.2)))),
  at("ik")("bend-and-look", ["bend", "lookAt", "learnGaze"], man("whole", (person) => {
    learnGaze(person);
    bend(person, 0.4, 0.1, 0.2);
    lookAt(person, v(1.2, 1.2, 1.4));
  })),
  at("ik")("finger-curl", ["poseFingerCurl"], man("hand", (person) => void poseFingerCurl(person, "Right")(0.8))),

  at("skin")("realistic", ["applyRealisticSkin", "bakeSkinCurvature", "skinTranslucencyPatch", "SKIN_DIFFUSION_PROFILE"], man("head", (person) => {
    bakeSkinCurvature(headOf(person));
    applyRealisticSkin(headOf(person), { sssStrength: 1, poreStrength: 0.8 });
  })),
  at("skin")("wet-flushed", ["applyRealisticSkin"], man("head", (person) => void applyRealisticSkin(headOf(person), { wetness: 0.8, flush: 0.6, translucency: 0.6 }))),
  at("skin")("gloss", ["applyFaceGloss"], man("head", (person) => void applyFaceGloss(headOf(person), { skinRoughness: 0.35 }))),
  at("skin")("dark-irises", ["darkenEyeIrises"], man("head", (person) => {
    if (darkenEyeIrises(person) === 0) throw new Error("darkenEyeIrises changed no eye");
  })),
  at("skin")("lut", ["bakePreIntegratedSkinLUT"], (stage) => pinned(stage, bakePreIntegratedSkinLUT(), 1.5)),
  at("skin")("gloss-map", ["createFaceGlossMap"], (stage) => pinned(stage, createFaceGlossMap())),

  at("eyes")("realistic", ["applyRealisticEyes", "detectIrisCenter"], man("eye", (person) => void applyRealisticEyes(headOf(person), { pupilDilation: 0.3 }))),
  ...(["human", "animal"] as const).map((style) => at("eyes")(`swapped/${style}`, ["swapRealisticEyes", "pupilOf"], man("eye", (person) => void swapRealisticEyes(person, { style, iris: 0x5b7f4a })))),
  at("eyes")("shaped-cutout", ["attachShapedEyeCutout", "evaluateAlmondEyeAperture"], man("eye", (person) => void attachShapedEyeCutout(headOf(person)))),
  at("eyes")("lid-and-lashes", ["buildEyeLidBevelRibbon", "buildUpperLashCards"], async (stage) => {
    const [lid, lashes] = [buildEyeLidBevelRibbon(), buildUpperLashCards()];
    await display(stage, new THREE.Group().add(lid.group, lashes.group), { from: [0.2, 0.1, 1], ground: false });
    return eachTime(stage, (blink) => {
      lid.setBlink(blink);
      lashes.setBlink(blink);
    });
  }, [0, 0.6]),

  at("hair")("realistic", ["applyRealisticHair", "configureHairTransparency"], man("head", (person) => void applyRealisticHair(cardsOf(person)))),
  ...(["alphaToCoverage", "alphaHash", "alphaTest"] as const).map((mode) => at("hair")(`transparency/${mode}`, ["configureHairTransparency"], man("head", (person) => void configureHairTransparency(cardsOf(person).material as THREE.Material, { mode })))),
  at("hair")("groomed", ["groomHair"], man("head", (person) => void groomHair(person, { roughness: 0.4, levelNormals: true }))),
  at("hair")("matte", ["mattePaintedHair"], man("head", (person) => void mattePaintedHair(headOf(person)))),
  at("hair")("combed", ["combHair"], man("head", (person) => void combHair(headOf(person)))),
  at("hair")("dull-scalp", ["dullScalp"], man("head", (person) => void dullScalp(person))),
  at("hair")("frayed-roots", ["frayRoots", "DEFAULT_FRAY_ROOT_BANDS"], man("head", (person) => void frayRoots(person))),

  ...([["fade", fadeCut], ["mop", mopCut(0.12)]] as const).map(([id, cut]) =>
    at("strand-hair")(id, [id === "fade" ? "fadeCut" : "mopCut", "growStrandHair", "hairlineShade", "real-actor/fur#createFurCoat", "real-actor/fur#metricSkin"], async (stage) => {
      setFurPixelScale(stage.height);
      const person = new THREE.Group();
      const head = ballHead();
      person.add(...head.skeleton.bones, head);
      const metric = metricSkin(head, person);
      metric.skin.visible = false;
      growStrandHair(metric, { color: "#4a2f1c", seed: 7, scalp: { count: 40_000, cut, line: hairlineShade }, beard: { count: 8_000, cheek: 0.004, chin: 0.012 }, brows: 900 }, person);
      await closeUp(stage, person, 0.12);
    }),
  ),
  at("fur")("cards-to-strands", ["hairCardsToStrands", "extractHairCardLocks", "setFurPixelScale"], async (stage) => {
    const head = new THREE.Group();
    const cards = cardWig(0.1);
    head.add(mesh(new THREE.SphereGeometry(0.1, 64, 48), plain(0xc99a7c, 0.6)), ...cards.skeleton.bones, cards);
    setFurPixelScale(stage.height);
    hairCardsToStrands(cards, { count: 24_000, seed: 5 });
    await closeUp(stage, head, 0);
  }),
  at("fur")("coat", ["scatterFurCoat", "createFurCoat", "setFurTime", "setFurWind", "furSharedUniforms"], man("whole", (person, stage) => {
    setFurPixelScale(stage.height);
    setFurWind(1);
    scatterFurCoat(bodyOf(person), {
      name: "coat",
      count: 60_000,
      seed: 4,
      into: person,
      tuft({ normal }, out) {
        out.length = 0.05;
        out.flow.set(0, -1, 0.1).addScaledVector(normal, 0.4).normalize();
        out.lift = 0.5;
        out.width = 0.0012;
        return true;
      },
    });
    return setFurTime;
  }), [0, 1.2]),

  ...(["twill", "plain", "knit", "denim"] as const).flatMap((kind) => [
    at("actor-fx")(`weave/${kind}`, ["applyFabricWeave"], man("whole", (person) => void applyFabricWeave(bodyOf(person), { kind, normalScale: 1.2, sheen: 0.7 }))),
    at("actor-fx")(`weave-map/${kind}`, ["bakeFabricWeaveNormalMap"], (stage) => pinned(stage, bakeFabricWeaveNormalMap(kind))),
  ]),
  at("actor-fx")("wet", ["applyWetSkinAndRain"], man("head", (person) => {
    const rain = applyWetSkinAndRain(person, { wetness: 0.9, dripStrength: 1 });
    return (t) => rain.update(t);
  }), [0.3, 1.3]),
  at("actor-fx")("cold-breath", ["createColdBreath"], man("head", (person, stage) => {
    const breath = createColdBreath(person, { intensity: 1.6 });
    stage.scene.add(breath.group);
    return (t) => breath.update(t);
  }), [0.6, 1.4]),

  at("wardrobe")("balaclava", ["createBalaclava"], man("head", (person) => void wardrobe.createBalaclava(person, { color: 0x20242c }))),
  at("wardrobe")("swapped-head", ["swapHead"], man("head", async (person) => void wardrobe.swapHead(person, await loadPerson(PERSON, { dye: { head: 0xc98f6a } })))),
  at("wardrobe")("recoloured", ["recolorAtlas"], man("whole", (person) => void wardrobe.recolorAtlas(person, DRESS.drops, (r, g, b) => [b, r, g]))),
  at("wardrobe")("dyed-materials", ["dyeMaterials"], man("whole", (person) => void wardrobe.dyeMaterials(person, DRESS.drops, 0x3f7f5f, { keepMap: true }))),
  at("wardrobe")("fattened", ["fatten"], man("whole", (person) => void wardrobe.fatten(person, { amount: 1, face: 0.6 }))),
  at("wardrobe")("dyed-top", ["dyeTop", "dyeClothTexel"], man("whole", (person) => void wardrobe.dyeTop(person, { top: 0xa83a2e, bottom: 0x2e4a7a }))),
  at("wardrobe")("painted-clothes", ["paintClothes"], man("whole", (person) => void wardrobe.paintClothes(person, ({ y }, [r, g, b]) => (Math.floor(y * 12) % 2 ? [r * 0.5, g * 0.6, b] : [r, g * 0.7, b * 0.4])))),
  at("wardrobe")("skinned-shell", ["createSkinnedShell"], man("whole", (person) => void person.add(wardrobe.createSkinnedShell(person, { name: "skirt", bones: /Hips|UpLeg/, from: 0.6, to: 1.02, rows: 14, out: (up) => 0.1 - up * 0.08, material: new THREE.MeshStandardMaterial({ color: 0x4a6fa5, side: THREE.DoubleSide }) })))),
  at("wardrobe")("undressed", ["undress"], man("whole", (person) => wardrobe.undress(person))),
  at("wardrobe")("tapered-legs", ["taperLegs"], man("whole", (person) => void wardrobe.taperLegs(person))),
  at("wardrobe")("dropped-hems", ["dropHems"], man("feet", (person) => void wardrobe.dropHems(person, 0.12))),
  at("wardrobe")("stitching", ["drawStitching"], (stage) => pinned(stage, stitched())),
  at("wardrobe")("matched-skin", ["matchSkinTone"], man("head", (person) => void wardrobe.matchSkinTone(person))),
  at("wardrobe")("rounded", ["roundOffGeometry", "subdividePhong"], man("head", (person) => {
    wardrobe.subdividePhong(headOf(person), 1);
    wardrobe.roundOffGeometry(headOf(person));
  })),
  at("wardrobe")("collar", ["fitCollar"], man("head", (person) => void wardrobe.fitCollar(person, { color: 0x8c2f2f }))),
  at("wardrobe")("tracker", ["fitTracker"], man("head", (person) => void wardrobe.fitTracker(person, { withUnit: true }))),
  at("wardrobe")("wound", ["createSkinnedWound"], man("whole", (person) => {
    const mark = wardrobe.createSkinnedWound(person, { from: v(0.05, 1.25, 1), way: v(0, 0, -1), radius: 0.06 });
    person.add(mark.mesh, mark.mark);
    return (size) => mark.show(size);
  }), [0.4, 1]),
  at("wardrobe")("lap", ["drapeLap"], async (stage) => {
    const person = await castPerson(PERSON);
    const acting = perform(person, { sit: { motion: await motionLibrary(MOVES), clip: "Sitting_Idle_Loop" } }, [{ t: 0, at: [0, 0], act: "sit" }]);
    acting.at(0.5);
    person.add(wardrobe.drapeLap(person));
    await pose(stage, person);
  }),

  at("portraits")("taken", ["takePortraits", "linearToSrgbByte"], async ({ renderer }) => {
    const person = await loadPerson(PERSON);
    relaxArms(person);
    const { one } = takePortraits(renderer as never, { one: person }, { size: 450 });
    if (!one) throw new Error("takePortraits gave back no picture");
    return () => one as HTMLCanvasElement;
  }),
  at("portraits")("captured", ["capturePortrait"], async (stage) => {
    const person = await loadPerson(PERSON);
    relaxArms(person);
    const taken = capturePortrait(stage.renderer as never, person, { width: 512, height: 512 });
    pinned(stage, taken.texture);
  }),

  at("foot-shadow")("texture", ["createFootShadowTexture"], (stage) => pinned(stage, createFootShadowTexture(), 0.6, 0xc9c0b0)),
  at("foot-shadow")("under-feet", ["footShadows"], man("feet", (person, stage) => {
    const under = footShadows(person, stage.scene, { opacity: 0.9 });
    return () => under.follow();
  })),

  at("crowd")("walkers", ["buildCrowd", "planCrowd"], async (stage) => {
    const plan = { gaits: [{ file: PERSON, act: "walk", stride: 1.4 }], lasts: 4, areas: [{ tries: 60, x0: -5, x1: 5, z0: -5, z1: 3, headings: [0, Math.PI] }], maxWalkers: 9, seed: 3 };
    const crowd = await buildCrowd(plan, castPerson, { walk: { motion: await motionLibrary(MOVES), clip: "Walk_Loop" } });
    crowd.at(1);
    await display(stage, shadowed(crowd.group), { from: [0.4, 0.3, 1] });
    return eachTime(stage, (t) => crowd.at(t));
  }, [1, 2]),
  at("crowd")("baked", ["bakeVatActor", "createVatCrowd"], async (stage) => {
    const person = await castPerson(PERSON);
    const baked = bakeVatActor(person, { walk: { motion: await motionLibrary(MOVES), clip: "Walk_Loop" } });
    const crowd = createVatCrowd(baked, Array.from({ length: 12 }, (_, i) => ({ x: (i % 4) * 1.1, z: -Math.floor(i / 4) * 1.3, yaw: i * 0.5, act: "walk", phase: i * 0.13 })));
    crowd.update(0.4);
    await display(stage, crowd.mesh, { from: [0.4, 0.3, 1] });
    return eachTime(stage, (t) => crowd.update(t));
  }, [0.4, 0.9]),

  at("quadruped")("eyeballs", ["createEyeball", "createAnimalEyeball", "createAnimalEyelids"], async (stage) => {
    const left = createEyeball(0.5, 0xc8902a).eye;
    const right = createAnimalEyeball(0.5, 0x4a7a3a, { pupil: 0.4 });
    const lids = createAnimalEyelids(0.52, 0x5a4634, { upper: 0.5, lower: 0.3 });
    left.position.x = -0.65;
    const lidded = new THREE.Group().add(right, lids.group);
    lidded.position.x = 0.65;
    await display(stage, new THREE.Group().add(left, lidded), { from: [0, 0.1, 1], ground: false });
    return eachTime(stage, (blink) => lids.set(blink));
  }, [0, 0.6]),

  ...each(Object.keys(CHARACTER_PRESETS) as (keyof typeof CHARACTER_PRESETS)[], (id) =>
    at("characters")(`preset/${id}`, ["castHuman", "CHARACTER_PRESETS", id], async (stage) => {
      setFurPixelScale(stage.height);
      const human = await castHuman(id, CHARACTER_PRESETS[id]);
      relaxArms(human.person);
      await pose(stage, human.person);
    }),
  ),
  ...(["wolf", "corgi"] as const).map((kind) =>
    beast("canine", kind, ["castCanine", "CANINE_SPECS", kind === "wolf" ? "wolfAction" : "corgiAction", "growBrush"], async () => {
      const dog = await castCanine(kind, kind);
      return { root: dog.root, act: (t) => poseCanine(dog, kind === "wolf" ? wolfAction("walk", t) : corgiAction("sit", t)) };
    }),
  ),
  beast("lion", "standing", ["castLion", "poseLion", "lionPreset", "growLionMane", "growLionNape", "growLionBodyFur", "growLionFaceFur", "growLionWhiskers"], async () => {
    const lion = await castLion("lion");
    return { root: lion.root, act: (t) => poseLion(lion, lionPreset("snarl", t)) };
  }),
  beast("kudu", "herd", ["castHerd", "poseHerd", "poseKudu", "dressKudu"], async () => {
    const herd = await castHerd(3, [0]);
    return {
      root: new THREE.Group().add(...herd.map(({ root }) => root)),
      act: (time) => poseHerd(herd, (_, i) => ({ at: [i * 1.8, 0, i * -1.2], yaw: 0.3 * i, clip: "Walk", time })),
    };
  }),
  ...each(Object.keys(CROCODILE_TONES) as (keyof typeof CROCODILE_TONES)[], (tone) =>
    beast("crocodile", tone, ["loadCrocodile", "CROCODILE_TONES", "CROCODILE_CLIPS"], async () => {
      const crocodile = await loadCrocodile({ tone });
      return { root: crocodile.root };
    }),
  ),
  beat("crossed-arms-head-shake", ["createCrossedArmsHeadShake"], "Idle_Loop", (person) => createCrossedArmsHeadShake(person, { foldStart: 0, foldDuration: 0.4, proceduralHeadShake: { start: 0.5 } })),
  beat("crying-to-desk-slam", ["createCryingToAngryDeskSlam", "buriedFace"], "Idle_Loop", (person, stage) => {
    stage.scene.add(mesh(new THREE.BoxGeometry(1.4, 1, 0.5), plain(0x8a6a4a), [0, 0.5, 0.7]));
    return createCryingToAngryDeskSlam(person, { cryAt: 0.2, rageAt: 1.2, surfaceTopY: 1 });
  }),
  beat("feet-on-desk-phone-call", ["createFeetOnDeskPhoneCall", "applyBossHeadSheen"], "Sitting_Idle_Loop", (person, stage) => {
    stage.scene.add(mesh(new THREE.BoxGeometry(1.4, 0.76, 0.7), plain(0x6a4a34), [0, 0.38, 1.05]));
    return createFeetOnDeskPhoneCall(person, { deskTopY: 0.76, deskEdgeZ: 0.7 });
  }),
  at("dance-outro")("dance", ["danceOutroActs", "danceOutroCues", "danceOutroActsFrom", "danceOutroFace"], async (stage) => {
    const person = await castPerson(PERSON);
    const acting = perform(person, await danceOutroActs(), danceOutroCues({ at: [0, 0], relief: 0, end: 6 }));
    await pose(stage, person);
    return eachTime(stage, (t) => void acting.at(t));
  }, [1, 4]),
];

function danceConst(id: (typeof FORTNITE_DANCE_IDS)[number]) {
  return `${id.toUpperCase().replaceAll("-", "_")}_DANCE`;
}

/** The strands' own bounds are far larger than what they draw, so the camera is placed by hand. */
async function closeUp(stage: Stage, object: THREE.Object3D, high: number) {
  await display(stage, shadowed(object));
  look(stage.camera, [0.2, high + 0.12, 0.62], [0, high, 0], 32);
}

function withOneBone(geometry: THREE.BufferGeometry, material: THREE.Material) {
  const count = geometry.getAttribute("position").count;
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(Array.from({ length: count * 4 }, (_, k) => (k % 4 ? 0 : 1)), 4));
  const skin = new THREE.SkinnedMesh(geometry, material);
  skin.bind(new THREE.Skeleton([new THREE.Bone()]));
  return skin;
}

/** Hair, beard and brows grow by the texture layout of a MakeHuman head: v runs from the crown down, u = 0.5 is the nose. No such head is at hand. */
function ballHead() {
  const head = new THREE.SphereGeometry(1, 128, 96).scale(0.082, 0.115, 0.1).translate(0, 0.115, 0);
  const [spots, uv] = [head.getAttribute("position"), head.getAttribute("uv")];
  for (let i = 0; i < spots.count; i++) uv.setXY(i, 0.5 + Math.atan2(spots.getX(i), spots.getZ(i)) / (2 * Math.PI), (0.23 - spots.getY(i)) * 2.5);
  return withOneBone(head, plain(0xc99a7c, 0.6));
}

/** Separate bent hair cards on the upper half of a ball: the model's own hair is one fused cap, which has no locks. */
function cardWig(radius: number) {
  const cards: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 260; i++) {
    const up = 1 - i / 300;
    const round = i * 2.39996;
    const out = v(Math.cos(round) * Math.sqrt(1 - up * up), up, Math.sin(round) * Math.sqrt(1 - up * up));
    const card = new THREE.PlaneGeometry(0.02, 0.07, 1, 5).translate(0, 0.035, 0);
    const spots = card.getAttribute("position");
    const down = v(0, -1, 0).addScaledVector(out, up);
    if (down.lengthSq() < 1e-4) down.set(1, 0, 0);
    const across = v(0, 0, 0).crossVectors(out, down.normalize());
    for (let k = 0; k < spots.count; k++) {
      const along = spots.getY(k) / 0.07;
      const spot = out.clone().multiplyScalar(radius + 0.03 * along * (1.4 - along)).addScaledVector(down, 0.06 * along).addScaledVector(across, spots.getX(k));
      spots.setXYZ(k, spot.x, spot.y, spot.z);
    }
    cards.push(card);
  }
  return withOneBone(mergeGeometries(cards), new THREE.MeshStandardMaterial({ color: 0x5a3620, side: THREE.DoubleSide }));
}

function stitched() {
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = 256;
  const pen = sheet.getContext("2d")!;
  const pixels = pen.createImageData(256, 256);
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      const { dark, brass } = wardrobe.drawStitching(0.35 + (x / 256) * 0.3, 0.76 - (y / 256) * 0.2);
      [90 + 130 * brass, 110 + 60 * brass, 160 - 90 * brass].forEach((light, k) => { pixels.data[(y * 256 + x) * 4 + k] = light * dark; });
      pixels.data[(y * 256 + x) * 4 + 3] = 255;
    }
  pen.putImageData(pixels, 0, 0);
  return new THREE.CanvasTexture(sheet);
}
