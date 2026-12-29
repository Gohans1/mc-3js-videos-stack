
import { DanceMannequin } from "../../../../camera-lab/src/dances/DanceMannequin";
import { ARKIT_EXPRESSIONS, EXPRESSION_PRESET_IDS, type FaceWeights, scaleExpression } from "real-actor/expressions";
import { setFace } from "real-actor/face";
import {
  applyHandPose,
  buildFingerRig,
  HAND_POSES,
  type HandPoseName,
} from "../../../../real-actor/src/fortnite-dances/hands";
import {
  clearSharedPersonTextures,
  disposePersonClone,
  getLazyMorphRecord,
  loadPerson,
  type PersonLook,
} from "real-actor/person";
import * as THREE from "three";

import { Clock } from "../clock";
import { fetchBytes, fileUrl } from "../files";
import { Follower } from "../follower";
import type { Control, ViewerRecord } from "../messages";
import { loadMotion } from "../motion";
import { type OpenContext, type Opener, type ViewCommand, ViewerError } from "../session";
import { angleDirection, type Stage } from "../stage";
import {
  angleChoices,
  download,
  meshFacts,
  range,
  requireStage,
  unknownControl,
} from "./common";
import { matchFurToPixels } from "./fur-pixels";

const MOTION_LOADERS = ["fbx-clip", "ual-clip", "dance"];
const isMotion = (record: ViewerRecord) => MOTION_LOADERS.includes(record.preview?.loader ?? "");
const SIDES = ["Left", "Right"] as const;
const BOUND_SAMPLES = 8;
const POSE_SECONDS = 0.05;
const FILM_LOOK: PersonLook = { realism: { groomHair: true, hair: false } };

interface Body {
  root: THREE.Object3D;
  mannequin: DanceMannequin | null;
  face(weights: FaceWeights): void;
  dispose(): void;
}

const blobUrl = (data: ArrayBuffer) => URL.createObjectURL(new Blob([data], { type: "model/gltf-binary" }));

async function loadDressed(context: OpenContext, actor: ViewerRecord): Promise<Body> {
  const { castHuman, CHARACTER_PRESETS } = await import("real-actor/characters");
  const { releasePeople } = await import("real-actor/perform");
  const spec = CHARACTER_PRESETS[actor.uid.slice("character:".length) as keyof typeof CHARACTER_PRESETS];
  if (!spec) throw new ViewerError(`real-actor has no character preset for "${actor.title}"`);
  const body = blobUrl(await download(context, "model", actor.uid));
  const head = spec.head && blobUrl(await fetchBytes(fileUrl(context.apiBase, actor.uid, "model", `${spec.head}.glb`), context.signal, () => {}));
  context.progress("prepare", 0, 0);
  const forget = () => {
    for (const url of [body, head]) {
      if (!url) continue;
      releasePeople(url);
      URL.revokeObjectURL(url);
    }
  };
  try {
    const human = await castHuman(actor.title, { ...spec, body, head });
    const { stage } = context.surface;
    const releaseFur = stage ? matchFurToPixels(stage) : () => {};
    return {
      root: human.person,
      mannequin: null,
      face: (weights) => human.face(weights),
      dispose() {
        releaseFur();
        human.person.removeFromParent();
        human.dispose();
        forget();
      },
    };
  } catch (error) {
    forget();
    throw new ViewerError(`"${actor.title}" cannot be dressed: ${(error as Error).message}`);
  }
}

async function loadBody(context: OpenContext, actor: ViewerRecord | null): Promise<Body> {
  if (!actor) {
    const mannequin = new DanceMannequin();
    mannequin.setTheme(context.theme);
    return { root: mannequin.root, mannequin, face: () => {}, dispose: () => mannequin.dispose() };
  }
  if (!actor.preview?.model) {
    const how = actor.cli ? ` with "${actor.cli}"` : "";
    throw new ViewerError(
      `"${actor.title}" has no GLB to show (Rocketbox avatars are FBX + TGA, MakeHuman ones are recipes); build it${how} and set the record's preview.model to the GLB`,
    );
  }
  if (actor.preview.loader === "character") return loadDressed(context, actor);
  const data = await download(context, "model", actor.uid);
  context.progress("prepare", 0, 0);
  const url = blobUrl(data);
  let person: THREE.Object3D;
  try {
    person = await loadPerson(url, FILM_LOOK);
  } catch (error) {
    throw new ViewerError(`"${actor.title}" cannot be read: ${(error as Error).message}`);
  } finally {
    URL.revokeObjectURL(url);
  }
  const dispose = () => {
    person.removeFromParent();
    disposePersonClone(person);
    clearSharedPersonTextures(url);
  };
  return { root: person, mannequin: null, face: (weights) => setFace(person, weights), dispose };
}

function faceShapes(root: THREE.Object3D): Set<string> {
  const names = new Set<string>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const dictionary = mesh.morphTargetDictionary ?? getLazyMorphRecord(mesh.geometry)?.dictionary;
    for (const name of Object.keys(dictionary ?? {})) names.add(name);
  });
  return names;
}

function bindPose(root: THREE.Object3D): () => void {
  const saved: [THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3][] = [];
  root.traverse((o) => void saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  return () => {
    for (const [o, position, quaternion, scale] of saved) {
      o.position.copy(position);
      o.quaternion.copy(quaternion);
      o.scale.copy(scale);
    }
  };
}

export function relaxArms(root: THREE.Object3D) {
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const parent = new THREE.Quaternion();
  for (const side of SIDES) {
    const sign = side === "Left" ? 1 : -1;
    for (const [bone, child, x, z] of [
      ["Arm", "ForeArm", 0.17, 0],
      ["ForeArm", "Hand", 0.09, 0.16],
    ] as const) {
      const joint = root.getObjectByName(`mixamorig${side}${bone}`);
      const end = root.getObjectByName(`mixamorig${side}${child}`);
      if (!joint?.parent || !end) continue;
      root.updateMatrixWorld(true);
      end.getWorldPosition(to).sub(joint.getWorldPosition(from)).normalize();
      turn.setFromUnitVectors(to, new THREE.Vector3(sign * x, -1, z).normalize());
      joint.parent.getWorldQuaternion(parent);
      joint.quaternion.premultiply(parent).premultiply(turn).premultiply(parent.invert());
    }
  }
}

export const open: Opener = async (context) => {
  const stage: Stage = requireStage(context);
  const { record, options } = context;
  const actor = record.kind === "avatar" ? record : (options.actor ?? null);
  const body = await loadBody(context, actor);
  try {
    context.signal.throwIfAborted();
    return await openBody(context, stage, body, isMotion(record) ? record : (options.motion ?? null));
  } catch (error) {
    body.dispose();
    throw error;
  }
};

async function openBody(context: OpenContext, stage: Stage, body: Body, firstMotion: ViewerRecord | null) {
  const { root, mannequin } = body;
  const restore = bindPose(root);
  const shapes = mannequin ? new Set<string>() : faceShapes(root);
  const hasFace = shapes.has("jawOpen");
  const fingers = SIDES.map((side) => buildFingerRig(root, side));
  const wrists = SIDES.map((side) => root.getObjectByName(`mixamorig${side}Hand`)?.quaternion.clone());
  const hips = root.getObjectByName("mixamorigHips");
  const head = root.getObjectByName("mixamorigHead");

  const mixer = new THREE.AnimationMixer(root);
  const clock = new Clock(0, context.options.autoplay !== false);
  let action: THREE.AnimationAction | null = null;
  let motion: ViewerRecord | null = null;
  let expression: string = "neutral";
  let strength = 1;
  const hands: [string, string] = ["motion", "motion"];
  const follower = new Follower(stage, root, hips ? (out) => void out.setFromMatrixPosition(hips.matrixWorld) : null);
  let angle = context.options.angle ?? "three-quarter";

  const applyHands = () => {
    for (let i = 0; i < 2; i++) {
      const name = hands[i]!;
      if (name !== "motion") applyHandPose(fingers[i]!, HAND_POSES[name as HandPoseName], wrists[i]!);
    }
  };
  const playClipAt = (time: number) => mixer.setTime(Math.max(0, Math.min(time, clock.duration - 1e-4)));

  const toBindPose = () => {
    mixer.stopAllAction();
    restore();
  };

  const poseAt = (time: number) => {
    toBindPose();
    if (action) {
      action.reset().play();
      playClipAt(time);
    } else if (!mannequin) relaxArms(root);
  };

  const repose = () => {
    poseAt(clock.time);
    applyHands();
    follower.update();
    stage.invalidateShadow();
  };

  const facing = () => {
    const hand = angle === "hand" ? root.getObjectByName("mixamorigRightHandMiddle1") : undefined;
    if (hand) {
      root.updateMatrixWorld(true);
      const palm = new THREE.Box3().setFromCenterAndSize(hand.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0.2, 0.26, 0.2));
      return { box: palm, direction: new THREE.Vector3(-0.8, 0.12, 0.7).normalize() };
    }
    if (angle !== "face" || !head) return { box: follower.box, direction: angleDirection(angle) };
    root.updateMatrixWorld(true);
    const center = head.getWorldPosition(new THREE.Vector3());
    center.y += 0.07;
    const face = new THREE.Box3().setFromCenterAndSize(center, new THREE.Vector3(0.24, 0.3, 0.24));
    return { box: face, direction: new THREE.Vector3(0.18, 0.04, 1).normalize() };
  };

  const frame = () => {
    const view = facing();
    stage.frameBox(view.box, view.direction);
    if (angle === "face" || angle === "hand") {
      stage.fitLights(follower.box);
      follower.framedHere();
    } else follower.framedAtStart();
  };

  let latest = new AbortController();
  const setMotion = async (next: ViewerRecord | null) => {
    latest.abort();
    latest = new AbortController();
    const signal = AbortSignal.any([context.signal, latest.signal]);
    let clip: THREE.AnimationClip | null = null;
    if (next) {
      try {
        clip = await loadMotion({ ...context, signal }, next, root, mannequin !== null, toBindPose);
      } catch (error) {
        if (!signal.aborted) repose();
        throw error;
      }
      signal.throwIfAborted();
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    action = clip ? mixer.clipAction(clip) : null;
    motion = next;
    clock.start(clip && clip.duration > POSE_SECONDS ? clip.duration : 0, context.options.autoplay !== false);
    const samples = action ? BOUND_SAMPLES : 1;
    follower.measure(
      Array.from({ length: samples }, (_, i) => (clock.duration * i) / samples),
      poseAt,
    );
    repose();
    frame();
  };

  const setExpression = () => {
    const weights = scaleExpression(ARKIT_EXPRESSIONS[expression as keyof typeof ARKIT_EXPRESSIONS], strength);
    body.face(Object.fromEntries(Object.entries(weights).filter(([name]) => shapes.has(name))));
  };

  await setMotion(firstMotion);
  stage.content.add(root);
  stage.setView({
    tick(seconds) {
      if (!clock.playing) return false;
      if (clock.advance(seconds)) context.changed();
      if (hands[0] !== "motion" || hands[1] !== "motion") repose();
      else {
        playClipAt(clock.time);
        follower.update();
        stage.invalidateShadow();
      }
      context.ticked(clock.time, clock.playing);
      return clock.playing;
    },
  });

  const facts = () => [
    { key: "clip", value: !motion ? "relaxed stand" : clock.duration ? motion.title : `${motion.title} (a single pose)` },
    ...(mannequin ? [] : [{ key: "face shapes", value: String(shapes.size) }]),
    ...meshFacts(root),
  ];

  const handChoice = (i: 0 | 1): Control => ({
    type: "choice",
    id: i === 0 ? "leftHand" : "rightHand",
    label: i === 0 ? "Left hand" : "Right hand",
    value: hands[i],
    options: [
      { id: "motion", label: action ? "As the clip" : "Relaxed" },
      ...Object.keys(HAND_POSES).map((id) => ({ id, label: id.toLowerCase().replaceAll("_", " ") })),
    ],
  });

  const set = (id: string, value: number | string | boolean) => {
    if (id === "expression" && hasFace && String(value) in ARKIT_EXPRESSIONS) {
      expression = String(value);
      setExpression();
    } else if (id === "strength" && hasFace) {
      strength = Number(value);
      setExpression();
    } else if ((id === "leftHand" || id === "rightHand") && (value === "motion" || String(value) in HAND_POSES)) {
      hands[id === "leftHand" ? 0 : 1] = String(value);
      repose();
    } else unknownControl(id);
  };

  return {
    snapshot() {
      const controls: Control[] = [];
      if (hasFace)
        controls.push(
          {
            type: "choice",
            id: "expression",
            label: "Expression",
            value: expression,
            options: EXPRESSION_PRESET_IDS.map((id) => ({ id, label: id })),
          },
          range("strength", "Expression strength", strength, 0, 1, 0.05),
        );
      if (fingers[0] && fingers[1]) controls.push(handChoice(0), handChoice(1));
      const angles = head && !mannequin ? [...angleChoices(), { id: "face", label: "Face" }] : angleChoices();
      return { ...clock.playback(), angle, angles, controls, facts: facts() };
    },
    async command(command: ViewCommand) {
      if (clock.apply(command)) {
        if (action) repose();
      } else if (command.type === "angle") {
        if (command.id === "face" ? !head || mannequin : !angleChoices().some((a) => a.id === command.id))
          throw new ViewerError(`no view angle called ${command.id}`);
        angle = command.id;
        frame();
      } else if (command.type === "reset") {
        frame();
      } else if (command.type === "set") set(command.id, command.value);
      else if (command.type === "motion") await setMotion(command.record);
      stage.invalidate();
    },
    setTheme: (theme: "light" | "dark") => {
      mannequin?.setTheme(theme);
      stage.invalidate();
    },
    setActive: (active: boolean) => {
      if (active) stage.invalidate();
    },
    capture: () => stage.capture(),
    dispose() {
      stage.setView({});
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      root.removeFromParent();
      body.dispose();
    },
  };
}
