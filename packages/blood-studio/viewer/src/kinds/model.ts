
import { DEFAULT_REAL_SANITIZE, sanitizeMaterials } from "film-stage/assets";
import * as THREE from "three";

import { Clock } from "../clock";
import { disposeTree } from "../dispose";
import { Follower, type Whereabouts } from "../follower";
import { parseGltf } from "../gltf";
import type { Control } from "../messages";
import type { Opener, ViewCommand } from "../session";
import { angleDirection } from "../stage";
import {
  angleChoices,
  applyAngle,
  castShadows,
  download,
  meshFacts,
  preciseBox,
  range,
  requireStage,
  sizeFact,
  unknownControl,
} from "./common";

const BOUND_SAMPLES = 8;
const BOUND_VERTICES = 800_000;
const BEHIND_GLASS = 0x8b949c;

function seesThrough(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((object) => {
    for (const material of [(object as THREE.Mesh).material ?? []].flat()) found ||= ((material as THREE.MeshPhysicalMaterial).transmission ?? 0) > 0;
  });
  return found;
}

function boundSamples(root: THREE.Object3D): number {
  let vertices = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) vertices += mesh.geometry.attributes.position?.count ?? 0;
  });
  return Math.min(BOUND_SAMPLES, Math.max(2, Math.floor(BOUND_VERTICES / vertices)));
}

function middleOfBones(root: THREE.Object3D): Whereabouts | null {
  const bones: THREE.Object3D[] = [];
  root.traverse((object) => void ((object as THREE.Bone).isBone && bones.push(object)));
  if (bones.length === 0) return null;
  const at = new THREE.Vector3();
  return (out) => {
    for (const bone of bones) out.add(at.setFromMatrixPosition(bone.matrixWorld));
    out.divideScalar(bones.length);
  };
}

export const open: Opener = async (context) => {
  const stage = requireStage(context);
  const data = await download(context, "model");
  context.progress("prepare", 0, 0);
  const { scene, animations } = await parseGltf(data, {
    apiBase: context.apiBase,
    uid: context.record.uid,
    renderer: stage.renderer,
    warn: context.warn,
  });
  if (context.signal.aborted) {
    disposeTree(scene);
    context.signal.throwIfAborted();
  }

  castShadows(scene);
  sanitizeMaterials(scene, DEFAULT_REAL_SANITIZE);
  const mixer = new THREE.AnimationMixer(scene);
  let clipIndex = 0;
  const autoplay = context.options.autoplay !== false;
  const clock = new Clock(0, autoplay);
  const follower = new Follower(stage, scene, middleOfBones(scene));
  const samples = boundSamples(scene);
  let angle = context.options.angle ?? "three-quarter";
  const poseAt = (time: number) => mixer.setTime(Math.max(0, Math.min(time, clock.duration - 1e-4)));
  const pose = () => {
    if (animations.length > 0) poseAt(clock.time);
    follower.update();
    stage.invalidateShadow();
  };
  const frame = () => {
    stage.frameBox(follower.box, angleDirection(angle));
    follower.framedAtStart();
  };
  const useClip = (index: number) => {
    clipIndex = index;
    mixer.stopAllAction();
    mixer.clipAction(animations[index]!).play();
    const { duration } = animations[index]!;
    clock.start(duration, autoplay);
    const times = Array.from({ length: duration > 0 ? samples : 1 }, (_, i) => (duration * i) / samples);
    follower.measure(times, poseAt);
    poseAt(0);
    frame();
  };
  if (animations.length > 0) useClip(0);
  else {
    follower.measure([0], () => {});
    frame();
  }

  if (seesThrough(scene)) {
    stage.scene.background = new THREE.Color(BEHIND_GLASS);
    stage.setFloor(false);
  }
  let wireframe = false;
  stage.content.add(scene);
  stage.setView({
    tick(seconds) {
      if (!clock.playing) return false;
      if (clock.advance(seconds)) context.changed();
      pose();
      context.ticked(clock.time, clock.playing);
      return clock.playing;
    },
  });
  const facts = [sizeFact(preciseBox(scene)), ...meshFacts(scene)];

  const setWireframe = (on: boolean) => {
    wireframe = on;
    scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh)
        for (const material of [mesh.material].flat()) (material as THREE.MeshStandardMaterial).wireframe = on;
    });
  };

  return {
    snapshot() {
      const controls: Control[] = [
        range("exposure", "Exposure", stage.renderer.toneMappingExposure, 0.3, 2.5, 0.05),
        { type: "toggle", id: "wireframe", label: "Wireframe", value: wireframe },
      ];
      if (animations.length > 1)
        controls.unshift({
          type: "choice",
          id: "clip",
          label: "Clip",
          value: String(clipIndex),
          options: animations.map((c, i) => ({ id: String(i), label: c.name || `Clip ${i + 1}` })),
        });
      return { ...clock.playback(), angle, angles: angleChoices(), controls, facts };
    },
    command(command: ViewCommand) {
      if (clock.apply(command)) {
        if (clock.duration > 0) pose();
        return;
      }
      const applied = applyAngle(command, stage, follower.box);
      if (applied) {
        angle = applied;
        follower.framedAtStart();
      } else if (command.type === "reset") frame();
      else if (command.type === "set") {
        if (command.id === "exposure") stage.renderer.toneMappingExposure = Number(command.value);
        else if (command.id === "wireframe") setWireframe(Boolean(command.value));
        else if (command.id === "clip" && animations[Number(command.value)]) useClip(Number(command.value));
        else unknownControl(command.id);
        stage.invalidateShadow();
      }
      stage.invalidate();
    },
    setTheme: () => {},
    setActive: (active) => active && stage.invalidate(),
    capture: () => stage.capture(),
    dispose() {
      stage.setView({});
      mixer.stopAllAction();
      mixer.uncacheRoot(scene);
      disposeTree(scene);
    },
  };
};
