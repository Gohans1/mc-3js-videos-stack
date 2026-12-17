import { removeCamKeys, removeKey, splitShot, splitShotWith } from "../camera/cam";
import { layerItems, removeLayers, splitLayers, trimLayers } from "../camera/layers";
import { setTransition, transitionOf } from "../camera/transitions";
import { together } from "../core/doc";
import { engine } from "../core/engine";
import { S } from "../core/state";
import { get, say } from "../core/store";
import { SAME } from "../core/time";
import { removeKeys } from "../keys/keys";
import {
  allClips,
  audioClipCrosses,
  locked,
  removeClips,
  setClips,
  span,
  splitClips,
  trimClips,
} from "../sound/sound";
import { items as textItems, removeTexts, splitTexts, trimTexts } from "../text/text";
import { removeFreeze, removeShotsTime, removeShotTime } from "./timing";

export const canSplit = () =>
  get().layerPicks.length > 0 ||
  get().textPicks.length > 0 ||
  get().clips.length > 0 ||
  (get().cam && get().shots && !get().cameraTrackLocked);
export const splitHere = () => {
  const { layerPicks, textPicks, clips } = get();
  if (layerPicks.length || textPicks.length || clips.length)
    together(() => {
      if (layerPicks.length) splitLayers(layerPicks);
      if (textPicks.length) splitTexts(textPicks);
      if (clips.length) splitClips(clips);
    });
  else if (get().cam && get().shots) splitShot();
  else say("Pick a sound clip to split it at the playhead");
};
export const splitAll = () => {
  const hasHit = allClips().some((c) => audioClipCrosses(c, S.t));
  const hasLayers = layerItems().length > 0;
  const hasTexts = textItems.length > 0;
  const shot = get().cam && get().shots && !get().cameraTrackLocked;
  if (!hasHit && !shot && !hasLayers && !hasTexts) {
    say("Nothing to split at the playhead");
    return;
  }
  const splitOthers = () => {
    const layers = layerItems().map((it) => it.id);
    const texts = textItems.map((_, i) => i);
    const hit = allClips().filter((c) => audioClipCrosses(c, S.t));
    if (layers.length) splitLayers(layers);
    if (texts.length) splitTexts(texts);
    if (hit.length) splitClips(hit);
  };
  if (shot) return splitShotWith(splitOthers);
  together(splitOthers);
};
export const selectSide = (d: -1 | 1) => {
  const cs = allClips().filter((c) => {
    const [a, b] = span(c);
    return !locked(c) && (d < 0 ? a < S.t - SAME : b > S.t + SAME);
  });
  setClips(cs);
  say(
    cs.length
      ? `${cs.length} clip${cs.length > 1 ? "s" : ""} ${d < 0 ? "left" : "right"} of the playhead selected`
      : `No sound clips ${d < 0 ? "left" : "right"} of the playhead`,
  );
};

export const canDelete = () => {
  const s = get();
  return (
    (!s.cameraTrackLocked && s.freezePick !== null) ||
    s.layerPicks.length > 0 ||
    s.textPicks.length > 0 ||
    s.clips.length > 0 ||
    (!s.cameraTrackLocked && (s.camKey !== null || s.camPicks.length > 0)) ||
    s.keyPicks.length > 0 ||
    s.object !== null ||
    (!s.cameraTrackLocked && s.timing && (s.shotPick !== null || s.shotPicks.length > 0)) ||
    (!s.cameraTrackLocked && s.side === "transition" && s.shotPick !== null && !!transitionOf(s.shotPick))
  );
};
export const deleteSelected = () => {
  const cameraLocked = get().cameraTrackLocked;
  if (!cameraLocked && get().freezePick !== null) {
    removeFreeze(get().freezePick!);
    return;
  }
  const {
    layerPicks,
    clips,
    camKey,
    camPicks,
    keyPicks,
    object,
    textPicks,
    side,
    shotPick,
    shotPicks,
  } = get();
  if (!cameraLocked && side === "transition" && shotPick !== null && transitionOf(shotPick)) {
    setTransition(shotPick, null);
    return;
  }
  if (!cameraLocked && get().timing && shotPick !== null) {
    removeShotTime(shotPick);
    return;
  }
  if (
    !shotPicks.length &&
    !layerPicks.length &&
    !clips.length &&
    camKey === null &&
    !camPicks.length &&
    !keyPicks.length &&
    !textPicks.length
  ) {
    if (object) engine.removeObject(object);
    return;
  }
  together(() => {
    if (layerPicks.length) removeLayers(layerPicks);
    if (clips.length) removeClips(clips);
    if (!cameraLocked && (!get().timing || !shotPicks.length)) {
      if (camKey !== null) removeKey(camKey);
      else if (camPicks.length) removeCamKeys(camPicks);
    }
    if (keyPicks.length) removeKeys(keyPicks);
    if (textPicks.length) removeTexts(textPicks);
    if (!cameraLocked && get().timing && shotPicks.length) removeShotsTime(shotPicks);
  });
};

export const trimSelected = (side: "left" | "right") =>
  together(() => {
    const s = get();
    if (!s.cameraTrackLocked && s.timing && s.shotPick !== null) {
      removeShotTime(s.shotPick, side);
      return;
    }
    if (s.layerPicks.length) trimLayers(s.layerPicks, side);
    if (s.textPicks.length) trimTexts(s.textPicks, side);
    if (s.clips.length) trimClips(s.clips, side);
  });
