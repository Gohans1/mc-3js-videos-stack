import { EDIT } from "film/edit";
import type { Draw } from "film/scene";
import * as THREE from "three";

import { registerEngine } from "../../app/core/engine";
import { setFilmSource } from "../../app/core/filmMeta";
import { S } from "../../app/core/state";
import { get, set } from "../../app/core/store";
import { captureFrameDataUrl, captureFramePixels } from "../../app/picture/capture";
import {
  buildFinal,
  disposeFinal,
  drawFinal,
  render,
  renderFilmFrame,
} from "../../app/picture/render";
import { getLoudnessStatus, measureFinal } from "../../app/sound/meter";
import { forgetSounds, renderAudioSpan, renderFilm, setLive } from "../../app/sound/mixer";
import { prepareSceneTargets, sceneCameraPoseAt, sceneTargetAt } from "../../app/sound/scene-spatial";

declare global {
  interface Window {
    __wave7BuildScene?: (
      canvas: HTMLCanvasElement,
      w: number,
      h: number,
      draft: boolean,
    ) => unknown;
  }
}

const deferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const setupHost = () => {
  const host = document.createElement("div");
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const finalCanvas = document.createElement("canvas");
  finalCanvas.width = 64;
  finalCanvas.height = 64;
  finalCanvas.hidden = true;
  const shutter = document.createElement("canvas");
  shutter.width = 64;
  shutter.height = 64;
  shutter.hidden = true;
  const audio = document.createElement("audio");
  Object.defineProperty(audio, "currentSrc", {
    value: `${location.origin}/api/mix.wav`,
    configurable: true,
  });
  host.append(canvas, finalCanvas, shutter, audio);
  document.body.appendChild(host);
  S.el = {
    ...S.el,
    stage: host,
    view: host,
    canvas,
    final: finalCanvas,
    shutter,
    audio,
    ink: document.createElement("canvas"),
    filmview: document.createElement("canvas"),
    minimap: document.createElement("canvas"),
    textsel: document.createElement("div"),
  } as typeof S.el;
  S.t = 1;
  S.playing = false;
  S.dragging = null;
  S.clipExporting = false;
  set({
    final: false,
    filmView: "m",
    free: false,
    loading: "",
    ready: true,
    meter: true,
    liveLanes: true,
    preview: {
      ...get().preview,
      motionBlur: false,
      clean: false,
      reduced: false,
    },
  });
  return { host, canvas, finalCanvas, shutter, audio };
};

const makeThreeDraw = (
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  onFrame?: (t: number) => Promise<void> | void,
) => {
  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(w, h, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 100);
  camera.position.set(0, 1.5, 5);
  camera.lookAt(0, 1.5, 0);
  const actor = new THREE.Object3D();
  actor.name = "hero";
  actor.position.set(2, 1.5, 0);
  scene.add(actor);
  const free = {
    on: false,
    fov: 50,
    p: new THREE.Vector3(0, 1.5, 5),
    l: new THREE.Vector3(0, 1.5, 0),
  };
  const renderFrame = async (t: number) => {
    actor.position.x = 2 + t;
    if (onFrame) await onFrame(t);
    renderer.render(scene, camera);
  };
  const draw = Object.assign((t: number) => void renderFrame(t), {
    renderFrame,
    dispose: () => {},
    tools: { scene, camera, renderer, free },
  }) as unknown as Draw;
  return { draw, renderer, gl: renderer.getContext() };
};

Object.assign(window, {
  async testBug1LoudnessAbortAndClipExportWatch() {
    const { host, audio } = setupHost();
    audio.src = `${location.origin}/api/mix.wav`;
    setFilmSource({
      DURATION: 2,
      SHOTS: [{ t: 0, name: "s0" }],
      SHOTS_OUT: [{ t: 0, name: "s0" }],
      applyEdit() {},
    });
    (EDIT as Record<string, unknown>).cam = [];
    (EDIT as Record<string, unknown>).placed = {};

    const watchEvents: boolean[] = [];
    const offWatch = S.watch("clipExporting", () => {
      watchEvents.push(S.clipExporting);
    });

    const frame0Entered = deferred();
    const frame0Gate = deferred();
    let audioGl: WebGLRenderingContextBase | null = null;
    let audioCanvas: HTMLCanvasElement | null = null;
    let spatialBuilds = 0;
    let sampledFrames = 0;

    registerEngine({
      buildAudioScene: async (canvas, w, h) => {
        spatialBuilds++;
        audioCanvas = canvas;
        const built = makeThreeDraw(canvas, Math.min(w, 64), Math.min(h, 64), async () => {
          sampledFrames++;
          if (sampledFrames === 1) {
            frame0Entered.resolve();
            await frame0Gate.promise;
          }
        });
        audioGl = built.gl;
        return built.draw;
      },
    });

    const lanes = {
      voice: false,
      beds: [],
      sfx: [{ name: "tone", at: 0, length: 1, gain: 0, spatial: { target: "hero" } }],
    };
    setLive(true, {
      lanes: () => lanes as never,
      library: () => [],
      span: () => [0, 1],
      voice: () => [],
      camPose: sceneCameraPoseAt,
      targetPos: sceneTargetAt,
      prepareTargets: prepareSceneTargets,
    });

    try {
      const ac = new AbortController();
      const renderFilmPromise = renderFilm(async (ctx) => ctx.destination, { signal: ac.signal });
      await frame0Entered.promise;
      ac.abort();
      frame0Gate.resolve();
      const abortedResult = await renderFilmPromise;
      const spatialContextLostAfterAbort = Boolean(audioGl && (audioGl as WebGLRenderingContextBase).isContextLost());
      const spatialCanvasAfterAbort = audioCanvas
        ? [(audioCanvas as HTMLCanvasElement).width, (audioCanvas as HTMLCanvasElement).height]
        : null;

      S.playing = true;
      measureFinal({ demand: true });
      const statusWhilePlaying = getLoudnessStatus();

      const buildsBeforeExport = spatialBuilds;
      S.clipExporting = true;
      S.playing = false;
      const statusWhenExportPausesPlayback = getLoudnessStatus();

      const statusResumed = new Promise<string>((resolve) => {
        const off = S.watch("clipExporting", () => {
          if (!S.clipExporting) {
            off();
            resolve(getLoudnessStatus());
          }
        });
      });
      S.clipExporting = false;
      const statusRightAfterExportEnds = await statusResumed;
      const buildsDuringExportPause = spatialBuilds - buildsBeforeExport;

      return {
        watchEvents,
        abortedResult,
        spatialContextLostAfterAbort,
        spatialCanvasAfterAbort,
        sampledFrames,
        statusWhilePlaying,
        statusWhenExportPausesPlayback,
        buildsDuringExportPause,
        statusRightAfterExportEnds,
      };
    } finally {
      offWatch();
      S.clipExporting = false;
      S.playing = false;
      set({ meter: false });
      forgetSounds();
      host.remove();
    }
  },

  async testBug2CaptureAndRenderFilmFrameBailDuringExport() {
    const { host, canvas } = setupHost();
    let renderCalls = 0;
    const built = makeThreeDraw(canvas, 64, 64, () => {
      renderCalls++;
    });
    S.render = built.draw;
    S.tools = built.draw.tools;
    registerEngine({ renderFilmFrame });

    try {
      S.clipExporting = true;
      const pxDuring = await captureFramePixels(0.5, 64);
      const urlDuring = await captureFrameDataUrl(0.5, 64);
      let readCalledDuring = false;
      await renderFilmFrame(0.5, () => {
        readCalledDuring = true;
      });
      const callsDuringExport = renderCalls;

      S.clipExporting = false;
      const pxAfter = await captureFramePixels(0.5, 64);
      const callsAfterExport = renderCalls;

      return {
        pxDuring,
        urlDuring,
        readCalledDuring,
        callsDuringExport,
        hasPxAfter: Boolean(pxAfter?.dataUrl),
        callsAfterExport,
      };
    } finally {
      S.clipExporting = false;
      S.render = null;
      S.tools = null;
      built.renderer.dispose();
      built.renderer.forceContextLoss();
      host.remove();
    }
  },

  async testBug3ShutterDisposeRaceAndFailedBuildShrink() {
    const { host, canvas, shutter } = setupHost();
    setFilmSource({
      DURATION: 4,
      SHOTS: [{ t: 0, name: "s0", shutter: 0.5 }],
      SHOTS_OUT: [{ t: 0, name: "s0", shutter: 0.5 }],
      applyEdit() {},
    });
    const mainBuilt = makeThreeDraw(canvas, 64, 64);
    S.render = mainBuilt.draw;
    S.tools = mainBuilt.draw.tools;
    S.t = 1;

    try {
      const firstSubEntered = deferred();
      const firstSubGate = deferred();
      let finalSubCalls = 0;
      let finalGl: WebGLRenderingContextBase | null = null;
      window.__wave7BuildScene = (targetCanvas, w, h) => {
        const b = makeThreeDraw(targetCanvas, Math.min(w, 64), Math.min(h, 64), async () => {
          finalSubCalls++;
          if (finalSubCalls === 1) {
            firstSubEntered.resolve();
            await firstSubGate.promise;
          }
        });
        finalGl = b.gl;
        return b.draw;
      };

      set({ final: true, preview: { ...get().preview, motionBlur: true, clean: false } });
      await buildFinal();
      const drawFinalPromise = drawFinal();
      await firstSubEntered.promise;

      disposeFinal();
      const finalIdleImmediately = S.finalRenderer.kind === "idle";
      const contextAliveWhileInFlight = Boolean(
        finalGl && !(finalGl as WebGLRenderingContextBase).isContextLost(),
      );

      firstSubGate.resolve();
      await drawFinalPromise;
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));

      const contextLostAfterInFlightDone = Boolean(
        finalGl && (finalGl as WebGLRenderingContextBase).isContextLost(),
      );
      const shutterHiddenAfterFinalDispose = shutter.hidden;
      const finalSubCallsAfterDispose = finalSubCalls;

      const mainSubEntered = deferred();
      const mainSubGate = deferred();
      let mainSubCalls = 0;
      const origMainRenderFrame = mainBuilt.draw.renderFrame!;
      mainBuilt.draw.renderFrame = async (t: number) => {
        mainSubCalls++;
        if (mainSubCalls === 1) {
          mainSubEntered.resolve();
          await mainSubGate.promise;
        }
        await origMainRenderFrame(t);
      };
      set({ final: false, preview: { ...get().preview, motionBlur: true, clean: false } });
      const mainRenderPromise = render(1);
      await mainSubEntered.promise;
      set({ preview: { ...get().preview, motionBlur: false } });
      mainSubGate.resolve();
      await mainRenderPromise;
      await new Promise((r) => setTimeout(r, 0));
      const shutterHiddenAfterBlurOff = shutter.hidden;
      const mainSubCallsAfterBlurOff = mainSubCalls;

      let failedTargetCanvas: HTMLCanvasElement | null = null;
      window.__wave7BuildScene = (targetCanvas) => {
        failedTargetCanvas = targetCanvas;
        throw new Error("simulated buildScene failure");
      };
      let buildThrew = false;
      try {
        await buildFinal();
      } catch {
        buildThrew = true;
      }
      const failedCanvasSize = failedTargetCanvas
        ? [(failedTargetCanvas as HTMLCanvasElement).width, (failedTargetCanvas as HTMLCanvasElement).height]
        : null;
      const replacementCanvasSize = [S.el.final.width, S.el.final.height];

      return {
        finalIdleImmediately,
        contextAliveWhileInFlight,
        contextLostAfterInFlightDone,
        shutterHiddenAfterFinalDispose,
        finalSubCallsAfterDispose,
        shutterHiddenAfterBlurOff,
        mainSubCallsAfterBlurOff,
        buildThrew,
        failedCanvasSize,
        replacementCanvasSize,
      };
    } finally {
      disposeFinal();
      S.render = null;
      S.tools = null;
      mainBuilt.renderer.dispose();
      mainBuilt.renderer.forceContextLoss();
      host.remove();
    }
  },

  async testBug6RenderAudioSpanCleanupAndAbort() {
    const { host } = setupHost();
    set({ meter: false });
    setFilmSource({
      DURATION: 25,
      SHOTS: [{ t: 0, name: "s0" }],
      SHOTS_OUT: [{ t: 0, name: "s0" }],
      applyEdit() {},
    });
    forgetSounds();
    const fetchLog: string[] = [];
    const origFetch = window.fetch.bind(window);
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      fetchLog.push(new URL(url, location.origin).pathname);
      return origFetch(input, init);
    }) as typeof window.fetch;

    const lanes = {
      voice: true,
      beds: [],
      sfx: [{ name: "tone", at: 20, length: 0.5, gain: 0 }],
    };
    setLive(true, {
      lanes: () => lanes as never,
      library: () => [],
      span: () => [20, 20.5],
      voice: () => [],
    });

    try {
      const first = await renderAudioSpan(20, 20.5);
      const mixFetchesAfterFirst = fetchLog.filter((p) => p === "/api/mix.wav").length;
      const sfxFetchesAfterFirst = fetchLog.filter((p) => p === "/api/sfx/tone.wav").length;

      const second = await renderAudioSpan(20, 20.5);
      const mixFetchesAfterSecond = fetchLog.filter((p) => p === "/api/mix.wav").length;
      const sfxFetchesAfterSecond = fetchLog.filter((p) => p === "/api/sfx/tone.wav").length;

      const preAborted = new AbortController();
      preAborted.abort();
      const fetchesBeforePreAbort = fetchLog.length;
      const preAbortedResult = await renderAudioSpan(20, 20.5, preAborted.signal);
      const fetchesDuringPreAbort = fetchLog.length - fetchesBeforePreAbort;

      const midAbort = new AbortController();
      let offlineCtxCreatedAfterMidAbort = 0;
      const OrigOffline = window.OfflineAudioContext;
      const TrackedOffline = function (
        this: OfflineAudioContext,
        channels: number,
        length: number,
        sampleRate: number,
      ) {
        offlineCtxCreatedAfterMidAbort++;
        return new OrigOffline(channels, length, sampleRate);
      } as unknown as typeof OfflineAudioContext;
      window.OfflineAudioContext = TrackedOffline;

      const gatedFetch = window.fetch;
      window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await gatedFetch(input, init);
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (new URL(url, location.origin).pathname === "/api/sfx/tone.wav") {
          midAbort.abort();
        }
        return res;
      }) as typeof window.fetch;

      let midAbortedResult: AudioBuffer | null;
      try {
        midAbortedResult = await renderAudioSpan(20, 20.5, midAbort.signal);
      } finally {
        window.OfflineAudioContext = OrigOffline;
      }

      return {
        firstFrames: first?.length ?? 0,
        secondFrames: second?.length ?? 0,
        mixFetchesAfterFirst,
        mixFetchesAfterSecond,
        sfxFetchesAfterFirst,
        sfxFetchesAfterSecond,
        preAbortedResult,
        fetchesDuringPreAbort,
        midAbortedResult,
        offlineCtxCreatedAfterMidAbort,
      };
    } finally {
      window.fetch = origFetch;
      forgetSounds();
      host.remove();
    }
  },
});
