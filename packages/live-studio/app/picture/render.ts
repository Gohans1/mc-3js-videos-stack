import { EDIT } from "film/edit";
import type { Draw } from "film/scene";
import * as THREE from "three";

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
import { get, invalidatePictures, say, set, showError, studio } from "../core/store";
import { FPS } from "../core/time";
import { drawGizmo } from "../objects/target-gizmo";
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
import {
  isCanvasDisposing,
  loseCanvasWebGLContext,
  markCanvasDisposing,
  releaseSceneDraw,
} from "./release-scene";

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
const noop = () => {};

const diagnosticsCleanups = new WeakMap<HTMLCanvasElement, () => void>();

export const attachRendererDiagnostics = (
  renderer: NonNullable<typeof S.tools>["renderer"] | undefined,
  canvas: HTMLCanvasElement | null | undefined,
  {
    label,
    onContextLost,
    onContextRestored,
  }: {
    label: string;
    onContextLost?: () => void;
    onContextRestored?: () => void;
  },
) => {
  if (renderer?.debug) {
    renderer.debug.checkShaderErrors = true;
    renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
      const progLog = gl.getProgramInfoLog(program)?.trim() ?? "";
      const vertLog = gl.getShaderInfoLog(vertexShader)?.trim() ?? "";
      const fragLog = gl.getShaderInfoLog(fragmentShader)?.trim() ?? "";
      const parts = [
        `WebGL shader error (${label})`,
        progLog && `Program: ${progLog}`,
        vertLog && `Vertex: ${vertLog}`,
        fragLog && `Fragment: ${fragLog}`,
      ].filter(Boolean);
      showError(new Error(parts.join("\n")));
    };
  }
  if (!canvas) return noop;
  const existing = diagnosticsCleanups.get(canvas);
  if (existing) return existing;
  const handleContextLost = (event: Event) => {
    if (isCanvasDisposing(canvas)) return;
    event.preventDefault();
    onContextLost?.();
    showError(
      new Error(`WebGL context lost (${label}). Waiting for GPU recovery or reload the page.`),
    );
  };
  const handleContextRestored = () => {
    if (isCanvasDisposing(canvas)) return;
    onContextRestored?.();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);
  canvas.addEventListener("webglcontextrestored", handleContextRestored);
  const detach = () => {
    canvas.removeEventListener("webglcontextlost", handleContextLost);
    canvas.removeEventListener("webglcontextrestored", handleContextRestored);
    diagnosticsCleanups.delete(canvas);
  };
  diagnosticsCleanups.set(canvas, detach);
  return detach;
};

class ShownObjects extends THREE.Object3D {
  scene: THREE.Object3D;
  constructor(scene: THREE.Object3D) {
    super();
    this.scene = scene;
  }
  override traverse(callback: (object: THREE.Object3D) => unknown): void {
    this.scene.traverseVisible(callback);
  }
}

type Compiler = {
  isWebGLRenderer?: boolean;
  compileAsync?: (scene: unknown, camera: unknown, targetScene?: unknown) => Promise<unknown>;
};

const compileShown = (renderer: Compiler, scene: unknown, camera: unknown) =>
  renderer.isWebGLRenderer
    ? renderer.compileAsync!(new ShownObjects(scene as THREE.Object3D), camera, scene)
    : renderer.compileAsync!(scene, camera);

export const prewarmShotShader = (
  shotTime: number,
  shouldAbort: () => boolean = () => false,
) =>
  queueFrame(async () => {
    const tools = S.tools;
    const drawFn = S.render;
    if (
      PHONE ||
      S.clipExporting ||
      shouldAbort() ||
      !tools?.scene ||
      !tools.camera ||
      !tools.renderer ||
      !drawFn
    ) {
      return;
    }
    const renderer = tools.renderer as Compiler & {
      getRenderTarget?: () => unknown;
      setRenderTarget?: (target: unknown) => void;
      render?: (...args: unknown[]) => unknown;
      clear?: (...args: unknown[]) => unknown;
      copyFramebufferToTexture?: (...args: unknown[]) => unknown;
    };
    const composer = (
      tools as { composer?: { inputBuffer?: unknown; render?: (...args: unknown[]) => unknown } }
    ).composer;
    const savedT = S.t;
    if (typeof renderer.compileAsync === "function") {
      guardComposerMatrixWorld(tools);
      const release = holdFilmCamera(tools.free);
      const prevTarget = renderer.getRenderTarget?.();
      const origRender = renderer.render;
      const origClear = renderer.clear;
      const origCopy = renderer.copyFramebufferToTexture;
      const origComposerRender = composer?.render;
      compileWarmPoseOnly = true;
      if (origRender) renderer.render = noop;
      if (origClear) renderer.clear = noop;
      if (origCopy) renderer.copyFramebufferToTexture = noop;
      if (composer && origComposerRender) composer.render = noop;
      try {
        await (drawFn.renderFrame ? drawFn.renderFrame(shotTime) : drawFn(shotTime));
        if (!S.clipExporting && !shouldAbort() && S.tools === tools) {
          if (composer?.inputBuffer && renderer.setRenderTarget) {
            renderer.setRenderTarget(composer.inputBuffer);
          }
          await compileShown(renderer, tools.scene, tools.camera).catch((err) => {
            console.error("[live-studio] prewarm compileAsync failed:", err);
          });
        }
      } catch (err) {
        console.error("[live-studio] prewarm shot failed:", err);
      } finally {
        try {
          if (renderer.setRenderTarget && prevTarget !== undefined) {
            renderer.setRenderTarget(prevTarget);
          }
        } catch {}
        release?.();
        if (
          !S.clipExporting &&
          !shouldAbort() &&
          S.tools === tools &&
          S.render === drawFn &&
          S.t === savedT
        ) {
          try {
            await (drawFn.renderFrame ? drawFn.renderFrame(savedT) : drawFn(savedT));
          } catch (err) {
            console.error("[live-studio] prewarm restore failed:", err);
            S.dirty = true;
          }
        } else if (S.tools === tools && S.render === drawFn) {
          S.dirty = true;
        }
        compileWarmPoseOnly = false;
        if (origRender) renderer.render = origRender;
        if (origClear) renderer.clear = origClear;
        if (origCopy) renderer.copyFramebufferToTexture = origCopy;
        if (composer && origComposerRender) composer.render = origComposerRender;
      }
      return;
    }
    if (drawFn.renderFrame) return;
    await draw(shotTime, true);
    if (!S.clipExporting && !shouldAbort() && S.tools === tools && S.t === savedT) {
      await draw(savedT, true);
    }
  });
export const precompileFirstFrame = (t: number, budgetMs = 5000) =>
  queueFrame(async () => {
    const tools = S.tools;
    const drawFn = S.render;
    const renderer = tools?.renderer as
      | (Compiler & {
          getRenderTarget?: () => unknown;
          setRenderTarget?: (target: unknown) => void;
        })
      | undefined;
    if (
      PHONE ||
      S.clipExporting ||
      !tools?.scene ||
      !tools.camera ||
      typeof renderer?.compileAsync !== "function"
    )
      return;
    guardComposerMatrixWorld(tools);
    const composer = (tools as { composer?: { inputBuffer?: unknown } }).composer;
    if (composer && drawFn) {
      compileWarmPoseOnly = true;
      try {
        await (drawFn.renderFrame ? drawFn.renderFrame(t) : drawFn(t));
      } catch (err) {
        console.error("[live-studio] precompile first frame failed:", err);
      } finally {
        compileWarmPoseOnly = false;
      }
    }
    if (S.clipExporting || S.tools !== tools) return;
    const prevTarget = renderer.getRenderTarget?.();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (composer?.inputBuffer) renderer.setRenderTarget?.(composer.inputBuffer);
      const compiled = (
        composer && drawFn
          ? compileShown(renderer, tools.scene, tools.camera)
          : renderer.compileAsync(tools.scene, tools.camera)
      ).catch(() => {});
      await Promise.race([compiled, new Promise((done) => (timer = setTimeout(done, budgetMs)))]);
    } catch {
      return;
    } finally {
      clearTimeout(timer);
      try {
        if (prevTarget !== undefined) renderer.setRenderTarget?.(prevTarget);
      } catch {}
    }
  });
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
    if (!S.clipExporting) S.dirty = true;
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
  if (prev.preview.motionBlur && !next.preview.motionBlur) {
    disposeShutterPreviews();
  }
  const wasSplit = prev.free && prev.filmView === "split";
  const isSplit = next.free && next.filmView === "split";
  if (wasSplit && !isSplit && !next.final) {
    disposeFinal();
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
const runOrQueueTeardown = (cleanup: () => void) => {
  if (frameInFlight > 0) {
    void queueFrame(async () => {
      cleanup();
    });
  } else {
    cleanup();
  }
};
const shutterPreviews = new Map<
  HTMLCanvasElement,
  { w: number; h: number; accumulator: ReturnType<typeof makeAccumulator> }
>();
export const disposeShutterPreviews = (target?: HTMLCanvasElement) => {
  const stale: ReturnType<typeof makeAccumulator>[] = [];
  if (target) {
    const entry = shutterPreviews.get(target);
    if (entry) {
      shutterPreviews.delete(target);
      stale.push(entry.accumulator);
    }
  } else {
    for (const [canvas, entry] of shutterPreviews) {
      shutterPreviews.delete(canvas);
      stale.push(entry.accumulator);
    }
  }
  if (S.el?.shutter && !S.el.shutter.hidden && (!target || target === S.el.final || target === S.el.canvas)) {
    S.el.shutter.hidden = true;
  }
  if (!stale.length) return;
  runOrQueueTeardown(() => {
    for (const acc of stale) {
      try {
        acc.dispose();
      } catch {}
    }
  });
};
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
  const isFinal = source === S.el.final;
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
    if (shutterPreview) {
      shutterPreviews.delete(source);
      shutterPreview.accumulator.dispose();
    }
    const accumulator = makeAccumulator(w, h, shared, () => renderer?.resetState());
    shutterPreview = { w, h, accumulator };
    shutterPreviews.set(source, shutterPreview);
  }
  const acc = shutterPreview.accumulator;
  const isValid = () => {
    if (shutterPreviews.get(source)?.accumulator !== acc) return false;
    if (!get().preview.motionBlur) return false;
    if (isFinal) {
      return S.finalRenderer.kind === "ready" && S.finalRenderer.draw === film && S.el.final === source;
    }
    return S.render === film;
  };
  acc.reset();
  for (const time of times) {
    await renderAt(time);
    if (!isValid()) return;
    acc.add(source);
  }
  if (!isValid()) return;
  const picture = acc.resolve();
  if (layer.width !== w || layer.height !== h) {
    layer.width = w;
    layer.height = h;
  }
  layer.getContext("2d")!.drawImage(picture, 0, 0);
  await renderAt(t);
  if (!isValid()) return;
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
        if (!(error instanceof FinalBuildCancelledError)) {
          if (get().filmView === "split") set({ filmView: "m" });
          reportFinalError(error);
        }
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
    const occludedByFinal =
      screen &&
      get().final &&
      S.finalRenderer.kind === "ready" &&
      !S.playing &&
      !S.dragging &&
      x === S.t &&
      !(S.tools?.free.on && get().filmView === "split");
    if (screen && !occludedByFinal)
      await renderWithMonitor(S.tools?.scene, async () => {
        if (get().final && S.finalRenderer.kind === "ready" && !S.playing && x === S.t) {
          await renderFilm(x);
        } else await renderShutter(x, S.render, S.el.canvas, renderFilm);
      });
    else if (!screen) await renderFilm(x);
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
let frameInFlight = 0;
const queueFrame = (run: () => Promise<void>) => {
  frameInFlight++;
  const next = drawing.then(async () => {
    try {
      await run();
    } finally {
      frameInFlight--;
    }
  });
  drawing = next.catch(() => {});
  return next;
};

export const render = (x: number, readFrame?: () => void, recordedView?: FreeView | null) =>
  queueFrame(async () => {
    if (S.clipExporting) return;
    const tools = S.tools;
    const recorded = tools && recordedView ? holdRecordedView(tools, recordedView) : undefined;
    if (recorded === null) return;
    const release = recordedView === null ? holdFilmCamera(tools?.free) : recorded?.release;
    try {
      if (recordedView !== undefined) resizePreview(1);
      await draw(x, recordedView === undefined);
      if (!S.clipExporting && (!recorded || recorded.isCurrent())) readFrame?.();
    } finally {
      release?.();
    }
  });

export const readSceneFrame = (t: number, read: () => void) =>
  queueFrame(async () => {
    if (S.clipExporting) return;
    const release = holdFilmCamera(S.tools?.free);
    try {
      await draw(t, false);
      if (!S.clipExporting) read();
    } finally {
      release?.();
      if (!S.clipExporting) S.dirty = true;
    }
  });

export const capturePreviewFrame = (
  t: number,
  angle: boolean,
  read: (canvas: HTMLCanvasElement, view: FreeView | null) => void,
) =>
  queueFrame(async () => {
    if (S.clipExporting) return;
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
        if (!S.clipExporting) read(S.el.final, view);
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
          if (!S.clipExporting && (!angle || (!moved && equalJson(view, currentView()))))
            read(S.el.canvas, view);
        } finally {
          stopWatching?.();
        }
      }
    } finally {
      if (!S.clipExporting) {
        S.dirty = true;
        S.finalAt = -1;
      }
    }
  });

export const drainFrameQueue = () => queueFrame(async () => {});

const isPreviewContextLost = (tools: typeof S.tools | undefined) =>
  Boolean(tools?.renderer?.getContext?.()?.isContextLost?.());

export const renderExportFrame = (
  t: number,
  capture: () => void,
  signal?: AbortSignal,
) =>
  queueFrame(async () => {
    if (signal?.aborted) return;
    const drawFn = S.render;
    if (!drawFn) return;
    const tools = S.tools;
    if (isPreviewContextLost(tools)) {
      throw new Error("Preview WebGL context lost during export");
    }
    clearDraftSettle();
    guardComposerMatrixWorld(tools);
    preserveFilmPose(tools);
    const release = holdFilmCamera(tools?.free);
    nightVision(false);
    try {
      resizePreview(1);
      if (drawFn.renderFrame) await drawFn.renderFrame(t);
      else drawFn(t);
      if (signal?.aborted) return;
      if (isPreviewContextLost(tools)) {
        throw new Error("Preview WebGL context lost during export");
      }
      capture();
    } finally {
      release?.();
    }
  });

export const renderFilmFrame = (t: number, readFrame?: () => void) =>
  queueFrame(async () => {
    if (S.clipExporting) return;
    const tools = S.tools;
    const prevFreeOn = tools?.free?.on;
    const prevRatio = tools?.renderer?.getPixelRatio();
    const release = holdFilmCamera(tools?.free);
    try {
      resizePreview(1);
      await draw(t, false);
      if (!S.clipExporting) readFrame?.();
    } finally {
      release?.();
      const restoredRatio = tools?.renderer?.getPixelRatio();
      if (!S.clipExporting && (t !== S.t || prevFreeOn || prevRatio !== restoredRatio)) {
        await draw(S.t);
      }
    }
  });

class FinalBuildCancelledError extends Error {
  constructor() {
    super("Final build cancelled");
    this.name = "AbortError";
  }
}

let finalBuildEpoch = 0;

const replaceFinalCanvas = () => {
  const prev = S.el?.final;
  if (!prev) return null;
  markCanvasDisposing(prev);
  diagnosticsCleanups.get(prev)?.();
  disposeShutterPreviews(prev);
  if (!prev.hidden) prev.hidden = true;
  if (typeof prev.cloneNode === "function") {
    const fresh = prev.cloneNode(false) as HTMLCanvasElement;
    fresh.hidden = true;
    fresh.width = 1;
    fresh.height = 1;
    prev.replaceWith?.(fresh);
    S.el.final = fresh;
  }
  return prev;
};

export const finalCanvas = () =>
  get().final && S.finalRenderer.kind === "ready" ? S.el.final : null;
const finalBuildMessage = "Building final quality (about 10 s, first time only)…";
const reportFinalError = (error: unknown) =>
  say(
    `Could not build final quality: ${error instanceof Error ? error.message : String(error)}`,
    6000,
  );
export const buildFinal = () => {
  if (S.clipExporting) return Promise.reject(new FinalBuildCancelledError());
  const current = S.finalRenderer;
  if (current.kind === "ready") return Promise.resolve(current.draw);
  if (current.kind === "building") return current.request;
  const epoch = finalBuildEpoch;
  const targetCanvas = S.el.final;
  const request = (async () => {
    let sceneBuildStarted = false;
    try {
      const { buildScene } = await import("film/scene");
      if (epoch !== finalBuildEpoch || S.clipExporting) throw new FinalBuildCancelledError();
      const [w, h] = frameSize(1920);
      targetCanvas.width = w;
      targetCanvas.height = h;
      sceneBuildStarted = true;
      const draw = await buildScene(targetCanvas, w, h, false);
      if (epoch !== finalBuildEpoch || S.clipExporting) {
        releaseSceneDraw(draw, targetCanvas);
        throw new FinalBuildCancelledError();
      }
      attachRendererDiagnostics(draw.tools?.renderer, targetCanvas, {
        label: "final",
        onContextLost: () => {
          if (S.el?.final !== targetCanvas) return;
          disposeFinal();
          if (get().final) set({ final: false });
          S.dirty = true;
          invalidatePictures();
        },
      });
      S.finalRenderer = { kind: "ready", draw };
      return draw;
    } catch (error) {
      if (sceneBuildStarted) {
        loseCanvasWebGLContext(targetCanvas);
      } else {
        markCanvasDisposing(targetCanvas);
      }
      diagnosticsCleanups.get(targetCanvas)?.();
      targetCanvas.width = 1;
      targetCanvas.height = 1;
      if (epoch !== finalBuildEpoch) throw new FinalBuildCancelledError();
      S.finalRenderer = { kind: "idle" };
      if (S.el?.final === targetCanvas) replaceFinalCanvas();
      throw error;
    } finally {
      if (epoch === finalBuildEpoch && get().loading === finalBuildMessage) set({ loading: "" });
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
    if (S.clipExporting) return;
    const draw = await buildFinal();
    if (S.clipExporting || S.finalRenderer.kind !== "ready" || S.finalRenderer.draw !== draw) return;
    await drawFinalFrame(t, draw);
    if (S.clipExporting || S.finalRenderer.kind !== "ready" || S.finalRenderer.draw !== draw) return;
    read(S.el.final);
    S.finalAt = -1;
    S.dirty = true;
  });

export const drawFinal = () =>
  queueFrame(async () => {
    if (S.clipExporting || !get().final || S.playing || S.finalRenderer.kind !== "ready") return;
    const { draw } = S.finalRenderer;
    const t = S.t;
    await renderWithMonitor(draw.tools.scene, () =>
      renderShutter(t, draw, S.el.final, (at) => drawFinalFrame(at, draw)),
    );
    if (
      S.clipExporting ||
      !get().final ||
      S.t !== t ||
      S.playing ||
      S.finalRenderer.kind !== "ready" ||
      S.finalRenderer.draw !== draw
    )
      return;
    drawGizmo(draw.tools);
    S.finalAt = t;
    if (S.el.final.hidden) S.el.final.hidden = false;
    if (get().review) invalidatePictures();
  });
export const disposeFinal = () => {
  finalBuildEpoch++;
  const current = S.finalRenderer;
  S.finalRenderer = { kind: "idle" };
  S.finalAt = -1;
  if (get().loading === finalBuildMessage) set({ loading: "" });
  if (current.kind === "idle") {
    if (S.el?.final) {
      disposeShutterPreviews(S.el.final);
      if (!S.el.final.hidden) S.el.final.hidden = true;
    }
    return;
  }
  const prevCanvas = replaceFinalCanvas();
  if (current.kind === "ready") {
    runOrQueueTeardown(() => {
      releaseSceneDraw(current.draw, prevCanvas);
    });
  }
};

export const setFinal = async (on: boolean) => {
  if (AWAY) return;
  if (on && S.clipExporting) {
    say("Finish or cancel the clip export before switching to final quality");
    return;
  }
  set({ final: on });
  if (!on) {
    if (S.el?.final && !S.el.final.hidden) S.el.final.hidden = true;
    const keepForSplit = Boolean(S.tools?.free?.on && get().filmView === "split");
    if (!keepForSplit) disposeFinal();
    invalidatePictures();
    return;
  }
  if (S.playing) setPlaying(false);
  try {
    await buildFinal();
  } catch (error) {
    if (error instanceof FinalBuildCancelledError) {
      if (S.clipExporting && get().final) set({ final: false });
      return;
    }
    if (get().final) {
      await setFinal(false);
      reportFinalError(error);
    }
    return;
  }
  if (!get().final || S.clipExporting) {
    if (S.clipExporting && get().final) set({ final: false });
    const keepForSplit = Boolean(!S.clipExporting && S.tools?.free?.on && get().filmView === "split");
    if (!keepForSplit) disposeFinal();
    return;
  }
  S.finalAt = -1;
  S.dirty = true;
  invalidatePictures();
};
