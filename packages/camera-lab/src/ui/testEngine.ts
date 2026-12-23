import { createFlight } from "film-stage/flight";

import { ASSET_BY_ID } from "../assets/catalog";
import {
  clampExposure,
  clampSunElevation,
  defaultSkyStateForPreset,
  isSkyPresetId,
  normalizeSunAzimuth,
} from "../engine/skyRig";
import { PRESET_BY_ID, resolveParams } from "../presets";
import {
  type ActiveDomainId,
  type CameraLabEngineApi,
  type CameraLabState,
  DEFAULT_ASSET_ANGLE,
  DEFAULT_ASSET_ID,
  DEFAULT_DANCE_ANGLE,
  DEFAULT_PRESET_ID,
  DEFAULT_VIEW_MODE,
  type ParamKey,
  type PresetId,
  type StructuredShotSpec,
} from "../types";

type TestEngine = CameraLabEngineApi & {
  getResetCount: () => number;
  isFlying: () => boolean;
};

export const createTestEngine = (): TestEngine => {
  const initialPreset = PRESET_BY_ID[DEFAULT_PRESET_ID];
  const initialSky = defaultSkyStateForPreset();
  const state: CameraLabState = {
    domain: "camera",
    presetId: initialPreset.id,
    compareEnabled: false,
    compareId: initialPreset.compareWith ?? null,
    playing: true,
    loop: true,
    playbackRate: 1,
    t: 0.25,
    viewMode: DEFAULT_VIEW_MODE,
    guides: initialPreset.guides,
    theme: "dark",
    params: resolveParams(initialPreset),
    danceId: "default",
    danceAngle: DEFAULT_DANCE_ANGLE,
    danceLoading: false,
    assetId: DEFAULT_ASSET_ID,
    assetAngle: DEFAULT_ASSET_ANGLE,
    assetCutaway: true,
    assetLoading: false,
    flySpeed: 10.89,
    moveMode: "creative",
    skyPreset: initialSky.skyPreset,
    sunAzimuth: initialSky.sunAzimuth,
    sunElevation: initialSky.sunElevation,
    exposure: initialSky.exposure,
  };
  let resetCalls = 0;
  const flight = createFlight();

  const api: TestEngine = {
    getResetCount: () => resetCalls,
    isFlying: () => flight.flying(),
    setDomain: async (domain: ActiveDomainId) => {
      state.domain = domain;
    },
    selectPreset: (id) => {
      const preset = PRESET_BY_ID[id as PresetId];
      if (!preset) return;
      state.presetId = preset.id;
      state.compareId = preset.compareWith ?? null;
      state.guides = preset.guides;
      state.params = resolveParams(preset);
    },
    selectDance: async (id) => {
      state.domain = "dances";
      state.danceId = id;
    },
    setDanceAngle: (angle) => {
      state.danceAngle = angle;
    },
    prefetchDance: () => {},
    selectAsset: async (id) => {
      state.domain = "assets";
      state.assetId = id;
    },
    prefetchAsset: () => {},
    setAssetAngle: (angle) => {
      state.assetAngle = angle;
    },
    setAssetCutaway: (cutaway) => {
      state.assetCutaway = cutaway;
    },
    resetStageView: () => {
      resetCalls += 1;
    },
    warmUp: async () => {},
    flightPress: (code, atSec) => state.domain !== "camera" && flight.press(code, atSec),
    flightRelease: (code) => flight.release(code),
    setFlySpeed: (mps) => {
      state.flySpeed = mps;
    },
    setMoveMode: (mode) => {
      state.moveMode = mode;
    },
    flightClear: () => flight.clear(),
    seek: (t01) => {
      state.t = Math.min(1, Math.max(0, t01));
    },
    setPlaying: (playing) => {
      state.playing = playing;
    },
    setLoop: (loop) => {
      state.loop = loop;
    },
    setPlaybackRate: (rate) => {
      state.playbackRate = rate;
    },
    setParam: (key: ParamKey, value: number) => {
      state.params[key] = value;
    },
    resetParams: () => {
      state.params = resolveParams(PRESET_BY_ID[state.presetId]);
    },
    setViewMode: (mode) => {
      state.viewMode = mode;
    },
    setCompare: (enabled, presetBId) => {
      state.compareEnabled = enabled;
      if (presetBId !== undefined) {
        state.compareId = presetBId ? (presetBId as PresetId) : null;
      }
    },
    setGuides: (guides) => {
      state.guides = [...guides];
    },
    setTheme: (_theme) => {
      state.theme = "dark";
    },
    setSkyState: (partial) => {
      if (!partial || typeof partial !== "object") return;
      const base =
        partial.skyPreset !== undefined && isSkyPresetId(partial.skyPreset)
          ? defaultSkyStateForPreset(partial.skyPreset)
          : {
              skyPreset: state.skyPreset,
              sunAzimuth: state.sunAzimuth,
              sunElevation: state.sunElevation,
              exposure: state.exposure,
            };
      state.skyPreset = base.skyPreset;
      state.sunAzimuth =
        typeof partial.sunAzimuth === "number" && Number.isFinite(partial.sunAzimuth)
          ? normalizeSunAzimuth(partial.sunAzimuth)
          : base.sunAzimuth;
      state.sunElevation =
        typeof partial.sunElevation === "number" && Number.isFinite(partial.sunElevation)
          ? clampSunElevation(partial.sunElevation)
          : base.sunElevation;
      state.exposure =
        typeof partial.exposure === "number" && Number.isFinite(partial.exposure)
          ? clampExposure(partial.exposure)
          : base.exposure;
    },
    setSkyPreset: (preset) => {
      if (!isSkyPresetId(preset)) return;
      const next = defaultSkyStateForPreset(preset);
      state.skyPreset = next.skyPreset;
      state.sunAzimuth = next.sunAzimuth;
      state.sunElevation = next.sunElevation;
      state.exposure = next.exposure;
    },
    setSunAzimuth: (deg) => {
      if (!Number.isFinite(deg)) return;
      state.sunAzimuth = normalizeSunAzimuth(deg);
    },
    setSunElevation: (deg) => {
      if (!Number.isFinite(deg)) return;
      state.sunElevation = clampSunElevation(deg);
    },
    setExposure: (ev) => {
      if (!Number.isFinite(ev)) return;
      state.exposure = clampExposure(ev);
    },
    resetSky: () => {
      const next = defaultSkyStateForPreset();
      state.skyPreset = next.skyPreset;
      state.sunAzimuth = next.sunAzimuth;
      state.sunElevation = next.sunElevation;
      state.exposure = next.exposure;
    },
    tapFocus: () => state.params.focusDist,
    getState: () => ({ ...state, params: { ...state.params }, guides: [...state.guides] }),
    getTelemetry: () => {
      const preset = PRESET_BY_ID[state.presetId];
      const asset = ASSET_BY_ID[state.assetId] ?? ASSET_BY_ID[DEFAULT_ASSET_ID]!;
      return {
        domain: state.domain,
        presetId: state.presetId,
        compareId: state.compareId,
        t: state.t,
        durationSec: state.domain === "dances" ? 6.8 : preset.durationSec,
        playing: state.playing,
        playbackRate: state.playbackRate,
        viewMode: state.viewMode,
        mm: 35,
        fov: state.params.fov,
        fstop: state.params.aperture,
        focusDist: state.params.focusDist,
        distanceToSubject: state.params.distance,
        rollDeg: state.params.roll,
        speedMs: 0,
        speedNorm: 0,
        drawCalls: 12,
        dpr: 1,
        fps: 60,
        directorPrompt: preset.directorPrompt(state.params),
        structuredSpec: api.getStructuredSpec(),
        compareTelemetry: state.compareEnabled
          ? { mm: 50, fov: 26, fstop: 2.8, focusDist: 3.2, distanceToSubject: 3.2, rollDeg: 0 }
          : null,
        danceTelemetry:
          state.domain === "dances"
            ? {
                danceId: state.danceId,
                title: "Default Dance",
                tier: "S",
                bpm: 112,
                angle: state.danceAngle,
                t: state.t,
                durationSec: 6.8,
                loading: false,
                error: null,
                frames: 206,
                fps: 30,
                boneCount: 52,
                cacheSize: 1,
                drawCalls: 16,
                cameraYawDeg: 32,
                cameraPitchDeg: 12,
                cameraDistance: 3.2,
                cameraPosition: [1.6, 1.6, 2.6],
                cameraTarget: [0, 0.95, 0],
                flying: true,
              }
            : null,
        assetTelemetry:
          state.domain === "assets"
            ? {
                assetId: asset.id,
                label: asset.label,
                scale: asset.scale,
                category: asset.category,
                subpath: asset.subpath,
                angle: state.assetAngle,
                cutaway: state.assetCutaway,
                supportsCutaway: asset.supportsCutaway === true,
                loading: false,
                streaming: false,
                streamStage: null,
                error: null,
                boundsMeters: [8.6, 2.8, 6.6],
                meshCount: 42,
                hasAnimation: asset.hasAnimation,
                importSnippet: `import { ${asset.factory} } from "film-props/${asset.subpath}";`,
                cameraPosition: [7.4, 6.1, 10.2],
                cameraTarget: [0, 1.4, 0],
                flying: true,
              }
            : null,
        layout: {
          width: 1280,
          height: 720,
          sideBySide: true,
          cameraA: { x: 0, y: 0, w: 832, h: 720 },
          cameraB: state.compareEnabled ? { x: 640, y: 0, w: 640, h: 720 } : null,
          director: state.compareEnabled ? null : { x: 833, y: 0, w: 447, h: 720 },
          divider: { x: 832, y: 0, w: 1, h: 720 },
        },
      };
    },
    getDirectorPrompt: () => PRESET_BY_ID[state.presetId].directorPrompt(state.params),
    getStructuredSpec: (): StructuredShotSpec => {
      const preset = PRESET_BY_ID[state.presetId];
      return {
        presetId: state.presetId,
        category: preset.category,
        label: preset.label,
        t: state.t,
        durationSec: preset.durationSec,
        pos: [0, 1.5, 3.2],
        target: [0, 1.4, 0],
        fovDeg: state.params.fov,
        mm: 35,
        fstop: state.params.aperture,
        focusDist: state.params.focusDist,
        rollDeg: state.params.roll,
        speedNorm: 0,
        params: { ...state.params },
        directorPrompt: preset.directorPrompt(state.params),
      };
    },
    captureDataUrl: (mime = "image/png") => `data:${mime};base64,AAAA`,
    captureFrame: (opts) => ({
      dataUrl: `data:${opts?.mime ?? "image/png"};base64,AAAA`,
      width: opts?.width ?? 1280,
      height: opts?.height ?? 720,
    }),
    subscribeFrame: () => () => {},
    subscribeState: () => () => {},
    dispose: () => {},
  };

  return api;
};
