import { EDIT } from "film/edit";
import type { Draw } from "film/scene";
import * as THREE from "three";

import { registerEngine } from "../../app/core/engine";
import { setFilmSource } from "../../app/core/filmMeta";
import { S } from "../../app/core/state";
import { set } from "../../app/core/store";
import { holdFilmCamera } from "../../app/picture/film-camera";
import {
  drainFrameQueue,
  prewarmShotShader,
  renderExportFrame,
  resizePreview,
} from "../../app/picture/render";
import { prepareSceneTargets } from "../../app/sound/scene-spatial";
import { needFrame, start, warmPaused } from "../../app/start";

declare global {
  interface Window {
    __wave6BuildScene?: (
      canvas: HTMLCanvasElement,
      w: number,
      h: number,
      draft: boolean,
    ) => unknown;
    __gohansKtx2Loader?: unknown;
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

const nextRaf = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

const makeStudioElements = () => {
  const host = document.createElement("div");
  host.dataset.tracksScroll = "";
  const makeEl = <K extends keyof HTMLElementTagNameMap>(tag: K) => {
    const el = document.createElement(tag);
    host.appendChild(el);
    return el;
  };
  const stage = makeEl("div");
  const canvas = makeEl("canvas");
  stage.appendChild(canvas);
  document.body.appendChild(host);
  const el = {
    view: makeEl("div"),
    stage,
    canvas,
    final: makeEl("canvas"),
    inspection: makeEl("canvas"),
    shutter: makeEl("canvas"),
    horizon: makeEl("div"),
    minimap: makeEl("canvas"),
    audio: makeEl("audio"),
    clock: makeEl("div"),
    hud: makeEl("div"),
    caption: makeEl("div"),
    pins: makeEl("div"),
    chips: makeEl("div"),
    ink: makeEl("canvas"),
    filmview: makeEl("canvas"),
    ruler: makeEl("canvas"),
    detail: makeEl("canvas"),
    lanes: makeEl("canvas"),
    camrow: makeEl("canvas"),
    keyrows: makeEl("canvas"),
    textrow: makeEl("canvas"),
    textsel: makeEl("div"),
    timeline: makeEl("div"),
    ai: makeEl("div"),
    playhead: makeEl("div"),
    rowbox: makeEl("div"),
    peek: makeEl("div"),
    snap: makeEl("div"),
    scopes: makeEl("div"),
    parade: makeEl("canvas"),
    wave: makeEl("canvas"),
    vector: makeEl("canvas"),
  };
  el.final.hidden = true;
  el.shutter.hidden = true;
  el.scopes.hidden = true;
  return { host, el };
};

Object.assign(window, {
  async testSpatialSceneFullTeardown() {
    const mainLoader = { id: "main-studio-ktx2" };
    const spatialLoader = { id: "spatial-temp-ktx2" };
    window.__gohansKtx2Loader = mainLoader;
    setFilmSource({
      DURATION: 2,
      SHOTS: [{ t: 0, name: "s0" }],
      SHOTS_OUT: [{ t: 0, name: "s0" }],
      applyEdit() {},
    });
    (EDIT as Record<string, unknown>).cam = [];
    (EDIT as Record<string, unknown>).placed = {};

    const makeSpatialDraw = (
      canvas: HTMLCanvasElement,
      w: number,
      h: number,
      order: string[],
      glOut: { gl: WebGLRenderingContextBase | null },
      throwOpenFilm: boolean,
    ) => {
      const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
      renderer.setSize(w, h, false);
      glOut.gl = renderer.getContext();
      window.__gohansKtx2Loader = spatialLoader;

      const scene = new THREE.Scene();
      const actor = new THREE.Object3D();
      actor.name = "hero";
      actor.position.set(3, 1.5, -2);
      scene.add(actor);
      const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 100);
      camera.position.set(0, 1.5, 5);
      camera.lookAt(0, 1.5, 0);

      const origDispose = renderer.dispose.bind(renderer);
      renderer.dispose = () => {
        order.push("renderer.dispose");
        origDispose();
      };
      const origForceLoss = renderer.forceContextLoss.bind(renderer);
      renderer.forceContextLoss = () => {
        order.push("forceContextLoss");
        origForceLoss();
      };

      return Object.assign(
        (t: number) => {
          actor.position.x = 3 + t * 4;
          renderer.render(scene, camera);
        },
        {
          disposeOpenFilm: () => {
            order.push("disposeOpenFilm");
            if (throwOpenFilm) throw new Error("openfilm teardown failure");
          },
          disposeTransitions: () => {
            order.push("disposeTransitions");
          },
          dispose: () => {
            order.push("dispose");
          },
          tools: {
            scene,
            camera,
            renderer,
            lookdev: {
              dispose: () => {
                order.push("lookdev.dispose");
                if (window.__gohansKtx2Loader === spatialLoader) {
                  window.__gohansKtx2Loader = mainLoader;
                }
              },
            },
            composer: {
              dispose: () => {
                order.push("composer.dispose");
              },
            },
            post: {
              dispose: () => {
                order.push("post.dispose");
              },
            },
          },
        },
      ) as unknown as Draw;
    };

    const throwOrder: string[] = [];
    const throwGl: { gl: WebGLRenderingContextBase | null } = { gl: null };
    let throwCanvas: HTMLCanvasElement | null = null;
    registerEngine({
      buildAudioScene: async (canvas, w, h) => {
        throwCanvas = canvas;
        return makeSpatialDraw(canvas, Math.min(w, 64), Math.min(h, 64), throwOrder, throwGl, true);
      },
    });
    const sampler = await prepareSceneTargets([{ name: "hero", from: 0, to: 0.1, fallback: false }]);
    const sampled = sampler?.("hero", 0.05).at ?? null;
    const restoredAfterThrow = window.__gohansKtx2Loader === mainLoader;
    const throwCanvasSize = throwCanvas
      ? [(throwCanvas as HTMLCanvasElement).width, (throwCanvas as HTMLCanvasElement).height]
      : null;

    const abortOrder: string[] = [];
    const abortGl: { gl: WebGLRenderingContextBase | null } = { gl: null };
    let abortCanvas: HTMLCanvasElement | null = null;
    const ac = new AbortController();
    registerEngine({
      buildAudioScene: async (canvas, w, h) => {
        abortCanvas = canvas;
        const draw = makeSpatialDraw(
          canvas,
          Math.min(w, 64),
          Math.min(h, 64),
          abortOrder,
          abortGl,
          true,
        );
        ac.abort();
        return draw;
      },
    });
    let aborted = false;
    try {
      await prepareSceneTargets([{ name: "hero", from: 0, to: 0.1, fallback: false }], ac.signal);
    } catch (err) {
      aborted = err instanceof DOMException && err.name === "AbortError";
    }
    const restoredAfterAbort = window.__gohansKtx2Loader === mainLoader;
    const abortCanvasSize = abortCanvas
      ? [(abortCanvas as HTMLCanvasElement).width, (abortCanvas as HTMLCanvasElement).height]
      : null;

    return {
      sampled,
      throwOrder,
      throwContextLost: Boolean(throwGl.gl?.isContextLost()),
      restoredAfterThrow,
      throwCanvasSize,
      aborted,
      abortOrder,
      abortContextLost: Boolean(abortGl.gl?.isContextLost()),
      restoredAfterAbort,
      abortCanvasSize,
    };
  },

  async testClipExportSerializationAndLoopSuppression() {
    const { host, el } = makeStudioElements();
    const events: string[] = [];
    let drawCalls = 0;
    const compileEntered = deferred();
    const compileGate = deferred();
    let gateNextCompile = false;
    let rendererRef: THREE.WebGLRenderer | null = null;
    let exportSeenFreeOn: boolean | null = null;
    let exportSeenPixelRatio = 0;
    let exportSeenNonZeroRed = false;

    window.__wave6BuildScene = (canvas, w, h) => {
      const rw = Math.min(w, 64);
      const rh = Math.min(h, 64);
      const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
      renderer.setPixelRatio(1);
      renderer.setSize(rw, rh, false);
      rendererRef = renderer;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(50, rw / rh, 0.1, 100);
      camera.position.z = 3;
      const free = {
        on: false,
        fov: 50,
        p: new THREE.Vector3(0, 0, 3),
        l: new THREE.Vector3(),
      };

      const rawRenderer = renderer as unknown as {
        compileAsync: (s: unknown, c: unknown) => Promise<void>;
      };
      rawRenderer.compileAsync = async () => {
        events.push("compileAsync:start");
        if (gateNextCompile) {
          gateNextCompile = false;
          compileEntered.resolve();
          await compileGate.promise;
        }
        events.push("compileAsync:end");
      };

      const renderFrame = async (t: number) => {
        drawCalls++;
        events.push(`renderFrame:${t.toFixed(2)}:free=${free.on}`);
        if (Math.abs(t - 1.25) < 0.001) {
          exportSeenFreeOn = free.on;
          exportSeenPixelRatio = renderer.getPixelRatio();
        }
        const r = Math.min(1, Math.max(0, 0.2 + t * 0.4));
        renderer.setClearColor(new THREE.Color(r, 0.1, 0.1), 1);
        renderer.clear();
        renderer.render(scene, camera);
      };

      const draw = Object.assign((t: number) => void renderFrame(t), {
        renderFrame,
        tools: { scene, camera, renderer, free },
      });
      return draw;
    };

    try {
      await start(el as unknown as typeof S.el);
      await nextRaf();
      await nextRaf();

      S.tools!.free.on = true;
      S.t = 0.25;
      S.dirty = false;
      S.viewMoved = false;
      set({ final: false });

      events.length = 0;
      gateNextCompile = true;
      const warmPromise = prewarmShotShader(4.0, () => false);
      await compileEntered.promise;

      const release = holdFilmCamera(S.tools?.free);
      S.clipExporting = true;
      const warmPausedDuringExport = warmPaused();
      const needFrameDuringExport = needFrame();

      const drawCallsAtLock = drawCalls;
      S.dirty = true;
      S.viewMoved = true;
      const needFrameWhenDirtyDuringExport = needFrame();
      await nextRaf();
      await nextRaf();
      const extraLoopDrawsDuringExport = drawCalls - drawCallsAtLock;

      resizePreview(0.5);

      const probe = document.createElement("canvas");
      probe.width = 16;
      probe.height = 16;
      const probeCtx = probe.getContext("2d")!;

      let capturedBeforeWarmEnd = false;
      let warmDone = false;
      void warmPromise.then(() => {
        warmDone = true;
      });

      const exportPromise = (async () => {
        await drainFrameQueue();
        await renderExportFrame(1.25, () => {
          if (!warmDone) capturedBeforeWarmEnd = true;
          events.push("export:capture");
          probeCtx.clearRect(0, 0, 16, 16);
          probeCtx.drawImage(S.el.canvas, 0, 0, 16, 16);
          const pixel = probeCtx.getImageData(8, 8, 1, 1).data;
          exportSeenNonZeroRed = pixel[0] > 100 && pixel[3] === 255;
        });
      })();

      const blockedWarmPromise = prewarmShotShader(6.0, () => false);

      compileGate.resolve();
      await Promise.all([warmPromise, exportPromise, blockedWarmPromise]);
      const skippedNewWarmDuringExport = !events.some((e) => e.startsWith("renderFrame:6.00"));

      const freeOnStillHeldBeforeFinally = S.tools!.free.on;
      release?.();
      S.clipExporting = false;
      const freeOnRestoredAfterFinally = S.tools!.free.on;
      const needFrameAfterExport = needFrame();
      const callsBeforeResume = drawCalls;
      await nextRaf();
      await nextRaf();
      const resumedLoopDrawsAfterExport = drawCalls - callsBeforeResume;

      return {
        events,
        warmPausedDuringExport,
        needFrameDuringExport,
        needFrameWhenDirtyDuringExport,
        extraLoopDrawsDuringExport,
        capturedBeforeWarmEnd,
        skippedNewWarmDuringExport,
        exportSeenFreeOn,
        exportSeenPixelRatio,
        exportSeenNonZeroRed,
        freeOnStillHeldBeforeFinally,
        freeOnRestoredAfterFinally,
        needFrameAfterExport,
        resumedLoopDrawsAfterExport,
      };
    } finally {
      S.clipExporting = false;
      S.dirty = false;
      S.viewMoved = false;
      rendererRef?.dispose();
      rendererRef?.forceContextLoss();
      host.remove();
    }
  },
});
