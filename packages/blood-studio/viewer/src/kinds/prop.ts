
import { createAssetsStageController } from "../../../../camera-lab/src/assets/AssetsStageController";
import { ASSET_BY_ID } from "../../../../camera-lab/src/assets/catalog";
import { preloadPropTextures } from "film-props/materials";
import * as THREE from "three";

import type { Control } from "../messages";
import { type Opener, type ViewCommand, ViewerError } from "../session";
import { releaseTextures } from "../dispose";
import { angleDirection } from "../stage";
import { angleChoices, requireStage, unknownControl } from "./common";

const CUTAWAY_VIEW = new THREE.Vector3(0.46, 0.62, 0.64).normalize();

export const open: Opener = async (context) => {
  const stage = requireStage(context);
  const id = context.record.uid.replace(/^film-props:/, "");
  const meta = ASSET_BY_ID[id];
  if (!meta) {
    const how = context.record.cli || context.record.import_path;
    throw new ViewerError(
      `"${context.record.title}" is not in the Camera Lab prop gallery, so it has no live preview${how ? `; use: ${how}` : ""}`,
    );
  }

  let angle = context.options.angle ?? "three-quarter";
  let cutaway = true;
  let playing = context.options.autoplay !== false;
  let clock = 0;
  const controller = createAssetsStageController();
  const standing = new Set(stage.scene.children);
  controller.mount({
    scene: stage.scene,
    canvas: document.createElement("canvas"),
    theme: context.theme,
    markDirty: stage.invalidate,
    setStudioFloorVisible: (visible) => stage.setFloor(visible),
    invalidateShadow: stage.invalidateShadow,
  });
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    stage.setView({});
    for (const added of stage.scene.children) if (!standing.has(added)) releaseTextures(added);
    controller.dispose();
  };
  context.signal.addEventListener("abort", release, { once: true });
  try {
    stage.setView({
      tick(seconds) {
        if (playing) clock += seconds;
        return controller.update(seconds, clock, playing);
      },
    });
    await controller.loadAsset(id);
    context.signal.throwIfAborted();
  } catch (error) {
    release();
    throw error;
  }
  const telemetry = controller.getTelemetry();
  if (telemetry.assetId !== id || telemetry.meshCount === 0) {
    release();
    throw new ViewerError(`"${context.record.title}" failed to build in the Camera Lab gallery`);
  }
  const [w, h, d] = telemetry.boundsMeters;
  const box = new THREE.Box3(new THREE.Vector3(-w / 2, 0, -d / 2), new THREE.Vector3(w / 2, h, d / 2));
  const frame = () =>
    stage.frameBox(
      box,
      angle === "three-quarter" && meta.supportsCutaway && cutaway ? CUTAWAY_VIEW : angleDirection(angle),
    );
  frame();
  void preloadPropTextures().then(stage.invalidate);

  return {
    snapshot() {
      const controls: Control[] = meta.supportsCutaway
        ? [{ type: "toggle", id: "cutaway", label: "Cutaway", value: cutaway }]
        : [];
      return {
        duration: 0,
        time: 0,
        playing,
        loop: true,
        rate: 1,
        angle,
        angles: angleChoices(),
        controls,
        facts: [
          { key: "size", value: `${w.toFixed(2)} × ${h.toFixed(2)} × ${d.toFixed(2)} m` },
          { key: "meshes", value: String(telemetry.meshCount) },
        ],
      };
    },
    command(command: ViewCommand) {
      if (command.type === "play") playing = true;
      else if (command.type === "pause") playing = false;
      else if (command.type === "reset") frame();
      else if (command.type === "angle") {
        if (!angleChoices().some((a) => a.id === command.id)) throw new ViewerError(`no view angle called ${command.id}`);
        angle = command.id;
        frame();
      } else if (command.type === "set" && command.id === "cutaway") {
        cutaway = Boolean(command.value);
        controller.setCutaway(cutaway);
      } else if (command.type === "set") unknownControl(command.id);
      else throw new ViewerError(`props have no ${command.type}`);
      stage.invalidateShadow();
    },
    setTheme(theme) {
      controller.setTheme(theme);
      stage.invalidate();
    },
    setActive: (active) => active && stage.invalidate(),
    capture: () => stage.capture(),
    dispose: release,
  };
};
