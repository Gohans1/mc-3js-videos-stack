import { EDIT } from "film/edit";
import type { Draw } from "film/scene";

import { makeAccumulator } from "../../render/accum";
import { equalJson } from "../../src/merge-edits.mjs";
import { shutterBounds, shutterTimes } from "../../src/shutter";
import { cameraCutSeconds, timingClock } from "../../src/timing-state.mjs";
import { drawCamPath } from "../camera/campath";
import { AWAY, PHONE } from "../core/device";
import type { FreeView } from "../core/engine";
import { shotEnd, shotIndex } from "../core/film";
import { SHOTS_OUT } from "../core/filmMeta";
import { PREVIEW_RESOLUTION_SCALE } from "../core/prefs";
import { onWake, S } from "../core/state";
import { get, invalidatePictures, say, set, studio } from "../core/store";
import { FPS } from "../core/time";
import { drawGizmo } from "../objects/placed";
import { drawPageSelection } from "../openfilm/onpicture";
import { onSeek, setPlaying } from "../playback/transport";
import { drawTextSel } from "../text/onpicture";
import { drawCameraMap } from "./camera-map";
import { framePresented, holdFilmCamera, holdRecordedView, preserveFilmPose } from "./film-camera";
import { drawFilmView } from "./filmcam";
import { frameSize } from "./frame";
import { readFreeView } from "./freecam";
import {
  type DraftComposerLike,
  type DraftLightLike,
  installVisibleSceneMatrixGuard,
  withLiveGpuDraft,
} from "./live-gpu-draft";
import { nightVision } from "./nightvision";
import { resolvePreviewScale } from "./preview-model";
import { renderWithMonitor } from "./preview-monitor";

const baseRatios = new WeakMap<NonNullable<NonNullable<typeof S.tools>["renderer"]>, number>();
type ComposerLike = DraftComposerLike & { render: (deltaTime?: number) => void };
const wrappedComposers = new WeakSet<ComposerLike>();
const activeDraftOpts = new WeakMap<
  ComposerLike,
  { active: boolean; shot: number; scrubbing: boolean }
>();

const readPracticals = (tools: typeof S.tools | undefined) => {
  const map = (
    tools as
      | { lookdev?: { lightingRig?: { practicals?: Map<string, { light: DraftLightLike }> } } }
      | null
      | undefined
  )?.lookdev?.lightingRig?.practicals;
  return map && map.size > 0 ? map.values() : undefined;
};

export const guardComposerMatrixWorld = (tools: typeof S.tools | undefined) => {
  const scene = tools?.scene;
  installVisibleSceneMatrixGuard(scene);
  const composer = (tools as { composer?: ComposerLike } | null | undefined)?.composer;
  if (
    !scene ||
    !composer ||
    typeof composer.render !== "function" ||
    wrappedComposers.has(composer)
  ) {
    return;
  }
  wrappedComposers.add(composer);
  const origRender = composer.render;
  composer.render = function (deltaTime?: number) {
    if (compileWarmPoseOnly) return;
    const prevAutoUpdate = scene.matrixWorldAutoUpdate;
    if (prevAutoUpdate) {
      scene.updateMatrixWorld();
      scene.matrixWorldAutoUpdate = false;
    }
    const draft = activeDraftOpts.get(composer);
    try {
      return withLiveGpuDraft(
        composer,
        scene,
        {
          active: draft?.active ?? false,
          shot: draft?.shot ?? -1,
          scrubbing: draft?.scrubbing ?? false,
          practicals: readPracticals(tools),
        },
        () => origRender.call(this, deltaTime),
      );
    } finally {
      scene.matrixWorldAutoUpdate = prevAutoUpdate;
    }
  };
};
let playbackScale: 0.5 | 0.35 = 0.5;
let slowPreviewFrames = 0;
let scrubScale: 0.5 | 0.35 = 0.5;
let slowScrubFrames = 0;
let lastScrubShot = -1;
const COLD_SCRUB_FRAME_MS = 250;
let compileWarmPoseOnly = false;
const prewarmedRenderers = new WeakSet<object>();

const buildPrewarmShotTimes = () => {
  const n = SHOTS_OUT.length;
  if (n <= 1) return [] as number[];
  const picked: number[] = [];
  const seenKeys = new Set<string>();
  const added = new Set<number>([0]);
  const pushIdx = (i: number) => {
    if (i <= 0 || i >= n || added.has(i)) return;
    added.add(i);
    const s = SHOTS_OUT[i] as { t: number; stageId?: string; set?: string; adjust?: { look?: string } };
    const next = SHOTS_OUT[i + 1];
    const shotT = next ? Math.min(s.t + 0.1, (s.t + next.t) * 0.5) : s.t + 0.1;
    const key = s.stageId ?? s.set ?? s.adjust?.look;
    if (key) {
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
    }
    picked.push(shotT);
  };
  let hasKeys = false;
  for (let i = 1; i < n; i++) {
    const s = SHOTS_OUT[i] as { stageId?: string; set?: string; adjust?: { look?: string } };
    if (s.stageId || s.set || s.adjust?.look) {
      hasKeys = true;
      pushIdx(i);
      if (picked.length >= 8) break;
    }
  }
  if (!hasKeys) {
    const count = Math.min(6, n - 1);
    for (let k = 1; k <= count; k++) {
      pushIdx(Math.round((k * (n - 1)) / count));
    }
  }
  return picked;
};

let warmHoldUntil = 0;
onSeek(() => {
  warmHoldUntil = performance.now() + 250;
});

const scheduleShaderPrewarm = (tools: typeof S.tools | undefined) => {
  if (PHONE || !tools?.scene || !tools?.camera || !tools?.renderer) return;
  const renderer = tools.renderer as {
    compileAsync?: (scene: unknown, camera: unknown) => Promise<unknown>;
    getRenderTarget?: () => unknown;
    setRenderTarget?: (target: unknown) => void;
    clear?: (...args: unknown[]) => void;
  };
  if (typeof renderer.compileAsync !== "function" || prewarmedRenderers.has(renderer)) return;
  const times = buildPrewarmShotTimes();
  if (!times.length) return;
  prewarmedRenderers.add(renderer);
  const composer = (tools as { composer?: { inputBuffer?: unknown } } | null | undefined)?.composer;
  const stepWarm = () => {
    if (!times.length || S.tools !== tools) return;
    if (S.playing || S.scrubbing || document.hidden || get().final || performance.now() < warmHoldUntil) {
      setTimeout(stepWarm, 80);
      return;
    }
    const savedT = S.t;
    const prevFreeOn = tools.free?.on;
    const prevTarget = renderer.getRenderTarget?.();
    const origClear = renderer.clear;
    compileWarmPoseOnly = true;
    try {
      if (tools.free) tools.free.on = false;
      if (composer?.inputBuffer && renderer.setRenderTarget) {
        renderer.setRenderTarget(composer.inputBuffer);
      }
      if (origClear) renderer.clear = () => {};
      for (let batch = 0; batch < 3 && times.length > 0; batch++) {
        const shotT = times.shift()!;
        const res = S.render?.renderFrame ? S.render.renderFrame(shotT) : S.render?.(shotT);
        if (res && typeof (res as Promise<unknown>).catch === "function") {
          void (res as Promise<unknown>).catch(() => {});
        }
        void renderer.compileAsync?.(tools.scene, tools.camera).catch(() => {});
      }
    } catch {
    } finally {
      try {
        const res = S.render?.renderFrame ? S.render.renderFrame(savedT) : S.render?.(savedT);
        if (res && typeof (res as Promise<unknown>).catch === "function") {
          void (res as Promise<unknown>).catch(() => {});
        }
      } catch {}
      compileWarmPoseOnly = false;
      if (origClear) renderer.clear = origClear;
      try {
        if (renderer.setRenderTarget && prevTarget !== undefined) renderer.setRenderTarget(prevTarget);
      } catch {}
      if (tools.free && prevFreeOn !== undefined) tools.free.on = prevFreeOn;
    }
    if (times.length) setTimeout(stepWarm, 0);
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(stepWarm, 0)));
  }
};
export const precompileFirstFrame = async (t: number, budgetMs = 5000) => {
  const tools = S.tools;
  const renderer = tools?.renderer as
    | {
        compileAsync?: (scene: unknown, camera: unknown) => Promise<unknown>;
        getRenderTarget?: () => unknown;
        setRenderTarget?: (target: unknown) => void;
      }
    | undefined;
  if (PHONE || !tools?.scene || !tools.camera || typeof renderer?.compileAsync !== "function")
    return;
  guardComposerMatrixWorld(tools);
  const composer = (tools as { composer?: { inputBuffer?: unknown } }).composer;
  if (composer) {
    compileWarmPoseOnly = true;
    try {
      await (S.render?.renderFrame ? S.render.renderFrame(t) : S.render?.(t));
    } catch {
    } finally {
      compileWarmPoseOnly = false;
    }
  }
  const prevTarget = renderer.getRenderTarget?.();
  let compiled: Promise<unknown>;
  try {
    if (composer?.inputBuffer) renderer.setRenderTarget?.(composer.inputBuffer);
    compiled = renderer.compileAsync(tools.scene, tools.camera).catch(() => {});
  } catch {
    return;
  } finally {
    if (prevTarget !== undefined) renderer.setRenderTarget?.(prevTarget);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([compiled, new Promise((done) => (timer = setTimeout(done, budgetMs)))]);
  clearTimeout(timer);
};
const DRAFT_SETTLE_MS = 140;
let draftSettleTimer: ReturnType<typeof setTimeout> | null = null;
let draftSettleScale: number | null = null;
let lastDraftActive = false;
let lastDraftScale: number | null = null;
let seekDraftPending = false;
let settleDirty = false;
let lastScreenFrame: { t: number; scale: number; settled: boolean } | null = null;

const scheduleDraftSettle = () => {
  if (draftSettleTimer !== null) clearTimeout(draftSettleTimer);
  draftSettleTimer = setTimeout(() => {
    draftSettleTimer = null;
    draftSettleScale = null;
    settleDirty = true;
    S.dirty = true;
  }, DRAFT_SETTLE_MS);
};

export const notifySeekDraft = () => {
  if (!S.playing && !S.scrubbing) seekDraftPending = true;
};
onSeek(notifySeekDraft);

const clearDraftSettle = () => {
  if (draftSettleTimer !== null) {
    clearTimeout(draftSettleTimer);
    draftSettleTimer = null;
  }
  draftSettleScale = null;
};

studio.subscribe((next, prev) => {
  if (
    (next.livePreviewMode !== prev.livePreviewMode && next.livePreviewMode === "full") ||
    (next.final !== prev.final && next.final)
  ) {
    clearDraftSettle();
    lastDraftActive = false;
    lastDraftScale = null;
  }
});

onWake("playing", () => {
  if (S.playing) clearDraftSettle();
  playbackScale = 0.5;
  slowPreviewFrames = 0;
});
document.addEventListener("visibilitychange", () => {
  slowPreviewFrames = 0;
  slowScrubFrames = 0;
  lastScrubShot = -1;
});
export const resizePreview = (scale: number) => {
  const tools = S.tools,
    renderer = tools?.renderer;
  if (!renderer) return;
  const base = baseRatios.get(renderer) ?? renderer.getPixelRatio();
  if (!baseRatios.has(renderer)) baseRatios.set(renderer, base);
  if (renderer.getPixelRatio() === base * scale) return;
  if (tools.resizePreview) tools.resizePreview(base * scale);
  else renderer.setPixelRatio(base * scale);
};
const shutterPreviews = new WeakMap<
  HTMLCanvasElement,
  { w: number; h: number; accumulator: ReturnType<typeof makeAccumulator> }
>();
const renderShutter = async (
  t: number,
  film: Draw | null,
  source: HTMLCanvasElement,
  renderAt: (t: number) => Promise<void>,
) => {
  const layer = S.el.shutter;
  if (!layer) return renderAt(t);
  if (!layer.hidden) layer.hidden = true;
  const preview = get().preview;
  if (
    !film ||
    !preview.motionBlur ||
    preview.clean ||
    S.playing ||
    S.scrubbing ||
    draftSettleScale !== null ||
    S.tools?.free.on ||
    t !== S.t
  )
    return renderAt(t);
  const i = shotIndex(t);
  const [from, to] = shutterBounds(
    t,
    SHOTS_OUT[i]?.t ?? 0,
    shotEnd(i),
    timingClock.segments,
    cameraCutSeconds(EDIT.cam),
  );
  const times = shutterTimes(t, FPS, 4, from, to, SHOTS_OUT[i]?.shutter);
  if (times.length < 2) return renderAt(t);
  const renderer = film.tools.renderer;
  const gl = renderer?.getContext();
  const shared = gl instanceof WebGL2RenderingContext ? gl : undefined;
  const w = source.width,
    h = source.height;
  let shutterPreview = shutterPreviews.get(source);
  if (!shutterPreview || shutterPreview.w !== w || shutterPreview.h !== h) {
    shutterPreview?.accumulator.dispose();
    const accumulator = makeAccumulator(w, h, shared, () => renderer?.resetState());
    shutterPreview = { w, h, accumulator };
    shutterPreviews.set(source, shutterPreview);
  }
  const acc = shutterPreview.accumulator;
  acc.reset();
  for (const time of times) {
    await renderAt(time);
    acc.add(source);
  }
  const picture = acc.resolve();
  if (layer.width !== w || layer.height !== h) {
    layer.width = w;
    layer.height = h;
  }
  layer.getContext("2d")!.drawImage(picture, 0, 0);
  await renderAt(t);
  if (layer.hidden) layer.hidden = false;
};
const draw = async (x: number, screen = true) => {
  const tools = S.tools;
  guardComposerMatrixWorld(tools);
  if (!screen) preserveFilmPose(tools);
  const state = get();
  const liveMode = state.livePreviewMode;
  const baseScale = PHONE ? 1 : PREVIEW_RESOLUTION_SCALE[state.previewResolution];
  const reduced =
    screen &&
    liveMode === "draft" &&
    (S.playing || S.scrubbing) &&
    state.preview.reduced &&
    !PHONE &&
    baseScale > 0.35;
  if (screen) settleDirty = false;
  if (screen && !S.scrubbing) {
    scrubScale = 0.5;
    slowScrubFrames = 0;
    lastScrubShot = -1;
  }
  const previewScaleArgs = {
    resolution: state.previewResolution,
    reducedOnPlay: state.preview.reduced,
    playing: S.playing,
    scrubbing: S.scrubbing,
    playbackScale,
    scrubScale,
    phone: PHONE,
    mode: liveMode,
  };
  const draftSeekPulse = screen && seekDraftPending;
  if (screen) seekDraftPending = false;
  const draftInteractive =
    screen &&
    !PHONE &&
    !state.final &&
    liveMode === "draft" &&
    (S.playing || S.scrubbing || draftSeekPulse);
  let targetScale = resolvePreviewScale(previewScaleArgs);
  if (screen) {
    if (draftInteractive) {
      clearDraftSettle();
      lastDraftActive = true;
      lastDraftScale = targetScale;
    } else if (liveMode !== "draft" || state.final || PHONE) {
      clearDraftSettle();
      lastDraftActive = false;
      lastDraftScale = null;
    } else if (lastDraftActive) {
      lastDraftActive = false;
      draftSettleScale = lastDraftScale ?? targetScale;
      scheduleDraftSettle();
    }
    if (draftSettleScale !== null) targetScale = draftSettleScale;
    resizePreview(targetScale);
  }
  if (screen && x === S.t) {
    const split = !PHONE && S.tools?.free.on && get().filmView === "split";
    let full: Draw | undefined;
    if (split) {
      try {
        full = await buildFinal();
      } catch (error) {
        if (get().filmView === "split") set({ filmView: "m" });
        reportFinalError(error);
      }
    }
    await drawFilmView(get().filmView === "split" ? full : undefined);
  }
  if (screen) nightVision(true);
  const composer = (tools as { composer?: ComposerLike } | null | undefined)?.composer;
  const currentShot = shotIndex(x);
  const draftFastPlay =
    screen && !PHONE && !state.final && liveMode === "draft" && (draftInteractive || draftSettleScale !== null);
  if (composer)
    activeDraftOpts.set(composer, {
      active: draftFastPlay,
      shot: currentShot,
      scrubbing: S.scrubbing || draftSeekPulse,
    });
  try {
    const renderFilm = async (t: number) => {
      if (S.render?.renderFrame) await S.render.renderFrame(t);
      else S.render?.(t);
    };
    const scrubShotChanged = S.scrubbing && currentShot !== lastScrubShot;
    if (screen && S.scrubbing) lastScrubShot = currentShot;
    const trackScrubTime =
      reduced && S.scrubbing && scrubScale === 0.5 && !document.hidden && !scrubShotChanged;
    const trackPlayTime =
      reduced && !S.scrubbing && S.playing && baseScale > 0.5 && playbackScale === 0.5 && !document.hidden;
    const drawStart = trackScrubTime || trackPlayTime ? performance.now() : 0;
    if (screen)
      await renderWithMonitor(S.tools?.scene, async () => {
        if (get().final && S.finalRenderer.kind === "ready" && !S.playing && x === S.t) {
          await renderFilm(x);
        } else await renderShutter(x, S.render, S.el.canvas, renderFilm);
      });
    else await renderFilm(x);
    if (trackScrubTime && S.scrubbing) {
      const scrubDuration = performance.now() - drawStart;
      if (scrubDuration <= COLD_SCRUB_FRAME_MS) {
        slowScrubFrames = scrubDuration > 35 ? slowScrubFrames + 1 : 0;
        if (slowScrubFrames >= 2) scrubScale = 0.35;
      }
    } else if (trackPlayTime && S.playing) {
      const playDuration = performance.now() - drawStart;
      if (playDuration <= COLD_SCRUB_FRAME_MS) {
        slowPreviewFrames = playDuration > 35 ? slowPreviewFrames + 1 : 0;
        if (slowPreviewFrames >= 4) playbackScale = 0.35;
      }
    }
    if (screen) {
      framePresented(tools);
      lastScreenFrame = { t: x, scale: targetScale, settled: !draftFastPlay };
      scheduleShaderPrewarm(tools);
    }
  } finally {
    if (composer) activeDraftOpts.delete(composer);
    if (screen) nightVision(false);
  }
  if (screen && x === S.t) {
    drawCamPath();
    drawCameraMap();
    drawGizmo();
    if (!get().preview.clean) {
      drawTextSel();
      drawPageSelection();
    }
  }
};
let drawing = Promise.resolve();
const queueFrame = (run: () => Promise<void>) => {
  const next = drawing.then(run);
  drawing = next.catch(() => {});
  return next;
};

export const render = (x: number, readFrame?: () => void, recordedView?: FreeView | null) =>
  queueFrame(async () => {
    const tools = S.tools;
    const recorded = tools && recordedView ? holdRecordedView(tools, recordedView) : undefined;
    if (recorded === null) return;
    const release = recordedView === null ? holdFilmCamera(tools?.free) : recorded?.release;
    try {
      if (recordedView !== undefined) resizePreview(1);
      await draw(x, recordedView === undefined);
      if (!recorded || recorded.isCurrent()) readFrame?.();
    } finally {
      release?.();
    }
  });

export const readSceneFrame = (t: number, read: () => void) =>
  queueFrame(async () => {
    const release = holdFilmCamera(S.tools?.free);
    try {
      await draw(t, false);
      read();
    } finally {
      release?.();
      S.dirty = true;
    }
  });

export const capturePreviewFrame = (
  t: number,
  angle: boolean,
  read: (canvas: HTMLCanvasElement, view: FreeView | null) => void,
) =>
  queueFrame(async () => {
    const currentView = () => readFreeView(S.tools?.free);
    const view = angle ? currentView() : null;
    const state = get();
    const canReuseFinal =
      S.finalRenderer.kind === "ready" &&
      state.final &&
      t === S.t &&
      S.finalAt === t &&
      !S.dirty;
    if (canReuseFinal) {
      read(S.el.final, view);
      return;
    }
    const canReuseCanvas =
      !angle &&
      !state.final &&
      !(S.dirty && !settleDirty) &&
      !S.viewMoved &&
      t === S.t &&
      lastScreenFrame?.t === t &&
      lastScreenFrame.scale >= 0.5 &&
      S.el.canvas.width > 0 &&
      S.el.canvas.height > 0;
    if (canReuseCanvas) {
      if (draftSettleTimer !== null) scheduleDraftSettle();
      read(S.el.canvas, view);
      return;
    }
    try {
      if (S.finalRenderer.kind === "ready" && state.final && t === S.t) {
        await drawFinalFrame(t, S.finalRenderer.draw);
        read(S.el.final, view);
      } else {
        resizePreview(1);
        let moved = false;
        const stopWatching = angle
          ? onWake("render", () => {
              if (!moved) moved = !equalJson(view, currentView());
            })
          : undefined;
        try {
          await draw(t, false);
          if (!angle || (!moved && equalJson(view, currentView()))) read(S.el.canvas, view);
        } finally {
          stopWatching?.();
        }
      }
    } finally {
      S.dirty = true;
      S.finalAt = -1;
    }
  });

export const renderFilmFrame = (t: number, readFrame?: () => void) =>
  queueFrame(async () => {
    const tools = S.tools;
    const prevFreeOn = tools?.free?.on;
    const prevRatio = tools?.renderer?.getPixelRatio();
    const release = holdFilmCamera(tools?.free);
    try {
      resizePreview(1);
      await draw(t, false);
      readFrame?.();
    } finally {
      release?.();
      const restoredRatio = tools?.renderer?.getPixelRatio();
      if (t !== S.t || prevFreeOn || prevRatio !== restoredRatio) {
        await draw(S.t);
      }
    }
  });

export const finalCanvas = () =>
  get().final && S.finalRenderer.kind === "ready" ? S.el.final : null;
const finalBuildMessage = "Building final quality (about 10 s, first time only)…";
const reportFinalError = (error: unknown) =>
  say(
    `Could not build final quality: ${error instanceof Error ? error.message : String(error)}`,
    6000,
  );
export const buildFinal = () => {
  const current = S.finalRenderer;
  if (current.kind === "ready") return Promise.resolve(current.draw);
  if (current.kind === "building") return current.request;
  const request = (async () => {
    try {
      const { buildScene } = await import("film/scene");
      const [w, h] = frameSize(1920);
      S.el.final.width = w;
      S.el.final.height = h;
      const draw = await buildScene(S.el.final, w, h, false);
      if (draw.tools?.renderer?.debug) draw.tools.renderer.debug.checkShaderErrors = false;
      S.finalRenderer = { kind: "ready", draw };
      return draw;
    } catch (error) {
      S.finalRenderer = { kind: "idle" };
      throw error;
    } finally {
      if (get().loading === finalBuildMessage) set({ loading: "" });
    }
  })();
  S.finalRenderer = { kind: "building", request };
  set({ loading: finalBuildMessage });
  return request;
};
const drawFinalFrame = async (t: number, fr: Draw) => {
  guardComposerMatrixWorld(fr.tools);
  const free = S.tools!.free;
  Object.assign(fr.tools.free, {
    on: free.on,
    fov: free.fov,
    roll: free.roll ?? 0,
    wave: free.wave ?? 0,
    bob: free.bob ?? 0,
    fstop: free.fstop ?? 0,
    focus: free.focus !== undefined ? structuredClone(free.focus) : undefined,
    handheld: free.handheld !== undefined ? structuredClone(free.handheld) : false,
  });
  if (fr.tools.free.previewEffects !== undefined)
    fr.tools.free.previewEffects = free.previewEffects ?? false;
  fr.tools.free.p.copy(free.p);
  fr.tools.free.l.copy(free.l);
  if (fr.renderFrame) await fr.renderFrame(t);
  else fr(t);
};
export const captureFinalFrame = (t: number, read: (canvas: HTMLCanvasElement) => void) =>
  queueFrame(async () => {
    await drawFinalFrame(t, await buildFinal());
    read(S.el.final);
    S.finalAt = -1;
    S.dirty = true;
  });

export const drawFinal = () =>
  queueFrame(async () => {
    if (!get().final || S.playing || S.finalRenderer.kind !== "ready") return;
    const { draw } = S.finalRenderer;
    const t = S.t;
    await renderWithMonitor(draw.tools.scene, () =>
      renderShutter(t, draw, S.el.final, (at) => drawFinalFrame(at, draw)),
    );
    if (!get().final || S.t !== t || S.playing) return;
    drawGizmo(draw.tools);
    S.finalAt = t;
    if (S.el.final.hidden) S.el.final.hidden = false;
    if (get().review) invalidatePictures();
  });
export const setFinal = async (on: boolean) => {
  if (AWAY) return;
  set({ final: on });
  if (!on) {
    if (!S.el.final.hidden) S.el.final.hidden = true;
    invalidatePictures();
    return;
  }
  if (S.playing) setPlaying(false);
  try {
    await buildFinal();
  } catch (error) {
    if (get().final) {
      await setFinal(false);
      reportFinalError(error);
    }
    return;
  }
  if (!get().final) return;
  S.finalAt = -1;
  S.dirty = true;
  invalidatePictures();
};
