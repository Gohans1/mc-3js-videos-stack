import { useEffect } from "react";

import { CATEGORY_TIER, type CategoryNavId, type TierId } from "../catalogMeta";
import { serializeSkyManifest } from "../engine/skyRig";
import { CATEGORIES, PRESETS, serializePresetsManifest } from "../presets";
import type {
  ActiveDomainId,
  AssetAnglePreset,
  CameraLabEngineApi,
  CameraLabState,
  DanceAnglePreset,
  GuideId,
  ParamKey,
  PresetId,
  ShotPreset,
  SkyPresetId,
  SkyState,
  ThemeMode,
  ViewMode,
} from "../types";
import { applyThemeAttribute } from "../urlState";

const VIEW_CYCLE: readonly ViewMode[] = ["cam", "split", "director"];
const DANCE_ANGLES: readonly DanceAnglePreset[] = ["front", "three-quarter", "side", "full"];
const ASSET_ANGLES: readonly AssetAnglePreset[] = ["three-quarter", "front", "side", "top"];

export const resolveCompareTarget = (
  preset: ShotPreset,
  currentCompareId: PresetId | null,
): PresetId => {
  if (preset.compareWith && preset.compareWith !== preset.id) return preset.compareWith;
  if (currentCompareId && currentCompareId !== preset.id) return currentCompareId;
  return preset.id === "eye-level" ? "low-angle" : "eye-level";
};

export interface CameraLabWindowBridge {
  setDomain: (domain: ActiveDomainId) => Promise<void>;
  listPresets: () => ReturnType<typeof serializePresetsManifest>;
  listSkyPresets: () => ReturnType<typeof serializeSkyManifest>;
  listDances: () => Promise<unknown>;
  listAssets: () => Promise<unknown>;
  getState: () => CameraLabState;
  setShot: (id: PresetId | (string & {})) => void;
  setDance: (id: string) => Promise<void>;
  setDanceAngle: (angle: DanceAnglePreset) => void;
  setAsset: (id: string) => Promise<void>;
  setAssetAngle: (angle: AssetAnglePreset) => void;
  setAssetCutaway: (cutaway: boolean) => void;
  resetStageView: () => void;
  setParam: (key: ParamKey, value: number) => void;
  seek: (t01: number) => void;
  setPlaying: (playing: boolean) => void;
  setLoop: (loop: boolean) => void;
  setViewMode: (mode: ViewMode) => void;
  setCompare: (enabled: boolean, presetBId?: PresetId | (string & {}) | null) => void;
  setGuides: (guides: readonly GuideId[]) => void;
  setTheme: (theme: ThemeMode) => void;
  setSkyState: (partial: Partial<SkyState>) => void;
  setSkyPreset: (preset: SkyPresetId) => void;
  setSunAzimuth: (deg: number) => void;
  setSunElevation: (deg: number) => void;
  setExposure: (ev: number) => void;
  resetSky: () => void;
  tapFocus: (ndcX: number, ndcY: number) => number | null;
  getTelemetry: () => ReturnType<CameraLabEngineApi["getTelemetry"]>;
  getDirectorPrompt: () => string;
  getStructuredSpec: () => ReturnType<CameraLabEngineApi["getStructuredSpec"]>;
  captureDataUrl: (mime?: string, quality?: number) => string;
  captureFrame: CameraLabEngineApi["captureFrame"];
  agent: unknown;
}

export const createWindowBridge = (
  api: CameraLabEngineApi,
  agent: unknown,
): CameraLabWindowBridge => ({
  setDomain: (domain) => api.setDomain(domain),
  listPresets: () => serializePresetsManifest(),
  listSkyPresets: () => serializeSkyManifest(),
  listDances: async () => {
    const mod = await import("../dances/catalog.generated");
    return {
      version: 1,
      defaultDanceId: mod.DEFAULT_DANCE_ID,
      count: mod.DANCE_CATALOG.length,
      dances: mod.DANCE_CATALOG,
    };
  },
  listAssets: async () => {
    const mod = await import("../assets/catalog");
    return mod.serializeAssetsManifest();
  },
  getState: () => api.getState(),
  setShot: (id) => api.selectPreset(id),
  setDance: (id) => api.selectDance(id),
  setDanceAngle: (angle) => api.setDanceAngle(angle),
  setAsset: (id) => api.selectAsset(id),
  setAssetAngle: (angle) => api.setAssetAngle(angle),
  setAssetCutaway: (cutaway) => api.setAssetCutaway(cutaway),
  resetStageView: () => api.resetStageView(),
  setParam: (key, val) => api.setParam(key, val),
  seek: (t01) => api.seek(t01),
  setPlaying: (p) => api.setPlaying(p),
  setLoop: (l) => api.setLoop(l),
  setViewMode: (m) => api.setViewMode(m),
  setCompare: (en, bId) => api.setCompare(en, bId),
  setGuides: (g) => api.setGuides(g),
  setTheme: (_th) => {
    applyThemeAttribute("dark", true);
    api.setTheme("dark");
  },
  setSkyState: (partial) => api.setSkyState(partial),
  setSkyPreset: (preset) => api.setSkyPreset(preset),
  setSunAzimuth: (deg) => api.setSunAzimuth(deg),
  setSunElevation: (deg) => api.setSunElevation(deg),
  setExposure: (ev) => api.setExposure(ev),
  resetSky: () => api.resetSky(),
  tapFocus: (x, y) => api.tapFocus(x, y),
  getTelemetry: () => api.getTelemetry(),
  getDirectorPrompt: () => api.getDirectorPrompt(),
  getStructuredSpec: () => api.getStructuredSpec(),
  captureDataUrl: (mime, quality) => api.captureDataUrl(mime, quality),
  captureFrame: (opts) => api.captureFrame(opts),
  agent,
});

export interface LabKeyTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

export interface LabKeyEventLike {
  key: string;
  code: string;
  timeStamp: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  target: EventTarget | LabKeyTargetLike | null;
  preventDefault: () => void;
}

export interface UseLabHotkeysOptions {
  getEngine: () => CameraLabEngineApi | null;
  activePreset: ShotPreset;
  visiblePresets: readonly ShotPreset[];
  visibleDanceIds?: readonly string[];
  visibleAssetIds?: readonly string[];
  tier: TierId;
  onSetTier: (tier: TierId) => void;
  onSetCategory: (cat: CategoryNavId) => void;
  onSetSubtopic: (sub: string) => void;
  onCopyPrompt: () => void;
  onToggleTheme: (light: boolean) => void;
}

const INTERACTIVE_SELECTOR =
  'button, a, [role="tab"], [role="radio"], [role="slider"], [role="tablist"], [role="radiogroup"]';

export function handleLabKeyDown(e: LabKeyEventLike, opts: UseLabHotkeysOptions): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return false;
  const target = e.target as LabKeyTargetLike | null;
  if (
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  ) {
    return false;
  }
  const inInteractive = Boolean(target?.closest?.(INTERACTIVE_SELECTOR));
  if (
    inInteractive &&
    (e.code === "Space" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowDown")
  ) {
    return false;
  }

  const api = opts.getEngine();
  if (!api) return false;
  const cur = api.getState();

  if (cur.domain !== "camera") {
    if (api.flightPress(e.code, e.timeStamp / 1000)) {
      e.preventDefault();
      return true;
    }
  }

  if (e.code === "Space") {
    e.preventDefault();
    api.setPlaying(!cur.playing);
    return true;
  }
  if (e.key === "ArrowLeft") {
    if (cur.domain === "assets") return false;
    e.preventDefault();
    api.seek(Math.max(0, cur.t - (e.shiftKey ? 0.1 : 0.03)));
    return true;
  }
  if (e.key === "ArrowRight") {
    if (cur.domain === "assets") return false;
    e.preventDefault();
    api.seek(Math.min(1, cur.t + (e.shiftKey ? 0.1 : 0.03)));
    return true;
  }
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const delta = e.key === "ArrowDown" ? 1 : -1;
    if (cur.domain === "dances") {
      const ids = opts.visibleDanceIds ?? [];
      if (ids.length === 0) return false;
      e.preventDefault();
      const idx = ids.indexOf(cur.danceId);
      const nextId = ids[(idx < 0 ? 0 : idx + delta + ids.length) % ids.length];
      if (nextId) void api.selectDance(nextId);
      return true;
    }
    if (cur.domain === "assets") {
      const ids = opts.visibleAssetIds ?? [];
      if (ids.length === 0) return false;
      e.preventDefault();
      const idx = ids.indexOf(cur.assetId);
      const nextId = ids[(idx < 0 ? 0 : idx + delta + ids.length) % ids.length];
      if (nextId) void api.selectAsset(nextId);
      return true;
    }
    e.preventDefault();
    const list = opts.visiblePresets.length > 0 ? opts.visiblePresets : PRESETS;
    const idx = list.findIndex((p) => p.id === cur.presetId);
    const nextPreset = list[(idx < 0 ? 0 : idx + delta + list.length) % list.length];
    if (nextPreset) {
      api.selectPreset(nextPreset.id);
      api.setPlaying(true);
    }
    return true;
  }
  if (e.key >= "1" && e.key <= "6") {
    const index = Number(e.key) - 1;
    if (cur.domain === "dances") {
      const angle = DANCE_ANGLES[index];
      if (!angle) return false;
      api.setDanceAngle(angle);
      return true;
    }
    if (cur.domain === "assets") {
      const angle = ASSET_ANGLES[index];
      if (!angle) return false;
      api.setAssetAngle(angle);
      return true;
    }
    const cat = CATEGORIES[index];
    if (cat) {
      opts.onSetCategory(cat.id);
      opts.onSetSubtopic("all");
      if (opts.tier !== "all" && CATEGORY_TIER[cat.id] !== opts.tier) opts.onSetTier("all");
      return true;
    }
    return false;
  }
  if (e.key === "0" && cur.domain === "camera") {
    opts.onSetCategory("all");
    opts.onSetSubtopic("all");
    return true;
  }
  if ((e.key === "v" || e.key === "V") && cur.domain === "camera") {
    const next = VIEW_CYCLE[(VIEW_CYCLE.indexOf(cur.viewMode) + 1) % VIEW_CYCLE.length] ?? "split";
    if (cur.compareEnabled) api.setCompare(false);
    api.setViewMode(next);
    return true;
  }
  if ((e.key === "c" || e.key === "C") && cur.domain === "camera") {
    api.setCompare(
      !cur.compareEnabled,
      resolveCompareTarget(opts.activePreset, cur.compareId),
    );
    return true;
  }
  if ((e.key === "g" || e.key === "G") && cur.domain === "camera") {
    api.setGuides(cur.guides.length > 0 ? [] : opts.activePreset.guides);
    return true;
  }
  if (e.key === "r" || e.key === "R") {
    if (cur.domain === "camera") {
      api.resetParams();
    } else {
      api.resetStageView();
    }
    return true;
  }
  if (e.key === "y" || e.key === "Y") {
    opts.onCopyPrompt();
    return true;
  }
  return false;
}

export function useLabHotkeys(opts: UseLabHotkeysOptions) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      handleLabKeyDown(e, opts);
    };
    const onKeyUp = (e: KeyboardEvent) => opts.getEngine()?.flightRelease(e.code);
    const onBlur = () => opts.getEngine()?.flightClear();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [opts]);
}
