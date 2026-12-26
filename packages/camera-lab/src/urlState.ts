import { isActiveDomainId } from "./domains/registry";
import {
  clampExposure,
  clampSunElevation,
  isSkyPresetId,
  normalizeSunAzimuth,
} from "./engine/skyRig";
import { PARAM_DEFS, PRESET_BY_ID } from "./presets";
import {
  type ActiveDomainId,
  type AssetAnglePreset,
  type CameraLabEngineApi,
  type CameraLabState,
  DEFAULT_ASSET_ANGLE,
  DEFAULT_ASSET_ID,
  DEFAULT_DANCE_ANGLE,
  DEFAULT_PRESET_ID,
  DEFAULT_SKY_PRESET,
  DEFAULT_VIEW_MODE,
  type DanceAnglePreset,
  type GuideId,
  type ParamKey,
  type PresetId,
  SKY_PRESETS,
  type ThemeMode,
  type ViewMode,
} from "./types";

const VALID_GUIDES = new Set<GuideId>(["thirds", "center", "horizon", "safe"]);
const VALID_VIEWS = new Set<ViewMode>(["cam", "split", "director"]);
const VALID_DANCE_ANGLES = new Set<DanceAnglePreset>(["front", "three-quarter", "side", "full"]);
const VALID_ASSET_ANGLES = new Set<AssetAnglePreset>(["three-quarter", "front", "side", "top"]);
const SLUG_RE = /^[a-z0-9-]+$/;

const HASH_PARAM_KEYS: Record<string, ParamKey> = {
  fov: "fov",
  dist: "distance",
  distance: "distance",
  h: "height",
  height: "height",
  roll: "roll",
  speed: "speed",
  focus: "focusDist",
  focusDist: "focusDist",
  fstop: "aperture",
  aperture: "aperture",
  shake: "shake",
  range: "intensity",
  intensity: "intensity",
};

const PARAM_HASH_NAMES: Record<ParamKey, string> = {
  fov: "fov",
  distance: "dist",
  height: "h",
  roll: "roll",
  speed: "speed",
  focusDist: "focus",
  aperture: "fstop",
  shake: "shake",
  intensity: "range",
};

const isPresetId = (value: string): value is PresetId =>
  Object.prototype.hasOwnProperty.call(PRESET_BY_ID, value);

const normalizeAngleAlias = (raw: string): string =>
  raw === "3q" || raw === "3/4" ? "three-quarter" : raw;

export const parseUrlHash = (rawHash: string): Partial<CameraLabState> => {
  const cleaned = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
  if (!cleaned.trim()) return {};
  const sp = new URLSearchParams(cleaned);
  const out: Partial<CameraLabState> = {};

  const domainRaw = sp.get("domain");
  const danceRaw = sp.get("dance");
  const assetRaw = sp.get("asset");

  let resolvedDomain: ActiveDomainId | undefined;
  if (domainRaw && isActiveDomainId(domainRaw)) {
    resolvedDomain = domainRaw;
  } else if (danceRaw && SLUG_RE.test(danceRaw)) {
    resolvedDomain = "dances";
  } else if (assetRaw && SLUG_RE.test(assetRaw)) {
    resolvedDomain = "assets";
  }
  if (resolvedDomain) {
    out.domain = resolvedDomain;
  }

  const shot = sp.get("shot");
  if (shot && isPresetId(shot)) {
    out.presetId = shot;
  }

  if (danceRaw && SLUG_RE.test(danceRaw)) {
    out.danceId = danceRaw;
  }

  if (assetRaw && SLUG_RE.test(assetRaw)) {
    out.assetId = assetRaw;
  }

  const angleRaw = sp.get("angle");
  if (angleRaw) {
    const normalized = normalizeAngleAlias(angleRaw);
    if (resolvedDomain === "assets") {
      if (VALID_ASSET_ANGLES.has(normalized as AssetAnglePreset)) {
        out.assetAngle = normalized as AssetAnglePreset;
      }
    } else if (resolvedDomain === "dances") {
      if (VALID_DANCE_ANGLES.has(normalized as DanceAnglePreset)) {
        out.danceAngle = normalized as DanceAnglePreset;
      }
    } else {
      if (VALID_DANCE_ANGLES.has(normalized as DanceAnglePreset)) {
        out.danceAngle = normalized as DanceAnglePreset;
      }
      if (VALID_ASSET_ANGLES.has(normalized as AssetAnglePreset)) {
        out.assetAngle = normalized as AssetAnglePreset;
      }
    }
  }

  const cutawayRaw = sp.get("cutaway");
  if (cutawayRaw === "0" || cutawayRaw === "false") {
    out.assetCutaway = false;
  } else if (cutawayRaw === "1" || cutawayRaw === "true") {
    out.assetCutaway = true;
  }

  const tRaw = sp.get("t");
  if (tRaw !== null) {
    const t = Number(tRaw);
    if (Number.isFinite(t)) {
      out.t = Math.min(1, Math.max(0, t));
    }
  }

  const rateRaw = sp.get("rate");
  if (rateRaw !== null) {
    const rate = Number(rateRaw);
    if (Number.isFinite(rate) && rate >= 0.1 && rate <= 4) {
      out.playbackRate = rate;
    }
  }

  const view = sp.get("view");
  if (view && VALID_VIEWS.has(view as ViewMode)) {
    out.viewMode = view as ViewMode;
  }

  const ab = sp.get("ab");
  if (ab && isPresetId(ab)) {
    out.compareEnabled = true;
    out.compareId = ab;
  }

  const loopRaw = sp.get("loop");
  if (loopRaw === "0" || loopRaw === "false") {
    out.loop = false;
  } else if (loopRaw === "1" || loopRaw === "true") {
    out.loop = true;
  }

  const guidesRaw = sp.get("guides");
  if (guidesRaw !== null) {
    out.guides = guidesRaw
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is GuideId => VALID_GUIDES.has(s as GuideId));
  }

  const skyRaw = sp.get("sky");
  if (skyRaw && isSkyPresetId(skyRaw)) {
    out.skyPreset = skyRaw;
  }

  const azRaw = sp.get("az");
  if (azRaw !== null && azRaw.trim() !== "") {
    const az = Number(azRaw);
    if (Number.isFinite(az)) {
      out.sunAzimuth = normalizeSunAzimuth(az);
    }
  }

  const elRaw = sp.get("el");
  if (elRaw !== null && elRaw.trim() !== "") {
    const el = Number(elRaw);
    if (Number.isFinite(el)) {
      out.sunElevation = clampSunElevation(el);
    }
  }

  const expRaw = sp.get("exp");
  if (expRaw !== null && expRaw.trim() !== "") {
    const exp = Number(expRaw);
    if (Number.isFinite(exp)) {
      out.exposure = clampExposure(exp);
    }
  }

  const paramOverrides: Partial<Record<ParamKey, number>> = {};
  let hasParams = false;
  for (const [key, paramKey] of Object.entries(HASH_PARAM_KEYS)) {
    const valRaw = sp.get(key);
    if (valRaw === null) continue;
    const val = Number(valRaw);
    if (Number.isFinite(val)) {
      const def = PARAM_DEFS[paramKey];
      paramOverrides[paramKey] = Math.min(def.max, Math.max(def.min, val));
      hasParams = true;
    }
  }
  if (hasParams) {
    out.params = paramOverrides as CameraLabState["params"];
  }

  return out;
};

const appendSkyParams = (sp: URLSearchParams, state: CameraLabState): void => {
  const presetId = isSkyPresetId(state.skyPreset) ? state.skyPreset : DEFAULT_SKY_PRESET;
  const preset = SKY_PRESETS[presetId];
  if (presetId !== DEFAULT_SKY_PRESET) {
    sp.set("sky", presetId);
  }
  if (Math.abs(state.sunAzimuth - preset.sunAzimuth) > 0.1) {
    sp.set("az", String(Math.round(state.sunAzimuth)));
  }
  if (Math.abs(state.sunElevation - preset.sunElevation) > 0.1) {
    sp.set("el", String(Math.round(state.sunElevation)));
  }
  if (Math.abs(state.exposure - preset.exposure) > 0.005) {
    sp.set("exp", state.exposure.toFixed(2));
  }
};

export const serializeUrlHash = (state: CameraLabState): string => {
  const sp = new URLSearchParams();
  if (state.domain === "dances") {
    sp.set("domain", "dances");
    sp.set("dance", state.danceId || "default");
    sp.set("t", state.t.toFixed(2));
    if (state.danceAngle !== DEFAULT_DANCE_ANGLE) {
      sp.set("angle", state.danceAngle);
    }
    if (Math.abs(state.playbackRate - 1) > 1e-3) {
      sp.set("rate", String(state.playbackRate));
    }
    if (!state.loop) {
      sp.set("loop", "0");
    }
    appendSkyParams(sp, state);
    return `#${sp.toString()}`;
  }

  if (state.domain === "assets") {
    sp.set("domain", "assets");
    sp.set("asset", state.assetId || DEFAULT_ASSET_ID);
    if (state.assetAngle !== DEFAULT_ASSET_ANGLE) {
      sp.set("angle", state.assetAngle);
    }
    if (!state.assetCutaway) {
      sp.set("cutaway", "0");
    }
    appendSkyParams(sp, state);
    return `#${sp.toString()}`;
  }

  if (state.domain === "worlds") {
    sp.set("domain", "worlds");
    return `#${sp.toString()}`;
  }

  sp.set("shot", state.presetId);
  sp.set("t", state.t.toFixed(2));
  if (state.viewMode !== DEFAULT_VIEW_MODE) {
    sp.set("view", state.viewMode);
  }
  if (state.compareEnabled && state.compareId) {
    sp.set("ab", state.compareId);
  }
  if (!state.loop) {
    sp.set("loop", "0");
  }
  const preset = PRESET_BY_ID[state.presetId];
  for (const key of preset.controls) {
    const def = PARAM_DEFS[key];
    const base = preset.defaults[key] ?? def.defaultValue;
    const current = state.params[key];
    if (Math.abs(current - base) > 1e-4) {
      sp.set(PARAM_HASH_NAMES[key], current.toFixed(def.precision));
    }
  }
  const presetGuides = preset.guides.join(",");
  const currentGuides = state.guides.join(",");
  if (currentGuides !== presetGuides) {
    sp.set("guides", currentGuides);
  }
  appendSkyParams(sp, state);
  return `#${sp.toString()}`;
};

let hashDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingHashState: CameraLabState | null = null;

export const writeUrlHash = (state: CameraLabState): void => {
  if (hashDebounceTimer !== null) {
    clearTimeout(hashDebounceTimer);
    hashDebounceTimer = null;
  }
  pendingHashState = null;
  if (typeof window === "undefined" || typeof history === "undefined") return;
  const next = serializeUrlHash(state);
  if (window.location.hash !== next) {
    history.replaceState(null, "", next);
  }
};

export const scheduleWriteUrlHash = (state: CameraLabState, delayMs = 120): void => {
  pendingHashState = state;
  if (hashDebounceTimer !== null) {
    clearTimeout(hashDebounceTimer);
  }
  hashDebounceTimer = setTimeout(() => {
    hashDebounceTimer = null;
    const latest = pendingHashState;
    pendingHashState = null;
    if (latest) writeUrlHash(latest);
  }, delayMs);
};

export const flushWriteUrlHash = (): void => {
  if (hashDebounceTimer !== null) {
    clearTimeout(hashDebounceTimer);
    hashDebounceTimer = null;
  }
  if (pendingHashState) {
    const latest = pendingHashState;
    pendingHashState = null;
    writeUrlHash(latest);
  }
};

export const applyParsedHashState = async (
  api: CameraLabEngineApi,
  rawHash: string,
): Promise<void> => {
  const next = parseUrlHash(rawHash);
  applyThemeAttribute("dark", true);
  api.setTheme("dark");
  api.setSkyState({
    skyPreset: next.skyPreset ?? DEFAULT_SKY_PRESET,
    sunAzimuth: next.sunAzimuth,
    sunElevation: next.sunElevation,
    exposure: next.exposure,
  });

  const targetDomain: ActiveDomainId = next.domain ?? "camera";
  const cur = api.getState();

  if (targetDomain === "dances") {
    const targetDance = next.danceId ?? "default";
    if (cur.domain !== "dances" || targetDance !== cur.danceId) {
      await api.selectDance(targetDance);
    }
    api.setDanceAngle(next.danceAngle ?? DEFAULT_DANCE_ANGLE);
    if (typeof next.t === "number") api.seek(next.t);
  } else if (targetDomain === "assets") {
    const targetAsset = next.assetId ?? DEFAULT_ASSET_ID;
    if (cur.domain !== "assets" || targetAsset !== cur.assetId) {
      await api.selectAsset(targetAsset);
    }
    api.setAssetAngle(next.assetAngle ?? DEFAULT_ASSET_ANGLE);
    api.setAssetCutaway(next.assetCutaway ?? true);
  } else if (targetDomain === "worlds") {
    if (cur.domain !== "worlds") {
      await api.setDomain("worlds");
    }
  } else {
    if (cur.domain !== "camera") {
      await api.setDomain("camera");
    }
    api.selectPreset(next.presetId ?? DEFAULT_PRESET_ID);
    api.setViewMode(next.viewMode ?? DEFAULT_VIEW_MODE);
    api.setCompare(Boolean(next.compareEnabled), next.compareId ?? null);
    if (next.guides) {
      api.setGuides(next.guides);
    }
    if (next.params) {
      for (const [k, v] of Object.entries(next.params)) {
        if (typeof v === "number") api.setParam(k as ParamKey, v);
      }
    }
    if (typeof next.t === "number") api.seek(next.t);
  }

  api.setLoop(next.loop ?? true);
  api.setPlaybackRate(next.playbackRate ?? 1);
};

export const applyThemeAttribute = (_theme: ThemeMode, suppressTransition = false): void => {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (suppressTransition) {
    root.dataset.themeSwitching = "true";
  }
  root.dataset.theme = "dark";
  root.style.colorScheme = "dark";
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", "#100F0F");
  }
  if (suppressTransition && typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        delete root.dataset.themeSwitching;
      });
    });
  }
};
