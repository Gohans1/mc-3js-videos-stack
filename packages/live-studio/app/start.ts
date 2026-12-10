import * as FILM from "film/scene";
import { buildScene, SHOTS_OUT as SHOTS } from "film/scene";
import * as THREE from "three";

import { aiSpans, listenActivity, loadActivity, onActivitySpans } from "./activity/activity";
import { applyPinnedFraming, keys as camKeys, loadCam } from "./camera/cam";
import { attachCamRow } from "./camera/camrow";
import { loadLayers } from "./camera/layers";
import { loadShots, shotsDoc } from "./camera/shots";
import { afterPaint } from "./core/afterPaint";
import { bootData, invalidateTagPrefix, versionUrl } from "./core/boot";
import { AWAY, PHONE } from "./core/device";
import { loadEaseTemplates } from "./core/ease";
import { registerEngine } from "./core/engine";
import { onEvent, onHello } from "./core/events";
import { loadFavorites } from "./core/favorites";
import { shotIndex } from "./core/film";
import { applyEdit, setFilmSource } from "./core/filmMeta";
import { clearPrefetch, getFile, postJson, prefetchFile, wait } from "./core/net";
import { type Elements, onWake, S, wake } from "./core/state";
import { stored } from "./core/storage";
import { get, invalidatePictures, say, set, showError, studio } from "./core/store";
import { AUDIO_TIME_DIGITS, stamp } from "./core/time";
import { attachKeyRows } from "./keys/keyrows";
import { loadKeys, prepareKeys } from "./keys/keys";
import { lessons, loadLessons } from "./lessons/lessons";
import { loadLights } from "./lighting/lights";
import { attachInk, drawInk } from "./notes/ink";
import {
  drawnNotes,
  drawPins,
  ensureNote,
  flushNotes,
  followNoteLinks,
  followNotes,
  loadNotes,
  restoreDraft,
  visibleNoteMarks,
} from "./notes/notes";
import {
  addInFront,
  cancelPreviewTransform,
  isGizmoDragging,
  nativeTransform,
  previewTransform,
  removeObject,
  select as selectObject,
  setGizmo,
  shownTransform,
  startObjectCarry,
} from "./objects/placed";
import { readOpenFilm } from "./openfilm/state";
import { followChips, loadTrials, optionRanges } from "./options/options";
import { drawCameraMonitor } from "./picture/camera-monitor";
import { captionAt } from "./picture/captions";
import {
  activeCompareVideo,
  compareLookAt,
  compareVideoPlayable,
  loadCompareVideos,
  syncCompareVideoElement,
} from "./picture/compare-video";
import { staleFilmView } from "./picture/filmcam";
import { filmFeatures, frameSize, loadFilm } from "./picture/frame";
import { flight, fly, flyFree, setFov, setFree } from "./picture/freecam";
import { formatOpticsHud } from "./picture/hud";
import { lookAtClick, lookOnPlane } from "./picture/look";
import { attachPicture, fit } from "./picture/pointer";
import { drawPreviewMonitor } from "./picture/preview-monitor";
import {
  drawFinal,
  finalCanvas,
  precompileFirstFrame,
  render,
  renderFilmFrame,
  setFinal,
} from "./picture/render";
import { measureScopes } from "./picture/scopes";
import {
  loadMix,
  loadWholeMix,
  MIX_URL,
  restoreVolume,
  seek,
  seekLimit,
  setPlaying,
  tick,
} from "./playback/transport";
import { hasDroppedFiles } from "./sound/audio-assets";
import { attachLanes } from "./sound/lanes";
import { releaseFailedAudioReads, warmLiveClips } from "./sound/mixer";
import { invalidateSoundCaches, loadSound, refreshAudioAssetLibrary } from "./sound/sound";
import { loadVoiceTakes } from "./sound/voice-client";
import { handleVoiceLibraryEvent } from "./sound/voice-library-client";
import { dispatchVoicePlaygroundSse } from "./sound/voice-playground-state";
import { loadText } from "./text/text";
import { attachTextRow } from "./text/textrow";
import { attachAcross } from "./timeline/across";
import { restoreInOut } from "./timeline/inout";
import { attachPreviewAxis, peekTime } from "./timeline/peek";
import {
  attachTimeline,
  drawTimelineActivity,
  drawTimelines,
  fineTimelineZoom,
  loadVoice,
  marks,
  refreshTimes,
} from "./timeline/timeline";
import { loadTiming } from "./timeline/timing";

registerEngine({
  buildAudioScene: buildScene,
  render,
  renderFilmFrame,
  finalCanvas,
  setFinal,
  setFree,
  flyFree,
  applyPinnedFraming,
  setFov,
  setGizmo,
  isGizmoDragging,
  removeObject,
  selectObject,
  shownTransform,
  previewTransform,
  cancelPreviewTransform,
  nativeTransform,
  startObjectCarry: (what, e) => startObjectCarry(what, e, lookAtClick),
  addObjectInFront: (what) => addInFront(what, lookAtClick),
});

addEventListener("resize", () => {
  S.dirty = true;
});

let filmProblems: string[] = [],
  fileProblems: string[] = [],
  postedProblems = false;
const showContract = () => set({ contract: [...fileProblems, ...filmProblems] });
const reportFilm = (list: string[]) => {
  filmProblems = list;
  showContract();
  if (!list.length && !postedProblems && !bootData()?.hasPageProblems) return;
  postedProblems = true;
  postJson("/api/contract", { problems: list }).catch(() => {});
};
const reportWeight = () => {
  if (!AWAY) return;
  const files = [
    ...performance.getEntriesByType("navigation"),
    ...performance.getEntriesByType("resource"),
  ]
    .map((e) => ({ url: new URL(e.name), bytes: (e as PerformanceResourceTiming).encodedBodySize }))
    .filter(({ url, bytes }) => url.origin === location.origin && bytes > 0)
    .map(({ url, bytes }) => ({ path: url.pathname, bytes }));
  postJson("/api/weight", { files }).catch(() => {});
};
const loadContract = async (initial = false) => {
  const inline = initial ? bootData()?.contract : undefined;
  if (inline) {
    fileProblems = inline.files ?? [];
    showContract();
    return;
  }
  const r = await fetch("/api/contract.json").catch(() => null);
  if (!r?.ok) return;
  fileProblems = (await r.json()).files ?? [];
  showContract();
};
const runFilmCheck = () => {
  if (
    S.playing ||
    S.scrubbing ||
    (lastInputAt > 0 && performance.now() - lastInputAt < 3000)
  ) {
    window.setTimeout(runFilmCheck, 2000);
    return;
  }
  void import("../src/contract.ts")
    .then(({ checkFilm }) => reportFilm(checkFilm(FILM, S.render, camKeys)))
    .catch(() => {});
};

const reportReadFailure = (error: unknown) =>
  say(error instanceof Error ? error.message : String(error), 6000);
const readOptional = (job: Promise<unknown>) => job.catch(reportReadFailure);

const listen = () => {
  const onReload = (event: string, load: (data: string) => Promise<unknown>) =>
    onEvent(event, (data) => void readOptional(load(data)));
  const codeChanged = () => set({ newBuild: true });
  onEvent("code", (why) => {
    if (why !== "own") codeChanged();
  });
  onEvent("build-error", (message) =>
    showError(
      `The film's code has an error; the page keeps the last version and reloads once it's fixed.\n\n${message}`,
    ),
  );
  onEvent("sound-start", () => say("Mixing sound…"));
  onReload("audio-assets", refreshAudioAssetLibrary);
  onEvent("sound", () => {
    invalidateTagPrefix("/api/mix");
    invalidateTagPrefix("/api/sfx/");
    invalidateTagPrefix("/api/voice");
    loadMix();
    void readOptional(loadTrials());
    void readOptional(loadSound({ usedOnly: true }));
    say("Sound updated");
  });
  onReload("lanes", () => loadSound({ lanesOnly: true }));
  const reloadNotice =
    (
      rev: "camRev" | "lightsRev" | "shotsRev" | "layersRev" | "textRev",
      msg: string,
      load: () => Promise<unknown>,
      after?: () => void,
    ) =>
    async () => {
      const before = get()[rev];
      await load();
      if (get()[rev] !== before) {
        say(msg);
        after?.();
      }
    };
  onReload("cam", reloadNotice("camRev", "Camera keys updated", loadCam, runFilmCheck));
  onReload("lights", reloadNotice("lightsRev", "Lighting updated", loadLights));
  onReload("keys", (i) => loadKeys(Number(i)));
  onReload("shots", reloadNotice("shotsRev", "Shots updated", loadShots));
  onReload("timing", () => loadTiming());
  onReload("adjustment", reloadNotice("layersRev", "Color adjustment updated", loadLayers));
  onReload("openfilm", readOpenFilm);
  onReload("text", reloadNotice("textRev", "Titles updated", loadText));
  onReload("notes", () => loadNotes({ notify: true }));
  onEvent("voice", () => {
    invalidateTagPrefix("/api/voice");
    invalidateTagPrefix("/api/mix");
    invalidateSoundCaches();
    loadVoice();
    loadVoiceTakes();
  });
  onReload("contract", () => loadContract());
  onEvent("film", codeChanged);
  onReload("favorites", loadFavorites);
  onReload("ease-templates", loadEaseTemplates);
  onEvent("lessons", () => {
    const s = lessons.getState().loadState;
    if (s === "ready" || s === "refresh-failed") void loadLessons();
  });
  onEvent("voice-library", handleVoiceLibraryEvent);
  onEvent("voice-playground", dispatchVoicePlaygroundSse);
  const refreshCompareVideos = () => {
    const { compareVideoMode, compareCatalog } = get();
    if (compareVideoMode || compareCatalog.status === "ready") void loadCompareVideos();
  };
  onEvent("compare-videos", refreshCompareVideos);
  listenActivity();
  onHello((current, reconnect) => {
    if (!current) codeChanged();
    if (reconnect) {
      clearPrefetch();
      invalidateTagPrefix("/api/voice");
      invalidateTagPrefix("/api/sfx/");
      releaseFailedAudioReads();
      void readOptional(loadNotes({ notify: true }));
      loadVoice();
      loadVoiceTakes();
      handleVoiceLibraryEvent();
      dispatchVoicePlaygroundSse();
      void readOptional(loadContract());
      void readOptional(loadTrials());
      void readOptional(loadTiming());
      void readOptional(loadSound({ usedOnly: true }));
      void readOptional(loadCam());
      void readOptional(loadLights());
      void readOptional(loadKeys());
      void readOptional(loadShots());
      void readOptional(loadText());
      void readOptional(loadLayers());
      void readOptional(readOpenFilm());
      void readOptional(loadFavorites());
      void loadEaseTemplates();
      void loadActivity();
      refreshCompareVideos();
      const s = lessons.getState().loadState;
      if (s === "ready" || s === "refresh-failed") void loadLessons();
    }
  });
};

const phoneLong = (stage: HTMLElement) => {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  if (nav.connection?.saveData || (nav.deviceMemory ?? 8) < 4) return 640;
  const r = stage.getBoundingClientRect();
  return Math.round(
    Math.min(960, Math.max(640, Math.max(r.width, r.height) * Math.min(devicePixelRatio, 2))),
  );
};

export const start = async (el: Elements) => {
  S.el = el;
  await loadFilm();
  THREE.DefaultLoadingManager.onError = (url) => {
    S.failedFile = url;
  };
  marks.notes = visibleNoteMarks;
  marks.optionRanges = optionRanges;
  marks.ai = aiSpans;
  restoreVolume();
  listen();
  attachPicture();
  if (!PHONE) {
    attachTimeline();
    onActivitySpans(drawTimelineActivity);
    attachPreviewAxis();
    restoreInOut();
    attachLanes();
    attachCamRow();
    attachKeyRows();
    attachTextRow();
    attachAcross();
  }
  attachInk({
    look: (x, y) => (get().compareVideoMode ? compareLookAt(x, y) : lookAtClick(x, y)),
    plane: (x, y, planeY) => (get().compareVideoMode ? null : lookOnPlane(x, y, planeY)),
    begin: ensureNote,
    pause: () => {
      if (S.playing) setPlaying(false);
    },
  });
  fit();
  const has = filmFeatures();
  if (!AWAY && has.mix) el.audio.src = versionUrl(MIX_URL);
  flushNotes();
  setFilmSource(FILM);
  applyEdit();
  loopState = { kind: "idle" };
  scheduleLoop();
  const comments = getFile("/api/shots.json")
    .then(async (r) => {
      if (!r.ok || shotsDoc.data) return;
      S.comments = await r.json();
      shownShot = -1;
      refreshTimes();
      S.dirty = true;
    })
    .catch(() => {});
  const t0 = performance.now();
  const [w, h] = frameSize(PHONE ? phoneLong(el.stage) : 960);
  el.canvas.width = w;
  el.canvas.height = h;
  const timeline = Promise.all(
    [
      loadNotes(),
      has.voiceMap
        ? loadVoice()
        : Promise.resolve().then(() => {
            S.voiceReady = true;
            S.dirty = true;
          }),
      has.voice ? loadVoiceTakes() : Promise.resolve(),
    ].map(readOptional),
  );
  const timingReady = has.timing ? loadTiming() : Promise.resolve(set({ timing: false }));
  const contractReady = readOptional(loadContract(true));
  const shotsReady = readOptional(has.shots ? loadShots() : Promise.resolve(set({ shots: false })));
  const favoritesReady = readOptional(loadFavorites());
  const easeReady = readOptional(loadEaseTemplates());
  const earlySound = timingReady.then(
    () => readOptional(loadSound({ usedOnly: true, initial: true })),
    () => {},
  );
  const editingReady = timingReady.then(
    () =>
      Promise.all(
        [
          has.cam ? loadCam() : Promise.resolve(set({ cam: false })),
          has.lights ? loadLights() : Promise.resolve(set({ lights: false })),
          has.keys ? loadKeys() : Promise.resolve(set({ keyFiles: [] })),
          has.text ? loadText() : Promise.resolve(set({ text: false })),
          has.adjustment ? loadLayers() : Promise.resolve(set({ layers: false })),
          readOpenFilm(),
        ].map(readOptional),
      ),
    () => {},
  );
  if (has.cam) prefetchFile("/api/cam");
  if (has.lights) prefetchFile("/api/lights");
  if (has.keys) void readOptional(prepareKeys());
  if (has.text) prefetchFile("/api/text");
  if (has.adjustment) prefetchFile("/api/adjustment");
  if (has.sound) prefetchFile("/api/sound?used=1");
  if (has.trials) prefetchFile("/api/trials.json");
  if (has.choices) prefetchFile("/api/choices.json");
  const isTransientSceneError = async (err: unknown, failedFile: string): Promise<boolean> => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
    if (
      err instanceof TypeError &&
      /failed to fetch|networkerror|load failed|network request failed/i.test(err.message)
    ) {
      return true;
    }
    if (
      err instanceof Error &&
      /(?:ERR_NETWORK|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ECONN|ETIMEDOUT|502|503|504|gateway|service unavailable)/i.test(
        err.message,
      )
    ) {
      return true;
    }
    try {
      const ping = await fetch("/api/edit.json", { cache: "no-store" });
      if (!ping.ok) return ping.status >= 500;
    } catch {
      return true;
    }
    if (failedFile) {
      try {
        const asset = await fetch(failedFile, { method: "HEAD", cache: "no-store" });
        return asset.status >= 500;
      } catch {
        return true;
      }
    }
    return false;
  };
  stored.remove("loadTries", sessionStorage);
  const MAX_SCENE_RETRIES = 3;
  for (let attempt = 0; ; attempt++) {
    set({ loading: "Building scene…" });
    await afterPaint();
    S.failedFile = "";
    try {
      S.render = await buildScene(el.canvas, w, h, true);
      break;
    } catch (e) {
      const transient =
        attempt < MAX_SCENE_RETRIES && (await isTransientSceneError(e, S.failedFile));
      if (!transient) {
        set({ loading: "" });
        const detail = e instanceof Error ? e.message : String(e);
        throw new Error(
          S.failedFile
            ? `Couldn't load ${S.failedFile}. (${detail})`
            : `Couldn't load the scene. (${detail})`,
        );
      }
      set({
        loading: `Connection unstable. Retrying scene (${attempt + 1}/${MAX_SCENE_RETRIES})…`,
      });
      for (let probe = 0; probe < 20; probe++) {
        await wait(1500);
        try {
          if ((await fetch("/api/edit.json", { cache: "no-store" })).ok) break;
        } catch {}
      }
    }
  }
  if (AWAY && has.mix) loadWholeMix();
  S.tools = S.render.tools;
  if (S.tools?.renderer?.debug) S.tools.renderer.debug.checkShaderErrors = false;
  set({ placed: !!S.tools.placed });
  await timingReady;
  set({ loading: "Rendering first frame…" });
  await afterPaint();
  const extras = Promise.all([
    comments,
    contractReady,
    shotsReady,
    easeReady,
    timeline,
    readOptional(loadTrials(true)),
    editingReady,
  ]).then(() => {
    refreshTimes();
    S.dirty = true;
    invalidatePictures();
  });
  await earlySound;
  refreshTimes();
  await precompileFirstFrame(S.t);
  if (!get().compareVideoMode) seek(S.t);
  else S.dirty = true;
  if (getLoopState().kind !== "running") await loop();
  else scheduleLoop();
  set({ loading: "", ready: true });
  if (window.__live) say(`Loaded in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  void afterPaint().then(enqueueWarmShots);
  const noteUiReady = extras.then(() => {
    restoreDraft();
    followNoteLinks();
  });
  Promise.all([noteUiReady, favoritesReady]).then(() => {
    panelsLoaded = true;
    markReady();
    if (get().sound) void import("./shell/Side").then((m) => m.preloadSoundPanel());
    void import("./shell/Side").then((m) => m.preloadCoreTabs());
    reportWeight();
    window.setTimeout(() => {
      const idle = window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 100));
      idle(runFilmCheck, { timeout: 2000 });
    }, 3000);
    enqueueWarmShots();
  });
};

let panelsLoaded = false;
const markReady = () => {
  if (panelsLoaded && window.__live && !window.__readyAt) window.__readyAt = Date.now();
};

const warm: number[] = [];
const warmedShots = new Set<number>();
let warmQueued = false;
const WARM_IDLE_MS = 5000;
const WARM_BURST_MS = 12;
let lastInputAt = 0;
let warmResumeTimer = 0;
let warmCompiling = false;

const buildWarmOrder = (
  shots: ReadonlyArray<{ t: number; stageId?: string }>,
  currentTime: number,
): number[] => {
  const n = shots.length;
  if (n <= 1) return [];
  const currentIdx = Math.max(0, Math.min(n - 1, shotIndex(currentTime)));
  const allStages = new Set<string>();
  for (let i = 0; i < n; i++) {
    const sid = shots[i]?.stageId;
    if (typeof sid === "string" && sid.length > 0) allStages.add(sid);
  }
  if (allStages.size <= 1) return [];
  const seenStages = new Set<string>();
  const currentStage = shots[currentIdx]?.stageId;
  if (typeof currentStage === "string" && currentStage.length > 0) seenStages.add(currentStage);
  const ordered: number[] = [];
  for (let step = 1; step < n; step++) {
    const idx = (currentIdx + step) % n;
    const sid = shots[idx]?.stageId;
    if (typeof sid === "string" && sid.length > 0 && !seenStages.has(sid)) {
      seenStages.add(sid);
      ordered.push(idx);
    }
  }
  return ordered;
};

const enqueueWarmShots = () => {
  if (warmQueued || !SHOTS.length) return;
  warmQueued = true;
  warm.push(...buildWarmOrder(SHOTS as ReadonlyArray<{ t: number; stageId?: string }>, S.t));
  if (!warm.length) return;
  if (!lastInputAt) lastInputAt = performance.now();
  if (!S.playing && !S.scrubbing && !warmPaused()) wake("render");
  else scheduleWarmResume();
};
const noop = () => {};
const runSilently = (tools: NonNullable<typeof S.tools>, fn: () => void) => {
  const renderer = tools.renderer as {
    render?: (...args: unknown[]) => unknown;
    clear?: (...args: unknown[]) => unknown;
    copyFramebufferToTexture?: (...args: unknown[]) => unknown;
  };
  const composer = (tools as { composer?: { render?: (...args: unknown[]) => unknown } }).composer;
  const origRender = renderer?.render;
  const origClear = renderer?.clear;
  const origCopy = renderer?.copyFramebufferToTexture;
  const origComposerRender = composer?.render;
  if (renderer && origRender) renderer.render = noop;
  if (renderer && origClear) renderer.clear = noop;
  if (renderer && origCopy) renderer.copyFramebufferToTexture = noop;
  if (composer && origComposerRender) composer.render = noop;
  try {
    fn();
  } finally {
    if (renderer && origRender) renderer.render = origRender;
    if (renderer && origClear) renderer.clear = origClear;
    if (renderer && origCopy) renderer.copyFramebufferToTexture = origCopy;
    if (composer && origComposerRender) composer.render = origComposerRender;
  }
};
const markUserInput = () => {
  lastInputAt = performance.now();
};
window.addEventListener("pointerdown", markUserInput, { passive: true, capture: true });
window.addEventListener(
  "pointermove",
  (event) => {
    if (event.buttons !== 0) markUserInput();
  },
  { passive: true, capture: true },
);
window.addEventListener("keydown", markUserInput, { passive: true, capture: true });
window.addEventListener("wheel", markUserInput, { passive: true, capture: true });
const warmPaused = () =>
  Boolean(S.dragging) ||
  S.scrubbing ||
  S.playing ||
  flight.active() ||
  (lastInputAt > 0 && performance.now() - lastInputAt < WARM_IDLE_MS);
const scheduleWarmResume = () => {
  if (warmResumeTimer || !warm.length) return;
  const delay = Math.max(80, WARM_IDLE_MS - (performance.now() - lastInputAt) + 40);
  warmResumeTimer = window.setTimeout(() => {
    warmResumeTimer = 0;
    if (!warm.length) return;
    if (warmPaused() || warmCompiling) scheduleWarmResume();
    else wake("render");
  }, delay);
};
const hasWarmWork = () => {
  if (get().compareVideoMode || !S.render || warm.length === 0 || warmCompiling) return false;
  if (warmPaused()) {
    scheduleWarmResume();
    return false;
  }
  return true;
};
let drawMs = 0,
  frames = 0,
  fpsAt = performance.now(),
  shownShot = -1,
  lastFrame = performance.now(),
  latestPerf = "",
  latestShot = "";
const needsShotState = (s = get()) =>
  s.settingsOpen || s.noteScope === "shot" || s.side === "adjust" || s.side === "transition";
studio.subscribe((s, prev) => {
  if (s.settingsOpen && !prev.settingsOpen && s.perf !== latestPerf) {
    set({ perf: latestPerf });
  }
  if (needsShotState(s) && !needsShotState(prev) && latestShot && s.shot !== latestShot) {
    set({ shot: latestShot });
  }
});
let keptAt = -1e9,
  keptT = -1;
type LoopState =
  | { kind: "unstarted" }
  | { kind: "idle" }
  | { kind: "raf"; id: number }
  | { kind: "timeout"; id: number }
  | { kind: "running"; pausePaint: Promise<void> | null }
  | { kind: "pause_paint"; paint: Promise<void> };
let loopState: LoopState = { kind: "unstarted" };
const getLoopState = (): LoopState => loopState;
const needFrame = () =>
  S.dirty || S.viewMoved || S.playing || hasWarmWork() || flight.active();
const cancelLoop = () => {
  if (loopState.kind === "raf") {
    cancelAnimationFrame(loopState.id);
    loopState = { kind: "idle" };
  } else if (loopState.kind === "timeout") {
    clearTimeout(loopState.id);
    loopState = { kind: "idle" };
  }
};
const scheduleLoop = () => {
  if (loopState.kind !== "idle" || !needFrame()) return;
  loopState = document.hidden
    ? { kind: "timeout", id: window.setTimeout(loop, 100) }
    : { kind: "raf", id: requestAnimationFrame(loop) };
};
onWake("render", () => {
  if (loopState.kind === "idle" || loopState.kind === "pause_paint") lastFrame = performance.now();
  scheduleLoop();
});
document.addEventListener("visibilitychange", () => {
  cancelLoop();
  if (!document.hidden) lastFrame = performance.now();
  scheduleLoop();
});
const blockUnclaimedFileDrop = (event: DragEvent) => {
  const transfer = event.dataTransfer;
  if (event.defaultPrevented || !transfer || !hasDroppedFiles(transfer)) return;
  if (event.target instanceof HTMLInputElement && event.target.type === "file") return;
  event.preventDefault();
  if (event.type === "dragover") transfer.dropEffect = "none";
};
window.addEventListener("dragover", blockUnclaimedFileDrop);
window.addEventListener("drop", blockUnclaimedFileDrop);
const loop = async () => {
  cancelLoop();
  if (loopState.kind === "pause_paint" || loopState.kind === "running") return;
  loopState = { kind: "running", pausePaint: null };
  try {
    await frame();
  } catch (e) {
    showError(e);
  } finally {
    const deferred = loopState.kind === "running" ? loopState.pausePaint : null;
    loopState = deferred ? { kind: "pause_paint", paint: deferred } : { kind: "idle" };
  }
  scheduleLoop();
};
onWake("playing", () => {
  if (loopState.kind === "unstarted") return;
  const paint = !S.playing && S.render && !get().compareVideoMode ? afterPaint() : null;
  if (!paint) {
    if (loopState.kind === "running") loopState = { kind: "running", pausePaint: null };
    else if (loopState.kind === "pause_paint") loopState = { kind: "idle" };
    scheduleLoop();
    return;
  }
  if (loopState.kind === "running") {
    loopState = { kind: "running", pausePaint: paint };
  } else {
    cancelLoop();
    loopState = { kind: "pause_paint", paint };
  }
  void paint.then(() => {
    if (loopState.kind === "running" && loopState.pausePaint === paint) {
      loopState = { kind: "running", pausePaint: null };
      return;
    }
    if (loopState.kind === "pause_paint" && loopState.paint === paint) {
      loopState = { kind: "idle" };
      scheduleLoop();
    }
  });
});
let lastClockEl: HTMLElement | null = null;
let lastClockText: string | null = null;
let lastPeekState: boolean | null = null;
let lastCaptionEl: HTMLElement | null = null;
let lastCaptionText: string | null = null;
let lastHudEl: HTMLElement | null = null;
let lastHudText: string | null = null;

const frame = async () => {
  const dt = Math.min(0.1, (performance.now() - lastFrame) / 1000);
  lastFrame = performance.now();
  fly(dt);
  const playbackOnly = S.playing && !S.dirty && !S.viewMoved;
  tick();
  const peeked = peekTime();
  const compareMode = get().compareVideoMode;
  if (S.dirty || S.viewMoved) {
    const needScene = S.sceneDirty || S.viewMoved;
    const needOverlay = needScene || S.overlayDirty;
    const needTimeline = S.timelineDirty || S.tracksDirty;
    const needTracks = S.tracksDirty && !(playbackOnly && S.playing);
    if (needScene) staleFilmView();
    S.dirty = S.viewMoved = false;
    const showTime = peeked ?? S.t;
    const isPeek = peeked !== null;
    if (needScene) {
      if (compareMode) {
        if (activeCompareVideo() && (!S.playing || isPeek))
          syncCompareVideoElement(showTime, { forceSeek: isPeek || lastPeekState === true });
      } else if (S.render) {
        const a = performance.now();
        const playingAtDraw = S.playing;
        await render(Math.min(showTime, seekLimit()));
        if (playingAtDraw && !S.playing) return;
        drawMs = drawMs * 0.9 + (performance.now() - a) * 0.1;
      }
      frames++;
    }
    const i = shotIndex(S.t);
    if (needOverlay) {
      if (!compareMode && S.render) followChips();
      if (i !== shownShot) {
        shownShot = i;
        latestShot = `shot ${i}: ${S.comments[i] ?? ""}`;
        if (needsShotState()) set({ shot: latestShot });
      }
    }
    if (needTimeline) drawTimelines(needTracks ? "edit" : "playback");
    if (needOverlay) {
      if (S.el.pins.hidden !== isPeek) S.el.pins.hidden = isPeek;
      if (S.el.ink.hidden !== isPeek) S.el.ink.hidden = isPeek;
      const hideChips = isPeek || compareMode;
      if (S.el.chips.hidden !== hideChips) S.el.chips.hidden = hideChips;
      drawPins();
      drawInk(drawnNotes);
      if (lastClockEl !== S.el.clock) {
        lastClockEl = S.el.clock;
        lastClockText = null;
        lastPeekState = null;
      }
      const nextClock = stamp(showTime, fineTimelineZoom() ? AUDIO_TIME_DIGITS : undefined);
      if (lastClockText !== nextClock) {
        S.el.clock.textContent = nextClock;
        lastClockText = nextClock;
      }
      if (lastPeekState !== isPeek) {
        S.el.clock.toggleAttribute("data-peek", isPeek);
        lastPeekState = isPeek;
      }
      if (lastCaptionEl !== S.el.caption) {
        lastCaptionEl = S.el.caption;
        lastCaptionText = null;
      }
      const nextCaption = !compareMode && get().captions ? (captionAt(showTime) ?? "") : "";
      if (lastCaptionText !== nextCaption) {
        S.el.caption.textContent = nextCaption;
        lastCaptionText = nextCaption;
      }
      if (lastHudEl !== S.el.hud) {
        lastHudEl = S.el.hud;
        lastHudText = null;
      }
      const nextHud = compareMode
        ? ""
        : [formatOpticsHud(S.tools?.optics), drawCameraMonitor(showTime)].filter(Boolean).join(" · ");
      if (S.el.hud && lastHudText !== nextHud) {
        S.el.hud.textContent = nextHud;
        lastHudText = nextHud;
      }
    }
    if (needScene && !compareMode && S.render) {
      let finalNow = false;
      if (get().final && S.finalRenderer.kind === "ready") {
        if (S.playing || S.dragging || peeked !== null) {
          if (!S.el.final.hidden) S.el.final.hidden = true;
          S.finalAt = -1;
        } else if (S.finalAt !== S.t) {
          await drawFinal();
          finalNow = get().final && S.finalAt === S.t;
        }
      }
      const painted = !S.el.shutter.hidden
        ? S.el.shutter
        : finalNow
          ? S.el.final
          : S.el.final.hidden
            ? S.el.canvas
            : null;
      measureScopes(painted);
      drawPreviewMonitor(painted);
    }
    if (needOverlay) followNotes();
    wake("rendered");
    const keptNow = performance.now();
    if (Math.abs(S.t - keptT) > 1 || keptNow - keptAt > 500) {
      keptAt = keptNow;
      keptT = S.t;
      stored.set("t", String(S.t), sessionStorage);
    }
    const drewPicture =
      needScene && ((compareMode && compareVideoPlayable()) || (!compareMode && Boolean(S.render)));
    if (drewPicture) {
      warmedShots.add(i);
      const firstPicture = !window.__live;
      window.__live = { t: S.t, shot: i, drawMs };
      markReady();
      if (firstPicture && filmFeatures().sound)
        void afterPaint().then(() => {
          warmLiveClips();
          S.timelineDirty = true;
          S.tracksDirty = true;
        });
    }
  } else if (warm.length && !compareMode && S.render) {
    if (warmPaused()) {
      scheduleWarmResume();
    } else if (
      S.tools?.renderer?.compileAsync &&
      S.tools.scene &&
      S.tools.camera &&
      typeof S.render === "function"
    ) {
      if (!warmCompiling) {
        let shotIdx: number | undefined;
        while (warm.length > 0) {
          const next = warm.shift()!;
          if (!warmedShots.has(next) && SHOTS[next]) {
            shotIdx = next;
            break;
          }
        }
        if (shotIdx !== undefined) {
          warmedShots.add(shotIdx);
          const shot = SHOTS[shotIdx];
          const nextShot = SHOTS[shotIdx + 1];
          const shotTime = nextShot
            ? Math.min(shot.t + 0.1, (shot.t + nextShot.t) * 0.5)
            : Math.min(shot.t + 0.1, seekLimit());
          const savedT = S.t;
          const tools = S.tools;
          const renderer = tools.renderer;
          const prevFreeOn = tools.free?.on;
          let pending: Promise<unknown> | null = null;
          try {
            if (tools.free) tools.free.on = false;
            runSilently(tools, () => {
              S.render?.(shotTime);
            });
            pending = renderer?.compileAsync?.(tools.scene, tools.camera) ?? null;
          } catch {
            pending = null;
          } finally {
            if (tools.free && prevFreeOn !== undefined) tools.free.on = prevFreeOn;
            try {
              runSilently(tools, () => {
                S.render?.(savedT);
              });
            } catch {}
          }
          if (pending) {
            warmCompiling = true;
            void pending
              .catch(() => {})
              .finally(() => {
                warmCompiling = false;
                if (!warm.length) return;
                if (warmPaused()) scheduleWarmResume();
                else wake("render");
              });
          }
        }
      }
    } else if (S.render?.renderFrame) {
      // Async preparation can paint between awaits; warm only synchronous film renderers on the visible canvas.
      warm.length = 0;
    } else {
      const burstStart = performance.now();
      let warmed = 0;
      while (warm.length > 0) {
        await render(SHOTS[warm.shift()!].t + 0.1);
        warmed++;
        if (
          S.dirty ||
          S.viewMoved ||
          warmPaused() ||
          performance.now() - burstStart >= WARM_BURST_MS
        )
          break;
      }
      if (warmed > 0) await render(S.t);
    }
  }
  const now = performance.now();
  if (now - fpsAt > 500 || (!S.playing && latestPerf.includes("fps"))) {
    const fps = (frames * 1000) / Math.max(1, now - fpsAt);
    frames = 0;
    fpsAt = now;
    latestPerf = `${S.playing ? fps.toFixed(0) + " fps, " : ""}${drawMs.toFixed(0)} ms/frame`;
    if (get().settingsOpen && get().perf !== latestPerf) set({ perf: latestPerf });
  }
};
