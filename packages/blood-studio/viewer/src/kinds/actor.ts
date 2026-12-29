import { setFurTime } from "real-actor/fur";
import type * as THREE from "three";

import { Clock } from "../clock";
import { fileUrl } from "../files";
import { Follower } from "../follower";
import type { Control } from "../messages";
import { type Opener, type ViewCommand, ViewerError } from "../session";
import { angleDirection } from "../stage";
import { ACTORS } from "./actor-casts";
import { angleChoices, applyAngle, meshFacts, preciseBox, range, requireStage, sizeFact, unknownControl } from "./common";
import { matchFurToPixels } from "./fur-pixels";

const SECONDS = 12;
const BOUND_SAMPLES = 4;

const strandsOf = (coats: readonly THREE.Object3D[]) =>
  coats.reduce((sum, coat) => sum + ((coat as THREE.Mesh).geometry as THREE.InstancedBufferGeometry).instanceCount, 0);

export const open: Opener = async (context) => {
  const stage = requireStage(context);
  const { uid, title } = context.record;
  const entry = ACTORS.find((actor) => uid === `animal:${actor.id}`);
  if (!entry) throw new ViewerError(`the viewer has no cast for "${title}"`);
  context.progress("prepare", 0, 0);
  const actor = await entry.cast({
    model: fileUrl(context.apiBase, uid, "model"),
    beside: (rel) => fileUrl(context.apiBase, uid, "model", rel),
  });
  if (context.signal.aborted) {
    actor.dispose();
    context.signal.throwIfAborted();
  }

  const autoplay = context.options.autoplay !== false;
  const clock = new Clock(SECONDS, autoplay);
  const follower = new Follower(stage, actor.root, null);
  const releaseFur = matchFurToPixels(stage);
  let action = Object.keys(entry.actions)[0]!;
  let angle = context.options.angle ?? "three-quarter";
  const poseAt = (time: number) => {
    setFurTime(time);
    actor.pose(action, time);
  };
  const pose = () => {
    poseAt(clock.time);
    stage.invalidateShadow();
  };
  const frame = () => stage.frameBox(follower.box, angleDirection(angle));
  const act = (next: string) => {
    action = next;
    clock.start(SECONDS, autoplay);
    follower.measure(
      Array.from({ length: BOUND_SAMPLES }, (_, i) => i * 0.37),
      poseAt,
    );
    pose();
    frame();
  };
  act(action);
  stage.content.add(actor.root);
  stage.setView({
    tick(seconds) {
      if (!clock.playing) return false;
      if (clock.advance(seconds)) context.changed();
      pose();
      context.ticked(clock.time, clock.playing);
      return clock.playing;
    },
  });
  const strands = strandsOf(actor.coats);
  const facts = [
    sizeFact(preciseBox(actor.root)),
    ...(strands > 0 ? [{ key: "hairs", value: strands.toLocaleString("en-US") }] : []),
    ...meshFacts(actor.root),
  ];

  return {
    snapshot() {
      const controls: Control[] = [
        {
          type: "choice",
          id: "action",
          label: "Action",
          value: action,
          options: Object.entries(entry.actions).map(([id, label]) => ({ id, label })),
        },
        range("exposure", "Exposure", stage.renderer.toneMappingExposure, 0.3, 2.5, 0.05),
      ];
      return { ...clock.playback(), angle, angles: angleChoices(), controls, facts };
    },
    command(command: ViewCommand) {
      if (clock.apply(command)) {
        pose();
        return;
      }
      const applied = applyAngle(command, stage, follower.box);
      if (applied) angle = applied;
      else if (command.type === "reset") frame();
      else if (command.type === "set") {
        if (command.id === "exposure") stage.renderer.toneMappingExposure = Number(command.value);
        else if (command.id === "action" && String(command.value) in entry.actions) act(String(command.value));
        else unknownControl(command.id);
      }
      stage.invalidate();
    },
    setTheme: () => {},
    setActive: (active) => active && stage.invalidate(),
    capture: () => stage.capture(),
    dispose() {
      stage.setView({});
      releaseFur();
      actor.root.removeFromParent();
      actor.dispose();
    },
  };
};
