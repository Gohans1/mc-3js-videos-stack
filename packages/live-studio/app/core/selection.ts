import type { GradeTarget } from "../camera/adjust";
import type { KeyRef } from "../keys/slice";
import type { ClipRef } from "../sound/slice";
import type { StudioState } from "./store";

export type Side = StudioState["side"];

export interface SelectionFields {
  freezePick: number | null;
  layerPicks: string[];
  camKey: number | null;
  camPicks: number[];
  shotPick: number | null;
  shotPicks: number[];
  clips: ClipRef[];
  clip: ClipRef | null;
  keyPicks: KeyRef[];
  textPicks: number[];
  object: string | null;
}

export type SelectionPatch = Partial<SelectionFields & { side: Side }>;

export type SelectionAction =
  | { kind: "none" }
  | { kind: "camKey"; index: number | null }
  | { kind: "camKeys"; indices: number[]; shots?: number[] }
  | { kind: "shot"; index: number | null; side?: Side }
  | { kind: "clearShots" }
  | { kind: "freeze"; index: number | null }
  | { kind: "layers"; ids: string[] }
  | { kind: "adjustTarget"; target: GradeTarget }
  | { kind: "clips"; clips: ClipRef[] }
  | { kind: "keys"; refs: KeyRef[]; ownObject: string | null; side?: Side }
  | { kind: "text"; indices: number[] }
  | { kind: "object"; name: string | null }
  | {
      kind: "across";
      layers: string[];
      text: number[];
      shots: number[];
      cam: number[];
      keys: KeyRef[];
      clips: ClipRef[];
    };

export const CLEAR_PICKS: SelectionFields = {
  freezePick: null,
  layerPicks: [],
  camKey: null,
  camPicks: [],
  shotPick: null,
  shotPicks: [],
  clips: [],
  clip: null,
  keyPicks: [],
  textPicks: [],
  object: null,
};

export const hasAnySelection = (s: SelectionFields): boolean =>
  s.freezePick !== null ||
  s.layerPicks.length > 0 ||
  s.camKey !== null ||
  s.camPicks.length > 0 ||
  s.shotPick !== null ||
  s.shotPicks.length > 0 ||
  s.clips.length > 0 ||
  s.clip !== null ||
  s.keyPicks.length > 0 ||
  s.textPicks.length > 0 ||
  s.object !== null;

export const cameraSelection = (indices: number[]) => ({
  camKey: indices.length === 1 ? indices[0] : null,
  camPicks: indices.length > 1 ? indices : [],
});

export const toggleShotPick = (current: readonly number[], shot: number): number[] => {
  const unique = [...new Set(current)];
  return unique.includes(shot)
    ? unique.filter((s) => s !== shot).sort((a, b) => a - b)
    : [...unique, shot].sort((a, b) => a - b);
};

export const transitionSelection = (action: SelectionAction, currentSide: Side): SelectionPatch => {
  switch (action.kind) {
    case "none":
      return currentSide === "transition" ? { ...CLEAR_PICKS, side: "cam" } : { ...CLEAR_PICKS };
    case "camKey":
      return action.index === null
        ? { camKey: null, camPicks: [] }
        : { ...CLEAR_PICKS, camKey: action.index, side: "speed" };
    case "camKeys":
      if (!action.indices.length && !action.shots?.length)
        return { camKey: null, camPicks: [], shotPicks: [] };
      return {
        ...CLEAR_PICKS,
        ...cameraSelection(action.indices),
        shotPicks: action.shots ?? [],
        side: "speed",
      };
    case "shot":
      return action.index === null
        ? {
            shotPick: null,
            shotPicks: [],
            ...(currentSide === "transition" ? { side: "cam" as const } : {}),
          }
        : {
            ...CLEAR_PICKS,
            shotPick: action.index,
            side: action.side ?? "speed",
          };
    case "clearShots":
      return {
        shotPick: null,
        shotPicks: [],
        camKey: null,
        camPicks: [],
        ...(currentSide === "transition" ? { side: "cam" as const } : {}),
      };
    case "freeze":
      return action.index === null
        ? { freezePick: null }
        : { ...CLEAR_PICKS, freezePick: action.index, side: "speed" };
    case "layers":
      return action.ids.length
        ? { ...CLEAR_PICKS, layerPicks: action.ids, side: "speed" }
        : { layerPicks: [] };
    case "adjustTarget":
      return typeof action.target === "string"
        ? { ...CLEAR_PICKS, layerPicks: [action.target], side: "adjust" }
        : { ...CLEAR_PICKS, shotPick: action.target, side: "adjust" };
    case "clips":
      return action.clips.length
        ? {
            ...CLEAR_PICKS,
            clips: action.clips,
            clip: action.clips.length === 1 ? action.clips[0] : null,
            side: "audioSpeed",
          }
        : { clips: [], clip: null };
    case "keys":
      return action.refs.length
        ? {
            ...CLEAR_PICKS,
            keyPicks: action.refs,
            object: action.ownObject,
            side: action.side ?? "speed",
          }
        : { keyPicks: [], object: null };
    case "text":
      return action.indices.length
        ? {
            ...CLEAR_PICKS,
            textPicks: action.indices,
            side: "speed",
          }
        : { textPicks: [] };
    case "object":
      return action.name !== null
        ? { ...CLEAR_PICKS, object: action.name, side: "speed" }
        : { object: null };
    case "across": {
      const hasItems =
        action.layers.length > 0 ||
        action.text.length > 0 ||
        action.shots.length > 0 ||
        action.cam.length > 0 ||
        action.keys.length > 0 ||
        action.clips.length > 0;
      const audioOnly =
        action.clips.length > 0 &&
        !action.shots.length &&
        !action.cam.length &&
        !action.layers.length &&
        !action.text.length &&
        !action.keys.length;
      const nextSide: Side | undefined = hasItems
        ? audioOnly
          ? "audioSpeed"
          : "speed"
        : currentSide === "transition"
          ? "cam"
          : undefined;
      return {
        ...CLEAR_PICKS,
        layerPicks: action.layers,
        textPicks: action.text,
        shotPicks: action.shots,
        ...cameraSelection(action.cam),
        keyPicks: action.keys,
        clips: action.clips,
        clip: action.clips.length === 1 ? action.clips[0] : null,
        ...(nextSide ? { side: nextSide } : {}),
      };
    }
  }
};

export const pruneShotSelection = (
  state: { shotPick: number | null; shotPicks: number[]; side: Side },
  shotCount: number,
): SelectionPatch => {
  const patch: SelectionPatch = {};
  const dropPick = state.shotPick !== null && (state.shotPick < 0 || state.shotPick >= shotCount);
  if (dropPick) patch.shotPick = null;
  const livePicks = state.shotPicks.filter((i) => i >= 0 && i < shotCount);
  if (livePicks.length !== state.shotPicks.length) patch.shotPicks = livePicks;
  if (state.side === "transition" && (dropPick || state.shotPick === null || state.shotPick <= 0)) {
    patch.side = "cam";
  }
  return patch;
};

export const pruneFreezeSelection = (
  freezePick: number | null,
  freezes: readonly { blank?: boolean }[],
): SelectionPatch =>
  freezePick !== null && (!freezes[freezePick] || freezes[freezePick].blank)
    ? { freezePick: null }
    : {};

export type DetailsGroup =
  | "across"
  | "adjustment"
  | "sound"
  | "text"
  | "objects"
  | "keys"
  | "cam"
  | "transition"
  | "openfilm";

export const resolveExplicitDetailsGroup = (
  s: Pick<
    StudioState,
    | "side"
    | "layerPicks"
    | "clips"
    | "textPicks"
    | "object"
    | "keyPicks"
    | "shotPick"
    | "shotPicks"
    | "camKey"
    | "camPicks"
    | "freezePick"
  >,
): DetailsGroup | null => {
  if (s.side === "openfilm") return "openfilm";
  if (s.side === "transition") return "transition";
  const hasAdj = s.layerPicks.length > 0;
  const hasSound = s.clips.length > 0;
  const hasText = s.textPicks.length > 0;
  const hasObjOrKeys = Boolean(s.object) || s.keyPicks.length > 0;
  const hasCam =
    s.shotPick !== null ||
    s.shotPicks.length > 0 ||
    s.camKey !== null ||
    s.camPicks.length > 0 ||
    s.freezePick !== null;
  const bucketCount =
    (hasAdj ? 1 : 0) +
    (hasSound ? 1 : 0) +
    (hasText ? 1 : 0) +
    (hasObjOrKeys ? 1 : 0) +
    (hasCam ? 1 : 0);
  if (bucketCount >= 2) return "across";
  if (hasAdj) return "adjustment";
  if (hasSound) return "sound";
  if (hasText) return "text";
  if (s.object) return "objects";
  if (s.keyPicks.length) return "keys";
  if (hasCam) return "cam";
  return null;
};

export const resolveDetailsGroup = (
  s: Pick<
    StudioState,
    | "side"
    | "layerPicks"
    | "clips"
    | "textPicks"
    | "object"
    | "keyPicks"
    | "shotPick"
    | "shotPicks"
    | "camKey"
    | "camPicks"
    | "freezePick"
  >,
  hasOpenFilmSelection: boolean,
): DetailsGroup => resolveExplicitDetailsGroup(s) ?? (hasOpenFilmSelection ? "openfilm" : "cam");

export const resolveDetailsDefaultTab = (
  group: DetailsGroup,
  cam: boolean,
  lights: boolean,
): Side => {
  if (group === "sound") return "audioSpeed";
  if (group === "cam") return cam ? "speed" : lights ? "light" : "cam";
  if (group === "transition") return "transition";
  return "speed";
};

export const resolveNarrowTab = (side: Side, group: DetailsGroup): Side => {
  if (side === "speed") {
    switch (group) {
      case "text":
        return "text";
      case "objects":
        return "objects";
      case "keys":
        return "keys";
      case "openfilm":
        return "openfilm";
      case "sound":
        return "sound";
      case "transition":
        return "transition";
      default:
        return "cam";
    }
  }
  if (side === "light" || side === "anim" || side === "adjust") return "cam";
  if (side === "textAnim") return "text";
  if (side === "voiceChanger" || side === "audioSpeed") return "sound";
  return side;
};
